//! Наблюдатели сохраняют место в мире и не участвуют в локальной схватке.
use serde_json::{json, Value};
use sk_core::game;
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::{
    areas::shape::spell_targets_at,
    context::{sequence_uuids, Context},
    dice_record::ServiceDice,
    normalize::normalize_campaign_state,
    replay::replay_events,
    resolve::api,
};

const CITY: &str = "astohan-stormberg";
const RESIDENT: &str = "astohan-stormberg-palace-0-resident-4";

struct Miss;
impl Rng for Miss {
    fn randint(&mut self, _: i64, _: i64) -> Result<i64, DiceError> {
        Ok(1)
    }
}
fn step(state: &Value, command: Value, ctx: Value) -> Value {
    let mut dice = ServiceDice::new(DiceService::deterministic(Miss, "observer"));
    let result = api::resolve_command(
        &command,
        state,
        &mut dice,
        &Context::from_json(&ctx),
        &mut sequence_uuids("observer"),
    )
    .unwrap();
    let events = &result.resolved().events;
    let history: Vec<Value> = serde_json::from_slice(&serde_json::to_vec(events).unwrap()).unwrap();
    let next = replay_events(state, events).unwrap();
    assert_eq!(next, replay_events(state, &history).unwrap());
    next
}
#[test]
fn distant_and_upstairs_players_never_borrow_their_old_tactical_cell() {
    let hero = |id: &str| {
        json!({"id":id,"character":id,"characterClass":"fighter","level":1,"hp":20,"maxHp":20,
        "x":24,"y":24,"speed":30,"armor":14,"proficiency":2,
        "abilities":{"str":10,"dex":if id=="hero"{18}else{10},"con":12,"int":10,"wis":10,"cha":10},
        "inventory":[{"id":"weapon","item_instance_id":format!("weapon-{id}"),"catalog_id":"srd_5_2_1:shortbow","type":"weapon","quantity":1,"equipped":true},
        {"id":"arrows","catalog_id":"srd_5_2_1:arrows-20","quantity":1}]})
    };
    let point = |x: f64, z: f64| json!({"x":24,"y":24,"world":{"x":x,"z":z,"location_id":CITY}});
    let mut state = json!({"sessionCode":"OUTSIDE","ruleset_id":"dnd_5e_2014","partyMemberIds":["hero","near","omar","upstairs"],
        "worldMap":{"currentLocationId":CITY,"locations":[{"id":CITY,"regionId":"shore"}]},
        "players":[hero("hero"),hero("near"),hero("omar"),hero("upstairs")],
        "scene":{"turn":1,"location_id":CITY,"location":"Штормберг","cells":[{"x":24,"y":24,"type":"floor","revealed":true}]},
        "mechanics":{"positions":{"hero":point(1099.5,215.),"near":point(1101.,215.),
        "omar":point(1104.,320.),"upstairs":point(1099.5,215.)},"combat":{"active":false}}});
    state["mechanics"]["positions"]["upstairs"]["world"]["floor"] = json!(1);
    let initial = normalize_campaign_state(&state).unwrap();
    let active = step(
        &initial,
        json!({"command_type":"MakeAttack","command_id":"open","actor_id":"hero","resident_id":RESIDENT,"item_id":"weapon","server_authoritative":true}),
        json!({"serverAuthoritativeCombat":true,"allowedActorIds":["hero"]}),
    );
    let active = normalize_campaign_state(&active).unwrap();
    let combat = &active["mechanics"]["combat"];
    assert_eq!(combat["world_origin"]["world_assault"], true);
    let queue = combat["initiative"].as_array().unwrap();
    let affected = spell_targets_at(
        &active,
        &json!({"actor_id":"hero","to":{"x":24,"y":24}}),
        &json!({"id":"fireball","target":"point","kind":"area-save","radius":20}),
    );
    for id in ["hero", "near", RESIDENT] {
        assert!(game::actor_position(&active, id).is_some(), "{id}");
        assert!(queue.iter().any(|entry| entry["actor_id"] == id), "{id}");
    }
    assert!(affected.iter().any(|a| a["id"] == "hero"));
    for id in ["omar", "upstairs"] {
        assert!(game::player_actor(&active, id).is_some());
        assert!(game::find_actor(&active, id).is_none());
        assert!(game::actor_position(&active, id).is_none());
        assert!(active["mechanics"]["positions"].get(id).is_none());
        assert!(!queue.iter().any(|entry| entry["actor_id"] == id));
        assert!(!affected.iter().any(|a| a["id"] == id));
    }
    let mut old = active.clone();
    old["world_assault"]
        .as_object_mut()
        .unwrap()
        .remove("bystanders");
    old["mechanics"]["positions"]["omar"] = json!({"x":24,"y":24});
    assert!(game::actor_position(&old, "omar").is_none());
    let city = step(
        &active,
        json!({"command_type":"EndCombat","command_id":"leave","actor_id":"hero","reason":"party_retreated","expected_state_version":active["state_version"]}),
        json!({"isAdmin":true,"isDirector":true,"serverAuthoritativeCombat":true}),
    );
    for id in ["omar", "upstairs"] {
        assert_eq!(
            city["mechanics"]["positions"][id],
            initial["mechanics"]["positions"][id]
        );
        let restored = game::find_actor(&city, id).unwrap();
        assert_eq!(restored["x"], 24);
        assert_eq!(restored["y"], 24);
    }
}
