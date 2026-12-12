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
        if !game::has_condition(scene.state, &id, "light") {
            continue;
        }
        let Some(source) = actor_point(scene.state, &id) else { continue };
        let feet = distance(source, point);
        if feet > 40.0 || (source != point && !scene.cells().is_empty() && trajectory_details_in(scene, source, point).blocked) {
            continue;
        }
        if feet <= 20.0 {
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
    match light_at(&Scene::new(state), point) {
        Light::Bright => true,
        Light::Dim => darkvision_range(state, id) > 0.0,
        Light::None => false,
    }
}

fn is_dark_zone(scene: &Scene<'_>, point: Point) -> bool {
    let Some(map) = scene.map() else { return false };
    let Some(cell) = sk_tactical::tactical_map::cell_at(map, point.x as i64, point.y as i64) else { return false };
    !cell.zone.is_empty() && map.zones.iter().any(|zone| zone.id == cell.zone && zone.light_level == "dark")
}

/// Здесь проверяется только обычная темнота на карте. Магическая тьма,
/// ослепление и туман рассматриваются независимо.
pub fn can_see_in_dark_zone(state: &Value, id: &str, point: Point) -> bool {
    can_see_in_dark_zone_in(&Scene::new(state), id, point)
}

pub(crate) fn can_see_in_dark_zone_in(scene: &Scene<'_>, id: &str, point: Point) -> bool {
    if !game::uses_2014(scene.state) || !is_dark_zone(scene, point) || light_at(scene, point) != Light::None {
        return true;
    }
    let range = darkvision_range(scene.state, id);
    range > 0.0 && actor_point(scene.state, id).is_some_and(|from| distance(from, point) <= range)
}

/// Свет убирает укрытие в тёмном углу для всех наблюдателей, не открывая
/// самой клетки и не снимая укрытия от стены или обстановки.
pub(crate) fn dark_hiding_spot(scene: &Scene<'_>, point: Point) -> bool {
    is_dark_zone(scene, point) && (!game::uses_2014(scene.state) || light_at(scene, point) == Light::None)
}
