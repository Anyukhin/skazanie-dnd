//! Передвижение и усиления 2014. Каждая команда проверяется через журнал.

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
        "sessionCode": "MOBILITY", "ruleset_id": "dnd_5e_2014", "partyMemberIds": ["caster", "ally"],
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

fn spell(id: &str, targets: &[&str]) -> Value {
    json!({"command_type":"CastSpell", "actor_id":"caster", "command_id":format!("cast-{id}"), "server_authoritative":true,
        "spell_id":id, "target_ids":targets})
}

fn dash() -> Value {
    json!({"command_type":"UseCombatAction", "action_id":"expeditious-retreat-dash", "actor_id":"caster", "command_id":"dash", "server_authoritative":true})
}

fn advance(state: &Value, seconds: i64) -> Value {
    let mut scene = state.clone();
    scene["mechanics"]["combat"]["active"] = json!(false);
    let command = json!({"command_type":"AdvanceTime","actor_id":"caster","amount":seconds,"unit":"second","command_id":format!("skip-{seconds}")});
    resolve(&scene, &command, 1).unwrap().1
}

fn next_turn(mut state: Value) -> Value {
    for actor in ["caster", "enemy", "ally"] {
        let end = json!({"command_type":"EndTurn", "actor_id":actor, "command_id":format!("end-{actor}"), "server_authoritative":true});
        state = resolve(&state, &end, 10).unwrap().1;
    }
    state
}

fn speed(state: &Value, n: usize) -> i64 {
    let actor = &state["players"][n];
    sk_rules::speed::effective_speed_feet(state, actor, actor["id"].as_str().unwrap())
}

#[test]
fn retreat_grants_an_immediate_dash_and_later_bonus_dashes_until_expiry() {
    let state = initial("wizard", &["expeditious-retreat"]);
    reject(&state, &dash(), "EXPEDITIOUS_RETREAT_NOT_ACTIVE");
    let (events, after) = resolve(&state, &spell("expeditious-retreat", &["caster"]), 1).unwrap();
    assert_eq!(count(&events, "ResourceSpent"), 1);
    let economy = &after["mechanics"]["combat"]["action_economy"]["caster"];
    assert_eq!(economy["bonus_action"], false);
    assert_eq!(economy["action"], true);
    assert_eq!(sk_rules::speed::movement_bonus_feet(&after, "caster", 30), 30);
    reject(&after, &dash(), "BONUS_ACTION_SPENT");
    let later = next_turn(after.clone());
    assert_eq!(sk_rules::speed::movement_bonus_feet(&later, "caster", 30), 0);
    let (events, again) = resolve(&later, &dash(), 1).unwrap();
    assert_eq!(count(&events, "ResourceSpent"), 0);
    assert_eq!(count(&events, "SpellCast"), 0);
    assert_eq!(sk_rules::speed::movement_bonus_feet(&again, "caster", 30), 30);
    let end = json!({"command_type":"EndConcentration","actor_id":"caster","command_id":"stop","server_authoritative":true});
    reject(&resolve(&later, &end, 1).unwrap().1, &dash(), "EXPEDITIOUS_RETREAT_NOT_ACTIVE");
    let last = advance(&after, 599);
    assert!(!last["mechanics"]["concentration"]["caster"].is_null());
    let expired = advance(&last, 1);
    assert!(expired["mechanics"]["concentration"]["caster"].is_null());
}

#[test]
fn longstrider_upcast_touch_and_one_hour_without_stacking() {
    let state = initial("wizard", &["longstrider"]);
    let mut command = spell("longstrider", &["caster", "ally"]);
    command["slot_level"] = json!(1);
    reject(&state, &command, "TOO_MANY_SPELL_TARGETS");
    command["slot_level"] = json!(2);
    let mut distant = state.clone();
    distant["players"][1]["y"] = json!(6);
    reject(&distant, &command, "TARGET_OUT_OF_RANGE");
    let (events, after) = resolve(&state, &command, 1).unwrap();
    assert_eq!(count(&events, "ResourceSpent"), 1);
    assert_eq!(count(&events, "ConcentrationStarted"), 0);
    assert_eq!((speed(&after, 0), speed(&after, 1)), (40, 40));
    let mut recast = spell("longstrider", &["caster"]);
    recast["command_id"] = json!("again");
    let later = advance(&after, 60);
    let twice = resolve(&later, &recast, 1).unwrap().1;
    assert_eq!(speed(&twice, 0), 40);
    let expired = advance(&twice, 3540);
    assert_eq!((speed(&expired, 0), speed(&expired, 1)), (40, 30));
    assert_eq!(speed(&advance(&expired, 60), 0), 30);
}

#[test]
fn misty_step_is_instant_and_does_not_replace_an_existing_concentration() {
    let mut before = initial("wizard", &["misty-step"]);
    before["mechanics"]["concentration"]["caster"] = json!({"effect_id":"prior"});
    reject(&before, &cast("misty-step", 2, 2), "INVALID_DESTINATION");
    let mut other = cast("misty-step", 8, 2);
    other["target_ids"] = json!(["ally"]);
    reject(&before, &other, "TELEPORT_COMPANION_UNAVAILABLE");
    let (events, after) = resolve(&before, &cast("misty-step", 8, 2), 1).unwrap();
    assert_eq!(after["mechanics"]["concentration"], before["mechanics"]["concentration"]);
    assert_eq!(count(&events, "ReactionWindowOpened"), 0);
    assert_eq!(count(&events, "ResourceSpent"), 1);
    assert_eq!(after["mechanics"]["positions"]["caster"]["x"], 8);
    reject(&after, &cast("misty-step", 5, 2), "BONUS_ACTION_SPENT");
}

fn paired(id: &str, x: i64) -> Value {
    let mut command = cast(id, x, 2);
    command["target_ids"] = json!(["ally"]);
    command
}

#[test]
fn passenger_must_fit_be_near_and_not_exceed_capacity() {
    for id in ["dimension-door", "thunder-step"] {
        let state = initial("wizard", &[id]);
        let command = paired(id, 8);
        let mut distant = state.clone();
        distant["players"][1]["y"] = json!(6);
        reject(&distant, &command, "TELEPORT_COMPANION_UNAVAILABLE");
        let mut large = state.clone();
        large["players"][1]["size"] = json!("large");
        reject(&large, &command, "TELEPORT_COMPANION_UNAVAILABLE");
        for actor in [0, 1] {
            let mut heavy = state.clone();
            heavy["players"][actor]["inventory"] = json!([{"id":"stone","quantity":1,"weight":1000}]);
            reject(&heavy, &command, "TELEPORT_OVERLOADED");
        }
        let (events, after) = resolve(&state, &command, 1).unwrap();
        assert_eq!(count(&events, "ActorMoved"), 2);
        assert_eq!(count(&events, "ResourceSpent"), 1);
        assert_eq!(count(&events, "ReactionWindowOpened"), 0);
        assert_eq!(after["mechanics"]["positions"]["caster"], json!({"x":8,"y":2}));
        assert_eq!(after["mechanics"]["positions"]["ally"], json!({"x":8,"y":3}));
        assert_eq!(after["players"][1]["hp"], 100);
        assert_eq!(after["enemies"][0]["hp"], if id == "thunder-step" { 97 } else { 100 });
        assert_eq!(count(&events, "SpellThunderHeard"), if id == "thunder-step" { 1 } else { 0 });
        if id == "thunder-step" {
            let sound = events.iter().find(|e| e["event_type"] == "SpellThunderHeard").unwrap();
            assert_eq!(sound["visibility"], "gm_only");
            assert_eq!(sound["payload"]["radius_feet"], 300);
        }
        assert!(events.iter().filter(|e| e["event_type"] == "ActorMoved").all(|e| e["payload"]["spend_movement"] == false));
    }
}

#[test]
fn blocked_door_hits_both_and_thunder_leaves_a_stranded_passenger_at_the_origin() {
    let mut state = initial("wizard", &["dimension-door", "thunder-step"]);
    let (events, after) = resolve(&state, &paired("dimension-door", 3), 1).unwrap();
    assert_eq!(count(&events, "ActorMoved"), 0);
    assert_eq!(count(&events, "ResourceSpent"), 1);
    assert_eq!(count(&events, "DamageApplied"), 2);
    assert_eq!(after["players"][0]["hp"], 96);
    assert_eq!(after["players"][1]["hp"], 96);
    reject(&state, &paired("thunder-step", 3), "INVALID_DESTINATION");
    state["mechanics"]["conditions"]["caster"] = json!([{"id":"blinded"}]);
    reject(&state, &paired("thunder-step", 8), "SPELL_TARGET_REQUIRES_SIGHT");
    state["mechanics"]["conditions"]["caster"] = json!([]);
    for y in 1..=3 {
        for x in 7..=9 {
            if (x,y) != (8,2) {
                state["scene"]["cells"][y * 20 + x]["type"] = json!("wall");
            }
        }
    }
    // Свободная крайняя клетка карты без соседних мест для двух фигур.
    state["scene"]["cells"][47]["type"] = json!("floor");
    state["enemies"].as_array_mut().unwrap().push(json!({"id":"guard","x":7,"y":2,"hp":100,"alive":true}));
    let mut command = paired("thunder-step", 8);
    command["slot_level"] = json!(4);
    let (events, after) = resolve(&state, &command, 1).unwrap();
    assert_eq!(count(&events, "ActorMoved"), 1);
    assert_eq!(after["players"][1]["hp"], 96);
    assert_eq!(after["enemies"][1]["hp"], 100);
}

#[test]
fn passengers_and_darkvision_wait_for_the_owner_without_spending() {
    let run = |state: &Value, mut command: Value, owner: &str| {
        command["server_authoritative"] = json!(true);
        let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(1), "consent"));
        let mut uuid = sequence_uuids("consent");
        let context = Context::from_json(&json!({"serverAuthoritativeCombat":true,"allowedActorIds":[owner],"spellConsentActors":["ally"]}));
        api::resolve_command(&command, state, &mut dice, &context, &mut uuid)
    };
    for id in ["dimension-door", "thunder-step", "darkvision"] {
        let state = initial("wizard", &[id]);
        let command = if id == "darkvision" { spell(id, &["ally"]) } else { paired(id, 8) };
        let pending = run(&state, command, "caster").unwrap();
        let prompt = pending.prompt().unwrap_or_else(|| panic!("Согласие владельца для {id}"));
        assert_eq!(prompt.trigger, "spell-consent");
        assert_eq!(prompt.reactor, "ally");
        assert_eq!(count(&pending.resolved().events, "ResourceSpent"), 0);
        assert_eq!(count(&pending.resolved().events, "ActorMoved"), 0);
        let waiting = replay_events(&state, &pending.resolved().events).unwrap();
        let answer = |action: &str| json!({"command_type":"UseCombatAction","actor_id":"ally","command_id":"response",
            "reaction_window_id":prompt.window_id,"action_id":action});
        assert!(run(&waiting, answer("accept-spell"), "caster").is_err());
        let declined = run(&waiting, answer("decline-reaction"), "ally").unwrap();
        assert_eq!(count(&declined.resolved().events, "ResourceSpent"), 0);
        assert_eq!(count(&declined.resolved().events, "ActorMoved"), 0);
        let agreed = run(&waiting, answer("accept-spell"), "ally").unwrap();
        assert_eq!(count(&agreed.resolved().events, "ResourceSpent"), 1);
        let after = replay_events(&waiting, &agreed.resolved().events).unwrap();
        if id == "darkvision" {
            let has_sight = |s: &Value| s["mechanics"]["conditions"]["ally"].as_array().is_some_and(|list| list.iter().any(|entry| entry["id"] == "darkvision"));
            assert!(has_sight(&advance(&after, 28799)));
            assert!(!has_sight(&advance(&after, 28800)));
        } else {
            assert_eq!(after["mechanics"]["positions"]["ally"]["x"], 8);
        }
    }
}

#[test]
fn door_reaches_a_hidden_cell_across_the_map_without_revealing_hidden_occupants() {
    let mut scene = initial("wizard", &["dimension-door"]);
    let cells: Vec<Value> = (0..500).map(|i| json!({"x":i%100,"y":i/100,"type":if i%100==6 { "wall" } else { "floor" }, "revealed":i%100<6})).collect();
    scene["scene"]["cells"] = json!(cells);
    scene["mechanics"]["conditions"]["caster"] = json!([{"id":"blinded"}]);
    let book = sk_rules::derived::combat_spells(Some(&scene), &scene["players"][0]);
    assert!(book.as_array().unwrap().iter().any(|entry| entry["id"] == "dimension-door" && entry["range"] == 500));
    let (events, after) = resolve(&scene, &paired("dimension-door", 99), 1).unwrap();
    assert_eq!(count(&events, "ActorMoved"), 2);
    assert_eq!(after["mechanics"]["positions"]["caster"]["x"], 99);
    assert_eq!(after["mechanics"]["positions"]["ally"]["x"], 99);
    scene["enemies"][0]["id"] = json!("hidden-traveler");
    scene["enemies"][0]["x"] = json!(99);
    let (events, _) = resolve(&scene, &paired("dimension-door", 99), 1).unwrap();
    assert_eq!(count(&events, "ActorMoved"), 0);
    assert_eq!(count(&events, "DamageApplied"), 2);
    assert!(!serde_json::to_string(&events).unwrap().contains("hidden-traveler"));
}
