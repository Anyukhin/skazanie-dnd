//! Заклинание: призыв существ и дополнительные лучи заклинания с несколькими
//! лучами (каждый луч — вложенный разбор той же команды). Задача Р9.
//!
//! JS: `server/rules-engine.mjs`, 18646–18778 (призыв), 18783–18820 (лучи).

mod spirits;
mod orders;
pub(crate) use orders::{activate_weapon, check_order, idle_spirit_dodge, slaad_regeneration};

use serde_json::{json, Map, Value};
use sk_core::js;
use sk_geometry::Point;

use super::common::{actor_id_of, at, field, is_true, level_of, nn, put, slot_level_of, template, Cast};
use super::super::Resolve;
use crate::command::rules::rule_ids;
use crate::core::{ability_modifier, slice_utf16, spread_value, unique_strings};
use crate::dice_record::RulesDice;
use crate::pause::{pending_execution_for, Interrupt, Flow};
use crate::tactical_geometry::key_of;

const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

/// `${count}d${sides}${modifier}` со знаком модификатора, как в JS.
fn dice_text(count: i64, sides: impl std::fmt::Display, modifier: i64) -> String {
    let suffix = if modifier > 0 { format!("+{modifier}") } else if modifier < 0 { modifier.to_string() } else { String::new() };
    format!("{count}d{sides}{suffix}")
}

/// Призыв (18646–18778).
pub(super) fn summon(r: &mut Resolve<'_>, cast: &mut Cast) -> Flow {
    let mut state = r.state.clone();
    let spell = cast.spell.clone();
    let command = cast.command.clone();
    let actor = cast.actor.clone();
    let spell_id = cast.spell_id();
    let uses_2014 = sk_core::game::uses_2014(&state);
    // «Духовное оружие» не требует концентрации, но повторное
    // сотворение всё равно завершает прежний эффект этого заклинателя.
    if uses_2014 && spell_id == "spiritual-weapon" {
        for old in crate::normalize::summons::party_summons_for_expiry(&state) {
            if old["sourceSpellId"] == spell_id && old["ownerId"] == cast.actor_id {
                r.push_ruled(&[rule_ids::INITIATIVE], "SummonedCreatureDismissed",
                    json!({"reason":"spell_recast","summon_lifecycle_version":crate::constants::SUMMON_LIFECYCLE_VERSION}),
                    json!([actor_id_of(&old)]));
            }
        }
        state = r.project_events()?;
    }
    let to = Point::from_value(command.get("to"));
    let safe_command_id: String = sk_core::text::replace_all(sk_core::re!(r"[^A-Za-z0-9._-]", "u"), &template(command.get("command_id")), "-");
    let safe_command_id = slice_utf16(&safe_command_id, 60);
    let slot_level = slot_level_of(&spell, &command);
    let level = level_of(&spell);
    let stat_level = (if uses_2014 { slot_level } else { level }).max(1);
    let table = field(&spell, "summonByRoll").filter(|table| table.get("entries").and_then(Value::as_array).is_some_and(|entries| !entries.is_empty())).cloned();
    let table_roll = match table.as_ref() {
        Some(table) => {
            let die = js::string(Some(nn(table.get("die")).unwrap_or(&json!("1d6"))));
            let roll = r.spell_roll(Value::String(die), &format!("summon_count:{spell_id}"))?;
            r.rolls.push(roll.clone());
            let mut payload = spread_value(Some(&roll));
            put(&mut payload, "spell_id", field(&spell, "id"));
            payload.insert("summon_table".into(), Value::Bool(true));
            r.push_die(Value::Object(payload));
            Some(roll)
        }
        None => None,
    };
    let table_entry = match (table.as_ref(), table_roll.as_ref()) {
        (Some(table), Some(roll)) => {
            let entries = table.get("entries").and_then(Value::as_array).cloned().unwrap_or_default();
            let total = js::number(roll.get("total"));
            entries.iter().find(|entry| total >= js::safe_int(entry.get("min"), 1) as f64 && total <= js::safe_int(entry.get("max"), 6) as f64).or(entries.last()).cloned()
        }
        _ => None,
    };
    let actor_level = js::safe_int(at(actor.as_ref(), "level"), 1).max(1);
    let half = (stat_level as f64 / 2.0).ceil() as i64;
    let spirit_definition = if uses_2014 {
        spirits::definition(&spell_id, &js::s(command.get("spell_option")), slot_level, cast.spell_save_dc)
    } else { None };
    let spirit = spirit_definition.is_some();
    let definition = spirit_definition.or_else(|| nn(at(table_entry.as_ref(), "summon")).or_else(|| nn(field(&spell, "summon"))).cloned()).unwrap_or_else(|| {
        let mut definition = Map::new();
        put(&mut definition, "name", field(&spell, "name"));
        definition.insert("hp".into(), Value::from(10 + stat_level * 5 + actor_level));
        definition.insert("armor".into(), Value::from(11 + half));
        definition.insert("speed".into(), json!(30));
        definition.insert("attackName".into(), json!("Магическая атака"));
        definition.insert("damage".into(), Value::String(format!("{}d8+{}", half.max(1), cast.spell_modifier.max(0))));
        definition.insert("damageType".into(), cast.damage_type.clone());
        definition.insert("range".into(), json!(5));
        Value::Object(definition)
    });
    let group = uses_2014 && matches!(spell_id.as_str(), "conjure-animals" | "conjure-woodland-beings");
    let objects = uses_2014 && spell_id == "animate-objects";
    let definition_field = |key: &str| at(Some(&definition), key);
    let extra_levels = (slot_level - level.max(1)).max(0);
    let mut multipliers: Vec<(String, Value)> = crate::pause::object_entries(nn(field(&spell, "summonCountMultiplierBySlotLevel"))).into_iter().filter(|(key, _)| slot_level >= js::safe_int(Some(&Value::String(key.clone())), MAX_SAFE_INTEGER)).collect();
    multipliers.sort_by(|(left, _), (right, _)| js::safe_int(Some(&Value::String(right.clone())), 0).cmp(&js::safe_int(Some(&Value::String(left.clone())), 0)));
    let count_multiplier = js::safe_int(multipliers.first().map(|(_, value)| value), 1).max(1);
    let base_count = js::safe_int(nn(at(table_entry.as_ref(), "count")).or_else(|| field(&spell, "summonCount")), 1);
    let summon_count = ((base_count + extra_levels * js::safe_int(field(&spell, "upcastSummonsPerLevel"), 0).max(0)) * count_multiplier).min(16).max(1);
    let summon_count = if objects { summon_count / js::safe_int(definition_field("objectCost"), 1).max(1) } else { summon_count };
    let started_seconds = crate::world_clock::world_time_seconds(&r.project_events()?);
    let damage_expression = {
        let expression = template(definition_field("damage"));
        let every = js::safe_int(definition_field("upcastDiceEveryLevels"), 0).max(0);
        let adds_modifier = is_true(definition_field("addSpellcastingModifier"));
        if !adds_modifier && every == 0 {
            expression
        } else {
            match sk_dice::parse_dice_expression(&expression) {
                Ok(parsed) => {
                    let count = i64::from(parsed.count) + if every > 0 { extra_levels.div_euclid(every) } else { 0 };
                    let modifier = parsed.modifier + if adds_modifier { cast.spell_modifier } else { 0 };
                    dice_text(count, parsed.sides, modifier)
                }
                Err(_) => expression,
            }
        }
    };
    // Клетки вокруг точки: сама точка, затем кольца; занятые и непроходимые пропускаются.
    let mut taken: crate::tactical_geometry::KeySet = crate::tactical_geometry::KeySet::new();
    for candidate in sk_core::game::list_actors(&state) {
        for cell in crate::tactical_geometry::actor_footprint_cells_at(&state, &actor_id_of(candidate), None) {
            taken.insert(key_of(cell));
        }
    }
    let map = crate::tactical_geometry::scene_tactical_map(&state);
    taken.extend(crate::tactical_geometry::prop_movement_positions(map.as_ref()));
    let cells = crate::tactical_geometry::tactical_cell_map(&state);
    let footprint_meta = sk_geometry::actor_footprint::footprint_metadata_for_size(definition_field("size")).to_value();
    let summon_footprint = json!({ "footprint": footprint_meta });
    let mut placed: Vec<Point> = Vec::new();
    let wanted = usize::try_from(summon_count).unwrap_or(1);
    let mut ring = 0_i64;
    let hound = uses_2014 && spell_id == "mordenkainen-s-faithful-hound";
    let max_ring = if spirit || hound || (group || objects) && wanted == 1 { 0 } else { 4 };
    let placement = (spirit || hound || group || objects).then(|| spirits::Placement::new(&state, &cast.actor_id, js::number(cast.effective_range.as_ref()), !objects));
    while placed.len() < wanted && ring <= max_ring {
        let mut dy = -ring;
        while dy <= ring && placed.len() < wanted {
            let mut dx = -ring;
            while dx <= ring && placed.len() < wanted {
                if dx.abs().max(dy.abs()) == ring {
                    let spot = Point::new(to.x + dx as f64, to.y + dy as f64);
                    let footprint = sk_geometry::actor_footprint::footprint_cells_for(Some(&summon_footprint), Some(&crate::tactical_geometry::point_json(spot)));
                    let blocked = footprint.is_empty()
                        || footprint.iter().any(|cell| {
                            let key = key_of(Point::from(*cell));
                            taken.contains(&key) || (!cells.is_empty() && !crate::tactical_geometry::is_walkable_cell(cells.get(&key).copied()))
                        });
                    let edges = !blocked && map.is_some() && crate::tactical_geometry::footprint_placement_edges_blocked(map.as_ref(), Some(&summon_footprint), Some(spot));
                    if !blocked && !edges && placement.as_ref().is_none_or(|area| area.allows(spot)) {
                        for cell in &footprint {
                            taken.insert(key_of(Point::from(*cell)));
                        }
                        placed.push(spot);
                    }
                }
                dx += 1;
            }
            dy += 1;
        }
        ring += 1;
    }
    if (group || objects) && placed.len() != wanted {
        return Err(crate::pause::rule("Для выбранного числа существ недостаточно свободного места в пределах дистанции", "INVALID_DESTINATION"));
    }
    if (spirit || hound) && placed.is_empty() {
        return Err(crate::pause::rule("Дух не помещается в выбранном месте", "INVALID_DESTINATION"));
    }
    let hostile = is_true(definition_field("hostile"));
    let initiative_modifier = ability_modifier(at(definition_field("abilities"), "dex"));
    let combat_active = js::truthy(sk_core::game::combat(&state).get("active"));
    let turn_rule = if hostile { "own-initiative" } else if group { "group-initiative" } else { "after-owner" };
    let summon_initiative = if (hostile || group) && combat_active && !placed.is_empty() {
        let options = json!({ "modifier": initiative_modifier, "purpose": format!("summon_initiative:{spell_id}"), "actorId": command.get("actor_id").cloned().unwrap_or(Value::Null), "visibility": r.visibility() });
        let roll = r.dice.roll_d20(&options)?;
        r.rolls.push(roll.clone());
        let mut payload = spread_value(Some(&roll));
        put(&mut payload, "spell_id", field(&spell, "id"));
        payload.insert("summon_initiative".into(), Value::Bool(true));
        r.push_ruled(&[rule_ids::INITIATIVE], "DieRolled", Value::Object(payload), json!([]));
        Some(roll)
    } else {
        None
    };
    let owner_name = nn(at(actor.as_ref(), "character")).or_else(|| nn(at(actor.as_ref(), "name"))).map(|value| js::string(Some(value))).unwrap_or_else(|| template(command.get("actor_id")));
    let many = placed.len() > 1;
    for (index, spot) in placed.iter().enumerate() {
        let suffix = if many { format!("-{}", index + 1) } else { String::new() };
        let summon_id = slice_utf16(&format!("summon-{}-{safe_command_id}{suffix}", template(command.get("actor_id"))), 120);
        let numbered = format!("{}{}", template(definition_field("name")), if many { format!(" {}", index + 1) } else { String::new() });
        let name = if hostile { slice_utf16(&numbered, 120) } else { slice_utf16(&format!("{numbered} · {owner_name}"), 120) };
        let mut summon = Map::new();
        summon.insert("id".into(), Value::String(summon_id.clone()));
        summon.insert("name".into(), Value::String(name));
        summon.insert("kind".into(), json!("summon"));
        summon.insert("faction".into(), json!(if hostile { "hostile" } else { "party" }));
        summon.insert("ownerId".into(), command.get("actor_id").cloned().unwrap_or(Value::Null));
        if hostile {
            summon.insert("hostile_to_all".into(), Value::Bool(true));
            summon.insert("creature_type".into(), Value::String(js::string(Some(nn(definition_field("creatureType")).unwrap_or(&json!("fiend"))))));
        } else {
            summon.insert("controllerId".into(), command.get("actor_id").cloned().unwrap_or(Value::Null));
        }
        if let Some(abilities) = definition_field("abilities").filter(|value| matches!(value, Value::Object(_) | Value::Array(_))) {
            summon.insert("abilities".into(), abilities.clone());
        }
        put(&mut summon, "sourceSpellId", field(&spell, "id"));
        summon.insert("sourceEffectId".into(), Value::String(cast.effect_id.clone()));
        summon.insert("turnRule".into(), json!(turn_rule));
        summon.insert("summon_lifecycle_version".into(), Value::from(crate::constants::SUMMON_LIFECYCLE_VERSION));
        if js::truthy(field(&spell, "durationRounds")) {
            let rounds = js::safe_int(field(&spell, "durationRounds"), 1).max(1);
            summon.insert("expires_at_seconds".into(), js::num(started_seconds + (rounds * 6) as f64));
        }
        put(&mut summon, "hp", definition_field("hp"));
        put(&mut summon, "maxHp", definition_field("hp"));
        put(&mut summon, "armor", definition_field("armor"));
        put(&mut summon, "speed", definition_field("speed"));
        summon.insert("x".into(), js::num(spot.x));
        summon.insert("y".into(), js::num(spot.y));
        summon.insert("alive".into(), Value::Bool(true));
        let mut profile = Map::new();
        put(&mut profile, "name", definition_field("attackName"));
        let attack_modifier = if nn(definition_field("attackBonus")).is_some() { js::safe_int(definition_field("attackBonus"), 0) } else { cast.spell_attack_modifier };
        profile.insert("attack_modifier".into(), Value::from(attack_modifier));
        profile.insert("damage_expression".into(), Value::String(damage_expression.clone()));
        put(&mut profile, "damage_type", definition_field("damageType"));
        put(&mut profile, "range_feet", definition_field("range"));
        if spirit || group || objects {
            for key in ["size", "creature_type", "spirit_form", "spirit_slot", "senses", "traits", "damage_immunities", "condition_immunities", "damage_resistances"] {
                put(&mut summon, key, definition_field(key));
            }
            if spirit { put(&mut summon, "proficiency", at(actor.as_ref(), "proficiency")); }
            put(&mut profile, "on_hit", definition_field("on_hit"));
            if js::safe_int(definition_field("range"), 5) >= 150 {
                profile.insert("kind".into(), json!("ranged"));
                profile.insert("normal_range_feet".into(), json!(150));
            }
        }
        summon.insert("attack_profile".into(), Value::Object(profile));
        summon.insert("footprint".into(), footprint_meta.clone());
        if is_true(definition_field("untargetable")) {
            summon.insert("untargetable".into(), Value::Bool(true));
        }
        let mut payload = Map::new();
        payload.insert("summon".into(), Value::Object(summon));
        payload.insert("turn_rule".into(), json!(turn_rule));
        payload.insert("summon_index".into(), Value::from(index + 1));
        payload.insert("summon_count".into(), Value::from(placed.len()));
        if let Some(initiative) = summon_initiative.as_ref() {
            put(&mut payload, "initiative_total", initiative.get("total"));
            payload.insert("initiative_modifier".into(), Value::from(initiative_modifier));
        }
        payload.insert("summon_lifecycle_version".into(), Value::from(crate::constants::SUMMON_LIFECYCLE_VERSION));
        r.push_ruled(&[rule_ids::INITIATIVE], "SummonedCreatureCreated", Value::Object(payload), json!([summon_id]));
        if uses_2014 && combat_active && spell_id == "spiritual-weapon" {
            orders::record_weapon(r, &cast.actor_id, &summon_id, true);
        }
    }
    Ok(())
}

/// Коды отказа луча, при которых луч по отброшенной цели пропадает (18803).
const PUSHED_AWAY_CODES: [&str; 4] = ["TRAJECTORY_BLOCKED", "TARGET_OUT_OF_RANGE", "TARGET_NOT_VISIBLE", "TOTAL_COVER"];

/// Дополнительные лучи: каждый — вложенный разбор той же команды (18783–18820).
pub(super) fn additional_beams(r: &mut Resolve<'_>, cast: &Cast) -> Flow {
    let spell = &cast.spell;
    if field(spell, "kind").and_then(Value::as_str) != Some("attack") || !crate::spells::slots::has_multiple_beams(Some(spell)) || r.context.truthy("additionalBeam") {
        return Ok(());
    }
    let command = cast.command.clone();
    let beams = crate::spells::slots::beam_count_for(cast.actor.as_ref(), Some(spell), command.get("slot_level"));
    let requested = match command.get("beam_target_ids").and_then(Value::as_array) {
        Some(ids) => ids.iter().map(|id| js::s(Some(id))).collect(),
        None => unique_strings(command.get("target_ids")),
    };
    // «Удар стального ветра» даёт по одной атаке на выбранное
    // существо, без дополнительных ударов по первой цели.
    let beams = if sk_core::game::uses_2014(&r.state) && spell["id"] == "steel-wind-strike" {
        beams.min(requested.len() as i64)
    } else { beams };
    let fallback = js::string(Some(&r.target_id));
    let mut beam_state = r.project_events()?;
    let mut context = r.context.with("additionalBeam", Value::Bool(true));
    context.monster_volley_continuation = sk_core::game::uses_2014(&beam_state) && context.is_npc_scheduler();
    let mut index = 1_i64;
    while index < beams {
        let position = usize::try_from(index).unwrap_or(usize::MAX);
        let beam_target = requested.get(position).or_else(|| requested.first()).cloned().unwrap_or_else(|| fallback.clone());
        index += 1;
        if !super::common::living(sk_core::game::find_actor(&beam_state, &beam_target)) {
            continue;
        }
        let mut beam_command = spread_value(Some(&command));
        beam_command.shift_remove("beam_target_ids");
        if spell["id"] == "steel-wind-strike" {
            beam_command.shift_remove("to");
        }
        if sk_core::game::uses_2014(&beam_state) {
            beam_command.shift_remove("monster_spell_use");
        }
        beam_command.insert("command_id".into(), Value::String(format!("{}:beam:{}", template(command.get("command_id")), position + 1)));
        match beam_state.get("state_version") {
            Some(version) => {
                beam_command.insert("expected_state_version".into(), version.clone());
            }
            None => {
                beam_command.shift_remove("expected_state_version");
            }
        }
        beam_command.insert("target_id".into(), Value::String(beam_target.clone()));
        beam_command.insert("target_ids".into(), json!([beam_target]));
        let result = crate::resolve::api::resolve_command_inner(&Value::Object(beam_command), &beam_state, &mut r.dice, &context, &mut *r.uuid);
        let resolved = match result {
            Ok(resolved) => resolved,
            Err(Interrupt::Rule(error))
                if PUSHED_AWAY_CODES.contains(&error.code.as_str()) && crate::tactical_geometry::actor_point(&r.state, &beam_target) != crate::tactical_geometry::actor_point(&beam_state, &beam_target) =>
            {
                continue;
            }
            Err(Interrupt::Pause(mut pause)) => {
                pause.command = command.clone();
                let transcript = Value::Array(r.dice.transcript.clone());
                let execution = pending_execution_for(&r.context);
                let payload = pause.window_payload_mut();
                payload.insert("pending_command".into(), command.clone());
                payload.insert("pending_dice_transcript".into(), transcript);
                payload.insert("pending_execution".into(), execution);
                return Err(Interrupt::Pause(pause));
            }
            Err(other) => return Err(other),
        };
        r.events.extend(resolved.events.iter().cloned());
        r.rolls.extend(resolved.rolls);
        beam_state = crate::replay::replay_events(&beam_state, &resolved.events)?;
    }
    if sk_core::game::uses_2014(&beam_state) && spell["id"] == "steel-wind-strike" && !command["to"].is_null()
        && sk_core::game::find_actor(&beam_state, &cast.actor_id).is_some_and(sk_core::game::is_living_actor) {
        super::utility::teleport(r, cast)?;
    }
    Ok(())
}

/// Страж привязан к месту появления. Проверка после движения учитывает
/// и перенос заклинанием, и принудительное перемещение владельца.
pub(crate) fn distant_hound_dismissals(state: &Value, command: &Value) -> Vec<Value> {
    use crate::tactical_geometry::actor_point;
    let Some(actors) = state["actors"].as_array() else { return Vec::new() };
    if !sk_core::game::uses_2014(state) { return Vec::new() }
    actors.iter().filter(|a| a["sourceSpellId"] == "mordenkainen-s-faithful-hound" && sk_core::game::is_party_summon(a)).filter_map(|hound| {
        let owner = hound["ownerId"].as_str()?;
        let id = actor_id_of(hound);
        let distance = crate::geometry::footprint::distance_between_actor_positions(state, owner, actor_point(state, owner), &id, actor_point(state, &id))?;
        (distance > 100.0).then(|| crate::core::event_from(
            &crate::core::command_with_rules(command,&[rule_ids::INITIATIVE]), "SummonedCreatureDismissed",
            Some(json!({"reason":"owner_out_of_range","summon_lifecycle_version":crate::constants::SUMMON_LIFECYCLE_VERSION})), Some(&json!([id]))))
    }).collect()
}
