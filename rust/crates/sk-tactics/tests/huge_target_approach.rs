//! Подход героя к огромному врагу, к опорной клетке которого нет входа.
//! Великан (3×3) занял угол комнаты целиком: опорная клетка — в самом углу, и
//! путь к ней не строится. Прежде автотактика героя на этом заканчивала ход,
//! хотя свободные клетки вокруг тела досягаемы, — бой с главным противником
//! вставал на 30 раундов (стенд В1, «Чаша Пепельного Сада», сид 2: слуги
//! великана к тому же заняли выход из переулка, путь сквозь них стоит вдвое).
//! Теперь герой идёт к ближайшей свободной клетке вокруг тела, а если одного
//! движения не хватает ни на шаг, берёт Рывок и после него сближается.

use serde_json::{json, Value};
use sk_rules::normalize::normalize_campaign_state;
use sk_tactics::party_tactics::plan_hero_combat_command;

fn sword() -> Value {
    json!({ "id": "item-sword", "catalog_id": "srd_5_2_1:longsword", "name": "Длинный меч", "quantity": 1, "type": "weapon", "equipped": true,
        "combat": { "kind": "melee", "ability": "str", "damage": "1d8", "damageType": "slashing", "normalRange": 5 } })
}

fn hero(id: &str) -> Value {
    json!({ "id": id, "character": id, "hp": 30, "maxHp": 30, "speed": 30,
        "abilities": { "str": 14, "dex": 12, "con": 12, "int": 10, "wis": 10, "cha": 10 }, "inventory": [sword()] })
}

/// Комната 4×4 (y 0–3), из её южного края (3, 3) — коридор шириной в клетку
/// x = 3, y 4–13, со стенами по бокам.
fn room_and_corridor() -> Value {
    let mut cells = Vec::new();
    for y in 0..4 {
        for x in 0..4 {
            let edge = if y == 3 && x != 3 { "s" } else { "" };
            cells.push(json!({ "x": x, "y": y, "type": "floor", "revealed": true, "edge_mask": edge }));
        }
    }
    for y in 4..14 {
        cells.push(json!({ "x": 3, "y": y, "type": "floor", "revealed": true, "edge_mask": "ew" }));
    }
    Value::Array(cells)
}

/// Великан в углу (0, 0)–(2, 2); `runner` — герой в коридоре, `crowd` —
/// союзники, стоящие в коридоре между ним и комнатой.
fn giant_battle(runner_at: (i64, i64), crowd: &[(&str, i64, i64)], economy: Option<Value>) -> Value {
    let giant = json!({ "id": "giant", "name": "Великан", "hp": 105, "maxHp": 105, "armor": 13, "speed": 40, "size": "huge",
        "footprint": { "version": 1, "size": 3 }, "attackBonus": 8, "damageDice": 8, "damageBonus": 5,
        "action_profiles": [{ "id": "club", "name": "Дубина", "kind": "melee", "attack_modifier": 8, "damage_expression": "3d8+5", "damage_type": "bludgeoning", "range_feet": 10 }] });
    let mut players = vec![hero("runner")];
    let mut positions = json!({ "giant": { "x": 0, "y": 0 }, "runner": { "x": runner_at.0, "y": runner_at.1 } });
    for (id, x, y) in crowd {
        players.push(hero(id));
        positions[*id] = json!({ "x": x, "y": y });
    }
    let mut members: Vec<Value> = players.iter().map(|player| player["id"].clone()).collect();
    members.sort_by_key(|id| id != "runner");
    let mut combat = json!({ "active": true, "round": 2, "initiative": [{ "actor_id": "runner", "total": 20 }], "active_index": 0 });
    if let Some(economy) = economy {
        combat["action_economy"] = json!({ "runner": economy });
    }
    normalize_campaign_state(&json!({
        "sessionCode": "GIANT",
        "partyMemberIds": members,
        "activePlayerId": "runner",
        "scene": { "title": "Логово", "location": "Логово", "cells": room_and_corridor() },
        "players": players,
        "enemies": [giant],
        "mechanics": { "positions": positions, "combat": combat },
    }))
    .expect("состояние боя")
}

fn step_of(state: &Value) -> (String, Value) {
    let step = plan_hero_combat_command(state, "runner").expect("шаг");
    (step.command["command_type"].as_str().unwrap_or_default().to_string(), step.command)
}

#[test]
fn hero_far_from_a_cornered_giant_walks_towards_its_body() {
    // До угла не меньше двух ходов: опорная клетка (0, 0) недосягаема, но
    // клетки вокруг тела — (3, 0)…(3, 3), (0, 3)…(2, 3) — свободны.
    let (kind, command) = step_of(&giant_battle((3, 13), &[], None));
    assert_eq!(kind, "MoveActor", "{command}");
    assert_eq!(command["to"], json!({ "x": 3, "y": 7 }), "шесть клеток по коридору к комнате");
}

#[test]
fn hero_next_to_the_giant_attacks_as_before() {
    // В (3, 2) до границы круглого тела (√5 − 1) × 5 футов, больше пяти.
    let (kind, command) = step_of(&giant_battle((3, 2), &[], None));
    assert_eq!(kind, "MoveActor", "{command}");
    assert_eq!(command["to"], json!({ "x": 3, "y": 1 }));
    // Напротив центра до границы ровно пять футов.
    let (kind, command) = step_of(&giant_battle((3, 1), &[], None));
    assert_eq!(kind, "MakeAttack", "{command}");
    assert_eq!(command["target_id"], json!("giant"));
}

#[test]
fn hero_behind_a_crowd_dashes_and_then_closes_in() {
    // Союзники на трёх клетках перед героем: путь сквозь них стоит вдвое, и
    // тридцати футов не хватает, чтобы встать на свободную клетку дальше.
    let crowd = [("ally-a", 3, 12), ("ally-b", 3, 11), ("ally-c", 3, 10)];
    let (kind, command) = step_of(&giant_battle((3, 13), &crowd, None));
    assert_eq!(kind, "UseCombatAction", "{command}");
    assert_eq!(command["action_id"], json!("dash"));

    // После Рывка: действие потрачено, движение удвоено — герой сближается.
    let dashed = json!({ "action": false, "bonus_action": true, "reaction": true, "movement": true, "movement_spent": 0, "movement_bonus": 30,
        "attacks_used": 0, "attacks_allowed": 1, "action_economy_version": 2 });
    let (kind, command) = step_of(&giant_battle((3, 13), &crowd, Some(dashed)));
    assert_eq!(kind, "MoveActor", "{command}");
    let to = command["to"]["y"].as_i64().expect("y");
    assert!(to < 10, "встал за союзниками, ближе к великану: {command}");
}

#[test]
fn hero_without_dash_need_does_not_waste_the_action() {
    // Свободная клетка в пределах одного движения есть — Рывок не нужен.
    let crowd = [("ally-a", 3, 12)];
    let (kind, command) = step_of(&giant_battle((3, 13), &crowd, None));
    assert_eq!(kind, "MoveActor", "{command}");
}

#[test]
fn turn_plan_stops_before_an_ally_at_the_movement_limit() {
    // Последняя клетка в пределах 30 футов занята. На проход и выход
    // за спину союзника движения не хватает.
    let mut state = giant_battle((3, 13), &[("ally", 3, 7)], None);
    state["enemies"][0]["footprint"]["size"] = json!(1);
    state["enemies"][0]["size"] = json!("medium");
    state["mechanics"]["positions"]["giant"] = json!({"x":3, "y":4});
    let plan = sk_tactics::party_tactics::plan_hero_turn(&state, "runner").expect("ход");
    assert_eq!(plan.commands[0]["command_type"], "MoveActor");
    assert_eq!(plan.commands[0]["to"], json!({ "x": 3, "y": 8 }));
    assert_eq!(plan.commands[1]["command_type"], "EndTurn");
}
