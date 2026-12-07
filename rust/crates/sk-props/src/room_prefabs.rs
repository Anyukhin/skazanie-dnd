//! Заготовки комнат — каталог `data/room-prefabs-v1.json`.
//!
//! Перенесённого файла JS у модуля нет: это новый слой генерации карт
//! (решение владельца 2026-12-07). Заготовка — комната, придуманная целиком:
//! размер, обстановка по клеткам, утварь на опорах. Заготовки пишутся при
//! разработке, сервер проверяет каталог до приёма запросов
//! ([`check_room_prefab_catalog`]), а в игре генератор только подбирает
//! заготовку под готовую комнату ([`fit_room_prefab`]) — без модели.
//!
//! Координаты заготовки — клетки от левого верхнего угла комнаты, `y` растёт
//! вниз. Поворот предмета — как в `prop_placement`: 0° — лицом на юг (+y),
//! 90° — на запад, 180° — на север, 270° — на восток.
//!
//! Одна заготовка даёт восемь раскладок: четыре поворота и зеркало. Комнату
//! крупнее заготовки закрывает растяжение: в заготовке помечен разрез, куда
//! можно вставить пустые столбцы или строки.

use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use serde_json::{Map, Value};
use sk_core::content::{self, ContentError, ContentResult};
use sk_core::js;
use sk_scene_base::asset_registry::{asset_by_id, AssetEntry};
use sk_tactical::tactical_map::FLOOR_STYLES;

use crate::util::SeedRandom;

/// Путь каталога заготовок от корня репозитория.
pub const ROOM_PREFABS_FILE: &str = "data/room-prefabs-v1.json";

/// Значение поля `schema` каталога.
pub const ROOM_PREFABS_SCHEMA: &str = "skazanie:room-prefabs/v1";

const ROOM_PREFABS_SOURCE: &str = include_str!("../../../../data/room-prefabs-v1.json");

/// Наименьшая и наибольшая сторона заготовки в клетках.
const MIN_SIDE: i64 = 3;
const MAX_SIDE: i64 = 14;

/// Смещения утвари на общей клетке опоры, в долях клетки.
const SHARED_CELL_SLOTS: [(f64, f64); 4] = [(0.0, 0.0), (-0.22, -0.18), (0.22, 0.18), (-0.2, 0.2)];

/// Предметы без клетки, которые висят под потолком и опоры не просят.
const CEILING_HUNG: [&str; 1] = ["chandelier"];

/// Сторона комнаты.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Side {
    N,
    E,
    S,
    W,
}

impl Side {
    /// Все стороны по часовой стрелке от северной.
    pub const ALL: [Side; 4] = [Side::N, Side::E, Side::S, Side::W];

    pub fn parse(text: &str) -> Option<Side> {
        Some(match text {
            "n" => Side::N,
            "e" => Side::E,
            "s" => Side::S,
            "w" => Side::W,
            _ => return None,
        })
    }

    /// Запись стороны, как в `PropMount::Wall`.
    pub fn code(self) -> &'static str {
        match self {
            Side::N => "n",
            Side::E => "e",
            Side::S => "s",
            Side::W => "w",
        }
    }

    fn index(self) -> usize {
        match self {
            Side::N => 0,
            Side::E => 1,
            Side::S => 2,
            Side::W => 3,
        }
    }

    /// Сторона после поворота комнаты на `quarters` четвертей по часовой.
    fn turned(self, quarters: usize) -> Side {
        Side::ALL[(self.index() + quarters) % 4]
    }

    /// Сторона после зеркала по вертикальной оси (запад ↔ восток).
    fn mirrored(self) -> Side {
        match self {
            Side::E => Side::W,
            Side::W => Side::E,
            other => other,
        }
    }
}

/// Разрез растяжения: перед столбцом (строкой) `at` можно вставить до `max`
/// пустых столбцов (строк).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Stretch {
    pub at: i64,
    pub max: i64,
}

/// Предмет заготовки.
#[derive(Clone, Debug, PartialEq)]
pub struct PrefabProp {
    /// Имя внутри заготовки — на него ссылается `on` утвари.
    pub key: Option<String>,
    pub asset: String,
    /// Левая верхняя клетка следа; у утвари без следа — клетка, где она лежит.
    pub x: i64,
    pub y: i64,
    /// След в клетках уже с учётом поворота; у плоского штампа и утвари — 0×0.
    pub w: i64,
    pub h: i64,
    pub rotation: i64,
    /// Индекс предмета-опоры в списке заготовки.
    pub on: Option<usize>,
    /// Стена, на которой висит предмет.
    pub wall: Option<Side>,
    /// Мебель «к стене», сознательно поставленная посреди комнаты (скамьи
    /// рядами, лавка у стола).
    pub loose: bool,
}

/// Заготовка комнаты.
#[derive(Clone, Debug, PartialEq)]
pub struct RoomPrefab {
    pub id: String,
    /// Назначение комнаты из словаря `roles` каталога.
    pub role: String,
    /// Назначения зданий из словаря `uses`; пусто — годится любому.
    pub uses: Vec<String>,
    pub label: String,
    pub width: i64,
    pub height: i64,
    /// Покрытие пола, которое просит заготовка (подсказка генератору).
    pub floor: Option<String>,
    /// Стороны, которые должны быть наружными стенами (окно за столом).
    pub exterior: Vec<Side>,
    pub stretch_x: Option<Stretch>,
    pub stretch_y: Option<Stretch>,
    pub props: Vec<PrefabProp>,
}

/// Разобранный каталог.
#[derive(Clone, Debug, PartialEq)]
pub struct RoomPrefabCatalog {
    pub roles: Vec<String>,
    pub uses: Vec<String>,
    pub prefabs: Vec<RoomPrefab>,
}

fn fail(entry: &str, message: impl Into<String>) -> ContentError {
    ContentError::at(ROOM_PREFABS_FILE, entry, message)
}

fn known_keys(entry: &str, object: &Map<String, Value>, allowed: &[&str]) -> ContentResult<()> {
    match object.keys().find(|key| !allowed.contains(&key.as_str())) {
        Some(key) => Err(fail(entry, format!("неизвестное поле «{key}»"))),
        None => Ok(()),
    }
}

fn whole(entry: &str, value: Option<&Value>, name: &str) -> ContentResult<i64> {
    match value.and_then(Value::as_i64) {
        Some(number) => Ok(number),
        None => Err(fail(entry, format!("«{name}» — целое число"))),
    }
}

fn string_list(entry: &str, value: Option<&Value>, name: &str) -> ContentResult<Vec<String>> {
    let Some(value) = value else { return Ok(Vec::new()) };
    let Some(items) = value.as_array() else { return Err(fail(entry, format!("«{name}» — список строк"))) };
    let mut result = Vec::with_capacity(items.len());
    for item in items {
        match item.as_str() {
            Some(text) if !text.is_empty() => result.push(text.to_string()),
            _ => return Err(fail(entry, format!("«{name}» — список непустых строк"))),
        }
    }
    Ok(result)
}

fn parse_stretch(entry: &str, value: Option<&Value>, axis: &str, length: i64) -> ContentResult<Option<Stretch>> {
    let Some(value) = value else { return Ok(None) };
    let Some(object) = value.as_object() else { return Err(fail(entry, format!("«stretch.{axis}» — объект"))) };
    known_keys(entry, object, &["at", "max"])?;
    let at = whole(entry, object.get("at"), "stretch.at")?;
    let max = whole(entry, object.get("max"), "stretch.max")?;
    if at < 1 || at > length - 1 {
        return Err(fail(entry, format!("разрез «stretch.{axis}.at» лежит внутри комнаты: от 1 до {}", length - 1)));
    }
    if !(1..=8).contains(&max) {
        return Err(fail(entry, format!("«stretch.{axis}.max» — от 1 до 8")));
    }
    Ok(Some(Stretch { at, max }))
}

/// След предмета каталога после поворота: четверть меняет стороны местами.
fn turned_footprint(asset: &AssetEntry, rotation: i64) -> (i64, i64) {
    let (w, h) = (asset.base_footprint.w as i64, asset.base_footprint.h as i64);
    if rotation % 180 == 0 {
        (w, h)
    } else {
        (h, w)
    }
}

fn is_decal(asset: &AssetEntry) -> bool {
    asset.kind == "decal"
}

/// Клетки следа предмета; у предмета без следа — пусто.
fn cells_of(prop: &PrefabProp) -> impl Iterator<Item = (i64, i64)> + '_ {
    (0..prop.h).flat_map(move |dy| (0..prop.w).map(move |dx| (prop.x + dx, prop.y + dy)))
}

/// Вектор взгляда по повороту, как `facing_vector` расстановки.
fn facing(rotation: i64) -> (i64, i64) {
    match rotation.rem_euclid(360) / 90 {
        1 => (-1, 0),
        2 => (0, -1),
        3 => (1, 0),
        _ => (0, 1),
    }
}

fn parse_prefab(entry: &str, value: &Value, roles: &[String], uses: &[String]) -> ContentResult<RoomPrefab> {
    let Some(object) = value.as_object() else { return Err(fail(entry, "заготовка — объект")) };
    known_keys(entry, object, &["id", "role", "uses", "label", "size", "floor", "exterior", "stretch", "props"])?;
    let id = content::required_str(ROOM_PREFABS_FILE, value, "id", entry)?.to_string();
    let role = content::required_str(ROOM_PREFABS_FILE, value, "role", entry)?.to_string();
    if !roles.contains(&role) {
        return Err(fail(entry, format!("назначения «{role}» нет в словаре roles")));
    }
    let label = content::required_str(ROOM_PREFABS_FILE, value, "label", entry)?.to_string();
    let prefab_uses = string_list(entry, object.get("uses"), "uses")?;
    if let Some(unknown) = prefab_uses.iter().find(|item| !uses.contains(item)) {
        return Err(fail(entry, format!("назначения здания «{unknown}» нет в словаре uses")));
    }
    let size = object.get("size").and_then(Value::as_array).filter(|items| items.len() == 2);
    let Some(size) = size else { return Err(fail(entry, "«size» — [ширина, глубина]")) };
    let width = whole(entry, size.first(), "size")?;
    let height = whole(entry, size.get(1), "size")?;
    if !(MIN_SIDE..=MAX_SIDE).contains(&width) || !(MIN_SIDE..=MAX_SIDE).contains(&height) {
        return Err(fail(entry, format!("сторона комнаты — от {MIN_SIDE} до {MAX_SIDE} клеток")));
    }
    let floor = match object.get("floor") {
        None => None,
        Some(Value::String(text)) if FLOOR_STYLES.contains(&text.as_str()) => Some(text.clone()),
        Some(_) => return Err(fail(entry, format!("«floor» — рисунок пола: {}", FLOOR_STYLES.join(", ")))),
    };
    let mut exterior = Vec::new();
    for code in string_list(entry, object.get("exterior"), "exterior")? {
        let Some(side) = Side::parse(&code) else { return Err(fail(entry, format!("сторона «{code}»: n, e, s или w"))) };
        if !exterior.contains(&side) {
            exterior.push(side);
        }
    }
    let (stretch_x, stretch_y) = match object.get("stretch") {
        None => (None, None),
        Some(Value::Object(stretch)) => {
            known_keys(entry, stretch, &["x", "y"])?;
            (parse_stretch(entry, stretch.get("x"), "x", width)?, parse_stretch(entry, stretch.get("y"), "y", height)?)
        }
        Some(_) => return Err(fail(entry, "«stretch» — объект")),
    };

    let Some(items) = object.get("props").and_then(Value::as_array) else { return Err(fail(entry, "«props» — список предметов")) };
    if items.is_empty() {
        return Err(fail(entry, "заготовка без предметов"));
    }
    // Первый проход — предметы без ссылок; второй связывает утварь с опорой.
    let mut props: Vec<PrefabProp> = Vec::with_capacity(items.len());
    let mut wanted: Vec<Option<String>> = Vec::with_capacity(items.len());
    let mut keys: HashMap<String, usize> = HashMap::new();
    for (index, item) in items.iter().enumerate() {
        let at = format!("{entry}.props[{index}]");
        let Some(record) = item.as_object() else { return Err(fail(&at, "предмет — объект")) };
        known_keys(&at, record, &["id", "asset", "at", "rot", "on", "wall", "loose"])?;
        let asset_id = content::required_str(ROOM_PREFABS_FILE, item, "asset", &at)?;
        let Some(asset) = asset_by_id(asset_id) else { return Err(fail(&at, format!("предмета «{asset_id}» нет в каталоге ассетов"))) };
        let rotation = match record.get("rot") {
            None => 0,
            value => whole(&at, value, "rot")?,
        };
        if ![0, 90, 180, 270].contains(&rotation) {
            return Err(fail(&at, "«rot» — 0, 90, 180 или 270"));
        }
        let cell = record.get("at").and_then(Value::as_array).filter(|cell| cell.len() == 2);
        let Some(cell) = cell else { return Err(fail(&at, "«at» — [x, y]")) };
        let (x, y) = (whole(&at, cell.first(), "at")?, whole(&at, cell.get(1), "at")?);
        let (w, h) = turned_footprint(asset, rotation);
        let (reach_x, reach_y) = (x + w.max(1), y + h.max(1));
        if x < 0 || y < 0 || reach_x > width || reach_y > height {
            return Err(fail(&at, format!("«{asset_id}» выходит за комнату {width}×{height}")));
        }
        let wall = match record.get("wall") {
            None => None,
            Some(Value::String(code)) => match Side::parse(code) {
                Some(side) => Some(side),
                None => return Err(fail(&at, format!("сторона «{code}»: n, e, s или w"))),
            },
            Some(_) => return Err(fail(&at, "«wall» — n, e, s или w")),
        };
        let loose = match record.get("loose") {
            None => false,
            Some(Value::Bool(flag)) => *flag,
            Some(_) => return Err(fail(&at, "«loose» — true или false")),
        };
        let on = match record.get("on") {
            None => None,
            Some(Value::String(key)) if !key.is_empty() => Some(key.clone()),
            Some(_) => return Err(fail(&at, "«on» — имя предмета-опоры")),
        };
        let key = match record.get("id") {
            None => None,
            Some(Value::String(key)) if !key.is_empty() => {
                if keys.insert(key.clone(), index).is_some() {
                    return Err(fail(&at, format!("имя «{key}» повторяется")));
                }
                Some(key.clone())
            }
            Some(_) => return Err(fail(&at, "«id» — непустая строка")),
        };
        props.push(PrefabProp { key, asset: asset_id.to_string(), x, y, w, h, rotation, on: None, wall, loose });
        wanted.push(on);
    }
    for (index, on) in wanted.into_iter().enumerate() {
        let Some(key) = on else { continue };
        let at = format!("{entry}.props[{index}]");
        let Some(&target) = keys.get(&key) else { return Err(fail(&at, format!("опоры «{key}» в заготовке нет"))) };
        props[index].on = Some(target);
    }

    let prefab = RoomPrefab { id, role, uses: prefab_uses, label, width, height, floor, exterior, stretch_x, stretch_y, props };
    check_layout(entry, &prefab)?;
    Ok(prefab)
}

/// Клетки, занятые мебелью, которая держит шаг.
fn blocked_cells(prefab: &RoomPrefab) -> HashSet<(i64, i64)> {
    prefab.props.iter().filter(|prop| asset_by_id(&prop.asset).is_some_and(|asset| asset.blocks_move)).flat_map(cells_of).collect()
}

/// Проверки раскладки: следы не пересекаются, мебель у стены стоит к ней
/// спиной, утварь лежит на опоре, по комнате можно пройти, разрез растяжения
/// не режет предметы.
fn check_layout(entry: &str, prefab: &RoomPrefab) -> ContentResult<()> {
    let (width, height) = (prefab.width, prefab.height);
    let mut taken: HashMap<(i64, i64), usize> = HashMap::new();
    for (index, prop) in prefab.props.iter().enumerate() {
        let at = format!("{entry}.props[{index}]");
        let Some(asset) = asset_by_id(&prop.asset) else { continue };
        let flat = prop.w == 0 || prop.h == 0;
        if !flat && !is_decal(asset) {
            for cell in cells_of(prop) {
                if let Some(other) = taken.insert(cell, index) {
                    return Err(fail(&at, format!("«{}» стоит на клетке [{}, {}] предмета «{}»", prop.asset, cell.0, cell.1, prefab.props[other].asset)));
                }
            }
        }
        match prop.on {
            Some(target) => {
                let support = &prefab.props[target];
                if !flat {
                    return Err(fail(&at, format!("«{}» занимает клетку и на опору не ставится", prop.asset)));
                }
                if support.on.is_some() || support.w == 0 || support.h == 0 {
                    return Err(fail(&at, format!("опора «{}» сама не стоит на полу", support.asset)));
                }
                if !cells_of(support).any(|cell| cell == (prop.x, prop.y)) {
                    return Err(fail(&at, format!("«{}» лежит мимо опоры «{}»", prop.asset, support.asset)));
                }
            }
            None if flat && !is_decal(asset) && !CEILING_HUNG.contains(&prop.asset.as_str()) && prop.wall.is_none() => {
                return Err(fail(&at, format!("утварь «{}» без клетки лежит на опоре: нужно поле «on»", prop.asset)));
            }
            None if flat && asset.anchor == "wall" && prop.wall.is_none() => {
                return Err(fail(&at, format!("«{}» висит на стене: нужно поле «wall»", prop.asset)));
            }
            None => {}
        }
        if let Some(side) = prop.wall {
            let touches = match side {
                Side::N => prop.y == 0,
                Side::S => prop.y + prop.h.max(1) == height,
                Side::W => prop.x == 0,
                Side::E => prop.x + prop.w.max(1) == width,
            };
            if !touches {
                return Err(fail(&at, format!("«{}» висит на стене «{}», но стоит не у неё", prop.asset, side.code())));
            }
        } else if !flat && !prop.loose && (asset.anchor == "wall" || asset.anchor == "corner") {
            // Спиной к стене: за спиной предмета — край комнаты.
            let (dx, dy) = facing(prop.rotation);
            let backed = match (dx, dy) {
                (0, 1) => prop.y == 0,
                (0, -1) => prop.y + prop.h == height,
                (1, 0) => prop.x == 0,
                _ => prop.x + prop.w == width,
            };
            if !backed {
                return Err(fail(&at, format!("«{}» ставится спиной к стене: при повороте {} за ним не стена", prop.asset, prop.rotation)));
            }
        }
        for (axis, stretch, start, span) in [("x", prefab.stretch_x, prop.x, prop.w), ("y", prefab.stretch_y, prop.y, prop.h)] {
            let Some(stretch) = stretch else { continue };
            if start < stretch.at && start + span > stretch.at {
                return Err(fail(&at, format!("разрез растяжения по {axis} режет «{}»", prop.asset)));
            }
        }
    }

    let blocked = blocked_cells(prefab);
    let free: Vec<(i64, i64)> = (0..height).flat_map(|y| (0..width).map(move |x| (x, y))).filter(|cell| !blocked.contains(cell)).collect();
    let Some(&start) = free.first() else { return Err(fail(entry, "в комнате нет свободной клетки")) };
    let mut seen: HashSet<(i64, i64)> = HashSet::from([start]);
    let mut queue = vec![start];
    while let Some((x, y)) = queue.pop() {
        for next in [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)] {
            if next.0 >= 0 && next.1 >= 0 && next.0 < width && next.1 < height && !blocked.contains(&next) && seen.insert(next) {
                queue.push(next);
            }
        }
    }
    if seen.len() != free.len() {
        return Err(fail(entry, format!("мебель отрезает часть комнаты: достижимо {} из {} свободных клеток", seen.len(), free.len())));
    }
    let door_cells = free.iter().filter(|(x, y)| *x == 0 || *y == 0 || *x == width - 1 || *y == height - 1).filter(|cell| !taken.contains_key(cell)).count();
    if door_cells < 2 {
        return Err(fail(entry, "у стен нет двух свободных клеток под двери"));
    }
    // Свободных клеток — не меньше трети: комната обставлена, но не забита.
    if free.len() * 3 < (width * height) as usize {
        return Err(fail(entry, "мебель занимает больше двух третей комнаты"));
    }
    Ok(())
}

/// Разбор каталога из текста (для тестов на сломанных копиях).
pub fn parse_room_prefab_catalog(source: &str) -> ContentResult<RoomPrefabCatalog> {
    let root = content::parse_json(ROOM_PREFABS_FILE, source)?;
    content::root_str(ROOM_PREFABS_FILE, &root, "schema", ROOM_PREFABS_SCHEMA)?;
    let object = content::root_object(ROOM_PREFABS_FILE, &root)?;
    known_keys("корень", object, &["schema", "description", "roles", "uses", "prefabs"])?;
    let roles = string_list("корень", object.get("roles"), "roles")?;
    let uses = string_list("корень", object.get("uses"), "uses")?;
    if roles.is_empty() || uses.is_empty() {
        return Err(fail("корень", "словари roles и uses не пусты"));
    }
    let mut ids = HashSet::new();
    let mut prefabs = Vec::new();
    for (index, value) in content::array_field(ROOM_PREFABS_FILE, &root, "prefabs")?.iter().enumerate() {
        let id = value.get("id").and_then(Value::as_str).unwrap_or("");
        let entry = if id.is_empty() { format!("prefabs[{index}]") } else { format!("prefabs.{id}") };
        let prefab = parse_prefab(&entry, value, &roles, &uses)?;
        if !ids.insert(prefab.id.clone()) {
            return Err(fail(&entry, "id заготовки повторяется"));
        }
        prefabs.push(prefab);
    }
    if prefabs.is_empty() {
        return Err(fail("корень", "каталог без заготовок"));
    }
    Ok(RoomPrefabCatalog { roles, uses, prefabs })
}

static PARSED: LazyLock<ContentResult<RoomPrefabCatalog>> = LazyLock::new(|| parse_room_prefab_catalog(ROOM_PREFABS_SOURCE));

/// Проверка встроенного каталога (сервер зовёт её до приёма запросов).
pub fn check_room_prefab_catalog() -> ContentResult<()> {
    PARSED.as_ref().map(|_| ()).map_err(Clone::clone)
}

/// Встроенный каталог. Сломанный каталог ловит проверка при старте сервера,
/// здесь он читается пустым — генератор тогда обставляет комнату по правилам.
pub fn room_prefabs() -> &'static [RoomPrefab] {
    match PARSED.as_ref() {
        Ok(catalog) => &catalog.prefabs,
        Err(_) => &[],
    }
}

/// Комната, под которую подбирается заготовка.
#[derive(Clone, Debug)]
pub struct RoomSlot<'a> {
    pub role: &'a str,
    /// Назначение здания (`manor`, `tavern`…); пусто — без отбора по зданию.
    pub building_use: &'a str,
    pub width: i64,
    pub height: i64,
    /// Клетки комнаты у дверей, в координатах комнаты.
    pub doors: &'a [(i64, i64)],
    /// Клетки комнаты у окон: высокая мебель, закрывающая обзор, там не
    /// встаёт (аудит карты `PROP_BLOCKS_WINDOW`).
    pub windows: &'a [(i64, i64)],
    /// Клетки прямоугольника, которые комнате не принадлежат (угол, отданный
    /// соседу тонкой стеной): там ничего не стоит и не лежит.
    pub outside: &'a [(i64, i64)],
    /// Наружные стены в порядке [`Side::ALL`]: север, восток, юг, запад.
    pub exterior: [bool; 4],
}

/// Предмет подобранной заготовки в координатах комнаты.
#[derive(Clone, Debug, PartialEq)]
pub struct FitProp {
    pub asset: String,
    pub x: i64,
    pub y: i64,
    pub w: i64,
    pub h: i64,
    pub rotation: i64,
    /// Индекс опоры в списке предметов подбора.
    pub on: Option<usize>,
    pub wall: Option<Side>,
}

/// Итог подбора.
#[derive(Clone, Debug, PartialEq)]
pub struct PrefabFit {
    pub prefab_id: String,
    /// Номер раскладки: поворот на `variant % 4` четвертей, с 4 — зеркало.
    pub variant: usize,
    pub floor: Option<String>,
    pub props: Vec<FitProp>,
}

/// Раскладка заготовки: поворот на `quarters` четвертей по часовой после
/// необязательного зеркала.
struct Layout {
    width: i64,
    height: i64,
    exterior: Vec<Side>,
    stretch_x: Option<Stretch>,
    stretch_y: Option<Stretch>,
    props: Vec<FitProp>,
}

fn layout_of(prefab: &RoomPrefab, variant: usize) -> Layout {
    let (mirror, quarters) = (variant >= 4, variant % 4);
    let mut layout = Layout {
        width: prefab.width,
        height: prefab.height,
        exterior: prefab.exterior.clone(),
        stretch_x: prefab.stretch_x,
        stretch_y: prefab.stretch_y,
        props: prefab.props.iter().map(|prop| FitProp { asset: prop.asset.clone(), x: prop.x, y: prop.y, w: prop.w, h: prop.h, rotation: prop.rotation, on: prop.on, wall: prop.wall }).collect(),
    };
    if mirror {
        let width = layout.width;
        for prop in &mut layout.props {
            prop.x = width - (prop.x + prop.w.max(1));
            prop.rotation = (360 - prop.rotation) % 360;
            prop.wall = prop.wall.map(Side::mirrored);
        }
        layout.exterior = layout.exterior.iter().map(|side| side.mirrored()).collect();
        layout.stretch_x = layout.stretch_x.map(|stretch| Stretch { at: width - stretch.at, max: stretch.max });
    }
    for _ in 0..quarters {
        // Четверть по часовой: клетка (x, y) комнаты W×H уходит в (H − 1 − y, x).
        let height = layout.height;
        for prop in &mut layout.props {
            let (x, y, w, h) = (prop.x, prop.y, prop.w, prop.h);
            prop.x = height - (y + h.max(1));
            prop.y = x;
            prop.w = h;
            prop.h = w;
            prop.rotation = (prop.rotation + 90) % 360;
            prop.wall = prop.wall.map(|side| side.turned(1));
        }
        layout.exterior = layout.exterior.iter().map(|side| side.turned(1)).collect();
        let (stretch_x, stretch_y) = (layout.stretch_x, layout.stretch_y);
        layout.stretch_x = stretch_y.map(|stretch| Stretch { at: height - stretch.at, max: stretch.max });
        layout.stretch_y = stretch_x;
        std::mem::swap(&mut layout.width, &mut layout.height);
    }
    layout
}

/// Во сколько раз по стороне заготовку можно растянуть разрезом, числитель и
/// знаменатель: 3/2. Дальше её вещи расходятся по углам и пол пустеет —
/// лучше прежняя расстановка, чем пять вещей по углам зала (ведущий, 2026-12-07).
pub const MAX_STRETCH_RATIO: (i64, i64) = (3, 2);

/// Растягивает раскладку до размера комнаты; `None` — не дотянуть.
fn stretched(mut layout: Layout, width: i64, height: i64) -> Option<Layout> {
    let (extra_x, extra_y) = (width - layout.width, height - layout.height);
    let (ratio, base) = MAX_STRETCH_RATIO;
    if width * base > layout.width * ratio || height * base > layout.height * ratio {
        return None;
    }
    if extra_x < 0 || extra_y < 0 {
        return None;
    }
    if extra_x > 0 {
        let stretch = layout.stretch_x.filter(|stretch| stretch.max >= extra_x)?;
        for prop in layout.props.iter_mut().filter(|prop| prop.x >= stretch.at) {
            prop.x += extra_x;
        }
        layout.width = width;
    }
    if extra_y > 0 {
        let stretch = layout.stretch_y.filter(|stretch| stretch.max >= extra_y)?;
        for prop in layout.props.iter_mut().filter(|prop| prop.y >= stretch.at) {
            prop.y += extra_y;
        }
        layout.height = height;
    }
    Some(layout)
}

/// Подходит ли раскладка комнате: наружные стены на месте, у дверей свободно.
fn suits(layout: &Layout, slot: &RoomSlot) -> bool {
    if layout.exterior.iter().any(|side| !slot.exterior[side.index()]) {
        return false;
    }
    for &(x, y) in slot.doors {
        if x < 0 || y < 0 || x >= layout.width || y >= layout.height {
            return false;
        }
        for prop in &layout.props {
            let Some(asset) = asset_by_id(&prop.asset) else { return false };
            let flat = prop.w == 0 || prop.h == 0;
            // У двери не стоит мебель и не висит настенное.
            if !flat && !is_decal(asset) && x >= prop.x && x < prop.x + prop.w && y >= prop.y && y < prop.y + prop.h {
                return false;
            }
            if prop.wall.is_some() && (prop.x, prop.y) == (x, y) {
                return false;
            }
        }
    }
    for &(x, y) in slot.outside {
        let covers = |prop: &FitProp| {
            if prop.w == 0 || prop.h == 0 {
                (prop.x, prop.y) == (x, y)
            } else {
                x >= prop.x && x < prop.x + prop.w && y >= prop.y && y < prop.y + prop.h
            }
        };
        if layout.props.iter().any(covers) {
            return false;
        }
    }
    for &(x, y) in slot.windows {
        for prop in &layout.props {
            let Some(asset) = asset_by_id(&prop.asset) else { return false };
            let flat = prop.w == 0 || prop.h == 0;
            // Шкаф перед окном заслоняет свет; настенное не висит на окне.
            if !flat && asset.blocks_sight && x >= prop.x && x < prop.x + prop.w && y >= prop.y && y < prop.y + prop.h {
                return false;
            }
            if prop.wall.is_some() && (prop.x, prop.y) == (x, y) {
                return false;
            }
        }
    }
    true
}

/// Подбирает заготовку комнате из списка `prefabs`. Среди подходящих
/// раскладок выбор детерминирован сидом. `None` — подходящей заготовки нет:
/// комнату обставляет прежняя расстановка по правилам.
pub fn fit_room_prefab_from(prefabs: &[RoomPrefab], slot: &RoomSlot, seed: &str) -> Option<PrefabFit> {
    let chosen: Vec<&RoomPrefab> = prefabs.iter().collect();
    fit_room_prefab_among(&chosen, slot, seed)
}

/// [`fit_room_prefab_from`] по отобранным заготовкам: генератор зданий
/// заранее оставляет только те, что несут обязательную мебель комнаты.
pub fn fit_room_prefab_among(prefabs: &[&RoomPrefab], slot: &RoomSlot, seed: &str) -> Option<PrefabFit> {
    let mut fits: Vec<(usize, usize, Layout)> = Vec::new();
    for (index, prefab) in prefabs.iter().enumerate() {
        if prefab.role != slot.role {
            continue;
        }
        if !slot.building_use.is_empty() && !prefab.uses.is_empty() && !prefab.uses.iter().any(|item| item == slot.building_use) {
            continue;
        }
        let mut seen: Vec<Vec<FitProp>> = Vec::new();
        for variant in 0..8 {
            let Some(layout) = stretched(layout_of(prefab, variant), slot.width, slot.height) else { continue };
            if !suits(&layout, slot) {
                continue;
            }
            // Симметричная заготовка даёт одинаковые раскладки — вес не множим.
            if seen.contains(&layout.props) {
                continue;
            }
            seen.push(layout.props.clone());
            fits.push((index, variant, layout));
        }
    }
    if fits.is_empty() {
        return None;
    }
    let mut random = SeedRandom::new(&format!("{seed}:room-prefab:{}:{}x{}", slot.role, slot.width, slot.height));
    let pick = ((random.next() * fits.len() as f64).floor() as usize).min(fits.len() - 1);
    let (index, variant, layout) = fits.swap_remove(pick);
    let prefab = prefabs[index];
    Some(PrefabFit { prefab_id: prefab.id.clone(), variant, floor: prefab.floor.clone(), props: layout.props })
}

/// [`fit_room_prefab_from`] по встроенному каталогу.
pub fn fit_room_prefab(slot: &RoomSlot, seed: &str) -> Option<PrefabFit> {
    fit_room_prefab_from(room_prefabs(), slot, seed)
}

/// Записи предметов для `tactical_map::add_prop`: комната лежит левым верхним
/// углом в клетке `origin` карты, идентификаторы — `<id_prefix>-<номер>-<ассет>`.
/// Порядок — порядок заготовки: опора всегда раньше своей утвари.
pub fn prefab_prop_values(fit: &PrefabFit, origin: (i64, i64), id_prefix: &str) -> Vec<Value> {
    let ids: Vec<String> = fit.props.iter().enumerate().map(|(index, prop)| format!("{id_prefix}-{}-{}", index + 1, prop.asset)).collect();
    let mut shared: HashMap<(i64, i64), usize> = HashMap::new();
    let mut values = Vec::with_capacity(fit.props.len());
    for (index, prop) in fit.props.iter().enumerate() {
        let Some(asset) = asset_by_id(&prop.asset) else { continue };
        let flat = prop.w == 0 || prop.h == 0;
        let (mut x, mut y) = (origin.0 as f64 + prop.x as f64 + prop.w.max(1) as f64 / 2.0, origin.1 as f64 + prop.y as f64 + prop.h.max(1) as f64 / 2.0);
        if prop.on.is_some() {
            let slot = shared.entry((prop.x, prop.y)).or_insert(0);
            let (dx, dy) = SHARED_CELL_SLOTS[*slot % SHARED_CELL_SLOTS.len()];
            *slot += 1;
            x += dx;
            y += dy;
        }
        let span = asset.scale_range.max - asset.scale_range.min;
        let scale = js::parse_number(&js::to_fixed(asset.scale_range.min + span / 2.0, 3));
        let footprint: Vec<Value> = if flat {
            Vec::new()
        } else {
            (0..prop.h).flat_map(|dy| (0..prop.w).map(move |dx| (dx, dy))).map(|(dx, dy)| serde_json::json!({ "x": origin.0 + prop.x + dx, "y": origin.1 + prop.y + dy })).collect()
        };
        let mut record = Map::new();
        record.insert("id".into(), Value::String(ids[index].clone()));
        record.insert("assetId".into(), Value::String(asset.id.clone()));
        record.insert("x".into(), js::num(x));
        record.insert("y".into(), js::num(y));
        record.insert("rotation".into(), js::num(prop.rotation as f64));
        record.insert("scale".into(), js::num(scale));
        record.insert("footprint".into(), Value::Array(footprint));
        record.insert("zOrder".into(), Value::from(if prop.on.is_some() { 1 } else { 0 }));
        if let Some(target) = prop.on {
            record.insert("mount".into(), serde_json::json!({ "kind": "surface", "propId": ids[target] }));
        } else if let Some(side) = prop.wall {
            record.insert("mount".into(), serde_json::json!({ "kind": "wall", "side": side.code() }));
        }
        record.insert("blocksMove".into(), Value::Bool(asset.blocks_move));
        record.insert("blocksSight".into(), Value::Bool(asset.blocks_sight));
        record.insert("cover".into(), Value::String(asset.cover.clone()));
        record.insert("destructible".into(), Value::Bool(asset.destructible));
        record.insert("hp".into(), js::num(asset.hp));
        record.insert("interactive".into(), Value::Bool(asset.interactive));
        values.push(Value::Object(record));
    }
    values
}
