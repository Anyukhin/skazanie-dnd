//! Большой страж занимает четыре клетки, но не становится участником боя.
//! Его радиус отсчитывается от ближайшей клетки с линией действия.
use crate::pause::{rule, Step};
use crate::tactical_geometry::{
    footprint_cells, footprint_placement_edges_blocked, is_walkable_cell, key_of,
    occupied_positions, prop_movement_positions, Scene,
};
use serde_json::{json, Value};
use sk_core::js;
use sk_geometry::Point;

pub(crate) fn body(anchor: Point) -> Vec<Point> {
    footprint_cells(Some(&json!({"footprint":{"version":1,"size":2}})), Some(anchor))
}

pub(crate) fn validate(state: &Value, anchor: Point) -> Step {
    let scene = Scene::new(state);
    let occupied = occupied_positions(state, None, true);
    let props = prop_movement_positions(scene.map());
    if footprint_placement_edges_blocked(scene.map(), Some(&json!({"footprint":{"version":1,"size":2}})), Some(anchor))
        || body(anchor).into_iter().any(|point| {
            let key = key_of(point);
            let cell = scene.cells().get(&key).copied();
            !is_walkable_cell(cell) || !js::is_true(cell.and_then(|tile| tile.get("revealed")))
                || occupied.contains(&key) || props.contains(&key)
        })
    {
        return Err(rule("Стражу нужна свободная площадка 3,05 × 3,05 м", "INVALID_DESTINATION"));
    }
    Ok(())
}

pub(crate) fn occupied(effect: &Value) -> Option<&Vec<Value>> {
    effect.get("guardian_cells")?.as_array()
}
