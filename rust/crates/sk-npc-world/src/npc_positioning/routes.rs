//! Кратчайший путь по известному этажу. В журнал попадает только пройденный
//! отрезок, следующий ход заново учитывает двери, людей и опасности.

use super::*;
use std::collections::{HashMap, VecDeque};

type Cell = (i64, i64);
const SEARCH_LIMIT: usize = 4096;

pub(super) fn obstacles(map: &TacticalMap, occupied: &IndexSet<String>) -> HashSet<Cell> {
    let mut blocked: HashSet<_> = occupied.iter().filter_map(|key| {
        let (x, y) = key.split_once(',')?;
        Some((x.parse().ok()?, y.parse().ok()?))
    }).collect();
    blocked.extend(map.props.iter().filter(|prop| prop.blocks_move).flat_map(prop_cells));
    blocked
}

/// Направление обхода фиксировано. Не режем углы стен и не считаем смену
/// зоны препятствием: границу помещения определяет реальное ребро карты.
pub(super) fn path(map: &TacticalMap, start: Cell, goal: Cell, blocked: &HashSet<Cell>, unsafe_at: impl Fn(i64, i64) -> bool) -> Option<Vec<Cell>> {
    let origin = cell_at(map, start.0, start.1)?;
    if !origin.revealed || !origin.passable {
        return None;
    }
    if start == goal {
        return Some(vec![start]);
    }
    let clear = |(x, y): Cell| {
        !blocked.contains(&(x, y)) && cell_at(map, x, y).is_some_and(|c| {
            c.revealed && c.passable && c.hazard_id.is_none() && c.elevation == origin.elevation
                && c.surface == "none" && c.move_cost == 1
        }) && !unsafe_at(x, y)
    };
    if !clear(goal) {
        return None;
    }
    let mut previous = HashMap::from([(start, start)]);
    let mut queue = VecDeque::from([start]);
    while let Some((x, y)) = queue.pop_front() {
        for next in [(x, y-1), (x+1, y), (x, y+1), (x-1, y)] {
            if previous.contains_key(&next) || !clear(next)
                || movement_step_blocked(map, x, y, next.0, next.1).unwrap_or(true)
            {
                continue;
            }
            previous.insert(next, (x, y));
            if next == goal {
                let mut result = vec![goal];
                let mut cell = goal;
                while cell != start {
                    cell = previous[&cell];
                    result.push(cell);
                }
                result.reverse();
                return Some(result);
            }
            if previous.len() >= SEARCH_LIMIT {
                return None;
            }
            queue.push_back(next);
        }
    }
    None
}

pub(super) fn distance(state: &Value, map: &TacticalMap, start: Cell, goal: Cell) -> Option<usize> {
    let mut occupied = actor_occupied_cells(state);
    let location = scene_location_id(state);
    for post in world_placements(&state["npc_world"]).iter().filter(|p| p["location_id"] == location) {
        occupied.extend(placement_cells(post.get("footprint"), post));
    }
    path(map, start, goal, &obstacles(map, &occupied), |_, _| false).map(|cells| cells.len() - 1)
}

pub(super) fn events(post: &Value, path: &[Cell], budget: usize, reason: &str) -> Vec<Value> {
    let traveled = &path[..path.len().min(budget + 1)];
    let mut events: Vec<_> = traveled.windows(2).map(|pair| {
        let (x, y) = pair[0];
        let (nx, ny) = pair[1];
        json!({
            "event_type":"NpcMoved", "visibility":"gm_only", "target_ids":[post["npc_id"]],
            "payload":{
                "npc_id":post["npc_id"], "location_id":post["location_id"], "from":{"x":x,"y":y},
                "x":nx, "y":ny, "anchor_prop_id":post["anchor_prop_id"].as_str().unwrap_or_default(),
                "placement_reason":reason, "policy_id":NPC_WORLD_POLICY_ID
            }
        })
    }).collect();
    if let Some(last) = events.last_mut() {
        last["payload"]["schema_version"] = json!(2);
        last["payload"]["recent_path"] = Value::Array(traveled.iter().map(|(x,y)| json!({"x":x,"y":y})).collect());
    }
    events
}
