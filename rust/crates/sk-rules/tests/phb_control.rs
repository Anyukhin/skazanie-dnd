//! Управление целями и спасброски 2014 через публичный Rules Engine.

use serde_json::{json, Value};
use sk_core::game;
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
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
    let cells: Vec<_> = (0..112).map(|i| json!({ "x": i % 16, "y": i / 16, "type": "floor", "revealed": true })).collect();
    let abilities = json!({ "str": 10, "dex": 10, "con": 10, "int": 10, "wis": 10, "cha": 10 });
    let foe = |id: &str, x: i64| json!({
        "id": id, "name": id, "creature_type": "humanoid", "hp": 40, "maxHp": 40, "armor": 12, "speed": 30,
        "abilities": abilities, "x": x, "y": 3, "alive": true, "attackBonus": 4, "damageDice": 4, "damageBonus": 1, "attackRange": 5
    });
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

#[test]
fn hold_respects_sight_type_and_pairwise_distance() {
    for (spell, slot) in [("hold-person", 3), ("hold-monster", 6)] {
        let mut state = battle(spell);
        let command = cast(spell, slot, &["first", "second"]);
        state["enemies"][1]["x"] = json!(9);
        rejects(&state, command.clone(), "SPELL_TARGETS_TOO_FAR_APART");
        state["enemies"][1]["x"] = json!(8);
        state["mechanics"]["conditions"] = json!({ "second": [{ "id": "invisible" }] });
        rejects(&state, command.clone(), "SPELL_TARGET_REQUIRES_SIGHT");
        state["mechanics"]["conditions"] = json!({ "mage": [{ "id": "blinded" }] });
        rejects(&state, command.clone(), "SPELL_TARGET_REQUIRES_SIGHT");
        state["mechanics"]["conditions"] = json!({});
        if spell == "hold-person" {
            state["enemies"][1]["creature_type"] = json!("beast");
            rejects(&state, command, "INVALID_SPELL_TARGET");
        }
    }
}

#[test]
fn hold_ends_on_each_target_separately_and_replays() {
    let mut state = normalize_campaign_state(&battle("hold-monster")).unwrap();
    let initial = state.clone();
    let mut events = step(&mut state, cast("hold-monster", 6, &["first", "second"]), 1);
    events.extend(step(&mut state, end("mage"), 1));
    events.extend(step(&mut state, end("first"), 20));
    assert!(!game::has_condition(&state, "first", "paralyzed"));
    assert!(game::has_condition(&state, "second", "paralyzed"));
    assert!(holds(&state));
    events.extend(step(&mut state, end("second"), 20));
    assert!(!game::has_condition(&state, "second", "paralyzed"));
    assert!(!holds(&state));
    assert_eq!(events.iter().filter(|e| e["event_type"] == "ConcentrationEnded").count(), 1);
    assert_eq!(replay_events(&initial, &events).unwrap(), state);
}

#[test]
fn no_concentration_if_everyone_saves_or_is_immune() {
    for (spell, slot, face) in [("hold-person", 3, 20), ("hold-monster", 6, 1), ("bane", 1, 20)] {
        let mut state = battle(spell);
        if face == 1 {
            state["enemies"][0]["condition_immunities"] = json!(["paralyzed"]);
            state["enemies"][1]["creature_type"] = json!("undead");
        }
        let events = step(&mut state, cast(spell, slot, &["first", "second"]), face);
        assert_eq!(events.iter().filter(|e| e["event_type"] == "SpellSavingThrowResolved").count(), 2);
        assert_eq!(events.iter().filter(|e| e["event_type"] == "ConcentrationEnded").count(), 1);
        assert_eq!(state["mechanics"]["resources"]["mage"][format!("spell_slots_{slot}")]["current"], 0);
        assert!(!holds(&state));
    }
}

fn curse(slot: i64, option: &str) -> Value {
    let mut command = cast("bestow-curse", slot, &["first"]);
    command["spell_option"] = json!(option);
    command
}

#[test]
fn curse_disadvantage_follows_the_selected_ability_only() {
    let mut state = battle("bestow-curse");
    rejects(&state, cast("bestow-curse", 3, &["first"]), "SPELL_OPTION_REQUIRED");
    rejects(&state, curse(3, "extra-damage"), "SPELL_OPTION_REQUIRED");
    let mut saved = state.clone();
    step(&mut saved, curse(3, "dex"), 20);
    assert!(!holds(&saved));
    assert!(!game::has_condition(&saved, "first", "bestow-curse:dex"));
    let events = step(&mut state, curse(3, "dex"), 1);
    assert!(events.iter().all(|e| e["event_type"] != "DamageApplied"));
    for kind in ["MakeAbilityCheck", "MakeSavingThrow"] {
        for (ability, mode) in [("dex", "disadvantage"), ("wis", "normal")] {
            let check = json!({ "command_type": kind, "command_id": "check", "actor_id": "first", "ability": ability, "difficulty": 10 });
            let checked = resolve(&state, &check, 12).unwrap();
            assert_eq!(checked.rolls[0]["mode"], mode, "{kind} {ability}");
        }
    }
}

#[test]
fn cursed_attacker_has_disadvantage_only_against_caster() {
    let mut state = battle("bestow-curse");
    state["enemies"][1]["x"] = json!(3);
    step(&mut state, curse(3, "attacks-against-caster"), 1);
    step(&mut state, end("mage"), 1);
    for (victim, mode) in [("mage", "disadvantage"), ("second", "normal")] {
        let attack = json!({ "command_type": "MakeAttack", "command_id": "attack", "actor_id": "first", "target_id": victim, "target_ids": [victim], "server_authoritative": true });
        let result = resolve(&state, &attack, 1).unwrap();
        let event = result.events.iter().find(|e| e["event_type"] == "AttackResolved").unwrap();
        assert_eq!(event["payload"]["mode"], mode);
    }
}

#[test]
fn curse_slot_controls_duration_and_replacing_concentration() {
    for (slot, minutes) in [(3, 1), (4, 10), (5, 480), (6, 480)] {
        let mut state = battle("bestow-curse");
        state["mechanics"]["concentration"] = json!({ "mage": { "effect_id": "other" } });
        step(&mut state, curse(slot, "dex"), 1);
        let curse = game::conditions(&state, "first").iter().find(|c| c["id"] == "bestow-curse:dex").unwrap();
        assert_eq!(curse["expires_at_seconds"].as_i64().unwrap() - curse["started_at_seconds"].as_i64().unwrap(), minutes * 60);
        let expected = if slot < 5 { curse["effect_id"].clone() } else { json!("other") };
        assert_eq!(state["mechanics"]["concentration"]["mage"]["effect_id"], expected);
        let wait = |amount| json!({ "command_type": "AdvanceTime", "actor_id": "mage", "command_id": format!("wait-{amount}"), "amount": amount, "unit": "minute" });
        if minutes > 1 {
            step(&mut state, wait(minutes - 1), 1);
            assert!(game::has_condition(&state, "first", "bestow-curse:dex"));
        }
        step(&mut state, wait(1), 1);
        assert!(!game::has_condition(&state, "first", "bestow-curse:dex"));
        assert_eq!(state["mechanics"]["concentration"]["mage"]["effect_id"], if slot < 5 { Value::Null } else { json!("other") });
    }
}

#[test]
fn curse_start_save_spends_only_the_action_and_never_ends_curse() {
    let mut state = battle("bestow-curse");
    step(&mut state, curse(3, "waste-action"), 1);
    for (face, success) in [(1, false), (20, true)] {
        let mut turn = state.clone();
        let events = step(&mut turn, end("mage"), face);
        let save = events.iter().find(|e| e["event_type"] == "SpellSavingThrowResolved" && e["payload"]["spell_id"] == "bestow-curse").unwrap();
        assert_eq!(save["target_ids"][0], "first");
        assert_eq!(save["payload"]["saved"], success);
        let economy = &turn["mechanics"]["combat"]["action_economy"]["first"];
        assert_eq!(economy["action"], success);
        assert_eq!(economy["bonus_action"], true);
        assert_eq!(economy["reaction"], true);
        assert!(game::has_condition(&turn, "first", "bestow-curse:waste-action"));
        assert!(holds(&turn));
    }
}

#[test]
fn pattern_excludes_blind_actors_and_breaks_only_on_the_damaged_target() {
    let mut state = battle("hypnotic-pattern");
    state["enemies"][0]["x"] = json!(6);
    state["enemies"][1]["x"] = json!(7);
    let mut blind = state["enemies"][0].clone();
    blind["id"] = json!("blind");
    blind["x"] = json!(8);
    state["enemies"].as_array_mut().unwrap().push(blind);
    state["mechanics"]["conditions"] = json!({ "blind": [{ "id": "blinded" }] });
    let events = step(&mut state, area("hypnotic-pattern", 3, 7, &[]), 1);
    assert_eq!(events.iter().filter(|e| e["event_type"] == "SpellSavingThrowResolved").count(), 2);
    assert!(!game::has_condition(&state, "blind", "charmed"));
    step(&mut state, damage("first", "fire"), 1);
    for id in ["charmed", "incapacitated", "speed-zero"] {
        assert!(!game::has_condition(&state, "first", id));
        assert!(game::has_condition(&state, "second", id));
    }
    assert!(holds(&state));
    step(&mut state, damage("second", "fire"), 1);
    assert!(!holds(&state));
}

#[test]
fn sleep_counts_lowest_hit_points_and_skips_undead_and_charm_immunity() {
    let mut state = battle("sleep");
    state["enemies"][0]["x"] = json!(6);
    state["enemies"][0]["hp"] = json!(5);
    state["enemies"][1]["x"] = json!(7);
    state["enemies"][1]["hp"] = json!(3);
    for (id, x) in [("undead", 8), ("immune", 9)] {
        let mut extra = state["enemies"][0].clone();
        extra["id"] = json!(id);
        extra["x"] = json!(x);
        extra["hp"] = json!(1);
        if id == "undead" {
            extra["creature_type"] = json!("undead");
        } else {
            extra["condition_immunities"] = json!(["charmed"]);
        }
        state["enemies"].as_array_mut().unwrap().push(extra);
    }
    let events = step(&mut state, area("sleep", 2, 7, &[]), 1);
    assert!(events.iter().any(|e| e["event_type"] == "DieRolled" && e["payload"]["total"] == 7));
    let sleepers: Vec<_> = events.iter().filter(|e| e["event_type"] == "ConditionAdded" && e["payload"]["condition"] == "unconscious").collect();
    assert_eq!(sleepers.len(), 1);
    assert_eq!(sleepers[0]["target_ids"][0], "second");
    assert_eq!(sleepers[0]["payload"]["expires_at_seconds"], 60);
    state["mechanics"]["temporary_hp"] = json!({ "second": 5 });
    step(&mut state, damage("second", "cold"), 1);
    assert!(!game::has_condition(&state, "second", "magical-sleep"));
    assert!(!game::has_condition(&state, "second", "unconscious"));
    assert_eq!(game::actor_hp(game::find_actor(&state, "second").unwrap()), 3);
}

#[test]
fn sleep_ignores_prevented_damage_and_preserves_other_unconsciousness_and_legacy_replay() {
    let mut state = battle("sleep");
    state["enemies"][0]["x"] = json!(7);
    state["enemies"][0]["hp"] = json!(4);
    state["enemies"][0]["damage_immunities"] = json!(["fire"]);
    step(&mut state, area("sleep", 1, 7, &[]), 1);
    let initial = state.clone();
    let mut events = step(&mut state, damage("first", "fire"), 1);
    assert!(game::has_condition(&state, "first", "magical-sleep"));
    assert_eq!(replay_events(&initial, &events).unwrap(), state);
    let fire = events.iter_mut().find(|e| e["event_type"] == "DamageApplied").unwrap();
    assert_eq!(fire["payload"]["applied_amount"], 0);
    fire["payload"].as_object_mut().unwrap().shift_remove("sleep_wake_version");
    let legacy = replay_events(&initial, &events).unwrap();
    assert!(!game::has_condition(&legacy, "first", "magical-sleep"));
    game::conditions_mut(&mut state, "first").push(json!({ "id": "unconscious", "effect_id": "other", "source_actor": "second" }));
    step(&mut state, damage("first", "cold"), 1);
    assert!(!game::has_condition(&state, "first", "magical-sleep"));
    let effects: Vec<_> = game::conditions(&state, "first").iter().filter(|c| c["id"] == "unconscious").collect();
    assert_eq!(effects.len(), 1);
    assert_eq!(effects[0]["effect_id"], "other");
}

#[test]
fn laughter_damage_save_does_not_depend_on_prone_immunity() {
    let spell = "tasha-s-hideous-laughter";
    for immune in [true, false] {
        let mut state = battle(spell);
        if immune {
            state["enemies"][0]["condition_immunities"] = json!(["prone"]);
        }
        step(&mut state, cast(spell, 1, &["first"]), 1);
        assert!(game::has_condition(&state, "first", "incapacitated"));
        assert_eq!(game::has_condition(&state, "first", "prone"), !immune);
        let events = step(&mut state, damage("first", "fire"), 20);
        let saves: Vec<_> = events.iter().filter(|e| e["event_type"] == "SpellSavingThrowResolved" && e["payload"]["trigger"] == "damage-repeat").collect();
        assert_eq!(saves.len(), 1);
        assert_eq!(saves[0]["payload"]["mode"], "advantage");
        assert!(!game::has_condition(&state, "first", "incapacitated"));
        assert_eq!(game::has_condition(&state, "first", "prone"), !immune);
        assert!(!holds(&state));
    }
}

#[test]
fn command_grovel_blocks_action_then_leaves_the_target_prone() {
    let mut state = battle("command");
    let mut command = cast("command", 1, &["first"]);
    command["spell_option"] = json!("drop");
    rejects(&state, command.clone(), "SPELL_OPTION_REQUIRED");
    command["spell_option"] = json!("grovel");
    step(&mut state, command, 1);
    step(&mut state, end("mage"), 1);
    rejects(&state, json!({ "command_type": "UseCombatAction", "command_id": "dash", "actor_id": "first", "action_id": "dash", "server_authoritative": true }), "COMMAND_RESTRICTS_TURN");
    step(&mut state, end("first"), 1);
    assert!(game::has_condition(&state, "first", "prone"));
    assert!(!game::has_condition(&state, "first", "command:grovel"));
}

#[test]
fn fear_does_not_grant_an_end_save_in_sight_of_the_caster() {
    let mut state = battle("fear");
    step(&mut state, area("fear", 3, 6, &[]), 1);
    step(&mut state, end("mage"), 1);
    assert!(game::has_condition(&state, "first", "frightened"));
    let events = step(&mut state, end("first"), 20);
    assert!(!events.iter().any(|e| e["event_type"] == "SpellSavingThrowResolved"));
    assert!(game::has_condition(&state, "first", "frightened"));
}

#[test]
fn slow_requires_a_single_cube_and_ends_on_a_successful_repeat() {
    let mut state = battle("slow");
    state["enemies"][1]["x"] = json!(14);
    rejects(&state, area("slow", 3, 4, &["first", "second"]), "INVALID_SPELL_TARGET");
    state["enemies"][1]["x"] = json!(5);
    step(&mut state, area("slow", 3, 4, &["first"]), 1);
    assert!(game::has_condition(&state, "first", "slowed"));
    assert!(!game::has_condition(&state, "second", "slowed"));
    step(&mut state, end("mage"), 1);
    let mut used_bonus = state.clone();
    used_bonus["mechanics"]["combat"]["action_economy"]["first"]["bonus_action"] = json!(false);
    rejects(&used_bonus, json!({ "command_type": "MakeAttack", "command_id": "swing", "actor_id": "first", "target_id": "mage", "target_ids": ["mage"], "server_authoritative": true }), "ACTION_SPENT");
    step(&mut state, end("first"), 20);
    assert!(!game::has_condition(&state, "first", "slowed"));
    assert!(!holds(&state));
}

#[test]
fn legacy_cards_stay_separate() {
    let card = |id: &str| sk_combat_content::combat_spells::canonical_combat_spell_for(Some(&json!(id)), Some(&json!({ "rulesetId": "srd_5_2_1" }))).unwrap();
    assert_eq!(card("bestow-curse")["mechanicsSupport"], "heuristic");
    assert_eq!(card("slow")["target"], "enemy");
    assert!(card("command")["spellOptions"].as_array().unwrap().contains(&json!("drop")));
    assert!(card("hold-person")["maxTargetSeparationFeet"].is_null());
}

#[test]
fn animal_friendship_needs_a_beast_that_sees_and_hears_the_caster() {
    let spell = "animal-friendship";
    let mut state = battle(spell);
    state["players"][0]["characterClass"] = json!("druid");
    let cast = cast(spell, 2, &["first", "second"]);
    rejects(&state, cast.clone(), "INVALID_SPELL_TARGET");
    for i in 0..2 {
        state["enemies"][i]["creature_type"] = json!("beast");
        state["enemies"][i]["abilities"]["int"] = json!(3 + i);
    }
    for condition in ["blinded", "deafened"] {
        state["mechanics"]["conditions"] = json!({ "first": [{ "id": condition }] });
        rejects(&state, cast.clone(), "INVALID_SPELL_TARGET");
    }
    state["mechanics"]["conditions"] = json!({});
    step(&mut state, cast, 1);
    let charm = game::conditions(&state, "first").iter().find(|condition| condition["id"] == "charmed").unwrap();
    assert_eq!(charm["expires_at_seconds"], 86_400);
    assert!(!game::has_condition(&state, "second", "charmed"));
    step(&mut state, end("mage"), 1);
    rejects(&state, attack("first", "mage"), "CHARMED_ATTACK_FORBIDDEN");
    step(&mut state, damage("first", "fire"), 1);
    assert!(!game::has_condition(&state, "first", "charmed"));
}

fn attack(source: &str, target: &str) -> Value {
    json!({ "command_type": "MakeAttack", "command_id": "strike", "actor_id": source, "target_id": target, "target_ids": [target], "server_authoritative": true })
}

// У паладина до 12 уровня ещё нет этих кругов. Для проверки обработчика
// выдаём барду проверяемое заклинание через его расширенный список.
fn smite(spell: &str, level: i64, hp: i64) -> Value {
    let mut state = battle(spell);
    state["players"][0]["characterClass"] = json!("bard");
    state["players"][0]["abilities"]["cha"] = json!(18);
    state["players"][0]["creationBenefits"] = json!({ "expanded_spells": [spell] });
    state["enemies"][0]["hp"] = json!(hp);
    state["enemies"][0]["maxHp"] = json!(hp);
    step(&mut state, cast(spell, level, &["mage"]), 1);
    assert!(holds(&state));
    assert_eq!(state["mechanics"]["combat"]["action_economy"]["mage"]["bonus_action"], false);
    state
}

#[test]
fn staggering_smite_miss_save_failure_and_expiry() {
    let spell = "staggering-smite";
    let initial = smite(spell, 4, 100);
    let mut missed = initial.clone();
    step(&mut missed, attack("mage", "first"), 1);
    assert!(game::has_condition(&missed, "mage", "next-weapon-hit:staggering-smite"));
    assert!(holds(&missed));
    for (face, failed) in [(12, true), (18, false)] {
        let mut state = initial.clone();
        let events = step(&mut state, attack("mage", "first"), face);
        let damage = events.iter().find(|e| e["event_type"] == "DamageApplied" && e["payload"]["spell_id"] == spell).unwrap();
        assert_eq!(damage["payload"]["applied_amount"], 24);
        assert_eq!(damage["payload"]["damage_type"], "psychic");
        assert_eq!(game::has_condition(&state, "first", spell), failed);
        assert!(!holds(&state));
        step(&mut state, end("mage"), 1);
        let result = resolve(&state, &attack("first", "mage"), 1).unwrap();
        assert_eq!(result.rolls[0]["mode"], if failed { "disadvantage" } else { "normal" });
        let check = json!({ "command_type": "MakeAbilityCheck", "actor_id": "first", "command_id": "check", "ability": "str", "difficulty": 10 });
        assert_eq!(resolve(&state, &check, 1).unwrap().rolls[0]["mode"], if failed { "disadvantage" } else { "normal" });
        step(&mut state, end("first"), 1);
        assert!(!game::has_condition(&state, "first", spell));
    }
}

#[test]
fn banishing_smite_tests_remaining_hp_and_uses_the_original_concentration_deadline() {
    for (hp, banished) in [(101, true), (102, false)] {
        let mut state = smite("banishing-smite", 5, hp);
        step(&mut state, json!({ "command_type": "AdvanceTime", "actor_id": "mage", "command_id": "six", "amount": 6, "unit": "second" }), 1);
        let events = step(&mut state, attack("mage", "first"), 14);
        assert!(events.iter().any(|e| e["event_type"] == "DamageApplied" && e["payload"]["spell_id"] == "banishing-smite" && e["payload"]["applied_amount"] == 50));
        assert_eq!(game::actor_hp(game::find_actor(&state, "first").unwrap()), hp - 51);
        assert_eq!(game::has_condition(&state, "first", "banished"), banished);
        assert_eq!(holds(&state), banished);
        if banished {
            let effect = game::conditions(&state, "first").iter().find(|condition| condition["id"] == "banished").unwrap();
            assert_eq!(effect["expires_at_seconds"], 60);
            let mut lost = state.clone();
            step(&mut lost, json!({ "command_type": "EndConcentration", "actor_id": "mage", "command_id": "stop" }), 1);
            assert!(!game::has_condition(&lost, "first", "banished"));
            step(&mut state, json!({ "command_type": "AdvanceTime", "actor_id": "mage", "command_id": "expire", "amount": 1, "unit": "minute" }), 1);
            assert!(!game::has_condition(&state, "first", "banished"));
            assert!(!holds(&state));
        }
    }
}

fn confused_foe(second_x: i64) -> Value {
    let mut state = battle("confusion");
    state["enemies"][0]["x"] = json!(7);
    state["enemies"][1]["x"] = json!(second_x);
    step(&mut state, area("confusion", 4, 7, &[]), 1);
    assert!(game::has_condition(&state, "first", "confused"));
    state
}

#[test]
fn confusion_rolls_once_per_turn_and_never_ends_the_victims_own_concentration() {
    for face in [2, 6, 9, 10] {
        let mut state = confused_foe(13);
        state["mechanics"]["concentration"]["first"] = json!({ "effect_id": "unrelated" });
        let initial = state.clone();
        let mut events = step(&mut state, end("mage"), face);
        assert_eq!(events.iter().filter(|e| e["payload"]["purpose"] == "spell:confusion:behavior").count(), 1);
        assert_eq!(state["mechanics"]["concentration"]["first"]["effect_id"], "unrelated");
        let walk = json!({ "command_type": "MoveActor", "command_id": "walk", "actor_id": "first", "to": { "x": 8, "y": 3 }, "server_authoritative": true });
        let movement = sk_rules::geometry::movement::movement_for_actor(&state, "first");
        if face <= 6 {
            assert_eq!(movement["movement_remaining"], 0);
            assert_eq!(movement["blocked_reason"], "Движение недоступно: Смятение");
            rejects(&state, walk, "CONFUSION_RESTRICTS_TURN");
            rejects(&state, attack("first", "second"), "CONFUSION_RESTRICTS_TURN");
        } else {
            assert!(resolve(&state, &walk, 1).is_ok());
        }
        events.extend(step(&mut state, end("first"), 20));
        assert!(!game::has_condition(&state, "first", "confusion-turn"));
        assert!(!game::has_condition(&state, "first", "confused"));
        assert!(!holds(&state));
        assert_eq!(replay_events(&initial, &events).unwrap(), state);
    }
}

#[test]
fn confusion_random_walk_stops_at_map_boundary_and_spends_movement() {
    let mut state = confused_foe(13);
    let events = step(&mut state, end("mage"), 1);
    let moved = events.iter().find(|e| e["event_type"] == "ActorMoved").unwrap();
    assert_eq!(moved["actor_id"], "first");
    assert_eq!(moved["payload"]["to"], json!({ "x": 7, "y": 0 }));
    assert_eq!(moved["payload"]["movement_spent"], 15);
    assert_eq!(events.iter().filter(|e| e["payload"]["purpose"] == "spell:confusion:direction").count(), 1);
    rejects(&state, attack("first", "second"), "CONFUSION_RESTRICTS_TURN");
    step(&mut state, end("first"), 1);
    assert!(game::has_condition(&state, "first", "confused"));
    assert!(!game::has_condition(&state, "first", "confusion-turn"));
}

#[test]
fn confusion_attack_uses_real_melee_against_a_random_creature_including_allies() {
    let mut state = confused_foe(8);
    let mut another = state["enemies"][1].clone();
    another["id"] = json!("third");
    another["x"] = json!(6);
    state["enemies"].as_array_mut().unwrap().push(another);
    let events = step(&mut state, end("mage"), 8);
    let attacks: Vec<_> = events.iter().filter(|e| e["event_type"] == "AttackResolved").collect();
    assert_eq!(attacks.len(), 1);
    assert_eq!(attacks[0]["actor_id"], "first");
    assert_eq!(attacks[0]["target_ids"][0], "third");
    assert_eq!(events.iter().filter(|e| e["payload"]["purpose"] == "spell:confusion:target").count(), 1);
    assert!(game::actor_hp(game::find_actor(&state, "third").unwrap()) < 40);
    assert_eq!(game::actor_hp(game::find_actor(&state, "second").unwrap()), 40);
    rejects(&state, attack("first", "second"), "CONFUSION_RESTRICTS_TURN");
    let movement = sk_rules::geometry::movement::movement_for_actor(&state, "first");
    assert_eq!(movement["movement_remaining"], 30);
    assert!(resolve(&state, &json!({ "command_type": "MoveActor", "command_id": "step", "actor_id": "first", "to": { "x": 7, "y": 2 }, "server_authoritative": true }), 1).is_ok());

    let mut alone = confused_foe(13);
    let skipped = step(&mut alone, end("mage"), 7);
    assert!(skipped.iter().all(|e| e["event_type"] != "AttackResolved"));
    rejects(&alone, attack("first", "second"), "CONFUSION_RESTRICTS_TURN");
}

#[test]
fn confusion_upcast_and_unsupported_group_initiative() {
    let mut grouped = battle("confusion");
    grouped["mechanics"]["combat"]["group_initiative"] = json!(true);
    rejects(&grouped, area("confusion", 4, 7, &[]), "SPELL_GROUP_INITIATIVE_UNSUPPORTED");
    for slot in 4..=6 {
        let mut state = battle("confusion");
        state["enemies"][0]["x"] = json!(7);
        state["enemies"][1]["x"] = json!(9);
        let events = step(&mut state, area("confusion", slot, 7, &[]), 1);
        let spell = events.iter().find(|e| e["event_type"] == "SpellCast").unwrap();
        assert_eq!(spell["payload"]["radius_feet"], 10 + (slot - 4) * 5);
        assert_eq!(game::has_condition(&state, "second", "confused"), slot >= 5);
    }
}

#[test]
fn domination_only_grants_initial_combat_advantage_and_repeats_on_each_hit() {
    for spell in ["dominate-person", "dominate-beast"] {
        let mut state = battle(spell);
        let beast = spell == "dominate-beast";
        if beast {
            state["players"][0]["characterClass"] = json!("druid");
            state["enemies"][0]["creature_type"] = json!("beast");
        }
        let events = step(&mut state, cast(spell, 6, &["first"]), 1);
        let initial = events.iter().find(|e| e["event_type"] == "SpellSavingThrowResolved").unwrap();
        assert_eq!(initial["payload"]["mode"], "advantage");
        let charm = game::conditions(&state, "first").iter().find(|condition| condition["id"] == "charmed").unwrap();
        assert_eq!(charm["expires_at_seconds"], if beast { 3600 } else { 600 });
        for (face, kind) in [(1, "cold"), (20, "fire")] {
            let damaged = step(&mut state, damage("first", kind), face);
            let saves: Vec<_> = damaged.iter().filter(|e| e["event_type"] == "SpellSavingThrowResolved").collect();
            assert_eq!(saves.len(), 1);
            assert_eq!(saves[0]["payload"]["mode"], "normal");
            assert_eq!(saves[0]["payload"]["trigger"], "damage-repeat");
            assert_eq!(game::has_condition(&state, "first", "charmed"), face == 1);
            assert_eq!(holds(&state), face == 1);
        }
    }
}

#[test]
fn eyebite_sleep_breaks_on_damage_and_sickness_ignores_poison_immunity() {
    let mut state = battle("eyebite");
    let mut gaze = cast("eyebite", 6, &["first"]);
    gaze["spell_option"] = json!("asleep");
    let mut sleeping = state.clone();
    step(&mut sleeping, gaze.clone(), 1);
    assert!(game::has_condition(&sleeping, "first", "unconscious"));
    assert_eq!(sk_rules::resolve::awaken_candidates_for(&sleeping, "first"), ["eyebite"]);
    step(&mut sleeping, damage("first", "fire"), 1);
    assert!(!game::has_condition(&sleeping, "first", "unconscious"));
    assert!(holds(&sleeping));
    state["enemies"][0]["condition_immunities"] = json!(["poisoned"]);
    gaze["spell_option"] = json!("sickened");
    step(&mut state, gaze, 1);
    step(&mut state, end("mage"), 1);
    let result = resolve(&state, &attack("first", "mage"), 1).unwrap();
    assert_eq!(result.rolls[0]["mode"], "disadvantage");
    step(&mut state, end("first"), 20);
    assert!(!game::has_condition(&state, "first", "eyebite-sickened"));
    assert!(holds(&state));
}

fn compel(direction: &str) -> Value {
    json!({ "command_type": "UseCombatAction", "actor_id": "mage", "command_id": format!("direct-{direction}"),
        "action_id": format!("compulsion-{direction}"), "target_id": "mage", "target_ids": ["mage"], "server_authoritative": true })
}

#[test]
fn compulsion_uses_a_bonus_action_and_moves_after_actions_before_the_repeat_save() {
    let mut state = battle("compulsion");
    state["players"][0]["characterClass"] = json!("bard");
    state["players"][0]["abilities"]["cha"] = json!(18);
    state["enemies"][0]["x"] = json!(5);
    state["enemies"][1]["x"] = json!(2);
    rejects(&state, compel("east"), "COMBAT_ACTION_NOT_AVAILABLE");
    step(&mut state, cast("compulsion", 4, &["first", "second"]), 1);
    let actions = sk_rules::derived::combat_actions(Some(&state), game::find_actor(&state, "mage").unwrap());
    assert_eq!(actions.as_array().unwrap().iter().filter(|a| a["id"].as_str().is_some_and(|s| s.starts_with("compulsion-"))).count(), 8);
    let directed = step(&mut state, compel("east"), 1);
    assert!(!directed.iter().any(|e| e["event_type"] == "ResourceSpent"));
    assert_eq!(state["mechanics"]["combat"]["action_economy"]["mage"]["bonus_action"], false);
    rejects(&state, compel("north"), "BONUS_ACTION_SPENT");
    step(&mut state, end("mage"), 1);
    let walk = json!({ "command_type": "MoveActor", "command_id": "west", "actor_id": "first", "to": { "x": 4, "y": 3 }, "server_authoritative": true });
    rejects(&state, walk, "COMPULSION_DIRECTS_MOVEMENT");
    step(&mut state, json!({ "command_type": "UseCombatAction", "command_id": "dodge", "actor_id": "first", "action_id": "dodge", "server_authoritative": true }), 1);
    let events = step(&mut state, end("first"), 20);
    let moved = events.iter().position(|e| e["event_type"] == "ActorMoved").unwrap();
    let saved = events.iter().position(|e| e["event_type"] == "SpellSavingThrowResolved" && e["payload"]["spell_id"] == "compulsion").unwrap();
    assert!(moved < saved);
    assert_eq!(events[moved]["payload"]["to"], json!({ "x": 11, "y": 3 }));
    assert!(!game::has_condition(&state, "first", "compelled"));
    assert!(game::has_condition(&state, "second", "compelled"));
    assert!(holds(&state));
}

#[test]
fn compulsion_respects_charm_immunity_expiry_and_no_bonus_no_movement() {
    let mut state = battle("compulsion");
    state["players"][0]["characterClass"] = json!("bard");
    state["enemies"][1]["condition_immunities"] = json!(["charmed"]);
    step(&mut state, cast("compulsion", 4, &["first", "second"]), 1);
    assert!(game::has_condition(&state, "first", "compelled"));
    assert!(!game::has_condition(&state, "second", "compelled"));
    step(&mut state, end("mage"), 1);
    let no_direction = step(&mut state, end("first"), 20);
    assert!(!no_direction.iter().any(|e| e["event_type"] == "ActorMoved" || e["event_type"] == "SpellSavingThrowResolved"));
    step(&mut state, end("second"), 1);
    step(&mut state, compel("north"), 1);
    step(&mut state, json!({ "command_type": "EndConcentration", "actor_id": "mage", "command_id": "stop" }), 1);
    assert!(!game::has_condition(&state, "first", "compelled"));
    assert!(!game::has_condition(&state, "first", "compulsion-direction"));
}

#[test]
fn compulsion_opportunity_window_does_not_repeat_the_movement() {
    let mut state = battle("compulsion");
    state["players"][0]["characterClass"] = json!("bard");
    step(&mut state, cast("compulsion", 4, &["first"]), 1);
    step(&mut state, compel("north"), 1);
    step(&mut state, end("mage"), 1);
    let initial = state.clone();
    let context = Context::from_json(&json!({ "serverAuthoritativeCombat": true, "isAdmin": true }));
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(1), "opportunity"));
    let mut ids = sequence_uuids("opportunity");
    let result = api::resolve_command(&end("first"), &state, &mut dice, &context, &mut ids).unwrap().into_resolved();
    let mut events = result.events;
    assert!(events.iter().any(|e| e["event_type"] == "ReactionWindowOpened" && e["payload"]["trigger"] == "enemy-left-reach"));
    assert!(!events.iter().any(|e| e["event_type"] == "TurnEnded"));
    state = replay_events(&state, &events).unwrap();
    events.extend(step(&mut state, json!({ "command_type": "UseCombatAction", "command_id": "decline", "actor_id": "mage", "action_id": "decline-reaction", "server_authoritative": true }), 1));
    rejects(&state, attack("first", "mage"), "COMPULSION_DIRECTS_MOVEMENT");
    let mut continue_turn = end("first");
    continue_turn["command_id"] = json!("after-window");
    events.extend(step(&mut state, continue_turn, 20));
    assert_eq!(events.iter().filter(|e| e["event_type"] == "ActorMoved").count(), 1);
    assert_eq!(events.iter().filter(|e| e["event_type"] == "TurnEnded").count(), 1);
    assert!(!holds(&state));
    assert_eq!(replay_events(&initial, &events).unwrap(), state);
}

#[test]
fn compulsion_does_not_walk_into_a_damaging_area() {
    let mut state = battle("compulsion");
    state["players"][0]["characterClass"] = json!("bard");
    state["enemies"][0]["x"] = json!(5);
    state["mechanics"]["active_effects"] = json!([{
        "id": "fire", "spell_id": "fire", "center": { "x": 9, "y": 3 }, "area_shape": "sphere",
        "radius_feet": 5, "damage_amount": 5, "damage_type": "fire", "trigger_on_enter": true
    }]);
    step(&mut state, cast("compulsion", 4, &["first"]), 1);
    step(&mut state, compel("east"), 1);
    step(&mut state, end("mage"), 1);
    let events = step(&mut state, end("first"), 20);
    assert!(events.iter().any(|e| e["event_type"] == "ActorMoved" && e["payload"]["to"] == json!({ "x": 7, "y": 3 })));
    assert!(events.iter().all(|e| e["event_type"] != "DamageApplied"));
}

#[path = "phb_control/domination.rs"]
mod domination;
