//! Открытие путей по общей улике. Условия и завал лавового хода определяет
//! сценарий. Журнал хранит только изменения карты в момент находки, поэтому
//! старые записи памяти и снимки проигрываются без новых открытий.

use serde_json::{json, Value};
use sk_core::Event;
use sk_scenario::campaign_scenario::scenario_map_reveals_in_state;

use crate::core::{command_with, event_from};

pub(crate) const EVENT_TYPE: &str = "ScenarioMapRevealed";

fn shared(visibility: &Value) -> bool {
    matches!(visibility.as_str(), Some("party" | "public"))
}

/// Поиск даёт общий факт, разговор — запись каждому слушателю. Отдельное
/// знание героя не меняет общую карту даже при следующей находке отряда.
pub(crate) fn party_clue<'a>(event: &'a Value, state: &Value) -> Option<&'a str> {
    let payload = &event["payload"];
    let id = match event["event_type"].as_str()? {
        "WorldFactRecorded" => {
            let fact = &payload["fact"];
            if fact["predicate"] != "discovery" || !shared(&event["visibility"]) || !shared(&fact["visibility"]) {
                return None;
            }
            fact["supersedes_fact_id"].as_str()?
        }
        "KnowledgeRevealed" | "WorldFactRevealed" => {
            // У RecordKnowledgeRevelation всегда specific_player. Знание
            // становится общим, если перечислены все герои отряда.
            if !shared(&event["visibility"]) && event["visibility"] != "specific_player" {
                return None;
            }
            let party = state["partyMemberIds"].as_array()?;
            let listeners = event["target_ids"].as_array()?;
            if party.is_empty() || !party.iter().all(|hero| listeners.contains(hero)) {
                return None;
            }
            payload["fact_id"].as_str()?
        }
        _ => return None,
    };
    id.starts_with("fact:secret:scenario:").then_some(id)
}

fn newly_known<'a>(before: &Value, after: &'a Value, field: &str) -> Vec<&'a Value> {
    // Раскрытие сохраняет состав и порядок мест и дорог.
    before.as_array().into_iter().flatten().zip(after.as_array().into_iter().flatten())
        .filter_map(|(old, new)| (old[field] == false && new[field] == true && old["id"] == new["id"] && new["id"].is_string()).then_some(new))
        .collect()
}

/// Для проверки берём копию состояния после команды и только подтверждённые
/// ею общие улики. Настоящая память мира остаётся полной.
pub(crate) fn reveal_event(mut state: Value, clues: &[&str], command: &Value) -> Option<Value> {
    let memory = state.get_mut("worldMemory")?;
    if let Some(facts) = memory.get_mut("facts").and_then(Value::as_array_mut) {
        facts.retain(|fact| shared(&fact["visibility"]) && fact["supersedes_fact_id"].as_str().is_some_and(|id| clues.contains(&id)));
    }
    if let Some(known) = memory.get_mut("knowledge_revealed").and_then(Value::as_array_mut) {
        known.retain(|entry| entry["fact_id"].as_str().is_some_and(|id| clues.contains(&id)));
    }
    let map = scenario_map_reveals_in_state(&state)?;
    let places = newly_known(&state["worldMap"]["locations"], &map["locations"], "known");
    let roads = newly_known(&state["worldMap"]["routes"], &map["routes"], "discovered");
    if places.is_empty() && roads.is_empty() {
        return None;
    }
    let names = places.iter().filter_map(|place| place["name"].as_str()).collect::<Vec<_>>().join(", ");
    let text = if names.is_empty() { "Отряд узнал новый путь.".to_string() } else { format!("Отряд отметил на карте новые ориентиры — {names}.") };
    let payload = json!({
        "schema_version": 1,
        "location_ids": places.iter().map(|place| &place["id"]).collect::<Vec<_>>(),
        "route_ids": roads.iter().map(|road| &road["id"]).collect::<Vec<_>>(),
        "text": text,
    });
    let party = command_with(command, "visibility", json!("party"));
    let source = command_with(&party, "house_rule_id", json!("skazanie:scenario-map:v1"));
    Some(event_from(&source, EVENT_TYPE, Some(payload), Some(&json!([]))))
}

pub(crate) fn apply_revealed(state: &mut Value, event: &Event) {
    if event.payload["schema_version"] != 1 {
        return;
    }
    let Some(map) = state.get_mut("worldMap") else { return };
    for (field, ids, flag) in [("locations", "location_ids", "known"), ("routes", "route_ids", "discovered")] {
        let Some(opened) = event.payload[ids].as_array() else { continue };
        for row in map.get_mut(field).and_then(Value::as_array_mut).into_iter().flatten() {
            if row["id"].is_string() && opened.contains(&row["id"]) {
                row[flag] = Value::Bool(true);
            }
        }
    }
}
