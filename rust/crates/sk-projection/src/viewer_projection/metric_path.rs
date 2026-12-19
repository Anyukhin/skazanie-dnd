//! Путь в метрах хранит вершины ломаной. Отрезок между двумя открытыми
//! точками иногда пересекает туман, даже когда его концы видны.
use super::{public_point, public_spell_aim, PublicPoint};
use super::IndexSet;
use serde_json::{json, Map, Value};

fn tile(x: f64, z: f64) -> PublicPoint {
    PublicPoint {
        x: x.floor() as i64,
        y: z.floor() as i64,
    }
}

fn segment(a: (f64, f64), b: (f64, f64), cells: &IndexSet<String>) -> bool {
    let (dx, dz) = (b.0 - a.0, b.1 - a.1);
    let mut at = tile(a.0, a.1);
    let end = tile(b.0, b.1);
    let next = |from: f64, d: f64, i: i64, to: i64| {
        if i == to {
            f64::INFINITY
        } else {
            (i as f64 + if d > 0.0 { 1.0 } else { 0.0 } - from) / d
        }
    };
    for _ in 0..=cells.len() {
        if !cells.contains(&at.key()) {
            return false;
        }
        if at == end {
            return true;
        }
        let tx = next(a.0, dx, at.x, end.x);
        let tz = next(a.1, dz, at.y, end.y);
        if tx <= tz {
            at.x += if dx > 0.0 { 1 } else { -1 };
        }
        if tz <= tx {
            at.y += if dz > 0.0 { 1 } else { -1 };
        }
    }
    false
}

pub(super) fn visible_path(
    raw: &Value,
    fields: &Map<String, Value>,
    cells: &IndexSet<String>,
) -> Option<Value> {
    let from = public_point(fields.get("from"))?;
    let to = public_point(fields.get("to"))?;
    let points = raw.as_array()?;
    let mut result = Vec::with_capacity(points.len());
    let mut last = None;
    for p in points {
        let q = (
            p["x"].as_f64()? / 1.524 + 0.5,
            p["z"].as_f64()? / 1.524 + 0.5,
        );
        if let Some(prev) = last {
            if !segment(prev, q, cells) {
                return None;
            }
        } else if tile(q.0, q.1) != from || !cells.contains(&from.key()) {
            return None;
        }
        result.push(json!({"x":p["x"], "z":p["z"]}));
        last = Some(q);
    }
    let end = last?;
    (tile(end.0, end.1) == to).then_some(Value::Array(result))
}

pub(super) fn filter_event(fields: &mut Map<String, Value>, cells: &IndexSet<String>) {
    if let Some(raw) = fields.shift_remove("combat_path") {
        if let Some(path) = visible_path(&raw, fields, cells) {
            fields.insert("combat_path".into(), path);
        } else {
            fields.shift_remove("path");
        }
    }
    for field in ["from", "to"] {
        if !public_point(fields.get(field)).is_some_and(|p| cells.contains(&p.key())) {
            fields.shift_remove(field);
        }
    }
    if let Some(point) = fields.shift_remove("combat_point") {
        if let Some(clean) =
            public_point(fields.get("to")).and_then(|p| public_spell_aim(Some(&point), p))
        {
            fields.insert("combat_point".into(), clean);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_path_requires_every_crossed_part_of_the_scene() {
        let mut visible = IndexSet::from(["0,0".into(), "2,0".into()]);
        let mut e = json!({"from":{"x":0,"y":0},"to":{"x":2,"y":0},
            "combat_path":[{"x":0.19,"z":0.0},{"x":3.10,"z":0.33,"extra":"x"}],
            "combat_point":{"x":3.10,"z":0.33,"extra":"x"}});
        let mut hidden = e.clone();
        filter_event(hidden.as_object_mut().unwrap(), &visible);
        assert!(hidden.get("combat_path").is_none());
        visible.insert("1,0".into());
        filter_event(e.as_object_mut().unwrap(), &visible);
        assert_eq!(e["combat_path"][1], json!({"x":3.10,"z":0.33}));
        assert_eq!(e["combat_point"], e["combat_path"][1]);
        visible.shift_remove("2,0");
        filter_event(e.as_object_mut().unwrap(), &visible);
        assert!(e.get("combat_point").is_none() && e.get("combat_path").is_none());
        assert!(segment((1.5, 0.5), (0.5, 0.5), &visible));
    }
}
