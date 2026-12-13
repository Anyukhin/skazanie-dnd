//! Путь новой кампании от мастера до событий посещения и восстановления.
//! Заглушка без модели, без сети и без рабочего хранилища.

use serde_json::{json, Value};
use sk_agents::campaign_bootstrap::CampaignBootstrapper;
use sk_dice::{DiceService, SequenceRng};
use sk_npc_world::residents::{populate_new_campaign, POLICY};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api::resolve_command;

async fn opening(astohan: bool) -> Value {
    let mut input = json!({
        "code":"RESIDENTS", "players":[{"id":"hero","name":"Лада","character":"Лада","hp":12,"maxHp":12,"armor":12,"speed":30}],
        "world":{"genre":"фэнтези","startingLocation":"Лесная деревня Липки","premise":"Город Вальд ждёт обоз."}
    });
    if astohan {
        input["worldTemplateId"] = json!("astohan-plains");
    }
    CampaignBootstrapper::default().create(&input).await.expect("мастер кампании")
}

fn travel(state: &Value, id: &str, name: &str, index: usize) -> Vec<Value> {
    let command = json!({
        "command_type":"AdvanceScene","command_id":format!("arrive-{index}"),
        "scene_args":{"title":name,"location":name,"location_id":id,"objective":"Осмотреться"}
    });
    let mut dice = ServiceDice::new(DiceService::deterministic(SequenceRng::new(vec![]), "travel"));
    let mut uuid = sequence_uuids(&format!("travel-{index}"));
    match resolve_command(&command, state, &mut dice, &Context::from_json(&json!({"isAdmin":true})), &mut uuid).expect("переход") {
        Outcome::Committed(result) => result.events,
        _ => panic!("переход не требует выбора"),
    }
}

fn arrivals(events: &[Value]) -> Vec<&Value> {
    events.iter().filter(|event| event["event_type"] == "NpcSocialProfileUpserted").collect()
}

#[tokio::test]
async fn residents_enter_only_new_campaigns_once_after_scenario_contacts() {
    let mut initial = opening(true).await;
    let legacy_events = travel(&initial, "astohan-mittlayd", "Митглайд", 0);
    assert_eq!(arrivals(&legacy_events).len(), 1);
    let previous = initial["social"].clone();
    populate_new_campaign(&mut initial);
    assert_eq!(initial["social"], previous, "аудиенция без добавочных зрителей");
    let start = normalize_campaign_state(&initial).unwrap();
    assert_eq!(start["resident_policy_id"], POLICY);
    let first = travel(&start, "astohan-mittlayd", "Митглайд", 1);
    let npcs = arrivals(&first);
    assert_eq!(npcs.len(), 5);
    assert_eq!(npcs[0]["payload"]["npc"]["id"], "astohan-lars");
    for event in &npcs[1..] {
        assert_eq!(event["visibility"], "gm_only");
        assert_eq!(event["payload"]["npc"]["known_fact_ids"], json!([]));
    }
    let town = replay_events(&start, &first).unwrap();
    let leave = travel(&town, "astohan-mirror-lake", "Озеро Двух Отражений", 2);
    assert_eq!(arrivals(&leave)[0]["payload"]["npc"]["id"], "resident-inna");
    let lake = replay_events(&town, &leave).unwrap();
    let back = travel(&lake, "astohan-mittlayd", "Митглайд", 3);
    assert!(arrivals(&back).is_empty());
    let saved = normalize_campaign_state(&replay_events(&lake, &back).unwrap()).unwrap();
    sk_rules::schema::shape::check_campaign_state(&saved).unwrap();
    let all = [first, leave, back].concat();
    let replayed = normalize_campaign_state(&replay_events(&start, &all).unwrap()).unwrap();
    assert_eq!(saved["social"], replayed["social"]);
    assert_eq!(saved["npc_world"], replayed["npc_world"]);
}

#[tokio::test]
async fn free_world_uses_real_geography_and_retains_the_original_contact_and_story() {
    let mut state = opening(false).await;
    let prologue = state["messages"].clone();
    let contact = state["social"]["npcs"][0].clone();
    let atlas = state["worldMap"].clone();
    populate_new_campaign(&mut state);
    assert_eq!(state["social"]["npcs"][0], contact);
    assert_eq!(state["messages"], prologue);
    assert_eq!(state["worldMap"], atlas);
    assert_eq!(state["social"]["npcs"].as_array().unwrap().len(), 3);
    let town = atlas["locations"].as_array().unwrap().iter().find(|p| p["name"] == "Вальд").unwrap();
    let events = travel(&state, town["id"].as_str().unwrap(), "Вальд", 1);
    assert_eq!(arrivals(&events).len(), 3);
    let after = replay_events(&state, &events).unwrap();
    for event in arrivals(&events) {
        let npc = &event["payload"]["npc"];
        assert_eq!(npc["location_id"], town["id"]);
        assert!(after["social"]["npcs"].as_array().unwrap().iter().any(|entry| entry["id"] == npc["id"]));
    }
}
