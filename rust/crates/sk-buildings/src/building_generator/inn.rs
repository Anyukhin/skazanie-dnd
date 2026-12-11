//! Постоялый двор «Г» (2026-12-07): главный корпус вдоль дороги и гостевое
//! крыло от одного его торца вглубь участка. Крыло, корпус и ограда
//! замыкают хозяйственный двор; к двору ведёт проход сбоку от корпуса.
//!
//! Главный корпус режется полосами, как большой дом усадьбы (`estate.rs`):
//! передняя полоса — общий зал целиком (очаг в торце, стойка у двери кухни),
//! задняя — кухня с чёрным ходом во двор, пивной погреб (дверь только из
//! кухни) и комната хозяина (дверь из зала). Крыло — коридор шириной в
//! клетку вдоль двора (окна во двор), гостевые комнаты по наружной стороне,
//! в торце — общая спальня. Коридор продолжается сквозь заднюю полосу и
//! выходит дверью в зал. Ориентир — авторские карты обжитых домов
//! (`docs/evidence/story-maps/references/thieves-guild-hideout.webp`):
//! много помещений разного назначения вокруг общего центра.
//!
//! Чистые функции плана; карту трогают только [`carve`] и [`paint_floors`].

use sk_tactical::tactical_map::{self as tm, CellPatch, EdgeKind, EdgePatch, MapResult, TacticalMap};

use super::plan::salted;
use super::{Rect, RoomPlan};

/// Версия подписи генератора у постоялого двора.
pub(crate) const INN_GENERATOR_VERSION: &str = "12";

/// Проход к двору сбоку от корпуса, клеток.
const GATE: i64 = 3;
/// Палисадник перед фасадом, рядов.
const FRONTAGE: i64 = 3;
/// Наибольший главный корпус с наружной стеной: дальше растёт двор.
const MAX_MAIN_WIDTH: i64 = 26;
/// Наибольшая длина крыла внутри: четыре гостевые и общая спальня.
const MAX_WING_ROWS: i64 = 22;
/// Наименьшая ширина зала внутри: два ряда столов и проход между ними.
const MIN_HALL_WIDTH: i64 = 14;
/// Двор за корпусом — не меньше стольких рядов и столбцов.
const MIN_YARD_ROWS: i64 = 8;
const MIN_YARD_COLUMNS: i64 = 10;

/// План постоялого двора: габарит «Г», корпус и крыло с наружной стеной,
/// помещения и двери.
#[derive(Clone, Debug)]
pub(crate) struct InnPlan {
    /// Габарит обеих частей с наружной стеной.
    pub bbox: Rect,
    pub main: Rect,
    pub wing: Rect,
    /// Крыло — у западного торца корпуса (иначе у восточного).
    pub wing_west: bool,
    pub rooms: Vec<RoomPlan>,
    /// Двери: `(откуда, куда, id двери)`.
    pub links: Vec<(String, String, String)>,
}

impl InnPlan {
    /// Клетка внутри «Г» (корпус или крыло, со стенами).
    pub(crate) fn covers(&self, x: i64, y: i64) -> bool {
        let inside = |rect: &Rect| x >= rect.min_x && x <= rect.max_x && y >= rect.min_y && y <= rect.max_y;
        inside(&self.main) || inside(&self.wing)
    }
}

/// Полосы вдоль оси: одноклеточные стены между, остаток — первым.
fn split(start: i64, end: i64, count: i64) -> Vec<(i64, i64)> {
    let span = end - start + 1;
    let size = (span - (count - 1)).div_euclid(count);
    let mut extra = span - (count - 1) - size * count;
    let mut result = Vec::new();
    let mut cursor = start;
    for index in 0..count {
        let room_end = if index == count - 1 { end } else { cursor + size - 1 + i64::from(extra > 0) };
        if extra > 0 {
            extra -= 1;
        }
        result.push((cursor, room_end));
        cursor = room_end + 2;
    }
    result
}

/// План постоялого двора на карте `map_width × map_height`; `None` — карта
/// мала для «Г»: тогда строится прежний трактир.
pub(crate) fn plan(map_width: i64, map_height: i64, seed: &str) -> Option<InnPlan> {
    if map_width < 26 || map_height < 26 {
        return None;
    }
    let wing_west = salted(seed, "inn:wing") % 2 == 0;
    let roomy = map_height >= 30;
    let hall_rows = if roomy { 7 } else { 6 };
    let rear_rows = if roomy { 4 } else { 3 };
    let room_depth = if map_width >= 32 { 4 } else { 3 };
    // Участок: клетки 1..=w-2 по обеим осям, ограда — по его краю.
    let (plot_max_x, plot_max_y) = (map_width - 2, map_height - 2);
    let main_max_y = plot_max_y - FRONTAGE;
    let main_min_y = main_max_y - (hall_rows + rear_rows + 2);
    // Главный корпус — во всю ширину участка без прохода к двору и клетки
    // у дальнего торца.
    let full = plot_max_x - GATE - 1;
    let main_width = full.min(MAX_MAIN_WIDTH);
    let (main_min_x, main_max_x) = if wing_west { (2, 2 + main_width - 1) } else { (plot_max_x - 1 - main_width + 1, plot_max_x - 1) };
    let wing_width = room_depth + 4;
    let (wing_min_x, wing_max_x) = if wing_west { (main_min_x, main_min_x + wing_width - 1) } else { (main_max_x - wing_width + 1, main_max_x) };
    let wing_min_y = 2.max(main_min_y - MAX_WING_ROWS - 1);
    let main = Rect { min_x: main_min_x, min_y: main_min_y, max_x: main_max_x, max_y: main_max_y };
    let wing = Rect { min_x: wing_min_x, min_y: wing_min_y, max_x: wing_max_x, max_y: main_min_y };
    // Проверки размера: зал, крыло (спальня и одна гостевая), двор за корпусом.
    let yard_columns = if wing_west { plot_max_x - wing_max_x } else { wing_min_x - 1 };
    if main_width - 2 < MIN_HALL_WIDTH || main_min_y - 1 < MIN_YARD_ROWS || yard_columns < MIN_YARD_COLUMNS || main_min_y - wing_min_y - 1 < 7 {
        return None;
    }

    // Крыло внутри: столбец комнат по наружной стороне, коридор — у двора.
    let (corridor_x, rooms_x) = if wing_west { (wing_max_x - 1, (wing_min_x + 1, wing_max_x - 3)) } else { (wing_min_x + 1, (wing_min_x + 3, wing_max_x - 1)) };
    let rear = (main_min_y + 1, main_min_y + rear_rows);
    let hall = (rear.1 + 2, main_max_y - 1);
    let wing_rows = main_min_y - wing_min_y - 1;
    let dorm_rows = if wing_rows >= 14 { 4 } else { 3 };
    let dorm = (wing_min_y + 1, wing_min_y + dorm_rows);
    let column = (dorm.1 + 2, rear.1);
    let guests = ((column.1 - column.0 + 2) / 4).clamp(1, 4);

    let mut rooms = vec![RoomPlan::new("hall", main_min_x + 1, hall.0, main_max_x - 1, hall.1)];
    let mut links: Vec<(String, String, String)> = Vec::new();
    let mut link = |from: &str, to: &str, id: String| links.push((from.to_string(), to.to_string(), id));
    rooms.push(RoomPlan::new("corridor", corridor_x, column.0, corridor_x, column.1));
    link("hall", "corridor", "corridor-door".into());
    rooms.push(RoomPlan::new("dormitory", wing_min_x + 1, dorm.0, wing_max_x - 1, dorm.1));
    link("corridor", "dormitory", "dormitory-door".into());
    // Ближняя к залу гостевая — последней по номеру: номера идут от торца.
    for (index, (low, high)) in split(column.0, column.1, guests).into_iter().enumerate() {
        let zone = format!("guest-{}", index + 1);
        rooms.push(RoomPlan::new(&zone, rooms_x.0, low, rooms_x.1, high));
        link("corridor", &zone, format!("{zone}-door"));
    }
    // Задняя полоса за коридором: кухня у коридора, погреб, комната хозяина.
    let service = if wing_west { (corridor_x + 2, main_max_x - 1) } else { (main_min_x + 1, corridor_x - 2) };
    let bands = split(service.0, service.1, 3);
    let order: [&str; 3] = ["kitchen", "store", "bedroom"];
    for (index, (low, high)) in bands.iter().enumerate() {
        // У западного крыла кухня — первая с запада, у восточного — с востока.
        let zone = if wing_west { order[index] } else { order[2 - index] };
        rooms.push(RoomPlan::new(zone, *low, rear.0, *high, rear.1));
    }
    link("hall", "kitchen", "kitchen-door".into());
    link("kitchen", "store", "pantry-door".into());
    link("hall", "bedroom", "bedroom-door".into());
    let bbox = Rect { min_x: main_min_x, min_y: wing_min_y, max_x: main_max_x, max_y: main_max_y };
    Some(InnPlan { bbox, main, wing, wing_west, rooms, links })
}

/// Подпись помещения постоялого двора.
pub(crate) fn label(zone_id: &str) -> Option<&'static str> {
    Some(match zone_id {
        "hall" => "Общий зал",
        "kitchen" => "Кухня",
        "store" => "Пивной погреб",
        "bedroom" => "Комната хозяина",
        "dormitory" => "Общая спальня",
        "corridor" => "Коридор",
        _ if zone_id.starts_with("guest-") => "Гостевая комната",
        _ => return None,
    })
}

/// Клетки габарита вне «Г» — двор: кладка, нарисованная по габариту, уходит.
pub(crate) fn carve(map: &mut TacticalMap, plan: &InnPlan, patch: &CellPatch<'_>, variant_at: &dyn Fn(i64, i64) -> i64) -> MapResult<()> {
    for y in plan.bbox.min_y..=plan.bbox.max_y {
        for x in plan.bbox.min_x..=plan.bbox.max_x {
            if plan.covers(x, y) {
                continue;
            }
            tm::set_cell(map, x, y, &CellPatch { variant: Some(variant_at(x, y)), ..*patch })?;
        }
    }
    Ok(())
}

/// Окна во двор: коридор крыла — через две клетки глухой стены, а комната
/// у улицы без окна (кухня с чёрным ходом) — одно окно в стороне от двери.
pub(crate) fn yard_windows(map: &mut TacticalMap) -> MapResult<()> {
    let interior: Vec<String> = map.zones.iter().filter(|zone| zone.kind == "interior").map(|zone| zone.id.clone()).collect();
    let rooms: Vec<String> = interior.iter().filter(|zone| zone.as_str() != "walls" && zone.as_str() != "stable").cloned().collect();
    let door_cells: Vec<(i64, i64)> = map.doors.iter().flat_map(|door| [(door.x, door.y), tm::edge_neighbor(door.x, door.y, door.dir)]).collect();
    let window = EdgePatch { kind: Some("window"), blocks_move: Some(true), blocks_sight: Some(false), cover: Some("three_quarters"), door_id: None };
    for zone in rooms {
        let mut walls: Vec<((i64, i64), (i64, i64))> = Vec::new();
        let mut glazed = false;
        for cell in tm::cells(map).filter(|cell| cell.passable && cell.zone == zone) {
            for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                let near = (cell.x + dx, cell.y + dy);
                let outside = tm::cell_at(map, near.0, near.1).is_some_and(|other| other.passable && !interior.iter().any(|zone| zone == other.zone));
                let kind = tm::edge_between(map, cell.x, cell.y, near.0, near.1).ok().flatten().map(|edge| edge.kind);
                glazed |= kind == Some(EdgeKind::Window);
                let by_door = [(cell.x, cell.y), near].iter().any(|point| door_cells.iter().any(|door| (door.0 - point.0).abs() + (door.1 - point.1).abs() <= 1));
                if outside && kind == Some(EdgeKind::Wall) && !by_door {
                    walls.push(((cell.x, cell.y), near));
                }
            }
        }
        walls.sort();
        if zone == "corridor" {
            let single = walls.len() < 3;
            for (index, (a, b)) in walls.into_iter().enumerate() {
                if index % 3 == 1 || (single && index == 0) {
                    tm::set_edge(map, a.0, a.1, b.0, b.1, &window)?;
                }
            }
        } else if !glazed && !walls.is_empty() {
            let (a, b) = walls[walls.len() / 2];
            tm::set_edge(map, a.0, a.1, b.0, b.1, &window)?;
        }
    }
    Ok(())
}

/// Пол помещения: `(материал клетки, рисунок)`. Соседи различаются: тёмные
/// доски зала, плиты кухни и погреба, простой настил комнат.
fn floor(zone_id: &str) -> Option<(&'static str, Option<&'static str>)> {
    Some(match zone_id {
        "hall" => ("wood", Some("planks-dark")),
        "kitchen" | "store" => ("stone", Some("flagstone")),
        "corridor" | "dormitory" => ("wood", None),
        "bedroom" => ("wood", Some("parquet")),
        _ if zone_id.starts_with("guest-") => ("wood", None),
        _ => return None,
    })
}

/// Пол помещений постоялого двора поверх общего правила назначения. Дом из
/// льда, металла или песка держит свой материал, как в `room_floors`.
pub(crate) fn paint_floors(map: &mut TacticalMap, architecture: &str) -> MapResult<()> {
    if ["ice", "metal", "sand"].contains(&architecture) {
        return Ok(());
    }
    let mut chosen: Vec<(String, &'static str)> = Vec::new();
    for zone in map.zones.iter_mut() {
        if zone.kind != "interior" {
            continue;
        }
        let Some((material, pattern)) = floor(&zone.id) else { continue };
        if pattern.is_some() {
            zone.set_floor(pattern.map(str::to_string));
        }
        chosen.push((zone.id.clone(), material));
    }
    for y in 0..map.height {
        for x in 0..map.width {
            let Some(cell) = tm::cell_at(map, x, y) else { continue };
            if !cell.passable {
                continue;
            }
            let Some((_, material)) = chosen.iter().find(|(zone, _)| zone == cell.zone) else { continue };
            if cell.material != *material {
                tm::set_cell(map, x, y, &CellPatch { material: Some(material), ..CellPatch::default() })?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plan_fits_the_survey_map_and_skips_small_ones() {
        for seed in ["a", "b", "c", "d"] {
            let plan = plan(26, 26, seed).expect("26×26");
            assert!(plan.rooms.len() >= 8, "{:?}", plan.rooms);
            for room in &plan.rooms {
                let (width, height) = (room.max_x - room.min_x + 1, room.max_y - room.min_y + 1);
                if room.zone_id != "corridor" {
                    assert!(width >= 3 && height >= 3, "{room:?}");
                }
            }
        }
        assert!(plan(22, 20, "a").is_none());
        assert!(plan(16, 16, "a").is_none());
    }
}
