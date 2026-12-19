//! Открытие путей по рассказу хранителя. Поиск на месте, переход к тайнику
//! и чтение письма проверяет `test/astohan-cave-route-api.test.mjs`.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

const CAVE: &str = "astohan-smugglers-cave";
const MILL: &str = "astohan-redstone";
const LAIR: &str = "astohan-vulkanis-brazier";
const WOODS: &str = "astohan-cursed-woods";

struct NoRoll;
impl Rng for NoRoll {
    fn randint(&mut self, _: i64, _: i64) -> Result<i64, DiceError> {
        panic!("открытие пути не требует броска")
    }
}

fn fact_id(clue: &str) -> String {
    format!("fact:secret:scenario:astohan-dragon-hunt:{clue}")
}

fn campaign() -> Value {
    let facts: Vec<_> = ["mittlayd-informant", "eldrin-lava-path", "redstone-tower-rumor"].iter().map(|clue| json!({
        "id": fact_id(clue), "subject_id": "location:mill", "predicate": "gm_secret", "visibility": "gm_only", "status": "active", "summary": "Сведения от хранителя", "object": "clue"
    })).collect();
    json!({
        "sessionCode": "CAVE", "ruleset_id": "dnd_5e_2014", "engine_mode": "enforce",
        "campaignConcept": { "campaign_mode": "adventure", "arc": { "version": "skazanie:scenario-arc-v1", "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } },
        "partyMemberIds": ["lada", "gleb"], "activePlayerId": "lada",
        "players": [
            {"id":"lada", "character":"Лада", "hp":20, "maxHp":20, "x":1, "y":1},
            {"id":"gleb", "character":"Глеб", "hp":20, "maxHp":20, "x":2, "y":1}
        ],
        "enemies": [], "scene": {"location": "Редстоуновка", "location_id": MILL},
        "worldMemory": {"facts":facts},
        "worldMap": {
            "locations":[
                {"id":MILL, "name":"Редстоуновка", "kind":"village", "known":true, "x":10, "y":100},
                {"id":CAVE, "name":"Пещера Чёрного Эха", "kind":"dungeon", "known":false, "x":160, "y":100},
                {"id":LAIR, "name":"Жаровня Вулканиса", "kind":"dungeon", "known":false, "x":310, "y":100},
                {"id":WOODS, "name":"Проклятый лес", "kind":"forest", "known":true, "x":460, "y":100}
            ],
            "routes":[
                {"id":"trail", "from":MILL, "to":CAVE, "kind":"trail", "discovered":false, "distance":3},
                {"id":"lava", "from":LAIR, "to":CAVE, "kind":"pass", "discovered":false, "distance":6},
                {"id":"woods", "from":WOODS, "to":CAVE, "kind":"trail", "discovered":false, "distance":4}
            ]
        }
    })
}

fn reveal(state: &Value, clue: &str, listeners: &[&str]) -> Vec<Value> {
    let command = json!({
        "command_type":"RecordKnowledgeRevelation", "command_id":format!("tell-{clue}"),
        "fact_id": fact_id(clue), "target_ids":listeners,
    });
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRoll, "map"));
    let mut uuid = sequence_uuids("map");
    match api::resolve_command(&command, state, &mut dice, &Context::from_json(&json!({"isAdmin": true})), &mut uuid).expect("запись знания") {
        Outcome::Committed(result) => result.events,
        _ => panic!("знание без окна реакции"),
    }
}

fn opens(events: &[Value]) -> Vec<&Value> {
    events.iter().filter(|e| e["event_type"] == "ScenarioMapRevealed").collect()
}

fn visible(state: &Value, field: &str, id: &str, flag: &str) -> bool {
    state["worldMap"][field].as_array().expect("карта").iter().find(|row| row["id"] == id).expect("метка")[flag] == true
}

#[test]
fn shared_knowledge_opens_only_the_earned_routes_and_old_replay_is_unchanged() {
    let state = campaign();
    let events = reveal(&state, "mittlayd-informant", &["lada", "gleb"]);
    let markers = opens(&events);
    assert_eq!(markers.len(), 1, "{events:#?}");
    assert_eq!(markers[0]["visibility"], "party");
    assert_eq!(markers[0]["payload"]["location_ids"], json!([CAVE]));
    assert_eq!(markers[0]["payload"]["route_ids"], json!(["trail", "woods"]));
    assert!(!markers[0].to_string().contains(LAIR));
    let old: Vec<_> = events.iter().filter(|e| e["event_type"] != "ScenarioMapRevealed").cloned().collect();
    let legacy = replay_events(&state, &old).expect("старый журнал");
    assert!(!visible(&legacy, "locations", CAVE, "known"));
    let after = replay_events(&state, &events).expect("новый журнал");
    assert!(visible(&after, "locations", CAVE, "known"));
    assert!(visible(&after, "routes", "trail", "discovered"));
    assert!(!visible(&after, "routes", "lava", "discovered"));
    assert_eq!(replay_events(&legacy, &[markers[0].clone()]).expect("продолжение"), after);
    assert!(opens(&reveal(&after, "mittlayd-informant", &["lada", "gleb"])).is_empty());
}

#[test]
fn a_personal_secret_does_not_leak_through_another_public_discovery() {
    let state = campaign();
    let private = reveal(&state, "eldrin-lava-path", &["lada"]);
    assert!(opens(&private).is_empty());
    let after = replay_events(&state, &private).expect("тайна Лады");
    let other = reveal(&after, "redstone-tower-rumor", &["lada", "gleb"]);
    assert!(opens(&other).is_empty());
    let public = reveal(&after, "mittlayd-informant", &["lada", "gleb"]);
    let shared = replay_events(&after, &public).expect("общая улика");
    assert!(visible(&shared, "locations", CAVE, "known"));
    assert!(!visible(&shared, "locations", LAIR, "known"));
    assert!(!visible(&shared, "routes", "lava", "discovered"));
}

#[test]
fn the_lava_pass_stays_closed_after_the_collapse() {
    for (attention, open) in [(2, true), (6, false)] {
        let mut state = campaign();
        state["scenario_attention"] = json!({"value":attention});
        let events = reveal(&state, "eldrin-lava-path", &["lada", "gleb"]);
        let after = replay_events(&state, &events).expect("рассказ Древа");
        assert!(visible(&after, "locations", CAVE, "known"));
        assert_eq!(visible(&after, "routes", "lava", "discovered"), open);
    }
}
