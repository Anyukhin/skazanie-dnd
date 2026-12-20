//! Превращение, внушённые поручения и отложенная защита PHB 2014.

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
            "id": id, "name": id, "creature_type": "humanoid","challenge_rating":"2","languages":["Общий"], "hp": 40, "maxHp": 40, "armor": 12, "speed": 30,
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
            "id": "mage", "character": "Зоя", "characterClass": class,"languages":["Общий"], "level": 12,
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

fn holds(state: &Value) -> bool {
    !state["mechanics"]["concentration"]["mage"].is_null()
}

fn selected(spell: &str, option: &str, ids: &[&str]) -> Value {
    let mut cmd = cast(spell, if spell == "polymorph" { 4 } else { 6 }, ids);
    cmd["spell_option"] = json!(option);
    cmd
}

#[test]
fn six_beasts_revert_with_original_abilities_and_excess_damage() {
    for form in [
        "wolf",
        "brown-bear",
        "dire-wolf",
        "lion",
        "giant-spider",
        "giant-boar",
    ] {
        let mut state = battle("polymorph");
        let before = state["players"][0].clone();
        let cmd = selected("polymorph", form, &["mage"]);
        let events = step(&mut state, cmd, 20);
        assert!(holds(&state));
        assert!(
            events.iter().any(|e| e["event_type"] == "ShapeChanged"),
            "{form} {events:?}"
        );
        assert!(events
            .iter()
            .all(|e| e["event_type"] != "SpellSavingThrowResolved"));
        let actor = &state["players"][0];
        assert_eq!(actor["creature_type"], "beast");
        assert_ne!(actor["abilities"], before["abilities"]);
        assert_eq!(state["mechanics"]["shapes"]["mage"]["form"]["id"], form);
        let mut hit = damage("mage", "force");
        hit["amount"] = json!(actor["hp"].as_i64().unwrap() + 3);
        rejects(
            &state,
            selected("polymorph", "wolf", &["mage"]),
            "POLYMORPH_RESTRICTED",
        );
        step(&mut state, hit, 20);
        assert!(!holds(&state));
        assert_eq!(state["players"][0]["abilities"], before["abilities"]);
        assert_eq!(state["players"][0]["hp"], 57);
        assert!(state["mechanics"]["shapes"]["mage"].is_null());
    }
}

#[test]
fn unwilling_form_and_impossible_targets() {
    let mut state = battle("polymorph");
    let cmd = selected("polymorph", "brown-bear", &["first"]);
    state["enemies"][0]["challenge_rating"] = json!("1/2");
    rejects(&state, cmd.clone(), "POLYMORPH_CHALLENGE");
    state["enemies"][0]["challenge_rating"] = json!("2");
    state["enemies"][0]["subtypes"] = json!(["shapechanger"]);
    rejects(&state, cmd.clone(), "INVALID_SPELL_TARGET");
    state["enemies"][0]["subtypes"] = json!([]);
    let mut saved = state.clone();
    step(&mut saved, cmd.clone(), 20);
    assert!(!holds(&saved));
    assert!(saved["mechanics"]["shapes"]["first"].is_null());
    step(&mut state, cmd, 1);
    assert_eq!(state["enemies"][0]["creature_type"], "beast");
    step(
        &mut state,
        json!({"command_type":"EndConcentration","actor_id":"mage","command_id":"release"}),
        20,
    );
    assert_eq!(state["enemies"][0]["creature_type"], "humanoid");
}

#[test]
fn suggestion_is_not_charm_and_allied_damage_releases_one() {
    let mut state = battle("mass-suggestion");
    let cmd = selected("mass-suggestion", "wait", &["first", "second"]);
    step(&mut state, cmd, 1);
    for id in ["first", "second"] {
        assert!(
            game::has_condition(&state, id, "suggested-course"),
            "{}",
            state["mechanics"]["conditions"]
        );
        assert!(!game::has_condition(&state, id, "charmed"));
    }
    assert!(!holds(&state));
    step(&mut state, damage("second", "force"), 1);
    assert!(!game::has_condition(&state, "second", "suggested-course"));
    step(&mut state, end("mage"), 1);
    assert!(game::has_condition(&state, "first", "dodging"));
}

#[test]
fn suggestion_moves_and_spares_immune_targets() {
    for order in [
        "north", "south", "west", "east", "follow", "escort", "approach", "leave", "withdraw",
    ] {
        let mut state = battle("mass-suggestion");
        state["enemies"][0]["x"] = json!(8);
        state["enemies"][1]["y"] = json!(1);
        state["enemies"][1]["condition_immunities"] = json!(["charmed"]);
        step(
            &mut state,
            selected("mass-suggestion", order, &["first", "second"]),
            1,
        );
        assert!(!game::has_condition(&state, "second", "suggested-course"));
        let events = step(&mut state, end("mage"), 1);
        let moved = events
            .iter()
            .any(|e| e["event_type"] == "ActorMoved" && e["actor_id"] == "first");
        assert_eq!(moved, order != "withdraw", "{order} {}", json!(events));
    }
}

fn wizard(protection: &str) -> Value {
    let mut state = battle("contingency");
    state["mechanics"]["combat"] = json!({"active":false});
    state["players"][0]["knownSpellIds"] = json!(["contingency", protection]);
    state["players"][0]["preparedSpellIds"] = json!(["contingency", protection]);
    state["players"][0]["inventory"].as_array_mut().unwrap().push(json!({
        "id":"ivory","catalog_id":"srd_5_2_1:material-ivory-statuette-1500gp","quantity":1,"portrait_actor_id":"mage"
    }));
    state
}

#[test]
fn prepared_shield_waits_for_damage_and_triggers_only_once() {
    for (option, spell, condition) in [
        ("damage-mirror", "mirror-image", "mirror-image:3"),
        ("damage-warm", "fire-shield", "fire-shield-warm"),
        ("damage-cold", "fire-shield", "fire-shield-chill"),
    ] {
        let mut state = wizard(spell);
        let events = step(&mut state, selected("contingency", option, &["mage"]), 1);
        assert_eq!(
            events
                .iter()
                .filter(|e| e["event_type"] == "ResourceSpent")
                .count(),
            2
        );
        assert!(game::has_condition(&state, "mage", "contingency"));
        assert!(!game::has_condition(&state, "mage", condition));
        step(&mut state, damage("mage", "force"), 1);
        assert!(!game::has_condition(&state, "mage", "contingency"));
        assert!(game::has_condition(&state, "mage", condition));
        let next = step(&mut state, damage("mage", "force"), 1);
        assert!(next.iter().all(
            |e| e["event_type"] != "ResourceSpent" && e["payload"]["trigger"] != "contingency"
        ));
    }
}

#[test]
fn missing_material_and_unprepared_spell_refused() {
    let mut state = wizard("fire-shield");
    let cmd = selected("contingency", "damage-mirror", &["mage"]);
    rejects(&state, cmd.clone(), "CONTINGENCY_SPELL_REQUIRED");
    state["players"][0]["inventory"][1]["portrait_actor_id"] = json!("other");
    rejects(&state, cmd, "SPELL_MATERIAL_COMPONENT_REQUIRED");
}

fn wait(minutes: i64) -> Value {
    json!({"command_type":"AdvanceTime","actor_id":"mage","command_id":format!("wait-{minutes}"),"amount":minutes,"unit":"minute"})
}

#[test]
fn contingency_reacts_to_combat_or_crossing_the_threshold() {
    let mut battle_start = wizard("mirror-image");
    step(
        &mut battle_start,
        selected("contingency", "combat-mirror", &["mage"]),
        1,
    );
    let ward = game::conditions(&battle_start, "mage")
        .iter()
        .find(|c| c["id"] == "contingency")
        .unwrap();
    assert_eq!(ward["started_at_seconds"], 600);
    assert_eq!(ward["expires_at_seconds"], 864600);
    step(
        &mut battle_start,
        json!({"command_type":"StartCombat","command_id":"start","actor_id":"mage"}),
        1,
    );
    assert!(game::has_condition(&battle_start, "mage", "mirror-image:3"));

    let mut state = wizard("fire-shield");
    step(
        &mut state,
        selected("contingency", "half-cold", &["mage"]),
        1,
    );
    let mut hit = damage("mage", "force");
    hit["amount"] = json!(29);
    step(&mut state, hit, 1);
    assert!(game::has_condition(&state, "mage", "contingency"));
    step(&mut state, damage("mage", "force"), 1);
    assert!(game::has_condition(&state, "mage", "fire-shield-chill"));
    assert!(!game::has_condition(&state, "mage", "contingency"));
}

#[test]
fn contingency_cannot_survive_loss_or_expiry() {
    for loss in [true, false] {
        let mut state = wizard("mirror-image");
        step(
            &mut state,
            selected("contingency", "damage-mirror", &["mage"]),
            1,
        );
        if loss {
            state["players"][0]["inventory"]
                .as_array_mut()
                .unwrap()
                .pop();
        }
        step(&mut state, wait(if loss { 1 } else { 14400 }), 1);
        assert!(!game::has_condition(&state, "mage", "contingency"));
        step(&mut state, damage("mage", "force"), 1);
        assert!(!game::has_condition(&state, "mage", "mirror-image:3"));
    }
}

#[test]
fn form_uses_beast_bite_and_reverts_after_one_hour() {
    let mut state = battle("polymorph");
    state["mechanics"]["combat"] = json!({"active":false});
    let cmd = selected("polymorph", "wolf", &["mage"]);
    let cast_events = step(&mut state, cmd, 1);
    assert!(holds(&state), "{cast_events:?}");
    assert_eq!(
        state["mechanics"]["shapes"]["mage"]["form"]["polymorph_version"],
        1
    );
    let mut expired = state.clone();
    step(&mut expired, wait(60), 20);
    assert!(expired["mechanics"]["shapes"]["mage"].is_null());
    assert_eq!(expired["players"][0]["hp"], 60);
    state["mechanics"]["combat"] = battle("polymorph")["mechanics"]["combat"].clone();
    assert_eq!(
        state["mechanics"]["shapes"]["mage"]["form"]["polymorph_version"],
        1
    );
    let mut attack = json!({"command_type":"MakeAttack","command_id":"bite","actor_id":"mage","target_id":"first","target_ids":["first"],"server_authoritative":true,"item_id":"pouch"});
    rejects(&state, attack.clone(), "POLYMORPH_RESTRICTED");
    attack.as_object_mut().unwrap().shift_remove("item_id");
    let result = resolve(&state, &attack, 18).unwrap();
    assert_eq!(
        result.command["damage_expression"],
        state["players"][0]["attack_profile"]["damage_expression"]
    );
    assert!(result
        .events
        .iter()
        .any(|e| e["event_type"] == "DamageApplied"));
}

#[test]
fn refuses_invalid_orders_and_noncombatants() {
    let state = battle("mass-suggestion");
    rejects(
        &state,
        selected("mass-suggestion", "attack", &["first"]),
        "SPELL_OPTION_REQUIRED",
    );
    rejects(
        &state,
        selected("mass-suggestion", "wait", &["mage"]),
        "INVALID_SPELL_TARGET",
    );
    let mut deaf = state.clone();
    deaf["enemies"][0]["deafened"] = json!(true);
    deaf["enemies"][1]["languages"] = json!(["эльфийский"]);
    let events = step(
        &mut deaf,
        selected("mass-suggestion", "wait", &["first", "second"]),
        1,
    );
    for id in ["first", "second"] {
        assert!(
            !game::has_condition(&deaf, id, "suggested-course"),
            "{events:?}"
        );
    }
    let mut group = state;
    group["mechanics"]["combat"]["group_initiative"] = json!(true);
    rejects(
        &group,
        selected("mass-suggestion", "wait", &["first"]),
        "INVALID_SPELL_TARGET",
    );
}

#[test]
fn no_second_slot_means_no_preparation() {
    let mut state = wizard("mirror-image");
    state["mechanics"]["resources"]["mage"]["spell_slots_2"]["current"] = json!(0);
    rejects(
        &state,
        selected("contingency", "damage-mirror", &["mage"]),
        "INSUFFICIENT_RESOURCE",
    );
}

#[test]
fn recast_replaces_the_pending_trigger_even_after_replay() {
    let mut state = wizard("mirror-image");
    for key in ["spell_slots_2", "spell_slots_6"] {
        state["mechanics"]["resources"]["mage"][key] = json!({"current":2,"max":2});
    }
    let seed = state.clone();
    let mut events = step(
        &mut state,
        selected("contingency", "damage-mirror", &["mage"]),
        1,
    );
    let mut replacement = selected("contingency", "half-mirror", &["mage"]);
    replacement["command_id"] = json!("replace");
    events.extend(step(&mut state, replacement, 1));
    let mut restored = replay_events(&seed, &events).expect("повторная подготовка");
    let wards = game::conditions(&restored, "mage")
        .iter()
        .filter(|c| c["id"] == "contingency")
        .collect::<Vec<_>>();
    assert_eq!(wards.len(), 1);
    assert_eq!(wards[0]["spell_option"], "half-mirror");
    step(&mut restored, damage("mage", "force"), 1);
    assert!(game::has_condition(&restored, "mage", "contingency"));
    assert!(!game::has_condition(&restored, "mage", "mirror-image:3"));
}

#[test]
fn suggestion_is_limited_to_twelve_targets_and_one_day() {
    let mut state = battle("mass-suggestion");
    let ids = (0..13).map(|i| format!("guard-{i}")).collect::<Vec<_>>();
    let guards = ids
        .iter()
        .enumerate()
        .map(|(index, id)| {
            let mut actor = state["enemies"][0].clone();
            actor["id"] = json!(id);
            actor["x"] = json!(2 + index % 6);
            actor["y"] = json!(index / 6);
            actor
        })
        .collect::<Vec<_>>();
    state["enemies"] = json!(guards);
    let names = ids.iter().map(String::as_str).collect::<Vec<_>>();
    rejects(
        &state,
        selected("mass-suggestion", "wait", &names),
        "TOO_MANY_SPELL_TARGETS",
    );
    step(
        &mut state,
        selected("mass-suggestion", "wait", &names[..12]),
        1,
    );
    for id in &names[..12] {
        let c = game::conditions(&state, id)
            .iter()
            .find(|c| c["id"] == "suggested-course")
            .unwrap();
        assert_eq!(c["expires_at_seconds"], 86400);
    }
    assert!(!game::has_condition(&state, names[12], "suggested-course"));
}
