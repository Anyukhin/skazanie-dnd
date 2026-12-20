//! Переход на границе Пепельной заставы по карте авторской кампании.
use serde_json::{json, Value};
use sk_dice::{DiceService, FixedRng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api::{resolve_commands, ResolvedPlan};
use sk_scenario::campaign_scenario::{build_scenario_arc_plan, list_campaign_scenarios};

const CITY: &str = "astohan-stormberg";
const WATCH: &str = "astohan-ash-watch";

fn approach() -> Value {
    let worlds: Value =
        serde_json::from_str(include_str!("../../../../data/campaign-worlds-v1.json")).unwrap();
    let mut map = worlds["templates"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == "astohan-plains")
        .unwrap()["world_map"]
        .clone();
    map["currentLocationId"] = json!(CITY);
    let scenario = list_campaign_scenarios()
        .iter()
        .find(|s| s["world_template_id"] == "astohan-plains")
        .unwrap();
    json!({
        "sessionCode":"TRAVEL", "ruleset_id":"dnd_5e_2014", "ruleset_version":"2014.1.0",
        "partyMemberIds":["hero"], "activePlayerId":"hero", "worldMap":map,
        "campaignConcept":{"arc":build_scenario_arc_plan(scenario)},
        "players":[{"id":"hero","name":"Ада","hp":20,"maxHp":20,"speed":30,"level":3,
            "characterClass":"fighter","x":1,"y":1,"inventory":[]}],
        "scene":{"turn":1,"location_id":CITY,"location":"Штормберг"},
        "mechanics":{"positions":{"hero":{"x":1,"y":1,"world":{"x":966.67,"z":180.94,"location_id":CITY}}},"combat":{"active":false}}
    })
}

fn walk(state: &Value, x: f64, z: f64) -> Result<ResolvedPlan, sk_rules::pause::Halt> {
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(12), "open-world"));
    let context =
        Context::from_json(&json!({"allowedActorIds":["hero"],"serverAuthoritativeCombat":true}));
    let command = json!({"command_type":"MoveActor","actor_id":"hero","world_walk":{"version":1,"path":[{"x":x,"z":z}]}});
    resolve_commands(
        &[command],
        state,
        &mut dice,
        &context,
        false,
        &mut sequence_uuids("travel"),
    )
}

#[test]
fn arrival_keeps_walk_and_scene_together_on_replay() {
    let initial = approach();
    let plan = walk(&initial, 961.17, 178.78).unwrap();
    assert_eq!(plan.state["scene"]["location_id"], WATCH);
    assert_eq!(plan.state["worldMap"]["currentLocationId"], WATCH);
    assert_eq!(
        plan.state["mechanics"]["positions"]["hero"]["world"],
        json!({"x":961.17,"z":178.78,"location_id":WATCH})
    );
    let index = |kind: &str| {
        plan.events
            .iter()
            .position(|event| event["event_type"] == kind)
            .unwrap()
    };
    assert!(index("PartyDecisionOpened") < index("PartyDecisionConsumed"));
    assert!(index("PartyDecisionConsumed") < index("SceneAdvanced"));
    assert!(plan.state["agentInteraction"].is_null());
    assert!(index("TimeAdvanced") < index("SceneAdvanced"));
    assert!(index("SceneAdvanced") < index("ActorWalkAdjusted"));
    let replayed = replay_events(&initial, &plan.events).unwrap();
    assert_eq!(plan.state, replayed);
    let next = walk(&replayed, 960.95, 178.7).unwrap();
    assert!(!next
        .events
        .iter()
        .any(|e| e["event_type"] == "SceneAdvanced"));
}

#[test]
fn hidden_destination_and_group_decision_stop_the_step() {
    let mut initial = approach();
    let location = initial["worldMap"]["locations"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|l| l["id"] == WATCH)
        .unwrap();
    location["known"] = json!(false);
    assert_eq!(
        walk(&initial, 961.17, 178.78).err().unwrap().code(),
        Some("PARTY_TRAVEL_UNAVAILABLE")
    );
    let mut group = approach();
    let mut second = group["players"][0].clone();
    second["id"] = json!("second");
    group["players"].as_array_mut().unwrap().push(second);
    group["partyMemberIds"] = json!(["hero", "second"]);
    group["mechanics"]["positions"]["second"] = json!({"x":2,"y":1,"world":{"x":967.0,"z":181.0,"location_id":CITY}});
    let opened = walk(&group, 961.17, 178.78).unwrap();
    let vote = &opened.state["agentInteraction"];
    assert_eq!(vote["requiredVotes"], 2);
    assert_eq!(vote["destinationLocationId"], WATCH);
    assert_eq!(vote["worldTravel"]["point"], json!({"location_id":WATCH,"x":961.17,"z":178.78}));
    assert_eq!(opened.state["mechanics"]["positions"], group["mechanics"]["positions"]);
    assert_eq!(opened.state["scene"]["location_id"], CITY);
    assert_eq!(replay_events(&group, &opened.events).unwrap(), opened.state);
    assert_eq!(walk(&opened.state, 961.17, 178.78).err().unwrap().code(), Some("PARTY_DECISION_CONFLICT"));
    assert_eq!(
        walk(&group, 966., 180.7).unwrap().state["scene"]["location_id"],
        CITY
    );
}

#[test]
fn undiscovered_roads_stop_the_step() {
    let mut initial = approach();
    for edge in initial["worldMap"]["routes"].as_array_mut().unwrap() {
        if edge["from"] == WATCH || edge["to"] == WATCH {
            edge["discovered"] = json!(false);
        }
    }
    assert_eq!(
        walk(&initial, 961.17, 178.78).err().unwrap().code(),
        Some("PARTY_TRAVEL_UNAVAILABLE")
    );
}
