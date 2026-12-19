//! Чувства от прорицания PHB 2014. Доступ конкретному наблюдателю
//! не снимает невидимость с цели и не открывает клетки остальному отряду.

use serde_json::{json, Value};
use sk_core::{game, js};
use sk_geometry::Point;

use crate::core::condition_ids_for;
use crate::tactical_geometry::{actor_point, actor_trajectory_details, actor_trajectory_details_in, trajectory_details_in, Scene};

/// Крупное существо защищено только тогда, когда находится в сфере целиком.
pub(crate) fn wholly_in_silence(state: &Value, id: &str) -> bool {
    let Some(point) = actor_point(state, id) else { return false };
    let scene = Scene::new(state);
    game::mechanics(state).get("active_effects").and_then(Value::as_array).is_some_and(|effects| effects.iter().any(|effect| {
        effect["spell_id"] == "silence" && crate::tactical_geometry::actor_footprint_cells_at(state, id, Some(point)).iter()
            .all(|cell| crate::areas::shape::position_in_effect_in(&scene, Some(*cell), effect, None))
    }))
}

/// Только способность различать невидимое. Преграды, ослепление и тьма
/// проверяются вместе с остальными условиями конкретного действия.
pub fn sees_invisible(state: &Value, observer: &str) -> bool {
    game::uses_2014(state) && condition_ids_for(state, observer).contains("see-invisibility")
}

/// Невидимая угроза при определении внезапности и перед уходом из досягаемости.
pub(crate) fn sees_invisible_mover(state: &Value, observer: &str, mover: &str) -> bool {
    if !game::uses_2014(state) || super::visibility::unseen(state, observer, mover) {
        return false;
    }
    let source = condition_ids_for(state, observer);
    let target = condition_ids_for(state, mover);
    if source.contains("blinded") || target.contains("hidden") {
        return false;
    }
    if (source.contains("magical-darkness") || target.contains("magical-darkness")) && !crate::checks::saves::sees_in_magical_darkness(game::find_actor(state, observer)) {
        return false;
    }
    let (Some(from), Some(to)) = (actor_point(state, observer), actor_point(state, mover)) else { return false };
    actor_trajectory_details(state, observer, mover, Some(from), Some(to), false).iter()
        .any(|line| !line.blocked && super::illumination::can_see_in_dark_zone(state, observer, line.end))
}

fn kind_of_creature(actor: &Value) -> Option<&'static str> {
    match super::slots::creature_type_for(Some(actor)).as_str() {
        "undead" => Some("undead"),
        "fiend" | "исчадие" => Some("fiend"),
        "celestial" | "небожитель" => Some("celestial"),
        "aberration" | "аберрация" => Some("aberration"),
        "elemental" | "элементаль" => Some("elemental"),
        "fey" | "фея" => Some("fey"),
        _ => None,
    }
}

pub fn is_magic_item(item: &Value) -> bool {
    js::truthy(item.get("magic_item")) || js::is_true(item.get("magical"))
        || sk_items::item_catalog::catalog_item(&js::s(item.get("catalog_id"))).is_some_and(|entry| js::truthy(entry.get("magic_item")))
}

fn contains_item(items: &Value, matches: fn(&Value) -> bool) -> bool {
    items.as_array().is_some_and(|items| items.iter().any(|item| js::safe_int(item.get("quantity"), 1) > 0 && matches(item)))
}

fn basic_poison(item: &Value) -> bool {
    item["catalog_id"] == "srd_5_2_1:poison-basic"
}

fn poisonous_signs(actor: &Value, conditions: &[Value]) -> Vec<&'static str> {
    let mut found = Vec::new();
    for (condition, kind) in [("poisoned", "poisoned"), ("diseased", "diseased")] {
        if conditions.iter().any(|entry| game::condition_id(entry) == condition) {
            found.push(kind);
        }
    }
    let coated = conditions.iter().any(|entry| game::condition_id(entry).starts_with("weapon-coated:") && entry["rider_damage_type"] == "poison");
    if contains_item(&actor["inventory"], basic_poison) || coated {
        found.push("basic-poison");
    }
    let beast = matches!(super::slots::creature_type_for(Some(actor)).as_str(), "beast" | "зверь");
    let venom = |profile: &Value| profile["on_hit"]["damage_type"] == "poison" && profile["on_hit"]["damage_expression"].is_string();
    if beast && game::is_living_actor(actor) && (actor["action_profiles"].as_array().is_some_and(|profiles| profiles.iter().any(venom)) || venom(&actor["attack_profile"])) {
        found.push("venomous");
    }
    found
}

fn near(from: Point, to: Point, feet: f64) -> bool {
    (from.x - to.x).abs().max((from.y - to.y).abs()) * 5.0 <= feet
}

fn loot_signals(scene: &Scene<'_>, from: Point, spell: &str, signals: &mut Vec<Value>) {
    let magic = spell == "detect-magic";
    if !(magic && signals.is_empty() || spell == "detect-poison-and-disease") {
        return;
    }
    for container in sk_director::loot_containers::loot_containers_in_scene(scene.state, false).unwrap_or_default() {
        let (Some(x), Some(y)) = (container["x"].as_i64(), container["y"].as_i64()) else { continue };
        let to = Point::new(x as f64, y as f64);
        if !near(from, to, 30.0) || trajectory_details_in(scene, from, to).blocked {
            continue;
        }
        if magic && contains_item(&container["items"], is_magic_item) {
            signals.push(json!({"kind":"magic"}));
            break;
        }
        if !magic && contains_item(&container["items"], basic_poison) {
            signals.push(json!({"kind":"basic-poison", "x":x, "y":y}));
        }
    }
}

/// Прорицание движется вместе с заклинателем. Вычисляем только личный
/// результат на текущей карте. Идентификаторы, снаряжение и характеристики
/// цели в результат не входят. Пустой список означает состоявшийся поиск.
pub fn detection_for(state: &Value, id: &str) -> Option<Value> {
    if id.is_empty() || !game::uses_2014(state) {
        return None;
    }
    let focus = game::mechanics(state).get("concentration")?.get(id)?.get("effect_id")?.as_str()?;
    let spell = game::conditions(state, id).iter().find_map(|condition| {
        let spell = condition.get("spell_id")?.as_str()?;
        (matches!(spell, "detect-magic" | "detect-evil-and-good" | "detect-poison-and-disease")
            && condition["id"] == spell && condition["source_actor"] == id && condition["effect_id"] == focus).then_some(spell)
    })?;
    let from = actor_point(state, id)?;
    let scene = Scene::new(state);
    let mut signals = Vec::new();
    for actor in game::list_actors(state) {
        let target = game::actor_id(actor);
        let conditions = game::conditions(state, &target);
        if conditions.iter().any(|entry| game::condition_id(entry) == "nondetection") {
            continue;
        }
        let kinds = match spell {
            "detect-evil-and-good" if game::is_living_actor(actor) => kind_of_creature(actor).into_iter().collect(),
            "detect-poison-and-disease" => poisonous_signs(actor, conditions),
            "detect-magic" if contains_item(&actor["inventory"], is_magic_item)
                || conditions.iter().any(|entry| entry["spell_id"].is_string() && entry["effect_id"] != focus) => vec!["magic"],
            _ => Vec::new(),
        };
        if kinds.is_empty() {
            continue;
        }
        let Some(to) = actor_point(state, &target) else { continue };
        // Зрение не требуется. На картах без толщины и материала стены
        // используем полное укрытие. Для крупной цели дальность и преграду
        // проверяем по одной и той же паре клеток.
        let lines = actor_trajectory_details_in(&scene, id, &target, Some(from), Some(to), true);
        let in_range = if game::combat_active(state) { crate::targets::distance_between_actors(state, id, &target).map(|feet| feet <= 30.0) } else { None };
        let Some(line) = lines.iter().find(|line| in_range.unwrap_or_else(|| near(line.start, line.end, 30.0)) && !line.blocked) else { continue };
        if spell == "detect-magic" {
            signals.push(json!({"kind":"magic"}));
            break;
        }
        for kind in kinds {
            signals.push(json!({"kind":kind, "x":line.end.x as i64, "y":line.end.y as i64}));
        }
    }
    loot_signals(&scene, from, spell, &mut signals);
    Some(json!({"spell_id":spell, "signals":signals}))
}

/// Ловушка с колющим уроном — единственный тип, который сейчас может
/// сработать при открытии контейнера. Используем определение того же
/// взаимодействия, а не внешний вид предмета или подсказку от клиента.
pub(crate) fn piercing_trap_in_sight(state: &Value, id: &str, range: f64) -> bool {
    let scene = Scene::new(state);
    let Some(map) = scene.map() else { return false };
    let starts = crate::tactical_geometry::actor_footprint_cells_at(state, id, None);
    let in_sight = |end: Point| {
        scene.cell(end).is_some_and(|cell| js::is_true(cell.get("revealed")))
            && super::illumination::can_see_in_dark_zone_in(&scene, id, end)
            && starts.iter().any(|&start| near(start, end, range) && !trajectory_details_in(&scene, start, end).blocked)
    };
    for prop in map.props.iter().filter(|prop| prop.interactive) {
        let visible = if prop.footprint.is_empty() {
            in_sight(Point::new(prop.x.floor(), prop.y.floor()))
        } else {
            prop.footprint.iter().any(|cell| in_sight(Point::new(cell.x as f64, cell.y as f64)))
        };
        if !visible {
            continue;
        }
        // Состав соседей определяет точки интереса. Сама ловушка зависит
        // только от карты и предмета, поэтому не перебираем всю карту вновь.
        let entry = prop.to_json();
        let Some(definition) = sk_tactical::scene_interactions::scene_interaction_definition(&map.seed, std::slice::from_ref(&entry), entry.get("id")) else { continue };
        if definition["trap"]["damage"]["type"] != "piercing" {
            continue;
        }
        let interaction = crate::scene::objects::scene_object_state(state, prop, &definition);
        if !["opened", "taken", "loot_claimed", "trap_detected"].iter().any(|key| js::is_true(interaction.get(*key))) {
            return true;
        }
    }
    false
}

/// Оба способа подачи команды читают только подтверждённый результат.
/// Никакого повторного поиска по карте после сохранения или повтора запроса.
pub fn trap_notice(events: &[Value], caster: &str) -> Option<&'static str> {
    let event = events.iter().find(|event|
        event["event_type"] == "SpellCast" && event["actor_id"] == caster && event["visibility"] == "specific_player"
            && event["payload"]["spell_id"] == "find-traps" && event["payload"]["trap_sense"]["version"] == 1
    )?;
    match &event["payload"]["trap_sense"]["danger"] {
        Value::String(danger) if danger == "piercing" => Some("Вы чувствуете ловушку, которая может причинить колющий урон. Точное место неизвестно."),
        Value::Null => Some("В пределах видимости вы не чувствуете ловушек на контейнерах."),
        _ => None,
    }
}
