//! Райм. Лёд можно разбить действием без проверки, в том числе у соседа.
//! Видимость карточки не должна сообщать о скрытом существе за стеной.
use crate::geometry::{footprint::actor_footprint_visible, forced::has_clear_actor_trajectory};
use crate::tactical_geometry::actor_point;
use serde_json::{json, Value};
use sk_core::game;

pub(crate) const ACTION: &str = "break-ice";
pub(crate) const CONDITION: &str = "rime-encased";

fn public_actor(target: &Value) -> bool {
    let visibility = ["visibility", "visibility_level", "visibilityLevel"]
        .iter()
        .find_map(|key| target.get(*key).and_then(Value::as_str))
        .unwrap_or("public");
    visibility == "public"
        || (visibility == "party"
            && ["party_id", "party_ids", "partyId", "partyIds"]
                .iter()
                .all(|key| target.get(*key).is_none()))
}

pub(crate) fn reachable(state: &Value, actor: &str, target: &str) -> bool {
    reachable_condition(state, actor, target, CONDITION)
}

pub(crate) fn reachable_condition(state: &Value, actor: &str, target: &str, condition: &str) -> bool {
    if actor == target
        || !game::uses_2014(state)
        || !game::has_condition(state, target, condition)
        || !game::find_actor(state, target)
            .is_some_and(|actor| game::is_living_actor(actor) && public_actor(actor))
        || !crate::targets::distance_between_actors(state, actor, target)
            .is_some_and(|distance| distance <= 5.0)
    {
        return false;
    }
    let from = actor_point(state, actor);
    let to = actor_point(state, target);
    actor_footprint_visible(state, target, to)
        && !game::has_condition(state, target, "hidden")
        && crate::validate::spell::check_sight(state, &json!({"requiresSight":true}), actor, target)
            .is_ok()
        && has_clear_actor_trajectory(state, actor, target, from, to, false)
}

pub(crate) fn available(state: &Value, actor: &Value) -> bool {
    let Some(id) = actor.get("id").and_then(Value::as_str) else {
        return false;
    };
    game::mechanics(state)
        .get("conditions")
        .and_then(Value::as_object)
        .is_some_and(|conditions| conditions.keys().any(|target| reachable(state, id, target)))
}

pub(crate) fn card() -> Value {
    json!({
        "id":ACTION,"name":"Разбить лёд","actionType":"action","category":"common",
        "target":"creature","range":5,"iconId":"break-free","mechanicsSupport":"verified",
        "description":"Действием разбить лёд Райма на существе в пределах 5 футов без проверки.",
        "sourceUrl":"https://www.dnd.su/spells/3818-rimes-binding-ice/",
        "effect":{"kind":"break_free","spell_id":"rime-s-binding-ice"}
    })
}
