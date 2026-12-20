//! Дружба на срок заклинания. Знание о чарах возникает только после
//! окончания новых чар PHB/XGE, не меняет постоянную репутацию героя.

use serde_json::{json, Value};
use sk_core::{game, js};

pub(crate) fn applies(id: &str) -> bool {
    matches!(id, "animal-friendship" | "charm-person" | "charm-monster")
}

pub(crate) fn active(entry: &Value) -> bool {
    entry["id"] == "charmed" && entry["charm_version"] == 1
}

pub(crate) fn remember(conditions: &mut Vec<Value>, expired: &Value) {
    if !active(expired) || !matches!(expired["spell_id"].as_str(), Some("charm-person" | "charm-monster")) {
        return;
    }
    let source = &expired["source_actor"];
    if !conditions
        .iter()
        .any(|entry| entry["id"] == "charm-aware" && entry["source_actor"] == *source)
    {
        conditions.push(json!({"id":"charm-aware","duration":"permanent","source_actor":source,"charm_version":1}));
    }
}

pub(crate) fn interaction(state: &Value, command: &Value, actor: &str, skill: &str) -> bool {
    if !game::uses_2014(state) {
        return false;
    }
    let social = command.get("social_check").and_then(|check| check.get("npc_id")).and_then(Value::as_str);
    if social.is_none()
        && !matches!(
            skill,
            "persuasion" | "deception" | "intimidation" | "insight" | "performance" | "animal-handling"
        )
    {
        return false;
    }
    let Some(target) = social.or_else(|| command["target_id"].as_str()) else {
        return false;
    };
    game::conditions(state, target)
        .iter()
        .any(|entry| active(entry) && entry["source_actor"] == actor)
}

pub(crate) fn allied_harm(entry: &Value, state: &Value, event: &Value, target: &str) -> bool {
    if !active(entry) {
        return false;
    }
    let source = js::s(entry.get("source_actor"));
    let actor = js::s(
        event["payload"]
            .get("source_actor_id")
            .filter(|value| js::truthy(Some(value)))
            .or_else(|| event.get("actor_id")),
    );
    if actor.is_empty() || game::is_enemy_actor(state, &actor) != game::is_enemy_actor(state, &source) {
        return false;
    }
    match event["event_type"].as_str() {
        Some("NpcHarmed") => {
            event["payload"]["npc_id"] == target
                && (js::safe_int(event["payload"].get("applied_amount"), 0) > 0 || js::safe_int(event["payload"].get("temporary_hp_absorbed"), 0) > 0)
        }
        Some("ConditionAdded") => {
            event["target_ids"].as_array().is_some_and(|ids| ids.iter().any(|id| id == target))
                && matches!(
                    event["payload"]["condition"].as_str(),
                    Some(
                        "blinded"
                            | "deafened"
                            | "frightened"
                            | "grappled"
                            | "incapacitated"
                            | "paralyzed"
                            | "petrified"
                            | "poisoned"
                            | "prone"
                            | "restrained"
                            | "stunned"
                            | "unconscious"
                            | "slowed"
                            | "bane-d4"
                            | "compelled"
                    )
                )
        }
        _ => false,
    }
}
