//! Блоки `validateCommand`: Заклинание: магия стат-блока и `CastSpell`. Задача Р9.
//!
//! JS: `server/rules-engine.mjs`, 6733–6735, 7347–7590. Порядок блоков задаёт
//! `validate/mod.rs` (Р0); здесь — только тела.
//!
//! Блок дополняет команду на месте, как JS: выбранная ячейка
//! (`spell_slot_resource`, `slot_level`), вариант эффекта врага
//! (`spell_option`), цели области вокруг себя (`target_ids`, `target_id`) и
//! навык усиления (`spell_option`).

use serde_json::{json, Value};
use sk_core::js;
use sk_geometry::Point;

use super::Validation;
use crate::core::{condition_ids_for, target_for, unique_strings};
use crate::pause::{rule, Step};
use crate::tactical_geometry::npc_positioning::NpcTargetGeometry;
use crate::tactical_geometry::point_json;

fn at<'a>(value: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    value.and_then(Value::as_object).and_then(|map| map.get(key))
}

fn field<'a>(value: &'a Value, key: &str) -> Option<&'a Value> {
    at(Some(value), key)
}

/// `command.key = value` (команда после `normalizeCommand` — объект).
fn set_field(command: &mut Value, key: &str, value: Value) {
    if let Some(map) = command.as_object_mut() {
        map.insert(key.into(), value);
    }
}

/// `x ?? y` для полей команды.
fn nn(value: Option<&Value>) -> Option<&Value> {
    value.filter(|value| !value.is_null())
}

/// `circularLineOfEffectFor(state, origin, target, radiusFeet, aroundCorners)`
/// (10010–10020). Перенесённое тело (`areas/shape.rs`, Р1) закрыто в своём
/// модуле; здесь — та же сборка из открытых частей геометрии.
fn circular_line_of_effect_for(state: &Value, origin: Point, target: Point, radius_feet: f64, around_corners: bool) -> bool {
    let cells = crate::tactical_geometry::tactical_cell_map(state);
    if cells.is_empty() {
        return true;
    }
    let map = crate::spells::barriers::map_for(state, crate::tactical_geometry::scene_tactical_map(state), false);
    let is_open = |cell: sk_geometry::GridCell| crate::tactical_geometry::is_transparent_cell(cells.get(&crate::tactical_geometry::key_of(crate::tactical_geometry::grid_point(cell))).copied());
    let is_blocked = |from: sk_geometry::GridCell, to: sk_geometry::GridCell| crate::tactical_geometry::sight_edge_blocked(map.as_ref(), crate::tactical_geometry::grid_point(from), crate::tactical_geometry::grid_point(to));
    sk_geometry::circular_area_geometry::circular_area_line_of_effect(
        origin,
        target,
        &sk_geometry::circular_area_geometry::LineOfEffectOptions { radius_feet, spreads_around_corners: around_corners, is_open_cell: Some(&is_open), is_blocked_edge: Some(&is_blocked) },
    )
}

/// `{ ...command, target_ids: [id] }`.
fn with_single_target(command: &Value, id: &str) -> Value {
    crate::core::command_with(command, "target_ids", json!([id]))
}

/// Цель внутри выбранной области: актёр или NPC сцены.
fn selected_in_area(state: &Value, command: &Value, spell: &Value, id: &str) -> bool {
    let probe = with_single_target(command, id);
    crate::areas::shape::spell_targets_at(state, &probe, spell).iter().any(|candidate| sk_core::game::actor_id(candidate) == id)
        || crate::areas::shape::npc_spell_targets_at(state, &probe, spell).iter().any(|target| target.id() == id)
}

/// `isLivingActor(target)` для возможного отсутствия.
fn living(target: Option<&Value>) -> bool {
    target.is_some_and(sk_core::game::is_living_actor)
}

/// Открытая клетка ещё не означает, что заклинатель видит существо.
/// Для выбранных целей в области действует то же требование, что для одной цели.
pub(crate) fn check_sight(state: &Value, spell: &Value, actor_id: &str, id: &str) -> Step {
    if !js::is_true(field(spell, "requiresSight")) {
        return Ok(());
    }
    let source = condition_ids_for(state, actor_id);
    let target = condition_ids_for(state, id);
    let darkness = (source.contains("magical-darkness") || target.contains("magical-darkness"))
        && !crate::checks::saves::sees_in_magical_darkness(sk_core::game::find_actor(state, actor_id));
    let unlit = crate::spells::visibility::unlit(state, actor_id, id);
    let invisible = crate::spells::visibility::invisible_to(state, actor_id, id)
        || (sk_core::game::uses_2014(state) && id != actor_id && target.contains("shadow-of-moil"));
    let obscured = crate::spells::field::obscured_between(state, actor_id, id);
    if source.contains("blinded") || source.contains("cannot-see") || invisible || darkness || unlit || obscured {
        return Err(rule("Для этого заклинания нужно видеть выбранное существо", "SPELL_TARGET_REQUIRES_SIGHT"));
    }
    Ok(())
}

/// Блок 30 (6733–6735): магия стат-блока.
pub fn check_monster_spell(v: &mut Validation<'_>) -> Step {
    if v.command.get("command_type").and_then(Value::as_str) != Some("CastSpell") {
        return Ok(());
    }
    let actor_id = js::s(v.command.get("actor_id"));
    if sk_combat_content::combat_spells::monster_spellcasting_for(sk_core::game::find_actor(v.state, &actor_id)).is_none() {
        return Ok(());
    }
    // У всего залпа одно применение из стат-блока. Первичный разбор уже
    // проверил планировщика и записал расход. Контекст продолжения внутренний.
    if v.context.monster_volley_continuation && v.context.is_npc_scheduler() && v.context.is_true("additionalBeam") {
        return Ok(());
    }
    let extra = crate::combat::monsters::validate_monster_spell_command(&v.command, v.state, v.context)?;
    if let (Some(command), Some(extra)) = (v.command.as_object_mut(), extra.as_object()) {
        for (key, value) in extra {
            command.insert(key.clone(), value.clone());
        }
    }
    Ok(())
}

/// Блок 69 (7347–7590): заклинание (авторитетный бой).
pub fn check_cast_spell(v: &mut Validation<'_>) -> Step {
    if v.command["command_type"] == "CastSpell" && v.command["twinned"] == true
        && !(v.command["server_authoritative"] == true || v.context.truthy("serverAuthoritativeCombat")) {
        return Err(rule("Удвоение требует проверки заклинания сервером", "INVALID_METAMAGIC"));
    }
    let world = v.command.get("world_to").is_some() && v.command["command_type"] == "CastSpell";
    if world && !(v.command["server_authoritative"] == true || v.context.truthy("serverAuthoritativeCombat")) {
        return Err(rule("Нужна серверная проверка заклинания.", "WORLD_CAST_UNAVAILABLE"));
    }
    if v.command.get("command_type").and_then(Value::as_str) != Some("CastSpell") || !(js::truthy(v.command.get("server_authoritative")) || v.context.truthy("serverAuthoritativeCombat")) {
        return Ok(());
    }
    let state = v.state;
    let context = v.context;
    let actor_id = js::s(v.command.get("actor_id"));
    let actor = sk_core::game::find_actor(state, &actor_id);
    let options = json!({ "rulesetId": state.get("ruleset_id").cloned().unwrap_or(Value::Null) });
    // Ритуал (Р13): карточка может прийти и из книги заклинаний или ритуалов.
    let ritual = crate::spells::ritual::requested(&v.command);
    let scroll = crate::spells::scroll::source(state, actor, &v.command)?;
    let spell = if let Some(source) = &scroll {
        Some(source.card.clone())
    } else if sk_combat_content::combat_spells::monster_spellcasting_for(actor).is_some() {
        sk_combat_content::combat_spells::monster_combat_spell_for(actor, v.command.get("spell_id"), Some(&options))
    } else if ritual {
        crate::spells::ritual::ritual_spell_for(actor, v.command.get("spell_id"), Some(&options))
    } else {
        sk_combat_content::combat_spells::combat_spell_for(actor, v.command.get("spell_id"), Some(&options))
    };
    if !living(actor) {
        return Err(rule("Побеждённый участник не может творить заклинания", "ACTOR_DEFEATED"));
    }
    if ritual {
        crate::spells::ritual::assert_ritual_moment(state)?;
    }
    let Some(spell) = spell else { return Err(rule("Заклинание не найдено среди доступных герою", "SPELL_NOT_AVAILABLE")) };
    let spell = if sk_core::game::uses_2014(state) && spell["id"] == "produce-flame" && v.command["spell_option"] == "flame-hold" {
        if unique_strings(v.command.get("target_ids")).iter().any(|id| id != &actor_id)
            || v.command.get("target_id").and_then(Value::as_str).is_some_and(|id| !id.is_empty() && id != actor_id) {
            return Err(rule("Пламя остаётся в ладони заклинателя", "INVALID_SPELL_TARGET"));
        }
        crate::spells::slots::with_spell_option_overrides(&spell, v.command.get("spell_option"))
    } else { spell };
    if sk_ruleset::catalog_policy::active(state) {
        if let Some(hero) = sk_core::game::player_actor(state, &actor_id) {
            // Книгу подтверждает серверная черта, а не произвольное поле
            // команды. Ритуал из неё не даёт права подготовить это заклинание.
            let from_book = ritual && js::is_true(spell.get("ritualBook")) && sk_ruleset::catalog_policy::in_book(&spell);
            if !from_book && !sk_combat_content::combat_spells::core_policy::spell_allowed(hero, &js::s(v.command.get("spell_id"))) {
                return Err(rule("Это заклинание недоступно герою в базовой кампании 2014 года", "SPELL_NOT_AVAILABLE"));
            }
        }
    }
    if ritual {
        crate::spells::ritual::assert_ritual_allowed(state, actor, &spell)?;
    }
    let combat_active = js::truthy(sk_core::game::combat(state).get("active"));
    let kind = js::string(field(&spell, "kind"));
    // У «Тишины» общий вид наносящей урон области, но нет урона.
    // При встрече с живым противником сохраняется общий путь начала боя.
    let quiet_area = sk_core::game::uses_2014(state) && matches!(spell["id"].as_str(), Some("silence" | "zone-of-truth"))
        && !state.get("enemies").and_then(Value::as_array).is_some_and(|enemies| enemies.iter().any(sk_core::game::is_living_actor));
    let peaceful_cast = sk_core::game::uses_2014(state) && (matches!(spell["id"].as_str(), Some("modify-memory" | "polymorph")) || crate::spells::charm::applies(&js::s(spell.get("id"))));
    if !combat_active && !world && !quiet_area && !peaceful_cast && crate::resolve::opening_strike::HARMFUL_SPELL_KINDS.contains(&kind.as_str())
        && !crate::resolve::opening_strike::blocked_long_cast(state, &spell)
    {
        return Err(rule("Боевое заклинание требует инициативы: сначала начните бой", "COMBAT_NOT_ACTIVE"));
    }
    let action_type = field(&spell, "actionType").and_then(Value::as_str).map(str::to_owned);
    let action_type = action_type.as_deref();
    if action_type == Some("long_cast") && combat_active {
        return Err(rule("Это заклинание требует больше одного хода и в бою недоступно", "SPELL_CAST_TIME_TOO_LONG"));
    }
    let spell = crate::executable::Executable::admit(Some(spell), "заклинания")?;
    let uses_2014 = sk_core::game::uses_2014(state);
    if nn(v.command.get("beam_target_ids")).is_some()
        && !(uses_2014 && kind == "attack" && crate::spells::slots::has_multiple_beams(Some(&spell)))
    {
        return Err(rule("Это заклинание не позволяет распределять лучи", "INVALID_BEAM_TARGETS"));
    }
    if uses_2014 && action_type == Some("reaction") {
        return Err(rule("Заклинание-реакция применяется через окно реакции после подходящего события", "REACTION_NOT_AVAILABLE"));
    }
    crate::spells::components::assert_spell_components_allowed(state, actor, Some(&spell), context)?;
    let beam_or_readied = context.truthy("additionalBeam") || context.truthy("readiedRelease");
    let metamagic = condition_ids_for(state, &actor_id);
    if !beam_or_readied {
        let effective = if metamagic.contains("metamagic-quickened") && action_type == Some("action") { Some(json!("bonus_action")) } else { field(&spell, "actionType").cloned() };
        crate::spells::slots::assert_bonus_action_spell_allowed(state, &actor_id, &spell, effective.as_ref())?;
    }
    let spell_id = field(&spell, "id").and_then(Value::as_str).unwrap_or("");
    if uses_2014 && (spell_id == "confusion" || crate::spells::dominate::applies(spell_id)) && js::is_true(sk_core::game::combat(state).get("group_initiative")) {
        return Err(rule("Для этого заклинания требуется индивидуальная инициатива", "SPELL_GROUP_INITIATIVE_UNSUPPORTED"));
    }
    if uses_2014 && crate::resolve::spell::minds::applies(spell_id) { crate::resolve::spell::minds::check(state, &v.command, spell_id)?; }
    if uses_2014 && spell_id == crate::resolve::spell::contingency::SPELL {
        crate::resolve::spell::contingency::check(state, &v.command, v.context)?;
    }
    if uses_2014 && spell_id == "identify" {
        crate::spells::identification::check_target(state, &actor_id, &v.command)?;
    }
    if spell_id == "find-traps" && uses_2014
        && (metamagic.contains("blinded") || (metamagic.contains("magical-darkness") && !crate::checks::saves::sees_in_magical_darkness(actor)))
    {
        return Err(rule("Для поиска ловушек нужен обзор", "SPELL_TARGET_REQUIRES_SIGHT"));
    }
    if spell_id == crate::combat::weapons::SHILLELAGH_CONDITION {
        let item = crate::combat::weapons::combat_item_for_command(actor, v.command.get("item_id"));
        if item.is_none() || crate::combat::weapons::shillelagh_weapon_for(item).is_none() {
            return Err(rule("Для Дубинки нужно выбрать экземпляр дубинки или боевого посоха", "SHILLELAGH_WEAPON_REQUIRED"));
        }
        if !js::is_true(item.and_then(|item| item.get("equipped"))) {
            return Err(rule("Дубинка или боевой посох должны быть в руке", "SHILLELAGH_WEAPON_NOT_HELD"));
        }
    }
    let level = crate::spells::slots::spell_level(&spell);
    if ritual || scroll.is_some() {
        // Ритуал или чтение свитка не тратит ячейку и не усиливается: круг — собственный круг
        // заклинания, источник применения не выбирается.
        set_field(&mut v.command, "slot_level", Value::from(level));
        if let Some(command) = v.command.as_object_mut() {
            command.shift_remove("casting_resource");
            command.shift_remove("spell_slot_resource");
        }
    }
    let has_slot = js::truthy(field(&spell, "slotResource")) && !ritual && scroll.is_none();
    let requested_slot = nn(v.command.get("slot_level")).or_else(|| v.command.get("slotLevel")).cloned();
    let resolved_slot = if has_slot && !beam_or_readied {
        crate::spells::slots::choose_spell_slot(state, &actor_id, Some(&spell), requested_slot.as_ref(), v.command.get("casting_resource"))?
    } else {
        None
    };
    if has_slot && !beam_or_readied {
        let Some(slot) = resolved_slot.as_ref() else { return Err(rule("Нет доступной ячейки подходящего уровня", "INSUFFICIENT_RESOURCE")) };
        set_field(&mut v.command, "spell_slot_resource", Value::String(slot.resource.clone()));
        set_field(&mut v.command, "slot_level", Value::from(slot.level));
    }
    let resolved_slot_level = match resolved_slot.as_ref() {
        Some(slot) => slot.level,
        None if has_slot => {
            let requested = nn(v.command.get("slot_level")).or_else(|| v.command.get("slotLevel"));
            level.max(js::safe_int(requested, level))
        }
        None => level,
    };
    let twinned = v.command["twinned"] == true;
    if twinned {
        if !uses_2014 || ritual || scroll.is_some() || world || beam_or_readied
            || !sk_combat_content::combat_actions::TWINNED_SPELLS.contains(&spell_id)
            || !matches!(spell["target"].as_str(), Some("ally" | "enemy" | "creature"))
            || ["to", "beam_target_ids", "missile_target_ids", "door_id"].iter().any(|key| nn(v.command.get(*key)).is_some())
            || (level == 0 && requested_slot.is_some()) {
            return Err(rule("Это заклинание или способ его применения не поддерживает удвоение", "INVALID_METAMAGIC"));
        }
        if sk_core::game::player_actor(state, &actor_id).is_none()
            || sk_combat_content::combat_actions::combat_action_for(actor, Some(&json!("twinned-spell"))).is_none() {
            return Err(rule("У героя нет метамагии «Удвоенное заклинание»", "METAMAGIC_NOT_AVAILABLE"));
        }
        if metamagic.iter().any(|id| id.starts_with("metamagic-") && id != "metamagic-seeking") {
            return Err(rule("Удвоение несовместимо с уже выбранной метамагией", "INCOMPATIBLE_METAMAGIC"));
        }
        if crate::core::resource_pool(state, &actor_id, "sorcery_points", 0).current < resolved_slot_level.max(1) {
            return Err(rule("Недостаточно очков чародейства для удвоения", "INSUFFICIENT_RESOURCE"));
        }
    }
    if js::is_true(v.command.get("knock_out")) && !(kind == "attack" && field(&spell, "attackKind").and_then(Value::as_str) == Some("melee")) {
        return Err(rule("Нокаутировать можно только ближней атакой заклинанием", "KNOCKOUT_REQUIRES_MELEE_ATTACK"));
    }
    if let Some(options) = field(&spell, "spellOptions").and_then(Value::as_array).filter(|options| !options.is_empty()) {
        let chosen = js::s(v.command.get("spell_option"));
        let individual = uses_2014 && spell_id == "blindness-deafness" && crate::spells::control_wave::valid_senses(&v.command, &chosen);
        let source_option = uses_2014 && chosen.split_once('@').is_some_and(|(kind, key)| {
            !key.is_empty() && match spell_id {
                "protection-from-poison" => kind == "poisoned",
                "lesser-restoration" => options.iter().any(|entry| entry.as_str() == Some(kind)),
                "greater-restoration" => matches!(kind, "charmed" | "petrified" | "curse" | "hit-point-maximum"),
                _ => false,
            }
        });
        if !individual && !source_option && !options.iter().any(|option| option.as_str() == Some(chosen.as_str())) {
            if (sk_core::game::is_enemy_actor(state, &actor_id) || (uses_2014 && matches!(spell_id, "goodberry" | "thorn-whip" | "produce-flame" | "protection-from-poison" | "dominate-person" | "dominate-beast" | "wall-of-stone" | "wall-of-force" | "blade-barrier" | "wall-of-fire" | "wall-of-thorns"))) && nn(v.command.get("spell_option")).is_none() {
                let first = options[0].clone();
                set_field(&mut v.command, "spell_option", first);
            } else {
                return Err(rule("Для этого заклинания нужно выбрать вариант эффекта", "SPELL_OPTION_REQUIRED"));
            }
        }
    }
    let range = field(&spell, "range");
    let distant = metamagic.contains("metamagic-distant") && !(uses_2014 && matches!(spell_id, "misty-step" | "far-step"));
    let maximum_range = if distant && js::number(range) > 0.0 { js::number(range) * 2.0 } else { js::number(range) };
    if world {
        return crate::resolve::spell::world::validate(v, &spell, maximum_range);
    }
    let Some(from) = crate::tactical_geometry::actor_point(state, &actor_id) else { return Err(rule("Заклинатель должен находиться на карте", "MAP_POSITION_REQUIRED")) };
    let blind = !twinned && crate::geometry::footprint::blind_target_allowed(&v.command, context, Some(state));
    let target_kind = field(&spell, "target").and_then(Value::as_str);
    let select_in_area = js::is_true(field(&spell, "selectTargetsInArea"));
    if v.command.get("combat_point").is_some() && (target_kind != Some("point") && !(uses_2014 && spell_id == "steel-wind-strike" && v.command.get("to").is_some())) {
        return Err(rule("Это заклинание не принимает точку прицеливания", "INVALID_COMBAT_POINT"));
    }
    if crate::resolve::spell::objects::aimed(state, &spell, &v.command) {
        crate::resolve::spell::objects::target(state, &spell, &v.command, maximum_range)?;
    } else if target_kind == Some("point") {
        check_point_target(v, &spell, from, maximum_range, blind)?;
        if uses_2014 && matches!(spell_id, "thaumaturgy" | "knock") {
            crate::resolve::spell::doors::select_target(state, &mut v.command, &spell, maximum_range)?;
        }
        if uses_2014 && crate::spells::illusions::applies(spell_id) {
            crate::spells::illusions::validate(state, &v.command, spell_id, resolved_slot_level)?;
        }
        crate::spells::barriers::layout(state, &v.command, &spell)?;
    } else if target_kind == Some("self") && select_in_area {
        check_self_area_targets(v, &spell)?;
    } else if target_kind != Some("self") {
        check_creature_targets(v, &spell, from, maximum_range, resolved_slot_level, blind)?;
        if uses_2014 && spell_id == "steel-wind-strike" && nn(v.command.get("to")).is_some() {
            // Дальность ограничивает цели ударов. Точка переноса может
            // лежать ещё на клетку дальше, возле любой из выбранных целей.
            let destination = json!({"id":spell_id,"kind":"teleport","requiresSight":true});
            check_point_target(v, &destination, from, f64::INFINITY, false)?;
            let to = Point::from_value(v.command.get("to"));
            let mut ids = unique_strings(v.command.get("target_ids"));
            if ids.is_empty() { ids.push(js::s(Some(&target_for(&v.command)))); }
            let nearby = ids.iter().any(|id| {
                let target = crate::targets::spell_creature_for(state, id, &spell);
                let Some(at) = target.as_ref().and_then(|_| crate::tactical_geometry::actor_point(state, id)) else { return false };
                if let Some(aim) = crate::areas::aim::point(&v.command) {
                    return crate::areas::aim::distance(state,id,at,aim) <= 5.0;
                }
                sk_geometry::actor_footprint::footprint_distance_feet(sk_core::game::find_actor(state, &actor_id), target.as_ref(),
                    Some(&point_json(to)), Some(&point_json(at))).is_some_and(|distance| distance <= 5.0)
            });
            if !nearby {
                return Err(rule("Нужна свободная видимая клетка в 5 футах от одной из целей удара", "INVALID_DESTINATION"));
            }
        }
    }
    if uses_2014 {
        if spell_id != "conjure-volley" || !context.resumes_legacy_spell(&v.command) {
            crate::spells::ammunition::validate_choice(state, &v.command, actor, spell_id)?;
        }
        crate::resolve::spell::scout::check(state, &v.command, spell_id)?;
        crate::resolve::spell::continued::validate_cast(state, &v.command, spell_id)?;
    }
    if uses_2014 && spell_id == "modify-memory" {
        crate::spells::modify_memory::description(state, &v.command, resolved_slot_level)?;
    }
    if uses_2014 && spell_id == "aid" {
        let targets = unique_strings(v.command.get("target_ids"));
        let legacy = |id: &str| sk_core::game::conditions(state, id).iter().any(|entry| {
            sk_core::game::condition_id(entry).starts_with(crate::conditions::HIT_POINT_MAXIMUM_BONUS_CONDITION_PREFIX)
                && entry["maximum_version"] != 1
        });
        let already_aided = if targets.is_empty() {
            legacy(&js::s(Some(&target_for(&v.command))))
        } else {
            targets.iter().any(|id| legacy(id))
        };
        if already_aided {
            return Err(rule("На одной из целей действует «Подмога» из старого сохранения. Дождитесь продолжительного отдыха", "AID_ALREADY_ACTIVE"));
        }
    }
    let chosen_poison = spell_id == "protection-from-poison" && js::s(v.command.get("spell_option")).contains('@');
    if uses_2014 && (crate::spells::restoration::applies(spell_id) || chosen_poison) && !context.resumes_legacy_spell(&v.command) {
        let target = unique_strings(v.command.get("target_ids")).into_iter().next().unwrap_or_else(|| js::s(Some(&target_for(&v.command))));
        crate::spells::restoration::selected(state, &target, spell_id, &js::s(v.command.get("spell_option")))?;
    }
    if spell_id == "borrowed-knowledge" || spell_id == "skill-empowerment" {
        let skill = crate::checks::skills::canonical_skill_id(v.command.get("spell_option"));
        let skill_value = Value::String(skill.clone());
        if skill.is_empty() || sk_ruleset::character_progression::skill_ability(Some(&skill_value)).filter(|value| js::truthy(Some(value))).is_none() {
            return Err(rule("Нужно выбрать существующий навык", "SPELL_SKILL_INVALID"));
        }
        let target = if target_kind == Some("self") {
            actor
        } else {
            let first = v.command.get("target_ids").and_then(Value::as_array).and_then(|ids| ids.first()).filter(|value| !value.is_null()).cloned().unwrap_or_else(|| target_for(&v.command));
            sk_core::game::find_actor(state, &js::string(Some(&first)))
        };
        let Some(target) = target else { return Err(rule("Для усиления навыка нужна живая цель", "INVALID_SPELL_TARGET")) };
        let proficiency = crate::checks::skills::skill_proficiency_for_actor(Some(target), Some(&skill_value), Some(state));
        let proficient = js::truthy(proficiency.get("proficient"));
        if spell_id == "borrowed-knowledge" && proficient {
            return Err(rule("«Заимствованные знания» требует навыка, которым цель не владеет", "BORROWED_KNOWLEDGE_SKILL_ALREADY_PROFICIENT"));
        }
        if spell_id == "skill-empowerment" {
            if !proficient {
                return Err(rule("«Усиление навыка» требует владения выбранным навыком", "SKILL_EMPOWERMENT_REQUIRES_PROFICIENCY"));
            }
            if js::truthy(proficiency.get("expertise")) {
                return Err(rule("«Усиление навыка» нельзя наложить на уже удвоенное мастерство", "SKILL_EMPOWERMENT_EXPERTISE_BLOCKED"));
            }
            if js::number(proficiency.get("multiplier")) >= 2.0 {
                return Err(rule("Бонус мастерства этого навыка уже удвоен", "SKILL_EMPOWERMENT_ALREADY_DOUBLED"));
            }
        }
        set_field(&mut v.command, "spell_option", skill_value);
    }
    Ok(())
}

/// Заклинание в точку (7410–7456).
pub(super) fn check_point_target(v: &mut Validation<'_>, spell: &Value, from: Point, maximum_range: f64, blind: bool) -> Step {
    let state = v.state;
    let actor_id = js::s(v.command.get("actor_id"));
    let to = Point::from_value(v.command.get("to"));
    if !crate::core::is_safe_integer_f64(to.x) || !crate::core::is_safe_integer_f64(to.y) {
        return Err(rule("Нужно выбрать клетку для заклинания", "INVALID_DESTINATION"));
    }
    let precise = if v.command.get("combat_point").is_some() {
        Some(crate::areas::aim::point(&v.command).filter(|_| sk_core::game::combat_active(state))
            .ok_or_else(|| rule::<crate::pause::Halt>("Точка не соответствует позиции на поле боя", "INVALID_COMBAT_POINT"))?)
    } else { None };
    let origin = crate::geometry::footprint::combat_center(state, &actor_id, from);
    let same = precise.map_or(from == to, |aim| (aim.x-origin.x).hypot(aim.y-origin.y) < 1e-9);
    let shape = field(spell, "areaShape").and_then(Value::as_str);
    if field(spell, "areaOrigin").and_then(Value::as_str) == Some("self") && matches!(shape, Some("cone" | "cube" | "line")) && same {
        return Err(rule("Выберите направление области от заклинателя", "SPELL_DIRECTION_REQUIRED"));
    }
    let cells = crate::tactical_geometry::tactical_cell_map(state);
    let cell = cells.get(&crate::tactical_geometry::key_of(to)).copied();
    let kind = field(spell, "kind").and_then(Value::as_str);
    let spell_id = field(spell, "id").and_then(Value::as_str);
    let door_2014 = sk_core::game::uses_2014(state) && kind == Some("teleport") && spell_id == Some("dimension-door");
    if sk_core::game::uses_2014(state) && matches!(spell_id, Some("misty-step" | "far-step" | "dimension-door" | "thunder-step" | "steel-wind-strike")) && same {
        return Err(rule("Выберите другую точку для переноса", "INVALID_DESTINATION"));
    }
    if sk_core::game::uses_2014(state) && matches!(spell_id, Some("dimension-door" | "thunder-step")) {
        // Старый профиль без окна согласия не вправе перемещать другого героя.
        if crate::spells::teleport::passenger(&v.command, &actor_id).is_some() && !js::is_true(spell.get("requiresWillingTarget")) {
            return Err(rule("Для совместного переноса требуется согласие спутника", "TELEPORT_COMPANION_UNAVAILABLE"));
        }
        crate::spells::teleport::validate(state, &v.command, &actor_id)?;
    }
    if sk_core::game::uses_2014(state) && matches!(spell_id, Some("misty-step" | "far-step"))
        && (unique_strings(v.command.get("target_ids")).iter().any(|id| id != &actor_id)
            || v.command.get("target_id").and_then(Value::as_str).is_some_and(|id| !id.is_empty() && id != actor_id)) {
        return Err(rule("Сейчас можно перенести только самого заклинателя", "TELEPORT_COMPANION_UNAVAILABLE"));
    }
    let needs_empty = matches!(kind, Some("summon" | "teleport")) || field(spell, "id").and_then(Value::as_str) == Some("guardian-of-faith");
    if sk_core::game::uses_2014(state) && spell_id == Some("guardian-of-faith") {
        crate::areas::guardian::validate(state, to)?;
    } else if field(spell, "id").and_then(Value::as_str) == Some("guardian-of-faith") {
        let occupied_by_actor = sk_core::game::list_actors(state).into_iter().any(|actor| {
            sk_core::game::actor_position(state, &sk_core::game::actor_id(actor))
                .is_some_and(|position| ((position.x as f64) - to.x).abs() < f64::EPSILON && ((position.y as f64) - to.y).abs() < f64::EPSILON)
        });
        if occupied_by_actor {
            return Err(rule("Стражу нужна свободная клетка", "INVALID_DESTINATION"));
        }
    }
    // Занятая цель «Переносящей двери» — исход уже состоявшегося
    // сотворения. Проверка не раскрывает, кто или что за стеной.
    if door_2014 {
        for point in crate::tactical_geometry::actor_footprint_cells_at(state, &actor_id, Some(to)) {
            let destination = cells.get(&crate::tactical_geometry::key_of(point)).copied();
            if !crate::tactical_geometry::is_walkable_cell(destination) && destination.and_then(|tile| tile.get("type")).and_then(Value::as_str) != Some("wall") {
                return Err(rule("Для переноса нужна точка на текущей карте", "INVALID_DESTINATION"));
            }
        }
    } else if !crate::tactical_geometry::is_walkable_cell(cell) || (needs_empty && !crate::geometry::footprint::actor_footprint_fits(state, &actor_id, to, crate::geometry::footprint::FitOptions::default())) {
        return Err(rule("Выбранная клетка недоступна", "INVALID_DESTINATION"));
    }
    let without_sight = kind == Some("teleport") && field(spell, "id").and_then(Value::as_str) == Some("dimension-door");
    if !without_sight && !js::is_true(cell.and_then(|cell| cell.get("revealed"))) && !blind {
        return Err(rule("Точка находится в нераскрытой части карты", "TARGET_NOT_VISIBLE"));
    }
    let distance = sk_geometry::actor_footprint::footprint_distance_feet(sk_core::game::find_actor(state, &actor_id), Some(&json!([point_json(to)])), Some(&point_json(from)), None);
    if precise.map_or_else(|| distance.unwrap_or(0.0), |aim| crate::areas::aim::distance(state, &actor_id, from, aim)) > maximum_range {
        return Err(rule("Клетка находится вне дальности заклинания", "TARGET_OUT_OF_RANGE"));
    }
    if !without_sight {
        if js::is_true(field(spell, "requiresSight")) && (crate::spells::field::blind(state, &actor_id) || crate::spells::field::obscured_to(state, &actor_id, to)) {
            return Err(rule("Для этого заклинания нужно видеть выбранную точку", "SPELL_TARGET_REQUIRES_SIGHT"));
        }
        let visible_landing = matches!(spell_id, Some("misty-step" | "far-step" | "thunder-step" | "steel-wind-strike")) && sk_core::game::uses_2014(state);
        if let Some(aim) = precise {
            if visible_landing && !crate::spells::illumination::can_see_in_dark_zone(state, &actor_id, to) {
                return Err(rule("В точке переноса слишком темно", "SPELL_TARGET_REQUIRES_SIGHT"));
            }
            let scene = if visible_landing { crate::tactical_geometry::Scene::for_sight(state) } else { crate::tactical_geometry::Scene::new(state) };
            if !crate::areas::aim::clear(&scene, origin, aim) {
                return Err(rule("Траекторию к точке перекрывает преграда", "TRAJECTORY_BLOCKED"));
            }
        } else if visible_landing {
            if !crate::spells::illumination::can_see_in_dark_zone(state, &actor_id, to) {
                return Err(rule("В точке переноса слишком темно", "SPELL_TARGET_REQUIRES_SIGHT"));
            }
            let sight = crate::tactical_geometry::Scene::for_sight(state);
            let visible = crate::tactical_geometry::actor_footprint_cells_at(state, &actor_id, Some(from)).into_iter()
                .any(|start| !crate::tactical_geometry::trajectory_details_in(&sight, start, to).blocked);
            if !visible {
                return Err(rule("Обзор точки переноса перекрывает преграда", "TRAJECTORY_BLOCKED"));
            }
        } else if crate::areas::shape::circular_spell_geometry(spell) {
            let origin = Point::from(sk_geometry::circular_area_geometry::grid_origin_for_target_cell(to));
            let clear = crate::tactical_geometry::actor_footprint_cells_at(state, &actor_id, Some(from)).into_iter().any(|cell| circular_line_of_effect_for(state, origin, cell, 600.0, false));
            if !clear {
                return Err(rule("Траекторию к центру области перекрывает преграда", "TRAJECTORY_BLOCKED"));
            }
        } else {
            crate::geometry::forced::assert_clear_actor_to_point(state, &actor_id, Some(from), to)?;
        }
    }
    if js::is_true(at(field(spell, "createsAreaEffect"), "requiresPlants")) {
        let plants = crate::spells::field::plant_cells(state, &v.command, spell);
        if !plants.iter().any(|point| blind || cells.get(&crate::tactical_geometry::key_of(*point)).is_some_and(|cell| js::is_true(cell.get("revealed")))) {
            return Err(rule("В области нет открытых клеток с травой или кустарником", "SPELL_PLANTS_REQUIRED"));
        }
    }
    if js::is_true(field(spell, "selectTargetsInArea")) {
        let requested = if v.command.get("target_ids").and_then(Value::as_array).is_some_and(|ids| !ids.is_empty()) || matches!(v.command.get("target_ids"), Some(Value::String(text)) if !text.is_empty()) {
            unique_strings(v.command.get("target_ids"))
        } else {
            Vec::new()
        };
        let maximum = js::safe_int(field(spell, "maxTargets"), 1).max(1);
        if requested.is_empty() && !(sk_core::game::uses_2014(state) && spell_id == Some("grasping-vine")) {
            return Err(rule("Выберите хотя бы одну цель заклинания", "SPELL_TARGET_REQUIRED"));
        }
        if requested.len() as i64 > maximum {
            return Err(rule("Слишком много целей для этого уровня ячейки", "TOO_MANY_SPELL_TARGETS"));
        }
        let kind_heals = matches!(kind, Some("healing" | "buff"));
        for id in &requested {
            let target = crate::targets::spell_creature_for(state, id, spell);
            let target_state = match target.as_ref() {
                Some(_) if sk_core::game::find_actor(state, id).is_none() => crate::combat::monsters::npc_damage_context(state, id).into_owned(),
                _ => state.clone(),
            };
            let dying = target.is_some() && crate::targets::is_dying_hero(state, id) && kind_heals;
            if target.is_none() || (!living(target.as_ref()) && !dying) {
                return Err(rule("Нужна допустимая цель заклинания", "INVALID_SPELL_TARGET"));
            }
            let target_id = sk_core::game::actor_id(target.as_ref().unwrap_or(&Value::Null));
            if crate::tactical_geometry::actor_point(&target_state, &target_id).is_none() {
                return Err(rule("Цель должна находиться на карте", "MAP_POSITION_REQUIRED"));
            }
            if !selected_in_area(state, &v.command, spell, id) {
                return Err(rule("Цель находится вне области заклинания", "INVALID_SPELL_TARGET"));
            }
            check_sight(&target_state, spell, &actor_id, id)?;
        }
    }
    Ok(())
}

/// Область вокруг себя с выбором целей (7457–7478).
fn check_self_area_targets(v: &mut Validation<'_>, spell: &Value) -> Step {
    let state = v.state;
    let raw: Vec<Value> = v.command.get("target_ids").and_then(Value::as_array).cloned().unwrap_or_default();
    let requested = unique_strings(Some(&Value::Array(raw.clone())));
    let maximum = if nn(field(spell, "maxTargets")).is_none() { f64::INFINITY } else { js::safe_int(field(spell, "maxTargets"), 1).max(1) as f64 };
    if requested.is_empty() {
        return Err(rule("Выберите хотя бы одну цель заклинания", "SPELL_TARGET_REQUIRED"));
    }
    if requested.len() != raw.len() {
        return Err(rule("Нужно выбрать разные существа в области заклинания", "INVALID_SPELL_TARGET"));
    }
    if requested.len() as f64 > maximum {
        return Err(rule("Слишком много целей для этого уровня ячейки", "TOO_MANY_SPELL_TARGETS"));
    }
    for id in &requested {
        let target = sk_core::game::find_actor(state, id).cloned().or_else(|| crate::tactical_geometry::npc_positioning::npc_combat_actor_for(state, id));
        let target_state = match target.as_ref() {
            Some(_) if sk_core::game::find_actor(state, id).is_none() => crate::combat::monsters::npc_damage_context(state, id).into_owned(),
            _ => state.clone(),
        };
        let dying = target.is_some() && crate::targets::is_dying_hero(state, id);
        if target.is_none() || (!living(target.as_ref()) && !dying) {
            return Err(rule("Нужна допустимая цель заклинания", "INVALID_SPELL_TARGET"));
        }
        if crate::tactical_geometry::actor_point(&target_state, id).is_none() {
            return Err(rule("Цель должна находиться на карте", "MAP_POSITION_REQUIRED"));
        }
        if !selected_in_area(state, &v.command, spell, id) {
            return Err(rule("Цель находится вне области заклинания", "INVALID_SPELL_TARGET"));
        }
        check_sight(&target_state, spell, &js::s(v.command.get("actor_id")), id)?;
    }
    let first = requested.first().cloned().unwrap_or_default();
    set_field(&mut v.command, "target_ids", js::strings_value(requested));
    set_field(&mut v.command, "target_id", Value::String(first));
    Ok(())
}

/// Заклинание по существам (7479–7566).
fn check_creature_targets(v: &mut Validation<'_>, spell: &Value, from: Point, maximum_range: f64, slot_level: i64, blind: bool) -> Step {
    let state = v.state;
    let command = v.command.clone();
    let actor_id = js::s(command.get("actor_id"));
    let requested: Vec<String> = if command.get("target_ids").and_then(Value::as_array).is_some_and(|ids| !ids.is_empty()) || matches!(command.get("target_ids"), Some(Value::String(text)) if !text.is_empty()) {
        unique_strings(command.get("target_ids"))
    } else {
        vec![js::string(Some(&target_for(&command)))]
    };
    let level = crate::spells::slots::spell_level(spell);
    let maximum = if crate::spells::slots::has_multiple_beams(Some(spell)) {
        crate::spells::slots::beam_count_for(sk_core::game::find_actor(state, &actor_id), Some(spell), Some(&Value::from(slot_level)))
    } else {
        (js::safe_int(field(spell, "maxTargets"), 1) + (slot_level - level.max(1)).max(0) * js::safe_int(field(spell, "upcastTargetsPerLevel"), 0).max(0)).max(1)
    };
    let twinned = command["twinned"] == true;
    if twinned {
        if maximum != 1 {
            return Err(rule("На этом круге заклинание уже допускает несколько целей", "INVALID_METAMAGIC"));
        }
        if requested.len() != 2 || command["target_id"].as_str().is_some_and(|id| id != requested[0])
            || requested.iter().any(|id| sk_core::game::find_actor(state, id).is_none()) {
            return Err(rule("Для удвоения выберите двух разных существ на карте", "INVALID_SPELL_TARGETS"));
        }
    } else if requested.len() as i64 > maximum {
        return Err(rule("Слишком много целей для этого уровня ячейки", "TOO_MANY_SPELL_TARGETS"));
    }
    if let Some(raw) = nn(command.get("beam_target_ids")) {
        if sk_core::game::uses_2014(state) && spell["id"] == "steel-wind-strike" {
            return Err(rule("Каждое существо можно атаковать только один раз", "INVALID_BEAM_TARGETS"));
        }
        let Some(ids) = raw.as_array().filter(|ids| ids.len() as i64 == maximum) else {
            return Err(rule(format!("Нужно назначить цель для каждого из {maximum} лучей"), "INVALID_BEAM_TARGETS"));
        };
        if ids.iter().any(|id| !id.as_str().is_some_and(|id| requested.iter().any(|target| target == id)))
            || requested.iter().any(|target| !ids.iter().any(|id| id == target))
        {
            return Err(rule("Цели лучей должны совпадать с выбранными существами", "INVALID_BEAM_TARGETS"));
        }
        // Общий разбор начинает с первой цели, остальные лучи исполняются по порядку.
        set_field(&mut v.command, "target_ids", js::strings_value(unique_strings(Some(raw))));
        set_field(&mut v.command, "target_id", ids[0].clone());
    }
    if field(spell, "id").and_then(Value::as_str) == Some("magic-missile") {
        if let Some(raw) = command.get("missile_target_ids").filter(|value| !value.is_null()) {
            let Some(ids) = raw.as_array() else {
                return Err(rule("Нужно передать список целей дротиков", "INVALID_MISSILE_TARGETS"));
            };
            let expected = crate::spells::slots::spell_projectile_count(spell, Some(&Value::from(slot_level))) as usize;
            if ids.len() != expected {
                return Err(rule(format!("Нужно назначить ровно {expected} дротика(а)"), "INVALID_MISSILE_TARGETS"));
            }
            if ids.iter().any(|id| !requested.contains(&js::s(Some(id))) || sk_core::game::uses_2014(state) && !id.is_string()) {
                return Err(rule("Дротик назначен на непроверенную цель", "INVALID_MISSILE_TARGETS"));
            }
        }
    }
    let separation = js::safe_int(field(spell, "maxTargetSeparationFeet"), 0).max(0);
    let anchor = (field(spell, "targetSeparationAnchor").and_then(Value::as_str) == Some("primary") && separation > 0).then(|| requested.first().cloned()).flatten();
    let kind = field(spell, "kind").and_then(Value::as_str);
    let kind_heals = matches!(kind, Some("healing" | "buff"));
    let preserving = sk_core::game::uses_2014(state) && field(spell, "id").and_then(Value::as_str) == Some(crate::spells::revival::REPOSE);
    let revives = js::is_true(field(spell, "revivesDead"));
    let actor_enemy = sk_core::game::is_enemy_actor(state, &actor_id);
    let combat_active = js::truthy(sk_core::game::combat(state).get("active"));
    let target_kind = field(spell, "target").and_then(Value::as_str);
    let has_cells = !crate::tactical_geometry::tactical_cell_map(state).is_empty();
    for (index, id) in requested.iter().enumerate() {
        if crate::spells::modify_memory::resident(state, &actor_id, id, spell, maximum_range).is_some() {
            if crate::spells::field::blind(state, &actor_id) {
                return Err(rule("Нужно видеть собеседника", "SPELL_TARGET_REQUIRES_SIGHT"));
            }
            continue;
        }
        let target = crate::targets::spell_creature_for(state, id, spell);
        let target_state = match target.as_ref() {
            Some(_) if sk_core::game::find_actor(state, id).is_none() => crate::combat::monsters::npc_damage_context(state, id).into_owned(),
            _ => state.clone(),
        };
        let dying = target.is_some() && crate::targets::is_dying_hero(state, id) && kind_heals;
        if preserving {
            if let Some(result) = crate::spells::revival::check_time(state, id, true, crate::spells::ritual::requested(&command)) {
                result?;
            }
        } else if revives {
            crate::death::assert_revivable_hero(state, id, spell)?;
        }
        let Some(target) = target.filter(|target| living(Some(target)) || dying || revives || preserving) else {
            return Err(rule("Нужна допустимая цель заклинания", "INVALID_SPELL_TARGET"));
        };
        let target_id = sk_core::game::actor_id(&target);
        let hostile = sk_core::game::is_enemy_actor(state, &target_id) != actor_enemy;
        if target_kind == Some("enemy") && !hostile {
            return Err(rule("Это заклинание требует противника", "INVALID_SPELL_TARGET"));
        }
        if target_kind == Some("ally") && hostile {
            return Err(rule("Это заклинание требует союзника", "INVALID_SPELL_TARGET"));
        }
        if sk_core::game::uses_2014(state) && matches!(spell["id"].as_str(), Some("magic-weapon" | "elemental-weapon")) {
            crate::spells::strikes::weapon(state, &target, &command)?;
        }
        if sk_core::game::uses_2014(state) && spell["id"] == "mage-armor" && crate::spells::defense::armored(state, &target) {
            return Err(rule("Доспехи мага требуют цели без надетого доспеха", "SPELL_TARGET_ARMORED"));
        }
        if sk_core::game::uses_2014(state) && spell["id"] == crate::spells::warding_bond::SPELL {
            if target_id == actor_id || requested.len() != 1 {
                return Err(rule("Выберите одного другого союзника", "INVALID_SPELL_TARGET"));
            }
            if !crate::spells::warding_bond::wearing(state, Some(&target)) {
                return Err(rule("Союзник должен носить платиновое кольцо стоимостью от 50 зм", "SPELL_MATERIAL_COMPONENT_REQUIRED"));
            }
        }
        if sk_core::game::uses_2014(state) && spell["id"] == "life-transference" && target_id == actor_id {
            return Err(rule("Для передачи жизни выберите другое существо", "INVALID_SPELL_TARGET"));
        }
        let stabilizes = js::is_true(field(spell, "stabilizesDying"));
        if stabilizes && !crate::targets::is_unstable_dying_hero(state, &target_id) {
            return Err(rule("Заклинание стабилизирует только существо с 0 хитов, которое ещё совершает спасброски от смерти", "STABILIZATION_NOT_REQUIRED"));
        }
        if stabilizes {
            let creature_type = crate::spells::slots::creature_type_for(Some(&target));
            if field(spell, "immuneCreatureTypes").and_then(Value::as_array).is_some_and(|types| types.iter().any(|kind| kind.as_str() == Some(creature_type.as_str()))) {
                return Err(rule("Заклинание не действует на этот тип существ", "INVALID_SPELL_TARGET"));
            }
        }
        if !combat_active && hostile && !js::is_false(field(spell, "requiresCombatAgainstHostile")) {
            return Err(rule("Заклинание против противника требует инициативы: сначала начните бой", "COMBAT_NOT_ACTIVE"));
        }
        let Some(to) = crate::tactical_geometry::actor_point(&target_state, &target_id) else { return Err(rule("Цель должна находиться на карте", "MAP_POSITION_REQUIRED")) };
        if has_cells && !crate::geometry::footprint::actor_footprint_visible(&target_state, id, Some(to)) && !blind {
            return Err(rule("Цель находится в нераскрытой части карты", "TARGET_NOT_VISIBLE"));
        }
        let secondary = anchor.is_some() && index > 0;
        let source_id = if secondary { anchor.clone().unwrap_or_default() } else { actor_id.clone() };
        let source_position = if secondary { crate::tactical_geometry::actor_point(state, &source_id) } else { Some(from) };
        let Some(source_position) = source_position else { return Err(rule("Цель должна находиться на карте", "MAP_POSITION_REQUIRED")) };
        let distance = crate::geometry::footprint::distance_between_actor_positions(&target_state, &source_id, Some(source_position), id, Some(to));
        let distance_value = distance.unwrap_or(0.0);
        if secondary {
            if distance_value > separation as f64 {
                return Err(rule(format!("Цели должны находиться в пределах {separation} футов от первой цели"), "SPELL_TARGETS_TOO_FAR_APART"));
            }
            crate::geometry::forced::assert_clear_actor_trajectory(&target_state, &source_id, id, Some(source_position), Some(to), blind)?;
        } else {
            if distance_value > maximum_range {
                return Err(rule("Цель находится вне дальности заклинания", "TARGET_OUT_OF_RANGE"));
            }
            // Соседние клетки разделяет в том числе стена или закрытая дверь.
            if distance_value > 5.0 || field(spell, "id").and_then(Value::as_str) == Some("longstrider") || sk_core::game::uses_2014(state) || crate::spells::barriers::present(state) {
                crate::geometry::forced::assert_clear_actor_trajectory(&target_state, &source_id, id, Some(source_position), Some(to), blind)?;
            }
        }
        if secondary && sk_core::game::uses_2014(state) && spell["id"] == "green-flame-blade" {
            check_sight(&target_state, &json!({"requiresSight":true}), &actor_id, id)?;
            crate::geometry::forced::assert_clear_actor_trajectory(&target_state, &actor_id, id, Some(from), Some(to), false)?;
        }
        if twinned {
            check_sight(&target_state, &json!({"requiresSight":true}), &actor_id, id)?;
        } else {
            check_sight(&target_state, spell, &actor_id, id)?;
        }
        if sk_core::game::uses_2014(state) && spell["id"] == crate::spells::polymorph::SPELL {
            crate::spells::polymorph::check(state, &target, &command)?;
        }
        if sk_core::game::uses_2014(state) && spell["id"] == crate::resolve::spell::suggestion::SPELL {
            crate::resolve::spell::suggestion::check(state, &actor_id, id)?;
        }
        if sk_core::game::uses_2014(state) && spell["id"].as_str().is_some_and(crate::spells::dominate::applies) {
            crate::spells::dominate::check(state, &actor_id, id, &js::s(spell.get("id")))?;
        }
        if sk_core::game::uses_2014(state) && spell["id"] == crate::spells::heat_metal::SPELL {
            crate::spells::heat_metal::require_contact(state, id)?;
        }
        if sk_core::game::uses_2014(state) && matches!(spell["id"].as_str(), Some("animal-friendship" | "compulsion")) {
            let conditions = condition_ids_for(state, id);
            let source = condition_ids_for(state, &actor_id);
            let obscured = (source.contains("magical-darkness") || conditions.contains("magical-darkness"))
                && !crate::checks::saves::sees_in_magical_darkness(Some(&target));
            if !crate::spells::hearing::hears_speech(state, &actor_id, &target) {
                return Err(rule("Цель должна слышать заклинателя", "INVALID_SPELL_TARGET"));
            }
            if spell["id"] == "animal-friendship" && (!matches!(crate::spells::slots::creature_type_for(Some(&target)).as_str(), "beast" | "зверь")
                || conditions.contains("blinded") || conditions.contains("cannot-see") || crate::spells::visibility::unseen(state, id, &actor_id) || obscured)
            {
                return Err(rule("Нужен зверь, который видит и слышит заклинателя", "INVALID_SPELL_TARGET"));
            }
        }
        if sk_core::game::uses_2014(state) && matches!(field(spell, "id").and_then(Value::as_str), Some("hold-person" | "charm-person"))
            && crate::spells::slots::creature_type_for(Some(&target)) != "humanoid"
        {
            return Err(rule("Для этого заклинания нужен гуманоид", "INVALID_SPELL_TARGET"));
        }
    }
    // У прямого заклинания NPC может быть временным боевым актёром.
    // Поэтому его нет среди целей области, которые защищает spare_protected_npcs.
    if sk_core::game::uses_2014(state) && kind.is_some_and(|kind| crate::resolve::opening_strike::HARMFUL_SPELL_KINDS.contains(&kind)) {
        if let Some(refusal) = crate::society_helpers::protected_npc_harm_refusal(state, &requested) {
            return Err(refusal);
        }
    }
    if separation > 0 && anchor.is_none() {
        for first in 0..requested.len() {
            for second in first + 1..requested.len() {
                let left = &requested[first];
                let right = &requested[second];
                let distance = crate::geometry::footprint::distance_between_actor_positions(state, left, crate::tactical_geometry::actor_point(state, left), right, crate::tactical_geometry::actor_point(state, right));
                if distance.unwrap_or(0.0) > separation as f64 {
                    return Err(rule(format!("Цели должны находиться в пределах {separation} футов друг от друга"), "SPELL_TARGETS_TOO_FAR_APART"));
                }
            }
        }
    }
    Ok(())
}

