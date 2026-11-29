//! Развилки линий сценария (план Асстохана, 5.1). Ветки JS у этого файла нет:
//! правило появилось уже на Rust. Данные — `sk_scenario::scenario_lines`,
//! записанный исход — `sk_scenario::line_outcomes`.
//!
//! Исход линии Ломара решает сервер по состоянию, а не по словам:
//!
//! - «отговорён» — удачная проверка Убеждения в разговоре с Ломаром, которая
//!   ставит флаг `dissuade.flag`, когда история Древа (`dissuade.clue`) уже
//!   найдена;
//! - «барьер сломан» — команда отряда `ResolveScenarioLine` у Сердца леса по
//!   просьбе мага (проверка — `validate::scenario_lines`);
//! - «побеждён» — бой, в котором Ломар выбыл так, как это читают условия узлов
//!   (`scenario_npc_defeated`).
//!
//! Исход — событие `ScenarioLineResolved`, факты Дикого леса и башни
//! (`WorldFactRecorded`, видно отряду), награда исхода из каталога и уход
//! мага. Записывается один раз: реестр не переписывает исход, а правило не
//! пишет второй. Бросков нет — replay сходится.

use serde_json::{json, Map, Value};
use sk_core::js;
use sk_economy::merchant_economy::{normalize_inventory_item, InventoryItemOptions};
use sk_scenario::line_outcomes::{lomar_outcome, SCENARIO_LINE_RESOLVED_EVENT};
use sk_scenario::scenario_lines::lomar_line;

use super::Resolve;
use crate::core::{command_with, event_from, item_granted_event_from, slice_utf16, unique_strings};
use crate::pause::Flow;
use crate::society_helpers::npc_departure_events;

fn text<'a>(value: Option<&'a Value>) -> &'a str {
    value.and_then(Value::as_str).unwrap_or_default()
}

/// `ResolveScenarioLine`: барьер Древа сломан ради Ломара.
pub fn resolve_scenario_line(r: &mut Resolve<'_>) -> Flow {
    let Some(line) = lomar_line(&r.state) else { return Ok(()) };
    append_lomar_outcome(r, line, "barrier_broken")
}

/// После ветки команды верхнего уровня: исход линии, к которому привели её
/// события. Вложенный разбор идёт от имени внешней команды.
pub fn notice_line_outcomes(r: &mut Resolve<'_>) {
    if r.depth != 0 {
        return;
    }
    let Some(line) = lomar_line(&r.state) else { return };
    if lomar_outcome(&r.state).is_some() || r.events.iter().any(|event| text(event.get("event_type")) == SCENARIO_LINE_RESOLVED_EVENT) {
        return;
    }
    let npc_id = text(line.get("npc_id")).to_string();
    let dissuade = line.get("dissuade");
    let flag = text(dissuade.and_then(|rule| rule.get("flag")));
    let clue = text(dissuade.and_then(|rule| rule.get("clue")));
    let talked_down = r.events.iter().any(|event| {
        let payload = event.get("payload");
        text(event.get("event_type")) == sk_story::campaign_dialogues::DIALOGUE_EVENT
            && text(payload.and_then(|payload| payload.get("npc_id"))) == npc_id
            && payload.and_then(|payload| payload.get("sets")).and_then(Value::as_array).is_some_and(|sets| sets.iter().any(|set| set.as_str() == Some(flag)))
    });
    if talked_down && sk_scenario::campaign_scenario::scenario_found_clue_ids(&r.state).contains(clue) {
        let _ = append_lomar_outcome(r, line, "dissuaded");
        return;
    }
    // Бой с Ломаром: состояние после событий считается, только пока маг стоит
    // против отряда, — горячий путь других команд не платит за проекцию.
    let fighting = r.state.get("enemies").and_then(Value::as_array).is_some_and(|enemies| {
        enemies.iter().any(|enemy| sk_core::game::actor_id(enemy) == npc_id && sk_core::game::is_living_actor(enemy))
    });
    if !fighting {
        return;
    }
    let Ok(after) = r.project_events() else { return };
    let fallen = sk_scenario::campaign_scenario::scenario_npc_defeated(&after, &npc_id)
        || sk_core::game::find_actor(&after, &npc_id).is_some_and(|actor| sk_core::game::actor_hp(actor) <= 0);
    if fallen {
        let _ = append_lomar_outcome(r, line, "defeated");
    }
}

/// Получатель награды: действующий герой отряда, иначе первый живой.
fn reward_recipient(r: &Resolve<'_>) -> Option<String> {
    let party = unique_strings(Some(r.state.get("partyMemberIds").filter(|ids| !ids.is_null()).unwrap_or(&json!([]))));
    let actor = js::s(r.command.get("actor_id"));
    if party.contains(&actor) {
        return Some(actor);
    }
    party.iter().find(|hero| sk_core::game::find_actor(&r.state, hero).is_some_and(sk_core::game::is_living_actor)).or_else(|| party.first()).cloned()
}

/// События исхода линии Ломара.
fn append_lomar_outcome(r: &mut Resolve<'_>, line: &Value, outcome: &str) -> Flow {
    let Some(rules) = line.get("outcomes").and_then(|outcomes| outcomes.get(outcome)) else { return Ok(()) };
    let npc_id = text(line.get("npc_id")).to_string();
    let command_id = js::string(r.command.get("command_id"));
    let resolved_id = format!("scenario-line:lomar:{}", slice_utf16(&command_id, 100));
    let party = command_with(&r.command, "visibility", json!("party"));
    let reward = rules.get("reward").and_then(|reward| reward.get("catalog_id")).and_then(Value::as_str).filter(|id| !id.is_empty());
    let mut payload = Map::new();
    payload.insert("schema_version".into(), json!(1));
    payload.insert("line_id".into(), json!("lomar"));
    payload.insert("outcome".into(), json!(outcome));
    payload.insert("npc_id".into(), json!(npc_id));
    payload.insert("location_id".into(), json!(sk_scenario::campaign_scenario::scenario_location_id(&r.state)));
    payload.insert("hidden_route".into(), rules.get("hidden_route").cloned().unwrap_or(Value::Null));
    payload.insert("ward_rounds".into(), rules.get("ward_rounds").cloned().unwrap_or(Value::Null));
    payload.insert("reward_catalog_id".into(), reward.map_or(Value::Null, |id| json!(id)));
    payload.insert("text".into(), rules.get("text").cloned().unwrap_or(Value::Null));
    let mut resolved = event_from(&party, SCENARIO_LINE_RESOLVED_EVENT, Some(Value::Object(payload)), Some(&json!([npc_id])));
    resolved["event_id"] = json!(resolved_id);
    r.events.push(resolved);
    let minutes = js::num(sk_social::npc_social::campaign_elapsed_minutes(&r.state));
    for entry in rules.get("facts").and_then(Value::as_array).into_iter().flatten() {
        let location_id = text(entry.get("location_id"));
        let fact = json!({
            "id": format!("fact:scenario-line:lomar:{outcome}:{location_id}"),
            "subject_id": location_id,
            "predicate": "lore",
            "object": outcome,
            "summary": entry.get("summary").cloned().unwrap_or(Value::Null),
            "visibility": "party",
            "source_event_ids": [resolved_id],
            "status": "active",
            "recorded_at_minutes": minutes,
        });
        r.events.push(event_from(&party, "WorldFactRecorded", Some(json!({ "fact": fact })), Some(&json!([]))));
    }
    if let (Some(catalog_id), Some(recipient)) = (reward, reward_recipient(r)) {
        let item = sk_items::item_catalog::materialize_catalog_item(catalog_id, Some(&json!({ "quantity": 1, "origin": "found" })));
        let fallback = format!("scenario-line:lomar:{catalog_id}");
        let item = normalize_inventory_item(Some(&item), InventoryItemOptions { id_fallback: &fallback, preserve_unknown: true, hydrate_catalog: false });
        let source = command_with(&party, "actor_id", json!(recipient));
        r.events.push(item_granted_event_from(&source, Some(json!({ "item": item })), Some(&json!([recipient]))));
    }
    if js::is_true(rules.get("departs")) {
        let departure = npc_departure_events(&r.command, &r.state, &npc_id)?;
        r.events.extend(departure);
    }
    Ok(())
}
