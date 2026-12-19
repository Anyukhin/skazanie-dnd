use serde_json::{json, Value};
use sk_dice::{DiceService, FixedRng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::geometry::stormberg::{project_ferry_bank, residents};
use sk_rules::replay::replay_events;
use sk_rules::resolve::api::{resolve_commands, ResolvedPlan};

const ID: &str = "last-milling";
const WHARF: &str = "mittlayd-lower-wharf";

fn game() -> Value {
    json!({
        "sessionCode":"CARGO", "ruleset_id":"dnd_5e_2014",
        "campaignConcept":{"campaign_mode":"adventure","arc":{"version":"skazanie:scenario-arc-v1","scenario_id":"astohan-dragon-hunt","scenario_version":1}},
        "partyMemberIds":["hero"], "activePlayerId":"hero",
        "players":[{"id":"hero","name":"Ада","hp":20,"maxHp":20,"speed":30,"level":3,
            "characterClass":"fighter","x":1,"y":1,"inventory":[],"currency":{"gold":1}}],
        "scene":{"turn":1,"location_id":"astohan-mittlayd"},
        "mechanics":{"positions":{"hero":{"x":1,"y":1,"world":{"location_id":"astohan-mittlayd","x":1035,"z":675}}},"combat":{"active":false}},
        "stormberg_errands":{(ID):{"stage":2,"route":"willow","choice_id":"willow"}}
    })
}

fn run(state: &Value, command: Value) -> Result<ResolvedPlan, sk_rules::pause::Halt> {
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(12), "willow"));
    let context =
        Context::from_json(&json!({"allowedActorIds":["hero"],"serverAuthoritativeCombat":true}));
    let plan = resolve_commands(
        &[command],
        state,
        &mut dice,
        &context,
        false,
        &mut sequence_uuids("willow"),
    )?;
    assert_eq!(plan.state, replay_events(state, &plan.events).unwrap());
    Ok(plan)
}

fn boat(bank: &str) -> Value {
    json!({"command_type":"MoveActor","actor_id":"hero","world_walk":{"version":1,"haul_from":bank}})
}

const RECEIVER: &str = "willow-receiver";
const SCALES: &str = "willow-scales";
const RENATA: &str = "astohan-willow-ford-hall-0-resident-0";
fn ask(resident: &str, choice: &str) -> Value {
    json!({"command_type":"AdvanceErrand","actor_id":"hero","resident_id":resident,"errand_id":ID,"choice_id":choice})
}
fn place(state: &mut Value, x: f64, z: f64) {
    state["mechanics"]["positions"]["hero"]["world"] =
        json!({"location_id":"astohan-mittlayd","x":x,"z":z});
}
fn path(x: f64, z: f64) -> Value {
    json!({"command_type":"MoveActor","actor_id":"hero","world_walk":{"version":1,"path":[{"x":x,"z":z}]}})
}

#[test]
fn waybill_and_portage_are_mandatory_in_both_directions() {
    let mut lower = run(&game(), boat("upstream")).unwrap().state;
    assert_eq!(lower["stormberg_errands"][ID]["stage"], 3);
    let mut early = lower.clone();
    place(&mut early, 837., 794.);
    assert!(run(&early, boat("portage")).is_err());
    assert!(run(&early, ask(WHARF, "willow-waybill")).is_err());
    assert!(run(&lower, ask(WHARF, "exchange-cargo")).is_err());
    lower = run(&lower, ask(WHARF, "willow-waybill")).unwrap().state;
    assert!(run(&lower, boat("portage")).is_err());
    for i in 1..=5 {
        let t = i as f64 / 5.;
        lower = run(&lower, path(870. - 33. * t, 752. + 42. * t))
            .unwrap()
            .state;
    }
    let ford = run(&lower, boat("portage")).unwrap().state;
    assert_eq!(ford["stormberg_errands"][ID]["stage"], 5);
    assert_eq!(ford["scene"]["location_id"], "astohan-mittlayd");
    assert!(run(&ford, ask(RECEIVER, "willow-share")).is_err());
    let return_empty = run(&ford, boat("willow")).unwrap().state;
    assert_eq!(return_empty["stormberg_errands"][ID]["stage"], 5);
    assert!(run(&return_empty, ask(WHARF, "willow-transfer")).is_err());
}

#[test]
fn scale_choice_sets_the_load_and_reward_only_once() {
    for (choice, measures, reward) in [
        ("willow-share", 10, 100),
        ("willow-three", 12, 150),
        ("willow-two", 11, 120),
        ("willow-four", 11, 120),
    ] {
        let mut state = game();
        state["stormberg_errands"][ID] =
            json!({"stage":5,"route":"willow","waybill":{"measures":12,"marks":3}});
        place(&mut state, 618., 986.5);
        assert!(run(&state, ask(SCALES, choice)).is_err());
        if choice != "willow-share" {
            state = run(&state, ask(RECEIVER, "willow-contest")).unwrap().state;
            assert!(run(&state, ask(SCALES, choice)).is_err());
            place(&mut state, 606.5, 990.);
            state = run(&state, ask(SCALES, choice)).unwrap().state;
            assert!(run(&state, ask(SCALES, "willow-three")).is_err());
        } else {
            state = run(&state, ask(RECEIVER, choice)).unwrap().state;
        }
        assert_eq!(state["stormberg_errands"][ID]["measures"], measures);
        place(&mut state, 618., 986.5);
        state = run(&state, ask(RECEIVER, "willow-load")).unwrap().state;
        place(&mut state, 631., 998.);
        state = run(&state, boat("willow")).unwrap().state;
        assert!(run(&state, ask(WHARF, "willow-transfer")).is_err());
        place(&mut state, 870., 752.);
        state = run(&state, ask(WHARF, "willow-transfer")).unwrap().state;
        state = run(&state, boat("downstream")).unwrap().state;
        place(&mut state, 1065.35, 735.3);
        state = run(
            &state,
            ask("astohan-mittlayd-tavern-0-resident-1", "willow-receipt"),
        )
        .unwrap()
        .state;
        place(&mut state, 1063.7, 734.85);
        let claim = ask("astohan-mittlayd-tavern-0-resident-0", "willow-redeem");
        let done = run(&state, claim.clone()).unwrap().state;
        assert_eq!(done["stormberg_errands"][ID]["reward_cp"], reward);
        assert!(run(&done, claim).is_err());
        place(&mut state, 631., 998.);
        state["stormberg_errands"][ID] = done["stormberg_errands"][ID].clone();
        assert!(run(&state, boat("willow")).is_ok());
    }
}

#[test]
fn village_speech_obeys_walls_and_the_saved_world() {
    let mut state = game();
    assert!(residents::nearby(&state, "hero", RENATA).is_err());
    place(&mut state, 618., 982.);
    assert!(residents::nearby(&state, "hero", RENATA).is_err());
    place(&mut state, 618., 986.5);
    assert!(residents::nearby(&state, "hero", RENATA).is_ok());
    state["mechanics"]["positions"]["hero"]["world"]["location_id"] = json!("astohan-stormberg");
    assert!(residents::nearby(&state, "hero", RENATA).is_err());
}

#[test]
fn old_wall_positions_can_leave_all_four_new_houses() {
    let map: Value = serde_json::from_str(include_str!("../src/geometry/stormberg.json")).unwrap();
    let mut count = 0;
    for house in map["buildings"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|b| b["z"].as_f64().unwrap() > 970.)
    {
        let number = |k: &str| house[k].as_f64().unwrap();
        let (s, c) = number("yaw").sin_cos();
        let (x, z) = (number("x"), number("z"));
        let mut state = game();
        place(
            &mut state,
            x - c * number("width") / 2.,
            z + s * number("width") / 2.,
        );
        let mut room = state.clone();
        project_ferry_bank(&state, &mut room);
        assert_ne!(state, room);
        let d = number("depth") / 2. + 1.45;
        assert!(run(&state, path(x + s * d, z + c * d)).is_ok(), "{house}");
        count += 1;
    }
    assert_eq!(count, 4);
}
