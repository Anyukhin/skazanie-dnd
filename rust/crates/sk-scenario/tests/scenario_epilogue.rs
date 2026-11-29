//! Составной эпилог (план Асстохана, 5.3): развязка × судьбы линий дают
//! тексты, различающиеся по фактам; один и тот же факт — один и тот же абзац;
//! судьба, которую состояние не называет, абзаца не даёт.

use std::collections::{HashMap, HashSet};

use serde_json::{json, Value};
use sk_scenario::campaign_scenario::{list_campaign_scenarios, parse_scenario_catalog, scenario_clue_fact_id, scenario_ending, SCENARIO_ARC_VERSION};
use sk_scenario::scenario_epilogue::{
    coins_label, compose_scenario_epilogue, scenario_composed_epilogue, scenario_epilogue_fates, EpilogueFates, ARES_FATES, GEDRIK_FATES, KAELAN_FATES,
    LOMAR_FATES, SCENARIO_EPILOGUE_KEY,
};

const SARGAT: &str = "astohan-sargat";
const ENDINGS: [(&str, &str); 4] = [("slain", "enemies_defeated"), ("banished", "fled"), ("treaty", "parley"), ("defeat", "party_incapacitated")];

fn scenario() -> &'static Value {
    &list_campaign_scenarios()[0]
}

/// Логово после боя с Саргатом: исход встречи записан.
fn lair_state(outcome: &str) -> Value {
    let mut state = json!({
        "campaignConcept": { "arc": { "version": SCENARIO_ARC_VERSION, "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } },
        "scene": { "location_id": "astohan-vulkanis-brazier" },
        "mechanics": { "encounter": { "id": "boss", "status": "ended", "outcome": outcome, "enemy_ids": [SARGAT] } },
        "autonomy": { "encounter_outcomes": [{ "encounter_id": "boss", "outcome": outcome }] },
        "players": [{ "id": "hero", "character": "Рейна", "inventory": [] }],
        "worldMemory": { "facts": [], "knowledge_revealed": [] },
    });
    if outcome == "parley" {
        state["scenario_attention"] = json!({ "treaty": { "concluded": true } });
    }
    state
}

fn reveal(state: &mut Value, clue: &str) {
    let fact_id = scenario_clue_fact_id(scenario(), clue);
    state["worldMemory"]["knowledge_revealed"].as_array_mut().expect("раскрытия").push(json!({ "fact_id": fact_id }));
}

fn fates(state: &Value) -> EpilogueFates {
    scenario_epilogue_fates(state).expect("у развязки есть судьбы")
}

#[test]
fn every_ending_has_composed_parts_and_keeps_the_old_text() {
    for (id, outcome) in ENDINGS {
        let state = lair_state(outcome);
        let ending = scenario_ending(&state).expect("развязка");
        assert_eq!(ending["id"], id);
        // Прежний текст развязки — запасной: им читаются старые кампании.
        let old = scenario()["endings"].as_array().expect("развязки").iter().find(|entry| entry["id"] == id).expect("развязка в данных");
        assert_eq!(ending["epilogue"], old["epilogue"], "{id}");
        let composed = scenario_composed_epilogue(&state).expect("составной эпилог");
        assert_eq!(composed.parts[0].key, format!("scenario-ending:{id}"));
        assert_eq!(composed.parts[0].text, old["opening"].as_str().expect("opening"));
        assert_eq!(composed.part(&format!("scenario-fate:plains:{id}")), old["plains"].as_str());
        assert_eq!(composed.fact_keys()[0], SCENARIO_EPILOGUE_KEY);
    }
    // Договор начинается так же, как прежний текст: «Саргат ушёл с равнин по договору.»
    assert!(scenario_composed_epilogue(&lair_state("parley")).expect("договор").text().starts_with("Саргат ушёл с равнин по договору."));
}

/// Таблица развязка × Ломар × Гедрик × Каэлан × правда: попарно разные тексты,
/// а у одного факта во всех строках таблицы — один абзац.
#[test]
fn ending_and_line_fates_give_texts_that_differ_by_facts() {
    let lomar: Vec<Option<&'static str>> = std::iter::once(None).chain(LOMAR_FATES.iter().copied().map(Some)).collect();
    let gedrik: Vec<Option<&'static str>> = std::iter::once(None).chain(GEDRIK_FATES.iter().copied().map(Some)).collect();
    let mut texts: HashMap<String, Vec<String>> = HashMap::new();
    let mut paragraphs: HashMap<String, String> = HashMap::new();
    let mut rows = 0;
    for (id, outcome) in ENDINGS {
        let base = fates(&lair_state(outcome));
        for ares in ARES_FATES {
            for lomar in &lomar {
                for kaelan in KAELAN_FATES {
                    for gedrik in &gedrik {
                        let row = EpilogueFates { ares: Some(ares), lomar: *lomar, kaelan: Some(kaelan), gedrik: *gedrik, ..base.clone() };
                        let composed = compose_scenario_epilogue(scenario(), &row).expect("составной эпилог");
                        let label = format!("{id}/{ares}/{lomar:?}/{kaelan}/{gedrik:?}");
                        for part in &composed.parts {
                            let known = paragraphs.entry(part.key.clone()).or_insert_with(|| part.text.clone());
                            assert_eq!(known, &part.text, "{label}: абзац «{}» не зависит от других судеб", part.key);
                        }
                        let keys: HashSet<&str> = composed.parts.iter().map(|part| part.key.as_str()).collect();
                        assert!(keys.contains(format!("scenario-fate:ares:{ares}").as_str()), "{label}");
                        assert!(keys.contains(format!("scenario-fate:kaelan:{kaelan}").as_str()), "{label}");
                        assert_eq!(lomar.is_some(), composed.parts.iter().any(|part| part.key.starts_with("scenario-fate:lomar:")), "{label}");
                        assert_eq!(gedrik.is_some(), composed.parts.iter().any(|part| part.key.starts_with("scenario-fate:gedrik:")), "{label}");
                        texts.entry(composed.text()).or_default().push(label);
                        rows += 1;
                    }
                }
            }
        }
    }
    assert_eq!(rows, 4 * 4 * 5 * 3 * 3);
    let repeated: Vec<&Vec<String>> = texts.values().filter(|labels| labels.len() > 1).collect();
    assert!(repeated.is_empty(), "разные судьбы — разные тексты: {repeated:?}");
    // Абзацы разных вариантов одной судьбы различаются.
    for group in ["ares", "lomar", "kaelan", "gedrik"] {
        let variants: Vec<&String> = paragraphs.iter().filter(|(key, _)| key.starts_with(&format!("scenario-fate:{group}:"))).map(|(_, text)| text).collect();
        let unique: HashSet<&&String> = variants.iter().collect();
        assert_eq!(unique.len(), variants.len(), "{group}");
    }
}

#[test]
fn fates_are_read_from_state() {
    let base = lair_state("enemies_defeated");
    let plain = fates(&base);
    assert_eq!(plain.ending, "slain");
    assert_eq!(plain.ares, Some("hidden"));
    assert_eq!(plain.lomar, Some("untouched"), "линия Древа не пройдена");
    assert_eq!(plain.kaelan, Some("untouched"));
    assert!(!plain.tear_held);
    assert_eq!((plain.gedrik, plain.wergild_cp), (None, None), "судьбы 5.1/5.2 ещё не подключены");
    assert!(plain.informants.is_empty());

    // Правда: две улики из трёх — раскрыта, но не признана.
    let mut truth = base.clone();
    reveal(&mut truth, "camp-gedrik");
    reveal(&mut truth, "stormberg-journal-page");
    assert_eq!(fates(&truth).ares, Some("revealed"));
    // Одна улика — правда ещё скрыта.
    let mut one = base.clone();
    reveal(&mut one, "camp-gedrik");
    assert_eq!(fates(&one).ares, Some("hidden"));
    // Подписанное признание — признана рукой короля.
    let mut signed = truth.clone();
    signed["dialogues"] = json!({ "astohan-ares": { "flags": ["ares-signed-confession"] } });
    assert_eq!(fates(&signed).ares, Some("confessed"));
    // Договор без подписи — клятва отряда.
    let mut treaty = lair_state("parley");
    reveal(&mut treaty, "camp-gedrik");
    reveal(&mut treaty, "ares-confession");
    let sworn = fates(&treaty);
    assert_eq!((sworn.ending.as_str(), sworn.ares), ("treaty", Some("sworn")));

    // Каэлан: отпущен, пал в бою; Слеза — только если она у героя.
    let mut released = base.clone();
    released["scenario_knight"] = json!({ "released": true, "head_returned": true });
    released["players"][0]["inventory"] = json!([{ "id": "tear", "catalog_id": "scenario_astohan:kaelan-tear", "quantity": 1 }]);
    let released = fates(&released);
    assert_eq!((released.kaelan, released.tear_held), (Some("released"), true));
    let mut slain = base.clone();
    slain["npc_world"] = json!({ "vitals": { "astohan-kaelan": { "alive": false } } });
    let slain = fates(&slain);
    assert_eq!((slain.kaelan, slain.tear_held), (Some("destroyed"), false));

    // Линия Древа пройдена, но исход Ломара состояние ещё не называет.
    let mut tree = base.clone();
    reveal(&mut tree, "eldrin-story");
    assert_eq!(fates(&tree).lomar, None);

    // Осведомители — в порядке данных, только решённые.
    let mut informants = base.clone();
    informants["scenario_attention"] = json!({ "informants": { "ferryman": "turn", "toban": "expose", "ghost": "expose" } });
    assert_eq!(fates(&informants).informants, vec![("toban".to_string(), "expose"), ("ferryman".to_string(), "turn")]);

    // Без развязки эпилога нет.
    let mut open = base.clone();
    open["autonomy"] = json!({ "encounter_outcomes": [] });
    assert_eq!(scenario_epilogue_fates(&open), None);
    assert_eq!(scenario_composed_epilogue(&open), None);
}

/// Судьба не названа — абзаца нет: ни Гедрика, ни виры, ни осведомителей, ни
/// Слезы, ни Ломара при пройденной линии без исхода.
#[test]
fn unnamed_fate_has_no_paragraph() {
    let mut state = lair_state("parley");
    reveal(&mut state, "eldrin-story");
    let fates = fates(&state);
    let composed = compose_scenario_epilogue(scenario(), &fates).expect("эпилог");
    let keys: Vec<&str> = composed.parts.iter().map(|part| part.key.as_str()).collect();
    for prefix in ["scenario-fate:lomar:", "scenario-fate:gedrik:", "scenario-fate:wergild:", "scenario-fate:informant:", "scenario-fate:tear:"] {
        assert!(!keys.iter().any(|key| key.starts_with(prefix)), "{prefix}: {keys:?}");
    }
    let text = composed.text();
    let shared = &scenario()["ending_fates"];
    for paragraph in [&shared["gedrik"]["surrendered"], &shared["gedrik"]["protected"], &shared["tear"]["held"], &shared["informants"]["toban"]["expose"]] {
        assert!(!text.contains(paragraph.as_str().expect("абзац")), "{paragraph}");
    }
    for name in ["Ломар", "Гедрик", "Тобан", "Ларс", "Слеза"] {
        assert!(!text.contains(name), "{name} не назван состоянием: {text}");
    }
    // Названная судьба — свой абзац с её фактом.
    let named = EpilogueFates { gedrik: Some("surrendered"), wergild_cp: Some(123_456), informants: vec![("toban".into(), "turn")], tear_held: true, ..fates };
    let composed = compose_scenario_epilogue(scenario(), &named).expect("эпилог");
    assert!(composed.part("scenario-fate:wergild:paid:123456").expect("вира").contains("1234 зм 5 см 6 мм"));
    assert!(composed.part("scenario-fate:gedrik:surrendered").is_some());
    assert!(composed.part("scenario-fate:informant:toban:turn").expect("Тобан").contains("Тобан"));
    assert!(composed.part("scenario-fate:tear:held").is_some());
    assert_eq!(coins_label(500), "5 зм");
    assert_eq!(coins_label(7), "7 мм");
}

#[test]
fn ending_without_composed_parts_keeps_the_old_epilogue() {
    let mut old = scenario().clone();
    for ending in old["endings"].as_array_mut().expect("развязки") {
        let ending = ending.as_object_mut().expect("развязка");
        ending.remove("opening");
        ending.remove("plains");
    }
    let fates = fates(&lair_state("enemies_defeated"));
    assert_eq!(compose_scenario_epilogue(&old, &fates), None);
}

/// У каждого осведомителя Асстохана — тексты всех трёх решений, и лишних нет.
#[test]
fn every_informant_has_its_fates() {
    let informants: Vec<&str> = scenario()["attention"]["informants"].as_array().expect("осведомители").iter().filter_map(|entry| entry["id"].as_str()).collect();
    let texts = scenario()["ending_fates"]["informants"].as_object().expect("судьбы осведомителей");
    let mut listed: Vec<&str> = texts.keys().map(String::as_str).collect();
    listed.sort_unstable();
    let mut expected = informants.clone();
    expected.sort_unstable();
    assert_eq!(listed, expected);
}

fn catalog() -> Value {
    serde_json::from_str(include_str!("../../../../data/campaign-scenarios-v1.json")).expect("каталог")
}

fn rejected(change: impl FnOnce(&mut Value)) -> String {
    let mut raw = catalog();
    change(&mut raw["scenarios"][0]);
    match parse_scenario_catalog(&raw.to_string()) {
        Ok(_) => panic!("каталог должен быть отвергнут"),
        Err(error) => error.to_string(),
    }
}

#[test]
fn epilogue_parts_are_validated() {
    assert!(parse_scenario_catalog(&catalog().to_string()).is_ok());
    let missing_variant = rejected(|scenario| {
        scenario["ending_fates"]["ares"].as_object_mut().expect("ares").remove("hidden");
    });
    assert!(missing_variant.contains("ending_fates.ares"), "{missing_variant}");
    let unknown_group = rejected(|scenario| scenario["ending_fates"]["dragon"] = json!({ "x": "Неизвестная судьба дракона в эпилоге." }));
    assert!(unknown_group.contains("ending_fates.dragon"), "{unknown_group}");
    let no_amount = rejected(|scenario| scenario["ending_fates"]["wergild"]["paid"] = json!("Вира уплачена сполна, и дракон доволен."));
    assert!(no_amount.contains("ending_fates.wergild"), "{no_amount}");
    let partial_informant = rejected(|scenario| {
        scenario["ending_fates"]["informants"]["toban"].as_object_mut().expect("Тобан").remove("turn");
    });
    assert!(partial_informant.contains("ending_fates.informants"), "{partial_informant}");
    let short = rejected(|scenario| scenario["ending_fates"]["kaelan"]["untouched"] = json!("Стоит."));
    assert!(short.contains("ending_fates.kaelan"), "{short}");
    let no_plains = rejected(|scenario| {
        scenario["endings"][1].as_object_mut().expect("развязка").remove("plains");
    });
    assert!(no_plains.contains("opening и plains"), "{no_plains}");
    let orphan = rejected(|scenario| {
        for ending in scenario["endings"].as_array_mut().expect("развязки") {
            let ending = ending.as_object_mut().expect("развязка");
            ending.remove("opening");
            ending.remove("plains");
        }
    });
    assert!(orphan.contains("ending_fates без opening"), "{orphan}");
}
