//! Заклинания PHB 2014 — урон, расход, механический эффект после попадания
//! и его окончание. Кости урона максимальны, каждое значение к20 задаётся тестом.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::{apply_game_event, replay_events};
use sk_rules::resolve::api;

struct Rolls(std::vec::IntoIter<i64>);

impl Rng for Rolls {
    fn randint(&mut self, _: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok(if maximum == 20 { self.0.next().expect("лишний бросок к20") } else { maximum })
    }
}

fn encounter(class: &str, spells: &[&str], level: i64) -> Value {
    let cells: Vec<_> = (0..32).map(|i| json!({"x":i%8, "y":i/8, "type":"floor", "revealed":true})).collect();
    let enemy = |id: &str, x: i64, y: i64| json!({
        "id":id, "name":id, "hp":120, "maxHp":120, "armor":14, "speed":30, "alive":true,
        "abilities":{"str":10,"dex":10,"con":10,"wis":10,"int":10,"cha":8}, "x":x, "y":y
    });
    let economy = json!({"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0});
    json!({
        "sessionCode":"PHB-SPELLS", "ruleset_id":"dnd_5e_2014",
        "enabled_house_rules":["skazanie:2014-preview-legacy-catalogs-v1"],
        "partyMemberIds":["caster"],
        "players":[{"id":"caster", "character":"Мира", "characterClass":class, "level":level, "x":1, "y":1,
            "hp":80, "maxHp":80, "armor":12, "speed":30, "proficiency":4,
            "abilities":{"str":10,"dex":12,"con":14,"int":18,"wis":18,"cha":18},
            "inventory":[], "knownSpellIds":spells, "preparedSpellIds":spells}],
        "enemies":[enemy("a",4,1), enemy("b",4,2)],
        "scene":{"turn":1, "cells":cells},
        "mechanics":{
            "resources":{"caster":{"spell_slots_1":{"current":2,"max":2},"spell_slots_2":{"current":1,"max":1}}},
            "combat":{"active":true,"round":1,"active_index":0,
                "initiative":[{"actor_id":"caster","total":20},{"actor_id":"a","total":10},{"actor_id":"b","total":8}],
                "action_economy":{"caster":economy, "a":economy, "b":economy}
            }
        }
    })
}

fn cast(state: &Value, id: &str, fields: Value, dice: &[i64]) -> Result<(Value, Vec<Value>), Halt> {
    let initial = normalize_campaign_state(state)?;
    let command = sk_core::js::spread(&json!({
        "command_type":"CastSpell", "actor_id":"caster", "spell_id":id, "target_ids":["a"],
        "command_id":format!("phb-{id}"), "server_authoritative":true
    }), fields);
    let mut random = ServiceDice::new(DiceService::deterministic(Rolls(dice.to_vec().into_iter()), "phb"));
    let context = Context::from_json(&json!({"serverAuthoritativeCombat":true,"allowedActorIds":["caster"]}));
    let mut uuids = sequence_uuids("phb");
    let Outcome::Committed(result) = api::resolve_command(&command, &initial, &mut random, &context, &mut uuids)? else {
        panic!("неожиданное окно реакции для {id}");
    };
    Ok((replay_events(&initial, &result.events)?, result.events))
}

fn turn(state: &Value, event: &str, who: &str, index: usize) -> Value {
    apply_game_event(state, &json!({
        "event_type":event, "actor_id":who, "target_ids":[who],
        "payload":{"active_index":index, "round":2}
    })).expect("граница хода")
}

fn has(state: &Value, id: &str) -> bool {
    sk_core::game::condition_ids(state, "a").contains(id)
}

#[test]
fn frost_reduces_actual_speed_until_caster_turn_and_scales_by_character_level() {
    for (level, damage) in [(1, 8), (4, 8), (5, 16), (10, 16), (11, 24), (12, 24)] {
        let start = encounter("wizard", &["ray-of-frost"], level);
        let (after, events) = cast(&start, "ray-of-frost", json!({}), &[14]).unwrap();
        assert_eq!(after["enemies"][0]["hp"], 120 - damage);
        assert!(events.iter().all(|e| e["event_type"] != "ResourceSpent"));
        let speed = |state: &Value| sk_rules::speed::effective_speed_feet(state, &state["enemies"][0], "a");
        assert_eq!(speed(&after), 20);
        let taken = turn(&after, "TurnStarted", "a", 1);
        assert_eq!(speed(&taken), 20);
        assert_eq!(speed(&turn(&taken, "TurnStarted", "caster", 0)), 30);
    }
}

#[test]
fn acid_shares_damage_but_each_neighbor_saves_independently() {
    let start = encounter("wizard", &["acid-splash"], 11);
    let (after, events) = cast(&start, "acid-splash", json!({"target_ids":["a","b"]}), &[1, 20]).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 102);
    assert_eq!(after["enemies"][1]["hp"], 120);
    assert_eq!(events.iter().filter(|e| e["payload"]["purpose"] == "spell_damage:acid-splash").count(), 1);
    let saves: Vec<_> = events.iter().filter(|e| e["event_type"] == "SpellSavingThrowResolved")
        .map(|e| (e["payload"]["ability"].as_str(), e["payload"]["saved"].as_bool())).collect();
    assert_eq!(saves, [(Some("dex"), Some(false)), (Some("dex"), Some(true))]);
}

#[test]
fn chill_touch_blocks_healing_and_undead_attack_only_against_the_caster() {
    use sk_rules::checks::saves::{condition_attack_modifiers, AttackConditionOptions};
    let mut start = encounter("wizard", &["chill-touch"], 5);
    start["enemies"][0]["creature_type"] = json!("undead");
    let (after, _) = cast(&start, "chill-touch", json!({}), &[14]).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 104);
    let disadvantage = |state: &Value, target: &str| {
        condition_attack_modifiers(state, "a", target, AttackConditionOptions::default())
            .disadvantage.iter().any(|reason| reason.contains("chill-touch-undead"))
    };
    assert!(has(&after, "healing-blocked"));
    assert!(disadvantage(&after, "caster"));
    assert!(!disadvantage(&after, "b"));
    let end = turn(&after, "TurnEnded", "caster", 0);
    let next = turn(&end, "TurnStarted", "caster", 0);
    assert!(!has(&next, "healing-blocked"));
    assert!(disadvantage(&next, "caster"));
    assert!(!disadvantage(&turn(&next, "TurnEnded", "caster", 0), "caster"));
    // У живого существа запрет лечения проверяем на настоящем заклинании.
    let mut living = encounter("wizard", &["chill-touch"], 5);
    living["enemies"][0]["characterClass"] = json!("cleric");
    let (mut wounded, _) = cast(&living, "chill-touch", json!({}), &[14]).unwrap();
    assert!(!disadvantage(&wounded, "caster"));
    wounded["players"][0]["characterClass"] = json!("cleric");
    wounded["players"][0]["knownSpellIds"] = json!(["healing-word"]);
    wounded["players"][0]["preparedSpellIds"] = json!(["healing-word"]);
    let (blocked, _) = cast(&wounded, "healing-word", json!({"slot_level":1}), &[]).unwrap();
    assert_eq!(blocked["enemies"][0]["hp"], 104);
    let recovered = turn(&blocked, "TurnStarted", "caster", 0);
    let (healed, _) = cast(&recovered, "healing-word", json!({"slot_level":1}), &[]).unwrap();
    assert_eq!(healed["enemies"][0]["hp"], 112);
}

#[test]
fn shock_against_metal_uses_advantage_and_restores_reactions_on_targets_turn() {
    let mut start = encounter("wizard", &["shocking-grasp"], 5);
    start["enemies"][0]["x"] = json!(2);
    start["enemies"][0]["inventory"] = json!([{"id":"mail","catalog_id":"srd_5_2_1:chain-mail","equipped":true,"quantity":1}]);
    let (after, _) = cast(&start, "shocking-grasp", json!({}), &[1, 19]).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 104);
    assert!(has(&after, "no-reactions"));
    assert_eq!(after["mechanics"]["combat"]["action_economy"]["a"]["reaction"], false);
    let next = turn(&after, "TurnStarted", "a", 1);
    assert!(!has(&next, "no-reactions"));
    assert_eq!(next["mechanics"]["combat"]["action_economy"]["a"]["reaction"], true);
    start["enemies"][0]["inventory"][0]["equipped"] = json!(false);
    let (missed, _) = cast(&start, "shocking-grasp", json!({}), &[1]).unwrap();
    assert!(!has(&missed, "no-reactions"));
    assert_eq!(missed["enemies"][0]["hp"], 120);
}

#[test]
fn guiding_bolt_grants_only_the_next_attack_advantage_even_when_it_misses() {
    let start = encounter("cleric", &["guiding-bolt"], 5);
    let (marked, _) = cast(&start, "guiding-bolt", json!({"slot_level":1}), &[14]).unwrap();
    assert_eq!(marked["enemies"][0]["hp"], 96);
    let end = turn(&marked, "TurnEnded", "caster", 0);
    let next = turn(&end, "TurnStarted", "caster", 0);
    assert!(has(&next, "guiding-bolt-advantage"));
    let (miss, events) = cast(&next, "guiding-bolt", json!({"slot_level":1}), &[1, 2]).unwrap();
    let attack = events.iter().find(|e| e["event_type"] == "AttackResolved").unwrap();
    assert_eq!(attack["payload"]["kept"], 2);
    assert_eq!(attack["payload"]["hit"], false);
    assert!(!has(&miss, "guiding-bolt-advantage"));
    assert_eq!(miss["enemies"][0]["hp"], 96);
    assert!(!has(&turn(&next, "TurnEnded", "caster", 0), "guiding-bolt-advantage"));
}

#[test]
fn rays_resolve_misses_and_critical_hits_individually_without_additional_slots() {
    let start = encounter("wizard", &["scorching-ray"], 5);
    let (after, events) = cast(&start, "scorching-ray", json!({
        "slot_level":2,"target_ids":["a","b"],"beam_target_ids":["b","a","b"]
    }), &[1, 20, 14]).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 96);
    assert_eq!(after["enemies"][1]["hp"], 108);
    assert_eq!(events.iter().filter(|e| e["event_type"] == "ResourceSpent").count(), 1);
    assert_eq!(after["mechanics"]["resources"]["caster"]["spell_slots_2"]["current"], 0);
    assert_eq!(after["mechanics"]["combat"]["action_economy"]["caster"]["action"], false);
    let hits: Vec<_> = events.iter().filter(|e| e["event_type"] == "AttackResolved")
        .map(|e| (e["target_ids"][0].as_str(), e["payload"]["kept"].as_i64())).collect();
    assert_eq!(hits, [(Some("b"), Some(1)), (Some("a"), Some(20)), (Some("b"), Some(14))]);
}

#[test]
fn witch_bolt_requires_a_hit_and_breaks_on_time_distance_or_total_cover() {
    use sk_rules::enervation_link::enervation_link_for;
    use sk_rules::spells::enervation::enervation_trigger_reason;
    let mut start = encounter("wizard", &["witch-bolt"], 5);
    start["players"][0]["inventory"] = json!([{
        "id":"pouch", "catalog_id":"srd_5_2_1:component-pouch", "quantity":1
    }]);
    let (missed, events) = cast(&start, "witch-bolt", json!({"slot_level":2}), &[1]).unwrap();
    assert!(events.iter().any(|e| e["event_type"] == "ConcentrationEnded" && e["payload"]["reason"] == "miss"));
    assert!(missed["mechanics"]["concentration"]["caster"].is_null());
    assert_eq!(missed["mechanics"]["resources"]["caster"]["spell_slots_2"]["current"], 0);
    assert_eq!(missed["enemies"][0]["hp"], 120);
    let (after, _) = cast(&start, "witch-bolt", json!({"slot_level":2}), &[14]).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 96);
    let link = enervation_link_for(&after, Some(&json!("caster"))).expect("связь после попадания");
    assert_eq!(link.target_id, "a");
    assert_eq!(link.continuation["damage"], "1d12");
    assert_eq!(link.continuation["upcastDicePerLevel"], 0);
    let reason = |state: &Value| enervation_trigger_reason(state, &link);
    assert_eq!(reason(&after), None);
    let mut distant = after.clone();
    distant["mechanics"]["positions"]["caster"] = json!({"x":0,"y":1});
    distant["mechanics"]["positions"]["a"] = json!({"x":7,"y":1});
    assert_eq!(reason(&distant), Some("out-of-range"));
    let mut covered = after.clone();
    let wall = covered["scene"]["cells"].as_array_mut().unwrap().iter_mut()
        .find(|cell| cell["x"] == 2 && cell["y"] == 1).unwrap();
    wall["type"] = json!("wall");
    wall["passable"] = json!(false);
    assert_eq!(reason(&covered), Some("full-cover"));
    let mut late = after.clone();
    late["mechanics"]["world_time"]["elapsed_minutes"] = json!(2);
    assert_eq!(reason(&late), Some("duration-expired"));
}

#[test]
fn monster_uses_one_daily_cast_for_the_whole_volley() {
    let mut start = encounter("wizard", &["ray-of-frost"], 5);
    start["enemies"][0]["spellcasting"] = json!({
        "ability":"int", "save_dc":16, "attack_bonus":6, "caster_level":3, "spells":[{"id":"scorching-ray","uses":1}]
    });
    start["mechanics"]["combat"]["active_index"] = json!(1);
    let command = json!({
        "command_type":"CastSpell","command_id":"rays","actor_id":"a","spell_id":"scorching-ray",
        "target_id":"caster","server_authoritative":true
    });
    let context = Context::from_json(&json!({"isNpcScheduler":true,"serverAuthoritativeCombat":true}));
    let mut rolls = ServiceDice::new(DiceService::deterministic(Rolls(vec![14, 14, 14].into_iter()), "rays"));
    let mut uuids = sequence_uuids("rays");
    let result = api::resolve_command(&command, &start, &mut rolls, &context, &mut uuids).unwrap().into_resolved();
    assert_eq!(result.events.iter().filter(|e| e["event_type"] == "AttackResolved").count(), 3);
    assert_eq!(result.events.iter().filter(|e| e["event_type"] == "ConditionAdded" && e["payload"]["condition"] == "monster-spell-used:scorching-ray#1").count(), 1);
    let after = replay_events(&start, &result.events).unwrap();
    assert_eq!(after["players"][0]["hp"], 44);
    let next = turn(&after, "TurnStarted", "a", 1);
    let error = api::resolve_command(&command, &next, &mut rolls, &context, &mut uuids).unwrap_err();
    assert_eq!(error.code(), Some("MONSTER_SPELL_USES_SPENT"));
    let forged = context.with("additionalBeam", json!(true)).with("monster_volley_continuation", json!(true));
    let error = api::resolve_command(&command, &next, &mut rolls, &forged, &mut uuids).unwrap_err();
    assert_eq!(error.code(), Some("MONSTER_SPELL_USES_SPENT"));
}

#[test]
fn chromatic_orb_takes_the_selected_damage_type_and_keeps_the_diamond_on_a_miss() {
    let mut start = encounter("wizard", &["chromatic-orb"], 5);
    start["players"][0]["inventory"] = json!([{"id":"diamond","catalog_id":"srd_5_2_1:diamond-50gp","quantity":1}]);
    for kind in ["acid", "cold", "fire", "lightning", "poison", "thunder"] {
        let fields = json!({"slot_level":2,"spell_option":kind});
        let (after, events) = cast(&start, "chromatic-orb", fields, &[14]).unwrap();
        let damage = events.iter().find(|e| e["event_type"] == "DamageApplied").unwrap();
        assert_eq!(damage["payload"]["damage_type"], kind);
        assert_eq!(after["enemies"][0]["hp"], 88);
    }
    let (missed, _) = cast(&start, "chromatic-orb", json!({"slot_level":1,"spell_option":"acid"}), &[1]).unwrap();
    assert_eq!(missed["enemies"][0]["hp"], 120);
    assert_eq!(missed["players"][0]["inventory"][0]["quantity"], 1);
    assert_eq!(missed["mechanics"]["resources"]["caster"]["spell_slots_1"]["current"], 1);
}

#[test]
fn blight_against_plants_uses_the_worse_save_and_maximum_without_damage_roll() {
    let mut start = encounter("wizard", &["blight"], 11);
    start["mechanics"]["resources"]["caster"]["spell_slots_5"] = json!({"current":1,"max":1});
    for (kind, rolls, loss) in [("plant", vec![18, 2], 72), ("растение", vec![19, 20], 36)] {
        start["enemies"][0]["creature_type"] = json!(kind);
        let (after, events) = cast(&start, "blight", json!({"slot_level":5}), &rolls).unwrap();
        assert_eq!(after["enemies"][0]["hp"], 120 - loss);
        assert!(!events.iter().any(|e| e["payload"]["purpose"] == "spell_damage:blight"));
        let damage = events.iter().find(|e| e["event_type"] == "DamageApplied").unwrap();
        assert_eq!(damage["payload"]["maximized_by"], "blight");
        assert_eq!(damage["payload"]["damage_type"], "necrotic");
    }
    for kind in ["construct", "undead"] {
        start["enemies"][0]["creature_type"] = json!(kind);
        let (after, _) = cast(&start, "blight", json!({"slot_level":5}), &[1]).unwrap();
        assert_eq!(after["enemies"][0]["hp"], 120);
    }
}

#[test]
fn mockery_needs_sight_and_hearing_and_missed_enfeeblement_ends_concentration() {
    let mut start = encounter("bard", &["vicious-mockery"], 5);
    start["mechanics"]["conditions"]["a"] = json!([{"id":"deafened"}]);
    let (deaf, _) = cast(&start, "vicious-mockery", json!({}), &[1]).unwrap();
    assert_eq!(deaf["enemies"][0]["hp"], 120);
    assert!(!has(&deaf, "disadvantage-next-attack"));
    start["mechanics"]["conditions"]["a"] = json!([]);
    let (heard, _) = cast(&start, "vicious-mockery", json!({}), &[1]).unwrap();
    assert_eq!(heard["enemies"][0]["hp"], 112);
    assert!(has(&heard, "disadvantage-next-attack"));
    start["mechanics"]["conditions"]["a"] = json!([{"id":"invisible"}]);
    assert_eq!(cast(&start, "vicious-mockery", json!({}), &[]).unwrap_err().code(), Some("SPELL_TARGET_REQUIRES_SIGHT"));
    let wizard = encounter("wizard", &["ray-of-enfeeblement"], 5);
    let (missed, _) = cast(&wizard, "ray-of-enfeeblement", json!({"slot_level":2}), &[1]).unwrap();
    assert!(missed["mechanics"]["concentration"]["caster"].is_null());
    assert!(!has(&missed, "enfeebled"));
}

#[test]
fn acid_arrow_half_on_miss_and_delayed_damage_at_end_of_targets_next_turn() {
    let mut start = encounter("wizard", &["melf-s-acid-arrow"], 5);
    start["players"][0]["inventory"] = json!([{
        "id":"pouch", "catalog_id":"srd_5_2_1:component-pouch", "quantity":1
    }]);
    start["mechanics"]["resources"]["caster"]["spell_slots_3"] = json!({"current":1,"max":1});
    let (missed, _) = cast(&start, "melf-s-acid-arrow", json!({"slot_level":3}), &[1]).unwrap();
    assert_eq!(missed["enemies"][0]["hp"], 110);
    assert!(!has(&missed, "acid-covered"));
    let (hit, _) = cast(&start, "melf-s-acid-arrow", json!({"slot_level":3}), &[14]).unwrap();
    assert_eq!(hit["enemies"][0]["hp"], 100);
    let end_turn = |state: &Value, id: &str| {
        let command = json!({"command_type":"EndTurn","command_id":format!("end-{id}"),"actor_id":id});
        let context = Context::from_json(&json!({"allowedActorIds":[id],"isNpcScheduler":id != "caster","serverAuthoritativeCombat":true}));
        let mut dice = ServiceDice::new(DiceService::deterministic(Rolls(Vec::new().into_iter()), "acid"));
        let mut uuids = sequence_uuids("acid");
        let Outcome::Committed(result) = api::resolve_command(&command, state, &mut dice, &context, &mut uuids).unwrap() else { panic!("пауза") };
        replay_events(state, &result.events).unwrap()
    };
    let taking_turn = end_turn(&hit, "caster");
    assert_eq!(taking_turn["enemies"][0]["hp"], 100);
    assert!(has(&taking_turn, "acid-covered"));
    let finished = end_turn(&taking_turn, "a");
    assert_eq!(finished["enemies"][0]["hp"], 88);
    assert!(!has(&finished, "acid-covered"));
}

#[test]
fn cordon_spends_one_arrow_on_each_end_turn_even_when_the_enemy_saves() {
    let mut start = encounter("ranger", &["cordon-of-arrows"], 5);
    start["players"][0]["inventory"] = json!([{"id":"arrows","catalog_id":"srd_5_2_1:arrows-20","quantity":1}]);
    start["mechanics"]["combat"]["initiative"] = json!([{"actor_id":"caster","total":20},{"actor_id":"a","total":10}]);
    let (mut current, events) = cast(&start, "cordon-of-arrows", json!({"slot_level":2,"target_ids":[],"to":{"x":2,"y":1}}), &[]).unwrap();
    assert_eq!(events.iter().filter(|e| e["event_type"] == "AmmunitionSpent").count(), 1);
    assert_eq!(current["players"][0]["inventory"][0]["charges"]["current"], 16);
    let mut uuids = sequence_uuids("cordon");
    let mut dice = ServiceDice::new(DiceService::deterministic(Rolls(vec![20, 1, 20, 1].into_iter()), "cordon"));
    for step in 0..10 {
        let id = if step % 2 == 0 { "caster" } else { "a" };
        let command = json!({"command_type":"EndTurn","command_id":format!("turn-{step}"),"actor_id":id});
        let context = Context::from_json(&json!({"allowedActorIds":[id],"isNpcScheduler":id != "caster","serverAuthoritativeCombat":true}));
        let result = api::resolve_command(&command, &current, &mut dice, &context, &mut uuids).unwrap().into_resolved();
        current = replay_events(&current, &result.events).unwrap();
        let remaining = (4_i64 - (step + 1) / 2).max(0);
        let area = current["mechanics"]["active_effects"].as_array().unwrap().iter().find(|e| e["spell_id"] == "cordon-of-arrows");
        assert_eq!(area.map(|e| e["arrows_remaining"].as_i64().unwrap()).unwrap_or(0), remaining);
        if remaining == 0 { assert!(area.is_none()); }
    }
    assert_eq!(current["enemies"][0]["hp"], 108);
    assert_eq!(current["players"][0]["hp"], 80);
}

#[test]
fn unavailable_long_cast_in_exploration_does_not_roll_initiative_or_report_an_active_battle() {
    for id in ["glyph-of-warding", "contact-other-plane", "dream", "geas", "scrying"] {
        let mut start = encounter("wizard", &[id], 11);
        start["mechanics"]["combat"] = json!({"active":false});
        let error = cast(&start, id, json!({}), &[]).unwrap_err();
        assert_eq!(error.code(), Some("MECHANICS_NOT_VERIFIED"), "{id}");
    }
}

#[test]
fn blindness_and_beam_options_are_validated_before_rolling_and_do_not_change_2024() {
    let mut start = encounter("wizard", &["magic-missile", "acid-splash", "scorching-ray"], 5);
    start["mechanics"]["conditions"]["caster"] = json!([{"id":"blinded","duration":"rounds:2"}]);
    for id in ["magic-missile", "acid-splash"] {
        let error = cast(&start, id, json!({}), &[]).unwrap_err();
        assert_eq!(error.code(), Some("SPELL_TARGET_REQUIRES_SIGHT"));
    }
    start["ruleset_id"] = json!("srd_5_2_1");
    let (after, _) = cast(&start, "magic-missile", json!({"slot_level":1}), &[]).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 105);
    let error = cast(&start, "scorching-ray", json!({"slot_level":2,"beam_target_ids":["a","a","a"]}), &[]).unwrap_err();
    assert_eq!(error.code(), Some("INVALID_BEAM_TARGETS"));
}

mod attack_cantrips_2014;

fn sorcerer(spells: &[&str]) -> Value {
    let mut start = encounter("sorcerer", spells, 4);
    start["players"][0]["selectedFeatureIds"] = json!(["twinned-spell", "quickened-spell"]);
    start["mechanics"]["resources"]["caster"]["sorcery_points"] = json!({"current":4,"max":4});
    start
}

#[test]
fn twinned_spell_has_one_cost_and_independent_attacks() {
    let mut start = sorcerer(&["ray-of-frost","chromatic-orb"]);
    start["players"][0]["inventory"] = json!([{"id":"diamond","catalog_id":"srd_5_2_1:diamond-50gp","quantity":1}]);
    for (id, fields, damage, cost) in [
        ("ray-of-frost", json!({}), 8, 1),
        ("chromatic-orb", json!({"slot_level":2,"spell_option":"acid"}), 32, 2),
    ] {
        let command = sk_core::js::spread(&json!({"twinned":true,"target_ids":["a","b"]}),fields);
        let (after, events) = cast(&start, id, command, &[1,14]).unwrap();
        assert_eq!(after["enemies"][0]["hp"],120);
        assert_eq!(after["enemies"][1]["hp"],120 - damage);
        let resources = &after["mechanics"]["resources"]["caster"];
        assert_eq!(resources["sorcery_points"]["current"],4 - cost);
        assert_eq!(resources["spell_slots_2"]["current"],2 - cost);
        assert_eq!(after["mechanics"]["combat"]["action_economy"]["caster"]["action"],false);
        let casts: Vec<_> = events.iter().filter(|e| e["event_type"] == "SpellCast").collect();
        assert_eq!(casts.len(),1);
        assert_eq!(casts[0]["target_ids"],json!(["a","b"]));
        assert_eq!(casts[0]["payload"]["twinned"],true);
    }
}

#[test]
fn twinned_spell_rejects_bad_choices_before_rolling() {
    let mut start = sorcerer(&["ray-of-frost","charm-person","acid-splash","fire-bolt"]);
    let both = json!({"target_ids":["a","b"],"twinned":true});
    for fields in [json!({"target_ids":["a","b"]}),json!({"twinned":true}),
        json!({"target_ids":["a","a"],"twinned":true}),json!({"target_ids":["a","missing"],"twinned":true})] {
        assert!(cast(&start, "ray-of-frost", fields, &[]).is_err());
    }
    for id in ["fire-bolt","acid-splash","charm-person"] {
        let cmd = if id=="charm-person" {sk_core::js::spread(&both,json!({"slot_level":2}))} else {both.clone()};
        assert_eq!(cast(&start,id,cmd,&[]).unwrap_err().code(),Some("INVALID_METAMAGIC"),"{id}");
    }
    start["enemies"][1]["x"] = json!(22);
    assert!(cast(&start,"ray-of-frost",both.clone(),&[]).is_err());
    start["enemies"][1]["x"] = json!(4);
    start["mechanics"]["resources"]["caster"]["sorcery_points"]["current"] = json!(0);
    assert_eq!(cast(&start,"ray-of-frost",both.clone(),&[]).unwrap_err().code(),Some("INSUFFICIENT_RESOURCE"));
    start["players"][0]["selectedFeatureIds"] = json!(["quickened-spell"]);
    assert_eq!(cast(&start,"ray-of-frost",both,&[]).unwrap_err().code(),Some("METAMAGIC_NOT_AVAILABLE"));
}

#[test]
fn twinned_hold_checks_both_creatures_and_shares_concentration() {
    let mut start = sorcerer(&["hold-person"]);
    start["players"][0]["inventory"] = json!([{"id":"pouch","catalog_id":"srd_5_2_1:component-pouch","quantity":1,"component_pouch":true}]);
    for enemy in start["enemies"].as_array_mut().unwrap() {
        enemy["creature_type"] = json!("humanoid");
    }
    let both = json!({"target_ids":["a","b"],"twinned":true,"slot_level":2});
    let (after, events) = cast(&start,"hold-person",both.clone(),&[1,20]).unwrap();
    assert!(has(&after,"paralyzed"));
    assert!(!sk_core::game::condition_ids(&after,"b").contains("paralyzed"));
    assert_eq!(events.iter().filter(|e| e["event_type"]=="ConcentrationStarted").count(),1);
    assert_eq!(events.iter().filter(|e| e["event_type"]=="SpellSavingThrowResolved").count(),2);
    for (conditions, code) in [
        (json!({"b":[{"id":"invisible"}]}),"SPELL_TARGET_REQUIRES_SIGHT"),
        (json!({"caster":[{"id":"metamagic-quickened"}]}),"INCOMPATIBLE_METAMAGIC"),
    ] {
        start["mechanics"]["conditions"] = conditions;
        assert_eq!(cast(&start,"hold-person",both.clone(),&[]).unwrap_err().code(),Some(code));
    }
}

#[test]
fn twinned_catalog_only_lists_single_creature_spells() {
    let rules = json!({"rulesetId":"dnd_5e_2014"});
    for &id in sk_combat_content::combat_actions::TWINNED_SPELLS.iter() {
        let spell = sk_combat_content::combat_spells::canonical_combat_spell_for(Some(&json!(id)),Some(&rules)).unwrap();
        assert!(matches!(spell["target"].as_str(),Some("enemy" | "ally" | "creature")), "{id}");
        assert!(matches!(spell["kind"].as_str(),Some("attack" | "save" | "debuff" | "buff" | "healing")), "{id}");
        assert!(spell["maxTargets"].as_i64().unwrap_or(1) == 1, "{id}");
        assert!(!sk_rules::spells::slots::has_multiple_beams(Some(&spell)), "{id}");
        assert!(spell["createsAreaEffect"].is_null() && spell["selectTargetsInArea"] != true, "{id}");
    }
}
