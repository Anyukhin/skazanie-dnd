//! План Асстохана, 4.2 «Режиссёр действует сам»: встреча, которую назначило
//! место сценария, ставится по приходу отряда один раз и тем же намерением
//! `request_encounter`, что и шаг Режиссёра.

use serde_json::{json, Value};
use sk_story::campaign_loop_policy::{authorize_director_intent, authorize_director_step, scenario_arrival_encounter_intent, SCENARIO_ARRIVAL_REASON_PREFIX};

/// Кампания по сценарию Асстохана в месте `location_id`; `patch` — поверх.
fn at(location_id: &str, patch: Value) -> Value {
    let mut state = json!({
        "campaignConcept": {
            "campaign_mode": "adventure",
            "arc": { "version": sk_scenario::campaign_scenario::SCENARIO_ARC_VERSION, "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 },
        },
        "scene": { "location_id": location_id },
        "mechanics": { "encounter": null, "combat": { "active": false } },
        "enemies": [],
        "autonomy": { "director_history": [], "director_outcomes": [], "encounter_outcomes": [], "pacing": { "phase": "breather" } },
    });
    for (key, value) in patch.as_object().into_iter().flatten() {
        state[key] = value.clone();
    }
    state
}

fn reason(location_id: &str) -> String {
    format!("{SCENARIO_ARRIVAL_REASON_PREFIX}{location_id}")
}

#[test]
fn places_with_their_own_encounter_set_it_on_arrival() {
    for (place, theme, difficulty) in [
        ("astohan-mirror-lake", "wilderness", "hard"),
        ("astohan-cursed-woods", "undead", "hard"),
        ("astohan-smugglers-cave", "raiders", "medium"),
        ("astohan-obsidian-pass", "wilderness", "hard"),
    ] {
        let intent = scenario_arrival_encounter_intent(&at(place, json!({}))).unwrap_or_else(|| panic!("{place}: встреча места"));
        assert_eq!(intent["type"], "request_encounter", "{place}");
        assert_eq!(intent["theme"], theme, "{place}");
        assert_eq!(intent["difficulty"], difficulty, "{place}");
        assert_eq!(intent["reason"], reason(place), "{place}");
    }
}

#[test]
fn opening_beats_authored_npcs_and_quiet_places_do_not_ambush() {
    // Застава — узел главы (свою встречу она держит иначе), в Диком лесу —
    // страж Трент, в Штормберге и у логова встречи по приходу нет.
    for place in ["astohan-ash-watch", "astohan-wild-forest", "astohan-stormberg", "astohan-vulkanis-brazier", "astohan-mittlayd"] {
        assert_eq!(scenario_arrival_encounter_intent(&at(place, json!({}))), None, "{place}");
    }
    let no_scenario = json!({ "scene": { "location_id": "astohan-mirror-lake" }, "mechanics": {} });
    assert_eq!(scenario_arrival_encounter_intent(&no_scenario), None, "без сценария места не назначают встреч");
}

#[test]
fn the_place_gives_its_encounter_once() {
    let lake = "astohan-mirror-lake";
    let held = json!({ "director_history": [{ "intent": { "type": "request_encounter", "reason": reason(lake) } }], "encounter_outcomes": [] });
    assert_eq!(scenario_arrival_encounter_intent(&at(lake, json!({ "autonomy": held }))), None, "метка в истории держит повтор");
    let other = json!({ "director_history": [{ "intent": { "type": "request_encounter", "reason": reason("astohan-cursed-woods") } }] });
    assert!(scenario_arrival_encounter_intent(&at(lake, json!({ "autonomy": other }))).is_some(), "чужая метка не мешает");
}

#[test]
fn a_running_fight_open_check_or_played_encounter_holds_the_arrival() {
    let lake = "astohan-mirror-lake";
    let cases = [
        ("бой идёт", json!({ "mechanics": { "encounter": null, "combat": { "active": true } } })),
        ("встреча не закрыта", json!({ "mechanics": { "encounter": { "id": "enc-1", "status": "active" } } })),
        ("встреча закрыта без итога", json!({ "mechanics": { "encounter": { "id": "enc-1", "status": "ended" } } })),
        ("открыта проверка", json!({ "pendingCheck": { "check_id": "check-1" } })),
        ("на поле враг", json!({ "enemies": [{ "id": "wolf", "hp": 5 }] })),
        ("решение отряда открыто", json!({ "agentInteraction": { "status": "open" } })),
        ("кампания закрыта", json!({ "mechanics": { "encounter": null, "campaign_lifecycle": { "status": "completed" } } })),
    ];
    for (label, patch) in cases {
        assert_eq!(scenario_arrival_encounter_intent(&at(lake, patch)), None, "{label}");
    }
    let closed = at(lake, json!({
        "mechanics": { "encounter": { "id": "enc-1", "status": "ended" } },
        "enemies": [{ "id": "wolf", "hp": 0, "alive": false }],
        "autonomy": { "director_history": [], "encounter_outcomes": [{ "encounter_id": "enc-1" }] },
    }));
    // `SceneAdvanced` снимает встречу: любая встреча в сцене — уже этого
    // прихода (победа, бегство, договор), и змей не воскресает.
    assert_eq!(scenario_arrival_encounter_intent(&closed), None, "встреча этого прихода отыграна");
}

#[test]
fn authorization_keeps_the_arrival_encounter_past_pacing_and_stall_guard() {
    let lake = "astohan-mirror-lake";
    // Прошлый шаг — тоже встреча (защита от застоя), фаза — передышка.
    let state = at(lake, json!({ "autonomy": {
        "director_history": [{ "intent": { "type": "request_encounter", "reason": "Игрок явно запросил столкновение" } }],
        "director_outcomes": [], "encounter_outcomes": [], "pacing": { "phase": "breather" },
    } }));
    let proposed = scenario_arrival_encounter_intent(&state).expect("встреча места");
    let decision = authorize_director_step(&state, Some(&proposed), None).expect("разбор намерения");
    assert_eq!(decision["intent"]["type"], "request_encounter", "{decision}");
    assert_eq!(decision["intent"]["reason"], reason(lake), "{decision}");
    assert_eq!(decision["reason"], "scenario_arrival_encounter", "{decision}");
    // Прежняя граница о встрече места не знает: её ответы не изменились.
    let old = authorize_director_intent(&state, Some(&proposed), None).expect("разбор намерения");
    assert_ne!(old["intent"]["reason"], reason(lake), "{old}");
    // Не намерение места — прежняя граница без изменений.
    let plain = json!({ "type": "continue_exploration", "reason": "осмотр" });
    assert_eq!(authorize_director_step(&state, Some(&plain), None).unwrap(), authorize_director_intent(&state, Some(&plain), None).unwrap());
    // Метка другого места не пропускает встречу.
    let foreign = json!({ "type": "request_encounter", "theme": "undead", "difficulty": "hard", "reason": reason("astohan-cursed-woods") });
    assert_eq!(authorize_director_step(&state, Some(&foreign), None).unwrap(), authorize_director_intent(&state, Some(&foreign), None).unwrap());
}

#[test]
fn live_fight_phrases_are_an_explicit_encounter_request() {
    use sk_story::campaign_loop_policy::affirmative_player_action;
    for phrase in ["ищем бой", "давай подерёмся", "Хочу драку!", "ищем неприятности", "найдём кого-нибудь побить", "нападём на кого-нибудь", "найдём, кого побить"] {
        assert!(affirmative_player_action(Some(&json!(phrase)), "encounter"), "{phrase}");
    }
    for phrase in ["бью Ларса", "атакую гоблина", "продолжим", "где тут таверна", "где тут враги?"] {
        assert!(!affirmative_player_action(Some(&json!(phrase)), "encounter"), "{phrase}");
    }
}

#[test]
fn peaceful_places_name_the_nearest_trouble() {
    use sk_scenario::campaign_scenario::{scenario_place_without_trouble, scenario_trouble_nearby};
    let map = json!({
        "locations": [{ "id": "astohan-stormberg", "name": "Штормберг" }, { "id": "astohan-mirror-lake", "name": "Озеро Двух Отражений" }, { "id": "astohan-ash-watch", "name": "Пепельная застава" }, { "id": "astohan-mittlayd", "name": "Митглайд" }],
        "routes": [
            { "from": "astohan-stormberg", "to": "astohan-mirror-lake", "discovered": true },
            { "from": "astohan-ash-watch", "to": "astohan-stormberg", "discovered": true },
            { "from": "astohan-stormberg", "to": "astohan-mittlayd", "discovered": true },
            { "from": "astohan-mirror-lake", "to": "astohan-cursed-woods", "discovered": false },
        ],
    });
    let town = at("astohan-stormberg", json!({ "worldMap": map }));
    assert!(scenario_place_without_trouble(&town), "в Штормберге своей встречи нет");
    assert_eq!(scenario_trouble_nearby(&town), vec!["Озеро Двух Отражений".to_string(), "Пепельная застава".to_string()], "соседи со встречей, без мирного Митглайда");
    let lake = at("astohan-mirror-lake", json!({ "worldMap": map }));
    assert!(!scenario_place_without_trouble(&lake));
    assert!(scenario_trouble_nearby(&lake).is_empty(), "закрытая дорога не в счёт, Штормберг мирный");
    assert!(!scenario_place_without_trouble(&at("astohan-vulkanis-brazier", json!({}))), "логово — место финала, не мирное");
    assert!(!scenario_place_without_trouble(&json!({ "scene": { "location_id": "astohan-stormberg" } })), "без сценария — прежний бой по просьбе");
}
