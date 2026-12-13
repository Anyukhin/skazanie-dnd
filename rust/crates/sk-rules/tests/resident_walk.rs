//! Мирные шаги после успешного хода. Ни таймера, ни команды клиента для NPC.

use serde_json::{json, Value};
use sk_dice::{DiceService, FixedRng};
use sk_npc_world::npc_positioning::{npc_activity, plan_resident_step};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api::{resolve_commands, ResolvedPlan};
use sk_tactical::tactical_map::{self as map, CellPatch, TacticalMapOptions};

fn village() -> Value {
    let mut field = map::create_tactical_map(&TacticalMapOptions {
        width: 15, height: 9, location_id: "mill",
        fill: Some(CellPatch { passable: Some(true), revealed: Some(true), ..CellPatch::default() }),
        ..TacticalMapOptions::default()
    }).unwrap();
    map::add_prop(&mut field, &json!({ "id":"work", "assetId":"workbench", "x":10, "y":4 })).unwrap();
    let hero = |id, x, y| json!({
        "id":id, "name":id, "x":x, "y":y, "hp":20, "maxHp":20, "speed":30, "level":3,
        "characterClass":"fighter", "inventory":[], "abilities":{"str":14, "dex":14, "con":14, "int":10, "wis":10, "cha":10}
    });
    json!({
        "sessionCode":"WALK", "ruleset_id":"dnd_5e_2014", "resident_policy_id":sk_npc_world::residents::POLICY,
        "partyMemberIds":["hero","ally"], "activePlayerId":"hero", "players":[hero("hero",1,1), hero("ally",1,7)],
        "scene":{"turn":1, "location_id":"mill", "location":"Деревня", "map":map::serialize_tactical_map(&field).unwrap(),
            "cells":map::legacy_cells_from_tactical_map(&field)},
        "social":{"npcs":[{"id":"resident-tom","name":"Том","role":"мельник","location_id":"mill","location":"Деревня",
            "visibility":"gm_only","reveal_on_presence":true,"available":true,"tags":["resident","activity:craft","anchor:work"]}]},
        "npc_world":{"placements":[{"npc_id":"resident-tom","location_id":"mill","x":9,"y":4,"anchor_prop_id":"work"}],
            "vitals":{"resident-tom":{"hp":4,"max_hp":4,"alive":true}}},
        "mechanics":{"world_time":{"elapsed_minutes":600},"combat":{"active":false}}
    })
}

fn run(state: &Value, commands: &[Value]) -> ResolvedPlan {
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(12), "walk"));
    let context = Context::from_json(&json!({"isAdmin":true, "serverAuthoritativeCombat":true}));
    resolve_commands(commands, state, &mut dice, &context, false, &mut sequence_uuids("walk")).unwrap()
}

fn step(x: i64) -> Value {
    json!({"command_type":"MoveActor", "actor_id":"hero", "command_id":format!("step-{x}"), "to":{"x":x,"y":1}})
}

fn moves(plan: &ResolvedPlan) -> Vec<&Value> {
    plan.events.iter().filter(|e| e["event_type"] == "NpcMoved").collect()
}

#[test]
fn repeated_player_steps_advance_one_real_post_and_replay_the_same_result() {
    let mut state = village();
    let initial = state.clone();
    let mut events = Vec::new();
    for x in 2..=4 {
        let plan = run(&state, &[step(x)]);
        assert_eq!(moves(&plan).len(), usize::from(x == 4), "шаг {x}: {:?}", plan.events);
        events.extend(plan.events);
        state = plan.state;
    }
    let event = events.iter().find(|e| e["event_type"] == "NpcMoved").unwrap();
    assert_eq!(event["visibility"], "gm_only");
    assert_eq!(event["payload"]["from"], json!({"x":9,"y":4}));
    let post = &state["npc_world"]["placements"][0];
    assert_eq!((post["x"].as_i64().unwrap() - 9).abs() + (post["y"].as_i64().unwrap() - 4).abs(), 1);
    assert_eq!(post["anchor_prop_id"], "work");
    assert_eq!(replay_events(&initial, &events).unwrap()["npc_world"], state["npc_world"]);

    let wait = json!({"command_type":"AdvanceTime","actor_id":"hero","command_id":"wait","amount":30,"unit":"minute"});
    let plan = run(&state, std::slice::from_ref(&wait));
    assert_eq!(moves(&plan).len(), 1);
    assert_eq!(moves(&plan), moves(&run(&state, &[wait])));
    assert!(moves(&run(&initial, &[step(4),step(5)])).is_empty());
}

#[test]
fn posted_npcs_do_not_leave_a_speaker_or_change_combat_or_trade() {
    let can_move = |s: &Value| plan_resident_step(s, None, |_, _| false).is_some();
    let state = village();
    assert!(can_move(&state));
    for (pointer, value) in [
        ("/mechanics/combat/active", json!(true)), ("/social/npcs/0/available", json!(false)),
        ("/social/npcs/0/reveal_on_presence", json!(false)), ("/social/npcs/0/tags", json!(["anchor:work"])),
        ("/npc_world/vitals/resident-tom/hp", json!(0)), ("/resident_policy_id", Value::Null),
    ] {
        let mut changed = state.clone();
        *changed.pointer_mut(pointer).unwrap() = value;
        assert!(!can_move(&changed), "{pointer}");
    }
    let mut trade = state.clone();
    trade["merchants"] = json!([{"id":"resident-tom"}]);
    assert!(!can_move(&trade));
    let mut ally = state.clone();
    ally["mechanics"]["positions"]["ally"] = json!({"x":8,"y":3});
    assert!(!can_move(&ally));
    assert!(plan_resident_step(&state, Some(&json!({"x":7,"y":4})), |_, _| false).is_none());
    assert!(plan_resident_step(&state, None, |_, _| true).is_none());
    assert_eq!(npc_activity(&json!({"role":"торговец"})).unwrap()["kind"], "trade");
    assert_eq!(npc_activity(&json!({"role":"король"})).unwrap()["kind"], "study");
    assert!(npc_activity(&json!({"tags":["activity:секрет"]})).is_none());
}

#[test]
fn a_wall_fog_a_door_or_an_occupied_cell_each_stop_a_step() {
    let mut state = village();
    let mut field = map::deserialize_tactical_map(&state["scene"]["map"]).unwrap();
    map::set_edge_json(&mut field, 9,4,9,3,&json!({"kind":"wall","blocksMove":true})).unwrap();
    map::set_cell_json(&mut field, 9,5,&json!({"revealed":false})).unwrap();
    map::set_door(&mut field,&json!({"id":"exit","x":7,"y":4,"dir":"e","state":"open"})).unwrap();
    state["scene"]["map"] = map::serialize_tactical_map(&field).unwrap();
    assert!(plan_resident_step(&state, None, |_, _| false).is_none());
    map::set_cell_json(&mut field, 9,5,&json!({"revealed":true})).unwrap();
    state["scene"]["map"] = map::serialize_tactical_map(&field).unwrap();
    let step = plan_resident_step(&state, None, |_, _| false).unwrap();
    assert_eq!(step["payload"]["y"],5);
    state["npc_world"]["placements"].as_array_mut().unwrap().push(json!({"npc_id":"friend","location_id":"mill","x":9,"y":5}));
    assert!(plan_resident_step(&state, None, |_, _| false).is_none());
}

#[test]
fn generated_residents_move_even_without_suitable_props() {
    for seed in ["north", "east", "south"] {
        let mut state = village();
        state["worldMap"]["seed"] = json!(seed);
        state["scene"]["map"]["props"] = json!([]);
        state["social"]["npcs"] = json!([]);
        state["npc_world"] = json!({});
        sk_npc_world::residents::populate_new_campaign(&mut state);
        let step = plan_resident_step(&state, None, |_, _| false).expect("житель на автокарте");
        assert_eq!(step, plan_resident_step(&state, None, |_, _| false).unwrap());
        assert!(step["payload"]["npc_id"].as_str().unwrap().starts_with("resident-"));
        assert_eq!(step["payload"]["anchor_prop_id"], "");
    }
}

#[test]
fn peaceful_steps_keep_full_replay_with_and_without_newly_revealed_cells() {
    for fog in [true, false] {
        let mut initial = village();
        if fog {
            let mut field = map::deserialize_tactical_map(&initial["scene"]["map"]).unwrap();
            map::set_cell_json(&mut field, 3, 1, &json!({"revealed":false})).unwrap();
            initial["scene"]["map"] = map::serialize_tactical_map(&field).unwrap();
            initial["scene"]["cells"] = Value::Array(map::legacy_cells_from_tactical_map(&field));
        }
        let plan = run(&initial, &[step(2), step(3)]);
        assert_eq!(plan.events.iter().filter(|e| e["event_type"] == "ActorMoved").count(), 2);
        assert_eq!(plan.events.iter().filter(|e| e["event_type"] == "TimeAdvanced").count(), 2);
        assert_eq!(plan.events.iter().any(|e| e["event_type"] == "AreaRevealed"), fog);
        assert_eq!(serde_json::to_vec(&plan.state).unwrap(), serde_json::to_vec(&replay_events(&initial, &plan.events).unwrap()).unwrap());
    }
}

#[test]
fn exploration_step_replays_reveal_damage_and_the_minute_boundary_once() {
    let mut initial = village();
    let mut field = map::deserialize_tactical_map(&initial["scene"]["map"]).unwrap();
    map::set_cell_json(&mut field, 3, 1, &json!({"revealed":false})).unwrap();
    initial["scene"]["map"] = map::serialize_tactical_map(&field).unwrap();
    initial["scene"]["cells"] = Value::Array(map::legacy_cells_from_tactical_map(&field));
    initial["mechanics"]["world_time"]["second_remainder"] = json!(59);
    initial["mechanics"]["conditions"]["hero"] = json!([{"id":"booming-blade-move:1d8","source_actor":"ally"}]);
    let first = run(&initial, &[step(2)]);
    for kind in ["ActorMoved", "AreaRevealed", "DamageApplied", "ConditionRemoved", "TimeAdvanced"] {
        assert_eq!(first.events.iter().filter(|event| event["event_type"] == kind).count(), 1, "{kind}");
    }
    let hp = first.state["players"][0]["hp"].as_i64().unwrap();
    assert!(hp < 20);
    assert_eq!(first.state["mechanics"]["world_time"]["elapsed_minutes"], 601);
    let second = run(&first.state, &[step(3)]);
    assert_eq!(second.state["players"][0]["hp"], hp);
    assert!(!second.events.iter().any(|event| event["event_type"] == "DamageApplied"));
    let events = [first.events, second.events].concat();
    assert_eq!(replay_events(&initial, &events).unwrap(), second.state);
}
