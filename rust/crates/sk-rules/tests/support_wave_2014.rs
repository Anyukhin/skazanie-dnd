//! Заклинания поддержки редакции 2014. Проверяем команды и результат повторного применения событий.
use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::{
    context::{sequence_uuids, Context},
    dice_record::ServiceDice,
    outcome::Outcome,
    replay::replay_events,
    resolve::api,
};

struct Rolls(bool);
impl Rng for Rolls {
    fn randint(&mut self, min: i64, max: i64) -> Result<i64, DiceError> {
        Ok(if self.0 { max } else { min })
    }
}

fn scene(class: &str, spells: &[&str]) -> Value {
    let cells: Vec<_> = (0..60)
        .map(|i| json!({"x":i%20,"y":i/20,"type":"floor","revealed":true}))
        .collect();
    let mut state = json!({
    "sessionCode":"SUPPORT","ruleset_id":"dnd_5e_2014","ruleset_version":"2014.1.0",
    "enabled_house_rules":["skazanie:2014-preview-legacy-catalogs-v1"],
    "partyMemberIds":["hero","ally"],"activePlayerId":"hero","players":[
    {"id":"hero","character":"Ива","characterClass":class,"level":12,"hp":100,"maxHp":150,"proficiency":4,
    "abilities":{"str":10,"dex":12,"con":12,"int":16,"wis":16,"cha":16},
    "classSkillProficiencies":["arcana","history"],"knownSpellIds":spells,"preparedSpellIds":spells,"inventory":[{"id":"pouch","catalog_id":"srd_5_2_1:component-pouch","quantity":1,"component_pouch":true}],"x":1,"y":1},
    {"id":"ally","character":"Лев","characterClass":"fighter","level":12,"hp":5,"maxHp":150,"x":2,"y":1,"inventory":[]}],
    "scene":{"turn":1,"cells":cells},"enemies":[{"id":"foe","alive":true,"hp":8,"maxHp":150,"x":3,"y":1}],
    "engine_mode":"enforce"
    });
    for level in 1..=6 {
        state["mechanics"]["resources"]["hero"][format!("spell_slots_{level}")] =
            json!({"current":2,"max":2});
    }
    state
}

fn cast(id: &str, target: &str, slot: i64) -> Value {
    let mut c = json!({"command_type":"CastSpell","command_id":format!("cast-{id}-{slot}"),"spell_id":id,"target_id":target});
    if slot > 0 {
        c["slot_level"] = json!(slot);
        c["casting_resource"] = json!(format!("spell_slots_{slot}"));
    }
    c
}

fn choose(id: &str, level: i64, option: &str) -> Value {
    let mut c = cast(id, "hero", level);
    c["spell_option"] = json!(option);
    c
}

fn resolve(state: &Value, c: Value) -> Result<Vec<Value>, String> {
    resolve_with_choice(state, c, None)
}

fn resolve_with_choice(
    state: &Value,
    mut c: Value,
    mode: Option<&str>,
) -> Result<Vec<Value>, String> {
    c["actor_id"] = json!("hero");
    c["server_authoritative"] = json!(true);
    let mut options = json!({"allowedActorIds":["hero"],"serverAuthoritativeCombat":true,"spellConsentActors":["ally"]});
    if let Some(mode) = mode {
        options["resistanceChoices"] = json!({"hero:saving_throw:dex:1":mode});
    }
    let context = Context::from_json(&options);
    let mut dice = ServiceDice::new(DiceService::deterministic(
        Rolls(!matches!(
            c["command_type"].as_str(),
            Some("UseItem" | "SpendHitPointDie")
        )),
        "support",
    ));
    match api::resolve_command(
        &c,
        state,
        &mut dice,
        &context,
        &mut sequence_uuids("support"),
    ) {
        Ok(Outcome::Committed(out)) => Ok(out.events),
        Ok(Outcome::Pending { resolved, .. })
            if resolved
                .events
                .iter()
                .any(|e| e["payload"]["trigger"] == "spell-consent") =>
        {
            Ok(resolved.events)
        }
        Ok(Outcome::Pending { .. }) => Err("PENDING".into()),
        Err(e) => Err(e.code().unwrap_or_default().into()),
    }
}

fn apply(state: &Value, c: Value) -> Value {
    let events = resolve(state, c.clone()).unwrap_or_else(|e| panic!("{c} — {e}"));
    replay_events(state, &events).unwrap()
}
fn advance(state: &Value, minutes: i64) -> Value {
    apply(
        state,
        json!({"command_type":"AdvanceTime","command_id":format!("clock-{minutes}"),"amount":minutes,"unit":"minute"}),
    )
}
fn active(state: &Value, id: &str) -> bool {
    sk_core::game::conditions(state, "hero")
        .iter()
        .any(|entry| entry["id"] == id)
}

#[test]
fn spare_stabilizes_only_a_living_dying_creature_in_reach() {
    let id = "spare-the-dying";
    let mut state = scene("cleric", &[id]);
    let c = cast(id, "ally", 0);
    assert_eq!(
        resolve(&state, c.clone()).unwrap_err(),
        "STABILIZATION_NOT_REQUIRED"
    );
    state["players"][1]["hp"] = json!(0);
    state["mechanics"]["death"]["saving_throws"]["ally"] = json!({"failures":2,"successes":1});
    for kind in ["construct", "undead"] {
        state["players"][1]["creature_type"] = json!(kind);
        assert_eq!(
            resolve(&state, c.clone()).unwrap_err(),
            "INVALID_SPELL_TARGET"
        );
    }
    state["players"][1]["creature_type"] = json!("humanoid");
    state["players"][1]["x"] = json!(3);
    assert_eq!(
        resolve(&state, c.clone()).unwrap_err(),
        "TARGET_OUT_OF_RANGE"
    );
    state["players"][1]["x"] = json!(2);
    let after = apply(&state, c.clone());
    assert_eq!(after["players"][1]["hp"], 0);
    assert_eq!(
        after["mechanics"]["death"]["saving_throws"]["ally"],
        json!({"successes":0,"failures":0,"stable":true})
    );
    assert_eq!(
        resolve(&after, c).unwrap_err(),
        "STABILIZATION_NOT_REQUIRED"
    );
}

#[test]
fn transfer_doubles_damage_even_when_temporary_hits_absorb_it() {
    let id = "life-transference";
    for (slot, damage) in [(3, 32), (6, 56)] {
        let mut state = scene("cleric", &[id]);
        state["players"][0]["damage_resistances"] = json!(["necrotic"]);
        state["mechanics"]["temporary_hp"]["hero"] = json!(10);
        let after = apply(&state, cast(id, "ally", slot));
        assert_eq!(after["players"][0]["hp"], 110 - damage);
        assert_eq!(after["mechanics"]["temporary_hp"]["hero"], 0);
        assert_eq!(after["players"][1]["hp"], 5 + 2 * damage);
        assert_eq!(
            after["mechanics"]["resources"]["hero"][format!("spell_slots_{slot}")]["current"],
            1
        );
        assert_eq!(
            resolve(&state, cast(id, "hero", slot)).unwrap_err(),
            "INVALID_SPELL_TARGET"
        );
        state["mechanics"]["conditions"]["ally"] = json!([{"id":"invisible"}]);
        assert_eq!(
            resolve(&state, cast(id, "ally", slot)).unwrap_err(),
            "SPELL_TARGET_REQUIRES_SIGHT"
        );
        let foe = apply(&state, cast(id, "foe", slot));
        assert_eq!(foe["enemies"][0]["hp"], 8 + 2 * damage);
    }
}

#[test]
fn heal_ends_all_diseases_without_curing_poison() {
    let mut state = scene("cleric", &["heal"]);
    state["mechanics"]["conditions"]["ally"] = json!([{"id":"diseased","effect_id":"a"},{"id":"diseased","effect_id":"b"},{"id":"blinded"},{"id":"deafened"},{"id":"poisoned"}]);
    let after = apply(&state, cast("heal", "ally", 6));
    assert_eq!(after["players"][1]["hp"], 75);
    let left = sk_core::game::conditions(&after, "ally");
    assert_eq!(left.len(), 1);
    assert_eq!(left[0]["id"], "poisoned");
}

#[test]
fn false_life_has_one_hour_and_never_takes_another_sources_hit_points() {
    let id = "false-life";
    for (level, expected) in [(1, 8), (6, 33)] {
        let state = scene("wizard", &[id]);
        let after = apply(&state, cast(id, "hero", level));
        assert_eq!(after["mechanics"]["temporary_hp"]["hero"], expected);
        let before = advance(&after, 59);
        assert_eq!(before["mechanics"]["temporary_hp"]["hero"], expected);
        let expired = advance(&before, 1);
        assert!(expired["mechanics"]["temporary_hp"]["hero"].is_null());
        let mut stronger = state.clone();
        stronger["mechanics"]["temporary_hp"]["hero"] = json!(40);
        let other = advance(&apply(&stronger, cast(id, "hero", level)), 60);
        assert_eq!(other["mechanics"]["temporary_hp"]["hero"], 40);
    }
}

fn skill(state: &Value, name: &str) -> Value {
    sk_rules::checks::skills::skill_proficiency_for_actor(
        Some(&state["players"][0]),
        Some(&json!(name)),
        Some(state),
    )
}

#[test]
fn borrowed_book_is_required_retained_and_only_grants_one_skill() {
    let id = "borrowed-knowledge";
    let mut state = scene("wizard", &[id]);
    assert_eq!(
        resolve(&state, choose(id, 2, "sleight-of-hand")).unwrap_err(),
        "SPELL_MATERIAL_COMPONENT_REQUIRED"
    );
    state["players"][0]["inventory"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"book","catalog_id":"phb_2014:equipment:book","quantity":1}));
    let after = apply(&state, choose(id, 2, "sleight-of-hand"));
    assert_eq!(skill(&after, "sleight-of-hand")["multiplier"], 1);
    assert_eq!(after["players"][0]["inventory"][1]["quantity"], 1);
    assert_eq!(
        resolve(&after, choose(id, 2, "sleight-of-hand")).unwrap_err(),
        "BORROWED_KNOWLEDGE_SKILL_ALREADY_PROFICIENT"
    );
    let second = apply(&after, choose(id, 2, "nature"));
    assert_eq!(skill(&second, "sleight-of-hand")["multiplier"], 0);
    assert_eq!(skill(&advance(&second, 59), "nature")["multiplier"], 1);
    assert_eq!(skill(&advance(&second, 60), "nature")["multiplier"], 0);
}

#[test]
fn skill_empowerment_doubles_only_an_existing_proficiency_until_concentration_ends() {
    let id = "skill-empowerment";
    let mut state = scene("wizard", &[id]);
    let c = choose(id, 5, "sleight-of-hand");
    assert_eq!(
        resolve(&state, c.clone()).unwrap_err(),
        "SKILL_EMPOWERMENT_REQUIRES_PROFICIENCY"
    );
    state["players"][0]["backgroundSkillProficiencies"] = json!(["sleight-of-hand"]);
    let after = apply(&state, c.clone());
    assert_eq!(skill(&after, "sleight-of-hand")["bonus"], 8);
    assert!(resolve(&after, c.clone()).is_err());
    assert_eq!(skill(&advance(&after, 60), "sleight-of-hand")["bonus"], 4);
    state["players"][0]["skillExpertiseIds"] = json!(["sleight-of-hand"]);
    assert_eq!(
        resolve(&state, c).unwrap_err(),
        "SKILL_EMPOWERMENT_EXPERTISE_BLOCKED"
    );
}

#[test]
fn protection_halves_only_selected_type_for_one_hour() {
    let id = "protection-from-energy";
    let state = scene("cleric", &[id]);
    let damage = |s: &Value, kind: &str| {
        sk_rules::damage::damage_payload(
            s,
            "hero",
            Some(&json!(11)),
            Some(&json!(kind)),
            None,
            None,
        )
        .unwrap()["applied_amount"]
            .clone()
    };
    for kind in ["acid", "cold", "fire", "lightning", "thunder"] {
        let after = apply(&state, choose(id, 3, kind));
        assert_eq!(damage(&after, kind), 5);
        assert_eq!(damage(&after, "poison"), 11);
        assert_eq!(damage(&advance(&after, 59), kind), 5);
        assert_eq!(damage(&advance(&after, 60), kind), 11);
        let interrupted = apply(
            &after,
            json!({"command_type":"EndConcentration","command_id":"end"}),
        );
        assert_eq!(damage(&interrupted, kind), 11);
    }
    assert_eq!(
        resolve(&state, choose(id, 3, "force")).unwrap_err(),
        "SPELL_OPTION_REQUIRED"
    );
}

#[test]
fn heroism_suppresses_fear_only_while_active_and_keeps_unrelated_hits() {
    let id = "heroism";
    let mut state = scene("bard", &[id]);
    state["mechanics"]["conditions"]["hero"] = json!([{"id":"frightened","source_actor":"foe","effect_id":"fear","timing_version":2,"expires_at_seconds":120}]);
    state["mechanics"]["temporary_hp"]["hero"] = json!(2);
    let after = apply(&state, cast(id, "hero", 1));
    assert!(active(&after, "heroism"));
    assert!(active(&after, "frightened"));
    assert!(!sk_rules::checks::saves::frightened_source_in_sight(
        &after, "hero"
    ));
    let event = json!({"event_type":"ConditionAdded","actor_id":"foe","target_ids":["hero"],"payload":{"condition":"frightened","source_actor":"foe"}});
    assert_eq!(
        sk_rules::damage::without_immune_conditions(&after, &json!({"actor_id":"foe"}), &[event])
            [0]["event_type"],
        "ConditionImmunityResolved"
    );
    assert_eq!(after["mechanics"]["temporary_hp"]["hero"], 2);
    let expired = advance(&after, 1);
    assert!(!active(&expired, "heroism"));
    assert!(sk_rules::checks::saves::frightened_source_in_sight(
        &expired, "hero"
    ));
    state["mechanics"]["conditions"]["hero"][0]["expires_at_seconds"] = json!(30);
    assert!(!active(
        &advance(&apply(&state, cast(id, "hero", 1)), 1),
        "frightened"
    ));
    assert_eq!(expired["mechanics"]["temporary_hp"]["hero"], 2);
}

#[test]
fn resistance_is_optional_and_expires_once() {
    let id = "resistance";
    let state = scene("cleric", &[id]);
    let after = apply(&state, cast(id, "hero", 0));
    assert!(active(&after, "resistance-d4"));
    let save = json!({"command_type":"MakeSavingThrow","command_id":"save","ability":"wis","difficulty":25});
    assert_eq!(resolve(&after, save.clone()).unwrap_err(), "PENDING");
    let dex = json!({"command_type":"MakeSavingThrow","command_id":"dex","ability":"dex","difficulty":24});
    assert_eq!(
        resolve_with_choice(&after, dex.clone(), Some("after")).unwrap_err(),
        "PENDING"
    );
    for mode in ["before-roll", "after-use", "after-skip", "decline"] {
        let used = matches!(mode, "before-roll" | "after-use");
        let events = resolve_with_choice(&after, dex.clone(), Some(mode)).unwrap();
        let result = events
            .iter()
            .find(|e| e["event_type"] == "SavingThrowResolved")
            .unwrap();
        assert_eq!(result["payload"]["total"], if used { 25 } else { 21 });
        assert_eq!(result["payload"]["success"], used);
        let replay = replay_events(&after, &events).unwrap();
        assert_eq!(active(&replay, "resistance-d4"), !used);
        assert_eq!(replay["mechanics"]["concentration"]["hero"].is_null(), used);
    }
    let expired = advance(&after, 1);
    assert!(!active(&expired, "resistance-d4"));
    assert!(resolve(&expired, save).is_ok());
}

#[test]
fn bless_extra_targets_bonus_and_concentration() {
    let mut state = scene("cleric", &["bless"]);
    let mut fourth = state["players"][1].clone();
    fourth["id"] = json!("third");
    fourth["x"] = json!(4);
    state["players"].as_array_mut().unwrap().push(fourth);
    let mut c = cast("bless", "hero", 1);
    c["target_ids"] = json!(["hero", "ally", "foe", "third"]);
    assert_eq!(
        resolve(&state, c.clone()).unwrap_err(),
        "TOO_MANY_SPELL_TARGETS"
    );
    c["slot_level"] = json!(2);
    c["casting_resource"] = json!("spell_slots_2");
    let after = apply(&state, c);
    assert!(active(&after, "bless-d4"));
    for id in ["hero", "ally", "foe", "third"] {
        assert!(sk_core::game::conditions(&after, id)
            .iter()
            .any(|e| e["id"] == "bless-d4"));
    }
    let save = json!({"command_type":"MakeSavingThrow","command_id":"save","ability":"wis","difficulty":25});
    let events = resolve(&after, save).unwrap();
    assert!(events
        .iter()
        .any(|e| e["payload"]["purpose"] == "spell:bless:saving-throw"));
    assert!(!active(&advance(&after, 1), "bless-d4"));
}

#[test]
fn willing_targets_get_a_choice_before_the_spell_is_paid() {
    for (class, id, slot, option) in [
        ("cleric", "resistance", 0, ""),
        ("cleric", "protection-from-energy", 3, "acid"),
        ("wizard", "skill-empowerment", 5, "acrobatics"),
        ("bard", "heroism", 1, ""),
    ] {
        let mut state = scene(class, &[id]);
        state["players"][1]["classSkillProficiencies"] = json!(["acrobatics"]);
        let mut c = cast(id, "ally", slot);
        if !option.is_empty() {
            c["spell_option"] = json!(option);
        }
        let events = resolve(&state, c).unwrap();
        assert!(
            events
                .iter()
                .any(|e| e["event_type"] == "ReactionWindowOpened"
                    && e["payload"]["trigger"] == "spell-consent"
                    && e["payload"]["actor_id"] == "ally"),
            "{id}"
        );
        assert!(!events.iter().any(|e| matches!(
            e["event_type"].as_str(),
            Some("ResourceSpent" | "SpellCast" | "ConditionAdded")
        )));
    }
}

#[test]
fn vitality_follows_caster_reaches_citizens_and_expires_after_ten_pulses() {
    let id = "aura-of-vitality";
    let mut state = scene("paladin", &[id]);
    state["scene"]["location"] = json!("Штормберг");
    state["scene"]["location_id"] = json!("astohan-stormberg");
    state["social"]["npcs"] = json!([{"id":"citizen","name":"Житель","visibility":"party","location":"Штормберг","available":true}]);
    state["npc_world"] = json!({"schema_version":3,"placements":[{"npc_id":"citizen","location_id":"astohan-stormberg","x":4,"y":1}],"vitals":{"citizen":{"hp":2,"max_hp":50,"alive":true}}});
    let mut after = apply(&state, cast(id, "hero", 3));
    let pulse = |i: i64, target: &str| json!({"command_type":"UseCombatAction","command_id":format!("pulse-{i}"),"action_id":"aura-of-vitality-heal","target_id":target});
    after = apply(&after, pulse(0, "citizen"));
    assert_eq!(after["npc_world"]["vitals"]["citizen"]["hp"], 14);
    after["mechanics"]["positions"]["hero"] = json!({"x":10,"y":1});
    assert_eq!(
        resolve(&after, pulse(1, "ally")).unwrap_err(),
        "TARGET_OUT_OF_RANGE"
    );
    after["mechanics"]["positions"]["hero"] = json!({"x":8,"y":1});
    for i in 1..10 {
        after = apply(&after, pulse(i, "ally"));
    }
    assert_eq!(after["players"][1]["hp"], 5 + 9 * 12);
    assert_eq!(
        after["mechanics"]["resources"]["hero"]["spell_slots_3"]["current"],
        1
    );
    assert_eq!(after["mechanics"]["world_time"]["elapsed_minutes"], 1);
    assert!(resolve(&after, pulse(10, "ally")).is_err());
}

#[test]
fn beacon_has_no_twelve_target_cap_and_applies_to_saves_and_healing() {
    let id = "beacon-of-hope";
    let mut state = scene("cleric", &[id]);
    let mut targets = vec!["hero".to_string(), "ally".to_string()];
    for i in 0..11 {
        let name = format!("actor-{i}");
        targets.push(name.clone());
        state["enemies"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":name,"hp":5,"maxHp":10,"alive":true,"x":i%6,"y":if i<6 {0}else{2}}));
    }
    let mut c = cast(id, "hero", 3);
    c["target_ids"] = json!(targets);
    let mut after = apply(&state, c);
    for target in &targets {
        assert!(sk_core::game::conditions(&after, target)
            .iter()
            .any(|e| e["id"] == id));
    }
    let save = |ability: &str| {
        sk_rules::conditions::save_advantage_condition_for(&after, "hero", Some(&json!(ability)))
    };
    assert!(save("wis").is_some());
    assert!(save("dex").is_none());
    after["players"][1]["hp"] = json!(0);
    let mut dice = ServiceDice::new(DiceService::deterministic(Rolls(false), "death"));
    let death = sk_rules::death::death_saving_throw_at_turn_start(
        &after,
        &json!({"actor_id":"ally"}),
        "ally",
        &mut dice,
    )
    .unwrap();
    assert_eq!(death.rolls[0]["mode"], "advantage");
    let healing = sk_rules::damage::resolved_healing_roll(
        &after,
        "hero",
        Some(&json!("2d8+3")),
        Some(&json!(5)),
    );
    assert_eq!(healing["amount"], 19);
    assert!(!active(&advance(&after, 1), id));
}

#[test]
fn beacon_maximizes_potion_and_hit_die_even_on_minimum_rolls() {
    let id = "beacon-of-hope";
    let mut state = scene("cleric", &[id]);
    state["players"][0]["inventory"]
        .as_array_mut()
        .unwrap()
        .push(json!(sk_items::item_catalog::materialize_catalog_item(
            "srd_5_2_1:potion-of-healing",
            Some(&json!({"id":"potion","quantity":1}))
        )));
    state["mechanics"]["world_time"] = json!({"elapsed_minutes":60});
    let after = apply(&state, cast(id, "hero", 3));
    for (mut input, expected_potion, expected_die) in [(state, 104, 102), (after, 110, 109)] {
        let drink = json!({"command_type":"UseItem","command_id":"drink","target_id":"hero","item_id":"potion"});
        assert_eq!(apply(&input, drink)["players"][0]["hp"], expected_potion);
        input["mechanics"]["resting"]["hero"] =
            json!({"schema_version":2,"kind":"short","rest_id":"rest","started_at_minutes":0});
        assert_eq!(
            apply(
                &input,
                json!({"command_type":"SpendHitPointDie","command_id":"die","rest_id":"rest"})
            )["players"][0]["hp"],
            expected_die
        );
    }
}

#[test]
fn heroism_renews_on_turn_start_and_loses_only_its_own_hits() {
    let mut state = scene("bard", &["heroism"]);
    state["mechanics"]["combat"] = json!({"active":true,"round":1,"active_index":0,"initiative":[{"actor_id":"hero","total":10}],"action_economy":{"hero":{"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0}}});
    let after = apply(&state, cast("heroism", "hero", 1));
    assert!(after["mechanics"]["temporary_hp"]["hero"].is_null());
    let next = apply(
        &after,
        json!({"command_type":"EndTurn","command_id":"turn"}),
    );
    assert_eq!(next["mechanics"]["temporary_hp"]["hero"], 3);
    let ended = apply(
        &next,
        json!({"command_type":"EndConcentration","command_id":"end"}),
    );
    assert!(ended["mechanics"]["temporary_hp"]["hero"].is_null());
}

#[test]
fn aid_raises_current_and_maximum_without_stacking() {
    let state = scene("cleric", &["aid"]);
    for slot in 2..=6 {
        let mut c = cast("aid", "hero", slot);
        c["target_ids"] = json!(["hero", "ally", "foe"]);
        let after = apply(&state, c.clone());
        let bonus = 5 * (slot - 1);
        assert_eq!(after["players"][1]["hp"], 5 + bonus);
        assert_eq!(after["players"][1]["maxHp"], 150 + bonus);
        assert_eq!(after["enemies"][0]["hp"], 8 + bonus);
        c["command_id"] = json!("repeat-aid");
        let repeated = apply(&after, c);
        assert_eq!(repeated["players"][1]["hp"], 5 + bonus);
        assert_eq!(repeated["players"][1]["maxHp"], 150 + bonus);
    }
}

#[test]
fn death_ward_expires_after_eight_hours_and_only_works_once() {
    let state = scene("cleric", &["death-ward"]);
    let after = apply(&state, cast("death-ward", "hero", 4));
    let damage = |s: &Value| {
        sk_rules::damage::damage_payload(
            s,
            "hero",
            Some(&json!(100)),
            Some(&json!("force")),
            None,
            None,
        )
        .unwrap()
    };
    let before = advance(&after, 479);
    let protected = damage(&before);
    assert_eq!(protected["hp_after"], 1);
    let spent=replay_events(&before,&[json!({"event_type":"DamageApplied","actor_id":"foe","target_ids":["hero"],"payload":protected})]).unwrap();
    assert_eq!(damage(&spent)["hp_after"], 0);
    assert_eq!(damage(&advance(&after, 480))["hp_after"], 0);
}

#[test]
fn enhance_ability_affects_only_matching_checks_and_requires_concentration() {
    let id = "enhance-ability";
    let state = scene("cleric", &[id]);
    for key in ["str", "dex", "con", "int", "wis", "cha"] {
        let after = apply(&state, choose(id, 2, key));
        assert!(sk_rules::conditions::check_advantage_condition_for(
            &after,
            "hero",
            Some(&json!(key))
        )
        .is_some());
        assert!(sk_rules::conditions::save_advantage_condition_for(
            &after,
            "hero",
            Some(&json!(key))
        )
        .is_none());
        assert!(!active(&advance(&after, 60), &format!("enhanced-{key}")));
    }
}

#[test]
fn guidance_bonus_is_not_reused_for_another_check() {
    let state = scene("cleric", &["guidance"]);
    let after = apply(&state, cast("guidance", "hero", 0));
    let check = json!({"command_type":"MakeAbilityCheck","command_id":"check","ability":"dex","difficulty":20});
    let events = resolve(&after, check.clone()).unwrap();
    assert!(events
        .iter()
        .any(|e| e["payload"]["purpose"] == "spell:guidance"));
    let spent = replay_events(&after, &events).unwrap();
    assert!(!active(&spent, "guidance-d4"));
    assert!(!resolve(&spent, check)
        .unwrap()
        .iter()
        .any(|e| e["payload"]["purpose"] == "spell:guidance"));
}

#[test]
fn restoration_selects_one_visible_source_and_rejects_a_guessed_enemy_effect() {
    let id = "lesser-restoration";
    for kind in ["diseased", "poisoned", "paralyzed", "blinded", "deafened"] {
        let mut state = scene("cleric", &[id]);
        state["mechanics"]["conditions"]["hero"] =
            json!([{"id":kind,"effect_id":"one"},{"id":kind,"effect_id":"two"}]);
        assert_eq!(
            resolve(&state, choose(id, 2, kind)).unwrap_err(),
            "RESTORATION_EFFECT_AMBIGUOUS"
        );
        let c = choose(id, 2, &format!("{kind}@two"));
        let after = apply(&state, c.clone());
        let left = sk_core::game::conditions(&after, "hero");
        assert_eq!(left.len(), 1);
        assert_eq!(left[0]["effect_id"], "one");
        assert_eq!(
            resolve(&after, c.clone()).unwrap_err(),
            "RESTORATION_EFFECT_NOT_FOUND"
        );
        let mut enemy = c;
        enemy["target_id"] = json!("foe");
        state["enemies"][0]["x"] = json!(1);
        state["enemies"][0]["y"] = json!(2);
        for effect in ["two", "other"] {
            state["mechanics"]["conditions"]["foe"] = json!([{"id":kind,"effect_id":effect}]);
            assert_eq!(
                resolve(&state, enemy.clone()).unwrap_err(),
                "RESTORATION_EFFECT_NOT_FOUND"
            );
        }
    }
}

#[test]
fn poison_protection_selects_or_rolls_one_source_then_resists_for_an_hour() {
    let id = "protection-from-poison";
    let mut state = scene("cleric", &[id]);
    state["mechanics"]["conditions"]["hero"] =
        json!([{"id":"poisoned","effect_id":"one"},{"id":"poisoned","effect_id":"two"}]);
    let damage = |s: &Value, kind: &str| {
        sk_rules::damage::damage_payload(
            s,
            "hero",
            Some(&json!(11)),
            Some(&json!(kind)),
            None,
            None,
        )
        .unwrap()["applied_amount"]
            .clone()
    };
    for (choice, remaining) in [(Some("poisoned@one"), "two"), (None, "one")] {
        let c = choice.map_or_else(|| cast(id, "hero", 2), |name| choose(id, 2, name));
        let events = resolve(&state, c).unwrap();
        assert_eq!(events.iter().any(|e|e["payload"]["purpose"]=="spell_poison_selection:protection-from-poison"),choice.is_none());
        let after = replay_events(&state, &events).unwrap();
        let poisons: Vec<_> = sk_core::game::conditions(&after, "hero")
            .iter()
            .filter(|entry| entry["id"] == "poisoned")
            .collect();
        assert_eq!(poisons.len(), 1);
        assert_eq!(poisons[0]["effect_id"], remaining);
        assert_eq!(damage(&after, "poison"), 5);
        assert_eq!(damage(&after, "acid"), 11);
        assert!(sk_rules::conditions::save_advantage_against_condition_for(
            &after,
            "hero",
            Some(&json!("poisoned")),
            None
        )
        .is_some());
        assert_eq!(damage(&advance(&after, 60), "poison"), 11);
    }
    assert_eq!(
        resolve(&state, choose(id, 2, "poisoned@missing")).unwrap_err(),
        "RESTORATION_EFFECT_NOT_FOUND"
    );
}

#[test]
fn greater_restoration_spends_dust_only_for_a_real_choice_and_remove_curse_ends_all_curses() {
    let id = "greater-restoration";
    let mut state = scene("cleric", &[id, "remove-curse"]);
    state["mechanics"]["conditions"]["hero"] = json!([{"id":"hexed:foe","spell_id":"hex","effect_id":"curse-one"},{"id":"bestow-curse:attack","spell_id":"bestow-curse","effect_id":"curse-two"},{"id":"poisoned","effect_id":"unrelated"}]);
    let choice = choose(id, 5, "curse@curse-one");
    assert_eq!(
        resolve(&state, choice.clone()).unwrap_err(),
        "SPELL_MATERIAL_COMPONENT_REQUIRED"
    );
    state["players"][0]["inventory"]
        .as_array_mut()
        .unwrap()
        .push(sk_items::item_catalog::materialize_catalog_item(
            "srd_5_2_1:material-diamond-dust-100gp",
            Some(&json!({"id":"dust","quantity":1})),
        ));
    assert_eq!(
        resolve(&state, choose(id, 5, "curse@missing")).unwrap_err(),
        "RESTORATION_EFFECT_NOT_FOUND"
    );
    let one = apply(&state, choice);
    assert!(!active(&one, "hexed:foe"));
    assert!(active(&one, "bestow-curse:attack"));
    assert!(!one["players"][0]["inventory"]
        .as_array()
        .unwrap()
        .iter()
        .any(|it| it["id"] == "dust" && it["quantity"] == 1));
    let all = apply(&state, cast("remove-curse", "hero", 3));
    assert!(!active(&all, "hexed:foe"));
    assert!(!active(&all, "bestow-curse:attack"));
    assert!(active(&all, "poisoned"));
}

#[test]
fn gentle_repose_pauses_the_revival_window_but_does_not_replace_diamonds() {
    let mut state = scene("cleric", &["revivify", "gentle-repose"]);
    state["players"][1]["hp"] = json!(0);
    let death = json!({"event_type":"HeroDied","target_ids":["ally"],"event_schema_version":2,"payload":{"death_clock_version":1}});
    let dead = replay_events(&state, &[death]).unwrap();
    let protected = apply(&dead, cast("gentle-repose", "ally", 2));
    let mut delayed = advance(&protected, 120);
    let revive = cast("revivify", "ally", 3);
    assert_eq!(
        resolve(&delayed, revive.clone()).unwrap_err(),
        "SPELL_MATERIAL_COMPONENT_REQUIRED"
    );
    let gems = sk_items::item_catalog::materialize_catalog_item(
        "srd_5_2_1:diamond-50gp",
        Some(&json!({"id":"gems","quantity":6})),
    );
    delayed["players"][0]["inventory"]
        .as_array_mut()
        .unwrap()
        .push(gems.clone());
    let mut late = advance(&dead, 2);
    late["players"][0]["inventory"]
        .as_array_mut()
        .unwrap()
        .push(gems);
    assert!(resolve(&late, revive.clone()).is_err());
    let after = apply(&delayed, revive);
    assert_eq!(after["players"][1]["hp"], 1);
    assert!(!after["players"][0]["inventory"]
        .as_array()
        .unwrap()
        .iter()
        .any(|it| it["id"] == "gems" && it["quantity"] == 6));
}
