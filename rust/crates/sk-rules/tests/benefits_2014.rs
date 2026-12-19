//! Пляска Отто, Удар Зефира и Аура очищения. Команды и повторное применение событий D&D 2014.

use serde_json::{json, Value};
use sk_core::game;
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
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
    let class = if spell == "zephyr-strike" {
        "ranger"
    } else {
        "wizard"
    };
    json!({
        "sessionCode": "BENEFITS-PHB", "ruleset_id": "dnd_5e_2014", "partyMemberIds": ["mage"],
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

fn resolve(state: &Value, command: &Value, face: i64) -> Result<Resolved, Halt> {
    let context =
        Context::from_json(&json!({ "serverAuthoritativeCombat": true, "isAdmin": true }));
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(face), "benefits"));
    let mut ids = sequence_uuids("benefits");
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

fn holds(state: &Value) -> bool {
    !state["mechanics"]["concentration"]["mage"].is_null()
}

fn attack(source: &str, target: &str) -> Value {
    json!({ "command_type": "MakeAttack", "command_id": "strike", "actor_id": source, "target_id": target, "target_ids": [target], "server_authoritative": true })
}

const DANCE: &str = "otto-s-irresistible-dance";

#[test]
fn dance_respects_charm_immunity() {
    for immunity in ["charm-immune", "immune:charmed"] {
        let mut state = battle(DANCE);
        state["mechanics"]["conditions"]["first"] = json!([{"id":immunity}]);
        let events = step(&mut state, cast(DANCE, 6, &["first"]), 1);
        assert!(
            events.iter().any(|e| e["payload"]["immunity"] == "charmed"),
            "{events:?}"
        );
        assert!(!game::has_condition(&state, "first", "dancing"));
        assert!(!holds(&state));
    }
}

#[test]
fn dance_only_rolls_when_target_uses_action() {
    let mut state = battle(DANCE);
    state["mechanics"]["conditions"]["first"] = json!([{"id":"next-save-minus-d4"}]);
    let result = resolve(&state, &cast(DANCE, 6, &["first"]), 20).unwrap();
    assert!(result.rolls.is_empty(), "{:?}", result.rolls);
    state = replay_events(&state, &result.events).unwrap();
    assert!(game::has_condition(&state, "first", "dancing"));
    assert!(game::has_condition(&state, "first", "next-save-minus-d4"));
    assert!(holds(&state));
    assert_eq!(
        sk_rules::speed::effective_speed_feet(&state, &state["enemies"][0], "first"),
        0
    );
    for ability in ["dex", "str", "wis"] {
        assert_eq!(
            sk_rules::conditions::save_disadvantage_condition_for(
                &state,
                "first",
                Some(&json!(ability))
            )
            .is_some(),
            ability == "dex"
        );
    }
    step(&mut state, end("mage"), 10);
    let blows = resolve(&state, &attack("first", "mage"), 8).unwrap();
    assert!(blows
        .events
        .iter()
        .any(|e| e["event_type"] == "AttackResolved" && e["payload"]["mode"] == "disadvantage"));
    let action = json!({"command_type":"UseCombatAction","command_id":"save","actor_id":"first","action_id":"steady-nerves","server_authoritative":true});
    for face in [1, 20] {
        let mut turn = state.clone();
        let events = step(&mut turn, action.clone(), face);
        assert!(events
            .iter()
            .any(|e| e["payload"]["trigger"] == "action-save" && e["payload"]["ability"] == "wis"));
        assert_eq!(game::has_condition(&turn, "first", "dancing"), face == 1);
        assert_eq!(holds(&turn), face == 1);
        assert_eq!(
            turn["mechanics"]["combat"]["action_economy"]["first"]["action"],
            false
        );
    }
}

#[test]
fn zephyr_is_optional_and_accelerates_even_on_a_miss() {
    let mut state = battle("zephyr-strike");
    state["players"][0]["inventory"].as_array_mut().unwrap().push(json!({"id":"club","item_instance_id":"instance-club","catalog_id":"srd_5_2_1:club","type":"weapon","equipped":true,"quantity":1}));
    step(&mut state, cast("zephyr-strike", 1, &["mage"]), 10);
    assert!(
        game::has_condition(&state, "mage", "zephyr-strike"),
        "{}",
        state["mechanics"]["conditions"]
    );
    let mut blow = attack("mage", "first");
    blow["item_id"] = json!("club");
    let speed = |s: &Value| sk_rules::speed::effective_speed_feet(s, &s["players"][0], "mage");
    let base = speed(&state);
    for (use_now, face) in [(false, 15), (true, 15), (true, 1)] {
        let mut turn = state.clone();
        blow["zephyr_strike"] = json!(use_now);
        let events = step(&mut turn, blow.clone(), face);
        assert!(
            events.iter().any(|e| e["event_type"] == "AttackResolved"
                && e["payload"]["mode"] == if use_now { "advantage" } else { "normal" }),
            "{events:?}"
        );
        assert_eq!(
            events.iter().any(|e| e["event_type"] == "DamageApplied"
                && e["payload"]["spell_id"] == "zephyr-strike"
                && e["payload"]["damage_type"] == "force"),
            use_now && face > 1,
            "{events:?}"
        );
        assert_eq!(
            game::has_condition(&turn, "mage", "next-weapon-hit:zephyr-strike"),
            !use_now
        );
        assert_eq!(speed(&turn), base + if use_now { 30 } else { 0 });
        step(&mut turn, end("mage"), 10);
        assert_eq!(speed(&turn), base);
        assert!(game::has_condition(&turn, "mage", "zephyr-strike"));
        assert!(holds(&turn));
    }
}

#[test]
fn purity_prevents_only_the_disease_from_harm_inside_the_aura() {
    let mut state = battle("aura-of-purity");
    state["players"][0]["characterClass"] = json!("cleric");
    step(&mut state, cast("aura-of-purity", 4, &["mage"]), 10);
    assert!(game::has_condition(&state, "mage", "aura-of-purity-source"));

    // Переносим исходящий эффект на первого противника, второй стоит на границе сферы.
    let mut aura = state["mechanics"]["conditions"]["mage"].take();
    aura[0]["source_actor"] = json!("first");
    state["mechanics"]["conditions"]["first"] = aura;
    state["mechanics"]["concentration"]["first"] =
        state["mechanics"]["concentration"]["mage"].take();
    state["players"][0]["knownSpellIds"] = json!(["harm"]);
    state["players"][0]["preparedSpellIds"] = json!(["harm"]);
    state["mechanics"]["combat"]["action_economy"]["mage"] =
        state["mechanics"]["combat"]["action_economy"]["first"].clone();
    for x in [8, 9] {
        let mut turn = state.clone();
        turn["mechanics"]["positions"]["second"] = json!({"x":x,"y":3});
        step(&mut turn, cast("harm", 6, &["second"]), 1);
        assert_eq!(turn["enemies"][1]["hp"], 26);
        assert_eq!(turn["enemies"][1]["maxHp"], if x == 8 { 40 } else { 26 });
        assert_eq!(game::has_condition(&turn, "second", "diseased"), x == 9);
    }
}

#[test]
fn zephyr_is_available_for_weapon_cantrips_only() {
    let mut state = battle("zephyr-strike");
    state["players"][0]["inventory"].as_array_mut().unwrap().push(json!({"id":"dagger","item_instance_id":"instance-dagger","catalog_id":"srd_5_2_1:dagger","type":"weapon","equipped":true,"quantity":1}));
    state["players"][0]["creationSpellGrants"] =
        json!([{"id":"booming-blade","ability":"int"},{"id":"fire-bolt","ability":"int"}]);
    step(&mut state, cast("zephyr-strike", 1, &["mage"]), 10);
    for (spell, chosen) in [
        ("booming-blade", true),
        ("booming-blade", false),
        ("fire-bolt", true),
    ] {
        let mut turn = state.clone();
        let mut c = cast(spell, 0, &["first"]);
        c["zephyr_strike"] = json!(chosen);
        c.as_object_mut().unwrap().remove("slot_level");
        let events = step(&mut turn, c, 1);
        let activated = chosen && spell == "booming-blade";
        assert_eq!(
            game::has_condition(&turn, "mage", "zephyr-strike-speed"),
            activated,
            "{events:?}"
        );
        assert_eq!(
            game::has_condition(&turn, "mage", "next-weapon-hit:zephyr-strike"),
            !activated
        );
    }
}

#[test]
fn benefits_stop_at_the_exact_concentration_deadline() {
    for (spell, level, target, duration) in [
        (DANCE, 6, "first", 60),
        ("aura-of-purity", 4, "mage", 600),
        ("zephyr-strike", 1, "mage", 60),
    ] {
        let mut state = battle(spell);
        if spell == "aura-of-purity" {
            state["players"][0]["characterClass"] = json!("cleric");
        }
        step(&mut state, cast(spell, level, &[target]), 10);
        for seconds in [duration - 1, duration] {
            let after=sk_rules::replay::apply_game_event(&state,&json!({"event_type":"TimeAdvanced","event_id":"clock","payload":{"clock_version":2,"elapsed_seconds":seconds}})).unwrap();
            assert_eq!(
                holds(&after),
                seconds < duration,
                "{spell} {seconds} {}",
                after["mechanics"]["concentration"]
            );
            let condition = match spell {
                DANCE => "dancing",
                "aura-of-purity" => "aura-of-purity-source",
                _ => "zephyr-strike",
            };
            assert_eq!(
                game::has_condition(&after, target, condition),
                seconds < duration,
                "{spell}"
            );
        }
    }
}

#[test]
fn dance_requires_a_visible_target_in_range() {
    for (x, hidden) in [(7, false), (7, true), (8, false)] {
        let mut state = battle(DANCE);
        state["enemies"][0]["x"] = json!(x);
        if hidden {
            state["mechanics"]["conditions"]["first"] = json!([{"id":"invisible"}]);
        }
        let cast_result = resolve(&state, &cast(DANCE, 6, &["first"]), 10);
        assert_eq!(
            cast_result.is_ok(),
            !hidden && x == 7,
            "{x} {hidden} {cast_result:?}"
        );
    }
}
