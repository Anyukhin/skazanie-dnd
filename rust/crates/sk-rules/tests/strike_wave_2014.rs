//! Заклинания на оружие. Проверка реальных команд 2014, последствий и повторного воспроизведения.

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
    let prepared = step(&mut state, cast(spell, level, &["mage"]), 1);
    assert!(!prepared.iter().any(|e| e["event_type"] == "SpellThunderHeard"));
    assert!(holds(&state));
    assert_eq!(
        state["mechanics"]["combat"]["action_economy"]["mage"]["bonus_action"],
        false
    );
    state
}

fn next_turn(state: &mut Value, id: &str, index: i64) {
    *state=replay_events(state,&[json!({"event_type":"TurnStarted","actor_id":id,"target_ids":[id],"payload":{"round":2,"active_index":index}})]).unwrap();
}
fn holds(s: &Value) -> bool {
    s["mechanics"]["concentration"]["mage"]["effect_id"].is_string()
}
fn advance(s: &Value, seconds: i64) -> Value {
    replay_events(s,&[json!({"event_type":"TimeAdvanced","payload":{"clock_version":2,"elapsed_seconds":seconds}})]).unwrap()
}
#[test]
fn melee_riders_wait_for_the_first_hit_and_have_one_minute() {
    for (id, slot, kind, amount) in [
        ("wrathful-smite", 1, "psychic", 6),
        ("searing-smite", 3, "fire", 18),
        ("branding-smite", 3, "radiant", 18),
        ("blinding-smite", 4, "radiant", 24),
        ("staggering-smite", 4, "psychic", 24),
        ("thunderous-smite", 1, "thunder", 12),
    ] {
        let original = smite(id, slot, 180);
        assert!(holds(&advance(&original, 59)), "{id}");
        assert!(
            !holds(&advance(&original, 60)),
            "{id}: {:?}",
            game::conditions(&original, "mage")
        );
        let mut missed = original.clone();
        step(&mut missed, attack("mage", "first"), 1);
        assert!(game::has_condition(
            &missed,
            "mage",
            &format!("next-weapon-hit:{id}")
        ));
        let mut state = advance(&original, 12);
        let before = state.clone();
        let events = step(&mut state, attack("mage", "first"), 12);
        assert!(
            events.iter().any(|e| e["event_type"] == "DamageApplied"
                && e["payload"]["spell_id"] == id
                && e["payload"]["damage_type"] == kind
                && e["payload"]["applied_amount"] == amount),
            "{id}"
        );
        assert!(!game::has_condition(
            &state,
            "mage",
            &format!("next-weapon-hit:{id}")
        ));
        assert_eq!(state, replay_events(&before, &events).unwrap());
        assert!(!holds(&advance(&state, 48)), "{id}");
    }
}
fn weapon(id: &str) -> Value {
    json!({"id":id,"item_instance_id":format!("instance-{id}"),"catalog_id":format!("srd_5_2_1:{id}"),"type":"weapon","equipped":true,"quantity":1})
}
fn equip(state: &mut Value, id: &str) {
    state["players"][0]["inventory"]
        .as_array_mut()
        .unwrap()
        .push(weapon(id));
}
fn profile(state: &Value, item: &str) -> Value {
    sk_rules::combat::weapons::item_attack_profile(
        state,
        Some(&state["players"][0]),
        Some(&json!(item)),
        Default::default(),
    )
    .unwrap()
}
fn as_bard(spell: &str) -> Value {
    let mut state = battle(spell);
    state["players"][0]["characterClass"] = json!("bard");
    state["players"][0]["abilities"]["cha"] = json!(18);
    state["players"][0]["creationBenefits"] = json!({"expanded_spells":[spell]});
    state["enemies"][0]["hp"] = json!(200);
    state["enemies"][0]["maxHp"] = json!(200);
    state
}
#[test]
fn magic_weapon_scales_the_chosen_weapon_and_no_other() {
    for (slot, bonus) in [(2, 1), (3, 1), (4, 2), (5, 2), (6, 3)] {
        let mut state = as_bard("magic-weapon");
        let mut cmd = cast("magic-weapon", slot, &["mage"]);
        assert!(resolve(&state, &cmd, 10).is_err());
        equip(&mut state, "club");
        equip(&mut state, "dagger");
        state["players"][0]["selectedFeatureIds"] = json!(["war-caster"]);
        assert!(resolve(&state, &cmd, 10).is_err());
        state["players"][0]["inventory"][2]["equipped"] = json!(false);
        cmd["item_id"] = json!("club");
        state = sk_rules::normalize::normalize_campaign_state(&state).unwrap();
        let before = profile(&state, "club");
        let other = profile(&state, "dagger");
        step(&mut state, cmd.clone(), 10);
        let after = profile(&state, "club");
        assert_eq!(
            after["modifier"].as_i64().unwrap(),
            before["modifier"].as_i64().unwrap() + bonus
        );
        assert!(after["magical"] == true);
        assert_eq!(profile(&state, "dagger"), other);
        assert_eq!(profile(&advance(&state, 3600), "club"), before);
        let mut attack = attack("mage", "first");
        attack["item_id"] = json!("club");
        let events = step(&mut state, attack, 12);
        assert!(
            events
                .iter()
                .any(|e| e["event_type"] == "DamageApplied"
                    && e["payload"]["raw_amount"] == 4 + bonus),
            "{slot} {events:?}"
        );
    }
}
#[test]
fn elemental_weapon_uses_its_own_type_and_scales() {
    for kind in ["acid", "cold", "fire", "lightning", "thunder"] {
        for (slot, dice) in [(3, 1), (5, 2)] {
            let mut state = as_bard("elemental-weapon");
            equip(&mut state, "club");
            let mut cmd = cast("elemental-weapon", slot, &["mage"]);
            assert!(resolve(&state, &cmd, 10).is_err());
            cmd["spell_option"] = json!(kind);
            let before = profile(&state, "club");
            step(&mut state, cmd, 10);
            assert_eq!(
                profile(&state, "club")["modifier"].as_i64().unwrap(),
                before["modifier"].as_i64().unwrap() + dice
            );
            next_turn(&mut state, "mage", 0);
            let mut strike = attack("mage", "first");
            strike["item_id"] = json!("club");
            let events = step(&mut state, strike, 12);
            assert!(
                events.iter().any(|e| e["event_type"] == "DamageApplied"
                    && e["payload"]["damage_type"] == kind
                    && e["payload"]["raw_amount"] == 4 * dice),
                "{kind} {events:?}"
            );
        }
    }
}
#[test]
fn shillelagh_requires_a_held_club_or_staff() {
    for id in ["club", "quarterstaff", "dagger"] {
        let mut state = battle("shillelagh");
        state["players"][0]["characterClass"] = json!("druid");
        equip(&mut state, id);
        let mut cmd = cast("shillelagh", 0, &["mage"]);
        cmd["item_id"] = json!(id);
        if id == "dagger" {
            assert!(resolve(&state, &cmd, 12).is_err());
            continue;
        }
        state["players"][0]["inventory"][1]["equipped"] = json!(false);
        assert!(resolve(&state, &cmd, 12).is_err());
        state["players"][0]["inventory"][1]["equipped"] = json!(true);
        step(&mut state, cmd, 12);
        let current = profile(&state, id);
        assert_eq!(current["ability"], "wis");
        assert_eq!(current["magical"], true);
        assert_eq!(current["damage_expression"], "1d8+4");
        assert!(!game::has_condition(
            &advance(&state, 60),
            "mage",
            "shillelagh"
        ));
    }
}
#[test]
fn smite_secondary_effects_and_repeat_save() {
    let mut state = smite("blinding-smite", 3, 180);
    step(&mut state, attack("mage", "first"), 12);
    assert!(game::has_condition(&state, "first", "blinded"));
    step(&mut state, end("mage"), 12);
    let events = step(&mut state, end("first"), 20);
    assert!(events
        .iter()
        .any(|e| e["payload"]["trigger"] == "turn-end-repeat" && e["payload"]["ability"] == "con"));
    assert!(!game::has_condition(&state, "first", "blinded"));
    let mut state = smite("branding-smite", 2, 180);
    state["mechanics"]["conditions"]["first"] = json!([{"id":"invisible"}]);
    step(&mut state, attack("mage", "first"), 14);
    assert!(!game::has_condition(&state, "first", "invisible"));
    assert!(game::has_condition(&state, "first", "branded"));
    let gain = json!({"event_type":"ConditionAdded","target_ids":["first"],"payload":{"condition":"invisible"}});
    assert!(
        sk_rules::damage::without_immune_conditions(&state, &json!({}), &[gain])
            .iter()
            .all(|e| e["event_type"] != "ConditionAdded")
    );
    let mut state = smite("thunderous-smite", 1, 180);
    let miss = step(&mut state.clone(), attack("mage", "first"), 1);
    assert!(!miss.iter().any(|e| e["event_type"] == "SpellThunderHeard"));
    let events = step(&mut state, attack("mage", "first"), 12);
    assert_eq!(events.iter().filter(|e| e["event_type"] == "SpellThunderHeard" && e["payload"]["radius_feet"] == 300).count(), 1);
    assert!(game::has_condition(&state, "first", "prone"));
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "ActorMoved" && e["payload"]["forced_movement"] == true));
    let mut state = smite("searing-smite", 3, 180);
    step(&mut state, attack("mage", "first"), 12);
    let events = step(&mut state, end("mage"), 3);
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "DamageApplied" && e["payload"]["raw_amount"] == 3));
}
#[test]
fn transferring_a_mark_waits_until_owners_next_turn() {
    for id in ["hex", "hunter-s-mark"] {
        let mut state = as_bard(id);
        let mut initial = cast(id, 3, &["first"]);
        if id == "hex" {
            initial["spell_option"] = json!("str")
        }
        step(&mut state, initial, 12);
        let transfer = json!({"command_type":"UseCombatAction","command_id":"transfer","actor_id":"mage","action_id":format!("transfer-{id}"),"target_id":"second","target_ids":["second"],"server_authoritative":true});
        assert!(resolve(&state, &transfer, 12).is_err());
        let expiry = game::conditions(&state, "first")
            .iter()
            .find(|c| c["spell_id"] == id)
            .unwrap()["expires_at_seconds"]
            .clone();
        assert_eq!(expiry, 28800);
        let mut down = damage("first", "fire");
        down["amount"] = json!(205);
        step(&mut state, down, 12);
        assert!(resolve(&state, &transfer, 12).is_err());
        next_turn(&mut state, "mage", 0);
        let before = state.clone();
        let events = step(&mut state, transfer.clone(), 12);
        assert_eq!(state, replay_events(&before, &events).unwrap());
        assert!(events.iter().all(|e| !matches!(
            e["event_type"].as_str(),
            Some("SpellCast" | "ResourceSpent" | "ConcentrationStarted")
        )));
        let current = game::conditions(&state, "second")
            .iter()
            .find(|c| c["spell_id"] == id)
            .unwrap();
        assert_eq!(current["expires_at_seconds"], expiry);
        if id == "hex" {
            assert_eq!(current["spell_option"], "str");
        }
        assert!(!game::conditions(&state, "first")
            .iter()
            .any(|c| c["spell_id"] == id));
        assert!(holds(&state));
        assert!(resolve(&state, &transfer, 12).is_err());
    }
}
#[test]
fn true_strike_only_on_next_turn_against_the_chosen_target() {
    let mut state = battle("true-strike");
    step(&mut state, cast("true-strike", 0, &["first"]), 1);
    let active =
        |s: &Value, id: &str| sk_rules::checks::saves::active_true_strike_for(s, "mage", id);
    assert!(!active(&state, "first"));
    step(&mut state, end("mage"), 1);
    step(&mut state, end("first"), 1);
    step(&mut state, end("second"), 1);
    assert!(active(&state, "first"));
    assert!(!active(&state, "second"));
    let events = step(&mut state, attack("mage", "first"), 1);
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "AttackResolved" && e["payload"]["mode"] == "advantage"));
    assert!(!active(&state, "first"));
    assert!(!holds(&state));
}
#[test]
fn divine_favor_adds_separate_radiant_dice_and_needs_concentration() {
    let state = smite("divine-favor", 1, 150);
    let mut normal = state.clone();
    for (roll, amount) in [(12, 4), (20, 8)] {
        let events = step(&mut state.clone(), attack("mage", "first"), roll);
        assert!(events.iter().any(|e| e["event_type"] == "DamageApplied"
            && e["payload"]["damage_type"] == "radiant"
            && e["payload"]["raw_amount"] == amount));
    }
    step(&mut normal, damage("mage", "fire"), 1);
    assert!(!holds(&normal));
    let events = step(&mut normal, attack("mage", "first"), 12);
    assert!(events
        .iter()
        .all(|e| e["payload"]["spell_id"] != "divine-favor"));
}
#[test]
fn ensnaring_strike_and_wrathful_smite_may_be_resisted() {
    for (id, condition) in [
        ("ensnaring-strike", "restrained"),
        ("wrathful-smite", "frightened"),
    ] {
        let mut state = smite(id, 2, 160);
        let mut resisted = state.clone();
        step(&mut resisted, attack("mage", "first"), 18);
        assert!(!game::has_condition(&resisted, "first", condition));
        assert!(!holds(&resisted));
        step(&mut state, attack("mage", "first"), 12);
        assert!(game::has_condition(&state, "first", condition));
        let events = step(&mut state, end("mage"), 3);
        if id == "ensnaring-strike" {
            assert!(events.iter().any(|e| e["event_type"] == "DamageApplied"
                && e["payload"]["damage_type"] == "piercing"
                && e["payload"]["raw_amount"] == 6));
        }
    }
}
#[test]
fn ammunition_riders_differ_on_miss_and_respect_the_burst_radius() {
    for (spell, level) in [("hail-of-thorns", 3), ("lightning-arrow", 4)] {
        let mut state = smite(spell, level, 200);
        state["mechanics"]["positions"]["first"] = json!({"x":6,"y":3});
        state["mechanics"]["positions"]["second"] = json!({"x":7,"y":3});
        equip(&mut state, "shortbow");
        state["players"][0]["inventory"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":"arrows","catalog_id":"srd_5_2_1:arrows-20","quantity":20}));
        let mut cmd = attack("mage", "first");
        cmd["item_id"] = json!("shortbow");
        for face in [1, 12] {
            let mut s = state.clone();
            let events = step(&mut s, cmd.clone(), face);
            let burst = |who: &str| {
                events.iter().any(|e| {
                    e["event_type"] == "DamageApplied"
                        && e["payload"]["burst"] == true
                        && e["target_ids"][0] == who
                })
            };
            assert!(!burst("mage"));
            if spell == "hail-of-thorns" && face == 1 {
                assert!(holds(&s));
                assert!(!burst("first"));
                assert!(!burst("second"));
                continue;
            }
            assert_eq!(burst("first"), spell == "hail-of-thorns");
            assert!(burst("second"), "{spell} {events:?}");
            assert!(!holds(&s));
        }
    }
}
fn action(id: &str, target: &str) -> Value {
    json!({"command_type":"UseCombatAction","command_id":format!("act-{id}"),"actor_id":"mage","action_id":id,"target_id":target,"target_ids":[target],"server_authoritative":true})
}
#[test]
fn flame_blade_can_be_released_and_recalled_without_resetting_concentration() {
    for (slot, raw) in [(2, 18), (4, 24), (6, 30)] {
        let mut state = as_bard("flame-blade");
        step(&mut state, cast("flame-blade", slot, &["mage"]), 12);
        let before = state["mechanics"]["concentration"]["mage"].clone();
        assert!(sk_rules::spells::illumination::removes_night_penalty(
            &state, "first"
        ));
        step(&mut state, action("release-flame-blade", "mage"), 12);
        assert!(resolve(&state, &action("flame-blade-strike", "first"), 12).is_err());
        assert!(!sk_rules::spells::illumination::removes_night_penalty(
            &state, "first"
        ));
        assert!(resolve(&state, &action("recall-flame-blade", "mage"), 12).is_err());
        next_turn(&mut state, "mage", 0);
        let returned = step(&mut state, action("recall-flame-blade", "mage"), 12);
        assert!(returned.iter().all(|e| e["event_type"] != "ResourceSpent"));
        assert_eq!(before, state["mechanics"]["concentration"]["mage"]);
        let hit = step(&mut state, action("flame-blade-strike", "first"), 12);
        assert!(hit.iter().any(|e| e["event_type"] == "DamageApplied"
            && e["payload"]["damage_type"] == "fire"
            && e["payload"]["applied_amount"] == raw));
        assert!(!holds(&advance(&state, 600)));
    }
}
#[test]
fn ally_may_use_an_action_to_free_the_ensnared_target() {
    let mut state = smite("ensnaring-strike", 1, 150);
    step(&mut state, attack("mage", "first"), 12);
    next_turn(&mut state, "mage", 0);
    let release = action("free-ensnared", "first");
    let mut failed = state.clone();
    step(&mut failed, release.clone(), 1);
    assert!(game::has_condition(&failed, "first", "restrained"));
    assert!(resolve(&failed, &release, 20).is_err());
    step(&mut state, release, 20);
    assert!(!game::has_condition(&state, "first", "restrained"));
    assert!(!holds(&state));
}
#[test]
fn hunters_mark_helps_find_only_the_marked_creature() {
    let mut state = as_bard("hunter-s-mark");
    step(&mut state, cast("hunter-s-mark", 1, &["first"]), 10);
    for (target, skill, expected) in [
        ("first", "perception", "advantage"),
        ("first", "survival", "advantage"),
        ("second", "perception", "normal"),
        ("first", "stealth", "normal"),
    ] {
        let cmd = json!({"command_type":"MakeAbilityCheck","command_id":"find","actor_id":"mage","target_id":target,"skill":skill,"difficulty":12});
        let result = resolve(&state, &cmd, 8).unwrap();
        let payload = &result
            .events
            .iter()
            .find(|e| e["event_type"] == "AbilityCheckResolved")
            .unwrap()["payload"];
        assert_eq!(
            payload["check_advantage_condition"] == "hunter-s-mark",
            expected == "advantage",
            "{target} {skill}"
        );
        if expected == "advantage" {
            let mode = if payload["weather_disadvantage"].is_null() {
                "advantage"
            } else {
                "normal"
            };
            assert_eq!(result.rolls[0]["mode"], mode);
        }
    }
}
#[test]
fn marked_damage_and_hex_disadvantage_are_bound_to_source_and_target() {
    for spell in ["hex", "hunter-s-mark"] {
        let mut state = as_bard(spell);
        let mut cast = cast(spell, 1, &["first"]);
        if spell == "hex" {
            cast["spell_option"] = json!("str")
        }
        step(&mut state, cast, 12);
        let events = step(&mut state.clone(), attack("mage", "first"), 12);
        if spell == "hex" {
            assert!(events.iter().any(|e| e["event_type"] == "DamageApplied"
                && e["payload"]["damage_type"] == "necrotic"
                && e["payload"]["applied_amount"] == 6));
            let penalty = |ability| {
                sk_rules::checks::saves::check_disadvantage_condition_for(
                    &state,
                    "first",
                    Some(&json!(ability)),
                )
            };
            assert!(penalty("str").is_some());
            assert!(penalty("dex").is_none());
        } else {
            assert!(events.iter().any(|e| e["event_type"] == "DieRolled"
                && e["payload"]["purpose"] == "marked_target_damage"
                && e["payload"]["total"] == 6));
        }
        let mut second = state.clone();
        second["mechanics"]["positions"]["second"] = json!({"x":1,"y":2});
        let events = step(&mut second, attack("mage", "second"), 12);
        assert!(events
            .iter()
            .all(|e| e["payload"]["purpose"] != "marked_target_damage"
                && e["payload"]["spell_id"] != "hex"));
    }
}
#[test]
fn concentration_replacement_removes_primed_and_delivered_effects() {
    for delivered in [true, false] {
        let mut state = smite("blinding-smite", 3, 180);
        if delivered {
            step(&mut state, attack("mage", "first"), 12);
        }
        let events = step(&mut state, damage("mage", "cold"), 1);
        assert!(events
            .iter()
            .any(|e| e["event_type"] == "ConcentrationEnded"));
        assert!(!game::has_condition(&state, "first", "blinded"));
        assert!(!game::has_condition(
            &state,
            "mage",
            "next-weapon-hit:blinding-smite"
        ));
    }
}
