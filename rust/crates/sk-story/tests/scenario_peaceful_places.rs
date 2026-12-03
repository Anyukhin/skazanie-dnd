//! План Асстохана, 5.4 (находка П8): в поселениях и у людей — сцена, а не
//! звери. Пять мирных мест сценария не собирают встречу ни по просьбе
//! игрока, ни шагом Режиссёра (темп или предложение модели), ни по приходу.

use serde_json::{json, Value};
use sk_scenario::campaign_scenario::scenario_place_without_trouble;
use sk_story::campaign_loop_policy::{authorize_director_intent, authorize_director_step, scenario_arrival_encounter_intent};

const PEACEFUL: [&str; 5] = ["astohan-stormberg", "astohan-mittlayd", "astohan-redstone", "astohan-lomar-tower", "astohan-quiet-watch-camp"];

fn at(location_id: &str, pacing: &str, history: Value) -> Value {
    json!({
        "campaignConcept": {
            "campaign_mode": "adventure",
            "arc": { "version": sk_scenario::campaign_scenario::SCENARIO_ARC_VERSION, "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 },
        },
        "scene": { "location_id": location_id, "objective": "Расспросить здешних о налётах" },
        "mechanics": { "encounter": null, "combat": { "active": false } },
        "enemies": [],
        "autonomy": { "director_history": history, "director_outcomes": [], "encounter_outcomes": [], "pacing": { "phase": pacing } },
    })
}

/// Предложения встречи, которыми прежде выходили звери: шаг темпа (`beasts`
/// политики), предложение модели с темой и явная просьба игрока словами.
fn proposals() -> Vec<(&'static str, Value, Option<Value>)> {
    vec![
        ("шаг темпа", json!({ "type": "request_encounter", "theme": "beasts", "difficulty": "medium", "reason": "Серверная политика темпа требует препятствия, разрешаемого правилами." }), None),
        ("предложение модели", json!({ "type": "request_encounter", "theme": "wilderness", "difficulty": "hard", "reason": "Пора столкновения" }), None),
        (
            "просьба игрока",
            json!({ "type": "request_encounter", "theme": "beasts", "difficulty": "medium", "reason": "Игрок явно запросил столкновение" }),
            Some(json!({ "playerAction": "Ищем бой с теми, кто разорил эти земли" })),
        ),
    ]
}

#[test]
fn five_peaceful_places_never_set_a_beast_encounter() {
    for place in PEACEFUL {
        assert!(scenario_place_without_trouble(&at(place, "rising", json!([]))), "{place}: место без своей встречи — отказ по просьбе даёт director_acts::no_fight_here");
        assert_eq!(scenario_arrival_encounter_intent(&at(place, "rising", json!([]))), None, "{place}: по приходу встречи нет");
        for pacing in ["breather", "rising", "climax"] {
            for (label, proposed, context) in proposals() {
                let state = at(place, pacing, json!([]));
                let decision = authorize_director_step(&state, Some(&proposed), context.as_ref()).expect("разбор намерения");
                assert_ne!(decision["intent"]["type"], "request_encounter", "{place}/{pacing}/{label}: {decision}");
                // Прежняя граница здесь встречу пропускала или подставляла:
                // путь, которым в лагере вышли семь зверей.
                let old = authorize_director_intent(&state, Some(&proposed), context.as_ref()).expect("разбор намерения");
                if old["intent"]["type"] == "request_encounter" {
                    assert_eq!(decision["reason"], "scenario_peaceful_place", "{place}/{pacing}/{label}");
                    assert_eq!(decision["intent"]["type"], "offer_next_hook", "{place}/{pacing}/{label}");
                    assert_eq!(decision["replaced"], true);
                }
            }
        }
    }
}

#[test]
fn the_old_beast_path_is_real_and_stays_open_outside_the_scenario_and_at_trouble_spots() {
    // Явная просьба игрока прежней границей проходит как встреча `beasts`.
    let (_, proposed, context) = proposals().pop().expect("просьба");
    let camp = at("astohan-quiet-watch-camp", "rising", json!([]));
    let old = authorize_director_intent(&camp, Some(&proposed), context.as_ref()).expect("разбор");
    assert_eq!(old["intent"]["type"], "request_encounter", "{old}");
    assert_eq!(old["intent"]["theme"], "beasts", "{old}");
    // Место со своей встречей — встреча темы места, граница её не снимает.
    let lake = at("astohan-mirror-lake", "rising", json!([]));
    let decision = authorize_director_step(&lake, Some(&proposed), context.as_ref()).expect("разбор");
    assert_eq!(decision["intent"]["type"], "request_encounter", "{decision}");
    assert_eq!(decision["intent"]["theme"], "wilderness", "{decision}");
    // Без сценария — прежняя граница байт в байт.
    let mut plain = camp.clone();
    plain["campaignConcept"] = json!({ "campaign_mode": "adventure" });
    assert_eq!(authorize_director_step(&plain, Some(&proposed), context.as_ref()).unwrap(), authorize_director_intent(&plain, Some(&proposed), context.as_ref()).unwrap());
    // Авторский NPC (бой с Трентом, Ломаром — исход линии) граница не трогает.
    let tower = at("astohan-lomar-tower", "rising", json!([]));
    let duel = json!({ "type": "request_encounter", "npc_id": "astohan-lomar", "theme": "generic", "difficulty": "hard", "reason": "Исход линии" });
    assert_eq!(authorize_director_step(&tower, Some(&duel), context.as_ref()).unwrap(), authorize_director_intent(&tower, Some(&duel), context.as_ref()).unwrap());
}
