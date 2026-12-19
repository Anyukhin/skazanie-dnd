use serde_json::{json, Value};
use sk_character::encounter_rewards::freeze_encounter_outcome_plan;
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;
use sk_scenario::campaign_scenario::{build_scenario_arc_plan, list_campaign_scenarios};

struct Fixed;
impl Rng for Fixed {
    fn randint(&mut self, minimum: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok((minimum + maximum) / 2)
    }
}

fn execute(state: &Value, command: Value) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed, "road"));
    let mut uuid = sequence_uuids("road");
    let context = if command["command_type"] == "AdvanceRoadEvent" {
        json!({"allowedActorIds":["hero"]})
    } else {
        json!({"isAdmin":true,"isDirector":true,"serverAuthoritativeCombat":true})
    };
    let mut command = command;
    command["command_id"] = json!(format!("test-{}", state["state_version"]));
    command["expected_state_version"] = state["state_version"].clone();
    match api::resolve_command(
        &command,
        state,
        &mut dice,
        &Context::from_json(&context),
        &mut uuid,
    ) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => panic!("неожиданный запрос реакции"),
        Err(error) => Err(format!("{error:?}")),
    }
}

fn base(id: &str) -> Value {
    let scenario = list_campaign_scenarios()
        .iter()
        .find(|s| s["id"] == "astohan-dragon-hunt")
        .unwrap();
    let mut site = sk_rules::resolve::road_events::site(id).unwrap();
    site["location_id"] = json!("astohan-stormberg");
    let mut ally = site.clone();
    ally["x"] = json!(site["x"].as_f64().unwrap() + 1.13);
    json!({"sessionCode":"ROAD","state_version":0,"partyMemberIds":["hero","ally"],"activePlayerId":"hero","enemies":[],
 "ruleset_id":"dnd_5e_2014","ruleset_version":"2014.1.0","campaignConcept":{"arc":build_scenario_arc_plan(scenario)},
 "players":[{"id":"hero","name":"Руна","hp":30,"maxHp":30,"level":3,"x":2,"y":3,"armor":16,"abilities":{"dex":18}},
 {"id":"ally","name":"Финн","hp":20,"maxHp":20,"level":3,"x":3,"y":3,"armor":16,"abilities":{"dex":14}}],
 "scene":{"turn":1,"location":"Штормберг","location_id":"astohan-stormberg","cells":[{"x":2,"y":3,"type":"floor","revealed":true}]},
 "entities":[{"id":"chest","kind":"chest","x":2,"y":3}],
 "mechanics":{"positions":{"hero":{"x":2,"y":3,"world":site},"ally":{"x":3,"y":3,"world":ally}},"combat":{"active":false}},
 "road_events":{(id):{"id":id,"stage":"examined","action":"examine"}},"engine_mode":"enforce"})
}
fn fight(id: &str) -> Value {
    json!({"command_type":"AdvanceRoadEvent","actor_id":"hero","road_id":id,"road_action":"fight"})
}

fn step(state: &Value, cmd: Value) -> Value {
    let events = execute(state, cmd).unwrap();
    let next = replay_events(state, &events).unwrap();
    assert_eq!(next, replay_events(state, &events).unwrap());
    next
}
fn finish(state: &Value, reason: &str) -> Value {
    step(
        state,
        json!({"command_type":"EndCombat","actor_id":state["mechanics"]["combat"]["initiative"][0]["actor_id"],"reason":reason}),
    )
}
#[test]
fn road_party_retreat_resume_victory() {
    for id in ["snare", "ford"] {
        let state = base(id);
        let mut active = step(&state, fight(id));
        assert_eq!(
            active["scene"]["location_id"],
            state["scene"]["location_id"]
        );
        let combat = &active["mechanics"]["combat"];
        assert_eq!(combat["active"], true);
        assert_eq!(
            combat["world_origin"]["center"],
            sk_rules::resolve::road_events::site(id).unwrap()
        );
        let positions = &active["mechanics"]["positions"];
        let distance = positions["ally"]["combat_point"]["x"].as_f64().unwrap()
            - positions["hero"]["combat_point"]["x"].as_f64().unwrap();
        // Брод попадает в переходную полосу Дикого леса в world-space.ts.
        let expected = if id == "ford" {
            1.4140121771670238
        } else {
            1.13 * 1.25
        };
        assert!((distance - expected).abs() < 1e-6);
        let enemy = active["enemies"][0]["id"].clone();
        let enemy_point = json!({"x":10.*1.524+0.25,"z":15.*1.524});
        active["mechanics"]["positions"][enemy.as_str().unwrap()]["combat_point"] =
            enemy_point.clone();
        active["enemies"][0]["hp"] = json!(3);
        active["players"][0]["hp"] = json!(12);
        let after = finish(&active, "party_retreated");
        assert_eq!(after["road_events"], state["road_events"]);
        assert_eq!(
            after["mechanics"]["positions"],
            state["mechanics"]["positions"]
        );
        assert_eq!(after["entities"], state["entities"]);
        assert_eq!(after["players"][0]["hp"], 12);
        assert_eq!(after["enemies"], json!([]));
        let plan = freeze_encounter_outcome_plan(&after, None).unwrap();
        assert_eq!(plan["rewards_eligible"], false);
        assert_eq!(plan["total_xp"], 0);
        let mut resumed = step(&after, fight(id));
        assert_ne!(
            resumed["mechanics"]["encounter"]["id"],
            after["mechanics"]["encounter"]["id"]
        );
        assert_eq!(resumed["enemies"][0]["id"], enemy);
        assert_eq!(resumed["enemies"][0]["hp"], 3);
        assert_eq!(
            resumed["mechanics"]["positions"][enemy.as_str().unwrap()]["combat_point"],
            enemy_point
        );
        let refused = finish(&resumed, "enemies_defeated");
        assert_eq!(refused["road_events"], state["road_events"]);
        for e in resumed["enemies"].as_array_mut().unwrap() {
            e["hp"] = json!(0);
            e["alive"] = json!(false);
        }
        let won = finish(&resumed, "enemies_defeated");
        assert_eq!(won["road_events"][id]["action"], "fight");
        assert_eq!(
            freeze_encounter_outcome_plan(&won, None).unwrap()["rewards_eligible"],
            true
        );
        assert!(execute(&won, fight(id)).is_err());
    }
}
#[test]
fn no_remote_ally() {
    let mut state = base("snare");
    state["mechanics"]["positions"]["ally"]["world"]["x"] = json!(1006.1);
    assert!(execute(&state, fight("snare"))
        .unwrap_err()
        .contains("ROAD_PARTY_TOO_FAR"));
}

#[test]
fn fractional_walk_stays_in_world_after_combat() {
    let mut state = base("snare");
    state["partyMemberIds"] = json!(["hero"]);
    state["players"].as_array_mut().unwrap().truncate(1);
    state["mechanics"]["positions"]
        .as_object_mut()
        .unwrap()
        .shift_remove("ally");
    state["players"][0]["level"] = json!(1);
    let active = step(&state, fight("snare"));
    let moved = step(
        &active,
        json!({"command_type":"MoveActor","actor_id":"hero","to":{"x":13,"y":13},"combat_point":{"x":13.*1.524+0.43,"z":13.*1.524}}),
    );
    let after = finish(&moved, "party_retreated");
    let world = &after["mechanics"]["positions"]["hero"]["world"];
    assert!((world["x"].as_f64().unwrap() - (999.21 + 0.43 / 1.25)).abs() < 1e-7);
    assert!((world["z"].as_f64().unwrap() - 561.57).abs() < 1e-7);
    assert_eq!(after["road_events"], state["road_events"]);
}
