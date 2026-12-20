//! Поле и перемещение, PHB 2014. Команды проходят обычную валидацию и журнал.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

#[path = "phb_field/terrain.rs"]
mod terrain;
#[path = "phb_field/objects.rs"]
mod objects;

#[path = "phb_field/breakables.rs"]
mod breakables;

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

fn at_actor(id: &str, target: &str) -> Value {
    json!({"command_type": "CastSpell", "command_id": format!("field-{id}"), "actor_id": "caster", "server_authoritative": true, "spell_id": id, "target_id": target, "target_ids": [target]})
}

fn walk(x: i64, y: i64) -> Value {
    json!({"command_type": "MoveActor", "command_id": format!("field-walk-{x}-{y}"), "actor_id": "caster", "server_authoritative": true, "to": {"x": x, "y": y}})
}

fn resolve(state: &Value, command: &Value, fixed: i64) -> Result<(Vec<Value>, Value), Halt> {
    let context = Context::from_json(&json!({"serverAuthoritativeCombat": true, "allowedActorIds": ["caster"]}));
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

#[test]
fn misty_step_requires_sight_and_free_space_and_keeps_movement() {
    let mut state = initial("wizard", &["misty-step"]);
    state["mechanics"]["conditions"]["caster"] = json!([{"id": "blinded"}]);
    reject(&state, &cast("misty-step", 4, 2), "SPELL_TARGET_REQUIRES_SIGHT");
    state["mechanics"]["conditions"]["caster"] = json!([]);
    reject(&state, &cast("misty-step", 3, 2), "INVALID_DESTINATION");
    reject(&state, &cast("misty-step", 9, 2), "TARGET_OUT_OF_RANGE");
    let economy = &mut state["mechanics"]["combat"]["action_economy"]["caster"];
    economy["movement_spent"] = json!(15);
    economy["movement_path"] = json!([{"x": 1, "y": 2}, {"x": 2, "y": 2}]);
    let (events, after) = resolve(&state, &cast("misty-step", 8, 2), 1).unwrap();
    assert_eq!(count(&events, "ActorMoved"), 1);
    assert_eq!(count(&events, "ResourceSpent"), 1);
    assert_eq!(count(&events, "ReactionWindowOpened"), 0);
    assert_eq!(after["mechanics"]["positions"]["caster"], json!({"x": 8, "y": 2}));
    let economy = &after["mechanics"]["combat"]["action_economy"]["caster"];
    assert_eq!(economy["movement_spent"], 15);
    assert_eq!(economy["action"], true);
    assert_eq!(economy["bonus_action"], false);
    assert!(!economy["movement_path"].as_array().unwrap().iter().any(|point| point["x"] == 8));
}

#[test]
fn dimension_door_spends_the_slot_on_collision_but_needs_no_sight() {
    let mut state = initial("wizard", &["dimension-door"]);
    state["mechanics"]["conditions"]["caster"] = json!([{"id": "blinded"}]);
    let (events, after) = resolve(&state, &cast("dimension-door", 3, 2), 1).unwrap();
    assert_eq!(count(&events, "ActorMoved"), 0);
    assert_eq!(count(&events, "ResourceSpent"), 1);
    assert_eq!(after["mechanics"]["resources"]["caster"]["spell_slots_4"]["current"], 2);
    let damage = events.iter().find(|e| e["event_type"] == "DamageApplied").unwrap();
    assert_eq!(damage["payload"]["damage_type"], "force");
    assert_eq!(after["players"][0]["hp"], 96);
    assert_eq!(after["enemies"][0]["hp"], 100);
    state["scene"]["cells"][43]["type"] = json!("wall");
    let (_, after) = resolve(&state, &cast("dimension-door", 9, 2), 1).unwrap();
    assert_eq!(after["mechanics"]["positions"]["caster"]["x"], 9);
    reject(&state, &cast("dimension-door", -1, 0), "INVALID_DESTINATION");
}

#[test]
fn jump_triples_distance_only_and_expires() {
    let mut state = initial("wizard", &["jump"]);
    state["players"][1]["x"] = json!(1);
    let mut leap = walk(2, 6);
    leap["movement_mode"] = json!("long_jump");
    reject(&state, &leap, "JUMP_DISTANCE_EXCEEDED");
    let (events, after) = resolve(&state, &at_actor("jump", "caster"), 1).unwrap();
    assert_eq!(count(&events, "ResourceSpent"), 1);
    let (_, landed) = resolve(&after, &leap, 1).unwrap();
    assert_eq!(landed["mechanics"]["combat"]["action_economy"]["caster"]["movement_spent"], 20);
    leap["to"]["y"] = json!(7);
    reject(&after, &leap, "JUMP_DISTANCE_EXCEEDED");
    let mut used = after.clone();
    used["mechanics"]["combat"]["action_economy"]["caster"]["movement_spent"] = json!(15);
    leap["to"]["y"] = json!(6);
    reject(&used, &leap, "SPEED_EXCEEDED");
    let condition = after["mechanics"]["conditions"]["caster"].as_array().unwrap().iter().find(|c| c["id"] == "jump").unwrap();
    assert_eq!(condition["expires_at_seconds"], 60);
}

#[test]
fn spike_growth_hurts_each_ground_step_and_keeps_old_areas_unchanged() {
    let state = initial("druid", &["spike-growth"]);
    let (events, after) = resolve(&state, &cast("spike-growth", 4, 2), 1).unwrap();
    assert_eq!(count(&events, "DamageApplied"), 0);
    let (events, walked) = resolve(&after, &walk(2, 0), 20).unwrap();
    assert_eq!(count(&events, "DamageApplied"), 2);
    assert_eq!(walked["players"][0]["hp"], 84);
    assert_eq!(walked["mechanics"]["combat"]["action_economy"]["caster"]["movement_spent"], 20);
    let mut old = after.clone();
    old["mechanics"]["active_effects"][0].as_object_mut().unwrap().shift_remove("damage_per_step");
    let (events, _) = resolve(&old, &walk(2, 0), 20).unwrap();
    assert_eq!(count(&events, "DamageApplied"), 0);
}

#[test]
fn grease_makes_a_creature_fall_at_teleport_arrival() {
    let mut state = initial("wizard", &["misty-step"]);
    state["mechanics"]["active_effects"] = json!([{
        "effect_id": "oil", "spell_id": "grease", "source_actor": "enemy", "cells": [{"x": 4, "y": 2}],
        "trigger_on_enter": true, "condition": "prone", "condition_duration": "until-removed",
        "save_ability": "dex", "save_dc": 14, "expires_round": 10
    }]);
    let (events, after) = resolve(&state, &cast("misty-step", 4, 2), 1).unwrap();
    assert_eq!(count(&events, "SpellSavingThrowResolved"), 1);
    assert!(after["mechanics"]["conditions"]["caster"].as_array().unwrap().iter().any(|c| c["id"] == "prone"));
    let (events, after) = resolve(&state, &cast("misty-step", 4, 2), 20).unwrap();
    assert_eq!(count(&events, "SpellSavingThrowResolved"), 1);
    assert_eq!(count(&events, "ConditionAdded"), 0);
    assert_eq!(after["mechanics"]["positions"]["caster"]["x"], 4);
}

#[test]
fn fog_scales_with_slot_blocks_sight_and_ends_on_lost_concentration() {
    let state = initial("wizard", &["fog-cloud", "misty-step"]);
    let mut cloud = cast("fog-cloud", 5, 2);
    cloud["slot_level"] = json!(2);
    let (events, after) = resolve(&state, &cloud, 1).unwrap();
    let area = &after["mechanics"]["active_effects"][0];
    assert_eq!(area["radius_feet"], 40);
    assert_eq!(area["expires_round"], 601);
    assert_eq!(events.iter().find(|e| e["event_type"] == "SpellCast").unwrap()["payload"]["radius_feet"], 40);
    assert_eq!(count(&events, "ConditionAdded"), 0);
    assert_eq!(count(&events, "SpellSavingThrowResolved"), 0);
    let mut next = after.clone();
    next["mechanics"]["combat"]["action_economy"]["caster"] = state["mechanics"]["combat"]["action_economy"]["caster"].clone();
    reject(&next, &cast("misty-step", 4, 2), "SPELL_TARGET_REQUIRES_SIGHT");
    let end = json!({"command_type":"EndConcentration","actor_id":"caster","command_id":"field-end","server_authoritative":true});
    let (_, clear) = resolve(&next, &end, 1).unwrap();
    assert_eq!(clear["mechanics"]["active_effects"], json!([]));
    let (_, moved) = resolve(&clear, &cast("misty-step", 4, 2), 1).unwrap();
    assert_eq!(moved["mechanics"]["positions"]["caster"]["x"], 4);
}

#[test]
fn fog_uses_real_world_time_and_the_old_edition_keeps_the_old_profile() {
    let mut state = initial("wizard", &["fog-cloud", "jump"]);
    state["mechanics"]["combat"]["active"] = json!(false);
    let (_, after) = resolve(&state, &cast("fog-cloud", 4, 2), 1).unwrap();
    let advance = |amount| json!({"command_type": "AdvanceTime", "command_id": format!("seconds-{amount}"), "actor_id": "caster", "amount": amount, "unit": "second"});
    let (_, before_expiry) = resolve(&after, &advance(3599), 1).unwrap();
    assert_eq!(before_expiry["mechanics"]["active_effects"].as_array().unwrap().len(), 1);
    let (events, expired) = resolve(&before_expiry, &advance(1), 1).unwrap();
    assert_eq!(count(&events, "ConcentrationEnded"), 1);
    assert_eq!(expired["mechanics"]["active_effects"], json!([]));
    assert!(expired["mechanics"]["concentration"]["caster"].is_null());
    state["ruleset_id"] = json!("srd_5_2_1");
    reject(&state, &cast("fog-cloud", 4, 2), "MECHANICS_NOT_VERIFIED");
    reject(&state, &at_actor("jump", "caster"), "MECHANICS_NOT_VERIFIED");
}

#[test]
fn fog_cancels_both_sides_of_attack_rolls_and_removes_opportunity_attacks() {
    use sk_rules::checks::saves::{condition_attack_modifiers, AttackConditionOptions};
    use sk_rules::reactions::opportunity_attackers;
    let mut state = initial("wizard", &["fog-cloud"]);
    state["enemies"][0]["attack_profile"] = json!({"kind": "melee", "range_feet": 5, "attack_modifier": 3, "damage_amount": 4});
    state["mechanics"]["combat"]["action_economy"]["enemy"]["reaction"] = json!(true);
    let departing = |state: &Value| opportunity_attackers(state, "caster", Some(&json!({"x": 2, "y": 2})), &[json!({"x": 1, "y": 2})]).unwrap();
    assert_eq!(departing(&state).len(), 1);
    let (_, after) = resolve(&state, &cast("fog-cloud", 4, 2), 1).unwrap();
    assert!(departing(&after).is_empty());
    let attack = condition_attack_modifiers(&after, "caster", "enemy", AttackConditionOptions::default());
    assert!(attack.advantage.iter().any(|entry| entry == "attacker:unseen"));
    assert!(attack.disadvantage.iter().any(|entry| entry == "target:obscured"));
}

#[test]
fn growth_affects_existing_grass_only_and_costs_twenty_feet() {
    let mut state = initial("druid", &["plant-growth"]);
    let command = cast("plant-growth", 4, 2);
    reject(&state, &command, "SPELL_PLANTS_REQUIRED");
    state["scene"]["cells"][22]["material"] = json!("grass");
    let (_, after) = resolve(&state, &command, 1).unwrap();
    let area = &after["mechanics"]["active_effects"][0];
    assert_eq!(area["movement_cost_multiplier"], 4);
    assert_eq!(area["cells"], json!([{"x": 2, "y": 1}]));
    let (_, landed) = resolve(&after, &walk(2, 1), 1).unwrap();
    assert_eq!(landed["mechanics"]["combat"]["action_economy"]["caster"]["movement_spent"], 20);
}

fn water_state() -> Value {
    let mut state = initial("druid", &["water-walk"]);
    state["players"][1]["y"] = json!(1);
    for cell in state["scene"]["cells"].as_array_mut().unwrap() {
        if cell["y"] == 3 || cell["y"] == 4 {
            cell["type"] = json!("water");
        }
    }
    state
}

#[test]
fn water_walk_crosses_known_water_only_and_cannot_end_or_be_interrupted_there() {
    let state = water_state();
    reject(&state, &walk(2, 5), "PATH_BLOCKED");
    let (_, mut after) = resolve(&state, &at_actor("water-walk", "caster"), 1).unwrap();
    reject(&after, &walk(2, 4), "INVALID_DESTINATION");
    let (events, landed) = resolve(&after, &walk(2, 5), 1).unwrap();
    assert_eq!(count(&events, "ActorMoved"), 1);
    assert_eq!(landed["mechanics"]["positions"]["caster"]["y"], 5);
    assert_eq!(landed["mechanics"]["combat"]["action_economy"]["caster"]["movement_spent"], 15);
    after["mechanics"]["active_effects"] = json!([{
        "id": "danger", "effect_id": "danger", "spell_id": "grease", "trigger_on_enter": true,
        "cells": [{"x": 2, "y": 4}], "condition": "prone", "save_dc": 12, "save_ability": "dex"
    }]);
    reject(&after, &walk(2, 5), "WATER_CROSSING_UNSAFE");
    after["mechanics"]["active_effects"] = json!([]);
    after["mechanics"]["combat"]["active"] = json!(false);
    after["mechanics"]["world_time"] = json!({"elapsed_minutes": 59, "second_remainder": 59});
    reject(&after, &walk(2, 5), "WATER_WALK_EXPIRES");
    let mut hidden = water_state();
    hidden["mechanics"]["conditions"] = after["mechanics"]["conditions"].clone();
    for cell in hidden["scene"]["cells"].as_array_mut().unwrap() {
        if cell["y"] == 3 {
            cell["revealed"] = json!(false);
        }
    }
    reject(&hidden, &walk(2, 5), "PATH_BLOCKED");
}

#[test]
fn lethal_reaction_precedes_water_crossing_without_a_return_teleport() {
    let state = water_state();
    let (_, mut after) = resolve(&state, &at_actor("water-walk", "caster"), 1).unwrap();
    after["players"][0]["hp"] = json!(1);
    after["enemies"][0]["attack_profile"] = json!({"kind": "melee", "range_feet": 5, "attack_modifier": 20, "damage_amount": 4});
    after["mechanics"]["combat"]["action_economy"]["enemy"]["reaction"] = json!(true);
    let (events, stopped) = resolve(&after, &walk(2, 5), 20).unwrap();
    assert_eq!(count(&events, "ActorMoved"), 0);
    assert_eq!(stopped["players"][0]["y"], 2);
    assert_eq!(stopped["players"][0]["hp"], 0);
}

#[test]
fn entangle_checks_strength_only_on_cast_and_escape_leaves_the_area() {
    let state = initial("druid", &["entangle"]);
    let (events, mut after) = resolve(&state, &cast("entangle", 3, 2), 1).unwrap();
    assert!(events.iter().any(|event| event["event_type"] == "SpellSavingThrowResolved" && event["payload"]["ability"] == "str"));
    let held = &after["mechanics"]["conditions"]["caster"][0];
    assert_eq!(held["id"], "restrained");
    assert_eq!(held["escape_dc"], 16);
    reject(&after, &walk(2, 1), "SPEED_IS_ZERO");
    after["mechanics"]["combat"]["action_economy"]["caster"]["action"] = json!(true);
    let escape = json!({"command_type": "UseCombatAction", "command_id": "escape", "actor_id": "caster", "action_id": "break-free", "target_id": "caster", "server_authoritative": true});
    let (events, freed) = resolve(&after, &escape, 20).unwrap();
    assert_eq!(count(&events, "AbilityCheckResolved"), 1);
    assert_eq!(count(&events, "ConcentrationEnded"), 0);
    assert!(sk_core::game::conditions(&freed, "caster").is_empty());
    assert_eq!(sk_core::game::conditions(&freed, "ally")[0]["id"], "restrained");
    let (events, _) = resolve(&freed, &walk(2, 1), 1).unwrap();
    assert_eq!(count(&events, "SpellSavingThrowResolved"), 0);
}

#[test]
fn web_waits_for_the_turn_and_releases_only_its_own_hold_on_exit() {
    let state = initial("wizard", &["web", "misty-step"]);
    let (events, mut after) = resolve(&state, &cast("web", 3, 2), 1).unwrap();
    assert_eq!(count(&events, "SpellSavingThrowResolved"), 0);
    let area_id = after["mechanics"]["active_effects"][0]["effect_id"].clone();
    let end = json!({"command_type": "EndTurn", "actor_id": "caster", "command_id": "web-turn", "server_authoritative": true});
    let (_, next) = resolve(&after, &end, 1).unwrap();
    assert!(sk_core::game::conditions(&next, "enemy").iter().any(|entry| entry["id"] == "restrained" && entry["effect_id"] == area_id));
    after["mechanics"]["conditions"]["caster"] = json!([
        {"id": "restrained", "source_actor": "caster", "effect_id": area_id},
        {"id": "restrained", "source_actor": "enemy", "effect_id": "other"}
    ]);
    after["mechanics"]["combat"]["action_economy"]["caster"] = state["mechanics"]["combat"]["action_economy"]["caster"].clone();
    let (_, landed) = resolve(&after, &cast("misty-step", 8, 2), 1).unwrap();
    let held = sk_core::game::conditions(&landed, "caster");
    assert_eq!(held.len(), 1);
    assert_eq!(held[0]["effect_id"], "other");
}

#[test]
fn transparent_wall_blocks_a_route_and_line_of_effect_but_not_visible_teleport() {
    let mut state = initial("wizard", &["wall-of-force", "misty-step", "dispel-magic"]);
    state["players"][1]["x"] = json!(7);
    state["players"][1]["y"] = json!(2);
    reject(&state, &cast("wall-of-force", 6, 3), "WALL_DIRECTION_REQUIRED");
    let (_, mut walled) = resolve(&state, &cast("wall-of-force", 6, 2), 1).unwrap();
    assert_eq!(walled["mechanics"]["active_effects"][0]["barrier"]["side"], "west");
    let cross = walk(6, 2);
    reject(&walled, &cross, "PATH_BLOCKED");
    assert!(sk_rules::tactical_geometry::assert_clear_trajectory(&walled, sk_geometry::Point::new(4.0, 2.0), sk_geometry::Point::new(7.0, 2.0)).is_err());
    walled["mechanics"]["combat"]["action_economy"]["caster"] = state["mechanics"]["combat"]["action_economy"]["caster"].clone();
    let (_, through) = resolve(&walled, &cast("misty-step", 6, 2), 1).unwrap();
    assert_eq!(through["mechanics"]["positions"]["caster"]["x"], 6);
    assert_eq!(through["mechanics"]["active_effects"][0]["spell_id"], "wall-of-force");
    let end = json!({"command_type":"EndConcentration","actor_id":"caster","command_id":"wall-end","server_authoritative":true});
    let (_, clear) = resolve(&walled, &end, 1).unwrap();
    assert!(sk_rules::tactical_geometry::assert_clear_trajectory(&clear, sk_geometry::Point::new(4.0, 2.0), sk_geometry::Point::new(7.0, 2.0)).is_ok());
    assert!(resolve(&clear, &cross, 1).is_ok());
}

#[test]
fn stone_wall_needs_stone_and_closes_vision_without_changing_the_base_map() {
    let mut state = initial("wizard", &["wall-of-stone", "misty-step"]);
    for cell in state["scene"]["cells"].as_array_mut().unwrap() {
        cell["material"] = json!("grass");
    }
    let wall = cast("wall-of-stone", 6, 2);
    reject(&state, &wall, "WALL_PLACEMENT_UNAVAILABLE");
    for cell in state["scene"]["cells"].as_array_mut().unwrap() {
        cell["material"] = json!("stone");
    }
    reject(&state, &cast("wall-of-stone", 4, 2), "WALL_PLACEMENT_UNAVAILABLE");
    let (_, mut walled) = resolve(&state, &wall, 1).unwrap();
    assert_eq!(walled["scene"]["cells"], state["scene"]["cells"]);
    walled["mechanics"]["combat"]["action_economy"]["caster"] = state["mechanics"]["combat"]["action_economy"]["caster"].clone();
    reject(&walled, &cast("misty-step", 6, 2), "TRAJECTORY_BLOCKED");
}

#[test]
fn forced_steps_through_spikes_and_teleport_over_them_are_distinct() {
    let mut state = initial("wizard", &["thunderwave", "misty-step"]);
    state["mechanics"]["active_effects"] = json!([{
        "id": "spikes", "effect_id": "spikes", "spell_id": "spike-growth", "source_actor": "ally", "area_lifecycle_version": 1,
        "cells": [{"x": 4, "y": 2}, {"x": 5, "y": 2}], "trigger_on_enter": true, "damage_per_step": true, "damage": "2d4", "damage_type": "piercing"
    }]);
    let (events, pushed) = resolve(&state, &cast("thunderwave", 4, 2), 1).unwrap();
    assert_eq!(events.iter().filter(|e| e["event_type"] == "DamageApplied" && e["payload"]["spell_id"] == "spike-growth").count(), 2);
    assert_eq!(pushed["mechanics"]["positions"]["enemy"]["x"], 5);
    let (events, _) = resolve(&state, &cast("misty-step", 4, 2), 1).unwrap();
    assert_eq!(count(&events, "DamageApplied"), 0);
    let mut companion = cast("dimension-door", 4, 2);
    companion["target_ids"] = json!(["ally", "enemy"]);
    reject(&initial("wizard", &["dimension-door"]), &companion, "TELEPORT_COMPANION_UNAVAILABLE");
}

#[test]
fn gust_ends_the_cloud_owner_concentration_only_when_the_line_meets_the_fog() {
    let mut state = initial("wizard", &["gust-of-wind"]);
    state["mechanics"]["active_effects"] = json!([{
        "id": "cloud", "effect_id": "cloud", "spell_id": "fog-cloud", "source_actor": "ally",
        "cells": [{"x": 5, "y": 2}], "obscurement": "heavy", "dispersed_by_wind": true
    }]);
    state["mechanics"]["concentration"]["ally"] = json!({"effect_id": "cloud"});
    let (_, miss) = resolve(&state, &cast("gust-of-wind", 2, 4), 1).unwrap();
    assert_eq!(miss["mechanics"]["concentration"]["ally"]["effect_id"], "cloud");
    let (events, hit) = resolve(&state, &cast("gust-of-wind", 4, 2), 1).unwrap();
    assert_eq!(count(&events, "ConcentrationEnded"), 1);
    assert!(hit["mechanics"]["concentration"]["ally"].is_null());
    assert_eq!(hit["mechanics"]["active_effects"][0]["spell_id"], "gust-of-wind");
}

fn door_scene(class: &str, spells: &[&str], status: &str) -> Value {
    use sk_tactical::tactical_map::{self as map, CellPatch, TacticalMapOptions};
    let mut scene = initial(class, spells);
    let mut grid = map::create_tactical_map(&TacticalMapOptions {
        width: 20, height: 10, location_id: "doors",
        fill: Some(CellPatch { passable: Some(true), revealed: Some(true), ..Default::default() }),
        ..Default::default()
    }).unwrap();
    for (id, x, dir) in [("gate", 5, "e"), ("side", 5, "s"), ("far", 12, "e")] {
        map::set_door(&mut grid, &json!({"id":id,"x":x,"y":2,"dir":dir,"state":status,
            "blocksMove":status != "open","blocksSight":status != "open"})).unwrap();
    }
    scene["scene"]["map"] = map::serialize_tactical_map(&grid).unwrap();
    scene["scene"]["cells"] = json!(map::legacy_cells_from_tactical_map(&grid));
    scene
}

fn door_status(state: &Value, id: &str) -> String {
    sk_rules::tactical_geometry::scene_tactical_map(state).unwrap().door(id).unwrap().state.clone()
}

#[test]
fn thaumaturgy_chooses_one_unlocked_leaf_and_requires_a_visible_clear_path() {
    let mut state = door_scene("cleric", &["thaumaturgy"], "closed");
    let mut command = cast("thaumaturgy", 5, 2);
    reject(&state, &command, "SPELL_DOOR_AMBIGUOUS");
    command["door_id"] = json!("far");
    reject(&state, &command, "INVALID_SPELL_DOOR");
    command["door_id"] = json!("gate");
    reject(&state, &cast("thaumaturgy", 12, 2), "TARGET_OUT_OF_RANGE");
    reject(&door_scene("cleric", &["thaumaturgy"], "locked"), &command, "DOOR_LOCKED");
    state["mechanics"]["conditions"]["caster"] = json!([{"id":"blinded"}]);
    reject(&state, &command, "SPELL_TARGET_REQUIRES_SIGHT");
    state["mechanics"]["conditions"]["caster"] = json!([]);
    let (events, after) = resolve(&state, &command, 1).unwrap();
    assert_eq!(count(&events, "DoorStateChanged"), 1);
    assert_eq!(count(&events, "ResourceSpent"), 0);
    assert_eq!(after["mechanics"]["combat"]["action_economy"]["caster"]["action"], false);
    assert_eq!(door_status(&after, "gate"), "open");
    assert_eq!(door_status(&after, "side"), "closed");
    let (_, closed) = resolve(&door_scene("cleric", &["thaumaturgy"], "open"), &command, 1).unwrap();
    assert_eq!(door_status(&closed, "gate"), "closed");
    let mut occupied = door_scene("cleric", &["thaumaturgy"], "open");
    occupied["enemies"][0]["x"] = json!(5);
    occupied["enemies"][0]["footprint"] = json!({"version":1,"size":2});
    reject(&occupied, &command, "DOOR_OCCUPIED");
    state["ruleset_id"] = json!("srd_5_2_1");
    reject(&state, &command, "MECHANICS_NOT_VERIFIED");
}

#[test]
fn knock_never_chooses_a_random_neighbour_and_leaves_the_door_closed() {
    let state = door_scene("wizard", &["knock"], "locked");
    let mut command = cast("knock", 5, 2);
    reject(&state, &command, "SPELL_DOOR_AMBIGUOUS");
    command["door_id"] = json!("far");
    reject(&state, &command, "NO_LOCK_TO_OPEN");
    command["door_id"] = json!("gate");
    reject(&door_scene("wizard", &["knock"], "closed"), &command, "NO_LOCK_TO_OPEN");
    let (events, after) = resolve(&state, &command, 1).unwrap();
    assert_eq!(count(&events, "ResourceSpent"), 1);
    assert_eq!(after["mechanics"]["resources"]["caster"]["spell_slots_2"]["current"], 2);
    assert_eq!(door_status(&after, "gate"), "closed");
    assert_eq!(door_status(&after, "side"), "locked");
}

#[test]
fn mage_hand_requires_a_separate_action_and_expires_after_one_minute() {
    let mut state = door_scene("wizard", &["mage-hand"], "closed");
    let cast = at_actor("mage-hand", "caster");
    let mut action = json!({"command_type":"OperateDoor", "actor_id":"caster", "command_id":"hand",
        "door_id":"gate", "intent":"open", "approach":"mage-hand", "server_authoritative":true});
    reject(&state, &action, "MAGE_HAND_REQUIRED");
    let (_, in_combat) = resolve(&state, &cast, 1).unwrap();
    reject(&in_combat, &action, "ACTION_SPENT");
    let mut turn = in_combat;
    for actor in ["caster", "enemy", "ally"] {
        let end = json!({"command_type":"EndTurn","command_id":format!("end-{actor}"),"actor_id":actor,"server_authoritative":true});
        let context = Context::from_json(&json!({"serverAuthoritativeCombat":true,"allowedActorIds":[actor]}));
        let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(10), "doors"));
        let mut uuid = sequence_uuids("doors");
        let Outcome::Committed(next) = api::resolve_command(&end, &turn, &mut dice, &context, &mut uuid).unwrap() else { panic!("Лишняя реакция") };
        turn = replay_events(&turn, &next.events).unwrap();
    }
    let (events, used) = resolve(&turn, &action, 1).unwrap();
    assert_eq!(door_status(&used, "gate"), "open");
    assert_eq!(used["mechanics"]["combat"]["action_economy"]["caster"]["action"], false);
    assert_eq!(count(&events, "CombatActionUsed"), 1);
    assert_eq!(count(&events, "ResourceSpent"), 0);
    reject(&used, &action, "ACTION_SPENT");
    state["mechanics"]["combat"]["active"] = json!(false);
    let (_, active) = resolve(&state, &cast, 1).unwrap();
    action["door_id"] = json!("far");
    reject(&active, &action, "INVALID_SPELL_DOOR");
    action["door_id"] = json!("gate");
    let (events, opened) = resolve(&active, &action, 1).unwrap();
    assert_eq!(door_status(&opened, "gate"), "open");
    assert_eq!(count(&events, "CombatActionUsed"), 1);
    assert_eq!(count(&events, "SpellCast"), 0);
    assert_eq!(count(&events, "TimeAdvanced"), 1);
    let advance = json!({"command_type":"AdvanceTime","command_id":"expiry","actor_id":"caster","amount":54,"unit":"second"});
    let (_, expired) = resolve(&opened, &advance, 1).unwrap();
    action["intent"] = json!("close");
    reject(&expired, &action, "MAGE_HAND_REQUIRED");
}

#[test]
fn guardian_of_faith_requires_space_and_expires_on_the_world_clock() {
    let mut state = initial("cleric", &["guardian-of-faith"]);
    reject(&state, &cast("guardian-of-faith", 3, 2), "INVALID_DESTINATION");
    let (_, mut active) = resolve(&state, &cast("guardian-of-faith", 5, 2), 1).unwrap();
    assert_eq!(active["mechanics"]["active_effects"][0]["expires_at_seconds"], 28800);
    active["mechanics"]["combat"]["active"] = json!(false);
    let advance = |amount| json!({"command_type":"AdvanceTime","command_id":"clock","actor_id":"caster","amount":amount,"unit":"second"});
    let (_, last) = resolve(&active, &advance(28799), 1).unwrap();
    assert_eq!(last["mechanics"]["active_effects"].as_array().unwrap().len(), 1);
    let (events, expired) = resolve(&last, &advance(1), 1).unwrap();
    assert_eq!(count(&events, "SpellAreaRemoved"), 1);
    assert_eq!(expired["mechanics"]["active_effects"], json!([]));
    state["mechanics"]["conditions"]["caster"] = json!([{"id":"blinded"}]);
    reject(&state, &cast("guardian-of-faith", 5, 2), "SPELL_TARGET_REQUIRES_SIGHT");
}
