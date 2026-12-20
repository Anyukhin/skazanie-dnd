use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::{
    context::{sequence_uuids, Context},
    dice_record::ServiceDice,
    outcome::Outcome,
    replay::replay_events,
    resolve::api,
};

struct Low;
impl Rng for Low {
    fn randint(&mut self, minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        Ok(minimum)
    }
}
fn run(state: &Value, command: Value, owner: &str) -> Result<Outcome, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(Low, "throw"));
    let mut uuid = sequence_uuids("throw");
    let context = Context::from_json(
        &json!({"isAdmin":false,"serverAuthoritativeCombat":true,"allowedActorIds":[owner],"spellConsentActors":["ally"]}),
    );
    api::resolve_command(&command, state, &mut dice, &context, &mut uuid)
        .map_err(|e| format!("{e:?}"))
}
fn scene() -> Value {
    let actor = |id: &str, x: i64, y: i64, strength: i64| json!({"id":id,"character":id,"hp":20,"maxHp":20,"speed":30,"proficiency":2,"backgroundSkillProficiencies":["athletics"],"abilities":{"str":strength,"dex":10},"weight_lb":100,"inventory":[{"id":"food","catalog_id":"srd_5_2_1:rations-one-day","quantity":2,"name":"Сухой паёк","weight":2,"type":"consumable"}],"x":x,"y":y});
    let cells: Vec<_> = (0..100)
        .map(|i| json!({"x":i%10,"y":i/10,"type":"floor","revealed":true}))
        .collect();
    json!({"sessionCode":"THROW","ruleset_id":"dnd_5e_2014","ruleset_version":"2014.1.0","engine_mode":"enforce",
 "partyMemberIds":["hero","ally"],"activePlayerId":"hero","players":[actor("hero",1,2,20),actor("ally",2,2,10)],
 "enemies":[actor("foe",1,3,10)],"scene":{"turn":1,"cells":cells},"mechanics":{"combat":{
 "active":true,"active_index":0,"round":1,"initiative":[{"actor_id":"hero","total":18},{"actor_id":"ally","total":16},{"actor_id":"foe","total":12}],
 "action_economy":{"hero":{"action":true},"ally":{"reaction":false}}}}})
}

fn toss(y: i64) -> Value {
    json!({"command_type":"UseCombatAction","command_id":"t1","actor_id":"hero","action_id":"throw-item","item_id":"food","to":{"x":1,"y":y},"combat_point":{"x":1.524,"z":1.524*y as f64+0.12}})
}
#[test]
fn throw_pick_up_and_replay() {
    let state = scene();
    let result = run(&state, toss(1), "hero").unwrap();
    let after = replay_events(&state, &result.resolved().events).unwrap();
    assert_eq!(
        after["mechanics"]["combat"]["action_economy"]["hero"]["action"],
        false
    );
    assert_eq!(
        after["players"][0]["inventory"][0]["quantity"].as_f64(),
        Some(1.)
    );
    let c = &after["loot_containers"]["containers"][0];
    assert_eq!(c["combat_point"], toss(1)["combat_point"]);
    let flight = &after["battleLog"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["type"] == "loot-container")
        .unwrap()["thrownItem"];
    assert_eq!(flight["container_id"], c["id"]);
    assert_eq!(flight["combat_point"], c["combat_point"]);
    assert!(flight.get("item_id").is_none());
    assert_eq!(c["items"][0]["quantity"].as_f64(), Some(1.));
    let pickup = json!({"command_type":"LootContainer","command_id":"t2","actor_id":"hero","container_id":c["id"],"lines":[{"item_instance_id":c["items"][0]["item_instance_id"],"quantity":1}]});
    let result = run(&after, pickup.clone(), "hero").unwrap();
    let end = replay_events(&after, &result.resolved().events).unwrap();
    assert_eq!(
        end["players"][0]["inventory"][0]["quantity"].as_f64(),
        Some(2.)
    );
    assert_eq!(end["loot_containers"]["containers"][0]["status"], "emptied");
    assert!(run(&end, pickup, "hero").is_err());
}
#[test]
fn rejects_invalid_throws() {
    let state = scene();
    assert!(run(&state, toss(1), "ally").is_err());
    assert!(run(&state, toss(9), "hero").is_err());
    let mut invalid = toss(1);
    invalid["item_id"] = json!("fake");
    assert!(run(&state, invalid, "hero").is_err());
    for (field, val) in [
        ("equipped", json!(true)),
        ("attuned_to", json!("hero")),
        ("catalog_id", json!("srd_5_2_1:dagger")),
        ("catalog_id", json!("srd_5_2_1:oil")),
    ] {
        let mut s = state.clone();
        s["players"][0]["inventory"][0][field] = val;
        assert!(run(&s, toss(1), "hero").is_err(), "{field}");
    }
    let mut wall = state.clone();
    wall["scene"]["cells"][11]["type"] = json!("wall");
    assert!(run(&wall, toss(0), "hero").is_err());
    let mut hidden = state.clone();
    hidden["scene"]["cells"][11]["revealed"] = json!(false);
    assert!(run(&hidden, toss(1), "hero").is_err());
}

#[test]
fn pickup_after_street_combat_uses_atlas_and_floor() {
    let mut state = scene();
    state["scene"]["location_id"] = json!("astohan-stormberg");

    state["world_assault"] = json!({"site":{"x":1104.0,"z":175.0}, "positions":{}, "enemies":[]});
    state["scene"]["cells"] = json!((0..100)
        .map(|i| json!({"x":20+i%10,"y":19+i/10,"type":"floor","revealed":true}))
        .collect::<Vec<_>>());
    state["mechanics"]["positions"] =
        json!({"hero":{"x":24,"y":21},"foe":{"x":26,"y":21},"ally":{"x":21,"y":21}});
    let mut cmd = toss(1);
    cmd["to"] = json!({"x":24,"y":26});
    cmd["combat_point"] = json!({"x":24.*1.524,"z":26.*1.524});
    let thrown = run(&state, cmd, "hero").unwrap();
    let mut after = replay_events(&state, &thrown.resolved().events).unwrap();
    let world = after["loot_containers"]["containers"][0]["world"].clone();
    assert!(world["z"].as_f64().unwrap() > 175.);
    after.as_object_mut().unwrap().remove("world_assault");
    after["mechanics"]["combat"]["active"] = json!(false);
    after["mechanics"]["positions"]["hero"]["world"] = world;
    let c = &after["loot_containers"]["containers"][0];
    let pickup = json!({"command_type":"LootContainer","command_id":"t2","actor_id":"hero","container_id":c["id"],"lines":[{"item_instance_id":c["items"][0]["item_instance_id"],"quantity":1}]});
    let result = run(&after, pickup.clone(), "hero").unwrap();
    let end = replay_events(&after, &result.resolved().events).unwrap();
    assert_eq!(
        end["players"][0]["inventory"][0]["quantity"].as_f64(),
        Some(2.)
    );
    after["loot_containers"]["containers"][0]["world"]["floor"] = json!(1);
    assert!(run(&after, pickup.clone(), "hero").is_err());
    after["loot_containers"]["containers"][0]["world"] =
        json!({"x":1104,"z":224,"location_id":"astohan-stormberg"});
    assert!(run(&after, pickup, "hero").is_err());
}

#[test]
fn one_item_cannot_be_duplicated_or_picked_up_out_of_reach() {
    let mut state = scene();
    state["players"][0]["inventory"][0]["quantity"] = json!(1);
    state["players"][1]["inventory"] = json!([]);
    let thrown = run(&state, toss(0), "hero").unwrap();
    let mut after = replay_events(&state, &thrown.resolved().events).unwrap();
    assert!(after["players"][0]["inventory"]
        .as_array()
        .unwrap()
        .is_empty());
    let c = &after["loot_containers"]["containers"][0];
    let pickup = json!({"command_type":"LootContainer","command_id":"t2","actor_id":"hero","container_id":c["id"],"lines":[{"item_instance_id":c["items"][0]["item_instance_id"],"quantity":1}]});
    assert!(run(&after, pickup.clone(), "hero").is_err());
    after["mechanics"]["positions"]["hero"] = json!({"x":1,"y":1});
    let mut excess = pickup.clone();
    excess["lines"][0]["quantity"] = json!(2);
    assert!(run(&after, excess, "hero").is_err());
    let picked = run(&after, pickup, "hero").unwrap();
    let mut end = replay_events(&after, &picked.resolved().events).unwrap();
    assert_eq!(end["players"][0]["inventory"][0]["id"], "food");
    let created = thrown
        .resolved()
        .events
        .iter()
        .find(|e| e["event_type"] == "LootContainerCreated")
        .unwrap();
    sk_director::loot_containers::apply_loot_container_event(&mut end, created).unwrap();
    assert_eq!(end["loot_containers"]["containers"][0]["status"], "emptied");
    assert_eq!(
        end["players"][0]["inventory"][0]["quantity"].as_f64(),
        Some(1.)
    );
}

#[test]
fn rejects_aliases_before_moving_a_stack() {
    for (original, alias) in [("food  bag", "food bag"), ("ｆood", "food")] {
        let mut state = scene();
        let mut cmd = toss(1);
        state["players"][0]["inventory"][0]["id"] = json!(original);
        cmd["item_id"] = json!(original);
        let mut other = state["players"][0]["inventory"][0].clone();
        other["id"] = json!(alias);
        let check = |s: &Value| {
            assert!(run(s, cmd.clone(), "hero")
                .unwrap_err()
                .contains("THROW_ITEM_INVALID"));
            assert!(sk_rules::throw_item::options(s, "hero")
                .iter()
                .all(|i| i["item_id"] != original));
        };
        check(&state);
        state["players"][0]["inventory"]
            .as_array_mut()
            .unwrap()
            .push(other);
        check(&state);
        cmd["item_id"] = json!(alias);
        let thrown = run(&state, cmd, "hero").unwrap();
        let after = replay_events(&state, &thrown.resolved().events).unwrap();
        assert_eq!(
            after["players"][0]["inventory"][0]["quantity"].as_f64(),
            Some(2.)
        );
        assert_eq!(
            after["players"][0]["inventory"][1]["quantity"].as_f64(),
            Some(1.)
        );
    }
}

#[test]
fn rejects_owner_aliases_before_creating_a_container() {
    let owner = "hero  one";
    let mut state = scene();
    state["players"][0]["id"] = json!(owner);
    state["activePlayerId"] = json!(owner);
    state["partyMemberIds"][0] = json!(owner);
    state["mechanics"]["combat"]["initiative"][0]["actor_id"] = json!(owner);
    state["mechanics"]["combat"]["action_economy"][owner] = json!({"action":true});
    let mut cmd = toss(1);
    cmd["actor_id"] = json!(owner);
    assert!(run(&state, cmd, owner).is_err());
    assert!(sk_rules::throw_item::options(&state, owner).is_empty());
}
