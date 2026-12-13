//! Посадка в галерее не меняет клетку, дальность и запас движения.
use super::Resolve;
use crate::core::{command_with, event_from, incapacitating_condition_for};
use crate::geometry::walk::council_layout;
use crate::pause::{rule, Flow};
use crate::tactical_geometry::{actor_footprint_cells_at, assert_clear_trajectory_in, key_of, map_step_blocked, occupied_positions, sight_edge_blocked, Scene};
use serde_json::{json, Value};
use sk_core::{game, Event};
use sk_geometry::Point;
use sk_tactical::tactical_map::{cell_at, TacticalMap};

const EVENT: &str = "CouncilSeatChanged";

fn chair(x: i64, y: i64) -> Option<&'static str> {
    match (x, y) {
        (10, 7) => Some("council-west-north"),
        (10, 9) => Some("council-west-south"),
        (13, 7) => Some("council-east-north"),
        (13, 9) => Some("council-east-south"),
        _ => None,
    }
}

fn intact(map: &TacticalMap) -> bool {
    council_layout(map) && map.prop("war-table").is_some_and(|table| !table.destructible || table.hp == 30)
}

fn able(state: &Value, id: &str) -> bool {
    game::player_actor(state, id).is_some_and(game::is_living_actor) && incapacitating_condition_for(state, id).is_none()
}

pub(super) fn operate(r: &mut Resolve<'_>, map: &TacticalMap) -> Flow {
    let state = &r.state;
    let id = r.command["actor_id"].as_str().unwrap_or_default();
    if game::combat_active(state) {
        return Err(rule("В бою нельзя сесть за стол совета", "SEAT_DURING_COMBAT"));
    }
    if !able(state, id) {
        return Err(rule("Герой не может воспользоваться стулом", "ACTOR_INCAPACITATED"));
    }
    if r.command["prop_id"] != "war-table" || state["scene"]["location_id"] != "astohan-stormberg" || !intact(map)
        || matches!(state["mechanics"]["scene_interactions"]["war-table"]["state"].as_str(), Some("burning" | "burned" | "toppled"))
    {
        return Err(rule("Здесь нет доступного стула", "SEAT_UNAVAILABLE"));
    }
    let Some(at) = game::actor_position(state, id) else {
        return Err(rule("Участник должен находиться на карте", "MAP_POSITION_REQUIRED"));
    };
    let Some(seat) = chair(at.x, at.y) else {
        return Err(rule("Подойдите к свободному стулу сбоку от стола", "SCENE_OBJECT_OUT_OF_REACH"));
    };
    let scene = Scene::new(state);
    let from = Point::new(at.x as f64, at.y as f64);
    let to = Point::new(if at.x == 10 { 11.0 } else { 12.0 }, from.y);
    let revealed = |p: Point| cell_at(map, p.x as i64, p.y as i64).is_some_and(|cell| cell.revealed)
        && scene.cell(p).is_none_or(|cell| cell["revealed"] == true);
    if !revealed(from) || !revealed(to) || actor_footprint_cells_at(state, id, None).len() != 1
        || scene.map().is_none_or(|m| map_step_blocked(m, from, to))
        || sight_edge_blocked(scene.map(), to, from) || assert_clear_trajectory_in(&scene, from, to).is_err()
    {
        return Err(rule("Здесь нет доступного стула", "SEAT_UNAVAILABLE"));
    }
    let seats = &state["mechanics"]["council_seats"];
    let sit = r.command["intent"] == "sit";
    if sit == (seats[id] == seat) {
        return Err(rule(if sit { "Вы уже сидите" } else { "Вы уже стоите" }, "SEAT_UNCHANGED"));
    }
    if sit && (occupied_positions(state, Some(id), true).contains(&key_of(from))
        || seats.as_object().is_some_and(|s| s.values().any(|other| other == seat)))
    {
        return Err(rule("Стул занят", "SEAT_OCCUPIED"));
    }
    let source = command_with(&r.command, "visibility", json!("gm_only"));
    let actor = game::player_actor(state, id).and_then(|hero| hero["character"].as_str()).filter(|name| !name.is_empty()).unwrap_or("Герой");
    let payload = json!({"policy_id":"stormberg:council-seat-v1","prop_id":"war-table","seat_id":seat,"seated":sit,"actor_name":actor});
    r.events.push(event_from(&source, EVENT, Some(payload), Some(&json!([id]))));
    Ok(())
}

/// Старые журналы не создают запись позы. Успешный микрошаг, в том числе
/// внутри одной клетки, освобождает стул только у того, кто двигался.
pub(crate) fn apply(state: &mut Value, event: &Event) {
    if event.event_type == EVENT && event.payload["policy_id"] == "stormberg:council-seat-v1" {
        let id = crate::reduce::target_of(event);
        if event.payload["seated"] == true {
            state["mechanics"]["council_seats"][id] = event.payload["seat_id"].clone();
        } else if let Some(seats) = state["mechanics"]["council_seats"].as_object_mut() {
            seats.shift_remove(&id);
        }
    }
    // Посланница присаживается прочитать письмо лишь после реального
    // шага к стулу. Ни стартовые посты, ни старые NpcMoved не меняются.
    const MIRA: &str = "astohan-mira";
    if event.event_type == "NpcMoved" && event.payload["npc_id"] == MIRA
        && matches!(event.payload["placement_reason"].as_str(), Some("council-round-v1" | "council-return-v1"))
        && event.payload["x"] == 13 && event.payload["y"] == 7
    {
        let scene = Scene::new(state);
        let from = Point::new(13.0, 7.0);
        let to = Point::new(12.0, 7.0);
        if scene.map().is_some_and(|map| intact(map) && !map_step_blocked(map, from, to)
            && cell_at(map, 12, 7).is_some_and(|c| c.revealed) && !sight_edge_blocked(Some(map), to, from))
        {
            state["mechanics"]["council_seats"][MIRA] = json!("council-east-north");
        }
    }
    let Some(seats) = state["mechanics"]["council_seats"].as_object() else { return };
    let moved = matches!(event.event_type.as_str(), "ActorMoved" | "ActorWalkAdjusted").then(|| crate::reduce::target_of(event));
    let clear = game::combat_active(state) || state["scene"]["location_id"] != "astohan-stormberg"
        || matches!(event.event_type.as_str(), "MapLevelChanged" | "SceneAdvanced" | "LocationMapImported" | "CombatStarted")
        || (event.event_type == "SceneObjectStateChanged" && event.payload["prop_id"] == "war-table" && event.payload["success"] != false)
        || event.payload["removed_prop_ids"].as_array().is_some_and(|ids| ids.iter().any(|id| id == "war-table"));
    let remove: Vec<_> = seats.iter().filter(|(id, seat)| {
        if id.as_str() == MIRA && game::player_actor(state, id).is_none() {
            return clear || (event.payload["npc_id"] == MIRA && matches!(event.event_type.as_str(), "NpcDied" | "NpcHarmed" | "NpcStanceChanged"))
                || !state["npc_world"]["placements"].as_array().is_some_and(|posts| posts.iter().any(|post| {
                    post["npc_id"] == MIRA && post["location_id"] == "astohan-stormberg" && post["x"] == 13 && post["y"] == 7
                }));
        }
        clear || moved.as_ref() == Some(*id) || !able(state, id)
            || game::actor_position(state, id).and_then(|at| chair(at.x, at.y)) != seat.as_str()
    }).map(|(id, _)| id.clone()).collect();
    if clear || seats.len() == remove.len() {
        if let Some(m) = state["mechanics"].as_object_mut() { m.shift_remove("council_seats"); }
    } else if let Some(seats) = state["mechanics"]["council_seats"].as_object_mut() {
        for id in remove { seats.shift_remove(&id); }
    }
}
