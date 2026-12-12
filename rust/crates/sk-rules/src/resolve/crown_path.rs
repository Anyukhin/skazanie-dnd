//! Открытый конфликт при дворе и путь к расследованию без поручения Ареса.
//! На предложение отряд отвечает до инициативы. Вложенная команда боя
//! проверяет действующих лиц заново, когда все голоса уже в журнале.

use serde_json::{json, Value};
use sk_core::js;
use sk_scenario::protected_npcs::requires_hostility_decision;

use super::Resolve;
use crate::context::Context;
use crate::core::{command_with, event_from};
use crate::pause::{Flow, Interrupt};

/// При отмене или исчезновении цели снимаем карточку без боя и бросков.
/// Голосование за одного NPC не даёт разрешения начать бой с другим.
pub(super) fn resolve_hostility(r: &mut Resolve<'_>) -> Flow {
    let decision = &r.state["agentInteraction"];
    let marker = &decision["scenarioHostility"];
    let npc_id = js::s(marker.get("npcId"));
    let mut consumed = json!({ "interaction_id": decision["id"], "resolved_option_id": decision["resolvedOptionId"] });
    let mut started = None;
    if sk_memory::party_decision::scenario_hostility_approved(decision) {
        if marker["schemaVersion"] != 1 || !requires_hostility_decision(&r.state, &npc_id) {
            consumed["unavailable"] = json!("Условия нападения изменились. Предложите отряду новое решение.");
        } else {
            let input = json!({
                "command_type": "AttackNpc", "campaign_id": r.command["campaign_id"],
                "command_id": format!("{}:hostility", js::s(r.command.get("command_id"))),
                "actor_id": marker["actorId"], "npc_id": npc_id,
            });
            let context = Context::default()
                .with("scenarioHostilityResolution", json!(true))
                .with("__resolve_depth", json!(r.context.resolve_depth()));
            match super::resolve_command_internal(&input, &r.state, &mut r.dice, &context, &mut *r.uuid) {
                Ok(resolved) => started = Some(resolved),
                Err(Interrupt::Rule(error)) => consumed["unavailable"] = json!(error.message),
                Err(other) => return Err(other),
            }
        }
    }
    let source = command_with(&r.command, "visibility", json!("party"));
    r.events.push(event_from(&source, "PartyDecisionConsumed", Some(consumed), decision.get("eligibleActorIds")));
    if let Some(started) = started {
        r.absorb(&started);
        r.nested_consequences_resolved = true;
    }
    Ok(())
}
