use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;
use sk_rules::world_chests::{check_world_chests, for_viewer};

struct NoRolls;
impl Rng for NoRolls {
    fn randint(&mut self, _: i64, _: i64) -> Result<i64, DiceError> {
        panic!("для сундука не нужен бросок")
    }
}

fn execute(state: &Value, command: &Value, owner: &str) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRolls, "world-chests"));
    let mut uuid = sequence_uuids("world-chests");
    let context = Context::from_json(&json!({"allowedActorIds":[owner]}));
    match api::resolve_command(command, state, &mut dice, &context, &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => panic!("сундук не должен ждать реакции"),
        Err(error) => Err(error.code().unwrap_or("UNKNOWN").to_owned()),
    }
}

fn city(code: &str) -> Value {
    json!({"sessionCode":code, "state_version":0,"partyMemberIds":["hero","ally"],"activePlayerId":"hero","engine_mode":"enforce",
        "campaignConcept":{"campaign_mode":"adventure","arc":{"version":"skazanie:scenario-arc-v1","scenario_id":"astohan-dragon-hunt","scenario_version":1}},
        "players":[{"id":"hero","character":"Руна","hp":20,"maxHp":20,"level":1,"currency":{"silver":3},"inventory":[]},
        {"id":"ally","character":"Финн","hp":20,"maxHp":20,"level":1,"currency":{"gold":1},"inventory":[]}],
        "scene":{"title":"Площадь","location":"Штормберг","location_id":"astohan-stormberg","turn":1,"cells":[]},
        "mechanics":{"positions":{"hero":{"x":2,"y":3,"world":{"x":1098.2,"z":202.55,"location_id":"astohan-stormberg"}},
        "ally":{"x":3,"y":3,"world":{"x":1104,"z":224,"location_id":"astohan-stormberg"}}},"combat":{"active":false}}})
}

const ID: &str = "world-chest-stormberg-square";
fn open() -> Value {
    json!({"command_type":"OpenWorldChest","actor_id":"hero","container_id":ID,"command_id":"open"})
}
fn take(actor: &str, items: &Value) -> Value {
    let lines = items
        .as_array()
        .unwrap()
        .iter()
        .map(
            |item| json!({"item_instance_id":item["item_instance_id"],"quantity":item["quantity"]}),
        )
        .collect::<Vec<_>>();
    json!({"command_type":"LootContainer","actor_id":actor,"container_id":ID,"lines":lines,"command_id":format!("take-{actor}")})
}

#[test]
fn shared_stock_and_inventory_survive_replay() {
    check_world_chests().unwrap();
    let mut start = city("CHEST-1");
    let mut log = execute(&start, &open(), "hero").unwrap();
    let opened = replay_events(&start, &log).unwrap();
    assert!(execute(&opened, &open(), "hero").is_err());
    assert!(for_viewer(&opened, "ally")[0].get("items").is_none());
    let card = for_viewer(&opened, "hero").remove(0);
    assert_eq!(card["items"][0]["quantity"], 2);
    let mut cmd = take("hero", &card["items"]);
    cmd["lines"].as_array_mut().unwrap().truncate(1);
    cmd["lines"][0]["quantity"] = json!(1);
    let mut forged = cmd.clone();
    forged["recipient_id"] = json!("ally");
    assert!(execute(&opened, &forged, "hero").is_err());
    forged = cmd.clone();
    forged["lines"][0]["quantity"] = json!(3);
    assert!(execute(&opened, &forged, "hero").is_err());
    let partial = execute(&opened, &cmd, "hero").unwrap();
    log.extend(partial.clone());
    start["mechanics"]["positions"]["ally"]["world"] =
        json!({"x":1099.4,"z":203,"location_id":"astohan-stormberg"});
    let after = replay_events(&start, &log).unwrap();
    let remaining = for_viewer(&after, "ally").remove(0);
    assert_eq!(remaining["items"][0]["quantity"], 1);
    let all = take("ally", &remaining["items"]);
    log.extend(execute(&after, &all, "ally").unwrap());
    let end = replay_events(&start, &log).unwrap();
    assert_eq!(for_viewer(&end, "hero")[0]["status"], "emptied");
    assert!(execute(&end, &open(), "hero").is_err());
    assert!(execute(&end, &all, "ally").is_err());
    assert_eq!(end["players"][0]["inventory"][0]["quantity"], 1);
    assert_eq!(end["players"][1]["inventory"].as_array().unwrap().len(), 2);
    let repeated = replay_events(&end, &log).unwrap();
    assert_eq!(end["players"], repeated["players"]);
    assert_eq!(end["loot_containers"], repeated["loot_containers"]);
    let mut containers = end["loot_containers"]["containers"]
        .as_array()
        .unwrap()
        .clone();
    containers
        .extend((0..65).map(|i| json!({"id":format!("drop-{i}"),"kind":"corpse","items":[]})));
    let normalized = sk_director::loot_containers::normalize_loot_containers_state(Some(
        &json!({"containers":containers}),
    ));
    assert_eq!(normalized["containers"][0]["id"], ID);
    assert_eq!(normalized["containers"].as_array().unwrap().len(), 61);
}

#[test]
fn cannot_reach_from_wrong_floor_far_away_in_combat_or_as_another_hero() {
    let start = city("CHEST-2");
    assert!(execute(&start, &open(), "ally").is_err());
    let mut locked = open();
    locked["container_id"] = json!("world-chest-astohan-stormberg-palace-0-0");
    assert_eq!(
        execute(&start, &locked, "hero").unwrap_err(),
        "WORLD_CHEST_LOCKED"
    );
    let opened = replay_events(&start, &execute(&start, &open(), "hero").unwrap()).unwrap();
    let cmd = take("hero", &for_viewer(&opened, "hero")[0]["items"]);
    for key in ["floor", "x", "combat", "location_id"] {
        for (mut state, request) in [(start.clone(), open()), (opened.clone(), cmd.clone())] {
            let world = &mut state["mechanics"]["positions"]["hero"]["world"];
            match key {
                "floor" => world[key] = json!(1),
                "x" => world[key] = json!(1104),
                "location_id" => world[key] = json!("elsewhere"),
                _ => state["mechanics"]["combat"]["active"] = json!(true),
            }
            assert!(execute(&state, &request, "hero").is_err(), "{key}");
            assert!(for_viewer(&state, "hero")
                .iter()
                .all(|c| c.get("items").is_none()));
        }
    }
}

#[test]
fn every_supply_chest_has_an_accessible_approach() {
    let source =
        std::fs::read_to_string(sk_core::data_root::join("data/world-chests-2014.json")).unwrap();
    let catalog: Value = serde_json::from_str(&source).unwrap();
    for row in catalog["chests"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|row| row["locked"] == false)
    {
        let mut state = city("CHEST-3");
        let mut command = open();
        command["container_id"] = row["id"].clone();
        let mut reached = false;
        for i in 0..16 {
            let angle = std::f64::consts::TAU * (i as f64) / 16.;
            let world = &mut state["mechanics"]["positions"]["hero"]["world"];
            world["x"] = json!(row["x"].as_f64().unwrap() + angle.cos() * 1.25);
            world["z"] = json!(row["z"].as_f64().unwrap() + angle.sin() * 1.25);
            if execute(&state, &command, "hero").is_ok() {
                reached = true;
                break;
            }
        }
        assert!(reached, "{}", row["id"]);
    }
}
