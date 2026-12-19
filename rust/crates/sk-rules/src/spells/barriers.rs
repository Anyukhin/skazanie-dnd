//! Физические стены PHB 2014 занимают рёбра между клетками.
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
        .filter(|area| area["barrier"]["version"] == 1 && matches!(area["barrier"]["kind"].as_str(), Some("force" | "stone" | "passage")))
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
        let barrier = &effect["barrier"];
        if base.is_none() {
            let cells = state["scene"]["cells"].as_array()?;
            base = map::tactical_map_from_legacy_cells(cells, &Default::default()).ok();
        }
        let map = base.as_mut()?;
        let patch = map::EdgePatch { kind: Some("wall"), blocks_move: Some(true), blocks_sight: Some(true), ..Default::default() };
        for (i, cell) in effect["cells"].as_array().into_iter().flatten().enumerate() {
            let Some(side) = barrier["side"].as_str().or_else(|| barrier["sides"][i].as_str()) else { continue };
            let a = Point::from_value(Some(cell));
            let Some(b) = neighbour(a, side) else { continue };
            if map_cell_at(map, a.x, a.y).is_some() && map_cell_at(map, b.x, b.y).is_some() {
                if effect["barrier"]["kind"] == "passage" {
                    if let Ok((x, y, dir)) = map::canonical_edge(a.x as i64, a.y as i64, b.x as i64, b.y as i64) {
                        if map.edge(x, y, dir).is_some_and(|edge| edge.kind == map::EdgeKind::Wall && edge.door_id.is_none()) {
                            map.remove_edge(x, y, dir);
                        }
                    }
                } else {
                    let _ = map::set_edge(map, a.x as i64, a.y as i64, b.x as i64, b.y as i64, &patch);
                }
            }
        }
    }
    base
}

pub(crate) struct Wall {
    pub cells: Vec<Point>,
    pub barrier: Value,
}

/// В постоянную карту переносим только завершённую стену. Временные
/// проходы и остальные эффекты не должны попасть в сохранённую геометрию.
pub(crate) fn settle(state: &mut Value, id: &Value) {
    let Some(wall) = active(state).find(|area| area["effect_id"] == *id && area["barrier"]["settles"] == true).cloned() else { return };
    let Some(side) = wall["barrier"]["side"].as_str() else { return };
    let Some(mut map) = crate::tactical_geometry::scene_tactical_map(state).or_else(|| {
        map::tactical_map_from_legacy_cells(state["scene"]["cells"].as_array()?, &Default::default()).ok()
    }) else { return };
    let patch = map::EdgePatch { kind: Some("wall"), blocks_move: Some(true), blocks_sight: Some(true), ..Default::default() };
    for cell in wall["cells"].as_array().into_iter().flatten() {
        let a = Point::from_value(Some(cell));
        let Some(b) = neighbour(a, side) else { return };
        if map_edge_between(&map, a, b).is_some() || map::set_edge(&mut map, a.x as i64, a.y as i64, b.x as i64, b.y as i64, &patch).is_err() {
            return;
        }
    }
    let _ = sk_tactical::combat_bounds::write_scene_tactical_map(state, &map);
}

pub(crate) fn ring_radius(state: &Value, command: &Value, spell: &Value) -> Option<i32> {
    if command["spell_option"] != "ring" || !game::uses_2014(state) {
        return None;
    }
    match spell["id"].as_str()? {
        "blade-barrier" => Some(6),
        "wall-of-thorns" | "wall-of-fire" => Some(2),
        _ => None,
    }
}

// Как у круговых областей 2014, начало на верхнем левом углу клетки.
// Берём внешнюю полосу шириной в одну клетку, оставляя центр пустым.
fn disk(center: Point, radius: i32) -> Vec<Point> {
    (-radius..radius).flat_map(|x| (-radius..radius).map(move |y| (x, y)))
        .filter(|&(x,y)| sk_geometry::circular_area_geometry::circular_cell_covered(Point::new(x as f64, y as f64), radius as f64))
        .map(|(x,y)| Point::new(center.x + x as f64, center.y + y as f64)).collect()
}

pub(crate) fn ring_cells(scene: &Scene<'_>, command: &Value, radius: i32) -> Vec<Point> {
    let center = Point::from_value(command.get("to"));
    let inner = disk(center, radius - 1);
    let mut ring = disk(center, radius);
    ring.retain(|p| !inner.contains(p));
    if ring.iter().any(|&p| !is_walkable_cell(scene.cell(p)) || crate::tactical_geometry::combat_ray(scene, center, p).blocked) {
        return Vec::new();
    }
    ring
}

// Купол занимает только внешние рёбра диска. Два разных ребра угловой
// клетки сохраняются независимо, поэтому путь по диагонали тоже закрыт.
fn force_dome(state: &Value, center: Point) -> Result<Wall, RuleError> {
    let scene = Scene::new(state);
    let inside = disk(center, 2);
    let invalid = || RuleError::new("WALL_PLACEMENT_UNAVAILABLE", "Для купола нужен свободный контур радиусом 10 футов, не пересекающий существ");
    for actor in game::list_actors(state) {
        let body = actor_footprint_cells_at(state, &game::actor_id(actor), None);
        if body.iter().any(|p| inside.contains(p)) && body.iter().any(|p| !inside.contains(p)) {
            return Err(invalid());
        }
    }
    let mut cells = Vec::new();
    let mut sides = Vec::new();
    let open = |p| scene.cell(p).is_some_and(|tile| tile["revealed"] == true && is_walkable_cell(Some(tile)));
    for &p in &inside {
        if !open(p) { return Err(invalid()); }
        for side in ["west", "east", "north", "south"] {
            let q = neighbour(p, side).ok_or_else(invalid)?;
            if inside.contains(&q) { continue; }
            if !open(q) || scene.map().is_some_and(|map| map_edge_between(map, p, q).is_some()) {
                return Err(invalid());
            }
            cells.push(p);
            sides.push(side);
        }
    }
    Ok(Wall { cells, barrier: json!({"version":1,"kind":"force","sides":sides,"radiusFeet":10}) })
}

/// Из разрешённых карточкой десяти панелей берём непрерывный открытый
/// отрезок вдоль ближней к заклинателю стороны выбранной клетки.
pub(crate) fn layout(state: &Value, command: &Value, spell: &Executable) -> Result<Option<Wall>, RuleError> {
    if let Some(radius) = ring_radius(state, command, spell) {
        let cells = ring_cells(&Scene::new(state), command, radius);
        if cells.is_empty() {
            return Err(RuleError::new("WALL_PLACEMENT_UNAVAILABLE", "Для кольца нужна свободная поверхность по всей окружности"));
        }
        return Ok(Some(Wall { cells, barrier: json!({"version":1,"kind":"ring","radiusFeet":radius * 5}) }));
    }
    if spell["createsAreaEffect"]["physicalBarrier"] == "passage" {
        return passage(state, command).map(Some);
    }
    let Some(kind @ ("force" | "stone")) = spell["createsAreaEffect"]["physicalBarrier"].as_str() else { return Ok(None) };
    let to = Point::from_value(command.get("to"));
    if kind == "force" && command["spell_option"] == "dome" {
        return force_dome(state, to).map(Some);
    }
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
    let closed_map = active(state).any(|area| area["barrier"]["kind"] == "passage")
        .then(|| crate::tactical_geometry::scene_tactical_map(state)).flatten();
    let bodies: Vec<_> = game::list_actors(state).into_iter().map(|actor| actor_footprint_cells_at(state, &game::actor_id(actor), None)).collect();
    let usable = |point: Point| {
        let Some(next) = neighbour(point, side) else { return false };
        let open = |cell: Point| scene.cell(cell).is_some_and(|tile| js::is_true(tile.get("revealed")) && is_walkable_cell(Some(tile)));
        if !open(point) || !open(next) || scene.map().is_some_and(|map| map_edge_between(map, point, next).is_some())
            || closed_map.as_ref().is_some_and(|map| map_edge_between(map, point, next).is_some()) {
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
    let mut barrier = json!({"version": 1, "kind": kind, "side": side});
    if stone {
        barrier["settles"] = json!(true);
    }
    if let Some(choice) = command["spell_option"].as_str().filter(|s| !s.is_empty() && *s != "auto") {
        let panels = choice.strip_prefix("panels-").and_then(|n| n.parse::<usize>().ok())
            .filter(|n| (1..=10).contains(n)).ok_or_else(unsuitable)?;
        let len = panels * 2;
        if len > last - first + 1 { return Err(unsuitable()); }
        first = centre.saturating_sub(panels).clamp(first, last + 1 - len);
        last = first + len - 1;
    }
    Ok(Some(Wall { cells: line[first..=last].to_vec(), barrier }))
}

/// Для однослойного ребра у проёма нет собственной клетки, поэтому после
/// закрытия внутри него никогда не остаются предметы или существа.
fn passage(state: &Value, command: &Value) -> Result<Wall, RuleError> {
    let invalid = || RuleError::new("PASSAGE_WALL_REQUIRED", "Выберите видимую сторону обычной стены из камня, штукатурки или дерева между двумя открытыми клетками. Двери и сплошные клетки не поддерживаются");
    let a = Point::from_value(command.get("to"));
    let scene = Scene::new(state);
    let base = crate::tactical_geometry::scene_tactical_map(state).ok_or_else(invalid)?;
    let side = command["spell_option"].as_str().ok_or_else(invalid)?;
    let b = neighbour(a, side).ok_or_else(invalid)?;
    let allowed = |p: Point| {
        scene.cell(p).is_some_and(|cell| cell["revealed"] == true && is_walkable_cell(Some(cell)))
            && map_cell_at(&base, p.x, p.y).is_some_and(|cell| matches!(cell.material, "stone" | "wood" | "marble" | "plaster"))
    };
    if !allowed(a) || !allowed(b) { return Err(invalid()); }
    for map in [&base, scene.map().ok_or_else(invalid)?] {
        let edge = map_edge_between(map, a, b).ok_or_else(invalid)?;
        if edge.kind != map::EdgeKind::Wall || edge.door_id.is_some() || !edge.blocks_move || !edge.blocks_sight {
            return Err(invalid());
        }
    }
    Ok(Wall { cells: vec![a], barrier: json!({"version":1,"kind":"passage","side":side}) })
}
