//! Блоки Rust без операторов JS: развилки линий сценария (план Асстохана,
//! 5.1 и 5.2). Данные — `sk_scenario::scenario_lines`, записанный исход —
//! `sk_scenario::line_outcomes`.
//!
//! - [`check_scenario_line`] — `ResolveScenarioLine`: действие отряда на
//!   развилке, которое сервер признаёт по состоянию (барьер Древа рвут только у
//!   Сердца леса, только по просьбе Ломара и только пока судьба линии не
//!   решена).

use serde_json::{json, Value};
use sk_core::js;
use sk_scenario::line_outcomes::lomar_outcome;
use sk_scenario::scenario_lines::{lomar_line, LINE_CHOICE_BREAK_BARRIER, LINE_COMMAND_TYPE};

use super::Validation;
use crate::core::{player_actor, same_campaign_party};
use crate::pause::{rule, Step};

fn set_field(command: &mut Value, key: &str, value: Value) {
    if let Some(map) = command.as_object_mut() {
        map.insert(key.into(), value);
    }
}

/// `ResolveScenarioLine`: барьер Древа ради Ломара.
pub fn check_scenario_line(v: &mut Validation<'_>) -> Step {
    if v.command.get("command_type").and_then(Value::as_str) != Some(LINE_COMMAND_TYPE) {
        return Ok(());
    }
    let Some(line) = lomar_line(v.state) else {
        return Err(rule("В этой кампании такой развилки нет", "SCENARIO_LINE_ABSENT"));
    };
    let line_id = js::s(v.command.get("line_id"));
    let choice = js::s(v.command.get("choice"));
    if line_id != "lomar" || choice != LINE_CHOICE_BREAK_BARRIER {
        return Err(rule("Такого шага на развилке нет", "SCENARIO_LINE_CHOICE_UNKNOWN"));
    }
    if lomar_outcome(v.state).is_some() {
        return Err(rule("Судьба Ломара уже решена", "SCENARIO_LINE_RESOLVED"));
    }
    let actor_id = js::string(v.command.get("actor_id"));
    let Some(hero) = player_actor(v.state, v.command.get("actor_id")).filter(|_| same_campaign_party(v.state, &actor_id)) else {
        return Err(rule("Решает только герой отряда", "ACTOR_FORBIDDEN"));
    };
    if !sk_core::game::is_living_actor(hero) {
        return Err(rule("Герой без сознания ничего не рвёт", "ACTOR_DEFEATED"));
    }
    if sk_core::game::combat_active(v.state) {
        return Err(rule("Посреди боя до барьера не дотянуться", "SCENARIO_LINE_IN_COMBAT"));
    }
    let barrier = line.get("barrier");
    let place = barrier.and_then(|barrier| barrier.get("location_id")).and_then(Value::as_str).unwrap_or_default();
    if sk_scenario::campaign_scenario::scenario_location_id(v.state) != place {
        return Err(rule("Связь барьера с лесом рвут только у Сердца леса", "SCENARIO_LINE_WRONG_PLACE"));
    }
    let npc_id = line.get("npc_id").and_then(Value::as_str).unwrap_or_default();
    if sk_scenario::campaign_scenario::scenario_npc_defeated(v.state, npc_id) {
        return Err(rule("Ломара больше нет — просить за него некому", "SCENARIO_LINE_NPC_GONE"));
    }
    let flag = barrier.and_then(|barrier| barrier.get("flag")).and_then(Value::as_str).unwrap_or_default();
    if !sk_story::campaign_dialogues::dialogue_flags(v.state).contains(flag) {
        return Err(rule("Ломар не просил отряд рвать барьер: сначала договоритесь с ним в башне", "SCENARIO_LINE_NOT_ASKED"));
    }
    set_field(&mut v.command, "line_id", json!(line_id));
    set_field(&mut v.command, "choice", json!(choice));
    set_field(&mut v.command, "house_rule_id", json!("skazanie:scenario-line:v1"));
    set_field(&mut v.command, "visibility", json!("party"));
    Ok(())
}
