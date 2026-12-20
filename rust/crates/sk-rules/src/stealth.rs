//! Домашнее правило. Часовой обращён к центру поля, а в центре — на юг.
//! Направление не зависит от координат скрытого героя или зрителя.
use crate::checks::saves::{hidden_stealth_total, passive_perception};
use crate::geometry::stormberg::{magic, residents};
use crate::spells::{field, illumination, visibility};
use crate::tactical_geometry::{self as grid, Scene};
use serde_json::Value;
use sk_core::game;
use sk_geometry::Point;
use sk_world_time::weather;

pub const RULE: &str = "skazanie:stealth-cones-v1";

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use sk_tactical::tactical_map as tm;

    fn hall(light: &str, wall: bool) -> Value {
        let mut map = tm::create_tactical_map(&tm::TacticalMapOptions {
            width: 13,
            height: 7,
            ..Default::default()
        })
        .unwrap();
        tm::add_zone(
            &mut map,
            &json!({"id":"hall","kind":"interior","lightLevel":light}),
        )
        .unwrap();
        for y in 0..7 {
            for x in 0..13 {
                tm::set_cell(
                    &mut map,
                    x,
                    y,
                    &tm::CellPatch {
                        passable: Some(true),
                        zone: Some("hall"),
                        ..Default::default()
                    },
                )
                .unwrap();
            }
        }
        if wall {
            tm::set_edge_json(
                &mut map,
                3,
                3,
                4,
                3,
                &json!({"kind":"wall","blocksSight":true}),
            )
            .unwrap();
        }
        json!({"ruleset_id":"dnd_5e_2014","scene":{"map":tm::serialize_tactical_map(&map).unwrap()},
            "players":[{"id":"hero","x":5,"y":3,"hp":8}],
            "enemies":[{"id":"eye","x":2,"y":3,"hp":8,"alive":true,"abilities":{"wis":14}}]})
    }

    #[test]
    fn cone_loses_sight_behind_walls_in_darkness_and_at_the_back() {
        let mut state = hall("bright", false);
        assert!(observed_by(&state, "hero", "eye"));
        assert!(!observed_by(&hall("dark", false), "hero", "eye"));
        assert!(!observed_by(&hall("bright", true), "hero", "eye"));
        state["players"][0]["x"] = json!(1);
        assert!(!observed_by(&state, "hero", "eye"));
    }

    #[test]
    fn a_safe_destination_does_not_erase_a_close_pass() {
        let state = hall("bright", false);
        assert!(detected(&state, "hero", 12., &[]));
        assert!(!detected(&state, "hero", 13., &[]));
        assert!(!detected(&hall("dim", false), "hero", 12., &[]));
        assert!(detected(
            &state,
            "hero",
            25.,
            &[Point::new(3., 3.), Point::new(2., 2.)]
        ));
        assert!(!detected(&state, "hero", 5., &[Point::new(1., 3.)]));
    }

    #[test]
    fn patrol_can_spot_a_stationary_hero_only_on_its_actual_path() {
        let mut state = hall("bright", false);
        state["mechanics"]["conditions"]["hero"] = json!([{"id":"hidden","check_total":25}]);
        let movement = |x: i64| json!({"event_type":"ActorMoved","target_ids":["eye"],"payload":{"to":{"x":x,"y":3}}});
        assert!(revealed_on_path(
            &state,
            "hero",
            &[movement(4)],
            &Value::Null
        ));
        assert!(!revealed_on_path(
            &state,
            "hero",
            &[movement(3)],
            &Value::Null
        ));
    }

    #[test]
    fn residents_on_a_different_floor_cannot_see_the_hero() {
        let state = json!({"scene":{"location_id":"astohan-stormberg"}});
        let eye = json!({"x":1002.5,"z":174,"floor":0,"location_id":"astohan-stormberg"});
        let mut target = eye.clone();
        target["z"] = json!(174.5);
        assert!(world_sees(&state, "watch", &eye, &target));
        target["floor"] = json!(1);
        assert!(!world_sees(&state, "watch", &eye, &target));
    }
}

fn cone(dx: f64, dy: f64, fx: f64, fy: f64) -> bool {
    let (fx, fy) = if fx == 0. && fy == 0. {
        (0., 1.)
    } else {
        (fx, fy)
    };
    dx * fx + dy * fy >= (dx * fy - dy * fx).abs()
}

fn awake(state: &Value, id: &str) -> bool {
    !field::blind(state, id)
        && ![
            "dead",
            "unconscious",
            "stunned",
            "paralyzed",
            "petrified",
            "incapacitated",
        ]
        .iter()
        .any(|c| game::has_condition(state, id, c))
}

fn sees(scene: &Scene<'_>, id: &str, actor: &str, from: Point, to: Point) -> bool {
    let state = scene.state;
    let Some(map) = scene.map() else { return false };
    let dx = to.x - from.x;
    let dy = to.y - from.y;
    if dx.hypot(dy) > 8.
        || !cone(
            dx,
            dy,
            (map.width - 1) as f64 / 2. - from.x,
            (map.height - 1) as f64 / 2. - from.y,
        )
        || visibility::invisible_to(state, id, actor)
        || game::has_condition(state, actor, "shadow-of-moil")
        || !illumination::can_see_in_dark_zone_in(scene, id, to)
        || field::obscured_to(state, id, to)
    {
        return false;
    }
    let mut previous = from;
    for cell in grid::line_cells(from, to) {
        if grid::sight_edge_blocked(Some(map), previous, cell)
            || !grid::is_transparent_map_cell(grid::map_cell_at(map, cell.x, cell.y).as_ref())
        {
            return false;
        }
        previous = cell;
    }
    true
}

fn world_sees(state: &Value, id: &str, eye: &Value, target: &Value) -> bool {
    let night = weather::time_of_day_of(weather::elapsed_minutes_of(state)) == "night";
    let Some(distance) = magic::distance_feet(eye, target) else {
        return false;
    };
    let range = if night { 20. } else { 40. };
    if distance > range {
        return false;
    }
    // У собеседника житель поворачивает голову к герою. Дальше
    // сторожит только патруль по направлению своего маршрута.
    if distance * 0.3048 > 2.8 {
        let Some((fx, fy)) = residents::patrol_facing(state, id) else {
            return false;
        };
        if !cone(
            target["x"].as_f64().unwrap_or_default() - eye["x"].as_f64().unwrap_or_default(),
            target["z"].as_f64().unwrap_or_default() - eye["z"].as_f64().unwrap_or_default(),
            fx,
            fy,
        ) {
            return false;
        }
    }
    magic::hits(eye, target, range, false)
}

/// Проверка очевидца выполняется только сервером. Список постов и итог
/// Скрытности не попадают в клиентскую подсказку.
pub fn observed_by(state: &Value, actor: &str, npc: &str) -> bool {
    if !awake(state, npc) || visibility::invisible_to(state, npc, actor) {
        return false;
    }
    if let Some(target) = magic::position(state, actor) {
        return residents::active_position(state, npc)
            .is_some_and(|eye| world_sees(state, npc, &eye, &target));
    }
    let Some(target) = grid::actor_point(state, actor) else {
        return false;
    };
    let origin = grid::actor_point(state, npc).or_else(|| {
        let p = grid::npc_positioning::npc_placement_for(state, npc, None)?;
        Some(Point::new(p["x"].as_f64()?, p["y"].as_f64()?))
    });
    origin.is_some_and(|p| sees(&Scene::for_sight(state), npc, actor, p, target))
}

fn spots(scene: &Scene<'_>, enemy: &Value, actor: &str, total: f64, eye: Point, p: Point) -> bool {
    let Some(id) = enemy["id"].as_str() else {
        return false;
    };
    let state = scene.state;
    if enemy["alive"] == false
        || enemy["hp"].as_i64().is_some_and(|hp| hp <= 0)
        || !awake(state, id)
    {
        return false;
    }
    let passive = passive_perception(Some(enemy), Some(state));
    let close = (eye.x - p.x).hypot(eye.y - p.y) <= 1.5;
    (close
        || total <= passive
            && (total <= passive - 5. || !illumination::dim_for_perception(scene, p)))
        && sees(scene, id, actor, eye, p)
}

pub(crate) fn detected(state: &Value, actor: &str, total: f64, path: &[Point]) -> bool {
    if let Some(target) = magic::position(state, actor) {
        return noticed_in_street(state, actor, total, &[target]);
    }
    let scene = Scene::for_sight(state);
    state["enemies"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|enemy| {
            let Some(id) = enemy["id"].as_str() else {
                return false;
            };
            let Some(eye) = grid::actor_point(state, id) else {
                return false;
            };
            let notices = |p: Point| spots(&scene, enemy, actor, total, eye, p);
            if path.is_empty() {
                grid::actor_point(state, actor).is_some_and(notices)
            } else {
                path.iter().copied().any(notices)
            }
        })
}

fn noticed_in_street(state: &Value, actor: &str, total: f64, path: &[Value]) -> bool {
    if game::has_condition(state, actor, "invisible") {
        return false;
    }
    residents::active_posts(state).any(|(resident, eye)| {
        let passive = sk_items::pickpocket::npc_passive_insight_for(
            state,
            &serde_json::json!({"id":resident.id}),
        ) as f64;
        path.iter().any(|q| {
            (total <= passive || magic::distance_feet(&eye, q).is_some_and(|d| d <= 5.))
                && world_sees(state, &resident.id, &eye, q)
                && awake(state, &resident.id)
        })
    })
}

pub(crate) fn revealed_on_path(state: &Value, id: &str, events: &[Value], command: &Value) -> bool {
    let total = hidden_stealth_total(state, id) as f64;
    events.iter().any(|event| {
        let p = &event["payload"];
        let mover = &event["target_ids"][0];
        if event["event_type"] == "ActorWalkAdjusted" && p["world"].is_object() {
            if mover != id {
                return false;
            }
            let Some(route) = command["world_walk"]["path"].as_array() else {
                return true;
            };
            let mut path = Vec::new();
            let origin = magic::position(state, id);
            let mut previous = origin.as_ref();
            for q in route {
                if let Some(start) = previous {
                    let steps = (magic::distance_feet(start, q).unwrap_or_default() / 1.5)
                        .ceil()
                        .min(256.) as usize;
                    for i in 1..steps {
                        let mut point = q.clone();
                        for axis in ["x", "z"] {
                            let a = start[axis].as_f64().unwrap_or_default();
                            let b = q[axis].as_f64().unwrap_or_default();
                            point[axis] = Value::from(a + (b - a) * i as f64 / steps as f64);
                        }
                        path.push(point);
                    }
                }
                path.push(q.clone());
                previous = Some(q);
            }
            return noticed_in_street(state, id, total, &path);
        }
        if event["event_type"] != "ActorMoved" {
            return false;
        }
        let path: Vec<_> = p["path"]
            .as_array()
            .into_iter()
            .flatten()
            .chain([&p["to"]])
            .filter_map(|v| Some(Point::new(v["x"].as_i64()? as f64, v["y"].as_i64()? as f64)))
            .collect();
        if mover == id {
            return detected(state, id, total, &path);
        }
        let Some(enemy) = state["enemies"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|e| &e["id"] == mover)
        else {
            return false;
        };
        let Some(target) = grid::actor_point(state, id) else {
            return false;
        };
        let scene = Scene::for_sight(state);
        path.into_iter()
            .any(|eye| spots(&scene, enemy, id, total, eye, target))
    })
}
