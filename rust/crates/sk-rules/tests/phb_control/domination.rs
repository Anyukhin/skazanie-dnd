use super::*;

fn cast_order(spell: &str, order: &str) -> Value {
    let mut cmd = cast(spell, 6, &["first"]);
    cmd["spell_option"] = json!(order);
    cmd
}

fn encounter(spell: &str) -> Value {
    let mut state = battle(spell);
    state["enemies"][1]["x"] = json!(3);
    if spell == "dominate-beast" {
        state["players"][0]["characterClass"] = json!("druid");
        state["enemies"][0]["creature_type"] = json!("beast");
    }
    state
}

#[test]
fn attack_uses_the_victims_action_once_and_replays() {
    for spell in ["dominate-person", "dominate-beast"] {
        let mut state = normalize_campaign_state(&encounter(spell)).unwrap();
        let initial = state.clone();
        let mut events = step(&mut state, cast_order(spell, "attack"), 1);
        events.extend(step(&mut state, end("mage"), 16));
        let attacks: Vec<_> = events
            .iter()
            .filter(|e| e["event_type"] == "AttackResolved")
            .collect();
        assert_eq!(attacks.len(), 1, "{spell}");
        assert_eq!(attacks[0]["actor_id"], "first");
        assert_eq!(attacks[0]["target_ids"][0], "second");
        assert!(game::actor_hp(game::find_actor(&state, "second").unwrap()) < 40);
        assert_eq!(
            game::actor_hp(game::find_actor(&state, "mage").unwrap()),
            60
        );
        assert_eq!(
            state["mechanics"]["combat"]["action_economy"]["first"]["action"],
            false
        );
        assert_eq!(replay_events(&initial, &events).unwrap(), state);
    }
}

#[test]
fn dodge_is_default_and_fallback_for_an_unseen_foe() {
    let spell = "dominate-person";
    for order in [None, Some("dodge"), Some("attack")] {
        let mut state = encounter(spell);
        let mut cmd = cast(spell, 5, &["first"]);
        if let Some(value) = order {
            cmd["spell_option"] = json!(value);
        }
        if order == Some("attack") {
            state["mechanics"]["conditions"] = json!({"second":[{"id":"invisible"}]});
        }
        step(&mut state, cmd, 1);
        let events = step(&mut state, end("mage"), 10);
        assert!(game::has_condition(&state, "first", "dodging"), "{order:?}");
        assert!(events.iter().all(|e| e["event_type"] != "AttackResolved"));
        assert_eq!(
            state["mechanics"]["combat"]["action_economy"]["first"]["action"],
            false
        );
    }
}

#[test]
fn refuses_invalid_casts_and_leaves_no_order_after_release() {
    for spell in ["dominate-person", "dominate-beast"] {
        let state = encounter(spell);
        let cmd = cast_order(spell, "attack");
        rejects(
            &state,
            cast_order(spell, "take-over"),
            "SPELL_OPTION_REQUIRED",
        );
        let mut grouped = state.clone();
        grouped["mechanics"]["combat"]["group_initiative"] = json!(true);
        rejects(&grouped, cmd.clone(), "SPELL_GROUP_INITIATIVE_UNSUPPORTED");
        let mut wrong = state.clone();
        wrong["enemies"][0]["creature_type"] = json!("undead");
        rejects(&wrong, cmd.clone(), "INVALID_SPELL_TARGET");
        for mode in ["immune", "save", "damage", "concentration"] {
            let mut s = state.clone();
            if mode == "immune" {
                s["enemies"][0]["condition_immunities"] = json!(["charmed"]);
            }
            let events = step(&mut s, cmd.clone(), if mode == "save" { 20 } else { 1 });
            if mode == "immune" {
                assert!(events.iter().any(|e| e["payload"]["immunity"] == "charmed"));
            }
            if mode == "damage" {
                step(&mut s, damage("first", "cold"), 20);
            }
            if mode == "concentration" {
                step(&mut s, damage("mage", "fire"), 1);
            }
            assert!(!holds(&s), "{spell} {mode}");
            let events = step(&mut s, end("mage"), 16);
            assert!(events.iter().all(|e| e["event_type"] != "AttackResolved"));
            assert!(!game::has_condition(&s, "first", "dodging"));
        }
    }
}

#[test]
fn hidden_foes_are_not_revealed_by_the_order() {
    let mut state = encounter("dominate-person");
    state["enemies"][1]["visibility"] = json!("gm_only");
    step(&mut state, cast_order("dominate-person", "attack"), 1);
    let events = step(&mut state, end("mage"), 16);
    assert!(events.iter().all(|e| e["event_type"] != "AttackResolved"));
    assert!(game::has_condition(&state, "first", "dodging"));
}

#[test]
fn opportunity_window_after_the_order_preserves_action_and_replay() {
    let mut state = encounter("dominate-person");
    step(&mut state, cast_order("dominate-person", "attack"), 1);
    let initial = state.clone();
    let mut events = step(&mut state, end("mage"), 16);
    let movement = json!({"command_type":"MoveActor","command_id":"leave","actor_id":"first","to":{"x":2,"y":1},"server_authoritative":true});
    let context = Context::from_json(&json!({"serverAuthoritativeCombat":true,"isAdmin":true}));
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(1), "leave"));
    let mut ids = sequence_uuids("leave");
    let result = api::resolve_command(&movement, &state, &mut dice, &context, &mut ids)
        .unwrap()
        .into_resolved();
    assert!(result
        .events
        .iter()
        .any(|e| e["event_type"] == "ReactionWindowOpened"
            && e["payload"]["trigger"] == "enemy-left-reach"));
    state = replay_events(&state, &result.events).unwrap();
    events.extend(result.events);
    events.extend(step(&mut state,json!({"command_type":"UseCombatAction","command_id":"decline","actor_id":"mage","action_id":"decline-reaction","server_authoritative":true}),1));
    assert_eq!(
        events
            .iter()
            .filter(|e| e["event_type"] == "AttackResolved")
            .count(),
        1
    );
    assert_eq!(
        state["mechanics"]["combat"]["action_economy"]["first"]["action"],
        false
    );
    assert_eq!(replay_events(&initial, &events).unwrap(), state);
}

#[test]
fn base_slot_expires_after_one_minute() {
    for (spell, slot) in [("dominate-person", 5), ("dominate-beast", 4)] {
        let mut state = encounter(spell);
        let mut cmd = cast_order(spell, "attack");
        cmd["slot_level"] = json!(slot);
        step(&mut state, cmd, 1);
        assert!(holds(&state));
        step(&mut state, json!({"command_type":"AdvanceTime","actor_id":"mage","command_id":"minute","amount":1,"unit":"minute"}), 1);
        assert!(!holds(&state));
        assert!(!game::has_condition(&state, "first", "charmed"));
        let events = step(&mut state, end("mage"), 16);
        assert!(events.iter().all(|e| e["event_type"] != "AttackResolved"));
    }
}
