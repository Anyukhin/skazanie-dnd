//! Двор Штормберга. Личное слово героя, отношения и положение короны —
//! разные вещи. Учитываем их одинаково в разговоре, казне и у поручения.

use serde_json::Value;
use sk_core::hash::sha256_hex;
use sk_scenario::protected_npcs::{
    ares_dead, ares_unavailable, astohan_adventure, crown_conflict, crown_holder,
    crown_independent, ARES_ID,
};

use crate::common::{array, clean_lower};
use crate::npc_social::{npc_profile_at_world_time, relationship_tier_for};
use crate::social_words::conversation_deed;

pub const IVARA: &str = "astohan-ivara";
pub const OREN: &str = "astohan-oren";
pub const CROWN_REPORT: &str = "quest:astohan-crown-report";
pub const PUBLIC_HEARING: &str = "astohan-public-hearing";

pub fn refused_service(state: &Value, hero: &str) -> bool {
    astohan_adventure(state)
        && array(state["dialogues"][ARES_ID]["chosen"].get("refuse-service"))
            .iter().any(|id| id == hero)
}

pub fn public_hearing(state: &Value) -> bool {
    [ARES_ID, IVARA].into_iter().any(|id| {
        array(state["dialogues"][id].get("flags")).iter().any(|flag| flag == PUBLIC_HEARING)
    })
}

pub fn score(state: &Value, npc: &str, hero: &str) -> i64 {
    state["social"]["relationships"][npc][hero].as_i64().unwrap_or_default()
}

fn profile<'a>(state: &'a Value, id: &str) -> Option<&'a Value> {
    array(state["social"].get("npcs")).iter().find(|npc| npc["id"] == id)
}

pub fn present_at_court(state: &Value, npc: &str) -> bool {
    profile(state, npc).is_some_and(|profile| {
        let current = npc_profile_at_world_time(profile, state);
        current["available"] != false
            && clean_lower(current.get("location"), 180) == clean_lower(state["scene"].get("location"), 180)
            && (npc != ARES_ID || !ares_unavailable(state))
    })
}

/// Извинение относится к конкретной обиде. В одну минуту возможны и два
/// удара, поэтому опираемся на записи поступка и разговора, а не на часы.
/// В публичный факт не попадают ни частная реплика, ни очки отношений.
pub fn reconciliation_id(state: &Value, hero: &str) -> Option<String> {
    if hero.is_empty() || !astohan_adventure(state) {
        return None;
    }
    let name = profile(state, ARES_ID)?.get("name")?.as_str()?;
    let assault = array(state["world_deeds"].get("deeds")).iter().rev().find(|deed| {
        matches!(deed["kind"].as_str(), Some("violence" | "murder" | "cruelty"))
            && deed["subject"] == name
            && array(deed.get("actor_ids")).iter().any(|id| id == hero)
    });
    let insult = array(state["social"].get("conversations")).iter().rev().find(|line| {
        line["npc_id"] == ARES_ID && line["hero_id"] == hero && line["deed"] == conversation_deed::INSULT
    });
    if assault.is_none() && insult.is_none() && score(state, ARES_ID, hero) > -20 {
        return None;
    }
    let key = |entry: Option<&Value>| entry.and_then(|row| row["id"].as_str()).unwrap_or_default().to_owned();
    let hash = sha256_hex(format!("{hero}\0{}\0{}", key(assault), key(insult)).as_bytes());
    Some(format!("fact:astohan-reconcile:{}", &hash[..32]))
}

pub fn reconciled(state: &Value, hero: &str) -> bool {
    reconciliation_id(state, hero).is_some_and(|id| {
        array(state["worldMemory"].get("facts")).iter().any(|fact| fact["id"] == id && fact["status"] == "active")
    })
}

pub fn needs_apology(state: &Value, hero: &str) -> bool {
    reconciliation_id(state, hero).is_some() && !reconciled(state, hero)
}

pub fn personal_conflict(state: &Value, hero: &str) -> bool {
    relationship_tier_for(score(state, ARES_ID, hero)) == "hostile" || needs_apology(state, hero)
}

/// Порядок важен. Умерший, отсутствующий и отказавший живой король —
/// разные причины, а наказание одного героя не распространяется на других.
pub fn crown_service_refusal(state: &Value, hero: &str) -> Option<&'static str> {
    if !astohan_adventure(state) {
        return None;
    }
    if ares_dead(state) {
        return Some("Арес погиб. Казначей опечатал кошельки и оружейную. За сведениями можно обратиться в архив.");
    }
    if ares_unavailable(state) {
        return Some("Арес недоступен. Без его распоряжения казначей не выдаст ни золота, ни снаряжения.");
    }
    if crown_conflict(state) {
        return Some("После боя при дворе корона отозвала поручение. Казна и оружейная закрыты для отряда.");
    }
    if personal_conflict(state, hero) {
        return Some("Арес не доверяет этому герою. Поручение, кошель и оружейная для него закрыты.");
    }
    if refused_service(state, hero) {
        return Some("Вы отказались служить Аресу. Казна и оружейная не снабжают вас в самостоятельном походе.");
    }
    crown_independent(state).then_some("Отряд ведёт своё расследование. Корона не выдаёт поручения, золото или снаряжение.")
}

/// Устное распоряжение казначею требует личного присутствия. В старом
/// сохранении живой Арес может находиться в другом городе. Само путешествие
/// отряда не лишает короля должности и не отменяет действующее поручение.
pub fn audience_refusal(state: &Value, hero: &str) -> Option<&'static str> {
    crown_service_refusal(state, hero).or_else(|| {
        (astohan_adventure(state)
            && sk_scenario::campaign_scenario::scenario_location_id(state) == "astohan-stormberg"
            && !present_at_court(state, ARES_ID))
            .then_some("Ареса при дворе нет. Без его распоряжения казначей не откроет казну или оружейную.")
    })
}

/// Донесение принимает занимающий должность. Переход власти к Иваре
/// фиксирует реестр, одна лишь смерть короля такого права ей не даёт.
pub fn report_refusal(state: &Value, hero: &str) -> Option<&'static str> {
    if !astohan_adventure(state) {
        return None;
    }
    if crown_holder(state) == Some(IVARA) {
        let holder = sk_society::quest_consequences::quest_giver_id(state, Some(&serde_json::json!({
            "type": "office", "office_id": "office:astohan-crown"
        })));
        if holder.as_ref().and_then(Value::as_str) != Some(IVARA) {
            return Some("Сейчас некому принять донесение от имени короны.");
        }
        return (refused_service(state, hero) || relationship_tier_for(score(state, IVARA, hero)) == "hostile")
            .then_some("Этот герой не может взять на себя поручение короны.");
    }
    if crown_holder(state) != Some(ARES_ID) || ares_unavailable(state) {
        return Some("Сейчас некому принять донесение от имени короны.");
    }
    audience_refusal(state, hero)
}
