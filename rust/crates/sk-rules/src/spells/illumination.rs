//! Освещение D&D 2014. Только проверка света в известной точке.
//! Видимость клетки, дальность и преграды по-прежнему проверяет действие.

use serde_json::{json, Value};
use sk_core::{game, js};
use sk_geometry::Point;

use crate::areas::shape::position_in_effect_in;
use crate::tactical_geometry::{actor_point, trajectory_details_in, Scene};

#[derive(Clone, Copy, PartialEq, Eq)]
enum Light {
    None,
    Dim,
    Bright,
}

fn darkvision_range(state: &Value, id: &str) -> f64 {
    let Some(actor) = game::find_actor(state, id) else { return 0.0 };
    let innate = js::safe_int(actor["speciesBenefits"]["mechanics"].get("darkvision_feet"), 0)
        .max(js::safe_int(actor["senses"].get("darkvision_ft"), 0));
    let spell = if game::has_condition(state, id, "darkvision") { 60 } else { 0 };
    let invocation = if crate::checks::saves::sees_in_magical_darkness(Some(actor)) { 120 } else { 0 };
    innate.max(spell).max(invocation) as f64
}

fn distance(a: Point, b: Point) -> f64 {
    (a.x - b.x).abs().max((a.y - b.y).abs()) * 5.0
}

fn light_at(scene: &Scene<'_>, point: Point) -> Light {
    let mut level = Light::None;
    for effect in game::mechanics(scene.state).get("active_effects").and_then(Value::as_array).into_iter().flatten() {
        match effect["spell_id"].as_str() {
            Some("dawn") if effect["area_lifecycle_version"] == 1 && position_in_effect_in(scene, Some(point), effect, None) => return Light::Bright,
            Some("moonbeam") if effect["area_lifecycle_version"] == 1 && position_in_effect_in(scene, Some(point), effect, None) => level = Light::Dim,
            Some("flaming-sphere") if effect["area_lifecycle_version"] == 1 => {
                let mut light = effect.clone();
                light["radius_feet"] = json!(20);
                if position_in_effect_in(scene, Some(point), &light, None) { return Light::Bright; }
                light["radius_feet"] = json!(40);
                if position_in_effect_in(scene, Some(point), &light, None) { level = Light::Dim; }
            }
            Some("daylight") => {
                if position_in_effect_in(scene, Some(point), effect, None) {
                    return Light::Bright;
                }
                let mut dim = effect.clone();
                dim["radius_feet"] = json!(120);
                if position_in_effect_in(scene, Some(point), &dim, None) {
                    level = Light::Dim;
                }
            }
            Some("dancing-lights") if position_in_effect_in(scene, Some(point), effect, None) => level = Light::Dim,
            _ => {}
        }
    }
    for bearer in game::list_actors(scene.state) {
        let id = game::actor_id(bearer);
        if game::uses_2014(scene.state) && crate::spells::strikes::blade_held(scene.state, &id) {
            if let Some(source) = actor_point(scene.state, &id) {
                let feet = distance(source, point);
                if feet <= 20.0 && (source == point || scene.cells().is_empty() || !trajectory_details_in(scene, source, point).blocked) {
                    if feet <= 10.0 { return Light::Bright; }
                    level = Light::Dim;
                }
            }
        }
        if game::uses_2014(scene.state) && game::has_condition(scene.state, &id, "faerie-fire") {
            if let Some(source) = actor_point(scene.state, &id) {
                if distance(source, point) <= 10.0 && (source == point || scene.cells().is_empty() || !trajectory_details_in(scene, source, point).blocked) {
                    level = Light::Dim;
                }
            }
        }
        if game::uses_2014(scene.state) && game::has_condition(scene.state, &id, "branded") {
            if let Some(source) = actor_point(scene.state, &id) {
                if distance(source, point) <= 5.0 && (source == point || scene.cells().is_empty() || !trajectory_details_in(scene, source, point).blocked) {
                    level = Light::Dim;
                }
            }
        }
        let bright = if game::uses_2014(scene.state) && game::has_condition(scene.state, &id, "spell-effect:sunbeam") {
            30.0
        } else if game::has_condition(scene.state, &id, "light") {
            20.0
        } else if game::uses_2014(scene.state) && (game::has_condition(scene.state, &id, "fire-shield-warm")
            || game::has_condition(scene.state, &id, "fire-shield-chill") || game::has_condition(scene.state, &id, "produce-flame")) {
            10.0
        } else {
            continue;
        };
        let Some(source) = actor_point(scene.state, &id) else { continue };
        let feet = distance(source, point);
        if feet > bright * 2.0 || (source != point && !scene.cells().is_empty() && trajectory_details_in(scene, source, point).blocked) {
            continue;
        }
        if feet <= bright {
            return Light::Bright;
        }
        level = Light::Dim;
    }
    level
}

/// Ночная помеха к Восприятию исчезает при ярком свете. Тусклый свет
/// становится ярким только для наблюдателя с тёмным зрением.
pub fn removes_night_penalty(state: &Value, id: &str) -> bool {
    let Some(point) = actor_point(state, id) else { return false };
    let scene = Scene::new(state);
    let light = if game::uses_2014(state) { effective_light(&scene, point, Light::None) } else { light_at(&scene, point) };
    match light {
        Light::Bright => true,
        Light::Dim => darkvision_range(state, id) > 0.0,
        Light::None => false,
    }
}

fn ambient(scene: &Scene<'_>, point: Point) -> Option<Light> {
    let map = scene.map()?;
    let cell = sk_tactical::tactical_map::cell_at(map, point.x as i64, point.y as i64)?;
    match map.zones.iter().find(|zone| !cell.zone.is_empty() && zone.id == cell.zone)?.light_level.as_str() {
        "dark" => Some(Light::None),
        "dim" => Some(Light::Dim),
        "bright" => Some(Light::Bright),
        _ => None,
    }
}

// Облачение тени снижает яркость на одну ступень после сложения источников.
// Несколько одинаковых аур не складываются.
fn effective_light(scene: &Scene<'_>, point: Point, fallback: Light) -> Light {
    if game::mechanics(scene.state)["active_effects"].as_array().is_some_and(|areas| areas.iter().any(|area|
        area["spell_id"] == "hunger-of-hadar" && position_in_effect_in(scene, Some(point), area, None))) {
        return Light::None;
    }
    let base = ambient(scene, point).unwrap_or(fallback);
    let shadow = game::mechanics(scene.state)["conditions"].as_object().is_some_and(|conditions|
        conditions.iter().any(|(id, list)| list.as_array().is_some_and(|entries|
            entries.iter().any(|entry| entry["id"] == "shadow-of-moil" || entry == "shadow-of-moil"))
            && actor_point(scene.state, id).is_some_and(|source| distance(source, point) <= 10.0
                && (source == point || scene.cells().is_empty() || !trajectory_details_in(scene, source, point).blocked))));
    if base == Light::Bright {
        return if shadow { Light::Dim } else { Light::Bright };
    }
    let light = match (base, light_at(scene, point)) {
        (_, Light::Bright) => Light::Bright,
        (Light::Dim, _) | (_, Light::Dim) => Light::Dim,
        _ => Light::None,
    };
    match (shadow, light) {
        (true, Light::Bright) => Light::Dim,
        (true, _) => Light::None,
        _ => light,
    }
}

/// Здесь проверяется только обычная темнота на карте. Магическая тьма,
/// ослепление и туман рассматриваются независимо.
pub fn can_see_in_dark_zone(state: &Value, id: &str, point: Point) -> bool {
    can_see_in_dark_zone_in(&Scene::new(state), id, point)
}

/// Сумрак и тьма, в которой помогает тёмное зрение, мешают пассивному поиску.
pub(crate) fn dim_for_perception(scene: &Scene<'_>, point: Point) -> bool {
    effective_light(scene, point, Light::Bright) != Light::Bright
}

pub(crate) fn can_see_in_dark_zone_in(scene: &Scene<'_>, id: &str, point: Point) -> bool {
    if !game::uses_2014(scene.state) || effective_light(scene, point, Light::Bright) != Light::None {
        return true;
    }
    let range = darkvision_range(scene.state, id);
    range > 0.0 && actor_point(scene.state, id).is_some_and(|from| distance(from, point) <= range)
}

/// Свет убирает укрытие в тёмном углу для всех наблюдателей, не открывая
/// самой клетки и не снимая укрытия от стены или обстановки.
pub(crate) fn dark_hiding_spot(scene: &Scene<'_>, point: Point) -> bool {
    if game::uses_2014(scene.state) {
        effective_light(scene, point, Light::Bright) == Light::None
    } else {
        ambient(scene, point) == Some(Light::None)
    }
}
