use super::{Point, Value, CITY};
use serde::Deserialize;
use std::{collections::BTreeMap, sync::LazyLock};

#[derive(Deserialize)]
struct Prop {
    kind: String,
    stage: Option<String>,
    x: f64,
    z: f64,
    radius: f64,
}

static PROPS: LazyLock<BTreeMap<String, Prop>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("job-obstacles.json")).expect("Геометрия городских заказов")
});

pub(super) struct Obstacle {
    x: f64,
    z: f64,
    radius: f64,
}

pub(super) fn obstacles(state: &Value) -> Vec<Obstacle> {
    let mut result = Vec::new();
    if state["scene"]["location_id"] != CITY {
        return result;
    }
    let Some(jobs) = state["city_jobs"].as_object() else {
        return result;
    };
    for job in jobs.values() {
        let site = &job["site"];
        let (Some(x), Some(z), Some(stage @ ("active" | "investigating"))) = (
            site["x"].as_f64(),
            site["z"].as_f64(),
            job["stage"].as_str(),
        ) else {
            continue;
        };
        for prop in PROPS.values() {
            if job["kind"] == prop.kind && prop.stage.as_deref().is_none_or(|s| s == stage) {
                result.push(Obstacle {
                    x: x + prop.x,
                    z: z + prop.z,
                    radius: prop.radius,
                });
            }
        }
    }
    result
}

impl Obstacle {
    pub(super) fn blocks(&self, from: Point, to: Point) -> bool {
        let (x, z) = (from.x - self.x, from.z - self.z);
        let (dx, dz) = (to.x - from.x, to.z - from.z);
        let dot = x * dx + z * dz;
        // Из занятой при появлении декора точки разрешаем двигаться наружу.
        if dot >= 0. {
            return false;
        }
        let t = (-dot / (dx * dx + dz * dz)).min(1.);
        (x + t * dx).powi(2) + (z + t * dz).powi(2) < self.radius.powi(2)
    }
}
