//! Локальное окно боя привязано к точке атласа. Непрерывный путь
//! дополнительно проверяется по преградам и уклонам прогулки.
use super::{height, json, Corridor, Point, Value, MAP};
const STEP: f64 = 1.524;
const MID: i64 = 13;
const ASSAULT_MID: i64 = 24;

// Наибольшая нечётная сторона с целым центром для карты region — 99.
// По краям оставляем хотя бы по половине клетки для габаритов фигуры.
const MAX_MID: i64 = (sk_tactical::tactical_map::SIZE_CLASSES[2].1.max_width - 1) / 2;

fn assault_mid(site: &Value) -> i64 {
    site["assault_mid"]
        .as_i64()
        .unwrap_or(ASSAULT_MID)
        .clamp(ASSAULT_MID, MAX_MID)
}

// Масштаб атласа меняется на границе городской площадки. Центр окна
// вычисляем после проекции, иначе стрелок может остаться за его краем.
fn bounds<'a>(start: Point, targets: impl Iterator<Item = &'a Value>) -> (Point, Point, f64) {
    let mut lo = MAP.space.project(start);
    let mut hi = lo;
    for target in targets.filter_map(point) {
        let q = MAP.space.project(target);
        lo.x = lo.x.min(q.x);
        lo.z = lo.z.min(q.z);
        hi.x = hi.x.max(q.x);
        hi.z = hi.z.max(q.z);
    }
    (lo, hi, (hi.x - lo.x).max(hi.z - lo.z))
}

// До броска учитываем все цели, включая тех, кто может погибнуть.
// Подмога допускается лишь в 60 футах одновременно от героя и жертвы.
pub(crate) fn validate_assault<'a>(
    from: &Value,
    targets: impl Iterator<Item = &'a Value>,
) -> crate::pause::Step {
    let start = point(from).ok_or_else(|| {
        crate::pause::rule::<crate::pause::Halt>(
            "Не найдена позиция героя.",
            "WORLD_POSITION_REQUIRED",
        )
    })?;
    let (_, _, span) = bounds(start, targets);
    if span > 2. * MAX_MID as f64 * STEP + 1e-6 {
        return Err(crate::pause::rule(
            "Участники не помещаются на поле боя. Сблизьтесь, чтобы расстояние по каждой оси было не больше 149,35 м.",
            "WORLD_ASSAULT_TOO_WIDE",
        ));
    }
    Ok(())
}

pub(crate) fn assault_site(from: &Value, opponents: &[Value]) -> Value {
    let mut site = from.clone();
    let Some(start) = point(from) else {
        return site;
    };
    let (lo, hi, span) = bounds(start, opponents.iter().map(|v| &v["world"]));
    let mid = ((span / (2. * STEP)).ceil() as i64 + 2).clamp(ASSAULT_MID, MAX_MID);
    if mid > ASSAULT_MID {
        site["assault_mid"] = json!(mid);
    }
    let center = MAP.space.atlas(Point {
        x: (lo.x + hi.x) * 0.5,
        z: (lo.z + hi.z) * 0.5,
    });
    site["x"] = json!(center.x);
    site["z"] = json!(center.z);
    site
}

pub(crate) fn assault_origin(site: &Value) -> Value {
    let mid = assault_mid(site);
    json!({"version":1,"center":site,"originCell":{"x":mid,"y":mid}})
}

pub(crate) fn assault_local(site: &Value, world: &Value) -> Option<Value> {
    if (site["floor"] == 1) != (world["floor"] == 1) {
        return None;
    }
    local_at(site, world, assault_mid(site))
}

pub(crate) fn origin(site: &Value) -> Value {
    json!({"version":1,"center":site,"originCell":{"x":MID,"y":MID}})
}

fn point(v: &Value) -> Option<Point> {
    Some(Point {
        x: v["x"].as_f64()?,
        z: v["z"].as_f64()?,
    })
}

pub(crate) fn local(site: &Value, world: &Value) -> Option<Value> {
    local_at(site, world, MID)
}

fn local_at(site: &Value, world: &Value, mid: i64) -> Option<Value> {
    let c = MAP.space.project(point(site)?);
    let p = MAP.space.project(point(world)?);
    let x = p.x - c.x;
    let z = p.z - c.z;
    if (mid == MID && x.hypot(z) > 8.) || x.abs().max(z.abs()) >= (mid as f64 + 0.5) * STEP {
        return None;
    }
    Some(
        json!({"x":(x/STEP).round() as i64+mid,"y":(z/STEP).round() as i64+mid,
 "world":world,"combat_point":{"x":x+mid as f64*STEP,"z":z+mid as f64*STEP}}),
    )
}

fn atlas(mid: i64, c: Point, x: f64, z: f64) -> Point {
    MAP.space.atlas(Point {
        x: c.x + x - mid as f64 * STEP,
        z: c.z + z - mid as f64 * STEP,
    })
}

pub(crate) fn world(site: &Value, pos: &Value, loc: &Value) -> Option<Value> {
    world_at(site, pos, loc, MID)
}

pub(crate) fn assault_world(site: &Value, pos: &Value, loc: &Value) -> Option<Value> {
    let mut at = world_at(site, pos, loc, assault_mid(site))?;
    if site["floor"] == 1 {
        at["floor"] = json!(1);
    } else {
        at.as_object_mut()?.remove("floor");
    }
    Some(at)
}

fn world_at(site: &Value, pos: &Value, loc: &Value, mid: i64) -> Option<Value> {
    let c = MAP.space.project(point(site)?);
    let p = point(&pos["combat_point"]).unwrap_or(Point {
        x: pos["x"].as_f64()? * STEP,
        z: pos["y"].as_f64()? * STEP,
    });
    let dest = atlas(mid, c, p.x, p.z);
    if let Some(old) = point(&pos["world"]) {
        if (old.x - dest.x).hypot(old.z - dest.z) < 1e-7 {
            return Some(pos["world"].clone());
        }
    }
    Some(json!({"x":dest.x,"z":dest.z,"location_id":loc}))
}

pub(crate) fn cells(site: &Value, heroes: &Value) -> Vec<Value> {
    cells_at(site, heroes, MID)
}

pub(crate) fn assault_cells(site: &Value, positions: &Value) -> Vec<Value> {
    cells_at(site, positions, assault_mid(site))
}

fn cells_at(site: &Value, heroes: &Value, mid: i64) -> Vec<Value> {
    let p = point(site).expect("Координаты встречи");
    let c = MAP.space.project(p);
    let corridor = Corridor::around(
        p,
        if mid == MID {
            32.
        } else {
            (mid as f64 + 1.) * STEP * 1.5
        },
    );
    let base_height = height(p);
    let mut cells = Vec::new();
    for y in 0..=2 * mid {
        for x in 0..=2 * mid {
            let at = atlas(mid, c, x as f64 * STEP, y as f64 * STEP);
            let passable = if mid >= ASSAULT_MID && site["floor"] == 1 {
                MAP.upper_floors
                    .iter()
                    .any(|room| room.passable(at) && room.stair_step(at, at, true))
            } else {
                corridor.passable(at, false, false, None)
            };
            let free = passable
                || heroes
                    .as_object()
                    .into_iter()
                    .flat_map(|m| m.values())
                    .any(|pos| pos["x"] == x && pos["y"] == y);
            // Край локального окна может выходить за растр высот атласа.
            let elevation = if (0.0..1600.).contains(&at.x) && (0.0..1024.).contains(&at.z) {
                (height(at) - base_height).round() as i64
            } else {
                0
            };
            cells.push(json!({"x":x,"y":y,"type":if free{"floor"}else{"wall"},"revealed":true,"material":"grass","elevation":elevation}));
        }
    }
    cells
}

pub(crate) fn path_clear(site: &Value, points: &[sk_geometry::Point]) -> bool {
    path_at(site, points, MID, true, &[], false)
}

pub(crate) fn assault_path_clear(
    state: &Value,
    actor: &str,
    site: &Value,
    points: &[sk_geometry::Point],
) -> bool {
    assault_route(state, actor, site, points, false)
}

pub(crate) fn assault_route(
    state: &Value, actor: &str, site: &Value, points: &[sk_geometry::Point], jump: bool,
) -> bool {
    path_at(
        site,
        points,
        assault_mid(site),
        crate::resolve::errands::admitted(state, actor),
        &super::jobs::obstacles(state),
        jump,
    )
}

fn path_at(
    site: &Value,
    points: &[sk_geometry::Point],
    mid: i64,
    admitted: bool,
    props: &[super::jobs::Obstacle],
    jump: bool,
) -> bool {
    let Some(p) = point(site) else { return false };
    let c = MAP.space.project(p);
    let corridor = Corridor::around(
        p,
        if mid == MID {
            32.
        } else {
            (mid as f64 + 1.) * STEP * 1.5
        },
    );
    points.windows(2).all(|pair| {
        let (a, b) = (pair[0], pair[1]);
        let n = ((a.x - b.x).hypot(a.y - b.y) * STEP / 0.08).ceil().max(1.);
        if n > 1000. {
            return false;
        }
        let mut prev = atlas(mid, c, a.x * STEP, a.y * STEP);
        let end = atlas(mid, c, b.x * STEP, b.y * STEP);
        if jump && (site["floor"] == 1 || super::crosses_threshold(prev, end)
            || !corridor.passable(prev, false, false, None)
            || !corridor.passable(end, false, false, None)
            || MAP.upper_floors.iter().any(|room| room.stairs.contains(prev))) {
            return false;
        }
        let over_gap = jump && super::pier(prev) && super::pier(end);
        let upper = if mid >= ASSAULT_MID && site["floor"] == 1 {
            let Some(room) = MAP.upper_floors.iter().find(|room| room.passable(prev)) else {
                return false;
            };
            Some(room)
        } else {
            None
        };
        (1..=n as usize).all(|i| {
            let t = i as f64 / n;
            let q = atlas(
                mid,
                c,
                (a.x + (b.x - a.x) * t) * STEP,
                (a.y + (b.y - a.y) * t) * STEP,
            );
            let ok = if let Some(room) = upper {
                room.passable(q) && room.stair_step(prev, q, true)
            } else {
                (admitted || !super::in_keep(q))
                    && !props.iter().any(|prop| prop.blocks(prev, q))
                    && (mid == MID
                        || MAP
                            .upper_floors
                            .iter()
                            .all(|room| (!jump || !room.stairs.contains(q)) && room.stair_step(prev, q, false)))
                    && corridor.passable(q, jump, over_gap, (!jump).then_some(prev))
                    && (over_gap || (mid >= ASSAULT_MID && super::on_deck(prev) && super::on_deck(q))
                        || (height(q) - height(prev)).abs()
                            <= 1.12 * (q.x - prev.x).hypot(q.z - prev.z) + 0.01)
            };
            prev = q;
            ok
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn assault_roundtrip_keeps_metres_and_floor_beyond_road_radius() {
        let site = json!({"x":1104.,"z":224.,"floor":0});
        let loc = json!("astohan-stormberg");
        let p = json!({"x":1116.125,"z":224.364,"location_id":loc});
        assert!(local(&site, &p).is_none());
        let mut pos = assault_local(&site, &p).unwrap();
        assert_eq!(assault_world(&site, &pos, &loc).unwrap(), p);
        pos["combat_point"]["x"] = json!(pos["combat_point"]["x"].as_f64().unwrap() + 0.1);
        let moved = assault_world(&site, &pos, &loc).unwrap();
        assert!((moved["x"].as_f64().unwrap() - 1116.225).abs() < 1e-7);
        assert!(moved.get("floor").is_none());
        assert!(assault_local(&site, &json!({"x":1104.,"z":224.,"floor":1})).is_none());
        assert!(assault_local(&site, &json!({"x":1104.,"z":400.})).is_none());
        let upper = json!({"x":1104.,"z":224.,"floor":1});
        assert_eq!(
            assault_world(&upper, &json!({"x":24,"y":24}), &loc).unwrap()["floor"],
            1
        );
    }

    #[test]
    fn assault_window_clips_at_the_atlas_edge() {
        let cells = assault_cells(&json!({"x":1597.,"z":1021.}), &json!({}));
        assert_eq!(cells.last().unwrap()["type"], "wall");
    }

    #[test]
    fn assault_uses_real_clearance_and_distance_within_one_anchor_column() {
        use crate::geometry::walk::combat::planned_cost_to;
        let site = json!({"x":1104.,"z":175.});
        let mut state = json!({
            "world_assault":{"site":site},
            "scene":{"cells":assault_cells(&site, &json!({}))},
            "players":[{"id":"hero","hp":10}],
            "mechanics":{"combat":{"active":true}}
        });
        // Одна и та же колонка сетки частично лежит в воротах и в стене.
        for (dx, free) in [(2.6, true), (2.8, false)] {
            let from = json!({"x":1104. + dx, "z":172.4});
            state["mechanics"]["positions"]["hero"] = assault_local(&site, &from).unwrap();
            let end = json!({"x":24.*STEP+dx,"z":24.*STEP+2.5});
            let cost = planned_cost_to(&state, "hero", &[], &end);
            assert_eq!(cost.is_some(), free);
            if let Some(feet) = cost {
                assert!((feet - 5.1 / 0.3048).abs() < 1e-7);
            }
        }
    }

    #[test]
    fn assault_allows_gate_but_not_adjacent_wall_or_missing_upper_floor() {
        let mut site = json!({"x":1104.,"z":175.});
        let cells = assault_cells(&site, &json!({}));
        assert_eq!(cells.len(), 49 * 49);
        let clear = |site: &Value, x| {
            assault_path_clear(
                &json!({}),
                "hero",
                site,
                &[
                    sk_geometry::Point::new(x, 22.),
                    sk_geometry::Point::new(x, 26.),
                ],
            )
        };
        assert!(clear(&site, 24.));
        assert!(!clear(&site, 28.));
        site["floor"] = json!(1);
        assert!(!clear(&site, 24.));
    }
}
