//! Свободная ходьба героя. Сервер восстанавливает путь центра
//! и проверяет весь след фигуры, включая углы между соседними клетками.

use serde::Deserialize;
use serde_json::Value;
use sk_core::game;
use sk_geometry::Point;
use sk_tactical::tactical_map::{cell_at, TacticalMap};

use crate::geometry::footprint::{actor_footprint_fits, FitOptions};
use crate::pause::{rule, Interrupt};
use crate::tactical_geometry::{footprint_step_blocked, key_of, occupied_positions, prop_movement_positions, CellMap};

const HALF_WIDTH: f64 = 0.2;
const MAX_DISTANCE: f64 = 6.0;
const MAX_BENDS: usize = 24;
const MAX_CROSSINGS: usize = 12;

/// Длина отрезка в пределах тактической карты. Порядок операций фиксирован:
/// системный hypot на разных платформах даёт разные последние биты цены пути.
pub fn planar_length(dx: f64, dy: f64) -> f64 {
    (dx * dx + dy * dy).sqrt()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Position {
    x: f64,
    y: f64,
}

impl Position {
    fn point(&self) -> Point {
        Point::new(self.x, self.y)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Walk {
    location_id: String,
    #[serde(default)]
    level_index: i64,
    from: Position,
    #[serde(default)]
    via: Vec<Position>,
    x: f64,
    y: f64,
}

fn request(input: &Value) -> Option<Walk> {
    if input.get("via").is_some_and(|via| via.as_array().is_none_or(|a| a.len() > MAX_BENDS)) {
        return None;
    }
    Walk::deserialize(input).ok()
}

/// Санитайзер HTTP пропускает только известные поля и числовые точки.
pub fn valid_request(input: &Value) -> bool {
    request(input).is_some()
}

fn cell(p: Point) -> Point {
    Point::new(p.x.floor(), p.y.floor())
}

fn blocked() -> Interrupt {
    rule("На пути препятствие или граница открытой карты", "WALK_BLOCKED")
}

/// В пределах каждого интервала клетки под центром и четырьмя углами
/// неизменны. Проверка середины каждого интервала не зависит от частоты
/// кадров, скорости героя и длины отрезка около угла стены.
fn grid_cuts(cuts: &mut Vec<f64>, a: f64, b: f64) {
    if a == b {
        return;
    }
    for offset in [-HALF_WIDTH, 0.0, HALF_WIDTH] {
        let start = a + offset;
        let end = b + offset;
        for line in (start.min(end).floor() as i64 + 1)..=(start.max(end).floor() as i64) {
            let t = (line as f64 - start) / (b - a);
            if t > 0.0 && t < 1.0 {
                cuts.push(t);
            }
        }
    }
}

// Клетки авторского стола включают свободные подходы и стулья. При WASD
// проверяем непрерывный след по столешнице и спинкам. Для крупных фигур,
// повреждённого стола и иной планировки сохраняем полное клеточное пятно.
pub(crate) fn council_layout(map: &TacticalMap) -> bool {
    map.location_id == "astohan-stormberg" && map.level_index == 0
        && map.seed == "authored-tactical:astohan-stormberg:v1" && (map.width, map.height) == (24, 18)
        && map.prop("war-table").is_some_and(|p| {
            p.asset_id == "table_royal" && p.state.is_empty() && p.blocks_move
                && (p.x == 12.0 || p.x == 12.5) && p.y == 8.5 && p.rotation == 90.0 && p.scale == 1.0 && p.mount.is_none()
                && p.footprint.len() == 10 && (11..=12).all(|x| (6..=10).all(|y| p.footprint.contains(&sk_core::Point { x, y })))
        })
}

// Полуразмеры в клетках. Синхронно с councilObstacles на клиенте.
// Стулья входят в исходное пятно, у каждого свободна клетка подхода.
const COUNCIL: [(f64, f64, f64, f64); 5] = [
    (12.0, 8.5, 0.45, 1.35),
    (11.20, 7.55, 0.19, 0.19), (11.20, 9.45, 0.19, 0.19),
    (12.80, 7.55, 0.19, 0.19), (12.80, 9.45, 0.19, 0.19),
];

fn crosses_council(a: Point, b: Point) -> bool {
    COUNCIL.iter().any(|&(x, y, w, h)| {
        let mut enter = 0.0_f64;
        let mut leave = 1.0_f64;
        for (start, delta, center, half) in [(a.x, b.x - a.x, x, w), (a.y, b.y - a.y, y, h)] {
            let min = center - half - HALF_WIDTH;
            let max = center + half + HALF_WIDTH;
            if delta == 0.0 {
                if start <= min || start >= max { return false; }
            } else {
                let t0 = (min - start) / delta;
                let t1 = (max - start) / delta;
                enter = enter.max(t0.min(t1));
                leave = leave.min(t0.max(t1));
            }
        }
        enter < leave
    })
}

pub(crate) struct Route {
    pub cells: Vec<Point>,
    pub end: Point,
}

// Простое касание стены допустимо. Проверяем каждую клетку под фигурой
// и рёбра между ними, даже если центр ещё в старой клетке.
fn footprint_fits(point: Point, map: Option<&TacticalMap>, actor: Option<&Value>, free: impl Fn(Point) -> bool) -> bool {
    let min_x = (point.x - HALF_WIDTH).floor() as i64;
    let min_y = (point.y - HALF_WIDTH).floor() as i64;
    let max_x = (point.x + HALF_WIDTH).ceil() as i64 - 1;
    let max_y = (point.y + HALF_WIDTH).ceil() as i64 - 1;
    for y in min_y..=max_y {
        for x in min_x..=max_x {
            let at = Point::new(x as f64, y as f64);
            if !free(at)
                || (x < max_x && footprint_step_blocked(map, actor, at, Point::new(at.x + 1.0, at.y)))
                || (y < max_y && footprint_step_blocked(map, actor, at, Point::new(at.x, at.y + 1.0)))
            {
                return false;
            }
        }
    }
    true
}

/// Пришедший сосед или закрытая дверь могут перекрыть край фигуры.
/// Возвращаем только задетых героев в центр их же тактической клетки.
pub(crate) fn center_obstructed(state: &mut Value, door_changed: bool) {
    let Some(positions) = state["mechanics"]["positions"].as_object() else { return };
    let map = std::cell::LazyCell::new(|| crate::tactical_geometry::scene_tactical_map(state));
    let mut recenter = Vec::new();
    for (id, position) in positions {
        let Some(saved) = position.get("walk") else { continue };
        let Ok(pos) = Position::deserialize(saved) else { continue };
        let point = pos.point();
        let anchor = cell(point);
        if footprint_fits(point, None, None, |at| at == anchor) { continue; }
        let occupied = occupied_positions(state, Some(id), true);
        let doors = if door_changed { map.as_ref() } else { None };
        if !footprint_fits(point, doors, game::find_actor(state, id), |at| !occupied.contains(&key_of(at))) {
            recenter.push(id.clone());
        }
    }
    drop(map);
    for id in recenter {
        if let Some(position) = state["mechanics"]["positions"][&id].as_object_mut() {
            position.shift_remove("walk");
        }
    }
}

pub(crate) fn trace(
    state: &Value,
    id: &str,
    from: Point,
    to: Point,
    input: &Value,
    cells: &CellMap<'_>,
    map: Option<&TacticalMap>,
) -> Result<Route, Interrupt> {
    let walk = request(input).ok_or_else(|| rule::<Interrupt>("Нужны координаты маршрута", "INVALID_WALK"))?;
    let end = Point::new(walk.x, walk.y);
    let saved = &state["mechanics"]["positions"][id]["walk"];
    let start = Position::deserialize(saved).ok().map(|pos| pos.point()).filter(|pos| cell(*pos) == from)
        .unwrap_or(Point::new(from.x + 0.5, from.y + 0.5));
    if walk.location_id != state["scene"]["location_id"].as_str().unwrap_or("")
        || walk.level_index != sk_director::adventure_director::scene_level_index(state)
        || (walk.from.x - start.x).abs() > 1e-5 || (walk.from.y - start.y).abs() > 1e-5
    {
        return Err(rule("Герой уже в другом месте. Обновите позицию", "WALK_ORIGIN_CHANGED"));
    }
    if cell(end) != to {
        return Err(rule("Координата не соответствует клетке назначения", "INVALID_WALK"));
    }
    trace_path(state, id, start, end, walk.via.iter().map(Position::point), cells, map, None)
}

pub mod combat;

#[allow(clippy::too_many_arguments)]
fn trace_path(
    state: &Value, id: &str, start: Point, end: Point,
    via: impl Iterator<Item = Point>, cells: &CellMap<'_>, map: Option<&TacticalMap>,
    mut metric: Option<&mut combat::Lengths>,
) -> Result<Route, Interrupt> {
    let (max_distance, max_crossings) = if metric.is_some() { (120.0, 256) } else { (MAX_DISTANCE, MAX_CROSSINGS) };
    if map.is_none() && !state["scene"]["map"].is_null() {
        return Err(blocked());
    }
    let barrier_map;
    let map = if crate::spells::barriers::present(state) {
        barrier_map = crate::spells::barriers::map_for(state, map.cloned(), false);
        Some(barrier_map.as_ref().ok_or_else(blocked)?)
    } else {
        map
    };
    let (occupied, obstacles) = if metric.is_some() {
        (crate::tactical_geometry::occupied_without_actors(state), combat::obstacles(state, id, metric.as_ref().is_some_and(|parts| parts.transit)))
    } else {
        (occupied_positions(state, Some(id), true), Vec::new())
    };
    let actor = game::find_actor(state, id);
    let size = sk_geometry::actor_footprint::footprint_size_for(actor);
    let council = sk_geometry::actor_footprint::footprint_size_for(actor) == 1 && map.is_some_and(council_layout);
    let props = if let Some(gallery) = map.filter(|_| council) {
        let mut without_table = gallery.clone();
        without_table.props.retain(|p| p.id != "war-table");
        prop_movement_positions(Some(&without_table))
    } else {
        prop_movement_positions(map)
    };
    let options = FitOptions { map: Some(map), cells: Some(cells), occupied: Some(&occupied), prop_occupied: Some(&props), allow_occupied: false };
    let mut path = Vec::new();
    // В проёме центр соседней клетки может попасть в простенок. Для
    // одиночной фигуры стены проверяем по атласу вдоль всего пути ниже.
    // Рёбра магических стен и занятые места остаются тактическими.
    let jump = metric.as_ref().is_some_and(|parts| parts.jump);
    let street = metric.is_some() && size == 1 && state["world_assault"]["site"].is_object();
    let mut previous = cell(start);
    let mut check = |point: Point| -> Result<(), Interrupt> {
        if !footprint_fits(point, map, actor, |at| {
            if jump && !street {
                let elevation = |p| cells.get(&key_of(p)).and_then(|c| c["elevation"].as_f64()).unwrap_or_default();
                if (0..size).any(|x| (0..size).any(|y| elevation(Point::new(at.x+x as f64, at.y+y as f64)) != elevation(cell(start)))) {
                    return false;
                }
            }
            if street {
                let key = key_of(at);
                return cells.get(&key).is_some_and(|c| c["revealed"] == true)
                    && !occupied.contains(&key) && !props.contains(&key);
            }
            (0..size).all(|dx| (0..size).all(|dy| {
                let tile = Point::new(at.x + dx as f64, at.y + dy as f64);
                cells.get(&key_of(tile)).is_some_and(|c| c["revealed"] == true)
                    && map.is_none_or(|m| cell_at(m, tile.x as i64, tile.y as i64).is_some_and(|c| c.passable && c.revealed))
            }))
                && actor_footprint_fits(state, id, at, options)
        }) {
            return Err(blocked());
        }
        let current = cell(point);
        if current != previous {
            if path.len() >= max_crossings {
                return Err(rule("Слишком много переходов за один шаг", "WALK_TOO_LONG"));
            }
            path.push(current);
            previous = current;
        }
        Ok(())
    };
    check(start)?;
    let mut length = 0.0;
    let mut a = start;
    for b in via.chain(std::iter::once(end)) {
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let segment = planar_length(dx, dy);
        length += segment;
        if length > max_distance + 1e-9 {
            return Err(rule("Слишком длинный отрезок ходьбы", "WALK_TOO_LONG"));
        }
        if (council && crosses_council(a, b)) || combat::blocked(a, b, size, &obstacles, end) { return Err(blocked()); }
        let mut cuts = vec![0.0, 1.0];
        grid_cuts(&mut cuts, a.x, b.x);
        grid_cuts(&mut cuts, a.y, b.y);
        cuts.sort_by(f64::total_cmp);
        for pair in cuts.windows(2) {
            if pair[0] == pair[1] {
                continue;
            }
            let t = (pair[0] + pair[1]) / 2.0;
            let mid = Point::new(a.x + dx * t, a.y + dy * t);
            check(mid)?;
            if let Some(lengths) = metric.as_deref_mut() {
                // При остановке сохраняем конец оплаченного отрезка внутри
                // последней пройденной области, а не середину шага.
                let t = pair[1] - (pair[1] - pair[0]) * 1e-8;
                let tip = Point::new(a.x + dx * t, a.y + dy * t);
                let at = |t| Point::new(a.x + dx * t, a.y + dy * t);
                let transit = combat::crossing(at(pair[0]), at(pair[1]), size, &obstacles);
                lengths.add(if cell(tip) == cell(mid) { tip } else { mid }, segment * (pair[1] - pair[0]), transit);
            }
        }
        check(b)?;
        if let Some(lengths) = metric.as_deref_mut() {
            lengths.add(b, 0.0, false);
            lengths.vertex(b);
        }
        a = b;
    }
    if let Some(lengths) = metric.as_ref().filter(|_| state["world_assault"].is_object()) {
        if jump {
            if !super::stormberg::road::assault_route(state, id, &state["world_assault"]["site"], &lengths.movement_points(), true) {
                return Err(rule("Прыжку мешает препятствие или перепад высоты", "WORLD_WALK_BLOCKED"));
            }
        } else {
            combat::check_assault(state, id, &lengths.movement_points())?;
        }
    }
    if length <= 1e-8 && metric.is_none() {
        return Err(rule("Укажите другую точку", "INVALID_WALK"));
    }
    Ok(Route { cells: path, end })
}
