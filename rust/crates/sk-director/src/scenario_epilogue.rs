//! Эпилог кампании по сценарию (план Асстохана, 5.3): составной текст
//! развязки и судеб линий (`sk_scenario::scenario_epilogue`) и летопись
//! отряда из того же набора видимых фактов, что у общего эпилога
//! (`collect_epilogue_facts`): итоги заданий, обещания, судьбы NPC, живые и
//! павшие герои.
//!
//! Эпилог считается один раз — в момент развязки — и едет в событие
//! `CampaignCompleted` вместе с ключами фактов. Метка
//! [`SCENARIO_EPILOGUE_KEY`] в `epilogue_fact_keys` говорит комнате, что
//! записанный текст — составной и читается как есть; replay и перезапуск его
//! не пересчитывают.

use serde_json::Value;
use sk_core::js;
use sk_scenario::scenario_epilogue::scenario_composed_epilogue;
pub use sk_scenario::scenario_epilogue::SCENARIO_EPILOGUE_KEY;

use crate::adventure_director::head16;
use crate::campaign_lifecycle::{collect_epilogue_facts, names, without_terminal_punctuation};

/// Сколько ключей фактов принимает жизненный цикл.
const FACT_KEYS_LIMIT: usize = 64;

/// Текст эпилога и ключи фактов, из которых он собран.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScenarioEpilogue {
    pub text: String,
    pub fact_keys: Vec<String>,
}

fn array(value: Option<&Value>) -> &[Value] {
    match value {
        Some(Value::Array(items)) => items,
        _ => &[],
    }
}

fn text_of(value: &Value) -> String {
    js::s(Some(value))
}

/// Летопись отряда: предложения и ключи фактов, на которых они стоят. Судьбы
/// NPC из `covered` уже рассказаны абзацами сценария и второй раз не идут.
fn chronicle(state: &Value, covered: &[&str]) -> (Vec<String>, Vec<String>) {
    let facts = collect_epilogue_facts(state, None);
    let mut sentences = Vec::new();
    let mut keys = Vec::new();
    let quests = array(facts.get("quests"));
    if !quests.is_empty() {
        let outcomes: Vec<String> = quests
            .iter()
            .map(|quest| {
                let resolution = match quest["status"].as_str() {
                    Some("completed") => "завершён",
                    Some("abandoned") => "оставлен отрядом",
                    _ => "провален",
                };
                let summary = without_terminal_punctuation(&text_of(&quest["summary"]), 240);
                format!("«{}» {resolution}{}", text_of(&quest["title"]), if summary.is_empty() { String::new() } else { format!(": {summary}") })
            })
            .collect();
        sentences.push(format!("Итоги заданий: {}.", outcomes.join("; ")));
        keys.extend(quests.iter().map(|quest| text_of(&quest["key"])));
    }
    let promises = array(facts.get("promises"));
    if !promises.is_empty() {
        let outcomes: Vec<String> = promises
            .iter()
            .map(|promise| {
                let resolution = if promise["status"] == "fulfilled" { "исполнено" } else { "нарушено" };
                format!("обещание {} «{}» {resolution}", text_of(&promise["npc_name"]), without_terminal_punctuation(&text_of(&promise["text"]), 220))
            })
            .collect();
        sentences.push(format!("Мир запомнил: {}.", outcomes.join("; ")));
        keys.extend(promises.iter().map(|promise| text_of(&promise["key"])));
    }
    let fates: Vec<(String, String)> = array(facts.get("npc_fates"))
        .iter()
        .filter(|fact| !covered.contains(&fact["subject_id"].as_str().unwrap_or_default()))
        .map(|fact| (text_of(&fact["key"]), without_terminal_punctuation(&text_of(&fact["summary"]), 240)))
        .filter(|(_, summary)| !summary.is_empty())
        .collect();
    if !fates.is_empty() {
        sentences.push(format!("Подтверждённые последствия: {}.", fates.iter().map(|(_, summary)| summary.as_str()).collect::<Vec<_>>().join("; ")));
        keys.extend(fates.into_iter().map(|(key, _)| key));
    }
    let living = names(&facts, "living");
    let fallen = names(&facts, "dead");
    if !living.is_empty() {
        sentences.push(format!("В летописи мира остаются: {}.", living.join(", ")));
    } else if !fallen.is_empty() {
        sentences.push("В летописи осталась память о павших героях.".into());
    }
    if !living.is_empty() && !fallen.is_empty() {
        sentences.push(format!("Память хранит павших: {}.", fallen.join(", ")));
    }
    keys.extend(array(facts.get("heroes")).iter().map(|hero| text_of(&hero["key"])));
    (sentences, keys)
}

/// Эпилог развязки сценария по состоянию кампании. `None` — кампания не по
/// сценарию, развязки нет или у неё нет составных частей.
pub fn scenario_campaign_epilogue(state: &Value) -> Option<ScenarioEpilogue> {
    let composed = scenario_composed_epilogue(state)?;
    let (sentences, chronicle_keys) = chronicle(state, &composed.npc_ids());
    let mut text = composed.text();
    if !sentences.is_empty() {
        text = format!("{text} {}", sentences.join(" "));
    }
    let mut fact_keys = composed.fact_keys();
    for key in chronicle_keys {
        if !key.is_empty() && !fact_keys.contains(&key) {
            fact_keys.push(key);
        }
    }
    fact_keys.truncate(FACT_KEYS_LIMIT);
    Some(ScenarioEpilogue { text: head16(&text, 8_000), fact_keys })
}

/// Записан ли в жизненном цикле составной эпилог сценария.
pub fn recorded_composed_epilogue(lifecycle: &Value) -> bool {
    array(lifecycle.get("epilogue_fact_keys")).iter().any(|key| key.as_str() == Some(SCENARIO_EPILOGUE_KEY))
}
