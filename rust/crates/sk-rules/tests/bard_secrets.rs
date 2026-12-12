//! Тайны магии 2014. Свободные места и замены устанавливаются сервером.
//! Ранее записанные события продолжают воспроизводиться без новых прав.

use serde_json::{json, Value};
use sk_combat_content::combat_spells::{combat_spell_for, spell_selection_rules_for};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct NoRolls;

impl Rng for NoRolls {
    fn randint(&mut self, _: i64, _: i64) -> Result<i64, DiceError> {
        panic!("изучение заклинаний не требует бросков")
    }
}

fn campaign(level: u8, subclass: &str) -> Value {
    json!({
        "sessionCode": "SONG", "campaign": "Коллегия", "activePlayerId": "bard", "partyMemberIds": ["bard"],
        "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0", "engine_mode": "enforce",
        "scene": {"turn": 1, "title": "Сцена", "location": "Зал", "cells": [{"x": 1, "y": 1, "type": "floor", "revealed": true}]},
        "enemies": [], "mechanics": {"resources": {"bard": {}}},
        "players": [{
            "id": "bard", "name": "Ива", "character": "Ива", "characterClass": "bard", "level": level, "experience": 100_000,
            "subclass": subclass, "classSkillProficiencies": ["athletics", "perception", "performance"], "selectedFeatureIds": [],
            "knownSpellIds": [], "preparedSpellIds": [], "x": 1, "y": 1, "inventory": [], "hp": 8, "maxHp": 8,
            "abilities": {"str": 9, "dex": 14, "con": 15, "int": 10, "wis": 12, "cha": 16}
        }]
    })
}

fn resolve(state: &Value, mut command: Value) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRolls, "secrets"));
    let mut uuid = sequence_uuids("secrets");
    command["actor_id"] = json!("bard");
    command["command_id"] = json!("lesson");
    command["server_authoritative"] = json!(true);
    match api::resolve_command(&command, state, &mut dice, &Context::from_json(&json!({"allowedActorIds": ["bard"]})), &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => panic!("выбор заклинаний не требует окна реакции"),
        Err(error) => Err(error.code().unwrap_or_default().to_owned()),
    }
}

fn raise(state: &Value) -> Value {
    replay_events(state, &resolve(state, json!({"command_type": "LevelUp"})).unwrap()).unwrap()
}

fn selection(level: usize, secrets: &[&str]) -> Value {
    let mut known = vec!["friends", "mage-hand", "minor-illusion"];
    if level >= 10 {
        known.push("light");
    }
    let bard = ["heroism", "sleep", "charm-person", "cure-wounds", "identify", "healing-word", "silence", "shatter", "invisibility", "heat-metal", "major-image", "sending", "disguise-self"];
    let ordinary = [0, 0, 0, 0, 0, 8, 9, 10, 11, 12, 12, 13, 13][level];
    known.extend_from_slice(&bard[..ordinary]);
    known.extend_from_slice(secrets);
    json!({"command_type": "SetSpellSelections", "known_spell_ids": known, "prepared_spell_ids": [], "bard_secrets": {"6": ["wish", "wish"]}})
}

fn learn(state: &Value, level: usize, secrets: &[&str]) -> Value {
    replay_events(state, &resolve(state, selection(level, secrets)).unwrap()).unwrap()
}

fn denied(state: &Value, level: usize, secrets: &[&str]) {
    assert_eq!(resolve(state, selection(level, secrets)).unwrap_err(), "SPELL_SELECTION_NOT_ALLOWED", "{level}: {secrets:?}");
}

#[test]
fn ten_grants_two_phb_choices_including_half_caster_spells() {
    for subclass in ["", "Коллегия доблести"] {
        let initial = campaign(9, subclass);
        let mut too_early = selection(9, &[]);
        too_early["known_spell_ids"][4] = json!("aura-of-life");
        assert_eq!(resolve(&initial, too_early).unwrap_err(), "SPELL_SELECTION_NOT_ALLOWED");
        let mut raised = resolve(&initial, json!({"command_type": "LevelUp"})).unwrap();
        let ten = replay_events(&initial, &raised).unwrap();
        assert_eq!(ten["players"][0]["bardSecrets"], json!({}));
        for pair in [
            ["aura-of-life", "aura-of-purity"], ["staggering-smite", "banishing-smite"],
            ["circle-of-power", "conjure-volley"], ["destructive-wave", "swift-quiver"],
        ] {
            let learned = learn(&ten, 10, &pair);
            let actor = &learned["players"][0];
            assert_eq!(actor["knownSpellIds"].as_array().unwrap().len(), 18);
            assert_eq!(actor["bardSecrets"], json!({"10": pair}));
            for id in pair {
                let spell = combat_spell_for(Some(actor), Some(&json!(id)), Some(&json!("dnd_5e_2014"))).unwrap();
                assert_eq!(spell["prepared"], true);
                assert_eq!(spell["spellcastingClass"], "bard");
                assert_eq!(spell["spellcastingAbility"], "cha");
            }
            denied(&learned, 10, &["fireball", "shield"]);
        }
        let own = learn(&ten, 10, &["thunderwave", "message"]);
        assert_eq!(spell_selection_rules_for(Some(&own["players"][0])).unwrap().cantrips, 5.0);
        assert_eq!(spell_selection_rules_for(Some(&own["players"][0])).unwrap().spells_known, 13.0);
        let mut extra = selection(10, &["banishing-smite", "swift-quiver"]);
        extra["known_spell_ids"][5] = json!("fireball");
        assert_eq!(resolve(&ten, extra).unwrap_err(), "SPELL_SELECTION_NOT_ALLOWED");
        raised.iter_mut().find(|event| event["event_type"] == "CharacterLeveledUp").unwrap()["payload"].as_object_mut().unwrap().remove("bard_secrets_version");
        let legacy = replay_events(&initial, &raised).unwrap();
        assert!(legacy["players"][0].get("bardSecrets").is_none());
        denied(&legacy, 10, &["swift-quiver", "banishing-smite"]);
    }
}

#[test]
fn lore_adds_two_choices_at_six_and_keeps_both_original_circle_caps() {
    let six = raise(&campaign(5, "Коллегия знаний"));
    denied(&six, 6, &["aura-of-purity", "fireball"]);
    let mut state = learn(&six, 6, &["fire-bolt", "fireball"]);
    let rules = spell_selection_rules_for(Some(&state["players"][0])).unwrap();
    assert_eq!((rules.cantrips, rules.spells_known), (4.0, 10.0));
    for level in 7..=12 {
        state = raise(&state);
        let mut picked = vec!["fire-bolt", "fireball"];
        if level >= 10 {
            picked.extend(["staggering-smite", "swift-quiver"]);
        }
        state = learn(&state, level, &picked);
        assert_eq!(state["players"][0]["bardSecrets"]["6"], json!(["fire-bolt", "fireball"]));
        if level == 7 {
            let swapped = learn(&state, 7, &["fire-bolt", "thunderwave"]);
            denied(&swapped, 7, &["fire-bolt", "counterspell"]);
        }
    }
    assert_eq!(state["players"][0]["knownSpellIds"].as_array().unwrap().len(), 21);
    let late = raise(&campaign(11, "Коллегия знаний"));
    denied(&late, 12, &["shield", "fireball", "swift-quiver", "chain-lightning"]);
    denied(&late, 12, &["shield", "aura-of-life", "swift-quiver", "banishing-smite"]);
    learn(&late, 12, &["shield", "fireball", "swift-quiver", "banishing-smite"]);
    let mut modern = campaign(9, "Коллегия знаний");
    modern["ruleset_id"] = json!("srd_5_2_1");
    modern["ruleset_version"] = json!("5.2.1");
    denied(&raise(&modern), 10, &["swift-quiver", "banishing-smite"]);
}
