//! Непрерывная прогулка не перемещает тактическую фигуру и не открывает чужую лавку.
use serde_json::{json, Value};
use sk_dice::{DiceService, FixedRng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::geometry::stormberg::{valid_request, vendor_nearby};
use sk_rules::replay::replay_events;
use sk_rules::resolve::api::{resolve_commands, ResolvedPlan};

fn atlas() -> Value {
    let worlds: Value =
        serde_json::from_str(include_str!("../../../../data/campaign-worlds-v1.json")).unwrap();
    let mut map = worlds["templates"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == "astohan-plains")
        .unwrap()["world_map"]
        .clone();
    map["currentLocationId"] = json!("astohan-stormberg");
    map
}

fn game() -> Value {
    json!({
        "sessionCode":"WALK", "ruleset_id":"dnd_5e_2014",
        "partyMemberIds":["hero"], "activePlayerId":"hero",
        "players":[{"id":"hero","name":"Ада","hp":20,"maxHp":20,"speed":30,"level":3,
            "characterClass":"fighter","x":1,"y":1,"inventory":[]}],
        "scene":{"turn":1,"location_id":"astohan-stormberg","location":"Штормберг"},
        "mechanics":{"positions":{"hero":{"x":1,"y":1}},"combat":{"active":false}}
    })
}

fn step(x: f64, z: f64) -> Value {
    json!({"command_type":"MoveActor","actor_id":"hero","world_walk":{"version":1,"path":[{"x":x,"z":z}]}})
}

fn run(state: &Value, commands: &[Value]) -> Result<ResolvedPlan, sk_rules::pause::Halt> {
    run_as(state, commands, "hero")
}

fn run_as(
    state: &Value,
    commands: &[Value],
    actor: &str,
) -> Result<ResolvedPlan, sk_rules::pause::Halt> {
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(12), "open-world"));
    let context =
        Context::from_json(&json!({"allowedActorIds":[actor],"serverAuthoritativeCombat":true}));
    resolve_commands(
        commands,
        state,
        &mut dice,
        &context,
        false,
        &mut sequence_uuids("open-world"),
    )
}

#[test]
fn world_turns_measure_the_full_path_and_replay() {
    let initial = game();
    let start = json!({"command_type":"StartWorldTurns","actor_id":"hero"});
    let end = json!({"command_type":"EndWorldTurn","actor_id":"hero"});
    let mut walk = step(1104., 222.);
    walk["world_walk"]["path"] = json!([{"x":1104,"z":220},{"x":1104,"z":222}]);
    let plan = run(&initial, &[start.clone(), walk]).unwrap();
    let turn = &plan.state["mechanics"]["world_turns"];
    assert_eq!(turn["actor_id"], "hero");
    assert!((turn["remaining_m"].as_f64().unwrap() - 3.144).abs() < 1e-8);
    assert_eq!(plan.state, replay_events(&initial, &plan.events).unwrap());
    assert!(run(&plan.state, &[start.clone()]).is_err());
    assert!(run(&plan.state, &[step(1104., 218.)]).is_err());
    assert!(run(
        &plan.state,
        &[json!({"command_type":"MoveActor","actor_id":"hero","to":{"x":2,"y":1}})]
    )
    .is_err());
    let last = run(&plan.state, &[step(1104., 218.856)]).unwrap();
    assert!(run(&last.state, &[step(1104., 218.854)]).is_err());
    let round = run(&last.state, &[end]).unwrap();
    assert_eq!(round.state["mechanics"]["world_turns"]["round"], 2);
    assert_eq!(
        round.state["mechanics"]["world_turns"]["remaining_m"],
        turn["speed_m"]
    );
    assert_eq!(
        round.state,
        replay_events(&last.state, &round.events).unwrap()
    );
    assert_eq!(
        sk_rules::world_clock::world_time_seconds(&round.state)
            - sk_rules::world_clock::world_time_seconds(&last.state),
        6.
    );
    let combat = replay_events(&round.state, &[json!({"event_type":"CombatStarted","payload":{"initiative":[{"actor_id":"hero"}],"active_index":0}})]).unwrap();
    assert!(combat["mechanics"].get("world_turns").is_none());
    assert!(run(&combat, &[start]).is_err());
}

#[test]
fn world_turns_respect_actor_ownership_and_allow_a_companion_to_resume_walking() {
    let mut initial = game();
    initial["partyMemberIds"] = json!(["other", "hero"]);
    let mut other = initial["players"][0].clone();
    other["id"] = json!("other");
    initial["players"].as_array_mut().unwrap().push(other);
    initial["mechanics"]["positions"]["other"] = json!({"x":2,"y":1});
    let start = json!({"command_type":"StartWorldTurns","actor_id":"hero"});
    let end = json!({"command_type":"EndWorldTurn","actor_id":"hero"});
    let stop = json!({"command_type":"StopWorldTurns","actor_id":"hero"});
    assert!(run_as(&initial, &[start.clone()], "other").is_err());
    let plan = run(&initial, &[start]).unwrap();
    assert_eq!(
        plan.state["mechanics"]["world_turns"]["order"],
        json!(["hero", "other"])
    );
    let mut walk = step(1104., 222.);
    walk["actor_id"] = json!("other");
    assert!(run_as(&plan.state, &[walk.clone()], "other").is_err());
    assert!(run_as(&plan.state, &[end.clone()], "other").is_err());
    let second = run(&plan.state, &[end.clone()]).unwrap();
    assert_eq!(
        second.state["mechanics"]["world_turns"]["actor_id"],
        "other"
    );
    assert!(!second
        .events
        .iter()
        .any(|e| e["event_type"] == "TimeAdvanced"));
    assert!(run(&second.state, &[end]).is_err());
    let moved = run_as(&second.state, &[walk], "other").unwrap();
    let free = run(&moved.state, &[stop, step(1104., 216.)]).unwrap();
    assert!(free.state["mechanics"].get("world_turns").is_none());
    assert_eq!(
        free.state,
        replay_events(&moved.state, &free.events).unwrap()
    );
}

#[test]
fn world_walk_tavern_and_replay() {
    let initial = game();
    let inn = "astohan-stormberg-tavern-3";
    assert!(!vendor_nearby(&initial, "hero", inn));
    let plan = run(
        &initial,
        &[
            step(1104., 216.),
            step(1114., 212.),
            step(1120., 212.),
            step(1126., 212.),
        ],
    )
    .unwrap();
    let point = &plan.state["mechanics"]["positions"]["hero"];
    assert_eq!(point["x"], 1);
    assert_eq!(point["y"], 1);
    assert_eq!(point["world"]["x"], 1126.);
    assert_eq!(point["world"]["z"], 212.);
    assert_eq!(plan.events.len(), 4);
    assert!(plan
        .events
        .iter()
        .all(|e| e["event_type"] == "ActorWalkAdjusted"));
    assert_eq!(plan.state, replay_events(&initial, &plan.events).unwrap());
    assert!(vendor_nearby(&plan.state, "hero", inn));
    assert!(!vendor_nearby(&plan.state, "hero", "missing"));
    assert!(!vendor_nearby(&plan.state, "other", inn));
    let mut outside = plan.state;
    outside["mechanics"]["positions"]["hero"]["world"] =
        json!({"location_id":"astohan-stormberg","x":1130.8,"z":210.65});
    assert!(!vendor_nearby(&outside, "hero", inn));
}

#[test]
fn server_checks_every_segment_and_uses_its_own_origin() {
    let mut state = game();
    assert!(run(&state, &[step(1126., 212.)]).is_err());
    let mut bent = step(1104., 225.);
    bent["world_walk"]["path"] = json!([{"x":1104,"z":232},{"x":1104,"z":225}]);
    assert!(run(&state, &[bent]).is_err());
    assert!(!valid_request(&json!({"version":1,"path":[] })));
    assert!(!valid_request(
        &json!({"version":1,"from":{"x":1126,"z":212},"path":[{"x":1127,"z":212}]})
    ));
    let mut mixed = step(1104., 225.);
    mixed["to"] = json!({"x":2,"y":1});
    assert!(run(&state, &[mixed]).is_err());
    state["mechanics"]["positions"]["hero"]["world"] =
        json!({"location_id":"astohan-stormberg","x":1118,"z":214});
    assert!(run(&state, &[step(1123., 214.)]).is_err());
    state["mechanics"]["combat"]["active"] = json!(true);
    assert!(run(&state, &[step(1117., 214.)]).is_err());
}

#[test]
fn harbor_has_a_continuous_deck_but_no_path_into_the_sea() {
    let mut state = game();
    state["mechanics"]["positions"]["hero"]["world"] =
        json!({"location_id":"astohan-stormberg","x":1177,"z":216});
    let plan = run(
        &state,
        &[
            step(1186., 216.),
            step(1198., 216.),
            step(1209., 216.),
            step(1216., 216.),
            step(1216., 226.),
        ],
    )
    .unwrap();
    assert!(run(&plan.state, &[step(1216., 229.)]).is_err());
    assert!(run(&plan.state, &[step(1219., 226.)]).is_err());
    assert!(run(&plan.state, &[step(1216., 216.)]).is_ok());
}

#[test]
fn both_merchant_piers_have_an_exit_and_forbid_stepping_onto_ships() {
    for (z, end, ship_x, ship_z) in [(186, 1260, 1232, 177), (158, 1268, 1242, 148)] {
        let mut state = game();
        state["mechanics"]["positions"]["hero"]["world"] =
            json!({"location_id":"astohan-stormberg","x":1202,"z":216});
        let mut points = vec![(1202, 216)];
        let mut v = 216;
        while v > z {
            v = (v - 10).max(z);
            points.push((1202, v));
        }
        let mut u = 1202;
        while u < end {
            u = (u + 10).min(end);
            points.push((u, z));
        }
        for &(x, y) in points.iter().skip(1).chain(points.iter().rev().skip(1)) {
            state = run(&state, &[step(x as f64, y as f64)]).unwrap().state;
            if x == ship_x && y == z {
                assert!(run(&state, &[step(x as f64, ship_z as f64)]).is_err());
            }
        }
        assert_eq!(
            state["mechanics"]["positions"]["hero"]["world"]["z"].as_f64(),
            Some(216.)
        );
    }
}

#[test]
fn all_world_locations_allow_a_local_step_and_reject_a_foreign_origin() {
    let map: Value = serde_json::from_str(include_str!("../src/geometry/stormberg.json")).unwrap();
    let places = map["places"].as_array().unwrap();
    assert_eq!(places.len(), 14);
    for place in places {
        let mut state = game();
        state["scene"]["location_id"] = place["id"].clone();
        let x = place["x"].as_f64().unwrap();
        let z = place["z"].as_f64().unwrap();
        let next = step(x + 0.5, z);
        let plan =
            run(&state, std::slice::from_ref(&next)).unwrap_or_else(|e| panic!("{place}: {e:?}"));
        let point = &plan.state["mechanics"]["positions"]["hero"]["world"];
        assert_eq!(point["location_id"], place["id"]);
        assert_eq!(point["x"], x + 0.5);
        state["mechanics"]["positions"]["hero"]["world"] =
            json!({"location_id":"unrelated","x":x,"z":z});
        assert!(run(&state, &[next]).is_err());
    }
}

#[test]
fn wilderness_keeps_the_last_position_and_refuses_a_locked_destination() {
    let mut state = game();
    state["mechanics"]["positions"]["hero"]["world"] =
        json!({"location_id":"astohan-stormberg","x":974.,"z":184.});
    let plan = run(&state, &[step(966.67, 180.94)]).unwrap();
    assert_eq!(
        plan.state["mechanics"]["positions"]["hero"]["world"]["x"],
        966.67
    );
    assert_eq!(plan.state, replay_events(&state, &plan.events).unwrap());
    // В этой партии нет открытой дороги до Пепельной заставы.
    assert!(run(&plan.state, &[step(961.17, 178.78)]).is_err());
    let mut edge = game();
    edge["mechanics"]["positions"]["hero"]["world"] =
        json!({"location_id":"astohan-stormberg","x":4,"z":500});
    assert!(run(&edge, &[step(2., 500.)]).is_err());
}

#[test]
fn pending_decisions_custody_and_defeated_heroes_cannot_walk_or_shop() {
    let mut baseline = game();
    baseline["mechanics"]["positions"]["hero"]["world"] =
        json!({"location_id":"astohan-stormberg","x":1126.0,"z":212.0});
    baseline["worldMap"] = atlas();
    let inn = "astohan-stormberg-tavern-3";
    assert!(vendor_nearby(&baseline, "hero", inn));
    let attempt = |state: &Value| {
        assert!(!vendor_nearby(state, "hero", inn));
        assert!(run(state, &[step(1125.9, 212.)]).is_err());
    };
    for key in [
        "pendingCheck",
        "pendingAction",
        "pendingClarification",
        "agentInteraction",
    ] {
        let mut state = baseline.clone();
        state[key] = json!({"id":"await-input","status":"pending"});
        attempt(&state);
    }
    let mut state = baseline.clone();
    state["players"][0]["hp"] = json!(0);
    attempt(&state);
    let mut state = baseline.clone();
    state["law"] =
        json!({"encounter":{"id":"case","region_id":"north","node_id":"astohan-stormberg"}});
    attempt(&state);
    let mut mixed = step(1125.9, 212.);
    mixed["guard_case_key"] = json!("0123456789abcdef01234567");
    assert!(run(&baseline, &[mixed]).is_err());
    baseline["agentInteraction"] = json!({"id":"resolved","status":"resolved"});
    assert!(run(&baseline, &[step(1125.9, 212.)]).is_ok());
}

#[test]
fn a_tactical_step_cannot_supply_a_world_position() {
    let mut state = game();
    state["mechanics"]["positions"]["hero"]["world"] =
        json!({"location_id":"astohan-stormberg","x":1126.0,"z":212.0});
    let event = json!({"event_type":"ActorMoved","actor_id":"hero","target_ids":["hero"],"payload":{"to":{"x":2,"y":1}}});
    let after = replay_events(&state, &[event]).unwrap();
    assert!(after["mechanics"]["positions"]["hero"]["world"].is_null());
    assert!(!vendor_nearby(&after, "hero", "astohan-stormberg-tavern-3"));
    let plan = run(&after, &[step(1104., 223.)]).unwrap();
    assert_eq!(plan.state["mechanics"]["positions"]["hero"]["x"], 2);
    let mut old = plan.events;
    old[0]["payload"]["policy_id"] = json!("skazanie:stormberg-walk-v1");
    assert_eq!(plan.state, replay_events(&after, &old).unwrap());
}

#[test]
fn only_an_unfinished_new_audience_requires_departure() {
    use sk_scenario::campaign_scenario::{build_scenario_arc_plan, list_campaign_scenarios};
    let scenario = list_campaign_scenarios()
        .iter()
        .find(|s| s["id"] == "astohan-dragon-hunt")
        .unwrap();
    let mut state = game();
    state["worldMap"] = atlas();
    state["campaignConcept"] = json!({"arc":build_scenario_arc_plan(scenario)});
    state["social"] = json!({"npcs":[{"id":"astohan-ares","name":"Арес","location":"Штормберг","location_id":"astohan-stormberg","available":true}]});
    let enter = |s: &Value| run(s, &[step(1104., 223.)]);
    assert!(enter(&state).is_ok());
    state["ares_departure_required"] = json!(true);
    assert_eq!(
        enter(&state).err().unwrap().code(),
        Some("WORLD_DEPARTURE_REQUIRED")
    );
    for option in ["depart", "refuse-service"] {
        let mut done = state.clone();
        done["dialogues"] = json!({"astohan-ares":{"chosen":{(option):["hero"]}}});
        assert!(enter(&done).is_ok(), "{option}");
    }
    let mut party = state.clone();
    let mut second = party["players"][0].clone();
    second["id"] = json!("ally");
    second["x"] = json!(2);
    party["players"].as_array_mut().unwrap().push(second);
    party["partyMemberIds"] = json!(["hero", "ally"]);
    party["dialogues"] = json!({"astohan-ares":{"chosen":{"depart":["ally"]}}});
    assert_eq!(
        enter(&party).err().unwrap().code(),
        Some("WORLD_DEPARTURE_REQUIRED")
    );
    party["dialogues"]["astohan-ares"]["chosen"]["depart"] = json!(["hero"]);
    assert!(enter(&party).is_ok());
    let mut absent = state.clone();
    absent["npc_world"] = json!({"vitals":{"astohan-ares":{"hp":0,"alive":false}}});
    assert!(enter(&absent).is_ok());
    let mut fled = state.clone();
    fled["mechanics"]["encounter"] =
        json!({"status":"ended","outcome":"fled","enemy_ids":["astohan-ares"]});
    assert!(enter(&fled).is_ok());
    state["campaignConcept"]["campaign_mode"] = json!("persistent");
    assert!(enter(&state).is_ok());
}

fn jump(x: f64, z: f64) -> Value {
    let mut command = step(x, z);
    command["world_walk"]["path"][0]["jump"] = json!(true);
    command
}

fn standing(x: f64, z: f64, strength: i32) -> Value {
    let mut state = game();
    state["players"][0]["abilities"] = json!({"str": strength});
    state["mechanics"]["positions"]["hero"]["world"] =
        json!({"location_id":"astohan-stormberg","x":x,"z":z});
    state
}

fn walk_path(path: Value) -> Value {
    json!({"command_type":"MoveActor","actor_id":"hero","world_walk":{"version":1,"path":path}})
}

#[test]
fn copper_anchor_stairs_check_each_segment_and_replay_both_directions() {
    for floor in [
        json!(0),
        json!(false),
        json!("1"),
        json!(null),
        json!(-1),
        json!(2),
    ] {
        assert!(!valid_request(
            &json!({"version":1,"path":[{"x":1124.95,"z":207.43,"floor":floor}]})
        ));
    }
    let start = standing(1121.4, 207.43, 30);
    let up = walk_path(json!([
        {"x":1124.95,"z":207.43,"floor":1},
        {"x":1128.55,"z":207.43,"floor":1}
    ]));
    let high = run(&start, &[up]).unwrap();
    assert_eq!(
        high.state["mechanics"]["positions"]["hero"]["world"]["floor"],
        1
    );
    assert_eq!(replay_events(&start, &high.events).unwrap(), high.state);
    for z in [211., 214.75] {
        let room = walk_path(json!([
            {"x":1128.55,"z":z,"floor":1},
            {"x":1125.,"z":z,"floor":1}
        ]));
        let inside = run(&high.state, &[room]).unwrap();
        assert_eq!(
            inside.state["mechanics"]["positions"]["hero"]["world"]["floor"],
            1
        );
    }
    let down = walk_path(json!([
        {"x":1124.95,"z":207.43},
        {"x":1121.4,"z":207.43}
    ]));
    let low = run(&high.state, &[down]).unwrap();
    assert_eq!(
        low.state["mechanics"]["positions"]["hero"]["world"],
        start["mechanics"]["positions"]["hero"]["world"]
    );
    assert_eq!(replay_events(&high.state, &low.events).unwrap(), low.state);
    let block = |state: &Value, path: Value| {
        assert_eq!(
            run(state, &[walk_path(path.clone())]).err().unwrap().code(),
            Some("WORLD_WALK_BLOCKED"),
            "{path}"
        );
    };
    block(&start, json!([{"x":1123.8,"z":207.43,"floor":1}]));
    block(
        &start,
        json!([{"x":1124.95,"z":207.43,"floor":1,"jump":true}]),
    );
    block(&start, json!([{"x":1124.95,"z":207.43,"jump":true}]));
    block(&start, json!([{"x":1128.55,"z":207.43}]));
    block(
        &start,
        json!([{"x":1124.95,"z":207.43,"floor":1},{"x":1128.55,"z":207.43}]),
    );
    block(&high.state, json!([{"x":1128.5,"z":207.43}]));
    block(
        &high.state,
        json!([{"x":1128.5,"z":207.43,"floor":1,"jump":true}]),
    );
    block(&high.state, json!([{"x":1121.4,"z":207.43,"floor":1}]));
    block(&high.state, json!([{"x":1131.0,"z":207.43,"floor":1}]));
    block(
        &high.state,
        json!([{"x":1128.55,"z":212.5,"floor":1},{"x":1126.5,"z":212.5,"floor":1}]),
    );
    block(
        &high.state,
        json!([{"x":1124.95,"z":207.43,"floor":1},{"x":1124.95,"z":209.,"floor":1}]),
    );
    block(
        &standing(1124.95, 209.2, 12),
        json!([{"x":1124.95,"z":207.43,"floor":1}]),
    );
    let old = standing(1126., 207.43, 12);
    assert!(run(&old, &[step(1124.95, 207.43)]).is_ok());
    block(&old, json!([{"x":1126.1,"z":207.43}]));
}

#[test]
fn upper_floor_does_not_reach_lower_residents_merchants_or_party_items() {
    use sk_rules::geometry::stormberg::residents::nearby;
    let mut state = standing(1126., 212., 12);
    let inn = "astohan-stormberg-tavern-3";
    let cook = format!("{inn}-resident-0");
    assert!(vendor_nearby(&state, "hero", inn));
    assert!(nearby(&state, "hero", &cook).is_ok());
    // У кухонной перегородки до хозяйки менее трёх метров, но нет прямой видимости.
    let kitchen = standing(1127.4, 213.5, 12);
    assert!(!vendor_nearby(&kitchen, "hero", inn));
    assert!(nearby(&kitchen, "hero", &cook).is_err());
    state["partyMemberIds"] = json!(["hero", "ally"]);
    state["players"][0]["inventory"] = json!([{"id":"hat","name":"Шляпа","quantity":1}]);
    state["players"].as_array_mut().unwrap().push(json!({
        "id":"ally","hp":20,"maxHp":20,"x":2,"y":1,"inventory":[]
    }));
    let transfer = [
        json!({"command_type":"TransferItem","actor_id":"hero","recipient_id":"ally","item_id":"hat","quantity":1}),
    ];
    assert!(run(&state, &transfer).is_ok());
    state["mechanics"]["positions"]["hero"]["world"]["floor"] = json!(1);
    assert!(!vendor_nearby(&state, "hero", inn));
    assert!(matches!(nearby(&state,"hero",&cook),Err(e) if e.code=="NPC_TOO_FAR"));
    assert_eq!(
        run(&state, &transfer).err().unwrap().code(),
        Some("ITEM_TARGET_OUT_OF_RANGE")
    );
    state["mechanics"]["positions"]["ally"] = json!({"x":2,"y":1,"world":{"location_id":"astohan-stormberg","x":1126.1,"z":212,"floor":1}});
    assert!(run(&state, &transfer).is_ok());
}

#[test]
fn one_standing_jump_uses_server_strength_and_the_preceding_waypoint() {
    for flag in [json!(false), json!(null), json!("true"), json!(1)] {
        assert!(!valid_request(
            &json!({"version":1,"path":[{"x":1104,"z":223,"jump":flag}]})
        ));
    }
    assert!(!valid_request(
        &json!({"version":1,"path":[{"x":1104,"z":223,"jump":true},{"x":1104,"z":222,"jump":true}]})
    ));
    let mut state = standing(1104., 224., 10);
    let mut sequence = jump(1104., 221.476);
    sequence["world_walk"]["path"] =
        json!([{"x":1104,"z":223},{"x":1104,"z":221.476,"jump":true},{"x":1104,"z":221}]);
    let plan = run(&state, &[sequence]).unwrap();
    assert_eq!(
        plan.state["mechanics"]["positions"]["hero"]["world"]["z"],
        221.
    );
    assert_eq!(replay_events(&state, &plan.events).unwrap(), plan.state);
    for z in [224., 222.475] {
        assert_eq!(
            run(&state, &[jump(1104., z)]).err().unwrap().code(),
            Some("WORLD_JUMP_DISTANCE")
        );
    }
    state["mechanics"]["combat"]["active"] = json!(true);
    assert!(run(&state, &[jump(1104., 223.)]).is_err());
}

#[test]
fn only_low_scenery_can_be_cleared_and_landing_is_checked_before_continuing() {
    let state = standing(1149.44, 239.17, 12);
    assert!(run(&state, &[step(1149.44, 240.97)]).is_err());
    let plan = run(&state, &[jump(1149.44, 240.97)]).unwrap();
    assert_eq!(replay_events(&state, &plan.events).unwrap(), plan.state);
    let mut bad = jump(1149.44, 240.07);
    bad["world_walk"]["path"]
        .as_array_mut()
        .unwrap()
        .push(json!({"x":1149.44,"z":240.97}));
    assert!(run(&state, &[bad]).is_err());
    for (x, z, u, v) in [
        (1116., 228., 1116., 230.),     // ствол дерева
        (1216., 226.7, 1216., 229.6),   // кран
        (1118., 214., 1122., 214.),     // стена
        (1119., 212., 1121., 212.),     // порог таверны
        (1190., 156., 1190., 154.),     // порог склада
        (1198.6, 171.7, 1196.6, 171.7), // повёрнутый склад
        (1004., 122., 1004., 120.),     // штаб
    ] {
        assert_eq!(
            run(&standing(x, z, 30), &[jump(u, v)])
                .err()
                .unwrap()
                .code(),
            Some("WORLD_WALK_BLOCKED"),
            "{x}, {z}"
        );
    }
}

#[test]
fn pier_gap_allows_jumping_between_decks_but_not_onto_water() {
    let state = standing(1218.7, 199.4, 16);
    assert!(run(&state, &[step(1217.4, 201.1)]).is_err());
    let plan = run(&state, &[jump(1217.4, 201.1)]).unwrap();
    assert_eq!(replay_events(&state, &plan.events).unwrap(), plan.state);
    assert!(run(&state, &[jump(1218.7, 201.1)]).is_err());
    assert!(run(&standing(1216., 198., 10), &[step(1216., 203.)]).is_ok());
}

#[test]
fn old_square_and_hall_positions_can_exit_only_their_own_relocated_obstacle() {
    let map: Value = serde_json::from_str(include_str!("../src/geometry/stormberg.json")).unwrap();
    let moved: Vec<_> = map["obstacles"]
        .as_array()
        .unwrap()
        .iter()
        // Предметы вдоль осей во всех локациях. Поворот таверны проверяем отдельно.
        .filter(|o| o["relocated"] == true && o["yaw"].as_f64() == Some(0.))
        .collect();
    assert!(!moved.is_empty());
    for object in moved {
        let n = |key: &str| object[key].as_f64().unwrap();
        let (x, z) = (n("x"), n("z"));
        let (w, d) = (n("width") / 2., n("depth") / 2.);
        let place = map["places"]
            .as_array()
            .unwrap()
            .iter()
            .find(|place| {
                (x - place["x"].as_f64().unwrap()).hypot(z - place["z"].as_f64().unwrap())
                    <= place["radius"].as_f64().unwrap()
            })
            // На непрерывной карте за пределами круга входа сохраняется
            // последняя локация отряда. Например, в Ивовом Броде — Митглайд.
            .map(|place| place["id"].clone())
            .unwrap_or_else(|| json!("astohan-mittlayd"));
        // За серединой грани может оказаться стена или соседняя скамья.
        // Сначала проверяем прежние точки, затем ищем выход ближе к углам.
        let mut directions = [(0., 1.), (0., -1.), (1., 0.), (-1., 0.)];
        if w < d {
            directions.rotate_left(2);
        }
        let (u, v, old, plan) = [0.0_f64, 0.8, -0.8]
            .into_iter()
            .flat_map(|offset| directions.map(|(dx, dz)| (dx, dz, offset)))
            .find_map(|(dx, dz, offset)| {
                let (cx, cz) = (x + dz * w * offset, z + dx * d * offset);
                let (u, v) = (cx + dx * (w + 0.31), cz + dz * (d + 0.31));
                let inset = w.min(d) * (1. - offset.abs()) * 0.4;
                let mut old = standing(cx + dx * (w - inset), cz + dz * (d - inset), 12);
                old["scene"]["location_id"] = place.clone();
                old["mechanics"]["positions"]["hero"]["world"]["location_id"] = place.clone();
                run(&old, &[step(u, v)]).ok().map(|plan| (u, v, old, plan))
            })
            .unwrap_or_else(|| panic!("Не удалось выйти из предмета {object}"));
        assert_eq!(plan.state, replay_events(&old, &plan.events).unwrap());
        assert!(run(&old, &[jump(u, v)]).is_err());
        assert!(run(&plan.state, &[step(x, z)]).is_err());
        assert!(run(&old, &[step(x, z)]).is_err());
        let mut backtrack = step(u, v);
        backtrack["world_walk"]["path"] = json!([{"x":u,"z":v},{"x":x,"z":z}]);
        assert!(run(&old, &[backtrack]).is_err());
    }
    // Фонтан и стены не перемещались. Льгота не действует и на остаток маршрута.
    assert!(run(&standing(1098.2, 210.48, 12), &[step(1098.2, 208.)]).is_err());
    assert!(run(&standing(1098.2, 205.22, 12), &[step(1098.2, 199.)]).is_err());
}

#[test]
fn saved_between_council_seats_and_map_can_exit_on_either_side() {
    for x in [1102., 1106.] {
        let old = standing(1104., 189.06, 12);
        let plan = run(
            &old,
            &[step(1104., 189.35), step(x, 189.35), step(x, 190.6)],
        )
        .unwrap();
        assert_eq!(replay_events(&old, &plan.events).unwrap(), plan.state);
    }
}

#[test]
fn old_inn_position_can_leave_the_rotated_table_but_cannot_walk_back() {
    let old = standing(1123.43, 209.73, 12);
    let freed = run(&old, &[step(1123.43, 210.78)]).unwrap();
    assert!(run(&freed.state, &[step(1123.43, 209.73)]).is_err());
    assert!(run(&old, &[jump(1123.43, 210.78)]).is_err());
    assert_eq!(replay_events(&old, &freed.events).unwrap(), freed.state);
}

#[test]
fn job_props_block_crossings_but_leave_the_site_and_escape_open() {
    for (kind, stage, offset) in [
        ("bandits", "active", -1.32),
        ("bandits", "investigating", 1.04),
        ("cargo", "investigating", -1.04),
    ] {
        let mut state = game();
        state["city_jobs"] = json!({"order":{"kind":kind,"stage":stage,"site":{"x":1106,"z":321}}});
        let origin =
            |u: f64, v: f64| json!({"location_id":"astohan-stormberg","x":1106.+u,"z":321.+v});
        let center = step(1106., 321.);
        state["mechanics"]["positions"]["hero"]["world"] = origin(2. * offset, 2. * offset);
        assert!(run(&state, &[center.clone()]).is_err());
        let mut finished = state.clone();
        finished["city_jobs"]["order"]["stage"] = json!("return");
        run(&finished, &[center.clone()]).unwrap();
        state["mechanics"]["positions"]["hero"]["world"] = origin(offset, offset);
        run(&state, &[center.clone()]).unwrap();
        for (u, v) in [(3., 0.), (-3., 0.), (0., 3.), (0., -3.)] {
            state["mechanics"]["positions"]["hero"]["world"] = origin(u, v);
            run(&state, &[center.clone()]).unwrap();
        }
    }
}

#[test]
fn country_walk_uses_scene_metres_and_replays_original_atlas_coordinates() {
    // Прямой свободный участок западного тракта за пределами городских площадок.
    let initial = standing(640., 750., 10);
    let start = json!({"command_type":"StartWorldTurns","actor_id":"hero"});
    let plan = run(&initial, &[start, step(644., 750.)]).unwrap();
    let turn = &plan.state["mechanics"]["world_turns"];
    assert!((turn["remaining_m"].as_f64().unwrap() - 4.144).abs() < 1e-8);
    let saved = &plan.state["mechanics"]["positions"]["hero"]["world"];
    assert_eq!(saved["x"], 644.);
    assert_eq!(saved["z"], 750.);
    assert_eq!(plan.state, replay_events(&initial, &plan.events).unwrap());
    assert!(run(&plan.state, &[step(648., 750.)]).is_err());
    assert!(run(&initial, &[step(649.6, 750.)]).is_ok());
    assert!(run(&initial, &[step(649.61, 750.)]).is_err());
    assert!(run(&initial, &[jump(641.2, 750.)]).is_ok());
    assert_eq!(
        run(&initial, &[jump(641.3, 750.)]).err().unwrap().code(),
        Some("WORLD_JUMP_DISTANCE")
    );
}

#[test]
fn indoor_snapshot_recovers_in_place_before_walk_without_changing_history() {
    fn projected(s: &Value) -> Value {
        let mut room = s.clone();
        sk_rules::geometry::stormberg::project_ferry_bank(s, &mut room);
        room["mechanics"]["positions"]["hero"]["world"].clone()
    }
    for (x, z, tx, tz) in [
        (1117.0500000000002, 235.44, 1116.2, 235.44),
        (1115.65, 236.84, 1115.65, 237.55),
    ] {
        let saved = standing(x, z, 12);
        let point = projected(&saved);
        let raw = &saved["mechanics"]["positions"]["hero"]["world"];
        assert_ne!(&point, raw);
        assert_eq!(point, projected(&saved));
        let (u, v) = (point["x"].as_f64().unwrap(), point["z"].as_f64().unwrap());
        assert!((u - x).hypot(v - z) < 0.5);
        assert!(u < 1116.73 && (v == z || v > 237.245));
        let start = json!({"command_type":"StartWorldTurns","actor_id":"hero"});
        let moved = run(&saved, &[start, step(tx, tz)]).unwrap();
        let remaining = moved.state["mechanics"]["world_turns"]["remaining_m"]
            .as_f64()
            .unwrap();
        assert!((remaining + (u - tx).hypot(v - tz) - 9.144).abs() < 1e-8);
        assert_eq!(replay_events(&saved, &moved.events).unwrap(), moved.state);
        assert!(run(&moved.state, &[step(x, z)]).is_err());
        let mut fight = saved.clone();
        fight["mechanics"]["combat"]["active"] = json!(true);
        assert_eq!(projected(&fight), *raw);
        let mut held = saved.clone();
        held["law"]["custody_v1"] = json!([{"actor_id":"hero","until_minutes":50}]);
        assert_eq!(projected(&held), *raw);
        let mut upstairs = saved.clone();
        upstairs["mechanics"]["positions"]["hero"]["world"]["floor"] = json!(1);
        assert_eq!(projected(&upstairs)["x"], x);
        assert_eq!(projected(&upstairs)["z"], z);
    }
    for (x, z) in [
        (1116.65, 235.44),
        (1113., 239.9),
        (1117.7, 235.44),
        (1119.6, 190.7),
        (1119.6, 191.58),
    ] {
        let saved = standing(x, z, 12);
        assert_eq!(
            projected(&saved),
            saved["mechanics"]["positions"]["hero"]["world"]
        );
    }
    let wall = standing(1117.05, 235.44, 12);
    assert!(run(&wall, &[step(1118.5, 235.44)]).is_err());
    let cage = standing(1119.6, 190.7, 12);
    assert_eq!(
        run(&cage, &[step(1119.6, 192.3)]).err().unwrap().code(),
        Some("WORLD_WALK_BLOCKED")
    );
}
