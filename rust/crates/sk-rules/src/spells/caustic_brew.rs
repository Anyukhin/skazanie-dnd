//! Кислоту можно убрать действием с себя или с другого существа.
//! Эффекты на остальных целях остаются связаны с той же концентрацией.
use serde_json::{json, Value};
use sk_core::game;

pub(crate) const ACTIONS: [&str; 2] = ["clean-acid-self", "clean-acid-other"];
pub(crate) const CONDITION: &str = "acid-covered";
pub(crate) const SPELL: &str = "tasha-s-caustic-brew";

fn covered(state: &Value, id: &str) -> bool {
    game::mechanics(state)["conditions"].get(id).and_then(Value::as_array)
        .is_some_and(|conditions| conditions.iter().any(|c| c["id"] == CONDITION && c["spell_id"] == SPELL))
}

pub(crate) fn valid(state: &Value, actor: &str, id: &str, target: &str) -> bool {
    if !game::uses_2014(state) {
        return false;
    }
    if id == ACTIONS[0] {
        covered(state, actor)
    } else {
        id == ACTIONS[1] && covered(state, target)
            && super::binding_ice::reachable_condition(state, actor, target, CONDITION)
    }
}

pub(crate) fn available(state: &Value, actor: &Value) -> [bool; 2] {
    let Some(id) = actor.get("id").and_then(Value::as_str) else { return [false; 2] };
    if !game::uses_2014(state) { return [false; 2] }
    let other = game::mechanics(state).get("conditions").and_then(Value::as_object)
        .is_some_and(|all| all.keys().any(|target| valid(state, id, ACTIONS[1], target)));
    [covered(state, id), other]
}

pub(crate) fn card(id: &str) -> Value {
    let own = id == ACTIONS[0];
    json!({
        "id":id, "name":if own { "Стереть кислоту с себя" } else { "Стереть кислоту с существа" },
        "category":"common","actionType":"action","target":if own { "self" } else { "creature" },
        "range":if own { 0 } else { 5 }, "iconId":SPELL, "mechanicsSupport":"verified",
        "description":"Действием смыть или стереть едкое варево Таши без проверки.",
        "sourceUrl":"https://dnd.su/spells/3047-tashas-caustic-brew/",
        "effect":{"kind":"cleanse","spell_id":SPELL}
    })
}
