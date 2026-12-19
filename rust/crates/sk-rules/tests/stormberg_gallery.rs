//! Авторский проём Штормберга и старые одиночные записи в журнале.

use serde_json::{json, Value};
use sk_dice::{DiceService, FixedRng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api::{resolve_commands, ResolvedPlan};
use sk_tactical::tactical_map::{self as map, CellPatch, TacticalMapOptions};

const WEST: &str = "ares-gallery-entrance-west";
const EAST: &str = "ares-gallery-entrance-east";

fn gallery(east: &str, seed: &str) -> Value {
    let mut field = map::create_tactical_map(&TacticalMapOptions {
        width: 24, height: 18, location_id: "astohan-stormberg", seed,
        fill: Some(CellPatch { passable: Some(true), revealed: Some(true), ..CellPatch::default() }),
        ..TacticalMapOptions::default()
    }).unwrap();
    for (x, id, state) in [(11, WEST, "closed"), (12, EAST, east)] {
        map::set_door(&mut field, &json!({"id":id,"x":x,"y":13,"dir":"s","state":state})).unwrap();
    }
    json!({
        "sessionCode":"GALLERY", "ruleset_id":"dnd_5e_2014", "activePlayerId":"hero", "partyMemberIds":["hero"],
        "players":[{"id":"hero","name":"Ада","x":11,"y":13,"hp":20,"maxHp":20,"speed":30,"level":3,
            "characterClass":"fighter","inventory":[],"abilities":{"str":14,"dex":14,"con":14,"int":10,"wis":10,"cha":10}}],
        "scene":{"turn":1,"location_id":"astohan-stormberg","location":"Галерея","map":map::serialize_tactical_map(&field).unwrap(),
            "cells":map::legacy_cells_from_tactical_map(&field)},
        "mechanics":{"combat":{"active":false}}
    })
}

fn resolve(state: &Value, command: Value) -> Result<ResolvedPlan, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(12), "gallery"));
    let context = Context::from_json(&json!({"isAdmin":true, "serverAuthoritativeCombat":true}));
    resolve_commands(&[command], state, &mut dice, &context, false, &mut sequence_uuids("gallery"))
        .map_err(|e| e.code().unwrap_or("").to_string())
}

fn operate(id: &str, intent: &str) -> Value {
    json!({"command_type":"OperateDoor","command_id":intent,"actor_id":"hero","door_id":id,"intent":intent})
}

const SEED: &str = "authored-tactical:astohan-stormberg:v1";

#[test]
fn double_door_both_edges_follow_one_interaction_and_replay_individually() {
    let initial = gallery("closed", SEED);
    let opened = resolve(&initial, operate(WEST, "open")).unwrap();
    let changes: Vec<_> = opened.events.iter().filter(|e| e["event_type"] == "DoorStateChanged").collect();
    assert_eq!(changes.len(), 2);
    let old = replay_events(&initial, std::slice::from_ref(changes[0])).unwrap();
    let one = map::deserialize_tactical_map(&old["scene"]["map"]).unwrap();
    assert_eq!(one.door(EAST).unwrap().state, "closed");
    assert_eq!(one.door(WEST).unwrap().state, "open");
    let closed = resolve(&opened.state, operate(WEST, "close")).unwrap();
    for (state, blocked) in [(&opened.state, false), (&closed.state, true)] {
        let field = map::deserialize_tactical_map(&state["scene"]["map"]).unwrap();
        for x in [11,12] {
            assert_eq!(map::door_blocks_step(&field, x,13,x,14).unwrap().is_some(), blocked);
        }
    }
    assert_eq!(replay_events(&initial, &[opened.events, closed.events].concat()).unwrap(), closed.state);
}

#[test]
fn only_original_pair_moves_and_a_locked_partner_rejects_the_whole_command() {
    for (east, seed) in [("open", SEED), ("closed", "imported")] {
        let opened = resolve(&gallery(east, seed), operate(WEST, "open")).unwrap();
        assert_eq!(opened.events.iter().filter(|e| e["event_type"] == "DoorStateChanged").count(), 1);
    }
    let initial = gallery("locked", SEED);
    assert_eq!(resolve(&initial, operate(WEST, "open")).unwrap_err(), "DOOR_LOCKED");
    assert_eq!(resolve(&initial, operate(EAST, "open")).unwrap_err(), "DOOR_OUT_OF_REACH");
}

#[test]
fn hero_can_reach_the_free_strip_by_the_table_but_not_walk_through_it_or_a_chair() {
    let mut initial = gallery("closed", SEED);
    let mut field = map::deserialize_tactical_map(&initial["scene"]["map"]).unwrap();
    let footprint: Vec<_> = (11..=12).flat_map(|x| (6..=10).map(move |y| json!({"x":x, "y":y}))).collect();
    map::add_prop(&mut field, &json!({"id":"war-table", "assetId":"table_royal", "x":12.5, "y":8.5,
        "blocksMove":true, "rotation":90, "scale":1, "footprint":footprint})).unwrap();
    initial["scene"]["map"] = map::serialize_tactical_map(&field).unwrap();
    initial["players"][0]["x"] = json!(10);
    initial["players"][0]["y"] = json!(8);
    let walk = |x: f64, y: f64| json!({
        "command_type":"MoveActor", "command_id":"walk", "actor_id":"hero",
        "to":{"x":x.floor() as i64,"y":y.floor() as i64},
        "walk":{"from":{"x":10.5,"y":8.5},"location_id":"astohan-stormberg","x":x,"y":y}
    });
    let near = resolve(&initial, walk(11.34, 8.5)).unwrap();
    assert_eq!(near.state["mechanics"]["positions"]["hero"]["walk"]["x"], 11.34);
    assert_eq!(replay_events(&initial, &near.events).unwrap(), near.state);
    for command in [walk(11.38, 8.5), walk(13.6, 8.5), walk(11.20, 7.55)] {
        assert_eq!(resolve(&initial, command).unwrap_err(), "WALK_BLOCKED");
    }
    let leave = json!({"command_type":"MoveActor","actor_id":"hero","command_id":"back","to":{"x":10,"y":8}});
    assert!(resolve(&near.state, leave).is_ok());
}
