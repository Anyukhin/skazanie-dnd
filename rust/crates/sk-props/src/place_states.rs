//! Состояния места: операторы поверх готовой карты (нового файла JS у модуля
//! нет).
//!
//! Генератор строит место целым и обжитым. Оператор берёт готовую карту и
//! показывает, что с местом случилось: оно сгорело, его затопило, его бросили,
//! в нём кто-то засел. Одна и та же таверна даёт четыре разные сцены, а место
//! в кампании может сменить состояние, не теряя планировки.
//!
//! Модуль — лист: знает только реестр ассетов и тактическую карту, ничего не
//! спрашивает у модели и детерминирован по сиду. Оператор не закрывает ни
//! одной клетки, до которой отряд мог дойти: ставит преграду только там, где
//! обход остаётся, не трогает подходы к дверям, лестницы, запертые двери и
//! предметы-улики (`pointOfInterest`).

use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap, HashSet, VecDeque};

use serde_json::{json, Map, Value};
use sk_core::js;
use sk_scene_base::asset_registry::{asset_by_id, AssetEntry};
use sk_tactical::tactical_map::{add_prop, add_spawn_point, cell_at, edge_between, edge_neighbor, set_cell, CellPatch, EdgeDir, EdgeKind, PropMount, TacticalMap, TacticalProp};

use crate::util::{floor_cell, SeedRandom};

/// Что случилось с местом.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum PlaceState {
    /// Пожар: обугленная мебель, копоть, прогоревшие стены и двери.
    Burned,
    /// Затопление: вода от источника по низинам, глубина в середине пятна.
    Flooded,
    /// Запустение: погасший свет, паутина, сор, плющ, опрокинутая мебель.
    Abandoned,
    /// Захват: лагерь чужаков — костёр, спальники, рогатки у дверей, добыча.
    Occupied,
}

impl PlaceState {
    pub const ALL: [PlaceState; 4] = [PlaceState::Burned, PlaceState::Flooded, PlaceState::Abandoned, PlaceState::Occupied];

    pub fn id(self) -> &'static str {
        match self {
            PlaceState::Burned => "burned",
            PlaceState::Flooded => "flooded",
            PlaceState::Abandoned => "abandoned",
            PlaceState::Occupied => "occupied",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|state| state.id() == value)
    }

    /// Подпись для людей.
    pub fn label(self) -> &'static str {
        match self {
            PlaceState::Burned => "после пожара",
            PlaceState::Flooded => "затоплено",
            PlaceState::Abandoned => "заброшено",
            PlaceState::Occupied => "захвачено",
        }
    }

    /// Что видно на месте — подтверждённый факт карты для Рассказчика
    /// (якорь сцены, не длиннее 60 знаков).
    pub fn fact(self) -> &'static str {
        match self {
            PlaceState::Burned => "место после пожара: мебель обуглена, стены прогорели",
            PlaceState::Flooded => "место затоплено: на полу стоит вода",
            PlaceState::Abandoned => "место заброшено: свет погас, паутина и сор",
            PlaceState::Occupied => "в месте засели чужаки: лагерь у огня, рогатки",
        }
    }
}

/// Корни слов, по которым описание сцены называет состояние места.
const CUES: [(PlaceState, &[&str]); 4] = [
    (PlaceState::Burned, &["сгоре", "пожар", "пепелищ", "выгоре", "обугл", "погорел"]),
    (PlaceState::Flooded, &["затопл", "подтопл", "паводк", "наводнен", "залит водой", "залило"]),
    (PlaceState::Abandoned, &["заброш", "покинут", "запусте", "опустевш", "давно никто"]),
    (PlaceState::Occupied, &["захвач", "логов", "засели", "заняли", "обосновал"]),
];

/// Состояния, которые называет текст сцены, в порядке применения.
pub fn place_states_named_by(text: &str) -> Vec<PlaceState> {
    let lower = text.to_lowercase();
    CUES.iter().filter(|(_, roots)| roots.iter().any(|root| lower.contains(root))).map(|(state, _)| *state).collect()
}

/// Корни-определения («заброшенный», «сгоревший»). Такое слово после предлога
/// описывает часть места («в заброшенном штреке»), а не место целиком.
const PART_ROOTS: [&str; 10] = ["сгоре", "выгоре", "обугл", "погорел", "затопл", "подтопл", "заброш", "покинут", "опустевш", "захвач"];
const PREPOSITIONS: [&str; 18] = ["в", "во", "на", "у", "из", "за", "под", "к", "от", "до", "около", "возле", "мимо", "через", "над", "перед", "с", "со"];
const NEGATIONS: [&str; 2] = ["не", "ни"];

fn words(text: &str) -> Vec<String> {
    text.to_lowercase().split(|symbol: char| !symbol.is_alphanumeric()).filter(|word| !word.is_empty()).map(str::to_string).collect()
}

fn stem(word: &str) -> String {
    word.chars().take(4).collect()
}

/// Состояния места по имени и описанию сцены, в порядке применения.
///
/// Имя места (с темой) называет состояние всегда: «Заброшенный маяк». В
/// описании слово считается, если оно не под отрицанием («не заброшен») и не
/// описывает часть места: определение после предлога («в заброшенном штреке»,
/// «у сгоревшего амбара») относится ко всему месту, только когда за ним стоит
/// слово из имени места («в сгоревшей таверне» для «Таверны у тракта»). Иначе
/// одна вагонетка в заброшенном штреке гасила бы свет во всей пещере.
pub fn place_states_of_scene(name: &str, description: &str) -> Vec<PlaceState> {
    let named = place_states_named_by(name);
    let name_stems: HashSet<String> = words(name).iter().filter(|word| word.chars().count() >= 4).map(|word| stem(word)).collect();
    let said = words(description);
    let lower = description.to_lowercase();
    let counts = |root: &str| -> bool {
        if root.contains(' ') {
            return lower.contains(root);
        }
        said.iter().enumerate().any(|(index, word)| {
            if !word.contains(root) {
                return false;
            }
            let before = index.checked_sub(1).map(|at| said[at].as_str());
            if before.is_some_and(|word| NEGATIONS.contains(&word)) {
                return false;
            }
            if PART_ROOTS.contains(&root) && before.is_some_and(|word| PREPOSITIONS.contains(&word)) {
                return said.get(index + 1).is_some_and(|next| name_stems.contains(&stem(next)));
            }
            true
        })
    };
    CUES.iter().filter(|(state, roots)| named.contains(state) || roots.iter().any(|root| counts(root))).map(|(state, _)| *state).collect()
}

/// Слова, которые делают состояние сильнее или слабее обычного.
const STRONG_CUES: [&str; 6] = ["дотла", "полностью", "целиком", "до основания", "сплошь", "до самого"];
const WEAK_CUES: [&str; 6] = ["подтопл", "местами", "частично", "слегка", "наполовину", "немного"];

/// Сила состояния по словам сцены: «дотла», «полностью» — 0.9; «подтоплен»,
/// «местами» — 0.35; иначе — 0.6. Сильное слово важнее слабого.
pub fn place_state_intensity_named_by(text: &str) -> f64 {
    let lower = text.to_lowercase();
    if STRONG_CUES.iter().any(|cue| lower.contains(cue)) {
        0.9
    } else if WEAK_CUES.iter().any(|cue| lower.contains(cue)) {
        0.35
    } else {
        0.6
    }
}

/// Состояния, которые оператор оставил на карте: его предметы
/// `state-<состояние>-…` и точки появления `state-occupied-…`. Состояние без
/// своих предметов (затопление внутри дома) карта не выдаёт — его здесь нет.
pub fn place_states_on_map(map: &TacticalMap) -> Vec<PlaceState> {
    let marked = |state: PlaceState| {
        let prefix = format!("state-{}-", state.id());
        map.props.iter().any(|prop| prop.id.starts_with(&prefix)) || map.spawn_points.iter().any(|point| point.id.starts_with(&prefix))
    };
    PlaceState::ALL.into_iter().filter(|state| marked(*state)).collect()
}

/// Состояния, подтверждённые картой, для Рассказчика: следы оператора
/// ([`place_states_on_map`]), а затопление без своих предметов — если слова
/// сцены его называют и в помещениях стоит вода (не меньше четырёх клеток).
pub fn place_states_confirmed(map: &TacticalMap, text: &str) -> Vec<PlaceState> {
    let mut states = place_states_on_map(map);
    if !states.contains(&PlaceState::Flooded) && place_states_named_by(text).contains(&PlaceState::Flooded) {
        let interior: HashSet<&str> = map.zones.iter().filter(|zone| zone.kind == "interior").map(|zone| zone.id.as_str()).collect();
        let wet = all_cells(map).into_iter().filter(|cell| cell_at(map, cell.0, cell.1).is_some_and(|found| found.passable && found.surface == "water" && interior.contains(found.zone))).count();
        if wet >= 4 {
            states.push(PlaceState::Flooded);
            states.sort_by_key(|state| PlaceState::ALL.iter().position(|known| known == state));
        }
    }
    states
}

/// Параметры [`apply_place_state`].
#[derive(Clone, Copy, Debug)]
pub struct PlaceStateOptions<'a> {
    pub seed: &'a str,
    /// Сила от 0 до 1: доля места, которую задело.
    pub intensity: f64,
    /// Очаг пожара, источник воды или середина лагеря; `None` — выбирает оператор.
    pub origin: Option<(i64, i64)>,
}

impl Default for PlaceStateOptions<'_> {
    fn default() -> Self {
        Self { seed: "", intensity: 0.6, origin: None }
    }
}

/// Что оператор сделал с картой.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PlaceStateReport {
    pub state: &'static str,
    pub origin: Option<(i64, i64)>,
    /// Клетки, которых коснулось состояние (выгорело, залито, занято лагерем).
    pub cells: usize,
    pub props_changed: usize,
    pub props_added: usize,
    pub props_removed: usize,
    pub walls_breached: usize,
    pub doors_changed: usize,
    pub spawn_points_added: usize,
}

impl PlaceStateReport {
    pub fn to_json(&self) -> Value {
        json!({
            "state": self.state,
            "origin": self.origin.map(|(x, y)| json!({ "x": x, "y": y })),
            "cells": self.cells,
            "propsChanged": self.props_changed,
            "propsAdded": self.props_added,
            "propsRemoved": self.props_removed,
            "wallsBreached": self.walls_breached,
            "doorsChanged": self.doors_changed,
            "spawnPointsAdded": self.spawn_points_added,
        })
    }
}

type Cell = (i64, i64);

/// Север, восток, юг, запад — в порядке сторон стены.
const SIDES: [(i64, i64, &str); 4] = [(0, -1, "n"), (1, 0, "e"), (0, 1, "s"), (-1, 0, "w")];

/// Что горит: дерево, ткань, бумага, солома, живое.
pub const FLAMMABLE: [&str; 66] = [
    "table_round", "table_long", "table_royal", "table_small", "bench", "chair", "stool", "bar_counter", "bar_shelf", "firewood_stack", "barrel", "barrel_stack", "keg", "crate", "crate_stack",
    "sack", "basket", "bucket", "chest", "cupboard", "wardrobe", "bookshelf", "shelf_wall", "broom", "bed", "bunk_bed", "night_table", "banner", "temple_banner", "sign_board", "rug",
    "tree_oak", "tree_pine", "tree_birch", "tree_dead", "tree_spruce", "tree_stump", "bush", "shrub", "woodpile", "cart", "wagon_wheel", "hitching_post", "haystack", "prayer_bench",
    "cobweb", "fallen_log", "market_stall", "village_fence", "lute", "bread_loaf", "cutting_board", "fern", "grass_tuft", "flowers", "signpost", "washbasin", "dice_cup", "cheese_wheel",
    "bowl_stew", "plate", "mug", "bottle", "jug", "candle", "water_trough",
];
/// Что не горит, хотя запасной вид у предмета деревянный.
pub const FIREPROOF: [&str; 16] = [
    "iron_cage", "strongbox", "anvil", "forge", "coal_pile", "chain_coil", "manacle_post", "wall_chains", "iron_maiden", "drain_grate", "quench_tub", "grindstone", "millstone", "kitchen_stove", "bread_oven", "mine_rail",
];
/// Огонь и свет: гаснут в пожаре, под водой и в брошенном доме.
pub const LIGHTS: [&str; 17] = [
    "campfire", "fireplace", "hearth_fire", "brazier", "torch_wall", "lantern_wall", "lamp_post", "candelabra", "chandelier", "candle", "guard_brazier", "candle_rack", "desk_candlestick", "candle_desk", "forge",
    "kitchen_stove", "bread_oven",
];
/// Очаги, от которых начинается пожар.
pub const HEARTHS: [&str; 9] = ["fireplace", "hearth_fire", "kitchen_stove", "bread_oven", "forge", "campfire", "brazier", "guard_brazier", "candelabra"];
/// Лёгкая мебель: её опрокидывает вода и время.
pub const LIGHT_FURNITURE: [&str; 16] = ["chair", "stool", "bench", "barrel", "crate", "basket", "bucket", "sack", "keg", "table_small", "night_table", "broom", "armchair", "coat_rack", "candelabra", "prayer_bench"];
/// Что ломается в брошенном доме.
pub const FRAGILE: [&str; 10] = ["crate", "barrel", "shelf_wall", "cupboard", "wardrobe", "bar_shelf", "display_shelf", "pantry_shelf", "urn", "wagon_wheel"];
/// Съестное и посуда: брошенный дом их не хранит.
pub const PERISHABLE: [&str; 12] = ["bread_loaf", "cheese_wheel", "bowl_stew", "plate", "mug", "cutlery_set", "candle", "bottle", "jug", "cutting_board", "pot", "dice_cup"];
/// Вода, от которой идёт затопление.
pub const WATER_SOURCES: [&str; 12] = ["well", "town_well", "cave_pool", "fountain", "font_basin", "holy_pool", "water_trough", "bog_pool", "oasis_pool", "frozen_pool", "rain_barrel", "water_barrel"];
/// Предметы, которые операторы ставят сами.
pub const STAGED: [&str; 24] = [
    "scorch_mark", "lily_pads", "reeds", "cobweb", "leaf_litter", "straw_scatter", "floor_crack", "floor_stain", "paper_scatter", "wall_ivy", "wall_ivy_wide", "grass_tuft", "fern", "guard_brazier", "campfire",
    "bedroll_cluster", "crate_stack", "ammo_crates", "weapon_rack", "barrel", "strongbox", "iron_cage", "scout_tent", "spiked_beam_barrier",
];

fn asset_key(asset_id: &str) -> &str {
    asset_id.rsplit(['/', ':']).next().unwrap_or(asset_id)
}

fn is(list: &[&str], asset_id: &str) -> bool {
    list.contains(&asset_key(asset_id))
}

/// Горит ли предмет: по списку, а предмет набора детализации — по запасному виду.
fn flammable(asset_id: &str) -> bool {
    let key = asset_key(asset_id);
    if FIREPROOF.contains(&key) {
        return false;
    }
    FLAMMABLE.contains(&key) || asset_by_id(key).is_some_and(|asset| FLAMMABLE.contains(&asset.vector.as_str()))
}

fn flat(asset: &AssetEntry) -> bool {
    asset.base_footprint.w == 0.0 || asset.base_footprint.h == 0.0
}

/// Рабочие сведения о карте: зоны, занятость, бережёные клетки, вход отряда.
struct Ground {
    interior_zones: HashSet<String>,
    /// Клетки под предметами со следом и под плоскими штампами.
    occupied: HashSet<Cell>,
    /// Клетки под предметами, которые держат шаг.
    blocking: HashSet<Cell>,
    /// Подходы к дверям, вход отряда, лестницы.
    reserved: HashSet<Cell>,
    entry: Option<Cell>,
    /// Клетки, до которых отряд доходит, не открывая запертых дверей.
    open_reach: HashSet<Cell>,
}

fn prop_cells(prop: &TacticalProp) -> Vec<Cell> {
    if prop.footprint.is_empty() {
        match (floor_cell(prop.x), floor_cell(prop.y)) {
            (Some(x), Some(y)) => vec![(x, y)],
            _ => Vec::new(),
        }
    } else {
        prop.footprint.iter().map(|cell| (cell.x, cell.y)).collect()
    }
}

fn passable(map: &TacticalMap, cell: Cell) -> bool {
    cell_at(map, cell.0, cell.1).is_some_and(|found| found.passable)
}

/// Ребро между соседними клетками, если оно есть: вид, держит ли шаг, дверь.
fn edge_kind(map: &TacticalMap, a: Cell, b: Cell) -> Option<(EdgeKind, bool, Option<String>)> {
    edge_between(map, a.0, a.1, b.0, b.1).ok().flatten().map(|edge| (edge.kind, edge.blocks_move, edge.door_id.clone()))
}

/// Стена или окно между клетками: ребро держит шаг и не дверь. Край карты и
/// непроходимая клетка — тоже стена.
fn walled(map: &TacticalMap, a: Cell, b: Cell) -> bool {
    if !passable(map, b) {
        return true;
    }
    matches!(edge_kind(map, a, b), Some((kind, true, _)) if kind != EdgeKind::Door)
}

/// Можно ли шагнуть: двери проходимы, запертые — по `through_locked`.
fn step_open(map: &TacticalMap, a: Cell, b: Cell, through_locked: bool) -> bool {
    if !passable(map, b) {
        return false;
    }
    match edge_kind(map, a, b) {
        None => true,
        Some((EdgeKind::Door, _, door_id)) => through_locked || !door_id.is_some_and(|id| map.door(&id).is_some_and(|door| door.state == "locked")),
        Some((_, blocks, _)) => !blocks,
    }
}

/// Обход от клетки по шагам, которые отряд может сделать.
fn walk(map: &TacticalMap, from: Cell, blocked: &HashSet<Cell>, through_locked: bool) -> HashSet<Cell> {
    let mut reached = HashSet::new();
    if !passable(map, from) || blocked.contains(&from) {
        return reached;
    }
    reached.insert(from);
    let mut queue = VecDeque::from([from]);
    while let Some(cell) = queue.pop_front() {
        for (dx, dy, _) in SIDES {
            let next = (cell.0 + dx, cell.1 + dy);
            if reached.contains(&next) || blocked.contains(&next) || !step_open(map, cell, next, through_locked) {
                continue;
            }
            reached.insert(next);
            queue.push_back(next);
        }
    }
    reached
}

/// Клетки, до которых отряд доходит от входа мимо всех преград карты.
pub fn party_reach(map: &TacticalMap) -> HashSet<(i64, i64)> {
    let ground = Ground::survey(map);
    ground.entry.map(|from| walk(map, from, &ground.blocking, true)).unwrap_or_default()
}

impl Ground {
    fn survey(map: &TacticalMap) -> Self {
        let interior_zones = map.zones.iter().filter(|zone| zone.kind == "interior").map(|zone| zone.id.clone()).collect();
        let mut occupied = HashSet::new();
        let mut blocking = HashSet::new();
        let mut reserved = HashSet::new();
        for prop in &map.props {
            // Висящее и лежащее на опоре клетку не занимает; плоский штамп
            // (трава, ковёр, листва) — тоже: поверх него можно ставить.
            let loose = prop.mount.is_some() || prop.footprint.is_empty() && asset_by_id(asset_key(&prop.asset_id)).is_some_and(|asset| asset.kind == "decal");
            for cell in prop_cells(prop) {
                if !loose {
                    occupied.insert(cell);
                }
                if prop.blocks_move {
                    blocking.insert(cell);
                }
                if prop.transition.is_some() {
                    reserved.insert(cell);
                }
            }
        }
        for door in &map.doors {
            let next = edge_neighbor(door.x, door.y, door.dir);
            let step = (next.0 - door.x, next.1 - door.y);
            for cell in [(door.x, door.y), next, (door.x - step.0, door.y - step.1), (next.0 + step.0, next.1 + step.1)] {
                reserved.insert(cell);
            }
        }
        for point in &map.spawn_points {
            let radius = if point.role == "party" { 1 } else { 0 };
            for dy in -radius..=radius {
                for dx in -radius..=radius {
                    reserved.insert((point.x + dx, point.y + dy));
                }
            }
        }
        let entry = map.spawn_points.iter().find(|point| point.role == "party").map(|point| (point.x, point.y)).filter(|cell| passable(map, *cell));
        let open_reach = entry.map(|from| walk(map, from, &HashSet::new(), false)).unwrap_or_default();
        Self { interior_zones, occupied, blocking, reserved, entry, open_reach }
    }

    fn interior(&self, map: &TacticalMap, cell: Cell) -> bool {
        cell_at(map, cell.0, cell.1).is_some_and(|found| self.interior_zones.contains(found.zone))
    }

    /// Свободная клетка: проходима, суха, ничем не занята и не бережётся.
    fn free(&self, map: &TacticalMap, cell: Cell) -> bool {
        cell_at(map, cell.0, cell.1).is_some_and(|found| found.passable && found.surface != "water") && !self.occupied.contains(&cell) && !self.reserved.contains(&cell)
    }

    /// Не отрежет ли преграда на этих клетках что-нибудь от входа отряда.
    fn keeps_paths(&self, map: &TacticalMap, cells: &[Cell]) -> bool {
        let Some(entry) = self.entry else { return true };
        let before = walk(map, entry, &self.blocking, true);
        let mut blocked = self.blocking.clone();
        blocked.extend(cells.iter().copied());
        let after = walk(map, entry, &blocked, true);
        before.iter().all(|cell| after.contains(cell) || cells.contains(cell))
    }
}

/// Сложит ли новый предмет на клетках `cells` кучку из трёх и больше
/// одинаковых предметов вплотную (как считает `richness_report` аудита).
fn would_cluster(map: &TacticalMap, asset_id: &str, cells: &[Cell]) -> bool {
    let same: Vec<Vec<Cell>> = map.props.iter().filter(|prop| prop.asset_id == asset_id && prop.mount.is_none() && prop.transition.is_none()).map(prop_cells).collect();
    let touch = |left: &[Cell], right: &[Cell]| left.iter().any(|a| right.iter().any(|b| (a.0 - b.0).abs() <= 1 && (a.1 - b.1).abs() <= 1));
    let mut group: Vec<usize> = (0..same.len()).filter(|index| touch(&same[*index], cells)).collect();
    let mut cursor = 0;
    while cursor < group.len() && group.len() < 2 {
        let current = group[cursor];
        for other in 0..same.len() {
            if !group.contains(&other) && touch(&same[current], &same[other]) {
                group.push(other);
            }
        }
        cursor += 1;
    }
    group.len() >= 2
}

/// Счётчик имён новых предметов: `state-<состояние>-<номер>-<ассет>`.
struct Stamp<'a> {
    prefix: &'a str,
    next: usize,
    added: usize,
}

/// Куда и как поставить предмет.
struct Placement<'a> {
    at: (f64, f64),
    cells: &'a [Cell],
    rotation: f64,
    scale: f64,
    wall: Option<&'a str>,
}

impl<'a> Stamp<'a> {
    fn new(map: &TacticalMap, prefix: &'a str) -> Self {
        let taken = map.props.iter().filter(|prop| prop.id.starts_with(prefix)).count();
        Self { prefix, next: taken + 1, added: 0 }
    }

    fn put(&mut self, map: &mut TacticalMap, ground: &mut Ground, asset: &AssetEntry, placement: &Placement<'_>) {
        // Три одинаковых предмета вплотную аудит карты считает кучкой
        // (`REPEATED_CLUSTER`): штамп её не складывает.
        if placement.wall.is_none() {
            let spots: Vec<Cell> = if placement.cells.is_empty() {
                floor_cell(placement.at.0).zip(floor_cell(placement.at.1)).into_iter().collect()
            } else {
                placement.cells.to_vec()
            };
            if would_cluster(map, &asset.id, &spots) {
                return;
            }
        }
        let mut prop = Map::new();
        prop.insert("id".into(), Value::String(format!("{}-{}-{}", self.prefix, self.next, asset.id)));
        prop.insert("assetId".into(), Value::String(asset.id.clone()));
        prop.insert("x".into(), js::num(placement.at.0));
        prop.insert("y".into(), js::num(placement.at.1));
        prop.insert("rotation".into(), js::num(placement.rotation));
        prop.insert("scale".into(), js::num(placement.scale));
        prop.insert("footprint".into(), Value::Array(placement.cells.iter().map(|cell| json!({ "x": cell.0, "y": cell.1 })).collect()));
        prop.insert("zOrder".into(), Value::from(0));
        if let Some(side) = placement.wall {
            prop.insert("mount".into(), json!({ "kind": "wall", "side": side }));
        }
        prop.insert("blocksMove".into(), Value::Bool(asset.blocks_move));
        prop.insert("blocksSight".into(), Value::Bool(asset.blocks_sight));
        prop.insert("cover".into(), Value::String(asset.cover.clone()));
        prop.insert("destructible".into(), Value::Bool(asset.destructible));
        prop.insert("hp".into(), js::num(asset.hp));
        prop.insert("interactive".into(), Value::Bool(false));
        if add_prop(map, &Value::Object(prop)).is_err() {
            return;
        }
        self.next += 1;
        self.added += 1;
        if placement.wall.is_some() {
            return;
        }
        if placement.cells.is_empty() {
            if let (Some(x), Some(y)) = (floor_cell(placement.at.0), floor_cell(placement.at.1)) {
                ground.occupied.insert((x, y));
            }
        }
        for cell in placement.cells {
            ground.occupied.insert(*cell);
            if asset.blocks_move {
                ground.blocking.insert(*cell);
            }
        }
    }

    /// Плоский штамп посреди клетки.
    fn decal(&mut self, map: &mut TacticalMap, ground: &mut Ground, asset_id: &str, cell: Cell, random: &mut SeedRandom) -> bool {
        let Some(asset) = asset_by_id(asset_id) else { return false };
        let rotation = (random.next() * 4.0).floor() * 90.0;
        let scale = round3(asset.scale_range.min + (asset.scale_range.max - asset.scale_range.min) * random.next());
        let before = self.added;
        self.put(map, ground, asset, &Placement { at: (cell.0 as f64 + 0.5, cell.1 as f64 + 0.5), cells: &[], rotation, scale, wall: None });
        self.added > before
    }

    /// Гарь: пятно со сдвигом, своим размером и любым поворотом — соседние
    /// сливаются в сплошную подпалину, а не ложатся по сетке.
    fn scorch(&mut self, map: &mut TacticalMap, ground: &mut Ground, cell: Cell, random: &mut SeedRandom) {
        let Some(asset) = asset_by_id("scorch_mark") else { return };
        let at = (cell.0 as f64 + 0.3 + 0.4 * random.next(), cell.1 as f64 + 0.3 + 0.4 * random.next());
        let rotation = (random.next() * 360.0).floor();
        let scale = round3(0.9 + 0.7 * random.next());
        self.put(map, ground, asset, &Placement { at: (round3(at.0), round3(at.1)), cells: &[], rotation, scale, wall: None });
    }

    /// Штамп на стене клетки.
    fn on_wall(&mut self, map: &mut TacticalMap, ground: &mut Ground, asset_id: &str, cell: Cell, side: &str) -> bool {
        let Some(asset) = asset_by_id(asset_id) else { return false };
        let before = self.added;
        self.put(map, ground, asset, &Placement { at: (cell.0 as f64 + 0.5, cell.1 as f64 + 0.5), cells: &[], rotation: 0.0, scale: 1.0, wall: Some(side) });
        self.added > before
    }

    /// Предмет со следом, спиной к стене `side` (или как есть без стены).
    /// Ставится, только если клетки свободны, а преграда не режет пути.
    fn furniture(&mut self, map: &mut TacticalMap, ground: &mut Ground, asset_id: &str, cell: Cell, side: Option<usize>) -> bool {
        let Some(asset) = asset_by_id(asset_id) else { return false };
        let (w, h) = (asset.base_footprint.w.max(1.0) as i64, asset.base_footprint.h.max(1.0) as i64);
        // Поворот 0 — лицом на юг, спиной к северной стене; дальше по часовой.
        let rotation = side.map(|index| [0.0, 90.0, 180.0, 270.0][index]).unwrap_or(0.0);
        let (w, h) = if matches!(side, Some(1) | Some(3)) { (h, w) } else { (w, h) };
        // Клетка `cell` — у стены; след растёт вдоль стены и внутрь комнаты.
        let origin = match side {
            Some(2) => (cell.0, cell.1 - (h - 1)),
            Some(1) => (cell.0 - (w - 1), cell.1),
            _ => cell,
        };
        let cells: Vec<Cell> = (0..h).flat_map(|dy| (0..w).map(move |dx| (origin.0 + dx, origin.1 + dy))).collect();
        if !cells.iter().all(|cell| ground.free(map, *cell)) {
            return false;
        }
        if asset.blocks_move && !ground.keeps_paths(map, &cells) {
            return false;
        }
        let at = (origin.0 as f64 + w as f64 / 2.0, origin.1 as f64 + h as f64 / 2.0);
        let footprint: &[Cell] = if flat(asset) { &[] } else { &cells };
        let before = self.added;
        self.put(map, ground, asset, &Placement { at, cells: footprint, rotation, scale: 1.0, wall: None });
        self.added > before
    }
}

fn round3(value: f64) -> f64 {
    (value * 1000.0).round() / 1000.0
}

fn chance(random: &mut SeedRandom, probability: f64) -> bool {
    random.next() < probability
}

fn index_of(random: &mut SeedRandom, length: usize) -> usize {
    ((random.next() * length as f64).floor() as usize).min(length.saturating_sub(1))
}

fn pick<T: Copy>(random: &mut SeedRandom, items: &[T]) -> Option<T> {
    if items.is_empty() {
        return None;
    }
    Some(items[index_of(random, items.len())])
}

/// Вынуть случайный элемент из списка.
fn draw<T>(random: &mut SeedRandom, items: &mut Vec<T>) -> Option<T> {
    if items.is_empty() {
        return None;
    }
    let index = index_of(random, items.len());
    Some(items.swap_remove(index))
}

/// Все существующие клетки в порядке чтения.
fn all_cells(map: &TacticalMap) -> Vec<Cell> {
    (0..map.height).flat_map(|y| (0..map.width).map(move |x| (x, y))).filter(|cell| cell_at(map, cell.0, cell.1).is_some()).collect()
}

fn reach(a: Cell, b: Cell) -> i64 {
    (a.0 - b.0).abs().max((a.1 - b.1).abs())
}

/// Рост пятна от очага: самые дешёвые `limit` клеток по цене шага со случайной
/// добавкой. Возвращает клетки в порядке прихода — первая ближе всех к очагу.
fn grow(map: &TacticalMap, origin: Cell, limit: usize, random: &mut SeedRandom, cost: impl Fn(Cell, Cell) -> Option<f64>) -> Vec<Cell> {
    let mut best: HashMap<Cell, u64> = HashMap::from([(origin, 0)]);
    let mut heap = BinaryHeap::from([Reverse((0_u64, origin.1, origin.0))]);
    let mut done: HashSet<Cell> = HashSet::new();
    let mut order = Vec::new();
    while let Some(Reverse((spent, y, x))) = heap.pop() {
        let cell = (x, y);
        if !done.insert(cell) {
            continue;
        }
        order.push(cell);
        if order.len() >= limit {
            break;
        }
        for (dx, dy, _) in SIDES {
            let next = (x + dx, y + dy);
            if done.contains(&next) || cell_at(map, next.0, next.1).is_none() {
                continue;
            }
            let jitter = random.next();
            let Some(price) = cost(cell, next) else { continue };
            let total = spent + ((price + jitter) * 1000.0).round().max(1.0) as u64;
            if best.get(&next).is_none_or(|known| total < *known) {
                best.insert(next, total);
                heap.push(Reverse((total, next.1, next.0)));
            }
        }
    }
    order
}

/// Жар клетки по порядку прихода огня: 1 у очага, 0 на краю пятна.
fn heat_map(order: &[Cell]) -> HashMap<Cell, f64> {
    let total = order.len().max(1) as f64;
    order.iter().enumerate().map(|(index, cell)| (*cell, 1.0 - index as f64 / total)).collect()
}

fn set_prop_state(map: &mut TacticalMap, index: usize, state: &str) -> bool {
    let prop = &mut map.props[index];
    if prop.state == state {
        return false;
    }
    prop.state = state.into();
    true
}

/// Улика или переход: оператор такие предметы не трогает.
fn protected(prop: &TacticalProp) -> bool {
    prop.transition.is_some() || prop.interaction.as_ref().is_some_and(|interaction| interaction.point_of_interest)
}

/// Убрать предметы по индексам вместе с тем, что на них лежало.
fn remove_props(map: &mut TacticalMap, doomed: &HashSet<usize>) -> usize {
    let ids: HashSet<String> = doomed.iter().map(|index| map.props[*index].id.clone()).collect();
    let before = map.props.len();
    let mut index = 0;
    map.props.retain(|prop| {
        let gone = doomed.contains(&index) || matches!(&prop.mount, Some(PropMount::Surface { prop_id }) if ids.contains(prop_id)) && !protected(prop);
        index += 1;
        !gone
    });
    before - map.props.len()
}

fn clamp_intensity(value: f64) -> f64 {
    if value.is_finite() {
        value.clamp(0.1, 1.0)
    } else {
        0.6
    }
}

/// Применить состояние к карте. Карта правится на месте; отчёт говорит, что
/// изменилось. Тот же сид даёт тот же итог.
pub fn apply_place_state(map: &mut TacticalMap, state: PlaceState, options: &PlaceStateOptions<'_>) -> PlaceStateReport {
    let mut random = SeedRandom::new(&format!("{}:{}:place-state:{}", map.seed, options.seed, state.id()));
    let mut ground = Ground::survey(map);
    let intensity = clamp_intensity(options.intensity);
    let origin = options.origin.filter(|cell| passable(map, *cell));
    let mut report = match state {
        PlaceState::Burned => burn(map, &mut ground, &mut random, intensity, origin),
        PlaceState::Flooded => flood(map, &mut ground, &mut random, intensity, origin),
        PlaceState::Abandoned => abandon(map, &mut ground, &mut random, intensity),
        PlaceState::Occupied => occupy(map, &mut ground, &mut random, intensity, origin),
    };
    report.state = state.id();
    report
}

/// Применить несколько состояний подряд, в порядке списка.
pub fn apply_place_states(map: &mut TacticalMap, states: &[PlaceState], options: &PlaceStateOptions<'_>) -> Vec<PlaceStateReport> {
    states.iter().map(|state| apply_place_state(map, *state, options)).collect()
}

// --- пожар ------------------------------------------------------------------

fn burn(map: &mut TacticalMap, ground: &mut Ground, random: &mut SeedRandom, intensity: f64, origin: Option<Cell>) -> PlaceStateReport {
    let mut report = PlaceStateReport::default();
    let cells = all_cells(map);
    let burnable = |map: &TacticalMap, cell: Cell| cell_at(map, cell.0, cell.1).is_some_and(|found| found.passable && found.surface != "water" && found.material != "ice");
    let origin = origin.or_else(|| {
        // Огонь начинается с клетки у очага; нет очага — с клетки в доме.
        let mut hearths: Vec<Cell> = Vec::new();
        for prop in map.props.iter().filter(|prop| is(&HEARTHS, &prop.asset_id)) {
            let own = prop_cells(prop);
            let near = own.iter().flat_map(|cell| SIDES.iter().map(move |(dx, dy, _)| (*cell, (cell.0 + dx, cell.1 + dy)))).find(|(from, to)| burnable(map, *to) && !walled(map, *from, *to) && ground.interior(map, *to));
            if let Some((_, cell)) = near {
                hearths.push(cell);
            }
        }
        pick(random, &hearths).or_else(|| {
            let inside: Vec<Cell> = cells.iter().copied().filter(|cell| burnable(map, *cell) && ground.interior(map, *cell)).collect();
            let pool: Vec<Cell> = if inside.is_empty() { cells.iter().copied().filter(|cell| burnable(map, *cell)).collect() } else { inside };
            pick(random, &pool)
        })
    });
    let Some(origin) = origin else { return report };
    report.origin = Some(origin);
    let inside = ground.interior(map, origin);
    let pool = cells.iter().filter(|cell| burnable(map, **cell) && (!inside || ground.interior(map, **cell))).count() as f64;
    // «Дотла» (0.9) — почти весь дом, обычный пожар (0.6) — около двух третей.
    let share = if inside { (0.2 + 0.85 * intensity).min(1.0) } else { 0.08 + 0.22 * intensity };
    let limit = ((pool * share).round() as usize).clamp(10, 260);
    let order = {
        let field: &TacticalMap = map;
        let ground: &Ground = ground;
        grow(field, origin, limit, random, |from, to| {
            let cell = cell_at(field, to.0, to.1)?;
            if !cell.passable || cell.surface == "water" {
                return None;
            }
            // В доме горит всё: настил, балки, мебель. Двор — только трава.
            let floor = match (ground.interior(field, to), cell.material) {
                (_, "ice") => return None,
                (true, "wood") => 1.0,
                (true, _) => 1.4,
                (false, "grass") => 2.4,
                (false, "wood") => 1.6,
                (false, "earth") => 4.0,
                (false, _) => 6.0,
            };
            let barrier = match edge_kind(field, from, to) {
                Some((EdgeKind::Door, _, _)) => 0.4,
                Some((EdgeKind::Window, true, _)) => 1.5,
                Some((_, true, _)) => 2.5,
                _ => 0.0,
            };
            Some(floor + barrier)
        })
    };
    let heat = heat_map(&order);
    report.cells = order.len();

    // Мебель и свет.
    let mut burned_ids: HashSet<String> = HashSet::new();
    let mut doomed: HashSet<usize> = HashSet::new();
    for index in 0..map.props.len() {
        let prop = &map.props[index];
        if protected(prop) {
            continue;
        }
        let Some(warmth) = prop_cells(prop).iter().filter_map(|cell| heat.get(cell)).copied().reduce(f64::max) else { continue };
        let asset_id = prop.asset_id.clone();
        if matches!(prop.mount, Some(PropMount::Surface { .. })) {
            if flammable(&asset_id) || is(&LIGHTS, &asset_id) {
                doomed.insert(index);
            }
            continue;
        }
        let burns = is(&LIGHTS, &asset_id) || flammable(&asset_id) && (warmth >= 0.2 || chance(random, 0.6));
        if burns && set_prop_state(map, index, "burned") {
            burned_ids.insert(map.props[index].id.clone());
            report.props_changed += 1;
        }
    }
    // Утварь на сгоревшей опоре пропадает вместе с ней.
    for index in 0..map.props.len() {
        if matches!(&map.props[index].mount, Some(PropMount::Surface { prop_id }) if burned_ids.contains(prop_id)) && !protected(&map.props[index]) {
            doomed.insert(index);
        }
    }
    report.props_removed = remove_props(map, &doomed);

    // Двери прогорают; запертая остаётся запертой — она может держать сюжет.
    for door in &mut map.doors {
        let next = edge_neighbor(door.x, door.y, door.dir);
        let warmth = heat.get(&(door.x, door.y)).copied().unwrap_or(0.0).max(heat.get(&next).copied().unwrap_or(0.0));
        if warmth > 0.15 && matches!(door.state.as_str(), "open" | "closed") {
            door.state = "broken".into();
            report.doors_changed += 1;
        }
    }

    // Стены: прогар там, где жарко, и только между клетками, куда отряд и так
    // дошёл бы без запертых дверей. Прогорает наружная стена: внутренняя
    // слила бы комнаты дома в одну (аудит `BUILDING_SINGLE_ROOM`).
    let candidates: Vec<(i64, i64, EdgeDir)> = map.edges().filter(|edge| matches!(edge.kind, EdgeKind::Wall | EdgeKind::Window)).map(|edge| (edge.x, edge.y, edge.dir)).collect();
    let mut rubble: Vec<Cell> = Vec::new();
    for (x, y, dir) in candidates {
        let (a, b) = ((x, y), edge_neighbor(x, y, dir));
        if !ground.open_reach.contains(&a) || !ground.open_reach.contains(&b) || ground.interior(map, a) == ground.interior(map, b) {
            continue;
        }
        let (warm_a, warm_b) = (heat.get(&a).copied().unwrap_or(0.0), heat.get(&b).copied().unwrap_or(0.0));
        if warm_a.max(warm_b) < 0.45 || !chance(random, 0.12 + 0.22 * intensity) {
            continue;
        }
        map.remove_edge(x, y, dir);
        report.walls_breached += 1;
        rubble.push(if warm_a >= warm_b { a } else { b });
    }

    // Пол: обвал под прогаром и в самом жару, копоть по всему пятну.
    for cell in &order {
        if heat[cell] > 0.7 && ground.interior(map, *cell) && ground.free(map, *cell) && chance(random, 0.14) {
            rubble.push(*cell);
        }
    }
    for cell in rubble {
        if ground.reserved.contains(&cell) || ground.occupied.contains(&cell) {
            continue;
        }
        let _ = set_cell(map, cell.0, cell.1, &CellPatch { surface: Some("rubble"), move_cost: Some(2.0), ..CellPatch::default() });
    }
    let mut stamp = Stamp::new(map, "state-burned");
    for cell in &order {
        if stamp.added >= 170 {
            break;
        }
        if !chance(random, 0.4 + 0.5 * heat[cell]) {
            continue;
        }
        stamp.scorch(map, ground, *cell, random);
    }
    report.props_added = stamp.added;
    report
}

// --- затопление -------------------------------------------------------------

fn flood(map: &mut TacticalMap, ground: &mut Ground, random: &mut SeedRandom, intensity: f64, origin: Option<Cell>) -> PlaceStateReport {
    let mut report = PlaceStateReport::default();
    let cells = all_cells(map);
    // Вход отряда и лестницы остаются сухими.
    let dry_only: HashSet<Cell> = map
        .spawn_points
        .iter()
        .filter(|point| point.role == "party")
        .flat_map(|point| (-1..=1).flat_map(move |dy| (-1..=1).map(move |dx| (point.x + dx, point.y + dy))))
        .chain(map.props.iter().filter(|prop| prop.transition.is_some()).flat_map(prop_cells))
        .collect();
    let floodable = |map: &TacticalMap, cell: Cell| passable(map, cell) && !dry_only.contains(&cell);
    let origin = origin.or_else(|| {
        // Уже стоящая вода, затем колодец или чаша, затем самая низкая клетка
        // подальше от входа.
        let wet: Vec<Cell> = cells.iter().copied().filter(|cell| floodable(map, *cell) && cell_at(map, cell.0, cell.1).is_some_and(|found| found.surface == "water")).collect();
        if let Some(cell) = pick(random, &wet) {
            return Some(cell);
        }
        let mut sources: Vec<Cell> = Vec::new();
        for prop in map.props.iter().filter(|prop| is(&WATER_SOURCES, &prop.asset_id)) {
            let near = prop_cells(prop).into_iter().flat_map(|cell| SIDES.iter().map(move |(dx, dy, _)| (cell.0 + dx, cell.1 + dy))).find(|near| floodable(map, *near));
            sources.extend(near);
        }
        if let Some(cell) = pick(random, &sources) {
            return Some(cell);
        }
        let entry = ground.entry;
        let far = |cell: Cell| entry.map(|from| (cell.0 - from.0).abs() + (cell.1 - from.1).abs()).unwrap_or(0);
        let height = |cell: Cell| cell_at(map, cell.0, cell.1).map(|found| found.elevation).unwrap_or(0);
        let low = cells.iter().copied().filter(|cell| floodable(map, *cell)).map(height).min()?;
        let lowest: Vec<Cell> = cells.iter().copied().filter(|cell| floodable(map, *cell) && height(*cell) == low).collect();
        let span = lowest.iter().map(|cell| far(*cell)).max().unwrap_or(0);
        let distant: Vec<Cell> = lowest.iter().copied().filter(|cell| far(*cell) * 4 >= span * 3).collect();
        pick(random, &distant)
    });
    let Some(origin) = origin else { return report };
    report.origin = Some(origin);
    let base = cell_at(map, origin.0, origin.1).map(|found| found.elevation).unwrap_or(0);
    let pool = cells.iter().filter(|cell| floodable(map, **cell)).count() as f64;
    let limit = ((pool * (0.1 + 0.3 * intensity)).round() as usize).clamp(8, 420);
    let order = {
        let field: &TacticalMap = map;
        grow(field, origin, limit, random, |from, to| {
            let cell = cell_at(field, to.0, to.1)?;
            if !cell.passable || dry_only.contains(&to) || cell.elevation > base + 5 {
                return None;
            }
            // Вода идёт проёмами: стена и окно её держат.
            let barrier = match edge_kind(field, from, to) {
                Some((EdgeKind::Door, _, _)) => 0.3,
                Some((_, true, _)) => return None,
                _ => 0.0,
            };
            Some(0.6 + barrier + (cell.elevation - base).max(0) as f64 * 0.4)
        })
    };
    let water: HashSet<Cell> = order.iter().copied().collect();
    report.cells = order.len();
    let deep_until = (order.len() as f64 * 0.4) as usize;
    for (index, cell) in order.iter().enumerate() {
        let surrounded = SIDES.iter().all(|(dx, dy, _)| water.contains(&(cell.0 + dx, cell.1 + dy)));
        let cost = if index < deep_until && surrounded { 2.0 } else { 1.0 };
        let _ = set_cell(map, cell.0, cell.1, &CellPatch { surface: Some("water"), move_cost: Some(cost), ..CellPatch::default() });
    }
    // Предметы в воде: огонь гаснет, лёгкое опрокинуто, ковры и сор уносит.
    let mut doomed: HashSet<usize> = HashSet::new();
    for index in 0..map.props.len() {
        let prop = &map.props[index];
        if protected(prop) || prop.mount.is_some() {
            continue;
        }
        let own = prop_cells(prop);
        if own.is_empty() || !own.iter().any(|cell| water.contains(cell)) {
            continue;
        }
        let asset_id = prop.asset_id.clone();
        let key = asset_key(&asset_id);
        let loose_decal = asset_by_id(key).is_some_and(|asset| asset.kind == "decal" && asset.anchor == "center");
        if loose_decal || key.starts_with("rug") || matches!(key, "hide_rug" | "prayer_rug" | "straw_mat" | "bear_pelt" | "wolf_pelt") {
            if own.iter().all(|cell| water.contains(cell)) {
                doomed.insert(index);
            }
            continue;
        }
        let changed = if is(&LIGHTS, &asset_id) {
            set_prop_state(map, index, "burned")
        } else if is(&LIGHT_FURNITURE, &asset_id) && chance(random, 0.55) {
            set_prop_state(map, index, "toppled")
        } else {
            false
        };
        if changed {
            report.props_changed += 1;
        }
    }
    report.props_removed = remove_props(map, &doomed);
    *ground = Ground::survey(map);
    // Зелень на воде под открытым небом.
    let mut stamp = Stamp::new(map, "state-flooded");
    for cell in &order {
        if stamp.added >= 16 {
            break;
        }
        if ground.interior(map, *cell) || ground.occupied.contains(cell) || !chance(random, 0.09) {
            continue;
        }
        let asset = if chance(random, 0.5) { "lily_pads" } else { "reeds" };
        stamp.decal(map, ground, asset, *cell, random);
    }
    report.props_added = stamp.added;
    report
}

// --- запустение -------------------------------------------------------------

fn abandon(map: &mut TacticalMap, ground: &mut Ground, random: &mut SeedRandom, intensity: f64) -> PlaceStateReport {
    let mut report = PlaceStateReport::default();
    let force = 0.5 + intensity;
    let cells = all_cells(map);
    // Свет гаснет, съестное пропадает, лёгкое падает, хрупкое ломается.
    let mut doomed: HashSet<usize> = HashSet::new();
    for index in 0..map.props.len() {
        let prop = &map.props[index];
        if protected(prop) {
            continue;
        }
        let asset_id = prop.asset_id.clone();
        let hung = prop.mount.is_some();
        if is(&PERISHABLE, &asset_id) && !is(&LIGHTS, &asset_id) {
            if chance(random, 0.8) {
                doomed.insert(index);
            }
            continue;
        }
        let changed = if is(&LIGHTS, &asset_id) {
            set_prop_state(map, index, "burned")
        } else if !hung && is(&LIGHT_FURNITURE, &asset_id) && chance(random, 0.2 * force) {
            set_prop_state(map, index, "toppled")
        } else if !hung && is(&FRAGILE, &asset_id) && chance(random, 0.14 * force) {
            set_prop_state(map, index, "broken")
        } else {
            false
        };
        if changed {
            report.props_changed += 1;
        }
    }
    report.props_removed = remove_props(map, &doomed);
    *ground = Ground::survey(map);
    // Двери: часть распахнута, часть сорвана с петель.
    for door in &mut map.doors {
        if door.state != "closed" && door.state != "open" {
            continue;
        }
        let roll = random.next();
        let next = if roll < 0.14 * force {
            "broken"
        } else if roll < 0.4 * force {
            "open"
        } else {
            continue;
        };
        if door.state != next {
            door.state = next.into();
            report.doors_changed += 1;
        }
    }
    let mut stamp = Stamp::new(map, "state-abandoned");
    // Паутина в углах комнат.
    let mut webs = 0;
    for cell in &cells {
        if webs >= 28 {
            break;
        }
        if !ground.interior(map, *cell) || !ground.free(map, *cell) {
            continue;
        }
        let walls: Vec<bool> = SIDES.iter().map(|(dx, dy, _)| walled(map, *cell, (cell.0 + dx, cell.1 + dy))).collect();
        let Some(index) = (0..4).find(|index| walls[*index] && walls[(*index + 1) % 4]) else { continue };
        if chance(random, 0.35 + 0.4 * intensity) && stamp.on_wall(map, ground, "cobweb", *cell, SIDES[index].2) {
            webs += 1;
        }
    }
    // Сор на полу: трещины на камне, солома и бумага на дереве, листва у проёмов.
    let near_opening: HashSet<Cell> = map
        .edges()
        .filter(|edge| matches!(edge.kind, EdgeKind::Door | EdgeKind::Window))
        .flat_map(|edge| [(edge.x, edge.y), edge_neighbor(edge.x, edge.y, edge.dir)])
        .flat_map(|cell| (-1..=1).flat_map(move |dy| (-1..=1).map(move |dx| (cell.0 + dx, cell.1 + dy))))
        .collect();
    let mut litter = 0;
    for cell in &cells {
        if litter >= 48 {
            break;
        }
        if !ground.interior(map, *cell) || ground.occupied.contains(cell) || !passable(map, *cell) {
            continue;
        }
        let by_opening = near_opening.contains(cell);
        if !chance(random, if by_opening { 0.16 * force } else { 0.06 * force }) {
            continue;
        }
        let material = cell_at(map, cell.0, cell.1).map(|found| found.material).unwrap_or("stone");
        let choices: &[&str] = if by_opening {
            &["leaf_litter", "leaf_litter", "straw_scatter"]
        } else if matches!(material, "stone" | "marble") {
            &["floor_crack", "floor_crack", "floor_stain"]
        } else {
            &["straw_scatter", "paper_scatter", "floor_stain"]
        };
        if let Some(asset) = pick(random, choices) {
            if stamp.decal(map, ground, asset, *cell, random) {
                litter += 1;
            }
        }
    }
    // Снаружи: плющ по стенам и трава у порога.
    let mut ivy = 0;
    let mut weeds = 0;
    for cell in &cells {
        if ground.interior(map, *cell) || !passable(map, *cell) {
            continue;
        }
        let side = SIDES.iter().find(|(dx, dy, _)| {
            let next = (cell.0 + dx, cell.1 + dy);
            ground.interior(map, next) && walled(map, *cell, next)
        });
        let Some((_, _, side)) = side else { continue };
        if ivy < 18 && !ground.occupied.contains(cell) && chance(random, 0.2 * force) {
            let asset = if chance(random, 0.3) { "wall_ivy_wide" } else { "wall_ivy" };
            if stamp.on_wall(map, ground, asset, *cell, side) {
                ivy += 1;
            }
        } else if weeds < 24 && ground.free(map, *cell) && chance(random, 0.18 * force) {
            let asset = if chance(random, 0.5) { "grass_tuft" } else { "fern" };
            if stamp.decal(map, ground, asset, *cell, random) {
                weeds += 1;
            }
        }
    }
    report.cells = webs + litter + ivy + weeds;
    report.props_added = stamp.added;
    report
}

// --- захват -----------------------------------------------------------------

/// Сколько свободных клеток вокруг (квадрат 3×3).
fn clearance(map: &TacticalMap, ground: &Ground, cell: Cell) -> usize {
    (-1..=1).flat_map(|dy| (-1..=1).map(move |dx| (cell.0 + dx, cell.1 + dy))).filter(|near| ground.free(map, *near)).count()
}

fn occupy(map: &mut TacticalMap, ground: &mut Ground, random: &mut SeedRandom, intensity: f64, origin: Option<Cell>) -> PlaceStateReport {
    let mut report = PlaceStateReport::default();
    let cells = all_cells(map);
    let entry = ground.entry;
    let entry_zone = entry.and_then(|cell| cell_at(map, cell.0, cell.1).map(|found| found.zone.to_string()));
    let distance = |cell: Cell| entry.map(|from| (cell.0 - from.0).abs() + (cell.1 - from.1).abs()).unwrap_or(0);
    // Место лагеря: самая просторная комната не у входа; под открытым небом —
    // свободная поляна подальше от отряда.
    let center = origin.or_else(|| {
        let mut rooms: HashMap<String, Vec<Cell>> = HashMap::new();
        for cell in &cells {
            if ground.interior(map, *cell) && ground.free(map, *cell) && ground.open_reach.contains(cell) {
                let zone = cell_at(map, cell.0, cell.1).map(|found| found.zone.to_string()).unwrap_or_default();
                rooms.entry(zone).or_default().push(*cell);
            }
        }
        // Комната, где стоит отряд, считается на четверть меньше: лагерь в ней — только
        // если она заметно просторнее остальных (общий зал таверны).
        let weight = |zone: &String, free: &Vec<Cell>| if entry_zone.as_deref() == Some(zone.as_str()) { free.len() * 3 / 4 } else { free.len() };
        let mut ranked: Vec<(&String, &Vec<Cell>)> = rooms.iter().filter(|(_, free)| free.len() >= 9).collect();
        ranked.sort_by(|a, b| weight(b.0, b.1).cmp(&weight(a.0, a.1)).then(a.0.cmp(b.0)));
        let pool: Vec<Cell> = match ranked.first() {
            Some((_, free)) => (*free).clone(),
            None => cells.iter().copied().filter(|cell| ground.free(map, *cell) && ground.open_reach.contains(cell) && distance(*cell) >= 8).collect(),
        };
        let best = pool.iter().map(|cell| clearance(map, ground, *cell)).max()?;
        let open: Vec<Cell> = pool.iter().copied().filter(|cell| clearance(map, ground, *cell) == best).collect();
        let far = open.iter().map(|cell| distance(*cell)).max().unwrap_or(0);
        let choice: Vec<Cell> = open.into_iter().filter(|cell| distance(*cell) * 4 >= far * 3 && distance(*cell) >= 4).collect();
        pick(random, &choice)
    });
    let Some(center) = center else { return report };
    report.origin = Some(center);
    let zone = cell_at(map, center.0, center.1).map(|found| found.zone.to_string()).unwrap_or_default();
    let indoors = ground.interior(map, center);
    let in_camp = |map: &TacticalMap, cell: Cell| {
        if indoors {
            cell_at(map, cell.0, cell.1).is_some_and(|found| found.zone == zone)
        } else {
            reach(cell, center) <= 6
        }
    };
    let camp: Vec<Cell> = cells.iter().copied().filter(|cell| passable(map, *cell) && in_camp(map, *cell)).collect();
    report.cells = camp.len();
    let mut stamp = Stamp::new(map, "state-occupied");

    // Огонь в середине.
    stamp.furniture(map, ground, if indoors { "guard_brazier" } else { "campfire" }, center, None);
    // Спальники кольцом вокруг огня.
    let mut ring: Vec<Cell> = camp.iter().copied().filter(|cell| (2..=3).contains(&reach(*cell, center))).collect();
    let wanted = 3 + (intensity * 3.0).round() as usize;
    let mut beds = 0;
    while beds < wanted {
        let Some(cell) = draw(random, &mut ring) else { break };
        if ground.free(map, cell) && stamp.decal(map, ground, "bedroll_cluster", cell, random) {
            beds += 1;
        }
    }
    // Добыча, оружие и клетка — у стен лагеря.
    let mut wall_spots: Vec<(Cell, usize)> = Vec::new();
    for cell in &camp {
        for (index, (dx, dy, _)) in SIDES.iter().enumerate() {
            if ground.free(map, *cell) && walled(map, *cell, (cell.0 + dx, cell.1 + dy)) {
                wall_spots.push((*cell, index));
            }
        }
    }
    let mut stores: Vec<&str> = vec!["crate_stack", "ammo_crates", "weapon_rack", "barrel", "strongbox"];
    if intensity >= 0.5 {
        stores.push("iron_cage");
    }
    if !indoors {
        stores.push("scout_tent");
    }
    for asset in stores {
        let mut spots = wall_spots.clone();
        let mut placed = false;
        while !placed {
            let Some((cell, side)) = draw(random, &mut spots) else { break };
            placed = stamp.furniture(map, ground, asset, cell, Some(side));
        }
        if !placed && !indoors {
            // Под открытым небом стен нет — ставим возле огня.
            let mut near: Vec<Cell> = camp.iter().copied().filter(|cell| reach(*cell, center) == 3).collect();
            while !placed {
                let Some(cell) = draw(random, &mut near) else { break };
                placed = stamp.furniture(map, ground, asset, cell, None);
            }
        }
    }
    // Знамя на стене.
    let banner_spots: Vec<(Cell, usize)> = wall_spots.iter().copied().filter(|(cell, _)| !ground.occupied.contains(cell)).collect();
    if let Some((cell, side)) = pick(random, &banner_spots) {
        stamp.on_wall(map, ground, "banner", cell, SIDES[side].2);
    }
    // Рогатки у дверей лагеря: сбоку от прохода, не в нём.
    let doors: Vec<(Cell, Cell)> = map.doors.iter().map(|door| ((door.x, door.y), edge_neighbor(door.x, door.y, door.dir))).collect();
    let mut barriers = 0;
    for (a, b) in doors {
        let (inner, outer) = if in_camp(map, a) && !in_camp(map, b) {
            (a, b)
        } else if in_camp(map, b) && !in_camp(map, a) {
            (b, a)
        } else {
            continue;
        };
        let step = (inner.0 - outer.0, inner.1 - outer.1);
        let side = (step.1, step.0);
        let ahead = (inner.0 + step.0, inner.1 + step.1);
        for spot in [(ahead.0 + side.0, ahead.1 + side.1), (ahead.0 - side.0, ahead.1 - side.1)] {
            if barriers < 6 && in_camp(map, spot) && stamp.furniture(map, ground, "spiked_beam_barrier", spot, None) {
                barriers += 1;
            }
        }
    }
    // Мебель хозяев пошла на укрытия.
    for index in 0..map.props.len() {
        let prop = &map.props[index];
        if protected(prop) || prop.mount.is_some() || prop.id.starts_with("state-") {
            continue;
        }
        if !prop_cells(prop).iter().any(|cell| in_camp(map, *cell)) {
            continue;
        }
        let asset_id = prop.asset_id.clone();
        let topples = matches!(asset_key(&asset_id), "table_round" | "table_small" | "table_long" | "bench" | "chair" | "stool");
        if topples && chance(random, 0.25 + 0.3 * intensity) && set_prop_state(map, index, "toppled") {
            report.props_changed += 1;
        }
    }
    // Следы постоя.
    let mut mess = 0;
    let mut spots = camp.clone();
    while mess < 4 {
        let Some(cell) = draw(random, &mut spots) else { break };
        if !ground.free(map, cell) {
            continue;
        }
        if stamp.decal(map, ground, if mess % 2 == 0 { "wine_stain" } else { "bone_heap" }, cell, random) {
            mess += 1;
        }
    }
    // Где стоят хозяева лагеря.
    let mut posts: Vec<Cell> = camp.iter().copied().filter(|cell| (1..=3).contains(&reach(*cell, center)) && !ground.blocking.contains(cell) && !ground.reserved.contains(cell)).collect();
    let guards = 2 + (intensity * 2.0).round() as usize;
    let taken = map.spawn_points.iter().filter(|point| point.id.starts_with("state-occupied")).count();
    while report.spawn_points_added < guards {
        let Some(cell) = draw(random, &mut posts) else { break };
        let id = format!("state-occupied-enemy-{}", taken + report.spawn_points_added + 1);
        if add_spawn_point(map, &json!({ "id": id, "x": cell.0, "y": cell.1, "role": "enemy" })).is_ok() {
            report.spawn_points_added += 1;
        }
    }
    report.props_added = stamp.added;
    report
}
