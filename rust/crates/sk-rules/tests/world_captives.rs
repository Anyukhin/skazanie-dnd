//! Нокаут жителя и исходы плена. Используется обычное завершение боя.
use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::{
    context::{sequence_uuids, Context},
    dice_record::ServiceDice,
    geometry::stormberg::residents,
    normalize::normalize_campaign_state,
    replay::replay_events,
    resolve::api,
};
const ID: &str = "astohan-stormberg-palace-0-resident-4";
const CITY: &str = "astohan-stormberg";
struct Roll(i64);
impl Rng for Roll {
    fn randint(&mut self, _: i64, max: i64) -> Result<i64, DiceError> {
        Ok(self.0.min(max))
    }
}
fn step(state: &Value, mut cmd: Value, roll: i64) -> Value {
    let director = cmd["command_type"] == "AdvanceTime"
        || cmd["command_type"] == "EndCombat"
        || cmd["command_type"] == "EndTurn";
    let ctx = Context::from_json(
        &json!({"allowedActorIds":["hero"],"serverAuthoritativeCombat":true,"isAdmin":director,"isDirector":director}),
    );
    let name = format!("turn-{}", state["state_version"]);
    cmd["command_id"] = json!(name);
    cmd["expected_state_version"] = state["state_version"].clone();
    if cmd.get("actor_id").is_none() {
        cmd["actor_id"] = json!("hero");
    }
    let mut dice = ServiceDice::new(DiceService::deterministic(Roll(roll), "resident"));
    let result =
        api::resolve_command(&cmd, state, &mut dice, &ctx, &mut sequence_uuids(&name)).unwrap();
    let events = &result.resolved().events;
    let history: Vec<Value> = serde_json::from_slice(&serde_json::to_vec(events).unwrap()).unwrap();
    let next = replay_events(state, &history).unwrap();
    assert_eq!(next, replay_events(state, events).unwrap());
    normalize_campaign_state(&next).unwrap()
}
fn taken() -> Value {
    let mut state = json!({"sessionCode":"HELD","ruleset_id":"dnd_5e_2014","partyMemberIds":["hero"],
        "worldMap":{"currentLocationId":CITY,"locations":[{"id":CITY,"regionId":"shore","kind":"city","name":"Штормберг"}]},
        "players":[{"id":"hero","character":"Ира","characterClass":"fighter","level":1,"hp":20,"maxHp":20,"speed":30,"armor":14,"proficiency":2,
        "abilities":{"str":16,"dex":18,"con":12,"int":10,"wis":10,"cha":10},
        "inventory":[{"id":"weapon","item_instance_id":"instance","catalog_id":"srd_5_2_1:longsword","type":"weapon","quantity":1,"equipped":true}]}],
        "scene":{"turn":1,"location_id":CITY,"location":"Штормберг","cells":[{"x":1,"y":2,"type":"floor","revealed":true}]},
        "mechanics":{"positions":{"hero":{"x":1,"y":2,"world":{"x":1099.5,"z":214.,"location_id":CITY}}},"combat":{"active":false}}});
    let catalog: Value =
        serde_json::from_str(include_str!("../../../../data/open-world-residents.json")).unwrap();
    for person in catalog["residents"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|v| v["location_id"] == CITY && v["id"] != ID)
    {
        state["mechanics"]["resident_vitals"][person["id"].as_str().unwrap()] =
            json!({"hp":0,"max_hp":11,"dead":true});
    }
    let initial = normalize_campaign_state(&state).unwrap();
    assert!(residents::nearby(&initial, "hero", ID).is_ok());
    let held = knock_out(&initial);
    assert_eq!(held["captives"]["captives"][0]["name"], "Водонос Нильс");
    assert_eq!(held["captives"]["captives"][0]["role"], "водонос");
    assert!(!held["social"]["npcs"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|npc| npc["id"] == ID && npc["available"] != false));
    assert_eq!(held["captives"]["captives"][0]["status"], "held");
    assert_eq!(held["mechanics"]["resident_vitals"][ID]["hp"], 1);
    held
}
fn knock_out(initial: &Value) -> Value {
    let mut battle = step(
        &initial,
        json!({"command_type":"MakeAttack","resident_id":ID,"item_id":"weapon","server_authoritative":true}),
        1,
    );
    for id in ["hero", ID] {
        battle = step(&battle, json!({"command_type":"EndTurn","actor_id":id}), 1);
    }
    let knocked = step(
        &battle,
        json!({"command_type":"MakeAttack","target_id":ID,"item_id":"weapon","knock_out":true,"server_authoritative":true}),
        20,
    );
    assert_eq!(knocked["enemies"][0]["hp"], 1);
    let held = step(
        &knocked,
        json!({"command_type":"EndCombat","reason":"enemies_defeated"}),
        1,
    );
    held
}
#[test]
fn second_knockout_keeps_the_release_and_uses_the_recovery_clock() {
    let held = taken();
    let released = step(
        &held,
        json!({"command_type":"ReleaseCaptive","captive_id":held["captives"]["captives"][0]["id"]}),
        1,
    );
    let resting = knock_out(&released);
    assert_eq!(resting["captives"]["captives"][0]["status"], "released");
    assert_eq!(resting["mechanics"]["resting"][ID]["reason"], "knockout");
    assert!(residents::nearby(&resting, "hero", ID).is_err());
    let awake = step(
        &resting,
        json!({"command_type":"AdvanceTime","amount":60,"unit":"minute"}),
        1,
    );
    assert!(residents::nearby(&awake, "hero", ID).is_ok());
}
#[test]
fn resident_cannot_appear_at_their_post_while_held() {
    let held = taken();
    assert!(
        residents::nearby(&held, "hero", ID).is_err(),
        "Пленный доступен для разговора"
    );
    assert!(residents::target(&held, "hero", ID, 30.).is_none());
    assert_eq!(
        held["mechanics"]["resident_vitals"][ID]["captive_status"],
        "held"
    );
    assert!(residents::active_position(&held, ID).is_none());
    let mut dice = ServiceDice::new(DiceService::deterministic(Roll(20), "attack"));
    let error = api::resolve_command(&json!({"command_type":"MakeAttack","command_id":"attack-held","actor_id":"hero","resident_id":ID,"item_id":"weapon","server_authoritative":true}),
        &held,&mut dice,&Context::from_json(&json!({"allowedActorIds":["hero"],"serverAuthoritativeCombat":true})),&mut sequence_uuids("attack-held")).err().unwrap();
    assert_eq!(error.code(), Some("TARGET_NOT_FOUND"));
    let mut legacy = held.clone();
    legacy["mechanics"]["resident_vitals"][ID]
        .as_object_mut()
        .unwrap()
        .remove("captive_status");
    assert!(residents::nearby(&legacy, "hero", ID).is_err());
    let executed = step(
        &legacy,
        json!({"command_type":"ExecuteCaptive","captive_id":legacy["captives"]["captives"][0]["id"]}),
        1,
    );
    assert_eq!(executed["mechanics"]["resident_vitals"][ID]["hp"], 0);
}
#[test]
fn resident_captive_outcomes_replay() {
    let held = taken();
    for (kind, status, hp) in [
        ("ReleaseCaptive", "released", 1),
        ("HandCaptiveToGuards", "handed_over", 1),
        ("ExecuteCaptive", "dead", 0),
    ] {
        let city = step(
            &held,
            json!({"command_type":kind,"captive_id":held["captives"]["captives"][0]["id"]}),
            1,
        );
        assert_eq!(city["captives"]["captives"][0]["status"], status);
        let v = &city["mechanics"]["resident_vitals"][ID];
        assert_eq!(v["hp"], hp, "{kind}");
        assert_eq!(v["dead"], hp == 0);
        assert_eq!(v["captive_status"], status);
        assert_eq!(
            residents::nearby(&city, "hero", ID).is_ok(),
            status == "released"
        );
        assert_eq!(
            residents::target(&city, "hero", ID, 30.).is_some(),
            status == "released"
        );
        let mut later = city.clone();
        later["captives"]["captives"] = json!([]);
        let restored = normalize_campaign_state(&later).unwrap();
        assert_eq!(
            residents::active_position(&restored, ID).is_some(),
            status == "released"
        );
        assert_eq!(residents::vitals::alive(&restored, ID), hp > 0);
        let mut dice = ServiceDice::new(DiceService::deterministic(Roll(1), "repeat"));
        let error=api::resolve_command(&json!({"command_id":"repeat","command_type":kind,"actor_id":"hero","captive_id":held["captives"]["captives"][0]["id"]}),
            &city,&mut dice,&Context::from_json(&json!({"allowedActorIds":["hero"]})),&mut sequence_uuids("repeat")).err().unwrap();
        assert_eq!(error.code(), Some("CAPTIVE_ALREADY_RESOLVED"));
    }
}

#[test]
fn every_counter_obeys_the_sellers_custody() {
    let catalog: Value =
        serde_json::from_str(include_str!("../../../../data/open-world-residents.json")).unwrap();
    let mut counters = 0;
    for seller in catalog["residents"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["merchant_id"].is_string())
    {
        let shop = seller["merchant_id"].as_str().unwrap();
        let id = seller["id"].as_str().unwrap();
        let point = sk_rules::merchants::stormberg_vendor(shop).unwrap();
        let mut state = json!({"scene":{"location_id":CITY},"players":[{"id":"hero","hp":20}],
          "mechanics":{"positions":{"hero":{"world":{"location_id":CITY,"x":point["x"],"z":point["z"]}}}},
          "captives":{"captives":[{"npc_id":id}]}});
        for status in ["held", "handed_over", "dead", "released"] {
            state["captives"]["captives"][0]["status"] = json!(status);
            assert_eq!(
                sk_rules::merchants::at_counter(&state, "hero", shop),
                status == "released",
                "{shop} {status}"
            );
        }
        counters += 1;
    }
    assert!(counters > 0);
}
