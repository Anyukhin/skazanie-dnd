//! Вертикальное перемещение, PHB 2014. Команды проходят обычную валидацию и журнал.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;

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
    let slots: Value = (1..=6)
        .map(|level| {
            (
                format!("spell_slots_{level}"),
                json!({"current": 3, "max": 3}),
            )
        })
        .collect();
    let cells: Vec<Value> = (0..200)
        .map(|i| json!({"x": i % 20, "y": i / 20, "type": "floor", "revealed": true}))
        .collect();
    json!({
        "sessionCode": "PHB-FLIGHT", "ruleset_id": "dnd_5e_2014", "partyMemberIds": ["caster", "ally"],
        "players": [
            {"id": "caster", "x": 2, "y": 2, "characterClass": class, "level": 12, "hp": 100, "maxHp": 100, "armor": 12, "speed": 30, "proficiency": 4,
             "abilities": {"str": 14, "dex": 12, "con": 12, "int": 18, "wis": 18, "cha": 18},
             "inventory": [{"id": "pouch", "catalog_id": "srd_5_2_1:component-pouch", "component_pouch": true, "quantity": 1}],
             "knownSpellIds": spells, "preparedSpellIds": spells},
            {"id": "ally", "x": 2, "y": 3, "characterClass": "fighter", "level": 1, "hp": 100, "maxHp": 100, "armor": 12, "speed": 30, "inventory": []}
        ],
        "enemies": [{"id": "enemy", "x": 3, "y": 2, "hp": 100, "maxHp": 100, "armor": 12, "speed": 30, "alive": true}],
        "scene": {"turn": 1, "cells": cells},
        "mechanics": {"positions":{"caster":{"x":2,"y":2},"ally":{"x":2,"y":3},"enemy":{"x":3,"y":2}},"conditions": {}, "concentration": {}, "resources": {"caster": slots}, "combat": {
            "active": true, "round": 1, "active_index": 0,
            "initiative": [{"actor_id": "caster", "total": 20}, {"actor_id": "enemy", "total": 10}, {"actor_id": "ally", "total": 5}],
            "action_economy": {"caster": turn, "enemy": turn, "ally": turn}
        }}
    })
}

fn resolve(state: &Value, command: &Value, fixed: i64) -> Result<(Vec<Value>, Value), Halt> {
    let context = Context::from_json(
        &json!({"serverAuthoritativeCombat": true, "allowedActorIds": ["caster","enemy","ally"]}),
    );
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(fixed), "field"));
    let mut uuid = sequence_uuids("field");
    let resolved =
        api::resolve_command(command, state, &mut dice, &context, &mut uuid)?.into_resolved();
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
    events
        .iter()
        .filter(|event| event["event_type"] == kind)
        .count()
}

fn cast(id: &str, target: &str) -> Value {
    json!({"command_type":"CastSpell","command_id":format!("cast-{id}"),"actor_id":"caster","spell_id":id,"target_id":target,"target_ids":[target],"server_authoritative":true})
}

fn action(id: &str) -> Value {
    json!({"command_type":"UseCombatAction","command_id":format!("act-{id}"),"actor_id":"caster","action_id":id,"server_authoritative":true})
}

fn stop() -> Value {
    json!({"command_type":"EndConcentration","actor_id":"caster","command_id":"stop","server_authoritative":true})
}

fn raised(reaction: bool) -> Value {
    let mut state = initial("wizard", &["fly", "feather-fall"]);
    state["mechanics"]["combat"]["action_economy"]["caster"]["reaction"] = json!(reaction);
    let (_, mut state) = resolve(&state, &cast("fly", "caster"), 1).unwrap();
    assert_eq!(
        sk_rules::geometry::movement::movement_for_actor(&state, "caster")["current_speed"],
        60
    );
    for n in 1..=4 {
        let mut command = action("ascend");
        command["command_id"] = json!(format!("up-{n}"));
        state = resolve(&state, &command, 1).unwrap().1;
        assert_eq!(
            state["mechanics"]["positions"]["caster"]["altitude_ft"],
            n * 5
        );
    }
    assert_eq!(
        sk_rules::geometry::movement::movement_for_actor(&state, "caster")["movement_remaining"],
        40
    );
    assert!(sk_rules::targets::distance_between_actors(&state, "caster", "enemy").unwrap() >= 20.);
    state
}

#[test]
fn flight_fall_damage_and_prone() {
    let state = raised(false);
    let (events, after) = resolve(&state, &stop(), 3).unwrap();
    assert_eq!(count(&events, "DamageApplied"), 1, "{events:?}");
    assert_eq!(after["players"][0]["hp"], 94);
    assert!(sk_core::game::has_condition(&after, "caster", "prone"));
    assert!(after["mechanics"]["positions"]["caster"]["altitude_ft"].is_null());
}

#[test]
fn levitation_save_and_safe_return() {
    let state = initial("wizard", &["levitate"]);
    let (_, saved) = resolve(&state, &cast("levitate", "enemy"), 20).unwrap();
    assert!(saved["mechanics"]["positions"]["enemy"]["altitude_ft"].is_null());
    for id in ["caster", "enemy"] {
        let (events, up) = resolve(&state, &cast("levitate", id), 1).unwrap();
        assert_eq!(
            up["mechanics"]["positions"][id]["altitude_ft"], 20,
            "{events:?}"
        );
        let (events, down) = resolve(&up, &stop(), 3).unwrap();
        assert_eq!(count(&events, "DamageApplied"), 0);
        assert!(down["mechanics"]["positions"][id]["altitude_ft"].is_null());
    }
}

#[test]
fn feather_fall_spends_one_slot_only_on_acceptance() {
    let state = raised(true);
    let (events, waiting) = resolve(&state, &action("dismiss-flight"), 3).unwrap();
    assert_eq!(count(&events, "DamageApplied"), 0, "{events:?}");
    assert_eq!(
        waiting["mechanics"]["combat"]["reaction_window"]["trigger"],
        "fall"
    );
    for (id, hp, slots) in [("cast:feather-fall", 100, 2), ("decline-reaction", 94, 3)] {
        let mut answer = action(id);
        answer["reaction_window_id"] =
            waiting["mechanics"]["combat"]["reaction_window"]["id"].clone();
        let (events, down) = resolve(&waiting, &answer, 3).unwrap();
        assert_eq!(down["players"][0]["hp"], hp, "{events:?}");
        assert_eq!(
            down["mechanics"]["resources"]["caster"]["spell_slots_1"]["current"],
            slots
        );
        assert!(down["mechanics"]["positions"]["caster"]["altitude_ft"].is_null());
    }
}

#[test]
fn ceiling_and_overweight_reject_before_spending() {
    let mut state = initial("wizard", &["fly", "levitate"]);
    state["scene"]["ceiling_ft"] = json!(5);
    reject(&state, &cast("fly", "caster"), "FLIGHT_NO_CLEARANCE");
    state["scene"]["ceiling_ft"] = json!(15);
    state["enemies"][0]["weight_lb"] = json!(501);
    reject(&state, &cast("levitate", "enemy"), "LEVITATE_WEIGHT");
    let (_, up) = resolve(&state, &cast("levitate", "caster"), 1).unwrap();
    assert_eq!(up["mechanics"]["positions"]["caster"]["altitude_ft"], 10);
    reject(&up, &action("ascend"), "ALTITUDE_LIMIT");
}

#[test]
fn horizontal_flight_preserves_height_and_movement_and_obeys_roofs() {
    let mut state = raised(false);
    let step = json!({"command_type":"MoveActor","actor_id":"caster","command_id":"west","to":{"x":1,"y":2},"server_authoritative":true});
    let (_, moved) = resolve(&state, &step, 1).unwrap();
    assert_eq!(moved["mechanics"]["positions"]["caster"]["altitude_ft"], 20);
    assert_eq!(
        sk_rules::geometry::movement::movement_for_actor(&moved, "caster")["movement_remaining"],
        35
    );
    let mut map = sk_rules::tactical_geometry::scene_tactical_map(&state).unwrap();
    sk_tactical::tactical_map::add_zone(&mut map, &json!({"id":"hall","kind":"interior"})).unwrap();
    sk_tactical::tactical_map::set_cell_json(&mut map, 1, 2, &json!({"zone":"hall"})).unwrap();
    sk_rules::scene_map_sync::write_scene_tactical_map(&mut state, &map).unwrap();
    reject(&state, &step, "FLIGHT_NO_CLEARANCE");
}

#[test]
fn self_levitation_limits_each_turn_and_blocks_horizontal_steps() {
    let base = initial("wizard", &["levitate"]);
    let (_, mut state) = resolve(&base, &cast("levitate", "caster"), 1).unwrap();
    let step = json!({"command_type":"MoveActor","actor_id":"caster","command_id":"west","to":{"x":1,"y":2},"server_authoritative":true});
    reject(&state, &step, "LEVITATE_HORIZONTAL");
    for i in 0..4 {
        let mut command = action("ascend");
        command["command_id"] = json!(format!("up-{i}"));
        state = resolve(&state, &command, 1).unwrap().1;
    }
    reject(&state, &action("descend"), "LEVITATE_LIMIT");
    assert_eq!(state["mechanics"]["positions"]["caster"]["altitude_ft"], 40);
}

#[test]
fn remote_levitation_uses_action_and_keeps_targets_movement() {
    let base = initial("wizard", &["levitate"]);
    let (_, mut state) = resolve(&base, &cast("levitate", "enemy"), 1).unwrap();
    assert!(resolve(&state, &action("lift-higher"), 1).is_err());
    state["mechanics"]["combat"]["action_economy"]["caster"]["action"] = json!(true);
    let (_, lifted) = resolve(&state, &action("lift-higher"), 1).unwrap();
    assert_eq!(lifted["mechanics"]["positions"]["enemy"]["altitude_ft"], 40);
    assert_eq!(
        lifted["mechanics"]["combat"]["action_economy"]["caster"]["action"],
        false
    );
    assert_eq!(
        lifted["mechanics"]["combat"]["action_economy"]["enemy"]["movement_spent"],
        0
    );
}

#[test]
fn consent_and_hidden_targets() {
    let mut state = initial("wizard", &["fly", "levitate"]);
    assert!(resolve(&state, &cast("fly", "enemy"), 1).is_err());
    state["mechanics"]["conditions"]["enemy"] = json!([{"id":"invisible"}]);
    assert!(resolve(&state, &cast("levitate", "enemy"), 1).is_err());
    let run = |state: &Value, command: Value, owner: &str| {
        let context = Context::from_json(
            &json!({"serverAuthoritativeCombat":true,"allowedActorIds":[owner],"spellConsentActors":["ally"]}),
        );
        let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(1), "flight"));
        let mut uuid = sequence_uuids("flight");
        api::resolve_command(&command, state, &mut dice, &context, &mut uuid)
    };
    let pending = run(&state, cast("fly", "ally"), "caster").unwrap();
    let prompt = pending.prompt().unwrap();
    assert_eq!(prompt.reactor, "ally");
    assert_eq!(count(&pending.resolved().events, "ResourceSpent"), 0);
    let waiting = replay_events(&state, &pending.resolved().events).unwrap();
    let answer = json!({"command_type":"UseCombatAction","actor_id":"ally","command_id":"accept","action_id":"accept-spell","reaction_window_id":prompt.window_id});
    assert!(run(&waiting, answer.clone(), "caster").is_err());
    let agreed = run(&waiting, answer, "ally").unwrap();
    let after = replay_events(&waiting, &agreed.resolved().events).unwrap();
    assert!(sk_core::game::has_condition(&after, "ally", "magic-flight"));
    let effect = &after["mechanics"]["conditions"]["ally"][0];
    assert_eq!(
        effect["expires_at_seconds"].as_f64().unwrap()
            - effect["started_at_seconds"].as_f64().unwrap(),
        600.
    );
}
