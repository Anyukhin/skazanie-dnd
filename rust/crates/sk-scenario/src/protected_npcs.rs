//! Мирные сюжетные лица (решение владельца Р11, доделка 3.5 плана Асстохана).
//!
//! Модуля JS у этого файла нет: правило появилось уже на Rust. У короля
//! Ареса, маршала Ивары и других лиц Штормберга есть боевые листы, но удар по
//! ним посреди сюжета — нападение с последствиями (`AssaultNpc`: отношение,
//! свидетели, закон и розыск), а не бой: убить короля, пока сюжет идёт,
//! нельзя. Кто так защищён — раздел `protected_npc_ids` сценария, а не список
//! имён в коде.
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
