use serde_json::{json, Value};
use sk_dice::{DiceService, FixedRng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::geometry::stormberg::{project_ferry_bank, valid_request};
use sk_rules::replay::replay_events;
use sk_rules::resolve::api::{resolve_commands, ResolvedPlan};

fn game(location: &str) -> Value {
    json!({
        "sessionCode":"FERRY", "ruleset_id":"dnd_5e_2014",
        "partyMemberIds":["hero"], "activePlayerId":"hero",
        "players":[{"id":"hero","name":"Ада","hp":20,"maxHp":20,"speed":30,"level":3,
            "characterClass":"fighter","x":1,"y":1,"inventory":[]}],
        "scene":{"turn":1,"location_id":location},
        "mechanics":{"positions":{"hero":{"x":1,"y":1,"world":{"location_id":location,"x":1046.7,"z":670.3}}},"combat":{"active":false}}
    })
}

fn cross(state: &Value, bank: &str) -> Result<ResolvedPlan, sk_rules::pause::Halt> {
    walk(state, json!({"version":1,"ferry_from":bank}))
}

fn walk(state: &Value, request: Value) -> Result<ResolvedPlan, sk_rules::pause::Halt> {
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(12), "ferry"));
    let context =
        Context::from_json(&json!({"allowedActorIds":["hero"],"serverAuthoritativeCombat":true}));
    resolve_commands(
        &[json!({"command_type":"MoveActor","actor_id":"hero","world_walk":request})],
        state,
        &mut dice,
        &context,
        false,
        &mut sequence_uuids("ferry"),
    )
}

#[test]
fn round_trip_keeps_the_scene_and_replays() {
    for location in ["astohan-mittlayd", "astohan-stormberg"] {
        let start = game(location);
        let trip = cross(&start, "south").unwrap();
        assert_eq!(trip.state["scene"]["location_id"], location);
        assert_eq!(
            trip.state["mechanics"]["positions"]["hero"],
            json!({"x":1,"y":1,"world":{"location_id":location,"x":1017.25,"z":602.5}})
        );
        assert_eq!(trip.state, replay_events(&start, &trip.events).unwrap());
        assert!(cross(&trip.state, "south").is_err());
        let back = cross(&trip.state, "north").unwrap();
        assert_eq!(
            back.state["mechanics"]["positions"],
            start["mechanics"]["positions"]
        );
        assert_eq!(
            back.state,
            replay_events(&trip.state, &back.events).unwrap()
        );
    }
}

#[test]
fn requires_free_walk_and_a_matching_bank() {
    let start = game("astohan-mittlayd");
    assert!(cross(&start, "north").is_err());
    assert!(cross(&game("unknown"), "south").is_err());
    for (path, value) in [
        ("/mechanics/combat/active", json!(true)),
        ("/mechanics/positions/hero/world/z", json!(674.801)),
        (
            "/mechanics/positions/hero/world/location_id",
            json!("astohan-stormberg"),
        ),
        ("/players/0/hp", json!(0)),
    ] {
        let mut state = start.clone();
        *state.pointer_mut(path).unwrap() = value;
        assert!(cross(&state, "south").is_err(), "{path}");
    }
    let mut state = start;
    state["mechanics"]["world_turns"] = json!({"actor_id":"hero","speed_m":100,"remaining_m":100});
    assert!(cross(&state, "south").is_err());
    for walk in [
        json!({"version":1,"ferry_from":"west"}),
        json!({"version":2,"ferry_from":"north"}),
        json!({"version":1,"ferry_from":"south","path":[{"x":0,"z":0}]}),
        json!({"version":1,"ferry_from":"south","x":0,"z":0}),
    ] {
        assert!(!valid_request(&walk));
    }
}

#[test]
fn old_arrival_replays_verbatim_and_can_leave_the_new_bank() {
    let location = "astohan-mittlayd";
    let initial = game(location);
    let mut old = cross(&initial, "south").unwrap().events;
    let before = json!({"location_id":location,"x":1033.6,"z":640.1});
    let now = json!({"location_id":location,"x":1017.25,"z":602.5});
    let arrival = old
        .iter_mut()
        .find(|e| e["payload"]["ferry_from"] == "south")
        .unwrap();
    arrival["payload"]["world"] = before.clone();
    let state = replay_events(&initial, &old).unwrap();
    let position = "/mechanics/positions/hero/world";
    assert_eq!(state.pointer(position), Some(&before));
    let mut room = state.clone();
    project_ferry_bank(&state, &mut room);
    assert_eq!(room.pointer(position), Some(&now));
    assert_eq!(state.pointer(position), Some(&before));
    let step = walk(&state, json!({"version":1,"path":[{"x":1017.5,"z":603.1}]})).unwrap();
    assert_eq!(step.state, replay_events(&state, &step.events).unwrap());
    assert_eq!(step.state.pointer(position).unwrap()["x"], 1017.5);
    assert!(walk(&state, json!({"version":1,"path":[{"x":1015,"z":580}]})).is_err());
    let back = cross(&state, "north").unwrap();
    assert_eq!(back.state.pointer(position), initial.pointer(position));
}

#[test]
fn only_visible_ground_positions_on_the_flooded_north_bank_are_recovered() {
    let mut state = game("astohan-mittlayd");
    let position = "/mechanics/positions/hero/world";
    let flooded = json!({"location_id":"astohan-mittlayd","x":1029.0,"z":630.0});
    *state.pointer_mut(position).unwrap() = flooded.clone();
    let mut room = state.clone();
    project_ferry_bank(&state, &mut room);
    assert_eq!(room.pointer(position).unwrap()["x"], 1017.25);
    let mut hidden = json!({"mechanics":{"positions":{"hero":{"x":1,"y":1}}}});
    let unseen = hidden.clone();
    project_ferry_bank(&state, &mut hidden);
    assert_eq!(hidden, unseen);
    for world in [
        json!({"location_id":"astohan-stormberg","x":1029.0,"z":630.0}),
        json!({"location_id":"astohan-mittlayd","x":1029.0,"z":630.0,"floor":1}),
        json!({"location_id":"astohan-mittlayd","x":1037.0,"z":656.0}),
        json!({"location_id":"astohan-mittlayd","x":1046.7,"z":670.3}),
        json!({"location_id":"astohan-mittlayd","x":900.0,"z":610.0}),
    ] {
        *state.pointer_mut(position).unwrap() = world;
        let mut room = state.clone();
        project_ferry_bank(&state, &mut room);
        assert_eq!(room, state);
    }
    *state.pointer_mut(position).unwrap() = flooded;
    state["mechanics"]["combat"]["active"] = json!(true);
    let mut room = state.clone();
    project_ferry_bank(&state, &mut room);
    assert_eq!(room, state);
}

#[test]
fn widening_recovers_the_outer_bends_but_not_old_channels_or_their_edges() {
    let location = "astohan-mittlayd";
    for (x, z, should_restore) in [
        (1097., 584.5, true),
        (1120.5, 593.5, true),
        (1122.5, 593.5, true),
        (908.5, 688., true),
        (910.5, 688., true),
        (910., 688.5, true),
        (908.25, 688., false),
        (910.75, 688., false),
        (910., 688.75, false),
        (1120.25, 593.5, false),
        (1122.75, 593.5, false),
        (1017.25, 602.5, false),
    ] {
        let mut state = game(location);
        let saved = json!({"location_id":location,"x":x,"z":z});
        state["mechanics"]["positions"]["hero"]["world"] = saved.clone();
        let mut room = state.clone();
        project_ferry_bank(&state, &mut room);
        let expected = if should_restore {
            json!({"location_id":location,"x":1017.25,"z":602.5})
        } else {
            saved
        };
        assert_eq!(
            room["mechanics"]["positions"]["hero"]["world"], expected,
            "{x},{z}"
        );
    }
}
