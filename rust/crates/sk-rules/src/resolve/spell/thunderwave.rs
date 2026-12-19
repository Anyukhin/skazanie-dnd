//! «Волна грома», PHB 2014. Для свободного груза спасброска нет.
//! Сначала двигаем дальние предметы, освобождая место следующим.
use super::{super::Resolve, common::Cast};
use crate::core::{command_with, event_from};
use crate::spells::globe;
use crate::tactical_geometry::{actor_point, key_of, map_step_blocked, occupied_positions, Scene};
use serde_json::{json, Value};
use sk_geometry::Point;
use sk_tactical::tactical_map::{cell_passable, PropMount};
use std::collections::HashSet;

pub(super) fn push(r: &mut Resolve<'_>, state: &Value, cast: &Cast) {
    let scene = Scene::new(state);
    let Some(map) = scene.map() else { return };
    let Some(origin) = actor_point(state, &cast.actor_id) else {
        return;
    };
    let barriers = globe::barriers(&scene, &cast.actor_id, &cast.spell);
    let area: HashSet<_> = crate::terrain_marks::cast_cells(&scene, &cast.command, &cast.spell)
        .into_iter()
        .filter(|&p| !globe::excludes(&scene, &barriers, Some(p), None))
        .map(|p| (p.x as i64, p.y as i64))
        .collect();
    let bodies = occupied_positions(state, None, true);
    let mut cargo: Vec<_> = map.props.iter().filter(|p| {
        p.loose_weight_lb.is_some() && p.mount.is_none()
            && p.transition.is_none() && !p.footprint.is_empty()
            && p.footprint.iter().all(|c| area.contains(&(c.x, c.y)))
            && !map.props.iter().any(|other| {
                matches!(&other.mount, Some(PropMount::Surface { prop_id }) if prop_id == &p.id)
            })
    }).collect();
    cargo.sort_by(|a, b| {
        let distance = |x: f64, y: f64| {
            (x.floor() - origin.x)
                .abs()
                .max((y.floor() - origin.y).abs())
        };
        distance(b.x, b.y).total_cmp(&distance(a.x, a.y))
    });
    let mut blocked: HashSet<_> = map
        .props
        .iter()
        .flat_map(|p| p.footprint.iter().map(|c| (c.x, c.y)))
        .collect();
    let private = command_with(&cast.command, "visibility", json!("gm_only"));
    for prop in cargo {
        let dx = prop.x.floor() as i64 - origin.x as i64;
        let dy = prop.y.floor() as i64 - origin.y as i64;
        let (sx, sy) = if dx.abs() >= dy.abs() {
            (dx.signum(), 0)
        } else {
            (0, dy.signum())
        };
        if sx == 0 && sy == 0 {
            continue;
        }
        for cell in &prop.footprint {
            blocked.remove(&(cell.x, cell.y));
        }
        let mut steps = 0;
        for i in 1..=2 {
            if prop.footprint.iter().any(|c| {
                let (x, y) = (c.x + sx * i, c.y + sy * i);
                let next = Point::new(x as f64, y as f64);
                !cell_passable(map, x, y)
                    || blocked.contains(&(x, y))
                    || bodies.contains(&key_of(next))
                    || map_step_blocked(map, Point::new((x - sx) as f64, (y - sy) as f64), next)
            }) {
                break;
            }
            steps = i;
        }
        let (x, y) = (steps * sx, steps * sy);
        blocked.extend(prop.footprint.iter().map(|c| (c.x + x, c.y + y)));
        if steps > 0 {
            let footprint: Vec<_> = prop
                .footprint
                .iter()
                .map(|c| json!({"x":c.x,"y":c.y}))
                .collect();
            r.events.push(event_from(
                &private,
                "SpellObjectMoved",
                Some(json!({
                    "version":2,"spell_id":"thunderwave","prop_id":prop.id,
                    "footprint":footprint,"dx":x,"dy":y
                })),
                Some(&json!([])),
            ));
        }
    }
}
