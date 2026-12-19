//! PHB 2014. Личная память собеседника и исходный журнал.

use serde_json::{json, Value};
use sk_core::game;
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::{apply_game_event, replay_events};
use sk_rules::resolve::{api, Resolved};
use sk_rules::spells::modify_memory::choices;

struct Fixed(i64);

impl Rng for Fixed {
    fn randint(&mut self, min: i64, max: i64) -> Result<i64, DiceError> {
        Ok(self.0.clamp(min, max))
    }
}

fn battle(spell: &str) -> Value {
    let cells: Vec<_> = (0..112)
        .map(|i| json!({ "x": i % 16, "y": i / 16, "type": "floor", "revealed": true }))
        .collect();
    let abilities = json!({ "str": 10, "dex": 10, "con": 10, "int": 10, "wis": 10, "cha": 10 });
    let foe = |id: &str, x: i64| {
        json!({
            "id": id, "name": id, "creature_type": "humanoid", "hp": 40, "maxHp": 40, "armor": 12, "speed": 30,
            "abilities": abilities, "x": x, "y": 3, "alive": true, "attackBonus": 4, "damageDice": 4, "damageBonus": 1, "attackRange": 5
        })
    };
    let mut slots = json!({});
    for level in 1..=6 {
        slots[format!("spell_slots_{level}")] = json!({ "current": 1, "max": 1 });
    }
    let economy = json!({ "action": true, "bonus_action": true, "reaction": true, "movement": true, "movement_spent": 0 });
    let class = if matches!(spell, "command" | "bane") {
        "cleric"
    } else {
        "wizard"
    };
    json!({
        "sessionCode": "CONTROL-PHB", "ruleset_id": "dnd_5e_2014", "partyMemberIds": ["mage"],
        "players": [{
            "id": "mage", "character": "Зоя", "characterClass": class, "level": 12,
            "hp": 60, "maxHp": 60, "armor": 14, "speed": 30, "proficiency": 4,
            "abilities": { "str": 10, "dex": 10, "con": 10, "int": 18, "wis": 18, "cha": 10 },
            "knownSpellIds": [spell], "preparedSpellIds": [spell], "x": 1, "y": 3,
            "inventory": [{ "id": "pouch", "catalog_id": "srd_5_2_1:component-pouch", "quantity": 1, "component_pouch": true }]
        }],
        "enemies": [foe("first", 2), foe("second", 4)],
        "scene": { "turn": 1, "title": "Площадь", "location": "square", "cells": cells },
        "mechanics": { "resources": { "mage": slots }, "combat": {
            "active": true, "round": 1, "active_index": 0, "initiative": [
                { "actor_id": "mage", "total": 25 }, { "actor_id": "first", "total": 20 }, { "actor_id": "second", "total": 15 }
            ],
            "action_economy": { "mage": economy, "first": economy, "second": economy }
        } }
    })
}

fn cast(spell: &str, level: i64, targets: &[&str]) -> Value {
    json!({
        "command_type": "CastSpell", "actor_id": "mage", "command_id": "cast", "server_authoritative": true, "spell_id": spell,
        "slot_level": level, "target_id": targets.first(), "target_ids": targets
    })
}

fn end(actor: &str) -> Value {
    json!({ "command_type": "EndTurn", "actor_id": actor, "command_id": format!("end-{actor}"), "server_authoritative": true })
}

fn damage(target: &str, kind: &str) -> Value {
    json!({ "command_type": "ApplyDamage", "command_id": format!("hit-{target}-{kind}"), "actor_id": "mage", "target_id": target, "target_ids": [target], "amount": 1, "damage_type": kind })
}

fn resolve(state: &Value, command: &Value, face: i64) -> Result<Resolved, Halt> {
    let context =
        Context::from_json(&json!({ "serverAuthoritativeCombat": true, "isAdmin": true }));
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(face), "control"));
    let mut ids = sequence_uuids("control");
    match api::resolve_command(command, state, &mut dice, &context, &mut ids)? {
        Outcome::Committed(result) => Ok(result),
        Outcome::Pending { .. } => panic!("Неожиданное окно реакции для {command}"),
    }
}

fn step(state: &mut Value, command: Value, face: i64) -> Vec<Value> {
    let result =
        resolve(state, &command, face).unwrap_or_else(|error| panic!("{command}: {error:?}"));
    *state = replay_events(state, &result.events).expect("события команды");
    result.events
}

fn rejects(state: &Value, command: Value, code: &str) {
    match resolve(state, &command, 1) {
        Err(Halt::Rule(error)) => assert_eq!(error.code, code, "{command}"),
        result => panic!("Ожидался отказ {code} для {command}, получено {result:?}"),
    }
}

fn encounter(id: &str, combat: bool) -> Value {
    let mut state = battle("modify-memory");
    state["scene"]["location_id"] = json!("hall");
    state["social"] = json!({"npcs":[{"id":id,"name":"Гость","location_id":"hall","visibility":"party","available":true}],
        "conversations":[{"id":"talk","npc_id":id,"hero_id":"mage","player_message":"Когда прибыл обоз?","npc_reply":"На рассвете.",
            "recorded_at_minutes":0,"visibility":"specific_player"}]});
    if !combat {
        state["mechanics"]["combat"] = json!({"active":false});
        state["enemies"] = json!([]);
        state["npc_world"] = json!({"placements":[{"npc_id":id,"location_id":"hall","x":2,"y":3}]});
    }
    state
}

fn memory(id: &str, slot: i64) -> Value {
    sk_core::js::spread(
        &cast("modify-memory", slot, &[id]),
        json!({"memory_mode":"replace","memory_event_id":"talk","memory_text":"Обоз прибыл на закате."}),
    )
}

#[test]
fn one_exchange_is_changed_only_for_the_listener_and_restored() {
    let mut state = encounter("visitor", false);
    let initial = state.clone();
    let events = step(&mut state, memory("visitor", 5), 1);
    assert_eq!(
        state["modifiedMemories"][0]["text"],
        "Обоз прибыл на закате."
    );
    assert_eq!(
        state["social"]["conversations"][0]["npc_reply"],
        "На рассвете."
    );
    assert_eq!(
        state["mechanics"]["resources"]["mage"]["spell_slots_5"]["current"],
        0
    );
    assert!(!game::combat_active(&state));
    assert!(!game::has_condition(&state, "visitor", "charmed"));
    assert_eq!(state, replay_events(&initial, &events).unwrap());
    assert!(
        events
            .iter()
            .any(|e| e["event_type"] == "SpellSavingThrowResolved"
                && e["payload"]["mode"] == "normal")
    );
    assert!(events
        .iter()
        .filter(|e| e.to_string().contains("на закате"))
        .all(|e| e["visibility"] == "gm_only"));
    state["players"][0]["preparedSpellIds"] = json!(["remove-curse"]);
    state["players"][0]["knownSpellIds"] = json!(["remove-curse"]);
    let mut cure = cast("remove-curse", 3, &["visitor"]);
    cure["command_id"] = json!("restore");
    step(&mut state, cure, 1);
    assert_eq!(state["modifiedMemories"], json!([]));
    assert_eq!(
        state["social"]["conversations"][0]["npc_reply"],
        "На рассвете."
    );
}

#[test]
fn private_or_unrecorded_sources_cannot_be_forged_and_expiration_is_inclusive() {
    let mut state = encounter("visitor", false);
    for (minute, second, slot, allowed) in [
        (1440, 0, 5, true),
        (1440, 1, 5, false),
        (1440, 1, 6, true),
        (10080, 0, 6, true),
        (10080, 1, 6, false),
    ] {
        state["mechanics"]["world_time"] =
            json!({"elapsed_minutes":minute,"second_remainder":second});
        if allowed {
            assert!(
                resolve(&state, &memory("visitor", slot), 1).is_ok(),
                "{minute} {second} {slot}"
            );
        } else {
            rejects(&state, memory("visitor", slot), "INVALID_SPELL_MEMORY");
        }
    }
    state["mechanics"]["world_time"] = json!({"elapsed_minutes":0});
    for (field, bad) in [
        ("hero_id", json!("other")),
        ("id", json!("forged")),
        ("recorded_at_minutes", Value::Null),
        ("recorded_at_minutes", json!(30)),
    ] {
        let mut bad_state = state.clone();
        bad_state["social"]["conversations"][0][field] = bad;
        rejects(&bad_state, memory("visitor", 5), "INVALID_SPELL_MEMORY");
    }
    let mut wrong = memory("visitor", 5);
    wrong["memory_mode"] = json!("erase");
    rejects(&state, wrong, "INVALID_MEMORY_DESCRIPTION");
    assert_eq!(
        state["mechanics"]["resources"]["mage"]["spell_slots_5"]["current"],
        1
    );
}

#[test]
fn combat_advantage_and_interrupted_description() {
    let mut state = encounter("first", true);
    let events = step(&mut state, memory("first", 5), 1);
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "SpellSavingThrowResolved"
            && e["payload"]["mode"] == "advantage"));
    assert!(game::has_condition(&state, "first", "charmed"));
    assert!(game::has_condition(&state, "first", "incapacitated"));
    assert!(state["modifiedMemories"].is_null());
    let mut hurt = state.clone();
    step(&mut hurt, damage("first", "fire"), 1);
    assert_eq!(hurt["memoryInProgress"], json!([]));
    assert!(hurt["modifiedMemories"].is_null());
    assert!(!game::has_condition(&hurt, "first", "incapacitated"));
    for actor in ["mage", "first", "second"] {
        step(&mut state, end(actor), 1);
    }
    assert_eq!(state["modifiedMemories"][0]["event_id"], "talk");
    assert!(!game::has_condition(&state, "first", "incapacitated"));
}

#[test]
fn saved_or_immune_or_unable_to_understand() {
    for (condition, face) in [
        ("immune:charmed", 1),
        ("deafened", 1),
        ("cannot-understand-language", 1),
        ("ordinary", 20),
    ] {
        let mut state = encounter("visitor", false);
        state["mechanics"]["conditions"] = json!({"visitor":[{"id":condition}]});
        step(&mut state, memory("visitor", 5), face);
        assert!(state["modifiedMemories"].is_null(), "{condition}");
        assert!(state["mechanics"]["concentration"]["mage"].is_null());
    }
}

#[test]
fn street_conversation_is_required_visible_and_personal() {
    let id = "astohan-stormberg-palace-0-resident-0";
    let mut state = encounter("visitor", false);
    state["scene"]["location_id"] = json!("astohan-stormberg");
    state["mechanics"]["positions"]["mage"] =
        json!({"x":1,"y":3,"world":{"x":1101.65,"z":190.6,"location_id":"astohan-stormberg"}});
    let event = json!({"event_type":"WorldConversationRecorded","actor_id":"mage","target_ids":[id],"visibility":"gm_only",
        "payload":{"schema_version":1,"conversation":{"id":"talk","npc_id":id,"hero_id":"mage","visibility":"specific_player",
            "recorded_at_minutes":0,"player_message":"Кто здесь был?","npc_reply":"Заходил лоцман."}}});
    state = apply_game_event(&state, &event).unwrap();
    assert!(choices(&state, "mage")
        .iter()
        .any(|row| row["target_id"] == id));
    assert!(choices(&state, "other").is_empty());
    let mut upstairs = state.clone();
    upstairs["mechanics"]["positions"]["mage"]["world"]["floor"] = json!(1);
    assert!(resolve(&upstairs, &memory(id, 5), 1).is_err());
    let mut deaf = state.clone();
    deaf["mechanics"]["conditions"][id] = json!([{"id":"deafened"}]);
    step(&mut deaf, memory(id, 5), 1);
    assert!(deaf["modifiedMemories"].is_null());
    step(&mut state, memory(id, 5), 1);
    assert_eq!(
        state["modifiedMemories"][0]["source_kind"],
        "WorldConversationRecorded"
    );
    assert_eq!(
        state["worldConversations"][0]["npc_reply"],
        "Заходил лоцман."
    );
}

#[test]
fn restoration_needs_its_material_and_cannot_rewrite_the_event() {
    let mut state = encounter("visitor", false);
    step(&mut state, memory("visitor", 6), 1);
    let id = "greater-restoration";
    state["players"][0]["characterClass"] = json!("cleric");
    state["players"][0]["preparedSpellIds"] = json!([id]);
    state["players"][0]["knownSpellIds"] = json!([id]);
    let mut cure = cast(id, 5, &["visitor"]);
    cure["command_id"] = json!("greater");
    cure["spell_option"] = json!("charmed");
    rejects(&state, cure.clone(), "SPELL_MATERIAL_COMPONENT_REQUIRED");
    state["players"][0]["inventory"]
        .as_array_mut()
        .unwrap()
        .push(sk_items::item_catalog::materialize_catalog_item(
            "srd_5_2_1:material-diamond-dust-100gp",
            Some(&json!({"id":"dust","quantity":1})),
        ));
    step(&mut state, cure, 1);
    assert_eq!(state["modifiedMemories"], json!([]));
    assert!(!state["players"][0]["inventory"]
        .as_array()
        .unwrap()
        .iter()
        .any(|i| i["id"] == "dust" && i["quantity"] == 1));
    assert_eq!(
        state["social"]["conversations"][0]["npc_reply"],
        "На рассвете."
    );
}

#[test]
fn memory_modes_and_invalid_descriptions() {
    for mode in ["erase", "recall", "alter", "replace"] {
        let mut state = encounter("visitor", false);
        let mut cmd = memory("visitor", 5);
        cmd["memory_mode"] = json!(mode);
        if matches!(mode, "erase" | "recall") {
            cmd["memory_text"] = json!("");
        }
        step(&mut state, cmd, 1);
        assert_eq!(state["modifiedMemories"][0]["mode"], mode);
        assert_eq!(
            state["social"]["conversations"][0]["npc_reply"],
            "На рассвете."
        );
    }
    let state = encounter("visitor", false);
    for text in [json!(""), json!("я".repeat(501)), json!("два\nабзаца")] {
        let mut cmd = memory("visitor", 5);
        cmd["memory_text"] = text;
        rejects(&state, cmd, "INVALID_MEMORY_DESCRIPTION");
    }
}

#[test]
fn ending_concentration_or_targeting_with_another_spell_cancels_the_description() {
    let mut state = encounter("first", true);
    let mut command = memory("first", 5);
    command["memory_text"]=json!("Обоз прибыл на закате. Подводы остановились у стены, за телегами виднелись четыре всадника.");
    step(&mut state, command, 1);
    let mut released = state.clone();
    step(
        &mut released,
        json!({"command_type":"EndConcentration","actor_id":"mage","command_id":"release"}),
        1,
    );
    assert_eq!(released["memoryInProgress"], json!([]));
    assert!(released["modifiedMemories"].is_null());
    for actor in ["mage", "first", "second"] {
        step(&mut state, end(actor), 1);
    }
    assert!(state["modifiedMemories"].is_null());
    assert!(game::has_condition(&state, "first", "charmed"));
    state["players"][0]["preparedSpellIds"] = json!(["longstrider"]);
    state["players"][0]["knownSpellIds"] = json!(["longstrider"]);
    let mut other = cast("longstrider", 1, &["first"]);
    other["command_id"] = json!("other");
    step(&mut state, other, 1);
    assert_eq!(state["memoryInProgress"], json!([]));
    assert!(state["modifiedMemories"].is_null());
    assert!(!game::has_condition(&state, "first", "charmed"));
}

#[test]
fn no_blind_or_distant_cast_and_unrelated_actors_keep_their_turn() {
    let mut state = encounter("first", true);
    state["enemies"][0]["x"] = json!(12);
    assert!(resolve(&state, &memory("first", 5), 1).is_err());
    state["enemies"][0]["x"] = json!(2);
    state["mechanics"]["conditions"] = json!({"mage":[{"id":"blinded"}]});
    assert!(resolve(&state, &memory("first", 5), 1).is_err());
    state["mechanics"]["conditions"] = json!({});
    step(&mut state, memory("first", 5), 1);
    step(&mut state, damage("second", "fire"), 1);
    assert!(game::has_condition(&state, "first", "charmed"));
}

#[test]
fn the_source_survives_the_recent_history_limit_until_restoration() {
    let mut state = encounter("visitor", false);
    state["worldConversations"] =
        Value::Array((0..500).map(|i| json!({"id":i.to_string()})).collect());
    state["modifiedMemories"] =
        json!([{"target_id":"resident","source_kind":"WorldConversationRecorded","event_id":"0"}]);
    let event = |id: &str| {
        json!({"event_type":"WorldConversationRecorded","payload":{"schema_version":1,
        "conversation":{"id":id,"visibility":"specific_player"}}})
    };
    state = apply_game_event(&state, &event("500")).unwrap();
    assert_eq!(state["worldConversations"][0]["id"], "0");
    assert_eq!(state["worldConversations"][500]["id"], "500");
    state=apply_game_event(&state,&json!({"event_type":"MemoryRestored","payload":{"schema_version":1,"target_id":"resident"}})).unwrap();
    state = apply_game_event(&state, &event("501")).unwrap();
    assert_eq!(state["worldConversations"][0]["id"], "2");
    assert_eq!(state["worldConversations"][499]["id"], "501");
}
