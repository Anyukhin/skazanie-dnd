//! Следы стихий на карте (план `docs/vision-plan.md`, этап Г2).
//!
//! Модуля JS у этого файла нет: правило появилось уже на Rust. Площадное
//! заклинание со стихийным уроном оставляет на клетках области след, который
//! видят все игроки и который переживает перезапуск:
//!
//! - огонь — выжженная земля, а трава и дерево ещё и **горят** два раунда
//!   (вне боя — минуту мирового времени);
//! - молния — выжженная полоса без горения;
//! - холод — иней;
//! - кислота — лужа.
//!
//! Правило дома: масло и действующая смазка горят, лёд замедляет шаг,
//! заряженная вода даёт один разряд в начале хода. Косметические следы
//! на сухом камне по-прежнему не меняют правила.
//!
//! Событие `TerrainMarked` пишется в том же коммите, что `SpellCast`
//! ([`push_cast_mark`]), и лежит в `mechanics.terrain_marks`. Пишет его
//! только движок сервера: возможность включается на `RulesEngine`
//! (`with_terrain_marks`) и доходит до разбора полем контекста
//! [`CONTEXT_KEY`]. Прямой разбор без этого поля следа не оставляет — так
//! эталоны JS (`r9`, `r10`, корпус) сверяют разбор заклинаний как раньше. Раздел
//! необязателен: в состоянии без следов его нет, поэтому старые кампании,
//! снимки и нормализация не меняются. Клетки — по той же геометрии, что
//! цели заклинания (`areas::shape`), и только существующие проходимые клетки
//! карты сцены; без карты следа нет. Список ограничен ([`MAX_MARKS`],
//! [`MAX_CELLS`]): новый след стирает клетки под собой у старых того же места.
//!
//! Игрок видит след только на открытых ему клетках текущей карты
//! ([`public_marks`]); горит ли след сейчас, клиент выводит из полей следа и
//! часов состояния ([`burning_now`] — то же правило на сервере для тестов).

use serde_json::{json, Map, Value};
use sk_core::{game, js, Event};
use sk_tactical::tactical_map::cell_at;

use crate::areas::shape::{
    area_cells_of_in, area_line_of_effect_clear_in, circular_area_metadata, position_in_area, position_in_cone, position_in_directed_cube, wall_cells_in, AreaSpell,
};
use crate::tactical_geometry::{actor_point, point_json, Scene};
use sk_geometry::Point;

/// Тип события следа.
pub const EVENT_TYPE: &str = "TerrainMarked";
/// Поле контекста разбора: движок сервера умеет оставлять следы.
pub const CONTEXT_KEY: &str = "terrainMarks";
/// Раздел `mechanics` со следами.
pub const STATE_KEY: &str = "terrain_marks";
/// Версия формы следа в событии.
pub const MARK_VERSION: i64 = 1;
/// Сколько следов хранится: старые вытесняются.
pub const MAX_MARKS: usize = 32;
/// Сколько клеток у одного следа.
pub const MAX_CELLS: usize = 256;
/// Сколько раундов боя горит трава и дерево.
pub const BURN_ROUNDS: i64 = 2;
/// Сколько минут мирового времени они горят вне боя.
pub const BURN_MINUTES: i64 = 1;

/// Материалы клетки, которые загораются от огня.
pub const FLAMMABLE_MATERIALS: [&str; 2] = ["grass", "wood"];

/// Вид следа по типу урона заклинания; `None` — стихия следа не оставляет.
pub fn mark_kind(damage_type: &str) -> Option<&'static str> {
    match damage_type {
        "fire" | "lightning" => Some("scorch"),
        "cold" => Some("frost"),
        "acid" => Some("acid"),
        _ => None,
    }
}

fn int(value: Option<&Value>) -> Option<i64> {
    value.and_then(Value::as_f64).filter(|number| number.is_finite()).map(|number| number as i64)
}

fn elapsed_minutes(state: &Value) -> i64 {
    int(game::mechanics(state).get("world_time").and_then(|time| time.get("elapsed_minutes"))).unwrap_or(0)
}

fn combat_round(state: &Value) -> Option<i64> {
    game::combat_active(state).then(|| js::safe_int(game::combat(state).get("round"), 1))
}

/// Клетки вокруг `center` в пределах `reach`, прошедшие `test`.
fn around(center: Point, reach: i64, test: impl Fn(Point) -> bool) -> Vec<Point> {
    let mut cells = Vec::new();
    for dy in -reach..=reach {
        for dx in -reach..=reach {
            let point = Point::new(center.x + dx as f64, center.y + dy as f64);
            if test(point) {
                cells.push(point);
            }
        }
    }
    cells
}

/// Клетки области сотворённого заклинания — та же геометрия, что у выбора
/// целей (`areas::shape::spell_targets_at`). Заклинание без области — пусто.
pub fn cast_cells(scene: &Scene<'_>, command: &Value, spell: &Value) -> Vec<Point> {
    let actor_id = js::s(command.get("actor_id"));
    let target = spell.get("target").and_then(Value::as_str);
    let area_kind = spell.get("kind").and_then(Value::as_str).is_some_and(|kind| kind.starts_with("area-"));
    let radius = js::safe_int(spell.get("radius"), if area_kind { 5 } else { 0 }).clamp(0, 600) as f64;
    if radius <= 0.0 {
        return Vec::new();
    }
    let reach = (radius / 5.0).ceil() as i64 + 1;
    let area_spell = AreaSpell::from_spell(spell);
    let clear = |origin: Point, point: Point| area_line_of_effect_clear_in(scene, Some(origin), Some(point), &area_spell);
    if target == Some("self") {
        if !area_kind {
            return Vec::new();
        }
        let Some(center) = actor_point(scene.state, &actor_id) else { return Vec::new() };
        return around(center, reach, |point| position_in_area(Some(point), Some(center), radius, "sphere", f64::NAN, None) && clear(center, point));
    }
    if target != Some("point") || !js::truthy(command.get("to")) {
        return Vec::new();
    }
    let to = Point::from_value(command.get("to"));
    if !to.x.is_finite() || !to.y.is_finite() {
        return Vec::new();
    }
    if let Some(area) = crate::areas::aim::Area::for_cast(scene.state, command, spell, radius) {
        let center = Point::new((area.center.x + 0.5).floor(), (area.center.y + 0.5).floor());
        return around(center, reach, |point| area.covers(scene,point,None));
    }
    let shape = spell.get("areaShape").and_then(Value::as_str);
    if spell.get("areaOrigin").and_then(Value::as_str) == Some("self") && matches!(shape, Some("cone" | "cube")) {
        let Some(origin) = actor_point(scene.state, &actor_id) else { return Vec::new() };
        return around(origin, reach, |point| {
            let inside = if shape == Some("cone") {
                position_in_cone(Some(point), Some(origin), Some(to), radius)
            } else {
                position_in_directed_cube(Some(point), Some(origin), Some(to), radius)
            };
            inside && !(point.x == origin.x && point.y == origin.y) && clear(origin, point)
        });
    }
    if shape == Some("line") {
        return wall_cells_in(scene, command, spell);
    }
    let center = point_json(to);
    let mut probe = Map::new();
    probe.insert("center".into(), center.clone());
    for (key, value) in circular_area_metadata(spell, Some(&center)) {
        probe.insert(key, value);
    }
    probe.insert("radius_feet".into(), Value::from(radius as i64));
    probe.insert("area_shape".into(), spell.get("areaShape").filter(|shape| !shape.is_null()).cloned().unwrap_or_else(|| json!("sphere")));
    if spell.get("areaSideFeet").is_some_and(|side| !side.is_null()) {
        probe.insert("area_side_feet".into(), Value::from(js::safe_int(spell.get("areaSideFeet"), 0).max(0)));
    }
    area_cells_of_in(scene, &Value::Object(probe))
}

/// След сотворённого заклинания: `None` — стихия следа не оставляет, карты
/// нет или ни одна клетка области не годится (нет на карте, стена, вода).
pub fn cast_mark(state: &Value, command: &Value, spell: &Value, damage_type: &str, source_event_id: &str) -> Option<Value> {
    mark_for_hits(state, command, spell, damage_type, source_event_id, &[])
}

fn mark_for_hits(state: &Value, command: &Value, spell: &Value, damage_type: &str, source_event_id: &str, hits: &[Point]) -> Option<Value> {
    let kind = mark_kind(damage_type)?;
    let scene = Scene::new(state);
    let map = scene.map()?;
    let mut seen = std::collections::BTreeSet::new();
    let mut cells = Vec::new();
    let mut burning = Vec::new();
    let barriers = crate::spells::globe::barriers(&scene, &js::s(command.get("actor_id")), spell);
    let frozen = surface_cells(state, "ice");
    let mut wet = std::collections::BTreeSet::new();
    let mut points = cast_cells(&scene, command, spell);
    let targeted = points.is_empty();
    if targeted {
        points.extend_from_slice(hits);
    }
    for point in points {
        if crate::spells::globe::excludes(&scene, &barriers, Some(point), None) {
            continue;
        }
        if !point.x.is_finite() || !point.y.is_finite() {
            continue;
        }
        let (x, y) = (point.x as i64, point.y as i64);
        let Some(cell) = cell_at(map, x, y) else { continue };
        // След ложится на пол; вода гасит огонь и смывает кислоту.
        if !cell.passable || !seen.insert((y, x)) {
            continue;
        }
        if cell.surface == "water" {
            if damage_type == "cold" || (damage_type == "lightning" && !frozen.contains(&(y,x))) || (damage_type == "fire" && frozen.contains(&(y,x))) {
                wet.insert((y,x));
                cells.push((y,x));
            }
            continue;
        }
        let oil = damage_type == "fire" && (cell.surface == "oil"
            || crate::areas::shape::active_area_effects_at_in(&scene, Some(point), None).iter().any(|effect| effect["spell_id"] == "grease"));
        if targeted && !oil {
            continue;
        }
        cells.push((y, x));
        if oil || damage_type == "fire" && FLAMMABLE_MATERIALS.contains(&cell.material) {
            burning.push((y, x));
        }
    }
    // Разряд идёт по общей стороне, максимум на две клетки от области.
    if damage_type == "lightning" {
        let mut frontier = wet.clone();
        for _ in 0..2 {
            let mut next = std::collections::BTreeSet::new();
            for (y,x) in frontier {
                for (ny,nx) in [(y-1,x),(y+1,x),(y,x-1),(y,x+1)] {
                    if wet.contains(&(ny,nx)) || frozen.contains(&(ny,nx))
                        || !cell_at(map,nx,ny).is_some_and(|c| c.passable && c.surface == "water")
                        || sk_tactical::tactical_map::movement_step_blocked(map,x,y,nx,ny).unwrap_or(true)
                        || crate::spells::globe::excludes(&scene, &barriers, Some(Point::new(nx as f64,ny as f64)), None) {
                        continue;
                    }
                    wet.insert((ny,nx));
                    next.insert((ny,nx));
                    cells.push((ny,nx));
                }
            }
            frontier = next;
        }
    }
    if cells.is_empty() {
        return None;
    }
    cells.sort_unstable();
    cells.truncate(MAX_CELLS);
    burning.retain(|cell| cells.binary_search(cell).is_ok());
    burning.sort_unstable();
    let as_json = |list: &[(i64, i64)]| Value::Array(list.iter().map(|(y, x)| json!({ "x": x, "y": y })).collect());
    let round = combat_round(state);
    let minute = elapsed_minutes(state);
    let burns = !burning.is_empty();
    let mut marked = as_json(&cells);
    for cell in marked.as_array_mut()? {
        if wet.contains(&cell_key(cell)?) {
            cell["surface"] = json!(match damage_type { "cold" => "ice", "lightning" => "charged", _ => "thawed" });
        }
    }
    Some(json!({
        "id": format!("terrain-mark:{source_event_id}"),
        "version": MARK_VERSION,
        "kind": kind,
        "damage_type": damage_type,
        "spell_id": spell.get("id").cloned().unwrap_or(Value::Null),
        "source_event_id": source_event_id,
        "location_id": map.location_id,
        "cells": marked,
        "burning_cells": as_json(&burning),
        "round": round,
        "minute": minute,
        "burn_until_round": if burns { round.map(|round| round + BURN_ROUNDS) } else { None },
        "burn_until_minute": if burns { Some(minute + BURN_MINUTES) } else { None },
    }))
}

/// Событие следа сотворённого заклинания — в тот же коммит, что `SpellCast`.
pub(crate) fn push_cast_mark(events: &mut Vec<Value>, context: &crate::context::Context, state: &Value, command: &Value, spell: &Value, damage_type: &str, source_event_id: &str) {
    if !context.is_true(CONTEXT_KEY) {
        return;
    }
    // У одиночных заклинаний берём только подтверждённые попадания.
    let hits: Vec<_> = events.iter().filter(|e| e["event_type"] == "DamageApplied"
        && e["payload"]["spell_id"] == spell["id"] && e["payload"]["damage_type"] == damage_type)
        .flat_map(|e| e["target_ids"].as_array().into_iter().flatten())
        .filter_map(|id| actor_point(state,id.as_str()?)).collect();
    let Some(mark) = mark_for_hits(state, command, spell, damage_type, source_event_id, &hits) else { return };
    let rules = crate::core::command_with_rules(command, &[crate::command::rules::rule_ids::CONDITIONS]);
    events.push(crate::core::event_from(&rules, EVENT_TYPE, Some(json!({ "mark": mark })), Some(&json!([]))));
}

/// Временная поверхность существует только на своей карте. Лёд живёт два
/// следующих раунда, разряд — один. Вне боя верхняя граница — минута.
pub fn surface_cells(state: &Value, kind: &str) -> std::collections::HashSet<(i64,i64)> {
    let mut result = std::collections::HashSet::new();
    let mut location = None;
    for mark in game::mechanics(state).get(STATE_KEY).and_then(Value::as_array).into_iter().flatten() {
        if elapsed_minutes(state) >= int(mark.get("minute")).unwrap_or(0) + 1
            || combat_round(state).zip(int(mark.get("round"))).is_some_and(|(now,start)| now < start || now > start + if kind == "ice" { 2 } else { 1 }) {
            continue;
        }
        for cell in mark["cells"].as_array().into_iter().flatten().filter(|c| c["surface"] == kind) {
            let here = location.get_or_insert_with(|| crate::tactical_geometry::scene_tactical_map(state).map(|map|map.location_id).unwrap_or_default());
            if mark["location_id"].as_str() == Some(here.as_str()) {
                result.extend(cell_key(cell));
            }
        }
    }
    result
}

fn cell_key(cell: &Value) -> Option<(i64, i64)> {
    Some((int(cell.get("y"))?, int(cell.get("x"))?))
}

fn without_cells(list: Option<&Value>, covered: &std::collections::BTreeSet<(i64, i64)>) -> Value {
    Value::Array(list.and_then(Value::as_array).into_iter().flatten().filter(|cell| cell_key(cell).is_none_or(|key| !covered.contains(&key))).cloned().collect())
}

/// Применить `TerrainMarked`: новый след стирает свои клетки у прежних следов
/// того же места, пустые следы уходят, список ограничен [`MAX_MARKS`].
pub fn apply_marked(state: &mut Value, event: &Event) {
    let Some(mark) = event.payload.get("mark").filter(|mark| mark.is_object()) else { return };
    let id = js::s(mark.get("id"));
    if id.is_empty() {
        return;
    }
    let location = js::s(mark.get("location_id"));
    let covered: std::collections::BTreeSet<(i64, i64)> = mark.get("cells").and_then(Value::as_array).into_iter().flatten().filter_map(cell_key).collect();
    let mechanics = game::mechanics_mut(state);
    let previous = mechanics.get(STATE_KEY).and_then(Value::as_array).cloned().unwrap_or_default();
    let mut marks: Vec<Value> = Vec::with_capacity(previous.len() + 1);
    for mut old in previous {
        if js::s(old.get("id")) == id {
            continue;
        }
        if js::s(old.get("location_id")) == location {
            let cells = without_cells(old.get("cells"), &covered);
            if cells.as_array().is_some_and(Vec::is_empty) {
                continue;
            }
            let burning = without_cells(old.get("burning_cells"), &covered);
            old["cells"] = cells;
            old["burning_cells"] = burning;
        }
        marks.push(old);
    }
    marks.push(mark.clone());
    if marks.len() > MAX_MARKS {
        marks.drain(..marks.len() - MAX_MARKS);
    }
    mechanics.insert(STATE_KEY.into(), Value::Array(marks));
}

/// Горит ли след сейчас: в бою — пока не прошли его раунды (след, оставленный
/// вне боя, в бою горит до своей минуты), вне боя — пока не вышла минута.
pub fn burning_now(state: &Value, mark: &Value) -> bool {
    if mark.get("burning_cells").and_then(Value::as_array).is_none_or(Vec::is_empty) {
        return false;
    }
    let minute_left = int(mark.get("burn_until_minute")).is_some_and(|until| elapsed_minutes(state) < until);
    match (combat_round(state), int(mark.get("burn_until_round"))) {
        (Some(round), Some(until)) => round <= until && minute_left,
        _ => minute_left,
    }
}

/// Следы для игрока: только текущая карта и только клетки, которые ему
/// открыты (`visible(x, y)`); след без видимых клеток не отдаётся.
pub fn public_marks(state: &Value, visible: &dyn Fn(i64, i64) -> bool) -> Value {
    let marks = game::mechanics(state).get(STATE_KEY).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    if marks.is_empty() {
        return Value::Array(Vec::new());
    }
    let location = crate::tactical_geometry::scene_tactical_map(state).map(|map| map.location_id).unwrap_or_default();
    let seen = |list: Option<&Value>| Value::Array(list.and_then(Value::as_array).into_iter().flatten().filter(|cell| cell_key(cell).is_some_and(|(y, x)| visible(x, y))).cloned().collect());
    Value::Array(
        marks
            .iter()
            .filter(|mark| js::s(mark.get("location_id")) == location)
            .filter_map(|mark| {
                let cells = seen(mark.get("cells"));
                if cells.as_array().is_some_and(Vec::is_empty) {
                    return None;
                }
                let mut public = mark.as_object().cloned().unwrap_or_default();
                public.insert("cells".into(), cells);
                public.insert("burning_cells".into(), seen(mark.get("burning_cells")));
                Some(Value::Object(public))
            })
            .collect(),
    )
}
