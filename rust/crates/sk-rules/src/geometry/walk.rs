//! Свободная ходьба героя вне боя. Сервер восстанавливает путь центра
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
    let occupied = occupied_positions(state, Some(id), true);
    let props = prop_movement_positions(map);
    let actor = game::find_actor(state, id);
    let options = FitOptions { map: Some(map), cells: Some(cells), occupied: Some(&occupied), prop_occupied: Some(&props), allow_occupied: false };
    let mut path = Vec::new();
    let mut previous = from;
    let mut check = |point: Point| -> Result<(), Interrupt> {
        if !footprint_fits(point, map, actor, |at| {
            cells.get(&key_of(at)).is_some_and(|c| c["revealed"] == true)
                && map.is_none_or(|m| cell_at(m, at.x as i64, at.y as i64).is_some_and(|c| c.passable && c.revealed))
                && actor_footprint_fits(state, id, at, options)
        }) {
            return Err(blocked());
        }
        let current = cell(point);
        if current != previous {
            if path.len() >= MAX_CROSSINGS {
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
    for b in walk.via.iter().map(Position::point).chain(std::iter::once(end)) {
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        length += dx.hypot(dy);
        if length > MAX_DISTANCE + 1e-9 {
            return Err(rule("Слишком длинный отрезок ходьбы", "WALK_TOO_LONG"));
        }
        let mut cuts = vec![0.0, 1.0];
        grid_cuts(&mut cuts, a.x, b.x);
        grid_cuts(&mut cuts, a.y, b.y);
        cuts.sort_by(f64::total_cmp);
        for pair in cuts.windows(2) {
            if pair[0] == pair[1] {
                continue;
            }
            let t = (pair[0] + pair[1]) / 2.0;
            check(Point::new(a.x + dx * t, a.y + dy * t))?;
        }
        check(b)?;
        a = b;
    }
    if length <= 1e-8 {
        return Err(rule("Укажите другую точку", "INVALID_WALK"));
    }
    Ok(Route { cells: path, end })
}
