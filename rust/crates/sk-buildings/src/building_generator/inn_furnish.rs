//! Двор и обстановка постоялого двора (`inn.rs`): двор при деле вместо газона
//! и общий зал, где у стойки, очага и столов своё место.
//!
//! Двор — утоптанная земля, зажатая корпусом, крылом и оградой. Вещи встают
//! группами по смыслу у трёх «точек дела»: у чёрного хода кухни (поленница,
//! колода, бочки, корыто), у прохода к дороге (телега с бочкой, коновязь,
//! поилка, фонарь) и посредине (колодец с ведром). Конюшня — постройка у
//! задней границы: три стены, открытая к двору сторона, стойла жердями через
//! две клетки, в каждом — сено или кормушка. Огород с плетнём и курятник —
//! в дальнем углу у крыла.
//!
//! Зал: стойка вдоль задней стены у двери кухни (за ней — проход хозяина и
//! полка с бочонками), очаг в торцевой стене с креслами, длинные столы
//! поперёк зала по обе стороны прохода в две клетки от входа к стойке, угол
//! музыканта за стойкой. Свободный пол зала добирает прежняя расстановка
//! отдельным проходом, не занимая прохода, порогов и подходов.
//!
//! Предметы ставятся записями заготовки (`sk-props` `room_prefabs`): та же
//! форма следа, поворота и опоры, что у заготовок комнат.

use std::collections::HashSet;

use serde_json::json;
use sk_props::prop_placement::{seat_around_surface, SeatOptions, SeatSurface};
use sk_props::room_prefabs::{prefab_prop_values, FitProp, PrefabFit, Side};
use sk_scene_base::asset_registry::asset_by_id;
use sk_tactical::tactical_map::{self as tm, CellPatch, EdgePatch, MapResult, TacticalMap};

use super::inn::InnPlan;
use super::{Rect, Result};

// --- двор: зоны и рёбра --------------------------------------------------------------

/// Части двора, которые знает обстановка.
#[derive(Clone, Debug)]
struct InnYard {
    /// Двор за корпусом (без конюшни и огорода).
    pub back: Rect,
    /// Проход от дороги к двору сбоку от корпуса.
    pub passage: Rect,
    pub stable: Rect,
    pub garden: Rect,
}

/// Части двора по плану и размеру карты.
fn yard_of(plan: &InnPlan, width: i64) -> InnYard {
    let plot_max_x = width - 2;
    let back_y = (1, plan.main.min_y - 1);
    let back_x = if plan.wing_west { (plan.wing.max_x + 1, plot_max_x) } else { (1, plan.wing.min_x - 1) };
    let passage_x = if plan.wing_west { (plan.main.max_x + 1, plot_max_x) } else { (1, plan.main.min_x - 1) };
    let back = Rect { min_x: back_x.0, min_y: back_y.0, max_x: back_x.1, max_y: back_y.1 };
    let passage = Rect { min_x: passage_x.0, min_y: plan.main.min_y, max_x: passage_x.1, max_y: plan.main.max_y };
    // Конюшня — у задней границы, у дальнего от крыла края: четыре стойла по
    // две клетки, если двор шире пятнадцати клеток, иначе три.
    let yard_width = back.max_x - back.min_x + 1;
    let stable_width = if yard_width >= 15 { 8 } else { 6 };
    let stable_x = if plan.wing_west { (back.max_x - stable_width + 1, back.max_x) } else { (back.min_x, back.min_x + stable_width - 1) };
    let stable = Rect { min_x: stable_x.0, min_y: 1, max_x: stable_x.1, max_y: 3 };
    // Огород — в дальнем углу у крыла, за ним ограда и стена крыла.
    let garden_width = 5.min(yard_width - stable_width - 3).max(3);
    let garden_x = if plan.wing_west { (back.min_x, back.min_x + garden_width - 1) } else { (back.max_x - garden_width + 1, back.max_x) };
    let garden = Rect { min_x: garden_x.0, min_y: 1, max_x: garden_x.1, max_y: 3 };
    InnYard { back, passage, stable, garden }
}

fn inside(rect: &Rect, x: i64, y: i64) -> bool {
    x >= rect.min_x && x <= rect.max_x && y >= rect.min_y && y <= rect.max_y
}

fn edge(map: &mut TacticalMap, a: (i64, i64), b: (i64, i64), kind: &str) -> MapResult<()> {
    if tm::cell_at(map, a.0, a.1).is_none() || tm::cell_at(map, b.0, b.1).is_none() {
        return Ok(());
    }
    let (blocks_sight, cover) = match kind {
        "wall" => (true, "three_quarters"),
        "window" => (false, "three_quarters"),
        _ => (false, "half"),
    };
    let patch = EdgePatch { kind: Some(kind), blocks_move: Some(true), blocks_sight: Some(blocks_sight), cover: Some(cover), door_id: None };
    tm::set_edge(map, a.0, a.1, b.0, b.1, &patch)?;
    Ok(())
}

/// Двор, проход, тропа к дороге, конюшня и огород. Карту трогает до ограды
/// участка: её жерди не ложатся на стены конюшни.
pub(crate) fn paint_yard(map: &mut TacticalMap, plan: &InnPlan, entrance_x: i64) -> MapResult<()> {
    let yard = yard_of(plan, map.width);
    tm::add_zone(map, &json!({ "id": "inn-yard", "kind": "exterior", "material": "earth", "lightLevel": "bright", "floorDirection": "horizontal", "label": "Двор" }))?;
    tm::add_zone(map, &json!({ "id": "path", "kind": "exterior", "material": "earth", "lightLevel": "bright", "floorDirection": "vertical", "floor": "gravel" }))?;
    tm::add_zone(map, &json!({ "id": "stable", "kind": "interior", "material": "earth", "lightLevel": "dim", "floorDirection": "horizontal", "floor": "straw", "label": "Конюшня" }))?;
    tm::add_zone(map, &json!({ "id": "garden", "kind": "exterior", "material": "earth", "lightLevel": "bright", "floorDirection": "horizontal", "label": "Огород" }))?;
    let is_yard = |map: &TacticalMap, x: i64, y: i64| tm::cell_at(map, x, y).is_some_and(|cell| cell.passable && cell.zone == "yard");
    for y in 0..map.height {
        for x in 0..map.width {
            if !is_yard(map, x, y) {
                continue;
            }
            let zone = if inside(&yard.stable, x, y) {
                "stable"
            } else if inside(&yard.garden, x, y) {
                "garden"
            } else if inside(&yard.back, x, y) || inside(&yard.passage, x, y) {
                "inn-yard"
            } else {
                continue;
            };
            tm::set_cell(map, x, y, &CellPatch { zone: Some(zone), material: Some("earth"), surface: Some("none"), ..CellPatch::default() })?;
        }
    }
    // Тропа в две клетки от крыльца к дороге.
    for y in plan.main.max_y + 1..map.height {
        for x in [entrance_x, entrance_x + 1] {
            if is_yard(map, x, y) {
                tm::set_cell(map, x, y, &CellPatch { zone: Some("path"), material: Some("earth"), surface: Some("none"), ..CellPatch::default() })?;
            }
        }
    }
    // Конюшня: глухие задняя и боковые стены, окно в задней, к двору открыта;
    // стойла — жерди через две клетки по двум задним рядам.
    let stable = yard.stable;
    let window_x = (stable.min_x + stable.max_x) / 2;
    for x in stable.min_x..=stable.max_x {
        edge(map, (x, stable.min_y), (x, stable.min_y - 1), if x == window_x { "window" } else { "wall" })?;
    }
    for y in stable.min_y..=stable.max_y {
        edge(map, (stable.min_x, y), (stable.min_x - 1, y), "wall")?;
        edge(map, (stable.max_x, y), (stable.max_x + 1, y), "wall")?;
    }
    let mut x = stable.min_x + 2;
    while x <= stable.max_x {
        for y in stable.min_y..stable.max_y {
            edge(map, (x - 1, y), (x, y), "rail")?;
        }
        x += 2;
    }
    // Огород: плетень по сторонам к двору, калитка посредине длинной стороны.
    let garden = yard.garden;
    let gate_x = (garden.min_x + garden.max_x) / 2;
    for x in garden.min_x..=garden.max_x {
        if x != gate_x {
            edge(map, (x, garden.max_y), (x, garden.max_y + 1), "rail")?;
        }
    }
    let open_side = if plan.wing_west { garden.max_x } else { garden.min_x };
    let beyond = if plan.wing_west { open_side + 1 } else { open_side - 1 };
    for y in garden.min_y..=garden.max_y {
        edge(map, (open_side, y), (beyond, y), "rail")?;
    }
    Ok(())
}

/// Ограда участка с калиткой к крыльцу и воротами к проходу во двор.
pub(crate) fn fence(map: &mut TacticalMap, plan: &InnPlan, entrance_x: i64) -> MapResult<()> {
    let yard = yard_of(plan, map.width);
    let plot = Rect { min_x: 1, min_y: 1, max_x: map.width - 2, max_y: map.height - 2 };
    for x in plot.min_x..plot.max_x {
        let gate = (x - entrance_x).abs() <= 1 || (yard.passage.min_x..=yard.passage.max_x).contains(&x);
        if !gate {
            super::rail_between(map, x, plot.max_y, x, plot.max_y + 1)?;
        }
        super::rail_between(map, x, plot.min_y - 1, x, plot.min_y)?;
    }
    for y in plot.min_y..plot.max_y {
        super::rail_between(map, plot.min_x - 1, y, plot.min_x, y)?;
        super::rail_between(map, plot.max_x, y, plot.max_x + 1, y)?;
    }
    Ok(())
}

// --- постановщик -------------------------------------------------------------------

/// Предметы, поставленные записями заготовки, и занятые клетки.
struct Composer {
    props: Vec<FitProp>,
    taken: HashSet<(i64, i64)>,
    keep: HashSet<(i64, i64)>,
}

impl Composer {
    fn new(map: &TacticalMap) -> Self {
        let taken = map.props.iter().filter(|prop| prop.mount.is_none()).flat_map(|prop| prop.footprint.iter().map(|cell| (cell.x, cell.y))).collect();
        Self { props: Vec::new(), taken, keep: HashSet::new() }
    }

    /// Предмет со следом по базе ассета и повороту (0 — лицом на юг, 90 — на
    /// запад, 180 — на север, 270 — на восток). `None` — клетки заняты, вне
    /// зон, на проходе или след режет ребро.
    fn put(&mut self, map: &TacticalMap, zones: &[&str], asset: &str, x: i64, y: i64, rotation: i64) -> Option<usize> {
        let entry = asset_by_id(asset)?;
        let (base_w, base_h) = (entry.base_footprint.w.round() as i64, entry.base_footprint.h.round() as i64);
        let (w, h) = if rotation % 180 == 90 { (base_h, base_w) } else { (base_w, base_h) };
        let flat = w == 0 || h == 0;
        let cells: Vec<(i64, i64)> = if flat { vec![(x, y)] } else { (y..y + h).flat_map(|cy| (x..x + w).map(move |cx| (cx, cy))).collect() };
        for &(cx, cy) in &cells {
            let cell = tm::cell_at(map, cx, cy)?;
            if !cell.passable || !zones.contains(&cell.zone) {
                return None;
            }
            if !flat && (self.taken.contains(&(cx, cy)) || self.keep.contains(&(cx, cy))) {
                return None;
            }
        }
        // Высокое не заслоняет окно (аудит `PROP_BLOCKS_WINDOW`).
        if entry.blocks_sight
            && cells.iter().any(|&(cx, cy)| {
                [(1, 0), (-1, 0), (0, 1), (0, -1)].iter().any(|(dx, dy)| tm::edge_between(map, cx, cy, cx + dx, cy + dy).ok().flatten().is_some_and(|edge| edge.kind == tm::EdgeKind::Window))
            })
        {
            return None;
        }
        // След не режет стену, окно и жердь.
        for &(cx, cy) in &cells {
            for (dx, dy) in [(1, 0), (0, 1)] {
                if cells.contains(&(cx + dx, cy + dy)) && tm::edge_between(map, cx, cy, cx + dx, cy + dy).ok().flatten().is_some_and(|edge| edge.kind != tm::EdgeKind::None) {
                    return None;
                }
            }
        }
        if !flat {
            self.taken.extend(cells.iter().copied());
        }
        self.props.push(FitProp { asset: asset.to_string(), x, y, w, h, rotation, on: None, wall: None });
        Some(self.props.len() - 1)
    }

    /// Утварь на опоре: клетка — `offset`-я клетка следа опоры.
    fn on(&mut self, asset: &str, support: Option<usize>, offset: i64) {
        let Some(index) = support else { return };
        let base = &self.props[index];
        let span = (base.w * base.h).max(1);
        let cell = offset.rem_euclid(span);
        let (x, y) = (base.x + cell % base.w.max(1), base.y + cell / base.w.max(1));
        self.props.push(FitProp { asset: asset.to_string(), x, y, w: 0, h: 0, rotation: 0, on: Some(index), wall: None });
    }

    /// Настенное у стены `side` клетки.
    fn wall(&mut self, map: &TacticalMap, zones: &[&str], asset: &str, x: i64, y: i64, side: Side) {
        let (dx, dy) = match side {
            Side::N => (0, -1),
            Side::E => (1, 0),
            Side::S => (0, 1),
            Side::W => (-1, 0),
        };
        let walled = tm::cell_at(map, x, y).is_some_and(|cell| cell.passable && zones.contains(&cell.zone))
            && tm::edge_between(map, x, y, x + dx, y + dy).ok().flatten().is_some_and(|edge| edge.kind == tm::EdgeKind::Wall);
        if walled && !self.props.iter().any(|prop| prop.wall.is_some() && prop.x == x && prop.y == y) {
            self.props.push(FitProp { asset: asset.to_string(), x, y, w: 0, h: 0, rotation: 0, on: None, wall: Some(side) });
        }
    }

    /// Ставит предметы на карту; возвращает id поставленных по номеру записи.
    fn commit(self, map: &mut TacticalMap, prefix: &str) -> Result<Vec<String>> {
        let fit = PrefabFit { prefab_id: prefix.to_string(), variant: 0, floor: None, props: self.props };
        let values = prefab_prop_values(&fit, (0, 0), prefix);
        let mut ids = Vec::with_capacity(values.len());
        for value in values {
            ids.push(value["id"].as_str().unwrap_or_default().to_string());
            tm::add_prop(map, &value)?;
        }
        Ok(ids)
    }
}

/// Поворот лицом от стены, к которой предмет прислонён со стороны `outward`
/// наоборот: шаг наружу `(dx, dy)` — куда смотрит предмет.
fn facing(dx: i64, dy: i64) -> i64 {
    match (dx, dy) {
        (0, -1) => 180,
        (1, 0) => 270,
        (-1, 0) => 90,
        _ => 0,
    }
}

// --- общий зал ------------------------------------------------------------------------

/// Итог обстановки зала: клетки, которые дополнение оставляет свободными.
pub(crate) struct ComposedRoom {
    pub keep_free: Vec<(i64, i64)>,
}

/// Дверь зала: клетка в зале, зона по ту сторону и шаг вглубь зала.
fn hall_doors(map: &TacticalMap) -> Vec<((i64, i64), String, (i64, i64))> {
    let mut found = Vec::new();
    for door in &map.doors {
        let a = (door.x, door.y);
        let b = tm::edge_neighbor(door.x, door.y, door.dir);
        let zone = |cell: (i64, i64)| tm::cell_at(map, cell.0, cell.1).map(|cell| cell.zone.to_string()).unwrap_or_default();
        let (za, zb) = (zone(a), zone(b));
        if za == "hall" && zb != "hall" {
            found.push((a, zb, (a.0 - b.0, a.1 - b.1)));
        } else if zb == "hall" && za != "hall" {
            found.push((b, za, (b.0 - a.0, b.1 - a.1)));
        }
    }
    found
}

pub(crate) fn compose_hall(map: &mut TacticalMap) -> Result<Option<ComposedRoom>> {
    let cells: HashSet<(i64, i64)> = tm::cells(map).filter(|cell| cell.passable && cell.zone == "hall").map(|cell| (cell.x, cell.y)).collect();
    if cells.is_empty() {
        return Ok(None);
    }
    let x0 = cells.iter().map(|cell| cell.0).min().unwrap_or(0);
    let x1 = cells.iter().map(|cell| cell.0).max().unwrap_or(0);
    let doors = hall_doors(map);
    let door_to = |zone: &str| doors.iter().find(|(_, other, _)| other == zone).map(|(cell, _, _)| *cell);
    let (Some(kitchen), Some(front)) = (door_to("kitchen"), doors.iter().find(|(_, other, _)| !other.is_empty() && map.zones.iter().any(|z| z.id == *other && z.kind == "exterior")).map(|(cell, _, _)| *cell)) else {
        return Ok(None);
    };
    // Ряды зала — от двери кухни (задняя стена) до входа (фасад): тонкая
    // стена отдаёт угловые клетки то залу, то соседу.
    let (y0, y1) = (kitchen.1, front.1);
    if y1 - y0 < 5 {
        return Ok(None);
    }
    let owner = door_to("bedroom");
    let zones = ["hall"];
    let mut composer = Composer::new(map);
    // Пороги всех дверей зала — две клетки вглубь.
    for ((x, y), _, (dx, dy)) in &doors {
        for step in 0..3 {
            composer.keep.insert((x + dx * step, y + dy * step));
        }
    }

    // Ниши у стыков перегородок задней полосы — бочка или поленья в нише:
    // тупик в клетку иначе остаётся пустым закутком.
    let open = |a: (i64, i64), b: (i64, i64)| tm::edge_between(map, a.0, a.1, b.0, b.1).ok().flatten().is_none_or(|edge| edge.kind == tm::EdgeKind::None);
    let mut niches: Vec<((i64, i64), (i64, i64))> = Vec::new();
    for &(x, y) in &cells {
        let ways: Vec<(i64, i64)> = [(1, 0), (-1, 0), (0, 1), (0, -1)].into_iter().filter(|(dx, dy)| cells.contains(&(x + dx, y + dy)) && open((x, y), (x + dx, y + dy))).collect();
        if ways.len() == 1 && !doors.iter().any(|(cell, _, _)| *cell == (x, y)) {
            niches.push(((x, y), ways[0]));
        }
    }
    niches.sort();
    for (number, ((x, y), (dx, dy))) in niches.into_iter().enumerate() {
        let asset = ["barrel", "firewood_stack", "keg"][number % 3];
        composer.put(map, &zones, asset, x, y, facing(dx, dy));
    }

    // Стойка: вдоль задней стены от двери кухни к комнате хозяина; за ней
    // проход хозяина из кухни, у стены полка и бочонки.
    let toward_owner = owner.map_or(if kitchen.0 * 2 < x0 + x1 { 1 } else { -1 }, |owner| if owner.0 > kitchen.0 { 1 } else { -1 });
    let mut bar_dir = 0;
    let mut counter = None;
    for dir in [toward_owner, -toward_owner] {
        let start = if dir > 0 { kitchen.0 + 1 } else { kitchen.0 - 4 };
        let columns = start..start + 4;
        if columns.clone().any(|x| composer.keep.contains(&(x, y0 + 2)) || !cells.contains(&(x, y0))) {
            continue;
        }
        if let Some(index) = composer.put(map, &zones, "bar_counter", start, y0 + 2, 0) {
            counter = Some(index);
            bar_dir = dir;
            // Проход хозяина за стойкой — от двери кухни.
            for x in columns.clone().chain(std::iter::once(kitchen.0)) {
                composer.keep.insert((x, y0 + 1));
            }
            // Полка — у стены за стойкой, мимо порогов дверей.
            let shelf_order = if dir > 0 { [start, start + 1, start - 1, start + 2] } else { [start + 1, start, start + 2, start - 1] };
            let shelf = shelf_order.iter().find_map(|x| composer.put(map, &zones, "bar_shelf", *x, y0, 0));
            composer.on("bottle", shelf, 0);
            composer.on("jug", shelf, 2);
            let keg_x = if dir > 0 { start + 3 } else { start };
            composer.put(map, &zones, "keg", keg_x, y0, 0);
            let stack_x = if dir > 0 { start + 4 } else { start - 2 };
            composer.put(map, &zones, "barrel_stack", stack_x, y0, 0);
            break;
        }
    }
    let Some(counter) = counter else { return Ok(None) };
    composer.on("mug", Some(counter), 0);
    composer.on("mug", Some(counter), 2);
    composer.on("coin_pile", Some(counter), 3);
    composer.on("candle", Some(counter), 1);
    let counter_x = composer.props[counter].x;
    // Проход в две клетки от входа к стойке.
    let counter_center2 = counter_x * 2 + 3;
    let aisle = if counter_center2 > front.0 * 2 { [front.0, front.0 + 1] } else { [front.0 - 1, front.0] };
    for y in y0 + 3..=y1 {
        for x in aisle {
            composer.keep.insert((x, y));
        }
    }
    for x in counter_x..counter_x + 4 {
        if (x - counter_x) % 3 != 2 || bar_dir == 0 {
            composer.put(map, &zones, "stool", x, y0 + 3, 180);
        }
    }

    // Очаг — в торце, дальнем от стойки; перед ним шкура и два кресла.
    let hearth_x = if bar_dir > 0 { x0 } else { x1 };
    let inward = if bar_dir > 0 { 1 } else { -1 };
    let middle = (y0 + y1) / 2;
    let rotation = if bar_dir > 0 { 270 } else { 90 };
    let mut hearth = None;
    let mut rows: Vec<i64> = (y0 + 1..y1).collect();
    rows.sort_by_key(|y| ((y - middle).abs(), *y));
    for y in rows {
        if let Some(index) = composer.put(map, &zones, "fireplace", hearth_x, y, rotation) {
            hearth = Some((index, y));
            break;
        }
    }
    if let Some((_, y)) = hearth {
        composer.put(map, &zones, "firewood_stack", hearth_x, y - 1, rotation);
        composer.put(map, &zones, "bear_pelt", hearth_x + inward, y, 0);
        composer.put(map, &zones, "armchair", hearth_x + inward * 2, y, rotation);
        composer.put(map, &zones, "armchair", hearth_x + inward * 2, y + 1, rotation);
        composer.wall(map, &zones, "lantern_wall", hearth_x, y + 2, if bar_dir > 0 { Side::W } else { Side::E });
        for step in 1..=1 {
            composer.keep.insert((hearth_x + inward * step, y + 1));
        }
    }

    // Угол музыканта — за стойкой у дальней стены: ковёр, табурет, столик с лютней.
    let corner_x = if bar_dir > 0 { x1 } else { x0 };
    let mut corner = None;
    for (dx, dy) in [(0, 0), (0, 1), (-bar_dir, 0)] {
        let (x, y) = (corner_x + dx, y0 + dy);
        if let Some(index) = composer.put(map, &zones, "table_small", x, y, 0) {
            corner = Some((index, x, y));
            break;
        }
    }
    if let Some((index, x, y)) = corner {
        composer.on("lute", Some(index), 0);
        composer.on("candle", Some(index), 0);
        composer.put(map, &zones, "rug", x - bar_dir, y + 1, 0);
        composer.put(map, &zones, "stool", x - bar_dir, y + 1, 270);
    }

    // Длинные столы поперёк зала по обе стороны прохода; на краю, где три
    // ряда не легли, — круглый стол на двоих-четверых.
    let table_y = y1 - 3;
    let mut tables: Vec<usize> = Vec::new();
    for side in [-1_i64, 1] {
        let mut x = if side < 0 { aisle[0] - 2 } else { aisle[1] + 2 };
        while x >= x0 && x <= x1 {
            if let Some(index) = composer.put(map, &zones, "table_long", x, table_y, 90) {
                composer.on("plate", Some(index), 0);
                composer.on("mug", Some(index), 1);
                composer.on(if tables.len() % 2 == 0 { "candle" } else { "bread_loaf" }, Some(index), 2);
                tables.push(index);
                x += side * 4;
                continue;
            }
            let round_x = if side < 0 { x - 1 } else { x };
            if let Some(index) = composer.put(map, &zones, "table_round", round_x, table_y + 1, 0) {
                composer.on("mug", Some(index), 0);
                composer.on("dice_cup", Some(index), 3);
                tables.push(index);
                x += side * 4;
                continue;
            }
            x += side;
        }
    }
    // Свет: люстры над столами, фонари на стене за стойкой.
    let width = x1 - x0 + 1;
    for share in [1, 2] {
        composer.put(map, &zones, "chandelier", x0 + width * share / 3, (y0 + y1 + 1) / 2, 0);
    }
    let lantern_x = if bar_dir > 0 { counter_x + 5 } else { counter_x - 2 };
    composer.wall(map, &zones, "lantern_wall", lantern_x, y0, Side::N);
    composer.wall(map, &zones, "lantern_wall", corner_x, y1 - 2, if bar_dir > 0 { Side::E } else { Side::W });

    let keep: Vec<(i64, i64)> = composer.keep.iter().copied().collect();
    let ids = composer.commit(map, "inn-hall")?;
    // Скамьи и стулья у столов — по общему правилу рассадки, не на проходе.
    let blocked: HashSet<(i64, i64)> = keep.iter().copied().collect();
    for (number, index) in tables.iter().enumerate() {
        let Some(surface) = map.props.iter().find(|prop| prop.id == ids[*index]).map(SeatSurface::from_prop) else { continue };
        let prefix = format!("inn-hall-seat-{}", number + 1);
        seat_around_surface(map, &surface, SeatOptions { id_prefix: &prefix, blocked: blocked.clone(), spec: None, random: None });
    }
    Ok(Some(ComposedRoom { keep_free: keep }))
}

// --- двор и конюшня ---------------------------------------------------------------------

/// Двор при деле: конюшня, огород с курятником, колодец, вещи у чёрного хода,
/// у прохода к дороге и перед фасадом. Возвращает клетки, которые дополнение
/// двора оставляет свободными.
pub(crate) fn compose_yard(map: &mut TacticalMap, plan: &InnPlan) -> Result<Vec<(i64, i64)>> {
    let yard = yard_of(plan, map.width);
    let mut composer = Composer::new(map);
    // Проход к дороге свободен на две клетки у корпуса; пороги дверей — тоже.
    let lane: Vec<i64> = if plan.wing_west { vec![yard.passage.min_x, yard.passage.min_x + 1] } else { vec![yard.passage.max_x, yard.passage.max_x - 1] };
    for y in yard.passage.min_y - 1..=map.height - 2 {
        for &x in &lane {
            composer.keep.insert((x, y));
        }
    }
    for door in &map.doors {
        let (nx, ny) = tm::edge_neighbor(door.x, door.y, door.dir);
        let (sx, sy) = (nx - door.x, ny - door.y);
        for cell in [(door.x, door.y), (nx, ny), (door.x - sx, door.y - sy), (nx + sx, ny + sy)] {
            composer.keep.insert(cell);
        }
    }
    let path_cells: Vec<(i64, i64)> = tm::cells(map).filter(|cell| cell.zone == "path").map(|cell| (cell.x, cell.y)).collect();
    composer.keep.extend(path_cells);

    // Конюшня: в стойлах у задней стены — сено и кормушка через одно, в
    // проходе у края — вёдра и мешок.
    let stable = ["stable"];
    let stalls = (yard.stable.max_x - yard.stable.min_x + 1) / 2;
    for stall in 0..stalls {
        let x = yard.stable.min_x + stall * 2;
        let feed = if stall % 2 == 0 { "hay_bales" } else { "water_trough" };
        composer.put(map, &stable, feed, x, yard.stable.min_y, 0);
        composer.put(map, &stable, "straw_scatter", x + (stall % 2), yard.stable.min_y + 1, 0);
    }
    let stable_end = if plan.wing_west { yard.stable.min_x } else { yard.stable.max_x };
    composer.put(map, &stable, "bucket", stable_end, yard.stable.max_y, 0);
    composer.wall(map, &stable, "lantern_wall", stable_end, yard.stable.max_y, if plan.wing_west { Side::W } else { Side::E });

    // Огород: грядки рядами, пугало; курятник у плетня снаружи.
    let garden = ["garden"];
    for y in [yard.garden.min_y, yard.garden.min_y + 2] {
        composer.put(map, &garden, "garden_bed", yard.garden.min_x, y, 0);
        composer.put(map, &garden, "garden_bed", yard.garden.max_x - 1, y, 0);
    }
    composer.put(map, &garden, "scarecrow", (yard.garden.min_x + yard.garden.max_x) / 2, yard.garden.min_y + 1, 0);
    let back = ["inn-yard"];
    let coop_x = if plan.wing_west { yard.garden.max_x + 1 } else { yard.garden.min_x - 2 };
    composer.put(map, &back, "chicken_coop", coop_x, 1, 0);
    composer.put(map, &back, "hay_bales", coop_x, 2, 0);

    // Колодец посредине двора, ведро у сруба.
    let middle_x = (yard.back.min_x + yard.back.max_x) / 2;
    let middle_y = (yard.stable.max_y + 2 + yard.back.max_y) / 2;
    let mut well = None;
    for (dx, dy) in [(0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)] {
        if let Some(index) = composer.put(map, &back, "well", middle_x + dx, middle_y + dy, 0) {
            well = Some((middle_x + dx, middle_y + dy, index));
            break;
        }
    }
    if let Some((x, y, _)) = well {
        composer.put(map, &back, "bucket", x + 2, y + 1, 0);
        for (dx, dy) in [(-1, 0), (-1, 1), (0, -1), (1, -1), (2, 0), (0, 2), (1, 2)] {
            composer.keep.insert((x + dx, y + dy));
        }
    }

    // У чёрного хода кухни: поленница к стене, колода с топором, бочки, корыто.
    if let Some(door) = map.doors.iter().find(|door| door.id == "back-door") {
        let (nx, ny) = tm::edge_neighbor(door.x, door.y, door.dir);
        let ((ox, oy), (dx, dy)) = if tm::cell_at(map, door.x, door.y).is_some_and(|cell| cell.zone == "inn-yard") {
            ((door.x, door.y), (door.x - nx, door.y - ny))
        } else {
            ((nx, ny), (nx - door.x, ny - door.y))
        };
        let rotation = facing(dx, dy);
        let (ax, ay) = (dy.abs(), dx.abs());
        let side = if plan.wing_west { 1 } else { -1 };
        composer.put(map, &back, "woodpile", ox + ax * side * 2 - i64::from(side < 0) * ax, oy + ay * side * 2 - i64::from(side < 0) * ay, rotation);
        composer.put(map, &back, "tree_stump", ox + ax * side * 2 + dx, oy + ay * side * 2 + dy, 0);
        composer.put(map, &back, "firewood_stack", ox + ax * side * 4, oy + ay * side * 4, rotation);
        composer.put(map, &back, "barrel", ox - ax * side * 2, oy - ay * side * 2, rotation);
        composer.put(map, &back, "barrel", ox - ax * side * 3, oy - ay * side * 3, rotation);
        composer.put(map, &back, "washtub", ox - ax * side * 2 + dx, oy - ay * side * 2 + dy, rotation);
        composer.put(map, &back, "crate", ox - ax * side * 4, oy - ay * side * 4, rotation);
        composer.put(map, &back, "sawhorse", ox + ax * side * 3 + dx * 2, oy + ay * side * 3 + dy * 2, 0);
    }

    // У прохода к дороге: коновязь и поилка вдоль ограды, телега с бочкой у
    // входа во двор, фонарь у ворот.
    let fence_x = if plan.wing_west { yard.passage.max_x } else { yard.passage.min_x };
    let passage = ["inn-yard"];
    let top = yard.passage.min_y;
    composer.put(map, &passage, "hitching_post", fence_x, top + 2, 0);
    composer.put(map, &passage, "water_trough", fence_x, top + 3, 90);
    composer.put(map, &passage, "hitching_post", fence_x, top + 5, 0);
    composer.put(map, &passage, "hay_bales", fence_x, top + 7, if plan.wing_west { 90 } else { 270 });
    composer.put(map, &passage, "lamp_post", fence_x, yard.passage.max_y, 0);
    let cart_y = top - 3;
    if let Some(cart) = composer.put(map, &back, "cart", fence_x, cart_y - 1, 0).or_else(|| composer.put(map, &back, "cart", fence_x - 1, cart_y - 1, 0)) {
        composer.on("sack", Some(cart), 0);
        let cart_x = composer.props[cart].x;
        composer.put(map, &back, "barrel", cart_x, cart_y + 1, 0);
        composer.put(map, &back, "barrel_stack", cart_x, cart_y - 2, 0);
    }
    composer.put(map, &back, "wagon_wheel", if plan.wing_west { yard.back.max_x } else { yard.back.min_x }, yard.stable.max_y + 2, 0);

    // Перед конюшней: стог у дальнего угла, мешки с зерном, солома по земле.
    let outer = if plan.wing_west { yard.stable.max_x - 1 } else { yard.stable.min_x };
    let inward = if plan.wing_west { -1 } else { 1 };
    composer.put(map, &back, "haystack", outer, yard.stable.max_y + 1, 0);
    composer.put(map, &back, "grain_sacks", outer + inward * 3, yard.stable.max_y + 1, 0);
    for step in [2, 4, 6] {
        composer.put(map, &back, "straw_scatter", outer + inward * step, yard.stable.max_y + 1 + step % 4 / 2, 0);
    }

    // Отдых под деревом — у стены крыла под огородом: дуб, стол и лавка.
    let rest_x = if plan.wing_west { yard.back.min_x } else { yard.back.max_x - 1 };
    let away = if plan.wing_west { 1 } else { -1 };
    'rest: for dy in [1, 2, 3] {
        let y = yard.garden.max_y + dy;
        if composer.put(map, &back, "tree_oak", rest_x, y, 0).is_some() {
            for (tx, ty, bx, by) in [(rest_x + away * 2, y + 2, rest_x + away * 2 - i64::from(away < 0), y + 3), (rest_x + away * 3, y + 1, rest_x + away * 3 - i64::from(away < 0), y + 2)] {
                if composer.put(map, &back, "table_small", tx, ty, 0).is_some() {
                    composer.put(map, &back, "bench", bx, by, 180);
                    break 'rest;
                }
            }
            break;
        }
    }

    // Перед фасадом: фонари и скамья у крыльца, вывеска, цветники вдоль стены,
    // дерево со столом в дальнем углу палисадника.
    let front = ["yard", "path"];
    let porch_y = plan.main.max_y + 1;
    if let Some(door) = map.doors.iter().find(|door| door.id == "front-door") {
        let door_x = door.x;
        composer.put(map, &front, "lamp_post", door_x - 1, porch_y, 0);
        composer.put(map, &front, "lamp_post", door_x + 2, porch_y, 0);
        composer.wall(map, &front, "sign_board", door_x + 3, porch_y, Side::N);
        composer.put(map, &front, "bench", door_x + 3, porch_y, 0);
        composer.put(map, &front, "flower_bed", door_x - 4, porch_y, 0);
        composer.put(map, &front, "flower_bed", door_x + 6, porch_y, 0);
        composer.put(map, &front, "signpost", door_x + 2, map.height - 2, 0);
        let far_x = if plan.wing_west { plan.main.min_x } else { plan.main.max_x - 1 };
        composer.put(map, &front, "tree_oak", far_x, porch_y, 0);
        composer.put(map, &front, "bench", far_x + if plan.wing_west { 2 } else { -2 }, porch_y + 2, 0);
        composer.put(map, &front, "table_small", far_x + if plan.wing_west { 3 } else { -1 }, porch_y + 1, 0);
    }
    let keep: Vec<(i64, i64)> = composer.keep.iter().copied().collect();
    composer.commit(map, "inn-yard")?;
    Ok(keep)
}
