//! Управление целями и спасброски 2014 через публичный Rules Engine.

use serde_json::{json, Value};
use sk_core::game;
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::{apply_game_event, replay_events};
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
    let class = if matches!(spell, "command" | "bane") { "cleric" } else { "wizard" };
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

fn area(spell: &str, level: i64, x: i64, targets: &[&str]) -> Value {
    let mut command = cast(spell, level, targets);
    command["to"] = json!({ "x": x, "y": 3 });
    command
}

fn end(actor: &str) -> Value {
    json!({ "command_type": "EndTurn", "actor_id": actor, "command_id": format!("end-{actor}"), "server_authoritative": true })
}

fn damage(target: &str, kind: &str) -> Value {
    json!({ "command_type": "ApplyDamage", "command_id": format!("hit-{target}-{kind}"), "actor_id": "mage", "target_id": target, "target_ids": [target], "amount": 1, "damage_type": kind })
}

fn resolve(state: &Value, command: &Value, face: i64) -> Result<Resolved, Halt> {
    let context = Context::from_json(&json!({ "serverAuthoritativeCombat": true, "isAdmin": true }));
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(face), "control"));
    let mut ids = sequence_uuids("control");
    match api::resolve_command(command, state, &mut dice, &context, &mut ids)? {
        Outcome::Committed(result) => Ok(result),
        Outcome::Pending { .. } => panic!("Неожиданное окно реакции для {command}"),
    }
}

fn step(state: &mut Value, command: Value, face: i64) -> Vec<Value> {
    let result = resolve(state, &command, face).unwrap_or_else(|error| panic!("{command}: {error:?}"));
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

fn attack(source: &str, target: &str) -> Value {
    json!({ "command_type": "MakeAttack", "command_id": "strike", "actor_id": source, "target_id": target, "target_ids": [target], "server_authoritative": true })
}

fn timed(state: &Value, seconds: i64) -> Value {
    apply_game_event(
        state,
        &json!({"event_type":"TimeAdvanced","event_id":format!("time-{seconds}"),
        "payload":{"clock_version":2,"elapsed_seconds":seconds}}),
    )
    .unwrap()
}

fn debuff(id: &str, level: i64, targets: &[&str], effect: &str) -> Value {
    let mut command = cast(id, level, targets);
    if id == "blindness-deafness" {
        command["spell_option"] = json!(effect);
    }
    command
}

const MULTI: [(&str, i64, &str, &str); 5] = [
    ("hold-person", 2, "paralyzed", "wis"),
    ("hold-monster", 5, "paralyzed", "wis"),
    ("cause-fear", 1, "frightened", "wis"),
    ("blindness-deafness", 2, "deafened", "con"),
    ("blindness-deafness", 2, "blinded", "con"),
];

#[test]
fn independent_repeats_and_concentration_with_player_targets() {
    for (id, level, effect, ability) in MULTI {
        let mut state = battle(id);
        let mut friend = state["players"][0].clone();
        friend["id"] = json!("friend");
        friend["x"] = json!(5);
        state["players"].as_array_mut().unwrap().push(friend);
        state["partyMemberIds"] = json!(["mage", "friend"]);
        state["mechanics"]["combat"]["initiative"][2]["actor_id"] = json!("friend");
        let initial = normalize_campaign_state(&state).unwrap();
        state = initial.clone();
        let targets = ["first", "friend"];
        rejects(&state, debuff(id, level, &targets, effect), "TOO_MANY_SPELL_TARGETS");
        rejects(&state, debuff(id, level + 1, &["first", "first"], effect), "INVALID_SPELL_TARGETS");
        let mut events = step(&mut state, debuff(id, level + 1, &targets, effect), 1);
        assert!(events.iter().any(|e| e["event_type"] == "ResourceSpent"), "{id}");
        assert_eq!(
            events
                .iter()
                .filter(|e| e["event_type"] == "SpellSavingThrowResolved" && e["payload"]["ability"] == ability)
                .count(),
            2,
            "{id}"
        );
        for who in targets {
            assert!(game::has_condition(&state, who, effect), "{id} {effect} {who}");
            assert!(game::has_condition(&timed(&state, 59), who, effect));
            assert!(!game::has_condition(&timed(&state, 60), who, effect));
        }
        assert_eq!(holds(&state), id != "blindness-deafness");
        events.extend(step(&mut state, end("mage"), 1));
        if effect == "paralyzed" {
            assert!(resolve(&state, &attack("first", "mage"), 20).is_err());
            for ability in ["str", "dex"] {
                let check = json!({"command_type":"MakeSavingThrow","command_id":"check","actor_id":"first","ability":ability,"difficulty":10});
                assert!(resolve(&state, &check, 20)
                    .unwrap()
                    .events
                    .iter()
                    .any(|e| e["event_type"] == "SavingThrowResolved"
                        && e["payload"]["auto_failed_condition"] == "paralyzed"
                        && e["payload"]["success"] == false));
            }
        }
        if matches!(effect, "blinded" | "frightened") {
            let attack = resolve(&state, &attack("first", "mage"), 1).unwrap();
            assert!(attack
                .events
                .iter()
                .any(|e| e["event_type"] == "AttackResolved" && e["payload"]["mode"] == "disadvantage"));
        }
        events.extend(step(&mut state, end("first"), 20));
        assert!(!game::has_condition(&state, "first", effect));
        assert!(game::has_condition(&state, "friend", effect));
        assert_eq!(holds(&state), id != "blindness-deafness");
        events.extend(step(&mut state, end("friend"), 20));
        assert!(!holds(&state));
        assert!(!game::has_condition(&state, "friend", effect));
        assert_eq!(replay_events(&initial, &events).unwrap(), state);
    }
}

#[test]
fn sight_separation_immunity_and_success_leave_no_effects() {
    for (id, level, effect, _) in MULTI {
        let mut state = battle(id);
        let command = debuff(id, level, &["first"], effect);
        state["mechanics"]["conditions"] = json!({"first":[{"id":"invisible"}]});
        rejects(&state, command.clone(), "SPELL_TARGET_REQUIRES_SIGHT");
        state["mechanics"]["conditions"] = json!({});
        if id != "blindness-deafness" {
            state["enemies"][1]["x"] = json!(9);
            rejects(&state, debuff(id, level + 1, &["first", "second"], effect), "SPELL_TARGETS_TOO_FAR_APART");
        }
        let mut saved = state.clone();
        step(&mut saved, command.clone(), 20);
        assert!(!holds(&saved));
        assert!(!game::has_condition(&saved, "first", effect));
        state["enemies"][0]["condition_immunities"] = json!([effect]);
        state["mechanics"]["conditions"] = json!({"first":[{"id":"next-save-minus-d4"}]});
        let events = step(&mut state, command, 1);
        assert!(
            events
                .iter()
                .any(|e| e["event_type"] == "SpellSavingThrowResolved" && e["payload"]["immunity"] == effect),
            "{id}"
        );
        assert!(game::has_condition(&state, "first", "next-save-minus-d4"));
        assert!(!holds(&state));
        assert!(!game::has_condition(&state, "first", effect));
    }
    for (id, level, kind) in [("cause-fear", 1, "construct"), ("cause-fear", 1, "undead"), ("hold-monster", 5, "undead")] {
        let mut state = battle(id);
        state["enemies"][0]["creature_type"] = json!(kind);
        let events = step(&mut state, cast(id, level, &["first"]), 1);
        assert!(events
            .iter()
            .any(|e| e["event_type"] == "SpellSavingThrowResolved" && e["payload"]["immunity"] == kind));
        assert!(!holds(&state));
    }
}

#[test]
fn bane_reduces_attacks_and_saves_but_not_ability_checks() {
    let mut state = battle("bane");
    for (id, x) in [("third", 5), ("fourth", 6)] {
        let foe = sk_core::js::spread(&state["enemies"][0], json!({"id":id,"x":x}));
        state["enemies"].as_array_mut().unwrap().push(foe);
    }
    let ids = ["first", "second", "third", "fourth"];
    rejects(&state, cast("bane", 1, &ids), "TOO_MANY_SPELL_TARGETS");
    let events = step(&mut state, cast("bane", 2, &ids), 1);
    assert_eq!(
        events
            .iter()
            .filter(|e| e["event_type"] == "SpellSavingThrowResolved" && e["payload"]["ability"] == "cha")
            .count(),
        4
    );
    for id in ids {
        assert!(game::has_condition(&state, id, "bane-d4"));
        assert!(!game::has_condition(&timed(&state, 60), id, "bane-d4"));
    }
    step(&mut state, end("mage"), 1);
    let hit = resolve(&state, &attack("first", "mage"), 11).unwrap();
    assert!(hit
        .events
        .iter()
        .any(|e| e["event_type"] == "AttackResolved" && e["payload"]["total"] == 11));
    for (kind, total) in [("MakeAbilityCheck", 11), ("MakeSavingThrow", 7)] {
        let check = json!({"command_type":kind,"command_id":"check","actor_id":"first","ability":"wis","difficulty":10});
        let result = resolve(&state, &check, 11).unwrap();
        assert_eq!(result.rolls.last().unwrap()["total"], total, "{kind}");
    }
}

#[test]
fn laughter_uses_intelligence_threshold_and_fall_outlasts_laughter() {
    let id = "tasha-s-hideous-laughter";
    for intelligence in [4, 5] {
        let mut state = battle(id);
        state["enemies"][0]["abilities"]["int"] = json!(intelligence);
        step(&mut state, cast(id, 1, &["first"]), 1);
        for effect in ["prone", "incapacitated"] {
            assert_eq!(game::has_condition(&state, "first", effect), intelligence == 5);
        }
        assert_eq!(holds(&state), intelligence == 5);
        if intelligence == 5 {
            let events = step(&mut state, damage("first", "fire"), 1);
            assert!(events
                .iter()
                .any(|e| e["event_type"] == "SpellSavingThrowResolved" && e["payload"]["mode"] == "advantage"));
            step(&mut state, end("mage"), 1);
            let stand =
                json!({"command_type":"UseCombatAction","command_id":"stand","action_id":"stand-up","actor_id":"first","server_authoritative":true});
            assert!(resolve(&state, &stand, 20).is_err());
            step(&mut state, end("first"), 20);
            assert!(game::has_condition(&state, "first", "prone"));
            assert!(!game::has_condition(&state, "first", "incapacitated"));
            assert!(!holds(&state));
        }
    }
}

#[test]
fn hypnotic_pattern_includes_civilians_and_excludes_unseeing_and_immune_creatures() {
    let id = "hypnotic-pattern";
    let mut state = battle(id);
    state["enemies"][0]["x"] = json!(7);
    state["enemies"][1]["x"] = json!(8);
    state["enemies"][1]["condition_immunities"] = json!(["charmed"]);
    state["mechanics"]["conditions"] = json!({"first":[{"id":"magical-darkness"}]});
    state["scene"]["location_id"] = json!("hall");
    state["social"] = json!({"npcs":[{"id":"visitor","name":"Гость","location_id":"hall",
        "visibility":"party","available":true,"abilities":{"wis":10}}]});
    state["npc_world"] = json!({"placements":[{"npc_id":"visitor","location_id":"hall","x":6,"y":3}]});
    let events = step(&mut state, area(id, 3, 7, &[]), 1);
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "NpcSavingThrowResolved" && e["payload"]["saved"] == false));
    for effect in ["charmed", "incapacitated", "speed-zero"] {
        assert!(game::has_condition(&state, "visitor", effect));
        for who in ["first", "second", "mage"] {
            assert!(!game::has_condition(&state, who, effect));
        }
        assert!(!game::has_condition(&timed(&state, 60), "visitor", effect));
    }
    let hurt = json!({"command_type":"HarmNpc","command_id":"harm-visitor","npc_id":"visitor","amount":1});
    step(&mut state, hurt, 1);
    for effect in ["charmed", "incapacitated", "speed-zero"] {
        assert!(!game::has_condition(&state, "visitor", effect));
    }
    assert!(!holds(&state));
}

#[test]
fn mixed_senses_remain_bound_to_target_ids() {
    let id = "blindness-deafness";
    let mut state = battle(id);
    for option in ["blinded,", "deafened,deafened,blinded", "frightened,blinded"] {
        rejects(&state, debuff(id, 3, &["first", "second"], option), "SPELL_OPTION_REQUIRED");
    }
    let initial = normalize_campaign_state(&state).unwrap();
    state = initial.clone();
    let mut events = step(&mut state, debuff(id, 3, &["second", "first"], "deafened,blinded"), 1);
    assert!(game::has_condition(&state, "first", "blinded"));
    assert!(!game::has_condition(&state, "first", "deafened"));
    assert!(game::has_condition(&state, "second", "deafened"));
    assert!(!game::has_condition(&state, "second", "blinded"));
    events.extend(step(&mut state, end("mage"), 1));
    events.extend(step(&mut state, end("first"), 20));
    assert!(!game::has_condition(&state, "first", "blinded"));
    assert!(game::has_condition(&state, "second", "deafened"));
    events.extend(step(&mut state, end("second"), 20));
    assert!(!game::has_condition(&state, "second", "deafened"));
    assert_eq!(replay_events(&initial, &events).unwrap(), state);
}
fn duel() -> Value {
    let mut state = battle("compelled-duel");
    state["players"][0]["characterClass"] = json!("paladin");
    state["players"][0]["abilities"]["cha"] = json!(18);
    state["enemies"][0]["x"] = json!(6);
    state["enemies"][1]["x"] = json!(5);
    state
}

fn walk(x: i64) -> Value {
    json!({"command_type":"MoveActor","actor_id":"first","command_id":format!("walk-{x}"),"to":{"x":x,"y":3},"server_authoritative":true})
}

#[test]
fn duel_checks_a_path_once_after_success_and_again_next_turn() {
    let id = "compelled-duel";
    let mut state = normalize_campaign_state(&duel()).unwrap();
    let initial = state.clone();
    let mut events = step(&mut state, cast(id, 1, &["first"]), 1);
    assert!(holds(&state));
    assert_eq!(state["mechanics"]["combat"]["action_economy"]["mage"]["bonus_action"], false);
    events.extend(step(&mut state, end("mage"), 1));
    let inside = step(&mut state, walk(7), 1);
    assert!(!inside.iter().any(|e| e["event_type"] == "SpellSavingThrowResolved"));
    events.extend(inside);
    let refused = step(&mut state, walk(8), 1);
    assert!(refused
        .iter()
        .any(|e| e["event_type"] == "SpellSavingThrowResolved" && e["payload"]["saved"] == false));
    assert_eq!(state["enemies"][0]["x"], 7);
    assert_eq!(state["mechanics"]["combat"]["action_economy"]["first"]["movement_spent"], 5);
    events.extend(refused);
    events.extend(step(&mut state, walk(8), 20));
    assert!(game::has_condition(&state, "first", "duel-free-movement"));
    let free = step(&mut state, walk(9), 1);
    assert!(!free.iter().any(|e| e["event_type"] == "SpellSavingThrowResolved"));
    events.extend(free);
    events.extend(step(&mut state, end("first"), 1));
    assert!(!game::has_condition(&state, "first", "duel-free-movement"));
    assert!(holds(&state));
    events.extend(step(&mut state, end("second"), 1));
    events.extend(step(&mut state, end("mage"), 1));
    assert!(!holds(&state));
    assert_eq!(replay_events(&initial, &events).unwrap(), state);
}

#[test]
fn duel_attack_penalty_exempts_the_challenger_and_ends_on_outside_harm() {
    let id = "compelled-duel";
    let mut state = duel();
    state["enemies"][0]["x"] = json!(2);
    state["enemies"][1]["x"] = json!(3);
    let command = cast(id, 1, &["first"]);
    let mut saved = state.clone();
    step(&mut saved, command.clone(), 20);
    assert!(!holds(&saved));
    state["mechanics"]["conditions"] = json!({"first":[{"id":"invisible"}]});
    rejects(&state, command.clone(), "SPELL_TARGET_REQUIRES_SIGHT");
    state["mechanics"]["conditions"] = json!({});
    step(&mut state, command, 1);
    step(&mut state, damage("first", "fire"), 1);
    assert!(holds(&state));
    let mut own = state.clone();
    step(&mut own, end("mage"), 1);
    for (victim, mode) in [("mage", "normal"), ("second", "disadvantage")] {
        let hit = resolve(&own, &attack("first", victim), 1).unwrap();
        assert!(hit
            .events
            .iter()
            .any(|e| e["event_type"] == "AttackResolved" && e["payload"]["mode"] == mode));
    }
    let mut friend = state["players"][0].clone();
    friend["id"] = json!("friend");
    friend["characterClass"] = json!("wizard");
    friend["x"] = json!(4);
    friend["knownSpellIds"] = json!(["hold-person"]);
    friend["preparedSpellIds"] = json!(["hold-person"]);
    state["players"].as_array_mut().unwrap().push(friend);
    state["partyMemberIds"] = json!(["mage", "friend"]);
    state["mechanics"]["resources"]["friend"] = state["mechanics"]["resources"]["mage"].clone();
    state["mechanics"]["combat"]["initiative"][1]["actor_id"] = json!("friend");
    step(&mut state, end("mage"), 1);
    for action in [cast("hold-person", 2, &["first"]), damage("first", "fire")] {
        let mut branch = state.clone();
        let hurt = sk_core::js::spread(&action, json!({"actor_id":"friend","command_id":"interfere"}));
        step(&mut branch, hurt, 20);
        assert!(!holds(&branch), "{action}");
    }
}
fn direction() -> Value {
    json!({"command_type":"UseCombatAction","actor_id":"mage","command_id":"direct-east",
        "action_id":"compulsion-east","target_id":"mage","target_ids":["mage"],"server_authoritative":true})
}

#[test]
fn compulsion_group_members_move_and_save_in_the_order_they_end_their_turns() {
    let mut state = battle("compulsion");
    state["players"][0]["characterClass"] = json!("bard");
    state["players"][0]["abilities"]["cha"] = json!(18);
    state["mechanics"]["combat"]["group_initiative"] = json!(true);
    state["enemies"][0]["x"] = json!(5);
    state["enemies"][1]["x"] = json!(5);
    state["enemies"][1]["y"] = json!(5);
    let initial = normalize_campaign_state(&state).unwrap();
    state = initial.clone();
    let mut events = step(&mut state, cast("compulsion", 4, &["first", "second"]), 1);
    events.extend(step(&mut state, direction(), 1));
    events.extend(step(&mut state, end("mage"), 1));
    events.extend(step(&mut state, end("second"), 20));
    assert_eq!(state["enemies"][1]["x"], 11);
    assert_eq!(state["enemies"][0]["x"], 5);
    assert!(!game::has_condition(&state, "second", "compelled"));
    assert!(game::has_condition(&state, "first", "compelled"));
    events.extend(step(&mut state, end("first"), 20));
    assert_eq!(state["enemies"][0]["x"], 11);
    assert!(!holds(&state));
    assert_eq!(events.iter().filter(|e| e["event_type"] == "ActorMoved").count(), 2);
    assert_eq!(replay_events(&initial, &events).unwrap(), state);
}

#[test]
fn compulsion_hearing_visibility_and_immunity_precede_the_roll() {
    let mut state = battle("compulsion");
    state["players"][0]["characterClass"] = json!("bard");
    let spell = cast("compulsion", 4, &["first"]);
    for (condition, code) in [("deafened", "INVALID_SPELL_TARGET"), ("invisible", "SPELL_TARGET_REQUIRES_SIGHT")] {
        state["mechanics"]["conditions"] = json!({"first":[{"id":condition}]});
        rejects(&state, spell.clone(), code);
    }
    state["mechanics"]["conditions"] = json!({"first":[{"id":"charm-immune"},{"id":"next-save-minus-d4"}]});
    let events = step(&mut state, spell, 1);
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "SpellSavingThrowResolved" && e["payload"]["automatic_success"] == true));
    assert!(game::has_condition(&state, "first", "next-save-minus-d4"));
    assert!(!holds(&state));
    let cards = sk_rules::derived::combat_actions(Some(&state), game::find_actor(&state, "mage").unwrap());
    assert!(!cards.as_array().unwrap().iter().any(|a| a["id"] == "compulsion-east"));
    step(&mut state, end("mage"), 1);
    step(&mut state, end("first"), 1);
    step(&mut state, end("second"), 1);
    rejects(&state, direction(), "COMBAT_ACTION_NOT_AVAILABLE");
}

#[test]
fn fear_prevents_approach_and_hinders_checks_only_in_sight() {
    let mut state = battle("cause-fear");
    state["enemies"][0]["x"] = json!(6);
    step(&mut state, cast("cause-fear", 1, &["first"]), 1);
    step(&mut state, end("mage"), 1);
    rejects(&state, walk(5), "FRIGHTENED_CLOSER");
    let check = json!({"command_type":"MakeAbilityCheck","command_id":"check","actor_id":"first","ability":"wis","difficulty":10});
    assert_eq!(resolve(&state, &check, 11).unwrap().rolls[0]["mode"], "disadvantage");
    for y in 0..7 {
        state["scene"]["cells"][y * 16 + 3]["type"] = json!("wall");
    }
    assert_eq!(resolve(&state, &check, 11).unwrap().rolls[0]["mode"], "normal");
    step(&mut state, end("first"), 20);
    assert!(!holds(&state));
}
fn charm_battle(id: &str) -> Value {
    let mut state = battle(id);
    if id == "animal-friendship" {
        state["players"][0]["characterClass"] = json!("druid");
        for foe in state["enemies"].as_array_mut().unwrap() {
            foe["creature_type"] = json!("beast");
            foe["abilities"]["int"] = json!(3);
        }
    }
    state
}

#[test]
fn charm_is_personal_has_real_saves_and_only_some_spells_leave_awareness() {
    for (id, level, seconds) in [("animal-friendship", 1, 86400), ("charm-person", 1, 3600), ("charm-monster", 4, 3600)] {
        let mut state = charm_battle(id);
        let mut saved = state.clone();
        let command = cast(id, level + 1, &["first", "second"]);
        rejects(&state, cast(id, level, &["first", "second"]), "TOO_MANY_SPELL_TARGETS");
        step(&mut saved, command.clone(), 20);
        assert!(!game::has_condition(&saved, "first", "charmed"));
        assert!(!game::has_condition(&saved, "first", "charm-aware"));
        let events = step(&mut state, command, 1);
        let mode = if id == "animal-friendship" { "normal" } else { "advantage" };
        assert_eq!(
            events
                .iter()
                .filter(|e| e["event_type"] == "SpellSavingThrowResolved" && e["payload"]["mode"] == mode)
                .count(),
            2,
            "{id}"
        );
        let check = |target: &str, skill: &str| json!({"command_type":"MakeAbilityCheck","actor_id":"mage","command_id":"talk","target_id":target,"skill":skill,"difficulty":12});
        for (target, skill, expected) in [
            ("first", "persuasion", "advantage"),
            ("first", "athletics", "normal"),
            ("mage", "persuasion", "normal"),
        ] {
            assert_eq!(
                resolve(&state, &check(target, skill), 12).unwrap().rolls[0]["mode"],
                expected,
                "{id} {skill}"
            );
        }
        let aware = id != "animal-friendship";
        assert!(game::has_condition(&timed(&state, seconds - 1), "first", "charmed"));
        let expired = timed(&state, seconds);
        assert!(!game::has_condition(&expired, "first", "charmed"));
        assert_eq!(game::has_condition(&expired, "first", "charm-aware"), aware);
        assert_eq!(resolve(&expired, &check("first", "persuasion"), 12).unwrap().rolls[0]["mode"], "normal");
        step(&mut state, end("mage"), 1);
        rejects(&state, attack("first", "mage"), "CHARMED_ATTACK_FORBIDDEN");
        let before = state.clone();
        let hurt = step(&mut state, damage("first", "fire"), 1);
        assert_eq!(replay_events(&before, &hurt).unwrap(), state);
        assert!(!game::has_condition(&state, "first", "charmed"));
        assert_eq!(game::has_condition(&state, "first", "charm-aware"), aware);
        assert!(game::has_condition(&state, "second", "charmed"));
        if aware {
            assert!(game::conditions(&state, "first")
                .iter()
                .any(|c| c["id"] == "charm-aware" && c["source_actor"] == "mage"));
        }
    }
}

#[test]
fn charm_on_a_peaceful_hero_never_starts_combat_and_legacy_events_do_not_grant_knowledge() {
    let mut state = battle("charm-person");
    state["mechanics"]["combat"] = json!({"active":false});
    state["enemies"] = json!([]);
    let friend = sk_core::js::spread(&state["players"][0], json!({"id":"friend","x":2}));
    state["players"].as_array_mut().unwrap().push(friend);
    state["partyMemberIds"] = json!(["mage", "friend"]);
    let events = step(&mut state, cast("charm-person", 1, &["friend"]), 1);
    assert!(!game::combat_active(&state));
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "SpellSavingThrowResolved" && e["payload"]["mode"] == "normal"));
    let mut legacy = state.clone();
    legacy["mechanics"]["conditions"]["friend"][0]
        .as_object_mut()
        .unwrap()
        .remove("charm_version");
    assert!(!game::has_condition(&timed(&legacy, 3600), "friend", "charm-aware"));
    let mut dispelled = state.clone();
    dispelled = apply_game_event(
        &dispelled,
        &json!({"event_type":"ConditionRemoved","target_ids":["friend"],"payload":{"condition":"charmed"}}),
    )
    .unwrap();
    assert!(game::has_condition(&dispelled, "friend", "charm-aware"));
    assert!(game::has_condition(&timed(&state, 3600), "friend", "charm-aware"));
}

#[test]
fn a_new_hostile_condition_ends_charm_without_damage() {
    let mut state = battle("charm-monster");
    state["players"][0]["preparedSpellIds"] = json!(["charm-monster", "blindness-deafness"]);
    state["players"][0]["knownSpellIds"] = state["players"][0]["preparedSpellIds"].clone();
    step(&mut state, cast("charm-monster", 4, &["first"]), 1);
    step(&mut state, end("mage"), 1);
    step(&mut state, end("first"), 1);
    step(&mut state, end("second"), 1);
    let command = sk_core::js::spread(&debuff("blindness-deafness", 2, &["first"], "deafened"), json!({"command_id":"harm"}));
    let events = step(&mut state, command, 1);
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "ConditionRemoved" && e["payload"]["trigger"] == "harm"));
    assert!(game::has_condition(&state, "first", "charm-aware"));
    assert!(!game::has_condition(&state, "first", "charmed"));
    assert!(game::has_condition(&state, "first", "deafened"));
}

#[test]
fn a_civilian_treats_only_the_caster_as_friendly_until_expiry() {
    let mut state = battle("charm-monster");
    state["mechanics"]["combat"] = json!({"active":false});
    state["enemies"] = json!([]);
    state["scene"]["location_id"] = json!("hall");
    state["social"] = json!({"npcs":[{"id":"visitor","name":"Гость","location_id":"hall",
        "visibility":"party","available":true,"abilities":{"wis":10}}]});
    state["npc_world"] = json!({"placements":[{"npc_id":"visitor","location_id":"hall","x":3,"y":3}]});
    let difficulty = |state: &Value, actor: &str| {
        let params = json!({"state":state,"npcId":"visitor","heroId":actor,"message":"убеждаю"});
        sk_social::npc_social_check::build_npc_social_check_policy(&params).unwrap()["difficulty"].clone()
    };
    let ordinary = difficulty(&state, "mage");
    let events = step(&mut state, cast("charm-monster", 4, &["visitor"]), 1);
    assert!(!game::combat_active(&state));
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "SpellSavingThrowResolved" && e["payload"]["mode"] == "normal"));
    assert!(game::has_condition(&state, "visitor", "charmed"));
    assert!(difficulty(&state, "mage").as_f64().unwrap() < ordinary.as_f64().unwrap());
    assert_eq!(difficulty(&state, "other"), ordinary);
    let expired = timed(&state, 3600);
    assert!(game::has_condition(&expired, "visitor", "charm-aware"));
    assert_eq!(difficulty(&expired, "mage"), ordinary);
    let hurt = json!({"command_type":"HarmNpc","command_id":"harm-visitor","npc_id":"visitor","amount":1,"source_actor_id":"mage"});
    step(&mut state, hurt, 1);
    assert!(!game::has_condition(&state, "visitor", "charmed"));
    assert!(game::has_condition(&state, "visitor", "charm-aware"));
}

#[test]
fn charm_immunity_and_hostile_secondary_target_are_checked_individually() {
    for (id, level) in [("animal-friendship", 1), ("charm-person", 1), ("charm-monster", 4)] {
        let mut state = charm_battle(id);
        state["enemies"][1]["condition_immunities"] = json!(["charmed"]);
        step(&mut state, cast(id, level + 1, &["first", "second"]), 1);
        assert!(game::has_condition(&state, "first", "charmed"));
        assert!(!game::has_condition(&state, "second", "charmed"));
        assert!(!game::has_condition(&timed(&state, 86400), "second", "charm-aware"));
    }
    let mut state = battle("hold-person");
    state["mechanics"]["conditions"] = json!({"mage":[{"id":"charmed","source_actor":"second","spell_id":"charm-person","charm_version":1}]});
    rejects(&state, cast("hold-person", 3, &["first", "second"]), "CHARMED_ATTACK_FORBIDDEN");
    assert_eq!(state["mechanics"]["resources"]["mage"]["spell_slots_3"]["current"], 1);
}

#[test]
fn ongoing_haste_expires_once_and_lethargy_ends_on_the_next_turn() {
    let mut state = battle("haste");
    step(&mut state, cast("haste", 3, &["mage"]), 1);
    assert!(game::has_condition(&timed(&state, 59), "mage", "hasted"));
    state = timed(&state, 60);
    assert!(!holds(&state));
    assert!(!game::has_condition(&state, "mage", "hasted"));
    assert!(game::has_condition(&state, "mage", "haste-lethargy"));
    for actor in ["mage", "first", "second"] {
        step(&mut state, end(actor), 1);
    }
    rejects(&state, attack("mage", "first"), "HASTE_LETHARGY");
    step(&mut state, end("mage"), 1);
    assert!(!game::has_condition(&state, "mage", "haste-lethargy"));
}

#[test]
fn ongoing_stone_needs_three_failures_and_the_entire_duration() {
    let mut state = battle("flesh-to-stone");
    let mut saved = state.clone();
    step(&mut saved, cast("flesh-to-stone", 6, &["first"]), 20);
    assert!(!holds(&saved));
    step(&mut state, cast("flesh-to-stone", 6, &["first"]), 1);
    for failure in 1..=3 {
        step(&mut state, end("mage"), 1);
        if failure == 3 {
            let mut immune = state.clone();
            immune["enemies"][0]["condition_immunities"] = json!(["petrified"]);
            step(&mut immune, end("first"), 1);
            assert!(!game::has_condition(&immune, "first", "petrified"));
            assert!(!holds(&immune));
        }
        step(&mut state, end("first"), 1);
        assert_eq!(game::has_condition(&state, "first", "petrified"), failure == 3);
        step(&mut state, end("second"), 1);
    }
    let effect = &state["mechanics"]["concentration"]["mage"]["effect_id"];
    let broken = apply_game_event(&state, &json!({"event_type":"ConcentrationEnded","actor_id":"mage","target_ids":["mage"],
        "payload":{"effect_id":effect,"reason":"damage"}})).unwrap();
    assert!(!game::has_condition(&broken, "first", "petrified"));
    let permanent = timed(&state, 60);
    assert!(!holds(&permanent));
    assert!(game::has_condition(&timed(&permanent, 3600), "first", "petrified"));
}

#[test]
fn ongoing_flame_arrows_count_misses_hits_and_slot_level() {
    for slot in [3, 5] {
        let mut state = battle("flame-arrows");
        rejects(&state, cast("flame-arrows", slot, &["mage"]), "SPELL_MATERIAL_COMPONENT_REQUIRED");
        state["players"][0]["inventory"].as_array_mut().unwrap().extend([
            json!({"id":"shortbow","item_instance_id":"instance-shortbow","catalog_id":"srd_5_2_1:shortbow","type":"weapon","equipped":true,"quantity":1}),
            json!({"id":"arrows","catalog_id":"srd_5_2_1:arrows-20","quantity":1}),
        ]);
        step(&mut state, cast("flame-arrows", slot, &["mage"]), 1);
        assert!(!holds(&timed(&state, 3600)));
        let mut shot = attack("mage", "second");
        shot["item_id"] = json!("shortbow");
        let total = 12 + 2 * (slot - 3);
        for n in 1..=total {
            for id in ["mage", "first", "second"] { step(&mut state, end(id), 1); }
            let events = step(&mut state, shot.clone(), if n == total { 20 } else { 1 });
            assert_eq!(holds(&state), n < total);
            assert_eq!(events.iter().any(|e| e["event_type"] == "DamageApplied" && e["payload"]["spell_id"] == "flame-arrows"), n == total);
        }
    }
}

#[test]
fn ongoing_synaptic_penalty_excludes_ordinary_saves_and_ends_on_int_save() {
    let mut state = battle("synaptic-static");
    state["enemies"][1]["abilities"]["int"] = json!(2);
    step(&mut state, area("synaptic-static", 5, 5, &[]), 1);
    assert!(!holds(&state));
    assert!(game::has_condition(&state, "first", "synaptic-static"));
    assert!(!game::has_condition(&state, "second", "synaptic-static"));
    assert!(!game::has_condition(&timed(&state, 60), "first", "synaptic-static"));
    step(&mut state, end("mage"), 1);
    let hit = resolve(&state, &attack("first", "mage"), 11).unwrap();
    assert!(hit.events.iter().any(|e| e["event_type"] == "AttackResolved" && e["payload"]["total"] == 9));
    for (kind, total) in [("MakeAbilityCheck", 5), ("MakeSavingThrow", 11)] {
        let check = json!({"command_type":kind,"command_id":"check","actor_id":"first","ability":"wis","difficulty":10});
        let result = resolve(&state, &check, 11).unwrap();
        assert_eq!(result.rolls.last().unwrap()["total"], total, "{kind}");
    }
    step(&mut state, end("first"), 20);
    assert!(!game::has_condition(&state, "first", "synaptic-static"));
}

#[test]
fn ongoing_immolation_damage_follows_a_failed_repeat_save_only() {
    let mut state = battle("immolation");
    step(&mut state, cast("immolation", 5, &["first"]), 1);
    assert!(holds(&state));
    assert!(!holds(&timed(&state, 60)));
    step(&mut state, end("mage"), 1);
    for face in [1, 20] {
        let mut branch = state.clone();
        let events = step(&mut branch, end("first"), face);
        assert_eq!(holds(&branch), face == 1);
        assert_eq!(events.iter().any(|e| e["event_type"] == "DamageApplied" && e["payload"]["spell_id"] == "immolation" && e["payload"]["applied_amount"] == 4), face == 1, "{events:?}");
    }
}

#[test]
fn ongoing_eyebite_reuses_original_dc_and_deadline_and_remembers_resistance() {
    let mut state = battle("eyebite");
    let mut gaze = cast("eyebite", 6, &["first"]);
    gaze["spell_option"] = json!("sickened");
    step(&mut state, gaze, 20);
    assert!(holds(&state));
    let repeat = |target: &str| json!({"command_type":"UseCombatAction","actor_id":"mage","command_id":"gaze-again",
        "action_id":"eyebite-repeat","target_id":target,"target_ids":[target],"server_authoritative":true});
    assert!(resolve(&state, &repeat("second"), 1).is_err());
    for id in ["mage", "first", "second"] { step(&mut state, end(id), 1); }
    rejects(&state, repeat("first"), "EYEBITE_ALREADY_SAVED");
    let events = step(&mut state, repeat("second"), 1);
    assert!(events.iter().all(|e| e["event_type"] != "ResourceSpent" && e["event_type"] != "SpellCast"));
    let c = game::conditions(&state, "second").iter().find(|c| c["id"] == "eyebite-sickened").unwrap();
    assert_eq!(c["expires_at_seconds"], 60);
    assert_eq!(c["save_dc"], 16);
    assert!(!holds(&timed(&state, 60)));
    step(&mut state, end("mage"), 1);
    step(&mut state, end("first"), 1);
    step(&mut state, end("second"), 20);
    rejects(&state, repeat("second"), "EYEBITE_ALREADY_SAVED");
}

#[test]
fn ongoing_eyebite_panic_spends_dash_and_moves_away() {
    let mut state = battle("eyebite");
    state["enemies"][0]["x"] = json!(5);
    let mut gaze = cast("eyebite", 6, &["first"]);
    gaze["spell_option"] = json!("panicked");
    step(&mut state, gaze, 1);
    let events = step(&mut state, end("mage"), 1);
    assert!(events.iter().any(|e| e["event_type"] == "CombatActionUsed" && e["actor_id"] == "first" && e["payload"]["action_id"] == "dash"));
    assert!(events.iter().any(|e| e["event_type"] == "ActorMoved" && e["actor_id"] == "first"));
}

#[test]
fn ongoing_legacy_haste_events_do_not_acquire_new_side_effects() {
    let mut state = battle("haste");
    let events = step(&mut state, cast("haste", 3, &["mage"]), 1);
    let mut old = events.clone();
    for event in &mut old {
        if event["event_type"] == "ConditionAdded" {
            event["payload"].as_object_mut().unwrap().shift_remove("ongoing_version");
        }
    }
    let previous = replay_events(&battle("haste"), &old).unwrap();
    let ended = json!({"event_type":"ConcentrationEnded","actor_id":"mage","target_ids":["mage"],
        "payload":{"effect_id":state["mechanics"]["concentration"]["mage"]["effect_id"],"reason":"damage"}});
    assert!(!game::has_condition(&apply_game_event(&previous, &ended).unwrap(), "mage", "haste-lethargy"));
    let first = apply_game_event(&state, &ended).unwrap();
    let twice = apply_game_event(&first, &ended).unwrap();
    assert_eq!(game::conditions(&twice, "mage").iter().filter(|c| c["id"] == "haste-lethargy").count(), 1);
    let peaceful = apply_game_event(&twice, &json!({"event_type":"CombatEnded","payload":{"round":1}})).unwrap();
    assert!(game::has_condition(&timed(&peaceful, 5), "mage", "haste-lethargy"));
    assert!(!game::has_condition(&timed(&peaceful, 6), "mage", "haste-lethargy"));
}
