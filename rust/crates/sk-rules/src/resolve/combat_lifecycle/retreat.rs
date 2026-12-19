//! Отступление отряда в Асстохане. Проверяем итог движения после всех
//! прерываний. При replay достаточно уже записанных событий конца боя.
use super::{game, is_dead_hero, is_empty_hero_seat, json, Flow, Resolve, Value};
use crate::context::Context;
use crate::resolve::{api, bandit_camp};
use crate::scene::placement::scene_advance_party_ids;

pub(super) const OUTCOME: &str = "party_retreated";
const SCALE: f64 = 5. * 0.3048;
const CLEAR: f64 = 27.;
const EDGE: f64 = 12.;

// Та же точка отсчёта, что в worldCombatOrigin. Закрепляем один раз,
// иначе после переподключения карта сдвинется вслед за первым героем.
pub(super) fn world_origin(state: &Value) -> Option<Value> {
    if let Some(origin) = state.get("world_assault").and_then(|field| field.get("origin")) {
        return Some(origin.clone());
    }
    if let Some(origin) = state.get("road_fight").and_then(|field| field.get("origin")) {
        return Some(origin.clone());
    }
    if !crate::geometry::stormberg::world_surface(state) {
        return None;
    }
    scene_advance_party_ids(state).into_iter().find_map(|id| {
        let world = &state["mechanics"]["positions"][&id]["world"];
        if world["location_id"] != state["scene"]["location_id"] {
            return None;
        }
        let at = game::actor_position(state, &id)?;
        Some(
            json!({"version":1,"center":{"x":world["x"].as_f64()?,"z":world["z"].as_f64()?},
            "originCell":{"x":at.x,"y":at.y}}),
        )
    })
}

fn point(state: &Value, id: &str) -> Option<(f64, f64)> {
    let p = &state["mechanics"]["positions"][id]["combat_point"];
    if p.is_object() {
        return Some((p["x"].as_f64()?, p["z"].as_f64()?));
    }
    let p = game::actor_position(state, id)?;
    Some((p.x as f64 * SCALE, p.y as f64 * SCALE))
}

fn escaped(before: &Value, state: &Value, mover: &str) -> bool {
    let combat = game::combat(state);
    if combat["active"] != true
        || combat["reaction_window"].is_object()
        || !game::player_actor(state, mover).is_some_and(game::is_living_actor)
    {
        return false;
    }
    let enemies = state["enemies"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|enemy| game::is_living_actor(enemy))
        .map(|enemy| point(state, &game::actor_id(enemy)))
        .collect::<Option<Vec<_>>>();
    let Some(enemies) = enemies.filter(|v| !v.is_empty()) else {
        return false;
    };
    let nearest = |(x, z): (f64, f64)| {
        enemies
            .iter()
            .map(|(a, b)| (x - a).hypot(z - b))
            .fold(f64::INFINITY, f64::min)
    };
    let Some(from) = point(before, mover) else {
        return false;
    };
    let members = scene_advance_party_ids(state);
    if !members.iter().any(|id| id == mover) {
        return false;
    }
    let map = std::cell::OnceCell::new();
    members.iter().all(|id| {
        if !crate::resolve::world_assault::participates(state, id) || is_dead_hero(state, id) || is_empty_hero_seat(game::player_actor(state, id)) {
            return true;
        }
        if crate::targets::is_unstable_dying_hero(state, id) {
            return false;
        }
        let Some(to) = point(state, id) else {
            return false;
        };
        let d = nearest(to);
        if id == mover && d <= nearest(from) {
            return false;
        }
        if d >= CLEAR {
            return true;
        }
        if d < EDGE {
            return false;
        }
        let Some(at) = game::actor_position(state, id) else {
            return false;
        };
        let Some(map) = map.get_or_init(|| crate::tactical_geometry::scene_tactical_map(state))
        else {
            return false;
        };
        // На короткой оси от центра не набрать дистанцию отрыва.
        // Выход возможен только с проходимого внешнего края, не у стены.
        let on_edge =
            |i: i64, size: i64| (i == 0 || i == size - 1) && (size - 1) as f64 * SCALE < 2. * CLEAR;
        (on_edge(at.x, map.width) || on_edge(at.y, map.height))
            && sk_tactical::tactical_map::cell_at(map, at.x, at.y).is_some_and(|cell| cell.passable)
    })
}

pub(in crate::resolve) fn after_movement(r: &mut Resolve<'_>) -> Flow {
    if r.depth != 0
        || !game::combat_active(&r.state)
        || r.command["command_type"] != "MoveActor"
        || r.command["reaction_movement"] == true
        || !game::player_actor(&r.state, r.command["actor_id"].as_str().unwrap_or_default())
            .is_some_and(game::is_living_actor)
        || !(crate::geometry::stormberg::world_surface(&r.state)
            || bandit_camp::active_job(&r.state).is_some())
        || !r
            .events
            .iter()
            .any(|e| e["event_type"] == "ActorMoved" && e["actor_id"] == r.command["actor_id"])
    {
        return Ok(());
    }
    let after = r.project_events()?;
    let id = r.command["actor_id"].as_str().unwrap_or_default();
    if !escaped(&r.state, &after, id) {
        return Ok(());
    }
    let command = json!({"command_type":"EndCombat","command_id":format!("retreat:{}",r.command["command_id"]),
        "actor_id":id,"reason":OUTCOME,"house_rule_id":"skazanie:astohan-retreat-v1",
        "expected_state_version":after["state_version"]});
    let context = Context::from_json(
        &json!({"isDirector":true,"serverAuthoritativeCombat":true,"__resolve_depth":1}),
    );
    let ended = api::resolve_command_inner(&command, &after, &mut r.dice, &context, &mut *r.uuid)?;
    r.events.extend(ended.events);
    r.rolls.extend(ended.rolls);
    if after["road_fight"].is_object() || after["world_assault"].is_object() {
        // Точные позиции всего отряда уже закреплены в событии выхода.
        return Ok(());
    }
    if let Some(job) = bandit_camp::active_job(&after) {
        if let Some(map) = crate::tactical_geometry::scene_tactical_map(&after) {
            let site = &after["city_jobs"][job]["site"];
            restore_walk(
                r,
                &after,
                site,
                (map.width - 1) as f64 / 2.,
                (map.height - 1) as f64 / 2.,
            )?;
        }
    } else {
        let origin = &game::combat(&after)["world_origin"];
        let cell = &origin["originCell"];
        if let (Some(x), Some(y)) = (cell["x"].as_f64(), cell["y"].as_f64()) {
            restore_walk(r, &after, &origin["center"], x, y)?;
        }
    }
    Ok(())
}

fn restore_walk(r: &mut Resolve<'_>, camp: &Value, site: &Value, ox: f64, oy: f64) -> Flow {
    let (Some(x), Some(z)) = (site["x"].as_f64(), site["z"].as_f64()) else {
        return Ok(());
    };
    let mut city = r.project_events()?;
    for id in scene_advance_party_ids(camp) {
        let Some((u, v)) = point(camp, &id) else {
            continue;
        };
        let target = (x + u - ox * SCALE, z + v - oy * SCALE);
        let Some(world) = walk_toward(&mut city, &id, target) else {
            continue;
        };
        let payload =
            json!({"world_walk_version":1,"policy_id":"skazanie:astohan-walk-v1","world":world});
        let command = crate::core::command_with(&r.command, "actor_id", json!(id));
        r.events.push(crate::core::event_from(
            &command,
            "ActorWalkAdjusted",
            Some(payload),
            Some(&json!([id])),
        ));
    }
    Ok(())
}

// Сверяем путь с препятствиями прогулки. У первой преграды отступаем
// до последней разрешённой точки с точностью обычного шага проверки.
fn walk_toward(city: &mut Value, id: &str, target: (f64, f64)) -> Option<Value> {
    let start = &city["mechanics"]["positions"][id]["world"];
    let (x, z) = (start["x"].as_f64()?, start["z"].as_f64()?);
    let (dx, dz) = (target.0 - x, target.1 - z);
    let distance = dx.hypot(dz);
    let mut done = 0.;
    let mut step = 12_f64;
    let mut last = None;
    while done < distance && step >= 0.04 {
        let next = (done + step).min(distance);
        let input = json!({"version":1,"path":[{"x":x+dx*next/distance,"z":z+dz*next/distance}]});
        match crate::geometry::stormberg::destination(city, id, &input) {
            Ok((world, _)) if world["location_id"] == city["scene"]["location_id"] => {
                city["mechanics"]["positions"][id]["world"] = world.clone();
                last = Some(world);
                done = next;
            }
            _ => step /= 2.,
        }
    }
    last
}
