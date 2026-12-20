//! Вертикальное перемещение PHB 2014. Высота измеряется от поверхности
//! клетки. Горизонтальные препятствия остаются непроходимыми на любой высоте.
use super::super::Resolve;
use super::common::{hp_after_zero, Cast};
use crate::command::rules::rule_ids;
use crate::pause::{rule, Flow};
use crate::tactical_geometry::{actor_point, Scene};
use serde_json::{json, Value};
use sk_core::{game, js};

pub(crate) fn height(state: &Value, id: &str) -> i64 {
    game::mechanics(state)["positions"][id]["altitude_ft"]
        .as_i64()
        .unwrap_or(0)
        .clamp(0, 60)
}

fn ceiling(state: &Value, id: &str) -> i64 {
    let Some(point) = actor_point(state, id) else {
        return 0;
    };
    clearance(state, id, &Scene::new(state), point)
}

pub(crate) fn path(state: &Value, id: &str, path: &[sk_geometry::Point]) -> Flow {
    let h = height(state, id);
    if h > 0 {
        let scene = Scene::new(state);
        if path.iter().any(|&p| clearance(state, id, &scene, p) < h) {
            return Err(rule("Для пролёта не хватает высоты", "FLIGHT_NO_CLEARANCE"));
        }
    }
    Ok(())
}

fn clearance(state: &Value, id: &str, scene: &Scene<'_>, point: sk_geometry::Point) -> i64 {
    let room = &state["scene"];
    if let Some(ft) = room["ceiling_ft"].as_i64() {
        return ((ft.clamp(5, 65) - 5) / 5) * 5;
    }
    let interior = scene.map().is_some_and(|map| {
        crate::tactical_geometry::map_cell_at(map, point.x, point.y).is_some_and(|cell| {
            !cell.zone.is_empty()
                && map
                    .zones
                    .iter()
                    .any(|zone| zone.id == cell.zone && zone.kind == "interior")
        })
    });
    if interior
        || room["indoor"] == true
        || matches!(room["kind"].as_str(), Some("interior" | "dungeon" | "cave"))
        || sk_director::adventure_director::scene_level_index(state) != 0
        || crate::geometry::stormberg::under_roof(state, id, point)
    {
        return 0;
    }
    60
}

pub(crate) fn check_cast(state: &Value, actor: &str, target: &str, spell: &str) -> Flow {
    if !game::combat_active(state) || ceiling(state, target) == 0 {
        return Err(rule(
            "Нужна открытая площадка в бою с запасом высоты",
            "FLIGHT_NO_CLEARANCE",
        ));
    }
    if spell == "fly" && game::is_enemy_actor(state, actor) != game::is_enemy_actor(state, target) {
        return Err(rule(
            "Для Полёта нужно согласное существо",
            "FLIGHT_UNWILLING",
        ));
    }
    if actor != target
        && (!crate::reactions::readied_source_visible(
            state,
            actor,
            target,
            actor_point(state, target),
        ) || crate::targets::distance_between_actors(state, actor, target)
            .is_none_or(|d| d > if spell == "fly" { 5.0 } else { 60.0 }))
    {
        return Err(rule(
            "Цель не видна или слишком далеко",
            "FLIGHT_OUT_OF_RANGE",
        ));
    }
    if game::has_condition(state, target, "levitating")
        || game::has_condition(state, target, "magic-flight")
    {
        return Err(rule(
            "На цель уже действует магический подъём",
            "ALREADY_FLYING",
        ));
    }
    if spell == "levitate" {
        let entity = game::find_actor(state, target).unwrap_or(&Value::Null);
        let heavy = entity["weight_lb"]
            .as_f64()
            .or_else(|| entity["weightLb"].as_f64())
            .map_or_else(
                || {
                    matches!(
                        entity["size"].as_str(),
                        Some(
                            "large" | "huge" | "gargantuan" | "Большой" | "Огромный" | "Громадный"
                        )
                    ) || entity["footprint"]["size"].as_i64().unwrap_or(1) > 1
                },
                |lb| lb > 500.,
            );
        if heavy {
            return Err(rule("Цель слишком тяжела для Левитации", "LEVITATE_WEIGHT"));
        }
    }
    Ok(())
}

pub(super) fn lift(r: &mut Resolve<'_>, cast: &Cast) -> Flow {
    let state = r.project_events()?;
    for actor in &cast.affected {
        let id = game::actor_id(actor);
        if game::conditions(&state, &id)
            .iter()
            .any(|e| e["id"] == "levitating" && e["effect_id"] == cast.effect_id)
        {
            move_to(r, &state, &id, 20.min(ceiling(&state, &id)), 0, "levitate")?;
        }
    }
    Ok(())
}

fn control(state: &Value, actor: &str, action: &str) -> Option<(String, i64, bool)> {
    if !game::uses_2014(state) || !game::combat_active(state) {
        return None;
    }
    let sign = match action {
        "ascend" | "lift-higher" => 1,
        "descend" | "lower-gently" => -1,
        _ => return None,
    };
    if matches!(action, "ascend" | "descend") {
        if game::has_condition(state, actor, "magic-flight")
            || game::conditions(state, actor)
                .iter()
                .any(|e| e["id"] == "levitating" && e["source_actor"] == actor)
        {
            return Some((actor.to_string(), sign * 5, false));
        }
    } else {
        for entity in game::list_actors(state) {
            let id = game::actor_id(entity);
            if id != actor
                && game::conditions(state, &id)
                    .iter()
                    .any(|e| e["id"] == "levitating" && e["source_actor"] == actor)
            {
                return Some((id, sign * 20, true));
            }
        }
    }
    None
}

pub(crate) fn card(state: &Value, actor: &str, action: &str) -> Option<Value> {
    if action == "dismiss-flight" && game::combat_active(state) && game::uses_2014(state) {
        let effect = &game::mechanics(state)["concentration"][actor]["effect_id"];
        if effect.is_string()
            && game::list_actors(state).iter().any(|target| {
                game::conditions(state, &game::actor_id(target))
                    .iter()
                    .any(|e| {
                        e["source_actor"] == actor
                            && e["effect_id"] == *effect
                            && matches!(e["id"].as_str(), Some("magic-flight" | "levitating"))
                    })
            })
        {
            return Some(
                json!({"id":action,"name":"Прекратить подъём","category":"common","target":"self","range":0,
                "exploration":"combat-only","mechanicsSupport":"verified","actionType":"free",
                "effect":{"kind":"dismiss-flight","effect_id":effect}}),
            );
        }
    }
    let (_, d, remote) = control(state, actor, action)?;
    Some(
        json!({"id":action,"name":if d>0{"Поднять выше"}else{"Опустить ниже"},"category":"common","target":"self","range":0,"exploration":"combat-only","mechanicsSupport":"partial","supportNote":"Изменение высоты в бою до 18 м.","actionType":if remote{"action"}else{"free"},"effect":{"kind":"change-altitude"}}),
    )
}

fn move_to(r: &mut Resolve<'_>, state: &Value, id: &str, to: i64, cost: i64, reason: &str) -> Flow {
    let saved = &game::mechanics(state)["positions"][id];
    let from = if saved.is_object() {
        saved.clone()
    } else {
        super::common::point_value(actor_point(state, id))
    };
    let mut end = from.clone();
    if !end.is_object() {
        return Ok(());
    }
    if to > 0 {
        end["altitude_ft"] = json!(to)
    } else {
        end.as_object_mut().unwrap().remove("altitude_ft");
    }
    let movement = crate::geometry::movement::movement_for_actor(state, id);
    let spent = movement["movement_spent"].as_f64().unwrap_or_default() + cost as f64;
    let left = (movement["movement_remaining"].as_f64().unwrap_or_default() - cost as f64).max(0.);
    let mut payload = json!({"altitude_version":1,"from":from,"to":end,"path":[],"distance":(height(state,id)-to).abs(),"movement_cost":cost,"movement_spent":js::num(spent),"movement_remaining":js::num(left),"spend_movement":cost>0,"trigger":reason});
    if from["combat_point"].is_object() {
        payload["combat_point_version"] = json!(2);
        payload["combat_point"] = from["combat_point"].clone();
    }
    r.push_ruled(&[rule_ids::TURNS], "ActorMoved", payload, json!([id]));
    if game::mechanics(state)["active_effects"]
        .as_array()
        .is_some_and(|effects| {
            effects
                .iter()
                .any(|effect| effect.get("area_height_feet").is_some())
        })
    {
        let landed = r.project_events()?;
        let entry = r.altitude_entry(state, &landed, id, &from, &end)?;
        r.events.extend(entry);
    }
    Ok(())
}

pub(crate) fn change(r: &mut Resolve<'_>, actor: &str, action: &str) -> Flow {
    let state = r.state.clone();
    let Some((id, d, remote)) = control(&state, actor, action) else {
        return Err(rule("Подъём недоступен", "FLIGHT_NOT_ACTIVE"));
    };
    let before = height(&state, &id);
    let to = (before + d).clamp(0, ceiling(&state, &id));
    if before == to || (to - before).signum() != d.signum() {
        return Err(rule("Достигнута граница высоты", "ALTITUDE_LIMIT"));
    }
    if remote
        && (crate::targets::distance_between_actors(&state, actor, &id).is_none_or(|v| v > 60.)
            || !crate::reactions::readied_source_visible(
                &state,
                actor,
                &id,
                actor_point(&state, &id),
            ))
    {
        return Err(rule(
            "Цель Левитации вне досягаемости",
            "FLIGHT_OUT_OF_RANGE",
        ));
    }
    let cost = if remote { 0 } else { (to - before).abs() };
    let economy = &game::combat(&state)["action_economy"][&id];
    if !remote
        && game::has_condition(&state, &id, "levitating")
        && economy["levitation_spent"].as_i64().unwrap_or(0) + cost > 20
    {
        return Err(rule("Левитация допускает до 6 м за ход", "LEVITATE_LIMIT"));
    }
    if !remote
        && crate::geometry::movement::movement_for_actor(&state, &id)["movement_remaining"]
            .as_f64()
            .unwrap_or(0.)
            < cost as f64
    {
        return Err(rule(
            "Не хватает движения для смены высоты",
            "ALTITUDE_MOVEMENT",
        ));
    }
    move_to(
        r,
        &state,
        &id,
        to,
        cost,
        if game::has_condition(&state, &id, "levitating") {
            "levitate"
        } else {
            "fly"
        },
    )
}

pub(crate) fn settle(r: &mut Resolve<'_>) -> Flow {
    if r.depth != 0
        || !game::uses_2014(&r.state)
        || !game::mechanics(&r.state)["positions"]
            .as_object()
            .is_some_and(|p| {
                p.values()
                    .any(|v| v["altitude_ft"].as_i64().is_some_and(|n| n > 0))
            })
    {
        return Ok(());
    }
    let extra =
        super::super::post::concentration_reconciliation_events(&r.state, &r.command, &r.events)?;
    r.events.extend(extra);
    let state = r.project_events()?;
    let old_window = game::combat(&r.state)["reaction_window"].clone();
    for actor in game::list_actors(&state) {
        let id = game::actor_id(actor);
        let h = height(&state, &id);
        if h == 0
            || game::has_condition(&state, &id, "magic-flight")
            || game::has_condition(&state, &id, "levitating")
        {
            continue;
        }
        let gentle = game::has_condition(&r.state, &id, "levitating");
        let answer = old_window["trigger"] == "fall"
            && old_window["target_id"] == id
            && r.events.iter().any(|e| {
                e["event_type"] == "ReactionWindowClosed" && e["payload"]["id"] == old_window["id"]
            });
        let saved = answer && r.command["action_id"] == "cast:feather-fall";
        if !gentle && !answer && game::combat_active(&state) {
            if game::combat(&state)["reaction_window"].is_object() {
                return Ok(());
            }
            if let Some((caster, option)) = crate::reactions::feather_fall(&state, &id) {
                let payload = json!({"id":format!("reaction:{}:fall:{}",js::s(r.command.get("command_id")),id),"trigger":"fall","actor_id":caster,"source_actor_id":id,"target_id":id,"action_ids":["cast:feather-fall"],"action_options":[option],"altitude_ft":h});
                r.push_ruled(
                    &[rule_ids::REACTION],
                    "ReactionWindowOpened",
                    payload,
                    json!([caster]),
                );
                return Ok(());
            }
        }
        move_to(
            r,
            &state,
            &id,
            0,
            0,
            if gentle {
                "levitate-end"
            } else if saved {
                "feather-fall"
            } else {
                "fall"
            },
        )?;
        if gentle || saved || h < 10 {
            continue;
        }
        let state = r.project_events()?;
        let roll = r.roll_dice(
            json!(format!("{}d6", (h / 10).min(20))),
            "fall:damage",
            json!(id),
            r.visibility(),
        )?;
        r.rolls.push(roll.clone());
        r.push_die(roll.clone());
        let mut damage = r.resolve_damage_payload(
            &state,
            &id,
            roll["total"].clone(),
            &json!("bludgeoning"),
            None,
            Some(&json!({"kind":"fall","magical":false})),
        )?;
        damage["trigger"] = json!("fall");
        damage["height_ft"] = json!(h);
        r.push_ruled(
            &[rule_ids::DAMAGE],
            "DamageApplied",
            damage.clone(),
            json!([id]),
        );
        if hp_after_zero(&damage) {
            r.push_zero_hp(&state, &id, &damage, false)
        }
        if js::safe_int(damage.get("applied_amount"), 0)
            + js::safe_int(damage.get("temporary_hp_absorbed"), 0)
            > 0
            && !game::has_condition(&state, &id, "prone")
        {
            r.push_ruled(
                &[rule_ids::CONDITIONS],
                "ConditionAdded",
                json!({"condition":"prone","duration":null,"trigger":"fall"}),
                json!([id]),
            );
        }
    }
    Ok(())
}
