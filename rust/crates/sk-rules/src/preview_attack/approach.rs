//! Точка подхода внутри клетки в метрическом бою.

use serde_json::Value;
use sk_geometry::Point;

use crate::geometry::footprint::{combat_center, combat_radius};
use crate::tactical_geometry::actor_point;

/// Если центр свободной клетки чуть дальше досягаемости, смещаемся
/// внутри неё к цели. Например, у тела 2×2 ближайший центр остаётся
/// в 5,406 фута. Проходимость, цену пути и удар проверяет вызывающий.
pub fn melee_point(state: &Value, id: &str, target: &str, cell: Point, reach_feet: f64) -> Option<Value> {
    let center = combat_center(state, target, actor_point(state, target)?);
    let radius = combat_radius(state, id);
    let reach = reach_feet / 5.0 + radius + combat_radius(state, target);
    let dx = center.x - cell.x - radius;
    let dy = center.y - cell.y - radius;
    let distance = crate::geometry::walk::planar_length(dx, dy);
    if distance <= reach || distance - reach >= 0.5 {
        return None;
    }
    // Минимальный запас от округления при переводе метров в футы.
    let fraction = 1.0 - (reach - 1e-6) / distance;
    let point = Point::new(cell.x + dx * fraction, cell.y + dy * fraction);
    if (point.x - cell.x).abs() >= 0.5 || (point.y - cell.y).abs() >= 0.5 {
        return None;
    }
    Some(crate::geometry::walk::combat::center(point))
}
