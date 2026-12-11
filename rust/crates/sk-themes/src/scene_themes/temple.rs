//! Наземный храм. Ось входа ведёт по ковровой дорожке между симметричными
//! рядами скамей и колонн к алтарю на тёмном помосте апсиды; за алтарём —
//! окна во двор, по сторонам — ризница и часовня.

use std::collections::HashSet;

use serde_json::json;
use sk_core::Point;
use sk_map_core::scene_features::{raise_dais_from, DaisOptions};
use sk_scene_base::asset_registry::asset_by_id;
use sk_tactical::tactical_map::{self as tm, CellPatch, EdgeKind, EdgePatch, MapResult, TacticalMap};

const VESTIBULE: &str = "zone-0";
const NAVE: &str = "zone-1";
const SANCTUARY: &str = "zone-2";
const YARD: &str = "churchyard";
const AISLE: &str = "temple-aisle";

struct TempleAxis {
    y: i64,
    direction: i64,
    front: i64,
    rear: i64,
    nave_start: i64,
}

impl TempleAxis {
    fn of(map: &TacticalMap) -> Option<Self> {
        let spawn = map.spawn_points.iter().find(|point| point.role == "party")?;
        let y = spawn.y;
        let cells = |zone: &'static str| (0..map.width).filter(move |x| tm::cell_at(map, *x, y).is_some_and(|cell| cell.passable && cell.zone == zone));
        let direction = if spawn.x < cells(SANCTUARY).min()? { 1 } else { -1 };
        let front = cells(VESTIBULE).min_by_key(|x| x * direction)?;
        let rear = cells(SANCTUARY).max_by_key(|x| x * direction)?;
        let nave_start = cells(NAVE).min_by_key(|x| x * direction)?;
        Some(Self { y, direction, front, rear, nave_start })
    }
}

/// Срезанные углы апсиды: по три клетки у двух крайних углов за алтарём
/// уходят во двор ступенькой по диагонали. Возвращает срезанные клетки и
/// пары «алтарная → срез» для окон на скосах.
fn chamfer_apse(map: &mut TacticalMap, axis: &TempleAxis) -> MapResult<(Vec<(i64, i64)>, Vec<((i64, i64), (i64, i64))>)> {
    let rear: Vec<i64> = (0..map.height).filter(|&y| tm::cell_at(map, axis.rear, y).is_some_and(|cell| cell.passable && cell.zone == SANCTUARY)).collect();
    let (Some(&top), Some(&bottom)) = (rear.first(), rear.last()) else { return Ok((Vec::new(), Vec::new())) };
    if bottom - top < 8 {
        return Ok((Vec::new(), Vec::new()));
    }
    let inner = axis.rear - axis.direction;
    let sanctuary = |map: &TacticalMap, x: i64, y: i64| tm::cell_at(map, x, y).is_some_and(|cell| cell.passable && cell.zone == SANCTUARY);
    let mut cut = Vec::new();
    let mut slants = Vec::new();
    for (corner, step) in [(top, 1), (bottom, -1)] {
        let cells = [(axis.rear, corner), (axis.rear, corner + step), (inner, corner)];
        if !cells.iter().all(|&(x, y)| sanctuary(map, x, y)) || !sanctuary(map, inner, corner + step) {
            continue;
        }
        cut.extend(cells);
        slants.push(((inner, corner + step), (axis.rear, corner + step)));
    }
    let wall = EdgePatch { kind: Some("wall"), blocks_move: Some(true), blocks_sight: Some(true), cover: Some("three_quarters"), door_id: None };
    for &(x, y) in &cut {
        tm::set_cell(map, x, y, &CellPatch { passable: Some(false), zone: Some("rock"), ..CellPatch::default() })?;
    }
    for &(x, y) in &cut {
        for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
            if tm::cell_passable(map, x + dx, y + dy) {
                tm::set_edge(map, x, y, x + dx, y + dy, &wall)?;
            }
        }
    }
    Ok((cut, slants))
}

pub(crate) fn open_temple_exterior(map: &mut TacticalMap, with_square: bool) -> MapResult<()> {
    let Some(axis) = TempleAxis::of(map) else { return Ok(()) };
    let (chamfered, slants) = chamfer_apse(map, &axis)?;
    tm::add_zone(map, &json!({ "id": YARD, "kind": "exterior", "material": "grass", "lightLevel": "bright" }))?;
    if with_square {
        tm::add_zone(map, &json!({ "id": "square", "kind": "exterior", "material": "stone", "floor": "flagstone", "lightLevel": "bright", "label": "Площадь перед храмом" }))?;
    }
    // Двор ограничен двумя клетками вдоль стен. Каменная дорожка от входа
    // доходит до края карты; остальная местность лежит за пределами сцены.
    let yard: HashSet<_> = tm::cells(map).filter(|cell| cell.passable).flat_map(|cell| {
        (-2i64..=2).flat_map(move |dy| (-2 + dy.abs()..=2 - dy.abs()).map(move |dx| (cell.x + dx, cell.y + dy)))
    }).collect();
    for y in 0..map.height {
        for x in 0..map.width {
            if tm::cell_at(map, x, y).is_none_or(|cell| cell.zone != "rock") {
                continue;
            }
            let front_distance = (axis.front - x) * axis.direction;
            let at_approach = front_distance > 0 && (y - axis.y).abs() <= 1;
            let at_square = with_square && (1..=9).contains(&front_distance) && (y - axis.y).abs() <= 8;
            if !at_approach && !at_square && !yard.contains(&(x, y)) {
                if let Some(index) = tm::cell_index(map, x, y) {
                    map.layers.present[index / 8] &= !(1 << (index % 8));
                }
                continue;
            }
            let material = if at_approach || at_square { "stone" } else { "grass" };
            let zone = if at_square { "square" } else { YARD };
            tm::set_cell(map, x, y, &CellPatch { passable: Some(true), zone: Some(zone), material: Some(material), ..CellPatch::default() })?;
        }
    }
    // Срез стал двором: стены между ним и двором больше не нужны.
    let open = EdgePatch { kind: Some("none"), blocks_move: None, blocks_sight: None, cover: None, door_id: None };
    for &(x, y) in &chamfered {
        for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
            if tm::cell_at(map, x + dx, y + dy).is_some_and(|cell| cell.passable && cell.zone == YARD) {
                tm::set_edge(map, x, y, x + dx, y + dy, &open)?;
            }
        }
    }
    tm::recompute_bounds(map);
    let outside = axis.front - axis.direction;
    tm::set_door(map, &json!({ "id": "temple-front-door", "x": axis.front.min(outside), "y": axis.y, "dir": "e", "state": "open" }))?;

    let window = EdgePatch { kind: Some("window"), blocks_move: Some(true), blocks_sight: Some(false), cover: Some("three_quarters"), door_id: None };
    let outside = axis.rear + axis.direction;
    let mut openings: Vec<((i64, i64), (i64, i64))> = [axis.y - 2, axis.y, axis.y + 2].into_iter().map(|y| ((axis.rear, y), (outside, y))).collect();
    // Окна на срезах апсиды смотрят из алтарной вкось, во двор за углом.
    openings.extend(slants);
    for ((ax, ay), (bx, by)) in openings {
        if tm::cell_at(map, ax, ay).is_some_and(|cell| cell.passable && cell.zone == SANCTUARY)
            && tm::cell_at(map, bx, by).is_some_and(|cell| cell.passable && cell.zone == YARD)
            && tm::edge_between(map, ax, ay, bx, by)?.is_some_and(|edge| edge.kind == EdgeKind::Wall)
        {
            tm::set_edge(map, ax, ay, bx, by, &window)?;
        }
    }
    nave_windows(map, &axis, &window)?;
    Ok(())
}

/// Высокие окна в боковых стенах нефа: парами друг против друга, через три
/// клетки, начиная от притвора. Окно ставится только там, где за стеной с
/// обеих сторон двор и по соседству нет ни двери, ни пристроенного помещения.
fn nave_windows(map: &mut TacticalMap, axis: &TempleAxis, window: &EdgePatch<'_>) -> MapResult<()> {
    let nave = |map: &TacticalMap, x: i64, y: i64| tm::cell_at(map, x, y).is_some_and(|cell| cell.passable && cell.zone == NAVE);
    let yard = |map: &TacticalMap, x: i64, y: i64| tm::cell_at(map, x, y).is_some_and(|cell| cell.passable && cell.zone == YARD);
    let door_near = |map: &TacticalMap, x: i64, y: i64, out: i64| {
        (x - 1..=x + 1).any(|x| tm::edge_between(map, x, y, x, out).ok().flatten().is_some_and(|edge| edge.kind == EdgeKind::Door))
    };
    // Сторона стены у столбца: крайняя клетка нефа и клетка двора за ней.
    let side = |map: &TacticalMap, x: i64, step: i64| -> Option<(i64, i64)> {
        let mut y = axis.y;
        while nave(map, x, y + step) || tm::cell_at(map, x, y + step).is_some_and(|cell| cell.passable && cell.zone == AISLE) {
            y += step;
        }
        if !nave(map, x, y) {
            return None;
        }
        let out = y + step;
        let clear = (x - 1..=x + 1).all(|x| yard(map, x, out) && nave(map, x, y))
            && tm::edge_between(map, x, y, x, out).ok().flatten().is_some_and(|edge| edge.kind == EdgeKind::Wall)
            && !door_near(map, x, y, out);
        clear.then_some((y, out))
    };
    let columns: Vec<i64> = (0..map.width).filter(|&x| nave(map, x, axis.y - 1) || nave(map, x, axis.y + 1)).collect();
    let mut ordered = columns.clone();
    ordered.sort_by_key(|x| (x - axis.nave_start) * axis.direction);
    let mut last: Option<i64> = None;
    for x in ordered {
        if last.is_some_and(|last| (x - last).abs() < 3) {
            continue;
        }
        let (Some((top, above)), Some((bottom, below))) = (side(map, x, -1), side(map, x, 1)) else { continue };
        tm::set_edge(map, x, top, x, above, window)?;
        tm::set_edge(map, x, bottom, x, below, window)?;
        last = Some(x);
    }
    Ok(())
}

pub(crate) fn furnish_surface_temple(map: &mut TacticalMap, font_by_altar: bool, incense_by_columns: bool) -> MapResult<()> {
    let Some(axis) = TempleAxis::of(map) else { return Ok(()) };
    for zone in &mut map.zones {
        match zone.id.as_str() {
            // Ровные плиты: «flagstone» в объёме читается булыжной россыпью.
            NAVE | VESTIBULE => zone.set_floor(Some("marble".into())),
            // Тёмное дерево помоста: светлый алтарь читается на нём издали.
            SANCTUARY => zone.set_floor(Some("planks-dark".into())),
            _ if matches!(zone.label.as_str(), "Ризница" | "Часовня") => zone.set_floor(Some("parquet".into())),
            _ => {}
        }
    }
    tm::add_zone(map, &json!({ "id": AISLE, "kind": "interior", "material": "stone", "floor": "marble", "lightLevel": "dim" }))?;
    for x in 0..map.width {
        if tm::cell_at(map, x, axis.y).is_some_and(|cell| cell.passable && matches!(cell.zone, NAVE | VESTIBULE)) {
            tm::set_cell(map, x, axis.y, &CellPatch { zone: Some(AISLE), ..CellPatch::default() })?;
        }
    }

    let y = axis.y;
    let back = |distance| axis.rear - distance * axis.direction;
    let along = |distance| axis.nave_start + distance * axis.direction;
    raise_dais_from(map, SANCTUARY, &DaisOptions { height: 5, depth: 3 }, Some((axis.front, y)))?;
    // Алтарь по оси, по бокам симметрично: реликварий и статуя, свечи за
    // алтарём у окон, жаровни у подножия помоста.
    place(map, SANCTUARY, "altar", "ritual-altar", &[(back(2).min(back(1)), y), (back(2).max(back(1)), y)])?;
    place(map, SANCTUARY, "reliquary", "ritual-reliquary", &[(back(1), y - 2)])?;
    place(map, SANCTUARY, "statue", "ritual-statue", &[(back(1), y + 2)])?;
    place(map, SANCTUARY, "candelabra", "ritual-candles-a", &[(back(0), y - 1)])?;
    place(map, SANCTUARY, "candelabra", "ritual-candles-b", &[(back(0), y + 1)])?;
    place(map, SANCTUARY, "brazier", "ritual-brazier-a", &[(back(3), y - 2)])?;
    place(map, SANCTUARY, "brazier", "ritual-brazier-b", &[(back(3), y + 2)])?;
    if font_by_altar {
        place(map, SANCTUARY, "font_basin", "ritual-font", &[(back(4), y - 3)])?;
    } else {
        place(map, VESTIBULE, "font_basin", "ritual-font", &[(axis.front + 2 * axis.direction, y + 2)])?;
    }

    // Красная дорожка от подножия помоста к порогу: ковры 4×3 встык по оси,
    // на три ряда — сама ось и свободные проходы у скамей. Остаток короче
    // ковра остаётся голыми плитами у двери.
    let lane = |map: &TacticalMap, x: i64| (y - 1..=y + 1).all(|row| tm::cell_at(map, x, row).is_some_and(|cell| cell.passable && cell.elevation == 0));
    let mut run = Vec::new();
    let mut x = back(0);
    while (x - axis.front) * axis.direction > 0 && !lane(map, x) {
        x -= axis.direction;
    }
    while (x - axis.front) * axis.direction > 0 && lane(map, x) {
        run.push(x);
        x -= axis.direction;
    }
    for (index, chunk) in run.chunks_exact(4).enumerate() {
        let (low, high) = (chunk[0].min(chunk[3]), chunk[0].max(chunk[3]));
        let footprint: Vec<_> = (y - 1..=y + 1).flat_map(|row| (low..=high).map(move |x| Point::new(x, row))).collect();
        tm::add_prop(map, &json!({
            "id": format!("temple-runner-{index}"), "assetId": "rug_red_large", "x": (low + high + 1) as f64 / 2.0, "y": y as f64 + 0.5,
            "rotation": 90, "scale": 1, "footprint": footprint, "zOrder": 1, "blocksMove": false, "blocksSight": false,
            "cover": "none", "destructible": false, "hp": 0, "interactive": false,
        }))?;
    }
    // Огни вдоль пути: жаровни у входа, подсвечники в начале нефа.
    place(map, VESTIBULE, "brazier", "temple-door-brazier-a", &[(axis.front + axis.direction, y - 2)])?;
    place(map, VESTIBULE, "brazier", "temple-door-brazier-b", &[(axis.front + axis.direction, y + 2)])?;
    place(map, NAVE, "candelabra", "temple-nave-candles-a", &[(along(0), y - 2)])?;
    place(map, NAVE, "candelabra", "temple-nave-candles-b", &[(along(0), y + 2)])?;

    for (row, side) in [-1, 1].into_iter().enumerate() {
        for (index, distance) in [2, 5, 8].into_iter().enumerate() {
            place(map, NAVE, "pillar", &format!("colonnade-temple-{row}-{index}"), &[(along(distance), y + side * 5)])?;
        }
        for (index, distance) in [2, 4, 6, 8].into_iter().enumerate() {
            let x = along(distance);
            place(map, NAVE, "prayer_bench", &format!("temple-bench-{row}-{index}"), &[(x, y + side * 2), (x, y + side * 3)])?;
        }
        if incense_by_columns {
            place(map, NAVE, "incense_burner", &format!("temple-incense-{row}"), &[(along(8), y + side * 4)])?;
        }
    }
    Ok(())
}

fn place(map: &mut TacticalMap, zone: &str, asset_id: &str, id: &str, cells: &[(i64, i64)]) -> MapResult<()> {
    let Some(asset) = asset_by_id(asset_id) else { return Ok(()) };
    if cells.iter().any(|&(x, y)| !tm::cell_at(map, x, y).is_some_and(|cell| cell.passable && cell.zone == zone)) {
        return Ok(());
    }
    let (min_x, max_x) = (cells.iter().map(|cell| cell.0).min().unwrap_or(0), cells.iter().map(|cell| cell.0).max().unwrap_or(0));
    let (min_y, max_y) = (cells.iter().map(|cell| cell.1).min().unwrap_or(0), cells.iter().map(|cell| cell.1).max().unwrap_or(0));
    let footprint: Vec<_> = cells.iter().map(|&(x, y)| Point::new(x, y)).collect();
    // Предмет в столбец (скамья поперёк нефа) развёрнут; в строку (алтарь
    // вдоль оси) стоит как в каталоге.
    let column = max_y > min_y && max_x == min_x;
    tm::add_prop(map, &json!({
        "id": id, "assetId": asset_id, "x": (min_x + max_x + 1) as f64 / 2.0, "y": (min_y + max_y + 1) as f64 / 2.0,
        "rotation": if column { 90 } else { 0 }, "footprint": footprint,
        "blocksMove": asset.blocks_move, "blocksSight": asset.blocks_sight, "cover": asset.cover,
        "destructible": asset.destructible, "hp": asset.hp, "interactive": asset.interactive,
    }))?;
    Ok(())
}
