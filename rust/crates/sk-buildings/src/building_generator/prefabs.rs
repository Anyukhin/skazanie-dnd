//! Обстановка помещений заготовками (`sk-props` `room_prefabs`, решение
//! владельца 2026-12-07): комната получает связную сцену целиком — кровать с
//! тумбой и сундуком, стол со стульями и утварью на нём, — а не мебель по
//! стенам по одной. Прежняя расстановка по назначению остаётся запасным
//! путём: для комнаты, которой заготовка не подошла.
//!
//! Заготовка ставится, только если:
//! - в помещении есть прямоугольник: габарит с углом, отданным соседу тонкой
//!   стеной, или наибольший прямоугольник с выступами по краю (выступы
//!   остаются свободными и досягаемыми);
//! - в нём ещё ничего не стоит (опоры крыши большого зала, жернов);
//! - она несёт главную мебель плана помещения — ту, без которой
//!   `lost_key_furniture` назвал бы комнату потерявшей назначение (стойку и
//!   очаг трактира, кровать спальни), и главную вещь комнаты большого дома;
//! - в жилой комнате у неё есть свой свет;
//! - у дверей, проёмов и точки появления отряда свободно — и на пороге
//!   соседней двери, который аудит `DOORWAY_BLOCKED` меряет на две клетки
//!   через проём; у окон не стоит
//!   высокая мебель, а наружная стена заготовки — наружная стена дома.
//!
//! Сюжетные вещи программы сцены ставит `scene_program_layout` поверх готовой
//! карты: заготовка оставляет свободной не меньше трети комнаты.

use std::collections::HashSet;

use sk_props::prop_placement::{ZonePlacementPlan, KEY_FURNITURE};
use sk_scene_base::asset_registry::asset_by_id;
use sk_props::room_prefabs::{fit_room_prefab_among, prefab_prop_values, room_prefabs, PrefabFit, RoomPrefab, RoomSlot, Side};
use sk_tactical::tactical_map::{self as tm, CellPatch, EdgeKind, TacticalMap};

use super::furnish::ESTATE_ANCHORS;
use super::plan::Design;
use super::Result;

/// Свет жилой комнаты: то, что светит само.
const LIGHTS: [&str; 12] =
    ["fireplace", "chandelier", "candelabra", "candle", "desk_candlestick", "kitchen_stove", "lantern_wall", "torch_wall", "forge", "brazier", "guard_brazier", "hearth_fire"];

/// Назначения, которым свой свет не обязателен: склад, оружейная, камера.
const UNLIT_ROLES: [&str; 5] = ["store", "armory", "workshop", "cell", "corridor"];

/// Назначение заготовки для помещения здания; `None` — помещение
/// обставляется прежним путём.
pub(crate) fn prefab_role(design: &Design, zone_id: &str) -> Option<&'static str> {
    let base = zone_id.trim_end_matches(|symbol: char| symbol.is_ascii_digit());
    let base = base.strip_suffix('-').unwrap_or(zone_id);
    Some(match base {
        "hall" => match design.use_ {
            "shop" => "shop",
            "smithy" => "smithy",
            // Мельница — жернов 2×2 посреди зала, караульная — своя расстановка.
            "mill" | "barracks" => return None,
            _ => "hall",
        },
        // Чародейская лаборатория — своя обстановка, не гостиная и не кабинет.
        "salon" | "study" if design.arcane => return None,
        "salon" => "salon",
        "dining" => "dining",
        "study" => "study",
        "library" => "library",
        "bedroom" => "bedroom",
        "guest" => "guest",
        "servants" => "servants",
        "dormitory" => "dormitory",
        "kitchen" => "kitchen",
        "store" => "store",
        "armory" => "armory",
        "workshop" => "workshop",
        "barracks" => "barracks",
        "chapel" => "chapel",
        "cell" => "cell",
        _ => return None,
    })
}

/// Прямоугольник помещения: левый верхний угол и размер.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct RoomBox {
    min_x: i64,
    min_y: i64,
    width: i64,
    height: i64,
}

impl RoomBox {
    fn contains(&self, x: i64, y: i64) -> bool {
        x >= self.min_x && y >= self.min_y && x < self.min_x + self.width && y < self.min_y + self.height
    }

    fn local(&self, (x, y): (i64, i64)) -> (i64, i64) {
        (x - self.min_x, y - self.min_y)
    }
}

/// Сколько клеток габарита может не принадлежать комнате, чтобы заготовка
/// ставилась на весь габарит: угол, отданный соседу тонкой стеной.
const MAX_CORNER_HOLES: usize = 2;

/// Прямоугольник под заготовку и клетки, которые в нём (или рядом) надо
/// оставить свободными. Тонкие стены отдают помещению кромку кладки
/// неровно: стык перегородок достаётся одной комнате, и помещение — это
/// прямоугольник с вырезанным углом или с выступами по краю.
struct RoomGeometry {
    room: RoomBox,
    /// Клетки габарита вне комнаты.
    outside: Vec<(i64, i64)>,
    /// Клетки прямоугольника у выступов комнаты за его краем: выступ должен
    /// остаться досягаемым.
    near_bumps: Vec<(i64, i64)>,
}

/// Геометрия помещения: габарит с вырезанными углами или наибольший
/// прямоугольник внутри с выступами. Все клетки зоны проходимы (кроме
/// закрытой на время расстановки точки появления).
fn room_geometry(cells: &HashSet<(i64, i64)>) -> Option<RoomGeometry> {
    let min_x = cells.iter().map(|cell| cell.0).min()?;
    let max_x = cells.iter().map(|cell| cell.0).max()?;
    let min_y = cells.iter().map(|cell| cell.1).min()?;
    let max_y = cells.iter().map(|cell| cell.1).max()?;
    let bounds = RoomBox { min_x, min_y, width: max_x - min_x + 1, height: max_y - min_y + 1 };
    let holes: Vec<(i64, i64)> = (min_y..=max_y).flat_map(|y| (min_x..=max_x).map(move |x| (x, y))).filter(|cell| !cells.contains(cell)).collect();
    let on_corner = |(x, y): &(i64, i64)| (*x == min_x || *x == max_x) && (*y == min_y || *y == max_y);
    if holes.len() <= MAX_CORNER_HOLES && holes.iter().all(on_corner) {
        return Some(RoomGeometry { room: bounds, outside: holes.iter().map(|cell| bounds.local(*cell)).collect(), near_bumps: Vec::new() });
    }
    // Наибольший прямоугольник из клеток комнаты: префиксные суммы по габариту.
    let (width, height) = (bounds.width as usize, bounds.height as usize);
    let mut sums = vec![0_i64; (width + 1) * (height + 1)];
    for y in 0..height {
        for x in 0..width {
            let own = i64::from(cells.contains(&(min_x + x as i64, min_y + y as i64)));
            sums[(y + 1) * (width + 1) + x + 1] = own + sums[y * (width + 1) + x + 1] + sums[(y + 1) * (width + 1) + x] - sums[y * (width + 1) + x];
        }
    }
    let filled = |left: usize, top: usize, right: usize, bottom: usize| {
        let total = sums[(bottom + 1) * (width + 1) + right + 1] - sums[top * (width + 1) + right + 1] - sums[(bottom + 1) * (width + 1) + left] + sums[top * (width + 1) + left];
        total == ((right - left + 1) * (bottom - top + 1)) as i64
    };
    let mut best: Option<(usize, RoomBox)> = None;
    for top in 0..height {
        for left in 0..width {
            for bottom in top..height {
                for right in left..width {
                    let area = (right - left + 1) * (bottom - top + 1);
                    if best.is_some_and(|(best_area, _)| best_area >= area) || !filled(left, top, right, bottom) {
                        continue;
                    }
                    best = Some((area, RoomBox { min_x: min_x + left as i64, min_y: min_y + top as i64, width: (right - left + 1) as i64, height: (bottom - top + 1) as i64 }));
                }
            }
        }
    }
    let (_, room) = best?;
    let mut near_bumps = Vec::new();
    for &(x, y) in cells {
        if room.contains(x, y) {
            continue;
        }
        for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
            let next = (x + dx, y + dy);
            if room.contains(next.0, next.1) && !near_bumps.contains(&room.local(next)) {
                near_bumps.push(room.local(next));
            }
        }
    }
    near_bumps.sort_unstable();
    Some(RoomGeometry { room, outside: Vec::new(), near_bumps })
}

/// Шаг наружу через сторону.
fn outward(side: Side) -> (i64, i64) {
    match side {
        Side::N => (0, -1),
        Side::E => (1, 0),
        Side::S => (0, 1),
        Side::W => (-1, 0),
    }
}

/// Клетки комнаты вдоль стороны.
fn side_cells(room: RoomBox, side: Side) -> Vec<(i64, i64)> {
    let (left, top, right, bottom) = (room.min_x, room.min_y, room.min_x + room.width - 1, room.min_y + room.height - 1);
    match side {
        Side::N => (left..=right).map(|x| (x, top)).collect(),
        Side::S => (left..=right).map(|x| (x, bottom)).collect(),
        Side::W => (top..=bottom).map(|y| (left, y)).collect(),
        Side::E => (top..=bottom).map(|y| (right, y)).collect(),
    }
}

/// Входы, окна и наружные стороны комнаты — в координатах прямоугольника.
/// Вход — дверь или открытый проём к проходимому соседу; занята клетка у
/// входа и следующая вглубь (порог аудита `DOORWAY_BLOCKED`).
struct RoomSides {
    doors: Vec<(i64, i64)>,
    windows: Vec<(i64, i64)>,
    exterior: [bool; 4],
}

fn room_sides(map: &TacticalMap, cells: &HashSet<(i64, i64)>, room: RoomBox, interior: &HashSet<&str>) -> RoomSides {
    let mut doors: Vec<(i64, i64)> = Vec::new();
    let mut windows: Vec<(i64, i64)> = Vec::new();
    let mut sorted: Vec<(i64, i64)> = cells.iter().copied().collect();
    sorted.sort_unstable();
    for &(x, y) in &sorted {
        for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
            let (nx, ny) = (x + dx, y + dy);
            if cells.contains(&(nx, ny)) {
                continue;
            }
            let edge = tm::edge_between(map, x, y, nx, ny).ok().flatten();
            if edge.is_some_and(|edge| edge.kind == EdgeKind::Window) && room.contains(x, y) && !windows.contains(&room.local((x, y))) {
                windows.push(room.local((x, y)));
            }
            let open = edge.is_none_or(|edge| matches!(edge.kind, EdgeKind::None | EdgeKind::Door));
            if open && tm::cell_at(map, nx, ny).is_some_and(|cell| cell.passable) {
                for (cx, cy) in [(x, y), (x - dx, y - dy)] {
                    if room.contains(cx, cy) && !doors.contains(&room.local((cx, cy))) {
                        doors.push(room.local((cx, cy)));
                    }
                }
            }
        }
    }
    let mut exterior = [true; 4];
    for (index, side) in Side::ALL.iter().enumerate() {
        let (dx, dy) = outward(*side);
        for (x, y) in side_cells(room, *side) {
            // Сквозь выступ своей комнаты — до её края.
            let (mut nx, mut ny) = (x + dx, y + dy);
            while cells.contains(&(nx, ny)) {
                nx += dx;
                ny += dy;
            }
            // Наружная сторона: за ней улица или кладка, за которой не комната.
            let beyond_room = match tm::cell_at(map, nx, ny) {
                None => false,
                Some(cell) if cell.passable => interior.contains(cell.zone),
                Some(_) => tm::cell_at(map, nx + dx, ny + dy).is_some_and(|cell| cell.passable && interior.contains(cell.zone)),
            };
            if beyond_room {
                exterior[index] = false;
            }
        }
    }
    RoomSides { doors, windows, exterior }
}

/// Мебель, без которой помещение теряет назначение: ключевые вещи плана
/// (`lost_key_furniture`) и главная вещь комнаты большого дома.
fn required_assets(plan: Option<&ZonePlacementPlan>, zone_id: &str, estate: bool) -> Vec<String> {
    let mut required: Vec<String> = Vec::new();
    for asset in plan.map_or(&[][..], |plan| plan.require.as_slice()) {
        if KEY_FURNITURE.contains(&asset.as_str()) && !asset.starts_with("stairs_") && !required.contains(asset) {
            required.push(asset.clone());
        }
    }
    if estate {
        if let Some((_, anchor)) = ESTATE_ANCHORS.iter().find(|(zone, _)| *zone == zone_id) {
            if !required.iter().any(|asset| asset == anchor) {
                required.push((*anchor).to_string());
            }
        }
    }
    required
}

/// Рисунок пола заготовки и материал клетки под ним.
fn floor_material(pattern: &str) -> Option<&'static str> {
    Some(match pattern {
        "parquet" | "planks-dark" => "wood",
        "flagstone" => "stone",
        "checker" | "mosaic" => "marble",
        "straw" => "earth",
        _ => return None,
    })
}

/// Клетки порога каждой двери карты, как их меряет аудит `DOORWAY_BLOCKED`:
/// по клетке с обеих сторон и ещё по одной за каждой — и для двери соседей,
/// если её порог достаёт до комнаты сквозь тонкую стену.
fn door_thresholds(map: &TacticalMap) -> HashSet<(i64, i64)> {
    let mut points = HashSet::new();
    for edge in tm::edge_list(map).into_iter().filter(|edge| edge.kind == EdgeKind::Door) {
        let (nx, ny) = tm::edge_neighbor(edge.x, edge.y, edge.dir);
        let (sx, sy) = (nx - edge.x, ny - edge.y);
        points.extend([(edge.x, edge.y), (nx, ny), (edge.x - sx, edge.y - sy), (nx + sx, ny + sy)]);
    }
    points
}

/// Помещение, обставленное заготовкой, и клетки, которые дополняющая
/// расстановка оставляет свободными.
pub(crate) struct PrefabRoom {
    pub zone_id: String,
    pub keep_free: Vec<(i64, i64)>,
    /// Мебели со следом в заготовке.
    pub furniture: usize,
}

/// Клетки перед мебелью заготовки, что стоит к стене или в углу (к шкафу,
/// кровати, очагу подходят спереди), — в координатах комнаты.
fn approach_cells(fit: &PrefabFit) -> Vec<(i64, i64)> {
    let mut cells = Vec::new();
    for prop in fit.props.iter().filter(|prop| prop.w > 0 && prop.h > 0 && prop.on.is_none() && prop.wall.is_none()) {
        let Some(asset) = asset_by_id(&prop.asset) else { continue };
        if !matches!(asset.anchor.as_str(), "wall" | "corner") {
            continue;
        }
        let (dx, dy) = match prop.rotation.rem_euclid(360) {
            90 => (-1, 0),
            180 => (0, -1),
            270 => (1, 0),
            _ => (0, 1),
        };
        for y in prop.y..prop.y + prop.h {
            for x in prop.x..prop.x + prop.w {
                let front = (x + dx, y + dy);
                let own = front.0 >= prop.x && front.0 < prop.x + prop.w && front.1 >= prop.y && front.1 < prop.y + prop.h;
                if !own && !cells.contains(&front) {
                    cells.push(front);
                }
            }
        }
    }
    cells
}

/// Обставляет заготовками помещения, которым они подошли. Заготовка — ядро
/// комнаты: прежняя расстановка зоны потом дополняет свободный пол
/// (`ZonePlacementPlan::supplement`), не занимая подходов к её мебели, дверей
/// и окон.
pub(crate) fn furnish_with_prefabs(map: &mut TacticalMap, design: &Design, plans: &[ZonePlacementPlan], estate: bool, seed: &str) -> Result<Vec<PrefabRoom>> {
    let catalog = room_prefabs();
    let spawns: HashSet<(i64, i64)> = map.spawn_points.iter().map(|point| (point.x, point.y)).collect();
    let zones: Vec<String> = map.zones.iter().filter(|zone| zone.kind == "interior" && zone.id != "walls").map(|zone| zone.id.clone()).collect();
    let thresholds = door_thresholds(map);
    let mut furnished = Vec::new();
    for zone_id in zones {
        let Some(role) = prefab_role(design, &zone_id) else { continue };
        let zone_cells: Vec<(i64, i64, bool)> = tm::cells(map).filter(|cell| cell.zone == zone_id).map(|cell| (cell.x, cell.y, cell.passable)).collect();
        if zone_cells.iter().any(|(x, y, passable)| !passable && !spawns.contains(&(*x, *y))) {
            continue;
        }
        let cells: HashSet<(i64, i64)> = zone_cells.iter().map(|(x, y, _)| (*x, *y)).collect();
        let Some(geometry) = room_geometry(&cells) else { continue };
        let room = geometry.room;
        if room.width < 3 || room.height < 3 {
            continue;
        }
        let taken = map.props.iter().any(|prop| {
            cells.contains(&(prop.x.floor() as i64, prop.y.floor() as i64)) || prop.footprint.iter().any(|cell| cells.contains(&(cell.x, cell.y)))
        });
        if taken {
            continue;
        }
        let interior: HashSet<&str> = map.zones.iter().filter(|zone| zone.kind == "interior" && zone.id != "walls").map(|zone| zone.id.as_str()).collect();
        let sides = room_sides(map, &cells, room, &interior);
        let mut doors = sides.doors;
        doors.extend(geometry.near_bumps.iter().copied());
        for &(x, y) in spawns.iter().chain(thresholds.iter()) {
            if room.contains(x, y) && !doors.contains(&room.local((x, y))) {
                doors.push(room.local((x, y)));
            }
        }
        let required = required_assets(plans.iter().find(|plan| plan.zone_id == zone_id), &zone_id, estate);
        let lit = !UNLIT_ROLES.contains(&role);
        let has = |prefab: &RoomPrefab, asset: &str| prefab.props.iter().any(|prop| prop.asset == asset);
        let candidates: Vec<&RoomPrefab> = catalog
            .iter()
            .filter(|prefab| required.iter().all(|asset| has(prefab, asset)))
            .filter(|prefab| !lit || LIGHTS.iter().any(|light| has(prefab, light)))
            .collect();
        let slot = RoomSlot { role, building_use: design.use_, width: room.width, height: room.height, doors: &doors, windows: &sides.windows, outside: &geometry.outside, exterior: sides.exterior };
        let Some(fit) = fit_room_prefab_among(&candidates, &slot, &format!("{seed}:{zone_id}")) else {
            continue;
        };
        for value in prefab_prop_values(&fit, (room.min_x, room.min_y), &format!("prefab-{zone_id}")) {
            tm::add_prop(map, &value)?;
        }
        if let Some(pattern) = fit.floor.as_deref() {
            paint_prefab_floor(map, &zone_id, &cells, pattern, design.architecture)?;
        }
        let keep_free = approach_cells(&fit)
            .into_iter()
            .chain(doors.iter().copied())
            .chain(sides.windows.iter().copied())
            .map(|(x, y)| (room.min_x + x, room.min_y + y))
            .filter(|cell| cells.contains(cell))
            .collect();
        let furniture = fit.props.iter().filter(|prop| prop.w > 0 && prop.h > 0).count();
        furnished.push(PrefabRoom { zone_id, keep_free, furniture });
    }
    Ok(furnished)
}

/// Пол заготовки ложится, только если у помещения своего рисунка нет: пол
/// большого дома подобран так, чтобы соседние комнаты различались. Дом из
/// льда, металла или песка держит свой материал, как в `room_floors`.
fn paint_prefab_floor(map: &mut TacticalMap, zone_id: &str, cells: &HashSet<(i64, i64)>, pattern: &str, architecture: &str) -> Result<()> {
    if ["ice", "metal", "sand"].contains(&architecture) {
        return Ok(());
    }
    let Some(material) = floor_material(pattern) else { return Ok(()) };
    let Some(zone) = map.zones.iter_mut().find(|zone| zone.id == zone_id) else { return Ok(()) };
    if zone.floor().is_some() {
        return Ok(());
    }
    zone.set_floor(Some(pattern.to_string()));
    let mut sorted: Vec<(i64, i64)> = cells.iter().copied().collect();
    sorted.sort_unstable();
    for (x, y) in sorted {
        if tm::cell_at(map, x, y).is_some_and(|cell| cell.material != material) {
            tm::set_cell(map, x, y, &CellPatch { material: Some(material), ..CellPatch::default() })?;
        }
    }
    Ok(())
}
