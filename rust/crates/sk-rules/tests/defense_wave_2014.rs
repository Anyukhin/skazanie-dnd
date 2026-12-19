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
        Ok(if maximum == 20 {
            self.0.next().expect("лишний бросок к20")
        } else {
            maximum
        })
    }
}

fn scene(class: &str, spell: &str) -> Value {
    let cells: Vec<_> = (0..60)
        .map(|i| json!({"x":i%20,"y":i/20,"type":"floor","revealed":true}))
        .collect();
    let actor = |id: &str, x: i64| {
        json!({
            "id":id,"character":id,"characterClass":class,"level":if class=="warlock"{5}else{12},"x":x,"y":1,
            "hp":80,"maxHp":80,"armor":12,"speed":30,"proficiency":4,
            "abilities":{"str":10,"dex":14,"con":14,"int":18,"wis":18,"cha":18},
            "inventory":[{"id":format!("pouch-{id}"),"catalog_id":"srd_5_2_1:component-pouch","quantity":1}],
            "knownSpellIds":[spell],"preparedSpellIds":[spell]
        })
    };
    let mut slots = json!({"pact_slots":{"current":2,"max":2}});
    for level in 1..=6 {
        slots[format!("spell_slots_{level}")] = json!({"current":2,"max":2});
    }
    normalize_campaign_state(&json!({
        "sessionCode":"WARD","ruleset_id":"dnd_5e_2014","ruleset_version":"2014.1.0","engine_mode":"enforce",
        "activePlayerId":"hero","partyMemberIds":["hero","ally","other"],
        "players":[actor("hero",7),actor("ally",8),actor("other",6)],
        "enemies":[{"id":"foe","x":9,"y":1,"hp":100,"maxHp":100,"armor":12,"alive":true,"abilities":{"dex":12}}],
        "scene":{"turn":1,"cells":cells},"mechanics":{"resources":{"hero":slots,"ally":slots}}
    })).unwrap()
}
fn resolve(state: &Value, mut cmd: Value, dice: &[i64]) -> Result<Vec<Value>, Halt> {
    if cmd.get("actor_id").is_none() {
        cmd["actor_id"] = json!("hero");
    }
    cmd["server_authoritative"] = json!(true);
    let mut rng = ServiceDice::new(DiceService::deterministic(
        Rolls(dice.to_vec().into_iter()),
        "ward",
    ));
    let mut ids = sequence_uuids("ward");
    let context = Context::from_json(&json!({"isAdmin":true,"serverAuthoritativeCombat":true}));
    match api::resolve_command(&cmd, state, &mut rng, &context, &mut ids)? {
        Outcome::Committed(result) => Ok(result.events),
        Outcome::Pending { resolved, .. } => Ok(resolved.events),
    }
}
fn step(state: &mut Value, cmd: Value, dice: &[i64]) -> Vec<Value> {
    let events = resolve(state, cmd.clone(), dice).unwrap_or_else(|e| panic!("{cmd}: {e:?}"));
    *state = replay_events(state, &events).unwrap();
    events
}
fn cast(id: &str, slot: i64, target: &str) -> Value {
    json!({"command_type":"CastSpell","spell_id":id,"command_id":format!("cast-{id}"),"slot_level":slot,"target_id":target})
}
fn defend(class: &str, id: &str, slot: i64, seconds: i64) -> Value {
    let mut state = scene(class, id);
    let original = state.clone();
    let events = step(&mut state, cast(id, slot, "hero"), &[]);
    assert_eq!(replay_events(&original, &events).unwrap(), state);
    assert_eq!(
        state["mechanics"]["resources"]["hero"][if class == "warlock" {
            "pact_slots".to_string()
        } else {
            format!("spell_slots_{slot}")
        }]["current"],
        1
    );
    let effect = sk_core::game::conditions(&state, "hero")
        .iter()
        .find(|c| c["spell_id"] == id)
        .unwrap_or_else(|| panic!("{id}: {events:?}"));
    assert_eq!(
        effect["expires_at_seconds"].as_i64().unwrap()
            - effect["started_at_seconds"].as_i64().unwrap(),
        seconds
    );
    state
}
fn ac(state: &Value) -> f64 {
    sk_rules::damage::effective_armor_class(state, sk_core::game::find_actor(state, "hero"), "hero")
        .unwrap()
}
fn damage(state: &Value, id: &str, kind: &str) -> Value {
    sk_rules::damage::damage_payload(state, id, Some(&json!(9)), Some(&json!(kind)), None, None)
        .unwrap()
}
fn dismiss(state: &mut Value, spell: &str) {
    let actions = sk_rules::derived::combat_actions(Some(state), &state["players"][0]);
    let card = actions
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["effect"]["kind"] == "dismiss-defense" && a["effect"]["spell_id"] == spell)
        .unwrap();
    let cmd = json!({"command_type":"UseCombatAction","command_id":"dismiss","action_id":card["id"],"target_id":"hero"});
    step(state, cmd.clone(), &[]);
    assert!(resolve(state, cmd, &[]).is_err());
    assert!(sk_core::game::conditions(state, "hero")
        .iter()
        .all(|c| c["spell_id"] != spell));
}
#[test]
fn mage_armor_allows_a_shield_but_no_body_armor() {
    let mut state = defend("wizard", "mage-armor", 1, 28800);
    assert_eq!(ac(&state), 15.);
    let mut ended = state.clone();
    dismiss(&mut ended, "mage-armor");
    assert!(ac(&ended) < 15.);
    let armor =
        json!({"id":"mail","catalog_id":"srd_5_2_1:leather-armor","equipped":true,"quantity":1});
    state["players"][0]["inventory"]
        .as_array_mut()
        .unwrap()
        .push(armor);
    assert_eq!(
        resolve(&state, cast("mage-armor", 1, "hero"), &[])
            .unwrap_err()
            .code(),
        Some("SPELL_TARGET_ARMORED")
    );
    step(
        &mut state,
        json!({"command_type":"ApplyDamage","target_id":"hero","command_id":"worn","amount":1,"damage_type":"fire"}),
        &[],
    );
    assert!(!sk_core::game::has_condition(&state, "hero", "mage-armor"));
    let mut shield = scene("wizard", "mage-armor");
    shield["players"][0]["inventory"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"shield","catalog_id":"srd_5_2_1:shield","equipped":true,"quantity":1}));
    step(&mut shield, cast("mage-armor", 1, "hero"), &[]);
    assert_eq!(ac(&shield), 17.);
}
#[test]
fn barkskin_applies_after_bonuses_and_faith_adds_two() {
    let mut state = defend("druid", "barkskin", 2, 3600);
    assert_eq!(ac(&state), 16.);
    state["mechanics"]["conditions"]["hero"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"shield-of-faith"}));
    assert_eq!(ac(&state), 16.);
    state["players"][0]["armor"] = json!(17);
    assert_eq!(ac(&state), 19.);
    let state = defend("cleric", "shield-of-faith", 1, 600);
    assert_eq!(ac(&state), 14.);
}
#[test]
fn intellect_fortress_scales_and_checks_each_pair_and_sight() {
    let mut state = defend("wizard", "intellect-fortress", 3, 3600);
    for ability in ["str", "dex", "con", "int", "wis", "cha"] {
        assert_eq!(
            sk_rules::conditions::save_advantage_condition_for(
                &state,
                "hero",
                Some(&json!(ability))
            )
            .is_some(),
            matches!(ability, "int" | "wis" | "cha")
        );
    }
    assert_eq!(damage(&state, "hero", "psychic")["applied_amount"], 4);
    assert_eq!(damage(&state, "hero", "fire")["applied_amount"], 9);
    state = scene("wizard", "intellect-fortress");
    let mut cmd = cast("intellect-fortress", 4, "ally");
    cmd["target_ids"] = json!(["ally", "other"]);
    state["mechanics"]["positions"]["other"]["x"] = json!(1);
    assert_eq!(
        resolve(&state, cmd.clone(), &[]).unwrap_err().code(),
        Some("SPELL_TARGETS_TOO_FAR_APART")
    );
    state["mechanics"]["positions"]["other"]["x"] = json!(2);
    state["mechanics"]["conditions"]["hero"] = json!([{"id":"blinded"}]);
    assert_eq!(
        resolve(&state, cmd.clone(), &[]).unwrap_err().code(),
        Some("SPELL_TARGET_REQUIRES_SIGHT")
    );
    state["mechanics"]["conditions"]["hero"] = json!([]);
    step(&mut state, cmd, &[]);
    for target in ["ally", "other"] {
        assert_eq!(damage(&state, target, "psychic")["applied_amount"], 4);
    }
}
#[test]
fn blur_respects_special_senses_at_their_actual_distance() {
    use sk_rules::checks::saves::{condition_attack_modifiers, AttackConditionOptions};
    let mut state = defend("wizard", "blur", 2, 60);
    let blurred = |s: &Value, feet: f64| {
        condition_attack_modifiers(
            s,
            "foe",
            "hero",
            AttackConditionOptions {
                distance_feet: Some(feet),
                ..Default::default()
            },
        )
        .disadvantage
        .contains(&"target:blurred".to_string())
    };
    assert!(blurred(&state, 10.));
    for sense in ["blindsight_ft", "truesight_ft"] {
        state["enemies"][0]["senses"] = json!({(sense):10});
        assert!(!blurred(&state, 10.));
        assert!(blurred(&state, 15.));
    }
}
fn fight(state: &mut Value) {
    let economy = json!({"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0});
    state["mechanics"]["combat"] = json!({"active":true,"round":1,"active_index":0,
        "initiative":[{"actor_id":"hero","total":20},{"actor_id":"ally","total":12},{"actor_id":"foe","total":10}],
        "action_economy":{"hero":economy,"ally":economy,"foe":economy}});
}
fn advance(state: &Value, seconds: i64) -> Value {
    apply_game_event(state,&json!({"event_type":"TimeAdvanced","payload":{"clock_version":2,"elapsed_seconds":seconds}})).unwrap()
}
fn opponent(state: &mut Value, attack: &str) {
    fight(state);
    state["players"][0]["characterClass"] = json!("wizard");
    state["players"][0]["knownSpellIds"] = json!([attack]);
    state["players"][0]["preparedSpellIds"] = json!([attack]);
    state["mechanics"]["positions"]["foe"] = json!({"x":7,"y":2});
    state["mechanics"]["conditions"]["foe"] = state["mechanics"]["conditions"]["hero"].take();
    state["mechanics"]["conditions"]["hero"] = json!([]);
    for c in state["mechanics"]["conditions"]["foe"]
        .as_array_mut()
        .unwrap()
    {
        c["source_actor"] = json!("foe");
    }
    if let Some(hp) = state["mechanics"]["temporary_hp"].get("hero").cloned() {
        state["mechanics"]["temporary_hp"]["foe"] = hp;
        state["mechanics"]["temporary_hp"]["hero"] = json!(0);
    }
}
#[test]
fn duplicates_intercept_spell_attacks_preserve_deadline_and_can_be_dismissed() {
    let original = defend("wizard", "mirror-image", 2, 60);
    dismiss(&mut original.clone(), "mirror-image");
    for (count, threshold) in [(3, 6), (2, 8), (1, 11)] {
        for roll in [threshold - 1, threshold] {
            let mut state = advance(&original, 14);
            opponent(&mut state, "shocking-grasp");
            state["mechanics"]["conditions"]["foe"][0]["id"] =
                json!(format!("mirror-image:{count}"));
            let events = step(&mut state, cast("shocking-grasp", 0, "foe"), &[17, roll]);
            let intercepted = roll == threshold;
            assert_eq!(
                events
                    .iter()
                    .any(|e| e["payload"]["mirror_image_intercepted"] == true),
                intercepted
            );
            assert_eq!(state["enemies"][0]["hp"] == 100, intercepted);
            if intercepted && count > 1 {
                assert!(sk_core::game::has_condition(
                    &state,
                    "foe",
                    &format!("mirror-image:{}", count - 1)
                ));
                assert!(sk_core::game::conditions(&advance(&state, 46), "foe").is_empty());
            }
        }
    }
    let mut state = original.clone();
    opponent(&mut state, "shocking-grasp");
    state["players"][0]["senses"] = json!({"truesight_ft":10});
    let events = step(&mut state, cast("shocking-grasp", 0, "foe"), &[17]);
    assert!(events
        .iter()
        .all(|e| e["payload"]["purpose"] != "spell:mirror-image:intercept"));
    assert!(sk_core::game::has_condition(
        &state,
        "foe",
        "mirror-image:3"
    ));
}
#[test]
fn fire_shield_illuminates_resists_and_retaliates_for_each_option() {
    for (option, resist, retaliation) in [("warm", "cold", "fire"), ("chill", "fire", "cold")] {
        let mut state = scene("wizard", "fire-shield");
        let mut cmd = cast("fire-shield", 4, "hero");
        assert!(resolve(&state, cmd.clone(), &[]).is_err());
        cmd["spell_option"] = json!(option);
        step(&mut state, cmd, &[]);
        assert!(sk_rules::spells::illumination::removes_night_penalty(
            &state, "ally"
        ));
        assert_eq!(damage(&state, "hero", resist)["applied_amount"], 4);
        assert_eq!(damage(&state, "hero", retaliation)["applied_amount"], 9);
        dismiss(&mut state.clone(), "fire-shield");
        assert!(sk_core::game::conditions(&advance(&state, 600), "hero").is_empty());
        opponent(&mut state, "shocking-grasp");
        let events = step(&mut state, cast("shocking-grasp", 0, "foe"), &[17]);
        assert!(events.iter().any(|e| e["payload"]["retaliation"] == true
            && e["payload"]["damage_type"] == retaliation
            && e["payload"]["raw_amount"] == 16));
        assert_eq!(state["players"][0]["hp"], 64);
    }
}
#[test]
fn agathys_tracks_only_its_own_temporary_hp() {
    let mut state = defend("warlock", "armor-of-agathys", 3, 3600);
    assert_eq!(state["mechanics"]["temporary_hp"]["hero"], 15);
    assert_eq!(
        advance(&state, 3599)["mechanics"]["temporary_hp"]["hero"],
        15
    );
    assert_ne!(
        advance(&state, 3600)["mechanics"]["temporary_hp"]["hero"],
        15
    );
    let replaced=apply_game_event(&state,&json!({"event_type":"TemporaryHitPointsGranted","target_ids":["hero"],"payload":{"temporary_hp_before":15,"temporary_hp_after":18}})).unwrap();
    assert_eq!(
        advance(&replaced, 3600)["mechanics"]["temporary_hp"]["hero"],
        18
    );
    assert!(!sk_core::game::has_condition(
        &replaced,
        "hero",
        "armor-of-agathys:15"
    ));
    opponent(&mut state, "shocking-grasp");
    let events = step(&mut state, cast("shocking-grasp", 0, "foe"), &[17]);
    assert!(events.iter().any(|e| e["payload"]["retaliation"] == true
        && e["payload"]["damage_type"] == "cold"
        && e["payload"]["raw_amount"] == 15));
    assert_eq!(state["players"][0]["hp"], 65);
    assert!(!sk_core::game::has_condition(
        &state,
        "foe",
        "armor-of-agathys:15"
    ));
}
#[test]
fn aura_of_life_moves_blocks_maximum_loss_and_precedes_death_save() {
    let mut state = defend("cleric", "aura-of-life", 4, 600);
    assert_eq!(damage(&state, "hero", "necrotic")["applied_amount"], 4);
    assert_eq!(damage(&state, "foe", "necrotic")["applied_amount"], 9);
    state["mechanics"]["positions"]["ally"]["x"] = json!(13);
    assert_eq!(damage(&state, "ally", "necrotic")["applied_amount"], 4);
    state["mechanics"]["positions"]["ally"]["x"] = json!(14);
    assert_eq!(damage(&state, "ally", "necrotic")["applied_amount"], 9);
    state["mechanics"]["positions"]["ally"]["x"] = json!(8);
    let events = step(
        &mut state,
        json!({"command_type":"ReduceHitPointMaximum","command_id":"drain","target_id":"ally","amount":7}),
        &[],
    );
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "HitPointMaximumReductionPrevented"));
    fight(&mut state);
    state["players"][1]["hp"] = json!(0);
    let events = step(
        &mut state,
        json!({"command_type":"EndTurn","command_id":"next"}),
        &[],
    );
    assert_eq!(state["players"][1]["hp"], 1);
    assert!(events
        .iter()
        .all(|e| e["event_type"] != "DeathSavingThrowRolled"));
}
fn attacker_scene(defense: &str, spell: &str) -> Value {
    let mut state = scene(
        if defense == "hellish-rebuke" {
            "warlock"
        } else {
            "wizard"
        },
        defense,
    );
    fight(&mut state);
    let mut enemy = state["players"][0].clone();
    enemy["id"] = json!("foe");
    enemy["alive"] = json!(true);
    enemy["characterClass"] = json!("wizard");
    enemy["knownSpellIds"] = json!([spell]);
    enemy["preparedSpellIds"] = json!([spell]);
    enemy["x"] = json!(11);
    state["enemies"][0] = enemy;
    state["mechanics"]["positions"]["foe"] = json!({"x":11,"y":1});
    state["mechanics"]["resources"]["foe"] = state["mechanics"]["resources"]["hero"].clone();
    state["mechanics"]["combat"]["active_index"] = json!(2);
    state
}
fn incoming(defense: &str, spell: &str, slot: i64, rolls: &[i64]) -> Value {
    let mut state = attacker_scene(defense, spell);
    let mut cmd = cast(spell, slot, "hero");
    cmd["actor_id"] = json!("foe");
    let events = step(&mut state, cmd, rolls);
    assert!(
        events
            .iter()
            .any(|e| e["event_type"] == "ReactionWindowOpened"),
        "{events:?}"
    );
    state
}
fn answer(state: &mut Value, action: &str, slot: i64, dice: &[i64]) -> Vec<Value> {
    let id = state["mechanics"]["combat"]["reaction_window"]["id"].clone();
    step(
        state,
        json!({"command_type":"UseCombatAction","command_id":"respond","reaction_window_id":id,"action_id":action,"slot_level":slot}),
        dice,
    )
}
#[test]
fn shield_stops_trigger_and_magic_missiles_then_expires() {
    for (spell, slot, rolls) in [("fire-bolt", 0, vec![6]), ("magic-missile", 1, vec![])] {
        let mut state = incoming("shield", spell, slot, &rolls);
        let before = state.clone();
        let events = answer(&mut state, "cast:shield", 1, &[]);
        assert_eq!(replay_events(&before, &events).unwrap(), state);
        assert_eq!(state["players"][0]["hp"], 80);
        assert_eq!(
            state["mechanics"]["resources"]["hero"]["spell_slots_1"]["current"],
            1
        );
        assert_eq!(
            state["mechanics"]["combat"]["action_economy"]["hero"]["reaction"],
            false
        );
        assert_eq!(ac(&state), 17.);
        let next=apply_game_event(&state,&json!({"event_type":"TurnStarted","actor_id":"hero","target_ids":["hero"],"payload":{"active_index":0,"round":2}})).unwrap();
        assert_eq!(ac(&next), 12.);
    }
}
#[test]
fn absorb_elements_prevents_half_and_charges_next_melee_hit() {
    let mut state = incoming("absorb-elements", "fire-bolt", 0, &[14]);
    answer(&mut state, "cast:absorb-elements", 2, &[]);
    assert_eq!(state["players"][0]["hp"], 65);
    assert_eq!(damage(&state, "hero", "fire")["applied_amount"], 4);
    assert_eq!(
        state["mechanics"]["resources"]["hero"]["spell_slots_2"]["current"],
        1
    );
    state=apply_game_event(&state,&json!({"event_type":"TurnStarted","actor_id":"hero","target_ids":["hero"],"payload":{"active_index":0,"round":2}})).unwrap();
    assert_eq!(damage(&state, "hero", "fire")["applied_amount"], 9);
    state["players"][0]["knownSpellIds"] = json!(["shocking-grasp"]);
    state["players"][0]["preparedSpellIds"] = json!(["shocking-grasp"]);
    state["mechanics"]["positions"]["foe"] = json!({"x":7,"y":2});
    let events = step(&mut state, cast("shocking-grasp", 0, "foe"), &[14]);
    assert!(
        events.iter().any(|e| e["event_type"] == "DamageApplied"
            && e["payload"]["damage_type"] == "fire"
            && e["payload"]["raw_amount"] == 12),
        "{events:?}"
    );
    assert!(!sk_core::game::has_condition(
        &state,
        "hero",
        "absorbing-element-rider:fire"
    ));
}
#[test]
fn rebuke_rolls_a_save_with_upcast_damage() {
    let mut state = incoming("hellish-rebuke", "fire-bolt", 0, &[14]);
    let events = answer(&mut state, "cast:hellish-rebuke", 3, &[1]);
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "SpellSavingThrowResolved" && e["payload"]["saved"] == false));
    assert_eq!(state["enemies"][0]["hp"], 40);
}
#[test]
fn shield_can_be_cast_against_a_hit_even_when_it_cannot_stop_it() {
    for (roll, after) in [(18, 50), (20, 20)] {
        let mut state = incoming("shield", "fire-bolt", 0, &[roll]);
        let events = answer(&mut state, "cast:shield", 1, &[]);
        assert!(events
            .iter()
            .any(|e| e["event_type"] == "AttackResolved" && e["payload"]["hit"] == true));
        assert_eq!(state["players"][0]["hp"], after);
        assert_eq!(ac(&state), 17.);
    }
}
#[test]
fn willing_defenses_wait_before_spending_the_slot() {
    for (class, id, slot) in [
        ("wizard", "mage-armor", 1),
        ("druid", "barkskin", 2),
        ("wizard", "intellect-fortress", 3),
    ] {
        let state = scene(class, id);
        let mut cmd = cast(id, slot, "ally");
        cmd["actor_id"] = json!("hero");
        cmd["server_authoritative"] = json!(true);
        let mut random = ServiceDice::new(DiceService::deterministic(
            Rolls(vec![].into_iter()),
            "ward",
        ));
        let mut ids = sequence_uuids("ward");
        let ctx = Context::from_json(
            &json!({"allowedActorIds":["hero"],"spellConsentActors":["ally"],"serverAuthoritativeCombat":true}),
        );
        let result = api::resolve_command(&cmd, &state, &mut random, &ctx, &mut ids).unwrap();
        assert_eq!(result.prompt().unwrap().trigger, "spell-consent");
        assert!(result.resolved().events.iter().all(|e| !matches!(
            e["event_type"].as_str(),
            Some("ConditionAdded" | "ResourceSpent" | "SpellCast")
        )));
    }
}
#[test]
fn no_rebuke_without_sight_and_no_shield_without_components() {
    for (spell, condition) in [("hellish-rebuke", "blinded"), ("shield", "silenced")] {
        let mut state = attacker_scene(spell, "fire-bolt");
        state["mechanics"]["conditions"]["hero"] = json!([{"id":condition}]);
        let mut cmd = cast("fire-bolt", 0, "hero");
        cmd["actor_id"] = json!("foe");
        let events = step(&mut state, cmd, &[14, 14]);
        assert!(events
            .iter()
            .all(|e| e["event_type"] != "ReactionWindowOpened"));
        assert!(state["players"][0]["hp"].as_i64().unwrap() < 80);
    }
}
#[test]
fn elemental_reaction_requires_an_available_reaction_and_specific_damage() {
    let mut state = attacker_scene("absorb-elements", "fire-bolt");
    let offered = |state: &Value, kind: &str, amount: i64| {
        let payload = json!({"damage_type":kind,"applied_amount":amount,"temporary_hp_absorbed":0});
        !sk_rules::reactions::reaction_options_after_elemental_damage(
            state,
            Some(&state["players"][0]),
            Some(&payload),
        )
        .is_empty()
    };
    for kind in ["acid", "cold", "fire", "lightning", "thunder"] {
        assert!(offered(&state, kind, 3));
        assert!(!offered(&state, kind, 0));
    }
    for kind in ["poison", "force", "necrotic", "slashing"] {
        assert!(!offered(&state, kind, 3));
    }
    state["mechanics"]["combat"]["action_economy"]["hero"]["reaction"] = json!(false);
    assert!(!offered(&state, "fire", 3));
}
