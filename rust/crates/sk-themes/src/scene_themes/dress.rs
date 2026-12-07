//! Обстановка группами по смыслу: общий помощник тематических генераторов.
//!
//! Предмет встаёт, только если его клетки свободны и проходимы, лежат в одной
//! зоне без стены между ними, не занимают порог двери или арки, не собирают
//! кучку одинаковых вещей (правило `REPEATED_CLUSTER` аудита карты) и — для
//! мешающих шагу — не отрезают ни одной клетки, досягаемой от отряда.

use std::collections::HashSet;

use serde_json::{json, Map, Value};
use sk_core::js;
use sk_scene_base::asset_registry::asset_by_id;
use sk_tactical::tactical_map::{self as tm, EdgeKind, MapResult, TacticalMap};

pub(crate) type Cell = (i64, i64);

pub(crate) const SIDES: [Cell; 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];

/// Предметы, которые и должны стоять рядом одинаковыми (как `ROW_ASSETS`
/// аудита `sk-map-core`).
const ROW_ASSETS: [&str; 19] = [
    "village_fence", "rail_fence", "prayer_bench", "crypt_niche", "crate_stack", "barrel_stack", "crate", "barrel", "bunk_bed", "grave", "chair", "stool", "bench",
    "hitching_post", "shelf_wall", "bookshelf", "sack", "pillar", "rug_red_large",
];

/// Сторона стены клетки для крепления (`mount.side`): `n` — стена с севера.
pub(crate) fn side_code((dx, dy): Cell) -> &'static str {
    match (dx, dy) {
        (0, -1) => "n",
        (1, 0) => "e",
        (0, 1) => "s",
        _ => "w",
    }
}

/// Поворот предмета, стоящего спиной к стене `(dx, dy)`: лицом в комнату.
pub(crate) fn facing((dx, dy): Cell) -> f64 {
    match (dx, dy) {
        (0, -1) => 0.0,
        (1, 0) => 90.0,
        (0, 1) => 180.0,
        _ => 270.0,
    }
}

fn prop_spots(prop: &tm::TacticalProp) -> Vec<Cell> {
    if prop.footprint.is_empty() {
        vec![(prop.x.floor() as i64, prop.y.floor() as i64)]
    } else {
        prop.footprint.iter().map(|point| (point.x, point.y)).collect()
    }
}

/// Есть ли между соседними клетками глухое ребро (стена, окно, дверь).
pub(crate) fn walled(map: &TacticalMap, a: Cell, b: Cell) -> bool {
    tm::edge_between(map, a.0, a.1, b.0, b.1).ok().flatten().is_some_and(|edge| matches!(edge.kind, EdgeKind::Wall | EdgeKind::Window | EdgeKind::Door))
}

/// Свободная от предметов зона карты: клетки, их стены и пороги.
pub(crate) struct Dresser {
    prefix: String,
    next: usize,
    party: Option<Cell>,
    /// Пороги дверей и арок: на них ничего не ставится.
    keep: HashSet<Cell>,
    /// Клетки, которые нельзя занимать ничем (тропа, проход у алтаря).
    reserved: HashSet<Cell>,
}

impl Dresser {
    pub(crate) fn new(map: &TacticalMap, prefix: &str) -> Self {
        Self::build(map, prefix, true)
    }

    /// Открытая местность: порогами считаются только двери и проломы, а
    /// граница зон (поле, тропа, берег) — нет.
    pub(crate) fn outdoors(map: &TacticalMap, prefix: &str) -> Self {
        Self::build(map, prefix, false)
    }

    fn build(map: &TacticalMap, prefix: &str, rooms: bool) -> Self {
        let mut keep = HashSet::new();
        for edge in tm::edge_list(map) {
            let (nx, ny) = tm::edge_neighbor(edge.x, edge.y, edge.dir);
            let zones_differ = tm::cell_at(map, edge.x, edge.y).map(|cell| cell.zone) != tm::cell_at(map, nx, ny).map(|cell| cell.zone);
            if edge.kind == EdgeKind::Door || (rooms && !edge.blocks_move && zones_differ) {
                let (sx, sy) = (nx - edge.x, ny - edge.y);
                for cell in [(edge.x, edge.y), (nx, ny), (edge.x - sx, edge.y - sy), (nx + sx, ny + sy)] {
                    keep.insert(cell);
                }
            }
        }
        // Проём без ребра между разными зонами (арка, широкий проход).
        for cell in tm::cells(map) {
            if !rooms || !cell.passable {
                continue;
            }
            for (dx, dy) in [(1, 0), (0, 1)] {
                let Some(next) = tm::cell_at(map, cell.x + dx, cell.y + dy) else { continue };
                if next.passable && next.zone != cell.zone && !walled(map, (cell.x, cell.y), (next.x, next.y)) {
                    keep.insert((cell.x, cell.y));
                    keep.insert((next.x, next.y));
                }
            }
        }
        let party = map.spawn_points.iter().find(|point| point.role == "party").map(|point| (point.x, point.y));
        Self { prefix: prefix.into(), next: 0, party, keep, reserved: HashSet::new() }
    }

    pub(crate) fn reserve(&mut self, cells: impl IntoIterator<Item = Cell>) {
        self.reserved.extend(cells);
    }

    pub(crate) fn is_threshold(&self, cell: Cell) -> bool {
        self.keep.contains(&cell)
    }

    pub(crate) fn party(&self) -> Option<Cell> {
        self.party
    }

    /// Клетки под предметами без крепления (наклейка — по своей точке).
    pub(crate) fn taken(map: &TacticalMap) -> HashSet<Cell> {
        map.props.iter().filter(|prop| prop.mount.is_none()).flat_map(prop_spots).collect()
    }

    fn blocking(map: &TacticalMap) -> HashSet<Cell> {
        map.props.iter().filter(|prop| prop.blocks_move && prop.mount.is_none()).flat_map(|prop| prop.footprint.iter().map(|point| (point.x, point.y))).collect()
    }

    /// Клетку можно занять предметом: проходима, сухая, не порог, не занята.
    pub(crate) fn open(&self, map: &TacticalMap, taken: &HashSet<Cell>, (x, y): Cell) -> bool {
        tm::cell_at(map, x, y).is_some_and(|cell| cell.passable && cell.surface != "water")
            && !self.keep.contains(&(x, y))
            && !self.reserved.contains(&(x, y))
            && !taken.contains(&(x, y))
            && self.party.is_none_or(|(px, py)| (px - x).abs().max((py - y).abs()) > 1)
    }

    fn clusters(map: &TacticalMap, asset_id: &str, cells: &[Cell]) -> bool {
        if ROW_ASSETS.contains(&asset_id) {
            return false;
        }
        let tree = asset_id.starts_with("tree_") || asset_id == "bush" || asset_id == "shrub";
        let limit = if tree { 4 } else { 3 };
        let zone = |cell: Cell| tm::cell_at(map, cell.0, cell.1).map(|cell| cell.zone.to_string());
        let own_zone = zone(cells[0]);
        let same: Vec<Vec<Cell>> = map
            .props
            .iter()
            .filter(|prop| prop.asset_id == asset_id && prop.mount.is_none() && prop.transition.is_none())
            .map(prop_spots)
            .filter(|spots| zone(spots[0]) == own_zone)
            .collect();
        let touch = |left: &[Cell], right: &[Cell]| left.iter().any(|a| right.iter().any(|b| (a.0 - b.0).abs() <= 1 && (a.1 - b.1).abs() <= 1));
        let mut group: Vec<usize> = (0..same.len()).filter(|index| touch(&same[*index], cells)).collect();
        let mut cursor = 0;
        while cursor < group.len() && group.len() + 1 < limit {
            let current = group[cursor];
            for other in 0..same.len() {
                if !group.contains(&other) && touch(&same[current], &same[other]) {
                    group.push(other);
                }
            }
            cursor += 1;
        }
        group.len() + 1 >= limit
    }

    /// Мешающий шагу предмет не отрезает досягаемых от отряда клеток.
    fn keeps_reach(&self, map: &TacticalMap, cells: &[Cell]) -> bool {
        let Some((px, py)) = self.party else { return true };
        let mut blocked = Self::blocking(map);
        let before = tm::reachable_cells(map, px, py, true, Some(&blocked));
        let covered = cells.iter().filter(|cell| before.contains(*cell)).count();
        blocked.extend(cells.iter().copied());
        let after = tm::reachable_cells(map, px, py, true, Some(&blocked));
        after.len() + covered == before.len()
    }

    /// Предмет на клетках `cells` (пусто у наклейки — тогда `at`).
    #[allow(clippy::too_many_arguments)]
    fn add(&mut self, map: &mut TacticalMap, asset_id: &str, cells: &[Cell], at: (f64, f64), rotation: f64, scale: f64, state: Option<&str>, wall: Option<&str>) -> MapResult<bool> {
        let Some(asset) = asset_by_id(asset_id) else { return Ok(false) };
        self.next += 1;
        let mut prop = Map::new();
        prop.insert("id".into(), json!(format!("{}-{}-{}", self.prefix, self.next, asset_id)));
        prop.insert("assetId".into(), json!(asset_id));
        prop.insert("x".into(), js::num(at.0));
        prop.insert("y".into(), js::num(at.1));
        prop.insert("rotation".into(), js::num(rotation));
        prop.insert("scale".into(), js::num(scale));
        prop.insert("footprint".into(), Value::Array(cells.iter().map(|(x, y)| json!({ "x": x, "y": y })).collect()));
        prop.insert("zOrder".into(), json!(0));
        if let Some(side) = wall {
            prop.insert("mount".into(), json!({ "kind": "wall", "side": side }));
        }
        prop.insert("blocksMove".into(), json!(asset.blocks_move && !cells.is_empty()));
        prop.insert("blocksSight".into(), json!(asset.blocks_sight && !cells.is_empty()));
        prop.insert("cover".into(), json!(if cells.is_empty() { "none" } else { asset.cover.as_str() }));
        prop.insert("destructible".into(), json!(asset.destructible));
        prop.insert("hp".into(), js::num(asset.hp));
        prop.insert("interactive".into(), json!(asset.interactive));
        if let Some(state) = state {
            prop.insert("state".into(), json!(state));
        }
        tm::add_prop(map, &Value::Object(prop))?;
        Ok(true)
    }

    /// Предмет с верхним левым углом `(x, y)`. `turned` — след повёрнут на
    /// 90°: ширина и глубина реестра меняются местами. Плоский штамп встаёт
    /// посреди клетки. Ложь — место не годится, ничего не поставлено.
    pub(crate) fn put(&mut self, map: &mut TacticalMap, asset_id: &str, (x, y): Cell, rotation: f64, scale: f64, state: Option<&str>) -> MapResult<bool> {
        let Some(asset) = asset_by_id(asset_id) else { return Ok(false) };
        let turned = (rotation / 90.0).round() as i64 % 2 != 0;
        let (bw, bh) = (asset.base_footprint.w.ceil() as i64, asset.base_footprint.h.ceil() as i64);
        let (w, h) = if turned { (bh, bw) } else { (bw, bh) };
        let taken = Self::taken(map);
        if w == 0 || h == 0 {
            if !self.open(map, &taken, (x, y)) || Self::clusters(map, asset_id, &[(x, y)]) {
                return Ok(false);
            }
            return self.add(map, asset_id, &[], (x as f64 + 0.5, y as f64 + 0.5), rotation, scale, state, None);
        }
        let cells: Vec<Cell> = (0..h).flat_map(|dy| (0..w).map(move |dx| (x + dx, y + dy))).collect();
        let zone = tm::cell_at(map, x, y).map(|cell| cell.zone.to_string());
        let fits = cells.iter().all(|&cell| self.open(map, &taken, cell) && tm::cell_at(map, cell.0, cell.1).map(|own| own.zone.to_string()) == zone)
            && cells.iter().all(|&(cx, cy)| (cx == x || !walled(map, (cx, cy), (cx - 1, cy))) && (cy == y || !walled(map, (cx, cy), (cx, cy - 1))));
        if !fits || Self::clusters(map, asset_id, &cells) || (asset.blocks_move && !self.keeps_reach(map, &cells)) {
            return Ok(false);
        }
        let at = (x as f64 + w as f64 / 2.0, y as f64 + h as f64 / 2.0);
        self.add(map, asset_id, &cells, at, rotation, scale, state, None)
    }

    /// Плоский штамп со сдвигом внутри клетки (кости, трещина, листва).
    pub(crate) fn scatter(&mut self, map: &mut TacticalMap, asset_id: &str, (x, y): Cell, offset: (f64, f64), rotation: f64, scale: f64) -> MapResult<bool> {
        let taken = Self::taken(map);
        if !self.open(map, &taken, (x, y)) || Self::clusters(map, asset_id, &[(x, y)]) {
            return Ok(false);
        }
        self.add(map, asset_id, &[], (x as f64 + offset.0, y as f64 + offset.1), rotation, scale, None, None)
    }

    /// Штамп на стене клетки (факел, фонарь, полка): клетка проходима, со
    /// стороны `side` — глухая стена или порода, на этой стене ещё ничего нет.
    pub(crate) fn on_wall(&mut self, map: &mut TacticalMap, asset_id: &str, (x, y): Cell, side: Cell) -> MapResult<bool> {
        let behind = (x + side.0, y + side.1);
        let solid = !tm::cell_passable(map, behind.0, behind.1)
            || tm::edge_between(map, x, y, behind.0, behind.1).ok().flatten().is_some_and(|edge| edge.kind == EdgeKind::Wall);
        let code = side_code(side);
        let busy = map.props.iter().any(|prop| {
            matches!(&prop.mount, Some(tm::PropMount::Wall { side }) if *side == code) && (prop.x.floor() as i64, prop.y.floor() as i64) == (x, y)
        });
        if !solid || busy || !tm::cell_passable(map, x, y) || self.reserved.contains(&(x, y)) {
            return Ok(false);
        }
        self.add(map, asset_id, &[], (x as f64 + 0.5, y as f64 + 0.5), 0.0, 1.0, None, Some(code))
    }
}

/// Помещение: клетки зоны и их рамка.
pub(crate) struct Room {
    pub cells: Vec<Cell>,
    pub min: Cell,
    pub max: Cell,
}

impl Room {
    pub(crate) fn of(map: &TacticalMap, zone: &str) -> Option<Self> {
        let cells: Vec<Cell> = tm::cells(map).filter(|cell| cell.passable && cell.zone == zone).map(|cell| (cell.x, cell.y)).collect();
        let min = (cells.iter().map(|c| c.0).min()?, cells.iter().map(|c| c.1).min()?);
        let max = (cells.iter().map(|c| c.0).max()?, cells.iter().map(|c| c.1).max()?);
        Some(Self { cells, min, max })
    }

    pub(crate) fn contains(&self, cell: Cell) -> bool {
        self.cells.contains(&cell)
    }

    /// Длинная ось: `true` — по `x`.
    pub(crate) fn wide(&self) -> bool {
        self.max.0 - self.min.0 >= self.max.1 - self.min.1
    }

    /// Стороны клетки, за которыми стена или порода, а не своя зона.
    pub(crate) fn walls_of(&self, map: &TacticalMap, (x, y): Cell) -> Vec<Cell> {
        SIDES
            .iter()
            .copied()
            .filter(|&(dx, dy)| {
                let next = (x + dx, y + dy);
                !self.contains(next) && (!tm::cell_passable(map, next.0, next.1) || walled(map, (x, y), next))
            })
            .collect()
    }

    /// Клетки у стены вместе с направлением на стену.
    pub(crate) fn rim(&self, map: &TacticalMap) -> Vec<(Cell, Cell)> {
        self.cells.iter().flat_map(|&cell| self.walls_of(map, cell).into_iter().map(move |side| (cell, side))).collect()
    }

    /// Углы: клетки с двумя стенами под прямым углом.
    pub(crate) fn corners(&self, map: &TacticalMap) -> Vec<Cell> {
        self.cells.iter().copied().filter(|&cell| {
            let walls = self.walls_of(map, cell);
            walls.iter().any(|a| walls.iter().any(|b| a.0 * b.0 + a.1 * b.1 == 0 && a != b))
        }).collect()
    }
}
