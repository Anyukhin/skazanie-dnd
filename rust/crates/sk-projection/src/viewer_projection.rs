//! Перенос `server/viewer-projection.mjs` — единственного источника того, что
//! игрок вправе видеть (`AGENTS.md` §4–§5).
//!
//! Модуль принимает внутреннее состояние кампании (рыхлый JSON, которому нельзя
//! доверять по форме) и сужает его до того, что видно зрителю: комната
//! ([`campaign_state_for_viewer`]), события ([`mechanics_for_viewer`]), разбор
//! хода ([`turn_explanation_for_viewer`]), итог команды
//! ([`turn_result_for_viewer`]), переход сцены ([`scene_transition_for_viewer`]),
//! а также публичные формы сцены, тактической карты, карты мира, приключения,
//! врага и встречи.
//!
//! Отличия от JS — только там, где JS не может вести себя иначе на JSON:
//! - кэш проекции карты по объекту (`WeakMap`) не переносится: проекция чистая,
//!   итог тот же;
//! - `TypeError` JS на мусорном входе (`null` вместо объекта, `.map` у
//!   не-массива) — [`ProjectionError`] с именем `TypeError`; текст — описание
//!   для людей, а не текст V8;
//! - ключи `Object.prototype` (`constructor`, `toString`, …) как идентификаторы
//!   врагов, владельцев и событий считаются обычными неизвестными ключами;
//!   ключ `__proto__` в объекте, который JS собирает присваиванием, не
//!   вставляется (в JS это сеттер прототипа);
//! - `slice(0, n)` считает единицы UTF-16, как JS; суррогатная пара, которую JS
//!   разрезал бы пополам, отбрасывается целиком (строка Rust не держит
//!   одиночный суррогат);
//! - подсветка областей в событиях использует исследованные клетки из
//!   `scene.cells`, даже если вне боя видна вся освещённая галерея Штормберга.

use std::collections::{HashMap, HashSet};
use std::fmt;

use serde_json::{json, Map, Value};
use sk_core::indexmap::IndexSet;
use sk_core::{hash, js, re, text};
use sk_rules::combat::observations::{concealed, observed_immunities, OBSERVED_IMMUNITIES};
use sk_rules::tactical_geometry::Scene;
use sk_tactical::tactical_map::{self as tmap, PropMount, TacticalMap, TacticalMapError, TacticalProp};

mod audience;
mod guard_inquiry;
mod guard_case;
mod street;
pub use street::unavailable as street_resident_unavailable;
mod impressions;
mod item_refs;
pub use guard_inquiry::guard_escape_to;
mod table;
mod enemy_sight;
use enemy_sight::EnemySight;
mod metric_path;

// --- ошибки ------------------------------------------------------------------------

/// Исключение, которое JS пропустил бы наружу: `TypeError` на мусорном входе
/// или ошибка соседнего модуля (`LootContainerError`, `TacticalMapError`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectionError {
    pub name: String,
    pub code: Option<String>,
    pub message: String,
}

impl ProjectionError {
    fn type_error(message: impl Into<String>) -> Self {
        Self { name: "TypeError".into(), code: None, message: message.into() }
    }

    fn null_read(key: &str) -> Self {
        Self::type_error(format!("Cannot read properties of null (reading '{key}')"))
    }

    fn not_function(what: &str, method: &str) -> Self {
        Self::type_error(format!("{what}.{method} is not a function"))
    }
}

impl fmt::Display for ProjectionError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.name, self.message)
    }
}

impl std::error::Error for ProjectionError {}

impl From<TacticalMapError> for ProjectionError {
    fn from(error: TacticalMapError) -> Self {
        Self { name: error.name.to_string(), code: Some(error.code), message: error.message }
    }
}

impl From<sk_tactical::action_hints::ActionHintsError> for ProjectionError {
    fn from(error: sk_tactical::action_hints::ActionHintsError) -> Self {
        Self::type_error(error.message)
    }
}

impl From<sk_director::loot_containers::LootContainerError> for ProjectionError {
    fn from(error: sk_director::loot_containers::LootContainerError) -> Self {
        Self { name: error.name.to_string(), code: error.code, message: error.message }
    }
}

pub type ProjectionResult<T> = Result<T, ProjectionError>;
type R<T> = ProjectionResult<T>;

// --- помощники приведения ------------------------------------------------------------

/// `value?.[key]` — поле есть только у объекта.
fn get<'a>(value: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    value.and_then(Value::as_object).and_then(|map| map.get(key))
}

/// `a ?? b`.
fn coalesce<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> Option<&'a Value> {
    if js::present(a) {
        a
    } else {
        b
    }
}

/// `value === 'text'`.
fn is_str(value: Option<&Value>, expected: &str) -> bool {
    matches!(value, Some(Value::String(text)) if text == expected)
}

/// `typeof value === 'object' && value !== null` (объект или массив).
fn objectish(value: Option<&Value>) -> bool {
    matches!(value, Some(Value::Object(_) | Value::Array(_)))
}

fn plain(value: Option<&Value>) -> Option<&Map<String, Value>> {
    value.and_then(Value::as_object)
}

/// `Array.isArray(value) ? value : []`.
fn arr(value: Option<&Value>) -> &[Value] {
    match value {
        Some(Value::Array(items)) => items,
        _ => &[],
    }
}

/// `(value ?? []).map(...)`: не-массив вместо массива — `TypeError` JS.
fn list_or_empty<'a>(value: Option<&'a Value>, what: &str) -> R<&'a [Value]> {
    match value {
        None | Some(Value::Null) => Ok(&[]),
        Some(Value::Array(items)) => Ok(items),
        Some(_) => Err(ProjectionError::not_function(what, "map")),
    }
}

/// `{ ...value }`: объект — копия, массив и строка — индексы, прочее — пусто.
fn spread_any(value: Option<&Value>) -> Map<String, Value> {
    match value {
        Some(Value::Object(map)) => map.clone(),
        Some(Value::Array(items)) => items.iter().enumerate().map(|(index, item)| (index.to_string(), item.clone())).collect(),
        Some(Value::String(text)) => text.chars().enumerate().map(|(index, ch)| (index.to_string(), Value::String(ch.to_string()))).collect(),
        _ => Map::new(),
    }
}

/// `Object.entries(value)` для рыхлого значения.
fn entries_any(value: Option<&Value>) -> Vec<(String, Value)> {
    match value {
        Some(Value::Object(map)) => js::entries(map).into_iter().map(|(key, value)| (key.clone(), value.clone())).collect(),
        other => spread_any(other).into_iter().collect(),
    }
}

/// `text.slice(0, units)` по единицам UTF-16.
fn head16(text: &str, units: usize) -> String {
    let mut taken = 0;
    let mut out = String::new();
    for ch in text.chars() {
        taken += ch.len_utf16();
        if taken > units {
            break;
        }
        out.push(ch);
    }
    out
}

/// `text(value, maximum)`: `String(value ?? '').normalize('NFKC').trim().slice(0, maximum)`.
fn text_of(value: Option<&Value>, maximum: usize) -> String {
    head16(text::trim(&text::nfkc(&js::s(value))), maximum)
}

fn text_value(value: Option<&Value>, maximum: usize) -> Value {
    Value::String(text_of(value, maximum))
}

/// `integer(value, fallback)`.
fn integer(value: Option<&Value>, fallback: i64) -> i64 {
    js::safe_int(value, fallback)
}

fn is_admin(user: Option<&Value>) -> bool {
    is_str(get(user, "role"), "admin")
}

/// Явная capability клиента для компактной публичной памяти. Поле добавляется
/// только на серверной копии пользователя и не входит в JSON-проекцию.
fn memory_transport_v2(user: Option<&Value>) -> bool {
    !is_admin(user) && get(user, "memory_transport_version").and_then(Value::as_i64) == Some(2)
}

/// Убирает только дублирующий alias после фильтрации `world_memory_for_viewer`.
fn compact_public_memory(memory: Value, user: Option<&Value>) -> Value {
    if !memory_transport_v2(user) {
        return memory;
    }
    let Value::Object(mut object) = memory else { return memory };
    if object.get("knowledge_ledger").and_then(Value::as_array).is_some()
        && object.get("knowledge_revealed").and_then(Value::as_array).is_some()
    {
        object.remove("knowledge_revealed");
    }
    Value::Object(object)
}

/// Строгое `a === b` для полей JSON: разные объекты не равны.
fn strict_eq(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(Value::Null), Some(Value::Null)) => true,
        (Some(Value::String(x)), Some(Value::String(y))) => x == y,
        (Some(Value::Bool(x)), Some(Value::Bool(y))) => x == y,
        (Some(Value::Number(x)), Some(Value::Number(y))) => x.as_f64() == y.as_f64(),
        _ => false,
    }
}

/// Аргумент `actorId = ''` функции JS: `None` — `undefined`, то есть `''`.
fn actor_arg(actor_id: Option<&Value>) -> Value {
    actor_id.cloned().unwrap_or_else(|| Value::String(String::new()))
}

/// Вставка присваиванием (`object[key] = value`): `__proto__` в JSON не попадает.
fn assign_key(map: &mut Map<String, Value>, key: &str, value: Value) {
    if key != "__proto__" {
        map.insert(key.to_string(), value);
    }
}

fn for_narrator() -> Value {
    json!({ "forNarrator": true })
}

fn project(value: &Value, viewer: &Value) -> Option<Value> {
    sk_tactics::security::project_visible_state(Some(value), Some(viewer), Some(&for_narrator()))
}

/// `new Set((state?.enemies ?? []).map((enemy) => text(enemy?.id ?? enemy?.actor_id, 120)))`.
fn enemy_ids(state: Option<&Value>) -> R<IndexSet<String>> {
    Ok(list_or_empty(get(state, "enemies"), "state.enemies")?
        .iter()
        .map(|enemy| text_of(coalesce(get(Some(enemy), "id"), get(Some(enemy), "actor_id")), 120))
        .collect())
}

/// `viewerFor(state, user, actorId)`.
fn viewer_for(state: Option<&Value>, user: Option<&Value>, actor: &Value) -> Value {
    let party: Vec<Value> = match get(state, "partyMemberIds") {
        Some(Value::Array(ids)) => ids.iter().map(|id| Value::String(js::string(Some(id)))).collect(),
        _ => Vec::new(),
    };
    json!({
        "role": if is_admin(user) { "admin" } else { "player" },
        "playerId": js::s(Some(actor)),
        "partyIds": party,
        "isPartyMember": true,
    })
}

/// Та же видимость для явных целей команды, что и для карточек комнаты.
pub fn hidden_enemy_ids_for_player(state: &Value, actor: &Value) -> HashSet<String> {
    EnemySight::new(state, &viewer_for(Some(state), None, actor)).hidden
}

// --- приключение и карта мира --------------------------------------------------------

fn public_history_entry(entry: &Value) -> Value {
    let entry = Some(entry);
    let mut out = Map::new();
    out.insert("chapter".into(), Value::from(integer(get(entry, "chapter"), 1).max(1)));
    out.insert("title".into(), text_value(get(entry, "title"), 120));
    out.insert("location".into(), text_value(get(entry, "location"), 180));
    out.insert("objective".into(), text_value(get(entry, "objective"), 500));
    out.insert("outcome".into(), text_value(get(entry, "outcome"), 500));
    if js::present(get(entry, "status")) {
        out.insert("status".into(), text_value(get(entry, "status"), 40));
    }
    Value::Object(out)
}

fn last_n(mut items: Vec<Value>, count: usize) -> Vec<Value> {
    if items.len() > count {
        items.drain(..items.len() - count);
    }
    items
}

/// `publicAdventureFor(adventure)`: только повествовательная непрерывность, без
/// закрытых корзин. `None` — `undefined` (как `{}`); `null` — `TypeError` JS.
pub fn public_adventure_for(adventure: Option<&Value>) -> ProjectionResult<Value> {
    if matches!(adventure, Some(Value::Null)) {
        return Err(ProjectionError::null_read("chapter"));
    }
    let mut out = Map::new();
    out.insert("chapter".into(), Value::from(integer(get(adventure, "chapter"), 1).max(1)));
    if js::present(get(adventure, "currentHook")) {
        out.insert("currentHook".into(), text_value(get(adventure, "currentHook"), 500));
    }
    if js::present(get(adventure, "lastTransition")) {
        out.insert("lastTransition".into(), text_value(get(adventure, "lastTransition"), 1_000));
    }
    let strings = |key: &str, maximum: usize, count: usize| {
        let list: Vec<Value> = arr(get(adventure, key)).iter().map(|entry| text_of(Some(entry), maximum)).filter(|entry| !entry.is_empty()).map(Value::String).collect();
        Value::Array(last_n(list, count))
    };
    out.insert("unresolvedThreads".into(), strings("unresolvedThreads", 500, 20));
    out.insert("visitedLocations".into(), strings("visitedLocations", 180, 50));
    let history: Vec<Value> = arr(get(adventure, "history")).iter().filter(|entry| entry.is_object()).map(public_history_entry).collect();
    out.insert("history".into(), Value::Array(last_n(history, 20)));
    Ok(Value::Object(out))
}

/// `publicWorldMapFor(worldMap)`: известные и посещённые точки (не больше 50,
/// текущая не выпадает), их регионы и открытые маршруты между ними.
pub fn public_world_map_for(world_map: Option<&Value>) -> ProjectionResult<Value> {
    if matches!(world_map, Some(Value::Null)) {
        return Err(ProjectionError::null_read("currentLocationId"));
    }
    let current = text_of(get(world_map, "currentLocationId"), 100);
    let visible: Vec<&Value> = arr(get(world_map, "locations"))
        .iter()
        .filter(|location| {
            let location = Some(*location);
            !js::is_false(get(location, "known")) || js::is_true(get(location, "visited")) || text_of(get(location, "id"), 100) == current
        })
        .collect();
    let current_index = if current.is_empty() { None } else { visible.iter().position(|location| text_of(get(Some(location), "id"), 100) == current) };
    let locations: Vec<&Value> = match current_index {
        Some(index) if index >= 50 => visible[..49].iter().copied().chain(std::iter::once(visible[index])).collect(),
        _ => visible.iter().take(50).copied().collect(),
    };
    let location_ids: HashSet<String> = locations.iter().map(|location| text_of(get(Some(location), "id"), 100)).filter(|id| !id.is_empty()).collect();
    let region_ids: HashSet<String> = locations.iter().map(|location| text_of(get(Some(location), "regionId"), 100)).filter(|id| !id.is_empty()).collect();
    let mut out = Map::new();
    out.insert("version".into(), Value::from(integer(get(world_map, "version"), 1).max(1)));
    out.insert("name".into(), text_value(get(world_map, "name"), 160));
    out.insert("width".into(), Value::from(integer(get(world_map, "width"), 1000).clamp(320, 2000)));
    out.insert("height".into(), Value::from(integer(get(world_map, "height"), 640).clamp(240, 1200)));
    out.insert("currentLocationId".into(), Value::String(if location_ids.contains(&current) { current.clone() } else { String::new() }));
    if let Value::Object(background) = sk_geometry::world_map::normalize_world_map_background(world_map) {
        out.extend(background);
    }
    let regions: Vec<Value> = arr(get(world_map, "regions"))
        .iter()
        .filter(|region| region_ids.contains(&text_of(get(Some(region), "id"), 100)))
        .take(12)
        .map(|region| {
            let region = Some(region);
            json!({
                "id": text_of(get(region, "id"), 100), "name": text_of(get(region, "name"), 120), "biome": text_of(get(region, "biome"), 40),
                "x": integer(get(region, "x"), 0), "y": integer(get(region, "y"), 0), "radius": integer(get(region, "radius"), 180),
            })
        })
        .collect();
    out.insert("regions".into(), Value::Array(regions));
    let projected_locations: Vec<Value> = locations
        .iter()
        .map(|location| {
            let location = Some(*location);
            let city = sk_geometry::world_map::normalize_city_overview(coalesce(get(location, "cityOverview"), get(location, "city_overview")));
            let mut entry = Map::new();
            entry.insert("id".into(), text_value(get(location, "id"), 100));
            entry.insert("name".into(), text_value(get(location, "name"), 160));
            entry.insert("kind".into(), text_value(get(location, "kind"), 40));
            entry.insert("x".into(), Value::from(integer(get(location, "x"), 0)));
            entry.insert("y".into(), Value::from(integer(get(location, "y"), 0)));
            entry.insert("regionId".into(), text_value(get(location, "regionId"), 100));
            entry.insert("summary".into(), text_value(get(location, "summary"), 500));
            entry.insert("known".into(), Value::Bool(!js::is_false(get(location, "known"))));
            entry.insert("visited".into(), Value::Bool(js::is_true(get(location, "visited"))));
            if let Value::Object(lore) = sk_geometry::world_map::normalize_world_map_location_lore(location) {
                entry.extend(lore);
            }
            if let Some(city) = city {
                entry.insert("cityOverview".into(), city);
            }
            Value::Object(entry)
        })
        .collect();
    out.insert("locations".into(), Value::Array(projected_locations));
    let routes: Vec<Value> = arr(get(world_map, "routes"))
        .iter()
        .take(100)
        .filter(|route| {
            let route = Some(*route);
            !js::is_false(get(route, "discovered")) && location_ids.contains(&text_of(get(route, "from"), 100)) && location_ids.contains(&text_of(get(route, "to"), 100))
        })
        .map(|route| {
            let route = Some(route);
            json!({
                "id": text_of(get(route, "id"), 100), "from": text_of(get(route, "from"), 100), "to": text_of(get(route, "to"), 100),
                "kind": text_of(get(route, "kind"), 40), "distance": integer(get(route, "distance"), 1).max(1),
                "danger": text_of(get(route, "danger"), 40), "discovered": !js::is_false(get(route, "discovered")),
            })
        })
        .collect();
    out.insert("routes".into(), Value::Array(routes));
    Ok(Value::Object(out))
}

// --- клетки и тактическая карта ------------------------------------------------------

const PUBLIC_CELL_TYPES: [&str; 4] = ["wall", "floor", "water", "door"];
const PUBLIC_CELL_MATERIALS: [&str; 8] = ["stone", "wood", "earth", "grass", "sand", "metal", "marble", "ice"];
const PUBLIC_CELL_PATTERNS: [&str; 9] = ["small-room", "great-hall", "keep", "courtyard", "crypt", "cave-cluster", "village", "bridge", "natural"];

fn region_max_cells() -> usize {
    tmap::size_class("region").map_or(10_000, |class| class.max_cells.max(0) as usize)
}

/// `publicCellsFor(cells, movementBlockedCells)`: материал, вариант, pattern,
/// edge_mask и feature — только у раскрытой клетки.
fn public_cells_for(value: Option<&Value>, blocked: &HashSet<String>) -> Vec<Value> {
    let empty = Value::Object(Map::new());
    arr(value)
        .iter()
        .take(region_max_cells())
        .map(|raw| {
            let cell = if objectish(Some(raw)) { Some(raw) } else { Some(&empty) };
            let revealed = js::is_true(get(cell, "revealed"));
            let raw_type = js::s(get(cell, "type"));
            let x = integer(get(cell, "x"), 0);
            let y = integer(get(cell, "y"), 0);
            let mut out = Map::new();
            out.insert("x".into(), Value::from(x));
            out.insert("y".into(), Value::from(y));
            out.insert("type".into(), Value::String(if PUBLIC_CELL_TYPES.contains(&raw_type.as_str()) { raw_type } else { "floor".into() }));
            out.insert("revealed".into(), Value::Bool(revealed));
            if revealed {
                let material = js::s(get(cell, "material"));
                if PUBLIC_CELL_MATERIALS.contains(&material.as_str()) {
                    out.insert("material".into(), Value::String(material));
                }
                let pattern = js::s(get(cell, "pattern"));
                if PUBLIC_CELL_PATTERNS.contains(&pattern.as_str()) {
                    out.insert("pattern".into(), Value::String(pattern));
                }
                let variant = js::number(get(cell, "variant"));
                if js::is_safe_integer_number(get(cell, "variant")) {
                    out.insert("variant".into(), js::num(variant.clamp(0.0, 5.0)));
                }
                if let Some(Value::String(mask)) = get(cell, "edge_mask") {
                    if mask.len() <= 4 && mask.chars().all(|ch| matches!(ch, 'n' | 'e' | 's' | 'w')) {
                        out.insert("edge_mask".into(), Value::String(mask.clone()));
                    }
                }
                if js::present(get(cell, "feature")) {
                    out.insert("feature".into(), text_value(get(cell, "feature"), 40));
                }
                if blocked.contains(&format!("{x},{y}")) {
                    out.insert("movementBlocked".into(), Value::Bool(true));
                }
            }
            Value::Object(out)
        })
        .collect()
}

/// Ключи `x,y` раскрытых клеток `publicCellsFor(cells)`.
fn revealed_keys_from_cells(cells: Option<&Value>) -> IndexSet<String> {
    let empty = Value::Object(Map::new());
    arr(cells)
        .iter()
        .take(region_max_cells())
        .filter_map(|raw| {
            let cell = if objectish(Some(raw)) { Some(raw) } else { Some(&empty) };
            js::is_true(get(cell, "revealed")).then(|| format!("{},{}", integer(get(cell, "x"), 0), integer(get(cell, "y"), 0)))
        })
        .collect()
}

/// `publicRevealedCellKeys(publicSceneFor(scene))`: `null` вместо сцены — `TypeError` JS.
fn scene_revealed_keys(scene: Option<&Value>) -> R<IndexSet<String>> {
    if matches!(scene, Some(Value::Null)) {
        return Err(ProjectionError::null_read("map"));
    }
    Ok(revealed_keys_from_cells(get(scene, "cells")))
}

/// Проекция тактической карты: карта, её хеш и обезличенные клетки частично
/// видимого блокирующего предмета.
#[derive(Clone)]
struct ProjectedMap {
    map: Value,
    hash: String,
    movement_blocked: HashSet<String>,
}

fn bit_at(bits: &[u8], index: usize) -> bool {
    bits.get(index >> 3).is_some_and(|byte| byte & (1 << (index & 7)) != 0)
}

/// Первая единица UTF-16 — в верхний регистр (`label[0].toLocaleUpperCase('ru-RU') + label.slice(1)`).
fn capitalize_first_unit(label: &str) -> String {
    let mut chars = label.chars();
    match chars.next() {
        Some(first) if first.len_utf16() == 1 => first.to_uppercase().chain(chars).collect(),
        _ => label.to_string(),
    }
}

/// `materializePropMetadataForTransport(projectedMap, props)`.
fn materialize_prop_metadata(projected: &mut Value, props: &[TacticalProp], scenario_id: &str) {
    let location_id = js::s(projected.get("locationId"));
    let Some(list) = projected.get_mut("props").and_then(Value::as_array_mut) else { return };
    let mut by_id: HashMap<String, usize> = HashMap::new();
    for (index, prop) in list.iter().enumerate() {
        by_id.insert(js::s(get(Some(prop), "id")), index);
    }
    for prop in props {
        let Some(&index) = by_id.get(&prop.id) else { continue };
        let Some(target) = list.get_mut(index).and_then(Value::as_object_mut) else { continue };
        let label = if scenario_id.is_empty() {
            sk_tactical::scene_interactions::scene_object_label_for(Some(&Value::String(prop.asset_id.clone())))
        } else {
            sk_tactical::scene_interactions::scene_object_label_for_prop(Some(&Value::String(prop.asset_id.clone())), &location_id, &prop.id)
        };
        if !label.is_empty() {
            target.insert("label".into(), Value::String(capitalize_first_unit(&label)));
        }
        if !scenario_id.is_empty() && sk_scenario::campaign_scenario::scenario_inspection_for_scenario_location_prop(scenario_id, &location_id, &prop.id).is_some() {
            target.insert("interactive".into(), Value::Bool(true));
            target.insert("interaction".into(), json!({ "kind": "lore", "verbs": ["inspect"], "pointOfInterest": true }));
        }
        if prop.interactive {
            target.insert("interactive".into(), Value::Bool(true));
        }
        if let Some(kind) = sk_rules::scene::breakables::kind(prop, props).filter(|_| {
            !target.get("interaction").is_some_and(|i| i["pointOfInterest"] == true)
        }) {
            let mut interaction = prop.interaction.as_ref().map(|i| json!({"kind":i.kind,"verbs":i.verbs,"pointOfInterest":false}))
                .unwrap_or_else(||json!({"kind":kind,"verbs":[],"pointOfInterest":false}));
            interaction["verbs"].as_array_mut().unwrap().push(json!("strike"));
            target.insert("interactive".into(), Value::Bool(true));
            target.insert("interaction".into(), interaction);
            if let Some(label) = match kind {
                "cargo" => Some("Подвесной груз"),
                "bridge" => Some("Настил моста"),
                _ => None,
            } {
                target.insert("label".into(), json!(label));
            }
            continue;
        }
        let Some(interaction) = &prop.interaction else { continue };
        target.insert("interactive".into(), Value::Bool(true));
        target.insert(
            "interaction".into(),
            json!({ "kind": interaction.kind, "verbs": interaction.verbs, "pointOfInterest": interaction.point_of_interest }),
        );
    }
}

/// `computePublicTacticalMap(value)`.
fn compute_public_tactical_map(value: &Value, scenario_id: &str) -> R<Option<ProjectedMap>> {
    let Ok(mut map) = tmap::deserialize_tactical_map(value) else { return Ok(None) };
    sk_rules::scene::astohan::entrance(&mut map)?;
    let width = map.width;
    let height = map.height;
    let revealed = map.layers.revealed.clone();
    let revealed_at = |x: i64, y: i64| x >= 0 && y >= 0 && x < width && y < height && bit_at(&revealed, (y * width + x) as usize);
    let movement_blocked = partially_blocked_cells(&map, &revealed_at);
    let cell_count = (width * height).max(0) as usize;
    let stone = tmap::MATERIALS.iter().position(|material| *material == "stone").unwrap_or(0) as u8;
    let none = tmap::SURFACES.iter().position(|surface| *surface == "none").unwrap_or(0) as u8;
    for index in 0..cell_count {
        if bit_at(&revealed, index) {
            continue;
        }
        if let Some(slot) = map.layers.material.get_mut(index) {
            *slot = stone;
        }
        if let Some(slot) = map.layers.variant.get_mut(index) {
            *slot = 0;
        }
        if let Some(slot) = map.layers.surface.get_mut(index) {
            *slot = none;
        }
        if let Some(slot) = map.layers.move_cost.get_mut(index) {
            *slot = 1;
        }
        if let Some(slot) = map.layers.elevation.get_mut(index) {
            *slot = 0;
        }
        map.hazards.remove(&index.to_string());
    }
    let mut zone_codes: HashMap<u8, u8> = HashMap::new();
    let mut visible_zones = Vec::new();
    for index in 0..cell_count {
        let Some(source) = map.layers.zone_id.get(index).copied() else { continue };
        let exists = source > 0 && map.zones.get(usize::from(source) - 1).is_some();
        if !bit_at(&revealed, index) || !exists {
            map.layers.zone_id[index] = 0;
            continue;
        }
        let code = match zone_codes.get(&source) {
            Some(code) => *code,
            None => {
                let code = (visible_zones.len() + 1) as u8;
                zone_codes.insert(source, code);
                visible_zones.push(map.zones[usize::from(source) - 1].clone());
                code
            }
        };
        map.layers.zone_id[index] = code;
    }
    map.zones = visible_zones;
    let zone_ids: HashSet<String> = map.zones.iter().map(|zone| zone.id.clone()).collect();
    map.overlays.room_labels.retain(|label| zone_ids.contains(&label.zone_id));
    map.spawn_points.retain(|point| revealed_at(point.x, point.y));
    map.props.retain(|prop| {
        if prop.footprint.is_empty() {
            revealed_at(prop.x.floor() as i64, prop.y.floor() as i64)
        } else {
            prop.footprint.iter().all(|cell| revealed_at(cell.x, cell.y))
        }
    });
    let prop_ids: HashSet<String> = map.props.iter().map(|prop| prop.id.clone()).collect();
    map.props.retain(|prop| match &prop.mount {
        Some(PropMount::Surface { prop_id }) => prop_ids.contains(prop_id),
        _ => true,
    });
    for prop in &mut map.props {
        if let Some(interaction) = &mut prop.interaction {
            interaction.detail_key = None;
            interaction.reward_key = None;
        }
    }
    let mut visible_edges: HashSet<String> = HashSet::new();
    map.retain_edges(|edge| {
        let neighbor_x = edge.x + i64::from(edge.dir == tmap::EdgeDir::E);
        let neighbor_y = edge.y + i64::from(edge.dir == tmap::EdgeDir::S);
        if revealed_at(edge.x, edge.y) || revealed_at(neighbor_x, neighbor_y) {
            visible_edges.insert(format!("{},{},{}", edge.x, edge.y, edge.dir.as_str()));
            true
        } else {
            false
        }
    });
    let doors: Vec<Value> = map
        .doors
        .iter()
        .filter(|door| visible_edges.contains(&format!("{},{},{}", door.x, door.y, door.dir.as_str())))
        .map(|door| {
            let mut entry = door.to_json();
            if let Some(object) = entry.as_object_mut() {
                object.insert("keyItemId".into(), Value::Null);
                if let Some(barricade) = door.barricade() {
                    object.insert("barricade".into(), json!({ "side_x": barricade.side_x, "side_y": barricade.side_y }));
                }
            }
            entry
        })
        .collect();
    let mut projected = tmap::serialize_tactical_map(&map)?;
    if let Some(object) = projected.as_object_mut() {
        object.insert("doors".into(), Value::Array(doors));
    }
    materialize_prop_metadata(&mut projected, &map.props, scenario_id);
    let hash = tmap::serialized_tactical_map_hash(&projected);
    Ok(Some(ProjectedMap { map: projected, hash, movement_blocked }))
}

/// `partiallyBlockedCellsFor(map, revealedAt)`.
fn partially_blocked_cells(map: &TacticalMap, revealed_at: &impl Fn(i64, i64) -> bool) -> HashSet<String> {
    let mut cells = HashSet::new();
    for prop in &map.props {
        if !prop.blocks_move || prop.footprint.len() < 2 {
            continue;
        }
        let visible: Vec<_> = prop.footprint.iter().filter(|cell| revealed_at(cell.x, cell.y)).collect();
        if visible.is_empty() || visible.len() == prop.footprint.len() {
            continue;
        }
        for cell in visible {
            cells.insert(format!("{},{}", cell.x, cell.y));
        }
    }
    cells
}

/// `projectPublicTacticalMap(value)`.
fn project_public_tactical_map(value: Option<&Value>, scenario_id: &str) -> R<Option<ProjectedMap>> {
    match value {
        Some(value @ (Value::Object(_) | Value::Array(_))) => public_map_memo::project(value, scenario_id),
        _ => Ok(None),
    }
}

/// Память недавних проекций карты (Ск4). [`compute_public_tactical_map`] —
/// чистая функция карты: разбор, туман, сборка и хеш стоят миллисекунды, а
/// карта меняется редко (открылся туман, сдвинулся предмет) — комнату же
/// читают и рассылают после каждой команды. Вход сравнивается с запомненным
/// точно (значение в значение и порядок ключей), не по хешу: ложного
/// попадания нет. Ошибки не запоминаются.
mod public_map_memo {
    use std::collections::VecDeque;
    use std::sync::{LazyLock, Mutex};

    use serde_json::Value;

    use super::{compute_public_tactical_map, ProjectedMap, R};

    const LIMIT: usize = 4;

    static KNOWN: LazyLock<Mutex<VecDeque<(Value, String, Option<ProjectedMap>)>>> = LazyLock::new(|| Mutex::new(VecDeque::new()));

    /// Равенство с порядком ключей объектов (`Map::eq` порядок не учитывает).
    fn same(left: &Value, right: &Value) -> bool {
        match (left, right) {
            (Value::Object(left), Value::Object(right)) => left.len() == right.len() && left.iter().zip(right.iter()).all(|((left_key, left), (right_key, right))| left_key == right_key && same(left, right)),
            (Value::Array(left), Value::Array(right)) => left.len() == right.len() && left.iter().zip(right.iter()).all(|(left, right)| same(left, right)),
            (Value::Number(left), Value::Number(right)) => match (left.is_f64(), right.is_f64()) {
                (true, true) => left.as_f64().map(f64::to_bits) == right.as_f64().map(f64::to_bits),
                (false, false) => left == right,
                _ => false,
            },
            _ => left == right,
        }
    }

    pub(super) fn project(value: &Value, scenario_id: &str) -> R<Option<ProjectedMap>> {
        {
            let known = KNOWN.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            if let Some((_, _, projected)) = known.iter().find(|(input, known_scenario, _)| known_scenario == scenario_id && same(input, value)) {
                return Ok(projected.clone());
            }
        }
        let projected = compute_public_tactical_map(value, scenario_id)?;
        let mut known = KNOWN.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        known.push_front((value.clone(), scenario_id.to_string(), projected.clone()));
        known.truncate(LIMIT);
        Ok(projected)
    }
}

/// `publicTacticalMapWithHashFor(value)`: `{ map, hash }` карты, обезличенной
/// по туману, или `None` (`null`), если карта не читается. Хеш — от проекции.
pub fn public_tactical_map_with_hash_for(value: Option<&Value>) -> ProjectionResult<Option<Value>> {
    public_tactical_map_with_hash_for_scenario(value, "")
}

fn public_tactical_map_with_hash_for_scenario(value: Option<&Value>, scenario_id: &str) -> ProjectionResult<Option<Value>> {
    Ok(project_public_tactical_map(value, scenario_id)?.map(|projected| json!({ "map": projected.map, "hash": projected.hash })))
}

/// `publicTacticalMapFor(value)`: только карта из [`public_tactical_map_with_hash_for`].
pub fn public_tactical_map_for(value: Option<&Value>) -> ProjectionResult<Option<Value>> {
    Ok(project_public_tactical_map(value, "")?.map(|projected| projected.map))
}

/// `adminTacticalMapFor(value)`: `None` — та же карта (JS вернул бы `value`).
fn admin_tactical_map_for(value: Option<&Value>, scenario_id: &str) -> Option<Value> {
    let value @ Value::Object(_) = value? else { return None };
    let mut map = tmap::deserialize_tactical_map(value).ok()?;
    sk_rules::scene::astohan::entrance(&mut map).ok()?;
    let mut projected = tmap::serialize_tactical_map(&map).ok()?;
    materialize_prop_metadata(&mut projected, &map.props, scenario_id);
    Some(projected)
}

/// `adminSceneFor(scene)`.
fn admin_scene_for(scene: Option<&Value>, scenario_id: &str) -> Value {
    match scene {
        None => Value::Object(Map::new()),
        Some(Value::Object(object)) => match admin_tactical_map_for(object.get("map"), scenario_id) {
            Some(map) => {
                let mut out = object.clone();
                out.insert("map".into(), map);
                Value::Object(out)
            }
            None => Value::Object(object.clone()),
        },
        Some(other) => other.clone(),
    }
}

/// Сценарная affordance карты допустима только для активной сюжетной арки.
fn scenario_id_for(state: Option<&Value>) -> String {
    js::s(get(get(get(state, "campaignConcept"), "arc"), "scenario_id"))
}

/// `publicKnownLevelsFor(value)`.
fn public_known_levels_for(value: Option<&Value>) -> Vec<Value> {
    arr(value)
        .iter()
        .filter(|entry| js::is_safe_integer_number(get(Some(entry), "index")))
        .take(8)
        .map(|entry| json!({ "index": integer(get(Some(entry), "index"), 0), "label": text_of(get(Some(entry), "label"), 120) }))
        .collect()
}

/// `publicMapSourceFor(value)`: атрибуция готовой карты.
fn public_map_source_for(value: Option<&Value>) -> Option<Value> {
    plain(value)?;
    let title = text_of(get(value, "title"), 160);
    let author = text_of(get(value, "author"), 120);
    if title.is_empty() && author.is_empty() {
        return None;
    }
    let link = |raw: Option<&Value>| {
        let href = text_of(raw, 300);
        if text::test(re!(r#"^https:\/\/[^\s"'<>]+$"#, "u"), &href) {
            href
        } else {
            String::new()
        }
    };
    Some(json!({
        "title": title, "author": author, "license": text_of(get(value, "license"), 120),
        "url": link(get(value, "url")), "license_url": link(get(value, "license_url")), "site": text_of(get(value, "site"), 80),
    }))
}

/// `publicSceneFor(scene, knownLevels)`: сцена глазами игрока — строгий белый
/// список, клетки и карта по туману, известные этажи. `None` — `undefined`;
/// `null` — `TypeError` JS.
pub fn public_scene_for(scene: Option<&Value>, known_levels: Option<&Value>) -> ProjectionResult<Value> {
    public_scene_for_with_scenario(scene, known_levels, "")
}

fn public_scene_for_with_scenario(scene: Option<&Value>, known_levels: Option<&Value>, scenario_id: &str) -> ProjectionResult<Value> {
    if matches!(scene, Some(Value::Null)) {
        return Err(ProjectionError::null_read("map"));
    }
    let projected = project_public_tactical_map(get(scene, "map"), scenario_id)?;
    let levels = public_known_levels_for(known_levels);
    let level_index = get(get(scene, "level"), "index");
    let location_id = text_of(coalesce(coalesce(get(scene, "location_id"), get(scene, "locationId")), get(get(scene, "map"), "locationId")), 180);
    let blocked = projected.as_ref().map(|map| map.movement_blocked.clone()).unwrap_or_default();
    let mut out = Map::new();
    out.insert("title".into(), text_value(get(scene, "title"), 120));
    out.insert("location".into(), text_value(get(scene, "location"), 180));
    if !location_id.is_empty() {
        out.insert("location_id".into(), Value::String(location_id));
    }
    out.insert("mood".into(), text_value(get(scene, "mood"), 500));
    out.insert("objective".into(), text_value(get(scene, "objective"), 500));
    out.insert("turn".into(), Value::from(integer(get(scene, "turn"), 0).max(0)));
    out.insert("cells".into(), Value::Array(public_cells_for(get(scene, "cells"), &blocked)));
    if js::is_safe_integer_number(level_index) {
        out.insert("level".into(), json!({ "index": integer(level_index, 0), "label": text_of(get(get(scene, "level"), "label"), 120) }));
    }
    if !levels.is_empty() {
        out.insert("levels".into(), Value::Array(levels));
    }
    if let Some(projected) = projected {
        out.insert("map".into(), projected.map);
        out.insert("map_hash".into(), Value::String(projected.hash));
    }
    for (key, maximum) in [("theme", 120), ("danger", 40), ("scene_kind", 40), ("settlement_type", 40)] {
        if js::present(get(scene, key)) {
            out.insert(key.into(), text_value(get(scene, key), maximum));
        }
    }
    if let Some(source) = public_map_source_for(get(scene, "map_source")) {
        out.insert("map_source".into(), source);
    }
    Ok(Value::Object(out))
}

// --- враги --------------------------------------------------------------------------

/// `enemyKnowledgeFor(state, enemyId, actorId)`: `None` — `{}`.
fn enemy_knowledge_for<'a>(state: Option<&'a Value>, enemy_id: &str, actor: &Value) -> Option<&'a Value> {
    let registry = get(get(state, "mechanics"), "enemy_knowledge");
    let entry = coalesce(get(get(registry, "party"), enemy_id), get(registry, enemy_id)).filter(|entry| js::present(Some(entry)))?;
    if let Some(known_by) = get(Some(entry), "known_by") {
        let reader = actor.as_str().filter(|id| !id.is_empty())?;
        if !known_by.as_array()?.iter().any(|id| id == reader) {
            return None;
        }
    }
    Some(entry)
}

/// `exactEnemyFact(knowledge, key)`.
fn exact_enemy_fact(knowledge: Option<&Value>, key: &str) -> bool {
    is_str(get(knowledge, key), "exact") || js::is_true(get(knowledge, key))
}

/// `exactEnemyHealthKnown(state, enemyId, actorId)`.
fn exact_enemy_health_known(state: Option<&Value>, enemy_id: &str, actor: &Value) -> bool {
    let knowledge = enemy_knowledge_for(state, enemy_id, actor);
    is_str(get(knowledge, "health"), "exact") || exact_enemy_fact(knowledge, "hp") || js::is_true(get(knowledge, "exact_hp"))
}

/// `enemyHealthStatus(enemy)`.
fn enemy_health_status(enemy: Option<&Value>) -> String {
    if !js::present(get(enemy, "hp")) && !js::present(get(enemy, "maxHp")) {
        if js::is_false(get(enemy, "alive")) {
            return "defeated".into();
        }
        let status = text_of(get(enemy, "healthStatus"), 20);
        return if status.is_empty() { "unharmed".into() } else { status };
    }
    let hp = integer(get(enemy, "hp"), 0).max(0);
    let maximum = integer(coalesce(get(enemy, "maxHp"), get(enemy, "max_hp")), 1).max(1);
    if js::is_false(get(enemy, "alive")) || hp <= 0 {
        return "defeated".into();
    }
    let ratio = hp as f64 / maximum as f64;
    if ratio >= 1.0 {
        "unharmed"
    } else if ratio > 0.5 {
        "wounded"
    } else if ratio > 0.25 {
        "bloodied"
    } else {
        "critical"
    }
    .into()
}

/// `publicEnemyImage(value)`: только файлы репозитория.
fn public_enemy_image(value: Option<&Value>) -> String {
    let candidate = text_of(value, 180);
    if text::test(re!(r"^\/assets\/enemies\/(?:dnd-2014\/)?[a-z0-9][a-z0-9-]*\.png$", "u"), &candidate) {
        return candidate;
    }
    if sk_chargen::npc_portraits::NPC_PORTRAIT_CHARACTER_ASSETS.iter().any(|(_, path)| *path == candidate) {
        candidate
    } else {
        String::new()
    }
}

fn concealed_actor_identity(actor: Option<&Value>) -> bool {
    if ["masked", "is_masked", "identity_masked", "identityMasked", "masked_identity"].iter().any(|key| js::is_true(get(actor, key)))
        || js::is_false(get(actor, "identified"))
        || js::is_false(get(actor, "identity_known"))
    {
        return true;
    }
    let name = text_of(coalesce(get(actor, "name"), get(actor, "character")), 160);
    text::test(
        re!(r"^(?:\?+|unknown|неизвестн\p{L}*|неопознан\p{L}*|безымянн\p{L}*|скрыт\p{L}*|маскир\p{L}*|masked|тайн(?:ый|ое|ая))(?:\s|$)", "iu"),
        &name,
    )
}

/// Общая подпись годится для карточки, а размер скрывается, пока вид
/// противника остаётся неясным.
fn masked_actor_identity(actor: Option<&Value>) -> bool {
    concealed_actor_identity(actor) || text::test(
        re!(r"^(?:враг|существо|creature|enemy)(?:\s|$)", "iu"),
        &text_of(coalesce(get(actor, "name"), get(actor, "character")), 160),
    )
}

/// `publicActorFootprintFor(actor, { hideMasked })`: `{ version: 1, size }`
/// или `None`; маскированному врагу размер не отдаётся.
pub fn public_actor_footprint_for(actor: Option<&Value>, hide_masked: bool) -> Option<Value> {
    let raw = get(actor, "footprint").filter(|raw| raw.is_object())?;
    if js::number(get(Some(raw), "version")) != 1.0 {
        return None;
    }
    if hide_masked && masked_actor_identity(actor) {
        return None;
    }
    let raw_size = js::number(get(Some(raw), "size"));
    if !js::is_safe_integer_number(get(Some(raw), "size")) || !(1.0..=4.0).contains(&raw_size) {
        return None;
    }
    let size = sk_geometry::actor_footprint::footprint_size_for(actor);
    (1..=4).contains(&size).then(|| json!({ "version": 1, "size": size }))
}

/// `publicActorWithFootprint(actor, options)`.
fn public_actor_with_footprint(actor: &Value, hide_masked: bool) -> Value {
    let mut rest = spread_any(Some(actor));
    rest.shift_remove("footprint");
    if let Some(footprint) = public_actor_footprint_for(Some(actor), hide_masked) {
        rest.insert("footprint".into(), footprint);
    }
    Value::Object(rest)
}

/// `publicEnemyFootprintFor(state, enemy)`.
fn public_enemy_footprint_for(state: Option<&Value>, enemy: &Value) -> Option<Value> {
    let footprint = public_actor_footprint_for(Some(enemy), true)?;
    let anchor = json!({ "x": integer(get(Some(enemy), "x"), 0), "y": integer(get(Some(enemy), "y"), 0) });
    let cells = sk_geometry::actor_footprint::footprint_cells_for(Some(&json!({ "footprint": footprint })), Some(&anchor));
    if cells.is_empty() {
        return None;
    }
    let raw_map = get(get(state, "scene"), "map");
    if js::present(raw_map) {
        let map = tmap::deserialize_tactical_map(raw_map?).ok()?;
        return cells.iter().all(|cell| tmap::cell_at(&map, cell.x, cell.y).is_some_and(|found| found.revealed)).then_some(footprint);
    }
    let legacy = arr(get(get(state, "scene"), "cells"));
    if legacy.is_empty() {
        return None;
    }
    let by_position: HashMap<String, &Value> = legacy.iter().map(|cell| (format!("{},{}", integer(get(Some(cell), "x"), 0), integer(get(Some(cell), "y"), 0)), cell)).collect();
    cells
        .iter()
        .all(|cell| by_position.get(&format!("{},{}", cell.x, cell.y)).is_some_and(|found| js::is_true(get(Some(found), "revealed"))))
        .then_some(footprint)
}

/// `publicLegendaryFor(enemy, state, id)`.
fn public_legendary_for(enemy: &Value, state: Option<&Value>, id: &str) -> R<Option<Value>> {
    let Some(declared) = get(Some(enemy), "legendary").filter(|value| value.is_object()) else { return Ok(None) };
    if arr(get(Some(declared), "actions")).is_empty() {
        return Ok(None);
    }
    let uses = integer(get(Some(declared), "uses"), 3).clamp(1, 5);
    let stored = get(get(get(state, "mechanics"), "conditions"), id);
    let conditions = match stored {
        None | Some(Value::Null) => &[][..],
        Some(Value::Array(items)) => items.as_slice(),
        Some(_) => return Err(ProjectionError::not_function("conditions", "map")),
    };
    let spent = conditions
        .iter()
        .filter(|condition| text_of(coalesce(get(Some(condition), "id"), Some(condition)), 160).starts_with("legendary-action-used:"))
        .count() as i64;
    Ok(Some(json!({ "uses": uses, "used": spent.clamp(0, uses) })))
}

mod threat;
mod creature_throw;
pub use threat::combat_lab_state_for_player;

/// `publicEnemyFor(enemy, state, actorId)`: качественная карточка врага;
/// точные ОЗ, КД, скорость и стат-блок — только по знанию отряда.
pub fn public_enemy_for(enemy: Option<&Value>, state: Option<&Value>, actor_id: Option<&Value>) -> ProjectionResult<Value> {
    let empty = Value::Object(Map::new());
    let enemy = match enemy {
        None => &empty,
        Some(Value::Null) => return Err(ProjectionError::null_read("id")),
        Some(enemy) => enemy,
    };
    let state = state.or(Some(&empty));
    let actor = actor_arg(actor_id);
    let source = Some(enemy);
    let id = text_of(coalesce(get(source, "id"), get(source, "actor_id")), 120);
    let knowledge = enemy_knowledge_for(state, &id, &actor);
    let exact_health = exact_enemy_health_known(state, &id, &actor);
    let masked = concealed_actor_identity(source);
    let mut out = Map::new();
    out.insert("id".into(), Value::String(id.clone()));
    out.insert("name".into(), if masked { json!("Неизвестное существо") } else { text_value(get(source, "name"), 120) });
    if !masked {
        if enemy["world_resident"] == true {
            out.insert("world_resident".into(), Value::Bool(true));
        }
        if let Some(legendary) = public_legendary_for(enemy, state, &id)? {
            out.insert("boss".into(), Value::Bool(true));
            out.insert("legendary".into(), legendary);
        }
    }
    out.insert("x".into(), Value::from(integer(get(source, "x"), 0)));
    out.insert("y".into(), Value::from(integer(get(source, "y"), 0)));
    if !masked {
        if let Some(footprint) = public_enemy_footprint_for(state, enemy) {
            out.insert("footprint".into(), footprint);
        }
        let image = public_enemy_image(get(source, "image"));
        if !image.is_empty() {
            out.insert("image".into(), Value::String(image));
        }
        let creature_type = text_of(get(source, "creature_type"), 80);
        if !creature_type.is_empty() {
            out.insert("creature_type".into(), Value::String(creature_type));
        }
    }
    let alive = !js::is_false(get(source, "alive")) && (!js::present(get(source, "hp")) || integer(get(source, "hp"), 0) > 0);
    out.insert("alive".into(), Value::Bool(alive));
    out.insert("healthStatus".into(), Value::String(enemy_health_status(source)));
    out.insert("healthKnown".into(), Value::String(if exact_health { "exact" } else { "banded" }.into()));
    if exact_health {
        out.insert("hp".into(), Value::from(integer(get(source, "hp"), 0).max(0)));
        out.insert("maxHp".into(), Value::from(integer(coalesce(get(source, "maxHp"), get(source, "max_hp")), 1).max(1)));
    }
    if exact_enemy_fact(knowledge, "armor_class") || exact_enemy_fact(knowledge, "armor") {
        out.insert("armor".into(), Value::from(integer(coalesce(get(source, "armor"), get(source, "armor_class")), 10).max(0)));
    }
    if exact_enemy_fact(knowledge, "speed") {
        out.insert("speed".into(), Value::from(sk_rules::speed::effective_speed_feet(state.unwrap_or(&Value::Null), enemy, &id)));
    }
    if alive && !masked && exact_enemy_fact(knowledge, "stat_block") {
        threat::known_ranges(enemy, &mut out);
    }
    if !masked && exact_enemy_fact(knowledge, "stat_block") && js::present(get(source, "stat_block_id")) {
        out.insert("stat_block_id".into(), text_value(get(source, "stat_block_id"), 120));
    }
    Ok(Value::Object(out))
}

// --- журнал боя ---------------------------------------------------------------------

const TARGET_ROLL_EVENT_TYPES: [&str; 4] = ["SavingThrowResolved", "AbilityCheckResolved", "SpellSavingThrowResolved", "ConcentrationSavingThrowResolved"];
const TARGET_ROLL_BATTLE_LOG_TYPES: [&str; 2] = ["spell-save", "concentration-save"];
const UNKNOWN_AREA_SPELL_ID: &str = "";
const PUBLIC_AREA_ID_NAMESPACE: &str = "skazanie:public-area:v1";

/// `publicAreaId(value)`: постоянный публичный ключ длящейся области.
fn public_area_id(value: Option<&Value>) -> String {
    let source = text_of(value, 180);
    let digest = hash::sha256_hex(format!("{PUBLIC_AREA_ID_NAMESPACE}\0{source}"));
    format!("area-public-v1:{}", &digest[..24])
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct PublicPoint {
    x: i64,
    y: i64,
}

impl PublicPoint {
    fn key(self) -> String {
        format!("{},{}", self.x, self.y)
    }

    fn to_value(self) -> Value {
        json!({ "x": self.x, "y": self.y })
    }

    fn to_map(self) -> Map<String, Value> {
        let mut out = Map::new();
        out.insert("x".into(), Value::from(self.x));
        out.insert("y".into(), Value::from(self.y));
        out
    }
}

/// `publicPoint(value)`.
fn public_point(value: Option<&Value>) -> Option<PublicPoint> {
    value.filter(|value| value.is_object())?;
    let x = get(value, "x");
    let y = get(value, "y");
    (js::is_safe_integer_number(x) && js::is_safe_integer_number(y)).then(|| PublicPoint { x: integer(x, 0), y: integer(y, 0) })
}

fn has_own(value: &Value, key: &str) -> bool {
    value.as_object().is_some_and(|map| map.contains_key(key))
}

/// Видимость журнала: кто и какие клетки уже в проекции зрителя.
struct Visibility<'a> {
    sight: &'a EnemySight,
    actor_ids: &'a IndexSet<String>,
    cell_keys: &'a IndexSet<String>,
    enemy_ids: &'a IndexSet<String>,
    social_npc_ids: &'a IndexSet<String>,
}

/// В журнал и ответ команды попадают одни и те же видимые координаты.
/// Для пострадавших отдельно проверяем видимость каждой точки.
fn world_cast_points(state: &Value, actor: &Value, from: &Value, to: &Value) -> Option<(Value, Value)> {
    if !sk_rules::geometry::stormberg::magic::sees_world_cast(state, actor.as_str()?, from, to) {
        return None;
    }
    let public = |p: &Value| json!({"x":p["x"], "z":p["z"], "floor":p["floor"].as_u64().unwrap_or(0)});
    Some((public(from), public(to)))
}

/// В журнал и поток попадает только видимый полёт, без полей списания из сумки.
fn public_item_flight(state: &Value, actor: &Value, ids: &IndexSet<String>, thrown: &Value, container: &Value) -> Option<Value> {
    let observer = actor.as_str()?;
    let owner = thrown["owner_id"].as_str()?;
    if container["world"].is_object() && !sk_core::game::combat_active(state) {
        return None;
    }
    sk_rules::validate::visible_drop_distance(state, observer, container)?;
    let from = sk_geometry::Point::from_value(thrown.get("origin"));
    if owner != observer && (!ids.contains(owner) || !sk_rules::geometry::sees_tactical_ping(state, observer, from)) {
        return None;
    }
    Some(json!({
        "owner_id":owner, "catalog_id":container["items"][0]["catalog_id"], "container_id":container["id"],
        "origin":thrown["origin"], "origin_point":thrown["origin_point"],
        "position":thrown["position"], "combat_point":thrown["combat_point"],
    }))
}

/// Учитываем и старые записи журнала без траектории, если сохранилась сама точка.
pub fn hidden_drop(state: &Value, actor: &Value, id: &Value) -> bool {
    arr(state["loot_containers"].get("containers")).iter()
        .find(|c| &c["id"] == id && c["kind"] == "dropped" && c["combat_point"].is_object())
        .is_some_and(|c| sk_rules::validate::visible_drop_distance(state, actor.as_str().unwrap_or_default(), c).is_none())
}

/// `publicBattleEventFor(entry, state, actorId, visibility)`: `None` — `null`.
fn public_battle_event_for(entry: &Value, state: Option<&Value>, actor: &Value, visibility: &Visibility<'_>) -> Option<Value> {
    let Value::Object(source) = entry else { return Some(entry.clone()) };
    let ids = visibility.actor_ids;
    if (entry["type"] == "spell" && entry["worldCast"] == true) || entry["worldWeapon"] == true {
        if !ids.contains(entry["actorId"].as_str()?) {
            return None;
        }
        let (from, to) = world_cast_points(state?, actor, &entry["worldFrom"], &entry["worldTo"])?;
        let mut public = source.clone();
        public.retain(|key, _| matches!(key.as_str(), "id" | "sceneTurn" | "round" | "type" | "actorId" | "actorKind" | "spellId" | "spellName" | "worldCast" | "radiusFeet"));
        if entry["worldWeapon"] == true {
            let target = entry["targetId"].as_str()?;
            if visibility.sight.conceals_position(target) || visibility.sight.heard.contains(target) {
                return None;
            }
            if let Some(roll) = entry.get("roll") {
                public.insert("roll".into(), json!({"die":roll["die"],"total":roll["total"],"hit":roll["hit"]}));
            }
            for key in ["targetId", "worldWeapon", "itemId", "itemName", "attackKind", "attackVisual", "damage"] {
                if let Some(value) = entry.get(key) {
                    public.insert(key.into(), value.clone());
                }
            }
        }
        street::hits(&mut public, entry, state?, actor, visibility.sight);
        public.insert("worldFrom".into(), from);
        public.insert("worldTo".into(), to);
        return Some(Value::Object(public));
    }
    let cells = visibility.cell_keys;
    let mut result = source.clone();
    result.shift_remove("worldHits");
    if let Some(thrown) = result.shift_remove("thrownItem") {
        let state = state?;
        let container = arr(state["loot_containers"].get("containers")).iter()
            .find(|c| c["id"] == entry["containerId"])?;
        result.insert("thrownItem".into(), public_item_flight(state, actor, ids, &thrown, container)?);
    } else if matches!(entry["type"].as_str(), Some("loot-container" | "loot-taken")) && hidden_drop(state?, actor, &entry["containerId"]) {
        return None;
    }
    visibility.sight.filter_ids(&mut result, "participantIds");
    if let Some(Value::Array(target_ids)) = source.get("targetIds") {
        result.insert("targetIds".into(), Value::Array(target_ids.iter().filter(|id| ids.contains(&js::string(Some(id)))).cloned().collect()));
    }
    let spell_id = source.get("spellId");
    if is_str(spell_id, "longstrider") || is_str(spell_id, "mass-cure-wounds") || is_str(spell_id, "mass-healing-word") || is_str(spell_id, "prayer-of-healing") {
        let targets: Vec<Value> = if matches!(source.get("targetIds"), Some(Value::Array(_))) {
            arr(result.get("targetIds")).to_vec()
        } else {
            let target = source.get("targetId");
            if ids.contains(&js::string(target)) {
                vec![target.cloned().unwrap_or(Value::Null)]
            } else {
                Vec::new()
            }
        };
        let actor_visible = ids.contains(&js::string(source.get("actorId")));
        if !actor_visible && targets.is_empty() {
            return None;
        }
        result.insert("targetIds".into(), Value::Array(targets.clone()));
        if !actor_visible {
            result.shift_remove("actorId");
        }
        if !ids.contains(&js::string(source.get("targetId"))) {
            match targets.first() {
                Some(first) => {
                    result.insert("targetId".into(), first.clone());
                }
                None => {
                    result.shift_remove("targetId");
                }
            }
        }
        if is_str(spell_id, "longstrider") {
            for key in ["from", "to", "area"] {
                result.shift_remove(key);
            }
        }
    }
    let has_visual = source.contains_key("attackVisual") || source.contains_key("attack_visual");
    let attack_visual = if has_visual {
        sk_scene_base::actor_appearance::normalize_attack_visual(coalesce(source.get("attackVisual"), source.get("attack_visual")))
    } else {
        None
    };
    if has_visual {
        result.shift_remove("attack_visual");
        match &attack_visual {
            Some(visual) => {
                result.insert("attackVisual".into(), visual.clone());
            }
            None => {
                result.shift_remove("attackVisual");
            }
        }
    }
    let entry_type = source.get("type");
    if is_str(entry_type, "attack") {
        result.shift_remove("trajectory");
    }
    let target_id = text_of(coalesce(source.get("targetId"), source.get("target_id")), 120);
    let acting_id = text_of(coalesce(source.get("actorId"), source.get("actor_id")), 120);
    if visibility.sight.hidden(&acting_id) || visibility.sight.hidden(&target_id) {
        return None;
    }
    if is_str(entry_type, "healing") {
        if !ids.contains(&target_id) {
            return None;
        }
        if !ids.contains(&acting_id) {
            for key in ["actorId", "actor_id", "actorKind", "from"] {
                result.shift_remove(key);
            }
        }
    }
    let visible_cell = |point: PublicPoint| cells.contains(&point.key());
    if is_str(entry_type, "attack") && (has_own(entry, "from") || has_own(entry, "to")) {
        let from = public_point(source.get("from"));
        let to = public_point(source.get("to"));
        match (from, to) {
            (Some(from), Some(to)) if attack_visual.is_some() && ids.contains(&acting_id) && ids.contains(&target_id) && visible_cell(from) && visible_cell(to) => {
                result.insert("from".into(), from.to_value());
                result.insert("to".into(), to.to_value());
            }
            _ => {
                result.shift_remove("from");
                result.shift_remove("to");
            }
        }
    }
    if is_str(entry_type, "spell") && (has_own(entry, "from") || has_own(entry, "to") || has_own(entry, "area")) {
        let from = public_point(source.get("from"));
        let to = public_point(source.get("to"));
        let area = public_point(source.get("area"));
        let source_visible = !acting_id.is_empty() && ids.contains(&acting_id);
        match from {
            Some(from) if source_visible && visible_cell(from) => {
                result.insert("from".into(), from.to_value());
            }
            _ => {
                result.shift_remove("from");
            }
        }
        match to {
            Some(to) if visible_cell(to) => {
                result.insert("to".into(), to.to_value());
                let raw_area = source.get("area");
                match area {
                    Some(area) if visible_cell(area) && js::is_finite_number(get(raw_area, "radiusFeet")) => {
                        let mut public_area = area.to_map();
                        public_area.insert("radiusFeet".into(), Value::from(integer(get(raw_area, "radiusFeet"), 0).max(0)));
                        let grid_origin = public_point(get(raw_area, "gridOrigin"));
                        if let Some(grid) = grid_origin.filter(|grid| is_str(get(raw_area, "geometryVersion"), "circle-grid-v2") && visible_cell(*grid)) {
                            public_area.insert("geometryVersion".into(), Value::String("circle-grid-v2".into()));
                            public_area.insert("gridOrigin".into(), grid.to_value());
                            let shape = get(raw_area, "shape");
                            if is_str(shape, "sphere") || is_str(shape, "cylinder") {
                                public_area.insert("shape".into(), shape.cloned().unwrap_or(Value::Null));
                            }
                        }
                        result.insert("area".into(), Value::Object(public_area));
                    }
                    _ => {
                        result.shift_remove("area");
                    }
                }
            }
            _ => {
                result.shift_remove("to");
                result.shift_remove("area");
            }
        }
    }
    if is_str(entry_type, "spell") && entry["worldHits"].is_array() && ids.contains(&acting_id)
        && result.contains_key("area") && result.contains_key("to") {
        street::hits(&mut result, entry, state?, actor, visibility.sight);
    }
    if is_str(entry_type, "area-attack") && has_own(entry, "from") {
        let from = public_point(source.get("from"));
        let area = public_point(source.get("area"));
        match (from, area) {
            (Some(from), Some(area)) if ids.contains(&acting_id) && visible_cell(from) && visible_cell(area) => {
                let raw_area = source.get("area");
                result.insert("from".into(), from.to_value());
                let mut public_area = area.to_map();
                public_area.insert("radiusFeet".into(), Value::from(integer(get(raw_area, "radiusFeet"), 5).max(5)));
                let shape = get(raw_area, "shape");
                let shape = if is_str(shape, "sphere") || is_str(shape, "cone") || is_str(shape, "line") { shape.cloned().unwrap_or(Value::Null) } else { Value::String("sphere".into()) };
                public_area.insert("shape".into(), shape);
                result.insert("area".into(), Value::Object(public_area));
            }
            _ => {
                result.shift_remove("from");
                result.shift_remove("area");
            }
        }
    }
    if is_str(entry_type, "move") && (has_own(entry, "from") || has_own(entry, "to")) {
        let from = public_point(source.get("from"));
        let to = public_point(source.get("to"));
        match (from, to) {
            (Some(from), Some(to)) if ids.contains(&acting_id) && visible_cell(from) && visible_cell(to) => {
                result.insert("from".into(), from.to_value());
                result.insert("to".into(), to.to_value());
            }
            _ => {
                result.shift_remove("from");
                result.shift_remove("to");
            }
        }
    }
    if is_str(entry_type, "move") && has_own(entry, "path") {
        let path: Vec<Option<PublicPoint>> = arr(source.get("path")).iter().map(|point| public_point(Some(point))).collect();
        let to = public_point(result.get("to"));
        let valid = js::truthy(result.get("from"))
            && to.is_some()
            && !path.is_empty()
            && path.iter().all(|point| point.is_some_and(visible_cell))
            && matches!((path.last(), to), (Some(Some(last)), Some(to)) if last.key() == to.key());
        if valid {
            result.insert("path".into(), Value::Array(path.into_iter().flatten().map(PublicPoint::to_value).collect()));
        } else {
            result.shift_remove("path");
        }
    }
    if let Some(raw) = result.shift_remove("combatPath") {
        if is_str(entry_type, "move") && !visibility.sight.conceals_position(&acting_id) {
            if let Some(path) = metric_path::visible_path(&raw, &result, cells) {
                result.insert("combatPath".into(), path);
            }
        }
    }
    if visibility.social_npc_ids.contains(&target_id) {
        for key in ["hpBefore", "hpAfter", "maximumHpBefore", "maximumHpAfter"] {
            result.shift_remove(key);
        }
    }
    let enemies = visibility.enemy_ids;
    if enemies.contains(&target_id) && !exact_enemy_health_known(state, &target_id, actor) {
        for key in ["hpBefore", "hpAfter", "maximumHpBefore", "maximumHpAfter"] {
            result.shift_remove(key);
        }
        if text_of(entry_type, 40) == "healing" {
            result.shift_remove("healing");
        }
        if objectish(result.get("roll")) {
            let mut roll = spread_any(result.get("roll"));
            roll.shift_remove("difficulty");
            result.insert("roll".into(), Value::Object(roll));
        }
    }
    let roll_belongs_to_target = TARGET_ROLL_BATTLE_LOG_TYPES.contains(&text_of(entry_type, 40).as_str());
    if objectish(result.get("roll")) && (enemies.contains(&acting_id) || (roll_belongs_to_target && enemies.contains(&target_id))) {
        let roll = result.get("roll");
        let public_roll = json!({ "total": integer(get(roll, "total"), 0), "hit": js::is_true(get(roll, "hit")) });
        result.insert("roll".into(), public_roll);
        result.shift_remove("rollDice");
    }
    Some(Value::Object(result))
}

// --- состояния, ресурсы и области -----------------------------------------------------

/// Условия противника с закрытым ключом: префикс → качественная форма.
const OPAQUE_ENEMY_CONDITION_IDS: [(&str, &str); 7] = [
    ("weapon-coated:", "weapon-coated"),
    ("monster-action-used:", "monster-action-used"),
    ("npc-tactic-used:", "npc-tactic-used"),
    ("monster-spell-used:", "monster-spell-used"),
    ("pocket-picked:", "pocket-picked"),
    ("legendary-action-used:", "legendary-action-used"),
    ("legendary-resistance-used:", "legendary-resistance-used"),
];

/// Служебная бухгалтерия хода — не состояние существа.
const ENEMY_BOOKKEEPING_CONDITIONS: [&str; 6] =
    ["monster-action-used", "npc-tactic-used", "monster-spell-used", "legendary-action-used", "legendary-resistance-used", "pocket-picked"];

/// Поля условия, которые принадлежат ведущему.
const ENEMY_CONDITION_PRIVATE_KEYS: [&str; 4] = ["rider_damage", "rider_damage_type", "rider_source_name", "source_item_id"];

/// `publicEnemyConditionId(value)`.
fn public_enemy_condition_id(value: Option<&Value>) -> String {
    let id = text_of(value, 160);
    match OPAQUE_ENEMY_CONDITION_IDS.iter().find(|(prefix, _)| id.starts_with(prefix)) {
        Some((_, public)) => (*public).to_string(),
        None => id,
    }
}

fn condition_key(condition: &Value) -> Option<&Value> {
    coalesce(get(Some(condition), "id"), Some(condition))
}

/// `publicConditionsFor(value, enemyIds, visibleActorIds)`.
fn public_conditions_for(value: Option<&Value>, enemies: &IndexSet<String>, visible: &IndexSet<String>) -> Value {
    let Some(map) = plain(value) else { return Value::Object(Map::new()) };
    let mut projected = Map::new();
    for (owner, stored) in js::entries(map) {
        let Value::Array(stored_list) = stored else {
            assign_key(&mut projected, owner, stored.clone());
            continue;
        };
        let mut conditions = Vec::new();
        for condition in stored_list {
            if condition["id"] == "spell-effect:scene-image" { continue; }
            if condition["scout"]["version"] == 1 { continue; }
            if condition["exhaustion_sources_version"] == 1 {
                if visible.contains(owner) {
                    let mut copy = spread_any(Some(condition));
                    remove_keys(&mut copy, &["effect_id", "exhaustion_sources_version", "exhaustion_sources"]);
                    if !visible.contains(&js::s(copy.get("source_actor"))) {
                        copy.shift_remove("source_actor");
                    }
                    conditions.push(Value::Object(copy));
                }
                continue;
            }
            if condition.get("charm_version").and_then(Value::as_u64) == Some(1) {
                if visible.contains(owner) {
                    let mut copy = spread_any(Some(condition));
                    remove_keys(&mut copy, &["effect_id", "save_dc", "charm_version"]);
                    if !visible.contains(&js::s(copy.get("source_actor"))) {
                        copy.shift_remove("source_actor");
                    }
                    conditions.push(Value::Object(copy));
                }
                continue;
            }
            if sk_rules::combat::monster_grapple::is_linked_effect(condition.get("effect_id")) {
                if visible.contains(owner) {
                    let mut copy = spread_any(Some(condition));
                    remove_keys(&mut copy, &["effect_id", "save_dc", "escape_dc"]);
                    if !visible.contains(&js::s(copy.get("source_actor"))) {
                        copy.shift_remove("source_actor");
                    }
                    conditions.push(Value::Object(copy));
                }
                continue;
            }
            let scoped = matches!(get(Some(condition), "true_strike_version"), Some(Value::Number(number)) if number.as_f64() == Some(1.0));
            if is_str(get(Some(condition), "spell_id"), "heat-metal") {
                if visible.contains(owner) {
                    let mut copy = spread_any(Some(condition));
                    copy.shift_remove("source_item_id");
                    copy.shift_remove("recurring_skip_turn_key");
                    if !visible.contains(&js::string(copy.get("source_actor"))) {
                        copy.shift_remove("source_actor");
                    }
                    conditions.push(Value::Object(copy));
                }
                continue;
            }
            if !scoped
                && !is_str(get(Some(condition), "id"), "longstrider")
                && !is_str(get(Some(condition), "spell_id"), "longstrider")
                && !is_str(Some(condition), "longstrider")
            {
                conditions.push(condition.clone());
                continue;
            }
            if !visible.contains(owner) {
                continue;
            }
            if !objectish(Some(condition)) {
                conditions.push(condition.clone());
                continue;
            }
            let mut copy = spread_any(Some(condition));
            if !visible.contains(&js::string(copy.get("source_actor"))) {
                copy.shift_remove("source_actor");
            }
            if scoped && !visible.contains(&js::string(copy.get("target_actor_id"))) {
                copy.shift_remove("target_actor_id");
            }
            conditions.push(Value::Object(copy));
        }
        if !stored_list.is_empty() && conditions.is_empty() {
            continue;
        }
        if !enemies.contains(owner) {
            let kept: Vec<Value> =
                conditions.into_iter().filter(|condition| !ENEMY_BOOKKEEPING_CONDITIONS.contains(&public_enemy_condition_id(condition_key(condition)).as_str())).collect();
            assign_key(&mut projected, owner, Value::Array(kept));
            continue;
        }
        let public: Vec<Value> = conditions
            .iter()
            .filter_map(|condition| {
                let public_id = public_enemy_condition_id(condition_key(condition));
                if public_id.is_empty() || ENEMY_BOOKKEEPING_CONDITIONS.contains(&public_id.as_str()) {
                    return None;
                }
                let Value::Object(object) = condition else { return Some(Value::String(public_id)) };
                let mut copy = object.clone();
                copy.insert("id".into(), Value::String(public_id));
                for key in ENEMY_CONDITION_PRIVATE_KEYS {
                    copy.shift_remove(key);
                }
                Some(Value::Object(copy))
            })
            .collect();
        assign_key(&mut projected, owner, Value::Array(public));
    }
    Value::Object(projected)
}

/// `publicActorKeyedMapFor(value, enemyIds, known)`.
fn public_actor_keyed_map_for(value: Option<&Value>, enemies: &IndexSet<String>, known: impl Fn(&str) -> bool) -> Value {
    let Some(map) = plain(value) else { return Value::Object(Map::new()) };
    Value::Object(js::entries(map).into_iter().filter(|(owner, _)| !enemies.contains(*owner) || known(owner)).map(|(key, value)| (key.clone(), value.clone())).collect())
}

fn spell_slot(resource: &str) -> bool {
    resource.starts_with("spell_slots_") || matches!(resource, "pact_slots" | "mystic_arcanum_6")
}

/// Факт траты ячейки виден в событии, но запас противника закрыт, как и
/// остальная часть его блока заклинаний.
fn public_resources_for(state: &Value, value: Option<&Value>, enemies: &IndexSet<String>) -> R<Value> {
    let Some(map) = plain(value) else { return Ok(Value::Object(Map::new())) };
    let mut out = Map::new();
    for (owner, pools) in js::entries(map) {
        let Value::Object(pool_map) = pools else {
            out.insert(owner.clone(), pools.clone());
            continue;
        };
        if enemies.contains(owner) {
            let kept = js::entries(pool_map).into_iter().filter(|(resource, _)| !spell_slot(resource)).map(|(key, value)| (key.clone(), value.clone())).collect();
            out.insert(owner.clone(), Value::Object(kept));
            continue;
        }
        let players = list_or_empty(get(Some(state), "players"), "state.players")?;
        let Some(actor) = players.iter().find(|candidate| js::s(get(Some(candidate), "id")) == *owner) else {
            out.insert(owner.clone(), pools.clone());
            continue;
        };
        let superseded: HashSet<String> = sk_combat_content::combat_actions::superseded_feature_resource_ids_for(Some(actor)).into_iter().collect();
        if superseded.is_empty() {
            out.insert(owner.clone(), pools.clone());
            continue;
        }
        let kept: Map<String, Value> = js::entries(pool_map).into_iter().filter(|(resource, _)| !superseded.contains(*resource)).map(|(key, value)| (key.clone(), value.clone())).collect();
        out.insert(owner.clone(), Value::Object(kept));
    }
    Ok(Value::Object(out))
}

/// `publicActiveEffectFor(state, effect, visibleCellKeys, visibleActorIds)`.
fn public_active_effect_for(scene: &Scene<'_>, effect: &Value, cells: &IndexSet<String>, visible: &IndexSet<String>) -> Option<Value> {
    let source = Some(effect);
    let id = text_of(coalesce(get(source, "effect_id"), get(source, "id")), 180);
    if id.is_empty() {
        return None;
    }
    let center = public_point(get(source, "center"));
    let center_visible = center.is_some_and(|center| cells.contains(&center.key()));
    let grid_origin = public_point(get(source, "grid_origin"));
    let mut covered: Vec<Value> = cells
        .iter()
        .filter_map(|key| {
            let mut parts = key.split(',').map(js::parse_number);
            let x = parts.next().unwrap_or(f64::NAN);
            let y = parts.next().unwrap_or(f64::NAN);
            sk_rules::areas::shape::position_in_effect_in(scene, Some(sk_geometry::Point::new(x, y)), effect, None).then(|| json!({ "x": js::num(x), "y": js::num(y) }))
        })
        .collect();
    let source_actor = text_of(get(source, "source_actor"), 120);
    let source_visible = !source_actor.is_empty() && visible.contains(&source_actor);
    let wall = effect.get("barrier").filter(|barrier| barrier["version"] == 1);
    let mut dome_sides = Vec::new();
    if let Some(sides) = wall.filter(|b| b["kind"] == "force").and_then(|b| b["sides"].as_array()) {
        // У одной клетки купола может быть несколько открытых зрителю рёбер.
        // Восстанавливаем порядок пар после проверки видимости обеих клеток.
        let mut edge_cells = Vec::new();
        for (cell, side) in arr(get(source, "cells")).iter().zip(sides) {
            let Some(point) = public_point(Some(cell)).filter(|p| covered.contains(&p.to_value())) else { continue };
            let Some(other) = sk_rules::spells::barriers::neighbour(sk_geometry::Point::new(point.x as f64, point.y as f64), side.as_str().unwrap_or_default()) else { continue };
            if cells.contains(&format!("{},{}", other.x as i64, other.y as i64)) {
                edge_cells.push(point.to_value());
                dome_sides.push(side.clone());
            }
        }
        covered = edge_cells;
    } else if let Some(side) = wall.and_then(|barrier| barrier["side"].as_str()) {
        covered.retain(|point| {
            sk_rules::spells::barriers::neighbour(sk_geometry::Point::from_value(Some(point)), side)
                .is_some_and(|other| cells.contains(&format!("{},{}", other.x as i64, other.y as i64)))
        });
    }
    if !center_visible && covered.is_empty() && !(js::is_true(get(source, "follows_source")) && source_visible) {
        return None;
    }
    let public_id = public_area_id(Some(&Value::String(id)));
    let mut out = Map::new();
    out.insert("id".into(), Value::String(public_id.clone()));
    out.insert("effect_id".into(), Value::String(public_id));
    out.insert("spell_id".into(), Value::String(if center_visible || source_visible { text_of(get(source, "spell_id"), 120) } else { UNKNOWN_AREA_SPELL_ID.into() }));
    if source_visible {
        out.insert("source_actor".into(), Value::String(source_actor));
    }
    if let Some(center) = center.filter(|_| center_visible) {
        out.insert("center".into(), center.to_value());
        if let Some(aim) = public_spell_aim(effect.get("combat_point"), center) {
            out.insert("combat_point".into(), aim);
        }
    }
    if center_visible && is_str(get(source, "spell_id"), "guardian-of-faith") {
        let body: Vec<_> = arr(get(source, "guardian_cells")).iter()
            .filter_map(|cell| public_point(Some(cell)))
            .filter(|cell| cells.contains(&cell.key()))
            .map(PublicPoint::to_value).collect();
        if !body.is_empty() {
            out.insert("guardian_cells".into(), Value::Array(body));
        }
    }
    if center_visible && is_str(get(source, "geometry_version"), "circle-grid-v2") {
        if let Some(grid) = grid_origin.filter(|grid| cells.contains(&grid.key())) {
            out.insert("geometry_version".into(), Value::String("circle-grid-v2".into()));
            out.insert("grid_origin".into(), grid.to_value());
        }
    }
    if let Some(barrier) = wall.filter(|_| !covered.is_empty() && (center_visible || source_visible)) {
        if !dome_sides.is_empty() {
            out.insert("barrier".into(), json!({"version":1,"kind":"force","sides":dome_sides}));
        } else if barrier["kind"] == "ring" && center_visible && matches!(barrier["radiusFeet"].as_i64(), Some(10 | 30)) {
            out.insert("barrier".into(), json!({"version":1,"kind":"ring","radiusFeet":barrier["radiusFeet"]}));
        } else if matches!(barrier["kind"].as_str(), Some("force" | "stone" | "passage")) && matches!(barrier["side"].as_str(), Some("west" | "east" | "north" | "south")) {
            out.insert("barrier".into(), json!({"version": 1, "kind": barrier["kind"], "side": barrier["side"]}));
            if matches!(barrier["kind"].as_str(), Some("stone" | "passage")) {
                if let Some(expires) = effect["expires_at_seconds"].as_f64() {
                    let remaining = (expires - sk_rules::world_clock::world_time_seconds(scene.state)).ceil().max(0.);
                    out.insert("remaining_seconds".into(), js::num(remaining));
                }
            }
        }
    }
    if !covered.is_empty() || wall.is_some() {
        out.insert("cells".into(), Value::Array(covered));
    }
    if js::is_true(get(source, "difficult_terrain")) {
        out.insert("difficult_terrain".into(), Value::Bool(true));
        let multiplier = integer(get(source, "movement_cost_multiplier"), 2).clamp(2, 4);
        if multiplier > 2 {
            out.insert("movement_cost_multiplier".into(), Value::from(multiplier));
        }
    }
    // У неизвестной завесы видны только открытые клетки и сам факт
    // перекрытого обзора. Источник, тип магии и центр остаются скрыты.
    if let Some(kind @ ("heavy" | "magical-darkness")) = get(source, "obscurement").and_then(Value::as_str) {
        out.insert("obscurement".into(), Value::from(if center_visible || source_visible { kind } else { "heavy" }));
    }
    if js::is_true(get(source, "concentration")) {
        out.insert("concentration".into(), Value::Bool(true));
    }
    if center_visible && js::present(get(source, "radius_feet")) {
        out.insert("radius_feet".into(), Value::from(integer(get(source, "radius_feet"), 0).max(0)));
    }
    let shape = js::string(get(source, "area_shape"));
    if center_visible && shape == "cylinder" {
        if let Some(height) = effect["area_height_feet"].as_i64().filter(|h| *h > 0) {
            out.insert("area_height_feet".into(), Value::from(height));
        }
    }
    if center_visible && ["sphere", "cylinder", "cone", "cube", "line"].contains(&shape.as_str()) {
        out.insert("area_shape".into(), Value::String(shape));
    }
    if center_visible && js::present(get(source, "area_side_feet")) {
        out.insert("area_side_feet".into(), Value::from(integer(get(source, "area_side_feet"), 0).max(0)));
    }
    Some(Value::Object(out))
}

/// `publicActiveEffectsFor(state, value, visibleCellKeys, visibleActorIds)`.
fn public_active_effects_for(state: &Value, value: Option<&Value>, cells: &IndexSet<String>, visible: &IndexSet<String>) -> Value {
    let Some(Value::Array(effects)) = value else { return Value::Array(Vec::new()) };
    let scene = Scene::new(state);
    Value::Array(effects.iter().filter(|effect| effect.is_object()).filter_map(|effect| public_active_effect_for(&scene, effect, cells, visible)).collect())
}

/// `publicConcentrationFor(value, enemyIds, visibleActorIds, activeEffects)`.
fn public_concentration_for(value: Option<&Value>, enemies: &IndexSet<String>, visible: &IndexSet<String>, active_effects: Option<&Value>) -> Value {
    let Some(map) = plain(value) else { return Value::Object(Map::new()) };
    let mut area_ids: HashMap<String, String> = HashMap::new();
    for effect in arr(active_effects) {
        if !effect.is_object() {
            continue;
        }
        let id = text_of(coalesce(get(Some(effect), "effect_id"), get(Some(effect), "id")), 180);
        if !id.is_empty() {
            let public = public_area_id(Some(&Value::String(id.clone())));
            area_ids.insert(id, public);
        }
    }
    Value::Object(
        js::entries(map)
            .into_iter()
            .filter(|(owner, _)| visible.contains(*owner) && !enemies.contains(*owner))
            .map(|(owner, focus)| {
                let original = text_of(get(Some(focus), "effect_id"), 180);
                let effect_id = area_ids.get(&original).cloned().unwrap_or(original);
                (owner.clone(), if effect_id.is_empty() { json!({}) } else { json!({ "effect_id": effect_id }) })
            })
            .collect(),
    )
}

// Точные координаты разрешены только внутри уже открытой позиции.
fn public_spell_aim(value: Option<&Value>, anchor: PublicPoint) -> Option<Value> {
    let point = value?;
    let x = point["x"].as_f64()?;
    let z = point["z"].as_f64()?;
    ((x / 1.524 + 0.5).floor() == anchor.x as f64 && (z / 1.524 + 0.5).floor() == anchor.y as f64)
        .then(|| json!({"x":point["x"], "z":point["z"]}))
}

/// `redactSpellVisualPayload(payload, state)`.
fn redact_spell_visual_payload(payload: &mut Map<String, Value>, cells: &IndexSet<String>) {
    for key in ["from", "to", "origin", "center", "area_grid_origin"] {
        if !payload.contains_key(key) {
            continue;
        }
        let visible = public_point(payload.get(key)).is_some_and(|point| cells.contains(&point.key()));
        if !visible {
            payload.shift_remove(key);
        }
    }
    if let Some(aim) = payload.shift_remove("combat_point") {
        if let Some(point) = public_point(payload.get("to")).and_then(|to| public_spell_aim(Some(&aim), to)) {
            payload.insert("combat_point".into(), point);
        }
    }
    if !js::truthy(payload.get("area_grid_origin")) {
        payload.shift_remove("area_geometry_version");
    }
}

/// `publicCombatMessageFor(message)`: строки системы боя без КД и ОЗ.
fn public_combat_message_for(message: &Value, sight: &EnemySight) -> Value {
    let Value::Object(object) = message else { return message.clone() };
    let is_combat = js::s(object.get("id")).starts_with("combat-") || text::lower(&js::s(object.get("author"))).contains("система боя");
    let Some(Value::String(body)) = object.get("text") else { return message.clone() };
    if !is_combat {
        return message.clone();
    }
    let mut body = text::replace_all(re!(r"\s+против КД\s+\d+\s+—", "u"), body, " —");
    body = text::replace_all(re!(r";\s*ОЗ\s+\d+\s*→\s*\d+", "u"), &body, "");
    body = text::replace_all(re!(r",\s*но Охрана от смерти срабатывает и оставляет 1 ОЗ", "u"), &body, ", но Охрана от смерти удерживает цель на ногах");
    body = text::replace_all(re!(r"Максимум ОЗ ([^.]+?) снижается:\s*\d+\s*→\s*\d+", "u"), &body, "Максимум ОЗ ${1} снижается");
    sight.redact_combat_text(&message["id"], &message["speaker"], &message["author"], &mut body);
    let mut out = object.clone();
    out.insert("text".into(), Value::String(body));
    Value::Object(out)
}

/// `publicEncounterFor(encounter)`: `None` — `null` (не объект).
/// `encounter` `None` — `undefined` (как `{}`).
pub fn public_encounter_for(encounter: Option<&Value>) -> Option<Value> {
    let empty = Value::Object(Map::new());
    let encounter = encounter.unwrap_or(&empty);
    let source = Some(encounter);
    if !encounter.is_object() {
        return None;
    }
    let status = js::string(get(source, "status"));
    let mut out = Map::new();
    out.insert("id".into(), text_value(coalesce(get(source, "id"), get(source, "encounter_id")), 120));
    out.insert("status".into(), Value::String(if ["staged", "active", "ended"].contains(&status.as_str()) { status } else { "staged".into() }));
    out.insert("difficulty".into(), text_value(get(source, "difficulty"), 40));
    if let Some(label) = sk_encounters::encounter_assembler::encounter_difficulty_label(get(source, "difficulty")) {
        out.insert("difficulty_label".into(), label);
    }
    out.insert("theme".into(), text_value(get(source, "theme"), 40));
    out.insert("proposal_id".into(), text_value(get(source, "proposal_id"), 120));
    let ids: Vec<Value> = arr(get(source, "enemy_ids")).iter().map(|id| text_of(Some(id), 120)).filter(|id| !id.is_empty()).take(12).map(Value::String).collect();
    out.insert("enemy_ids".into(), Value::Array(ids));
    let threat = get(source, "threat");
    if objectish(threat) {
        out.insert(
            "threat".into(),
            json!({
                "budget_xp": integer(get(threat, "budget_xp"), 0).max(0),
                "spent_xp": integer(get(threat, "spent_xp"), 0).max(0),
                "quantity": integer(get(threat, "quantity"), 0).max(0),
            }),
        );
    }
    Some(Value::Object(out))
}

// --- окно реакции ---------------------------------------------------------------------

/// `REACTION_DAMAGE_PUBLIC_KEYS`: белый список урона окна реакции.
pub const REACTION_DAMAGE_PUBLIC_KEYS: [&str; 12] = [
    "damage_type",
    "raw_amount",
    "applied_amount",
    "immune",
    "resistant",
    "vulnerable",
    "temporary_hp_before",
    "temporary_hp_after",
    "temporary_hp_absorbed",
    "hp_before",
    "hp_after",
    "death_ward_triggered",
];

/// `REACTION_DAMAGE_COMPONENT_PUBLIC_KEYS`: белый список слагаемого урона.
pub const REACTION_DAMAGE_COMPONENT_PUBLIC_KEYS: [&str; 5] = ["damage_type", "raw_amount", "applied_amount", "temporary_hp_absorbed", "source"];

/// `publicReactionDamageFor(damage)`.
fn public_reaction_damage_for(damage: &Map<String, Value>) -> Map<String, Value> {
    let mut projected = Map::new();
    for key in REACTION_DAMAGE_PUBLIC_KEYS {
        if let Some(value) = damage.get(key) {
            projected.insert(key.into(), value.clone());
        }
    }
    if let Some(Value::Array(components)) = damage.get("damage_components") {
        let list: Vec<Value> = components
            .iter()
            .take(12)
            .map(|component| {
                let mut public = Map::new();
                if let Value::Object(component) = component {
                    for key in REACTION_DAMAGE_COMPONENT_PUBLIC_KEYS {
                        if let Some(value) = component.get(key) {
                            public.insert(key.into(), value.clone());
                        }
                    }
                }
                Value::Object(public)
            })
            .collect();
        projected.insert("damage_components".into(), Value::Array(list));
    }
    projected
}

/// `publicReactionWindowFor(window, state, actorId)`: `Null` — не объект.
fn public_reaction_window_for(window: Option<&Value>, state: Option<&Value>, actor: &Value, sight: &EnemySight) -> R<Value> {
    let Some(source) = plain(window) else { return Ok(Value::Null) };
    let window = Some(window.unwrap_or(&Value::Null));
    let enemies = enemy_ids(state)?;
    let target_id = text_of(source.get("target_id"), 120);
    let enemy_target = enemies.contains(&target_id);
    let enemy_source = enemies.contains(&text_of(source.get("source_actor_id"), 120));
    let raw_roll = source.get("trigger_roll");
    let mut trigger_roll = objectish(raw_roll).then(|| {
        let mut roll = Map::new();
        roll.insert("kept".into(), Value::from(integer(get(raw_roll, "kept"), 0)));
        roll.insert("modifier".into(), Value::from(integer(get(raw_roll, "modifier"), 0)));
        roll.insert("total".into(), Value::from(integer(get(raw_roll, "total"), 0)));
        roll.insert("difficulty".into(), Value::from(integer(get(raw_roll, "difficulty"), 0).max(0)));
        roll.insert("ability".into(), text_value(get(raw_roll, "ability"), 20));
        roll.insert("save_event_type".into(), text_value(get(raw_roll, "save_event_type"), 80));
        roll
    });
    if let Some(roll) = trigger_roll.as_mut() {
        if enemy_target {
            roll.shift_remove("difficulty");
        }
        let trigger = js::string(source.get("trigger"));
        let own_saving_throw = !enemies.contains(&text_of(source.get("actor_id"), 120)) && ["saving-throw-bonus-choice", "failed-saving-throw"].contains(&trigger.as_str());
        if enemy_source && !own_saving_throw {
            roll.shift_remove("kept");
            roll.shift_remove("modifier");
        }
        if js::truthy(get(raw_roll, "roll_id")) {
            roll.insert("roll_id".into(), text_value(get(raw_roll, "roll_id"), 160));
        }
        if is_str(source.get("resistance_phase"), "after-roll") && !js::present(get(raw_roll, "difficulty")) {
            roll.shift_remove("difficulty");
        }
    }
    let mut damage = plain(source.get("damage")).map(public_reaction_damage_for);
    if let Some(damage) = damage.as_mut() {
        if enemy_target && !exact_enemy_health_known(state, &target_id, actor) {
            for key in ["hp_before", "hp_after", "temporary_hp_before", "temporary_hp_after", "temporary_hp_absorbed", "raw_amount"] {
                damage.shift_remove(key);
            }
            if let Some(Value::Array(components)) = damage.get_mut("damage_components") {
                for component in components.iter_mut() {
                    if let Value::Object(component) = component {
                        component.shift_remove("temporary_hp_absorbed");
                        component.shift_remove("raw_amount");
                    }
                }
            }
        }
    }
    let mut out = Map::new();
    out.insert("id".into(), text_value(source.get("id"), 160));
    out.insert("trigger".into(), text_value(source.get("trigger"), 80));
    if is_str(source.get("trigger"), "throw-consent")
        && (source.get("actor_id") == Some(actor) || source.get("source_actor_id") == Some(actor))
    {
        let cells = scene_revealed_keys(get(state, "scene"))?;
        if let Some(to) = public_point(source.get("to")).filter(|p| cells.contains(&p.key())) {
            if let Some(point) = public_spell_aim(source.get("combat_point"), to) {
                out.insert("to".into(), json!({"x":to.x,"y":to.y}));
                out.insert("combat_point".into(), point);
            }
        }
    }
    if is_str(source.get("trigger"), "spell-consent") {
        if let Some(ms) = source.get("pending_execution").and_then(|pending| pending["resident_time_ms"].as_u64()) {
            out.insert("opened_at".into(), json!(ms));
        }
    }
    let phase = source.get("resistance_phase");
    if is_str(phase, "before-roll") || is_str(phase, "after-roll") {
        out.insert("resistance_phase".into(), phase.cloned().unwrap_or(Value::Null));
    }
    for key in ["actor_id", "source_actor_id", "target_id"] {
        let id = text_value(source.get(key), 120);
        out.insert(key.into(), if sight.hides(&id) { json!("") } else { id });
    }
    let action_ids: Vec<Value> = arr(source.get("action_ids")).iter().map(|id| text_of(Some(id), 120)).filter(|id| !id.is_empty()).take(20).map(Value::String).collect();
    out.insert("action_ids".into(), Value::Array(action_ids));
    let options: Vec<Value> = arr(source.get("action_options"))
        .iter()
        .take(20)
        .map(|option| {
            let option = Some(option);
            let mut entry = Map::new();
            entry.insert("id".into(), text_value(get(option, "id"), 120));
            entry.insert("name".into(), text_value(get(option, "name"), 160));
            entry.insert("description".into(), text_value(get(option, "description"), 500));
            if js::present(get(option, "resource")) {
                entry.insert("resource".into(), text_value(get(option, "resource"), 120));
            }
            if js::present(get(option, "cost")) {
                entry.insert("cost".into(), Value::from(integer(get(option, "cost"), 0).max(0)));
            }
            if js::present(get(option, "slot_level")) {
                entry.insert("slot_level".into(), Value::from(integer(get(option, "slot_level"), 0).max(0)));
            }
            if js::truthy(get(option, "requires_beneficiary")) {
                entry.insert("requires_beneficiary".into(), Value::Bool(true));
            }
            Value::Object(entry)
        })
        .collect();
    out.insert("action_options".into(), Value::Array(options));
    if let Some(roll) = trigger_roll {
        out.insert("trigger_roll".into(), Value::Object(roll));
    }
    if js::present(source.get("fighter_level")) {
        out.insert("fighter_level".into(), Value::from(integer(source.get("fighter_level"), 1).max(1)));
    }
    if let Some(damage) = damage {
        out.insert("damage".into(), Value::Object(damage));
    }
    if objectish(get(window, "pending_spell")) {
        out.insert("pending_spell".into(), Value::Object(spread_any(get(window, "pending_spell"))));
    }
    Ok(Value::Object(out))
}

/// `publicAutonomyFor(autonomy)`: темп, свои переходы и привалы, слава
/// ступенями; замысел Режиссёра наружу не идёт.
fn public_autonomy_for(autonomy: Option<&Value>) -> Option<Value> {
    let source = plain(autonomy)?;
    let empty = Value::Object(Map::new());
    let pacing = source.get("pacing").filter(|value| value.is_object()).unwrap_or(&empty);
    let reputations = source.get("reputations").filter(|value| value.is_object()).unwrap_or(&empty);
    let mut out = Map::new();
    if let Some(version) = source.get("schema_version") {
        out.insert("schema_version".into(), version.clone());
    }
    let phase = get(Some(pacing), "phase");
    let phase = if ["breather", "development", "escalation", "climax"].iter().any(|candidate| is_str(phase, candidate)) { phase.cloned().unwrap_or(Value::Null) } else { Value::String("breather".into()) };
    out.insert(
        "pacing".into(),
        json!({
            "beat": integer(get(Some(pacing), "beat"), 0).max(0),
            "phase": phase,
            "tension": integer(get(Some(pacing), "tension"), 0).clamp(0, 100),
        }),
    );
    out.insert("travel_history".into(), Value::Array(last_n(arr(source.get("travel_history")).to_vec(), 20)));
    out.insert("downtime_history".into(), Value::Array(last_n(arr(source.get("downtime_history")).to_vec(), 20)));
    let standing: Vec<Value> = reputations
        .as_object()
        .map(|map| js::entries(map))
        .unwrap_or_default()
        .into_iter()
        .take(100)
        .map(|(faction, score)| (text_of(Some(&Value::String(faction.clone())), 120), sk_society::reputation_policy::reputation_tier(score)))
        .filter(|(faction, _)| !faction.is_empty())
        .map(|(faction, tier)| json!({ "faction_id": faction, "tier": tier }))
        .collect();
    out.insert("reputation_standing".into(), Value::Array(standing));
    Some(Value::Object(out))
}

/// `PROJECTED_STATE_KEYS`: ключи состояния, по которым у проекции есть
/// осознанное решение (своя публичная форма или «отдаём как есть»). Это
/// белый список комнаты игрока: ключа нет в списке — игроку он не уходит.
pub const PROJECTED_STATE_KEYS: [&str; 66] = [
    "scene",
    "adventure",
    "worldMap",
    "worldMemory",
    "social",
    "merchants",
    "scene_npcs",
    "npc_world",
    "world_offices",
    "world_deeds",
    "offscreen_world",
    "courier_letters",
    "captives",
    "beasts",
    "law",
    "loot_containers",
    "tavern",
    "blessings",
    "scenario_attention",
    "scenario_knight",
    "scenario_court",
    // Сценарные решения, доступные зрителю (Р17): признак кнопки «Сломать
    // барьер», а не реестр `scenario_lines`; ключ есть, только пока действие
    // доступно.
    "scenario_choices",
    "dialogues",
    "scene_dialogues",
    "lockpicking",
    "weather",
    "weather_by_actor",
    "enemies",
    "mechanics",
    "battleLog",
    "messages",
    "autonomy",
    "suggested_actions",
    "actor_appearances",
    "sessionCode",
    "campaign",
    "partyName",
    "partyMemberIds",
    "partyDecisionPolicy",
    "campaignConcept",
    "character_start_level",
    "state_version",
    "ruleset_id",
    "ruleset_version",
    "enabled_rule_packs",
    "enabled_house_rules",
    "ruleset_locked_at",
    "ruleset_selection_locked",
    "engine_mode",
    "players",
    "entities",
    "mapFeedback",
    "rulings",
    "activePlayerId",
    "tacticalTurn",
    "isNarrating",
    "pendingCheck",
    "agentInteraction",
    "lastDiceRoll",
    "actors",
    "economyLog",
    "state_projector_version",
    "presence",
    "turn_clock",
    "turn_phase_actor_ids",
    "locationMaps",
];

// --- герои и облик --------------------------------------------------------------------

/// `playerItemsWithCapabilities(players, viewerId, rulesetId, state)`.
fn player_items_with_capabilities(players: Option<&Value>, viewer: &str, ruleset_id: &str, state: Option<&Value>) -> R<Vec<Value>> {
    let mut out = Vec::new();
    for player in arr(players) {
        if player.is_null() {
            return Err(ProjectionError::type_error("Cannot destructure 'actor' as it is null."));
        }
        let own = viewer.is_empty() || js::s(get(Some(player), "id")) == viewer;
        let Value::Object(mut public) = public_actor_with_footprint(player, false) else { continue };
        if let (Some(state), Some(id)) = (state, player["id"].as_str()) {
            if let Some(seat) = state["mechanics"]["council_seats"][id].as_str() {
                public.insert("seat_id".into(), json!(seat));
            }
        }
        if public.get("appearanceV1").is_some_and(|look| sk_chargen::hero_appearance::validate(look, player.get("abilityGeneration")).is_err()) {
            public.shift_remove("appearanceV1");
        }
        if ruleset_id == "dnd_5e_2014" {
            if let Some(Value::Array(actions)) = public.get_mut("combatActions") {
                // Клиент передаёт id выбранной карточки и оружия.
                // Обе карточки нормализуются в одну команду «Готовность».
                if let Some(template) = actions.iter().find(|card| card["id"] == "ready-action").cloned() {
                    for (old, (id, trigger, name)) in ["ready", "ready-action"].into_iter().zip(sk_rules::constants::READY_WEAPON_ACTIONS_2014) {
                        if let Some(entry) = actions.iter_mut().find(|card| card["id"] == old) {
                            *entry = template.clone();
                            entry["id"] = json!(id);
                            entry["name"] = json!(name);
                            entry["requiresWeapon"] = json!(true);
                            entry["effect"]["triggers"] = json!([trigger]);
                            let condition = if trigger == "enemy-approaches" { "подойдёт вплотную" } else { "начнёт творить заклинание" };
                            entry["description"] = json!(format!("Потратить действие сейчас. Если до начала вашего следующего хода видимый враг {condition}, вы сможете атаковать его выбранным оружием за реакцию или отказаться."));
                            entry["supportNote"] = json!("Для заклинания напишите, например, «Готовлю Волшебную стрелу, когда враг начнёт колдовать». Ячейка тратится сразу, нужна концентрация. Выбор точки пока недоступен.");
                        }
                    }
                }
                for entry in actions {
                    match entry["id"].as_str() {
                        Some("divine-sense") => {
                            entry["description"] = json!("До конца следующего хода чувствуете тип и положение нежити, небожителей и исчадий в 60 футах без полного укрытия. Результат видите только вы.");
                            entry["mechanicsSupport"] = json!("partial");
                            entry["supportNote"] = json!("Освящённые и осквернённые места и предметы пока не отмечены на картах.");
                        }
                        Some("lay-on-hands") => {
                            entry["description"] = json!("Коснитесь союзника или напишите «Лечу себя наложением рук». Без указания суммы тратится столько очков, сколько не хватает цели, в пределах запаса.");
                        }
                        _ => {}
                    }
                }
            }
        }
        if !own {
            if public.get("classLevels").is_some_and(Value::is_object) {
                for key in ["classSpells", "knownSpellIds", "preparedSpellIds", "combatSpells", "bardSecrets", "scribedSpellIds"] {
                    public.shift_remove(key);
                }
            }
            if let Some(Value::Array(actions)) = public.get("combatActions") {
                let filtered: Vec<Value> = actions.iter().filter(|action| {
                    let id = js::s(get(Some(action), "id"));
                    !matches!(id.as_str(), "far-step-repeat" | "enervation-repeat" | "heat-metal-repeat" | "aura-of-vitality-self" | "aura-of-vitality-heal" | "witch-bolt-repeat" | "flame-blade-strike" | "vampiric-touch-repeat" | "grasping-vine-pull" | "swift-quiver-volley") && !id.starts_with("compulsion-")
                }).cloned().collect();
                public.insert("combatActions".into(), Value::Array(filtered));
            }
        }
        if public.get("characterSheet").is_some_and(|sheet| sheet["armor_class"]["dual_wielder_bonus"] == 1) {
            public.insert("armor".into(), public["characterSheet"]["armor_class"]["value"].clone());
        }
        let spellcasting = if own && js::truthy(public.get("characterSheet")) { sk_combat_content::combat_spells::hero_spellcasting_summary_for(Some(player)) } else { None };
        let state_truthy = state.filter(|state| js::truthy(Some(state)));
        if own {
            if let Some(state) = state_truthy {
                let id = Value::String(js::s(get(Some(player), "id")));
                let modes = sk_rules::reactions::hero_reaction_modes_for(state, Some(&id));
                public.insert("reactionModes".into(), Value::Array(modes));
            }
        }
        if let Some(spellcaster) = spellcasting {
            let mut sheet = spread_any(public.get("characterSheet"));
            sheet.insert("spellcaster".into(), spellcaster);
            public.insert("characterSheet".into(), Value::Object(sheet));
        }
        if let (true, Some(state), "dnd_5e_2014", Some(Value::Array(spells))) = (own, state_truthy, ruleset_id, public.get("combatSpells")) {
            let spells: Vec<Value> = spells
                .iter()
                .map(|spell| {
                    let mut entry = spread_any(Some(spell));
                    entry.insert("componentAvailability".into(), sk_rules::spells::components::spell_component_availability_for(state, Some(player), Some(spell)).to_value());
                    Value::Object(entry)
                })
                .collect();
            public.insert("combatSpells".into(), Value::Array(spells));
        }
        let inventory: Vec<Value> = arr(public.get("inventory"))
            .iter()
            .map(|item| {
                let capabilities = sk_items::item_catalog::item_viewer_capabilities(Some(item), ruleset_id);
                let with = match capabilities {
                    Some(mut capabilities) => {
                        if sk_core::game::has_feat_for_ruleset(ruleset_id, Some(player), "dual-wielder")
                            && sk_items::item_catalog::paired_weapon_allowed(Some(item), true)
                        {
                            capabilities["off_hand"] = json!(true);
                        }
                        if capabilities["use"]["kind"] == "spell_scroll" {
                            let spell = js::s(capabilities["use"].get("spell_id"));
                            if sk_combat_content::combat_spells::scroll_caster(player, &spell).is_none() {
                                capabilities["usable"] = json!(false);
                                capabilities["limitation"] = json!("Заклинания свитка нет в списке вашего класса.");
                            }
                        }
                        // Набор воды у городской чаши доступен только в приключении Асстохана.
                        if item["catalog_id"] == "srd_5_2_1:waterskin" && state_truthy.is_some_and(sk_scenario::protected_npcs::astohan_adventure) {
                            capabilities["mechanics_status"] = json!("partial");
                            capabilities["limitation"] = json!("У фонтана Штормберга можно наполнить бурдюк питьевой водой. Вес 5 фунтов уже учитывает воду. Расход воды и обезвоживание пока не моделируются.");
                        }
                        let mut copy = spread_any(Some(item));
                        copy.insert("capabilities".into(), capabilities);
                        Value::Object(copy)
                    }
                    None => item.clone(),
                };
                if own || !sk_items::item_catalog::PRIVATE_ITEM_ORIGIN_KINDS.contains(&js::s(get(Some(item), "origin")).as_str()) {
                    return with;
                }
                let mut rest = spread_any(Some(&with));
                rest.shift_remove("origin");
                Value::Object(rest)
            })
            .collect();
        public.insert("inventory".into(), Value::Array(inventory));
        out.push(Value::Object(public));
    }
    Ok(out)
}

/// `actorAppearancesForViewer(visible)`: облик фигурок только из уже
/// разрешённых записей комнаты.
pub fn actor_appearances_for_viewer(visible: Option<&Value>) -> Value {
    let mut appearances = Map::new();
    for (kind, key) in [("hero", "players"), ("enemy", "enemies"), ("summon", "actors"), ("neutral", "scene_npcs")] {
        let kind = Value::String(kind.into());
        for actor in arr(get(visible, key)) {
            if !sk_scene_base::actor_appearance::public_appearance_record(actor) {
                continue;
            }
            let id = text_of(get(Some(actor), "id"), 120);
            if id.is_empty() {
                continue;
            }
            let mut appearance = sk_scene_base::actor_appearance::actor_appearance_for(Some(&kind), Some(actor));
            if key == "players" {
                if let Some(look) = actor.get("appearanceV1").filter(|look| sk_chargen::hero_appearance::validate(look, actor.get("abilityGeneration")).is_ok()) {
                    appearance["customization"] = look.clone();
                }
            }
            appearances.insert(id, appearance);
        }
    }
    Value::Object(appearances)
}

/// `weatherByActorFor(state, { isAdmin, actorId })`.
fn weather_by_actor_for(state: &Value, is_admin: bool, actor_id: &str) -> Value {
    let party: HashSet<String> = arr(get(Some(state), "partyMemberIds")).iter().map(|id| js::string(Some(id))).collect();
    let mut ids: IndexSet<String> = IndexSet::new();
    for player in arr(get(Some(state), "players")) {
        let id = js::s(coalesce(get(Some(player), "id"), get(Some(player), "actor_id")));
        if !id.is_empty() && (is_admin || party.contains(&id) || id == actor_id) {
            ids.insert(id);
        }
    }
    Value::Object(ids.into_iter().map(|id| (id.clone(), sk_world_time::weather::weather_for_viewer(state, Some(&Value::String(id))))).collect())
}

fn suggested(room: &Value, actor: &Value) -> R<Value> {
    Ok(Value::Array(sk_tactical::action_hints::suggested_actions_for(Some(room), Some(actor))?.iter().map(|hint| hint.to_json()).collect()))
}

fn actor_list<'a>(state: Option<&'a Value>, keys: &[&str]) -> R<Vec<&'a Value>> {
    let mut list = Vec::new();
    for key in keys {
        match get(state, key) {
            None | Some(Value::Null) => {}
            Some(Value::Array(items)) => list.extend(items.iter()),
            Some(_) => return Err(ProjectionError::type_error(format!("state.{key} is not iterable"))),
        }
    }
    Ok(list)
}

fn actor_key(actor: &Value) -> R<String> {
    if actor.is_null() {
        return Err(ProjectionError::null_read("id"));
    }
    Ok(js::string(get(Some(actor), "id")))
}

/// Ветка ведущего `campaignStateForViewer`.
fn admin_room(state: &Value, actor: &Value) -> R<Value> {
    let actor_s = js::s(Some(actor));
    let source = Some(state);
    let scenario_id = scenario_id_for(source);
    // Эти поля ниже заменяются всегда: на их месте — `null` до замены (ключ
    // сохраняет позицию), сцена и герои не копируются впустую (Ск2).
    const REPLACED: [&str; 4] = ["scene", "players", "mechanics", "merchants"];
    let mut room: Map<String, Value> = match state {
        Value::Object(map) => map.iter().map(|(key, value)| (key.clone(), if REPLACED.contains(&key.as_str()) { Value::Null } else { value.clone() })).collect(),
        _ => spread_any(source),
    };
    if js::truthy(get(source, "world_offices")) {
        room.insert("world_offices".into(), Value::Array(sk_world_life::world_offices::offices_for_viewer(source, &json!({ "isAdmin": true }))));
    }
    for field in ["worldConversations", "memoryInProgress", "modifiedMemories"] {
        room.shift_remove(field);
    }
    let choices = sk_rules::spells::modify_memory::choices(state, &actor_s);
    if !choices.is_empty() {
        room.insert("memoryChoices".into(), Value::Array(choices));
    }
    let scene_npcs = sk_npc_world::npc_positioning::scene_npcs_for_viewer(state);
    let mut appearance_input = Map::new();
    for key in ["players", "enemies", "actors"] {
        if let Some(value) = get(source, key) {
            appearance_input.insert(key.into(), value.clone());
        }
    }
    appearance_input.insert("scene_npcs".into(), Value::Array(scene_npcs.clone()));
    room.insert("actor_appearances".into(), actor_appearances_for_viewer(Some(&Value::Object(appearance_input))));
    let merchants: Vec<Value> = list_or_empty(get(source, "merchants"), "state.merchants")?
        .iter()
        .map(|merchant| {
            let mut entry = spread_any(Some(merchant));
            let can_trade = sk_economy::merchant_economy::merchant_trade_availability_for(state, Some(merchant), false).can_trade;
            entry.insert("can_trade".into(), Value::Bool(can_trade));
            Value::Object(entry)
        })
        .collect();
    room.insert("merchants".into(), Value::Array(merchants));
    let audience = audience::scene_for(state, &actor_s, true);
    let mut scene = admin_scene_for(audience.as_ref().or_else(|| get(source, "scene")), &scenario_id);
    project_astohan_result(state, &mut scene);
    room.insert("scene".into(), scene);
    room.insert("scene_npcs".into(), Value::Array(protected_npcs_peaceful(state, scene_npcs)));
    // Герои — с производными полями (урок 2: в состоянии — пустые слоты).
    let players = sk_rules::derived::materialized_players(state);
    room.insert("players".into(), Value::Array(player_items_with_capabilities(players.as_ref(), "", &js::s(get(source, "ruleset_id")), source)?));
    if js::truthy(get(source, "world_deeds")) {
        let deeds = sk_world_time::world_deeds::world_deeds_feed(state, &json!({ "limit": 40 }));
        room.insert("world_deeds".into(), json!({ "schema_version": sk_world_time::world_deeds::WORLD_DEEDS_SCHEMA_VERSION, "deeds": deeds }));
    }
    if js::truthy(get(source, "offscreen_world")) {
        let steps = sk_world_story::offscreen_world::offscreen_world_feed(state, Some(&json!(20)));
        room.insert("offscreen_world".into(), json!({ "schema_version": sk_world_story::offscreen_world::OFFSCREEN_WORLD_SCHEMA_VERSION, "steps": steps }));
    }
    room.insert("courier_letters".into(), sk_world_life::courier_letters::courier_letters_for_viewer(state, &json!({ "isAdmin": true })));
    room.insert("law".into(), sk_society::law_and_order::law_for_viewer(state, &json!({ "isAdmin": true })));
    room.insert("loot_containers".into(), sk_director::loot_containers::loot_with_drop_visibility(state, Some(&Value::String(actor_s.clone())), Some(&Value::Bool(true)), sk_rules::validate::visible_drop_distance)?);
    room.insert("beasts".into(), sk_npc_world::beast_taming::beasts_for_viewer(state, &json!({ "isAdmin": true })));
    insert_viewer_cards(&mut room, state, &actor_s)?;
    room.insert("weather".into(), sk_world_time::weather::weather_for_viewer(state, Some(actor)));
    room.insert("weather_by_actor".into(), weather_by_actor_for(state, true, &actor_s));
    let mut mechanics = spread_any(coalesce(get(source, "mechanics"), None));
    project_authored_epilogue(state, &mut mechanics);
    project_court(state, &mut mechanics);
    let mut movement = Map::new();
    for actor in actor_list(source, &["players", "actors", "enemies"])? {
        let id = actor_key(actor)?;
        movement.insert(id.clone(), sk_rules::geometry::movement::movement_for_actor(state, &id));
    }
    mechanics.insert("movement".into(), Value::Object(movement));
    let mut dice = Map::new();
    for player in list_or_empty(get(source, "players"), "state.players")? {
        let id = actor_key(player)?;
        let pool = sk_rules::rest::hit_point_dice_pool_for_actor(state, &js::s(get(Some(player), "id"))).map_or(Value::Null, sk_rules::rest::HitPointDicePool::to_value);
        dice.insert(id, pool);
    }
    mechanics.insert("hit_point_dice".into(), Value::Object(dice));
    room.insert("mechanics".into(), Value::Object(mechanics));
    let room = Value::Object(room);
    let hints = suggested(&room, &Value::String(actor_s))?;
    let Value::Object(mut room) = room else { return Ok(room) };
    room.insert("suggested_actions".into(), hints);
    Ok(Value::Object(room))
}

/// Карточки под героя-зрителя: таверна, благословения, взлом, двор сценария,
/// разговоры сцены — одинаковые у ведущего и у игрока.
fn insert_viewer_cards(room: &mut Map<String, Value>, state: &Value, actor_s: &str) -> R<()> {
    let scouts = sk_rules::resolve::spell::scout::view(state,actor_s);
    if !scouts.is_empty() { room.insert("scouts".into(), Value::Array(scouts)); }
    let player = json!({ "playerId": actor_s });
    let actor_value = Value::String(actor_s.to_string());
    room.insert("tavern".into(), sk_npc_world::tavern_life::tavern_for_viewer(state, &player).unwrap_or(Value::Null));
    room.insert("blessings".into(), sk_npc_world::blessings::blessings_for_viewer(state, &player));
    room.insert("lockpicking".into(), sk_ruleset::lockpicking::lockpicking_for_viewer(Some(state), Some(&actor_value)));
    let court = match sk_attention::scenario_attention::scenario_court_for_viewer(state, actor_s)
        .filter(|_| sk_social::court::audience_refusal(state, actor_s).is_none())
    {
        Some(court) => serde_json::to_value(court).map_err(|error| ProjectionError::type_error(error.to_string()))?,
        None => Value::Null,
    };
    room.insert("scenario_court".into(), court);
    // У каждого героя свой допуск. Не передаём ни причину, ни скрытое
    // назначение нового представителя, только доступность уже видимого действия.
    if let Some(report) = room.get_mut("worldMemory").and_then(|memory| memory.get_mut("quests"))
        .and_then(Value::as_array_mut).and_then(|quests| quests.iter_mut().find(|quest| {
            quest["id"] == sk_social::court::CROWN_REPORT && quest["status"] == "offered"
        }))
    {
        if sk_social::court::report_refusal(state, actor_s).is_some() {
            report["can_accept"] = Value::Bool(false);
        }
    }
    // Только когда действие доступно: прочие комнаты и эталоны без ключа.
    if let Some(choices) = sk_rules::validate::scenario_lines::scenario_choices_for_viewer(state, actor_s) {
        room.insert("scenario_choices".into(), choices);
    }
    if let Some(evidence) = sk_story::campaign_dialogues::dialogue_evidence_for_viewer(state, actor_s) {
        room.insert("dialogue_evidence".into(), evidence);
    }
    room.insert("scene_dialogues".into(), sk_rules::preview_checks::dialogue::for_viewer(state, &actor_value));
    Ok(())
}

/// `campaignStateForViewer(state, user, actorId)`: комната для зрителя.
/// Ведущему — состояние целиком плюс вычисленные карточки; игроку — строгая
/// проекция, которая собирается из разрешённого. `None` — `undefined`.
pub fn campaign_state_for_viewer(state: Option<&Value>, user: Option<&Value>, actor_id: Option<&Value>) -> ProjectionResult<Option<Value>> {
    let Some(state) = state else { return Ok(None) };
    if !objectish(Some(state)) {
        return Ok(Some(state.clone()));
    }
    viewer_memo::project(state, user, actor_id)
}

/// Память проекций зрителя (урок 11). После команды одно и то же состояние
/// проецируется для одного зрителя несколько раз: ответ на ход, живой поток,
/// следующее чтение комнаты, состояние для рассказчика. Проекция — чистая
/// функция `(state, user, actor_id)`; ключ — SHA-256 сериализации состояния
/// вместе с `user` и `actor_id` (с порядком ключей). Это память по
/// значению входа, а не пересчёт по событиям: новое состояние проецируется
/// заново целиком. Ошибки не запоминаются.
mod viewer_memo {
    use std::collections::VecDeque;
    use std::sync::{LazyLock, Mutex, PoisonError};

    use serde_json::Value;

    use super::R;

    const LIMIT: usize = 16;

    struct Entry {
        key: [u8; 32],
        projected: Value,
    }

    static KNOWN: LazyLock<Mutex<VecDeque<Entry>>> = LazyLock::new(|| Mutex::new(VecDeque::new()));

    /// Отпечаток входа: сериализация сохраняет порядок ключей, поэтому
    /// объекты с иным порядком — разные входы (проекция его повторяет).
    /// `None` (`undefined`) и `Some(null)` — разные входы: флаг присутствия
    /// стоит перед значением.
    fn fingerprint(state: &Value, user: Option<&Value>, actor_id: Option<&Value>) -> Option<[u8; 32]> {
        serde_json::to_vec(&(state, user.is_some(), user, actor_id.is_some(), actor_id)).ok().map(sk_core::hash::sha256)
    }

    pub(super) fn project(state: &Value, user: Option<&Value>, actor_id: Option<&Value>) -> R<Option<Value>> {
        let key = fingerprint(state, user, actor_id);
        if let Some(key) = key {
            let known = KNOWN.lock().unwrap_or_else(PoisonError::into_inner);
            if let Some(entry) = known.iter().find(|entry| entry.key == key) {
                return Ok(Some(entry.projected.clone()));
            }
        }
        let actor = super::actor_arg(actor_id);
        let projected = super::room_for_viewer(state, user, &actor)?;
        if let Some(key) = key {
            let mut known = KNOWN.lock().unwrap_or_else(PoisonError::into_inner);
            known.push_front(Entry { key, projected: projected.clone() });
            known.truncate(LIMIT);
        }
        Ok(Some(projected))
    }
}

/// Результат меняется вместе с положением героев. Он не попадает в общий
/// журнал, данные карты или подсказки другим участникам.
fn show_detection(room: &mut Value, state: &Value, actor: &Value) {
    let id = js::s(Some(actor));
    let Some(report) = sk_rules::spells::senses::detection_for(state, &id) else { return };
    let spell = report["spell_id"].as_str().unwrap_or_default();
    let (author, empty) = match spell {
        "detect-evil-and-good" => ("Обнаружение зла и добра", "В пределах 30 футов присутствие искомых существ не ощущается."),
        "detect-poison-and-disease" => ("Обнаружение болезней и яда", "В пределах 30 футов признаков яда и болезни не обнаружено."),
        "detect-magic" => ("Обнаружение магии", "В пределах 30 футов признаков магии нет."),
        _ => return,
    };
    let results: Vec<String> = arr(report.get("signals")).iter().filter_map(|signal| {
        let label = match signal.get("kind")?.as_str()? {
            "magic" => return Some("В пределах 30 футов чувствуется магия.".to_string()),
            "undead" => "Нежить",
            "fiend" => "Исчадие",
            "celestial" => "Небожитель",
            "aberration" => "Аберрация",
            "fey" => "Фея",
            "elemental" => "Элементаль",
            "poisoned" => "Признаки отравления",
            "diseased" => "Признаки болезни",
            "basic-poison" => "Простой яд",
            "venomous" => "Ядовитый зверь",
            _ => return None,
        };
        Some(format!("{label} в клетке ({}, {}).", signal["x"].as_i64()?, signal["y"].as_i64()?))
    }).collect();
    let text = if results.is_empty() { empty.to_string() } else { results.join(" ") };
    if let Some(messages) = room.get_mut("messages").and_then(Value::as_array_mut) {
        messages.push(json!({"id":format!("divination:{spell}:{id}"), "speaker":"system", "author":author, "text":text, "timestamp":"Сейчас"}));
    }
    room["divination"] = report;
}

/// Комната зрителя: ведущему — [`admin_room`], игроку — [`player_room`]; в
/// обоих героях своя картинка (этап В5, `sk_rules::custom_images`)
/// подставлена в портрет и вещи — её видит тот, кто видит героя.
fn room_for_viewer(state: &Value, user: Option<&Value>, actor: &Value) -> R<Value> {
    let scoped = if state["table_mode"] == true && is_admin(user) {
        let mut player = user.cloned().unwrap_or_default();
        player["role"] = json!("player");
        Some(player)
    } else { None };
    let user = scoped.as_ref().or(user);
    let mut room = if is_admin(user) { admin_room(state, actor)? } else { player_room(state, user, actor)? };
    // Состав сундуков зависит от текущей позиции именно этого героя.
    let chests = sk_rules::world_chests::for_viewer(state, actor.as_str().unwrap_or_default());
    if let Some(fields) = room.as_object_mut() {
        fields.shift_remove("world_chests");
        if !chests.is_empty() {
            fields.insert("world_chests".into(), Value::Array(chests));
        }
    }
    if state["ares_departure_required"] == true {
        let own = if is_admin(user) {
            arr(state.get("partyMemberIds"))
        } else {
            arr(table::member(state, user).and_then(|member| member.get("heroIds")))
        };
        let waiting: Vec<_> = own.iter().filter_map(Value::as_str)
            .filter(|id| sk_story::campaign_dialogues::awaits_departure(state, id)).collect();
        if !waiting.is_empty() {
            room["awaiting_departure"] = json!(waiting);
        }
    }
    let owned = table::member(state, user).or_else(|| user.filter(|u| u.get("campaignMemberships").is_none()));
    creature_throw::options(state, &mut room, actor, owned);
    sk_rules::resolve::city_jobs::project(&mut room, state, arr(owned.and_then(|m| m.get("heroIds"))));
    if let Some(fields) = room.as_object_mut() { fields.shift_remove(sk_rules::resolve::spell::minds::KEY); }
    sk_rules::resolve::errands::project(&mut room, state, arr(owned.and_then(|m| m.get("heroIds"))), actor);
    sk_rules::resolve::road_events::project(&mut room, state, arr(owned.and_then(|m| m.get("heroIds"))), actor);
    impressions::project(&mut room, state, actor)?;
    guard_inquiry::project(&mut room, state, actor);
    guard_case::project(&mut room, state, actor);
    street::project(&mut room, state, actor, user);
    if sk_ruleset::catalog_policy::active(state) {
        room["catalog_policy_id"] = json!(sk_ruleset::catalog_policy::PHB_2014_CORE);
        if let Some(resources) = room.pointer_mut("/mechanics/resources").and_then(Value::as_object_mut) {
            for hero in arr(state.get("players")) {
                if let Some(pool) = resources.get_mut(&sk_core::game::actor_id(hero)).and_then(Value::as_object_mut) {
                    pool.retain(|key, _| sk_combat_content::combat_spells::core_policy::resource_allowed(key));
                }
            }
        }
    } else if let Some(fields) = room.as_object_mut() {
        fields.shift_remove("catalog_policy_id");
    }
    // Реестр включает и вещи, которых больше нет в видимом инвентаре.
    if let Some(mechanics) = room.get_mut("mechanics").and_then(Value::as_object_mut) {
        mechanics.shift_remove(sk_rules::custom_images::STATE_KEY);
        mechanics.shift_remove(sk_rules::bestiary::STATE_KEY);
        mechanics.shift_remove("witness_magic");
        if let Some(panel) = sk_rules::witnesses::panel(state, &js::s(Some(actor))) {
            mechanics.insert("witness_panel".into(), panel);
        }
    }
    show_detection(&mut room, state, actor);
    if let Some(Value::Array(players)) = room.get_mut("players") {
        sk_rules::custom_images::overlay_players(state, players);
    }
    if !is_admin(user) {
        item_refs::room(&mut room, state, &js::s(Some(actor)));
    }
    if let Some(found) = sk_rules::combat::divine_sense::perception_for(state, &js::s(Some(actor))) {
        // Личная сводка живёт только в проекции. В общей летописи и во
        // входе рассказчика не остаётся ни одной тайной клетки.
        let locations: Vec<String> = found.iter().map(|entry| {
            let name = match entry["type"].as_str() {
                Some("celestial") => "небожитель",
                Some("fiend") => "исчадие",
                _ => "нежить",
            };
            format!("{} в клетке ({}, {})", name, entry["x"], entry["y"])
        }).collect();
        let text = if locations.is_empty() {
            "В пределах 60 футов вы не ощущаете ни нежити, ни исчадий, ни небожителей.".to_string()
        } else {
            format!("В пределах 60 футов — {}.", locations.join(", "))
        };
        if let Some(messages) = room.get_mut("messages").and_then(Value::as_array_mut) {
            messages.push(json!({ "id": format!("divine-sense:{}", js::s(Some(actor))), "speaker": "system", "author": "Божественное чувство", "text": text, "timestamp": "Сейчас" }));
        }
        room["divineSense"] = Value::Array(found);
    }
    if state["table_mode"] == true {
        table::project(&mut room, state, user);
    }
    sk_rules::geometry::stormberg::project_ferry_bank(state, &mut room);
    Ok(room)
}

/// Проекция без памяти — то, что запоминает [`viewer_memo`].
#[cfg(test)]
fn campaign_state_for_viewer_uncached(state: &Value, user: Option<&Value>, actor_id: Option<&Value>) -> R<Option<Value>> {
    let actor = actor_arg(actor_id);
    room_for_viewer(state, user, &actor).map(Some)
}

#[cfg(test)]
mod viewer_memo_tests {
    use serde_json::{json, Value};

    use super::{arr, campaign_state_for_viewer, campaign_state_for_viewer_uncached, get};
    use sk_core::js;

    /// Память отдаёт то же, что проекция без неё, на повторе, после смены
    /// состояния и между зрителями одного состояния.
    #[test]
    fn memo_matches_uncached_projection() {
        let player = json!({ "id": "user-a", "role": "player" });
        let other = json!({ "id": "user-b", "role": "player" });
        let admin = json!({ "id": "gm", "role": "admin" });
        let state = |hp: i64| json!({ "state_version": hp, "players": [{ "id": "hero-a", "hp": hp, "maxHp": 12 }, { "id": "hero-b", "hp": 9, "maxHp": 9 }],
            "npcs": [{ "id": "npc-1", "name": "Страж", "hp": 7, "ac": 15, "visibility": "gm_only" }], "objective": "Пройти мост" });
        for round in 0..2 {
            for hp in [12, 5] {
                for (user, actor) in [(&player, "hero-a"), (&other, "hero-b"), (&admin, "")] {
                    let actor = Value::String(actor.into());
                    let expected = campaign_state_for_viewer_uncached(&state(hp), Some(user), Some(&actor)).expect("проекция");
                    assert_eq!(campaign_state_for_viewer(Some(&state(hp)), Some(user), Some(&actor)).expect("проекция"), expected, "{round} {hp} {user}");
                }
            }
        }
    }

    #[test]
    fn astohan_camp_objective_is_viewer_scoped() {
        let user = json!({ "id": "user-a", "role": "player" });
        let actor = Value::String("hero".into());
        let camp_fact = "fact:secret:scenario:astohan-dragon-hunt:camp-gedrik";
        let page_fact = "fact:secret:scenario:astohan-dragon-hunt:stormberg-journal-page";
        let fact = |id: &str, subject: &str| json!({
            "id": id, "subject_id": subject, "predicate": "gm_secret", "visibility": "gm_only", "status": "active",
            "object": "{\"topic\":\"поход на Вулканиса\",\"skills\":[\"insight\"]}", "summary": id,
        });
        let state = json!({
            "sessionCode": "ASTOHAN-CAMP-TEST", "partyMemberIds": ["hero", "ally"], "players": [{"id":"hero"}, {"id":"ally"}],
            "campaignConcept": { "arc": { "version": "skazanie:scenario-arc-v1", "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } },
            "adventure": { "chapter": 2 },
            "scene": { "location_id": "astohan-quiet-watch-camp", "location": "Лагерь Тихой Стражи", "objective": "Выяснить, почему дракон ищет коменданта Гедрика Сола" },
            "dialogues": {},
            "worldMemory": {
                "entities": [
                    { "id": "astohan-quiet-watch-camp", "kind": "location", "name": "Лагерь Тихой Стражи", "visibility": "party" },
                    { "id": "astohan-stormberg", "kind": "location", "name": "Штормберг", "visibility": "party" },
                ],
                "facts": [fact(camp_fact, "astohan-quiet-watch-camp"), fact(page_fact, "astohan-stormberg")],
                "knowledge_revealed": [{ "id": "known-camp", "hero_id": "hero", "fact_id": camp_fact, "recorded_at_minutes": 1 }],
                "quests": [{ "id": "quest:chapter:2", "status": "active", "visibility": "party", "objectives": ["Выяснить, почему дракон ищет коменданта Гедрика Сола"], "clock": { "current": 0, "max": 2 } }],
            },
        });
        let camp_only = campaign_state_for_viewer_uncached(&state, Some(&user), Some(&actor)).unwrap().unwrap();
        assert_eq!(get(get(Some(&camp_only), "scene"), "objective").and_then(Value::as_str), Some("Найти страницу журнала похода у Орена Фаля в Архиве Сломанного Клыка"));
        let mut both = state.clone();
        both.get_mut("worldMemory").and_then(Value::as_object_mut).and_then(|memory| memory.get_mut("knowledge_revealed")).and_then(Value::as_array_mut).unwrap().push(json!({ "id": "known-page", "hero_id": "hero", "fact_id": page_fact, "recorded_at_minutes": 1 }));
        let both = campaign_state_for_viewer_uncached(&both, Some(&user), Some(&actor)).unwrap().unwrap();
        let objectives = arr(get(get(get(Some(&both), "worldMemory"), "quests").and_then(Value::as_array).and_then(|items| items.first()), "objectives"));
        assert!(objectives.iter().any(|objective| js::s(Some(objective)).contains("попросить Ареса подписать")));
    }
}

/// Смена поста видна даже при скрытой середине пути, но тогда след целиком
/// остаётся на сервере. Подсветка аудиенции не заменяет разведку.
fn project_recent_walks(state: &Value, npcs: &mut [Value]) {
    let scene = Scene::new(state);
    for post in arr(state["npc_world"].get("placements")) {
        let Some(path) = sk_npc_world::npc_positioning::recent_walk(post) else { continue };
        let Some(npc) = npcs.iter_mut().find(|npc| {
            npc["id"] == post["npc_id"] && npc["location_id"] == post["location_id"]
                && npc["x"] == post["x"] && npc["y"] == post["y"] && npc["alive"] == true
                && matches!(npc["stance"].as_str(), Some("neutral" | "guarded"))
        }) else { continue };
        if path.iter().all(|&(x, y)| {
            match scene.cell(sk_geometry::Point::new(x as f64, y as f64)) {
                Some(cell) => cell["revealed"] == true,
                None => scene.map().and_then(|map| tmap::cell_at(map, x, y)).is_some_and(|cell| cell.revealed),
            }
        }) {
            npc["recent_path"] = Value::Array(path.into_iter().map(|(x, y)| json!({"x": x, "y": y})).collect());
        }
    }
}

#[test]
fn npc_path_never_bridges_hidden_cells() {
    let npc = json!({"id":"n","location_id":"inn","x":2,"y":0,"alive":true,"stance":"neutral"});
    let mut state = json!({
        "scene":{"cells":[{"x":0,"y":0,"revealed":true},{"x":1,"y":0,"revealed":false},{"x":2,"y":0,"revealed":true}]},
        "npc_world":{"placements":[{"npc_id":"n","location_id":"inn","x":2,"y":0,"schema_version":2,
          "recent_path":[{"x":0,"y":0},{"x":1,"y":0,"private":true},{"x":2,"y":0}]}]}
    });
    let mut visible = [npc.clone()];
    project_recent_walks(&state, &mut visible);
    assert_eq!(visible[0], npc);
    state["scene"]["cells"][1]["revealed"] = json!(true);
    project_recent_walks(&state, &mut visible);
    assert_eq!(visible[0]["recent_path"], json!([{"x":0,"y":0},{"x":1,"y":0},{"x":2,"y":0}]));
}

/// Мирное сюжетное лицо сценария (решение владельца Р11) боем не начинается:
/// флаг `can_start_combat` у его фишки — `false`, и клиент не предлагает по
/// нему удар-открытие. Отказ в правилах — `sk-rules` (`SCENARIO_NPC_PROTECTED`).
fn protected_npcs_peaceful(state: &Value, mut scene_npcs: Vec<Value>) -> Vec<Value> {
    use sk_scenario::protected_npcs::{ares_unavailable, scenario_npc_protected, ARES_ID};
    let peaceful = state["scene"]["map"].is_object() && state["mechanics"]["combat"]["active"] != true;
    if peaceful {
        sk_npc_world::npc_positioning::project_activities(state, &mut scene_npcs);
        project_recent_walks(state, &mut scene_npcs);
    }
    for npc in &mut scene_npcs {
        let id = js::s(npc.get("id"));
        // Сдавшийся Арес может оставаться на карте с положительными ОЗ.
        // Его судьбу решают через действия с пленным, новый бой недоступен.
        if npc.get("can_start_combat") == Some(&Value::Bool(true)) && (scenario_npc_protected(state, &id) || (id == ARES_ID && ares_unavailable(state))) {
            npc["can_start_combat"] = Value::Bool(false);
        }
        if peaceful && npc["alive"] == true && npc["stance"] == "neutral" {
            if let Some(seat) = state["mechanics"]["council_seats"][&id].as_str() {
                npc["seat_id"] = json!(seat);
            }
        }
    }
    scene_npcs
}

/// После эпилога строка цели показывает уже объявленную развязку. Ход,
/// записавший награды, может оставить в самой сцене прежнюю цель задания.
/// Исход не угадываем по скрытым фактам или состоянию ещё идущего боя.
fn project_astohan_result(state: &Value, scene: &mut Value) -> bool {
    let lifecycle = &state["mechanics"]["campaign_lifecycle"];
    if !matches!(lifecycle["status"].as_str(), Some("completed" | "archived" | "failed"))
        || !sk_scenario::protected_npcs::astohan_adventure(state)
    {
        return false;
    }
    if let Some(scene) = scene.as_object_mut() {
        let fallback = if lifecycle["status"] == "failed" { "Приключение завершилось поражением" } else { "Приключение завершено" };
        let title = lifecycle["ending"]["title"].as_str().filter(|title| !title.trim().is_empty()).unwrap_or(fallback);
        scene.insert("objective".into(), json!(title));
    }
    true
}

/// Следующий шаг выводится из уже открытой зрителю памяти.
fn apply_astohan_journal_guidance(state: &Value, scene: &mut Value, memory: &mut Value, hero: &str) {
    let concept = state.get("campaignConcept");
    let arc = get(concept, "arc");
    if !is_str(get(arc, "scenario_id"), "astohan-dragon-hunt") || !is_str(get(arc, "version"), "skazanie:scenario-arc-v1")
        || get(arc, "scenario_version").and_then(Value::as_u64) != Some(1) || is_str(get(concept, "campaign_mode"), "persistent") {
        return;
    }
    let knows = |clue: &str| {
        let id = format!("fact:secret:scenario:astohan-dragon-hunt:{clue}");
        arr(memory.get("facts")).iter().any(|fact| is_str(fact.get("predicate"), "discovery") && is_str(fact.get("supersedes_fact_id"), &id))
            || arr(memory.get("knowledge_revealed")).iter().any(|entry| is_str(entry.get("fact_id"), &id))
    };
    let testimony = knows("camp-gedrik");
    let both = testimony && knows("stormberg-journal-page");
    let signed = plain(state.get("dialogues")).is_some_and(|dialogues| dialogues.values().any(|entry| {
        arr(entry.get("flags")).iter().any(|flag| is_str(Some(flag), "ares-signed-confession"))
    }));
    let independent = sk_scenario::protected_npcs::crown_independent(state);
    let estranged = sk_social::court::personal_conflict(state, hero);
    let personal = estranged || sk_social::court::refused_service(state, hero);
    if independent || personal || sk_social::court::audience_refusal(state, hero).is_some() {
        // Сохранённая прежней версией цель аудиенции могла остаться у уже
        // ушедшего от короны героя. Общее решение и квесты других не трогаем.
        let stale = |value: &Value| value.as_str().is_some_and(|text| {
            text.starts_with("Получить поручение Ареса") || text.starts_with("Получить кошель короля")
        });
        let next = if signed { "Предъявить подписанное признание Саргату в Жаровне Вулканиса." }
            else if both && sk_social::court::public_hearing(state) { "Двор выслушал показания. Обсудить с Саргатом условия мира." }
            else if both { "Предъявить двору собранные показания или обсудить их с Саргатом." }
            else if testimony { "Сверить показания Гедрика с походным журналом в архиве Штормберга." }
            else { "Изучить донесения о налёте и выбрать, с чего начать расследование." };
        if is_str(scene.get("location_id"), "astohan-stormberg") && stale(&scene["objective"]) {
            scene["objective"] = json!(next);
        }
        for quest in memory["quests"].as_array_mut().into_iter().flatten() {
            if quest["status"] != "active" {
                continue;
            }
            if quest["id"] == "quest:chapter:1" && stale(&quest["title"]) {
                quest["title"] = json!(next);
            }
            // Та же начальная цель есть в списке задач расследования.
            // Остальные пункты и ответственного за общее задание сохраняем.
            for entry in quest.get_mut("objectives").and_then(Value::as_array_mut).into_iter().flatten() {
                if stale(entry) {
                    *entry = json!(next);
                }
            }
        }
        if independent || estranged {
            return;
        }
    }
    if !testimony {
        return;
    }
    let wants_signature = both && !signed;
    let current_id = format!("quest:chapter:{}", js::s(get(state.get("adventure"), "chapter")));
    let at_camp = is_str(scene.get("location_id"), "astohan-quiet-watch-camp")
        && is_str(scene.get("objective"), "Выяснить, почему дракон ищет коменданта Гедрика Сола");
    let objective = if wants_signature { "Запросить через канцелярию Штормберга подписанное признание Ареса" }
        else if both { "Предъявить подписанное признание Саргату в Жаровне Вулканиса" }
        else { "Найти страницу журнала похода у Орена Фаля в Архиве Сломанного Клыка" };
    if at_camp {
        if let Some(scene) = scene.as_object_mut() {
            scene.insert("objective".into(), json!(objective));
        }
    }

    let Some(quests) = memory.get_mut("quests").and_then(Value::as_array_mut) else { return };
    let active = |quest: &Value| is_str(quest.get("status"), "active");
    let current = quests.iter().position(|quest| active(quest) && is_str(quest.get("id"), &current_id));
    if at_camp {
        if let Some(quest) = current.and_then(|index| quests[index].as_object_mut()) {
            quest.insert("title".into(), json!(objective));
            quest.insert("objectives".into(), json!([objective]));
        }
    }
    let investigation = quests.iter().position(|quest| active(quest) && quest.get("id").and_then(Value::as_str)
        .and_then(|id| id.strip_prefix("quest-")).is_some_and(|seed| seed.len() == 12 && seed.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))));
    if wants_signature {
        if let Some(quest) = investigation.or(current).and_then(|index| quests[index].as_object_mut()) {
            let mut objectives = arr(quest.get("objectives")).to_vec();
            objectives.insert(0, json!("Собранные улики позволяют попросить Ареса подписать признание для мирного договора с Саргатом"));
            quest.insert("objectives".into(), Value::Array(objectives));
        }
    }
}

/// Ветка игрока `campaignStateForViewer`.
fn player_room(raw_state: &Value, user: Option<&Value>, actor: &Value) -> R<Value> {
    let actor_s = js::s(Some(actor));
    let quest_state = sk_society::quest_consequences::quest_state_for_viewer(raw_state, &viewer_for(Some(raw_state), user, actor));
    let state = &quest_state;
    let source = Some(state);
    let viewer = viewer_for(source, user, actor);
    // `{ locationMaps, scene, worldMemory, social, ...projectable }`: копируются
    // только оставшиеся поля — карты и сцена (большая часть состояния) не
    // копируются ради того, чтобы тут же их выбросить (Ск2).
    const SET_ASIDE: [&str; 11] = [
        "locationMaps", "scene", "worldMemory", "social", "modifiedMemories", "memoryInProgress", "worldConversations",
        "world_assault_request", "world_assault", "road_fight", "bandit_camp_return",
    ];
    // Герои — с производными полями (урок 2: в состоянии на их месте пустые
    // слоты): проекция видимости обходит их так же, как в JS.
    let projectable: Map<String, Value> = match source {
        Some(Value::Object(map)) => map
            .iter()
            .filter(|(key, _)| !SET_ASIDE.contains(&key.as_str()))
            .map(|(key, value)| (key.clone(), if key == "players" { sk_rules::derived::materialized_players(state).unwrap_or_else(|| value.clone()) } else { value.clone() }))
            .collect(),
        other => {
            let mut projectable = spread_any(other);
            for key in SET_ASIDE {
                projectable.shift_remove(key);
            }
            projectable
        }
    };
    let visible = match project(&Value::Object(projectable), &viewer) {
        Some(value @ Value::Object(_)) => value,
        Some(Value::Null) | None => Value::Object(Map::new()),
        Some(other) => other,
    };
    let visible_ref = Some(&visible);
    let mut public_state = spread_any(visible_ref);
    for key in [
        "locationMaps",
        "npc_world",
        "world_offices",
        "levelEntities",
        "world_deeds",
        "law",
        "loot_containers",
        "tavern",
        "blessings",
        "courier_letters",
        "scenario_attention",
        "scenario_knight",
        "dialogues",
    ] {
        public_state.shift_remove(key);
    }
    // Белый список: ключ состояния без решения в `PROJECTED_STATE_KEYS`
    // (например `locationLevels` — этажи всех локаций) игроку не уходит.
    public_state.retain(|key, _| PROJECTED_STATE_KEYS.contains(&key.as_str()));
    if let Some(log) = public_state.get_mut("economyLog").and_then(Value::as_array_mut) {
        log.retain(|entry| !matches!(entry["type"].as_str(), Some("pickpocket" | "stolen_receipt"))
            || (!actor_s.is_empty() && entry["actorId"] == actor_s));
    }
    let raw_scene = get(source, "scene");
    let current_location = js::s(coalesce(coalesce(get(raw_scene, "location_id"), get(raw_scene, "locationId")), get(get(source, "worldMap"), "currentLocationId")));
    let scenario_id = scenario_id_for(source);
    let audience = audience::scene_for(state, &actor_s, false);
    let scene = public_scene_for_with_scenario(audience.as_ref().or(raw_scene), get(get(source, "locationLevels"), &current_location), &scenario_id)?;
    let merchants: Vec<Value> = arr(get(visible_ref, "merchants"))
        .iter()
        .filter(|merchant| sk_rules::merchants::at_counter(state, &actor_s, &js::s(merchant.get("id"))))
        .filter(|merchant| sk_economy::merchant_economy::merchant_trade_availability_for_actor(state, Some(merchant), false, &actor_s).can_trade)
        .map(sk_economy::merchant_economy::public_merchant_for)
        .collect();
    let sight = EnemySight::new(state, &viewer);
    sight.filter_ids(&mut public_state, "turn_phase_actor_ids");
    if let Some(Value::Object(clock)) = public_state.get_mut("turn_clock") {
        sight.filter_ids(clock, "actor_ids");
        if let Some(index) = sight.projected_index(clock, arr(state["mechanics"]["combat"].get("initiative"))) {
            clock.insert("active_index".into(), index);
        }
    }
    let enemies = sight.cards(arr(get(visible_ref, "enemies")), state, actor)?;
    let mut actors = Vec::new();
    for entry in arr(get(visible_ref, "actors")) {
        if entry.is_null() {
            return Err(ProjectionError::type_error("Cannot destructure 'actor' as it is null."));
        }
        actors.push(public_actor_with_footprint(entry, false));
    }
    let mut scene_npcs = sk_npc_world::npc_positioning::scene_npcs_for_viewer(state);
    // Дополнительный свет относится только к плану зала. Посты персонажей,
    // эффекты и журнал проверяем по исследованным клеткам исходной сцены.
    let cell_keys = if audience.is_some() {
        scene_revealed_keys(raw_scene)?
    } else {
        revealed_keys_from_cells(scene.get("cells"))
    };
    if audience.is_some() || raw_scene.is_some_and(|raw| raw["map"].is_object()) {
        // В сокращённой сцене отдельных клеток может не быть. Только тогда
        // читаем слой исследования исходной карты. Явный туман остаётся в силе,
        // дополнительный свет аудиенции не даёт сведений о собеседниках.
        let original = Scene::new(state);
        scene_npcs.retain(|npc| public_point(Some(npc)).is_some_and(|point| {
            cell_keys.contains(&point.key())
                || (original.cell(sk_geometry::Point::new(point.x as f64, point.y as f64)).is_none()
                    && original.map().and_then(|map| tmap::cell_at(map, point.x, point.y)).is_some_and(|cell| cell.revealed))
        }));
    }
    let public_players = public_state.get("players").cloned();
    let visible_ids: IndexSet<String> = arr(public_players.as_ref())
        .iter()
        .chain(enemies.iter())
        .chain(actors.iter())
        .chain(scene_npcs.iter())
        .map(|entry| text_of(get(Some(entry), "id"), 120))
        .filter(|id| !id.is_empty())
        .collect();
    let enemy_set = enemy_ids(source)?;
    let mut social_ids: IndexSet<String> = IndexSet::new();
    for npc in list_or_empty(get(get(source, "social"), "npcs"), "state.social.npcs")? {
        social_ids.insert(actor_key(npc)?);
    }
    let raw_mechanics = get(visible_ref, "mechanics");
    let mechanics = if objectish(raw_mechanics) {
        Some(player_mechanics(state, raw_mechanics, actor, &public_players, &actors, &enemy_set, &visible_ids, &cell_keys, &social_ids, &sight)?)
    } else {
        raw_mechanics.cloned()
    };
    let mut room = public_state;
    room.insert("players".into(), Value::Array(player_items_with_capabilities(public_players.as_ref(), &actor_s, &js::s(get(source, "ruleset_id")), source)?));
    room.insert("actors".into(), Value::Array(actors));
    room.insert("scene".into(), scene);
    room.insert("adventure".into(), public_adventure_for(get(visible_ref, "adventure"))?);
    room.insert("worldMap".into(), public_world_map_for(coalesce(get(visible_ref, "worldMap"), get(source, "worldMap")))?);
    let viewer_card = json!({ "playerId": actor_s, "isAdmin": false, "isPartyMember": true });
    let mut memory = sk_memory::world_memory::world_memory_for_viewer(get(source, "worldMemory").unwrap_or(&Value::Null), &viewer_card);
    if let Some(scene) = room.get_mut("scene") {
        if !project_astohan_result(state, scene) {
            apply_astohan_journal_guidance(state, scene, &mut memory, &actor_s);
        }
    }
    room.insert("worldMemory".into(), compact_public_memory(memory, user));
    // Карточка зрителя со `state` — без копии состояния в неё (Ск4).
    room.insert("social".into(), sk_social::npc_social::npc_social_for_viewer_in(get(source, "social").unwrap_or(&Value::Null), &viewer_card, state));
    room.insert("scene_npcs".into(), Value::Array(protected_npcs_peaceful(state, scene_npcs)));
    if js::truthy(get(source, "world_offices")) {
        let offices = sk_world_life::world_offices::offices_for_viewer(source, &json!({ "isPartyMember": true, "playerId": actor_s }));
        room.insert("world_offices".into(), Value::Array(offices));
    }
    room.insert("captives".into(), sk_world_life::captives::captives_for_viewer(state, &json!({ "isAdmin": false })));
    room.insert("loot_containers".into(), sk_director::loot_containers::loot_with_drop_visibility(state, Some(&Value::String(actor_s.clone())), Some(&Value::Bool(false)), sk_rules::validate::visible_drop_distance)?);
    room.insert("beasts".into(), sk_npc_world::beast_taming::beasts_for_viewer(state, &json!({ "isAdmin": false })));
    room.insert("law".into(), sk_society::law_and_order::law_for_viewer(state, &json!({ "isAdmin": false, "actor_id": actor_s })));
    insert_viewer_cards(&mut room, state, &actor_s)?;
    let choices = sk_rules::spells::modify_memory::choices(state, &actor_s);
    if !choices.is_empty() {
        room.insert("memoryChoices".into(), Value::Array(choices));
    }
    let steps = sk_world_story::offscreen_world::offscreen_world_feed(state, Some(&json!(20)));
    room.insert("offscreen_world".into(), json!({ "schema_version": sk_world_story::offscreen_world::OFFSCREEN_WORLD_SCHEMA_VERSION, "steps": steps }));
    room.insert("courier_letters".into(), sk_world_life::courier_letters::courier_letters_for_viewer(state, &json!({ "isAdmin": false })));
    room.insert("weather".into(), sk_world_time::weather::weather_for_viewer(state, Some(actor)));
    room.insert("weather_by_actor".into(), weather_by_actor_for(state, false, &actor_s));
    room.insert("merchants".into(), Value::Array(merchants));
    room.insert("enemies".into(), Value::Array(enemies));
    match mechanics {
        Some(mechanics) => {
            room.insert("mechanics".into(), mechanics);
        }
        None => {
            room.shift_remove("mechanics");
        }
    }
    let visibility = Visibility { sight: &sight, actor_ids: &visible_ids, cell_keys: &cell_keys, enemy_ids: &enemy_set, social_npc_ids: &visible_social_ids(source, &visible_ids)? };
    let battle_log: Vec<Value> =
        arr(get(visible_ref, "battleLog")).iter().filter_map(|entry| public_battle_event_for(entry, source, actor, &visibility)).filter(|entry| js::truthy(Some(entry))).collect();
    room.insert("battleLog".into(), Value::Array(battle_log));
    let mut messages: Vec<_> = arr(get(visible_ref, "messages")).iter().map(|message| public_combat_message_for(message, &sight)).collect();
    if sk_rules::spells::visibility::hears_whispers(state, actor.as_str().unwrap_or_default()) {
        messages.push(json!({"id":"area-whispers","speaker":"system","author":"Слух","text":"Рядом слышны тихие шепотки и хлюпанье.","timestamp":"Сейчас"}));
    }
    room.insert("messages".into(), Value::Array(messages));
    if let Some(autonomy) = public_autonomy_for(get(source, "autonomy")) {
        room.insert("autonomy".into(), autonomy);
    }
    let room_value = Value::Object(room);
    let mut appearances = actor_appearances_for_viewer(Some(&room_value));
    // Рост меньше клетки виден у открытого врага. Рост больших фигур
    // по-прежнему берётся из площади, которую зритель вправе целиком видеть.
    for enemy in arr(get(visible_ref, "enemies")) {
        let Some(stature @ ("tiny" | "small")) = enemy.get("size").and_then(Value::as_str) else { continue };
        if masked_actor_identity(Some(enemy)) {
            continue;
        }
        let source = Some(enemy);
        let id = text_of(coalesce(get(source, "id"), get(source, "actor_id")), 120);
        if let Some(appearance) = appearances.get_mut(&id).and_then(Value::as_object_mut) {
            appearance.insert("stature".into(), json!(stature));
        }
    }
    if let Some(cards) = appearances.as_object_mut() {
        for id in &sight.heard {
            cards.shift_remove(id);
        }
    }
    let hints = suggested(&room_value, actor)?;
    let Value::Object(mut room) = room_value else { return Ok(room_value) };
    room.insert("actor_appearances".into(), appearances);
    room.insert("suggested_actions".into(), hints);
    Ok(Value::Object(room))
}

/// Видимые социальные NPC журнала боя (`visibleSocialNpcIds`).
fn visible_social_ids(state: Option<&Value>, visible: &IndexSet<String>) -> R<IndexSet<String>> {
    Ok(list_or_empty(get(get(state, "social"), "npcs"), "state.social.npcs")?
        .iter()
        .map(|npc| text_of(get(Some(npc), "id"), 120))
        .filter(|id| !id.is_empty() && visible.contains(id))
        .collect())
}

fn project_court(state: &Value, mechanics: &mut Map<String, Value>) {
    if let Some(offer) = sk_rules::resolve::crown_trial::legacy_offer(state) {
        mechanics.insert("crown_trial".into(), offer);
    } else if state["mechanics"]["crown_trial"]["encounter_id"] != state["mechanics"]["encounter"]["id"]
        || state["scene"]["location_id"] != "astohan-stormberg" {
        mechanics.shift_remove("crown_trial");
    }
}

fn project_authored_epilogue(state: &Value, mechanics: &mut Map<String, Value>) {
    let Some(lifecycle) = mechanics.get_mut("campaign_lifecycle").and_then(Value::as_object_mut) else { return };
    if let Some(epilogue) = sk_director::campaign_lifecycle::authored_completed_epilogue(state) {
        lifecycle.insert("epilogue".into(), Value::String(epilogue));
    }
}

/// `mechanics` комнаты игрока.
#[allow(clippy::too_many_arguments)] // повторяет замыкание JS над локальными переменными проекции
fn player_mechanics(
    state: &Value,
    mechanics: Option<&Value>,
    actor: &Value,
    public_players: &Option<Value>,
    actors: &[Value],
    enemies: &IndexSet<String>,
    visible: &IndexSet<String>,
    cells: &IndexSet<String>,
    social_ids: &IndexSet<String>,
    sight: &EnemySight,
) -> R<Value> {
    let source = Some(state);
    let mut out = spread_any(mechanics);
    project_authored_epilogue(state, &mut out);
    project_court(state, &mut out);
    out.shift_remove("council_seats");
    out.shift_remove("city_justice");
    for key in ["enemy_knowledge", "active_effects", "concentration", "reaction_preferences"] {
        out.shift_remove(key);
    }
    if let Some(id) = actor.as_str() {
        let modes = sk_rules::weapon_dip::available(state, id, |x, y| cells.contains(&format!("{x},{y}")));
        if !modes.is_empty() {
            out.insert("weapon_dip".into(), json!({"actor_id": id, "modes": modes}));
        }
    }
    let preferences = get(get(mechanics, "reaction_preferences"), &js::string(Some(actor)));
    if js::truthy(Some(actor)) && js::truthy(preferences) {
        let mut own = Map::new();
        own.insert(js::string(Some(actor)), preferences.cloned().unwrap_or(Value::Null));
        out.insert("reaction_preferences".into(), Value::Object(own));
    }
    if out.contains_key("resources") {
        let resources = public_resources_for(state, out.get("resources"), enemies)?;
        out.insert("resources".into(), resources);
    }
    let mut movement = Map::new();
    let players = match public_players {
        None | Some(Value::Null) => &[][..],
        Some(Value::Array(items)) => items.as_slice(),
        Some(_) => return Err(ProjectionError::type_error("publicState.players is not iterable")),
    };
    for entry in players.iter().chain(actors.iter()) {
        let id = actor_key(entry)?;
        if enemies.contains(&id) {
            continue;
        }
        movement.insert(id.clone(), sk_rules::geometry::movement::movement_for_actor(state, &id));
    }
    out.insert("movement".into(), Value::Object(movement));
    if js::truthy(get(mechanics, "conditions")) {
        out.insert("conditions".into(), public_conditions_for(get(mechanics, "conditions"), enemies, visible));
    }
    if plain(mechanics).is_some_and(|map| map.contains_key("active_effects")) {
        out.insert("active_effects".into(), public_active_effects_for(state, get(mechanics, "active_effects"), cells, visible));
    }
    // Следы стихий (этап Г2): только текущая карта и только открытые игроку клетки.
    if out.contains_key(sk_rules::terrain_marks::STATE_KEY) {
        let marks = sk_rules::terrain_marks::public_marks(state, &|x, y| cells.contains(&format!("{x},{y}")));
        if marks.as_array().is_some_and(Vec::is_empty) {
            out.shift_remove(sk_rules::terrain_marks::STATE_KEY);
        } else {
            out.insert(sk_rules::terrain_marks::STATE_KEY.into(), marks);
        }
    }
    if plain(mechanics).is_some_and(|map| map.contains_key("concentration")) {
        out.insert("concentration".into(), public_concentration_for(get(mechanics, "concentration"), enemies, visible, get(get(source, "mechanics"), "active_effects")));
    }
    if js::truthy(get(mechanics, "temporary_hp")) {
        let filtered: Map<String, Value> = entries_any(get(mechanics, "temporary_hp")).into_iter().filter(|(id, _)| !social_ids.contains(id)).collect();
        out.insert("temporary_hp".into(), public_actor_keyed_map_for(Some(&Value::Object(filtered)), enemies, |id| exact_enemy_health_known(source, id, actor)));
    }
    if js::truthy(get(mechanics, "defenses")) {
        out.insert(
            "defenses".into(),
            public_actor_keyed_map_for(get(mechanics, "defenses"), enemies, |id| exact_enemy_fact(enemy_knowledge_for(source, id, actor), "stat_block")),
        );
    }
    let mut dice = Map::new();
    if js::truthy(Some(actor)) {
        let pool = sk_rules::rest::hit_point_dice_pool_for_actor(state, &js::s(Some(actor))).map_or(Value::Null, sk_rules::rest::HitPointDicePool::to_value);
        dice.insert(js::string(Some(actor)), pool);
    }
    out.insert("hit_point_dice".into(), Value::Object(dice));
    out.insert("encounter".into(), public_encounter_for(get(mechanics, "encounter")).unwrap_or(Value::Null));
    if let Some(Value::Object(encounter)) = out.get_mut("encounter") {
        sight.filter_ids(encounter, "enemy_ids");
    }
    sight.positions(&mut out);
    for key in ["resources", "conditions", "temporary_hp", "defenses", "shapes"] {
        sight.filter_owners(&mut out, key);
        if let Some(owners) = out.get_mut(key).and_then(Value::as_object_mut) {
            owners.retain(|id, _| !sight.heard.contains(id));
        }
        if key == "shapes" {
            for shape in out.get_mut(key).and_then(Value::as_object_mut).into_iter().flat_map(|map| map.values_mut()) {
                if shape["form"]["polymorph_version"] == 1 {
                    if let Some(record) = shape.as_object_mut() { record.shift_remove("original"); }
                }
            }
        }
    }
    let combat = get(mechanics, "combat");
    if objectish(combat) {
        let mut public_combat = spread_any(combat);
        public_combat.shift_remove("combat_instance_id");
        if public_combat.contains_key("alarm") && !sk_rules::resolve::alarm::visible_rope(state) {
            public_combat.shift_remove("alarm");
        }
        if let Some(alarm) = public_combat.get_mut("alarm") {
            if let Some(id) = alarm["watchman_id"].as_str() {
                if sight.conceals_position(id) || !visible.contains(id) || sk_rules::combat::observations::concealed(state, id) {
                    if let Some(fields) = alarm.as_object_mut() { fields.shift_remove("watchman_id"); }
                } else if alarm["status"] == "armed" && !sk_core::game::find_actor(state, id).is_some_and(sk_core::game::is_living_actor) {
                    alarm["status"] = json!("stopped");
                }
            }
        }
        sight.filter_ids(&mut public_combat, "turn_completed");
        sight.filter_owners(&mut public_combat, "readied");
        let defenses = sk_rules::combat::observations::OBSERVED_DEFENSES;
        if let Some(records) = public_combat.shift_remove(defenses) {
            if let Some(observer) = actor.as_str().filter(|id| sk_core::game::player_actor(state, id).is_some()) {
                let own: Vec<Value> = records.as_array().into_iter().flatten().filter_map(|entry| {
                    let target = entry["target_id"].as_str()?;
                    if entry["actor_id"] != observer || !visible.contains(target) || !enemies.contains(target) || sight.heard.contains(target)
                        || concealed(state, target) || !sk_rules::geometry::footprint::actor_footprint_visible(state, target, sk_rules::tactical_geometry::actor_point(state, target)) { return None; }
                    Some(json!({"actor_id":observer,"target_id":target,"damage_type":entry["damage_type"].as_str()?,"response":entry["response"].as_str()?}))
                }).collect();
                if !own.is_empty() { public_combat.insert(defenses.into(), Value::Array(own)); }
            }
        }
        if public_combat.shift_remove(OBSERVED_IMMUNITIES).is_some() {
            if let Some(observer) = actor.as_str().filter(|id| sk_core::game::player_actor(state, id).is_some()) {
                let own: Vec<Value> = observed_immunities(state, observer)
                    .filter(|(target, _)| {
                        visible.contains(*target) && enemies.contains(*target) && !concealed(state, target)
                            && sk_rules::geometry::footprint::actor_footprint_visible(state, target, sk_rules::tactical_geometry::actor_point(state, target))
                    })
                    .map(|(target, kind)| json!({ "actor_id": observer, "target_id": target, "damage_type": kind }))
                    .collect();
                if !own.is_empty() {
                    public_combat.insert(OBSERVED_IMMUNITIES.into(), Value::Array(own));
                }
            }
        }
        let empty = Value::Object(Map::new());
        let economy_source = coalesce(get(combat, "action_economy"), Some(&empty));
        let mut economy_out = Map::new();
        for (id, economy) in entries_any(economy_source) {
            if sight.hidden(&id) {
                continue;
            }
            let mut public_economy = spread_any(Some(&economy));
            for key in ["loading_weapon_item_ids", "loadingWeaponItemIds", "attack_action_id", "attack_action_stack"] {
                public_economy.shift_remove(key);
            }
            if let Some(Value::Array(stack)) = get(Some(&economy), "attack_action_stack") {
                let frames: Vec<Value> = stack
                    .iter()
                    .map(|frame| {
                        let mut safe = spread_any(Some(frame));
                        for key in ["id", "loading_weapon_item_ids", "loadingWeaponItemIds"] {
                            safe.shift_remove(key);
                        }
                        Value::Object(safe)
                    })
                    .collect();
                public_economy.insert("attack_action_stack".into(), Value::Array(frames));
            }
            economy_out.insert(id, Value::Object(public_economy));
        }
        public_combat.insert("action_economy".into(), Value::Object(economy_out));
        sight.initiative(&mut public_combat, enemies);
        public_combat.insert("reaction_window".into(), public_reaction_window_for(get(combat, "reaction_window"), source, actor, sight)?);
        out.insert("combat".into(), Value::Object(public_combat));
    }
    Ok(Value::Object(out))
}

// --- события --------------------------------------------------------------------------

/// Видимые зрителю существа сцены (`projectVisibleState([...players, ...actors, ...enemies])` и фишки NPC).
fn visible_actor_ids(state: &Value, viewer: &Value, sight: &EnemySight) -> R<IndexSet<String>> {
    let all: Vec<Value> = actor_list(Some(state), &["players", "actors", "enemies"])?.into_iter().cloned().collect();
    let projected = match project(&Value::Array(all), viewer) {
        Some(Value::Array(items)) => items,
        _ => Vec::new(),
    };
    let npcs = sk_npc_world::npc_positioning::scene_npcs_for_viewer(state);
    let mut ids = IndexSet::new();
    for entry in projected.iter().chain(npcs.iter()) {
        let id = actor_key(entry)?;
        if !sight.hidden(&id) {
            ids.insert(id);
        }
    }
    Ok(ids)
}

fn filter_target_ids(visible: &mut Map<String, Value>, ids: &IndexSet<String>) {
    if let Some(Value::Array(targets)) = visible.get("target_ids") {
        let kept: Vec<Value> = targets.iter().filter(|id| ids.contains(&js::string(Some(id)))).cloned().collect();
        visible.insert("target_ids".into(), Value::Array(kept));
    }
}

fn remove_keys(map: &mut Map<String, Value>, keys: &[&str]) {
    for key in keys {
        map.shift_remove(*key);
    }
}

// В истории и повторах нельзя показывать снимок содержимого, даже если
// в момент открытия герой находился рядом. Актуальные предметы есть в комнате.
fn redact_private_payload(event: &mut Value) {
    if let Some(payload) = event.get_mut("payload").and_then(Value::as_object_mut) {
        payload.shift_remove("world_assault_request");
        for key in ["pending_command", "pending_spell_command", "pending_execution"] {
            if let Some(pending) = payload.get_mut(key) {
                street::redact_pending(pending);
            }
        }
        if payload.get("interaction").is_some_and(|vote| vote["scenarioHostility"]["npcId"] == "world-assault") {
            payload.shift_remove("request_fingerprint");
        }
    }
    let payload = &event["payload"];
    let id = match event["event_type"].as_str() {
        Some("LootContainerCreated") => &payload["container"]["id"],
        Some("LootContainerTaken") => &payload["container_id"],
        _ => return,
    };
    if id.as_str().is_some_and(|id| id.starts_with("world-chest-")) {
        event["payload"] = json!({ "container_id": id });
    }
}

/// `eventForViewer(event, user, actorId, state)`: `None` — событие зрителю не видно.
fn event_for_viewer(event: &Value, user: Option<&Value>, actor: &Value, state: &Value, sight: &EnemySight) -> R<Option<Value>> {
    if matches!(event["event_type"].as_str(), Some("WorldAssaultStarted" | "WorldAssaultFinished")) {
        return Ok(None);
    }
    if &event["actor_id"] != actor && event["payload"]["spell_class"].is_string() { return Ok(None); }
    if impressions::private_event(event, actor) { return Ok(None); }
    if matches!(event["event_type"].as_str(), Some("WitnessAnswered" | "WitnessConversationStarted")) && &event["actor_id"] != actor { return Ok(None); }
    if sk_rules::spells::modify_memory::private_event(event) || event["event_type"] == sk_rules::resolve::spell::minds::EVENT || sk_rules::bestiary::is_private(event) || sk_rules::resolve::errands::private_event(event) || sk_rules::resolve::city_jobs::private_event(event) || sk_rules::resolve::road_events::private_event(event) {
        return Ok(None);
    }
    // Картинку игрок видит на герое или вещи в текущей проекции. В хвосте
    // событий есть прежние адреса, ключ запроса и уже скрытые цели.
    if event.get("event_type").and_then(Value::as_str) == Some(sk_rules::custom_images::EVENT_TYPE) {
        return Ok(None);
    }
    let scenario_id = scenario_id_for(Some(state));
    if event.is_null() {
        return Err(ProjectionError::null_read("payload"));
    }
    if state.is_null() {
        return Err(ProjectionError::null_read("worldMemory"));
    }
    let source = Some(state);
    let viewer = viewer_for(source, user, actor);
    let empty = Value::Object(Map::new());
    let memory = state.get("worldMemory").unwrap_or(&empty);
    if !sk_society::quest_consequences::knowledge_gate_visible(get(get(Some(event), "payload"), "knowledge_gate"), memory, &viewer) {
        return Ok(None);
    }
    let Some(projected) = project(event, &viewer).filter(|value| js::truthy(Some(value))) else { return Ok(None) };
    let mut visible = spread_any(Some(&projected));
    let mut payload = plain(visible.get("payload")).cloned().unwrap_or_default();
    if &event["actor_id"] != actor {
        if let Some(data) = payload.get_mut("multiclass").and_then(Value::as_object_mut) {
            data.shift_remove("patch");
        }
    }
    if projected["event_type"] == "NpcConversationRecorded" && &projected["payload"]["conversation"]["hero_id"] != actor {
        if let Some(talk) = payload.get_mut("conversation").and_then(Value::as_object_mut) {
            talk.shift_remove("check_breakdown");
        }
    }
    let hidden_source = sight.hides(&projected["actor_id"]);
    // Редьюсер меняет ресурс первой цели. После фильтрации скрытого
    // владельца нельзя принять его запас ячеек за запас инициатора.
    if matches!(projected["event_type"].as_str(), Some("ResourceSpent" | "ResourceRestored"))
        && arr(projected.get("target_ids")).first().is_some_and(|id| sight.hides(id))
    {
        return Ok(None);
    }
    sight.filter_ids(&mut visible, "target_ids");
    // Урон и спасбросок героя остаются видны даже при скрытом источнике.
    // Удаляем его идентификатор только после обработки закрытых полей врага.
    if hidden_source && !(matches!(projected["event_type"].as_str(), Some("DamageApplied" | "SavingThrowResolved" | "SpellSavingThrowResolved" | "ReactionWindowOpened"))
        && !arr(visible.get("target_ids")).is_empty()) {
        return Ok(None);
    }
    if sight.hides(&projected["payload"]["target_id"]) && projected["event_type"] != "ReactionWindowOpened" {
        return Ok(None);
    }
    for key in ["source_actor", "source_actor_id", "actor_id", "target_actor_id"] {
        if payload.get(key).is_some_and(|id| sight.hides(id)) {
            payload.shift_remove(key);
        }
    }
    for key in ["target_ids", "enemy_ids", "surprised"] {
        sight.filter_ids(&mut payload, key);
    }
    remove_keys(&mut payload, &["knowledge_gate", "previous_view", "proof_fact_ids", "proof_source_event_ids", "law_actor_id"]);
    if let Some(Value::Object(quest)) = payload.get("quest") {
        let mut quest = quest.clone();
        remove_keys(&mut quest, &["progress_fact_ids", "progress_source_event_ids"]);
        payload.insert("quest".into(), Value::Object(quest));
    }
    remove_keys(
        &mut payload,
        &[
            "action_economy_version",
            "attack_action_resource",
            "attack_action_id",
            "attack_action_boundary",
            "attack_action_kind",
            "attack_action_limit",
            "attack_action_spends_action",
            "attack_action_extra_kind",
            "action_boundary_id",
            "action_boundary_kind",
            "action_boundary_limit",
            "action_boundary_queued",
        ],
    );
    let event_type = visible.get("event_type").cloned();
    let is_type = |name: &str| is_str(event_type.as_ref(), name);
    if is_type("CombatStarted") {
        if street::hidden_start(event, state, actor) {
            return Ok(None);
        }
        // Видимость дозорного меняется. Рынду отдаёт текущая проекция боя.
        payload.shift_remove("alarm");
        street::origin(&mut payload, state, actor);
    }
    if is_type("ContestedCheckResolved") && payload.get("defender").is_some_and(|roll| roll["purpose"] == "throw-creature:defense") {
        payload.shift_remove("defender");
    }
    if is_type("CreatureThrown") || (is_type("ActorMoved") && is_str(payload.get("action_id"), "throw-creature")) {
        let ids = visible_actor_ids(state, &viewer, sight)?;
        let Some(id) = payload.get("target_id").and_then(Value::as_str) else { return Ok(None) };
        if sight.conceals_position(id) || sight.heard.contains(id) || !ids.contains(id) {
            return Ok(None);
        }
        let cells = scene_revealed_keys(get(source, "scene"))?;
        metric_path::filter_event(&mut payload, &cells);
        if !payload.contains_key("combat_path") {
            remove_keys(&mut payload, &["from", "to", "combat_point", "path", "world_position"]);
        }
    } else if is_type("ActorMoved") && (payload.contains_key("combat_path") || payload.contains_key("combat_point")) {
        let id = projected["actor_id"].as_str().unwrap_or_default();
        let cells = scene_revealed_keys(get(source, "scene"))?;
        if sight.conceals_position(id) || !visible_actor_ids(state, &viewer, sight)?.contains(id) {
            remove_keys(&mut payload, &["combat_path", "combat_point", "from", "to", "path"]);
        } else {
            metric_path::filter_event(&mut payload, &cells);
        }
    }
    let type_string = js::string(event_type.as_ref());
    if payload.get("exhaustion_sources_version").and_then(Value::as_u64) == Some(1) {
        remove_keys(&mut payload, &["exhaustion_sources_version", "exhaustion_sources", "effect_id", "source_actor"]);
    }
    payload.shift_remove("scout");
    payload.shift_remove("field_observation_version");
    if matches!(type_string.as_str(), "ConditionAdded" | "ConditionRemoved")
        && matches!(payload.get("spell_id").and_then(Value::as_str), Some("charm-monster" | "charm-person" | "animal-friendship")) {
        remove_keys(&mut payload, &["effect_id", "charm_version", "save_dc"]);
    }
    if sk_rules::combat::monster_grapple::is_linked_effect(payload.get("effect_id")) {
        remove_keys(&mut payload, &["effect_id", "save_dc", "escape_dc", "source_actor"]);
    }
    if is_type("SavingThrowResolved") && is_str(payload.get("action_id"), "tentacles")
        || is_type("AbilityCheckResolved") && matches!(payload.get("purpose").and_then(Value::as_str), Some("break_free:athletics" | "break_free:acrobatics")) {
        payload.shift_remove("difficulty");
    }
    if is_type("SpellAreaCreated") && objectish(payload.get("effect")) {
        let ids = visible_actor_ids(state, &viewer, sight)?;
        let cells = scene_revealed_keys(get(source, "scene"))?;
        let scene = Scene::new(state);
        let effect = payload.get("effect").cloned().unwrap_or(Value::Null);
        let Some(public_effect) = public_active_effect_for(&scene, &effect, &cells, &ids) else { return Ok(None) };
        payload.clear();
        payload.insert("effect".into(), public_effect);
        if !ids.contains(&js::string(visible.get("actor_id"))) {
            visible.shift_remove("actor_id");
        }
        filter_target_ids(&mut visible, &ids);
    }
    if (is_type("LegendaryActionUsed") || is_type("CombatActionUsed")) && objectish(payload.get("area")) {
        let ids = visible_actor_ids(state, &viewer, sight)?;
        let cells = scene_revealed_keys(get(source, "scene"))?;
        let area = payload.get("area").cloned();
        let area = area.as_ref();
        let from = public_point(get(area, "from"));
        let to = public_point(get(area, "to"));
        match (from, to) {
            (Some(from), Some(to)) if ids.contains(&js::string(visible.get("actor_id"))) && cells.contains(&from.key()) && cells.contains(&to.key()) => {
                let shape = get(area, "shape");
                let shape = if is_str(shape, "sphere") || is_str(shape, "cone") || is_str(shape, "line") { shape.cloned().unwrap_or(Value::Null) } else { Value::String("sphere".into()) };
                let mut public_area = Map::new();
                public_area.insert("shape".into(), shape);
                public_area.insert("from".into(), from.to_value());
                public_area.insert("to".into(), to.to_value());
                public_area.insert("size_feet".into(), Value::from(integer(get(area, "size_feet"), 5).max(5)));
                if js::truthy(get(area, "damage_type")) {
                    public_area.insert("damage_type".into(), text_value(get(area, "damage_type"), 40));
                }
                let targets: Vec<Value> = arr(get(area, "target_ids")).iter().map(|id| js::string(Some(id))).filter(|id| ids.contains(id)).map(Value::String).collect();
                public_area.insert("target_ids".into(), Value::Array(targets));
                payload.insert("area".into(), Value::Object(public_area));
            }
            _ => {
                payload.shift_remove("area");
            }
        }
    }
    if is_type("SpellAreaMoved") {
        let ids = visible_actor_ids(state, &viewer, sight)?;
        let cells = scene_revealed_keys(get(source, "scene"))?;
        let Some(center) = public_point(payload.get("center")) else { return Ok(None) };
        if !ids.contains(&js::string(visible.get("actor_id"))) || !cells.contains(&center.key()) { return Ok(None); }
        let public_id = public_area_id(payload.get("effect_id"));
        payload.clear();
        payload.insert("effect_id".into(), Value::String(public_id));
        payload.insert("center".into(), center.to_value());
        filter_target_ids(&mut visible, &ids);
    }
    if is_type("SpellAreaRemoved") {
        let ids = visible_actor_ids(state, &viewer, sight)?;
        let original = text_of(payload.get("effect_id"), 180);
        payload.clear();
        if !original.is_empty() {
            payload.insert("effect_id".into(), Value::String(public_area_id(Some(&Value::String(original)))));
        }
        if !ids.contains(&js::string(visible.get("actor_id"))) {
            visible.shift_remove("actor_id");
        }
        filter_target_ids(&mut visible, &ids);
    }
    let spell_id = payload.get("spell_id");
    if is_str(spell_id, "longstrider") || is_str(spell_id, "mass-cure-wounds") || is_str(spell_id, "mass-healing-word") || is_str(spell_id, "prayer-of-healing") || is_str(spell_id, "true-strike") || is_str(payload.get("condition"), "longstrider") {
        let ids = visible_actor_ids(state, &viewer, sight)?;
        let candidates: Vec<Value> = match visible.get("target_ids") {
            Some(Value::Array(targets)) => targets.clone(),
            _ => vec![payload.get("target_id").cloned().unwrap_or(Value::Null)],
        };
        let target_was_undefined = !matches!(visible.get("target_ids"), Some(Value::Array(_))) && !payload.contains_key("target_id");
        let targets: Vec<Value> = candidates
            .into_iter()
            .filter(|id| if target_was_undefined { ids.contains("undefined") } else { ids.contains(&js::string(Some(id))) })
            .collect();
        let actor_visible = ids.contains(&js::string(visible.get("actor_id")));
        if targets.is_empty() && (!is_type("SpellCast") || !actor_visible) {
            return Ok(None);
        }
        visible.insert("target_ids".into(), Value::Array(targets));
        if !actor_visible {
            visible.shift_remove("actor_id");
        }
        if !ids.contains(&js::string(payload.get("source_actor"))) {
            payload.shift_remove("source_actor");
        }
        if !ids.contains(&js::string(payload.get("target_id"))) {
            payload.shift_remove("target_id");
        }
        let true_strike = matches!(payload.get("true_strike_version"), Some(Value::Number(number)) if number.as_f64() == Some(1.0));
        if true_strike && !ids.contains(&js::string(payload.get("target_actor_id"))) {
            payload.shift_remove("target_actor_id");
        }
        if is_str(payload.get("spell_id"), "longstrider") || is_str(payload.get("condition"), "longstrider") {
            remove_keys(&mut payload, &["from", "to", "origin", "center"]);
        }
    }
    if is_type("HealingApplied") {
        if let Some(Value::Array(targets)) = visible.get("target_ids") {
            let mut social_target = false;
            for target in targets {
                let npcs = list_or_empty(get(get(source, "social"), "npcs"), "state.social.npcs")?;
                if npcs.iter().any(|npc| js::s(get(Some(npc), "id")) == js::string(Some(target))) {
                    social_target = true;
                    break;
                }
            }
            if social_target {
                remove_keys(
                    &mut payload,
                    &["hp", "max_hp", "hp_before", "hp_after", "maximum_hp", "maximum_hp_before", "maximum_hp_after", "raw_amount", "requested_amount", "amount", "rolled_amount"],
                );
            }
        }
    }
    if is_type("NpcPickpocketNoticed") && projected["payload"]["schema_version"] == 3 {
        remove_keys(&mut payload, &["witness_ids"]);
    }
    if is_type("NpcAssaulted") && projected["payload"]["schema_version"] == 2
        && matches!(projected["payload"]["cause"].as_str(), Some("world_spell" | "world_weapon")) {
        if actor != &projected["actor_id"] || sight.hides(&projected["payload"]["npc_id"]) {
            return Ok(None);
        }
        remove_keys(&mut payload, &["witness_ids", "identified"]);
    }
    if is_type("ResidentDamaged") {
        let data = &projected["payload"];
        let Some(position) = street::position(state, actor, &data["world"]) else { return Ok(None) };
        if !data["target_id"].as_str().is_some_and(|id| !sight.conceals_position(id) && !sight.heard.contains(id)) {
            return Ok(None);
        }
        payload.retain(|key, _| matches!(key.as_str(), "target_id" | "amount" | "hp_after" | "max_hp" | "dead" | "damage_type" | "spell_id"));
        payload.insert("world".into(), position);
        visible.insert("payload".into(), Value::Object(payload));
        return Ok(Some(Value::Object(visible)));
    }
    if is_type("AttackResolved") && projected["payload"]["world_weapon"] == true {
        let data = &projected["payload"];
        let Some((from, to)) = world_cast_points(state, actor, &data["world_from"], &data["world_to"]) else {
            return Ok(None);
        };
        if !arr(visible.get("target_ids")).first().and_then(Value::as_str).is_some_and(|id| !sight.conceals_position(id) && !sight.heard.contains(id))
            || !visible_actor_ids(state, &viewer, sight)?.contains(&js::string(visible.get("actor_id"))) {
            return Ok(None);
        }
        payload.retain(|key, _| matches!(key.as_str(), "world_weapon" | "weapon_item_id" | "weapon_name" | "attack_kind" | "attack_roll_id" | "attack_total" | "hit" | "critical"));
        payload.insert("world_from".into(), from);
        payload.insert("world_to".into(), to);
        visible.insert("payload".into(), Value::Object(payload));
        return Ok(Some(Value::Object(visible)));
    }
    if is_type("SpellCast") && projected["payload"]["world_cast"] == true {
        let ids = visible_actor_ids(state, &viewer, sight)?;
        if !ids.contains(&js::string(visible.get("actor_id"))) {
            return Ok(None);
        }
        let data = &projected["payload"];
        let Some((from, to)) = world_cast_points(state, actor, &data["world_from"], &data["world_to"]) else {
            return Ok(None);
        };
        visible.shift_remove("target_ids");
        let mut cast = json!({
            "spell_id":data["spell_id"], "world_cast":true, "world_from":from, "world_to":to, "radius_feet":data["radius_feet"]
        });
        if let Some(name) = data["name"].as_str() {
            cast["name"] = json!(name);
        }
        visible.insert("payload".into(), cast);
        return Ok(Some(Value::Object(visible)));
    }
    if is_type("SpellCast") {
        let cells = scene_revealed_keys(get(source, "scene"))?;
        remove_keys(&mut payload, &["world_scorch_point", "world_scorch_version"]);
        redact_spell_visual_payload(&mut payload, &cells);
    }
    if is_type("CampaignStoryCompleted") {
        let quest_state = sk_society::quest_consequences::quest_state_for_viewer(state, &viewer);
        let history = get(get(Some(&quest_state), "campaignConcept"), "story_history");
        let stories = match history {
            None | Some(Value::Null) => &[][..],
            Some(Value::Array(items)) => items.as_slice(),
            Some(_) => return Err(ProjectionError::not_function("story_history", "find")),
        };
        let mut known = None;
        for story in stories {
            if story.is_null() {
                return Err(ProjectionError::null_read("story_id"));
            }
            if strict_eq(get(Some(story), "story_id"), payload.get("story_id")) {
                known = Some(story);
                break;
            }
        }
        if let Some(story) = known.filter(|story| js::truthy(Some(story))) {
            match get(Some(story), "story_number") {
                Some(number) => {
                    payload.insert("story_number".into(), number.clone());
                }
                None => {
                    payload.shift_remove("story_number");
                }
            }
        }
    }
    if payload.contains_key("attack_visual") {
        match sk_scene_base::actor_appearance::normalize_attack_visual(payload.get("attack_visual")) {
            Some(visual) => {
                payload.insert("attack_visual".into(), visual);
            }
            None => {
                payload.shift_remove("attack_visual");
            }
        }
    }
    if is_type("LocationMapImported") {
        let levels: Vec<Value> = arr(payload.get("levels"))
            .iter()
            .map(|level| {
                let index = js::number(get(Some(level), "index"));
                let index = if index.is_nan() || index == 0.0 { 0.0 } else { index };
                json!({ "index": js::num(index), "label": head16(&js::s(get(Some(level), "label")), 120) })
            })
            .collect();
        remove_keys(&mut payload, &["levels", "warnings", "stats", "source", "relocations", "party_positions"]);
        payload.insert("levels".into(), Value::Array(levels));
    }
    if is_type("SceneAdvanced") {
        payload.shift_remove("library_levels");
        let scene = public_scene_for_with_scenario(payload.get("scene"), None, &scenario_id)?;
        payload.insert("scene".into(), scene);
        let adventure = public_adventure_for(payload.get("adventure"))?;
        payload.insert("adventure".into(), adventure);
        let world_map = public_world_map_for(payload.get("worldMap"))?;
        payload.insert("worldMap".into(), world_map);
    }
    if is_type("MapLevelChanged") && js::truthy(payload.get("map")) {
        match project_public_tactical_map(payload.get("map"), &scenario_id)? {
            Some(projected) => {
                payload.insert("map".into(), projected.map);
                payload.insert("map_hash".into(), Value::String(projected.hash));
            }
            None => {
                payload.shift_remove("map");
            }
        }
    }
    if is_type("DoorBarricaded") {
        payload.shift_remove("material_item_id");
    }
    payload.shift_remove("merchant_opening");
    payload.shift_remove("city_transfer");
    if is_type("MerchantCreated") && js::truthy(payload.get("merchant")) {
        let merchant = sk_economy::merchant_economy::public_merchant_for(payload.get("merchant").unwrap_or(&Value::Null));
        payload.insert("merchant".into(), merchant);
    }
    if is_type("EncounterCreated") && js::truthy(payload.get("encounter")) {
        let encounter = payload.get("encounter").cloned();
        let mut public = spread_any(public_encounter_for(encounter.as_ref()).as_ref());
        let enemies = sight.cards(arr(get(encounter.as_ref(), "enemies")), state, actor)?;
        sight.filter_ids(&mut public, "enemy_ids");
        public.insert("enemies".into(), Value::Array(enemies));
        payload.insert("encounter".into(), Value::Object(public));
    }
    if is_type("GuardEncounterStarted") {
        let encounter = sk_society::law_and_order::public_guard_encounter_for(payload.get("encounter")).unwrap_or(Value::Null);
        payload.insert("encounter".into(), encounter);
    }
    if is_type("GuardEncounterResolved") {
        payload.shift_remove("level");
    }
    if is_type("GuardInquiryResolved") {
        payload.retain(|key, _| matches!(key.as_str(), "schema_version" | "resolution" | "case_key" | "kind" | "verdict" | "policy_id"));
    }
    if is_type("PersonalJusticeResolved") {
        if !guard_case::owns_event(&projected, actor) {
            return Ok(None);
        }
        guard_case::filter_result(&mut payload);
    }
    if matches!(type_string.as_str(), "ItemGranted" | "NpcPocketPicked") {
        if payload.get("theft_receipt_version") == Some(&json!(1))
            && !matches!(arr(visible.get("target_ids")), [target] if target == actor)
        {
            return Ok(None);
        }
        payload.shift_remove("theft_receipt_version");
    }
    if is_type("WantedCleared") {
        remove_keys(&mut payload, &["level_before", "crime_ids"]);
    }
    if is_type("WantedLevelRaised") {
        payload.shift_remove("crime");
    }
    if is_type("TavernDiceRoundOpened") && js::truthy(payload.get("round")) {
        match sk_npc_world::tavern_life::public_tavern_round_for(payload.get("round")) {
            Some(round) => {
                payload.insert("round".into(), round);
            }
            None => {
                payload.shift_remove("round");
            }
        }
    }
    if is_type("TavernDiceRoundResolved") || is_type("TavernDiceRoundCancelled") {
        remove_keys(&mut payload, &["npc_purse_before_cp", "npc_purse_after_cp", "house_cut_cp"]);
    }
    if is_type("CourierLetterSent") && js::truthy(payload.get("letter")) {
        match sk_world_life::courier_letters::courier_letter_for_viewer(payload.get("letter"), false) {
            Some(letter) => {
                payload.insert("letter".into(), letter);
            }
            None => {
                payload.shift_remove("letter");
            }
        }
    }
    if is_type("CourierLetterDelivered") && !is_admin(user) {
        payload.shift_remove("tone");
    }
    if is_type("EncounterOutcomeRecorded") {
        remove_keys(&mut payload, &["plan", "prepared_reward"]);
    }
    if is_type("EncounterCoinsRolled") {
        let rolls: Vec<Value> = arr(payload.get("rolls"))
            .iter()
            .map(|roll| {
                let roll = Some(roll);
                let dice: Vec<Value> = arr(get(roll, "dice")).iter().map(|value| Value::from(integer(Some(value), 0))).take(12).collect();
                json!({
                    "roll_id": text_of(get(roll, "roll_id"), 160), "expression": text_of(get(roll, "expression"), 40), "dice": dice,
                    "total": integer(get(roll, "total"), 0), "amount_cp": integer(get(roll, "amount_cp"), 0),
                })
            })
            .collect();
        payload.insert("rolls".into(), Value::Array(rolls));
    }
    if is_type("NpcItemUsed") {
        remove_keys(&mut payload, &["item_instance_id", "catalog_id", "item_name"]);
    }
    if is_type("NpcPocketPicked") {
        payload.shift_remove("purse_cp");
    }
    if is_type("MerchantDenouncedThief") {
        payload.shift_remove("wanted_level");
    }
    if is_type("NpcPlaced") {
        payload.shift_remove("vitality");
    }
    if is_type("OfficeVacated") || is_type("OfficeHolderInstalled") || is_type("OfficeSuccessionSkipped") {
        remove_keys(&mut payload, &["succession_id", "due_at_minutes", "reason", "source_event_id"]);
    }
    if is_type("NpcHarmed") {
        remove_keys(&mut payload, &["hp", "max_hp", "hp_before", "hp_after", "raw_amount", "temporary_hp_before", "temporary_hp_after", "temporary_hp_absorbed"]);
        if let Some(Value::Array(components)) = payload.get_mut("damage_components") {
            for component in components.iter_mut() {
                if let Value::Object(component) = component {
                    component.shift_remove("temporary_hp_absorbed");
                }
            }
        }
    }
    if is_type("NpcSavingThrowResolved") {
        remove_keys(&mut payload, &["modifier", "kept", "dice", "roll_id", "expression"]);
    }
    if is_type("NpcSocialProfileUpserted") && js::truthy(payload.get("npc")) {
        let viewer_card = json!({ "playerId": js::s(Some(actor)), "isAdmin": false, "isPartyMember": true, "state": state });
        let npc = sk_social::npc_social::npc_profile_for_viewer_at(payload.get("npc").unwrap_or(&Value::Null), &viewer_card);
        payload.insert("npc".into(), npc);
    }
    if is_type("CaptiveTaken") && js::truthy(payload.get("captive")) {
        match sk_world_life::captives::captive_for_viewer(payload.get("captive")) {
            Some(captive) => {
                payload.insert("captive".into(), captive);
            }
            None => {
                payload.shift_remove("captive");
            }
        }
    }
    if is_type("LootContainerCreated") && js::truthy(payload.get("container")) {
        if let Some(thrown) = payload.shift_remove("thrown_item") {
            let ids = visible_actor_ids(state, &viewer, sight)?;
            let Some(flight) = public_item_flight(state, actor, &ids, &thrown, &event["payload"]["container"]) else {
                return Ok(None);
            };
            payload.insert("thrown_item".into(), flight);
        }
        let options = sk_director::loot_containers::ContainerViewOptions { with_contents: Some(&Value::Bool(false)), ..Default::default() };
        match sk_director::loot_containers::loot_container_for_viewer(payload.get("container").unwrap_or(&Value::Null), options) {
            Some(container) => {
                payload.insert("container".into(), container);
            }
            None => {
                payload.shift_remove("container");
            }
        }
    }
    if is_type("LootContainerTaken") {
        if hidden_drop(state, actor, &event["payload"]["container_id"]) {
            return Ok(None);
        }
        payload.shift_remove("remaining_items");
        let items: Vec<Value> = arr(payload.get("items"))
            .iter()
            .map(|item| {
                let item = Some(item);
                let weight = js::number(get(item, "weight"));
                let weight = if weight.is_nan() { 0.0 } else { weight };
                json!({
                    "id": text_of(get(item, "id"), 160), "catalog_id": text_of(get(item, "catalog_id"), 120), "name": text_of(get(item, "name"), 120),
                    "type": text_of(get(item, "type"), 40), "quantity": integer(get(item, "quantity"), 1), "weight": js::num(weight.max(0.0) + 0.0),
                })
            })
            .collect();
        payload.insert("items".into(), Value::Array(items));
    }
    if is_type("BeastEncountered") && js::truthy(payload.get("beast")) {
        match sk_npc_world::beast_taming::beast_for_viewer(payload.get("beast")) {
            Some(beast) => {
                payload.insert("beast".into(), beast);
            }
            None => {
                payload.shift_remove("beast");
            }
        }
    }
    let target_ids: Vec<String> = arr(visible.get("target_ids")).iter().map(|id| js::string(Some(id))).collect();
    let actor_string = js::string(Some(actor));
    if (type_string == "HitPointDieSpent" || type_string == "HitPointDiceRestored") && js::s(visible.get("actor_id")) != actor_string && !target_ids.contains(&actor_string) {
        remove_keys(&mut payload, &["pool_before", "pool_after", "restored"]);
    }
    let enemies = enemy_ids(source)?;
    let enemy_target_id = match target_ids.iter().find(|id| enemies.contains(*id)) {
        Some(id) => id.clone(),
        None if enemies.contains(&js::s(payload.get("target_id"))) => js::string(payload.get("target_id")),
        None => String::new(),
    };
    let enemy_actor = enemies.contains(&js::s(visible.get("actor_id")));
    if matches!(type_string.as_str(), "ResourceSpent" | "ResourceRestored")
        && target_ids.first().map_or(enemy_actor, |owner| enemies.contains(owner))
        && payload.get("resource").and_then(Value::as_str).is_some_and(spell_slot)
    {
        remove_keys(&mut payload, &["before", "after", "max"]);
    }
    if type_string == "DamageApplied" {
        payload.shift_remove("damage_observation_version");
    }
    if !enemy_target_id.is_empty() && !exact_enemy_health_known(source, &enemy_target_id, actor) {
        remove_keys(
            &mut payload,
            &[
                "hp",
                "max_hp",
                "hp_before",
                "hp_after",
                "maximum_hp",
                "maximum_hp_before",
                "maximum_hp_after",
                "temporary_hp_before",
                "temporary_hp_after",
                "temporary_hp_absorbed",
                "temporary_hp_amount",
                "offered",
                "raw_amount",
                "armor_class",
            ],
        );
        if let Some(Value::Array(rules)) = visible.get("source_rule_ids") {
            let kept: Vec<Value> = rules.iter().filter(|id| !js::string(Some(id)).ends_with(":combat:temporary-hit-points")).cloned().collect();
            visible.insert("source_rule_ids".into(), Value::Array(kept));
        }
        if type_string == "HealingApplied" {
            remove_keys(&mut payload, &["requested_amount", "applied_amount", "amount"]);
        }
    }
    if !enemy_target_id.is_empty() {
        remove_keys(&mut payload, &["item_resistance_sources", "item_immunity_sources", "critical_protection_sources"]);
    }
    if is_type("CombatStarted") {
        sight.initiative(&mut payload, &enemies);
    } else if let Some(index) = sight.projected_index(&payload, arr(state["mechanics"]["combat"].get("initiative"))) {
        payload.insert("active_index".into(), index);
    }
    if enemy_actor {
        remove_keys(
            &mut payload,
            &["modifier", "kept", "attack_bonus", "damage_expression", "damage_dice", "action_id", "dice", "expression", "item_id", "item_name", "catalog_id", "effect_id", "legendary_action_id"],
        );
    }
    if enemy_actor && ["SpellSavingThrowResolved", "SavingThrowResolved", "NpcSavingThrowResolved", "DamageApplied", "ConditionAdded"].contains(&type_string.as_str()) {
        remove_keys(&mut payload, &["difficulty", "save_dc"]);
    }
    if (type_string == "ConditionAdded" || type_string == "ConditionRemoved") && (enemy_actor || !enemy_target_id.is_empty()) {
        let condition = public_enemy_condition_id(payload.get("condition"));
        if ENEMY_BOOKKEEPING_CONDITIONS.contains(&condition.as_str()) {
            return Ok(None);
        }
        if js::present(payload.get("condition")) {
            payload.insert("condition".into(), Value::String(condition));
        }
        remove_keys(&mut payload, &ENEMY_CONDITION_PRIVATE_KEYS);
    }
    if !enemy_target_id.is_empty() && TARGET_ROLL_EVENT_TYPES.contains(&type_string.as_str()) {
        remove_keys(&mut payload, &["modifier", "kept", "dice", "roll_id", "expression"]);
    }
    if is_type("AbilityCheckResolved") && js::truthy(payload.get("social_check")) {
        payload.shift_remove("difficulty");
        let check = payload.get("social_check").cloned();
        let check = check.as_ref();
        let social = json!({
            "check_id": js::s(get(check, "check_id")),
            "npc_id": js::s(get(check, "npc_id")),
            "skill": js::s(coalesce(get(check, "skill"), payload.get("skill"))),
            "difficulty_hidden": true,
        });
        payload.insert("social_check".into(), social);
    }
    if hidden_source {
        visible.shift_remove("actor_id");
    }
    if is_type("ReactionWindowOpened") {
        let window = public_reaction_window_for(Some(&Value::Object(payload)), source, actor, sight)?;
        visible.insert("payload".into(), window);
        return Ok(Some(Value::Object(visible)));
    }
    item_refs::event(&mut payload, state, &visible, &actor_string);
    visible.insert("payload".into(), Value::Object(payload));
    Ok(Some(Value::Object(visible)))
}

/// `mechanicsForViewer(events, user, actorId, state)`: события глазами игрока;
/// ведущему и не-массиву — как есть. `state` `None` — `undefined` (как `{}`).
pub fn mechanics_for_viewer(events: Option<&Value>, user: Option<&Value>, actor_id: Option<&Value>, state: Option<&Value>) -> ProjectionResult<Option<Value>> {
    let Some(Value::Array(list)) = events else { return Ok(events.cloned()) };
    if is_admin(user) {
        let mut events = sk_rules::bestiary::public_history(list.clone());
        events.iter_mut().for_each(redact_private_payload);
        return Ok(Some(Value::Array(events)));
    }
    let actor = actor_arg(actor_id);
    let empty = Value::Object(Map::new());
    let state = state.unwrap_or(&empty);
    let mut out = Vec::new();
    let sight = EnemySight::new(state, &viewer_for(Some(state), user, &actor));
    for event in list {
        if let Some(mut projected) = event_for_viewer(event, user, &actor, state, &sight)? {
            redact_private_payload(&mut projected);
            out.push(projected);
        }
    }
    Ok(Some(Value::Array(out)))
}

/// Бросок героя виден, но СЛ принадлежит закрытому профилю чудовища.
fn player_roll(roll: &Value) -> Value {
    let mut public = roll.clone();
    if matches!(roll["purpose"].as_str(), Some("break_free:athletics" | "break_free:acrobatics" | "monster_action_save:tentacles:con" | "monster_repeat_save:tentacles:con")) {
        if let Some(fields) = public.as_object_mut() {
            fields.shift_remove("difficulty");
        }
    }
    public
}

/// `rollVisibleFor(roll, user)`.
fn roll_visible_for(roll: &Value, user: Option<&Value>) -> bool {
    if is_admin(user) {
        return true;
    }
    if roll["purpose"] == "throw-creature:defense" {
        return false;
    }
    if text::test(re!(r"^npc_(?:spell|area)_save:", "u"), &js::s(get(Some(roll), "purpose"))) {
        return false;
    }
    let visibility = match get(Some(roll), "visibility") {
        Some(value) if !value.is_null() => js::s(Some(value)),
        _ => "public".to_string(),
    };
    !["gm_only", "npc_private"].contains(&visibility.as_str())
}

/// `turnExplanationForViewer(explanation, user, actorId, state)`: разбор хода
/// (`/why`) без заготовок ведущего, бросков врага и закрытых событий.
pub fn turn_explanation_for_viewer(explanation: Option<&Value>, user: Option<&Value>, actor_id: Option<&Value>, state: Option<&Value>) -> ProjectionResult<Option<Value>> {
    let Some(source) = explanation.filter(|value| objectish(Some(value))) else { return Ok(explanation.cloned()) };
    if is_admin(user) {
        let mut explanation = source.clone();
        if let Some(events) = explanation.get_mut("events").and_then(Value::as_array_mut) {
            events.iter_mut().for_each(redact_private_payload);
        }
        return Ok(Some(explanation));
    }
    let empty = Value::Object(Map::new());
    let state_value = state.unwrap_or(&empty);
    let enemies = enemy_ids(Some(state_value))?;
    let sight = EnemySight::new(state_value, &viewer_for(Some(state_value), user, &actor_arg(actor_id)));
    let mut out = spread_any(Some(source));
    let commands: Vec<Value> = arr(get(Some(source), "commands"))
        .iter()
        .filter(|command| !sight.hides(&command["actor_id"]) && !sight.hides(&command["target_id"]))
        .filter(|command| (!command["multiclass"].is_object() && !command["multiclass_magic"].is_object()
            && !command["spell_class"].is_string()) || actor_id == command.get("actor_id"))
        .filter(|command| command["action_id"] != "throw-creature" || actor_id == command.get("actor_id"))
        .filter(|command| (!command["resident_id"].is_string() && !command["world_to"].is_object())
            || actor_id == command.get("actor_id"))
        .map(|raw| {
            let scene_args = get(Some(raw), "scene_args");
            let mut command = match scene_args {
                Some(Value::Object(args)) if args.contains_key("secrets") => {
                    let mut copy = spread_any(Some(raw));
                    let filtered: Map<String, Value> = js::entries(args).into_iter().filter(|(key, _)| key.as_str() != "secrets").map(|(key, value)| (key.clone(), value.clone())).collect();
                    copy.insert("scene_args".into(), Value::Object(filtered));
                    Value::Object(copy)
                }
                _ => raw.clone(),
            };
            // В объяснении есть вторая копия разговора — проверенная команда.
            if let Some(talk) = command.get_mut("conversation").and_then(Value::as_object_mut) {
                if talk.get("hero_id") != actor_id {
                    talk.shift_remove("check_breakdown");
                }
            }
            if command["social_check"].is_object() {
                if let Some(fields) = command.as_object_mut() {
                    fields.shift_remove("difficulty");
                    fields.shift_remove("social_check");
                }
            }
            let command_ref = Some(&command);
            if !enemies.contains(&js::s(get(command_ref, "actor_id"))) {
                return command;
            }
            let mut public = Map::new();
            public.insert("type".into(), text_value(coalesce(get(command_ref, "type"), get(command_ref, "command_type")), 80));
            public.insert("actor_id".into(), text_value(get(command_ref, "actor_id"), 120));
            if js::present(get(command_ref, "target_id")) {
                public.insert("target_id".into(), text_value(get(command_ref, "target_id"), 120));
            }
            Value::Object(public)
        })
        .collect();
    out.insert("commands".into(), Value::Array(commands));
    let actor = actor_arg(actor_id);
    let hide_initiative = arr(source.get("events")).iter().any(|e| street::hidden_start(e, state_value, &actor));
    let social_rolls: IndexSet<&str> = arr(source.get("events")).iter()
        .filter(|event| event["event_type"] == "AbilityCheckResolved" && event["payload"]["social_check"].is_object())
        .filter_map(|event| event["payload"]["roll_id"].as_str())
        .collect();
    let rolls: Vec<Value> = arr(get(Some(source), "rolls"))
        .iter()
        .filter(|roll| !hide_initiative || roll["purpose"] != "initiative")
        .filter(|roll| roll_visible_for(roll, user) && !sight.hides_roll(roll))
        .map(|roll| {
            let roll_ref = Some(roll);
            if !enemies.contains(&js::s(coalesce(get(roll_ref, "actor_id"), get(roll_ref, "actorId")))) {
                let mut public = player_roll(roll);
                if roll["social_check"].is_object() || roll["roll_id"].as_str().is_some_and(|id| social_rolls.contains(id)) {
                    if let Some(fields) = public.as_object_mut() {
                        fields.shift_remove("difficulty");
                        fields.shift_remove("social_check");
                    }
                }
                return public;
            }
            json!({
                "roll_id": text_of(coalesce(get(roll_ref, "roll_id"), get(roll_ref, "id")), 160),
                "purpose": text_of(get(roll_ref, "purpose"), 80),
                "total": integer(get(roll_ref, "total"), 0),
                "visibility": text_of(get(roll_ref, "visibility"), 40),
            })
        })
        .collect();
    out.insert("rolls".into(), Value::Array(rolls));
    match mechanics_for_viewer(get(Some(source), "events"), user, actor_id, Some(state_value))? {
        Some(events) => {
            out.insert("events".into(), events);
        }
        None => {
            out.shift_remove("events");
        }
    }
    Ok(Some(Value::Object(out)))
}

/// `sceneTransitionForViewer(transition)`: переход сцены глазами игрока.
pub fn scene_transition_for_viewer(transition: Option<&Value>) -> ProjectionResult<Option<Value>> {
    scene_transition_for_viewer_with_scenario(transition, "")
}

fn scene_transition_for_viewer_with_scenario(transition: Option<&Value>, scenario_id: &str) -> ProjectionResult<Option<Value>> {
    let Some(source @ Value::Object(_)) = transition else { return Ok(transition.cloned()) };
    let source = Some(source);
    let entrance = get(source, "entrance");
    Ok(Some(json!({
        "scene": public_scene_for_with_scenario(get(source, "scene"), None, scenario_id)?,
        "adventure": public_adventure_for(get(source, "adventure"))?,
        "worldMap": public_world_map_for(get(source, "worldMap"))?,
        "transition": text_of(get(source, "transition"), 2_000),
        "arrival": text_of(get(source, "arrival"), 2_000),
        "entrance": { "x": integer(get(entrance, "x"), 0), "y": integer(get(entrance, "y"), 0) },
    })))
}

/// `turnResultForViewer(result, user, actorId)`: все публичные поверхности
/// итога команды или повествования одинаково — комната, события, броски,
/// переход сцены.
pub fn turn_result_for_viewer(result: Option<&Value>, user: Option<&Value>, actor_id: Option<&Value>) -> ProjectionResult<Option<Value>> {
    let Some(source) = result.filter(|value| objectish(Some(value))) else { return Ok(result.cloned()) };
    let source_ref = Some(source);
    let authoritative = get(source_ref, "authoritative_state");
    // `authoritative_state` в выводе всегда заменяет своя проекция (для
    // `Some(state)` `campaign_state_for_viewer` всегда `Some`), поэтому
    // само полное состояние не копируется и не обходится проекцией: на его
    // месте — пустая заглушка того же вида, а остаётся ли ключ в проекции,
    // решает `survives_projection` по полям самой записи (Ск2).
    let replaced = js::truthy(authoritative) && authoritative.is_some_and(Value::is_object);
    if is_admin(user) {
        let mut out: Map<String, Value> = match source {
            Value::Object(map) if replaced => map.iter().map(|(key, value)| (key.clone(), if key == "authoritative_state" { Value::Null } else { value.clone() })).collect(),
            _ => spread_any(source_ref),
        };
        for key in ["mechanics", "visible_state_changes"] {
            if let Some(Value::Array(events)) = out.get_mut(key) {
                events.iter_mut().for_each(redact_private_payload);
                events.retain(|event| event["event_type"] != sk_rules::resolve::spell::minds::EVENT && !sk_rules::bestiary::is_private(event) && !sk_rules::spells::modify_memory::private_event(event));
            }
        }
        if js::truthy(authoritative) {
            if let Some(state) = campaign_state_for_viewer(authoritative, user, actor_id)? {
                out.insert("authoritative_state".into(), state);
            }
        }
        return Ok(Some(Value::Object(out)));
    }
    let actor = actor_arg(actor_id);
    let viewer = viewer_for(authoritative, user, &actor);
    let stubbed = match (source, authoritative) {
        (Value::Object(map), Some(state)) if replaced => {
            let keep = sk_tactics::security::survives_projection(state, Some(&viewer), Some(&for_narrator()));
            Some(Value::Object(
                map.iter()
                    .filter(|(key, _)| keep || key.as_str() != "authoritative_state")
                    .map(|(key, value)| (key.clone(), if key == "authoritative_state" { Value::Object(Map::new()) } else { value.clone() }))
                    .collect(),
            ))
        }
        _ => None,
    };
    let visible = match project(stubbed.as_ref().unwrap_or(source), &viewer) {
        Some(value) if !value.is_null() => value,
        _ => Value::Object(Map::new()),
    };
    let mut public_result = spread_any(Some(&visible));
    public_result.shift_remove("locationMaps");
    let mut effects = match get(Some(&visible), "effects") {
        Some(Value::Object(map)) => Some(Value::Object(map.clone())),
        other => other.cloned(),
    };
    if let Some(Value::Object(map)) = effects.as_mut() {
        if js::truthy(map.get("scene")) {
            let scenario_id = scenario_id_for(authoritative);
            let scene = scene_transition_for_viewer_with_scenario(map.get("scene"), &scenario_id)?.unwrap_or(Value::Null);
            map.insert("scene".into(), scene);
        }
    }
    let enemies = enemy_ids(authoritative)?;
    let sight = EnemySight::new(authoritative.unwrap_or(&Value::Null), &viewer);
    if let Some(Value::String(body)) = public_result.get_mut("narration") {
        sight.redact_combat_text(&visible["narration_message_id"], &visible["narration_speaker"], &visible["narration_author"], body);
    }
    if let Some(Value::Object(map)) = effects.as_mut() {
        if let Some(roll) = map.get("roll").filter(|roll| js::truthy(Some(roll))).cloned() {
            if !roll_visible_for(&roll, user) || sight.hides_roll(&roll) {
                map.shift_remove("roll");
            } else if enemies.contains(&js::s(get(Some(&roll), "actor_id"))) {
                let roll_ref = Some(&roll);
                let mut public = Map::new();
                public.insert("roll_id".into(), text_value(get(roll_ref, "roll_id"), 160));
                public.insert("actor_id".into(), text_value(get(roll_ref, "actor_id"), 120));
                public.insert("total".into(), Value::from(integer(get(roll_ref, "total"), 0)));
                public.insert("label".into(), text_value(get(roll_ref, "label"), 120));
                if let Some(Value::Bool(success)) = get(roll_ref, "success") {
                    public.insert("success".into(), Value::Bool(*success));
                }
                map.insert("roll".into(), Value::Object(public));
            } else {
                map.insert("roll".into(), player_roll(&roll));
            }
        }
    }
    let mut out = public_result;
    match effects {
        Some(effects) => {
            out.insert("effects".into(), effects);
        }
        None => {
            out.shift_remove("effects");
        }
    }
    // События — проекцией каждого события; не массив — только тем, что
    // оставила общая проекция результата, а не сырым `result.mechanics`.
    let mechanics = match get(source_ref, "mechanics") {
        events @ Some(Value::Array(_)) => mechanics_for_viewer(events, user, Some(&actor), authoritative)?,
        _ => get(Some(&visible), "mechanics").cloned(),
    };
    match mechanics {
        Some(mechanics) => {
            out.insert("mechanics".into(), mechanics);
        }
        None => {
            out.shift_remove("mechanics");
        }
    }
    // Броски — из уже спроецированного результата: закрытые корзины внутри
    // броска вырезает общая проекция.
    if let Some(Value::Array(rolls)) = get(Some(&visible), "rolls") {
        let hide_initiative = arr(source.get("mechanics")).iter().any(|e| street::hidden_start(e, authoritative.unwrap_or(&Value::Null), &actor));
        out.insert("rolls".into(), Value::Array(rolls.iter()
            .filter(|roll| !hide_initiative || roll["purpose"] != "initiative")
            .filter(|roll| roll_visible_for(roll, user) && !sight.hides_roll(roll)).map(player_roll).collect()));
    }
    if let Some(changes @ Value::Array(_)) = get(Some(&visible), "visible_state_changes") {
        if let Some(projected) = mechanics_for_viewer(Some(changes), user, Some(&actor), authoritative)? {
            out.insert("visible_state_changes".into(), projected);
        }
    }
    if js::truthy(authoritative) {
        if let Some(state) = campaign_state_for_viewer(authoritative, user, Some(&actor))? {
            out.insert("authoritative_state".into(), state);
        }
    }
    Ok(Some(Value::Object(out)))
}
