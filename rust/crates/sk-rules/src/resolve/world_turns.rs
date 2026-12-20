//! Добровольная очерёдность на непрерывной карте Асстохана.
use super::{world_time::TimeAdvanceOptions, Resolve};
use crate::core::event_from;
use crate::geometry::stormberg;
use crate::pause::{rule, Flow, Step};
use crate::scene::placement::scene_advance_party_ids;
use crate::validate::Validation;
use serde_json::{json, Value};
use sk_core::{game, Event};

pub const START: &str = "StartWorldTurns";
pub const END: &str = "EndWorldTurn";
pub const STOP: &str = "StopWorldTurns";
const EVENT: &str = "WorldTurnChanged";
const POLICY: &str = "skazanie:world-turns-v1";
const KEY: &str = "world_turns";

pub(crate) fn validate(v: &mut Validation<'_>) -> Step {
    let kind = v.command["command_type"].as_str().unwrap_or_default();
    let turn = &v.state["mechanics"][KEY];
    let actor = v.command["actor_id"].as_str().unwrap_or_default();
    if matches!(kind, START | END | STOP) {
        if game::combat_active(v.state)
            || (kind == START) == turn.is_object()
            || !scene_advance_party_ids(v.state)
                .iter()
                .any(|id| id == actor)
            || kind == START && !stormberg::can_walk(v.state, actor)
        {
            return Err(rule(
                "Пошаговая прогулка сейчас недоступна.",
                "WORLD_TURNS_UNAVAILABLE",
            ));
        }
        if kind == END && turn["actor_id"] != actor {
            return Err(rule("Сейчас ход другого героя.", "NOT_WORLD_TURN"));
        }
        v.command["house_rule_id"] = json!(POLICY);
        return Ok(());
    }
    if !turn.is_object() || game::combat_active(v.state) {
        return Ok(());
    }
    // Другой игрок может вернуть свободную прогулку, даже если его спутник отключился.
    if actor != turn["actor_id"]
        && game::player_actor(v.state, actor).is_some()
        && !v.context.is_director()
        && !v.context.is_npc_scheduler()
        && !matches!(
            kind,
            "SetReactionPreference"
                | "SetSpellBonusPreference"
                | "ResolveHeroDeath"
                | "SetCharacterChoices"
                | "SetSpellSelections"
                | "LevelUp"
        )
    {
        return Err(rule("Сейчас ход другого героя.", "NOT_WORLD_TURN"));
    }
    if kind == "MoveActor" && v.command.get("world_walk").is_none() {
        return Err(rule(
            "Для пошаговой прогулки выберите путь по миру.",
            "WORLD_WALK_REQUIRED",
        ));
    }
    Ok(())
}

fn speed(state: &Value, id: &str) -> f64 {
    game::player_actor(state, id)
        .map(|hero| crate::speed::effective_speed_feet(state, hero, id).max(0) as f64 * 0.3048)
        .unwrap_or_default()
}

pub(super) fn charge(state: &Value, id: &str, distance: f64, payload: &mut Value) -> Flow {
    let turn = &state["mechanics"][KEY];
    if !turn.is_object() {
        return Ok(());
    }
    if turn["actor_id"] != id {
        return Err(rule("Сейчас ход другого героя.", "NOT_WORLD_TURN"));
    }
    let spent = turn["speed_m"].as_f64().unwrap_or_default()
        - turn["remaining_m"].as_f64().unwrap_or_default();
    let limit = speed(state, id);
    if spent + distance > limit + 1e-9 {
        return Err(rule(
            "На этот путь не хватает движения. Завершите ход.",
            "SPEED_EXCEEDED",
        ));
    }
    payload["world_turn"] =
        json!({"version":1,"speed_m":limit,"remaining_m":(limit-spent-distance).max(0.)});
    Ok(())
}

pub(super) fn change(r: &mut Resolve<'_>) -> Flow {
    let command = r.command.clone();
    let kind = command["command_type"].as_str().unwrap_or_default();
    let id = r.command["actor_id"].as_str().unwrap_or_default();
    let current = &r.state["mechanics"][KEY];
    let mut order = scene_advance_party_ids(&r.state);
    let mut round = 1;
    let mut next = 0;
    let mut wrapped = false;
    if kind == START {
        order.retain(|hero| stormberg::can_walk(&r.state, hero));
        if let Some(index) = order.iter().position(|hero| hero == id) {
            order.rotate_left(index);
        }
    } else if kind == END {
        let party = order;
        order = current["order"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|hero| {
                *hero == id
                    || party.iter().any(|p| p == hero)
                        && game::player_actor(&r.state, hero).is_some_and(game::is_living_actor)
            })
            .map(str::to_owned)
            .collect();
        next = order
            .iter()
            .position(|hero| hero == id)
            .map_or(0, |i| i + 1);
        wrapped = next >= order.len();
        if wrapped {
            next = 0;
        }
        round = current["round"].as_u64().unwrap_or(1) + u64::from(wrapped);
    }
    if wrapped {
        let state = r.state.clone();
        r.append_world_time_from(
            &state,
            &command,
            Some(&json!(6)),
            Some(&json!("second")),
            TimeAdvanceOptions {
                policy_id: Some(POLICY.into()),
                ..Default::default()
            },
        )?;
    }
    let turn = if kind == STOP || order.is_empty() {
        Value::Null
    } else {
        let actor = &order[next];
        let limit = speed(&r.project_events()?, actor);
        json!({"actor_id":actor,"order":order,"round":round,"speed_m":limit,"remaining_m":limit})
    };
    let payload = json!({"schema_version":1,"policy_id":POLICY,"turn":turn});
    let mut event = event_from(&r.command, EVENT, Some(payload), None);
    event["event_schema_version"] = json!(1);
    r.events.push(event);
    Ok(())
}

pub(crate) fn apply(state: &mut Value, event: &Event) {
    let p = &event.payload;
    match event.event_type.as_str() {
        EVENT if p["schema_version"] == 1 && p["policy_id"] == POLICY => {
            if p["turn"].is_object() {
                state["mechanics"][KEY] = p["turn"].clone();
                return;
            }
        }
        "ActorWalkAdjusted" if p["world_walk_version"] == 1 && p["world_turn"]["version"] == 1 => {
            if let Some(turn) = state["mechanics"].get_mut(KEY) {
                if turn["actor_id"].as_str() == event.actor_id.as_deref() {
                    turn["remaining_m"] = p["world_turn"]["remaining_m"].clone();
                    turn["speed_m"] = p["world_turn"]["speed_m"].clone();
                }
            }
            return;
        }
        "CombatStarted" | "SceneAdvanced" | "RestStarted" => {}
        _ => return,
    }
    if let Some(mechanics) = state["mechanics"].as_object_mut() {
        mechanics.shift_remove(KEY);
    }
}
