//! Открытый конфликт при дворе и путь к расследованию без поручения Ареса.
//! На предложение отряд отвечает до инициативы. Вложенная команда боя
//! проверяет действующих лиц заново, когда все голоса уже в журнале.

use serde_json::{json, Value};
use sk_core::js;
use sk_scenario::protected_npcs::{
    astohan_adventure, crown_conflict, investigation_objective, requires_hostility_decision, ARES_ID,
    CROWN_CONFLICT_FACT_ID, HOSTILITY_DECISION_COMMAND, INDEPENDENT_QUEST_ID,
};

use super::Resolve;
use crate::context::Context;
use crate::core::{command_with, event_from};
use crate::pause::{Flow, Interrupt};
use crate::replay::CommandProjector;

/// При отмене или исчезновении цели снимаем карточку без боя и бросков.
/// Голосование за одного NPC не даёт разрешения начать бой с другим.
pub(super) fn resolve_hostility(r: &mut Resolve<'_>) -> Flow {
    let decision = &r.state["agentInteraction"];
    let marker = &decision["scenarioHostility"];
    let npc_id = js::s(marker.get("npcId"));
    if npc_id == super::world_vote::MARKER {
        return super::world_vote::finish(r);
    }
    let disposition = sk_memory::party_decision::scenario_captive_command(marker);
    let mut consumed = json!({ "interaction_id": decision["id"], "resolved_option_id": decision["resolvedOptionId"] });
    let mut result = None;
    if sk_memory::party_decision::scenario_hostility_approved(decision) {
        if !requires_hostility_decision(&r.state, &npc_id) || (disposition.is_none() && (!marker["action"].is_null() || !marker["captiveId"].is_null())) {
            consumed["unavailable"] = json!("Обстоятельства изменились. Предложите отряду новое решение.");
        } else {
            let mut input = json!({
                "campaign_id": r.command["campaign_id"], "actor_id": marker["actorId"],
                "command_id": format!("{}:hostility", js::s(r.command.get("command_id"))),
            });
            if let Some(command) = disposition {
                input["command_type"] = json!(command);
                input["captive_id"] = marker["captiveId"].clone();
            } else {
                input["command_type"] = json!("AttackNpc");
                input["npc_id"] = json!(npc_id);
            }
            let context = Context::default()
                .with("scenarioHostilityResolution", json!(true))
                .with("__resolve_depth", json!(r.context.resolve_depth()));
            match super::resolve_command_internal(&input, &r.state, &mut r.dice, &context, &mut *r.uuid) {
                Ok(resolved) => result = Some(resolved),
                Err(Interrupt::Rule(error)) => consumed["unavailable"] = json!(error.message),
                Err(other) => return Err(other),
            }
        }
    }
    let source = command_with(&r.command, "visibility", json!("party"));
    r.events.push(event_from(&source, "PartyDecisionConsumed", Some(consumed), decision.get("eligibleActorIds")));
    if let Some(result) = result {
        r.absorb(&result);
        r.nested_consequences_resolved = true;
    }
    Ok(())
}

fn quests(state: &Value) -> &[Value] {
    state["worldMemory"]["quests"].as_array().map(Vec::as_slice).unwrap_or_default()
}

/// Поручение начала приключения зависит от самого Ареса. Донесение короне
/// связано с должностью и продолжает действовать при смене её обладателя.
fn crown_mission(state: &Value) -> Option<&Value> {
    quests(state).iter().find(|quest| {
        quest["status"] == "active" && quest["responsibility"]["type"] == "npc"
            && quest["responsibility"]["npc_id"] == ARES_ID
            && quest["id"].as_str().and_then(|id| id.strip_prefix("quest-"))
                .is_some_and(|seed| seed.len() == 12 && seed.bytes().all(|byte| byte.is_ascii_hexdigit()))
            && matches!(quest["visibility"].as_str(), Some("party" | "public"))
    })
}

/// При уходе из Штормберга без ответа служебная глава может остаться
/// активной. Решение, принятое позже в дороге, закрывает и этот дубликат
/// поручения. Завершённые главы и уже сменившиеся цели сохраняются.
fn close_previous_audience(state: &Value, mission: &Value, refused: bool, party: &Value, events: &mut Vec<Value>) {
    if state["adventure"]["chapter"].as_f64().is_none_or(|chapter| chapter <= 1.0) {
        return;
    }
    let Some(opening) = quests(state).iter().find(|quest| {
        quest["id"] == "quest:chapter:1" && quest["status"] == "active" && quest["visibility"] == "party"
            && mission["objectives"].as_array().is_some_and(|objectives| objectives.contains(&quest["title"]))
    }) else { return };
    let mut chapter = opening.clone();
    chapter["status"] = json!(if refused { "abandoned" } else { "failed" });
    chapter["summary"] = json!(if refused { "Отряд отказался от службы и начал своё расследование." } else { "Поручение двора утратило силу. Отряд продолжил расследование самостоятельно." });
    events.push(event_from(party, "QuestUpserted", Some(json!({ "schema_version": 2, "quest": chapter })), Some(&json!([]))));
}

fn evidence_changed(event: &Value) -> bool {
    if !matches!(event["visibility"].as_str(), Some("party" | "public")) {
        return false;
    }
    let payload = &event["payload"];
    let id = match event["event_type"].as_str() {
        Some("DialogueOptionChosen") => return payload["sets"].as_array().is_some_and(|flags| {
            flags.iter().any(|flag| flag == "astohan-public-hearing" || flag == "ares-signed-confession")
        }),
        Some("KnowledgeRevealed" | "WorldFactRevealed") => &payload["fact_id"],
        Some("WorldFactRecorded") if payload["fact"]["predicate"] == "discovery" && payload["fact"]["visibility"] == "party" => &payload["fact"]["supersedes_fact_id"],
        _ => return false,
    };
    matches!(id.as_str(), Some("fact:secret:scenario:astohan-dragon-hunt:stormberg-journal-page" | "fact:secret:scenario:astohan-dragon-hunt:camp-gedrik"))
}

/// Меняем только события текущего решения. При replay старых действий
/// правила не запускаются и новых записей в журнале не появляется.
pub(super) fn investigation_events(state: &Value, command: &Value, events: &mut Vec<Value>, projector: &mut CommandProjector) -> Flow {
    let fighting = command["command_type"] == HOSTILITY_DECISION_COMMAND && events.iter().any(|event| event["event_type"] == "CombatStarted");
    let refusal = command["command_type"] == "ResolveQuestDecision" && events.iter().any(|event| event["event_type"] == "QuestResolved" && event["payload"]["outcome"] == "abandoned");
    let loss = events.iter().any(|event| event["event_type"] == "NpcDied" && event["payload"]["npc_id"] == ARES_ID && event["visibility"] == "party");
    let evidence = events.iter().any(evidence_changed);
    if !(fighting || refusal || loss || evidence) || !astohan_adventure(state) {
        return Ok(());
    }
    let mission = crown_mission(state);
    let refused = refusal && mission.is_some_and(|quest| state["agentInteraction"]["questAbandonment"]["questId"] == quest["id"])
        && sk_memory::party_decision::unanimously_approved(&state["agentInteraction"], "abandon");
    let conflict = fighting && !crown_conflict(state);
    let existing = quests(state).iter().find(|quest| quest["id"] == INDEPENDENT_QUEST_ID);
    if !conflict && !refused && !loss && !(evidence && existing.is_some_and(|quest| quest["status"] == "active")) {
        return Ok(());
    }
    let party = command_with(command, "visibility", json!("party"));
    let minutes = sk_social::npc_social::campaign_elapsed_minutes(state);
    if conflict {
        let fact = json!({
            "id": CROWN_CONFLICT_FACT_ID, "subject_id": ARES_ID, "predicate": "lore", "object": "hostility",
            "summary": "Отряд единогласно решил выступить против Ареса и вступил с ним в бой.",
            "visibility": "party", "status": "active", "source_command_id": command["command_id"], "recorded_at_minutes": minutes,
        });
        events.push(event_from(&party, "WorldFactRecorded", Some(json!({ "fact": fact })), Some(&json!([]))));
    }
    // Новое согласие на бой не возобновляет оставленное игроками расследование.
    if existing.is_some_and(|quest| quest["status"] != "active") {
        return Ok(());
    }
    let after = projector.project(events)?;
    let objective = investigation_objective(&after);
    if existing.is_some_and(|quest| quest["objectives"][0] == objective) && !loss {
        return Ok(());
    }
    let update_scene = matches!(after["scene"]["location_id"].as_str(), Some("astohan-stormberg" | "astohan-quiet-watch-camp"))
        && sk_scenario::party_exit_intent::pending_onward_target(state.get("scene")).is_empty();
    if let Some(mission) = mission {
        if conflict || refused || loss {
            close_previous_audience(state, mission, refused, &party, events);
        }
        if conflict {
            events.push(event_from(&party, "QuestResolved", Some(json!({
                "event_schema_version": 2, "quest_id": mission["id"], "outcome": "failure", "status": "failed",
                "summary": "Двор закрыл поручение после нападения отряда на Ареса.",
                "stay_in_location": true, "updates_scene_objective": update_scene, "next_objective": objective,
            })), Some(&json!([]))));
        } else if refused || loss {
            if let Some(result) = events.iter_mut().find(|event| {
                matches!(event["event_type"].as_str(), Some("QuestResolved" | "QuestInvalidated")) && event["payload"]["quest_id"] == mission["id"]
            }) {
                result["payload"]["updates_scene_objective"] = json!(update_scene);
                result["payload"]["next_objective"] = json!(objective);
            }
        }
    }
    let mut investigation = existing.cloned().unwrap_or_else(|| {
        let mut quest = json!({
            "id": INDEPENDENT_QUEST_ID, "title": "Собственное расследование о походе на Вулканиса",
            "summary": "Отряд сам ищет способ остановить Саргата. Решение о встрече с драконом остаётся за героями.",
            "status": "active", "visibility": "party", "recorded_at_minutes": minutes,
        });
        // Не теряем уже добытые доказательства и прогресс до разрыва с двором.
        if let Some(mission) = mission {
            for key in ["clock", "progress_source_event_ids", "progress_fact_ids"] {
                if let Some(value) = mission.get(key) {
                    quest[key] = value.clone();
                }
            }
        }
        quest
    });
    investigation["objectives"] = json!([objective]);
    if existing.is_none_or(|quest| quest["objectives"] != investigation["objectives"]) {
        events.push(event_from(&party, "QuestUpserted", Some(json!({ "schema_version": 2, "quest": investigation })), Some(&json!([]))));
    }
    if !update_scene {
        return Ok(());
    }
    let updated = events.iter().any(|event| matches!(event["event_type"].as_str(), Some("QuestResolved" | "QuestInvalidated")) && event["payload"]["updates_scene_objective"] == true);
    if !updated && after["scene"]["objective"] != objective {
        events.push(event_from(&party, "ObjectiveUpdated", Some(json!({ "schema_version": 2, "objective": objective, "update_hook": true })), Some(&json!([]))));
    }
    let chapter_id = format!("quest:chapter:{}", js::s(after["adventure"].get("chapter")));
    let Some(chapter) = quests(&after).iter().find(|quest| quest["id"] == chapter_id && quest["status"] == "active" && quest["title"] != objective) else { return Ok(()) };
    let mut chapter = chapter.clone();
    chapter["title"] = json!(objective);
    chapter["summary"] = json!(objective);
    chapter["objectives"] = json!([objective]);
    // Отказ в текущей сцене уже дал событие для главы. Сохраняем ровно одно.
    if let Some(existing) = events.iter_mut().find(|event| event["event_type"] == "QuestUpserted" && event["payload"]["quest"]["id"] == chapter_id) {
        existing["payload"]["quest"] = chapter;
    } else {
        events.push(event_from(&party, "QuestUpserted", Some(json!({ "schema_version": 2, "quest": chapter })), Some(&json!([]))));
    }
    Ok(())
}
