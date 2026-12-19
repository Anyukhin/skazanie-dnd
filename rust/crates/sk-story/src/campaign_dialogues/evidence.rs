//! Закладки указывают на уже открытые свидетельства. Никаких текстов от
//! клиента для проверки условия или выбора исхода сервер не принимает.

use super::{
    campaign_scenario, court, scenario_found_clue_ids, DialogueOption, IndexSet, Map, Value,
    DIALOGUES,
};
use serde_json::json;

pub(super) fn action_source<'a>(scenario: &'a Value, item: &DialogueOption) -> Option<&'a str> {
    let action = item.action.as_ref()?;
    match action.command_type.as_str() {
        "ResolveScenarioInformant" => {
            let wanted = action.informant_id.as_deref()?;
            scenario["attention"]["informants"]
                .as_array()?
                .iter()
                .find(|npc| npc["id"] == wanted)?["clue"]
                .as_str()
        }
        "ReturnKnightHead" => scenario["knight"]["riddle_clue"].as_str(),
        _ => None,
    }
}

fn sources<'a>(scenario: &'a Value, item: &'a DialogueOption) -> impl Iterator<Item = &'a str> {
    item.requires
        .clues_all
        .iter()
        .chain(&item.requires.clues_any)
        .map(String::as_str)
        .chain(action_source(scenario, item))
}

/// Даже если условие «любой из» выполнено, остальные источники могут
/// оставаться тайной. Передаём только известные говорящему.
pub(super) fn link_option(
    scenario: &Value,
    entry: &mut Map<String, Value>,
    item: &DialogueOption,
    known: &IndexSet<String>,
) {
    let ids: Vec<_> = sources(scenario, item)
        .filter(|id| known.contains(*id))
        .collect();
    if !ids.is_empty() {
        entry.insert("evidence_ids".into(), json!(ids));
    }
}

/// Список не зависит от текущего собеседника. Можно закрепить запись при
/// получении и воспользоваться ею позже, в другой сцене. Содержание берём
/// из открытой карточки сценария без служебных полей памяти ведущего.
pub fn dialogue_evidence_for_viewer(state: &Value, hero: &str) -> Option<Value> {
    let scenario = campaign_scenario(state)?;
    let found = scenario_found_clue_ids(state);
    if hero.is_empty() || found.is_empty() {
        return None;
    }
    let relevant: IndexSet<&str> = DIALOGUES
        .iter()
        .filter(|dialogue| scenario["id"] == dialogue.scenario_id)
        .flat_map(|dialogue| &dialogue.options)
        .flat_map(|item| sources(scenario, item))
        .collect();
    let mut records = Vec::new();
    for secret in scenario["locations"]
        .as_array()?
        .iter()
        .flat_map(|place| place["secrets"].as_array())
        .flatten()
    {
        let Some(id) = secret["id"].as_str() else {
            continue;
        };
        if relevant.contains(id) && found.contains(id) && court::knows(state, hero, id) {
            records.push(json!({"id": id, "topic": secret["topic"], "text": secret["clue"]}));
        }
    }
    (!records.is_empty()).then_some(Value::Array(records))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::campaign_dialogues::dialogue_options_for;

    #[test]
    fn only_known_sources_can_be_pinned_or_cited() {
        let mut state = json!({
            "campaignConcept":{"arc":{"version":"skazanie:scenario-arc-v1","scenario_id":"astohan-dragon-hunt","scenario_version":1}},
            "worldMemory":{"knowledge_revealed":[
                {"hero_id":"a","fact_id":"fact:secret:scenario:astohan-dragon-hunt:stormberg-journal-page"},
                {"hero_id":"b","fact_id":"fact:secret:scenario:astohan-dragon-hunt:camp-gedrik"}
            ]}
        });
        let options = |s: &Value, npc: &str, hero: &str| {
            dialogue_options_for(s, Some(&json!(npc)), Some(&json!(hero))).unwrap()["options"]
                .clone()
        };
        let cited = |s: &Value, npc: &str, option: &str| {
            options(s, npc, "a")
                .as_array()
                .unwrap()
                .iter()
                .find(|o| o["id"] == option)
                .map(|o| o["evidence_ids"].clone())
                .unwrap_or_default()
        };
        let records = dialogue_evidence_for_viewer(&state, "a").unwrap();
        assert_eq!(records.as_array().unwrap().len(), 1);
        assert_eq!(records[0]["id"], "stormberg-journal-page");
        assert!(dialogue_evidence_for_viewer(&state, "c").is_none());
        assert_eq!(
            cited(&state, "astohan-sargat", "proof"),
            json!(["stormberg-journal-page"])
        );
        assert_eq!(
            cited(&state, "astohan-gedrik", "confess-journal"),
            json!(["stormberg-journal-page"])
        );
        assert!(cited(&state, "astohan-ivara", "accuse").is_null());
        state["worldMemory"]["knowledge_revealed"][1]["hero_id"] = json!("a");
        assert_eq!(
            cited(&state, "astohan-ivara", "accuse"),
            json!(["camp-gedrik", "stormberg-journal-page"])
        );
        assert_eq!(
            dialogue_evidence_for_viewer(&state, "a")
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            2
        );
    }
}
