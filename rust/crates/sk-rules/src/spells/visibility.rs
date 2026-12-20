//! Зрение одного наблюдателя в редакции 2014. Отдельно проверяются права,
//! исследованность карты и преграды на траектории действия.
use super::{field, illumination, senses};
use crate::tactical_geometry::{actor_footprint_cells_at, actor_point, Scene};
use serde_json::Value;
use sk_core::game;

pub fn invisible_to(state: &Value, viewer: &str, target: &str) -> bool {
    viewer != target
        && game::has_condition(state, target, "invisible")
        && !senses::sees_invisible(state, viewer)
        && !(game::uses_2014(state) && game::has_condition(state, target, "faerie-fire"))
}

pub(crate) fn unlit(state: &Value, viewer: &str, target: &str) -> bool {
    if !game::uses_2014(state) || viewer == target {
        return false;
    }
    // Без тёмных и тусклых зон разбор всех слоёв карты для каждой пары
    // участников не нужен. Магические завесы проверяются в field отдельно.
    if !state["scene"]["map"]["zones"]
        .as_array()
        .is_some_and(|zones| {
            zones
                .iter()
                .any(|zone| matches!(zone["lightLevel"].as_str(), Some("dark" | "dim")))
        })
    {
        return false;
    }
    let Some(point) = actor_point(state, target) else {
        return false;
    };
    let scene = Scene::new(state);
    !illumination::can_see_in_dark_zone_in(&scene, viewer, point)
        && actor_footprint_cells_at(state, target, Some(point))
            .iter()
            .all(|&p| p == point || !illumination::can_see_in_dark_zone_in(&scene, viewer, p))
}

pub fn unseen(state: &Value, viewer: &str, target: &str) -> bool {
    viewer != target
        && (field::blind(state, viewer)
            || invisible_to(state, viewer, target)
            || game::has_condition(state, target, "shadow-of-moil")
            || field::obscured_between(state, viewer, target)
            || unlit(state, viewer, target))
}

pub(crate) fn outlines(state: &Value, viewer: &str, target: &str) -> bool {
    game::has_condition(state, target, "faerie-fire")
        && (!game::uses_2014(state) || !unseen(state, viewer, target))
}

/// Шёпот исходит из объёма сферы. В проекцию не передаём центр,
/// список слушателей, имя заклинателя или число источников.
pub fn hears_whispers(state: &Value, viewer: &str) -> bool {
    if !game::uses_2014(state) {
        return false;
    }
    let Some(listener) = game::player_actor(state, viewer) else {
        return false;
    };
    game::mechanics(state)["active_effects"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|area| area["spell_id"] == "hunger-of-hadar")
        .any(|area| {
            let scene = Scene::new(state);
            let origins = crate::areas::shape::area_cells_of_in(&scene, area);
            super::hearing::hears(&scene, &origins, listener, 30.0)
        })
}

/// Звук сохраняет возможность атаковать известное место. Он не раскрывает
/// скрытую фигуру и не заменяет проверку зрения у заклинания.
pub fn audible(state: &Value, viewer: &str, target: &str) -> bool {
    !game::has_condition(state, target, "hidden")
        && game::find_actor(state, viewer)
            .is_some_and(|listener| super::hearing::hears_speech(state, target, listener))
}
