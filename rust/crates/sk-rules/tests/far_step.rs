//! «Далёкий шаг» из XGE. Сотворение, действие продолжения, журнал и срок.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct Fixed(i64);

impl Rng for Fixed {
    fn randint(&mut self, minimum: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok(self.0.clamp(minimum, maximum))
    }
}

fn initial(class: &str, spells: &[&str]) -> Value {
    let turn = json!({"action": true, "bonus_action": true, "reaction": false, "movement": true, "movement_spent": 0});
    let slots: Value = (1..=6).map(|level| (format!("spell_slots_{level}"), json!({"current": 3, "max": 3}))).collect();
    let cells: Vec<Value> = (0..200).map(|i| json!({"x": i % 20, "y": i / 20, "type": "floor", "revealed": true})).collect();
    json!({
        "sessionCode": "FAR-STEP", "ruleset_id": "dnd_5e_2014", "partyMemberIds": ["caster", "ally"],
        "players": [
            {"id": "caster", "x": 2, "y": 2, "characterClass": class, "level": 12, "hp": 100, "maxHp": 100, "armor": 12, "speed": 30, "proficiency": 4,
             "abilities": {"str": 14, "dex": 12, "con": 12, "int": 18, "wis": 18, "cha": 18},
             "inventory": [{"id": "pouch", "catalog_id": "srd_5_2_1:component-pouch", "component_pouch": true, "quantity": 1}],
             "knownSpellIds": spells, "preparedSpellIds": spells},
            {"id": "ally", "x": 2, "y": 3, "characterClass": "fighter", "level": 1, "hp": 100, "maxHp": 100, "armor": 12, "speed": 30, "inventory": []}
        ],
        "enemies": [{"id": "enemy", "x": 3, "y": 2, "hp": 100, "maxHp": 100, "armor": 12, "speed": 30, "alive": true}],
        "scene": {"turn": 1, "cells": cells},
        "mechanics": {"conditions": {}, "concentration": {}, "resources": {"caster": slots}, "combat": {
            "active": true, "round": 1, "active_index": 0,
            "initiative": [{"actor_id": "caster", "total": 20}, {"actor_id": "enemy", "total": 10}, {"actor_id": "ally", "total": 5}],
            "action_economy": {"caster": turn, "enemy": turn, "ally": turn}
        }}
    })
}

fn cast(id: &str, x: i64, y: i64) -> Value {
    json!({"command_type": "CastSpell", "command_id": format!("field-{id}"), "actor_id": "caster", "server_authoritative": true, "spell_id": id, "to": {"x": x, "y": y}})
}

fn resolve(state: &Value, command: &Value, fixed: i64) -> Result<(Vec<Value>, Value), Halt> {
    let context = Context::from_json(&json!({"serverAuthoritativeCombat": true, "allowedActorIds": [command["actor_id"]]}));
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(fixed), "field"));
    let mut uuid = sequence_uuids("field");
    let Outcome::Committed(resolved) = api::resolve_command(command, state, &mut dice, &context, &mut uuid)? else { panic!("Неожиданная реакция") };
    let after = replay_events(state, &resolved.events).expect("повтор журнала");
    Ok((resolved.events, after))
}

fn reject(state: &Value, command: &Value, expected: &str) {
    match resolve(state, command, 1) {
        Err(Halt::Rule(error)) => assert_eq!(error.code, expected, "{command}"),
        Err(Halt::Fault(fault)) => panic!("Внутренняя ошибка: {fault:?}"),
        Ok((events, _)) => panic!("Ожидался отказ {expected}, получено: {events:?}"),
    }
}

fn count(events: &[Value], kind: &str) -> usize {
    events.iter().filter(|event| event["event_type"] == kind).count()
}

fn repeat(x: i64) -> Value {
    json!({"command_type":"UseCombatAction", "action_id":"far-step-repeat", "actor_id":"caster",
        "command_id":format!("repeat-{x}"), "server_authoritative":true, "to":{"x":x, "y":2}})
}

fn offered(state: &Value) -> bool {
    sk_rules::derived::combat_actions(Some(state), &state["players"][0]).as_array().unwrap()
        .iter().any(|entry| entry["id"] == "far-step-repeat" && entry["target"] == "point")
}

#[test]
fn cast_then_repeat_once_per_turn_without_another_spell_or_slot() {
    let before = initial("wizard", &["far-step"]);
    assert!(!offered(&before));
    reject(&before, &repeat(5), "COMBAT_ACTION_NOT_AVAILABLE");
    reject(&before, &cast("far-step", 15, 2), "TARGET_OUT_OF_RANGE");
    reject(&before, &cast("far-step", 3, 2), "INVALID_DESTINATION");
    let (events, mut state) = resolve(&before, &cast("far-step", 14, 2), 1).unwrap();
    assert_eq!(count(&events, "ResourceSpent"), 1);
    assert_eq!(count(&events, "ConcentrationStarted"), 1);
    assert_eq!(count(&events, "ReactionWindowOpened"), 0);
    assert_eq!(state["mechanics"]["positions"]["caster"]["x"], 14);
    assert!(offered(&state));
    reject(&state, &repeat(4), "BONUS_ACTION_SPENT");
    for actor in ["caster", "enemy", "ally"] {
        let end = json!({"command_type":"EndTurn", "actor_id":actor, "command_id":format!("end-{actor}"), "server_authoritative":true});
        state = resolve(&state, &end, 10).unwrap().1;
    }
    for level in [5, 6] {
        state["mechanics"]["resources"]["caster"][format!("spell_slots_{level}")]["current"] = json!(0);
    }
    assert!(offered(&state));
    let mut passenger = repeat(4);
    passenger["target_id"] = json!("ally");
    reject(&state, &passenger, "TELEPORT_COMPANION_UNAVAILABLE");
    reject(&state, &repeat(1), "TARGET_OUT_OF_RANGE");
    reject(&state, &repeat(3), "INVALID_DESTINATION");
    let mut blind = state.clone();
    blind["mechanics"]["conditions"]["caster"].as_array_mut().unwrap().push(json!({"id":"blinded"}));
    reject(&blind, &repeat(4), "SPELL_TARGET_REQUIRES_SIGHT");
    let (events, after) = resolve(&state, &repeat(2), 1).unwrap();
    assert_eq!(count(&events, "ResourceSpent"), 0);
    assert_eq!(count(&events, "SpellCast"), 0);
    assert_eq!(count(&events, "ConcentrationStarted"), 0);
    assert_eq!(after["mechanics"]["positions"]["caster"]["x"], 2);
    assert_eq!(after["mechanics"]["concentration"], state["mechanics"]["concentration"]);
    let economy = &after["mechanics"]["combat"]["action_economy"]["caster"];
    assert_eq!(economy["bonus_action"], false);
    assert_eq!(economy["action"], true);
    assert_eq!(economy["movement_spent"], 0);
    let end = json!({"command_type":"EndConcentration","actor_id":"caster","command_id":"stop","server_authoritative":true});
    let (_, stopped) = resolve(&state, &end, 1).unwrap();
    assert!(!offered(&stopped));
    reject(&stopped, &repeat(2), "COMBAT_ACTION_NOT_AVAILABLE");
}

#[test]
fn exploration_ends_after_one_minute_and_core_or_2024_cannot_cast() {
    let mut state = initial("wizard", &["far-step"]);
    state["catalog_policy_id"] = json!("phb-2014-core-v1");
    reject(&state, &cast("far-step", 4, 2), "SPELL_NOT_AVAILABLE");
    state["catalog_policy_id"] = Value::Null;
    state["ruleset_id"] = json!("srd_5_2_1");
    reject(&state, &cast("far-step", 4, 2), "MECHANICS_NOT_VERIFIED");
    state["ruleset_id"] = json!("dnd_5e_2014");
    state["mechanics"]["combat"]["active"] = json!(false);
    state = resolve(&state, &cast("far-step", 4, 2), 1).unwrap().1;
    for x in 5..=13 {
        assert!(offered(&state));
        state = resolve(&state, &repeat(x), 1).unwrap().1;
    }
    assert!(!offered(&state));
    assert!(state["mechanics"]["concentration"]["caster"].is_null());
    reject(&state, &repeat(14), "COMBAT_ACTION_NOT_AVAILABLE");
}

#[test]
fn revealed_but_unlit_space_needs_sight_for_both_steps() {
    use sk_tactical::tactical_map as tmap;
    let mut state = initial("wizard", &["far-step", "misty-step"]);
    let mut map = tmap::create_tactical_map(&tmap::TacticalMapOptions {
        width: 20, height: 10, location_id: "cellar",
        fill: Some(tmap::CellPatch { passable: Some(true), revealed: Some(true), material: Some("stone"), ..Default::default() }),
        ..Default::default()
    }).unwrap();
    tmap::add_zone(&mut map, &json!({"id":"dark", "kind":"interior", "lightLevel":"dark"})).unwrap();
    tmap::set_cell(&mut map, 5, 2, &tmap::CellPatch { zone: Some("dark"), ..Default::default() }).unwrap();
    state["scene"]["cells"] = Value::Array(tmap::legacy_cells_from_tactical_map(&map));
    state["scene"]["map"] = tmap::serialize_tactical_map(&map).unwrap();
    for spell in ["far-step", "misty-step"] {
        reject(&state, &cast(spell, 5, 2), "SPELL_TARGET_REQUIRES_SIGHT");
        resolve(&state, &cast(spell, 6, 2), 1).unwrap();
    }
}
