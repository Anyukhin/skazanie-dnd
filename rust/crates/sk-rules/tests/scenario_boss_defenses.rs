//! Главный противник сценария по сиду (этап В1) держит условные защиты
//! бестиария: «сопротивление / иммунитет к дробящему, колющему и рубящему
//! урону от немагических атак (кроме посеребрённого оружия)». Лист
//! (`sk_scenario::scenario_boss`) проходит проверку авторского NPC, боевая
//! форма несёт запись с условием, а урон её исполняет.

use serde_json::{json, Value};
use sk_rules::damage::damage_payload;
use sk_rules::normalize::normalize_campaign_state;

fn boss_state(monster: &str) -> (Value, Value) {
    let mechanics = sk_scenario::scenario_boss::boss_mechanics(monster, 7, "deadly", &["держится впереди".to_string()]).expect("лист противника");
    let npc = json!({ "id": format!("boss-{monster}"), "name": "Главный противник", "role": "хозяин логова", "mechanics": mechanics });
    let checked = sk_heroes::authored_npc::normalize_authored_npc_mechanics(Some(&mechanics)).expect("лист проходит проверку авторского NPC");
    let actor = sk_heroes::authored_npc::authored_npc_combatant(Some(&npc), Some(&checked), Some(&json!({ "x": 4, "y": 2 }))).expect("боевая форма");
    let hero = json!({
        "id": "hero", "character": "Испытатель", "role": "Воин · ур. 7", "hp": 72, "maxHp": 72, "armor": 18, "speed": 30, "x": 3, "y": 2,
        "abilities": { "str": 18, "dex": 14, "con": 16, "int": 10, "wis": 12, "cha": 10 },
    });
    let state = normalize_campaign_state(&json!({
        "state_version": 0, "sessionCode": "BOSS-DEFENSES", "ruleset_id": "dnd_5e_2014",
        "partyMemberIds": ["hero"], "players": [hero], "enemies": [actor.clone()],
        "scene": { "cells": (0..96).map(|i| json!({ "x": i % 12, "y": i / 12, "type": "floor", "revealed": true })).collect::<Vec<_>>() },
    }))
    .expect("состояние");
    (state, checked)
}

fn applied(state: &Value, target: &str, damage_type: &str, source: Value) -> Value {
    let payload = damage_payload(state, target, Some(&json!(20)), Some(&json!(damage_type)), None, Some(&source)).expect("урон");
    payload["applied_amount"].clone()
}

#[test]
fn conditional_resistance_of_the_book_survives_into_the_boss_sheet() {
    let (state, sheet) = boss_state("wight");
    let resistances = sheet["damage_resistances"].as_array().expect("сопротивления");
    assert!(resistances.contains(&json!("necrotic")));
    assert!(resistances.contains(&json!({ "types": ["bludgeoning", "piercing", "slashing"], "condition": "nonmagical-attacks-except-silvered" })), "{resistances:?}");
    let boss = "boss-wight";
    let plain = json!({ "kind": "weapon", "magical": false, "properties": [] });
    assert_eq!(applied(&state, boss, "slashing", plain.clone()), json!(10), "немагический меч режет вполсилы");
    assert_eq!(applied(&state, boss, "slashing", json!({ "kind": "weapon", "magical": true, "properties": [] })), json!(20), "магическое оружие — полностью");
    assert_eq!(applied(&state, boss, "slashing", json!({ "kind": "weapon", "magical": false, "properties": ["silvered"] })), json!(20), "посеребрённое — полностью");
    assert_eq!(applied(&state, boss, "fire", plain), json!(20), "условие касается только трёх видов оружейного урона");
    assert_eq!(applied(&state, boss, "necrotic", json!({ "kind": "spell" })), json!(10), "безусловное сопротивление — как прежде");
}

#[test]
fn conditional_immunity_of_the_book_survives_into_the_boss_sheet() {
    let (state, sheet) = boss_state("werewolf");
    assert_eq!(sheet["damage_immunities"], json!([{ "types": ["bludgeoning", "piercing", "slashing"], "condition": "nonmagical-attacks-except-silvered" }]));
    let boss = "boss-werewolf";
    assert_eq!(applied(&state, boss, "piercing", json!({ "kind": "weapon", "magical": false, "properties": [] })), json!(0));
    assert_eq!(applied(&state, boss, "piercing", json!({ "kind": "weapon", "magical": false, "properties": ["silvered"] })), json!(20));
}

#[test]
fn authored_sheet_refuses_a_conditional_entry_it_cannot_execute() {
    let (_, sheet) = boss_state("vampire-spawn");
    for broken in [json!({ "types": ["slashing"], "condition": "unless-blessed" }), json!({ "types": ["sound"], "condition": "nonmagical-attacks" }), json!({ "types": [], "condition": "nonmagical-attacks" })] {
        let mut bad = sheet.clone();
        bad["damage_resistances"] = json!([broken]);
        let error = sk_heroes::authored_npc::normalize_authored_npc_mechanics(Some(&bad)).expect_err("запись без исполнимого условия отклоняется");
        assert!(error.to_string().contains("damage_resistances[0] имеет недопустимое значение"), "{error}");
    }
}
