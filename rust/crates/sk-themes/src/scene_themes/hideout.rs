//! Обжитая пещера: природные ходы с неровной кромкой и боковыми гротами,
//! выложенные камеры (казарма и склад) за ровной кладкой, тропа утоптанного
//! песка от устья к залу и стоянке, подземное озерцо в гроте и огни по
//! маршруту. Геометрия строится на множестве клеток пола до записи карты,
//! обстановка — на готовой карте до общей расстановки.

use std::collections::{BinaryHeap, HashMap, HashSet, VecDeque};
use std::cmp::Reverse;

use serde_json::json;
use sk_core::indexmap::IndexSet;
use sk_core::{js, v8math, Point};
use sk_scene_base::asset_registry::asset_by_id;
use sk_tactical::tactical_map::{self as tm, MapResult, TacticalMap};

use super::random_for;

type Cell = (i64, i64);

const SIDES: [Cell; 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];
const AROUND: [Cell; 8] = [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)];

/// Зона казармы, выложенной досками.
pub(crate) const BARRACKS: &str = "cave-barracks";
/// Зона склада с плитами.
pub(crate) const STORE: &str = "cave-store";
/// Подземное озеро.
pub(crate) const POOL: &str = "cave-pool";
/// Утоптанная тропа и пороги камер. Общая расстановка на `path` не ставит.
pub(crate) const TRAIL: &str = "path";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RoomKind {
    Barracks,
    Store,
}

impl RoomKind {
    pub(crate) fn zone(self) -> &'static str {
        match self {
            Self::Barracks => BARRACKS,
            Self::Store => STORE,
        }
    }
}

/// Выложенная камера: внутренность прямоугольника и проём наружу.
#[derive(Clone, Debug)]
pub(crate) struct Room {
    pub kind: RoomKind,
    pub x0: i64,
    pub y0: i64,
    pub w: i64,
    pub h: i64,
    /// Клетки проёма в кладке.
    pub mouth: Vec<Cell>,
    /// Направление из камеры к проёму.
    pub out: Cell,
}

impl Room {
    fn contains(&self, (x, y): Cell) -> bool {
        x >= self.x0 && x < self.x0 + self.w && y >= self.y0 && y < self.y0 + self.h
    }

    fn cells(&self) -> impl Iterator<Item = Cell> + '_ {
        (self.y0..self.y0 + self.h).flat_map(move |y| (self.x0..self.x0 + self.w).map(move |x| (x, y)))
    }

    /// Клетка природного пола сразу за проёмом.
    pub(crate) fn outside(&self) -> Cell {
        let (x, y) = self.mouth[0];
        (x + self.out.0, y + self.out.1)
    }
}

/// План обжитой пещеры поверх вырубленного пола.
#[derive(Clone, Debug, Default)]
pub(crate) struct Hideout {
    pub rooms: Vec<Room>,
    pub pool: Vec<Cell>,
    pub trail: IndexSet<Cell>,
}

impl Hideout {
    pub(crate) fn zone_at(&self, cell: Cell) -> Option<&'static str> {
        if let Some(room) = self.rooms.iter().find(|room| room.contains(cell)) {
            return Some(room.kind.zone());
        }
        if self.pool.contains(&cell) {
            return Some(POOL);
        }
        if self.trail.contains(&cell) || self.rooms.iter().any(|room| room.mouth.contains(&cell)) {
            return Some(TRAIL);
        }
        // Берег пруда — часть грота: расстановка залов его не занимает, и
        // обход воды остаётся свободным.
        if AROUND.iter().any(|(dx, dy)| self.pool.contains(&(cell.0 + dx, cell.1 + dy))) {
            return Some(POOL);
        }
        None
    }
}

/// Сглаженный шум решётки: значение в узлах через `step` клеток.
struct Lattice {
    step: f64,
    values: HashMap<Cell, f64>,
}

impl Lattice {
    fn new(random: &mut dyn FnMut() -> f64, width: i64, height: i64, step: f64) -> Self {
        let mut values = HashMap::new();
        let nx = (width as f64 / step).ceil() as i64 + 1;
        let ny = (height as f64 / step).ceil() as i64 + 1;
        for y in 0..=ny {
            for x in 0..=nx {
                values.insert((x, y), random());
            }
        }
        Self { step, values }
    }

    fn at(&self, x: i64, y: i64) -> f64 {
        let fx = x as f64 / self.step;
        let fy = y as f64 / self.step;
        let (ix, iy) = (fx.floor() as i64, fy.floor() as i64);
        let (tx, ty) = (fx - ix as f64, fy - iy as f64);
        let get = |dx: i64, dy: i64| self.values.get(&(ix + dx, iy + dy)).copied().unwrap_or(0.5);
        let smooth = |t: f64| t * t * (3.0 - 2.0 * t);
        let (sx, sy) = (smooth(tx), smooth(ty));
        let top = get(0, 0) + (get(1, 0) - get(0, 0)) * sx;
        let bottom = get(0, 1) + (get(1, 1) - get(0, 1)) * sx;
        top + (bottom - top) * sy
    }
}

fn inside(width: i64, height: i64, (x, y): Cell) -> bool {
    x >= 1 && y >= 1 && x < width - 1 && y < height - 1
}

fn carve(floor: &mut IndexSet<Cell>, keep_out: &HashSet<Cell>, random: &mut dyn FnMut() -> f64, width: i64, height: i64, cx: f64, cy: f64, radius: f64) {
    let reach = (radius + 0.5).ceil() as i64;
    for dy in -reach..=reach {
        for dx in -reach..=reach {
            let cell = (js::round(cx) as i64 + dx, js::round(cy) as i64 + dy);
            let ragged = radius + random() * 0.7 - 0.35;
            if inside(width, height, cell) && !keep_out.contains(&cell) && v8math::hypot(dx as f64, dy as f64) <= ragged {
                floor.insert(cell);
            }
        }
    }
}

/// Клетки пола, связанные с `start` по четырём сторонам, без `skip`.
fn connected(floor: &IndexSet<Cell>, start: Cell, skip: &HashSet<Cell>) -> HashSet<Cell> {
    let mut seen = HashSet::new();
    if !floor.contains(&start) || skip.contains(&start) {
        return seen;
    }
    seen.insert(start);
    let mut queue = VecDeque::from([start]);
    while let Some((x, y)) = queue.pop_front() {
        for (dx, dy) in SIDES {
            let next = (x + dx, y + dy);
            if floor.contains(&next) && !skip.contains(&next) && seen.insert(next) {
                queue.push_back(next);
            }
        }
    }
    seen
}

fn nearest(centers: &[Cell], (x, y): Cell) -> usize {
    let mut best = 0;
    let mut distance = i64::MAX;
    for (index, center) in centers.iter().enumerate() {
        let d = (center.0 - x).abs() + (center.1 - y).abs();
        if d < distance {
            distance = d;
            best = index;
        }
    }
    best
}

/// Природная часть: боковые гроты, неровная кромка, сужения ходов. Связность
/// пола от устья сохраняется на каждом шаге.
fn roughen_outline(floor: &mut IndexSet<Cell>, keep_out: &HashSet<Cell>, pool: &HashSet<Cell>, random: &mut dyn FnMut() -> f64, width: i64, height: i64, centers: &[Cell], entrance: Cell) {
    // Гроты у залов: небольшой диск, перекрывающий край зала.
    for (index, &(cx, cy)) in centers.iter().enumerate().skip(1) {
        let angle = random() * std::f64::consts::TAU;
        let distance = 3.3 + random() * 1.0 + if index == 2 { 1.2 } else { 0.0 };
        let radius = 1.5 + random() * 0.7;
        let gx = cx as f64 + v8math::cos(angle) * distance;
        let gy = cy as f64 + v8math::sin(angle) * distance;
        // Перемычка к залу, чтобы грот не повис отдельно.
        let steps = distance.ceil() as i64;
        for step in 0..=steps {
            let t = step as f64 / steps as f64;
            let (px, py) = (cx as f64 + (gx - cx as f64) * t, cy as f64 + (gy - cy as f64) * t);
            let cell = (js::round(px) as i64, js::round(py) as i64);
            if inside(width, height, cell) && !keep_out.contains(&cell) {
                floor.insert(cell);
            }
        }
        carve(floor, keep_out, random, width, height, gx, gy, radius);
    }
    // Кромка: крупные выступы породы и ниши по шуму решётки.
    let lattice = Lattice::new(random, width, height, 3.0);
    let rock_border: Vec<Cell> = (1..height - 1)
        .flat_map(|y| (1..width - 1).map(move |x| (x, y)))
        .filter(|cell| !floor.contains(cell) && !keep_out.contains(cell) && SIDES.iter().any(|(dx, dy)| floor.contains(&(cell.0 + dx, cell.1 + dy))))
        .collect();
    for cell in rock_border {
        if lattice.at(cell.0, cell.1) > 0.66 {
            floor.insert(cell);
        }
    }
    let protected = |cell: Cell| {
        centers.iter().any(|center| (center.0 - cell.0).abs() <= 1 && (center.1 - cell.1).abs() <= 1)
            || ((cell.1 - entrance.1).abs() <= 1 && cell.0 <= entrance.0 + 2)
            || AROUND.iter().chain([(0, 0)].iter()).any(|(dx, dy)| pool.contains(&(cell.0 + dx, cell.1 + dy)))
            || keep_out.contains(&cell)
    };
    let edge: Vec<Cell> = floor
        .iter()
        .copied()
        .filter(|cell| SIDES.iter().any(|(dx, dy)| !floor.contains(&(cell.0 + dx, cell.1 + dy))))
        .collect();
    for cell in edge {
        if protected(cell) || lattice.at(cell.0, cell.1) > 0.3 || random() < 0.35 {
            continue;
        }
        // Не оставлять перешеек уже одной клетки.
        let open = SIDES.iter().filter(|(dx, dy)| floor.contains(&(cell.0 + dx, cell.1 + dy))).count();
        if open < 3 {
            continue;
        }
        floor.swap_remove(&cell);
        let reached = connected(floor, entrance, pool);
        if reached.len() != floor.len() - pool.len() {
            floor.insert(cell);
        }
    }
}

/// Грот с озерцом у нижнего обхода. Вода — только в клетках, у которых все
/// восемь соседей — пол, поэтому вокруг неё всегда остаётся берег.
fn dig_pool(floor: &mut IndexSet<Cell>, random: &mut dyn FnMut() -> f64, width: i64, height: i64, anchors: &[Cell], entrance: Cell) -> Vec<Cell> {
    let mut best: Option<(i64, (f64, f64))> = None;
    for &(ax, ay) in anchors {
        for step in 0..8 {
            let angle = step as f64 * std::f64::consts::FRAC_PI_4;
            let (gx, gy) = (ax as f64 + v8math::cos(angle) * 3.6, ay as f64 + v8math::sin(angle) * 3.6);
            let center = (js::round(gx) as i64, js::round(gy) as i64);
            if center.0 < 4 || center.1 < 4 || center.0 > width - 5 || center.1 > height - 5 {
                continue;
            }
            if (center.1 - entrance.1).abs() <= 2 && center.0 <= 6 {
                continue;
            }
            let rock = (-3..=3)
                .flat_map(|dy| (-3..=3).map(move |dx| (center.0 + dx, center.1 + dy)))
                .filter(|cell| !floor.contains(cell) && v8math::hypot((cell.0 - center.0) as f64, (cell.1 - center.1) as f64) <= 3.0)
                .count() as i64;
            let score = rock * 4 + (random() * 3.0) as i64;
            if best.is_none_or(|(value, _)| score > value) {
                best = Some((score, (gx, gy)));
            }
        }
    }
    let Some((_, (gx, gy))) = best else { return Vec::new() };
    let before = floor.clone();
    let steps = 4;
    if let Some(&(ax, ay)) = anchors.iter().min_by_key(|(ax, ay)| ((*ax as f64 - gx).abs() + (*ay as f64 - gy).abs()) as i64) {
        for step in 0..=steps {
            let t = step as f64 / steps as f64;
            let cell = (js::round(ax as f64 + (gx - ax as f64) * t) as i64, js::round(ay as f64 + (gy - ay as f64) * t) as i64);
            if inside(width, height, cell) {
                floor.insert(cell);
            }
        }
    }
    carve(floor, &HashSet::new(), random, width, height, gx, gy, 3.1);
    let center = (js::round(gx) as i64, js::round(gy) as i64);
    let pool: Vec<Cell> = floor
        .iter()
        .copied()
        .filter(|cell| v8math::hypot((cell.0 - center.0) as f64, (cell.1 - center.1) as f64) <= 2.05 + random() * 0.35)
        .filter(|cell| AROUND.iter().all(|(dx, dy)| floor.contains(&(cell.0 + dx, cell.1 + dy))))
        .collect();
    let water: HashSet<Cell> = pool.iter().copied().collect();
    let dry = floor.len() - water.len();
    if pool.len() < 3 || connected(floor, entrance, &water).len() != dry {
        *floor = before;
        return Vec::new();
    }
    pool
}

/// Прямоугольная камера в толще породы: кладка в клетку вокруг, проём в две
/// клетки к природному полу.
fn find_room(
    floor: &IndexSet<Cell>,
    taken: &HashSet<Cell>,
    pool: &HashSet<Cell>,
    width: i64,
    height: i64,
    sizes: &[(i64, i64)],
    score_of: &dyn Fn(Cell) -> Option<i64>,
    random: &mut dyn FnMut() -> f64,
    kind: RoomKind,
) -> Option<Room> {
    for &(long, short) in sizes {
        let mut best: Option<(i64, Room)> = None;
        for (w, h) in [(long, short), (short, long)] {
            for y0 in 1..height - h {
                for x0 in 1..width - w {
                    if x0 + w > width - 1 || y0 + h > height - 1 {
                        continue;
                    }
                    let ring_ok = (y0 - 1..=y0 + h).all(|y| (x0 - 1..=x0 + w).all(|x| !floor.contains(&(x, y)) && !taken.contains(&(x, y))));
                    if !ring_ok {
                        continue;
                    }
                    // Проём на любой стороне: две соседние клетки кладки, за
                    // каждой из них — природный пол.
                    for (ox, oy) in SIDES {
                        let along: Vec<Cell> = if ox != 0 {
                            let x = if ox > 0 { x0 + w } else { x0 - 1 };
                            (y0..y0 + h).map(|y| (x, y)).collect()
                        } else {
                            let y = if oy > 0 { y0 + h } else { y0 - 1 };
                            (x0..x0 + w).map(|x| (x, y)).collect()
                        };
                        for pair in along.windows(2) {
                            let beyond = |(x, y): Cell| (x + ox, y + oy);
                            let usable = pair.iter().all(|cell| {
                                let out = beyond(*cell);
                                floor.contains(&out) && !pool.contains(&out) && !taken.contains(&out)
                            });
                            if !usable {
                                continue;
                            }
                            let Some(score) = score_of(beyond(pair[0])) else { continue };
                            // Проём не в углу: стена с обеих сторон.
                            let centered = {
                                let first = along.first().copied();
                                let last = along.last().copied();
                                (Some(pair[0]) != first) as i64 + (Some(pair[1]) != last) as i64
                            };
                            let score = score * 10 + centered * 4 + (random() * 4.0) as i64;
                            if best.as_ref().is_none_or(|(value, _)| score > *value) {
                                best = Some((score, Room { kind, x0, y0, w, h, mouth: pair.to_vec(), out: (ox, oy) }));
                            }
                        }
                    }
                }
            }
        }
        if let Some((_, room)) = best {
            return Some(room);
        }
    }
    None
}

/// Самая дешёвая дорога по полу: середина хода дешевле кромки, чуть шума —
/// чтобы тропа не шла по линейке.
fn trail_between(floor: &IndexSet<Cell>, blocked: &HashSet<Cell>, from: Cell, to: Cell, depth: &HashMap<Cell, i64>, random: &mut dyn FnMut() -> f64) -> Vec<Cell> {
    let noise: HashMap<Cell, i64> = floor.iter().map(|cell| (*cell, (random() * 3.0) as i64)).collect();
    let cost = |cell: Cell| 10 + 24 / (1 + depth.get(&cell).copied().unwrap_or(0)) + noise.get(&cell).copied().unwrap_or(0);
    let mut best: HashMap<Cell, i64> = HashMap::from([(from, 0)]);
    let mut previous: HashMap<Cell, Cell> = HashMap::new();
    let mut heap = BinaryHeap::from([Reverse((0, from))]);
    while let Some(Reverse((spent, cell))) = heap.pop() {
        if cell == to {
            break;
        }
        if best.get(&cell).is_some_and(|known| spent > *known) {
            continue;
        }
        for (dx, dy) in SIDES {
            let next = (cell.0 + dx, cell.1 + dy);
            if !floor.contains(&next) || blocked.contains(&next) {
                continue;
            }
            let total = spent + cost(next);
            if best.get(&next).is_none_or(|known| total < *known) {
                best.insert(next, total);
                previous.insert(next, cell);
                heap.push(Reverse((total, next)));
            }
        }
    }
    if !best.contains_key(&to) {
        return Vec::new();
    }
    let mut path = vec![to];
    let mut cell = to;
    while let Some(&back) = previous.get(&cell) {
        path.push(back);
        cell = back;
    }
    path.reverse();
    path
}

/// Тропа без длинных прямых и угловатых колен: опорные точки через четыре
/// клетки соединяются лесенкой, где шаги по двум осям чередуются, — так
/// косой ход читается ровной диагональю. Где лесенка задела бы породу, воду
/// или камеру, остаётся прежний участок пути.
fn smooth_route(route: &[Cell], floor: &IndexSet<Cell>, blocked: &HashSet<Cell>) -> Vec<Cell> {
    if route.len() < 3 {
        return route.to_vec();
    }
    let mut marks: Vec<usize> = (0..route.len()).step_by(4).collect();
    if marks.last() != Some(&(route.len() - 1)) {
        marks.push(route.len() - 1);
    }
    let mut out = vec![route[0]];
    for pair in marks.windows(2) {
        let (from, to) = (route[pair[0]], route[pair[1]]);
        let (dx, dy) = (to.0 - from.0, to.1 - from.1);
        let (sx, sy) = (dx.signum(), dy.signum());
        let (nx, ny) = (dx.abs(), dy.abs());
        let mut steps = Vec::new();
        let (mut done_x, mut done_y) = (0, 0);
        let mut here = from;
        while done_x < nx || done_y < ny {
            // Шаг по той оси, по которой пройдено меньше доли пути.
            let move_x = done_y >= ny || (done_x < nx && (done_x * 2 + 1) * ny <= (done_y * 2 + 1) * nx);
            if move_x {
                here.0 += sx;
                done_x += 1;
            } else {
                here.1 += sy;
                done_y += 1;
            }
            steps.push(here);
        }
        if steps.iter().all(|cell| floor.contains(cell) && !blocked.contains(cell)) {
            out.extend(steps);
        } else {
            out.extend(route[pair[0] + 1..=pair[1]].iter().copied());
        }
    }
    out
}

/// Обжитая пещера поверх вырубленного пола. `centers` — залы по порядку
/// зон (устье, штрек, зал, тупик), `anchors` — узлы нижнего обхода.
pub(crate) fn shape_hideout(floor: &mut IndexSet<Cell>, width: i64, height: i64, centers: &[Cell], anchors: &[Cell], entrance: Cell, seed: &str) -> Hideout {
    let mut random = random_for(&format!("cave-hideout:{seed}"));
    let pool = dig_pool(floor, &mut random, width, height, anchors, entrance);
    let water: HashSet<Cell> = pool.iter().copied().collect();

    // Камеры выкладываются у зала и тупика, подальше от устья.
    let mut rooms: Vec<Room> = Vec::new();
    let mut taken: HashSet<Cell> = HashSet::new();
    let hall = centers.get(2).copied().unwrap_or(centers[centers.len() - 1]);
    for (kind, sizes) in [(RoomKind::Barracks, &[(6, 4), (5, 4), (5, 3), (4, 3)][..]), (RoomKind::Store, &[(4, 4), (4, 3), (3, 3)][..])] {
        let first = rooms.first().map(Room::outside);
        let score_of = |cell: Cell| -> Option<i64> {
            let zone = nearest(centers, cell);
            if zone == 0 {
                return None;
            }
            let near_hall = 12 - ((cell.0 - hall.0).abs() + (cell.1 - hall.1).abs()).min(12);
            let near_first = first.map_or(0, |(fx, fy)| 8 - ((cell.0 - fx).abs() + (cell.1 - fy).abs()).min(8));
            Some(zone as i64 * 3 + near_hall + near_first)
        };
        if let Some(room) = find_room(floor, &taken, &water, width, height, sizes, &score_of, &mut random, kind) {
            for y in room.y0 - 2..=room.y0 + room.h + 1 {
                for x in room.x0 - 2..=room.x0 + room.w + 1 {
                    taken.insert((x, y));
                }
            }
            for cell in room.cells().chain(room.mouth.iter().copied()) {
                floor.insert(cell);
            }
            rooms.push(room);
        }
    }
    let mut keep_out: HashSet<Cell> = HashSet::new();
    for room in &rooms {
        for y in room.y0 - 1..=room.y0 + room.h {
            for x in room.x0 - 1..=room.x0 + room.w {
                if !room.mouth.contains(&(x, y)) && !room.contains((x, y)) {
                    keep_out.insert((x, y));
                }
            }
        }
        keep_out.extend(room.cells());
        keep_out.extend(room.mouth.iter().copied());
        keep_out.insert(room.outside());
    }
    roughen_outline(floor, &keep_out, &water, &mut random, width, height, centers, entrance);

    // Тропа: от устья к залу, оттуда к казарме.
    let mut depth: HashMap<Cell, i64> = HashMap::new();
    let mut queue: VecDeque<Cell> = VecDeque::new();
    for cell in floor.iter() {
        if water.contains(cell) || AROUND.iter().any(|(dx, dy)| !floor.contains(&(cell.0 + dx, cell.1 + dy))) {
            depth.insert(*cell, 0);
            queue.push_back(*cell);
        }
    }
    while let Some((x, y)) = queue.pop_front() {
        let here = depth[&(x, y)];
        for (dx, dy) in SIDES {
            let next = (x + dx, y + dy);
            if floor.contains(&next) && !depth.contains_key(&next) {
                depth.insert(next, here + 1);
                queue.push_back(next);
            }
        }
    }
    let mut blocked: HashSet<Cell> = water.clone();
    for room in &rooms {
        blocked.extend(room.cells());
        blocked.extend(room.mouth.iter().copied());
    }
    let start = (0..=entrance.0).map(|x| (x, entrance.1)).find(|cell| floor.contains(cell)).unwrap_or(entrance);
    let hall_cell = floor
        .iter()
        .copied()
        .filter(|cell| !blocked.contains(cell))
        .min_by_key(|cell| (cell.0 - hall.0).abs() + (cell.1 - hall.1).abs())
        .unwrap_or(hall);
    let mut route = trail_between(floor, &blocked, start, hall_cell, &depth, &mut random);
    if let Some(barracks) = rooms.iter().find(|room| room.kind == RoomKind::Barracks) {
        let tail = trail_between(floor, &blocked, hall_cell, barracks.outside(), &depth, &mut random);
        route.extend(tail.into_iter().skip(1));
    }
    let route = smooth_route(&route, floor, &blocked);
    let mut trail: IndexSet<Cell> = IndexSet::new();
    let phase = random() * std::f64::consts::TAU;
    for (index, cell) in route.iter().enumerate() {
        trail.insert(*cell);
        // Утоптанная полоса: в зале — две клетки, в узком ходу — одна.
        // Сторона второй клетки меняется медленно, как у настоящей тропы.
        let along = route.get(index + 1).or(route.get(index.wrapping_sub(1))).copied().unwrap_or(*cell);
        let (dx, dy) = (along.0 - cell.0, along.1 - cell.1);
        let side = if v8math::sin(index as f64 * 0.16 + phase) > 0.0 { 1 } else { -1 };
        let hall = depth.get(cell).copied().unwrap_or(0) >= 1;
        for side in [side, -side] {
            let wide = (cell.0 + dy * side, cell.1 + dx * side);
            if (hall || index % 5 < 2) && floor.contains(&wide) && !blocked.contains(&wide) && depth.get(&wide).copied().unwrap_or(0) > 0 {
                trail.insert(wide);
                break;
            }
        }
    }
    Hideout { rooms, pool, trail }
}

// --- обстановка -------------------------------------------------------------------

fn put(map: &mut TacticalMap, id: &str, asset_id: &str, cells: &[Cell], rotation: i64, scale: f64) -> MapResult<bool> {
    let Some(asset) = asset_by_id(asset_id) else { return Ok(false) };
    // Клетку с чужим следом (костёр, бочка) не делить: следы предметов не пересекаются.
    let solid = asset.base_footprint.w > 0.0;
    let blocking: HashSet<Cell> = map
        .props
        .iter()
        .filter(|prop| prop.mount.is_none() && (prop.blocks_move || solid))
        .flat_map(|prop| prop.footprint.iter().map(|point| (point.x, point.y)))
        .collect();
    if cells.iter().any(|&(x, y)| !tm::cell_passable(map, x, y) || blocking.contains(&(x, y))) {
        return Ok(false);
    }
    let (min_x, max_x) = (cells.iter().map(|c| c.0).min().unwrap_or(0), cells.iter().map(|c| c.0).max().unwrap_or(0));
    let (min_y, max_y) = (cells.iter().map(|c| c.1).min().unwrap_or(0), cells.iter().map(|c| c.1).max().unwrap_or(0));
    let footprint: Vec<Point> = if asset.base_footprint.w > 0.0 { cells.iter().map(|&(x, y)| Point::new(x, y)).collect() } else { Vec::new() };
    tm::add_prop(map, &json!({
        "id": id, "assetId": asset_id,
        "x": js::num((min_x + max_x + 1) as f64 / 2.0), "y": js::num((min_y + max_y + 1) as f64 / 2.0),
        "rotation": rotation, "scale": js::num(scale), "footprint": footprint,
        "blocksMove": asset.blocks_move, "blocksSight": asset.blocks_sight, "cover": asset.cover,
        "destructible": asset.destructible, "hp": js::num(asset.hp), "interactive": asset.interactive,
    }))?;
    Ok(true)
}

/// Наклейка без клетки (шкура, циновка, следы).
fn decal(map: &mut TacticalMap, id: &str, asset_id: &str, x: f64, y: f64, rotation: i64, scale: f64) -> MapResult<()> {
    if asset_by_id(asset_id).is_none() {
        return Ok(());
    }
    tm::add_prop(map, &json!({
        "id": id, "assetId": asset_id, "x": js::num(x), "y": js::num(y), "rotation": rotation, "scale": js::num(scale),
        "footprint": [], "zOrder": 1, "blocksMove": false, "blocksSight": false, "cover": "none", "destructible": false, "hp": 0, "interactive": false,
    }))?;
    Ok(())
}

/// Поворот предмета у стены: лицом от стены `(dx, dy)`.
fn facing((dx, dy): Cell) -> i64 {
    match (dx, dy) {
        (0, -1) => 0,
        (1, 0) => 90,
        (0, 1) => 180,
        _ => 270,
    }
}

/// Прямоугольник зоны: `(x0, y0, w, h)`.
fn zone_rect(map: &TacticalMap, zone: &str) -> Option<(i64, i64, i64, i64)> {
    let cells: Vec<Cell> = tm::cells(map).filter(|cell| cell.passable && cell.zone == zone).map(|cell| (cell.x, cell.y)).collect();
    let min_x = cells.iter().map(|c| c.0).min()?;
    let max_x = cells.iter().map(|c| c.0).max()?;
    let min_y = cells.iter().map(|c| c.1).min()?;
    let max_y = cells.iter().map(|c| c.1).max()?;
    Some((min_x, min_y, max_x - min_x + 1, max_y - min_y + 1))
}

/// Сторона проёма камеры: направление наружу и клетки проёма внутри камеры.
fn room_opening(map: &TacticalMap, (x0, y0, w, h): (i64, i64, i64, i64)) -> Option<(Cell, Vec<Cell>)> {
    for (ox, oy) in SIDES {
        let edge: Vec<Cell> = if ox != 0 {
            let x = if ox > 0 { x0 + w - 1 } else { x0 };
            (y0..y0 + h).map(|y| (x, y)).collect()
        } else {
            let y = if oy > 0 { y0 + h - 1 } else { y0 };
            (x0..x0 + w).map(|x| (x, y)).collect()
        };
        let open: Vec<Cell> = edge
            .into_iter()
            .filter(|(x, y)| tm::cell_at(map, x + ox, y + oy).is_some_and(|cell| cell.passable && cell.zone == TRAIL))
            .collect();
        if !open.is_empty() {
            return Some(((ox, oy), open));
        }
    }
    None
}

/// Казарма: ряд коек у дальней стены, сундучки, шкура и факел.
fn furnish_barracks(map: &mut TacticalMap, rect: (i64, i64, i64, i64)) -> MapResult<()> {
    let Some(((ox, oy), opening)) = room_opening(map, rect) else { return Ok(()) };
    let (x0, y0, w, h) = rect;
    // Локальные оси: `u` вдоль стены с проёмом, `v` вглубь камеры от проёма.
    let (span, deep) = if ox != 0 { (h, w) } else { (w, h) };
    let at = |u: i64, v: i64| -> Cell {
        match (ox, oy) {
            (1, _) => (x0 + w - 1 - v, y0 + u),
            (-1, _) => (x0 + v, y0 + u),
            (_, 1) => (x0 + u, y0 + h - 1 - v),
            _ => (x0 + u, y0 + v),
        }
    };
    let gaps: HashSet<i64> = opening.iter().map(|&(x, y)| if ox != 0 { y - y0 } else { x - x0 }).collect();
    let back = deep - 1;
    let bed_rotation = facing((ox, oy));
    let mut beds = 0;
    let mut u = 0;
    while u < span {
        let cells = [at(u, back), at(u, back - 1)];
        if put(map, &format!("hideout-bed-{beds}"), "barracks_bed", &cells, bed_rotation, 1.0)? {
            beds += 1;
            if back - 2 >= 1 && !gaps.contains(&u) && put(map, &format!("hideout-locker-{beds}"), "footlocker", &[at(u, back - 2)], bed_rotation, 0.9)? {}
        }
        u += 2;
    }
    // Факел на боковой стене у проёма и шкура на свободном полу.
    let side_wall = if gaps.contains(&0) { span - 1 } else { 0 };
    let torch = at(side_wall, 0.max(back - 3));
    let wall_dir = match (ox, oy) {
        (1, _) | (-1, _) => (0, if side_wall == 0 { -1 } else { 1 }),
        _ => (if side_wall == 0 { -1 } else { 1 }, 0),
    };
    let (tx, ty) = torch;
    let _ = put(map, "hideout-barracks-torch", "torch_wall", &[(tx, ty)], facing(wall_dir), 1.0)?;
    let (rx, ry) = at(span / 2, 0);
    decal(map, "hideout-barracks-pelt", "wolf_pelt", rx as f64 + 0.5, ry as f64 + 0.5, bed_rotation, 1.0)?;
    Ok(())
}

/// Склад: ящики, бочки и мешки вдоль стен, проход от проёма свободен.
fn furnish_store(map: &mut TacticalMap, rect: (i64, i64, i64, i64)) -> MapResult<()> {
    let Some(((ox, oy), opening)) = room_opening(map, rect) else { return Ok(()) };
    let (x0, y0, w, h) = rect;
    let gaps: HashSet<Cell> = opening.iter().copied().collect();
    // Проход от проёма упирается в стеллажи у дальней стены.
    let depth = if ox != 0 { w } else { h };
    let lane: HashSet<Cell> = opening
        .iter()
        .flat_map(|&(x, y)| (0..depth - 1).map(move |step| (x - ox * step, y - oy * step)))
        .collect();
    let mut wall_cells: Vec<Cell> = Vec::new();
    for y in y0..y0 + h {
        for x in x0..x0 + w {
            let rim = x == x0 || y == y0 || x == x0 + w - 1 || y == y0 + h - 1;
            if rim && !gaps.contains(&(x, y)) && !lane.contains(&(x, y)) {
                wall_cells.push((x, y));
            }
        }
    }
    // Стеллажи вдоль дальней от проёма стены, остальное — ящики и бочки.
    let far_wall = |&(x, y): &Cell| if ox != 0 { x == if ox > 0 { x0 } else { x0 + w - 1 } } else { y == if oy > 0 { y0 } else { y0 + h - 1 } };
    let mut shelves: Vec<Cell> = wall_cells.iter().copied().filter(far_wall).collect();
    shelves.sort();
    let mut shelved: HashSet<Cell> = HashSet::new();
    for (index, pair) in shelves.chunks(2).enumerate() {
        if pair.len() == 2 && (pair[0].0 - pair[1].0).abs() + (pair[0].1 - pair[1].1).abs() == 1 && put(map, &format!("hideout-shelf-{index}"), "shelf_wall", pair, facing((-ox, -oy)), 1.0)? {
            shelved.extend(pair.iter().copied());
        }
    }
    wall_cells.retain(|cell| !shelved.contains(cell));
    // Дальние от проёма клетки первыми.
    wall_cells.sort_by_key(|&(x, y)| -((x - opening[0].0).abs() + (y - opening[0].1).abs()));
    let stock = ["crate", "barrel", "crate", "barrel", "sack", "crate", "barrel", "sack"];
    let mut placed = 0;
    for (index, cell) in wall_cells.iter().enumerate() {
        if placed >= stock.len() || index % 4 == 3 {
            continue;
        }
        let asset = stock[placed];
        if put(map, &format!("hideout-store-{placed}"), asset, &[*cell], 90 * (index as i64 % 4), 0.9 + (index % 3) as f64 * 0.08)? {
            placed += 1;
        }
    }
    // Свет у проёма склада.
    if let Some(&(x, y)) = opening.first() {
        let along = if ox != 0 { (0, 1) } else { (1, 0) };
        let candidates = [(x - along.0, y - along.1), (x + along.0 * opening.len() as i64, y + along.1 * opening.len() as i64)];
        for (cx, cy) in candidates {
            if tm::cell_at(map, cx, cy).is_some_and(|cell| cell.passable && cell.zone == STORE) {
                let _ = put(map, "hideout-store-torch", "torch_wall", &[(cx, cy)], facing((ox, oy)), 1.0)?;
                break;
            }
        }
    }
    Ok(())
}

/// Стоянка у входа в казарму: костёр, лежанки вокруг. Клетка — природный
/// пол рядом с тропой, но не на ней.
fn furnish_camp(map: &mut TacticalMap) -> MapResult<()> {
    let Some(rect) = zone_rect(map, BARRACKS) else { return Ok(()) };
    let Some(((ox, oy), opening)) = room_opening(map, rect) else { return Ok(()) };
    let (mx, my) = opening[0];
    let door = (mx + ox * 2, my + oy * 2);
    let blocking: HashSet<Cell> = map.props.iter().filter(|prop| prop.blocks_move).flat_map(|prop| prop.footprint.iter().map(|point| (point.x, point.y))).collect();
    let natural = |map: &TacticalMap, (x, y): Cell| {
        tm::cell_at(map, x, y).is_some_and(|cell| cell.passable && cell.surface != "water" && !matches!(cell.zone, TRAIL | BARRACKS | STORE | POOL) && cell.elevation == 0)
    };
    let mut best: Option<(i64, Cell)> = None;
    for y in door.1 - 5..=door.1 + 5 {
        for x in door.0 - 5..=door.0 + 5 {
            let cell = (x, y);
            if !natural(map, cell) || blocking.contains(&cell) {
                continue;
            }
            let roomy = AROUND.iter().filter(|(dx, dy)| natural(map, (x + dx, y + dy))).count() as i64;
            if roomy < 7 {
                continue;
            }
            let distance = (x - door.0).abs() + (y - door.1).abs();
            let score = roomy * 3 - (distance - 3).abs() * 4;
            if best.is_none_or(|(value, _)| score > value) {
                best = Some((score, cell));
            }
        }
    }
    let Some((_, (cx, cy))) = best else { return Ok(()) };
    put(map, "hideout-campfire", "campfire", &[(cx, cy)], 0, 1.05)?;
    for (index, (dx, dy)) in [(-1, 1), (1, -1), (1, 1)].into_iter().enumerate() {
        let (x, y) = (cx + dx, cy + dy);
        if natural(map, (x, y)) && !blocking.contains(&(x, y)) {
            decal(map, &format!("hideout-bedroll-{index}"), "bedroll_cluster", x as f64 + 0.5, y as f64 + 0.5, 90 * index as i64, 0.9)?;
        }
    }
    Ok(())
}

/// Факелы вдоль тропы: тёплые пятна света ведут от устья к стоянке.
fn light_trail(map: &mut TacticalMap) -> MapResult<()> {
    let Some(start) = map.spawn_points.iter().find(|point| point.role == "party").map(|point| (point.x, point.y)) else { return Ok(()) };
    let on_trail = |map: &TacticalMap, (x, y): Cell| tm::cell_at(map, x, y).is_some_and(|cell| cell.passable && cell.zone == TRAIL);
    let mut distance: HashMap<Cell, i64> = HashMap::new();
    let mut queue: VecDeque<Cell> = VecDeque::new();
    let first = (0..map.width).map(|x| (x, start.1)).find(|cell| on_trail(map, *cell));
    let Some(first) = first else { return Ok(()) };
    distance.insert(first, 0);
    queue.push_back(first);
    while let Some((x, y)) = queue.pop_front() {
        let here = distance[&(x, y)];
        for (dx, dy) in SIDES {
            let next = (x + dx, y + dy);
            if on_trail(map, next) && !distance.contains_key(&next) {
                distance.insert(next, here + 1);
                queue.push_back(next);
            }
        }
    }
    let far = distance.values().copied().max().unwrap_or(0);
    let mut lit: Vec<Cell> = Vec::new();
    let mut ordered: Vec<(Cell, i64)> = distance.into_iter().collect();
    ordered.sort_by_key(|&((x, y), d)| (d, y, x));
    let mut index = 0;
    // Огонь через каждые пять клеток пути: в образце огни идут цепочкой.
    for target in (4..far).step_by(5) {
        if target + 3 > far {
            break;
        }
        // Ближайшая к отметке клетка у стены: факел на природной кромке рядом с тропой.
        for &((x, y), d) in &ordered {
            if d < target || lit.iter().any(|cell| (cell.0 - x).abs() + (cell.1 - y).abs() < 4) {
                continue;
            }
            let spot = AROUND.iter().map(|(dx, dy)| (x + dx, y + dy)).find(|&(sx, sy)| {
                tm::cell_at(map, sx, sy).is_some_and(|cell| cell.passable && cell.surface != "water" && cell.zone.starts_with("zone-"))
                    && SIDES.iter().any(|(wx, wy)| !tm::cell_passable(map, sx + wx, sy + wy))
            });
            let Some((sx, sy)) = spot else { continue };
            let wall = SIDES.iter().copied().find(|(wx, wy)| !tm::cell_passable(map, sx + wx, sy + wy)).unwrap_or((0, -1));
            if put(map, &format!("hideout-trail-torch-{index}"), "torch_wall", &[(sx, sy)], facing(wall), 1.0)? {
                lit.push((sx, sy));
                index += 1;
                break;
            }
        }
    }
    Ok(())
}

/// Обстановка обжитой пещеры. Возвращает, поставлена ли стоянка с костром.
/// Гигантские грибы растут у воды, а не по всей пещере: дальние уходят,
/// у озерца встаёт рощица — один-два гриба и россыпь мелких рядом. Берег
/// вокруг воды (зона озера) остаётся свободным для обхода.
pub(crate) fn gather_fungi_by_water(map: &mut TacticalMap, seed: &str) -> MapResult<()> {
    let water: Vec<Cell> = tm::cells(map).filter(|cell| cell.zone == POOL && cell.surface == "water").map(|cell| (cell.x, cell.y)).collect();
    if water.is_empty() {
        return Ok(());
    }
    let from_water = |(x, y): Cell| water.iter().map(|&(wx, wy)| (wx - x).abs().max((wy - y).abs())).min().unwrap_or(i64::MAX);
    let spot = |prop: &tm::TacticalProp| (prop.x.floor() as i64, prop.y.floor() as i64);
    map.props.retain(|prop| prop.asset_id != "giant_fungus" || from_water(spot(prop)) <= 3);
    let have = map.props.iter().filter(|prop| prop.asset_id == "giant_fungus").count();
    let mut random = random_for(&format!("cave-fungi:{seed}"));
    let ground = |map: &TacticalMap, (x, y): Cell| {
        tm::cell_at(map, x, y).is_some_and(|cell| cell.passable && cell.surface != "water" && cell.elevation == 0 && !matches!(cell.zone, TRAIL | BARRACKS | STORE | POOL))
    };
    let mut spots: Vec<Cell> = tm::cells(map).map(|cell| (cell.x, cell.y)).filter(|&cell| (2..=3).contains(&from_water(cell)) && ground(map, cell)).collect();
    spots.sort();
    let order: Vec<usize> = {
        let mut keyed: Vec<(i64, usize)> = spots.iter().enumerate().map(|(index, _)| ((random() * 1000.0) as i64, index)).collect();
        keyed.sort();
        keyed.into_iter().map(|(_, index)| index).collect()
    };
    let mut placed = have;
    let mut grove: Vec<Cell> = Vec::new();
    for index in order {
        if placed >= 2 {
            break;
        }
        let (x, y) = spots[index];
        let cells = [(x, y), (x + 1, y), (x, y + 1), (x + 1, y + 1)];
        if !cells.iter().all(|&cell| ground(map, cell) && from_water(cell) >= 2) {
            continue;
        }
        if grove.iter().any(|&(gx, gy)| (gx - x).abs() > 4 || (gy - y).abs() > 4) {
            continue;
        }
        let scale = 0.8 + random() * 0.4;
        if put(map, &format!("cave-fungus-{x}-{y}"), "giant_fungus", &cells, ((random() * 4.0) as i64) * 90, scale)? {
            placed += 1;
            grove.push((x, y));
        }
    }
    // Мелкие грибы у подножия больших.
    for (index, &(x, y)) in grove.iter().enumerate() {
        for (dx, dy) in [(-1, 0), (2, 1)] {
            let cell = (x + dx, y + dy);
            // Мелкие грибы не сбиваются в кучку с соседними.
            let crowded = map.props.iter().any(|prop| spot(prop) == cell || prop.asset_id == "mushroom_cluster" && (spot(prop).0 - cell.0).abs() <= 1 && (spot(prop).1 - cell.1).abs() <= 1);
            if ground(map, cell) && !crowded {
                decal(map, &format!("cave-mushrooms-{index}-{dx}"), "mushroom_cluster", cell.0 as f64 + 0.5, cell.1 as f64 + 0.5, ((random() * 4.0) as i64) * 90, 0.8 + random() * 0.4)?;
            }
        }
    }
    Ok(())
}

pub(crate) fn furnish_hideout(map: &mut TacticalMap) -> MapResult<bool> {
    if let Some(rect) = zone_rect(map, BARRACKS) {
        furnish_barracks(map, rect)?;
    }
    if let Some(rect) = zone_rect(map, STORE) {
        furnish_store(map, rect)?;
    }
    let before = map.props.len();
    furnish_camp(map)?;
    let camp = map.props.len() > before;
    light_trail(map)?;
    Ok(camp)
}

// --- залы: запасы у стен, вагонетка, сталагмиты группами, огни --------------------

/// Клетки природного пола у породы и сторона, где порода.
fn rock_rim(map: &TacticalMap, zones: &[&str]) -> Vec<(Cell, Cell)> {
    let mut rim = Vec::new();
    for cell in tm::cells(map) {
        if !cell.passable || cell.surface == "water" || cell.elevation != 0 || !zones.contains(&cell.zone) {
            continue;
        }
        for (dx, dy) in SIDES {
            if !tm::cell_passable(map, cell.x + dx, cell.y + dy) && tm::cell_at(map, cell.x + dx, cell.y + dy).is_none_or(|near| near.surface != "water") {
                rim.push(((cell.x, cell.y), (dx, dy)));
                break;
            }
        }
    }
    rim
}

/// Обжитые залы: штабеля ящиков, бочки и мешки с верёвками у стен, вагонетка
/// на коротком рельсе, сталагмиты и осыпь группами у стен, жаровня у развилки
/// тропы; в казарме — стойка с оружием и стол, на складе — стеллажи.
pub(crate) fn dress_hideout_halls(map: &mut TacticalMap, seed: &str) -> MapResult<()> {
    use super::dress::{facing, Dresser};
    let mut random = random_for(&format!("cave-halls:{seed}"));
    let mut dresser = Dresser::outdoors(map, "cave");
    // Тропа с обочиной, вода с берегом и вход отряда остаются свободными.
    let trail: Vec<Cell> = tm::cells(map).filter(|cell| cell.zone == TRAIL).map(|cell| (cell.x, cell.y)).collect();
    let keep: Vec<Cell> = tm::cells(map)
        .filter(|cell| cell.zone == POOL || trail.iter().any(|&(tx, ty)| (tx - cell.x).abs().max((ty - cell.y).abs()) <= 1))
        .map(|cell| (cell.x, cell.y))
        .collect();
    dresser.reserve(keep);
    let natural: Vec<String> = map.zones.iter().filter(|zone| zone.id.starts_with("zone-")).map(|zone| zone.id.clone()).collect();
    let deep: Vec<&str> = natural.iter().skip(1).map(String::as_str).collect();
    let all: Vec<&str> = natural.iter().map(String::as_str).collect();
    let rim = rock_rim(map, &deep);
    let order: Vec<usize> = super::shuffled(&(0..rim.len()).collect::<Vec<_>>(), &mut random);

    // Запасы контрабандистов у стен: три-четыре вещи вдоль породы.
    let stocks: [&[&str]; 3] = [&["crate", "crate", "barrel", "sack"], &["barrel", "barrel", "crate", "sack"], &["sack", "crate", "sack", "barrel"]];
    let mut groups: Vec<Cell> = Vec::new();
    for &index in &order {
        if groups.len() >= 3 {
            break;
        }
        let ((x, y), side) = rim[index];
        if groups.iter().any(|&(gx, gy)| (gx - x).abs() + (gy - y).abs() < 7) {
            continue;
        }
        let along = (side.1, side.0);
        let line: Vec<Cell> = (0..4).map(|step| (x + along.0 * step, y + along.1 * step)).collect();
        let hugging = line.iter().filter(|&&(lx, ly)| !tm::cell_passable(map, lx + side.0, ly + side.1)).count();
        if hugging < 3 {
            continue;
        }
        let stock = stocks[groups.len() % stocks.len()];
        let mut placed = 0;
        for (cell, asset) in line.iter().zip(stock.iter()) {
            if !tm::cell_passable(map, cell.0 + side.0, cell.1 + side.1) && dresser.put(map, asset, *cell, facing(side), 0.9 + random() * 0.15, None)? {
                placed += 1;
            }
        }
        if placed >= 2 {
            let front = (line[1].0 - side.0, line[1].1 - side.1);
            dresser.scatter(map, "rope_coils", front, (0.5, 0.5), (random() * 4.0).floor() * 90.0, 0.9)?;
            groups.push((x, y));
        }
    }

    // Вагонетка на коротком рельсе вдоль стены: рельс на пять, четыре или три клетки.
    'cart: for length in [5_i64, 4, 3] {
    for &index in &order {
        let ((x, y), side) = rim[index];
        let along = (side.1, side.0);
        let line: Vec<Cell> = (0..length).map(|step| (x + along.0 * step, y + along.1 * step)).collect();
        let taken = Dresser::taken(map);
        if groups.iter().any(|&(gx, gy)| line.iter().any(|&(lx, ly)| (gx - lx).abs() + (gy - ly).abs() < 4))
            || !line.iter().all(|&cell| dresser.open(map, &taken, cell) && tm::cell_at(map, cell.0, cell.1).is_some_and(|own| all.contains(&own.zone) && own.elevation == 0))
            || (line.iter().filter(|&&(lx, ly)| !tm::cell_passable(map, lx + side.0, ly + side.1)).count() as i64) < length - 1
        {
            continue;
        }
        let rotation = if along.0 != 0 { 0.0 } else { 90.0 };
        let middle = (length / 2) as usize;
        if !dresser.put(map, "mine_cart", line[middle], rotation, 1.0, None)? {
            continue;
        }
        for (step, &cell) in line.iter().enumerate() {
            if step != middle {
                dresser.scatter(map, "mine_rail", cell, (0.5, 0.5), rotation, 1.0)?;
            }
        }
        let end = line[line.len() - 1];
        let end = (end.0 + along.0, end.1 + along.1);
        dresser.put(map, "timber_shoring", if along.0 + along.1 > 0 { end } else { (end.0 + along.0, end.1 + along.1) }, rotation, 1.0, None)?;
        break 'cart;
    }
    }

    // Сталагмиты и осыпь группами у стен.
    let mut clumps: Vec<Cell> = Vec::new();
    for &index in order.iter().rev() {
        if clumps.len() >= 3 {
            break;
        }
        let ((x, y), side) = rim[index];
        if clumps.iter().chain(groups.iter()).any(|&(gx, gy)| (gx - x).abs() + (gy - y).abs() < 6) {
            continue;
        }
        let along = (side.1, side.0);
        if dresser.put(map, "stalagmite", (x, y), (random() * 4.0).floor() * 90.0, 0.8 + random() * 0.4, None)? {
            let next = (x + along.0, y + along.1);
            if !tm::cell_passable(map, next.0 + side.0, next.1 + side.1) {
                dresser.put(map, "stalagmite", next, (random() * 4.0).floor() * 90.0, 0.6 + random() * 0.3, None)?;
            }
            dresser.scatter(map, "scree", (x - along.0, y - along.1), (0.5, 0.5), (random() * 8.0).floor() * 45.0, 1.0)?;
            dresser.scatter(map, "rock_small", (x - side.0, y - side.1), (0.4, 0.6), 0.0, 0.9)?;
            clumps.push((x, y));
        }
    }

    // Жаровня у развилки: в зале, где тропа поворачивает к казарме.
    let hall = map.zones.iter().find(|zone| zone.label == "Зал").map(|zone| zone.id.clone());
    if let Some(hall) = hall {
        let mut beside: Vec<Cell> = tm::cells(map)
            .filter(|cell| cell.passable && cell.zone == hall && cell.elevation == 0)
            .map(|cell| (cell.x, cell.y))
            .filter(|&(x, y)| trail.iter().any(|&(tx, ty)| (tx - x).abs().max((ty - y).abs()) == 2))
            .collect();
        beside.sort();
        let free = Dresser::outdoors(map, "cave-fork");
        let taken = Dresser::taken(map);
        for &cell in &beside {
            if free.open(map, &taken, cell) && dresser.put(map, "brazier", cell, 0.0, 1.0, None)? {
                break;
            }
        }
    }

    // Залы без огня: факел или фонарь на породе, мрак между огнями остаётся.
    let lights = ["torch_wall", "lantern_wall", "brazier", "campfire"];
    for (index, zone) in all.iter().enumerate() {
        let lit = map.props.iter().any(|prop| {
            lights.contains(&prop.asset_id.as_str()) && tm::cell_at(map, prop.x.floor() as i64, prop.y.floor() as i64).is_some_and(|cell| cell.zone == *zone)
        });
        if lit {
            continue;
        }
        let mut edge = rock_rim(map, &[zone]);
        if edge.is_empty() {
            continue;
        }
        let (sx, sy) = (edge.iter().map(|e| e.0 .0).sum::<i64>() / edge.len() as i64, edge.iter().map(|e| e.0 .1).sum::<i64>() / edge.len() as i64);
        edge.sort_by_key(|&((x, y), _)| ((x - sx).abs() + (y - sy).abs(), x, y));
        let asset = if index % 2 == 0 { "torch_wall" } else { "lantern_wall" };
        for &(cell, side) in &edge {
            if dresser.on_wall(map, asset, cell, side)? {
                break;
            }
        }
    }

    // Казарма: стойка с оружием на боковой стене, стол и табурет у входа.
    if let Some((x0, y0, w, h)) = zone_rect(map, BARRACKS) {
        let mut inner = Dresser::new(map, "cave-barracks");
        let opening = room_opening(map, (x0, y0, w, h));
        if let Some(((ox, oy), cells)) = opening {
            // Проход от проёма вглубь остаётся свободным.
            let lane: Vec<Cell> = cells.iter().flat_map(|&(x, y)| (0..w.max(h)).map(move |step| (x - ox * step, y - oy * step))).collect();
            inner.reserve(lane);
            let room: Vec<Cell> = tm::cells(map).filter(|cell| cell.passable && cell.zone == BARRACKS).map(|cell| (cell.x, cell.y)).collect();
            let view: &TacticalMap = map;
            let side_walls: Vec<(Cell, Cell)> = room
                .iter()
                .flat_map(|&(x, y)| [(oy, ox), (-oy, -ox)].into_iter().filter(move |&(dx, dy)| tm::cell_at(view, x + dx, y + dy).is_none_or(|near| near.zone != BARRACKS)).map(move |side| ((x, y), side)))
                .collect();
            let mut racked = false;
            for &((x, y), side) in &side_walls {
                let rotation = facing(side);
                if !racked && inner.put(map, "weapon_rack_wall", (x, y), rotation, 1.0, None)? {
                    racked = true;
                }
            }
            for &((x, y), side) in side_walls.iter().rev() {
                if inner.put(map, "table_small", (x - side.0, y - side.1), 0.0, 1.0, None)? {
                    inner.put(map, "stool", (x, y), facing(side), 1.0, None)?;
                    inner.scatter(map, "mug", (x - side.0, y - side.1), (0.4, 0.4), 0.0, 1.0)?;
                    break;
                }
            }
        }
    }
    Ok(())
}
