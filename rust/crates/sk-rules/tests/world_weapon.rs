//! Мирная цель, проверка до расхода и переход к инициативе после промаха.
use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::{
    context::{sequence_uuids, Context},
    dice_record::ServiceDice,
    normalize::normalize_campaign_state,
    pause::Halt,
    replay::replay_events,
    resolve::api,
};

const ID: &str = "astohan-stormberg-palace-0-resident-4";
const CITY: &str = "astohan-stormberg";
struct Fixed(i64);
impl Rng for Fixed {
    fn randint(&mut self, _: i64, max: i64) -> Result<i64, DiceError> {
        assert!(self.0 > 0, "отказ должен предшествовать броску");
        Ok(self.0.min(max))
    }
}
fn scene(item: &str, z: f64) -> Value {
    json!({"sessionCode":"WORLD","ruleset_id":"dnd_5e_2014","partyMemberIds":["hero"],
        "worldMap":{"currentLocationId":CITY,"locations":[{"id":CITY,"regionId":"shore"}]},
        "players":[{"id":"hero","character":"Ира","characterClass":"fighter","level":1,"hp":20,"maxHp":20,"speed":30,"armor":14,"proficiency":2,
        "abilities":{"str":10,"dex":10,"con":12,"int":10,"wis":10,"cha":10},
        "inventory":[{"id":"weapon","item_instance_id":"instance","catalog_id":format!("srd_5_2_1:{item}"),"type":"weapon","quantity":1,"equipped":true},
        {"id":"arrows","catalog_id":"srd_5_2_1:arrows-20","quantity":1}]}],
        "scene":{"turn":1,"location_id":CITY,"location":"Штормберг","cells":[{"x":1,"y":2,"type":"floor","revealed":true}]},
        "mechanics":{"positions":{"hero":{"x":1,"y":2,"world":{"x":1099.5,"z":z,"location_id":CITY}}},"combat":{"active":false}}})
}
fn attack(state: &Value, patch: Value, roll: i64) -> Result<(Value, Vec<Value>), Halt> {
    let initial = normalize_campaign_state(state)?;
    let mut cmd = sk_core::js::spread(
        &json!({"command_type":"MakeAttack","command_id":"opening","actor_id":"hero","resident_id":ID,"item_id":"weapon","server_authoritative":true}),
        patch,
    );
    if cmd["resident_id"].is_null() { sk_core::js::delete(&mut cmd, "resident_id"); }
    let ctx =
        Context::from_json(&json!({"serverAuthoritativeCombat":true,"allowedActorIds":["hero"]}));
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(roll), "world"));
    let outcome = api::resolve_command(
        &cmd,
        &initial,
        &mut dice,
        &ctx,
        &mut sequence_uuids("world"),
    )?;
    let events = &outcome.resolved().events;
    let after = replay_events(&initial, events)?;
    let history: Vec<Value> = serde_json::from_slice(&serde_json::to_vec(events).unwrap()).unwrap();
    assert_eq!(after, replay_events(&initial, &history)?);
    Ok((after, history))
}
#[test]
fn miss_starts_combat_and_spends_one_arrow() {
    let (after, events) = attack(
        &scene("shortbow", 215.),
        json!({"attack_modifier":999,"damage_amount":999,"armor_class":0}),
        1,
    )
    .unwrap();
    let event = events
        .iter()
        .find(|e| e["event_type"] == "AttackResolved")
        .unwrap();
    assert_eq!(event["payload"]["armor_class"], 10);
    assert_eq!(event["payload"]["hit"], false);
    assert_eq!(event["target_ids"], json!([ID]));
    assert_eq!(
        events
            .iter()
            .filter(|e| e["event_type"] == "AmmunitionSpent")
            .count(),
        1
    );
    assert!(!events.iter().any(|e| e["event_type"] == "ResidentDamaged"));
    assert!(events.iter().any(|e| e["event_type"] == "NpcAssaulted"));
    assert_eq!(after["mechanics"]["combat"]["active"], true);
}
#[test]
fn melee_critical_hits_only_the_chosen_resident() {
    let (after, events) = attack(&scene("longsword", 214.), json!({}), 20).unwrap();
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "AttackResolved" && e["payload"]["critical"] == true));
    assert_eq!(
        events
            .iter()
            .filter(|e| e["event_type"] == "ResidentDamaged")
            .count(),
        1
    );
    assert_eq!(after["mechanics"]["resident_vitals"][ID]["hp"], 0);
}
#[test]
fn illegal_strike_never_rolls() {
    for patch in [
        json!({"resident_id":"unknown"}),
        json!({"item_id":"absent"}),
        json!({"target_id":"hero"}),
        json!({"world_to":{"x":1099.5,"z":212.86}}),
    ] {
        assert!(attack(&scene("longsword", 214.), patch, 0).is_err());
    }
    let mut dead = scene("longsword", 214.);
    dead["mechanics"]["resident_vitals"][ID] = json!({"hp":0,"max_hp":4,"dead":true});
    assert!(attack(&dead, json!({}), 0).is_err());
    let mut empty = scene("shortbow", 215.);
    empty["players"][0]["inventory"]
        .as_array_mut()
        .unwrap()
        .pop();
    assert!(attack(&empty, json!({}), 0).is_err());
    assert!(attack(&scene("longsword", 225.), json!({"range_feet":999}), 0).is_err());
}

#[test]
fn street_opening_cost_and_return_keep_resident_health_and_world() {
    let mut initial = scene("shortbow", 215.);
    initial["players"][0]["abilities"]["dex"] = json!(18);
    initial["players"][0]["level"] = json!(5);
    let (active, events) = attack(&initial, json!({}), 1).unwrap();
    let combat = &active["mechanics"]["combat"];
    assert_eq!(combat["initiative"][0]["actor_id"], "hero");
    assert_eq!(combat["action_economy"]["hero"]["action"], false);
    assert_eq!(combat["world_origin"]["center"]["location_id"], CITY);
    assert_eq!(active["enemies"][0]["id"], ID);
    assert_eq!(active["mechanics"]["positions"][ID]["world"]["z"], 212.86);
    assert_eq!(
        events
            .iter()
            .filter(|e| e["event_type"] == "CombatStarted")
            .count(),
        1
    );
    assert_eq!(
        events
            .iter()
            .filter(|e| e["event_type"] == "AttackResolved")
            .count(),
        1
    );
    for hp in [2, 0] {
        let mut battle = active.clone();
        battle["enemies"][0]["hp"] = json!(hp);
        battle["enemies"][0]["alive"] = json!(hp > 0);
        let reason = if hp > 0 {
            "party_retreated"
        } else {
            "enemies_defeated"
        };
        let command = json!({"command_type":"EndCombat","command_id":"leave","actor_id":"hero","reason":reason,
            "expected_state_version":battle["state_version"]});
        let context = Context::from_json(
            &json!({"isAdmin":true,"isDirector":true,"serverAuthoritativeCombat":true}),
        );
        let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(1), "leave"));
        let outcome = api::resolve_command(
            &command,
            &battle,
            &mut dice,
            &context,
            &mut sequence_uuids("leave"),
        )
        .unwrap();
        let history: Vec<Value> =
            serde_json::from_slice(&serde_json::to_vec(&outcome.resolved().events).unwrap())
                .unwrap();
        let city = replay_events(&battle, &history).unwrap();
        assert_eq!(city["mechanics"]["combat"]["active"], false);
        assert!(city.get("world_assault").is_none());
        assert_eq!(city["scene"]["location_id"], CITY);
        assert_eq!(
            city["mechanics"]["positions"]["hero"]["world"],
            initial["mechanics"]["positions"]["hero"]["world"]
        );
        assert_eq!(city["mechanics"]["resident_vitals"][ID]["hp"], hp);
        assert_eq!(city["mechanics"]["resident_vitals"][ID]["dead"], hp == 0);
        assert_eq!(
            city["mechanics"]["resident_vitals"][ID]["world"]["z"],
            212.86
        );
        if hp > 0 {
            let (renewed, _) = attack(&city, json!({"command_id":"again"}), 1).unwrap();
            assert_eq!(renewed["enemies"][0]["hp"], hp);
        } else {
            assert!(attack(&city, json!({"command_id":"again"}), 0).is_err());
        }
    }
}

#[test]
fn empty_hands_use_strength_or_martial_arts_without_equipping_the_pack() {
    let mut hero = scene("longsword", 214.);
    assert!(attack(&hero, json!({"item_id":null}), 0).is_err());
    hero["players"][0]["inventory"][0]["equipped"] = json!(false);
    assert!(attack(&hero, json!({}), 0).is_err());
    hero["players"][0]["attackProfile"] =
        json!({"damage_amount":999,"range_feet":500,"attack_modifier":99});
    let (_, events) = attack(&hero, json!({"item_id":null}), 20).unwrap();
    let damage = events
        .iter()
        .find(|e| e["event_type"] == "ResidentDamaged")
        .unwrap();
    assert_eq!(damage["payload"]["amount"], 1);
    hero["players"][0]["characterClass"] = json!("monk");
    hero["players"][0]["abilities"]["dex"] = json!(14);
    let (_, events) = attack(&hero, json!({"item_id":null}), 20).unwrap();
    let damage = events
        .iter()
        .find(|e| e["event_type"] == "ResidentDamaged")
        .unwrap();
    assert_eq!(damage["payload"]["amount"], 10);
}

#[test]
fn no_survivor_means_world_turns_unless_a_real_guard_saw_the_attack() {
    let mut alone = scene("longsword", 214.);
    let catalog: Value =
        serde_json::from_str(include_str!("../../../../data/open-world-residents.json")).unwrap();
    for person in catalog["residents"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|v| v["location_id"] == CITY && v["id"] != ID)
    {
        alone["mechanics"]["resident_vitals"][person["id"].as_str().unwrap()] =
            json!({"hp":0,"max_hp":11,"dead":true});
    }
    let (after, events) = attack(&alone, json!({}), 20).unwrap();
    assert_eq!(after["mechanics"]["world_turns"]["actor_id"], "hero");
    assert_ne!(after["mechanics"]["combat"]["active"], true);
    assert!(!events.iter().any(|e| e["event_type"] == "CombatStarted"));
    let turn =
        json!({"actor_id":"hero","order":["hero"],"round":3,"speed_m":9.144,"remaining_m":1.});
    alone["mechanics"]["world_turns"] = turn.clone();
    let (after, events) = attack(&alone, json!({}), 20).unwrap();
    assert_eq!(after["mechanics"]["world_turns"], turn);
    assert!(!events.iter().any(|e| e["event_type"] == "WorldTurnChanged"));
    let guard = "astohan-stormberg-palace-0-resident-5";
    alone["mechanics"]["resident_vitals"][guard] = json!({"hp":8,"max_hp":11,"dead":false,
       "world":{"x":1099.5,"z":215.5,"location_id":CITY}});
    for roll in [1, 20] {
        let (after, _) = attack(&alone, json!({}), roll).unwrap();
        assert_eq!(after["mechanics"]["combat"]["active"], true);
        let enemies = after["enemies"].as_array().unwrap();
        assert!(enemies.iter().any(|e| e["id"] == guard && e["hp"] == 8));
        assert_eq!(enemies.iter().any(|e| e["id"] == ID), roll == 1);
    }
}

#[test]
fn distance_after_the_actual_step_decides_street_retreat() {
    let mut initial = scene("shortbow", 215.);
    initial["players"][0]["abilities"]["dex"] = json!(18);
    let (active, _) = attack(&initial, json!({}), 1).unwrap();
    let hero = &active["mechanics"]["positions"]["hero"];
    let x = hero["combat_point"]["x"].as_f64().unwrap();
    let z = hero["combat_point"]["z"].as_f64().unwrap();
    for (distance, escaped) in [(26.5, false), (26.95, true)] {
        let mut battle = active.clone();
        // Стартуем в десяти сантиметрах от границы отрыва. Шаг героя
        // проверяет обычный MoveActor вместе с геометрией настоящего города.
        for (i, enemy) in active["enemies"].as_array().unwrap().iter().enumerate() {
            let id = enemy["id"].as_str().unwrap();
            let ex = x - distance - i as f64 * 2.;
            let cell = (ex / 1.524).round() as i64;
            battle["mechanics"]["positions"][id] = json!({"x":cell,"y":hero["y"],
                "combat_point":{"x":ex,"z":z}});
            battle["enemies"][i]["x"] = json!(cell);
            battle["enemies"][i]["y"] = hero["y"].clone();
        }
        let command = json!({"command_type":"MoveActor","command_id":"step","actor_id":"hero",
            "to":{"x":hero["x"],"y":hero["y"]},"combat_point":{"x":x+0.1,"z":z},
            "expected_state_version":battle["state_version"]});
        let context = Context::from_json(
            &json!({"allowedActorIds":["hero"],"serverAuthoritativeCombat":true}),
        );
        let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(1), "step"));
        let outcome = api::resolve_command(
            &command,
            &battle,
            &mut dice,
            &context,
            &mut sequence_uuids("step"),
        )
        .unwrap();
        let events = &outcome.resolved().events;
        let next = replay_events(&battle, events).unwrap();
        assert_eq!(next["mechanics"]["combat"]["active"], !escaped);
        assert_eq!(
            events
                .iter()
                .any(|e| e["event_type"] == "CombatEnded"
                    && e["payload"]["reason"] == "party_retreated"),
            escaped
        );
        if escaped {
            assert!(
                next["mechanics"]["positions"]["hero"]["world"]["x"]
                    .as_f64()
                    .unwrap()
                    > 1099.5
            );
        }
    }
}

// На открытом участке вне площадок один шаг атласа даёт 1,25 м.
// Раненый житель остаётся на сохранённом месте независимо от расписания.
#[test]
fn street_range_is_checked_before_dice_and_respects_the_actual_window() {
    let line = |bow: &str, dx: f64, dz: f64| {
        let mut initial = scene(bow, 250.);
        initial["mechanics"]["positions"]["hero"]["world"]["x"] = json!(180.);
        initial["mechanics"]["resident_vitals"][ID] = json!({
            "hp":3,"max_hp":4,"world":{
                "x":180.+dx*0.3048/1.25,"z":250.+dz*0.3048/1.25,"location_id":CITY
            }
        });
        initial
    };
    for (bow, dx, dz) in [
        ("shortbow", 300., 0.),
        ("longbow", 490., 0.),
        ("longbow", 480., 360.),
    ] {
        let initial = line(bow, dx, dz);
        let (active, events) = attack(&initial, json!({}), 1).unwrap();
        let combat = &active["mechanics"]["combat"];
        assert_eq!(combat["active"], true);
        let mid = combat["world_origin"]["originCell"]["x"].as_i64().unwrap();
        assert!((25..=49).contains(&mid));
        let positions = &active["mechanics"]["positions"];
        for (axis, ft) in [("x", dx), ("z", dz)] {
            let at = |id: &str| positions[id]["combat_point"][axis].as_f64().unwrap();
            assert!((at(ID) - at("hero") - ft * 0.3048).abs() < 1e-6);
        }
        assert_eq!(events.iter().filter(|e| e["event_type"] == "AmmunitionSpent").count(), 1);
    }
    let (_, events) = attack(&line("shortbow",300.,0.), json!({}), 20).unwrap();
    assert!(events.iter().any(|e| e["event_type"] == "ResidentDamaged"));
    for dx in [490.1, 600.] {
        let failure = attack(&line("longbow", dx, 0.), json!({}), 0).unwrap_err();
        assert_eq!(failure.code(), Some("WORLD_ASSAULT_TOO_WIDE"));
    }
    // Простенок городских ворот прерывает линию даже в пределах дальности.
    let mut hidden = line("longbow", 0., 0.);
    hidden["mechanics"]["positions"]["hero"]["world"] = json!({"x":1110.,"z":172.,"location_id":CITY});
    hidden["mechanics"]["resident_vitals"][ID]["world"] = json!({"x":1110.,"z":178.,"location_id":CITY});
    let failure = attack(&hidden, json!({}), 0).unwrap_err();
    assert_eq!(failure.code(), Some("TARGET_NOT_FOUND"));
    let failure = attack(&line("shortbow", 321., 0.), json!({}), 0).unwrap_err();
    assert_eq!(failure.code(), Some("ATTACK_OUT_OF_RANGE"));
}

#[test]
fn street_law_miss_then_lethal_initiative_attack_records_one_new_crime() {
    let mut initial = scene("longsword", 214.);
    initial["players"][0]["abilities"]["dex"] = json!(18);
    let (mut battle, opening) = attack(&initial, json!({}), 1).unwrap();
    assert_eq!(opening.iter().filter(|e| e["event_type"] == "NpcAssaulted").count(), 1);
    assert_eq!(battle["world_deeds"]["deeds"][0]["assault_outcome"], "miss");
    battle["mechanics"]["combat"]["action_economy"]["hero"]["action"] = json!(true);
    let mut events = attack(&battle, json!({"command_id":"finish","resident_id":null,
        "target_id":ID,"expected_state_version":battle["state_version"]}), 20).unwrap().1;
    assert!(events.iter().any(|e| e["event_type"] == "DamageApplied" && e["payload"]["hp_after"] == 0));
    let reports: Vec<_> = events.iter().filter(|e| e["event_type"] == "NpcAssaulted" || e["event_type"] == "NpcDied").collect();
    assert_eq!(reports.len(), 1);
    assert_eq!(reports[0]["payload"]["dead"], true);
    assert_eq!(reports[0]["payload"]["law_actor_id"], "hero");
    assert!(!reports[0]["payload"]["witness_ids"].as_array().unwrap().is_empty());
    for (i, event) in events.iter_mut().enumerate() {
        event["event_id"] = json!(format!("strike-{i}"));
    }
    let after = replay_events(&battle, &events).unwrap();
    let crimes = after["law"]["crimes"].as_array().unwrap();
    assert_eq!(crimes.len(), battle["law"]["crimes"].as_array().map_or(0, Vec::len) + 1);
    assert_eq!(crimes.last().unwrap()["kind"], "murder");
    let history: Vec<Value> = serde_json::from_slice(&serde_json::to_vec(&events).unwrap()).unwrap();
    assert_eq!(after, replay_events(&battle, &history).unwrap());
}
