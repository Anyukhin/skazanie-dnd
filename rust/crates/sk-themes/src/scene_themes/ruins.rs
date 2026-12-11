//! Руины сторожевой башни (генератор версии 3): толстая кладка двора с
//! угловыми башнями и воротами, внутри — остов башни из нескольких помещений
//! (зал, караульня, кладовая, часовня или кухня) с проёмами без дверей и
//! обвалившимися участками стен, мебелью по назначению — опрокинутой и
//! разбитой, завалами у проломов, травой сквозь пол и чьей-то стоянкой во
//! дворе. Стена двора — непроходимые клетки кладки с настоящими стенами карты
//! по кромке; пролом — разрыв кладки, через который можно пройти во двор.
//! Стены остова — тонкие рёбра.

use std::collections::{BTreeSet, HashMap, HashSet};

use serde_json::{json, Value};
use sk_core::text;
use sk_props::prop_placement::{ensure_prop_access, place_props, ZonePlacementPlan};
use sk_scene_base::asset_registry::asset_by_id;
use sk_tactical::tactical_map::{self as tm, CellPatch, EdgePatch, Overlays, RoomLabel, TacticalMap, TacticalMapOptions, TacticalSpawnPoint};

use super::cave::{area_limits, outline_impassable_cells, safe_side, LayoutOptions};
use super::open::asset_prop;
use super::dress::Dresser;
use super::{random_for, shuffled, Result, DIRS};

type Cell = (i64, i64);

/// Зона кладки: непроходимые клетки толстых стен и башен.
pub(crate) const RUIN_WALL: &str = "ruin-wall";
/// Зал остова. Идентификатор прежний: расстановка обещанного ставит утварь
/// руин в эту зону (`sk_props::prop_placement`).
pub(crate) const RUIN_HALL: &str = "ruin-tower";

#[derive(Clone, Copy, PartialEq, Eq)]
enum Ground {
    Field,
    Court,
    Keep,
}

struct Footprint {
    left: i64,
    right: i64,
    top: i64,
    bottom: i64,
    chamfer: i64,
}

impl Footprint {
    fn contains(&self, x: i64, y: i64) -> bool {
        let dx = (x - self.left).min(self.right - x);
        let dy = (y - self.top).min(self.bottom - y);
        dx >= 0 && dy >= 0 && dx + dy >= self.chamfer
    }
}

#[derive(Clone, Copy, Debug)]
struct Rect {
    left: i64,
    right: i64,
    top: i64,
    bottom: i64,
}

impl Rect {
    fn contains(&self, (x, y): Cell) -> bool {
        x >= self.left && x <= self.right && y >= self.top && y <= self.bottom
    }

    fn cells(&self) -> impl Iterator<Item = Cell> + '_ {
        (self.top..=self.bottom).flat_map(move |y| (self.left..=self.right).map(move |x| (x, y)))
    }
}

/// Назначение помещения остова.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Purpose {
    Hall,
    Guard,
    Store,
    Chapel,
    Kitchen,
}

impl Purpose {
    fn zone(self) -> &'static str {
        match self {
            Purpose::Hall => RUIN_HALL,
            Purpose::Guard => "ruin-guard",
            Purpose::Store => "ruin-store",
            Purpose::Chapel => "ruin-chapel",
            Purpose::Kitchen => "ruin-kitchen",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Purpose::Hall => "Зал",
            Purpose::Guard => "Караульня",
            Purpose::Store => "Кладовая",
            Purpose::Chapel => "Часовня",
            Purpose::Kitchen => "Кухня",
        }
    }

    /// Пол помещения: плиты, в кладовой — настил.
    fn material(self) -> &'static str {
        match self {
            Purpose::Store => "wood",
            _ => "stone",
        }
    }
}

struct Room {
    purpose: Purpose,
    rect: Rect,
}

/// Сглаженный шум по узлам решётки через `step` клеток.
fn lattice(random: &mut dyn FnMut() -> f64, width: i64, height: i64, step: i64) -> impl Fn(i64, i64) -> f64 {
    let columns = width / step + 2;
    let rows = height / step + 2;
    let values: Vec<f64> = (0..columns * rows).map(|_| random()).collect();
    move |x: i64, y: i64| {
        let (fx, fy) = (x as f64 / step as f64, y as f64 / step as f64);
        let (ix, iy) = (fx.floor() as i64, fy.floor() as i64);
        let get = |cx: i64, cy: i64| values.get(((cy.clamp(0, rows - 1)) * columns + cx.clamp(0, columns - 1)) as usize).copied().unwrap_or(0.5);
        let smooth = |t: f64| t * t * (3.0 - 2.0 * t);
        let (sx, sy) = (smooth(fx - ix as f64), smooth(fy - iy as f64));
        let top = get(ix, iy) + (get(ix + 1, iy) - get(ix, iy)) * sx;
        let bottom = get(ix, iy + 1) + (get(ix + 1, iy + 1) - get(ix, iy + 1)) * sx;
        top + (bottom - top) * sy
    }
}

/// Ребро между соседними клетками без учёта порядка.
fn edge_key(a: Cell, b: Cell) -> (Cell, Cell) {
    if a <= b {
        (a, b)
    } else {
        (b, a)
    }
}

/// Поворот предмета у стены: спиной к стене в направлении `(dx, dy)`.
fn facing((dx, dy): Cell) -> f64 {
    match (dx, dy) {
        (0, -1) => 0.0,
        (1, 0) => 90.0,
        (0, 1) => 180.0,
        _ => 270.0,
    }
}

const WALL: EdgePatch<'static> = EdgePatch { kind: Some("wall"), blocks_move: Some(true), blocks_sight: Some(true), cover: Some("three_quarters"), door_id: None };

/// Расстановщик остова: клетки карты уже записаны, координаты — итоговые.
struct Furnisher {
    taken: HashSet<Cell>,
    reserved: HashSet<Cell>,
    /// Клетки помещения, которое сейчас обставляется; `None` — без границы.
    area: Option<HashSet<Cell>>,
    count: usize,
}

impl Furnisher {
    /// Предмет на клетках `cells`; `state` — состояние вида (`toppled`,
    /// `broken`, `burned`). Плоский штамп клетку не занимает.
    fn put(&mut self, map: &mut TacticalMap, asset_id: &str, cells: &[Cell], rotation: f64, scale: f64, state: Option<&str>) -> Result<bool> {
        let Some(asset) = asset_by_id(asset_id) else { return Ok(false) };
        let flat = asset.base_footprint.w == 0.0 || asset.base_footprint.h == 0.0;
        let outside = |cell: &Cell| self.area.as_ref().is_some_and(|area| !area.contains(cell));
        if cells.is_empty() || cells.iter().any(|&(x, y)| !tm::cell_passable(map, x, y) || outside(&(x, y)) || (!flat && (self.taken.contains(&(x, y)) || self.reserved.contains(&(x, y))))) {
            return Ok(false);
        }
        let (min_x, max_x) = (cells.iter().map(|c| c.0).min().unwrap_or(0), cells.iter().map(|c| c.0).max().unwrap_or(0));
        let (min_y, max_y) = (cells.iter().map(|c| c.1).min().unwrap_or(0), cells.iter().map(|c| c.1).max().unwrap_or(0));
        let footprint: Vec<Cell> = if flat { Vec::new() } else { cells.to_vec() };
        let mut prop = asset_prop(&format!("ruins-keep-{}", self.count), asset, (min_x + max_x + 1) as f64 / 2.0, (min_y + max_y + 1) as f64 / 2.0, rotation, scale, &footprint);
        if let (Some(state), Some(object)) = (state, prop.as_object_mut()) {
            object.insert("state".into(), Value::String(state.into()));
        }
        tm::add_prop(map, &prop)?;
        self.count += 1;
        if !flat {
            self.taken.extend(cells.iter().copied());
        }
        Ok(true)
    }
}

pub(super) fn build_ruins(options: &LayoutOptions<'_>, climate: &str, scene_text: &str) -> Result<TacticalMap> {
    let area = area_limits();
    let width = safe_side(options.width, 22, area.max_width);
    let height = safe_side(options.height, 20, area.max_height);
    let seed = options.seed;
    let mut random = random_for(&format!("masonry:{seed}"));
    let mut roll = |limit: i64| (random() * limit as f64).floor() as i64;
    // Остов стоит, где стоял, а стена двора отнесена к краю карты: между
    // ними — двор с колодцем, стоянкой и завалами, а не узкий обход.
    let inner = Footprint {
        left: width / 5 + roll(2),
        right: width - width / 6 - 1 - roll(2),
        top: height / 7 + roll(2),
        bottom: height - height / 7 - 2 - roll(2),
        chamfer: 1 + roll(2),
    };
    let court = Footprint {
        left: (inner.left - 3).max(2),
        right: (inner.right + 2).min(width - 4),
        top: (inner.top - 2).max(2),
        bottom: (inner.bottom + 2).min(height - 4),
        chamfer: inner.chamfer,
    };
    let entry_y = height / 2 - 1 + roll(3);
    // Остов: зал поперёк двора на линии ворот, помещения к северу и югу от него.
    let hall_top = entry_y - 3;
    let hall_bottom = entry_y + 1;
    let keep = Rect {
        left: inner.left + 3 + roll(2),
        right: inner.right - 2,
        top: (inner.top + 2).max(hall_top - 4),
        bottom: (inner.bottom - 3).min(hall_bottom + 4),
    };
    let flank_x = court.left + 1 + roll(2);
    let flank_breach = 1 + roll(2);
    let far_y = entry_y - 1 - roll(2);
    // Южный пролом в глухой стене двора вдали от троп: короткий лаз, ради
    // которого не нужно обходить кладку к воротам.
    let rear_x = (court.left + 4).max(keep.left + 1);
    let mirror = roll(2) == 0;
    let towers_skip = roll(3);
    let split_north = roll(3) - 1;
    let split_south = roll(3) - 1;
    let gate_side = if roll(2) == 0 { -1 } else { 1 };
    // Ещё по пролому в каждой стене двора: кольцо кладки рвётся на участки.
    // Середина пролома — вдали от углов и от прежних проломов и ворот.
    let gap_at = |start: i64, end: i64, avoid: i64, pick: i64| -> i64 {
        let span = (end - start + 1).max(1);
        let mut t = start + pick % span;
        if (t - avoid).abs() <= 3 {
            t = if avoid - 4 >= start { avoid - 4 } else { (avoid + 4).min(end) };
        }
        t
    };
    let gaps = [
        ("north-gap", gap_at(court.left + 4, court.right - 4, flank_x, roll(64))),
        ("south-gap", gap_at(court.left + 4, court.right - 4, rear_x, roll(64))),
        ("west-gap", gap_at(court.top + 3, court.bottom - 3, entry_y, roll(64))),
        ("east-gap", gap_at(court.top + 3, court.bottom - 3, far_y, roll(64))),
    ];
    // Тропа от ворот к залу делает изгиб посреди двора.
    let bend = |x: i64| if x >= court.left + 2 && x <= keep.left - 2 { gate_side } else { 0 };
    let map_y = |y: i64| if mirror { height - 1 - y } else { y };
    let ground = |x: i64, y: i64| {
        if keep.contains((x, y)) {
            Ground::Keep
        } else if court.contains(x, y) {
            Ground::Court
        } else {
            Ground::Field
        }
    };
    // Западная тропа ведёт через ворота к залу, боковая — к северному
    // пролому, восточная — к задней двери остова.
    let approach = |x: i64, y: i64| {
        ((y - entry_y - bend(x)).abs() <= 1 && x < keep.left)
            || ((x - flank_x).abs() <= 1 && y <= court.top + 1)
            || ((y - far_y).abs() <= 1 && x > keep.right)
    };
    let terrain = match climate {
        "arid" => "sand",
        "cold" => "ice",
        "wetland" => "earth",
        _ => "grass",
    };

    // Помещения остова.
    let mut purposes = shuffled(&[Purpose::Guard, Purpose::Store, Purpose::Chapel, Purpose::Kitchen], &mut random_for(&format!("ruins-rooms:{seed}")));
    let kitchen_cue = text::test(sk_core::re!(r"кухн|очаг|котёл|котел", "u"), scene_text);
    let chapel_cue = text::test(sk_core::re!(r"часовн|алтар|молельн|святилищ", "u"), scene_text);
    for (wanted, cue) in [(Purpose::Kitchen, kitchen_cue), (Purpose::Chapel, chapel_cue)] {
        if cue {
            purposes.retain(|purpose| *purpose != wanted);
            purposes.insert(0, wanted);
        }
    }
    let mut rooms: Vec<Room> = vec![Room { purpose: Purpose::Hall, rect: Rect { left: keep.left, right: keep.right, top: hall_top, bottom: hall_bottom } }];
    let keep_width = keep.right - keep.left + 1;
    let mut next = purposes.into_iter();
    for (top, bottom, shift) in [(keep.top, hall_top - 1, split_north), (hall_bottom + 1, keep.bottom, split_south)] {
        if bottom - top + 1 < 2 {
            continue;
        }
        if keep_width >= 8 {
            let split = keep.left + keep_width / 2 - 1 + shift;
            for rect in [Rect { left: keep.left, right: split, top, bottom }, Rect { left: split + 1, right: keep.right, top, bottom }] {
                if let Some(purpose) = next.next() {
                    rooms.push(Room { purpose, rect });
                }
            }
        } else if let Some(purpose) = next.next() {
            rooms.push(Room { purpose, rect: Rect { left: keep.left, right: keep.right, top, bottom } });
        }
    }
    let room_at = |cell: Cell| rooms.iter().position(|room| room.rect.contains(cell));

    let mut map = tm::create_tactical_map(&TacticalMapOptions {
        width,
        height,
        location_id: options.location_id,
        seed,
        generator: Some(("theme-ruins", "3")),
        theme: "ruins",
        ..TacticalMapOptions::default()
    })?;
    for (id, label, material) in [("field", "Подступы", terrain), ("square", "Двор между стенами", terrain), ("path", "", "earth")] {
        tm::add_zone(&mut map, &json!({ "id": id, "kind": "exterior", "label": label, "material": material, "wall": "fortress", "lightLevel": "bright" }))?;
    }
    for room in &rooms {
        tm::add_zone(&mut map, &json!({ "id": room.purpose.zone(), "kind": "exterior", "label": room.purpose.label(), "material": room.purpose.material(), "wall": "fortress", "lightLevel": "bright" }))?;
    }
    tm::add_zone(&mut map, &json!({ "id": RUIN_WALL, "kind": "exterior", "label": "", "material": "stone", "wall": "fortress", "lightLevel": "bright" }))?;

    // Пятна земли во дворе и проросший пол остова — по крупному шуму, а не
    // по клеткам: так заросль читается пятном.
    let mut patch_random = random_for(&format!("ruins-patches:{seed}"));
    let overgrowth = lattice(&mut patch_random, width, height, 3);
    let mass_noise = lattice(&mut patch_random, width, height, 4);
    for y in 0..height {
        for x in 0..width {
            let local = ground(x, y);
            let path = approach(x, y);
            let variant = tm::floor_variant_at(seed, x, y, tm::FLOOR_VARIANTS);
            let near_keep = local == Ground::Court && (-1..=1).any(|dy: i64| (-1..=1).any(|dx: i64| ground(x + dx, y + dy) == Ground::Keep));
            // Мощёный плац пятнами: у остова и по двору, где не проросло.
            let worn_paving = (near_keep && variant != 0 && overgrowth(x, y) < 0.62) || (local == Ground::Court && overgrowth(x, y) < 0.34);
            let bare = overgrowth(x, y) > 0.64;
            let centre = y - entry_y - bend(x) == 0 && x < keep.left || (x - flank_x).abs() == 0 && y <= court.top + 1 || (y - far_y).abs() == 0 && x > keep.right;
            let trodden = centre || overgrowth(x, y) < 0.5;
            let (zone, material) = if path {
                ("path", if trodden { "earth" } else { terrain })
            } else {
                match local {
                    Ground::Field => ("field", terrain),
                    Ground::Court => ("square", if worn_paving { "stone" } else if bare { "earth" } else { terrain }),
                    Ground::Keep => {
                        let room = &rooms[room_at((x, y)).unwrap_or(0)];
                        // Пол пробит травой и землёй пятнами, а не по клетке.
                        let growth = overgrowth(x, y);
                        let floor = if growth > 0.76 { terrain } else if growth > 0.67 { "earth" } else { room.purpose.material() };
                        // Проход зала от ворот к логову — тропа: расстановка
                        // программы сцены не ставит на неё статую или сундук.
                        if y == entry_y && x <= keep.right - 2 {
                            ("path", floor)
                        } else {
                            (room.purpose.zone(), floor)
                        }
                    }
                }
            };
            tm::set_cell(&mut map, x, map_y(y), &CellPatch {
                zone: Some(zone), material: Some(material), passable: Some(true),
                revealed: Some(true), variant: Some(i64::from(variant)), ..CellPatch::default()
            })?;
        }
    }

    // Стены остова: по кромке и между помещениями, кроме проёмов. Проёмы —
    // дверные пролёты без створок; часть стены обрушена.
    let mut openings: HashSet<(Cell, Cell)> = HashSet::new();
    let mut collapsed: Vec<(Cell, Cell)> = Vec::new();
    // Ворота зала на линии ворот двора и задняя дверь на восточной тропе.
    for y in [entry_y - 1, entry_y] {
        openings.insert(edge_key((keep.left - 1, y), (keep.left, y)));
    }
    openings.insert(edge_key((keep.right, far_y), (keep.right + 1, far_y)));
    let mut door_random = random_for(&format!("ruins-doors:{seed}"));
    for room in rooms.iter().skip(1) {
        let rect = room.rect;
        let north = rect.bottom < hall_top;
        // Проём в зал — посередине общей стены, не в углу.
        let (y, ny) = if north { (rect.bottom, rect.bottom + 1) } else { (rect.top, rect.top - 1) };
        let span = rect.right - rect.left + 1;
        let x = rect.left + 1 + ((door_random() * (span - 2).max(1) as f64) as i64).min(span - 2);
        openings.insert(edge_key((x, y), (x, ny)));
        // Караульня и кухня выходят и во двор: на свою наружную стену.
        if matches!(room.purpose, Purpose::Guard | Purpose::Kitchen) {
            let outer_y = if north { rect.top } else { rect.bottom };
            let beyond = if north { outer_y - 1 } else { outer_y + 1 };
            let x = rect.left + 1 + ((door_random() * (span - 2).max(1) as f64) as i64).min(span - 2);
            openings.insert(edge_key((x, outer_y), (x, beyond)));
        }
    }
    // Обвалы: участок наружной стены остова в две-три клетки и кусок
    // перегородки между северными или южными помещениями.
    let mut outer_runs: Vec<Vec<(Cell, Cell)>> = Vec::new();
    for x in keep.left + 1..keep.right - 1 {
        for (y, ny) in [(keep.top, keep.top - 1), (keep.bottom, keep.bottom + 1)] {
            let run: Vec<(Cell, Cell)> = (0..2 + i64::from(door_random() < 0.5)).map(|step| ((x + step, y), (x + step, ny))).collect();
            if run.iter().all(|&(a, _)| a.0 < keep.right) {
                outer_runs.push(run);
            }
        }
    }
    for y in keep.top + 1..keep.bottom - 1 {
        if (y - entry_y).abs() <= 1 || (y - far_y).abs() <= 1 {
            continue;
        }
        outer_runs.push(vec![((keep.right, y), (keep.right + 1, y)), ((keep.right, y + 1), (keep.right + 1, y + 1))]);
    }
    let picks = shuffled(&outer_runs, &mut door_random);
    let mut used_sides: Vec<Cell> = Vec::new();
    for run in picks {
        if used_sides.len() >= 2 {
            break;
        }
        let side = (run[0].1 .0 - run[0].0 .0, run[0].1 .1 - run[0].0 .1);
        let near_open = run.iter().any(|&(a, b)| openings.iter().any(|(p, q)| [p, q].iter().any(|c| (c.0 - a.0).abs() + (c.1 - a.1).abs() <= 1 || (c.0 - b.0).abs() + (c.1 - b.1).abs() <= 1)));
        if used_sides.contains(&side) || near_open {
            continue;
        }
        used_sides.push(side);
        for &(a, b) in &run {
            openings.insert(edge_key(a, b));
            collapsed.push((a, b));
        }
    }
    let partitions: Vec<(Cell, Cell)> = rooms
        .iter()
        .skip(1)
        .filter(|room| rooms.iter().skip(1).any(|other| other.rect.top == room.rect.top && other.rect.left == room.rect.right + 1))
        .flat_map(|room| (room.rect.top..=room.rect.bottom).map(move |y| ((room.rect.right, y), (room.rect.right + 1, y))))
        .collect();
    if partitions.len() >= 3 && door_random() < 0.7 {
        let start = (door_random() * (partitions.len() - 1) as f64) as usize;
        let start = start.min(partitions.len() - 2);
        // Обрушенная перегородка — у одной пары помещений, без разрыва через
        // зал: обе клетки в одной полосе.
        if partitions[start].0 .0 == partitions[start + 1].0 .0 {
            for &(a, b) in &partitions[start..start + 2] {
                openings.insert(edge_key(a, b));
                collapsed.push((a, b));
            }
        }
    }
    for y in keep.top - 1..=keep.bottom + 1 {
        for x in keep.left - 1..=keep.right + 1 {
            for (nx, ny) in [(x + 1, y), (x, y + 1)] {
                let (here, there) = (room_at((x, y)), room_at((nx, ny)));
                if here == there || (here.is_none() && there.is_none()) {
                    continue;
                }
                if openings.contains(&edge_key((x, y), (nx, ny))) {
                    continue;
                }
                tm::set_edge(&mut map, x, map_y(y), nx, map_y(ny), &WALL)?;
            }
        }
    }

    // Кладка. Кромка двора — стена, кроме ворот на западной тропе и проломов:
    // северного — короткого пути с боковой тропы, восточного — к задней двери
    // остова и южного лаза в глухой стене.
    let breach_at = |x: i64, y: i64| -> Option<&'static str> {
        if ground(x, y) != Ground::Court {
            return None;
        }
        let field = |dx: i64, dy: i64| ground(x + dx, y + dy) == Ground::Field;
        if field(-1, 0) && (y - entry_y).abs() <= 1 {
            return Some("west");
        }
        if field(0, -1) && (x - flank_x).abs() <= flank_breach {
            return Some("north");
        }
        if field(1, 0) && (y - far_y).abs() <= 1 {
            return Some("east");
        }
        if field(0, 1) && (x - rear_x).abs() <= 1 {
            return Some("south");
        }
        for (side, t) in gaps {
            let hit = match side {
                "north-gap" => field(0, -1) && (x == t || x == t + 1),
                "south-gap" => field(0, 1) && (x == t || x == t + 1),
                "west-gap" => field(-1, 0) && (y == t || y == t + 1),
                _ => field(1, 0) && (y == t || y == t + 1),
            };
            if hit {
                return Some(side);
            }
        }
        None
    };
    let mut solid: BTreeSet<Cell> = BTreeSet::new();
    let mut breaches: HashMap<&'static str, Vec<Cell>> = HashMap::new();
    for y in 0..height {
        for x in 0..width {
            if ground(x, y) != Ground::Court || !DIRS.iter().any(|(dx, dy)| ground(x + dx, y + dy) == Ground::Field) {
                continue;
            }
            match breach_at(x, y) {
                Some(side) => breaches.entry(side).or_default().push((x, y)),
                None if !approach(x, y) => {
                    solid.insert((x, y));
                }
                None => {}
            }
        }
    }
    // Ворота — проход с массивными щёками: клетки кладки по обе стороны.
    let gate_x = court.left;
    for y in [entry_y - 2, entry_y + 2] {
        for x in [gate_x - 1, gate_x] {
            if x > 0 && ground(x, y) != Ground::Keep && !approach(x, y) {
                solid.insert((x, y));
            }
        }
    }
    // Угловые башни: скруглённая масса кладки на трёх углах двора.
    let corners = [(court.left, court.top), (court.right, court.top), (court.left, court.bottom), (court.right, court.bottom)];
    let mut towers: Vec<(Cell, Cell)> = Vec::new();
    for (index, &(cx, cy)) in corners.iter().enumerate() {
        // Северо-западный угол у боковой тропы и один случайный — без башни.
        if index == 0 || index as i64 == 1 + towers_skip {
            continue;
        }
        let sx = if cx == court.left { -1 } else { 1 };
        let sy = if cy == court.top { -1 } else { 1 };
        // Круглая башня: клетки в двух клетках от внешней вершины угла.
        let (vx, vy) = (cx as f64 + if sx < 0 { 0.0 } else { 1.0 }, cy as f64 + if sy < 0 { 0.0 } else { 1.0 });
        let mut whole = true;
        for dy in -2i64..=2 {
            for dx in -2i64..=2 {
                let (x, y) = (cx + dx, cy + dy);
                if (x as f64 + 0.5 - vx).powi(2) + (y as f64 + 0.5 - vy).powi(2) > 4.0 {
                    continue;
                }
                if x <= 0 || y <= 0 || x >= width - 1 || y >= height - 1 || approach(x, y) || ground(x, y) == Ground::Keep || breach_at(x, y).is_some() {
                    whole = false;
                    continue;
                }
                solid.insert((x, y));
            }
        }
        if whole {
            towers.push(((cx, cy), (sx, sy)));
        }
    }
    // Одна целая угловая башня — отдельное помещение: нутро два на два и
    // проход со двора вдоль стены, внутри — обломки винтовой лестницы.
    let mut turret: Vec<Cell> = Vec::new();
    let mut stair: Vec<Cell> = Vec::new();
    if let Some(&((cx, cy), (sx, sy))) = towers.iter().find(|((_, cy), _)| *cy == court.bottom).or(towers.first()) {
        let inner = [(cx, cy), (cx + sx, cy), (cx, cy + sy), (cx + sx, cy + sy)];
        // Проход из нутра вдоль одной из стен до первой клетки двора.
        let yard = |cell: Cell| ground(cell.0, cell.1) == Ground::Court && !solid.contains(&cell) && !approach(cell.0, cell.1) && !breaches.values().flatten().any(|other| *other == cell);
        let passage = [((0, -sy), (-sx, 0)), ((-sx, 0), (0, -sy))].into_iter().find_map(|((dx, dy), (px, py))| {
            let mut corridor = Vec::new();
            for step in 1..=4 {
                let cell = (cx + dx * step, cy + dy * step);
                if yard(cell) {
                    return (!corridor.is_empty()).then_some(corridor);
                }
                if ground(cell.0, cell.1) == Ground::Keep || approach(cell.0, cell.1) {
                    return None;
                }
                corridor.push(cell);
                // Выход вбок, во двор за стеной.
                if yard((cell.0 + px, cell.1 + py)) {
                    return Some(corridor);
                }
            }
            None
        });
        if let Some(corridor) = passage {
            for cell in inner.iter().chain(corridor.iter()) {
                solid.remove(cell);
                turret.push(*cell);
            }
            stair = inner[2..4].to_vec();
        }
    }
    // Утолщение: местами стена в две клетки, где за ней остаётся проход.
    let thick: Vec<Cell> = (0..height)
        .flat_map(|y| (0..width).map(move |x| (x, y)))
        .filter(|&(x, y)| {
            ground(x, y) == Ground::Court
                && !solid.contains(&(x, y))
                && !turret.contains(&(x, y))
                && !approach(x, y)
                && breach_at(x, y).is_none()
                && DIRS.iter().any(|(dx, dy)| solid.contains(&(x + dx, y + dy)))
                && !(-1..=1).any(|dy: i64| (-1..=1).any(|dx: i64| ground(x + dx, y + dy) == Ground::Keep || turret.contains(&(x + dx, y + dy))))
                && !breaches.values().flatten().any(|&(bx, by)| (bx - x).abs() + (by - y).abs() <= 2)
                && mass_noise(x, y) > 0.52
        })
        .collect();
    for (x, y) in solid.iter().copied() {
        tm::set_cell(&mut map, x, map_y(y), &CellPatch { passable: Some(false), zone: Some(RUIN_WALL), material: Some("stone"), ..CellPatch::default() })?;
    }
    if !turret.is_empty() {
        tm::add_zone(&mut map, &json!({ "id": "ruin-turret", "kind": "exterior", "label": "Башня", "material": "stone", "wall": "fortress", "lightLevel": "bright" }))?;
    }
    for &(x, y) in &turret {
        tm::set_cell(&mut map, x, map_y(y), &CellPatch { passable: Some(true), zone: Some("ruin-turret"), material: Some("stone"), ..CellPatch::default() })?;
    }
    let party = (0, entry_y);
    let reach = |map: &TacticalMap| tm::reachable_cells(map, party.0, map_y(party.1), true, None).len();
    let mut reached = reach(&map);
    for (x, y) in thick {
        tm::set_cell(&mut map, x, map_y(y), &CellPatch { passable: Some(false), zone: Some(RUIN_WALL), material: Some("stone"), ..CellPatch::default() })?;
        let now = reach(&map);
        if now + 1 == reached {
            reached = now;
            solid.insert((x, y));
        } else {
            tm::set_cell(&mut map, x, map_y(y), &CellPatch { passable: Some(true), zone: Some("square"), ..CellPatch::default() })?;
        }
    }
    outline_impassable_cells(&mut map)?;
    // Решётка ворот: одна створка застряла внизу у щеки ворот, две другие
    // клетки проезда открыты.
    let grate_y = entry_y + gate_side;
    tm::set_edge(&mut map, gate_x - 1, map_y(grate_y), gate_x, map_y(grate_y), &EdgePatch { kind: Some("grate"), ..EdgePatch::default() })?;

    // Веер завала у каждого пролома: обломки разлетаются наружу и внутрь,
    // тропа остаётся чистой. Вдоль целой кладки — редкие осыпи, без рядов.
    let mut scatter = random_for(&format!("ruins-scatter:{seed}"));
    let mut debris: Vec<(Cell, &'static str)> = Vec::new();
    let mut rubble_cells: BTreeSet<Cell> = BTreeSet::new();
    // Линия от входа до зала держит ровный шаг: на ней ни обломка.
    let lane = |x: i64, y: i64| y == entry_y && x <= keep.right;
    let open = |x: i64, y: i64| x > 0 && y > 0 && x < width - 1 && y < height - 1 && !approach(x, y) && !solid.contains(&(x, y)) && !turret.contains(&(x, y)) && !lane(x, y);
    let mut big: HashSet<&'static str> = HashSet::new();
    for side in ["north", "east", "south", "north-gap", "south-gap", "west-gap", "east-gap"] {
        let Some(cells) = breaches.get(side) else { continue };
        let count = cells.len() as f64;
        let (cx, cy) = cells.iter().fold((0.0, 0.0), |(sx, sy), &(x, y)| (sx + x as f64 / count, sy + y as f64 / count));
        for dy in -3i64..=3 {
            for dx in -3i64..=3 {
                let (x, y) = ((cx.round() as i64) + dx, (cy.round() as i64) + dy);
                let distance = ((x as f64 - cx).powi(2) + (y as f64 - cy).powi(2)).sqrt();
                if distance > 3.2 || !open(x, y) || ground(x, y) == Ground::Keep {
                    continue;
                }
                let chance = 0.75 - distance * 0.2;
                // Крупный выпавший блок кладки — у края веера, в стороне от тропы.
                let clear = DIRS.iter().filter(|(ox, oy)| approach(x + ox, y + oy)).count() <= 1;
                if !big.contains(&side) && clear && (1.9..=3.2).contains(&distance) && scatter() < 0.5 {
                    big.insert(side);
                    debris.push(((x, y), if scatter() < 0.5 { "mossy_rock" } else { "boulder" }));
                    continue;
                }
                // Осыпь гуще у самого пролома и редеет к краю веера.
                if distance <= 2.3 && scatter() < 0.85 - distance * 0.3 {
                    rubble_cells.insert((x, y));
                    debris.push(((x, y), if scatter() < 0.5 { "rubble_heap" } else { "scree" }));
                }
                if scatter() < chance {
                    let kind = ["rubble_heap", "rock_small", "scree", "rubble_heap", "pebbles"][(scatter() * 5.0) as usize % 5];
                    debris.push(((x, y), kind));
                }
            }
        }
    }
    // У ворот — только мелкая крошка по краям проезда.
    for dy in [-1, 1] {
        for dx in [-1, 1] {
            let (x, y) = (gate_x + dx, entry_y + dy * 2);
            if open(x, y) && ground(x, y) != Ground::Keep {
                debris.push(((x, y), "pebbles"));
            }
        }
    }
    for &(x, y) in &solid {
        for (dx, dy) in DIRS {
            let (nx, ny) = (x + dx, y + dy);
            if open(nx, ny) && ground(nx, ny) == Ground::Court && scatter() < 0.07 {
                debris.push(((nx, ny), if scatter() < 0.5 { "rock_small" } else { "scree" }));
                // Осыпавшийся верх стены: под обломком — завал.
                rubble_cells.insert((nx, ny));
            }
        }
    }
    // Обвал стены остова: груда кладки по обе стороны пролома, частью —
    // трудная клетка.
    for &(a, b) in &collapsed {
        for (index, cell) in [a, b].into_iter().enumerate() {
            if !open(cell.0, cell.1) {
                continue;
            }
            debris.push((cell, if (index + cell.0 as usize) % 2 == 0 { "rubble_heap" } else { "scree" }));
            if scatter() < 0.6 {
                rubble_cells.insert(cell);
            }
        }
    }
    // Кладка, упавшая внутрь помещений: у стен, по шуму.
    for room in &rooms {
        for (x, y) in room.rect.cells() {
            let at_wall = x == room.rect.left || x == room.rect.right || y == room.rect.top || y == room.rect.bottom;
            if at_wall && open(x, y) && overgrowth(x, y) > 0.55 && scatter() < 0.18 {
                debris.push(((x, y), if scatter() < 0.5 { "rubble_heap" } else { "scree" }));
            }
        }
    }
    for &cell in turret.iter().filter(|cell| !stair.contains(cell)) {
        if scatter() < 0.4 {
            debris.push((cell, "scree"));
        }
    }
    let mut furnish = Furnisher { taken: HashSet::new(), reserved: HashSet::new(), area: None, count: 0 };
    // Одинаковые обломки не ложатся вплотную: куча из трёх одинаковых камней
    // читается штампом (`REPEATED_CLUSTER`).
    let mut kinds: HashMap<Cell, &'static str> = HashMap::new();
    let alike = |kinds: &HashMap<Cell, &'static str>, (x, y): Cell, id: &str| {
        (-1..=1).any(|dy: i64| (-1..=1).any(|dx: i64| kinds.get(&(x + dx, y + dy)).is_some_and(|other| *other == id)))
    };
    let mut debris_taken: HashSet<Cell> = HashSet::new();
    for (index, ((x, y), wanted)) in debris.into_iter().enumerate() {
        if debris_taken.contains(&(x, y)) {
            continue;
        }
        let order = ["rubble_heap", "rock_small", "scree", "pebbles"];
        let Some(id) = std::iter::once(wanted).chain(order).find(|id| !alike(&kinds, (x, y), id)) else { continue };
        let id: &'static str = id;
        debris_taken.insert((x, y));
        kinds.insert((x, y), id);
        let Some(asset) = asset_by_id(id) else { continue };
        let y = map_y(y);
        let flat = asset.base_footprint.w == 0.0;
        if !flat {
            furnish.taken.insert((x, y));
        }
        let footprint = [(x, y)];
        let footprint = if flat { &[][..] } else { footprint.as_slice() };
        let jitter = |value: f64| (value - 0.5) * if flat { 0.7 } else { 0.36 };
        let prop = asset_prop(
            &format!("ruins-debris-{index}"), asset, x as f64 + 0.5 + jitter(scatter()), y as f64 + 0.5 + jitter(scatter()),
            (scatter() * 8.0).floor() * 45.0, 0.75 + scatter() * 0.45, footprint,
        );
        tm::add_prop(&mut map, &prop)?;
    }
    // Завал — трудная клетка под самим обломком: осыпь видна предметами, а
    // не плиткой покрытия по клеткам.
    for &(x, y) in &rubble_cells {
        if kinds.contains_key(&(x, y)) {
            tm::set_cell(&mut map, x, map_y(y), &CellPatch { move_cost: Some(2.0), ..CellPatch::default() })?;
        }
    }

    // Обстановка помещений. Проходы у проёмов и линия от ворот к залу
    // свободны; координаты дальше — итоговые.
    let to_map = |(x, y): Cell| (x, map_y(y));
    for (a, b) in &openings {
        for cell in [a, b] {
            furnish.reserved.insert(to_map(*cell));
            for (dx, dy) in DIRS {
                let near = (cell.0 + dx, cell.1 + dy);
                if room_at(near).is_some() && room_at(near) == room_at(*cell) {
                    furnish.reserved.insert(to_map(near));
                }
            }
        }
    }
    for x in 0..=keep.right {
        furnish.reserved.insert(to_map((x, entry_y)));
    }
    // От задней двери к месту врага в зале — свободный проход.
    for x in keep.right - 2..=keep.right {
        furnish.reserved.insert(to_map((x, far_y)));
    }
    for y in far_y.min(entry_y)..=far_y.max(entry_y) {
        furnish.reserved.insert(to_map((keep.right - 2, y)));
    }
    let mut look = random_for(&format!("ruins-furniture:{seed}"));
    // Клетки у стены помещения: клетка и направление на стену (итоговое).
    let wall_spots = |room: &Room| -> Vec<(Cell, Cell)> {
        let mut spots = Vec::new();
        for cell in room.rect.cells() {
            for (dx, dy) in [(0, -1), (1, 0), (0, 1), (-1, 0)] {
                let beyond = (cell.0 + dx, cell.1 + dy);
                if room.rect.contains(beyond) || openings.contains(&edge_key(cell, beyond)) {
                    continue;
                }
                let dir = (dx, if mirror { -dy } else { dy });
                spots.push((to_map(cell), dir));
            }
        }
        spots
    };
    for room in &rooms {
        furnish.area = Some(room.rect.cells().map(to_map).collect());
        let spots = shuffled(&wall_spots(room), &mut look);
        let middle: Vec<Cell> = shuffled(&room.rect.cells().filter(|&(x, y)| x > room.rect.left && x < room.rect.right && y > room.rect.top && y < room.rect.bottom).map(to_map).collect::<Vec<_>>(), &mut look);
        // Предмет у стены: `long` — два клетки вдоль стены.
        let against = |map: &mut TacticalMap, furnish: &mut Furnisher, asset: &str, long: bool, state: Option<&str>| -> Result<bool> {
            for &((x, y), (dx, dy)) in &spots {
                let cells: Vec<Cell> = if long { vec![(x, y), (x + dy.abs(), y + dx.abs())] } else { vec![(x, y)] };
                let along_wall = cells.iter().all(|&(cx, cy)| {
                    let back = (cx + dx, cy + dy);
                    tm::cell_at(map, cx, cy).is_some_and(|cell| cell.zone == room.purpose.zone())
                        && (!tm::cell_passable(map, back.0, back.1) || tm::edge_between(map, cx, cy, back.0, back.1).ok().flatten().is_some_and(|edge| edge.blocks_move))
                });
                if along_wall && furnish.put(map, asset, &cells, facing((dx, dy)), 0.9 + (x + y) as f64 % 3.0 * 0.05, state)? {
                    return Ok(true);
                }
            }
            Ok(false)
        };
        let toppled = |look: &mut dyn FnMut() -> f64, chance: f64| if look() < chance { Some("toppled") } else { None };
        let broken = |look: &mut dyn FnMut() -> f64, chance: f64| if look() < chance { Some("broken") } else { None };
        match room.purpose {
            Purpose::Hall => {
                // Очаг остыл; длинный стол опрокинут поперёк зала, лавки разбросаны.
                against(&mut map, &mut furnish, "fireplace", true, Some("burned"))?;
                against(&mut map, &mut furnish, "banner", false, Some("broken"))?;
                let mut table = None;
                for &(x, y) in &middle {
                    let cells = [(x - 1, y), (x, y), (x + 1, y)];
                    if furnish.put(&mut map, "table_long", &cells, if look() < 0.5 { 0.0 } else { 180.0 }, 0.95, Some("toppled"))? {
                        table = Some((x, y));
                        break;
                    }
                }
                if let Some((x, y)) = table {
                    // Лавка вдоль стола с любой свободной стороны, стулья
                    // разлетелись вокруг.
                    for side in [1, -1] {
                        let bench = [(x - 1 + side.max(0), y + side), (x + side.max(0), y + side)];
                        if furnish.put(&mut map, "bench", &bench, 0.0, 1.0, toppled(&mut look, 0.5))? {
                            break;
                        }
                    }
                    let mut chairs = 0;
                    for (cx, cy) in [(x + 2, y - 1), (x - 2, y + 1), (x + 2, y + 1), (x - 2, y - 1), (x, y - 1), (x + 1, y + 1)] {
                        if chairs < 3 && furnish.put(&mut map, "chair", &[(cx, cy)], (look() * 8.0).floor() * 45.0, 0.46, if chairs == 1 { None } else { Some("toppled") })? {
                            chairs += 1;
                        }
                    }
                }
                against(&mut map, &mut furnish, "bench", true, toppled(&mut look, 0.6))?;
                if let Some(&(x, y)) = middle.iter().find(|cell| !furnish.taken.contains(cell)) {
                    furnish.put(&mut map, "rug_red_large", &[(x, y)], 90.0, 1.1, None)?;
                    furnish.put(&mut map, "wine_stain", &[(x, y)], 0.0, 0.9, None)?;
                }
                let cracks: Vec<Cell> = middle.iter().copied().filter(|cell| !furnish.taken.contains(cell)).take(2).collect();
                for cell in cracks {
                    furnish.put(&mut map, "floor_crack", &[cell], (look() * 4.0).floor() * 90.0, 1.0, None)?;
                }
            }
            Purpose::Guard => {
                against(&mut map, &mut furnish, "weapon_rack", true, broken(&mut look, 0.6))?;
                against(&mut map, &mut furnish, "armor_stand", false, Some("toppled"))?;
                against(&mut map, &mut furnish, "barrel", false, None)?;
                if let Some(&(x, y)) = middle.iter().find(|cell| !furnish.taken.contains(cell)) {
                    furnish.put(&mut map, "table_small", &[(x, y)], 0.0, 0.8, Some("toppled"))?;
                    for (cx, cy) in [(x + 1, y), (x - 1, y + 1)] {
                        furnish.put(&mut map, "stool", &[(cx, cy)], (look() * 8.0).floor() * 45.0, 0.38, toppled(&mut look, 0.5))?;
                    }
                }
            }
            Purpose::Store => {
                against(&mut map, &mut furnish, "shelf_wall", true, Some("broken"))?;
                against(&mut map, &mut furnish, "crate_stack", false, None)?;
                against(&mut map, &mut furnish, "barrel", false, Some("broken"))?;
                against(&mut map, &mut furnish, "crate", false, Some("broken"))?;
                against(&mut map, &mut furnish, "sack", false, None)?;
                against(&mut map, &mut furnish, "barrel", false, toppled(&mut look, 0.5))?;
                against(&mut map, &mut furnish, "grain_sacks", false, None)?;
            }
            Purpose::Chapel => {
                against(&mut map, &mut furnish, "altar", true, None)?;
                against(&mut map, &mut furnish, "candle_rack", true, Some("burned"))?;
                for _ in 0..2 {
                    let Some(&(x, y)) = middle.iter().find(|&&(x, y)| !furnish.taken.contains(&(x, y)) && !furnish.taken.contains(&(x + 1, y)) && !furnish.reserved.contains(&(x + 1, y))) else { break };
                    furnish.put(&mut map, "prayer_bench", &[(x, y), (x + 1, y)], 0.0, 1.0, toppled(&mut look, 0.6))?;
                }
            }
            Purpose::Kitchen => {
                against(&mut map, &mut furnish, "kitchen_stove", true, Some("burned"))?;
                against(&mut map, &mut furnish, "hanging_pots", true, Some("broken"))?;
                against(&mut map, &mut furnish, "water_barrel", false, None)?;
                against(&mut map, &mut furnish, "cauldron", false, Some("toppled"))?;
                if let Some(&(x, y)) = middle.iter().find(|&&(x, y)| !furnish.taken.contains(&(x, y)) && !furnish.taken.contains(&(x + 1, y)) && !furnish.reserved.contains(&(x + 1, y))) {
                    furnish.put(&mut map, "prep_table", &[(x, y), (x + 1, y)], 0.0, 1.0, Some("broken"))?;
                }
            }
        }
        // Плющ по стенам и паутина в углу.
        for (index, &(cell, dir)) in spots.iter().enumerate() {
            if index % 5 == 0 && overgrowth(cell.0, map_y(cell.1)) > 0.45 {
                furnish.put(&mut map, if index % 2 == 0 { "wall_ivy" } else { "wall_ivy_corner" }, &[cell], facing(dir), 1.0, None)?;
            }
        }
    }
    // Обломки лестницы в башне.
    furnish.area = None;
    if stair.len() == 2 {
        let steps: Vec<Cell> = stair.iter().map(|cell| to_map(*cell)).collect();
        let rotation = if steps[0].0 == steps[1].0 { 90.0 } else { 0.0 };
        furnish.put(&mut map, "stone_steps", &steps, rotation, 1.0, Some("broken"))?;
    }
    // Стоянка во дворе: костровище, лежанки и вязанка у южной стены остова.
    let camp = (keep.left..=keep.right)
        .flat_map(|x| (keep.bottom + 2..court.bottom).map(move |y| (x, y)))
        .chain((court.left + 1..keep.left - 1).flat_map(|x| (court.top + 2..court.bottom).map(move |y| (x, y))))
        .filter(|&(x, y)| {
            let free = |cell: Cell| ground(cell.0, cell.1) == Ground::Court && open(cell.0, cell.1) && !debris_taken.contains(&cell) && !turret.contains(&cell);
            let around = (-1..=1).flat_map(|dy: i64| (-1..=1).map(move |dx: i64| (x + dx, y + dy))).filter(|&cell| free(cell)).count();
            free((x, y)) && free((x - 1, y + 1)) && free((x + 1, y - 1)) && around >= 7
        })
        .min_by_key(|&(x, y)| ((x - (keep.left + keep.right) / 2).abs() + (y - keep.bottom - 2).abs(), x, y));
    if let Some((x, y)) = camp {
        let fire = to_map((x, y));
        furnish.put(&mut map, "campfire", &[fire], 0.0, 1.0, Some("burned"))?;
        for (index, (dx, dy)) in [(-1, 1), (1, -1)].into_iter().enumerate() {
            furnish.put(&mut map, "bedroll_cluster", &[to_map((x + dx, y + dy))], 90.0 * index as f64, 0.9, None)?;
        }
        furnish.put(&mut map, "woodpile", &[to_map((x + 1, y + 1))], 0.0, 0.8, None)?;
    }
    // Зелень внутри: кусты и папоротник на заросших пятнах двора и остова.
    let mut green = 0;
    for y in 1..height - 1 {
        for x in 1..width - 1 {
            let cell = to_map((x, y));
            if green >= 10 || !open(x, y) || ground(x, y) == Ground::Field || debris_taken.contains(&(x, y)) || furnish.taken.contains(&cell) || furnish.reserved.contains(&cell) || overgrowth(x, y) < 0.58 || scatter() > 0.32 {
                continue;
            }
            let wanted = if ground(x, y) == Ground::Keep { ["fern", "grass_tuft", "fern", "bush"][(scatter() * 4.0) as usize % 4] } else { ["bush", "fern", "grass_tuft", "fern"][(scatter() * 4.0) as usize % 4] };
            let Some(id) = [wanted, "grass_tuft", "fern", "bush"].into_iter().find(|id| !alike(&kinds, (x, y), id)) else { continue };
            kinds.insert((x, y), id);
            let Some(asset) = asset_by_id(id) else { continue };
            let footprint = [cell];
            let footprint = if asset.base_footprint.w == 0.0 { &[][..] } else { footprint.as_slice() };
            let prop = asset_prop(&format!("ruins-green-{green}"), asset, x as f64 + 0.5, map_y(y) as f64 + 0.5, (scatter() * 4.0).floor() * 90.0, 0.8 + scatter() * 0.4, footprint);
            tm::add_prop(&mut map, &prop)?;
            green += 1;
        }
    }
    map.spawn_points.push(TacticalSpawnPoint { id: "party".into(), role: "party".into(), x: 0, y: map_y(entry_y) });
    map.spawn_points.push(TacticalSpawnPoint { id: "enemy".into(), role: "enemy".into(), x: keep.right - 2, y: map_y(entry_y) });
    let mut room_labels: Vec<RoomLabel> = rooms.iter().map(|room| RoomLabel { zone_id: room.purpose.zone().into(), label: room.purpose.label().into() }).collect();
    if !turret.is_empty() {
        room_labels.push(RoomLabel { zone_id: "ruin-turret".into(), label: "Башня".into() });
    }
    map.overlays = Overlays { compass: true, scale_bar: true, room_labels };
    dress_court(&mut map, seed)?;

    let vegetation: &[&str] = match climate {
        "arid" => &["dead_scrub", "cactus_cluster", "tree_dead"],
        "cold" => &["tree_pine", "tree_spruce", "snowy_boulder"],
        "wetland" => &["bush", "tree_dead", "fallen_log"],
        _ => &["tree_oak", "tree_birch", "tree_stump", "bush", "fern"],
    };
    let props = ZonePlacementPlan::from_json(&json!({ "zoneId": "field", "theme": "forest", "extraThemes": ["desert", "winter", "swamp"], "require": vegetation, "density": 0 }));
    if let Some(props) = props {
        let limit = map.props.len() as i64 + vegetation.len() as i64;
        place_props(&mut map, &format!("{seed}:rim"), &[props], limit)?;
    }
    ensure_prop_access(&mut map);
    Ok(map)
}

/// Двор по смыслу: колодец, поваленная статуя с обломком колонны, остатки
/// рухнувшего навеса у глухой стены (разбитая телега, колесо, доски, сено),
/// молодые деревья и кусты сквозь мощение, вещи у кострища. Тропы с
/// обочиной свободны; досягаемость держит `Dresser`.
fn dress_court(map: &mut TacticalMap, seed: &str) -> Result<()> {
    let mut random = random_for(&format!("ruins-court:{seed}"));
    let mut dresser = Dresser::outdoors(map, "ruins-court");
    let court: Vec<Cell> = tm::cells(map).filter(|cell| cell.passable && cell.zone == "square").map(|cell| (cell.x, cell.y)).collect();
    let court_set: HashSet<Cell> = court.iter().copied().collect();
    let path: Vec<Cell> = tm::cells(map).filter(|cell| cell.zone == "path").map(|cell| (cell.x, cell.y)).collect();
    dresser.reserve(court.iter().copied().filter(|&(x, y)| path.iter().any(|&(px, py)| (px - x).abs().max((py - y).abs()) <= 1)));
    let walls_of = |map: &TacticalMap, (x, y): Cell| -> Vec<Cell> {
        DIRS.iter().copied().filter(|(dx, dy)| tm::cell_at(map, x + dx, y + dy).is_some_and(|cell| cell.zone == RUIN_WALL)).collect()
    };
    let spots = shuffled(&court, &mut random);
    let apart = |a: Cell, b: Cell, distance: i64| (a.0 - b.0).abs().max((a.1 - b.1).abs()) >= distance;
    let mut features: Vec<Cell> = Vec::new();
    // Колодец посреди двора, не у стены.
    for &(x, y) in &spots {
        let block = [(x, y), (x + 1, y), (x, y + 1), (x + 1, y + 1)];
        if block.iter().all(|cell| court_set.contains(cell) && walls_of(map, *cell).is_empty()) && dresser.put(map, "well", (x, y), 0.0, 1.0, None)? {
            features.push((x, y));
            break;
        }
    }
    // Поваленная статуя, рядом обломок колонны и щебень.
    for &(x, y) in &spots {
        if !features.iter().all(|&other| apart(other, (x, y), 5)) || !walls_of(map, (x, y)).is_empty() {
            continue;
        }
        if dresser.put(map, "statue", (x, y), (random() * 4.0).floor() * 90.0, 1.0, Some("toppled"))? {
            for (dx, dy) in [(1, 1), (-1, 1), (1, -1), (-1, -1)] {
                if dresser.put(map, "pillar", (x + dx, y + dy), 0.0, 0.55, Some("broken"))? {
                    break;
                }
            }
            for (dx, dy) in DIRS {
                if dresser.scatter(map, "rubble_heap", (x + dx, y + dy), (0.5, 0.5), (random() * 8.0).floor() * 45.0, 0.9)? {
                    break;
                }
            }
            features.push((x, y));
            break;
        }
    }
    // Рухнувший навес у глухой стены: телега, колесо, доски, сено вдоль кладки.
    'shed: for &(x, y) in &spots {
        let walls = walls_of(map, (x, y));
        let Some(&side) = walls.first() else { continue };
        if walls.len() > 1 || !features.iter().all(|&other| apart(other, (x, y), 4)) {
            continue;
        }
        let along = (side.1.abs(), side.0.abs());
        let rotation = if along.0 != 0 { 0.0 } else { 90.0 };
        let line: Vec<Cell> = (0..6).map(|step| (x + along.0 * step, y + along.1 * step)).collect();
        if !line.iter().all(|cell| court_set.contains(cell) && walls_of(map, *cell).contains(&side)) {
            continue;
        }
        if !dresser.put(map, "cart", line[0], rotation, 1.0, Some("broken"))? {
            continue;
        }
        dresser.put(map, "wagon_wheel", line[2], (random() * 4.0).floor() * 90.0, 1.0, Some("broken"))?;
        dresser.put(map, "lumber_pile", line[3], rotation, 0.9, Some("broken"))?;
        let front = (line[4].0 - side.0, line[4].1 - side.1);
        dresser.put(map, "hay_bales", front, rotation, 0.9, None)?;
        features.push((x, y));
        break 'shed;
    }
    // Молодые деревья и кусты сквозь мощение, порознь.
    let mut green: Vec<Cell> = Vec::new();
    for &(x, y) in &spots {
        if green.len() >= 7 {
            break;
        }
        if !green.iter().chain(features.iter()).all(|&other| apart(other, (x, y), 3)) {
            continue;
        }
        let asset = match green.len() % 4 {
            0 => "tree_birch",
            1 => "bush",
            2 => "tree_dead",
            _ => "bush",
        };
        if dresser.put(map, asset, (x, y), (random() * 4.0).floor() * 90.0, 0.7 + random() * 0.25, None)? {
            for (dx, dy) in DIRS {
                if dresser.scatter(map, "fern", (x + dx, y + dy), (0.3 + random() * 0.4, 0.3 + random() * 0.4), (random() * 8.0).floor() * 45.0, 0.9)? {
                    break;
                }
            }
            green.push((x, y));
        }
    }
    // Вещи у кострища: мешок и котелок.
    let fire = map.props.iter().find(|prop| prop.asset_id == "campfire").map(|prop| (prop.x.floor() as i64, prop.y.floor() as i64));
    if let Some((fx, fy)) = fire {
        let mut placed = 0;
        for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, -1)] {
            if placed >= 2 {
                break;
            }
            let asset = if placed == 0 { "sack" } else { "pot" };
            if dresser.put(map, asset, (fx + dx, fy + dy), (random() * 4.0).floor() * 90.0, 0.9, None)? {
                placed += 1;
            }
        }
    }
    Ok(())
}
