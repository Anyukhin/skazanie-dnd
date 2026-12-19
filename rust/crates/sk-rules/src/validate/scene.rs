//! Блоки `validateCommand`: Сцена и карта: импорт, перестройка, смена сцены. Задача Р6.
//!
//! JS: `server/rules-engine.mjs`, 6865–6884, 6885–6900, 6901–6921. Порядок блоков задаёт
//! `validate/mod.rs` (Р0); здесь — только тела.

use serde_json::Value;
use sk_core::js;

use super::Validation;
use crate::normalize::scene::{normalize_party_decision_reference, normalize_scene_advance_args, normalize_scene_commerce};
use crate::pause::{rule, Halt, Step};
use crate::scene_maps::scene_location_id;

fn command_type(v: &Validation<'_>) -> String {
    js::s(v.command.get("command_type"))
}

/// `command.key = value`.
fn set_field(command: &mut Value, key: &str, value: Value) {
    if let Some(map) = command.as_object_mut() {
        map.insert(key.into(), value);
    }
}

/// Блок 44 (6865–6884): импорт карты.
pub fn check_import_location_map(v: &mut Validation<'_>) -> Step {
    if command_type(v) != "ImportLocationMap" {
        return Ok(());
    }
    if !v.context.is_true("mapImportAuthorized") {
        return Err(rule("Загружать карту может только ведущий кампании", "MAP_IMPORT_FORBIDDEN"));
    }
    let current_location_id = Value::String(scene_location_id(v.state));
    let location_id = match v.command.get("location_id").filter(|value| js::truthy(Some(value))) {
        Some(value) => value.clone(),
        None => current_location_id.clone(),
    };
    if !js::truthy(Some(&location_id)) {
        return Err(rule("Не выбрана локация для карты", "MAP_IMPORT_LOCATION_REQUIRED"));
    }
    let current = location_id == current_location_id;
    if !current && sk_geometry::world_map::world_location_by_id(v.state.get("worldMap"), &js::s(Some(&location_id))).is_none() {
        return Err(rule("Такой локации нет на карте мира кампании", "MAP_IMPORT_LOCATION_UNKNOWN"));
    }
    if current && sk_core::game::combat_active(v.state) {
        return Err(rule("Карту текущей сцены нельзя заменить во время боя", "MAP_IMPORT_DURING_COMBAT"));
    }
    if !js::truthy(v.command.get("slab")) {
        return Err(rule("Вставьте строку слэба TaleSpire", "SLAB_EMPTY"));
    }
    set_field(&mut v.command, "location_id", location_id);
    Ok(())
}

/// Блок 45 (6885–6900): перестройка карты.
pub fn check_rebuild_location_map(v: &mut Validation<'_>) -> Step {
    if command_type(v) != "RebuildLocationMap" {
        return Ok(());
    }
    if !v.context.is_true("mapImportAuthorized") {
        return Err(rule("Перестраивать карту может только ведущий кампании", "MAP_IMPORT_FORBIDDEN"));
    }
    if scene_location_id(v.state).is_empty() || !js::truthy(v.state.get("scene").and_then(|scene| scene.get("map"))) {
        return Err(rule("У текущей сцены нет карты, которую можно перестроить", "MAP_REBUILD_NO_SCENE"));
    }
    if sk_core::game::combat_active(v.state) {
        return Err(rule("Карту текущей сцены нельзя перестроить во время боя", "MAP_REBUILD_DURING_COMBAT"));
    }
    let interaction = v.state.get("agentInteraction");
    if js::truthy(interaction) {
        let status = match interaction.and_then(|interaction| interaction.get("status")).filter(|status| !status.is_null()) {
            Some(status) => js::s(Some(status)),
            None => "open".to_string(),
        };
        if ["open", "pending", "voting"].contains(&status.as_str()) {
            return Err(rule("Сначала завершите решение отряда: голосование идёт по этой карте", "MAP_REBUILD_DECISION_OPEN"));
        }
    }
    Ok(())
}

/// Общая проверка до предложения маршрута и при исполнении перехода.
pub fn assert_scene_change_available(state: &Value) -> Result<(), sk_core::RuleError> {
    assert_world_walk_available(state)?;
    if state["mechanics"]["city_justice"].as_object().is_some_and(|records|
        records.keys().any(|id| crate::core::same_campaign_party(state,id) && crate::resolve::city_justice::held_at(state,id).is_some())) {
        return Err(rule("Сначала завершите слушание или дождитесь освобождения участника отряда", "CITY_JUSTICE_PENDING"));
    }
    // На улице герой идёт сам. Смена места перемещает весь отряд, поэтому
    // предложение маршрута и его исполнение ждут каждого участника аудиенции.
    if state["ares_departure_required"] == true && state["players"].as_array().into_iter().flatten().any(|player| {
        let id = js::s(player.get("id"));
        crate::core::same_campaign_party(state, &id) && sk_core::game::is_living_actor(player)
            && player["characterSetupRequired"] != true
            && sk_story::campaign_dialogues::awaits_departure(state, &id)
    }) {
        return Err(rule("Перед общим путешествием каждому герою нужно завершить аудиенцию у Ареса и выбрать «Отправиться».", "WORLD_DEPARTURE_REQUIRED"));
    }
    Ok(())
}

/// Условия, общие для прогулки отдельного героя и перехода всей партии.
pub fn assert_world_walk_available(state: &Value) -> Result<(), sk_core::RuleError> {
    if crate::resolve::crown_trial::held(state) {
        return Err(rule("Под стражей нельзя отправиться в путь", "CROWN_CUSTODY"));
    }
    if sk_core::game::combat_active(state) {
        return Err(rule("Нельзя сменить сцену до завершения активного боя", "SCENE_ADVANCE_DURING_COMBAT"));
    }
    if crate::scene::astohan::on_landing(state) {
        return Err(rule("Перед путешествием вернитесь к выходу через главный зал", "LEVEL_RETURN_REQUIRED"));
    }
    if sk_society::law_and_order::guard_encounter_is_here(state, None) {
        return Err(rule("Стража стоит перед отрядом: пока ей не ответили, отряд никуда не уходит", "GUARD_ENCOUNTER_BLOCKS_SCENE"));
    }
    Ok(())
}

/// Блок 46 (6901–6921): смена сцены.
pub fn check_advance_scene(v: &mut Validation<'_>) -> Step {
    if command_type(v) == crate::scene::astohan::DECISION {
        let decision = &v.state["agentInteraction"];
        if !v.context.is_director() || decision["levelTransition"]["schemaVersion"] != 1
            || decision["status"] != "resolved" || !decision["id"].is_string() || decision["id"] != v.command["interaction_id"] {
            return Err(rule("Нужно подтверждённое решение отряда о переходе", "PARTY_DECISION_REQUIRED"));
        }
        v.command["house_rule_id"] = Value::String(crate::scene::astohan::RULE.into());
        return Ok(());
    }
    if command_type(v) != "AdvanceScene" {
        return Ok(());
    }
    if !v.context.is_admin() && !v.context.is_director() {
        return Err(rule("Переход между сценами доступен только системному контуру кампании", "SCENE_ADVANCE_FORBIDDEN"));
    }
    assert_scene_change_available(v.state)?;
    if v.state["agentInteraction"]["levelTransition"].is_object() {
        return Err(rule("Сначала завершите голосование о переходе", "PARTY_DECISION_CONFLICT"));
    }
    // `normalizeCommand` JS (4671–4673) держит место `scene_args` и
    // `party_decision` даже без значения (`command.x = command.x ?? alias`
    // кладёт `undefined`), а каркас Rust такой ключ удаляет. От места зависит
    // порядок ключей проверенной команды: восстанавливаем его до присваиваний.
    if let Some(map) = v.command.as_object_mut() {
        for key in ["scene_args", "party_decision"] {
            if !map.contains_key(key) {
                map.insert(key.into(), Value::Null);
            }
        }
    }
    let raw_args = v.command.get("scene_args");
    let mut args = normalize_scene_advance_args(raw_args).map_err(Halt::Rule)?;
    // Маршрут передаёт только серверный Режиссёр. Дороги повторно проверяются
    // на свежем состоянии перед построением карты и входом в сцену.
    if let Some(route) = raw_args.and_then(|args| args.get("travel_route")).filter(|_| v.context.is_director()) {
        let destination = args["location_id"].as_str().unwrap_or_default();
        let allowed = route.as_array().is_some_and(|ids| {
            sk_story::campaign_loop_policy::checked_world_route_minutes(v.state, ids, destination).is_some()
        });
        if !allowed {
            return Err(rule("Путь к выбранной точке сейчас закрыт", "PARTY_TRAVEL_UNAVAILABLE"));
        }
        args["travel_route"] = route.clone();
    }
    let args = sk_scenario::campaign_scenario::scenario_scene_args(v.state, &args);
    set_field(&mut v.command, "scene_args", args);
    let commerce = normalize_scene_commerce(v.command.get("scene_commerce")).map_err(Halt::Rule)?;
    set_field(&mut v.command, "scene_commerce", commerce);
    let decision = normalize_party_decision_reference(v.command.get("party_decision"), v.context.is_director()).map_err(Halt::Rule)?;
    set_field(&mut v.command, "party_decision", decision);
    Ok(())
}
