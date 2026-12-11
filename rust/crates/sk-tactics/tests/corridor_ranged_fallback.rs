//! Тактика героя в устье прохода: враг стоит у выхода из коридора, а
//! единственную клетку рядом с ним занимает лежащий союзник. Надетым мечом
//! до врага не дотянуться и подойти некуда; прежде герой лишь заканчивал
//! ход, и бой вставал навсегда (прогон В1, «Пепельный сад», сид 3). Теперь
//! герой берёт в руки метательное или стрелковое оружие из мешка и бросает
//! его — по прогнозу и проверке команды сервером.

use serde_json::{json, Value};
use sk_rules::normalize::normalize_campaign_state;
use sk_tactics::party_tactics::plan_hero_combat_command;

fn sword() -> Value {
    json!({ "id": "item-sword", "catalog_id": "srd_5_2_1:longsword", "name": "Длинный меч", "quantity": 1, "type": "weapon", "equipped": true,
        "combat": { "kind": "melee", "ability": "str", "damage": "1d8", "damageType": "slashing", "normalRange": 5 } })
}

fn javelins() -> Value {
    json!({ "id": "item-javelin", "catalog_id": "srd_5_2_1:javelin", "name": "Дротик", "quantity": 4, "type": "weapon", "equipped": false,
        "combat": { "kind": "melee", "ability": "str", "damage": "1d6", "damageType": "piercing", "normalRange": 5, "properties": ["thrown"],
            "modes": [
                { "id": "melee", "kind": "melee", "ability": "str", "damage": "1d6", "damageType": "piercing", "normalRange": 5 },
                { "id": "thrown", "kind": "ranged", "ability": "str", "damage": "1d6", "damageType": "piercing", "normalRange": 30, "longRange": 120, "thrown": true }
            ] } })
}

/// Зал 10×4 (y 0–3), южная стена зала везде, кроме устья (5, 3); коридор
/// шириной в клетку — x = 5, y 4–9, со стенами по бокам.
fn hall_and_corridor() -> Value {
    let mut cells = Vec::new();
    for y in 0..4 {
        for x in 0..10 {
            let edge = if y == 3 && x != 5 { "s" } else { "" };
            cells.push(json!({ "x": x, "y": y, "type": "floor", "revealed": true, "edge_mask": edge }));
        }
    }
    for y in 4..10 {
        cells.push(json!({ "x": 5, "y": y, "type": "floor", "revealed": true, "edge_mask": "ew" }));
    }
    Value::Array(cells)
}

fn hero(id: &str, hp: i64, inventory: Value) -> Value {
    json!({ "id": id, "character": id, "hp": hp, "maxHp": 12, "speed": 30,
        "abilities": { "str": 14, "dex": 12, "con": 12, "int": 10, "wis": 10, "cha": 10 }, "inventory": inventory })
}

fn corridor_battle(active: &str, thrower_inventory: Value) -> Value {
    let boss = json!({ "id": "boss", "name": "boss", "hp": 40, "maxHp": 40, "armor": 13, "speed": 30, "attackBonus": 4, "damageDice": 8, "damageBonus": 2,
        "action_profiles": [{ "id": "claw", "name": "Коготь", "kind": "melee", "attack_modifier": 4, "damage_expression": "1d8+2", "damage_type": "slashing", "range_feet": 5 }] });
    normalize_campaign_state(&json!({
        "sessionCode": "CORRIDOR",
        "partyMemberIds": ["fallen", "fighter", "thrower"],
        "activePlayerId": active,
        "scene": { "title": "Логово", "location": "Склеп", "cells": hall_and_corridor() },
        "players": [hero("fallen", 0, json!([sword()])), hero("fighter", 12, json!([sword()])), hero("thrower", 12, thrower_inventory)],
        "enemies": [boss],
        "mechanics": {
            "positions": { "boss": { "x": 5, "y": 3 }, "fallen": { "x": 5, "y": 4 }, "fighter": { "x": 5, "y": 5 }, "thrower": { "x": 5, "y": 6 } },
            "combat": { "active": true, "round": 2, "initiative": [], "active_index": 0 },
            "conditions": { "fallen": [{ "id": "unconscious" }, { "id": "prone", "source_actor": "boss" }] },
            "death": { "saving_throws": { "fallen": { "successes": 0, "failures": 0, "stable": true, "recovery_minutes_remaining": 57 } } }
        },
    }))
    .expect("состояние боя")
}

#[test]
fn hero_behind_a_fallen_ally_takes_up_a_javelin_and_then_throws_it() {
    // Дротик в мешке: по правилам его сначала берут в руки — это действие.
    let state = corridor_battle("thrower", json!([sword(), javelins()]));
    let step = plan_hero_combat_command(&state, "thrower").expect("шаг");
    assert_eq!(step.command["command_type"], "ChangeWeapon", "герой обязан взять дротик: {}", step.command);
    assert_eq!(step.command["item_id"], "item-javelin");

    // Следующий ход: дротик в руке — его бросают, а не колют.
    let mut armed = state.clone();
    for item in armed["players"][2]["inventory"].as_array_mut().expect("мешок") {
        let javelin = item["id"] == "item-javelin";
        item["equipped"] = json!(javelin);
    }
    let step = plan_hero_combat_command(&armed, "thrower").expect("шаг");
    assert_eq!(step.command["command_type"], "MakeAttack", "герой обязан бросить дротик: {}", step.command);
    assert_eq!(step.command["target_id"], "boss");
    assert_eq!(step.command["item_id"], "item-javelin");
    assert_eq!(step.command["attack_mode"], "thrown");
}

#[test]
fn without_anything_to_throw_the_hero_does_not_attack() {
    let state = corridor_battle("fighter", json!([sword()]));
    let step = plan_hero_combat_command(&state, "fighter").expect("шаг");
    assert_ne!(step.command["command_type"], "MakeAttack", "мечом через лежащего не достать: {}", step.command);
    assert_ne!(step.command["command_type"], "MoveActor", "встать на лежащего нельзя: {}", step.command);
}

#[test]
fn the_equipped_weapon_keeps_priority_when_it_reaches() {
    // Тот же метатель вплотную к врагу бьёт мечом, а не бросает.
    let mut state = corridor_battle("thrower", json!([sword(), javelins()]));
    state["mechanics"]["positions"]["fallen"] = json!({ "x": 5, "y": 6 });
    state["mechanics"]["positions"]["thrower"] = json!({ "x": 5, "y": 4 });
    let step = plan_hero_combat_command(&state, "thrower").expect("шаг");
    assert_eq!(step.command["command_type"], "MakeAttack", "{}", step.command);
    assert_eq!(step.command["item_id"], "item-sword");
    assert!(step.command.get("attack_mode").is_none_or(Value::is_null));
}

fn crossbow() -> Value {
    json!({ "id": "item-crossbow", "catalog_id": "srd_5_2_1:light-crossbow", "name": "Лёгкий арбалет", "quantity": 1, "type": "weapon", "equipped": false,
        "combat": { "kind": "ranged", "ability": "dex", "damage": "1d8", "damageType": "piercing", "normalRange": 80, "longRange": 320, "ammunition": true, "twoHanded": true,
            "properties": ["ammunition", "loading", "two-handed"] } })
}

fn bolts() -> Value {
    json!({ "id": "item-bolts", "catalog_id": "srd_5_2_1:bolts-20", "name": "Арбалетные болты, 20 штук", "quantity": 1, "type": "other" })
}

#[test]
fn a_crossbow_is_taken_up_only_with_bolts_in_the_pack() {
    let empty = corridor_battle("thrower", json!([sword(), crossbow()]));
    let step = plan_hero_combat_command(&empty, "thrower").expect("шаг");
    assert_ne!(step.command["command_type"], "ChangeWeapon", "арбалет без болтов не берут: {}", step.command);

    let loaded = corridor_battle("thrower", json!([sword(), crossbow(), bolts()]));
    let step = plan_hero_combat_command(&loaded, "thrower").expect("шаг");
    assert_eq!(step.command["command_type"], "ChangeWeapon", "{}", step.command);
    assert_eq!(step.command["item_id"], "item-crossbow");
}
