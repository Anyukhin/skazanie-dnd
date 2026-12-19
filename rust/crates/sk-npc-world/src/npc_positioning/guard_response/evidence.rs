//! Обыск ничего не изымает. Обнаружение другой краденой вещи не превращает
//! неудачную попытку в успешную кражу у нынешнего пострадавшего.

use super::*;
use std::collections::BTreeSet;

#[derive(Debug, PartialEq, Eq)]
pub struct SearchEvidence {
    pub item_ids: Vec<String>,
    pub item_names: Vec<String>,
    pub witness_count: usize,
    pub kind: String,
}

/// У предмета должны совпасть держатель, точный идентификатор экземпляра и
/// запись выдачи. Название, описание и сходство с пропажей роли не играют.
/// В старых строках pickpocket был только itemName. Их нельзя использовать.
pub fn search_evidence(state: &Value, hero_id: &str, case_key: &str) -> Option<SearchEvidence> {
    let case = inquiry(state, hero_id).filter(|case| case.key == case_key)?;
    let hero = array(state.get("players")).iter().find(|p| p["id"] == hero_id)?;
    let bag = array(hero.get("inventory"));
    let found: BTreeSet<String> = array(state.get("economyLog")).iter().filter_map(|record| {
        if record["actorId"] != hero_id || record["id"].as_str()?.is_empty()
            || !matches!(record["type"].as_str(), Some("pickpocket" | "stolen_receipt"))
        {
            return None;
        }
        let id = record["itemId"].as_str().filter(|id| !id.is_empty())?;
        let mut items = bag.iter().filter(|item| item["id"] == id);
        let item = items.next()?;
        if items.next().is_some() || item["origin"] != "stolen" || item["quantity"].as_u64()? == 0 {
            return None;
        }
        Some(id.to_owned())
    }).collect();
    let item_names = found.iter().map(|id| {
        let item = bag.iter().find(|item| item["id"] == *id);
        let label = text(item.and_then(|entry| entry.get("name")), 120);
        if label.is_empty() { "Предмет без названия".to_owned() } else { label }
    }).collect();
    Some(SearchEvidence {
        item_ids: found.into_iter().collect(), item_names, witness_count: case.witness_count, kind: case.kind,
    })
}

/// При отсутствии подходящей карточки не даём возможности купить согласие.
pub fn incorruptible_guard(state: &Value, guard_id: &str) -> bool {
    social_npc(state, guard_id).filter(|npc| on_duty(npc)).is_none_or(|npc| {
        array(npc.get("tags")).iter().any(|tag| tag == "incorruptible")
            || sk_society::underworld::npc_is_incorruptible(state, npc)
    })
}

/// Повторное обращение к караулу после закрытия опроса. Подойти можно
/// только к живому стражу на открытом участке текущего этажа.
pub fn nearby_guard(state: &Value, actor_id: &str) -> Option<String> {
    if paused(state) || actor_id.is_empty() || !array(state.get("partyMemberIds")).iter().any(|id| id == actor_id)
        || !sk_society::law_and_order::guard_encounter_for(state).is_null()
    {
        return None;
    }
    let hero = array(state.get("players")).iter().find(|p| p["id"] == actor_id)?;
    if hero["alive"] == false || hero["hp"].as_i64()? <= 0 {
        return None;
    }
    let here = actor_position_of(state, hero)?;
    let location = scene_location_id(state);
    let map = scene_map(state)?;
    social_npcs(state).iter().filter(|npc| on_duty(npc)).filter_map(|npc| {
        let id = npc["id"].as_str()?;
        let at = observer_at(state, npc, &location)?;
        if !nearby(here, at) || !sees(state, &map, here, at)
            || array(state.get("merchants")).iter().any(|m| m["id"] == id)
        {
            return None;
        }
        Some((here.0.abs_diff(at.0) + here.1.abs_diff(at.1), id))
    }).min().map(|(_, id)| id.to_owned())
}
