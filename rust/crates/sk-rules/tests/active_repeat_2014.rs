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
    let context = Context::from_json(
        &json!({"serverAuthoritativeCombat": true, "allowedActorIds": ["caster","enemy","ally"]}),
    );
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(fixed), "field"));
    let mut uuid = sequence_uuids("field");
    let Outcome::Committed(resolved) =
        api::resolve_command(command, state, &mut dice, &context, &mut uuid)?
    else {
        panic!("Неожиданная реакция")
    };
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

fn end(actor: &str) -> Value {
    json!({"command_type":"EndTurn","command_id":format!("end-{actor}"),"actor_id":actor,"server_authoritative":true})
}
fn repeat(id: &str, x: i64, y: i64) -> Value {
    json!({"command_type":"UseCombatAction","command_id":format!("act-{id}"),"actor_id":"caster","action_id":id,"to":{"x":x,"y":y},"combat_point":{"x":x as f64 * 1.524,"z":y as f64 * 1.524},"server_authoritative":true})
}

fn advance(mut state: Value) -> Value {
    for actor in ["caster", "enemy", "ally"] {
        state = resolve(&state, &end(actor), 18).unwrap().1;
    }
    state
}

#[test]
fn dawn_moves_the_linked_area_without_an_extra_cast_or_entry_damage() {
    let mut state = initial("cleric", &["dawn"]);
    state["enemies"][0]["x"] = json!(15);
    state["scene"]["cells"][57]["elevation"] = json!(5);
    reject(
        &state,
        &cast("dawn", 10, 2),
        "SPELL_MATERIAL_COMPONENT_REQUIRED",
    );
    state["players"][0]["inventory"][0] =
        json!({"id":"pendant","catalog_id":"srd_5_2_1:material-dawn-100gp","quantity":1});
    let (_, after) = resolve(&state, &cast("dawn", 10, 2), 1).unwrap();
    let before = &after["mechanics"]["active_effects"][0];
    // Вторая точка остаётся в радиусе цели, но основание уже выше её площадки.
    let (_, raised) = resolve(&after, &repeat("dawn-move", 17, 2), 1).unwrap();
    assert_eq!(
        raised["mechanics"]["active_effects"][0]["area_height_feet"],
        40
    );
    let turn = resolve(&raised, &end("caster"), 1).unwrap().1;
    let (events, _) = resolve(&turn, &end("enemy"), 1).unwrap();
    assert_eq!(count(&events, "DamageApplied"), 0);
    assert_eq!(count(&events, "SpellSavingThrowResolved"), 0);
    let (events, moved) = resolve(&after, &repeat("dawn-move", 16, 2), 1).unwrap();
    assert_eq!(count(&events, "SpellAreaMoved"), 1);
    assert_eq!(count(&events, "DamageApplied"), 0);
    let area = &moved["mechanics"]["active_effects"][0];
    assert_eq!(area["effect_id"], before["effect_id"]);
    assert_eq!(area["expires_at_seconds"], before["expires_at_seconds"]);
    assert_eq!(area["center"]["x"], 16);
    assert_eq!(area["combat_point"]["x"], 16. * 1.524);
    assert_eq!(
        moved["mechanics"]["resources"]["caster"]["spell_slots_5"]["current"],
        2
    );
    assert_eq!(
        moved["mechanics"]["combat"]["action_economy"]["caster"]["bonus_action"],
        false
    );
    assert!(resolve(&moved, &repeat("dawn-move", 15, 2), 1).is_err());
    let next = resolve(&moved, &end("caster"), 1).unwrap().1;
    let (events, _) = resolve(&next, &end("enemy"), 1).unwrap();
    assert_eq!(count(&events, "DamageApplied"), 1);
}

#[test]
fn sunbeam_retargets_next_turn_with_no_slot_and_expires_on_loss_of_concentration() {
    let mut state = initial("wizard", &["sunbeam"]);
    state["enemies"][0]["creature_type"] = json!("ooze");
    let (_, after) = resolve(&state, &cast("sunbeam", 2, 6), 1).unwrap();
    let action = repeat("sunbeam-repeat", 6, 2);
    assert!(resolve(&after, &action, 1).is_err());
    let mut next = advance(after);
    let (events, moved) = resolve(&next, &action, 1).unwrap();
    assert_eq!(count(&events, "DamageApplied"), 1);
    assert_eq!(moved["enemies"][0]["hp"], 94);
    assert_eq!(
        moved["mechanics"]["resources"]["caster"]["spell_slots_6"]["current"],
        2
    );
    assert_eq!(
        moved["mechanics"]["combat"]["action_economy"]["caster"]["action"],
        false
    );
    assert!(sk_core::game::has_condition(&moved, "enemy", "blinded"));
    assert!(!sk_core::game::has_condition(
        &advance(moved),
        "enemy",
        "blinded"
    ));
    next["mechanics"]["concentration"] = json!({});
    assert!(resolve(&next, &action, 1).is_err());
}

#[test]
fn moonbeam_uses_current_center_and_waits_for_the_next_turn() {
    let state = initial("druid", &["moonbeam"]);
    let (_, mut after) = resolve(&state, &cast("moonbeam", 5, 2), 1).unwrap();
    after["mechanics"]["combat"]["action_economy"]["caster"]["action"] = json!(true);
    assert!(resolve(&after, &repeat("moonbeam-move", 3, 2), 1).is_err());
    let next = advance(after);
    reject(
        &next,
        &repeat("moonbeam-move", 18, 2),
        "TARGET_OUT_OF_RANGE",
    );
    let (events, moved) = resolve(&next, &repeat("moonbeam-move", 3, 2), 1).unwrap();
    assert_eq!(count(&events, "DamageApplied"), 0);
    let (events, _) = resolve(&moved, &end("caster"), 1).unwrap();
    assert_eq!(count(&events, "DamageApplied"), 1);
}

#[test]
fn bonus_action_ram_is_not_the_end_of_turn_trigger() {
    let state = initial("wizard", &["flaming-sphere"]);
    let (_, after) = resolve(&state, &cast("flaming-sphere", 7, 2), 1).unwrap();
    reject(
        &after,
        &repeat("flaming-sphere-move", 14, 2),
        "TARGET_OUT_OF_RANGE",
    );
    let (events, moved) = resolve(&after, &repeat("flaming-sphere-move", 3, 2), 1).unwrap();
    assert_eq!(count(&events, "DamageApplied"), 1);
    assert_eq!(moved["enemies"][0]["hp"], 98);
}

#[test]
fn moonbeam_reverts_shapechangers_only_and_releases_when_moved() {
    for changed in [true, false] {
        let mut state = initial("druid", &["moonbeam"]);
        state["enemies"][0]["shapechanger"] = json!(changed);
        state["mechanics"]["shapes"] = json!({"enemy":{"form":{"wild_shape":true},"original":{"hp":90,"maxHp":100,"armor":12,"speed":30}}});
        let (_, after) = resolve(&state, &cast("moonbeam", 3, 2), 1).unwrap();
        let (events, turn) = resolve(&after, &end("caster"), 1).unwrap();
        assert_eq!(count(&events, "ShapeReverted"), usize::from(changed));
        assert_eq!(
            sk_core::game::has_condition(&turn, "enemy", "moonbeam-lock"),
            changed
        );
        let turn = resolve(&turn, &end("enemy"), 18).unwrap().1;
        let turn = resolve(&turn, &end("ally"), 18).unwrap().1;
        let (_, moved) = resolve(&turn, &repeat("moonbeam-move", 12, 2), 1).unwrap();
        assert!(!sk_core::game::has_condition(
            &moved,
            "enemy",
            "moonbeam-lock"
        ));
    }
}

#[test]
fn dust_devil_checks_open_space_and_raises_a_cloud_only_over_loose_terrain() {
    for material in ["sand", "stone"] {
        let mut state = initial("wizard", &["dust-devil"]);
        state["players"][0]["y"] = json!(4);
        state["scene"]["cells"][46]["material"] = json!(material);
        reject(&state, &cast("dust-devil", 3, 2), "INVALID_DESTINATION");
        let (events, after) = resolve(&state, &cast("dust-devil", 8, 2), 1).unwrap();
        assert_eq!(count(&events, "DamageApplied"), 0);
        let (_, moved) = resolve(&after, &repeat("dust-devil-move", 4, 2), 1).unwrap();
        let cloudy = |s: &Value| {
            s["mechanics"]["active_effects"]
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e["obscurement"] == "heavy" && e["radius_feet"] == 10)
        };
        assert_eq!(cloudy(&moved), material == "sand");
        let turn = resolve(&moved, &end("caster"), 1).unwrap().1;
        assert_eq!(cloudy(&turn), material == "sand");
        let (events, turn) = resolve(&turn, &end("enemy"), 1).unwrap();
        assert_eq!(count(&events, "DamageApplied"), 1);
        assert_eq!(turn["enemies"][0]["x"], 1);
        let next = resolve(&turn, &end("ally"), 1).unwrap().1;
        assert!(!cloudy(&next));
    }
}
#[test]
fn moved_area_rechecks_disclosure_and_metric_aim_even_after_a_successful_cast() {
    let state = initial("druid", &["moonbeam"]);
    let (_, after) = resolve(&state, &cast("moonbeam", 5, 2), 1).unwrap();
    let mut next = advance(after);
    let mut bad = repeat("moonbeam-move", 17, 2);
    bad["combat_point"]["x"] = json!(17.0 * 1.524 + 0.01);
    reject(&next, &bad, "TARGET_OUT_OF_RANGE");
    bad["combat_point"]["x"] = json!(4.0 * 1.524);
    reject(&next, &bad, "INVALID_COMBAT_POINT");
    let action = repeat("moonbeam-move", 17, 2);
    next["scene"]["cells"][57]["revealed"] = json!(false);
    reject(&next, &action, "TARGET_NOT_VISIBLE");
    next["scene"]["cells"][57]["revealed"] = json!(true);
    let (events, result) = resolve(&next, &action, 1).unwrap();
    assert_eq!(count(&events, "SpellAreaMoved"), 1);
    assert_eq!(result, replay_events(&next, &events).unwrap());
    assert_eq!(
        result["mechanics"]["resources"]["caster"]["spell_slots_2"]["current"],
        2
    );
}
#[test]
fn storm_sphere_bolt_starts_at_the_sphere_and_uses_the_original_slot() {
    let mut state = initial("wizard", &["storm-sphere"]);
    state["enemies"][0]["x"] = json!(16);
    let mut summon = cast("storm-sphere", 14, 2);
    summon["slot_level"] = json!(5);
    let (_, after) = resolve(&state, &summon, 1).unwrap();
    let action = json!({"command_type":"UseCombatAction","command_id":"bolt","actor_id":"caster","action_id":"storm-sphere-bolt","target_id":"enemy","target_ids":["enemy"],"server_authoritative":true});
    let (events, result) = resolve(&after, &action, 12).unwrap();
    let attack = &events
        .iter()
        .find(|e| e["event_type"] == "AttackResolved")
        .unwrap()["payload"];
    assert_eq!(attack["mode"], "advantage");
    assert_eq!(attack["damage_expression"], "5d6");
    assert_eq!(attack["damage_type"], "lightning");
    assert_eq!(attack["trajectory"][0]["x"], 14);
    assert_eq!(result["enemies"][0]["hp"], 67);
    assert_eq!(
        result["mechanics"]["resources"]["caster"]["spell_slots_5"]["current"],
        2
    );
    assert!(resolve(&result, &action, 12).is_err());
    let mut outside = after.clone();
    outside["enemies"][0]["x"] = json!(8);
    outside["mechanics"]["positions"]["enemy"]["x"] = json!(8);
    let (events, _) = resolve(&outside, &action, 12).unwrap();
    let attack = &events
        .iter()
        .find(|e| e["event_type"] == "AttackResolved")
        .unwrap()["payload"];
    assert_ne!(
        attack["mode"], "advantage",
        "{attack} positions {}",
        outside["mechanics"]["positions"]
    );
    outside["enemies"][0]["x"] = json!(1);
    outside["mechanics"]["positions"]["enemy"]["x"] = json!(1);
    reject(&outside, &action, "TARGET_OUT_OF_RANGE");
}

#[test]
fn storm_noise_changes_only_hearing_perception_in_reach() {
    use sk_rules::preview_checks::{hearing_check, preview_d20_check};
    assert!(hearing_check(
        Some(&json!("perception")),
        "Прислушиваюсь к шагам."
    ));
    assert!(!hearing_check(
        Some(&json!("survival")),
        "Прислушиваюсь к шагам."
    ));
    assert!(!hearing_check(
        Some(&json!("perception")),
        "Осматриваю двор."
    ));
    let state = initial("wizard", &["storm-sphere"]);
    let (_, mut after) = resolve(&state, &cast("storm-sphere", 12, 2), 1).unwrap();
    for (sense, x, penalty) in [
        ("hearing", 2, true),
        ("vision", 2, false),
        ("hearing", 1, false),
    ] {
        after["players"][0]["x"] = json!(x);
        after["mechanics"]["positions"]["caster"]["x"] = json!(x);
        let check = json!({"command_type":"MakeAbilityCheck","command_id":"listen","actor_id":"caster","actorId":"caster","skill":"perception","sense":sense,"difficulty":12});
        let preview = preview_d20_check(&after, &check).unwrap();
        assert_eq!(
            preview["disadvantage"], penalty,
            "{sense} {x} {preview} positions {}",
            after["mechanics"]["positions"]
        );
        let (events, _) = resolve(&after, &check, 10).unwrap();
        let payload = &events
            .iter()
            .find(|e| e["event_type"] == "AbilityCheckResolved")
            .unwrap()["payload"];
        assert_eq!(
            payload["check_disadvantage_condition"] == "storm-sphere",
            penalty
        );
    }
}

#[test]
fn dawn_cylinder_limits_initial_and_end_of_turn_damage() {
    for (height, hit) in [(0, true), (40, true), (45, false)] {
        let mut state = initial("cleric", &["dawn"]);
        state["players"][0]["inventory"][0] =
            json!({"id":"pendant","catalog_id":"srd_5_2_1:material-dawn-100gp","quantity":1});
        state["enemies"][0]["x"] = json!(10);
        state["mechanics"]["positions"]["enemy"] = json!({"x": 10, "y": 2, "altitude_ft":height});
        state["mechanics"]["conditions"]["enemy"] =
            json!([{"id":"magic-flight","source_actor":"ally","effect_id":"flight"}]);
        let (_, after) = resolve(&state, &cast("dawn", 10, 2), 1).unwrap();
        let hp = after["enemies"][0]["hp"].as_i64().unwrap();
        assert_eq!(hp < 100, hit, "cast {height}");
        let turn = resolve(&after, &end("caster"), 1).unwrap().1;
        let next = resolve(&turn, &end("enemy"), 1).unwrap().1;
        assert_eq!(
            next["enemies"][0]["hp"].as_i64().unwrap() < hp,
            hit,
            "end {height}"
        );
    }
}

#[test]
fn moonbeam_checks_altitude_on_turn_start_and_vertical_entry_only_once() {
    let mut state = initial("druid", &["moonbeam"]);
    state["mechanics"]["positions"]["ally"] = json!({"x":2,"y":3,"altitude_ft":45});
    state["mechanics"]["conditions"]["ally"] =
        json!([{"id":"magic-flight","source_actor":"ally","effect_id":"flight"}]);
    let (_, after) = resolve(&state, &cast("moonbeam", 2, 3), 1).unwrap();
    assert_eq!(
        after["mechanics"]["active_effects"][0]["area_height_feet"],
        40
    );
    let enemy = resolve(&after, &end("caster"), 1).unwrap().1;
    let (_, mut turn) = resolve(&enemy, &end("enemy"), 1).unwrap();
    assert_eq!(turn["players"][1]["hp"], 100);
    for (i, action) in ["descend", "ascend", "descend"].iter().enumerate() {
        let cmd = json!({"command_type":"UseCombatAction","command_id":format!("height-{i}"),"actor_id":"ally","action_id":action,"server_authoritative":true});
        let (events, next) = resolve(&turn, &cmd, 1).unwrap();
        assert_eq!(count(&events, "DamageApplied"), usize::from(i == 0));
        turn = next;
    }
}

#[test]
fn cylinder_uses_ground_under_current_center_and_preserves_old_flat_effects() {
    use sk_rules::areas::shape::{area_effect_affects_actor, spell_targets_at};
    use sk_rules::tactical_geometry::actor_point;
    let mut state = initial("druid", &["moonbeam"]);
    state["scene"]["cells"][44]["elevation"] = json!(5);
    let enemy = "enemy";
    for metric in [false, true] {
        let mut command = cast("moonbeam", 4, 2);
        let mut zone = json!({"center":command["to"],"area_shape":"cylinder","radius_feet":10});
        let mut spell =
            json!({"target":"point","kind":"area-save","areaShape":"cylinder","radius":10});
        if metric {
            command["combat_point"] = json!({"x":4.0*1.524,"z":2.0*1.524});
            zone["combat_point"] = command["combat_point"].clone();
        }
        let hit = |s: &Value, effect: &Value| {
            area_effect_affects_actor(s, actor_point(s, enemy), effect, Some(&s["enemies"][0]))
        };
        let targets = |s: &Value, profile: &Value| {
            spell_targets_at(s, &command, profile)
                .iter()
                .any(|a| a["id"] == enemy)
        };
        state["mechanics"]["positions"][enemy] = json!({"x":3,"y":2,"altitude_ft":50});
        assert!(hit(&state, &zone) && targets(&state, &spell));
        zone["area_height_feet"] = json!(40);
        spell["areaHeightFeet"] = json!(40);
        for (height, expected) in [(0, false), (5, true), (45, true), (50, false)] {
            state["mechanics"]["positions"][enemy]["altitude_ft"] = json!(height);
            assert_eq!(hit(&state, &zone), expected);
            assert_eq!(targets(&state, &spell), expected);
        }
        zone["area_shape"] = json!("sphere");
        spell["areaShape"] = json!("sphere");
        assert!(hit(&state, &zone) && targets(&state, &spell));
    }
}
