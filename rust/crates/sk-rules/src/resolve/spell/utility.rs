//! Вспомогательные заклинания. Поиск ловушек, телепорт и «Громовой шаг».
//!
//! JS: `server/rules-engine.mjs`, 18612–18645.

use serde_json::{json, Map, Value};
use sk_core::js;

use super::common::{actor_id_of, at, field, fold_but_last, hp_after_zero, payload_with, put, Cast};
use super::super::kernel::undef;
use super::super::Resolve;
use crate::checks::saves::saving_throw_succeeded;
use crate::command::rules::rule_ids;
use crate::core::{ability_modifier, spread_value};
use crate::pause::Flow;
use crate::tactical_geometry::point_json;

/// Мгновенное прорицание сообщает результат только заклинателю.
pub(super) fn divination(r: &mut Resolve<'_>, spell: &crate::executable::Executable, actor_id: &str, cast_event: &mut Value) -> Flow {
    if !sk_core::game::uses_2014(&r.state) {
        return Ok(());
    }
    match spell["id"].as_str() {
        Some("find-traps") => {
            // Не осматривает и не обезвреживает отдельные объекты.
            let range = cast_event["payload"]["range_feet"].as_f64().unwrap_or_default();
            let detected = crate::spells::senses::piercing_trap_in_sight(&r.state, actor_id, range);
            cast_event["payload"]["trap_sense"] = json!({"version":1, "danger":detected.then_some("piercing")});
        }
        Some("identify") => {
            // Закончившиеся за время сотворения чары уже не действуют.
            let state = r.project_events()?;
            cast_event["payload"]["identification"] = crate::spells::identification::report(&state, actor_id, &r.command)?;
        }
        _ => return Ok(()),
    }
    cast_event["visibility"] = json!("specific_player");
    cast_event["target_ids"] = json!([actor_id]);
    Ok(())
}

/// У каждого заклинателя может гореть только один огонёк «Света».
pub(super) fn dismiss_previous_light(r: &mut Resolve<'_>, cast: &Cast) {
    let state = r.state.clone();
    for bearer in sk_core::game::list_actors(&state) {
        let id = actor_id_of(bearer);
        for condition in sk_core::game::conditions(&state, &id) {
            if condition["id"] == "light" && condition["source_actor"] == cast.actor_id {
                let payload = json!({"condition":"light", "effect_id":condition["effect_id"], "spell_id":"light", "reason":"recast"});
                r.push_ruled(&[rule_ids::CONDITIONS], "ConditionRemoved", payload, json!([id]));
            }
        }
    }
}

/// Проверяем уже разрешённое сотворение, после возможной смены концентрации.
/// Сначала рассеивается сама «Тьма», если её накрывает «Дневной свет».
pub(super) fn resolve_lighting(r: &mut Resolve<'_>, cast: &Cast) -> Flow {
    use crate::areas::shape::{area_cells_of_in, position_in_effect_in};
    use crate::tactical_geometry::{actor_point, trajectory_details_in, Scene};

    let state = r.project_events()?;
    let scene = Scene::new(&state);
    let effects = sk_core::game::mechanics(&state).get("active_effects").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    let incoming = cast.spell_id();
    let mut ended = sk_core::indexmap::IndexSet::new();
    for darkness in effects.iter().filter(|effect| effect["spell_id"] == "darkness") {
        let dark_cast = incoming == "darkness" && darkness["effect_id"] == cast.effect_id;
        if !dark_cast && incoming == "darkness" {
            continue;
        }
        let cells = area_cells_of_in(&scene, darkness);
        let overlaps = |effect: &Value| cells.iter().any(|point| position_in_effect_in(&scene, Some(*point), effect, None));
        if js::safe_int(darkness.get("slot_level"), 2) <= 3 && effects.iter().any(|light| {
            if light["spell_id"] != "daylight" || (!dark_cast && light["effect_id"] != cast.effect_id) {
                return false;
            }
            // Дальняя полоса тусклого света тоже является частью заклинания.
            let mut dim = light.clone();
            dim["radius_feet"] = json!(120);
            overlaps(&dim)
        }) {
            if let Some(event) = crate::areas::lifecycle::end_event(&state, &cast.command, darkness, "daylight") {
                r.events.push(event);
            }
            continue;
        }
        if incoming == "daylight" {
            continue;
        }
        for light in effects.iter().filter(|effect| effect["spell_id"] == "dancing-lights") {
            let id = js::s(light.get("effect_id"));
            if (dark_cast || id == cast.effect_id) && overlaps(light) && ended.insert(id) {
                if let Some(event) = crate::areas::lifecycle::end_event(&state, &cast.command, light, "darkness") {
                    r.events.push(event);
                }
            }
        }
        for bearer in sk_core::game::list_actors(&state) {
            let id = actor_id_of(bearer);
            let Some(point) = actor_point(&state, &id) else { continue };
            for light in sk_core::game::conditions(&state, &id).iter().filter(|entry| entry["id"] == "light"
                || (entry["id"] == "faerie-fire" && js::safe_int(entry.get("slot_level"), 1) <= 2)) {
                let effect_id = js::s(light.get("effect_id"));
                if effect_id.is_empty() || (!dark_cast && effect_id != cast.effect_id) || ended.contains(&effect_id) {
                    continue;
                }
                let outline = light["id"] == "faerie-fire";
                let radius = if outline { 2.0 } else { 8.0 };
                if cells.iter().any(|cell| (cell.x - point.x).abs().max((cell.y - point.y).abs()) <= radius && !trajectory_details_in(&scene, point, *cell).blocked) {
                    if outline {
                        if let Some(event) = crate::areas::lifecycle::end_event(&state, &cast.command, light, "darkness") {
                            r.events.push(event);
                            ended.insert(effect_id);
                        }
                        continue;
                    }
                    let payload = json!({"condition":"light", "effect_id":effect_id, "spell_id":"light", "reason":"darkness"});
                    r.push_ruled(&[rule_ids::CONDITIONS], "ConditionRemoved", payload, json!([id]));
                    ended.insert(effect_id);
                }
            }
        }
    }
    Ok(())
}

/// Телепорт (18612–18645).
pub(super) fn teleport(r: &mut Resolve<'_>, cast: &Cast) -> Flow {
    let state = r.state.clone();
    let spell = cast.spell.clone();
    let command = cast.command.clone();
    let actor_id = cast.actor_id.clone();
    let spell_id = cast.spell_id();
    let to = sk_geometry::Point::from_value(command.get("to"));
    let from = crate::tactical_geometry::actor_point(&state, &actor_id);
    let instant_teleport = sk_core::game::uses_2014(&state) && matches!(spell_id.as_str(), "misty-step" | "far-step" | "dimension-door" | "thunder-step" | "steel-wind-strike");
    let passenger = if instant_teleport && matches!(spell_id.as_str(), "dimension-door" | "thunder-step") {
        crate::spells::teleport::passenger(&command, &actor_id)
    } else {
        None
    };
    let landing = passenger.and_then(|id| crate::spells::teleport::landing(&state, &actor_id, id, to));
    if instant_teleport && spell_id == "dimension-door"
        && (!crate::geometry::footprint::actor_footprint_fits(&state, &actor_id, to, Default::default()) || passenger.is_some() && landing.is_none())
    {
        // Один общий бросок. Скрытый источник препятствия не попадает в журнал.
        let roll = r.spell_roll(json!("4d6"), "spell_damage:dimension-door")?;
        r.rolls.push(roll.clone());
        r.push_die(roll.clone());
        for id in std::iter::once(actor_id.as_str()).chain(passenger) {
            let damage = r.resolve_damage_payload(&state, id, roll["total"].clone(), &json!("force"), None, None)?;
            r.push_ruled(&[rule_ids::DAMAGE], "DamageApplied", payload_with(&damage, json!({"spell_id": spell_id, "trigger": "teleport-collision"})), json!([id]));
            if hp_after_zero(&damage) {
                let before = fold_but_last(&state, &r.events)?;
                r.push_zero_hp(&before, id, &damage, false);
            }
        }
        return Ok(());
    }
    let mut travelers = vec![(actor_id.as_str(), from, to)];
    if let Some((id, arrival)) = passenger.zip(landing) {
        travelers.push((id, crate::tactical_geometry::actor_point(&state, id), arrival));
    }
    // Сначала обе фигуры меняют положение, затем срабатывают области прибытия.
    for &(id, start, end) in &travelers {
        let combat = sk_core::game::combat(&state);
        let spent = super::common::nn(at(at(combat.get("action_economy"), id), "movement_spent")).cloned().unwrap_or(json!(0));
        let movement = crate::geometry::movement::movement_for_actor(&state, id);
        let mut payload = Map::new();
        payload.insert("from".into(), super::common::point_value(start));
        payload.insert("to".into(), point_json(end));
        payload.insert("path".into(), json!([point_json(end)]));
        payload.insert("distance".into(), json!(0));
        payload.insert("movement_spent".into(), spent);
        put(&mut payload, "movement_remaining", movement.get("movement_remaining"));
        payload.insert("teleport".into(), Value::Bool(true));
        if id == actor_id && crate::areas::aim::point(&command).is_some() {
            payload.insert("combat_point_version".into(), json!(1));
            payload.insert("combat_point".into(), command["combat_point"].clone());
        }
        if instant_teleport {
            payload.insert("spend_movement".into(), Value::Bool(false));
            payload.insert("movement_cost".into(), json!(0));
            payload.insert("spell_id".into(), json!(spell_id));
        }
        let source = crate::core::command_with(&r.command, "actor_id", json!(id));
        let source = crate::core::command_with_rules(&source, &[rule_ids::TURNS]);
        r.events.push(crate::core::event_from(&source, "ActorMoved", Some(Value::Object(payload)), Some(&json!([id]))));
    }
    let Some(origin) = from else { return Ok(()) };
    if instant_teleport {
        for &(id, start, end) in &travelers {
            let landed = r.project_events()?;
            if !sk_core::game::is_enemy_actor(&landed, id) {
                if let Some(map) = crate::tactical_geometry::scene_tactical_map(&landed) {
                    let cells = crate::spells::field::scouted_cells(&landed, id, end, map);
                    if !cells.is_empty() {
                        r.push_ruled(&[rule_ids::TURNS], "AreaRevealed", json!({"cells": cells}), json!([]));
                    }
                }
            }
            let entry = r.area_entry_consequences(&landed, id, start.map(point_json).as_ref(), Some(&point_json(end)), Some("teleport-entry"))?;
            r.events.extend(entry);
            r.burning_forced_entry(id, &[end])?;
        }
    }
    if instant_teleport && spell_id == "far-step" && !sk_core::game::combat_active(&state) {
        let options = crate::resolve::world_time::TimeAdvanceOptions { policy_id: Some("far-step-round/v1".into()), ..Default::default() };
        r.append_world_time_consequences(&command, Some(&json!(6)), Some(&json!("second")), options)?;
    }
    if !js::truthy(field(&spell, "damage")) || !js::truthy(field(&spell, "saveAbility")) {
        return Ok(());
    }
    let radius = js::safe_int(field(&spell, "radius"), 10).max(5) as f64;
    let scene = crate::tactical_geometry::Scene::new(&state);
    let barriers = crate::spells::globe::barriers(&scene, &actor_id, &spell);
    let caught: Vec<Value> = sk_core::game::list_actors(&state)
        .into_iter()
        .filter(|candidate| {
            let id = actor_id_of(candidate);
            if !sk_core::game::is_living_actor(candidate) || travelers.iter().any(|(moved, _, _)| id == *moved) {
                return false;
            }
            let Some(at_point) = crate::tactical_geometry::actor_point(&state, &id) else { return false };
            if crate::spells::globe::excludes(&scene, &barriers, Some(at_point), Some(candidate)) {
                return false;
            }
            // Неизвестное расстояние — цель не в области (как у `MakeAttack`).
            crate::geometry::footprint::distance_between_actor_positions(&state, &id, Some(at_point), &cast.actor_id, Some(origin)).is_some_and(|distance| distance <= radius)
        })
        .cloned()
        .collect();
    if caught.is_empty() {
        return Ok(());
    }
    let expression = crate::spells::slots::scaled_spell_dice(Some(&spell), cast.actor.as_ref(), command.get("slot_level")).or_else(|| field(&spell, "damage").cloned()).unwrap_or(Value::Null);
    let blast = r.spell_roll(expression, &format!("spell_damage:{spell_id}"))?;
    r.rolls.push(blast.clone());
    r.push_die(blast.clone());
    let ability = js::string(field(&spell, "saveAbility"));
    let ability_value = Value::String(ability.clone());
    for target in caught {
        let target_id = actor_id_of(&target);
        let mut options = Map::new();
        options.insert("ability".into(), ability_value.clone());
        options.insert("modifier".into(), Value::from(ability_modifier(at(target.get("abilities"), &ability))));
        options.insert("purpose".into(), Value::String(format!("spell_save:{spell_id}:{ability}")));
        options.insert("visibility".into(), undef(command.get("visibility")));
        let save = r.spell_save(&state, &target_id, Value::Object(options))?;
        let saved = saving_throw_succeeded(Some(&save), cast.spell_save_dc as f64);
        r.rolls.push(save.clone());
        let mut resolved = spread_value(Some(&save));
        put(&mut resolved, "spell_id", field(&spell, "id"));
        resolved.insert("ability".into(), ability_value.clone());
        resolved.insert("difficulty".into(), Value::from(cast.spell_save_dc));
        resolved.insert("saved".into(), Value::Bool(saved));
        r.push_ruled(&[rule_ids::SAVING_THROW], "SpellSavingThrowResolved", Value::Object(resolved), json!([target_id]));
        let amount = crate::checks::saves::spell_damage_after_save(&state, &target_id, Some(&ability_value), saved, js::truthy(field(&spell, "halfOnSave")), blast.get("total"));
        if amount <= 0 {
            continue;
        }
        let payload = r.resolve_damage_payload(&state, &target_id, Value::from(amount), &cast.damage_type.clone(), None, None)?;
        let mut extra = Map::new();
        put(&mut extra, "spell_id", field(&spell, "id"));
        extra.insert("saved".into(), Value::Bool(saved));
        r.push_ruled(&[rule_ids::DAMAGE], "DamageApplied", payload_with(&payload, Value::Object(extra)), json!([target_id]));
        if hp_after_zero(&payload) {
            let before = fold_but_last(&state, &r.events)?;
            r.push_zero_hp(&before, &target_id, &payload, false);
        }
    }
    Ok(())
}
