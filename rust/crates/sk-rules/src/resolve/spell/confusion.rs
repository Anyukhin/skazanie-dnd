//! «Смятение» PHB 2014. Бросок определяет обычное движение или атаку.
//! Для них остаются общими расход действий, препятствия, урон и реакции.

use serde_json::{json, Value};
use sk_core::{game, js};

use super::super::{api, Resolve};
use crate::combat::weapons::{opportunity_attack_profile, trusted_attack_profile, OpportunityProfile};
use crate::command::rules::rule_ids;
use crate::core::{command_with, command_with_rules, event_from, incapacitating_condition_for};
use crate::pause::{pending_execution_for, Flow, Interrupt};
use crate::tactical_geometry::{actor_point, point_json};

fn draw(r: &mut Resolve<'_>, actor_id: &str, sides: usize, purpose: &str) -> Result<usize, Interrupt> {
    let actor = json!(actor_id);
    let roll = r.roll_dice(json!(format!("1d{sides}")), purpose, actor.clone(), r.visibility())?;
    let result = js::safe_int(roll.get("total"), 1) as usize;
    r.rolls.push(roll.clone());
    let command = command_with_rules(&command_with(&r.command, "actor_id", actor), &[rule_ids::CONDITIONS]);
    r.events.push(event_from(&command, "DieRolled", Some(roll), Some(&json!([actor_id]))));
    Ok(result)
}

/// Случайная цель выбирается из всех находящихся в досягаемости, в том числе
/// из союзников. Величина дистанции берётся из профиля конкретной атаки.
fn melee(r: &mut Resolve<'_>, state: &Value, id: &str) -> Result<Option<Value>, Interrupt> {
    let actor = game::find_actor(state, id);
    let profile = match opportunity_attack_profile(state, actor)? {
        Some(profile) => profile,
        None => OpportunityProfile { profile: trusted_attack_profile(state, actor, None)?, item_id: Value::Null },
    };
    if profile.profile["kind"] != "melee" {
        return Ok(None);
    }
    let reach = js::safe_int(profile.profile.get("range_feet"), 5) as f64;
    let from = actor_point(state, id);
    let mut candidates = Vec::new();
    for target in game::list_actors(state) {
        let candidate = game::actor_id(target);
        if candidate == id || !game::is_living_actor(target) || sk_combat_content::combat_spells::is_untargetable_summon(Some(target)) {
            continue;
        }
        let to = actor_point(state, &candidate);
        if !crate::targets::distance_between_actors(state, id, &candidate).is_some_and(|distance| distance >= 5.0 && distance <= reach)
            || !crate::geometry::forced::has_clear_actor_trajectory(state, id, &candidate, from, to, false)
            || !crate::geometry::footprint::actor_footprint_visible(state, &candidate, to)
            || game::conditions(state, id).iter().any(|entry| entry["id"] == "charmed" && entry["source_actor"] == candidate)
        {
            continue;
        }
        candidates.push(candidate);
    }
    candidates.sort();
    let index = match candidates.len() {
        0 => return Ok(None),
        1 => 0,
        count => draw(r, id, count, "spell:confusion:target")? - 1,
    };
    let target = &candidates[index];
    Ok(Some(json!({ "command_type": "MakeAttack", "target_id": target, "target_ids": [target], "item_id": profile.item_id })))
}

/// Вложенная атака может остановиться на реакции. В этом случае продолжение
/// повторяет весь EndTurn с его стенограммой, включая к10 и выбор цели.
fn execute(r: &mut Resolve<'_>, state: &Value, id: &str, mut input: Value) -> Result<bool, Interrupt> {
    input["actor_id"] = json!(id);
    input["command_id"] = json!(format!("{}:confusion:{id}", js::s(r.command.get("command_id"))));
    input["server_authoritative"] = json!(true);
    input["expected_state_version"] = state["state_version"].clone();
    input["visibility"] = r.visibility();
    let context = r.context.with("isAdmin", json!(true)).with("serverAuthoritativeCombat", json!(true));
    match api::resolve_command_inner(&input, state, &mut r.dice, &context, &mut *r.uuid) {
        Ok(resolved) => {
            r.events.extend(resolved.events);
            r.rolls.extend(resolved.rolls);
            Ok(true)
        }
        Err(Interrupt::Pause(mut pause)) => {
            pause.command = r.command.clone();
            let payload = pause.window_payload_mut();
            payload.insert("pending_command".into(), r.command.clone());
            payload.insert("pending_dice_transcript".into(), Value::Array(r.dice.transcript.clone()));
            payload.insert("pending_execution".into(), pending_execution_for(&r.context));
            Err(Interrupt::Pause(pause))
        }
        // Другое действующее ограничение может лишить цель движения или атаки.
        Err(Interrupt::Rule(error)) if matches!(error.code.as_str(),
            "SPEED_IS_ZERO" | "PATH_BLOCKED" | "SPEED_EXCEEDED" | "INVALID_DESTINATION" | "FRIGHTENED_CLOSER"
            | "COMMAND_MOVEMENT_DIRECTION" | "COMMAND_RESTRICTS_TURN" | "ACTION_SPENT" | "ACTOR_INCAPACITATED"
            | "MONSTER_ACTION_TARGET_CONDITION" | "MONSTER_ACTION_SPENT" | "NPC_WEAPON_UNAVAILABLE"
        ) => Ok(false),
        Err(error) => Err(error),
    }
}

pub(crate) fn resolve_turn(r: &mut Resolve<'_>, id: &str) -> Flow {
    // К этому моменту все остальные события EndTurn уже собраны. Команда
    // движения или атаки обработает собственный урон своим обычным путём.
    r.nested_consequences_since(r.state.clone(), 0)?;
    r.nested_consequences_resolved = true;
    let state = r.project_events()?;
    let Some(actor) = game::find_actor(&state, id).filter(|actor| game::is_living_actor(actor)) else { return Ok(()) };
    let Some(effect) = game::conditions(&state, id).iter().find(|condition| condition["spell_id"] == "confusion" && condition["id"] == "confused") else {
        return Ok(());
    };
    let behavior = draw(r, id, 10, "spell:confusion:behavior")?;
    let mut attacked = false;
    match behavior {
        1 => {
            let direction = draw(r, id, 8, "spell:confusion:direction")?;
            let speed = crate::speed::effective_speed_feet(&state, actor, id);
            if let Some(to) = crate::geometry::forced::random_walk_destination(&state, id, direction, speed) {
                execute(r, &state, id, json!({ "command_type": "MoveActor", "to": point_json(to) }))?;
            }
        }
        7 | 8 if incapacitating_condition_for(&state, id).is_none() => {
            if let Some(attack) = melee(r, &state, id)? {
                attacked = execute(r, &state, id, attack)?;
            }
        }
        9 | 10 => return Ok(()),
        _ => {}
    }
    // «Не действует» не равно недееспособности. Концентрация самой жертвы
    // сохраняется. Если удар уже сбил концентрацию источника, запрета нет.
    if game::conditions(&r.project_events()?, id).iter().any(|entry| entry["id"] == "confused" && entry["effect_id"] == effect["effect_id"]) {
        let payload = json!({
            "condition": "confusion-turn", "spell_id": "confusion", "duration": "until-own-turn-end",
            "source_actor": effect["source_actor"], "effect_id": effect["effect_id"], "spell_option": if attacked { "attack" } else { "idle" }
        });
        let source = command_with_rules(&command_with(&r.command, "actor_id", json!(id)), &[rule_ids::CONDITIONS]);
        r.events.push(event_from(&source, "ConditionAdded", Some(payload), Some(&json!([id]))));
    }
    Ok(())
}
