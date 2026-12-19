//! Проверяем PHB 2014 через команду и повторное применение её события.
use serde_json::{json, Value};
use sk_character::character_lifecycle::*;
use sk_combat_content::combat_actions::{
    combat_subclass_options_for, weapon_attacks_per_action_for,
};

fn campaign(first: &str) -> Value {
    json!({"ruleset_id":"dnd_5e_2014","players":[{"id":"hero","characterClass":first,
        "level":1,"experience":100000,"hp":7,"abilities":{"str":13,"dex":13,"con":14,"int":13,"wis":13,"cha":13},
        "classSkillProficiencies":[],"selectedFeatureIds":[]}]})
}

fn advance(state: &Value, mut command: Value) -> Result<Value, CharacterLifecycleError> {
    command["actor_id"] = json!("hero");
    command["command_type"] = json!("LevelUp");
    resolve_level_up(
        Some(&command),
        Some(state),
        Some(&json!({"allowedActorIds":["hero"]})),
    )
}

#[test]
fn first_level_in_each_other_class_uses_its_die_and_keeps_original_saves() {
    for (class, die) in [
        ("barbarian", 12),
        ("bard", 8),
        ("cleric", 8),
        ("druid", 8),
        ("fighter", 10),
        ("monk", 8),
        ("paladin", 10),
        ("ranger", 10),
        ("rogue", 8),
        ("sorcerer", 6),
        ("warlock", 8),
        ("wizard", 6),
    ] {
        let state = campaign(if class == "wizard" {
            "fighter"
        } else {
            "wizard"
        });
        let mut command = json!({"class_id":class});
        match class {
            "bard" => {
                command["multiclass_instrument"] = json!("lute");
                command["multiclass_skill"] = json!("stealth");
            }
            "rogue" | "ranger" => command["multiclass_skill"] = json!("stealth"),
            "fighter" => command["multiclass_features"] = json!(["fighting-style-defense"]),
            "cleric" | "sorcerer" | "warlock" => {
                let view = json!({"characterClass":class,"level":1});
                command["multiclass_subclass"] =
                    combat_subclass_options_for(Some(&view))[0]["name"].clone();
            }
            _ => {}
        }
        let result = advance(&state, command).unwrap_or_else(|e| panic!("{class}: {e:?}"));
        let hero = &result["state"]["players"][0];
        assert_eq!(hero["classLevels"][class], 1);
        assert_eq!(hero["hitPointIncreases"], json!([die / 2 + 1]));
        assert_eq!(
            saving_throw_proficiencies_for(Some(hero)),
            saving_throw_proficiencies_for(Some(&state["players"][0]))
        );
        assert_eq!(
            apply_character_lifecycle_event(&state, &result["event"]).unwrap(),
            result["state"]
        );
        if class == "fighter" {
            assert_eq!(
                hero["creationBenefits"]["armor_proficiencies"],
                json!(["light", "medium", "shields"])
            );
            assert_eq!(
                hero["creationBenefits"]["weapon_proficiencies"],
                json!(["simple", "martial"])
            );
        }
    }
}

#[test]
fn attacks_channel_divinity_and_unarmored_defense_do_not_stack() {
    let mut hero =
        json!({"characterClass":"fighter","level":11,"classLevels":{"fighter":6,"barbarian":5}});
    assert_eq!(weapon_attacks_per_action_for(Some(&hero)), 2.0);
    let druid = json!({"characterClass":"fighter","level":10,"classLevels":{"fighter":8,"druid":2}});
    assert_eq!(sk_combat_content::wild_shape::wild_shape_challenge_limit(Some(&druid)), 0.25);
    hero = json!({"characterClass":"cleric","level":10,"classLevels":{"cleric":6,"paladin":4}});
    assert_eq!(
        class_resource_plan(Some(&hero), false)["maximums"]["channel_divinity"],
        2
    );
    let mut state = campaign("fighter");
    state["players"][0]["abilities"]["wis"] = json!(18);
    for (first, second, expected) in [("monk", "barbarian", 15), ("barbarian", "monk", 13)] {
        let after = advance(&state, json!({"class_id":first})).unwrap();
        let result = advance(&after["state"], json!({"class_id":second})).unwrap();
        assert_eq!(result["sheet"]["armor_class"]["value"], expected);
    }
}
