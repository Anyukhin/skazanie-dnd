//! Пакт расходуется отдельно, выбор книги переживает повтор событий.
use serde_json::{json, Value};
use sk_combat_content::combat_spells::combat_spell_for;
use sk_rules::replay::replay_events;
use sk_rules::spells::slots::choose_spell_slot;

fn campaign() -> Value {
    json!({
        "sessionCode":"PACT","campaign":"Договор","activePlayerId":"mage","partyMemberIds":["mage"],
        "ruleset_id":"dnd_5e_2014","ruleset_version":"2014.1.0","engine_mode":"enforce",
        "scene":{"turn":1,"title":"Сцена","location":"Зал","cells":[{"x":1,"y":1,"type":"floor","revealed":true}]},
        "players":[{"id":"mage","character":"Ива","name":"Ива","characterClass":"warlock","level":4,
            "classLevels":{"warlock":3,"wizard":1},"classHistory":["warlock","warlock","warlock","wizard"],
            "classSpells":{"warlock":{"knownSpellIds":["hex"],"preparedSpellIds":[]},"wizard":{"knownSpellIds":["magic-missile"],"preparedSpellIds":["magic-missile"]}},
            "knownSpellIds":["hex"],"preparedSpellIds":[],"x":1,"y":1,"inventory":[],"hp":8,"maxHp":8,
            "abilities":{"str":9,"dex":14,"con":15,"int":14,"wis":10,"cha":16}}],
        "enemies":[],"mechanics":{"resources":{"mage":{"spell_slots_1":{"max":2,"current":1},"pact_slots":{"max":2,"current":2}}}}
    })
}

#[test]
fn explicit_resources_are_binding_and_automatic_fallback_uses_class_level() {
    let mut state = campaign();
    let card = |id: &str| {
        combat_spell_for(
            Some(&state["players"][0]),
            Some(&json!(id)),
            Some(&json!("dnd_5e_2014")),
        )
        .unwrap()
    };
    let ordinary = card("magic-missile");
    let pact = card("hex");
    let cast = |state: &Value, spell: &Value, resource: Value| {
        choose_spell_slot(state, "mage", Some(spell), None, Some(&resource)).unwrap()
    };
    assert_eq!(
        cast(&state, &ordinary, json!("pact_slots")).unwrap().level,
        2
    );
    assert_eq!(
        cast(&state, &pact, json!("spell_slots_1")).unwrap().level,
        1
    );
    assert!(choose_spell_slot(
        &state,
        "mage",
        Some(&ordinary),
        Some(&json!(1)),
        Some(&json!("pact_slots"))
    )
    .is_err());
    state["mechanics"]["resources"]["mage"]["pact_slots"]["current"] = json!(0);
    assert!(cast(&state, &pact, json!("pact_slots")).is_none());
    assert_eq!(
        cast(&state, &pact, Value::Null).unwrap().resource,
        "spell_slots_1"
    );
    state["mechanics"]["resources"]["mage"]["pact_slots"]["current"] = json!(1);
    state["mechanics"]["resources"]["mage"]["spell_slots_1"]["current"] = json!(0);
    assert!(cast(&state, &ordinary, json!("spell_slots_1")).is_none());
    assert_eq!(
        cast(&state, &ordinary, Value::Null).unwrap().resource,
        "pact_slots"
    );
}

#[test]
fn replay_changes_only_the_chosen_book() {
    let state = campaign();
    let events = [
        json!({"event_type":"SpellSelectionsUpdated","actor_id":"mage","target_ids":["mage"],
        "payload":{"schema_version":2,"spell_class":"wizard","known_spell_ids":["magic-missile","shield"],"prepared_spell_ids":["shield"]}}),
    ];
    let next = replay_events(&state, &events).unwrap();
    let hero = &next["players"][0];
    assert_eq!(
        hero["classSpells"]["wizard"]["preparedSpellIds"],
        json!(["shield"])
    );
    assert_eq!(hero["knownSpellIds"], json!(["hex"]));
    assert_eq!(
        hero["classSpells"]["warlock"],
        state["players"][0]["classSpells"]["warlock"]
    );
    assert_eq!(replay_events(&state, &events).unwrap(), next);
}
