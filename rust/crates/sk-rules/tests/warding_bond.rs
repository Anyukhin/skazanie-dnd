use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::conditions::condition_save_bonus_for;
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::damage::{condition_armor_class_bonus, damage_payload};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct Low;

impl Rng for Low {
    fn randint(&mut self, minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        Ok(minimum)
    }
}

fn scene() -> Value {
    let actor = |id: &str, x: i64| {
        json!({
            "id": id, "character": id, "characterClass": "cleric", "level": 12,
            "hp": 20, "maxHp": 40, "armor": 12, "speed": 30, "proficiency": 4,
            "abilities": { "str": 16, "dex": 12, "con": 14, "int": 10, "wis": 12, "cha": 16 },
            "knownSpellIds": ["warding-bond"], "preparedSpellIds": ["warding-bond"],
            "inventory": [{"id":format!("ring-{id}"),"catalog_id":"srd_5_2_1:material-platinum-ring-50gp","equipped":true,"quantity":1}], "x": x, "y": 1,
        })
    };
    let cells: Vec<_> = (0..60)
        .map(|i| json!({"x": i % 20, "y": i / 20, "type": "floor", "revealed": true}))
        .collect();
    json!({
        "sessionCode": "PALADIN", "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0",
        "partyMemberIds": ["hero", "ally"], "activePlayerId": "hero",
        "players": [actor("hero", 1), actor("ally", 2)],
        "enemies": [{"id": "foe", "creature_type": "undead", "hp": 40, "maxHp": 40, "alive": true, "x": 5, "y": 1}],
        "scene": {"turn": 1, "cells": cells},
        "mechanics": { "resources": { "hero": { "spell_slots_2": {"current": 3, "max": 4}, "spell_slots_3": {"current": 1, "max": 3} } } },
        "engine_mode": "enforce",
    })
}

fn resolve(state: &Value, mut command: Value) -> Result<Vec<Value>, String> {
    command["actor_id"] = json!("hero");
    command["server_authoritative"] = json!(true);
    let mut dice = ServiceDice::new(DiceService::deterministic(Low, "support"));
    let mut uuid = sequence_uuids("support");
    let context = Context::from_json(&json!({"isAdmin": true, "serverAuthoritativeCombat": true}));
    match api::resolve_command(&command, state, &mut dice, &context, &mut uuid) {
        Ok(Outcome::Committed(result)) => Ok(result.events),
        Ok(Outcome::Pending { .. }) => panic!("ожидание решения при проверке связи"),
        Err(error) => Err(error.code().unwrap_or_default().into()),
    }
}

fn cast() -> Value {
    json!({"command_type":"CastSpell","command_id":"bond","spell_id":"warding-bond","target_id":"ally","slot_level":2})
}
fn hit(id: &str, amount: i64) -> Value {
    json!({"command_type":"ApplyDamage","target_id":id,"command_id":"hit","amount":amount,"damage_type":"fire"})
}
fn step(state: &mut Value, cmd: Value) -> Vec<Value> {
    let events = resolve(state, cmd.clone()).unwrap_or_else(|e| panic!("{cmd}: {e}"));
    *state = replay_events(state, &events).unwrap();
    events
}
fn linked() -> Value {
    let mut state = scene();
    step(&mut state, cast());
    assert_eq!(condition_armor_class_bonus(&state, "ally"), 1);
    state
}
#[test]
fn material_is_worn_by_both_and_target_is_another_ally() {
    for index in 0..2 {
        for field in ["equipped", "catalog_id", "quantity"] {
            let mut state = scene();
            state["players"][index]["inventory"][0][field] = match field {
                "equipped" => json!(false),
                "quantity" => json!(0),
                _ => json!("ring-of-protection"),
            };
            assert_eq!(
                resolve(&state, cast()).unwrap_err(),
                "SPELL_MATERIAL_COMPONENT_REQUIRED"
            );
        }
    }
    for id in ["hero", "foe"] {
        let mut cmd = cast();
        cmd["target_id"] = json!(id);
        assert_eq!(resolve(&scene(), cmd).unwrap_err(), "INVALID_SPELL_TARGET");
    }
    let mut far = scene();
    far["players"][1]["x"] = json!(4);
    assert_eq!(resolve(&far, cast()).unwrap_err(), "TARGET_OUT_OF_RANGE");
}
#[test]
fn defenses_damage_and_replay() {
    let mut state = linked();
    assert_eq!(
        state["mechanics"]["resources"]["hero"]["spell_slots_2"]["current"],
        2
    );
    for player in state["players"].as_array().unwrap() {
        assert_eq!(player["inventory"][0]["quantity"], 1);
    }
    for ability in ["str", "dex", "con", "int", "wis", "cha"] {
        assert_eq!(
            condition_save_bonus_for(&state, "ally", Some(&json!(ability))),
            1
        );
        assert_eq!(
            condition_save_bonus_for(&state, "hero", Some(&json!(ability))),
            0
        );
    }
    for kind in [
        "acid",
        "bludgeoning",
        "cold",
        "fire",
        "force",
        "lightning",
        "necrotic",
        "piercing",
        "poison",
        "psychic",
        "radiant",
        "slashing",
        "thunder",
    ] {
        let payload = damage_payload(
            &state,
            "ally",
            Some(&json!(9)),
            Some(&json!(kind)),
            None,
            None,
        )
        .unwrap();
        assert_eq!(payload["applied_amount"], 4, "{kind}");
    }
    state["mechanics"]["temporary_hp"]["ally"] = json!(3);
    let original = state.clone();
    let events = step(&mut state, hit("ally", 9));
    assert_eq!(
        events
            .iter()
            .filter(|e| e["event_type"] == "DamageApplied")
            .count(),
        2
    );
    assert_eq!(state["players"][1]["hp"], 19);
    assert_eq!(state["players"][0]["hp"], 16);
    assert_eq!(replay_events(&original, &events).unwrap(), state);
    assert_eq!(
        step(&mut state, hit("ally", 1))
            .iter()
            .filter(|e| e["event_type"] == "DamageApplied")
            .count(),
        1
    );
    assert_eq!(
        step(&mut state, hit("hero", 1))
            .iter()
            .filter(|e| e["event_type"] == "DamageApplied")
            .count(),
        1
    );
}
#[test]
fn loss_of_ring_distance_and_zero_hit_points_break_bond() {
    {
        let mut state = linked();
        state["mechanics"]["positions"]["ally"]["x"] = json!(13);
        assert_eq!(condition_armor_class_bonus(&state, "ally"), 1);
        state["mechanics"]["positions"]["ally"]["x"] = json!(14);
        assert_eq!(condition_armor_class_bonus(&state, "ally"), 0);
        step(&mut state, hit("ally", 2));
        state["mechanics"]["positions"]["ally"]["x"] = json!(2);
        assert_eq!(condition_armor_class_bonus(&state, "ally"), 0);
    }
    for index in 0..2 {
        let mut state = linked();
        state["players"][index]["inventory"][0]["equipped"] = json!(false);
        step(&mut state, hit("ally", 2));
        assert_eq!(state["players"][0]["hp"], 20);
        assert_eq!(state["players"][1]["hp"], 18);
        assert!(sk_core::game::conditions(&state, "ally").is_empty());
    }
    let mut dying = linked();
    dying["players"][1]["hp"] = json!(3);
    step(&mut dying, hit("ally", 6));
    let mut dice = ServiceDice::new(DiceService::deterministic(Low, "death"));
    let saves = sk_rules::death::death_saving_throw_at_turn_start(
        &dying,
        &json!({"actor_id":"ally","command_id":"save"}),
        "ally",
        &mut dice,
    )
    .unwrap();
    assert!(saves.events.iter().any(|e| e["payload"]["modifier_sources"]
        == json!(["warding-bond"])
        && e["payload"]["total"] == 2));
    let mut state = linked();
    state["players"][0]["hp"] = json!(3);
    let events = step(&mut state, hit("ally", 6));
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "HitPointsReducedToZero"));
    assert_eq!(condition_armor_class_bonus(&state, "ally"), 0);
}
#[test]
fn recast_dismissal_and_duration() {
    let mut state = linked();
    let mut cmd = cast();
    cmd["command_id"] = json!("new");
    let events = step(&mut state, cmd);
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "ConditionRemoved" && e["payload"]["trigger"] == "recast"));
    assert_eq!(condition_armor_class_bonus(&state, "ally"), 1);
    let dismiss = json!({"command_type":"UseCombatAction","command_id":"end","action_id":"dismiss-warding-bond","target_id":"hero"});
    step(&mut state, dismiss.clone());
    assert_eq!(condition_armor_class_bonus(&state, "ally"), 0);
    assert_eq!(
        resolve(&state, dismiss).unwrap_err(),
        "COMBAT_ACTION_NOT_AVAILABLE"
    );
    let mut state = linked();
    let effect = &sk_core::game::conditions(&state, "ally")[0];
    assert_eq!(
        effect["expires_at_seconds"].as_f64().unwrap()
            - effect["started_at_seconds"].as_f64().unwrap(),
        3600.
    );
    state["mechanics"]["world_time"]["elapsed_minutes"] = json!(60);
    assert_eq!(condition_armor_class_bonus(&state, "ally"), 0);
}

#[test]
fn shared_blast_preserves_both_direct_and_transferred_damage() {
    let mut state = linked();
    state["players"][0]["characterClass"] = json!("wizard");
    state["players"][0]["abilities"]["dex"] = json!(16);
    state["players"][0]["knownSpellIds"] = json!(["fireball"]);
    state["players"][0]["preparedSpellIds"] = json!(["fireball"]);
    state["players"][0]["inventory"].as_array_mut().unwrap().push(
        json!({"id":"pouch","catalog_id":"srd_5_2_1:component-pouch","quantity":1,"component_pouch":true})
    );
    let initial = state.clone();
    let events = step(
        &mut state,
        json!({"command_type":"CastSpell","command_id":"blast","spell_id":"fireball","slot_level":3,"to":{"x":2,"y":1}}),
    );
    let damage: Vec<_> = events
        .iter()
        .filter(|e| e["event_type"] == "DamageApplied")
        .collect();
    let direct = |id: &str| {
        damage
            .iter()
            .find(|e| e["target_ids"][0] == id && e["payload"]["spell_id"] == "fireball")
            .unwrap()["payload"]["applied_amount"]
            .as_i64()
            .unwrap()
    };
    let shared = direct("ally");
    assert!(shared > 0);
    assert_eq!(state["players"][0]["hp"], 20 - direct("hero") - shared);
    assert_eq!(state["players"][1]["hp"], 20 - shared);
    assert_eq!(replay_events(&initial, &events).unwrap(), state);
}

fn run(state: &Value, mut command: Value, owner: &str) -> Result<Outcome, sk_rules::pause::Halt> {
    command["server_authoritative"] = json!(true);
    let mut dice = ServiceDice::new(DiceService::deterministic(Low, "consent"));
    let mut uuid = sequence_uuids("consent");
    let context = Context::from_json(&json!({
        "serverAuthoritativeCombat": true, "allowedActorIds": [owner], "spellConsentActors": ["ally", "third"]
    }));
    api::resolve_command(&command, state, &mut dice, &context, &mut uuid)
}

#[test]
fn consent_is_bound_to_the_owner_and_survives_replay() {
    let mut command = cast();
    command["actor_id"] = json!("hero");
    command["willing"] = json!(true);
    let mut initial = scene();
    initial["mechanics"]["combat"] = json!({
        "active": true, "active_index": 0, "round": 1,
        "initiative": [{"actor_id":"hero","total":18},{"actor_id":"ally","total":16},{"actor_id":"foe","total":2}],
        "action_economy": {"hero":{"action":true,"reaction":true},"ally":{"action":true,"reaction":false}}
    });
    let pending = run(&initial, command.clone(), "hero").unwrap();
    let prompt = pending.prompt().unwrap();
    assert_eq!(prompt.trigger, "spell-consent");
    assert_eq!(prompt.reactor, "ally");
    assert!(prompt.free_choice);
    assert!(pending.resolved().rolls.is_empty());
    let after = replay_events(&initial, &pending.resolved().events).unwrap();
    assert_eq!(after["mechanics"]["resources"]["hero"]["spell_slots_2"]["current"], 3);
    assert_eq!(condition_armor_class_bonus(&after, "ally"), 0);
    let answer = |actor: &str, action: &str| json!({
        "command_type":"UseCombatAction", "actor_id":actor, "command_id":"response",
        "reaction_window_id":prompt.window_id, "action_id":action
    });
    let accepted = answer("ally", "accept-spell");
    assert!(run(&after, accepted.clone(), "hero").is_err());
    assert!(run(&after, answer("hero", "accept-spell"), "hero").is_err());
    assert!(run(&after, command, "hero").is_err());
    for (actor, action) in [("ally", "decline-reaction"), ("hero", "withdraw-spell")] {
        let response = run(&after, answer(actor, action), actor).unwrap();
        let state = replay_events(&after, &response.resolved().events).unwrap();
        assert!(state["mechanics"]["combat"]["reaction_window"].is_null());
        assert_eq!(state["mechanics"]["combat"]["action_economy"]["hero"]["action"], true);
        assert_eq!(state["mechanics"]["resources"]["hero"]["spell_slots_2"]["current"], 3);
        assert_eq!(condition_armor_class_bonus(&state, "ally"), 0);
    }
    let yes = run(&after, accepted.clone(), "ally").unwrap();
    let end = replay_events(&after, &yes.resolved().events).unwrap();
    assert_eq!(end["mechanics"]["resources"]["hero"]["spell_slots_2"]["current"], 2);
    assert_eq!(condition_armor_class_bonus(&end, "ally"), 1);
    assert_eq!(end["mechanics"]["combat"]["action_economy"]["hero"]["action"], false);
    assert_eq!(end["mechanics"]["combat"]["action_economy"]["ally"]["reaction"], false);
    assert!(run(&end, accepted, "ally").is_err());
}

#[test]
fn own_target_needs_no_confirmation() {
    let mut state = scene();
    state["players"][0]["characterClass"] = json!("bard");
    state["players"][0]["knownSpellIds"] = json!(["heroism"]);
    state["players"][0]["preparedSpellIds"] = json!(["heroism"]);
    let cmd = json!({"command_type":"CastSpell","command_id":"self","actor_id":"hero","spell_id":"heroism","slot_level":2,"target_id":"hero"});
    let result = run(&state, cmd, "hero").unwrap();
    assert!(!result.is_pending());
    assert!(result.resolved().events.iter().any(|e| e["event_type"] == "ConcentrationStarted"));
}

#[test]
fn each_player_decides_for_their_own_target() {
    let mut state = scene();
    state["players"][0]["characterClass"] = json!("bard");
    state["players"][0]["knownSpellIds"] = json!(["heroism"]);
    state["players"][0]["preparedSpellIds"] = json!(["heroism"]);
    let mut third = state["players"][1].clone();
    third["id"] = json!("third");
    third["x"] = json!(1);
    third["y"] = json!(2);
    state["players"].as_array_mut().unwrap().push(third);
    state["partyMemberIds"] = json!(["hero","ally","third"]);
    let cmd = json!({"command_type":"CastSpell","command_id":"group","actor_id":"hero","spell_id":"heroism","slot_level":2,"target_ids":["ally","third"]});
    let mut result = run(&state, cmd, "hero").unwrap();
    for actor in ["ally","third"] {
        let prompt = result.prompt().unwrap();
        assert_eq!(prompt.reactor, actor);
        state = replay_events(&state, &result.resolved().events).unwrap();
        assert_eq!(state["mechanics"]["resources"]["hero"]["spell_slots_2"]["current"], 3);
        let yes = json!({"command_type":"UseCombatAction","command_id":actor,"actor_id":actor,"action_id":"accept-spell","reaction_window_id":prompt.window_id});
        result = run(&state, yes, actor).unwrap();
    }
    assert!(!result.is_pending());
    let end = replay_events(&state, &result.resolved().events).unwrap();
    assert_eq!(end["mechanics"]["resources"]["hero"]["spell_slots_2"]["current"], 2);
}
