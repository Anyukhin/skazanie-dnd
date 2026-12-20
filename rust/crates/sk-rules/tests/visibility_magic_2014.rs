//! Видимость в D&D 2014 через команду, события и повтор журнала без модели.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct Minimum;

impl Rng for Minimum {
    fn randint(&mut self, minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        Ok(minimum)
    }
}

fn library(class: &str, spells: &[&str]) -> Value {
    let pouch = sk_items::item_catalog::materialize_catalog_item(
        "srd_5_2_1:component-pouch",
        Some(&json!({ "id": "pouch", "quantity": 1 })),
    );
    let cells: Vec<Value> = (0..36)
        .map(|i| json!({"x": i % 12, "y": i / 12, "type": "floor", "revealed": true}))
        .collect();
    json!({
        "sessionCode": "DIVINE", "campaign": "Библиотека", "partyMemberIds": ["mira", "boren"], "activePlayerId": "mira",
        "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0", "engine_mode": "enforce",
        "players": [
            {"id":"mira", "character":"Мира", "characterClass": class, "hp":18, "maxHp":18, "level":3, "speed":30, "proficiency":2,
             "abilities":{"wis":16,"int":16,"cha":16}, "knownSpellIds":spells, "preparedSpellIds":spells, "inventory":[pouch], "x":1, "y":1},
            {"id":"boren", "character":"Борен", "characterClass":"fighter", "hp":9, "maxHp":18, "level":3, "x":3, "y":1}
        ],
        "enemies": [],
        "scene":{"title":"Библиотека", "location":"Библиотека", "turn":1, "cells":cells},
        "mechanics":{"resources":{"mira":{"spell_slots_1":{"current":4,"max":4},"spell_slots_2":{"current":2,"max":2}}}}
    })
}

fn cast(spell: &str) -> Value {
    json!({"command_type":"CastSpell", "command_id":format!("cast-{spell}"), "actor_id":"mira", "spell_id":spell, "server_authoritative":true})
}

fn execute(state: &Value, command: &Value) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(Minimum, "divination"));
    let mut uuid = sequence_uuids(command["command_id"].as_str().unwrap());
    let context =
        Context::from_json(&json!({"allowedActorIds":["mira"], "serverAuthoritativeCombat":true}));
    match api::resolve_command(command, state, &mut dice, &context, &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => panic!("ожидалось завершённое действие"),
        Err(error) => Err(error.code().unwrap_or_default().into()),
    }
}

fn apply(state: &Value, command: &Value) -> Value {
    let events = execute(state, command).unwrap_or_else(|code| panic!("{command}: {code}"));
    replay_events(state, &events).expect("повтор журнала")
}

fn advance(state: &Value, minutes: u32) -> Value {
    apply(
        state,
        &json!({"command_type":"AdvanceTime", "command_id":format!("tick-{minutes}"), "actor_id":"mira", "amount":minutes, "unit":"minute", "server_authoritative":true}),
    )
}

fn active(state: &Value, id: &str) -> bool {
    sk_core::game::conditions(state, "mira")
        .iter()
        .any(|entry| entry["id"] == id)
}

use sk_rules::checks::saves::{condition_attack_modifiers, AttackConditionOptions};
use sk_rules::spells::visibility::{audible, unseen};

#[test]
fn outlining_overrides_invisibility_only_while_active_and_never_grants_sight_in_fog() {
    let mut state = library("bard", &["healing-word"]);
    let mut heal = cast("healing-word");
    heal["target_id"] = json!("boren");
    state["mechanics"]["conditions"] = json!({"boren":[{"id":"invisible"},{"id":"faerie-fire"}]});
    assert!(!unseen(&state, "mira", "boren"));
    assert!(execute(&state, &heal).is_ok());
    let modifiers = |s: &Value, a: &str, b: &str| {
        condition_attack_modifiers(s, a, b, AttackConditionOptions::default())
    };
    assert!(modifiers(&state, "mira", "boren").disadvantage.is_empty());
    assert!(modifiers(&state, "boren", "mira").advantage.is_empty());
    state["mechanics"]["active_effects"] = json!([{"spell_id":"fog-cloud","obscurement":"heavy","center":{"x":2,"y":1},"radius_feet":20,"shape":"sphere"}]);
    assert!(unseen(&state, "mira", "boren"));
    assert_eq!(
        execute(&state, &heal).unwrap_err(),
        "SPELL_TARGET_REQUIRES_SIGHT"
    );
    state["mechanics"]["active_effects"] = json!([]);
    state["mechanics"]["conditions"]["boren"]
        .as_array_mut()
        .unwrap()
        .pop();
    assert!(unseen(&state, "mira", "boren"));
    assert!(audible(&state, "mira", "boren"));
    assert!(!modifiers(&state, "mira", "boren").disadvantage.is_empty());
    assert!(!modifiers(&state, "boren", "mira").advantage.is_empty());
    state["mechanics"]["conditions"]["mira"] = json!([{"id":"deafened"}]);
    assert!(!audible(&state, "mira", "boren"));
}

#[test]
fn casting_a_cantrip_breaks_only_ordinary_invisibility_and_both_have_a_deadline() {
    for (spell, minutes) in [("invisibility", 60), ("greater-invisibility", 1)] {
        let mut state = library("wizard", &[spell, "light"]);
        state["players"][0]["level"] = json!(8);
        state["mechanics"]["resources"]["mira"]["spell_slots_4"] = json!({"current":2,"max":2});
        let mut command = cast(spell);
        command["target_id"] = json!("mira");
        let after = apply(&state, &command);
        assert!(active(&after, "invisible"), "{spell}");
        assert!(unseen(&after, "boren", "mira"));
        let mut lamp = cast("light");
        lamp["target_id"] = json!("mira");
        let lit = apply(&after, &lamp);
        assert_eq!(
            lit["mechanics"]["concentration"]["mira"].is_object(),
            spell == "greater-invisibility"
        );
        assert_eq!(active(&lit, "invisible"), spell == "greater-invisibility");
        assert!(!active(&advance(&after, minutes), "invisible"), "{spell}");
    }
}

#[test]
fn mobile_shadow_downgrades_dim_light_but_not_to_darkness_in_bright_light() {
    use sk_tactical::tactical_map as tmap;
    let mut state = library("wizard", &[]);
    let mut map = tmap::create_tactical_map(&tmap::TacticalMapOptions {
        width: 12,
        height: 3,
        location_id: "library",
        fill: Some(tmap::CellPatch {
            passable: Some(true),
            revealed: Some(true),
            ..Default::default()
        }),
        ..Default::default()
    })
    .unwrap();
    tmap::add_zone(
        &mut map,
        &json!({"id":"aisle","kind":"interior","lightLevel":"dim"}),
    )
    .unwrap();
    tmap::set_cell(
        &mut map,
        3,
        1,
        &tmap::CellPatch {
            zone: Some("aisle"),
            ..Default::default()
        },
    )
    .unwrap();
    state["scene"]["map"] = tmap::serialize_tactical_map(&map).unwrap();
    assert!(!unseen(&state, "mira", "boren"));
    state["mechanics"]["conditions"] = json!({"mira":[{"id":"shadow-of-moil"}]});
    assert!(unseen(&state, "mira", "boren"));
    assert!(unseen(&state, "boren", "mira"));
    state["mechanics"]["conditions"]["boren"] = json!([{"id":"light"}]);
    assert!(!unseen(&state, "mira", "boren"));
    assert!(unseen(&state, "boren", "mira"));
    state["mechanics"]["conditions"]["boren"] = json!([]);
    state["players"][0]["x"] = json!(8);
    assert!(!unseen(&state, "mira", "boren"));
}

#[test]
fn whispers_reach_thirty_feet_from_the_void_but_do_not_cross_silence() {
    use sk_rules::spells::visibility::hears_whispers;
    let mut state = library("wizard", &[]);
    state["mechanics"]["active_effects"] = json!([{
        "spell_id":"hunger-of-hadar","obscurement":"heavy","center":{"x":8,"y":1},
        "cells":[{"x":8,"y":1},{"x":9,"y":1}],"radius_feet":20
    }]);
    assert!(!hears_whispers(&state, "mira"));
    state["players"][0]["x"] = json!(2);
    assert!(hears_whispers(&state, "mira"));
    state["mechanics"]["active_effects"]
        .as_array_mut()
        .unwrap()
        .push(json!({
            "spell_id":"silence","center":{"x":5,"y":1},"radius_feet":5,"area_shape":"sphere"
        }));
    assert!(!hears_whispers(&state, "mira"));
    state["mechanics"]["active_effects"] = json!([]);
    assert!(!hears_whispers(&state, "mira"));
}

#[test]
fn darkness_dispels_all_low_level_outlines_of_one_cast_and_preserves_a_third_level_cast() {
    for slot in [1, 2, 3] {
        let mut state = library("wizard", &["darkness"]);
        let glow = json!({"id":"faerie-fire","source_actor":"boren","slot_level":slot,"effect_id":"shine","duration":"concentration","spell_id":"faerie-fire"});
        state["mechanics"]["conditions"] = json!({"mira":[glow],"boren":[glow]});
        state["mechanics"]["concentration"] =
            json!({"boren":{"effect_id":"shine","spell_id":"faerie-fire"}});
        let mut command = cast("darkness");
        command["to"] = json!({"x":4,"y":1});
        let after = apply(&state, &command);
        for id in ["mira", "boren"] {
            assert_eq!(
                sk_core::game::has_condition(&after, id, "faerie-fire"),
                slot > 2,
                "{slot}, {id}"
            );
        }
        assert_eq!(
            after["mechanics"]["concentration"]["boren"].is_object(),
            slot > 2
        );
    }
}

#[test]
fn shadow_requires_the_gem_resists_radiance_and_expires() {
    let mut state = library("warlock", &["shadow-of-moil"]);
    state["players"][0]["level"] = json!(7);
    state["mechanics"]["resources"]["mira"]["pact_slots"] = json!({"current":2,"max":2});
    let command = cast("shadow-of-moil");
    assert!(execute(&state, &command).is_err());
    let gem = sk_items::item_catalog::materialize_catalog_item(
        "srd_5_2_1:material-shadow-of-moil-150gp",
        Some(&json!({"id":"gem","quantity":1})),
    );
    state["players"][0]["inventory"]
        .as_array_mut()
        .unwrap()
        .push(gem);
    let after = apply(&state, &command);
    assert!(active(&after, "shadow-of-moil"));
    assert_eq!(
        after["mechanics"]["resources"]["mira"]["pact_slots"]["current"],
        1
    );
    let damage = sk_rules::damage::damage_payload(
        &after,
        "mira",
        Some(&json!(9)),
        Some(&json!("radiant")),
        None,
        None,
    )
    .unwrap();
    assert_eq!(damage["applied_amount"], 4);
    assert!(!active(&advance(&after, 1), "shadow-of-moil"));
}

#[test]
fn only_shadow_retaliates_against_a_ranged_spell_hit_within_ten_feet() {
    struct Maximum;
    impl Rng for Maximum {
        fn randint(&mut self, _: i64, max: i64) -> Result<i64, DiceError> {
            Ok(max)
        }
    }
    for (x, condition, expected) in [
        (3, "shadow-of-moil", true),
        (4, "shadow-of-moil", false),
        (2, "fire-shield-warm", false),
    ] {
        let mut state = library("wizard", &["fire-bolt"]);
        state["enemies"] =
            json!([{"id":"foe","x":x,"y":1,"hp":100,"maxHp":100,"armor":10,"alive":true}]);
        state["players"][1]["y"] = json!(2);
        state["mechanics"]["conditions"] = json!({"foe":[{"id":condition}]});
        let economy = json!({"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0});
        state["mechanics"]["combat"] = json!({"active":true,"round":1,"active_index":0,
            "initiative":[{"actor_id":"mira","total":20},{"actor_id":"boren","total":12},{"actor_id":"foe","total":10}],
            "action_economy":{"mira":economy,"boren":economy,"foe":economy}});
        let mut cmd = cast("fire-bolt");
        cmd["target_id"] = json!("foe");
        let ctx = Context::from_json(&json!({"isAdmin":true,"serverAuthoritativeCombat":true}));
        let mut rng = ServiceDice::new(DiceService::deterministic(Maximum, "shadow"));
        let mut ids = sequence_uuids("shadow");
        let Outcome::Committed(result) =
            api::resolve_command(&cmd, &state, &mut rng, &ctx, &mut ids).unwrap()
        else {
            panic!("ожидалось попадание");
        };
        let damage: Vec<_> = result
            .events
            .iter()
            .filter(|e| e["event_type"] == "DamageApplied")
            .collect();
        assert!(damage.iter().any(|e| e["target_ids"][0] == "foe"), "{x}");
        assert_eq!(
            damage.iter().any(|e| e["payload"]["retaliation"] == true
                && e["payload"]["raw_amount"] == 16
                && e["payload"]["damage_type"] == "necrotic"),
            expected
        );
    }
}
