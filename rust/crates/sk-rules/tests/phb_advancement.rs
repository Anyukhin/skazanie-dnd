//! Рост героя по опыту через обычные команды и replay. До начала каждого
//! шага опыт выдаётся событием журнала, уровень меняет исключительно LevelUp.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct NoRolls;

impl Rng for NoRolls {
    fn randint(&mut self, _: i64, _: i64) -> Result<i64, DiceError> {
        panic!("при фиксированной прибавке хитов бросков нет")
    }
}

fn campaign(class: &str) -> Value {
    json!({
        "sessionCode": "LEVEL", "campaign": "Развитие", "activePlayerId": "hero", "partyMemberIds": ["hero"],
        "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0", "engine_mode": "enforce",
        "scene": {"turn": 1, "title": "Двор", "location": "Двор", "cells": [{"x": 1, "y": 1, "type": "floor", "revealed": true}]},
        "enemies": [], "mechanics": {"resources": {"hero": {}}},
        "players": [{
            "id": "hero", "character": "Лин", "name": "Лин", "characterClass": class, "level": 1, "experience": 0,
            "hp": 12, "maxHp": 12, "x": 1, "y": 1, "inventory": [], "hitPointIncreases": [],
            "abilities": {"str": 16, "dex": 14, "con": 15, "int": 10, "wis": 9, "cha": 12},
            "classSkillProficiencies": ["athletics", "perception"], "selectedFeatureIds": ["fighting-style-defense"]
        }]
    })
}

fn resolve(state: &Value, mut command: Value) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRolls, "advance"));
    let mut uuid = sequence_uuids("advance");
    command["actor_id"] = json!("hero");
    command["command_id"] = json!(format!("advance-{}-{}", command["command_type"], state["players"][0]["level"]));
    command["server_authoritative"] = json!(true);
    match api::resolve_command(&command, state, &mut dice, &Context::from_json(&json!({"allowedActorIds": ["hero"]})), &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => panic!("повышение не требует окна реакции"),
        Err(error) => Err(error.code().unwrap_or_default().to_owned()),
    }
}

#[test]
fn fighter_earns_every_level_and_replays_asi_and_attacks() {
    let initial = campaign("fighter");
    let mut state = initial.clone();
    let mut journal = Vec::new();
    let xp = [0, 300, 900, 2_700, 6_500, 14_000, 23_000, 34_000, 48_000, 64_000, 85_000, 100_000];
    for (index, pair) in xp.windows(2).enumerate() {
        let level = index + 2;
        let command = json!({"command_type": "LevelUp", "expected_level": level - 1});
        assert_eq!(resolve(&state, command.clone()).unwrap_err(), "LEVEL_UP_PROGRESSION_REQUIRED");
        let award = json!({"event_type": "ExperienceAwarded", "target_ids": ["hero"], "payload": {"total_xp": pair[1] - pair[0], "recipients": ["hero"]}});
        state = replay_events(&state, std::slice::from_ref(&award)).unwrap();
        journal.push(award);
        let events = resolve(&state, command).unwrap();
        let raised = events.iter().find(|event| event["event_type"] == "CharacterLeveledUp").unwrap();
        assert_eq!(raised["payload"]["progression_source"], "experience");
        state = replay_events(&state, &events).unwrap();
        journal.extend(events);
        if matches!(level, 3 | 4 | 6 | 8 | 10 | 12) {
            let mut choice = json!({"command_type": "SetCharacterChoices", "subclass": "Чемпион",
                "class_skill_proficiencies": ["athletics", "perception"], "selected_feature_ids": ["fighting-style-defense"]});
            if level >= 10 {
                choice["selected_feature_ids"] = json!(["fighting-style-defense", "fighting-style-dueling"]);
            }
            if !matches!(level, 3 | 10) {
                choice["ability_score_level"] = json!(level);
                choice["ability_score_increases"] = if level <= 6 { json!(["str"]) } else { json!(["con"]) };
            }
            let events = resolve(&state, choice).unwrap();
            state = replay_events(&state, &events).unwrap();
            journal.extend(events);
        }
        let hero = &state["players"][0];
        assert_eq!(hero["level"], level);
        assert_eq!(hero["selectedFeatureIds"].as_array().unwrap().len(), if level >= 10 { 2 } else { 1 });
        assert_eq!(hero["experience"], pair[1]);
        assert_eq!(hero["proficiency"], 2 + (level - 1) / 4);
        assert_eq!(hero["hitPointIncreases"].as_array().unwrap().len(), level - 1);
        let con = 2 + usize::from(level >= 8) + usize::from(level >= 12);
        assert_eq!(hero["maxHp"], 10 + (level - 1) * 6 + con * level);
        let attacks = sk_combat_content::combat_actions::weapon_attacks_per_action_for(Some(hero));
        assert_eq!(attacks, if level >= 11 { 3.0 } else if level >= 5 { 2.0 } else { 1.0 });
    }
    assert_eq!(resolve(&state, json!({"command_type": "LevelUp"})).unwrap_err(), "LEVEL_CAP_REACHED");
    let replayed = replay_events(&initial, &journal).unwrap();
    assert_eq!(replayed["players"], state["players"]);
    assert_eq!(replayed["mechanics"]["resources"], state["mechanics"]["resources"]);
}

#[test]
fn choices_preserve_wounds_spent_charges_and_old_replay() {
    let mut state = campaign("bard");
    let bard = &mut state["players"][0];
    bard["level"] = json!(4);
    bard["maxHp"] = json!(31);
    bard["hp"] = json!(19);
    bard["abilities"]["cha"] = json!(15);
    bard["selectedFeatureIds"] = json!([]);
    state["mechanics"]["resources"]["hero"] = json!({
        "bardic_inspiration": {"current": 1, "max": 2},
        "spell_slots_1": {"current": 2, "max": 4}
    });
    let choice = json!({"command_type": "SetCharacterChoices", "subclass": "Коллегия знаний",
        "class_skill_proficiencies": ["athletics", "perception"], "selected_feature_ids": [],
        "ability_score_level": 4, "ability_score_increases": ["con", "cha"]});
    let mut events = resolve(&state, choice.clone()).unwrap();
    let after = replay_events(&state, &events).unwrap();
    assert_eq!(after["players"][0]["maxHp"], 35);
    assert_eq!(after["players"][0]["hp"], 19);
    let pools = &after["mechanics"]["resources"]["hero"];
    assert_eq!(pools["bardic_inspiration"], json!({"current": 2, "max": 3}));
    assert_eq!(pools["spell_slots_1"], json!({"current": 2, "max": 4}));
    let repeated = replay_events(&after, &resolve(&after, choice.clone()).unwrap()).unwrap();
    assert_eq!(repeated["mechanics"]["resources"]["hero"], *pools);
    let change = events.iter_mut().find(|event| event["event_type"] == "CharacterChoicesUpdated").unwrap();
    assert_eq!(change["payload"].as_object_mut().unwrap().remove("growth_version"), Some(json!(1)));
    let legacy = replay_events(&state, &events).unwrap();
    assert_eq!(legacy["players"][0]["maxHp"], 31);
    assert_eq!(legacy["mechanics"]["resources"]["hero"]["bardic_inspiration"], json!({"current": 1, "max": 2}));

    state["ruleset_id"] = json!("srd_5_2_1");
    state["ruleset_version"] = json!("5.2.1");
    let modern = resolve(&state, choice).unwrap();
    assert!(modern.iter().all(|event| event["payload"].get("growth_version").is_none()));
}

#[test]
fn valor_bard_opens_extra_attack_only_with_new_progression_event() {
    let mut state = campaign("bard");
    let bard = &mut state["players"][0];
    bard["level"] = json!(5);
    bard["experience"] = json!(14_000);
    bard["subclass"] = json!("Коллегия доблести");
    bard["selectedFeatureIds"] = json!([]);
    let mut events = resolve(&state, json!({"command_type": "LevelUp", "expected_level": 5})).unwrap();
    let after = replay_events(&state, &events).unwrap();
    let attacks = |s: &Value| sk_combat_content::combat_actions::weapon_attacks_per_action_for(Some(&s["players"][0]));
    assert_eq!(attacks(&after), 2.0);
    let raised = events.iter_mut().find(|event| event["event_type"] == "CharacterLeveledUp").unwrap();
    assert_eq!(raised["payload"].as_object_mut().unwrap().remove("subclass_progression_version"), Some(json!(1)));
    let legacy = replay_events(&state, &events).unwrap();
    assert_eq!(attacks(&legacy), 1.0);
    assert!(legacy["players"][0].get("subclassProgressionVersion").is_none());
}

fn third_caster_selection(class: &str, level: usize) -> Value {
    let mut known = vec!["fire-bolt", "light"];
    if class == "rogue" {
        known.push("mage-hand");
    }
    if level >= 10 {
        known.push("message");
    }
    let spells = if class == "fighter" {
        ["magic-missile", "shield", "sleep", "burning-hands", "shatter", "misty-step", "scorching-ray", "darkness"]
    } else {
        ["magic-missile", "sleep", "charm-person", "disguise-self", "invisibility", "misty-step", "mirror-image", "blur"]
    };
    let count = [0, 0, 0, 3, 4, 4, 4, 5, 6, 6, 7, 8, 8][level];
    known.extend_from_slice(&spells[..count]);
    json!({"command_type": "SetSpellSelections", "known_spell_ids": known, "prepared_spell_ids": []})
}

#[test]
fn third_casters_choose_wizard_spells_with_limits_and_replay() {
    use sk_combat_content::combat_spells::{combat_spell_for, spell_selection_rules_for, spell_slot_maximums_for};
    for (class, subclass) in [("fighter", "Мистический рыцарь"), ("rogue", "Мистический ловкач")] {
        let mut initial = campaign(class);
        initial["players"][0]["experience"] = json!(100_000);
        initial["players"][0]["knownSpellIds"] = json!([]);
        let choice = json!({"command_type": "SetCharacterChoices", "subclass": subclass,
            "class_skill_proficiencies": ["athletics", "perception"],
            "selected_feature_ids": if class == "fighter" { json!(["fighting-style-defense"]) } else { json!([]) }});
        let mut state = initial.clone();
        let mut journal = Vec::new();
        for level in 2..=12 {
            let raised = resolve(&state, json!({"command_type": "LevelUp", "expected_level": level - 1})).unwrap();
            state = replay_events(&state, &raised).unwrap();
            journal.extend(raised);
            if level == 2 {
                assert_eq!(resolve(&state, choice.clone()).unwrap_err(), "CHARACTER_CHOICE_NOT_ALLOWED");
                continue;
            }
            if level == 3 {
                let events = resolve(&state, choice.clone()).unwrap();
                let mut old = events.clone();
                let selected = old.iter_mut().find(|ev| ev["event_type"] == "CharacterChoicesUpdated").unwrap();
                selected["payload"].as_object_mut().unwrap().remove("subclass_progression_version");
                let legacy = replay_events(&state, &old).unwrap();
                assert!(spell_selection_rules_for(Some(&legacy["players"][0])).is_none());
                assert_eq!(spell_slot_maximums_for(Some(&legacy["players"][0])), json!({}));
                let mut modern = state.clone();
                modern["ruleset_id"] = json!("srd_5_2_1");
                modern["ruleset_version"] = json!("5.2.1");
                let modern = replay_events(&modern, &resolve(&modern, choice.clone()).unwrap()).unwrap();
                assert!(spell_selection_rules_for(Some(&modern["players"][0])).is_none());
                state = replay_events(&state, &events).unwrap();
                journal.extend(events);
                for forbidden in ["misty-step", "absorb-elements", "cure-wounds", "identify"] {
                    let mut illegal = third_caster_selection(class, level);
                    let index = if class == "fighter" { 2 } else { 4 };
                    illegal["known_spell_ids"][index] = json!(forbidden);
                    assert_eq!(resolve(&state, illegal).unwrap_err(), "SPELL_SELECTION_NOT_ALLOWED", "{class} {forbidden}");
                }
                if class == "rogue" {
                    let mut illegal = third_caster_selection(class, level);
                    illegal["known_spell_ids"][2] = json!("minor-illusion");
                    assert_eq!(resolve(&state, illegal).unwrap_err(), "SPELL_SELECTION_NOT_ALLOWED");
                }
            }
            let chosen = resolve(&state, third_caster_selection(class, level)).unwrap();
            state = replay_events(&state, &chosen).unwrap();
            journal.extend(chosen);
            let actor = &state["players"][0];
            let slots = spell_slot_maximums_for(Some(actor));
            let expected = match level {
                3 => json!({"spell_slots_1": 2}),
                4..=6 => json!({"spell_slots_1": 3}),
                7..=9 => json!({"spell_slots_1": 4, "spell_slots_2": 2}),
                _ => json!({"spell_slots_1": 4, "spell_slots_2": 3}),
            };
            assert_eq!(slots, expected);
            let magic = combat_spell_for(Some(actor), Some(&json!("magic-missile")), Some(&json!("dnd_5e_2014"))).unwrap();
            assert_eq!(magic["prepared"], true);
            assert_eq!(magic["spellcastingClass"], class);
            assert_eq!(magic["spellcastingAbility"], "int");
            if level == 4 {
                let mut swap = third_caster_selection(class, level);
                let index = if class == "fighter" { 5 } else { 6 };
                swap["known_spell_ids"][index] = json!(if class == "fighter" { "thunderwave" } else { "silent-image" });
                let replaced = replay_events(&state, &resolve(&state, swap).unwrap()).unwrap();
                assert_eq!(resolve(&replaced, third_caster_selection(class, level)).unwrap_err(), "SPELL_SELECTION_NOT_ALLOWED");
            }
        }
        let replayed = replay_events(&initial, &journal).unwrap();
        assert_eq!(replayed["players"], state["players"]);
    }
}

#[test]
fn multiclass_replay_preserves_wounds_proficiencies_class_resources_and_asi() {
    let mut initial = campaign("fighter");
    initial["players"][0]["experience"] = json!(100000);
    initial["players"][0]["hp"] = json!(7);
    initial["mechanics"]["resources"]["hero"]["second_wind"] = json!({"current":0,"max":1});
    let mut state = initial.clone();
    let mut journal = vec![];
    for (index, class) in ["barbarian","fighter","fighter","fighter","fighter","fighter","fighter","fighter","fighter","fighter","fighter"].iter().enumerate() {
        let events = resolve(&state,json!({"command_type":"LevelUp","expected_level":index + 1,"class_id":class})).unwrap();
        state = replay_events(&state, &events).unwrap();
        journal.extend(events);
        let hero = &state["players"][0];
        let rank = index + 1;
        assert_eq!(hero["classLevels"], json!({"fighter":rank,"barbarian":1}));
        assert_eq!(hero["hp"],7);
        assert_eq!(hero["maxHp"],21 + 8 * index);
        assert_eq!(hero["armor"],14);
        assert_eq!(hero["proficiency"],2+(index+1)/4);
        let resources = &state["mechanics"]["resources"]["hero"];
        assert_eq!(resources["second_wind"]["current"],0);
        assert_eq!(resources["rage"]["max"],2);
        assert_eq!(resources["action_surge"].is_object(),rank >= 2);
        assert_eq!(sk_combat_content::combat_actions::weapon_attacks_per_action_for(Some(hero)),if rank >= 11 {3.0} else if rank >= 5 {2.0} else {1.0});
    }
    let hero = &state["players"][0];
    assert_eq!(sk_ruleset::character_progression::ability_score_choice_levels_for(Some(hero)),vec![5,7,9]);
    assert_eq!(resolve(&state,json!({"command_type":"LevelUp","class_id":"fighter"})).unwrap_err(),"LEVEL_CAP_REACHED");
    let replayed = replay_events(&initial, &journal).unwrap();
    assert_eq!(replayed["players"],state["players"]);
    assert_eq!(replayed["mechanics"]["resources"],state["mechanics"]["resources"]);
}

#[test]
fn multiclass_requires_both_scores_and_one_new_skill() {
    let mut state = campaign("fighter");
    state["players"][0]["experience"] = json!(900);
    let command = json!({"command_type":"LevelUp","class_id":"rogue","multiclass_skill":"stealth"});
    for (key,code) in [("wizard","MULTICLASS_PREREQUISITE"),("missing","MULTICLASS_CLASS_INVALID"),("rogue","MULTICLASS_SKILL_REQUIRED")] {
        assert_eq!(resolve(&state,json!({"command_type":"LevelUp","class_id":key,"multiclass_skill":"perception"})).unwrap_err(),code);
    }
    let mut weak = state.clone();
    weak["players"][0]["abilities"]["str"] = json!(10);
    weak["players"][0]["abilities"]["dex"] = json!(10);
    weak["players"][0]["abilities"]["int"] = json!(14);
    assert_eq!(resolve(&weak,json!({"command_type":"LevelUp","class_id":"wizard"})).unwrap_err(),"MULTICLASS_PREREQUISITE");
    let events = resolve(&state,command).unwrap();
    let next = replay_events(&state,&events).unwrap();
    let hero = &next["players"][0];
    assert_eq!(hero["creationSkillProficiencies"],json!(["stealth"]));
    assert_eq!(hero["creationBenefits"]["tool_proficiencies"],json!(["thieves_tools"]));
    assert_eq!(hero["classHistory"],json!(["fighter","rogue"]));
    assert_eq!(hero["hitPointIncreases"],json!([5]));
    assert_eq!(hero["maxHp"],19);
}
