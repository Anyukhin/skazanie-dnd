//! Центр тактической клетки (x,y) находится в (1,524 x, 1,524 y) метрах.
use super::{cell, trace_path, CellMap, Point, TacticalMap};
use crate::pause::{rule, Interrupt};
use serde_json::{json, Value};

const METRES: f64 = 1.524;

pub(crate) fn check_assault(state: &Value, id: &str, points: &[Point]) -> Result<(), Interrupt> {
    let site = &state["world_assault"]["site"];
    if !crate::geometry::stormberg::road::assault_path_clear(state, id, site, points) {
        return Err(rule("Путь преграждает препятствие или крутой склон.", "WORLD_WALK_BLOCKED"));
    }
    Ok(())
}

fn local(v: &Value) -> Option<Point> {
    Some(Point::new(
        v["x"].as_f64()? / METRES + 0.5,
        v["z"].as_f64()? / METRES + 0.5,
    ))
}

pub(crate) fn valid(state: &Value, command: &Value) -> bool {
    let point = &command["combat_point"];
    let actor = sk_core::game::find_actor(state, command["actor_id"].as_str().unwrap_or_default());
    point.as_object().is_some_and(|p| p.len() == 2)
        && local(point).is_some_and(|p| cell(p) == Point::from_value(command.get("to")))
        && sk_core::game::combat_active(state)
        && actor.is_some()
        && [
            "walk",
            "world_walk",
            "movement_mode",
            "reaction_movement",
            "guard_case_key",
        ]
        .iter()
        .all(|key| command.get(*key).is_none())
}

// Первый отрезок лежит в исходной клетке. Для каждой следующей сохраняем
// последнюю проверенную внутреннюю точку на случай остановки эффектом области.
pub(crate) struct Lengths {
    pub(super) jump: bool,
    // Через союзника можно пройти, но не остановиться. Отмечаем только
    // участки пути с реальным пересечением, а не с общим якорем.
    pub(super) transit: bool,
    parts: Vec<(Point, f64, bool)>,
    // Номер участка под каждой вершиной позволяет обрезать путь при остановке.
    vertices: Vec<(usize, Point)>,
}

impl Lengths {
    fn new(start: Point) -> Self {
        Self {
            jump: false,
            transit: false,
            parts: vec![(start, 0., false)],
            vertices: vec![(0, start)],
        }
    }

    pub(super) fn vertex(&mut self, p: Point) {
        self.vertices.push((self.parts.len() - 1, p));
    }

    fn points(&self, begin: usize, end: usize) -> Vec<Point> {
        let start = if begin == 0 {
            self.vertices[0].1
        } else {
            self.parts[begin].0
        };
        let mut points = vec![start];
        points.extend(
            self.vertices
                .iter()
                .skip(1)
                .filter(|(index, _)| *index >= begin && *index <= end)
                .map(|p| p.1),
        );
        points.push(self.parts[end].0);
        points.dedup();
        points
    }

    pub(crate) fn movement_points(&self) -> Vec<Point> {
        self.vertices
            .iter()
            .map(|(_, p)| Point::new(p.x - 0.5, p.y - 0.5))
            .collect()
    }

    pub(crate) fn anchors(&self, begin: usize, end: usize) -> Vec<Value> {
        self.points(begin, end)
            .into_iter()
            .map(|p| {
                let mut anchor = crate::tactical_geometry::point_json(cell(p));
                anchor["combat_point"] = metres(p);
                anchor
            })
            .collect()
    }

    pub(crate) fn path(&self, reached: usize, destination: &Value) -> Value {
        let mut points: Vec<_> = self.points(0, reached).into_iter().map(metres).collect();
        *points.last_mut().unwrap() = destination.clone();
        Value::Array(points)
    }

    pub(super) fn add(&mut self, mid: Point, length: f64, transit: bool) {
        let last = self.parts.last_mut().unwrap();
        if cell(last.0) == cell(mid) {
            last.0 = mid;
            last.1 += length;
            last.2 |= transit;
        } else {
            self.parts.push((mid, length, transit));
        }
    }

    pub(crate) fn position(&self, reached: usize) -> Value {
        metres(self.parts[reached].0)
    }

    pub(crate) fn distance(&self, reached: usize) -> f64 {
        self.parts[..=reached]
            .iter()
            .map(|(_, length, _)| length * 5.0)
            .sum()
    }

    pub(crate) fn cost(&self, start: usize, end: usize, step: impl Fn(Point, bool) -> f64) -> f64 {
        self.parts[start..=end]
            .iter()
            .map(|(p, length, transit)| step(cell(*p), *transit) * length)
            .sum()
    }
}

// Внутренние правила читают целое число футов. Дробный остаток уже
// учтённого фута доступен только в том же ходу и никогда не превышает фут.
pub(crate) fn credit(economy: &Value) -> f64 {
    economy["movement_rounding_credit"]
        .as_f64()
        .filter(|value| (0.0..1.0).contains(value))
        .unwrap_or_default()
}

pub(crate) fn total(feet: f64) -> f64 {
    if (feet - feet.round()).abs() < 1e-9 {
        feet.round()
    } else {
        feet
    }
}

fn metres(p: Point) -> Value {
    json!({"x": (p.x-0.5)*METRES, "z": (p.y-0.5)*METRES})
}

// Раздуваем прямоугольник препятствия на габариты движущейся фигуры.
// Касание границы без проникновения допустимо.
fn intersects(a: Point, end: Point, size: i64, other: Point, other_size: i64) -> bool {
    let margin = 2. * super::HALF_WIDTH;
    let mut enter = 0.0_f64;
    let mut leave = 1.0_f64;
    for (x, dx, anchor) in [(a.x, end.x - a.x, other.x), (a.y, end.y - a.y, other.y)] {
        let lo = anchor - (size - 1) as f64 - margin;
        let hi = anchor + (other_size - 1) as f64 + margin;
        if dx == 0. {
            if x <= lo || x >= hi {
                return false;
            }
        } else {
            let from = (lo - x) / dx;
            let to = (hi - x) / dx;
            enter = enter.max(from.min(to));
            leave = leave.min(from.max(to));
        }
    }
    enter < leave
}

pub fn overlap(a: &Value, size_a: i64, b: &Value, size_b: i64) -> bool {
    let (Some(a), Some(b)) = (local(a), local(b)) else {
        return true;
    };
    size_a < 1 || size_b < 1 || intersects(a, a, size_a, b, size_b)
}

fn origin(state: &Value, id: &str, from: Point) -> Point {
    let pos = &state["mechanics"]["positions"][id];
    local(&pos["combat_point"])
        .or_else(|| {
            Some(Point::new(
                pos["walk"]["x"].as_f64()?,
                pos["walk"]["y"].as_f64()?,
            ))
        })
        .filter(|p| cell(*p) == from)
        .unwrap_or_else(|| Point::new(from.x + 0.5, from.y + 0.5))
}

pub(super) fn obstacles(state: &Value, id: &str, transit: bool) -> Vec<(Point, i64, bool)> {
    use crate::tactical_geometry::movement_side;
    let side = sk_core::game::find_actor(state, id).and_then(|a| movement_side(state, a));
    sk_core::game::list_actors(state)
        .into_iter()
        .filter_map(|other| {
            let key = sk_core::game::actor_id(other);
            if key == id || !crate::tactical_geometry::occupies_space(state, other, true) {
                return None;
            }
            let anchor = crate::tactical_geometry::actor_point(state, &key)?;
            Some((
                origin(state, &key, anchor),
                sk_geometry::actor_footprint::footprint_size_for(Some(other)),
                transit && (!sk_core::game::is_living_actor(other)
                    || (side.is_some() && movement_side(state, other) == side)),
            ))
        })
        .collect()
}

pub(super) fn blocked(a: Point, b: Point, size: i64, obstacles: &[(Point, i64, bool)], end: Point) -> bool {
    obstacles.iter().any(|&(p, n, transit)| {
        if transit { intersects(end, end, size, p, n) } else { intersects(a, b, size, p, n) }
    })
}

pub(super) fn crossing(a: Point, b: Point, size: i64, obstacles: &[(Point, i64, bool)]) -> bool {
    obstacles.iter().any(|&(p, n, transit)| transit && intersects(a, b, size, p, n))
}

/// Положение проверяется с тем же запасом у стен, что и при перемещении.
pub fn fits(state: &Value, id: &str, point: &Value) -> bool {
    let Some(p) = local(point) else { return false };
    let cells = crate::tactical_geometry::tactical_cell_map(state);
    if sk_core::game::find_actor(state, id).is_none()
        || !cells.contains_key(&crate::tactical_geometry::key_of(cell(p)))
    {
        return false;
    }
    let map = crate::tactical_geometry::scene_tactical_map(state);
    trace_path(
        state,
        id,
        p,
        p,
        std::iter::empty(),
        &cells,
        map.as_ref(),
        Some(&mut Lengths::new(p)),
    )
    .is_ok()
}

pub(crate) fn center(point: Point) -> Value {
    metres(Point::new(point.x + 0.5, point.y + 0.5))
}

pub(crate) fn offset(state: &Value, id: &str) -> Option<Point> {
    let at = crate::tactical_geometry::actor_point(state, id)?;
    let start = origin(state, id, at);
    let delta = Point::new(start.x - at.x - 0.5, start.y - at.y - 0.5);
    (delta.x.abs() > 1e-9 || delta.y.abs() > 1e-9).then_some(delta)
}

/// Пять футов от центра толкающего по прямой. При препятствии нельзя
/// сдвигать цель по другой оси или возвращать её в центр клетки.
pub(crate) fn shove(state: &Value, source: &str, target: &str) -> Option<(Vec<Point>, Value)> {
    use crate::geometry::footprint::combat_center;
    use crate::tactical_geometry::{actor_point, scene_tactical_map, tactical_cell_map};

    let from = actor_point(state, target)?;
    let a = combat_center(state, source, actor_point(state, source)?);
    let b = combat_center(state, target, from);
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let distance = super::planar_length(dx, dy);
    if distance <= 1e-9 {
        return None;
    }
    let start = origin(state, target, from);
    let end = Point::new(start.x + dx / distance, start.y + dy / distance);
    let mut lengths = Lengths::new(start);
    let route = trace_path(
        state, target, start, end, std::iter::empty(), &tactical_cell_map(state),
        scene_tactical_map(state).as_ref(), Some(&mut lengths),
    ).ok()?;
    let destination = metres(end);
    let path = lengths.path(route.cells.len(), &destination);
    let mut cells = route.cells;
    if cells.is_empty() {
        cells.push(cell(end));
    }
    Some((cells, json!({"combat_point_version":2, "combat_point":destination, "combat_path":path})))
}

/// Толчок сохраняет смещение от якоря, если весь перенесённый путь свободен.
/// Проверка выполняется до записи события, при replay используются только данные.
pub(crate) fn forced(state: &Value, id: &str, mut payload: Value) -> Value {
    let Some(delta) = offset(state, id).filter(|_| sk_core::game::combat_active(state)) else {
        return payload;
    };
    let from = Point::from_value(payload.get("from"));
    if crate::tactical_geometry::actor_point(state, id) != Some(from) {
        return payload;
    }
    let shifted = |p: Point| Point::new(p.x + 0.5 + delta.x, p.y + 0.5 + delta.y);
    let mut via: Vec<_> = payload["path"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| shifted(Point::from_value(Some(p))))
        .collect();
    let Some(end) = via.pop() else { return payload };
    let start = shifted(from);
    let map = crate::tactical_geometry::scene_tactical_map(state);
    let cells = crate::tactical_geometry::tactical_cell_map(state);
    let mut lengths = Lengths::new(start);
    if let Ok(route) = trace_path(
        state,
        id,
        start,
        end,
        via.into_iter(),
        &cells,
        map.as_ref(),
        Some(&mut lengths),
    ) {
        payload["combat_point_version"] = json!(2);
        payload["combat_point"] = metres(end);
        payload["combat_path"] = lengths.path(route.cells.len(), &payload["combat_point"]);
    }
    payload
}

/// Для планировщика: фактическая цена движения к последней точке в футах.
/// Переданный тактический маршрут служит обходом, если прямой путь перекрыт.
pub fn planned_cost(state: &Value, id: &str, path: &[Point]) -> Option<f64> {
    let Some(&to) = path.last() else {
        return Some(0.0);
    };
    planned_cost_to(state, id, path, &center(to))
}

/// Цена пути до точного места внутри клетки, в том числе в исходной клетке.
pub fn planned_cost_to(state: &Value, id: &str, path: &[Point], point: &Value) -> Option<f64> {
    let from = crate::tactical_geometry::actor_point(state, id)?;
    let map = crate::tactical_geometry::scene_tactical_map(state);
    let cells = crate::tactical_geometry::tactical_cell_map(state);
    let (steps, parts) = trace(state, id, from, point, &cells, map.as_ref(), || {
        Some(path.to_vec())
    })
    .ok()?;
    let cost = crate::geometry::terrain::movement_step_cost_for(state, id, Some(map.as_ref()));
    Some(total(parts.cost(0, steps.len(), |p, transit| cost.metric_cost(p, transit))))
}

pub(crate) fn jump(
    state: &Value, id: &str, from: Point, input: &Value, cells: &CellMap<'_>, map: Option<&TacticalMap>,
) -> Result<(Vec<Point>, Lengths), Interrupt> {
    let start = origin(state, id, from);
    let end = local(input).ok_or_else(|| rule::<Interrupt>("Нужна точка приземления", "INVALID_COMBAT_POINT"))?;
    if super::planar_length(start.x - end.x, start.y - end.y) <= 1e-8 {
        return Err(rule("Укажите другую точку", "INVALID_COMBAT_POINT"));
    }
    let mut lengths = Lengths::new(start);
    lengths.jump = true;
    let route = trace_path(state, id, start, end, std::iter::empty(), cells, map, Some(&mut lengths))?;
    Ok((route.cells, lengths))
}

// Засчитывается только непрерывный прямой участок непосредственно перед отрывом.
// Координаты хранятся в метрах, расход движения (включая трудную местность) тут не участвует.
pub(crate) fn run_up(mut run: Value, path: &Value) -> Value {
    for pair in path.as_array().into_iter().flatten().collect::<Vec<_>>().windows(2) {
        let (Some(a), Some(b)) = (local(pair[0]), local(pair[1])) else { return Value::Null };
        let (dx, dz) = (b.x-a.x, b.y-a.y);
        let length = super::planar_length(dx, dz);
        if length < 1e-9 { continue; }
        let (x,z) = (dx/length,dz/length);
        let prior = if follows(&run, pair[0], x, z) { run["feet"].as_f64().unwrap_or_default() } else { 0. };
        run = json!({"x":x,"z":z,"feet":total(prior + length*5.),"end":pair[1]});
    }
    run
}

fn follows(run: &Value, start: &Value, x: f64, z: f64) -> bool {
    let (Some(a), Some(b)) = (local(&run["end"]),local(start)) else { return false };
    super::planar_length(a.x - b.x, a.y - b.y) < 1e-8
        && super::planar_length(run["x"].as_f64().unwrap_or_default() - x, run["z"].as_f64().unwrap_or_default() - z) < 1e-7
}

pub(crate) fn running(run: &Value, parts: &Lengths) -> bool {
    let start = parts.vertices[0].1;
    let end = parts.vertices[1].1;
    let (dx,dz) = (end.x-start.x,end.y-start.y);
    let length = super::planar_length(dx, dz);
    run["feet"].as_f64().unwrap_or_default() >= 10. && follows(run, &metres(start), dx/length, dz/length)
}

pub(crate) fn trace(
    state: &Value,
    id: &str,
    from: Point,
    input: &Value,
    cells: &CellMap<'_>,
    map: Option<&TacticalMap>,
    detour: impl FnOnce() -> Option<Vec<Point>>,
) -> Result<(Vec<Point>, Lengths), Interrupt> {
    let center = |p: Point| Point::new(p.x + 0.5, p.y + 0.5);
    let start = origin(state, id, from);
    let end = local(input)
        .ok_or_else(|| rule::<Interrupt>("Нужна точка назначения", "INVALID_COMBAT_POINT"))?;
    if super::planar_length(start.x - end.x, start.y - end.y) <= 1e-8 {
        return Err(rule("Укажите другую точку", "INVALID_COMBAT_POINT"));
    }
    let check = |a: Point, b: Point, via: Vec<Point>| {
        let mut lengths = Lengths::new(a);
        lengths.transit = true;
        let route = trace_path(
            state,
            id,
            a,
            b,
            via.into_iter(),
            cells,
            map,
            Some(&mut lengths),
        )?;
        if let Some(site) = state.get("road_fight").and_then(|f| f.get("site")) {
            if !crate::geometry::stormberg::road::path_clear(site, &lengths.movement_points()) {
                return Err(rule("Путь преграждает препятствие или крутой склон.", "WORLD_WALK_BLOCKED"));
            }
        }
        Ok((route.cells, lengths))
    };
    match check(start, end, vec![]) {
        Err(error) if cell(end) != from => {
            let Some(path) = detour().filter(|p| p.len() <= 256) else {
                return Err(error);
            };
            // Оставляем лишь повороты, до которых есть прямой проход всей
            // фигуры. Повторная трассировка считает цену уже сглаженного пути.
            let mut nodes: Vec<_> = std::iter::once(from).chain(path).map(center).collect();
            nodes.push(end);
            let mut a = start;
            let mut via = Vec::new();
            let mut next = 0;
            while next < nodes.len() {
                let mut last = next;
                while last + 1 < nodes.len() && check(a, nodes[last + 1], vec![]).is_ok() {
                    last += 1;
                }
                if last + 1 == nodes.len() {
                    break;
                }
                a = nodes[last];
                via.push(a);
                next = last + 1;
            }
            check(start, end, via)
        }
        result => result,
    }
}
