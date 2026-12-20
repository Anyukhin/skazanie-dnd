//! «Диссонирующий шёпот» PHB 2014. Для отхода важна цена пути, а не число
//! клеток. Очевидную опасность нельзя пересекать даже ради более далёкой цели.
use crate::areas::shape::active_area_effects_at_in;
use crate::burning_surface::{anchor_in_fire, burning_cells};
use crate::geometry::footprint::distance_between_actor_positions;
use crate::geometry::forced::SafeDestination;
use crate::geometry::terrain::movement_step_cost_for;
use crate::tactical_geometry::{actor_point, shortest_tactical_path, PathOptions, Scene};
use serde_json::Value;
use sk_core::{game, js};
use sk_geometry::Point;
use sk_tactical::tactical_map::TacticalMap;

pub(super) fn destination(
    state: &Value,
    id: &str,
    caster: &str,
    speed: f64,
) -> Option<SafeDestination> {
    let from = actor_point(state, id)?;
    let source = actor_point(state, caster)?;
    let actor = game::find_actor(state, id)?;
    let scene = Scene::new(state);
    let cost = movement_step_cost_for(state, id, Some(scene.map()));
    let fire = burning_cells(state);
    let step = |at: Point, map: Option<&TacticalMap>| {
        let dangerous = anchor_in_fire(state, &fire, id, at)
            || active_area_effects_at_in(&scene, Some(at), Some(actor))
                .iter()
                .any(|effect| {
                    js::truthy(effect.get("damage"))
                        || js::safe_int(effect.get("damage_amount"), 0) > 0
                        || (js::truthy(effect.get("condition")) && effect["spell_id"] != "grease")
                });
        if dangerous {
            f64::INFINITY
        } else {
            cost.step_cost_on(at, map)
        }
    };
    let distance = |at| distance_between_actor_positions(state, caster, Some(source), id, Some(at));
    let initial = distance(from)?;
    let mut candidates = Vec::new();
    for cell in scene.cells().values() {
        let at = Point::from_value(Some(cell));
        let steps = (at.x - from.x).abs() + (at.y - from.y).abs();
        if steps == 0.0 || steps * 5.0 > speed || step(at, scene.map()) > speed {
            continue;
        }
        if let Some(d) = distance(at).filter(|d| *d > initial) {
            candidates.push((d, at));
        }
    }
    candidates.sort_by(|(a, p), (b, q)| {
        b.total_cmp(a)
            .then(p.x.total_cmp(&q.x))
            .then(p.y.total_cmp(&q.y))
    });
    for (_, position) in candidates {
        let Some(path) = shortest_tactical_path(
            state,
            id,
            position,
            PathOptions {
                allow_occupied_destination: false,
                step_cost: Some(&step),
                tactical_map: Some(scene.map()),
            },
        ) else {
            continue;
        };
        if path.iter().map(|p| cost.step_cost(*p)).sum::<f64>() <= speed {
            return Some(SafeDestination { position, path });
        }
    }
    None
}
