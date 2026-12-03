//! Сторож двух путей (план Асстохана, 3.2, решение владельца Р4): провал
//! поиска улику не выдаёт, поэтому каждый узел сценария должен закрываться
//! не меньше чем двумя независимыми путями — сорванный один путь узел не
//! запирает.
//!
//! Путь к улике — её источник: поиск на месте (навык заготовки из тех, что
//! открывают запись сцены, `sk_agents::free_action_outcomes::RECORD_SKILLS`),
//! предмет карты для осмотра (`inspect_prop_ids`) или хранитель (`holders`),
//! который расскажет сам. Путь условия `npc_defeated` — бой с этим NPC,
//! `left`/`visited` закрываются уходом и не срываются. Повторная попытка
//! другим героем доступна всегда (отпечаток попытки — свой у героя), поэтому
//! здесь не считается: сторож требует второго источника в самих данных.
//! Узел проходит, если его условие выполнимо после потери любого одного
//! источника.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::Value;
use sk_scenario::campaign_scenario::list_campaign_scenarios;

/// Навыки, удача которых открывает запись сцены (копия словаря `sk-agents`:
/// крейт сценария от агентов не зависит).
const RECORD_SKILLS: [&str; 8] = ["perception", "investigation", "survival", "medicine", "history", "arcana", "religion", "nature"];

/// Источники каждой улики сценария.
fn clue_sources(scenario: &Value) -> BTreeMap<String, BTreeSet<String>> {
    let mut sources = BTreeMap::new();
    for location in scenario["locations"].as_array().into_iter().flatten() {
        let place = location["location_id"].as_str().unwrap_or_default();
        for secret in location["secrets"].as_array().into_iter().flatten() {
            let mut found = BTreeSet::new();
            let skills: Vec<String> = secret["skills"].as_array().into_iter().flatten().filter_map(Value::as_str).map(|skill| skill.replace('_', "-")).collect();
            if skills.iter().any(|skill| RECORD_SKILLS.contains(&skill.as_str())) {
                found.insert(format!("search:{place}"));
            }
            if secret["inspect_prop_ids"].as_array().is_some_and(|ids| !ids.is_empty()) {
                found.insert(format!("prop:{place}"));
            }
            for holder in secret["holders"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                found.insert(format!("holder:{holder}"));
            }
            sources.insert(secret["id"].as_str().unwrap_or_default().to_string(), found);
        }
    }
    sources
}

/// Выполнимо ли условие узла без источника `lost`.
fn closable(condition: &Value, sources: &BTreeMap<String, BTreeSet<String>>, lost: &str) -> bool {
    if let Some(any) = condition["any"].as_array() {
        return any.iter().any(|entry| closable(entry, sources, lost));
    }
    if let Some(all) = condition["all"].as_array() {
        return all.iter().all(|entry| closable(entry, sources, lost));
    }
    if let Some(of) = condition["of"].as_array() {
        let need = condition["count"].as_u64().unwrap_or(1) as usize;
        return of.iter().filter(|entry| closable(entry, sources, lost)).count() >= need;
    }
    if let Some(clue) = condition["clue"].as_str() {
        return sources.get(clue).is_some_and(|found| found.iter().any(|source| source != lost));
    }
    if let Some(npc) = condition["npc_defeated"].as_str() {
        return format!("fight:{npc}") != lost;
    }
    condition.get("left").is_some() || condition.get("visited").is_some()
}

/// Все источники, на которые опирается условие.
fn keys(condition: &Value, sources: &BTreeMap<String, BTreeSet<String>>, into: &mut BTreeSet<String>) {
    for list in ["any", "all", "of"] {
        for entry in condition[list].as_array().into_iter().flatten() {
            keys(entry, sources, into);
        }
    }
    if let Some(clue) = condition["clue"].as_str() {
        into.extend(sources.get(clue).cloned().unwrap_or_default());
    }
    if let Some(npc) = condition["npc_defeated"].as_str() {
        into.insert(format!("fight:{npc}"));
    }
}

#[test]
fn every_scenario_node_closes_by_two_independent_paths() {
    let scenarios = list_campaign_scenarios();
    assert!(!scenarios.is_empty(), "в каталоге есть сценарий");
    for scenario in scenarios {
        let sources = clue_sources(scenario);
        for beat in scenario["beats"].as_array().into_iter().flatten() {
            let Some(condition) = beat.get("complete_when").filter(|condition| condition.is_object()) else { continue };
            let id = beat["id"].as_str().unwrap_or_default();
            assert!(closable(condition, &sources, ""), "{}: узел {id} не закрывается вовсе", scenario["id"]);
            let mut used = BTreeSet::new();
            keys(condition, &sources, &mut used);
            for lost in &used {
                assert!(closable(condition, &sources, lost), "{}: узел {id} запирается, если сорвётся путь {lost}", scenario["id"]);
            }
        }
        // Улика, которую узел требует, должна вообще иметь источник.
        for (clue, found) in &sources {
            assert!(!found.is_empty(), "{}: у улики {clue} нет ни поиска, ни хранителя, ни предмета", scenario["id"]);
        }
    }
}

/// Улик с одним источником нет (решение владельца Р14): у каждой улики,
/// которую требует узел, — не меньше двух источников, и после провала поиска
/// её откроет хранитель или предмет карты, а не только другой герой.
/// Исключений нет: новая улика с одним источником краснит тест.
#[test]
fn single_source_clues_are_listed() {
    for scenario in list_campaign_scenarios() {
        let sources = clue_sources(scenario);
        let mut required = BTreeSet::new();
        for beat in scenario["beats"].as_array().into_iter().flatten() {
            if let Some(condition) = beat.get("complete_when").filter(|condition| condition.is_object()) {
                clue_ids(condition, &mut required);
            }
        }
        assert!(!required.is_empty(), "{}: узлы требуют улик", scenario["id"]);
        let single: Vec<&String> = required.iter().filter(|clue| sources.get(*clue).is_none_or(|found| found.len() < 2)).collect();
        assert!(single.is_empty(), "{}: улики узлов с одним источником: {single:?}", scenario["id"]);
        // И вне узлов: прежние шесть (`ash-gate`, `ash-seal`, `cliffs-chapel`,
        // `pass-lair-signs`, `redstone-tower-rumor`, `smugglers-letter`)
        // получили хранителей, других улик с одним источником нет.
        let loose: Vec<&String> = sources.iter().filter(|(_, found)| found.len() < 2).map(|(clue, _)| clue).collect();
        assert!(loose.is_empty(), "{}: улики с одним источником: {loose:?}", scenario["id"]);
    }
}

/// Id улик, на которые опирается условие узла.
fn clue_ids(condition: &Value, into: &mut BTreeSet<String>) {
    for list in ["any", "all", "of"] {
        for entry in condition[list].as_array().into_iter().flatten() {
            clue_ids(entry, into);
        }
    }
    if let Some(clue) = condition["clue"].as_str() {
        into.insert(clue.to_string());
    }
}
