//! PHB 2014, «Охраняющая связь». На цели хранится один эффект с владельцем.
//! Повторное наложение разрывает прежние связи обоих участников.
use crate::command::rules::rule_ids;
use crate::core::{command_with_rules, event_from};
use crate::tactical_geometry::actor_point;
use serde_json::{json, Value};
use sk_core::{game, js};

pub(crate) const SPELL: &str = "warding-bond";
pub(crate) const ACTION: &str = "dismiss-warding-bond";

pub(crate) fn wearing(state: &Value, actor: Option<&Value>) -> bool {
    super::components::spell_inventory_for(state, actor)
        .iter()
        .any(|item| {
            item["catalog_id"] == "srd_5_2_1:material-platinum-ring-50gp"
                && item["equipped"] == true
                && js::safe_int(item.get("quantity"), 1) > 0
        })
}

fn bond(c: &Value) -> bool {
    c["id"] == SPELL
        && c["spell_id"] == SPELL
        && c["timing_version"] == 2
        && c["effect_id"]
            .as_str()
            .is_some_and(|s| s.starts_with("warding-bond:"))
}

fn links(state: &Value) -> impl Iterator<Item = (&str, &Value)> {
    game::mechanics(state)
        .get("conditions")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter_map(|(id, conditions)| {
            Some((
                id.as_str(),
                conditions.as_array()?.iter().find(|c| bond(c))?,
            ))
        })
}

fn valid(state: &Value, target: &str, c: &Value) -> bool {
    let Some(owner) = c["source_actor"].as_str() else {
        return false;
    };
    let actor = game::find_actor(state, owner);
    owner != target
        && actor.is_some_and(|a| game::actor_hp(a) > 0)
        && js::number(c.get("expires_at_seconds")) > crate::world_clock::world_time_seconds(state)
        && wearing(state, actor)
        && wearing(state, game::find_actor(state, target))
        && crate::geometry::footprint::distance_between_actor_positions(
            state,
            owner,
            actor_point(state, owner),
            target,
            actor_point(state, target),
        )
        .is_some_and(|feet| feet <= 60.)
}

pub(crate) fn owner<'a>(state: &'a Value, target: &str) -> Option<&'a str> {
    let c = game::conditions(state, target).iter().find(|c| bond(c))?;
    (game::uses_2014(state) && valid(state, target, c))
        .then(|| c["source_actor"].as_str())
        .flatten()
}

pub(crate) fn active(state: &Value, id: Option<&Value>) -> bool {
    let Some(id) = id.and_then(Value::as_str) else {
        return false;
    };
    game::uses_2014(state)
        && links(state).any(|(target, c)| c["source_actor"] == id && valid(state, target, c))
}

pub(crate) fn card() -> Value {
    json!({
        "id": ACTION, "name": "Прекратить охраняющую связь",
        "description": "Действием прекратить защиту союзника и передачу урона.",
        "category": "class", "iconId": SPELL, "actionType": "action", "target": "self",
        "range": 0, "exploration": "allowed", "mechanicsSupport": "partial",
        "effect": {"kind": ACTION, "spell_id": SPELL}
    })
}

pub(crate) fn action_for(
    state: &Value,
    caster: Option<&Value>,
    requested: Option<&Value>,
) -> Option<Value> {
    (requested?.as_str()? == ACTION && active(state, caster)).then(card)
}

pub(crate) fn removals(
    state: &Value,
    command: &Value,
    reason: &str,
    participants: &[&str],
) -> Vec<Value> {
    links(state)
        .filter(|(id, condition)| match reason {
            "recast" => {
                participants.contains(id)
                    || participants
                        .contains(&condition["source_actor"].as_str().unwrap_or_default())
            }
            "dismissed" => condition["source_actor"] == command["actor_id"],
            _ => !valid(state, id, condition),
        })
        .map(|(id, condition)| {
            let payload = json!({
                "condition": SPELL, "spell_id": SPELL,
                "effect_id": condition["effect_id"], "trigger": reason
            });
            event_from(
                &command_with_rules(command, &[rule_ids::CONDITIONS]),
                "ConditionRemoved",
                Some(payload),
                Some(&json!([id])),
            )
        })
        .collect()
}

pub(crate) fn present(state: &Value) -> bool {
    game::uses_2014(state) && links(state).next().is_some()
}
