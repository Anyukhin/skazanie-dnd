//! Неподвижная привязка разведчика к атласу в момент сотворения.
//! Координаты клетки преобразуются в метры сцены до перехода к атласу.
use super::{visible_from_floor, walk_origin, Point, MAP};
use serde_json::{json, Value};
use sk_geometry::Point as Cell;

fn atlas(v: &Value) -> Option<Point> {
    Some(Point {
        x: v["x"].as_f64()?,
        z: v["z"].as_f64()?,
    })
}

pub(crate) fn hero(state: &Value, id: &str) -> Option<Value> {
    let point = walk_origin(state, id)?;
    let floor = state["mechanics"]["positions"][id]["world"]["floor"]
        .as_u64()
        .unwrap_or(0);
    Some(json!({"x":point.x,"z":point.z,"floor":floor}))
}

pub(crate) fn target(world: &Value, from: Cell, to: Cell) -> Option<Value> {
    let start = atlas(world)?;
    let p = MAP.space.project(start);
    let next = MAP.space.atlas(Point {
        x: p.x + (to.x - from.x) * 1.524,
        z: p.z + (to.y - from.y) * 1.524,
    });
    let span = (next.x - start.x).hypot(next.z - start.z);
    if !span.is_finite()
        || span > 40.
        || !(3.0..=1597.0).contains(&next.x)
        || !(3.0..=1021.0).contains(&next.z)
        || !visible_from_floor(start, next, span)
    {
        return None;
    }
    Some(json!({"x":next.x,"z":next.z,"floor":world["floor"]}))
}

pub(crate) fn within(a: &Value, b: &Value, feet: f64) -> bool {
    let (Some(p), Some(q)) = (atlas(a), atlas(b)) else {
        return true;
    };
    a["floor"].as_u64().unwrap_or(0) == b["floor"].as_u64().unwrap_or(0)
        && MAP.space.chord(p, q) <= feet * 0.3048 + 1e-6
}
