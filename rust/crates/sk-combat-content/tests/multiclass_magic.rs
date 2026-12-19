use serde_json::{json, Value};
use sk_combat_content::character_build::{character_build_event, validate_character_build_command};
use sk_combat_content::combat_spells::*;

fn hero(levels: Value) -> Value {
    json!({"id":"hero", "characterClass": levels.as_object().unwrap().keys().next().unwrap(),
        "level": levels.as_object().unwrap().values().map(|n| n.as_i64().unwrap()).sum::<i64>(),
        "classLevels": levels, "proficiency":3, "abilities":{"wis":14,"int":18,"cha":16}})
}

#[test]
fn separate_lists_and_shared_slots() {
    let mut actor = hero(json!({"ranger":4,"wizard":3}));
    assert_eq!(
        spell_slot_maximums_for(Some(&actor)),
        json!({"spell_slots_1":4,"spell_slots_2":3,"spell_slots_3":2})
    );
    for (class, id) in [
        ("wizard", "fireball"),
        ("ranger", "misty-step"),
        ("wizard", "cure-wounds"),
    ] {
        let before = actor.clone();
        assert!(advance_class_magic(&mut actor, class, &json!({"knownSpellIds":[id]})).is_err());
        assert_eq!(before, actor);
    }
    advance_class_magic(
        &mut actor,
        "wizard",
        &json!({"knownSpellIds":["misty-step"],"preparedSpellIds":["misty-step"]}),
    )
    .unwrap();
    advance_class_magic(
        &mut actor,
        "ranger",
        &json!({"knownSpellIds":["cure-wounds"]}),
    )
    .unwrap();
    let card = |id| combat_spell_for(Some(&actor), Some(&Value::from(id)), None).unwrap();
    assert_eq!(card("cure-wounds")["spellcastingAbility"], "wis");
    assert_eq!(card("misty-step")["spellcastingAbility"], "int");
    assert!(core_policy::spell_allowed(&actor, "misty-step"));
    let summary = hero_spellcasting_summary_for(Some(&actor)).unwrap();
    assert_eq!(summary["classes"]["wizard"]["save_dc"], 15);
    assert_eq!(summary["classes"]["ranger"]["save_dc"], 13);
}

#[test]
fn pact_and_half_progression() {
    let mut actor = hero(json!({"paladin":5,"warlock":3}));
    assert_eq!(
        spell_slot_maximums_for(Some(&actor)),
        json!({"pact_slots":2,"spell_slots_1":4,"spell_slots_2":2})
    );
    advance_class_magic(&mut actor, "warlock", &json!({"knownSpellIds":["hex"]})).unwrap();
    advance_class_magic(
        &mut actor,
        "paladin",
        &json!({"preparedSpellIds":["bless"]}),
    )
    .unwrap();
    let hex = combat_spell_for(Some(&actor), Some(&json!("hex")), None).unwrap();
    assert_eq!(
        fixed_spell_slot_level_for(Some(&actor), Some(&hex)),
        Some(json!(2))
    );
    assert_eq!(hex["fallbackSlotResource"], "spell_slots_1");
    assert_eq!(
        combat_spell_for(Some(&actor), Some(&json!("bless")), None).unwrap()
            ["fallbackSlotResource"],
        "pact_slots"
    );
    let mut third = hero(json!({"fighter":5,"paladin":5,"wizard":1}));
    third["classSubclasses"] = json!({"fighter":"Мистический рыцарь"});
    assert_eq!(
        spell_slot_maximums_for(Some(&third)),
        json!({"spell_slots_1":4,"spell_slots_2":3})
    );
    third["classSubclasses"] = json!({"fighter":"Чемпион"});
    assert_eq!(
        spell_slot_maximums_for(Some(&third)),
        json!({"spell_slots_1":4,"spell_slots_2":2})
    );
}

#[test]
fn no_pact_progress_from_other_classes() {
    let mut hero = hero(json!({"warlock":11,"wizard":1}));
    assert_eq!(spell_slot_maximums_for(Some(&hero)), json!({"pact_slots":3,"mystic_arcanum_6":1,"spell_slots_1":2}));
    advance_class_magic(&mut hero,"warlock",&json!({"knownSpellIds":["circle-of-death"]})).unwrap();
    let card = combat_spell_for(Some(&hero),Some(&json!("circle-of-death")),None).unwrap();
    assert_eq!(card["slotResource"],"mystic_arcanum_6");
    assert!(card["fallbackSlotResource"].is_null());
    assert!(advance_class_magic(&mut hero,"warlock",&json!({"knownSpellIds":["circle-of-death","eyebite"]})).is_err());
}

#[test]
fn preparation_is_scoped_to_the_selected_class() {
    let actor = hero(json!({"fighter":8,"wizard":1}));
    let state = json!({"players":[actor],"ruleset_id":"dnd_5e_2014"});
    let owner = json!({"allowedActorIds":["hero"]});
    let command = |class, id| {
        json!({"command_type":"SetSpellSelections","actor_id":"hero","spell_class":class,
        "known_spell_ids":[id],"prepared_spell_ids":[id]})
    };
    for (key, id) in [
        ("cleric", "bless"),
        ("wizard", "fireball"),
        ("fighter", "magic-missile"),
    ] {
        assert!(validate_character_build_command(&command(key, id), &state, Some(&owner)).is_err());
    }
    let valid = command("wizard", "magic-missile");
    assert!(validate_character_build_command(&valid, &state, None).is_err());
    let safe = validate_character_build_command(&valid, &state, Some(&owner)).unwrap();
    assert_eq!(
        character_build_event(&safe).unwrap()["payload"]["spell_class"],
        "wizard"
    );
}
