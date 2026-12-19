//! Геометрия и движение (`rules-engine.mjs` и `server/rules/tactical-geometry.mjs`).
//! Задача Р1.

pub mod footprint;
pub mod forced;
pub mod movement;
pub mod stormberg;
pub mod terrain;
pub mod walk;

/// Клетка должна быть и исследована в проекции, и видна герою сейчас.
pub fn sees_tactical_ping(state: &serde_json::Value, actor: &str, at: sk_geometry::Point) -> bool {
    use crate::{spells::{field, illumination}, tactical_geometry::actor_point};
    let Some(from) = actor_point(state, actor) else { return false };
    !field::blind(state, actor)
        && illumination::can_see_in_dark_zone(state, actor, at)
        && !field::obscured_to(state, actor, at)
        && forced::has_clear_actor_trajectory(state, actor, "", Some(from), Some(at), false)
}
