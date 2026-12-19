//! Листы жителей по образцам приложения B «Бестиария» 2014.
//! Состояние закреплено за жителем, даже когда его смена кончилась.
use super::{Resident, CATALOG};
use crate::command::rules::rule_ids;
use crate::core::{command_with, command_with_rules, event_from};
use serde_json::{json, Value};
use sk_core::{js, Event};

/// Реестр пленных ограничен последними 60 записями. Для новых исходов
/// сохраняем статус в листе жителя, для прежних читаем сам реестр.
pub fn captive_status(state: &Value, id: &str) -> Option<&'static str> {
    let status = state["captives"]["captives"]
        .as_array()
        .into_iter()
        .flatten()
        .rev()
        .find(|c| c["npc_id"] == id)
        .and_then(|c| c["status"].as_str())
        .or_else(|| state["mechanics"]["resident_vitals"][id]["captive_status"].as_str());
    match status? {
        "held" => Some("held"),
        "handed_over" => Some("handed_over"),
        "released" => Some("released"),
        "dead" => Some("dead"),
        _ => None,
    }
}

/// Исход уже проверен и применён общим реестром пленных.
pub(crate) fn sync_captive(state: &mut Value, id: &str) {
    let Some(status) = captive_status(state, id) else {
        return;
    };
    let Some(v) = state
        .get_mut("mechanics")
        .and_then(|m| m.get_mut("resident_vitals"))
        .and_then(|entries| entries.get_mut(id))
    else {
        return;
    };
    v["captive_status"] = json!(status);
    if status == "dead" {
        v["hp"] = json!(0);
        v["dead"] = json!(true);
    }
}

pub fn alive(state: &Value, id: &str) -> bool {
    captive_status(state, id) != Some("dead")
        && state["mechanics"]["resident_vitals"][id]["hp"]
            .as_i64()
            .is_none_or(|hp| hp > 0)
}

pub fn is_guard(person: &Resident) -> bool {
    matches!(
        person.role.as_str(),
        "дозорный" | "дозорная" | "привратник" | "караульный" | "капитан портовой стражи"
    )
}

pub(crate) fn stat_block(kind: &str) -> Option<&'static Value> {
    let id = format!("dnd_5e_2014:monster:{kind}");
    sk_combat_base::dndsu_2014_content::default_dndsu_2014_content().ok()?["monsters"]
        .as_array()?
        .iter()
        .find(|row| row["id"] == id)
}

pub fn profile(state: &Value, r: &Resident) -> Value {
    let kind = match r.role.as_str() {
        "капитан портовой стражи" => "veteran",
        _ if is_guard(r) => "guard",
        "чародей" => "mage",
        _ => "commoner",
    };
    let Some(block) = stat_block(kind) else {
        return Value::Null;
    };
    let saved = &state["mechanics"]["resident_vitals"][&r.id];
    let max_hp = saved["max_hp"]
        .as_i64()
        .unwrap_or_else(|| js::safe_int(block["hit_points"].get("average"), 1))
        .max(1);
    let hp = if alive(state, &r.id) {
        saved["hp"].as_i64().unwrap_or(max_hp).clamp(0, max_hp)
    } else {
        0
    };
    json!({"id":r.id,"name":r.name,"role":r.role,"stat_block":kind,"ac":block["armor_class"]["value"],
        "hp":hp,"max_hp":max_hp,"abilities":block["abilities"]})
}

pub fn by_id(state: &Value, id: &str) -> Option<Value> {
    Some(profile(state, CATALOG.as_ref().ok()?.records.get(id)?))
}

pub(crate) fn damage(
    command: &Value,
    person: &Value,
    amount: i64,
    damage_type: &str,
    visible: bool,
) -> Value {
    let before = person["hp"].as_i64().unwrap_or_default();
    let after = (before - amount.max(0)).max(0);
    let source = command_with_rules(command, &[rule_ids::DAMAGE]);
    let source = command_with(
        &source,
        "visibility",
        json!(if visible {
            "specific_player"
        } else {
            "gm_only"
        }),
    );
    event_from(
        &source,
        "ResidentDamaged",
        Some(json!({"schema_version":1,"visible":visible,
        "target_id":person["id"],"npc_id":person["id"],"npc_name":person["name"],"world":person["world"],
        "hp_before":before,"hp_after":after,"max_hp":person["max_hp"],"dead":after==0,
        "amount":amount.max(0),"damage_type":damage_type})),
        Some(&json!([command["actor_id"]])),
    )
}

pub(crate) fn record(state: &mut Value, id: &str, hp: i64, max_hp: i64, world: &Value) {
    state["mechanics"]["resident_vitals"][id] =
        json!({"hp":hp,"max_hp":max_hp,"dead":hp==0,"world":world});
}

pub(crate) fn apply(state: &mut Value, event: &Event) {
    let p = &event.payload;
    let (Some(id), Some(hp), Some(max_hp)) = (
        p["target_id"].as_str(),
        p["hp_after"].as_i64(),
        p["max_hp"].as_i64(),
    ) else {
        return;
    };
    record(state, id, hp, max_hp, &p["world"]);
    if p["visible"] != true {
        return;
    }
    let Some(entry) = state["battleLog"].as_array_mut().and_then(|list| {
        list.iter_mut().rev().find(|row| {
            if p["source_event_id"].is_string() {
                row["id"] == p["source_event_id"] && row["type"] == "spell"
            } else {
                row["worldWeapon"] == true
                    && row["targetId"] == id
                    && row["actorId"].as_str() == event.actor_id.as_deref()
            }
        })
    }) else {
        return;
    };
    if entry["worldWeapon"] == true {
        entry["damage"] = p["amount"].clone();
    }
    let hits = js::array_mut(entry, "worldHits");
    if !hits.iter().any(|hit| hit["residentId"] == id) {
        hits.push(json!({"residentId":id,"damage":p["amount"],"hp":hp,"dead":hp==0,"position":p["world"]}));
    }
}

#[cfg(test)]
#[test]
fn every_resident_has_a_playable_profile() {
    let state = json!({});
    for r in CATALOG.as_ref().unwrap().records.values() {
        let p = profile(&state, r);
        assert!(p["hp"].as_i64().is_some_and(|n| n > 0), "{}", r.role);
        assert!(
            p["ac"].is_number()
                && p["abilities"]["dex"].is_number()
                && p["abilities"]["con"].is_number()
        );
        if r.role == "дозорная" {
            assert_eq!(p["hp"], 11);
            assert_eq!(p["ac"], 16);
        }
    }
}
