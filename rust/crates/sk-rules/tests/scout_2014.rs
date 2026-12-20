//! Разведка и хижина 2014, с проверкой применения журнала.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct Fixed(i64);

impl Rng for Fixed {
    fn randint(&mut self, minimum: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok(self.0.clamp(minimum, maximum))
    }
}

fn initial(class: &str, spells: &[&str]) -> Value {
    let turn = json!({"action": true, "bonus_action": true, "reaction": false, "movement": true, "movement_spent": 0});
    let slots: Value = (1..=6)
        .map(|level| {
            (
                format!("spell_slots_{level}"),
                json!({"current": 3, "max": 3}),
            )
        })
        .collect();
    let cells: Vec<Value> = (0..200)
        .map(|i| json!({"x": i % 20, "y": i / 20, "type": "floor", "revealed": true}))
        .collect();
    json!({
        "sessionCode": "SCOUT", "ruleset_id": "dnd_5e_2014", "partyMemberIds": ["caster", "ally"],
        "players": [
            {"id": "caster", "x": 2, "y": 2, "characterClass": class, "level": 12, "hp": 100, "maxHp": 100, "armor": 12, "speed": 30, "proficiency": 4,
             "abilities": {"str": 14, "dex": 12, "con": 12, "int": 18, "wis": 18, "cha": 18},
             "inventory": [{"id": "pouch", "catalog_id": "srd_5_2_1:component-pouch", "component_pouch": true, "quantity": 1}],
             "knownSpellIds": spells, "preparedSpellIds": spells},
            {"id": "ally", "x": 2, "y": 3, "characterClass": "fighter", "level": 1, "hp": 100, "maxHp": 100, "armor": 12, "speed": 30, "inventory": []}
        ],
        "enemies": [{"id": "enemy", "x": 3, "y": 2, "hp": 100, "maxHp": 100, "armor": 12, "speed": 30, "alive": true}],
        "scene": {"turn": 1, "cells": cells},
        "mechanics": {"conditions": {}, "concentration": {}, "resources": {"caster": slots}, "combat": {
            "active": false, "round": 1, "active_index": 0,
            "initiative": [{"actor_id": "caster", "total": 20}, {"actor_id": "enemy", "total": 10}, {"actor_id": "ally", "total": 5}],
            "action_economy": {"caster": turn, "enemy": turn, "ally": turn}
        }}
    })
}

fn cast(id: &str, x: i64, y: i64) -> Value {
    json!({"command_type": "CastSpell", "command_id": format!("field-{id}"), "actor_id": "caster", "server_authoritative": true, "spell_id": id, "to": {"x": x, "y": y}})
}

fn resolve(state: &Value, command: &Value, fixed: i64) -> Result<(Vec<Value>, Value), Halt> {
    let context = Context::from_json(
        &json!({"serverAuthoritativeCombat": true, "allowedActorIds": [command["actor_id"]]}),
    );
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(fixed), "field"));
    let mut uuid = sequence_uuids("field");
    let Outcome::Committed(resolved) =
        api::resolve_command(command, state, &mut dice, &context, &mut uuid)?
    else {
        panic!("Неожиданная реакция")
    };
    let after = replay_events(state, &resolved.events).expect("повтор журнала");
    Ok((resolved.events, after))
}

fn reject(state: &Value, command: &Value, expected: &str) {
    match resolve(state, command, 1) {
        Err(Halt::Rule(error)) => assert_eq!(error.code, expected, "{command}"),
        Err(Halt::Fault(fault)) => panic!("Внутренняя ошибка: {fault:?}"),
        Ok((events, _)) => panic!("Ожидался отказ {expected}, получено: {events:?}"),
    }
}

fn action(id: &str, x: i64, y: i64) -> Value {
    json!({"command_type":"UseCombatAction","command_id":format!("act-{id}"),"actor_id":"caster","action_id":id,"server_authoritative":true,"to":{"x":x,"y":y}})
}
use sk_rules::resolve::spell::scout::view;
#[test]
fn eye_moves_without_revealing_the_map_and_respects_walls() {
    let mut state = initial("wizard", &["arcane-eye"]);
    state["scene"]["cells"][49]["revealed"] = json!(false);
    state["scene"]["cells"][50]["type"] = json!("wall");
    let (_, state) = resolve(&state, &cast("arcane-eye", 5, 2), 1).unwrap();
    assert!(view(&state, "ally").is_empty());
    assert!(view(&state, "caster")[0]["cells"]
        .as_array()
        .unwrap()
        .iter()
        .any(|q| q["x"] == 9. && q["y"] == 2.));
    reject(&state, &action("move-arcane-eye", 12, 2), "SCOUT_RANGE");
    reject(&state, &action("move-arcane-eye", 11, 2), "SCOUT_BLOCKED");
    let (_, mut state) = resolve(&state, &action("move-arcane-eye", 9, 2), 1).unwrap();
    assert_eq!(view(&state, "caster")[0]["x"], 9.);
    assert_eq!(state["scene"]["cells"][49]["revealed"], false);
    state["mechanics"]["concentration"] = json!({});
    assert!(view(&state, "caster").is_empty());
}
#[test]
fn hut_rejects_large_guests_and_ends_on_departure() {
    let mut state = initial("wizard", &["leomund-s-tiny-hut", "arcane-eye"]);
    let cmd = json!({"command_type":"CastSpell","command_id":"hut","actor_id":"caster","spell_id":"leomund-s-tiny-hut","target_ids":["caster"],"server_authoritative":true});
    state["players"][1]["size"] = json!("large");
    reject(&state, &cmd, "HUT_CAPACITY");
    state["players"][1]["size"] = json!("medium");
    let (_, state) = resolve(&state, &cmd, 1).unwrap();
    assert_eq!(view(&state, "caster").len(), 1);
    reject(&state, &cast("arcane-eye", 6, 2), "HUT_BARRIER");
    let (_,after)=resolve(&state,&json!({"command_type":"MoveActor","actor_id":"caster","command_id":"leave","to":{"x":2,"y":6},"server_authoritative":true}),1).unwrap();
    assert!(view(&after, "caster").is_empty());
}
#[test]
fn familiar_cost_and_private_senses() {
    let mut state = initial("wizard", &["find-familiar"]);
    let mut cmd = cast("find-familiar", 4, 2);
    cmd["spell_option"] = json!("owl");
    assert!(resolve(&state, &cmd, 1).is_err());
    state["players"][0]["inventory"]
        .as_array_mut()
        .unwrap()
        .push(
            json!({"id":"incense","catalog_id":"srd_5_2_1:material-familiar-incense","quantity":1}),
        );
    let (events, state) = resolve(&state, &cmd, 1).unwrap();
    assert!(events.iter().any(|e| e["event_type"] == "ItemConsumed"));
    assert!(view(&state, "caster")[0]["cells"].is_null());
    let (_, state) = resolve(&state, &action("see-familiar", 0, 0), 1).unwrap();
    assert!(view(&state, "ally").is_empty());
    assert!(view(&state, "caster")[0]["cells"].is_array());
    let (_, state) = resolve(&state, &action("dismiss-familiar", 0, 0), 1).unwrap();
    assert_eq!(view(&state, "caster")[0]["away"], true);
    let (_, state) = resolve(&state, &action("recall-familiar", 5, 2), 1).unwrap();
    assert_eq!(view(&state, "caster")[0]["x"], 5.);
}

fn advance(state: &Value, seconds: i64) -> Value {
    resolve(state,&json!({"command_type":"AdvanceTime","actor_id":"caster","amount":seconds,"unit":"second","command_id":format!("skip-{seconds}")}),1).unwrap().1
}

#[test]
fn scout_and_hut_follow_world_time() {
    let state = initial("wizard", &["arcane-eye", "leomund-s-tiny-hut"]);
    let (_, eye) = resolve(&state, &cast("arcane-eye", 4, 2), 1).unwrap();
    let before = sk_rules::world_clock::world_time_seconds(&eye);
    let (_, moved) = resolve(&eye, &action("move-arcane-eye", 5, 2), 1).unwrap();
    assert_eq!(
        sk_rules::world_clock::world_time_seconds(&moved) - before,
        6.
    );
    assert_eq!(view(&advance(&eye, 3599), "caster").len(), 1);
    assert!(view(&advance(&eye, 3600), "caster").is_empty());
    let (_,hut)=resolve(&state,&json!({"command_type":"CastSpell","command_id":"hut","actor_id":"caster","spell_id":"leomund-s-tiny-hut","target_ids":["caster"],"server_authoritative":true}),1).unwrap();
    assert_eq!(view(&advance(&hut, 28799), "caster").len(), 1);
    assert!(view(&advance(&hut, 28800), "caster").is_empty());
}

#[test]
fn outsider_cannot_enter_while_original_guest_can_return() {
    let mut state = initial("wizard", &["leomund-s-tiny-hut"]);
    state["enemies"][0]["x"] = json!(7);
    let (_,mut hut)=resolve(&state,&json!({"command_type":"CastSpell","command_id":"hut","actor_id":"caster","spell_id":"leomund-s-tiny-hut","target_ids":["caster"],"server_authoritative":true}),1).unwrap();
    hut["mechanics"]["combat"]["active"] = json!(true);
    hut["mechanics"]["combat"]["active_index"] = json!(1);
    let walk = |id: &str| json!({"command_type":"MoveActor","actor_id":id,"command_id":"enter","to":{"x":4,"y":2},"server_authoritative":true});
    reject(&hut, &walk("enemy"), "HUT_BARRIER");
    hut["mechanics"]["combat"]["active_index"] = json!(2);
    hut["players"][1]["x"] = json!(6);
    assert!(resolve(&hut, &walk("ally"), 1).is_ok());
}

#[test]
fn atlas_scout_stays_anchored_and_hut_collapses_on_world_exit() {
    let mut state = initial("wizard", &["arcane-eye", "leomund-s-tiny-hut"]);
    state["scene"]["location_id"] = json!("astohan-stormberg");
    state["mechanics"]["positions"] = json!({"caster":{"x":2,"y":2},"ally":{"x":2,"y":3}});
    let (_, eye) = resolve(&state, &cast("arcane-eye", 4, 2), 1).unwrap();
    let at = view(&eye, "caster")[0]["world"].clone();
    assert!((at["x"].as_f64().unwrap() - 1107.048).abs() < 0.001);
    let walk = json!({"command_type":"MoveActor","actor_id":"caster","command_id":"leave","world_walk":{"version":1,"path":[{"x":1104,"z":220}]}});
    let (_, moved) = resolve(&eye, &walk, 1).unwrap();
    assert_eq!(view(&moved, "caster")[0]["world"], at);
    let (_,hut)=resolve(&state,&json!({"command_type":"CastSpell","command_id":"hut","actor_id":"caster","spell_id":"leomund-s-tiny-hut","target_ids":["caster"],"server_authoritative":true}),1).unwrap();
    assert_eq!(view(&hut, "caster")[0]["world"]["z"], 224.);
    let (_, outside) = resolve(&hut, &walk, 1).unwrap();
    assert!(view(&outside, "caster").is_empty());
}
