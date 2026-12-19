//! Проверка показаний свидетелей Асстохана, времени и повторного воспроизведения.
use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::witnesses::panel;

use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::replay_events;
use sk_rules::resolve::{api, Resolved};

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

fn watch(spell: &str) -> Value {
    let mut state = battle(spell);
    state["mechanics"]["combat"]["active"] = json!(false);
    state["players"][0]["characterClass"] = json!("bard");
    state["players"][0]["abilities"]["cha"] = json!(18);
    state["scene"]["location_id"] = json!("astohan-ash-watch");
    state["enemies"] = json!([]);
    state
}

fn ask(key: &str) -> Value {
    json!({"command_type":"UseCombatAction","command_id":key,"actor_id":"mage","action_id":format!("witness-{key}"),"server_authoritative":true})
}

#[test]
fn hound_only_reports_local_memories_until_expiry() {
    let mut state = watch("speak-with-animals");
    let original = state.clone();
    let mut events = step(&mut state, cast("speak-with-animals", 1, &["mage"]), 1);
    assert!(panel(&state, "other").is_none());
    assert!(resolve(&state, &ask("scribe-gate"), 1).is_err());
    events.extend(step(&mut state, ask("hound-track"), 1));
    assert!(panel(&state, "mage").unwrap()["last"]["answer"]
        .as_str()
        .unwrap()
        .contains("мышь"));
    let replay = replay_events(&original, &events).unwrap();
    assert_eq!(panel(&replay, "mage"), panel(&state, "mage"));
    state["mechanics"]["world_time"] = json!({"elapsed_minutes":10});
    assert!(resolve(&state, &ask("hound-track"), 1).is_err());
}

#[test]
fn five_questions_and_a_single_body_cooldown() {
    let mut state = watch("speak-with-dead");
    let cmd = cast("speak-with-dead", 3, &["mage"]);
    assert!(resolve(&state, &cmd, 1).is_err());
    let data: Value = serde_json::from_str(include_str!(
        "../../../../data/authored-location-maps-v1.json"
    ))
    .unwrap();
    state["scene"]["map"] = data["maps"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["locationId"] == "astohan-ash-watch")
        .unwrap()
        .clone();
    state["players"][0]["x"] = json!(44);
    state["players"][0]["y"] = json!(11);
    state["scene"]["cells"] = json!([]);
    step(&mut state, cmd.clone(), 1);
    let mut foreign = state.clone();
    foreign["players"][0]["languages"] = json!(["elvish"]);
    assert!(resolve(&foreign, &ask("scribe-gate"), 1).is_err());
    let mut deaf = state.clone();
    deaf["mechanics"]["conditions"]["ash-scribe"] = json!([{"id":"deafened"}]);
    assert!(resolve(&deaf, &ask("scribe-gate"), 1).is_err());
    for key in [
        "scribe-name",
        "scribe-gate",
        "scribe-face",
        "scribe-last",
        "scribe-future",
    ] {
        step(&mut state, ask(key), 1);
    }
    assert!(resolve(&state, &ask("scribe-book"), 1).is_err());
    state["mechanics"]["resources"]["mage"]["spell_slots_3"]["current"] = json!(1);
    assert!(resolve(&state, &cmd, 1).is_err());
    state["mechanics"]["world_time"] = json!({"elapsed_minutes":14400});
    assert!(resolve(&state, &cmd, 1).is_ok());
}

#[test]
fn zone_does_not_decide_truth_or_roll_on_creation() {
    let mut state = watch("zone-of-truth");
    state["social"] = json!({"npcs":[{"id":"guest","name":"Гость","location_id":"astohan-ash-watch","visibility":"party","available":true}]});
    state["npc_world"] =
        json!({"placements":[{"npc_id":"guest","location_id":"astohan-ash-watch","x":2,"y":3}]});
    let events = step(
        &mut state,
        json!({"command_type":"CastSpell","command_id":"zone","actor_id":"mage","spell_id":"zone-of-truth","slot_level":2,"to":{"x":2,"y":3},"server_authoritative":true}),
        1,
    );
    assert!(events.iter().any(|e| e["event_type"] == "SpellAreaCreated"));
    assert!(!events
        .iter()
        .any(|e| e["event_type"] == "SpellSavingThrowResolved"));
    let zone = &state["mechanics"]["active_effects"][0];
    assert_eq!(zone["save_ability"], "cha");
    assert_eq!(zone["trigger_on_turn_start"], true);
    assert_eq!(zone["trigger_on_enter"], true);
    let mut hidden = state.clone();
    hidden["social"]["npcs"][0]["visibility"] = json!("gm_only");
    assert!(panel(&hidden, "mage").is_none());
    assert!(resolve(&hidden, &ask("truth-guest"), 1).is_err());
    let mut success = state.clone();
    step(&mut success, ask("truth-guest"), 20);
    assert!(!sk_rules::witnesses::truth_bound(&success, "guest"));
    step(&mut state, ask("truth-guest"), 1);
    assert!(sk_rules::witnesses::truth_bound(&state, "guest"));
    state["npc_world"]["placements"][0]["x"] = json!(12);
    assert!(!sk_rules::witnesses::truth_bound(&state, "guest"));
}

#[test]
fn zone_uses_real_charisma_roll_at_turn_start() {
    let mut state = battle("zone-of-truth");
    state["players"][0]["characterClass"] = json!("bard");
    state["players"][0]["abilities"]["cha"] = json!(18);
    step(
        &mut state,
        json!({"command_type":"CastSpell","command_id":"zone","actor_id":"mage","spell_id":"zone-of-truth","slot_level":2,"to":{"x":2,"y":3},"server_authoritative":true}),
        1,
    );
    let events = step(
        &mut state,
        json!({"command_type":"EndTurn","command_id":"end","actor_id":"mage","server_authoritative":true}),
        1,
    );
    let save = events
        .iter()
        .find(|e| e["event_type"] == "SpellSavingThrowResolved" && e["target_ids"][0] == "first")
        .expect("спасбросок при начале хода");
    assert_eq!(save["payload"]["ability"], "cha");
    assert_eq!(save["payload"]["saved"], false);
    assert_eq!(
        state["mechanics"]["witness_magic"]["bound"]["zone-of-truth:zone"]["first"],
        true
    );
}
