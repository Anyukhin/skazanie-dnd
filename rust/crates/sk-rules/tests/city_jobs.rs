use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_economy::merchant_economy::currency_to_copper;
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::{api, city_jobs};

struct NoRolls;
impl Rng for NoRolls {
    fn randint(&mut self, _: i64, _: i64) -> Result<i64, DiceError> {
        panic!("для мирного заказа не нужен бросок")
    }
}

fn execute(state: &Value, command: &Value, owner: &str) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRolls, "city-jobs"));
    let mut uuid = sequence_uuids("city-jobs");
    let context = Context::from_json(&json!({"allowedActorIds":[owner]}));
    match api::resolve_command(command, state, &mut dice, &context, &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => panic!("заказ не должен ждать реакции"),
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

fn send(state: &Value, actor: &str, id: &str, action: &str) -> Result<Vec<Value>, String> {
    execute(
        state,
        &json!({"command_type":"AdvanceCityJob","actor_id":actor,"job_id":id,"job_action":action,
        "expected_state_version":state["state_version"],"reward_cp":100000,"stage":"done"}),
        actor,
    )
}

fn project(state: &Value) -> Value {
    let mut room = state.clone();
    city_jobs::project(&mut room, state, &[json!("hero")]);
    room["city_jobs"].clone()
}

fn go(state: &mut Value, actor: &str, point: &Value) {
    let w = &mut state["mechanics"]["positions"][actor]["world"];
    w["x"] = point["x"].clone();
    w["z"] = point["z"].clone();
}

#[test]
fn the_board_is_shared_but_future_sites_and_rewards_cannot_be_forged() {
    let mut state = city("JOBS-1");
    let list = project(&state);
    let list = list.as_array().unwrap();
    assert_eq!(list.len(), 15);
    assert_eq!(list.iter().filter(|j| j["level"] == 1).count(), 4);
    for level in 1..=12 {
        assert!(list.iter().any(|j| j["level"] == level));
    }
    assert!(list.iter().all(|j| j.get("site").is_none()
        && j.get("proof_id").is_none()
        && j.get("next_site").is_none()));
    let mut spectator = json!({"bandit_camp_return":{"secret":true},"city_jobs":{}});
    city_jobs::project(&mut spectator, &state, &[]);
    assert_eq!(spectator, json!({}));
    assert_eq!(
        send(&state, "hero", "city-bandits-12", "accept").unwrap_err(),
        "CITY_JOB_LEVEL"
    );
    assert_eq!(
        send(&state, "hero", "city-rescue-1", "claim").unwrap_err(),
        "CITY_JOB_UNAVAILABLE"
    );
    assert_eq!(
        send(&state, "ally", "city-rescue-1", "accept").unwrap_err(),
        "CITY_JOB_OUT_OF_REACH"
    );
    state["mechanics"]["positions"]["hero"]["world"]["floor"] = json!(1);
    assert_eq!(
        send(&state, "hero", "city-rescue-1", "accept").unwrap_err(),
        "CITY_JOB_OUT_OF_REACH"
    );
}

#[test]
fn peaceful_jobs_use_two_sites_and_a_single_payout_to_the_claimant() {
    for id in ["city-cargo-1", "city-rescue-1", "city-samples-1"] {
        let start = city("JOBS-2");
        let accepted = send(&start, "hero", id, "accept").unwrap();
        let mut state = replay_events(&start, &accepted).unwrap();
        assert_eq!(
            send(&state, "hero", id, "accept").unwrap_err(),
            "CITY_JOB_UNAVAILABLE"
        );
        let site = state["city_jobs"][id]["site"].clone();
        assert_eq!(
            send(&state, "ally", id, "inspect").unwrap_err(),
            "CITY_JOB_OUT_OF_REACH"
        );
        go(&mut state, "ally", &site);
        let inspect = send(&state, "ally", id, "inspect").unwrap();
        let mut state = replay_events(&state, &inspect).unwrap();
        assert_ne!(site, state["city_jobs"][id]["site"]);
        assert_eq!(
            send(&state, "ally", id, "complete").unwrap_err(),
            "CITY_JOB_OUT_OF_REACH"
        );
        let next = state["city_jobs"][id]["site"].clone();
        go(&mut state, "hero", &next);
        let done = send(&state, "hero", id, "complete").unwrap();
        let mut state = replay_events(&state, &done).unwrap();
        let job = &state["city_jobs"][id];
        assert_eq!(job["stage"], "return");
        assert!(job["proof"]["id"].as_str().unwrap().ends_with(id));
        assert!(job.get("site").is_none());
        let reward = job["reward_cp"].as_i64().unwrap();
        assert!(reward < 100000);
        assert_eq!(
            send(&state, "hero", id, "claim").unwrap_err(),
            "CITY_JOB_OUT_OF_REACH"
        );
        go(&mut state, "ally", &json!({"x":1109.9,"z":191.5}));
        let claim = send(&state, "ally", id, "claim").unwrap();
        let paid = replay_events(&state, &claim).unwrap();
        assert_eq!(paid["city_jobs"][id]["stage"], "done");
        assert_eq!(
            send(&paid, "ally", id, "claim").unwrap_err(),
            "CITY_JOB_UNAVAILABLE"
        );
        for s in [&paid, &replay_events(&paid, &claim).unwrap()] {
            assert_eq!(
                currency_to_copper(s["players"][1].get("currency")),
                100 + reward
            );
            assert_eq!(currency_to_copper(s["players"][0].get("currency")), 30);
        }
    }
}

#[test]
fn different_campaigns_assign_different_grounds() {
    let mut sites = std::collections::BTreeSet::new();
    for code in [
        "RIVER", "WIND", "SEA", "SUN", "MOON", "STAR", "SALT", "PORT",
    ] {
        let state = city(code);
        let events = send(&state, "hero", "city-cargo-1", "accept").unwrap();
        let job = &events
            .iter()
            .find(|e| e["event_type"] == city_jobs::EVENT)
            .unwrap()["payload"]["job"];
        let mut state = state;
        for site in [&job["site"], &job["next_site"]] {
            go(&mut state, "hero", site);
            assert!(
                city_jobs::near_site(&state, "hero", &json!({"site":site}), 2.6),
                "{site}"
            );
            sites.insert(site.to_string());
        }
    }
    assert!(sites.len() > 2);
}

// Маршруты от доски через ворота к обеим точкам каждого участка.
// Используем обычную команду прогулки, включая коллизии и проверку склона.
#[test]
fn all_grounds_are_reachable_on_foot() {
    #[rustfmt::skip]
    let paths: &[&[(i32,i32)]] = &[
        &[(1110,204),(1108,206),(1105,206),(1106,321),(1118,321)],
        &[(1110,204),(1108,206),(1105,206),(1103,281),(1101,297),(1092,306),(1104,306)],
        &[(1110,204),(1108,206),(1105,206),(1103,281),(1101,297),(1054,303),(1040,303),(1030,313)],
        &[(1110,204),(1108,206),(1105,206),(1103,281),(1101,297),(1070,315),(1060,317),(1072,317)],
        &[(1110,204),(1108,206),(1105,206),(1107,297),(1138,296),(1140,297),(1164,296),(1166,297),(1190,299),(1200,309)],
        &[(1110,204),(1108,206),(1105,206),(1101,214),(1083,216),(1019,213),(990,203),(1002,203)],
        &[(1110,204),(1108,206),(1105,206),(1101,214),(1083,216),(1015,217),(1002,230),(997,231),(994,234),(986,241),(974,241)],
        &[(1110,204),(1108,206),(1105,206),(1101,214),(1083,216),(1020,217),(1016,229),(990,256),(990,265),(978,265)],
        &[(1110,204),(1108,206),(1105,206),(1101,214),(1083,216),(1020,217),(1019,220),(1019,243),(1015,256),(1016,299),(1013,304),(1001,304)],
        &[(1110,204),(1108,206),(1105,206),(1106,215),(1111,215),(1113,213),(1114,206),(1116,204),(1131,204),(1138,213),(1181,219),(1189,230),(1191,246),(1190,253),(1190,272),(1192,276),(1194,278),(1204,288)],
        &[(1110,204),(1108,206),(1105,206),(1101,214),(1083,216),(1020,217),(1019,220),(1019,243),(1016,249),(1009,257),(1008,263),(999,281),(985,300),(985,288)],
        &[(1110,204),(1108,206),(1105,206),(1101,214),(1083,216),(1020,217),(1019,220),(1019,243),(1016,249),(1009,257),(1008,263),(999,281),(970,334),(970,346)],
        &[(1110,204),(1108,206),(1105,206),(1103,281),(1101,297),(1065,318),(1016,333),(1009,334),(1021,334)],
        &[(1110,204),(1108,206),(1105,206),(1103,281),(1101,297),(1065,318),(1048,325),(1036,325)],
        &[(1110,204),(1108,206),(1105,206),(1107,297),(1126,316),(1127,320),(1177,361),(1177,349)]
    ];
    let mut origin = city("JOBS-ROUTES");
    origin["players"][0]["level"] = json!(12);
    go(&mut origin, "hero", &json!({"x":1110,"z":204}));
    let mut expected = std::collections::BTreeSet::new();
    for row in project(&origin).as_array().unwrap() {
        let id = row["id"].as_str().unwrap();
        let events = send(&origin, "hero", id, "accept").unwrap();
        let job = &events
            .iter()
            .find(|e| e["event_type"] == city_jobs::EVENT)
            .unwrap()["payload"]["job"];
        for site in [&job["site"], &job["next_site"]]
            .into_iter()
            .filter(|s| s.is_object())
        {
            expected.insert((
                site["x"].as_i64().unwrap() as i32,
                site["z"].as_i64().unwrap() as i32,
            ));
        }
    }
    for path in paths {
        let mut state = origin.clone();
        for pair in path.windows(2) {
            let ((a, b), (x, z)) = (pair[0], pair[1]);
            let n = (((x - a) as f64).hypot((z - b) as f64) / 11.9).ceil() as i32;
            for k in 1..=n {
                let u = a as f64 + (x - a) as f64 * k as f64 / n as f64;
                let v = b as f64 + (z - b) as f64 * k as f64 / n as f64;
                let cmd = json!({"command_type":"MoveActor","actor_id":"hero","world_walk":{"version":1,"path":[{"x":u,"z":v}]},"expected_state_version":state["state_version"]});
                let events = execute(&state, &cmd, "hero")
                    .unwrap_or_else(|e| panic!("{pair:?}, {u} {v}: {e}"));
                state = replay_events(&state, &events).unwrap();
            }
            expected.remove(&(x, z));
        }
    }
    assert!(expected.is_empty(), "{expected:?}");
}
