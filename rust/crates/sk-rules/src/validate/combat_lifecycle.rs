//! Блоки `validateCommand`: Вход в бой: нападение на NPC, встреча, старт и конец боя. Задача Р11.
//!
//! JS: `server/rules-engine.mjs`, 6922–6924, 6925–6943, 7066–7068, 7069–7079. Порядок блоков задаёт
//! `validate/mod.rs` (Р0); здесь — только тела.

use serde_json::Value;
use sk_core::game;
use sk_core::indexmap::IndexSet;
use sk_core::js;
use sk_scenario::protected_npcs::{ares_unavailable, requires_hostility_decision, HOSTILITY_DECISION_COMMAND, HOSTILITY_RULE_ID};

use super::Validation;
use crate::combat::encounter::{assemble_encounter_for_command, validate_attack_npc_command};
use crate::command::types::ENCOUNTER_LIFECYCLE_COMMAND_TYPES;
use crate::npc_item_events::party_member_ids;
use crate::pause::{rule, Step};
use crate::targets::is_unstable_dying_hero;

fn command_type(v: &Validation<'_>) -> String {
    js::s(v.command.get("command_type"))
}

fn array_of(value: Option<&Value>) -> &[Value] {
    value.and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

/// Блок 47 (6922–6924): нападение на NPC.
pub fn check_attack_npc(v: &mut Validation<'_>) -> Step {
    if command_type(v) == HOSTILITY_DECISION_COMMAND {
        if !v.context.is_director() {
            return Err(rule("Решение исполняет только сервер", "PARTY_DECISION_FORBIDDEN"));
        }
        let decision = &v.state["agentInteraction"];
        if !decision["scenarioHostility"].is_object() || decision["status"] != "resolved" || decision["id"].as_str().is_none() || decision["id"] != v.command["interaction_id"] {
            return Err(rule("Нет завершённого решения о нападении", "PARTY_DECISION_REQUIRED"));
        }
        v.command["house_rule_id"] = Value::String(HOSTILITY_RULE_ID.into());
        return Ok(());
    }
    if command_type(v) != "AttackNpc" {
        return Ok(());
    }
    validate_attack_npc_command(&mut v.command, v.state)?;
    let npc_id = js::s(v.command.get("npc_id"));
    if requires_hostility_decision(v.state, &npc_id) {
        if ares_unavailable(v.state) {
            return Err(rule("Арес недоступен для боя", "AUTHORED_NPC_NOT_PRESENT"));
        }
        let decision = &v.state["agentInteraction"];
        if v.context.is_true("scenarioHostilityResolution") {
            if !sk_memory::party_decision::scenario_hostility_approved(decision)
                || !decision["scenarioHostility"]["action"].is_null()
                || decision["scenarioHostility"]["actorId"] != v.command["actor_id"]
                || decision["scenarioHostility"]["npcId"] != npc_id
            {
                return Err(rule("Нет согласия отряда на это нападение", "SCENARIO_HOSTILITY_CONFIRMATION_REQUIRED"));
            }
        } else if !decision.is_null() {
            return Err(rule("Сначала завершите текущее решение отряда", "PARTY_DECISION_CONFLICT"));
        }
        v.command["house_rule_id"] = Value::String(HOSTILITY_RULE_ID.into());
    }
    // Решение владельца Р11: с мирным сюжетным лицом не дерутся — ни кнопкой
    // нападения, ни ударом-открытием, ни заклинанием вне боя (все они идут
    // сюда). Остальные отказы прежнего правила — раньше этого.
    refuse_protected_npc(v.state, &npc_id)
}

/// Отказ правил для боя с мирным сюжетным лицом (Р11).
fn refuse_protected_npc(state: &Value, npc_id: &str) -> Step {
    if !sk_scenario::protected_npcs::scenario_npc_protected(state, npc_id) {
        return Ok(());
    }
    let name = array_of(state.get("social").and_then(|social| social.get("npcs")))
        .iter()
        .find(|npc| js::s(npc.get("id")) == npc_id.trim())
        .map(|npc| js::s(npc.get("name")))
        .unwrap_or_default();
    Err(rule(&sk_scenario::protected_npcs::protected_npc_refusal(&name), sk_scenario::protected_npcs::PROTECTED_NPC_CODE))
}

/// Блок 48 (6925–6943): сборка встречи.
pub fn check_encounter_lifecycle(v: &mut Validation<'_>) -> Step {
    let kind = command_type(v);
    if !ENCOUNTER_LIFECYCLE_COMMAND_TYPES.contains(&kind.as_str()) {
        return Ok(());
    }
    if sk_director::campaign_lifecycle::treaty_ends_adventure(v.state) {
        return Err(rule("Договор с главным противником уже завершил сценарий", "SCENARIO_TREATY_CONCLUDED"));
    }
    // `context?.allowPlayerNpcEncounter === true && command.npc_id && command.command_type === 'CreateEncounter'`.
    let player_npc_encounter = v.context.is_true("allowPlayerNpcEncounter") && js::truthy(v.command.get("npc_id")) && kind == "CreateEncounter";
    if !v.context.is_admin() && !v.context.is_director() && !player_npc_encounter {
        return Err(rule("Создать столкновение может только системный контур кампании", "ENCOUNTER_MANAGEMENT_FORBIDDEN"));
    }
    if game::combat_active(v.state) {
        return Err(rule("Нельзя создать новое столкновение во время активного боя", "ENCOUNTER_DURING_COMBAT"));
    }
    // Встреча с мирным сюжетным лицом (Р11) не собирается ни для ведущего, ни
    // для Режиссёра: бой с ним сценарий не открывает.
    let authored_npc_id = js::s(crate::core::coalesce(&[v.command.get("npc_id"), v.command.get("authored_npc_id")]));
    if requires_hostility_decision(v.state, &authored_npc_id)
        && !(player_npc_encounter && v.context.is_true("scenarioHostilityResolution") && sk_memory::party_decision::scenario_hostility_approved(&v.state["agentInteraction"]))
    {
        return Err(rule("Для боя с Аресом нужно единогласное решение отряда", "SCENARIO_HOSTILITY_CONFIRMATION_REQUIRED"));
    }
    refuse_protected_npc(v.state, &authored_npc_id)?;
    let status = js::s(game::mechanics(v.state).get("encounter").and_then(|encounter| encounter.get("status")));
    if array_of(v.state.get("enemies")).iter().any(game::is_living_actor) || matches!(status.as_str(), "staged" | "active") {
        return Err(rule("В текущей сцене уже есть незавершённое столкновение", "ENCOUNTER_ALREADY_PRESENT"));
    }
    let encounter = assemble_encounter_for_command(v.state, &v.command)?;
    if let Some(map) = v.command.as_object_mut() {
        map.insert("encounter".into(), encounter);
    }
    Ok(())
}

/// Блок 59 (7066–7068): бой ещё не начат.
pub fn check_start_combat(v: &mut Validation<'_>) -> Step {
    if command_type(v) == "StartCombat" && game::combat_active(v.state) {
        return Err(rule("Бой уже начат", "COMBAT_ALREADY_ACTIVE"));
    }
    if command_type(v) == "StartCombat" && !game::combat_active(v.state) && sk_director::campaign_lifecycle::treaty_ends_adventure(v.state) {
        return Err(rule("Договор с главным противником уже завершил сценарий", "SCENARIO_TREATY_CONCLUDED"));
    }
    Ok(())
}

/// Блок 60 (7069–7079): конец боя — не посреди спасбросков от смерти героя
/// из очереди.
pub fn check_end_combat(v: &mut Validation<'_>) -> Step {
    if command_type(v) != "EndCombat" {
        return Ok(());
    }
    let members = party_member_ids(v.state);
    let combat = game::combat(v.state);
    let queued: IndexSet<String> = array_of(combat.get("initiative")).iter().map(|entry| js::s(entry.get("actor_id"))).collect();
    let active = game::combat_active(v.state);
    let pending = array_of(v.state.get("players")).iter().any(|hero| {
        let id = game::actor_id(hero);
        members.contains(&id) && (!active || queued.contains(&id)) && is_unstable_dying_hero(v.state, &id)
    });
    if pending {
        return Err(rule("Нельзя завершить бой, пока герой делает спасброски от смерти", "DEATH_SAVES_PENDING"));
    }
    Ok(())
}
