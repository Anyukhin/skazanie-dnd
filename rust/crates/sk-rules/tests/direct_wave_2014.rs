//! Одиночные спасброски 2014. PHB, XGE и TCE, в пределах уровней 1–12.
use serde_json::{json, Value};
use sk_core::game;
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::{apply_game_event, replay_events};
use sk_rules::resolve::api;

struct Rolls(std::vec::IntoIter<i64>, i64);
impl Rng for Rolls {
    fn randint(&mut self, _: i64, max: i64) -> Result<i64, DiceError> {
        Ok(if max == 20 {
            self.0.next().expect("лишний к20")
        } else if max == 4 {
            self.1
        } else {
            max
        })
    }
}

fn battle(id: &str, level: i64) -> Value {
    let class = if id == "dissonant-whispers" {
        "bard"
    } else {
        "wizard"
    };
    let cells: Vec<_> = (0..35 * 7)
        .map(|i| json!({"x":i%35,"y":i/35,"type":"floor","revealed":true}))
        .collect();
    let abilities = json!({"str":10,"dex":10,"con":10,"int":10,"wis":10,"cha":10});
    let foe = |name: &str, x: i64, y: i64| {
        json!({"id":name,"name":name,"x":x,"y":y,"hp":120,"maxHp":120,
        "alive":true,"speed":30,"abilities":abilities,"armor":10,"creature_type":"humanoid"})
    };
    let mut resources = json!({});
    for slot in 1..=6 {
        resources[format!("spell_slots_{slot}")] = json!({"current":1,"max":1});
    }
    let economy = json!({"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0});
    json!({
        "sessionCode":"DIRECT","ruleset_id":"dnd_5e_2014","ruleset_version":"2014.1.0",
        "enabled_house_rules":["skazanie:2014-preview-legacy-catalogs-v1"],
        "partyMemberIds":["caster"],"activePlayerId":"caster",
        "players":[{"id":"caster","character":"Зоя","characterClass":class,"level":level,"x":1,"y":3,
            "hp":120,"maxHp":120,"armor":12,"speed":30,"proficiency":4,
            "abilities":{"str":10,"dex":10,"con":12,"int":18,"wis":18,"cha":18},
            "inventory":[{"id":"bag","catalog_id":"srd_5_2_1:component-pouch","quantity":1}],
            "knownSpellIds":[id],"preparedSpellIds":[id]}],
        "enemies":[foe("a",4,3),foe("b",5,5),foe("out",0,6)],
        "scene":{"turn":1,"cells":cells,"location_id":"hall"},
        "mechanics":{"resources":{"caster":resources},"combat":{"active":true,"round":1,"active_index":0,
            "initiative":[{"actor_id":"caster","total":20},{"actor_id":"a","total":10},{"actor_id":"b","total":8}],
            "action_economy":{"caster":economy,"a":economy,"b":economy}}}
    })
}

fn command(id: &str, slot: i64) -> Value {
    json!({"command_type":"CastSpell","actor_id":"caster","spell_id":id,"command_id":format!("cast-{id}"),"server_authoritative":true,"target_id":"a","target_ids":["a"],"slot_level":slot})
}
fn step(state: &Value, cmd: Value, saves: &[i64]) -> Result<(Value, Vec<Value>), Halt> {
    run(state, cmd, saves, 4)
}

fn run(state: &Value, cmd: Value, saves: &[i64], d4: i64) -> Result<(Value, Vec<Value>), Halt> {
    let initial = normalize_campaign_state(state)?;
    let mut dice = ServiceDice::new(DiceService::deterministic(
        Rolls(saves.to_vec().into_iter(), d4),
        "direct",
    ));
    let ctx = Context::from_json(&json!({"serverAuthoritativeCombat":true,"isAdmin":true}));
    let mut ids = sequence_uuids("direct");
    let result = match api::resolve_command(&cmd, &initial, &mut dice, &ctx, &mut ids)? {
        Outcome::Committed(result) => result,
        Outcome::Pending { resolved, .. }
            if cmd["spell_id"] == "dissonant-whispers"
                && resolved.events.iter().any(|e| {
                    e["event_type"] == "ReactionWindowOpened"
                        && e["payload"]["trigger"] == "enemy-left-reach"
                }) =>
        {
            resolved
        }
        Outcome::Pending { .. } => panic!("неожиданный запрос реакции {cmd}"),
    };
    let after = replay_events(&initial, &result.events)?;
    let history: Vec<Value> =
        serde_json::from_slice(&serde_json::to_vec(&result.events).unwrap()).unwrap();
    assert_eq!(after, replay_events(&initial, &history)?);
    Ok((after, history))
}

fn turn(state: &Value, event: &str, id: &str, index: i64) -> Value {
    apply_game_event(state,&json!({"event_type":event,"actor_id":id,"target_ids":[id],"payload":{"active_index":index,"round":2}})).unwrap()
}

fn end(id: &str) -> Value {
    json!({"command_type":"EndTurn","command_id":format!("end-{id}"),"actor_id":id,"server_authoritative":true})
}

#[test]
fn saves_and_damage_at_each_cantrip_threshold() {
    for (id, ability, kind, sides) in [
        ("toll-the-dead", "wis", "necrotic", 8),
        ("toll-the-dead", "wis", "necrotic", 12),
        ("mind-sliver", "int", "psychic", 6),
        ("lightning-lure", "str", "lightning", 8),
        ("infestation", "con", "poison", 6),
    ] {
        for (level, count) in [(1, 1), (4, 1), (5, 2), (10, 2), (11, 3), (12, 3)] {
            let mut state = battle(id, level);
            let hp = if sides == 12 { 119 } else { 120 };
            state["enemies"][0]["hp"] = json!(hp);
            let (after, events) = step(&state, command(id, 0), &[1])
                .unwrap_or_else(|e| panic!("{id}/{level}: {e:?}"));
            assert_eq!(
                after["enemies"][0]["hp"],
                hp - count * sides,
                "{id}/{level}"
            );
            assert_eq!(after["enemies"][1]["hp"], 120);
            assert!(events
                .iter()
                .any(|e| e["event_type"] == "SpellSavingThrowResolved"
                    && e["payload"]["ability"] == ability
                    && e["payload"]["saved"] == false));
            assert!(
                events
                    .iter()
                    .any(|e| e["event_type"] == "DamageApplied"
                        && e["payload"]["damage_type"] == kind)
            );
            let (saved, events) = step(&state, command(id, 0), &[20]).unwrap();
            assert_eq!(saved["enemies"][0]["hp"], hp);
            assert!(!events.iter().any(|e| matches!(
                e["event_type"].as_str(),
                Some("ConditionAdded" | "ActorMoved" | "DamageApplied")
            )));
        }
    }
}

#[test]
fn requires_one_visible_creature_in_range() {
    for (id, range, slot) in [
        ("toll-the-dead", 60, 0),
        ("mind-sliver", 60, 0),
        ("lightning-lure", 15, 0),
        ("infestation", 30, 0),
        ("phantasmal-killer", 120, 4),
        ("dissonant-whispers", 60, 1),
    ] {
        let mut state = battle(id, 12);
        let mut cmd = command(id, slot);
        cmd["target_ids"] = json!(["a", "b"]);
        assert!(matches!(step(&state, cmd, &[]), Err(Halt::Rule(_))), "{id}");
        state["enemies"][0]["x"] = json!(2 + range / 5);
        assert!(
            matches!(step(&state, command(id, slot), &[]), Err(Halt::Rule(_))),
            "{id}"
        );
        state["enemies"][0]["x"] = json!(1 + range / 5);
        step(&state, command(id, slot), &[20]).unwrap_or_else(|e| panic!("{id}: {e:?}"));
        state["mechanics"]["conditions"] = json!({"a":[{"id":"invisible"}]});
        if id != "dissonant-whispers" {
            assert!(
                matches!(step(&state,command(id,slot),&[]),Err(Halt::Rule(e)) if e.code=="SPELL_TARGET_REQUIRES_SIGHT"),
                "{id}"
            );
        }
    }
}

#[test]
fn forced_motion_stops_at_obstacles_and_never_uses_a_reaction() {
    for (id, x, hp) in [("lightning-lure", 2, 112), ("infestation", 3, 114)] {
        let mut state = battle(id, 1);
        let (after, events) = step(&state, command(id, 0), &[1]).unwrap();
        assert_eq!(after["enemies"][0]["x"], x);
        assert_eq!(after["enemies"][0]["hp"], hp);
        assert!(events.iter().any(|e| e["event_type"] == "ActorMoved"
            && e["payload"]["forced_movement"] == true
            && e["payload"]["spend_movement"] == false));
        state["enemies"][1]["x"] = json!(3);
        state["enemies"][1]["y"] = json!(3);
        let (after, _) = step(&state, command(id, 0), &[1]).unwrap();
        assert_eq!(after["enemies"][0]["x"], 4);
        assert_eq!(
            after["enemies"][0]["hp"],
            if id == "infestation" { 114 } else { 120 }
        );
    }
    let mut state = battle("infestation", 1);
    state["mechanics"]["conditions"] = json!({"a":[{"id":"restrained"}]});
    let (after, events) = step(&state, command("infestation", 0), &[1]).unwrap();
    assert_eq!(after["enemies"][0]["x"], 4);
    assert!(!events
        .iter()
        .any(|e| e["payload"]["purpose"] == "spell_random_move:infestation"));
}

#[test]
fn mind_sliver_expires_at_the_end_of_the_casters_next_turn_or_after_one_save() {
    let id = "mind-sliver";
    let mut state = battle(id, 1);
    state["players"][0]["knownSpellIds"] = json!([id, "toll-the-dead"]);
    state["players"][0]["preparedSpellIds"] = json!([id, "toll-the-dead"]);
    let (after, _) = step(&state, command(id, 0), &[1]).unwrap();
    let after = turn(&after, "TurnEnded", "caster", 0);
    let after = turn(&after, "TurnEnded", "a", 1);
    assert!(game::has_condition(&after, "a", "next-save-minus-d4"));
    let expired = turn(&after, "TurnEnded", "caster", 0);
    assert!(!game::has_condition(&expired, "a", "next-save-minus-d4"));
    let next = turn(&after, "TurnStarted", "caster", 0);
    let (after, events) = step(&next, command("toll-the-dead", 0), &[16]).unwrap();
    assert!(!game::has_condition(&after, "a", "next-save-minus-d4"));
    assert_eq!(
        events
            .iter()
            .filter(|e| e["payload"]["purpose"] == "spell:mind-sliver")
            .count(),
        1
    );
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "SpellSavingThrowResolved"
            && e["payload"]["total"] == 12
            && e["payload"]["saved"] == false));
}

#[test]
fn whispers_use_a_reaction_only_on_failure_and_preserve_unrolled_penalties() {
    let id = "dissonant-whispers";
    for slot in 1..=6 {
        let mut state = battle(id, 12);
        let damage = 6 * (slot + 2);
        let (after, _) = step(&state, command(id, slot), &[1]).unwrap();
        assert_eq!(after["enemies"][0]["hp"], 120 - damage);
        assert_eq!(after["enemies"][0]["x"], 10);
        assert_eq!(
            after["mechanics"]["combat"]["action_economy"]["a"]["reaction"],
            false
        );
        let (after, _) = step(&state, command(id, slot), &[20]).unwrap();
        assert_eq!(after["enemies"][0]["hp"], 120 - damage / 2);
        assert_eq!(after["enemies"][0]["x"], 4);
        state["mechanics"]["combat"]["action_economy"]["a"]["reaction"] = json!(false);
        let (after, _) = step(&state, command(id, slot), &[1]).unwrap();
        assert_eq!(after["enemies"][0]["x"], 4);
        assert_eq!(after["enemies"][0]["hp"], 120 - damage);
        state["mechanics"]["conditions"] =
            json!({"a":[{"id":"deafened"},{"id":"next-save-minus-d4"}]});
        let (after, events) = step(&state, command(id, slot), &[]).unwrap();
        assert!(game::has_condition(&after, "a", "next-save-minus-d4"));
        assert_eq!(after["enemies"][0]["hp"], 120 - damage / 2);
        assert!(events
            .iter()
            .any(|e| e["event_type"] == "SpellSavingThrowResolved"
                && e["payload"]["automatic_success"] == true));
    }
}

#[test]
fn nightmares_damage_only_on_failed_end_turn_saves() {
    let id = "phantasmal-killer";
    for slot in 4..=6 {
        let mut state = battle(id, 12);
        let (after, _) = step(&state, command(id, slot), &[1]).unwrap();
        assert_eq!(after["enemies"][0]["hp"], 120);
        assert!(game::has_condition(&after, "a", "frightened"));
        for seconds in [59, 60] {
            let timed=apply_game_event(&after,&json!({"event_type":"TimeAdvanced","event_id":format!("time-{seconds}"),"payload":{"clock_version":2,"elapsed_seconds":seconds}})).unwrap();
            assert_eq!(game::has_condition(&timed, "a", "frightened"), seconds < 60);
            assert_eq!(
                timed["mechanics"]["concentration"]["caster"].is_null(),
                seconds == 60
            );
        }
        let (next, _) = step(&after, end("caster"), &[]).unwrap();
        let (failed, _) = step(&next, end("a"), &[1]).unwrap();
        assert_eq!(failed["enemies"][0]["hp"], 120 - 10 * slot);
        assert!(game::has_condition(&failed, "a", "frightened"));
        let (saved, _) = step(&next, end("a"), &[20]).unwrap();
        assert_eq!(saved["enemies"][0]["hp"], 120);
        assert!(!game::has_condition(&saved, "a", "frightened"));
        assert!(saved["mechanics"]["concentration"]["caster"].is_null());
        let (saved, _) = step(&state, command(id, slot), &[20]).unwrap();
        assert!(saved["mechanics"]["concentration"]["caster"].is_null());
        state["mechanics"]["conditions"] = json!({"a":[{"id":"immune:frightened"}]});
        let (immune, _) = step(&state, command(id, slot), &[]).unwrap();
        assert!(!game::has_condition(&immune, "a", "frightened"));
        assert!(immune["mechanics"]["concentration"]["caster"].is_null());
    }
}

#[test]
fn whispers_obey_speed_in_difficult_conditions_and_go_around_fire() {
    let id = "dissonant-whispers";
    let mut state = battle(id, 12);
    state["mechanics"]["conditions"] = json!({"a":[{"id":"prone"}]});
    let (after, _) = step(&state, command(id, 1), &[1]).unwrap();
    assert_eq!(after["enemies"][0]["x"], 7);
    state["mechanics"]["conditions"] = json!({"a":[{"id":"incapacitated"}]});
    let (after, _) = step(&state, command(id, 1), &[1]).unwrap();
    assert_eq!(after["enemies"][0]["x"], 4);
    state["mechanics"]["conditions"] = json!({});
    state["mechanics"]["terrain_marks"] = json!([{"id":"terrain-mark:fire","version":1,"kind":"scorch","damage_type":"fire","spell_id":"fireball",
       "source_event_id":"fire","location_id":"","cells":[{"x":5,"y":3}],"burning_cells":[{"x":5,"y":3}],
       "round":1,"minute":600,"burn_until_round":3,"burn_until_minute":10000}]);
    let normalized = normalize_campaign_state(&state).unwrap();
    let location = sk_rules::tactical_geometry::scene_tactical_map(&normalized)
        .map(|map| map.location_id)
        .unwrap_or_default();
    state["mechanics"]["terrain_marks"][0]["location_id"] = json!(location);
    let normalized = normalize_campaign_state(&state).unwrap();
    assert!(
        sk_rules::burning_surface::burning_cells(&normalized).contains(&(3, 5)),
        "{location} {}",
        normalized["mechanics"]["terrain_marks"]
    );
    let (after, events) = step(&state, command(id, 1), &[1]).unwrap();
    let movement = events
        .iter()
        .find(|e| e["event_type"] == "ActorMoved")
        .unwrap();
    let path = movement["payload"]["path"].as_array().unwrap();
    assert_eq!(path.len(), 6);
    assert!(!path.iter().any(|p| p["x"] == 5 && p["y"] == 3));
    assert_eq!(after["enemies"][0]["x"], 9);
}
#[test]
fn infestation_uses_the_four_cardinal_directions_even_on_poison_immunity() {
    let id = "infestation";
    let mut state = battle(id, 1);
    state["enemies"][0]["damage_immunities"] = json!(["poison"]);
    for (direction, x, y) in [(1, 4, 2), (2, 4, 4), (3, 5, 3), (4, 3, 3)] {
        let (after, events) = run(&state, command(id, 0), &[1], direction).unwrap();
        assert_eq!(after["enemies"][0]["x"], x);
        assert_eq!(after["enemies"][0]["y"], y);
        assert_eq!(after["enemies"][0]["hp"], 120);
        assert_eq!(
            events
                .iter()
                .filter(|e| e["payload"]["purpose"] == "spell_random_move:infestation")
                .count(),
            1
        );
    }
}

#[test]
fn whispers_provoke_opportunity_but_are_not_willing_movement() {
    let id = "dissonant-whispers";
    let mut state = battle(id, 12);
    state["enemies"][0]["x"] = json!(2);
    state["mechanics"]["conditions"] =
        json!({"a":[{"id":"booming-blade-move:1d8","source_actor":"caster"}]});
    let (after, events) = step(&state, command(id, 1), &[1]).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 102);
    assert!(game::has_condition(&after, "a", "booming-blade-move:1d8"));
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "ReactionWindowOpened"
            && e["payload"]["trigger"] == "enemy-left-reach"));
}
