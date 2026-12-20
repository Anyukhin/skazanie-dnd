//! Поле и перемещение, PHB 2014. Команды проходят обычную валидацию и журнал.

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
        "sessionCode": "PHB-FIELD", "ruleset_id": "dnd_5e_2014", "partyMemberIds": ["caster", "ally"],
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
    let context = Context::from_json(&json!({"serverAuthoritativeCombat": true, "allowedActorIds": ["caster","enemy","ally"]}));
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

fn end(actor: &str) -> Value {
    json!({"command_type":"EndTurn","command_id":format!("end-{actor}"),"actor_id":actor,"server_authoritative":true})
}

#[test]
fn maelstrom_turn_start_pulls_toward_the_cell_even_when_the_caster_is_behind() {
    let mut state = initial("druid", &["maelstrom"]);
    state["enemies"][0]["x"] = json!(7);
    let (events, after) = resolve(&state, &cast("maelstrom", 10, 2), 1).unwrap();
    assert_eq!(count(&events, "DamageApplied"), 0);
    let area = &after["mechanics"]["active_effects"][0];
    assert_eq!(area["difficult_terrain"], true);
    assert_eq!(area["trigger_on_enter"], false);
    assert_eq!(area["trigger_on_turn_start"], true);
    assert_eq!(area["expires_at_seconds"].as_f64().unwrap() - sk_rules::world_clock::world_time_seconds(&state), 60.);
    assert_eq!(after["mechanics"]["concentration"]["caster"]["effect_id"], area["effect_id"]);
    let (events, fail) = resolve(&after, &end("caster"), 1).unwrap();
    assert_eq!(count(&events, "DamageApplied"), 1);
    assert_eq!(fail["enemies"][0]["hp"], 94);
    assert_eq!(fail["enemies"][0]["x"], 9);
    let (_, saved) = resolve(&after, &end("caster"), 20).unwrap();
    assert_eq!(saved["enemies"][0]["x"], 7);
    assert_eq!(saved["enemies"][0]["hp"], 100);
    let mut near = state.clone();
    near["enemies"][0]["x"] = json!(9);
    let (_, active) = resolve(&near, &cast("maelstrom", 10, 2), 1).unwrap();
    let (_, center) = resolve(&active, &end("caster"), 1).unwrap();
    assert_eq!(center["enemies"][0]["x"], 10);
    near["players"][1]["x"] = json!(10);
    near["players"][1]["y"] = json!(2);
    let (_, active) = resolve(&near, &cast("maelstrom", 10, 2), 1).unwrap();
    let (_, blocked) = resolve(&active, &end("caster"), 1).unwrap();
    assert_eq!(blocked["enemies"][0]["x"], 9);
}



fn action(actor: &str, id: &str, target: &str) -> Value {
    json!({"command_type":"UseCombatAction","command_id":format!("act-{actor}-{id}"),"actor_id":actor,
        "action_id":id,"target_id":target,"target_ids":[target],"server_authoritative":true})
}

#[test]
fn caustic_brew_washes_one_target_without_breaking_concentration() {
    let mut state = initial("wizard", &["tasha-s-caustic-brew"]);
    state["players"][1]["x"] = json!(4);
    state["players"][1]["y"] = json!(2);
    let mut brew = cast("tasha-s-caustic-brew", 8, 2);
    brew["slot_level"] = json!(3);
    let (events, after) = resolve(&state, &brew, 1).unwrap();
    assert_eq!(count(&events, "DamageApplied"), 0);
    let acid = &after["mechanics"]["conditions"]["ally"][0];
    assert_eq!(acid["id"], "acid-covered", "{acid}");
    assert_eq!(acid["recurring_damage"], "6d4");
    assert_eq!(acid["expires_at_seconds"], 60);
    let (_, turn) = resolve(&after, &end("caster"), 1).unwrap();
    assert_eq!(turn["enemies"][0]["hp"], 94);
    let (_, active) = resolve(&turn, &end("enemy"), 1).unwrap();
    assert_eq!(active["players"][1]["hp"], 94);
    let offered = |s: &Value, id: &str| sk_rules::derived::combat_actions(Some(s), &s["players"][1]).as_array().unwrap().iter().any(|a| a["id"] == id);
    assert!(offered(&active, "clean-acid-self"));
    assert!(offered(&active, "clean-acid-other"));
    let (_, washed) = resolve(&active, &action("ally", "clean-acid-other", "enemy"), 1).unwrap();
    assert!(!sk_core::game::has_condition(&washed,"enemy","acid-covered"));
    assert!(sk_core::game::has_condition(&washed,"ally","acid-covered"));
    assert!(washed["mechanics"]["concentration"]["caster"].is_object());
    assert_eq!(washed["mechanics"]["combat"]["action_economy"]["ally"]["action"],false);
    assert!(!offered(&washed, "clean-acid-other"));
    let (_, own) = resolve(&active, &action("ally", "clean-acid-self", "ally"), 1).unwrap();
    assert!(!sk_core::game::has_condition(&own,"ally","acid-covered"));
    assert!(sk_core::game::has_condition(&own,"enemy","acid-covered"));
    let mut private = active.clone();
    private["enemies"][0]["visibility"] = json!("gm_only");
    assert!(!offered(&private, "clean-acid-other"));
    reject(&private, &action("ally", "clean-acid-other", "enemy"),"INVALID_COMBAT_ACTION_TARGET");
    let (_, resisted) = resolve(&state, &brew, 20).unwrap();
    assert!(!offered(&resisted, "clean-acid-self"));
    assert!(!offered(&resisted, "clean-acid-other"));
}
#[test]
fn vine_can_wait_for_a_later_bonus_action_and_change_targets() {
    let mut state = initial("druid", &["grasping-vine"]);
    state["players"][1]["y"] = json!(2);
    state["players"][1]["x"] = json!(9);
    let plant = cast("grasping-vine", 8, 2);
    let mut missing = plant.clone();
    missing.as_object_mut().unwrap().remove("to");
    reject(&state, &missing, "INVALID_DESTINATION");
    reject(&state, &cast("grasping-vine", 3, 2), "INVALID_DESTINATION");
    let (events, after) = resolve(&state, &plant, 1).unwrap();
    assert_eq!(count(&events, "SpellSavingThrowResolved"), 0);
    assert_eq!(after["mechanics"]["combat"]["action_economy"]["caster"]["bonus_action"], false);
    let again = action("caster", "grasping-vine-pull", "enemy");
    assert!(resolve(&after, &again, 1).is_err());
    let mut next = after;
    for id in ["caster","enemy","ally"] {
        next = resolve(&next, &end(id), 1).unwrap().1;
    }
    let (events, pulled) = resolve(&next, &again, 1).unwrap();
    assert_eq!(count(&events, "SpellSavingThrowResolved"), 1);
    assert_eq!(pulled["enemies"][0]["x"], 7);
    assert_eq!(pulled["mechanics"]["resources"]["caster"]["spell_slots_4"]["current"],2);
    assert_eq!(pulled["mechanics"]["combat"]["action_economy"]["caster"]["bonus_action"], false);
    let (_, saved) = resolve(&next, &again, 20).unwrap();
    assert_eq!(saved["enemies"][0]["x"], 3);
    let mut first = plant.clone();
    first["target_ids"] = json!(["enemy"]);
    let (_, immediately) = resolve(&state, &first, 1).unwrap();
    assert_eq!(immediately["enemies"][0]["x"], 7);
    first["target_ids"] = json!(["ally"]);
    let (events, _) = resolve(&state, &first, 1).unwrap();
    assert_eq!(count(&events, "SpellSavingThrowResolved"), 1);
    let mut expired = next.clone();
    expired["mechanics"]["concentration"] = json!({});
    assert!(resolve(&expired, &again, 1).is_err());
}
#[test]
fn guardian_occupies_four_squares_and_triggers_on_the_first_step_each_turn() {
    let mut state = initial("cleric", &["guardian-of-faith"]);
    state["enemies"][0]["x"] = json!(9);
    let plant = cast("guardian-of-faith", 5, 2);
    let mut blocked = state.clone();
    blocked["players"][1]["x"] = json!(6);
    reject(&blocked, &plant, "INVALID_DESTINATION");
    let (events, after) = resolve(&state, &plant, 1).unwrap();
    assert_eq!(count(&events, "DamageApplied"),0);
    let area = &after["mechanics"]["active_effects"][0];
    assert_eq!(area["guardian_cells"].as_array().unwrap().len(),4);
    assert_eq!(area["expires_at_seconds"],28800);
    assert!(after["mechanics"]["concentration"]["caster"].is_null());
    let step = |x| json!({"command_type":"MoveActor","command_id":format!("step-{x}"),"actor_id":"enemy","to":{"x":x,"y":2},"server_authoritative":true});
    let (_, turn) = resolve(&after,&end("caster"),1).unwrap();
    let (_, saved) = resolve(&turn,&step(8),20).unwrap();
    assert_eq!(saved["enemies"][0]["hp"],90);
    let (_, entered) = resolve(&turn,&step(8),1).unwrap();
    assert_eq!(entered["enemies"][0]["hp"],80);
    let (_, mut next) = resolve(&entered,&step(7),1).unwrap();
    assert_eq!(next["enemies"][0]["hp"],80);
    assert!(resolve(&next,&step(6),1).is_err());
    for x in [8,7] {
        for id in ["enemy","ally","caster"] {
            next = resolve(&next,&end(id),1).unwrap().1;
        }
        next = resolve(&next,&step(x),1).unwrap().1;
    }
    assert_eq!(next["enemies"][0]["hp"],40);
    assert_eq!(next["mechanics"]["active_effects"],json!([]));
    let (_, free) = resolve(&next,&step(6),1).unwrap();
    assert_eq!(free["enemies"][0]["x"],6);
}
