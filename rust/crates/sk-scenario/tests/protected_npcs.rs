//! Мирные лица сценария и хранители улик (решения владельца Р11 и Р14).
//!
//! Данные сценария сверяются с миром Асстохана: список `protected_npc_ids`
//! называет только NPC этого мира и не задевает противников, которых сюжет
//! побеждает сам; у каждого NPC с боевым листом в месте без своей встречи —
//! либо защита, либо он сам противник сюжета. Шесть улик, что прежде имели
//! один источник, получили хранителя в своём месте или в соседнем по дороге.

use std::collections::{HashMap, HashSet};

use serde_json::{json, Value};
use sk_scenario::campaign_scenario::{build_scenario_arc_plan, list_campaign_scenarios, parse_scenario_catalog};
use sk_scenario::protected_npcs::{scenario_npc_protected, scenario_protected_npc_ids, scenario_story_foe_ids, PROTECTED_NPC_IDS_FIELD};

const WORLDS: &str = include_str!("../../../../data/campaign-worlds-v1.json");
const CATALOG: &str = include_str!("../../../../data/campaign-scenarios-v1.json");

fn scenario() -> &'static Value {
    list_campaign_scenarios().iter().find(|scenario| scenario["world_template_id"] == "astohan-plains").expect("сценарий Асстохана")
}

fn template() -> Value {
    let worlds: Value = serde_json::from_str(WORLDS).expect("миры");
    worlds["templates"].as_array().expect("шаблоны").iter().find(|template| template["id"] == "astohan-plains").cloned().expect("мир")
}

/// Где стоит каждый NPC: открывающие — по имени места мира, NPC карточек — по
/// карточке. Значение — (место, есть ли боевой лист).
fn npc_places(scenario: &Value, template: &Value) -> HashMap<String, (String, bool)> {
    let by_name: HashMap<&str, &str> = template["world_map"]["locations"]
        .as_array()
        .expect("места")
        .iter()
        .map(|location| (location["name"].as_str().unwrap_or(""), location["id"].as_str().unwrap_or("")))
        .collect();
    let mut places = HashMap::new();
    for npc in template["opening"]["npcs"].as_array().expect("NPC") {
        let place = by_name.get(npc["location"].as_str().unwrap_or("")).copied().unwrap_or_default();
        let sheet = npc.get("mechanics").is_some_and(|mechanics| !mechanics.is_null());
        places.insert(npc["id"].as_str().unwrap_or("").to_string(), (place.to_string(), sheet));
    }
    for card in scenario["locations"].as_array().expect("карточки") {
        for npc in card["npcs"].as_array().into_iter().flatten() {
            let sheet = npc.get("mechanics").is_some_and(|mechanics| !mechanics.is_null());
            places.insert(npc["id"].as_str().unwrap_or("").to_string(), (card["location_id"].as_str().unwrap_or("").to_string(), sheet));
        }
    }
    places
}

fn scenario_state() -> Value {
    let scenario = scenario();
    json!({ "campaignConcept": { "arc": build_scenario_arc_plan(scenario) } })
}

#[test]
fn loss_of_the_crown_and_hostility_are_not_proof_of_death() {
    use sk_scenario::protected_npcs::{ares_dead, ares_held, ares_unavailable, crown_conflict, crown_holder, crown_independent, ARES_ID, CROWN_CONFLICT_FACT_ID, INDEPENDENT_QUEST_ID};
    let mut state = scenario_state();
    assert!(!crown_independent(&state));
    state["worldMemory"] = json!({ "quests": [{ "id": INDEPENDENT_QUEST_ID }] });
    assert!(crown_independent(&state));
    assert!(!crown_conflict(&state));
    state["worldMemory"] = json!({ "facts": [{ "id": CROWN_CONFLICT_FACT_ID }] });
    assert!(crown_conflict(&state));
    assert!(crown_independent(&state));
    assert!(!ares_unavailable(&state));
    state["captives"] = json!({ "captives": [{ "actor_id": ARES_ID, "status": "held" }] });
    assert!(ares_held(&state) && ares_unavailable(&state) && !ares_dead(&state));
    state["captives"]["captives"][0]["status"] = json!("handed_over");
    assert!(!ares_held(&state) && ares_unavailable(&state) && !ares_dead(&state));
    state["mechanics"] = json!({ "encounter": { "status": "ended", "outcome": "surrendered", "enemy_ids": [ARES_ID] } });
    state["captives"]["captives"][0]["status"] = json!("released");
    assert!(!ares_held(&state) && !ares_unavailable(&state));
    state["npc_world"] = json!({ "vitals": { (ARES_ID): { "alive": true, "hp": 0 } } });
    assert!(ares_unavailable(&state) && !ares_dead(&state));
    state["npc_world"]["vitals"][ARES_ID]["alive"] = json!(false);
    state["world_offices"] = json!({ "offices": [{ "id": "office:astohan-crown", "status": "vacant", "holder_npc_id": null }] });
    assert!(ares_dead(&state));
    assert_eq!(crown_holder(&state), None);
    state["world_offices"]["offices"][0] = json!({ "id": "office:astohan-crown", "status": "held", "holder_npc_id": "astohan-ivara" });
    assert_eq!(crown_holder(&state), Some("astohan-ivara"));
    state["campaignConcept"]["campaign_mode"] = json!("persistent");
    assert!(!ares_dead(&state) && !ares_unavailable(&state) && !crown_conflict(&state) && !crown_independent(&state));
}

#[test]
fn protected_npcs_are_npcs_of_the_world_and_never_story_foes() {
    let scenario = scenario();
    let places = npc_places(scenario, &template());
    let foes = scenario_story_foe_ids(scenario);
    let protected = scenario_protected_npc_ids(scenario);
    assert!(!protected.is_empty(), "список мирных лиц не пуст");
    for id in &protected {
        assert!(places.contains_key(*id), "{id}: мирное лицо — NPC мира или карточки места");
        assert!(!foes.contains(*id), "{id}: противник сюжета не может быть мирным");
    }
    for foe in ["astohan-lomar", "astohan-kaelan", "astohan-sargat"] {
        assert!(foes.contains(foe), "{foe}: противник сюжета");
        assert!(!protected.contains(&foe), "{foe} дерётся");
    }
    // Владелец открыл конфликт только с Аресом. Остальные семь лиц защищены.
    assert_eq!(protected, ["astohan-ivara", "astohan-oren", "astohan-mira", "astohan-eldrin", "astohan-lars", "astohan-toban", "astohan-gedrik"]);
    assert!(!protected.contains(&"astohan-ash-watcher"));
}

/// Сторож владельца (Р11): в месте без своей таблицы встреч сюжет боя не
/// открывает, поэтому NPC с боевым листом там либо мирный, либо противник
/// сюжета. Новый NPC с листом в таком месте без решения краснит тест.
#[test]
fn every_armed_npc_in_a_peaceful_place_is_protected_or_a_story_foe() {
    let scenario = scenario();
    let places = npc_places(scenario, &template());
    let foes = scenario_story_foe_ids(scenario);
    let protected: HashSet<&str> = scenario_protected_npc_ids(scenario).into_iter().collect();
    let peaceful: HashSet<&str> = scenario["locations"]
        .as_array()
        .expect("карточки")
        .iter()
        .filter(|card| card["encounter"]["table"].is_null())
        .filter_map(|card| card["location_id"].as_str())
        .collect();
    assert!(peaceful.contains("astohan-stormberg"), "Штормберг — место без встречи");
    let mut checked = 0;
    for (id, (place, sheet)) in &places {
        if !peaceful.contains(place.as_str()) || !sheet {
            continue;
        }
        checked += 1;
        assert!(id == "astohan-ares" || protected.contains(id.as_str()) || foes.contains(id), "{id} ({place}): боевой лист в мирном месте — в protected_npc_ids или в противники сюжета");
    }
    assert!(checked >= 4, "проверены NPC с листом в мирных местах: {checked}");
}

#[test]
fn protection_follows_the_scenario_and_only_it() {
    let state = scenario_state();
    assert!(!scenario_npc_protected(&state, "astohan-ares"));
    assert!(scenario_npc_protected(&state, "astohan-ivara"));
    assert!(!scenario_npc_protected(&state, "astohan-lomar"));
    assert!(!scenario_npc_protected(&state, "astohan-ash-watcher"));
    // Вольная кампания того же мира сценария не ведёт — и мирных лиц у неё нет.
    let mut persistent = state.clone();
    persistent["campaignConcept"]["campaign_mode"] = json!("persistent");
    assert!(!scenario_npc_protected(&persistent, "astohan-ares"));
    assert!(!scenario_npc_protected(&persistent, "astohan-ivara"));
    assert!(!scenario_npc_protected(&json!({}), "astohan-ares"));
}

/// Сломанные копии каталога: поле проверяется при загрузке, как остальные.
#[test]
fn broken_protected_lists_are_refused_at_load() {
    let broken = |patch: Value| -> String {
        let mut raw: Value = serde_json::from_str(CATALOG).expect("каталог");
        raw["scenarios"][0][PROTECTED_NPC_IDS_FIELD] = patch;
        parse_scenario_catalog(&raw.to_string()).expect_err("сломанный список отвергнут").to_string()
    };
    assert!(broken(json!("astohan-ares")).contains("protected_npc_ids"));
    assert!(broken(json!(["astohan-ares", "astohan-ares"])).contains("protected_npc_ids"));
    assert!(broken(json!(["Арес"])).contains("protected_npc_ids"));
    let foe = broken(json!(["astohan-ares", "astohan-lomar"]));
    assert!(foe.contains("astohan-lomar"), "{foe}");
    let mut raw: Value = serde_json::from_str(CATALOG).expect("каталог");
    raw["scenarios"][0].as_object_mut().expect("сценарий").remove(PROTECTED_NPC_IDS_FIELD);
    assert!(parse_scenario_catalog(&raw.to_string()).is_ok(), "поле необязательно");
}

/// Р14: у шести улик, что имели один источник, — хранитель в месте улики
/// или в соседнем по дороге карты мира, и этот хранитель не противник сюжета
/// (его не убивают по ходу истории).
#[test]
fn second_path_holders_stand_at_the_clue_or_one_road_away() {
    let scenario = scenario();
    let template = template();
    let places = npc_places(scenario, &template);
    let foes = scenario_story_foe_ids(scenario);
    let roads: HashSet<(String, String)> = template["world_map"]["routes"]
        .as_array()
        .expect("дороги")
        .iter()
        .flat_map(|route| {
            let from = route["from"].as_str().unwrap_or("").to_string();
            let to = route["to"].as_str().unwrap_or("").to_string();
            [(from.clone(), to.clone()), (to, from)]
        })
        .collect();
    let expected = [
        ("ash-gate", "astohan-ivara"),
        ("ash-seal", "astohan-oren"),
        ("cliffs-chapel", "astohan-cliffs-maid"),
        ("pass-lair-signs", "astohan-halvar"),
        ("redstone-tower-rumor", "astohan-toban"),
        ("smugglers-letter", "astohan-toban"),
    ];
    for (clue, holder) in expected {
        let (card, secret) = scenario["locations"]
            .as_array()
            .expect("карточки")
            .iter()
            .find_map(|card| card["secrets"].as_array().into_iter().flatten().find(|secret| secret["id"] == clue).map(|secret| (card, secret)))
            .unwrap_or_else(|| panic!("{clue}"));
        let holders: Vec<&str> = secret["holders"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        assert!(holders.contains(&holder), "{clue}: хранитель {holder}");
        let place = card["location_id"].as_str().unwrap_or("");
        let (at, _) = places.get(holder).unwrap_or_else(|| panic!("{holder}: NPC мира или карточки"));
        assert!(at == place || roads.contains(&(at.clone(), place.to_string())), "{clue}: {holder} стоит в {at}, а улика — в {place}");
        assert!(!foes.contains(holder), "{holder}: хранитель не противник сюжета");
    }
}
