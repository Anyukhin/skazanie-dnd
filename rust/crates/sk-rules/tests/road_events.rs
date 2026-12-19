use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};

use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::{api, road_events};

struct NoRolls;
impl Rng for NoRolls {
    fn randint(&mut self, _: i64, _: i64) -> Result<i64, DiceError> {
        panic!("для мирного ответа не нужен бросок")
    }
}

fn execute(state: &Value, command: &Value, owner: &str) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRolls, "road-events"));
    let mut uuid = sequence_uuids("road-events");
    let context = Context::from_json(&json!({"allowedActorIds":[owner]}));
    match api::resolve_command(command, state, &mut dice, &context, &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => panic!("ответ не должен ждать реакции"),
        Err(error) => Err(error.code().unwrap_or("UNKNOWN").to_owned()),
    }
}

fn city(code: &str) -> Value {
    json!({"sessionCode":code, "state_version":0,"partyMemberIds":["hero","ally"],"activePlayerId":"hero","engine_mode":"enforce",
        "campaignConcept":{"campaign_mode":"adventure","arc":{"version":"skazanie:scenario-arc-v1","scenario_id":"astohan-dragon-hunt","scenario_version":1}},
        "players":[{"id":"hero","character":"Руна","hp":20,"maxHp":20,"level":1,"currency":{"silver":3},"inventory":[]},
        {"id":"ally","character":"Финн","hp":20,"maxHp":20,"level":1,"currency":{"gold":1},"inventory":[]}],
        "scene":{"title":"Площадь","location":"Штормберг","location_id":"astohan-stormberg","turn":1,"cells":[]},
        "mechanics":{"positions":{"hero":{"x":2,"y":3,"world":{"x":1110.0,"z":204.3,"location_id":"astohan-stormberg"}},
        "ally":{"x":3,"y":3,"world":{"x":1104,"z":224,"location_id":"astohan-stormberg"}}},"combat":{"active":false}}})
}

fn command(state: &Value, id: &str, action: &str) -> Value {
    json!({"command_type":road_events::COMMAND,"actor_id":"hero","road_id":id,"road_action":action,
        "expected_state_version":state["state_version"],"stage":"done","text":"Подмена","reward_cp":100000})
}
fn arrive(state: &mut Value, id: &str) {
    let mut point = road_events::site(id).unwrap();
    point["location_id"] = state["scene"]["location_id"].clone();
    state["mechanics"]["positions"]["hero"]["world"] = point;
}
fn project(state: &Value, actor: &str) -> Value {
    let mut room = state.clone();
    road_events::project(&mut room, state, &[json!(actor)], &json!(actor));
    room["road_events"].clone()
}
fn advance(state: &mut Value, id: &str, action: &str) {
    let events = execute(state, &command(state, id, action), "hero").unwrap();
    assert!(events.iter().any(road_events::private_event));
    *state = replay_events(state, &events).unwrap();
    assert_ne!(state["road_events"][id]["text"], "Подмена");
    assert_eq!(state["road_events"][id]["action"], action);
    assert!(execute(state, &command(state, id, action), "hero").is_err());
}
#[test]
fn routes_replay_and_unlock_nonviolent_answers() {
    let mut state = city("ROAD-1");
    for (id, action) in [
        ("ash", "expose"),
        ("mill", "prove"),
        ("ford", "cache"),
        ("lake", "shelter"),
        ("snare", "signal"),
    ] {
        arrive(&mut state, id);
        assert!(execute(&state, &command(&state, id, action), "hero").is_err());
        assert!(execute(&state, &command(&state, id, "fight"), "hero").is_err());
        advance(&mut state, id, "examine");
        let choices = project(&state, "hero");
        assert!(choices.as_array().unwrap().iter().any(|e| e["id"] == id
            && e["choices"]
                .as_array()
                .unwrap()
                .iter()
                .any(|a| a["id"] == action)));
        advance(&mut state, id, action);
        assert_eq!(state["road_events"][id]["stage"], "done");
        assert!(execute(&state, &command(&state, id, "fight"), "hero").is_err());
    }
    assert!(project(&state, "hero")
        .as_array()
        .unwrap()
        .iter()
        .all(|e| e["stage"] == "done" && e["choices"] == json!([])));
    assert_eq!(state["players"][0]["currency"]["silver"], 3);
}
#[test]
fn unseen_events_and_private_fight_data_stay_hidden() {
    let mut state = city("ROAD-2");
    arrive(&mut state, "snare");
    let cmd = command(&state, "snare", "examine");
    assert!(execute(&state, &cmd, "ally").is_err());
    assert!(project(&state, "ally").is_null());
    let mut spectator = json!({"road_events":{"secret":true},"road_fight":{},"road_survivors":{}});
    road_events::project(&mut spectator, &state, &[], &json!("hero"));
    assert_eq!(spectator, json!({}));
    let mut away = state.clone();
    away["mechanics"]["positions"]["hero"]["world"]["x"] = json!(1002.22);
    assert!(execute(&away, &cmd, "hero").is_err());
    assert_eq!(project(&away, "hero")[0]["text"], "");
    for (pointer, value) in [
        ("/campaignConcept", Value::Null),
        ("/mechanics/combat/active", json!(true)),
        ("/players/0/hp", json!(0)),
    ] {
        let mut blocked = state.clone();
        *blocked.pointer_mut(pointer).unwrap() = value;
        assert!(execute(&blocked, &cmd, "hero").is_err());
    }
    advance(&mut state, "snare", "examine");
    arrive(&mut state, "lake");
    assert!(execute(&state, &command(&state, "snare", "warn"), "hero").is_err());
    assert_eq!(state["road_events"]["snare"]["stage"], "examined");
    advance(&mut state, "lake", "examine");
    advance(&mut state, "lake", "send");
    arrive(&mut state, "snare");
    assert!(execute(&state, &command(&state, "snare", "signal"), "hero").is_err());
    state["road_survivors"] = json!({"snare":{"enemies":[]},"ford":{"enemies":[]}});
    advance(&mut state, "snare", "warn");
    assert_eq!(state["road_survivors"], json!({"ford":{"enemies":[]}}));
}
#[test]
fn missing_evidence_cannot_be_forged() {
    let mut state = city("ROAD-3");
    for (id, blocked, allowed) in [
        ("ash", "prove", "escort"),
        ("mill", "prove", "yield"),
        ("ford", "cache", "pass"),
    ] {
        arrive(&mut state, id);
        advance(&mut state, id, "examine");
        assert!(execute(&state, &command(&state, id, blocked), "hero").is_err());
        advance(&mut state, id, allowed);
    }
}
