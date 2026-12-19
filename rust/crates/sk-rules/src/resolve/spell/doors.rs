//! Магия дверей PHB 2014. Игрок указывает раскрытую клетку со своей стороны
//! прохода. При нескольких створках на её рёбрах нужен точный выбор двери.

use serde_json::{json, Value};
use sk_core::{game, js};
use sk_geometry::Point;
use sk_tactical::tactical_map::{cell_at, doors_reachable_from, edge_neighbor, TacticalDoor, TacticalMap};

use super::common::Cast;
use crate::command::rules::rule_ids;
use crate::core::{command_with_rules, event_from};
use crate::executable::Executable;
use crate::geometry::forced::assert_clear_actor_to_point;
use crate::pause::{rule, Flow, Step};
use crate::resolve::{doors::action_spent, world_time::TimeAdvanceOptions, Resolve};
use crate::spells::field;
use crate::tactical_geometry::{actor_footprint_cells_at, actor_point, scene_tactical_map};

fn endpoints(door: &TacticalDoor) -> [(i64, i64); 2] {
    [(door.x, door.y), edge_neighbor(door.x, door.y, door.dir)]
}

fn accessible(state: &Value, map: &TacticalMap, actor: &str, x: i64, y: i64, range: f64) -> bool {
    let point = Point::new(x as f64, y as f64);
    cell_at(map, x, y).is_some_and(|cell| cell.revealed)
        && actor_footprint_cells_at(state, actor, None).iter().any(|from| {
            (from.x - point.x).abs().max((from.y - point.y).abs()) * 5.0 <= range
        })
        && !field::blind(state, actor)
        && !field::obscured_to(state, actor, point)
        && assert_clear_actor_to_point(state, actor, actor_point(state, actor), point).is_ok()
}

/// Проход занят, только если одно крупное существо стоит по обе стороны ребра.
pub(crate) fn check_leaf(state: &Value, door: &TacticalDoor) -> Step {
    if door.barricade().is_some() {
        return Err(rule("Сначала снимите баррикаду", "DOOR_BARRICADED"));
    }
    match door.state.as_str() {
        "closed" => Ok(()),
        "locked" => Err(rule("Сначала отоприте дверь", "DOOR_LOCKED")),
        "open" => {
            let straddles = game::list_actors(state).into_iter().any(|actor| {
                let cells = actor_footprint_cells_at(state, &game::actor_id(actor), None);
                endpoints(door).iter().all(|&(x, y)| cells.contains(&Point::new(x as f64, y as f64)))
            });
            if straddles { Err(rule("Проход занят", "DOOR_OCCUPIED")) } else { Ok(()) }
        }
        _ => Err(rule("Выломанную дверь уже не закрыть", "DOOR_BROKEN")),
    }
}

/// Проверяем до открытия окна реакции и закрепляем цель в команде.
pub(crate) fn select_target(state: &Value, command: &mut Value, spell: &Executable, range: f64) -> Step {
    let knock = spell["id"] == "knock";
    let missing = || if knock {
        rule("Здесь нет запертого замка", "NO_LOCK_TO_OPEN")
    } else {
        rule("Выберите видимую дверь", "INVALID_SPELL_DOOR")
    };
    let map = scene_tactical_map(state).ok_or_else(missing)?;
    let to = Point::from_value(command.get("to"));
    let (x, y) = (to.x as i64, to.y as i64);
    if !cell_at(&map, x, y).is_some_and(|cell| cell.revealed) {
        return Err(missing());
    }
    let requested = command.get("door_id").and_then(Value::as_str);
    let mut doors = doors_reachable_from(&map, x, y).into_iter()
        .filter(|door| requested.is_none_or(|id| id == door.id) && (!knock || door.state == "locked"));
    let door = doors.next();
    let ambiguous = || rule("В этой клетке несколько целей. Нажмите на нужную дверь или выберите другую клетку", "SPELL_DOOR_AMBIGUOUS");
    if doors.next().is_some() {
        return Err(ambiguous());
    }
    if requested.is_some() && door.is_none() {
        return Err(missing());
    }
    let mut container = None;
    if knock && requested.is_none() {
        // Контейнер может занимать непроходимую клетку. Проверяем дальность
        // и обзор до самого замка, даже если игрок нажал рядом с ним.
        let actor = js::s(command.get("actor_id"));
        let props: Vec<_> = map.props.iter().map(|prop| prop.to_json()).collect();
        for prop in map.props.iter().filter(|prop| prop.interactive) {
            let reachable = |px: i64, py: i64| (px - x).abs().max((py - y).abs()) <= 1
                && accessible(state, &map, &actor, px, py, range);
            let near = if prop.footprint.is_empty() {
                reachable(prop.x.floor() as i64, prop.y.floor() as i64)
            } else {
                prop.footprint.iter().any(|cell| reachable(cell.x, cell.y))
            };
            if !near { continue; }
            let Some(definition) = sk_tactical::scene_interactions::scene_interaction_definition(&map.seed, &props, Some(&json!(prop.id))) else { continue };
            if crate::scene::objects::scene_object_state(state, prop, &definition)["state"] == "locked" {
                if door.is_some() || container.is_some() { return Err(ambiguous()); }
                container = Some(&prop.id);
            }
        }
    }
    if let Some(door) = door {
        if knock {
            if door.barricade().is_some() { return Err(rule("Сначала снимите баррикаду", "DOOR_BARRICADED")); }
        } else {
            check_leaf(state, door)?;
            crate::resolve::doors::moving_leaves(state, &map, door)?;
        }
        command["door_id"] = json!(door.id);
    } else if let Some(id) = container {
        command["knock_prop_id"] = json!(id);
    } else {
        return Err(missing());
    }
    Ok(())
}

pub(super) fn thaumaturgy(r: &mut Resolve<'_>, cast: &Cast) -> Flow {
    let map = scene_tactical_map(&r.state);
    let Some((map, door)) = map.as_ref().and_then(|map| map.door(&js::s(cast.command.get("door_id"))).map(|door| (map, door))) else {
        return Err(rule("Выберите видимую дверь", "INVALID_SPELL_DOOR"));
    };
    change_leaf(r, map, door, "thaumaturgy")
}

pub(crate) fn mage_hand(r: &mut Resolve<'_>) -> Flow {
    let actor = js::s(r.command.get("actor_id"));
    let now = crate::world_clock::world_time_seconds(&r.state);
    if !game::uses_2014(&r.state) || !game::conditions(&r.state, &actor).iter().any(|entry| {
        entry["id"] == "mage-hand" && entry["spell_id"] == "mage-hand" && entry["source_actor"] == actor
            && js::number(entry.get("expires_at_seconds")) > now
    }) {
        return Err(rule("Сначала призовите волшебную руку", "MAGE_HAND_REQUIRED"));
    }
    if action_spent(&r.state, &actor) {
        return Err(rule("Для управления рукой нужно действие", "ACTION_SPENT"));
    }
    let map = scene_tactical_map(&r.state);
    let Some((map, door)) = map.as_ref().and_then(|map| map.door(&js::s(r.command.get("door_id"))).filter(|door| {
        endpoints(door).iter().any(|&(x, y)| accessible(&r.state, map, &actor, x, y, 30.0))
    }).map(|door| (map, door))) else {
        return Err(rule("Выберите видимую дверь в пределах 30 футов", "INVALID_SPELL_DOOR"));
    };
    check_leaf(&r.state, door)?;
    crate::resolve::doors::moving_leaves(&r.state, map, door)?;
    if r.command["intent"] != (if door.state == "open" { "close" } else { "open" }) {
        return Err(rule("Выберите открытие закрытой двери или закрытие открытой", "INVALID_DOOR_INTENT"));
    }
    let source = command_with_rules(&r.command, &[rule_ids::TURNS, rule_ids::CONDITIONS]);
    r.events.push(event_from(&source, "CombatActionUsed", Some(json!({
        "action_id": "mage-hand-door", "name": "Управление волшебной рукой", "category": "class",
        "action_type": "action", "spell_id": "mage-hand", "action_economy_version": crate::constants::ACTION_ECONOMY_EVENT_VERSION
    })), Some(&json!([actor]))));
    change_leaf(r, map, door, "mage-hand")?;
    if !game::combat_active(&r.state) {
        let options = TimeAdvanceOptions { policy_id: Some("mage-hand-round/v1".into()), ..Default::default() };
        r.append_world_time_consequences(&source, Some(&json!(6)), Some(&json!("second")), options)?;
    }
    Ok(())
}

fn change_leaf(r: &mut Resolve<'_>, map: &TacticalMap, door: &TacticalDoor, spell: &str) -> Flow {
    let opening = door.state == "closed";
    for leaf in crate::resolve::doors::moving_leaves(&r.state, map, door)? {
        let payload = json!({
            "door_id": leaf.id, "state": if opening { "open" } else { "closed" },
            "previous_state": leaf.state, "method": spell, "spell_id": spell
        });
        r.events.push(event_from(&r.command, "DoorStateChanged", Some(payload), Some(&json!([]))));
    }
    // Осматривается только то, что видно герою после изменения двери.
    if opening {
        let after = r.project_events()?;
        let actor = js::s(r.command.get("actor_id"));
        if let (Some(map), Some(at)) = (scene_tactical_map(&after), actor_point(&after, &actor)) {
            let cells = field::scouted_cells(&after, &actor, at, map);
            if !cells.is_empty() {
                r.events.push(event_from(&r.command, "AreaRevealed", Some(json!({"cells": cells})), Some(&json!([]))));
            }
        }
    }
    Ok(())
}
