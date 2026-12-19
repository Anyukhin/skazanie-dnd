//! Горящая трава «как в Baldur's Gate 3» — правило дома (решение владельца
//! от 2026-12-04, `docs/known-limitations.md`, раздел «Следы стихий»).
//!
//! Модуля JS у файла нет. Горят клетки следа огня ([`crate::terrain_marks`]),
//! пока [`terrain_marks::burning_now`]. Правило:
//!
//! - существо, которое в бою входит в горящую клетку (шагом, толчком или
//!   отталкивающим заклинанием) или начинает в ней ход, получает состояние
//!   [`CONDITION_ID`] «Горит»;
//! - «Горит» — 1к4 урона огнём в начале каждого своего хода, три хода.
//!   Тик идёт прежним путём повторяющегося урона в начале хода
//!   (`resolve/end_turn.rs`, поля `recurring_damage*` состояния), отдельного
//!   пути урона нет. Срок — `rounds:N`: редьюсер `TurnStarted` вычитает раунд
//!   до тика, поэтому вошедшему в огонь пишется `rounds:4`, а начавшему в нём
//!   ход (после вычета) — `rounds:3`; в обоих случаях впереди ровно три тика.
//!   Повторное попадание в огонь заменяет состояние — срок снова полный, не
//!   сложенный;
//!   Имя `ablaze`, а не `burning`: `burning` — уже метка попадания двух
//!   чудовищ бестиария и встречается в эталонах JS;
//! - тушат: действие «Потушить союзника»/«Потушить пламя», клетка с водой на
//!   пути или под ногами (существо в воде не загорается), зелье лечения и
//!   конец боя. Отдельного состояния «мокрый» в игре нет;
//! - вне боя огонь не поджигает: ходов, в начале которых шёл бы урон, нет.
//!
//! Всё решается разбором команд: события — прежние `ConditionAdded` и
//! `ConditionRemoved`, редьюсер их не различает, поэтому старые журналы
//! применяются как раньше. Пока на карте нет горящих следов, ни одна функция
//! модуля событий не даёт и путей не меняет.

use std::collections::HashSet;

use serde_json::{json, Value};
use sk_core::{game, js};
use sk_geometry::Point;
use sk_tactical::tactical_map::{cell_at, TacticalMap};

use crate::command::rules::rule_ids;
use crate::core::{command_with_rules, event_from};
use crate::tactical_geometry::{actor_point, footprint_cells, shortest_tactical_path, PathOptions, Scene};
use crate::terrain_marks::{burning_now, STATE_KEY};

/// Состояние «Горит».
pub const CONDITION_ID: &str = "ablaze";
/// Источник состояния и урона — горящая поверхность.
pub const SOURCE: &str = "burning-surface";
/// Урон в начале хода.
pub const DAMAGE: &str = "1d4";
/// Тип урона.
pub const DAMAGE_TYPE: &str = "fire";
/// Сколько своих ходов существо горит после последнего касания огня.
pub const BURNING_TURNS: i64 = 3;
/// Цена горящей клетки для поиска обхода: обход берётся, если он вообще есть.
const DETOUR_PENALTY_FEET: f64 = 1000.0;

/// Клетки `(y, x)`, которые горят сейчас на текущей карте. Пусто, если
/// горящих следов нет — тогда карта даже не разбирается.
pub fn burning_cells(state: &Value) -> HashSet<(i64, i64)> {
    let mut cells = HashSet::new();
    let Some(marks) = game::mechanics(state).get(STATE_KEY).and_then(Value::as_array).filter(|marks| !marks.is_empty()) else { return cells };
    let lit: Vec<&Value> = marks.iter().filter(|mark| burning_now(state, mark)).collect();
    if lit.is_empty() {
        return cells;
    }
    let location = crate::tactical_geometry::scene_tactical_map(state).map(|map| map.location_id).unwrap_or_default();
    for mark in lit {
        if js::s(mark.get("location_id")) != location {
            continue;
        }
        for cell in mark.get("burning_cells").and_then(Value::as_array).into_iter().flatten() {
            let (x, y) = (cell.get("x").and_then(Value::as_f64), cell.get("y").and_then(Value::as_f64));
            if let (Some(x), Some(y)) = (x, y) {
                cells.insert((y as i64, x as i64));
            }
        }
    }
    cells
}

/// Горит ли существо.
pub fn is_burning(state: &Value, actor_id: &str) -> bool {
    game::conditions(state, actor_id).iter().any(|condition| condition.get("id").and_then(Value::as_str) == Some(CONDITION_ID))
}

fn grid(point: Point) -> (i64, i64) {
    (point.y as i64, point.x as i64)
}

/// Стоит ли фигура с якорем `anchor` хоть одной клеткой в огне.
fn touches(fire: &HashSet<(i64, i64)>, actor: Option<&Value>, anchor: Point) -> bool {
    !fire.is_empty() && footprint_cells(actor, Some(anchor)).into_iter().any(|cell| fire.contains(&grid(cell)))
}

/// Стоит ли фигура хоть одной клеткой в воде.
fn wet(ice: &HashSet<(i64,i64)>, map: Option<&TacticalMap>, actor: Option<&Value>, anchor: Point) -> bool {
    let Some(map) = map else { return false };
    footprint_cells(actor, Some(anchor)).into_iter().any(|cell| !ice.contains(&grid(cell)) && cell_at(map, cell.x as i64, cell.y as i64).is_some_and(|cell| cell.surface == "water"))
}

/// Чем кончился проход по клеткам: последнее, что встретилось, решает.
enum Contact {
    Fire,
    Water,
}

/// События прохода существа по клеткам `path` (по порядку, якорями фигуры):
/// огонь поджигает, вода гасит. `turn_start` — существо начинает ход на
/// месте, срок тогда на раунд короче (вычет `TurnStarted` уже прошёл).
fn contact_events(state: &Value, command: &Value, actor_id: &str, path: &[Point], trigger: &str, turn_start: bool) -> Vec<Value> {
    if path.is_empty() || !game::combat_active(state) {
        return Vec::new();
    }
    let burning = is_burning(state, actor_id);
    let fire = burning_cells(state);
    let charged = crate::terrain_marks::surface_cells(state, "charged");
    if fire.is_empty() && !burning && charged.is_empty() {
        return Vec::new();
    }
    let Some(actor) = game::find_actor(state, actor_id).filter(|actor| game::is_living_actor(actor)) else { return Vec::new() };
    let scene = Scene::new(state);
    let map = scene.map();
    let ice = crate::terrain_marks::surface_cells(state, "ice");
    let mut contact = None;
    for point in path {
        // В воде фигура мокрая и не загорается, даже если край её в огне.
        if wet(&ice, map, Some(actor), *point) {
            contact = Some(Contact::Water);
        } else if touches(&fire, Some(actor), *point) {
            contact = Some(Contact::Fire);
        }
    }
    let targets = json!([actor_id]);
    let source = command_with_rules(command, &[rule_ids::CONDITIONS]);
    let mut events = Vec::new();
    if path.iter().any(|point| touches(&charged, Some(actor), *point))
        && !game::conditions(state, actor_id).iter().any(|c| c["id"] == "surface-charge") {
        // Один отложенный тик независимо от длины пути и повторных входов.
        events.push(event_from(&source, "ConditionAdded", Some(json!({
            "condition": "surface-charge", "duration": if turn_start { "rounds:1" } else { "rounds:2" },
            "source_actor": actor_id, "source": "charged-water", "trigger": trigger,
            "recurring_damage": "1d4", "recurring_damage_type": "lightning", "recurring_once": true
        })), Some(&targets)));
    }
    events.extend(match contact {
        Some(Contact::Fire) => {
            let duration = format!("rounds:{}", BURNING_TURNS + if turn_start { 0 } else { 1 });
            let current = game::conditions(state, actor_id).iter().find(|condition| condition.get("id").and_then(Value::as_str) == Some(CONDITION_ID)).and_then(|condition| condition.get("duration")).and_then(Value::as_str);
            if current == Some(duration.as_str()) {
                return events;
            }
            let payload = json!({
                "condition": CONDITION_ID,
                "duration": duration,
                "source_actor": actor_id,
                "source": SOURCE,
                "recurring_damage": DAMAGE,
                "recurring_damage_type": DAMAGE_TYPE,
                "renewed": burning,
                "trigger": trigger,
            });
            vec![event_from(&source, "ConditionAdded", Some(payload), Some(&targets))]
        }
        Some(Contact::Water) if burning => vec![event_from(&source, "ConditionRemoved", Some(json!({ "condition": CONDITION_ID, "source": SOURCE, "trigger": "doused" })), Some(&targets))],
        _ => Vec::new(),
    });
    events
}

/// Вход в клетки шагом или вынужденным перемещением: `path` — шаги без
/// стартовой клетки; пустой путь — проверяется только `to`.
pub fn entry_events(state: &Value, command: &Value, actor_id: &str, path: &[Point], to: Option<Point>, trigger: &str) -> Vec<Value> {
    let cells: Vec<Point> = if path.is_empty() { to.into_iter().collect() } else { path.to_vec() };
    contact_events(state, command, actor_id, &cells, trigger, false)
}

/// Начало хода в горящей клетке — после вычета раунда `TurnStarted` и до тика
/// урона в начале хода.
pub fn turn_start_events(state: &Value, command: &Value, actor_id: &str) -> Vec<Value> {
    let Some(here) = actor_point(state, actor_id) else { return Vec::new() };
    contact_events(state, command, actor_id, &[here], "turn-start", true)
}

/// Тушение со стороны (зелье лечения): снимает «Горит», если оно есть.
pub fn doused_events(state: &Value, command: &Value, actor_id: &str, trigger: &str) -> Vec<Value> {
    if !is_burning(state, actor_id) {
        return Vec::new();
    }
    let source = command_with_rules(command, &[rule_ids::CONDITIONS]);
    vec![event_from(&source, "ConditionRemoved", Some(json!({ "condition": CONDITION_ID, "source": SOURCE, "trigger": trigger })), Some(&json!([actor_id])))]
}

/// Конец боя гасит всех: вне боя ходов и тиков нет.
pub fn combat_end_events(state: &Value, command: &Value) -> Vec<Value> {
    let Some(all) = game::mechanics(state).get("conditions").and_then(Value::as_object) else { return Vec::new() };
    let source = command_with_rules(command, &[rule_ids::CONDITIONS]);
    js::entries(all)
        .into_iter()
        .flat_map(|(owner, list)| {
            [(CONDITION_ID, SOURCE), ("surface-charge", "charged-water")].into_iter()
                .filter(move |(id, _)| list.as_array().is_some_and(|items| items.iter().any(|c| c["id"] == *id)))
                .map(move |(id, origin)| (owner, id, origin))
        })
        .map(|(owner, id, origin)| event_from(&source, "ConditionRemoved", Some(json!({ "condition": id, "source": origin, "trigger": "combat-ended" })), Some(&json!([owner]))))
        .collect()
}

/// Обход огня для существа под управлением сервера: если `path` проходит по
/// горящим клеткам, ищется путь к `to`, где таких клеток меньше. Обход
/// берётся, только если его настоящая цена (без штрафа за огонь) не больше
/// `budget_feet`. `None` — огня на пути нет или обойти нельзя.
pub fn fire_avoiding_path(state: &Value, actor_id: &str, to: Point, path: &[Point], allow_occupied_destination: bool, budget_feet: f64) -> Option<Vec<Point>> {
    let fire = burning_cells(state);
    if fire.is_empty() {
        return None;
    }
    let actor = game::find_actor(state, actor_id);
    let crossed = path.iter().filter(|point| touches(&fire, actor, **point)).count();
    if crossed == 0 {
        return None;
    }
    let cost = crate::geometry::terrain::movement_step_cost_for(state, actor_id, None);
    let weighted = |point: Point, map: Option<&TacticalMap>| cost.step_cost_on(point, map) + if touches(&fire, actor, point) { DETOUR_PENALTY_FEET } else { 0.0 };
    let detour = shortest_tactical_path(state, actor_id, to, PathOptions { allow_occupied_destination, step_cost: Some(&weighted), tactical_map: Some(cost.map()) })?;
    if detour.is_empty() || detour.iter().filter(|point| touches(&fire, actor, **point)).count() >= crossed {
        return None;
    }
    let feet: f64 = detour.iter().map(|point| cost.step_cost_on(*point, cost.map())).sum();
    (feet <= budget_feet).then_some(detour)
}

/// Стоит ли фигура существа на клетке `anchor` в огне — для выбора клетки
/// назначения планировщиком NPC.
pub fn anchor_in_fire(state: &Value, fire: &HashSet<(i64, i64)>, actor_id: &str, anchor: Point) -> bool {
    touches(fire, game::find_actor(state, actor_id), anchor)
}
