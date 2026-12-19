//! Только северный берег протоки Ларса. Исторический снимок первого русла
//! из stormberg.json до обеих правок. Храним [z, minX, maxX] для всех полос
//! в пределах затопления с соседними срезами. Второе расширение сохранило
//! всю воду первого. При обновлении карты этот снимок не пересобираем.
use super::{world_surface, MAP};
use serde_json::Value;
use std::sync::LazyLock;

static OLD_WATER: LazyLock<Vec<[f64; 3]>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("river-before-widening.json"))
        .expect("Историческая граница северного берега Митглайда")
});

pub(super) fn stranded(state: &Value, world: &Value) -> bool {
    let (Some(x), Some(z)) = (world["x"].as_f64(), world["z"].as_f64()) else {
        return false;
    };
    if !(908.25..=1122.75).contains(&x)
        || !(584.25..=688.75).contains(&z)
        || world.get("floor").is_some()
        || world["location_id"] != state["scene"]["location_id"]
        || !world_surface(state)
        || sk_core::game::combat_active(state)
    {
        return false;
    }
    // На самой границе соседних срезов учитываем обе строки, как Corridor.
    let covers = |row: f64, min: f64, max: f64| {
        (row - z).abs() <= 0.25 && x >= min - 0.25 && x <= max + 0.25
    };
    !OLD_WATER
        .iter()
        .any(|&[row, min, max]| covers(row, min, max))
        && MAP.water.iter().any(|w| covers(w.z, w.min_x, w.max_x))
}
