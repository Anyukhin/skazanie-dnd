use serde_json::{json, Value};
use sk_dice::{DiceService, FixedRng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::geometry::stormberg::valid_request;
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
        "stormberg_errands":{(ID):{"stage":2,"route":"cargo","choice_id":"cargo"}}
    })
}

fn run(state: &Value, command: Value) -> Result<ResolvedPlan, sk_rules::pause::Halt> {
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(12), "cargo"));
    let context =
        Context::from_json(&json!({"allowedActorIds":["hero"],"serverAuthoritativeCombat":true}));
    let plan = resolve_commands(
        &[command],
        state,
        &mut dice,
        &context,
        false,
        &mut sequence_uuids("cargo"),
    )?;
    assert_eq!(plan.state, replay_events(state, &plan.events).unwrap());
    Ok(plan)
}

fn boat(bank: &str) -> Value {
    json!({"command_type":"MoveActor","actor_id":"hero","world_walk":{"version":1,"haul_from":bank}})
}

fn exchange(choice: &str) -> Value {
    json!({"command_type":"AdvanceErrand","actor_id":"hero","resident_id":WHARF,"errand_id":ID,"choice_id":choice})
}

#[test]
fn cargo_changes_hands_only_at_the_lower_wharf() {
    let start = game();
    let exchange_flour = exchange("exchange-cargo");
    assert!(run(&start, exchange_flour.clone()).is_err());
    let dock = run(&start, boat("upstream")).unwrap().state;
    assert_eq!(dock["stormberg_errands"][ID]["stage"], 3);
    assert_eq!(
        dock["mechanics"]["positions"]["hero"]["world"],
        json!({"location_id":"astohan-mittlayd","x":870.0,"z":752.0})
    );
    assert!(run(&dock, exchange("deliver-flour")).is_err());
    let empty = run(&dock, boat("downstream")).unwrap().state;
    assert_eq!(empty["stormberg_errands"][ID]["stage"], 3);
    assert!(run(&empty, exchange_flour.clone()).is_err());
    let dock = run(&empty, boat("upstream")).unwrap().state;
    let flour = run(&dock, exchange_flour.clone()).unwrap().state;
    assert_eq!(flour["stormberg_errands"][ID]["stage"], 4);
    assert!(run(&flour, exchange_flour).is_err());
    let home = run(&flour, boat("downstream")).unwrap().state;
    assert_eq!(home["stormberg_errands"][ID]["stage"], 5);
    assert_eq!(
        home["mechanics"]["positions"]["hero"]["world"],
        json!({"location_id":"astohan-mittlayd","x":1035.0,"z":675.0})
    );
}

#[test]
fn limits_and_return_after_completion() {
    let mut state = game();
    assert!(run(&state, boat("downstream")).is_err());
    for bad in [
        json!({"version":1,"haul_from":"upstream","x":123,"z":456}),
        json!({"version":1,"haul_from":"upstream","ferry_from":"south"}),
        json!({"version":1,"haul_from":"upstream","path":[]}),
        json!({"version":1,"haul_from":"other"}),
    ] {
        assert!(!valid_request(&bad));
    }
    state["mechanics"]["positions"]["hero"]["world"]["x"] = json!(1040);
    assert!(run(&state, boat("upstream")).is_err());
    let mut state = game();
    state["mechanics"]["world_turns"] =
        json!({"actor_id":"hero","remaining_m":1000,"speed_m":1000});
    assert!(run(&state, boat("upstream")).is_err());
    let mut state = game();
    state["mechanics"]["combat"]["active"] = json!(true);
    assert!(run(&state, boat("upstream")).is_err());
    let mut state = game();
    state["stormberg_errands"][ID] = json!({"stage":2,"route":"river"});
    assert!(run(&state, boat("upstream")).is_err());
    let mut downstream = run(&game(), boat("upstream")).unwrap().state;
    for record in [json!({"stage":7,"route":"cargo"}), Value::Null] {
        downstream["stormberg_errands"][ID] = record.clone();
        let returned = run(&downstream, boat("downstream")).unwrap().state;
        assert_eq!(returned["stormberg_errands"][ID], record);
    }
}
