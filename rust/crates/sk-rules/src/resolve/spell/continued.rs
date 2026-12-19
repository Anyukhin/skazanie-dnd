//! Действия заклинателя на время концентрации. Срок, ячейка, исходная
//! характеристика и точка лозы берутся из события, а не из новой команды.
//! У этих заклинаний каждый раз можно выбрать нового противника.

pub(crate) mod active_repeat;
pub(crate) mod flame;
pub(crate) mod telekinesis;
pub(crate) mod earth;

use serde_json::{json, Value};
use sk_core::{game, js};
use sk_geometry::Point;

use super::common::{slot_level_of, Cast};
use crate::combat::weapons::equipped_weapon_attacks;
use crate::command::rules::rule_ids;
use crate::core::ability_modifier;
use crate::executable::Executable;
use crate::pause::{rule, Flow, Halt, Step};
use crate::resolve::Resolve;
use crate::spells::ammunition::{quiver, ARROWS};
use crate::tactical_geometry::{actor_point, point_json};

/// Единственное активное заклинание определяет доступное действие.
fn ongoing<'a>(state: &'a Value, owner: &str) -> Option<&'a Value> {
    if !game::uses_2014(state) {
        return None;
    }
    let effect = game::mechanics(state).get("concentration")?.get(owner)?.get("effect_id")?.as_str()?;
    game::conditions(state, owner).iter().find(|condition| {
        condition["continuation_version"] == 2 && condition["effect_id"] == effect
            && condition["source_actor"] == owner
            && js::number(condition.get("expires_at_seconds")) > crate::world_clock::world_time_seconds(state)
    })
}

pub(crate) fn action_for(state: &Value, actor: Option<&Value>, requested: Option<&Value>) -> Option<Value> {
    let owner = actor?.as_str()?;
    let source = ongoing(state, owner)?;
    if source["spell_id"] == "flame-blade" && !crate::spells::strikes::blade_held(state, owner) {
        return None;
    }
    let id = source["spell_id"].as_str()?;
    if active_repeat::handles(id) { return active_repeat::card(state, source, requested); }
    if id == "eyebite" {
        if !game::combat_active(state) || requested.is_some_and(|v| !v.is_null() && v != "eyebite-repeat")
            || source["cast_turn"] == json!(crate::areas::consequences::area_trigger_turn_key(state)) {
            return None;
        }
        return Some(json!({
            "id":"eyebite-repeat", "name":"Разящее око", "iconId":id, "category":"class",
            "description":"Повторите взгляд на видимое существо в пределах 18,29 м. Успешный спасбросок защищает до конца заклинания.",
            "target":"creature", "range":60, "actionType":"action", "mechanicsSupport":"partial",
            "effect":{"kind":"spell-continuation","spell_id":id,"effect_id":source["effect_id"]}
        }));
    }
    if id == "move-earth" {
        let remaining = js::number(source.get("expires_at_seconds")) - crate::world_clock::world_time_seconds(state);
        return (!game::combat_active(state) && remaining >= 600. && !requested.is_some_and(|value| !value.is_null() && value != earth::ACTION)).then(|| json!({
            "id":earth::ACTION, "name":if source["spell_option"] == "lower" {"Опустить грунт"} else {"Поднять грунт"},
            "iconId":id, "category":"class", "description":"Выберите верхний левый угол свободного участка 3 × 3 м. Пройдёт 10 минут.",
            "target":"point", "range":120, "actionType":"action", "exploration":"allowed",
            "mechanicsSupport":"partial", "effect":{"kind":"spell-continuation", "spell_id":id, "effect_id":source["effect_id"]}
        }));
    }
    if id == "telekinesis" {
        return (!requested.is_some_and(|value| !value.is_null() && value != telekinesis::ACTION)).then(|| json!({
            "id":telekinesis::ACTION, "name":"Перенести предмет", "iconId":id, "category":"class",
            "description":"Зажмите свободный груз левой кнопкой и перенесите его до 9,14 м в пределах 18,29 м от себя.",
            "target":"point", "range":60, "actionType":"action", "exploration":"allowed",
            "mechanicsSupport":"partial", "effect":{"kind":"spell-continuation", "spell_id":id, "effect_id":source["effect_id"]}
        }));
    }
    if id == "far-step" {
        return (!requested.is_some_and(|value| !value.is_null() && value != "far-step-repeat")).then(|| json!({
            "id":"far-step-repeat", "name":"Повторить далёкий шаг", "iconId":id, "category":"class",
            "description":"Перенеситесь на свободную видимую клетку в пределах 18 м без расхода ячейки. Вне боя проходит 6 секунд.",
            "target":"point", "range":60, "actionType":"bonus_action", "exploration":"allowed",
            "mechanicsSupport":"partial", "effect":{"kind":"spell-continuation", "spell_id":id, "effect_id":source["effect_id"]}
        }));
    }
    let (action, name, description, cost, range) = match id {
        "flame-blade" => ("flame-blade-strike", "Ударить горящим клинком", "Атакуйте соседнего противника огнём.", "action", 5),
        "vampiric-touch" => ("vampiric-touch-repeat", "Повторить прикосновение вампира", "Атакуйте соседнее существо и восстановите половину нанесённого урона.", "action", 5),
        "grasping-vine" => ("grasping-vine-pull", "Притянуть лозой", "Выберите видимое существо не дальше 9,14 м от лозы. При провале спасброска Ловкости она притянет его на 6,1 м.", "bonus_action", 600),
        "swift-quiver" => ("swift-quiver-volley", "Выстрелить дважды", "Выпустите в одного противника две стрелы из зачарованного колчана.", "bonus_action", 600),
        _ => return None,
    };
    if requested.is_some_and(|value| !value.is_null() && value != action) {
        return None;
    }
    let volley = id == "swift-quiver";
    let support = sk_combat_content::combat_spells::canonical_combat_spell_for(source.get("spell_id"), Some(&json!("dnd_5e_2014")))
        .and_then(|card| sk_core::MechanicsSupport::of(card.get("mechanicsSupport"))).unwrap_or(sk_core::MechanicsSupport::Partial);
    Some(json!({
        "id":action, "name":name, "description":description, "category":"class",
        "target":if matches!(id, "vampiric-touch" | "grasping-vine") { "creature" } else { "enemy" }, "actionType":cost, "range":range, "iconId":id, "requiresWeapon":volley,
        "mechanicsSupport":support.as_str(), "effect":{
            "kind":if volley { "weapon_attack" } else { "spell-continuation" },
            "spell_id":id, "effect_id":source["effect_id"], "attacks":if volley {2} else {1}
        }
    }))
}

fn selected_bow(state: &Value, owner: &str, requested: Option<&Value>) -> Result<Value, Halt> {
    let owner = game::find_actor(state, owner);
    let mut bows = equipped_weapon_attacks(state, owner).into_iter().filter(|weapon| {
        weapon.profile["ammunition_catalog_id"] == ARROWS
            && !requested.is_some_and(|raw| js::truthy(Some(raw)) && raw != &weapon.item_id)
    });
    let Some(bow) = bows.next() else {
        return Err(rule("Для быстрого колчана нужен лук в руках", "SWIFT_QUIVER_BOW_REQUIRED"));
    };
    if bows.next().is_some() {
        return Err(rule("Выберите лук для залпа", "WEAPON_REQUIRED"));
    }
    Ok(Value::String(bow.item_id))
}

fn check_vine_target(state: &Value, owner: &str, target: &str, origin: Point) -> Step {
    let Some(to) = actor_point(state, target) else {
        return Err(rule("Укажите существо на карте", "INVALID_SPELL_TARGET"));
    };
    if !game::find_actor(state, target).is_some_and(game::is_living_actor) {
        return Err(rule("Лоза может притянуть только живое существо", "INVALID_SPELL_TARGET"));
    }
    if !crate::geometry::footprint::actor_footprint_visible(state, target, Some(to)) {
        return Err(rule("Цель находится в нераскрытой части карты", "TARGET_NOT_VISIBLE"));
    }
    crate::validate::spell::check_sight(state, &json!({"requiresSight":true}), owner, target)?;
    crate::geometry::forced::assert_clear_actor_trajectory(state, owner, target, actor_point(state, owner), Some(to), false)?;
    let distance = crate::geometry::footprint::distance_between_actor_positions(state, "", Some(origin), target, Some(to));
    if distance.is_none_or(|feet| feet > 30.0) {
        return Err(rule("Лоза достаёт только до 9,14 м", "TARGET_OUT_OF_RANGE"));
    }
    crate::geometry::forced::assert_clear_actor_to_point(state, target, Some(to), origin)?;
    Ok(())
}

pub(crate) fn validate_cast(state: &Value, command: &Value, id: &str) -> Step {
    let owner = js::s(command.get("actor_id"));
    match id {
        "flaming-sphere" | "dust-devil" => active_repeat::free_space(state, command),
        "telekinesis" => telekinesis::movement(state, command).map(|_| ()),
        "move-earth" => earth::plan(state, command).map(|_| ()),
        "flame-blade" => crate::spells::components::assert_free_hand_for_blade(state, &owner),
        "swift-quiver" => {
            if quiver(state, &owner).is_none() {
                return Err(rule("Нужен колчан хотя бы с одной стрелой", "SWIFT_QUIVER_AMMO_REQUIRED"));
            }
            selected_bow(state, &owner, None)?;
            Ok(())
        }
        "grasping-vine" => {
            let origin = Point::from_value(command.get("to"));
            if game::list_actors(state).into_iter().any(|actor| {
                let id = game::actor_id(actor);
                crate::tactical_geometry::actor_footprint_cells_at(state, &id, actor_point(state, &id)).contains(&origin)
            }) {
                return Err(rule("Выберите свободное место на земле для лозы", "INVALID_DESTINATION"));
            }
            if let Some(target) = command["target_ids"].get(0).and_then(Value::as_str) {
                check_vine_target(state, &owner, target, origin)?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

pub(crate) fn validate_action(state: &Value, command: &mut Value, action: &Value, target: &str) -> Result<bool, Halt> {
    let owner = js::s(command.get("actor_id"));
    match action["id"].as_str() {
        Some("eyebite-repeat") => {
            if target == owner {
                return Err(rule("Нельзя направить взгляд на себя", "INVALID_COMBAT_ACTION_TARGET"));
            }
            let source = ongoing(state, &owner).filter(|c| c["spell_id"] == "eyebite")
                .ok_or_else(|| rule::<Halt>("Разящее око уже погасло", "COMBAT_ACTION_NOT_AVAILABLE"))?;
            if game::conditions(state, target).iter().any(|c| c["id"] == "eyebite-resisted" && c["effect_id"] == source["effect_id"]) {
                return Err(rule("Эта цель уже выдержала взгляд", "EYEBITE_ALREADY_SAVED"));
            }
            if command["spell_option"].is_null() { command["spell_option"] = source["spell_option"].clone(); }
            if !matches!(command["spell_option"].as_str(), Some("asleep" | "panicked" | "sickened")) {
                return Err(rule("Выберите сон, панику или слабость", "INVALID_SPELL_OPTION"));
            }
            crate::validate::spell::check_sight(state, &json!({"requiresSight":true}), &owner, target)?;
            crate::geometry::forced::assert_clear_actor_trajectory(state, &owner, target, actor_point(state, &owner), actor_point(state, target), false)?;
        }
        Some("swift-quiver-volley") => {
            let source = ongoing(state, &owner);
            if quiver(state, &owner).is_none_or(|id| source.is_none_or(|condition| condition["source_item_id"] != id)) {
                return Err(rule("Зачарованного колчана больше нет", "SWIFT_QUIVER_AMMO_REQUIRED"));
            }
            command["item_id"] = selected_bow(state, &owner, command.get("item_id"))?;
        }
        Some("storm-sphere-bolt") => {
            active_repeat::check_bolt(state, &owner, target)?;
            return Ok(true);
        }
        Some("grasping-vine-pull") => {
            let source = ongoing(state, &owner).ok_or_else(|| rule::<Halt>("Лоза исчезла", "COMBAT_ACTION_NOT_AVAILABLE"))?;
            check_vine_target(state, &owner, target, Point::from_value(source.get("continuation_origin")))?;
            return Ok(true);
        }
        Some("flame-blade-strike" | "vampiric-touch-repeat" | flame::THROW) => {
            if action["id"] == "flame-blade-strike" {
                crate::spells::components::assert_free_hand_for_blade(state, &owner)?;
            }
            crate::geometry::forced::assert_clear_actor_trajectory(state, &owner, target, actor_point(state, &owner), actor_point(state, target), false)?;
        }
        _ => {}
    }
    Ok(false)
}

/// Начальная атака касанием проходит штатной веткой после регистрации эффекта.
pub(super) fn begin(r: &mut Resolve<'_>, cast: &Cast) -> Result<bool, crate::pause::Interrupt> {
    let id = cast.spell_id();
    if super::scout::begin(r,cast)? { return Ok(true); }
    if id == flame::SPELL {
        return Ok(flame::begin(r, cast));
    }
    let seconds = match id.as_str() {
        id if active_repeat::handles(id) => 60,
        "flame-blade" | "telekinesis" => 600,
        "move-earth" => 7200,
        "eyebite" | "far-step" | "grasping-vine" | "swift-quiver" | "vampiric-touch" => 60,
        _ => return Ok(false),
    };
    let seconds = if cast.metamagic.contains("metamagic-extended") { seconds * 2 } else { seconds };
    let slot = slot_level_of(&cast.spell, &cast.command);
    let started = crate::world_clock::world_time_seconds(&r.state);
    let mut payload = json!({
        "condition":format!("spell-effect:{id}"), "source_actor":cast.actor_id, "effect_id":cast.effect_id,
        "spell_id":id, "duration":"concentration", "slot_level":slot, "continuation_version":2,
        "spellcasting_ability":cast.spell_ability, "save_dc":cast.spell_save_dc,
        "timing_version":2, "started_at_seconds":js::num(started), "expires_at_seconds":js::num(started + seconds as f64),
        "expiry_policy":sk_combat_content::combat_spells::DND_2014_TIMED_BUFF_EXPIRY_POLICY
    });
    if active_repeat::handles(&id) { payload["cast_turn"] = json!(crate::areas::consequences::area_trigger_turn_key(&r.state)); }
    match id.as_str() {
        "telekinesis" => telekinesis::apply(r)?,
        "eyebite" => {
            payload["cast_turn"] = json!(crate::areas::consequences::area_trigger_turn_key(&r.state));
            payload["spell_option"] = cast.command["spell_option"].clone();
        }
        "move-earth" => payload["spell_option"] = cast.command["spell_option"].clone(),
        "far-step" => {},
        "grasping-vine" => payload["continuation_origin"] = cast.command["to"].clone(),
        "swift-quiver" => payload["source_item_id"] = json!(quiver(&r.state, &cast.actor_id)),
        _ => {
            payload["continuation_damage"] = if id == "flame-blade" { json!(format!("{}d6", 3 + (slot - 2) / 2)) } else { json!(cast.damage_expression) };
            payload["continuation_damage_type"] = cast.damage_type.clone();
        }
    }
    r.push_ruled(&[rule_ids::CONDITIONS, rule_ids::CONCENTRATION], "ConditionAdded", payload.clone(), json!([cast.actor_id]));
    if id == "move-earth" {
        earth::apply(r)?;
    }
    if id == "grasping-vine" {
        if let Some(target) = cast.command["target_ids"].get(0).and_then(Value::as_str) {
            pull(r, &payload, target)?;
        }
    }
    Ok(!active_repeat::handles(&id) && !matches!(id.as_str(), "eyebite" | "vampiric-touch" | "far-step"))
}

pub(crate) fn repeat(r: &mut Resolve<'_>, target_id: &str) -> Flow {
    if super::scout::card(&r.state,r.command.get("actor_id"),&js::s(r.command.get("action_id"))).is_some() { return super::scout::repeat(r); }
    let actor_id = js::s(r.command.get("actor_id"));
    let source = if matches!(r.command["action_id"].as_str(), Some(flame::THROW | flame::DISMISS)) {
        let Some(held) = flame::held(&r.state, &actor_id).cloned() else {
            return Err(rule("Пламя уже погасло", "COMBAT_ACTION_NOT_AVAILABLE"));
        };
        let dismiss = r.command["action_id"] == flame::DISMISS;
        flame::remove(r, &actor_id, &held["effect_id"], if dismiss { "dismissed" } else { "thrown" });
        if dismiss { return Ok(()); }
        held
    } else {
        let Some(source) = ongoing(&r.state, &actor_id).cloned() else {
            return Err(rule("Концентрация на заклинании закончилась", "COMBAT_ACTION_NOT_AVAILABLE"));
        };
        source
    };
    if source["spell_id"] == "telekinesis" {
        return telekinesis::apply(r);
    }
    if source["spell_id"] == "move-earth" {
        return earth::apply(r);
    }
    if source["spell_id"] == "grasping-vine" {
        return pull(r, &source, target_id);
    }
    let actor = game::find_actor(&r.state, &actor_id).cloned();
    let spell = sk_combat_content::combat_spells::canonical_combat_spell_for(source.get("spell_id"), Some(&json!("dnd_5e_2014")));
    let spell = Executable::admit(spell, "заклинания")?;
    let ability = js::s(source.get("spellcasting_ability"));
    let modifier = ability_modifier(actor.as_ref().and_then(|hero| hero["abilities"].get(&ability)));
    let attack = sk_combat_content::combat_spells::hero_spell_attack_modifier(actor.as_ref(), &ability);
    let mut cast = Cast {
        command:r.command.clone(), actor_id, actor, spell, spell_ability:ability, spell_modifier:modifier,
        spell_attack_modifier:attack, spell_save_dc:8 + attack, shillelagh_item_id:None,
        effect_id:js::s(source.get("effect_id")), affected:game::find_actor(&r.state, target_id).cloned().into_iter().collect(),
        npc_affected:Vec::new(), damage_expression:source.get("continuation_damage").cloned(), metamagic:Default::default(),
        damage_type:source["continuation_damage_type"].clone(), effective_range:Some(json!(5)),
        spell_cast_event_id:format!("spell-action:{}", js::s(r.command.get("command_id"))),
    };
    if active_repeat::handles(&cast.spell_id()) { return active_repeat::repeat(r, &mut cast, &source); }
    if source["spell_id"] == "eyebite" {
        let option = cast.command.get("spell_option").filter(|v| !v.is_null()).unwrap_or(&source["spell_option"]).clone();
        cast.command["spell_option"] = option.clone();
        cast.command["slot_level"] = source["slot_level"].clone();
        cast.spell_save_dc = js::safe_int(source.get("save_dc"), cast.spell_save_dc);
        cast.spell = Executable::admit(Some(crate::spells::slots::with_spell_option_overrides(&cast.spell, Some(&option))), "заклинания")?;
        cast.effective_range = Some(json!(60));
        return super::save::saving_throw_spell(r, &mut cast);
    }
    if source["spell_id"] == flame::SPELL {
        cast.effective_range = Some(json!(30));
        if cast.damage_type == "fire" {
            super::common::burn_flammable_areas(r, &r.state.clone(), &cast, None)?;
        }
    }
    if source["spell_id"] == "far-step" {
        return super::utility::teleport(r, &mut cast);
    }
    super::attack::spell_attack(r, &mut cast)
}

/// При панике Рывок и отход используют обычные команды с реакциями и
/// расходом скорости. Бегство оканчивается только при обоих условиях.
pub(crate) fn panic_turn(r: &mut Resolve<'_>, id: &str) -> Flow {
    r.nested_consequences_since(r.state.clone(), 0)?;
    r.nested_consequences_resolved = true;
    let state = r.project_events()?;
    let Some(fear) = game::conditions(&state, id).iter().find(|c| c["id"] == "frightened" && c["spell_id"] == "eyebite" && c["ongoing_version"] == 1) else {
        return Ok(());
    };
    let caster = js::s(fear.get("source_actor"));
    let escaped = |s: &Value| crate::targets::distance_between_actors(s, id, &caster).is_some_and(|d| d >= 60.)
        && !crate::checks::saves::fear_source_in_sight(s, id, &caster);
    if !escaped(&state) {
        let Some(actor) = game::find_actor(&state, id).filter(|a| game::is_living_actor(a)) else { return Ok(()) };
        if crate::core::incapacitating_condition_for(&state, id).is_some() { return Ok(()) }
        let speed = crate::speed::effective_speed_feet(&state, actor, id);
        if super::save::panic_destination(&state, id, &caster, (2 * speed) as f64).is_none() {
            return Ok(());
        }
        let dash = json!({"command_type":"UseCombatAction","action_id":"dash","target_id":id,"target_ids":[id]});
        if !super::control::execute(r, &state, id, "eyebite-dash", dash)? { return Ok(()) }
        let ready = r.project_events()?;
        let budget = speed + crate::speed::movement_bonus_feet(&ready, id, speed);
        if let Some(to) = super::save::panic_destination(&ready, id, &caster, budget as f64) {
            let movement = json!({"command_type":"MoveActor","to":point_json(to.position),
                "panic_path":crate::tactical_geometry::points_json(&to.path)});
            super::control::execute(r, &ready, id, "eyebite-move", movement)?;
        }
        if !escaped(&r.project_events()?) { return Ok(()) }
    }
    r.push_ruled(&[rule_ids::CONDITIONS], "ConditionRemoved",
        json!({"condition":"frightened","spell_id":"eyebite","effect_id":fear["effect_id"],"trigger":"escaped"}), json!([id]));
    Ok(())
}

fn pull(r: &mut Resolve<'_>, source: &Value, target_id: &str) -> Flow {
    let state = r.state.clone();
    let Some(target) = game::find_actor(&state, target_id) else {
        return Err(rule("Нужна цель для лозы", "INVALID_SPELL_TARGET"));
    };
    let origin = Point::from_value(source.get("continuation_origin"));
    let point = actor_point(&state, target_id);
    let dc = js::safe_int(source.get("save_dc"), 10);
    let modifier = ability_modifier(target["abilities"].get("dex"));
    let roll = r.spell_save(&state, target_id, json!({
        "ability":"dex", "modifier":modifier, "purpose":"spell_save:grasping-vine:dex",
        "difficulty":dc, "resistanceEligible":true, "visibility":r.visibility()
    }))?;
    let saved = crate::checks::saves::saving_throw_succeeded(Some(&roll), dc as f64);
    r.rolls.push(roll.clone());
    r.push_ruled(&[rule_ids::SAVING_THROW], "SpellSavingThrowResolved",
        js::spread(&roll, json!({"spell_id":"grasping-vine","ability":"dex","difficulty":dc,"saved":saved})), json!([target_id]));
    if !saved {
        let path = crate::geometry::forced::forced_pull_path(&state, target_id, Some(origin), 20.0);
        let speed = crate::speed::effective_speed_feet(&state, target, target_id);
        r.forced_spell_move(target_id, point, &path, path.len() as i64 * 5, speed,
            json!({"spell_id":"grasping-vine","phase":"combat","pulled":true,"origin":point_json(origin)}))?;
    }
    Ok(())
}
