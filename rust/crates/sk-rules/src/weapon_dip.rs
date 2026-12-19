//! Правило дома surface-dip-v1. В проекцию попадают только доступные виды покрытия.
use crate::areas::shape::active_area_effects_at_in;
use crate::tactical_geometry::{actor_point, map_step_blocked, trajectory_details_in, Scene};
use serde_json::Value;
use sk_geometry::Point;

pub fn available(state: &Value, actor: &str, visible: impl Fn(i64, i64) -> bool) -> Vec<&'static str> {
    let burning = crate::burning_surface::burning_cells(state);
    let effects = state["mechanics"]["active_effects"].as_array();
    if burning.is_empty() && !effects.is_some_and(|list| list.iter().any(|e| matches!(e["damage_type"].as_str(), Some("fire" | "poison")))) {
        return Vec::new();
    }
    let Some(from) = actor_point(state, actor) else { return Vec::new() };
    let scene = Scene::new(state);
    let mut fire = false;
    let mut poison = false;
    for dx in -1..=1 {
        for dy in -1..=1 {
            let at = Point::new(from.x + dx as f64, from.y + dy as f64);
            let (x, y) = (at.x as i64, at.y as i64);
            if !visible(x, y) || !scene.cell(at).is_some_and(|cell| cell["revealed"] == true)
                || trajectory_details_in(&scene, from, at).blocked
                || scene.map().is_some_and(|map| map_step_blocked(map, from, at)) {
                continue;
            }
            fire |= burning.contains(&(y, x));
            for effect in active_area_effects_at_in(&scene, Some(at), None) {
                fire |= effect["damage_type"] == "fire";
                poison |= effect["damage_type"] == "poison";
            }
        }
    }
    let mut modes = Vec::new();
    if fire { modes.push("dip_fire"); }
    if poison { modes.push("dip_poison"); }
    modes
}
