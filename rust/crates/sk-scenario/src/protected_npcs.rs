//! Мирные сюжетные лица (решение владельца Р11, доделка 3.5 плана Асстохана).
//!
//! Мирные лица с боевыми листами отвечают на `AssaultNpc` через отношение,
//! свидетелей и закон. Список задаёт раздел `protected_npc_ids` сценария.
//! Арес исключён из него по решению владельца. Отказ от службы и открытый
//! конфликт оставляют героям путь к правде без королевского поручения.
//!
//! «Пока сюжет сам не открыл бой»: лицо, с которым сценарий где-то дерётся
//! сам (условие `npc_defeated`, главный противник финала, рыцарь, NPC развилки
//! линии), в списке быть не может — проверка каталога отказывает такому
//! сценарию с именем лица. В сценарии Асстохана таких пересечений нет.

use std::collections::HashSet;

use serde_json::Value;
use sk_core::{re, text};

use crate::campaign_scenario::campaign_scenario;
use crate::util::array;

/// Поле сценария со списком мирных лиц.
pub const PROTECTED_NPC_IDS_FIELD: &str = "protected_npc_ids";
/// Сколько лиц может быть в списке.
pub const MAX_PROTECTED_NPCS: usize = 40;
/// Код отказа правил: команда начала бы бой с мирным лицом.
pub const PROTECTED_NPC_CODE: &str = "SCENARIO_NPC_PROTECTED";

pub const ARES_ID: &str = "astohan-ares";
pub const HOSTILITY_DECISION_COMMAND: &str = "ResolveScenarioHostilityDecision";
pub const HOSTILITY_RULE_ID: &str = "skazanie:scenario-hostility-decision-v1";
pub const INDEPENDENT_QUEST_ID: &str = "quest:astohan-independent-investigation";
pub const CROWN_CONFLICT_FACT_ID: &str = "fact:astohan-crown-conflict";

/// Правила двора действуют в авторском приключении, включая его старые сохранения.
pub fn astohan_adventure(state: &Value) -> bool {
    campaign_scenario(state).is_some_and(|scenario| scenario["id"] == "astohan-dragon-hunt")
}

/// Предложить бой можно с фишки или словами. Урон по посту мирного
/// персонажа, в том числе от области, не открывает бой в обход решения.
pub fn requires_hostility_decision(state: &Value, npc_id: &str) -> bool {
    npc_id.trim() == ARES_ID && astohan_adventure(state)
}

pub fn protected_from_incidental_harm(state: &Value, npc_id: &str) -> bool {
    scenario_npc_protected(state, npc_id) || requires_hostility_decision(state, npc_id)
}

/// Нокаут и сдача исключают разговор, но не означают смерти.
pub fn ares_dead(state: &Value) -> bool {
    astohan_adventure(state) && state["npc_world"]["vitals"][ARES_ID]["alive"] == false
}

fn captivity(state: &Value) -> Option<&str> {
    array(state["captives"].get("captives")).iter().rev()
        .find(|entry| entry["npc_id"] == ARES_ID || entry["actor_id"] == ARES_ID)?["status"].as_str()
}

pub fn ares_held(state: &Value) -> bool {
    astohan_adventure(state) && captivity(state) == Some("held")
}

/// Вакансия не передаёт власть преемнику. Должность меняется по событиям
/// реестра, когда истёк срок и преемник смог её принять.
pub fn crown_holder(state: &Value) -> Option<&str> {
    if !astohan_adventure(state) {
        return None;
    }
    array(state["world_offices"].get("offices")).iter()
        .find(|office| office["id"] == "office:astohan-crown" && office["status"] == "held")?["holder_npc_id"].as_str()
}

/// Отсутствие при дворе определяем по постоянному состоянию NPC. Уход героев
/// из Штормберга сам по себе не делает короля недоступным для истории.
pub fn ares_unavailable(state: &Value) -> bool {
    if !astohan_adventure(state) {
        return false;
    }
    let vital = &state["npc_world"]["vitals"][ARES_ID];
    let encounter = &state["mechanics"]["encounter"];
    let status = captivity(state);
    vital["alive"] == false
        || vital["hp"].as_f64().is_some_and(|hp| hp <= 0.0)
        || matches!(status, Some("held" | "handed_over"))
        || crown_holder(state).is_some_and(|holder| holder != ARES_ID)
        || array(state["social"].get("npcs")).iter().any(|npc| npc["id"] == ARES_ID && npc["available"] == false)
        || (encounter["status"] == "ended"
            && (encounter["outcome"] == "fled" || (encounter["outcome"] == "surrendered" && status != Some("released")))
            && array(encounter.get("enemy_ids")).iter().any(|id| id == ARES_ID))
}

/// Факт остаётся в журнале после окончания боя и смены сцены.
pub fn crown_conflict(state: &Value) -> bool {
    astohan_adventure(state) && array(state["worldMemory"].get("facts")).iter().any(|fact| fact["id"] == CROWN_CONFLICT_FACT_ID)
}

/// Личный отказ отдельного героя не меняет общее назначение похода.
pub fn crown_independent(state: &Value) -> bool {
    astohan_adventure(state)
        && (ares_unavailable(state) || crown_conflict(state) || array(state["worldMemory"].get("quests")).iter().any(|quest| quest["id"] == INDEPENDENT_QUEST_ID))
}

/// Путь расследования подсказывает следующий источник, но не пересказывает
/// содержимое закрытой улики. Подготовленный в каталоге секрет не считается
/// открытым. Две улики дают возможность переговоров, их исход решает Саргат.
pub fn investigation_objective(state: &Value) -> &'static str {
    if array(state["worldMemory"].get("quests")).iter().any(|quest| quest["id"] == INDEPENDENT_QUEST_ID && quest["status"] == "abandoned") {
        return "Выбрать, кому помочь на равнинах и куда отправиться дальше.";
    }
    let clues = crate::campaign_scenario::scenario_found_clue_ids(state);
    if !clues.contains("stormberg-journal-page") {
        return "Провести своё расследование. Спросить Орена Фаля в архиве Штормберга о журнале похода на Вулканиса.";
    }
    if !clues.contains("camp-gedrik") {
        return "Разыскать Гедрика Сола в Лагере Тихой Стражи и расспросить о походе на Вулканиса.";
    }
    let hearing = [ARES_ID, "astohan-ivara"].iter().any(|id| array(state["dialogues"][*id].get("flags")).iter().any(|flag| flag == "astohan-public-hearing"));
    let signed = array(state["dialogues"][ARES_ID].get("flags")).iter().any(|flag| flag == "ares-signed-confession");
    if hearing || signed {
        "Пройти через Обсидиановый перевал к Саргату и решить, стоит ли предложить ему мир."
    } else {
        "Показать журнал и показания Гедрика маршалу Иваре в Штормберге или идти на переговоры с Саргатом."
    }
}

fn invalid<T>(message: impl AsRef<str>) -> Result<T, String> {
    Err(format!("Сценарий кампании: {}", message.as_ref()))
}

fn id_of(value: &Value) -> Option<&str> {
    value.as_str().filter(|value| text::test(re!(r"^[a-z0-9][a-z0-9-]{1,79}$", "u"), value))
}

/// Все значения `npc_defeated` в разделе сценария, на любой глубине.
fn collect_defeated(value: &Value, into: &mut HashSet<String>) {
    match value {
        Value::Object(map) => {
            for (key, entry) in map {
                if key == "npc_defeated" {
                    if let Some(id) = entry.as_str() {
                        into.insert(id.to_string());
                    }
                }
                collect_defeated(entry, into);
            }
        }
        Value::Array(items) => items.iter().for_each(|entry| collect_defeated(entry, into)),
        _ => {}
    }
}

/// С кем сценарий дерётся сам: условия `npc_defeated`, главный противник
/// финала, рыцарь и NPC развилок линий.
pub fn scenario_story_foe_ids(scenario: &Value) -> HashSet<String> {
    let mut foes = HashSet::new();
    collect_defeated(scenario, &mut foes);
    for beat in array(scenario.get("beats")) {
        if let Some(id) = beat.get("boss").and_then(|boss| boss.get("npc_id")).and_then(Value::as_str) {
            foes.insert(id.to_string());
        }
    }
    if let Some(id) = scenario.get("knight").and_then(|knight| knight.get("npc_id")).and_then(Value::as_str) {
        foes.insert(id.to_string());
    }
    if let Some(Value::Object(lines)) = scenario.get("lines") {
        for line in lines.values() {
            if let Some(id) = line.get("npc_id").and_then(Value::as_str) {
                foes.insert(id.to_string());
            }
        }
    }
    foes
}

/// Проверка раздела `protected_npc_ids`: список id NPC без повторов, не
/// длиннее [`MAX_PROTECTED_NPCS`], и ни одного лица, с которым сценарий
/// дерётся сам. Что каждый id — NPC мира или карточки места, проверяет тест
/// каталога (`sk-scenario/tests/protected_npcs.rs`).
pub fn validate_protected_npcs(scenario: &Value, sid: &str) -> Result<(), String> {
    let Some(raw) = scenario.get(PROTECTED_NPC_IDS_FIELD).filter(|value| !value.is_null()) else {
        return Ok(());
    };
    let Value::Array(ids) = raw else {
        return invalid(format!("{sid}/{PROTECTED_NPC_IDS_FIELD}: список id NPC"));
    };
    if ids.len() > MAX_PROTECTED_NPCS {
        return invalid(format!("{sid}/{PROTECTED_NPC_IDS_FIELD}: не больше {MAX_PROTECTED_NPCS} лиц"));
    }
    let foes = scenario_story_foe_ids(scenario);
    let mut seen = HashSet::new();
    for entry in ids {
        let Some(id) = id_of(entry) else {
            return invalid(format!("{sid}/{PROTECTED_NPC_IDS_FIELD}: id NPC мира"));
        };
        if !seen.insert(id) {
            return invalid(format!("{sid}/{PROTECTED_NPC_IDS_FIELD}: повтор {id}"));
        }
        if foes.contains(id) {
            return invalid(format!("{sid}/{PROTECTED_NPC_IDS_FIELD}: {id} — противник сюжета, его не защитить"));
        }
    }
    Ok(())
}

/// Мирные лица сценария.
pub fn scenario_protected_npc_ids(scenario: &Value) -> Vec<&str> {
    array(scenario.get(PROTECTED_NPC_IDS_FIELD)).iter().filter_map(Value::as_str).collect()
}

/// Мирное ли это лицо в кампании по сценарию: удар по нему — нападение
/// (`AssaultNpc`), а не бой. Кампания без сценария защиты не знает.
pub fn scenario_npc_protected(state: &Value, npc_id: &str) -> bool {
    let id = npc_id.trim();
    !id.is_empty() && campaign_scenario(state).is_some_and(|scenario| scenario_protected_npc_ids(scenario).contains(&id))
}

/// Текст отказа для команды, которая начала бы бой с мирным лицом.
pub fn protected_npc_refusal(name: &str) -> String {
    let who = name.trim();
    let who = if who.is_empty() { "Этот человек" } else { who };
    format!("{who} — мирное лицо сюжета, а не противник: боя с ним не будет. Напасть всё же можно — словами в заявке; это побои без оружия, и последствия у них есть: отношение, свидетели, стража")
}
