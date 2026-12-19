//! Публичные границы правил PHB 2014: броски, проекция действия, события и replay.
//! Команды двух владельцев проверяет test/phb-support-spells-api.test.mjs.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::checks::saves::{condition_attack_modifiers, roll_saving_throw_check, AttackConditionOptions};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::damage::{damage_payload, without_immune_conditions};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct Low;

impl Rng for Low {
    fn randint(&mut self, minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        Ok(minimum)
    }
}

fn scene() -> Value {
    let actor = |id: &str, x: i64| json!({
        "id": id, "character": id, "characterClass": "paladin", "level": 12,
        "hp": 8, "maxHp": 40, "armor": 12, "speed": 30, "proficiency": 4,
        "abilities": { "str": 16, "dex": 12, "con": 14, "int": 10, "wis": 12, "cha": 16 },
        "knownSpellIds": ["aura-of-vitality", "heroism"], "preparedSpellIds": ["aura-of-vitality", "heroism"],
        "inventory": [], "x": x, "y": 1,
    });
    let cells: Vec<_> = (0..36).map(|i| json!({"x": i % 12, "y": i / 12, "type": "floor", "revealed": true})).collect();
    json!({
        "sessionCode": "PALADIN", "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0",
        "partyMemberIds": ["hero", "ally"], "activePlayerId": "hero",
        "players": [actor("hero", 1), actor("ally", 4)],
        "enemies": [{"id": "foe", "creature_type": "undead", "hp": 40, "maxHp": 40, "alive": true, "x": 5, "y": 1}],
        "scene": {"turn": 1, "cells": cells},
        "mechanics": { "resources": { "hero": { "spell_slots_1": {"current": 3, "max": 4}, "spell_slots_3": {"current": 1, "max": 3} } } },
        "engine_mode": "enforce",
    })
}

fn resolve(state: &Value, mut command: Value) -> Result<Vec<Value>, String> {
    command["actor_id"] = json!("hero");
    command["server_authoritative"] = json!(true);
    let mut dice = ServiceDice::new(DiceService::deterministic(Low, "support"));
    let mut uuid = sequence_uuids("support");
    let context = Context::from_json(&json!({"allowedActorIds": ["hero"], "serverAuthoritativeCombat": true}));
    match api::resolve_command(&command, state, &mut dice, &context, &mut uuid) {
        Ok(Outcome::Committed(result)) => Ok(result.events),
        Ok(Outcome::Pending { .. }) => panic!("ожидание решения при обычном лечении"),
        Err(error) => Err(error.code().unwrap_or_default().into()),
    }
}

#[test]
fn vitality_obeys_cover_distance_visibility_and_concentration() {
    let initial = scene();
    let cast = json!({"command_type": "CastSpell", "command_id": "open", "spell_id": "aura-of-vitality", "target_id":"hero"});
    let events = resolve(&initial, cast).unwrap();
    let mut state = replay_events(&initial, &events).unwrap();
    let heal = json!({"command_type": "UseCombatAction", "action_id": "aura-of-vitality-heal", "command_id": "pulse", "target_id":"ally"});
    state["mechanics"]["positions"]["ally"]["x"] = json!(8);
    assert_eq!(resolve(&state, heal.clone()).unwrap_err(), "TARGET_OUT_OF_RANGE");
    state["mechanics"]["positions"]["ally"]["x"] = json!(4);
    state["scene"]["cells"][16]["revealed"] = json!(false);
    // Для дальней цели общая проверка траектории уже отсеивает закрытую клетку.
    assert_eq!(resolve(&state, heal.clone()).unwrap_err(), "TRAJECTORY_BLOCKED");
    state["scene"]["cells"][16]["revealed"] = json!(true);
    state["mechanics"]["positions"]["ally"]["x"] = json!(2);
    state["scene"]["cells"][14]["revealed"] = json!(false);
    assert_eq!(resolve(&state, heal.clone()).unwrap_err(), "TARGET_NOT_VISIBLE");
    state["scene"]["cells"][14]["revealed"] = json!(true);
    state["mechanics"]["positions"]["ally"]["x"] = json!(4);
    state["scene"]["cells"][15]["type"] = json!("wall");
    assert_eq!(resolve(&state, heal.clone()).unwrap_err(), "TRAJECTORY_BLOCKED");
    state["scene"]["cells"][15]["type"] = json!("floor");
    state["mechanics"]["conditions"]["ally"] = json!([{"id":"healing-blocked"}]);
    assert_eq!(resolve(&state, heal.clone()).unwrap_err(), "HEALING_BLOCKED");
    state["mechanics"]["conditions"]["ally"] = json!([]);
    let healed = replay_events(&state, &resolve(&state, heal.clone()).unwrap()).unwrap();
    assert_eq!(healed["players"][1]["hp"], 10);
    let replace = json!({"command_type":"CastSpell", "command_id":"replace", "spell_id":"heroism", "target_id":"hero"});
    let replaced = replay_events(&healed, &resolve(&healed, replace).unwrap()).unwrap();
    assert_eq!(resolve(&replaced, heal).unwrap_err(), "COMBAT_ACTION_NOT_AVAILABLE");
}

#[test]
fn protection_uses_the_source_creature_type_for_hits_and_conditions() {
    let mut state = scene();
    state["mechanics"]["conditions"]["ally"] = json!([{"id":"protection-from-evil-and-good","source_actor":"hero","effect_id":"ward"}]);
    let command = json!({"command_type":"CastSpell","actor_id":"foe", "command_id":"charm"});
    let condition = |name| json!({"event_type":"ConditionAdded","actor_id":"foe","target_ids":["ally"],"payload":{"condition":name,"source_actor":"foe"}});
    for kind in ["aberration", "celestial", "elemental", "fey", "fiend", "undead", "humanoid", "beast"] {
        state["enemies"][0]["creature_type"] = json!(kind);
        let protected = !matches!(kind, "humanoid" | "beast");
        for weapon_attack in [false, true] {
            let mods = condition_attack_modifiers(&state, "foe", "ally", AttackConditionOptions { weapon_attack, ..Default::default() });
            assert_eq!(!mods.disadvantage.is_empty(), protected, "{kind}");
        }
        for name in ["frightened", "charmed", "poisoned"] {
            let events = without_immune_conditions(&state, &command, &[condition(name)]);
            assert_eq!(events[0]["event_type"] == "ConditionImmunityResolved", protected && name != "poisoned", "{kind} {name}");
        }
    }
}

#[test]
fn moving_purity_aura_never_protects_the_opposite_side_or_through_a_wall() {
    let mut state = scene();
    state["mechanics"]["conditions"]["hero"] = json!([{"id":"aura-of-purity-source","source_actor":"hero","effect_id":"purity"}]);
    state["mechanics"]["concentration"]["hero"] = json!({"effect_id":"purity"});
    let hit = |state: &Value, target: &str| damage_payload(state, target, Some(&json!(7)), Some(&json!("poison")), None, None).unwrap()["applied_amount"].clone();
    assert_eq!(hit(&state, "ally"), 3);
    assert_eq!(hit(&state, "foe"), 7);
    for condition in ["blinded", "charmed", "deafened", "frightened", "paralyzed", "poisoned", "stunned", "prone"] {
        let options = json!({"ability":"con", "difficulty":15, "purpose":"monster_action_save:touch:con", "avoid_or_end_condition":condition});
        let mut dice = ServiceDice::new(DiceService::deterministic(Low, "purity"));
        let save = roll_saving_throw_check(&state, &mut dice, "ally", &options).unwrap();
        assert_eq!(save["mode"] == "advantage", condition != "prone", "{condition}");
    }
    state["scene"]["cells"][15]["type"] = json!("wall");
    assert_eq!(hit(&state, "ally"), 7);
}

#[test]
fn death_ward_survives_absorption_then_yields_to_relentless_endurance() {
    let mut state = scene();
    state["mechanics"]["temporary_hp"]["ally"] = json!(4);
    state["mechanics"]["conditions"]["ally"] = json!([{"id":"death-ward"}]);
    state["players"][1]["speciesBenefits"] = json!({"mechanics":{"relentless_endurance":true}});
    let damage = |state: &Value, amount| damage_payload(state, "ally", Some(&json!(amount)), Some(&json!("cold")), None, None).unwrap();
    let small = damage(&state, 11);
    assert_eq!(small["hp_after"], 1);
    assert!(small.get("death_ward_triggered").is_none());
    let fatal = damage(&state, 12);
    assert_eq!(fatal["death_ward_triggered"], true);
    assert!(fatal.get("relentless_endurance_triggered").is_none());
    let event = json!({"event_type":"DamageApplied","actor_id":"foe","target_ids":["ally"],"payload":fatal});
    let after = replay_events(&state, &[event]).unwrap();
    assert_eq!(damage(&after, 3)["relentless_endurance_triggered"], true);
}

#[test]
fn newly_playable_support_spells_remain_blocked_in_other_editions() {
    for id in ["protection-from-evil-and-good", "aura-of-vitality", "remove-curse", "stoneskin", "circle-of-power", "globe-of-invulnerability", "gentle-repose"] {
        let card = |edition: &str| sk_combat_content::combat_spells::canonical_combat_spell_for(Some(&json!(id)), Some(&json!(edition))).unwrap();
        assert_eq!(card("srd_5_2_1")["mechanicsSupport"], "heuristic");
        let expected = if matches!(id, "aura-of-vitality" | "stoneskin") { "verified" } else { "partial" };
        assert_eq!(card("dnd_5e_2014")["mechanicsSupport"], expected, "{id}");
    }
}

#[test]
fn ending_one_protection_preserves_another_casters_concentration() {
    let mut state = scene();
    let ward = |caster: &str, effect: &str| json!({
        "event_type": "ConditionAdded", "actor_id": caster, "target_ids": ["ally"],
        "payload": {
            "condition": "protection-from-evil-and-good", "duration": "concentration",
            "source_actor": caster, "effect_id": effect, "ward_version": 1,
        }
    });
    state["mechanics"]["concentration"] = json!({"hero": {"effect_id":"first"}, "ally":{"effect_id":"second"}});
    let both = replay_events(&state, &[ward("hero", "first"), ward("ally", "second")]).unwrap();
    let end = json!({"event_type":"ConcentrationEnded", "actor_id":"ally", "target_ids":["ally"], "payload":{"effect_id":"second"}});
    let after = replay_events(&both, &[end]).unwrap();
    let left = sk_core::game::conditions(&after, "ally");
    assert_eq!(left.len(), 1);
    assert_eq!(left[0]["effect_id"], "first");
    assert_eq!(after["mechanics"]["concentration"]["hero"]["effect_id"], "first");
}

#[test]
fn stoneskin_only_halves_physical_damage_from_nonmagical_attacks() {
    let mut state = scene();
    state["mechanics"]["conditions"]["ally"] = json!([{"id":"stoneskin"}]);
    let mundane = json!({"kind":"weapon","magical":false});
    let magic = json!({"kind":"weapon","magical":true});
    for kind in ["slashing", "piercing", "bludgeoning", "fire", "force"] {
        let amount = |source: Option<&Value>| damage_payload(&state, "ally", Some(&json!(7)), Some(&json!(kind)), None, source).unwrap()["applied_amount"].clone();
        assert_eq!(amount(Some(&mundane)), if matches!(kind, "fire" | "force") { 7 } else { 3 });
        assert_eq!(amount(Some(&magic)), 7);
        assert_eq!(amount(None), 7);
    }
    state["ruleset_id"] = json!("srd_5_2_1");
    assert_eq!(damage_payload(&state, "ally", Some(&json!(7)), Some(&json!("slashing")), None, Some(&mundane)).unwrap()["applied_amount"], 7);
}

#[test]
fn circle_distinguishes_spells_from_breath_traps_and_concentration() {
    use sk_rules::checks::saves::{roll_saving_throw_d20, saved_damage_amount};
    let mut state = scene();
    state["mechanics"]["conditions"]["hero"] = json!([{"id":"circle-of-power","source_actor":"hero","effect_id":"circle"}]);
    state["mechanics"]["concentration"]["hero"] = json!({"effect_id":"circle"});
    let mode = |state: &Value, purpose: &str| {
        let mut dice = ServiceDice::new(DiceService::deterministic(Low, "circle"));
        roll_saving_throw_d20(state, &mut dice, "ally", &json!({"ability":"dex","purpose":purpose})).unwrap()["mode"].clone()
    };
    for purpose in ["spell_save:fireball:dex", "spell_area_enter:moonbeam:con", "spell_repeat_save:hold-person:wis"] {
        assert_eq!(mode(&state, purpose), "advantage");
    }
    for purpose in ["monster_action_save:breath:dex", "trap:dex", "concentration:fireball:turn-start", "spell_area_enter:unknown:con"] {
        assert_eq!(mode(&state, purpose), "normal");
    }
    assert_eq!(saved_damage_amount(&state, "ally", Some(&json!("dex")), true, true, Some(&json!(13))), 6);
    state["players"][1]["x"] = json!(8);
    assert_eq!(mode(&state, "spell_save:fireball:dex"), "normal");
    state["players"][1]["x"] = json!(3);
    state["mechanics"]["concentration"]["hero"] = json!({"effect_id":"another"});
    assert_eq!(mode(&state, "spell_save:fireball:dex"), "normal");
}

#[test]
fn stationary_globe_uses_cast_position_for_lingering_areas_and_stops_at_expiry() {
    use sk_rules::areas::shape::{position_in_effect, spell_targets_at};
    use sk_rules::tactical_geometry::actor_point;
    let mut state = scene();
    state["mechanics"]["concentration"]["hero"] = json!({"effect_id":"dome"});
    state["mechanics"]["active_effects"] = json!([{
        "spell_id":"globe-of-invulnerability","slot_level":6,"id":"dome","effect_id":"dome",
        "source_actor":"hero","center":{"x":1,"y":1},"area_shape":"sphere","radius_feet":10
    }]);
    let area = json!({"target":"point","kind":"area-save","radius":20,"areaShape":"sphere","level":3,"id":"fireball"});
    let command = json!({"actor_id":"ally","slot_level":6,"to":{"x":3,"y":1}});
    let hits = |state: &Value, spell: &Value| spell_targets_at(state, &command, spell).iter().any(|entry| entry["id"] == "hero");
    assert!(!hits(&state, &area));
    let mut sixth = area.clone();
    sixth["level"] = json!(6);
    assert!(hits(&state, &sixth));
    let cloud = json!({"spell_id":"cloudkill","source_actor":"ally","center":{"x":1,"y":1},"radius_feet":20,"excluded_globe_ids":["dome"]});
    let inside_cloud = |state: &Value| position_in_effect(state, actor_point(state, "hero"), &cloud, None);
    assert!(!inside_cloud(&state));
    state["players"][1]["x"] = json!(2);
    assert!(hits(&state, &area));
    assert!(!inside_cloud(&state));
    state["mechanics"]["concentration"]["hero"] = Value::Null;
    assert!(inside_cloud(&state));
}

#[test]
fn revival_window_measures_seconds_across_round_and_minute_boundaries() {
    let cast = json!({"id":"revivify","reviveWindowRounds":10,"reviveWindowMinutes":1});
    let advance = |seconds| json!({"event_type":"TimeAdvanced","event_schema_version":2,"payload":{"clock_version":2,"elapsed_seconds":seconds}});
    for combat in [false, true] {
        let mut state = scene();
        state["mechanics"]["combat"] = json!({"active":combat,"round":7,"initiative":[{"actor_id":"hero"},{"actor_id":"ally"}],"active_index":0});
        state["players"][1]["hp"] = json!(0);
        let death = sk_rules::core::hero_died_event_from(
            &json!({"actor_id":"foe","ruleset_id":"dnd_5e_2014"}), Some(json!({"reason":"massive-damage"})), Some(&json!(["ally"])),
        );
        let dead = replay_events(&state, &[advance(57), death.clone()]).unwrap();
        for elapsed in [59, 60, 61] {
            let aged = replay_events(&dead, &[advance(elapsed)]).unwrap();
            assert_eq!(sk_rules::death::assert_revivable_hero(&aged, "ally", &cast).is_ok(), elapsed <= 60, "бой={combat}, секунд={elapsed}");
        }
        let mut legacy = death;
        legacy["payload"].as_object_mut().unwrap().remove("death_clock_version");
        let old = replay_events(&state, &[advance(57), legacy, advance(61)]).unwrap();
        let marker = sk_core::game::conditions(&old, "ally").iter().find(|entry| entry["id"] == "dead").unwrap();
        assert!(marker.get("died_world_seconds").is_none());
        assert!(sk_rules::death::assert_revivable_hero(&old, "ally", &cast).is_ok());
    }
}

#[test]
fn repose_recast_credits_the_union_and_early_removal_preserves_spent_time() {
    let advance = |seconds| json!({"event_type":"TimeAdvanced","event_schema_version":2,"payload":{"clock_version":2,"elapsed_seconds":seconds}});
    let protect = |id: &str, start: i64| json!({
        "event_type":"ConditionAdded","actor_id":"hero","target_ids":["ally"], "payload":{
            "condition":"gentle-repose", "effect_id":id, "spell_id":"gentle-repose",
            "timing_version":2, "repose_version":1, "started_at_seconds":start, "expires_at_seconds":start+864_000
        }
    });
    let mut state = scene();
    state["players"][1]["hp"] = json!(0);
    let death = json!({"event_type":"HeroDied","target_ids":["ally"],"event_schema_version":2,"payload":{"death_clock_version":1}});
    let repeated = replay_events(&state, &[death, advance(55), protect("first",55), advance(600), protect("second",655)]).unwrap();
    let cast = json!({"id":"revivify"});
    let check = |state: &Value, delay| sk_rules::death::assert_revivable_hero(&replay_events(state, &[advance(delay)]).unwrap(), "ally", &cast).is_ok();
    assert!(check(&repeated, 864_005));
    assert!(!check(&repeated, 864_006));
    let end = json!({"event_type":"ConditionRemoved","target_ids":["ally"],"payload":{"condition":"gentle-repose","effect_id":"second"}});
    let interrupted = replay_events(&repeated, &[advance(15), end]).unwrap();
    assert!(check(&interrupted, 5));
    assert!(!check(&interrupted, 6));
}
