//! Сторож данных решений владельца Р21 и Р22 (`sk_scenario::clue_topics`).
//!
//! - у каждой тайны с хранителем есть тема (`topic_words`) и зацепка
//!   (`lead`); тайна хранителя без темы каталог не проходит;
//! - зацепка ведёт к своей тайне: реплика словами зацепки касается её темы, и
//!   у того же хранителя раньше по сценарию нет тайны, которую она тоже
//!   задевает, — иначе игрок, послушавший зацепку, открыл бы чужую тайну;
//! - название темы (`topic`) тоже касается её основ слов;
//! - наблюдение — только косвенным навыком: не из `skills` тайны и не обыском.

use std::collections::BTreeMap;

use serde_json::Value;
use sk_scenario::campaign_scenario::{list_campaign_scenarios, parse_scenario_catalog};
use sk_scenario::clue_topics::{clue_topic_of, touches_topic, OBSERVATION_SKILLS};

fn secrets(scenario: &Value) -> Vec<&Value> {
    scenario["locations"].as_array().into_iter().flatten().flat_map(|location| location["secrets"].as_array().into_iter().flatten()).collect()
}

#[test]
fn every_held_secret_has_a_topic_and_its_lead_leads_to_it() {
    let scenario = &list_campaign_scenarios()[0];
    let mut by_holder: BTreeMap<String, Vec<&Value>> = BTreeMap::new();
    for secret in secrets(scenario) {
        for holder in secret["holders"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            by_holder.entry(holder.to_string()).or_default().push(secret);
        }
    }
    assert!(by_holder.len() >= 12, "хранителей в Асстохане: {}", by_holder.len());
    for (holder, held) in &by_holder {
        for secret in held {
            let id = secret["id"].as_str().unwrap_or_default();
            let topic = clue_topic_of(scenario, id).unwrap_or_else(|| panic!("{holder}: у тайны {id} нет темы"));
            assert!(!topic.lead.is_empty(), "{id}: зацепка");
            assert!(touches_topic(secret["topic"].as_str().unwrap_or_default(), &topic.words), "{id}: название темы «{}» не касается её основ", secret["topic"]);
            let asked = format!("Расскажи {}", topic.lead);
            let first = held.iter().find(|other| clue_topic_of(scenario, other["id"].as_str().unwrap_or_default()).is_some_and(|other| touches_topic(&asked, &other.words)));
            assert_eq!(first.map(|other| other["id"].clone()), Some(secret["id"].clone()), "{holder}: зацепка «{}» ведёт не к своей тайне", topic.lead);
        }
    }
}

#[test]
fn observations_are_indirect_and_cover_the_burnt_watch() {
    let scenario = &list_campaign_scenarios()[0];
    let mut count = 0;
    for secret in secrets(scenario) {
        let Some(observations) = secret["observations"].as_object() else { continue };
        let skills: Vec<&str> = secret["skills"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        for skill in observations.keys() {
            assert!(OBSERVATION_SKILLS.contains(&skill.as_str()) && !skills.contains(&skill.as_str()), "{}: {skill} — не косвенный навык", secret["id"]);
            count += 1;
        }
    }
    assert!(count >= 8, "наблюдений: {count}");
    let gate = secrets(scenario).into_iter().find(|secret| secret["id"] == "ash-gate").expect("ворота заставы");
    assert!(gate["observations"]["medicine"]["text"].as_str().is_some_and(|text| text.contains("Ожоги")), "Медицина на Пепельной заставе — ожоги");
}

#[test]
fn held_secret_without_topic_does_not_load() {
    let raw: Value = serde_json::from_str(&std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../../data/campaign-scenarios-v1.json")).expect("каталог")).expect("JSON");
    let mut broken = raw.clone();
    let secret = broken["scenarios"][0]["locations"][1]["secrets"][0].as_object_mut().expect("тайна заставы");
    assert_eq!(secret["id"], "ash-gate");
    secret.shift_remove("topic_words");
    let error = parse_scenario_catalog(&broken.to_string()).err().map(|error| error.to_string()).unwrap_or_default();
    assert_eq!(error, "data/campaign-scenarios-v1.json: Сценарий кампании: astohan-dragon-hunt/ash-gate: topic_words — тема тайны хранителя: от 1 до 24 основ слов строчными буквами без «ё»");
    let mut no_lead = raw.clone();
    no_lead["scenarios"][0]["locations"][1]["secrets"][0].as_object_mut().expect("тайна").shift_remove("lead");
    assert!(parse_scenario_catalog(&no_lead.to_string()).err().is_some_and(|error| error.to_string().contains("ash-gate: lead")));
    let mut direct = raw;
    direct["scenarios"][0]["locations"][1]["secrets"][0]["observations"]["survival"] = serde_json::json!({ "text": "Следы когтей идут от ворот во двор.", "lead": "Стоит осмотреть ворота." });
    assert!(parse_scenario_catalog(&direct.to_string()).err().is_some_and(|error| error.to_string().contains("ash-gate: observations.survival")));
}
