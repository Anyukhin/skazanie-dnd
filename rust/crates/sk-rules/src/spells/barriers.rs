//! Прямые вертикальные стены PHB 2014 занимают рёбра между клетками.
//! Рабочая карта живёт только на время расчёта. В журнал и снимок попадают
//! клетки и сторона стены, без замены карты сцены или её статичных дверей.

use serde_json::{json, Value};
use sk_core::{game, js, RuleError};
use sk_geometry::Point;
use sk_tactical::tactical_map::{self as map, TacticalMap};

use crate::executable::Executable;
use crate::tactical_geometry::{actor_footprint_cells_at, actor_point, is_walkable_cell, map_cell_at, map_edge_between, sign, Scene};

fn active(state: &Value) -> impl Iterator<Item = &Value> {
    game::mechanics(state).get("active_effects").and_then(Value::as_array).into_iter().flatten()
        .filter(|area| area["barrier"]["version"] == 1 && matches!(area["barrier"]["kind"].as_str(), Some("force" | "stone")))
}

pub(crate) fn present(state: &Value) -> bool {
    active(state).next().is_some()
}

pub fn neighbour(point: Point, side: &str) -> Option<Point> {
    Some(match side {
        "west" => Point::new(point.x - 1.0, point.y),
        "east" => Point::new(point.x + 1.0, point.y),
        "north" => Point::new(point.x, point.y - 1.0),
        "south" => Point::new(point.x, point.y + 1.0),
        _ => return None,
    })
}

/// Взгляд проходит сквозь невидимую стену силы. Движение и физическая
/// линия действия упираются в обе стены, включая последний шаг луча.
pub(crate) fn map_for(state: &Value, mut base: Option<TacticalMap>, sight_only: bool) -> Option<TacticalMap> {
    for effect in active(state) {
        if sight_only && effect["barrier"]["kind"] == "force" {
            continue;
        }
        let Some(side) = effect["barrier"]["side"].as_str() else { continue };
        if base.is_none() {
            let cells = state["scene"]["cells"].as_array()?;
            base = map::tactical_map_from_legacy_cells(cells, &Default::default()).ok();
        }
        let map = base.as_mut()?;
        let patch = map::EdgePatch { kind: Some("wall"), blocks_move: Some(true), blocks_sight: Some(true), ..Default::default() };
        for cell in effect["cells"].as_array().into_iter().flatten() {
            let a = Point::from_value(Some(cell));
            let Some(b) = neighbour(a, side) else { continue };
            if map_cell_at(map, a.x, a.y).is_some() && map_cell_at(map, b.x, b.y).is_some() {
                let _ = map::set_edge(map, a.x as i64, a.y as i64, b.x as i64, b.y as i64, &patch);
            }
        }
    }
    base
}

pub(crate) struct Wall {
    pub cells: Vec<Point>,
    pub barrier: Value,
}

/// Из разрешённых карточкой десяти панелей берём непрерывный открытый
/// отрезок вдоль ближней к заклинателю стороны выбранной клетки.
pub(crate) fn layout(state: &Value, command: &Value, spell: &Executable) -> Result<Option<Wall>, RuleError> {
    let Some(kind @ ("force" | "stone")) = spell["createsAreaEffect"]["physicalBarrier"].as_str() else { return Ok(None) };
    let to = Point::from_value(command.get("to"));
    let from = actor_point(state, &js::s(command.get("actor_id"))).ok_or_else(|| RuleError::new("MAP_POSITION_REQUIRED", "Заклинатель должен находиться на карте"))?;
    let dx = sign(to.x - from.x);
    let dy = sign(to.y - from.y);
    let side = match (dx as i64, dy as i64) {
        (1, 0) => "west",
        (-1, 0) => "east",
        (0, 1) => "north",
        (0, -1) => "south",
        _ => return Err(RuleError::new("WALL_DIRECTION_REQUIRED", "Выберите клетку по горизонтали или вертикали от заклинателя")),
    };
    let scene = Scene::new(state);
    let line = crate::areas::shape::wall_cells_in(&scene, command, spell);
    let unsuitable = || RuleError::new("WALL_PLACEMENT_UNAVAILABLE", "Нужна открытая свободная граница длиной хотя бы 10 футов. Для каменной стены нужна каменная опора");
    let centre = line.iter().position(|&cell| cell == to).ok_or_else(unsuitable)?;
    let stone = kind == "stone";
    let bodies: Vec<_> = game::list_actors(state).into_iter().map(|actor| actor_footprint_cells_at(state, &game::actor_id(actor), None)).collect();
    let usable = |point: Point| {
        let Some(next) = neighbour(point, side) else { return false };
        let open = |cell: Point| scene.cell(cell).is_some_and(|tile| js::is_true(tile.get("revealed")) && is_walkable_cell(Some(tile)));
        if !open(point) || !open(next) || scene.map().is_some_and(|map| map_edge_between(map, point, next).is_some()) {
            return false;
        }
        if stone && !scene.map().and_then(|map| map_cell_at(map, point.x, point.y))
            .map_or_else(|| scene.cell(point).is_some_and(|tile| tile["material"] == "stone"), |tile| tile.material == "stone") {
            return false;
        }
        // Не выполняем выталкивание из тела и не замуровываем существо
        // без положенной ему реакции на спасбросок.
        !bodies.iter().any(|body| {
            let left = body.contains(&point);
            let right = body.contains(&next);
            (left && right) || (stone && (left || right))
        })
    };
    if !usable(to) {
        return Err(unsuitable());
    }
    let mut first = centre;
    let mut last = centre;
    while first > 0 && usable(line[first - 1]) {
        first -= 1;
    }
    while last + 1 < line.len() && usable(line[last + 1]) {
        last += 1;
    }
    if first == last {
        return Err(unsuitable());
    }
    // Отрезок из целых десятифутовых панелей всегда содержит указанную точку.
    if (last - first) % 2 == 0 {
        if centre == last { first += 1; } else { last -= 1; }
    }
    Ok(Some(Wall { cells: line[first..=last].to_vec(), barrier: json!({"version": 1, "kind": kind, "side": side}) }))
}
