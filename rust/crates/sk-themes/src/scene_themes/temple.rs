//! Наземный храм. Витражи выходят во двор, а неф ведёт к помосту вдоль
//! мозаичной дорожки между скамьями и колоннами.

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

pub(crate) fn open_temple_exterior(map: &mut TacticalMap, with_square: bool) -> MapResult<()> {
    let Some(axis) = TempleAxis::of(map) else { return Ok(()) };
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
    tm::recompute_bounds(map);
    let outside = axis.front - axis.direction;
    tm::set_door(map, &json!({ "id": "temple-front-door", "x": axis.front.min(outside), "y": axis.y, "dir": "e", "state": "open" }))?;

    let window = EdgePatch { kind: Some("window"), blocks_move: Some(true), blocks_sight: Some(false), cover: Some("three_quarters"), door_id: None };
    let outside = axis.rear + axis.direction;
    for y in [axis.y - 2, axis.y, axis.y + 2] {
        if tm::cell_at(map, axis.rear, y).is_some_and(|cell| cell.zone == SANCTUARY)
            && tm::cell_at(map, outside, y).is_some_and(|cell| cell.passable && cell.zone == YARD)
            && tm::edge_between(map, axis.rear, y, outside, y)?.is_some_and(|edge| edge.kind == EdgeKind::Wall)
        {
            tm::set_edge(map, axis.rear, y, outside, y, &window)?;
        }
    }
    Ok(())
}

pub(crate) fn furnish_surface_temple(map: &mut TacticalMap, font_by_altar: bool, incense_by_columns: bool) -> MapResult<()> {
    let Some(axis) = TempleAxis::of(map) else { return Ok(()) };
    for zone in &mut map.zones {
        if zone.id == NAVE {
            zone.set_floor(Some("flagstone".into()));
        } else if zone.id == SANCTUARY {
            zone.set_floor(None);
        }
    }
    tm::add_zone(map, &json!({ "id": AISLE, "kind": "interior", "material": "marble", "floor": "mosaic", "lightLevel": "dim" }))?;
    for x in 0..map.width {
        if tm::cell_at(map, x, axis.y).is_some_and(|cell| cell.passable && matches!(cell.zone, NAVE | VESTIBULE)) {
            tm::set_cell(map, x, axis.y, &CellPatch { zone: Some(AISLE), ..CellPatch::default() })?;
        }
    }

    let y = axis.y;
    let back = |distance| axis.rear - distance * axis.direction;
    let along = |distance| axis.nave_start + distance * axis.direction;
    raise_dais_from(map, SANCTUARY, &DaisOptions { height: 5, depth: 3 }, Some((axis.front, y)))?;
    place(map, SANCTUARY, "altar", "ritual-altar", &[(back(1), y), (back(1), y + 1)])?;
    place(map, SANCTUARY, "reliquary", "ritual-reliquary", &[(back(1), y - 2)])?;
    place(map, SANCTUARY, "brazier", "ritual-brazier-a", &[(back(3), y + 3)])?;
    if font_by_altar {
        place(map, SANCTUARY, "font_basin", "ritual-font", &[(back(4), y - 2)])?;
    } else {
        place(map, VESTIBULE, "font_basin", "ritual-font", &[(axis.front + 2 * axis.direction, y + 2)])?;
    }

    for (row, side) in [-1, 1].into_iter().enumerate() {
        for (index, distance) in [2, 5, 8].into_iter().enumerate() {
            let x = along(distance);
            place(map, NAVE, "pillar", &format!("colonnade-temple-{row}-{index}"), &[(x, y + side * 5)])?;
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
    let (x, first_y) = cells[0];
    let last_y = cells[cells.len() - 1].1;
    let footprint: Vec<_> = cells.iter().map(|&(x, y)| Point::new(x, y)).collect();
    tm::add_prop(map, &json!({
        "id": id, "assetId": asset_id, "x": x as f64 + 0.5, "y": (first_y + last_y + 1) as f64 / 2.0,
        "rotation": if cells.len() > 1 { 90 } else { 0 }, "footprint": footprint,
        "blocksMove": asset.blocks_move, "blocksSight": asset.blocks_sight, "cover": asset.cover,
        "destructible": asset.destructible, "hp": asset.hp, "interactive": asset.interactive,
    }))?;
    Ok(())
}
