//! Эпилог кампании по сценарию (план Асстохана, 5.3): составной текст плюс
//! летопись отряда; комната показывает записанный составной эпилог как есть,
//! а кампании, завершённые раньше, — прежним текстом развязки.

use serde_json::{json, Value};
use sk_director::campaign_lifecycle::authored_completed_epilogue;
use sk_director::scenario_epilogue::{recorded_composed_epilogue, scenario_campaign_epilogue, SCENARIO_EPILOGUE_KEY};
use sk_scenario::campaign_scenario::{list_campaign_scenarios, SCENARIO_ARC_VERSION};

fn lair_state(outcome: &str) -> Value {
    json!({
        "campaign": "Охота на Саргата",
        "campaignConcept": { "arc": { "version": SCENARIO_ARC_VERSION, "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } },
        "scene": { "location_id": "astohan-vulkanis-brazier", "location": "Жаровня Вулканиса" },
        "mechanics": { "encounter": { "id": "boss", "status": "ended", "outcome": outcome, "enemy_ids": ["astohan-sargat"] } },
        "autonomy": { "encounter_outcomes": [{ "encounter_id": "boss", "outcome": outcome }] },
        "players": [{ "id": "hero-a", "character": "Рейна", "inventory": [] }, { "id": "hero-b", "character": "Тавин", "inventory": [] }],
        "worldMemory": {
            "facts": [],
            "knowledge_revealed": [],
            "quests": [{ "id": "quest-sargat", "title": "Охота на Саргата", "status": "completed", "summary": "Дракон больше не угрожает равнинам.", "visibility": "party" }],
        },
    })
}

fn ending(id: &str) -> &'static Value {
    list_campaign_scenarios()[0]["endings"].as_array().expect("развязки").iter().find(|entry| entry["id"] == id).expect("развязка")
}

fn completed(state: &Value, epilogue: &str, keys: Value) -> Value {
    let mut done = state.clone();
    done["mechanics"]["campaign_lifecycle"] = json!({
        "status": "completed", "epilogue": epilogue, "epilogue_fact_keys": keys,
        "ending": { "id": "slain", "title": "Саргат убит", "outcome": "enemies_defeated" },
    });
    done
}

#[test]
fn scenario_epilogue_joins_fates_and_party_chronicle() {
    let mut state = lair_state("enemies_defeated");
    state["mechanics"]["death"] = json!({ "heroes": { "hero-b": { "status": "dead" } } });
    let epilogue = scenario_campaign_epilogue(&state).expect("эпилог развязки");
    let opening = ending("slain")["opening"].as_str().expect("opening");
    assert!(epilogue.text.starts_with(opening), "{}", epilogue.text);
    assert!(epilogue.text.contains(ending("slain")["plains"].as_str().expect("plains")));
    assert!(epilogue.text.contains("Итоги заданий: «Охота на Саргата» завершён"), "{}", epilogue.text);
    assert!(epilogue.text.contains("В летописи мира остаются: Рейна."), "{}", epilogue.text);
    assert!(epilogue.text.contains("Память хранит павших: Тавин."), "{}", epilogue.text);
    assert_eq!(epilogue.fact_keys[0], SCENARIO_EPILOGUE_KEY);
    for key in ["scenario-ending:slain", "scenario-fate:ares:hidden", "scenario-fate:kaelan:untouched", "quest:quest-sargat", "hero:hero-a", "hero:hero-b"] {
        assert!(epilogue.fact_keys.iter().any(|known| known == key), "{key}: {:?}", epilogue.fact_keys);
    }
    // Две разные судьбы — два разных эпилога.
    let mut released = state.clone();
    released["scenario_knight"] = json!({ "released": true });
    assert_ne!(scenario_campaign_epilogue(&released).expect("эпилог").text, epilogue.text);
    // Без развязки — нечего собирать.
    assert_eq!(scenario_campaign_epilogue(&json!({ "campaignConcept": {} })), None);
}

/// О ком рассказал абзац судьбы, того летопись второй раз не пересказывает;
/// судьба NPC без своего абзаца остаётся в «подтверждённых последствиях».
#[test]
fn chronicle_does_not_repeat_npcs_told_by_fate_paragraphs() {
    let mut state = lair_state("enemies_defeated");
    state["worldMemory"]["entities"] = json!([
        { "id": "astohan-ares", "kind": "npc", "name": "Арес", "visibility": "party" },
        { "id": "astohan-kaelan", "kind": "npc", "name": "Каэлан", "visibility": "party" },
        { "id": "astohan-ivara", "kind": "npc", "name": "Ивара", "visibility": "party" },
    ]);
    state["worldMemory"]["facts"] = json!([
        { "id": "fate-ares", "subject_id": "astohan-ares", "predicate": "status", "summary": "Арес остался на троне", "visibility": "party", "status": "active" },
        { "id": "fate-kaelan", "subject_id": "astohan-kaelan", "predicate": "status", "summary": "Каэлан всё ещё в замке", "visibility": "party", "status": "active" },
        { "id": "fate-ivara", "subject_id": "astohan-ivara", "predicate": "status", "summary": "Ивара повела стражу на юг", "visibility": "party", "status": "active" },
    ]);
    let epilogue = scenario_campaign_epilogue(&state).expect("эпилог");
    assert!(epilogue.text.contains("Подтверждённые последствия: Ивара повела стражу на юг."), "{}", epilogue.text);
    for repeated in ["Арес остался на троне", "Каэлан всё ещё в замке"] {
        assert!(!epilogue.text.contains(repeated), "{repeated}: {}", epilogue.text);
    }
    assert!(epilogue.fact_keys.iter().any(|key| key == "world_fact:fate-ivara"));
    assert!(!epilogue.fact_keys.iter().any(|key| key == "world_fact:fate-ares" || key == "world_fact:fate-kaelan"), "{:?}", epilogue.fact_keys);
}

#[test]
fn room_reads_the_recorded_composed_epilogue() {
    let state = lair_state("enemies_defeated");
    let composed = scenario_campaign_epilogue(&state).expect("эпилог");
    let done = completed(&state, &composed.text, json!(composed.fact_keys));
    assert!(recorded_composed_epilogue(&done["mechanics"]["campaign_lifecycle"]));
    assert_eq!(authored_completed_epilogue(&done).as_deref(), Some(composed.text.as_str()));
    // Текст из события, а не пересчёт: другая судьба в состоянии его не меняет.
    let mut later = done.clone();
    later["scenario_knight"] = json!({ "released": true });
    assert_eq!(authored_completed_epilogue(&later).as_deref(), Some(composed.text.as_str()));
}

#[test]
fn campaigns_completed_before_composed_epilogue_read_as_before() {
    let state = lair_state("enemies_defeated");
    let old = ending("slain")["epilogue"].as_str().expect("прежний текст");
    // Прежний авторский текст и прежняя склейка «авторский + общий» — оба
    // показываются прежним текстом развязки.
    for stored in [old.to_string(), format!("{old} История «Охота на Саргата» завершена.")] {
        let done = completed(&state, &stored, json!(["hero:hero-a"]));
        assert!(!recorded_composed_epilogue(&done["mechanics"]["campaign_lifecycle"]));
        assert_eq!(authored_completed_epilogue(&done).as_deref(), Some(old));
    }
}
