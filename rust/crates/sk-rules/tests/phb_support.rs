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
    state["players"][1]["x"] = json!(8);
    assert_eq!(resolve(&state, heal.clone()).unwrap_err(), "TARGET_OUT_OF_RANGE");
    state["players"][1]["x"] = json!(4);
    state["scene"]["cells"][16]["revealed"] = json!(false);
    assert_eq!(resolve(&state, heal.clone()).unwrap_err(), "TARGET_NOT_VISIBLE");
    state["scene"]["cells"][16]["revealed"] = json!(true);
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
    for id in ["protection-from-evil-and-good", "aura-of-vitality", "remove-curse"] {
        let card = |edition: &str| sk_combat_content::combat_spells::canonical_combat_spell_for(Some(&json!(id)), Some(&json!(edition))).unwrap();
        assert_eq!(card("srd_5_2_1")["mechanicsSupport"], "heuristic");
        assert_eq!(card("dnd_5e_2014")["mechanicsSupport"], "partial");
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
