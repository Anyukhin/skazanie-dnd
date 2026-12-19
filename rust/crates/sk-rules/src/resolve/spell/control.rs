//! Эффекты контроля PHB 2014, существующие только на поражённых целях.

use serde_json::{json, Value};
use sk_core::{game, js};

use super::super::{api, Resolve};
use crate::checks::saves::saving_throw_succeeded;
use crate::command::rules::rule_ids;
use crate::constants::ACTION_ECONOMY_EVENT_VERSION;
use crate::core::{ability_modifier, command_with, command_with_rules, event_from};
use crate::pause::{pending_execution_for, Flow, Interrupt};
use crate::spells::enervation::{remove_silvery_fortune_event, silvery_fortune_for};

/// Состояние на цели обязательно. Длительные области и заклинания с
/// повторным применением продолжают работать, даже если никто не поражён.
pub(crate) fn requires_target(id: &str) -> bool {
    matches!(id, "compelled-duel" | "cause-fear" | "hold-person" | "hold-monster" | "slow" | "hypnotic-pattern" | "fear" | "tasha-s-hideous-laughter" | "bane" | "bestow-curse" | "confusion" | "dominate-person" | "dominate-beast" | "eyebite" | "compulsion" | "polymorph" | "flesh-to-stone" | "immolation")
}

/// При групповой инициативе сервер открывает одну фазу сразу нескольким
/// участникам. Проклятие проверяется у каждого из них ровно один раз.
pub(crate) fn start_turn(r: &mut Resolve<'_>, state: &mut Value, next: &str) -> Flow {
    let mut group = crate::combat::turn::initiative_group_ids(state);
    if group.is_empty() {
        group.push(next.into());
    }
    for id in group {
        let curse = game::conditions(state, &id).iter().find(|condition| {
            condition["spell_id"] == "bestow-curse" && condition["id"] == "bestow-curse:waste-action"
        });
        let Some(curse) = curse else { continue };
        let Some(actor) = game::find_actor(state, &id).filter(|actor| game::is_living_actor(actor)) else { continue };
        let dc = js::safe_int(curse.get("save_dc"), 10);
        let target = json!(id);
        let command = command_with(&r.command, "actor_id", target.clone());
        let modifier = ability_modifier(actor.get("abilities").and_then(|abilities| abilities.get("wis")));
        let bonus = r.area_save_modifier_for(state, Some(&target))?;
        r.events.extend(bonus.events);
        let silvery = silvery_fortune_for(state, &id).is_some();
        let options = json!({
            "ability": "wis", "modifier": modifier + bonus.modifier, "difficulty": dc,
            "purpose": "spell_start_turn_save:bestow-curse:wis", "advantage": silvery,
            "resistanceEligible": true, "visibility": r.visibility(),
        });
        let mut save = r.roll_saving_throw(state, Some(&target), &options)?;
        let saved = saving_throw_succeeded(Some(&save), dc as f64);
        r.rolls.push(save.clone());
        save["spell_id"] = json!("bestow-curse");
        save["ability"] = json!("wis");
        save["difficulty"] = json!(dc);
        save["saved"] = json!(saved);
        save["trigger"] = json!("turn-start");
        let targets = json!([id]);
        r.events.push(event_from(&command_with_rules(&command, &[rule_ids::SAVING_THROW]), "SpellSavingThrowResolved", Some(save), Some(&targets)));
        if silvery {
            r.events.push(remove_silvery_fortune_event(&command, state, &id, Some("turn-start")));
        }
        // Успех сохраняет действие на этот ход. Само проклятие остаётся.
        if !saved {
            let spent = json!({
                "action_id": "bestow-curse:waste-action", "name": "Проклятие", "action_type": "action",
                "action_economy_version": ACTION_ECONOMY_EVENT_VERSION, "spell_id": "bestow-curse",
            });
            r.events.push(event_from(&command_with_rules(&command, &[rule_ids::TURNS]), "CombatActionUsed", Some(spent), Some(&targets)));
        }
        *state = r.project_events()?;
    }
    Ok(())
}

/// Вложенная атака может остановиться на реакции. В этом случае продолжение
/// повторяет весь EndTurn с его стенограммой, включая к10 и выбор цели.
pub(super) fn execute(r: &mut Resolve<'_>, state: &Value, id: &str, spell: &str, mut input: Value) -> Result<bool, Interrupt> {
    input["actor_id"] = json!(id);
    if input["command_type"] != "EndTurn" {
        input["command_id"] = json!(format!("{}:{spell}:{id}", js::s(r.command.get("command_id"))));
    }
    input["server_authoritative"] = json!(true);
    input["expected_state_version"] = state["state_version"].clone();
    input["visibility"] = r.visibility();
    let context = r.context.with("isAdmin", json!(true)).with("serverAuthoritativeCombat", json!(true))
        .with("compelledMove", json!(spell == "compulsion" && input["command_type"] == "MoveActor"));
    let context = if spell == "eyebite-move" {
        let route = input.as_object_mut().and_then(|v| v.shift_remove("panic_path"));
        context.with("panicRoute", json!({"command_id":input["command_id"],"path":route}))
    } else { context };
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
        Err(Interrupt::Rule(error)) if input["command_type"] != "EndTurn" && matches!(error.code.as_str(),
            "SPEED_IS_ZERO" | "PATH_BLOCKED" | "SPEED_EXCEEDED" | "INVALID_DESTINATION" | "FRIGHTENED_CLOSER"
            | "CONFUSION_RESTRICTS_TURN" | "COMMAND_MOVEMENT_DIRECTION" | "COMMAND_RESTRICTS_TURN" | "ACTION_SPENT" | "ACTOR_INCAPACITATED" | "HASTE_LETHARGY"
            | "MONSTER_ACTION_TARGET_CONDITION" | "MONSTER_ACTION_SPENT" | "NPC_WEAPON_UNAVAILABLE"
        ) => Ok(false),
        Err(error) => Err(error),
    }
}

/// Цель сохраняет возможность действовать перед перемещением. Движение
/// выполняется тем же MoveActor, с расходом скорости, реакциями и препятствиями.
/// Если открылось окно реакции, второй EndTurn уже не сдвинет цель повторно.
pub(crate) fn finish_compelled_move(r: &mut Resolve<'_>) -> Result<bool, Interrupt> {
    let id = js::s(r.command.get("actor_id"));
    let Some(order) = game::conditions(&r.state, &id).iter().find(|condition| {
        condition["id"] == "compulsion-direction" && condition["spell_id"] == "compulsion"
    }).cloned() else { return Ok(false) };
    let Some(direction) = order["spell_option"].as_str().and_then(crate::spells::compulsion::direction_index) else {
        return Ok(false);
    };
    let state = r.state.clone();
    let Some(actor) = game::find_actor(&state, &id).filter(|actor| game::is_living_actor(actor)) else { return Ok(false) };
    let speed = crate::speed::effective_speed_feet(&state, actor, &id);
    let spent = js::safe_int(js::path(game::combat(&state), &["action_economy", &id, "movement_spent"]), 0);
    let budget = speed + crate::speed::movement_bonus_feet(&state, &id, speed) - spent.max(0);
    let Some(destination) = crate::geometry::forced::directed_walk_destination(&state, &id, direction, budget, true) else {
        return Ok(false);
    };
    let movement = json!({ "command_type": "MoveActor", "to": crate::tactical_geometry::point_json(destination) });
    let first = r.events.len();
    if !execute(r, &state, &id, "compulsion", movement)? {
        return Ok(false);
    }
    // Успешная команда ещё не означает перемещение. Например, провал
    // спасброска дуэли оставляет цель на месте и сохраняет сам бросок.
    if !r.events[first..].iter().any(|e| e["event_type"] == "ActorMoved" && e["actor_id"] == id) {
        return Ok(false);
    }
    r.nested_consequences_resolved = true;
    let moved = r.project_events()?;
    if game::conditions(&moved, &id).iter().any(|entry| entry["id"] == "compelled" && entry["effect_id"] == order["effect_id"]) {
        let marker = json!({
            "condition": "compulsion-direction", "spell_id": "compulsion", "spell_option": "moved",
            "duration": "until-own-turn-end", "source_actor": order["source_actor"], "effect_id": order["effect_id"]
        });
        r.events.push(event_from(&command_with_rules(&r.command, &[rule_ids::CONDITIONS]), "ConditionAdded", Some(marker), Some(&json!([id]))));
    }
    if !js::truthy(game::combat(&moved).get("reaction_window")) {
        let after = r.project_events()?;
        let end = r.command.clone();
        execute(r, &after, &id, "compulsion", end)?;
    }
    Ok(true)
}
