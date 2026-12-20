//! Слова нападения на мирное сюжетное лицо (решения владельца Р11, Р12):
//! «бью Ивару» в Штормберге — AssaultNpc, а заявка против Ареса или
//! Ломара передаётся правилам открытия боя.
//! После нападения при свидетелях ведущий говорит о розыске — по состоянию
//! после события, а не по словам.

use serde_json::{json, Value};
use sk_agents::hostile_words::{assault_narration, hostile_context, hostile_words_reading, HostileReading, HostileTargetKind};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;
use sk_scenario::campaign_scenario::{build_scenario_arc_plan, list_campaign_scenarios};

const WORLDS: &str = include_str!("../../../../data/campaign-worlds-v1.json");

struct Tens;

impl Rng for Tens {
    fn randint(&mut self, _minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        Ok(10)
    }
}

/// Штормберг кампании по сценарию; `present` стоят в сцене со своими листами.
fn stormberg(present: &[&str], persistent: bool) -> Value {
    let worlds: Value = serde_json::from_str(WORLDS).expect("миры");
    let template = worlds["templates"].as_array().expect("шаблоны").iter().find(|template| template["id"] == "astohan-plains").cloned().expect("мир");
    let scenario = list_campaign_scenarios().iter().find(|scenario| scenario["world_template_id"] == "astohan-plains").expect("сценарий");
    let opening = template["opening"]["npcs"].as_array().expect("NPC").clone();
    let mut npcs = Vec::new();
    let mut profiles = serde_json::Map::new();
    let mut placements = Vec::new();
    for (index, id) in present.iter().enumerate() {
        let npc = opening.iter().find(|npc| npc["id"] == *id).unwrap_or_else(|| panic!("{id}"));
        npcs.push(json!({ "id": id, "name": npc["name"], "role": npc["role"], "location": "Штормберг", "location_id": "astohan-stormberg", "visibility": "party", "available": true }));
        profiles.insert(id.to_string(), npc["mechanics"].clone());
        placements.push(json!({ "npc_id": id, "location_id": "astohan-stormberg", "x": 6 + index as i64, "y": 3 }));
    }
    let mut world_map = template["world_map"].clone();
    world_map["currentLocationId"] = json!("astohan-stormberg");
    let mut concept = json!({ "arc": build_scenario_arc_plan(scenario) });
    if persistent {
        concept["campaign_mode"] = json!("persistent");
    }
    json!({
        "sessionCode": "WORDS", "campaign": "Охота на дракона", "partyMemberIds": ["hero"], "activePlayerId": "hero",
        "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0",
        "campaignConcept": concept,
        "players": [{ "id": "hero", "name": "Борен", "character": "Борен", "hp": 20, "maxHp": 20, "armor": 14, "x": 2, "y": 3 }],
        "enemies": [],
        "scene": { "turn": 1, "title": "Штормберг", "location": "Штормберг", "location_id": "astohan-stormberg" },
        "worldMap": world_map,
        "social": { "npcs": npcs },
        "npc_world": { "placements": placements, "profiles": profiles },
        "mechanics": { "world_time": { "elapsed_minutes": 600 }, "combat": { "active": false } },
        "engine_mode": "enforce",
    })
}

fn kind_of(state: &Value, id: &str) -> HostileTargetKind {
    hostile_context(state, "hero").candidates.into_iter().find(|candidate| candidate.id == id).map(|candidate| candidate.kind).unwrap_or_else(|| panic!("{id} в сцене"))
}

#[test]
fn words_against_the_king_and_a_story_foe_request_a_fight() {
    let state = stormberg(&["astohan-ares", "astohan-ivara", "astohan-lomar"], false);
    assert_eq!(kind_of(&state, "astohan-ares"), HostileTargetKind::Fighter);
    assert_eq!(kind_of(&state, "astohan-ivara"), HostileTargetKind::Peaceful);
    assert_eq!(kind_of(&state, "astohan-lomar"), HostileTargetKind::Fighter, "Ломар дерётся");
    let context = hostile_context(&state, "hero");
    for words in ["Бью короля Ареса по лицу", "Хочу убить короля Ареса", "Я хочу напасть на короля Ареса"] {
        assert_eq!(hostile_words_reading(words, &context), Some(HostileReading::Fight { npc_id: "astohan-ares".into() }));
    }
    assert_eq!(hostile_words_reading("Бью Ивару", &context), Some(HostileReading::Assault { npc_id: "astohan-ivara".into() }));
    assert_eq!(hostile_words_reading("Начинаю драку с Ломаром", &context), Some(HostileReading::Fight { npc_id: "astohan-lomar".into() }));
    // Вольная кампания того же мира: у короля обычный лист — и бой.
    let free = stormberg(&["astohan-ares"], true);
    assert_eq!(kind_of(&free, "astohan-ares"), HostileTargetKind::Fighter);
}

#[test]
fn the_game_master_names_the_wanted_list_after_a_witnessed_assault() {
    let before = stormberg(&["astohan-ares", "astohan-ivara"], false);
    let command = json!({ "command_type": "AssaultNpc", "command_id": "assault-ivara", "actor_id": "hero", "npc_id": "astohan-ivara" });
    let mut dice = ServiceDice::new(DiceService::deterministic(Tens, "words"));
    let mut uuid = sequence_uuids("words");
    let Ok(Outcome::Committed(resolved)) = api::resolve_command(&command, &before, &mut dice, &Context::from_json(&json!({ "allowedActorIds": ["hero"] })), &mut uuid) else {
        panic!("нападение проходит");
    };
    let events: Vec<Value> = resolved.events.into_iter().enumerate().map(|(index, mut event)| {
        event["event_id"] = json!(format!("event-{index}"));
        event
    }).collect();
    let after = replay_events(&before, &events).expect("replay");
    let text = assault_narration("Борен", &before, &after, &events);
    assert!(text.contains("Борен теперь в розыске"), "{text}");
    assert!(!text.contains("Отряд в розыске") && !text.contains("за отрядом"), "{text}");
    assert!(text.contains("боя не выходит"), "не бой: {text}");
    // С глазу на глаз розыска нет — и слов о нём тоже.
    let alone = stormberg(&["astohan-ivara"], false);
    let mut dice = ServiceDice::new(DiceService::deterministic(Tens, "words"));
    let mut uuid = sequence_uuids("words-alone");
    let Ok(Outcome::Committed(resolved)) = api::resolve_command(&command, &alone, &mut dice, &Context::from_json(&json!({ "allowedActorIds": ["hero"] })), &mut uuid) else {
        panic!("нападение проходит");
    };
    let events: Vec<Value> = resolved.events.into_iter().enumerate().map(|(index, mut event)| {
        event["event_id"] = json!(format!("event-alone-{index}"));
        event
    }).collect();
    let after = replay_events(&alone, &events).expect("replay");
    assert!(!assault_narration("Борен", &alone, &after, &events).contains("в розыске"));
}
