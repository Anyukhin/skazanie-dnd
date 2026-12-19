//! Только первое открытие создаёт снимок вещей. Дальше источник истины —
//! журнал контейнеров, включая пустые. Атлас проверяем при каждом обращении.
use crate::core::{command_with, event_from};
use crate::pause::{rule, Flow, Interrupt, Step};
use crate::resolve::Resolve;
use crate::validate::Validation;
use serde::Deserialize;
use serde_json::{json, Value};
use sk_director::loot_containers as loot;
use sk_economy::item_instances::create_item_instance;
use std::collections::HashMap;
use std::sync::LazyLock;

pub const COMMAND: &str = "OpenWorldChest";
const FILE: &str = "data/world-chests-2014.json";
const POLICY: &str = "skazanie:world-chests-v1";

#[derive(Deserialize)]
struct Catalog {
    chests: Vec<Chest>,
}
#[derive(Deserialize)]
struct Chest {
    id: String,
    name: String,
    x: f64,
    z: f64,
    floor: u8,
    locked: bool,
    items: Vec<Stock>,
    #[serde(skip)]
    instances: Vec<Value>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Stock {
    catalog_id: String,
    quantity: u16,
}

fn parse(text: &str) -> Result<HashMap<String, Chest>, String> {
    let catalog: Catalog = serde_json::from_str(text).map_err(|e| e.to_string())?;
    let mut result = HashMap::new();
    for mut c in catalog.chests {
        if !c.id.starts_with("world-chest-")
            || c.id.len() > 120
            || !c.id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            || result.contains_key(&c.id)
            || c.name.trim().is_empty()
            || c.name.chars().count() > 160
            || !(3.0..=1597.0).contains(&c.x)
            || !(3.0..=1021.0).contains(&c.z)
            || c.floor > 1
            || c.items.is_empty() != c.locked
            || c.items.len() > loot::MAX_LOOT_LINES
        {
            return Err(format!("{} — неверная запись сундука", c.id));
        }
        for (i, s) in c.items.iter().enumerate() {
            let item=create_item_instance(Some(&json!({
                "instanceId":format!("{}:{i}",c.id),"catalogId":s.catalog_id,"quantity":s.quantity,"lootable":true,
                "owner":{"kind":"container","actor_id":c.id},
                "origin":{"kind":"found","source_id":c.id}
            }))).map_err(|e|format!("{} — {}: {}",c.id,s.catalog_id,e))?;
            if !sk_items::item_catalog::catalog_item(&s.catalog_id)
                .is_some_and(|entry| entry["manifest_section"] == "practical-gear")
                || item["snapshot"]["requires_attunement"] == true
            {
                return Err(format!("{} — недопустимый предмет {}", c.id, s.catalog_id));
            }
            c.instances.push(item);
        }
        result.insert(c.id.clone(), c);
    }
    if result.is_empty() {
        return Err("Пустая ведомость сундуков".into());
    }
    Ok(result)
}

static CHESTS: LazyLock<Result<HashMap<String, Chest>, String>> = LazyLock::new(|| {
    std::fs::read_to_string(sk_core::data_root::join(FILE))
        .map_err(|e| e.to_string())
        .and_then(|s| parse(&s))
        .map_err(|e| format!("{FILE}: {e}"))
});
pub fn check_world_chests() -> Result<(), String> {
    CHESTS.as_ref().map(|_| ()).map_err(Clone::clone)
}
fn chest(id: &Value) -> Option<&'static Chest> {
    CHESTS.as_ref().ok()?.get(id.as_str()?)
}

pub(crate) fn reachable(state: &Value, actor: &str, id: &Value) -> bool {
    let Some(c) = chest(id) else { return false };
    !c.locked
        && !sk_core::game::combat_active(state)
        && sk_scenario::protected_npcs::astohan_adventure(state)
        && state["partyMemberIds"]
            .as_array()
            .is_some_and(|ids| ids.iter().any(|id| id == actor))
        && crate::geometry::stormberg::near_world_chest(state, actor, c.x, c.z, c.floor)
}

pub(crate) fn validate(v: &mut Validation<'_>) -> Step {
    let actor = v.command["actor_id"].as_str().unwrap_or_default();
    if !v.context.is_admin()
        && !v
            .context
            .get("allowedActorIds")
            .and_then(Value::as_array)
            .is_some_and(|ids| ids.iter().any(|id| id == actor))
    {
        return Err(rule(
            "Открывать сундук можно только своим героем.",
            "ACTOR_FORBIDDEN",
        ));
    }
    let id = &v.command["container_id"];
    if chest(id).is_some_and(|c| c.locked) {
        return Err(rule("Сундук заперт.", "WORLD_CHEST_LOCKED"));
    }
    if !reachable(v.state, actor, id) {
        return Err(rule(
            "Подойдите к сундуку вне боя.",
            "LOOT_CONTAINER_OUT_OF_REACH",
        ));
    }
    if loot::loot_container_for(v.state, Some(id)).is_some() {
        return Err(rule("Сундук уже открыт.", "WORLD_CHEST_ALREADY_OPEN"));
    }
    v.command["house_rule_id"] = json!(POLICY);
    Ok(())
}

pub(crate) fn open(r: &mut Resolve<'_>) -> Flow {
    let c = chest(&r.command["container_id"])
        .ok_or_else(|| rule::<Interrupt>("Сундук не найден.", "LOOT_CONTAINER_NOT_FOUND"))?;
    let payload = json!({"schema_version":1,"policy_id":POLICY,"request_fingerprint":r.command["request_fingerprint"],
        "container":{"id":c.id,"kind":"cache","location_id":"world-chests","name":c.name,"items":c.instances}});
    let source = command_with(&r.command, "visibility", json!("specific_player"));
    let mut event = event_from(
        &source,
        "LootContainerCreated",
        Some(payload),
        Some(&json!([r.command["actor_id"]])),
    );
    event["event_schema_version"] = json!(1);
    r.events.push(event);
    Ok(())
}

pub fn for_viewer(state: &Value, actor_id: &str) -> Vec<Value> {
    let mut cards = Vec::new();
    if actor_id.is_empty()
        || !state["partyMemberIds"]
            .as_array()
            .is_some_and(|ids| ids.iter().any(|id| id == actor_id))
    {
        return cards;
    }
    for c in state["loot_containers"]["containers"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| loot::is_world_chest(c))
    {
        let mut card = json!({"id":c["id"],"name":c["name"],"status":c["status"]});
        if reachable(state, actor_id, &c["id"]) {
            card["items"] = Value::Array(
                c["items"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|item| loot::loot_item_for_viewer(item).ok())
                    .collect(),
            );
        }
        cards.push(card);
    }
    cards
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_corrupt_stock_and_duplicate_ids() {
        let c = json!({"id":"world-chest-test","name":"Сундук","x":100,"z":200,"floor":0,"locked":false,
          "items":[{"catalog_id":"srd_5_2_1:torch","quantity":1}]});
        let read = |v: Value| parse(&json!({"chests":v}).to_string());
        assert!(read(json!([c])).is_ok());
        assert!(read(json!([c, c])).is_err());
        for (path, bad) in [
            ("/locked", json!(true)),
            ("/floor", json!(2)),
            ("/items/0/catalog_id", json!("unknown")),
            ("/items/0/quantity", json!(0)),
        ] {
            let mut broken = c.clone();
            *broken.pointer_mut(path).unwrap() = bad;
            assert!(read(json!([broken])).is_err(), "{path}");
        }
    }

    #[test]
    fn palace_wall_blocks_the_hand_but_the_open_door_does_not() {
        let mut state = json!({"partyMemberIds":["hero"],"players":[{"id":"hero","hp":20,"maxHp":20}],
          "scene":{"location_id":"astohan-stormberg"},"mechanics":{"positions":{"hero":{"world":{"location_id":"astohan-stormberg","x":1104,"z":200.8}}}}});
        let near = crate::geometry::stormberg::near_world_chest;
        assert!(near(&state, "hero", 1104., 199.2, 0));
        state["mechanics"]["positions"]["hero"]["world"]["x"] = json!(1102);
        assert!(near(&state, "hero", 1102., 201.3, 0));
        assert!(!near(&state, "hero", 1102., 199.2, 0));
    }
}
