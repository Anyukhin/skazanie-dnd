//! Составной эпилог (план Асстохана, 5.3): развязка × судьбы линий дают
//! тексты, различающиеся по фактам; один и тот же факт в одной развязке — один
//! и тот же абзац; судьба, которую состояние не называет, абзаца не даёт;
//! поражение не берёт «победных» абзацев.

use std::collections::{HashMap, HashSet};

use serde_json::{json, Value};
use sk_scenario::campaign_scenario::{list_campaign_scenarios, parse_scenario_catalog, scenario_clue_fact_id, scenario_ending, SCENARIO_ARC_VERSION};
use sk_scenario::scenario_epilogue::{
    coins_label, compose_scenario_epilogue, scenario_composed_epilogue, scenario_epilogue_fates, EpilogueFates, ARES_FATES, GEDRIK_FATES, KAELAN_FATES,
    LOMAR_FATES, SCENARIO_EPILOGUE_KEY,
};

const SARGAT: &str = "astohan-sargat";
const ENDINGS: [(&str, &str); 4] = [("slain", "enemies_defeated"), ("banished", "fled"), ("treaty", "parley"), ("defeat", "party_incapacitated")];
const TRUTH_CLUES: [&str; 3] = ["camp-gedrik", "stormberg-journal-page", "ares-confession"];

fn scenario() -> &'static Value {
    &list_campaign_scenarios()[0]
}

fn ending_data(id: &str) -> &'static Value {
    scenario()["endings"].as_array().expect("развязки").iter().find(|entry| entry["id"] == id).expect("развязка в данных")
}

/// Варианты судьбы, которые есть у развязки.
fn variants(id: &str, group: &str) -> Vec<&'static str> {
    ending_data(id)["fates"][group].as_object().map(|map| map.keys().map(String::as_str).collect()).unwrap_or_default()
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

/// Тайну рассказал её хранитель в разговоре.
fn reveal(state: &mut Value, clue: &str) {
    let fact_id = scenario_clue_fact_id(scenario(), clue);
    state["worldMemory"]["knowledge_revealed"].as_array_mut().expect("раскрытия").push(json!({ "fact_id": fact_id }));
}

/// Тайна лежит заготовкой ведущего: её никто не нашёл.
fn stub(state: &mut Value, clue: &str) {
    let fact_id = scenario_clue_fact_id(scenario(), clue);
    state["worldMemory"]["facts"].as_array_mut().expect("факты").push(json!({
        "id": fact_id, "subject_id": "astohan-ares", "predicate": "gm_secret", "object": "truth", "summary": "Правда о походе на Вулканиса.",
        "visibility": "gm_only", "status": "active",
    }));
}

/// Тайну нашли поиском: факт `discovery` заменяет заготовку.
fn discover(state: &mut Value, clue: &str) {
    let fact_id = scenario_clue_fact_id(scenario(), clue);
    state["worldMemory"]["facts"].as_array_mut().expect("факты").push(json!({
        "id": format!("found-{clue}"), "subject_id": "astohan-ares", "predicate": "discovery", "object": "clue", "summary": "Находка.",
        "visibility": "party", "supersedes_fact_id": fact_id, "status": "active",
    }));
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
        let old = ending_data(id);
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
/// а у одного факта в одной развязке — один абзац во всех строках таблицы.
/// Каждый абзац взят из данных своей развязки.
#[test]
fn ending_and_line_fates_give_texts_that_differ_by_facts() {
    let lomar: Vec<Option<&'static str>> = std::iter::once(None).chain(LOMAR_FATES.iter().copied().map(Some)).collect();
    let mut texts: HashMap<String, Vec<String>> = HashMap::new();
    let mut paragraphs: HashMap<String, String> = HashMap::new();
    let mut rows = 0;
    for (id, outcome) in ENDINGS {
        let base = fates(&lair_state(outcome));
        let data = ending_data(id);
        let own: HashSet<String> = std::iter::once(&data["opening"])
            .chain(std::iter::once(&data["plains"]))
            .chain(data["fates"].as_object().expect("судьбы").iter().filter(|(group, _)| *group != "informants").flat_map(|(_, group)| group.as_object().expect("варианты").values()))
            .filter_map(|text| text.as_str().map(str::to_string))
            .collect();
        // Судьбы Гедрика — только те, что есть у развязки; «выбора не было» — None.
        let gedrik: Vec<Option<&'static str>> = std::iter::once(None).chain(GEDRIK_FATES.iter().copied().filter(|fate| variants(id, "gedrik").contains(fate)).map(Some)).collect();
        let ares: Vec<&'static str> = ARES_FATES.iter().copied().filter(|fate| variants(id, "ares").contains(fate)).collect();
        assert!(!ares.is_empty(), "{id}");
        for ares in &ares {
            for lomar in &lomar {
                for kaelan in KAELAN_FATES {
                    for gedrik in &gedrik {
                        let row = EpilogueFates { ares: Some(ares), lomar: *lomar, kaelan: Some(kaelan), gedrik: *gedrik, ..base.clone() };
                        let composed = compose_scenario_epilogue(scenario(), &row).expect("составной эпилог");
                        let label = format!("{id}/{ares}/{lomar:?}/{kaelan}/{gedrik:?}");
                        for part in &composed.parts {
                            let known = paragraphs.entry(format!("{id}|{}", part.key)).or_insert_with(|| part.text.clone());
                            assert_eq!(known, &part.text, "{label}: абзац «{}» не зависит от других судеб", part.key);
                            assert!(own.contains(&part.text), "{label}: абзац «{}» — из данных своей развязки", part.key);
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
    // У каждой развязки 5 вариантов правды × 5 Ломара × 3 Каэлана. У договора ещё 3 Гедрика.
    assert_eq!(rows, 3 * (5 * 5 * 3) + 5 * 5 * 3 * 3);
    let repeated: Vec<&Vec<String>> = texts.values().filter(|labels| labels.len() > 1).collect();
    assert!(repeated.is_empty(), "разные судьбы — разные тексты: {repeated:?}");
    // Абзацы разных вариантов одной судьбы в одной развязке различаются.
    for (id, _) in ENDINGS {
        for group in ["ares", "lomar", "kaelan", "gedrik"] {
            let prefix = format!("{id}|scenario-fate:{group}:");
            let variants: Vec<&String> = paragraphs.iter().filter(|(key, _)| key.starts_with(&prefix)).map(|(_, text)| text).collect();
            let unique: HashSet<&&String> = variants.iter().collect();
            assert_eq!(unique.len(), variants.len(), "{id}/{group}");
        }
    }
}

#[test]
fn council_keeps_the_evidence_without_presuming_the_king_can_act() {
    for (ending, outcome) in ENDINGS {
        let mut state = lair_state(outcome);
        state["npc_world"] = json!({ "vitals": { "astohan-ares": { "alive": false } } });
        reveal(&mut state, "camp-gedrik");
        reveal(&mut state, "stormberg-journal-page");
        assert_eq!(fates(&state).ares, Some(if ending == "treaty" { "sworn_council" } else { "revealed" }));
        for (actor, flag, expected) in [
            ("astohan-ivara", "astohan-public-hearing", "hearing"),
            ("astohan-ares", "ares-signed-confession", "signed_council"),
        ] {
            state["dialogues"] = json!({ (actor): { "flags": [flag] } });
            let epilogue = scenario_composed_epilogue(&state).expect("эпилог");
            let paragraph = epilogue.part(&format!("scenario-fate:ares:{expected}")).expect("судьба дела о походе");
            assert!(paragraph.contains("Совет"), "{ending}: {paragraph}");
            assert!(!epilogue.text().contains("на троне"), "{ending}: {paragraph}");
        }
    }
}

#[test]
fn flight_closes_the_lair_before_the_director_records_rewards() {
    use sk_scenario::campaign_scenario::{astohan_finale_ended, sargat_dialogue_closed, scenario_encounter_for};
    let mut state = lair_state("fled");
    state["autonomy"]["encounter_outcomes"] = json!([]);
    assert!(astohan_finale_ended(&state));
    assert!(sargat_dialogue_closed(&state, SARGAT));
    assert!(!sargat_dialogue_closed(&state, "astohan-gedrik"));
    assert!(scenario_encounter_for(&state).is_none());
    assert!(scenario_ending(&state).is_none(), "эпилог дождётся записи исхода");
    for (key, value) in [("status", json!("active")), ("outcome", json!("resolved")), ("enemy_ids", json!(["other"]))] {
        let mut other = state.clone();
        other["mechanics"]["encounter"][key] = value;
        assert!(!astohan_finale_ended(&other), "{key}");
    }
    state["scene"]["location_id"] = json!("astohan-stormberg");
    assert!(!astohan_finale_ended(&state));
}

/// Поражение и победы без договора не берут абзацев, которые предполагают
/// мир с драконом: клятвы отряда, Гедрика, виры — даже если судьбы названы.
#[test]
fn no_victory_paragraph_outside_its_ending() {
    for (id, outcome) in ENDINGS.iter().filter(|(id, _)| *id != "treaty") {
        let base = fates(&lair_state(outcome));
        for gedrik in GEDRIK_FATES {
            let row = EpilogueFates { ares: Some("sworn"), gedrik: Some(gedrik), wergild_cp: Some(1_500), ..base.clone() };
            let composed = compose_scenario_epilogue(scenario(), &row).expect("эпилог");
            for prefix in ["scenario-fate:ares:", "scenario-fate:gedrik:", "scenario-fate:wergild:"] {
                assert!(!composed.parts.iter().any(|part| part.key.starts_with(prefix)), "{id}: {prefix}");
            }
        }
    }
    // Абзацы поражения не повторяют развязку и равнины побед.
    let mut defeat = lair_state("party_incapacitated");
    for clue in TRUTH_CLUES {
        reveal(&mut defeat, clue);
    }
    defeat["dialogues"] = json!({ "astohan-ares": { "flags": ["ares-signed-confession"] } });
    let text = scenario_composed_epilogue(&defeat).expect("поражение").text();
    for victory in ["slain", "banished", "treaty"] {
        for key in ["opening", "plains"] {
            assert!(!text.contains(ending_data(victory)[key].as_str().expect("абзац")), "{victory}.{key}: {text}");
        }
    }
    assert!(text.contains(ending_data("defeat")["fates"]["ares"]["confessed"].as_str().expect("признание")));
    assert!(!text.contains("стала ценой мира"), "{text}");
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

    // Правда: две улики из трёх (рассказ хранителя и находка) — раскрыта, но не признана.
    let mut truth = base.clone();
    reveal(&mut truth, "camp-gedrik");
    discover(&mut truth, "stormberg-journal-page");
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

    // Осведомители — в порядке данных, только решённые и раскрытые.
    let mut informants = base.clone();
    informants["scenario_attention"] = json!({ "informants": { "ferryman": "turn", "toban": "expose", "ghost": "expose" } });
    assert!(fates(&informants).informants.is_empty(), "никого не раскрыли");
    reveal(&mut informants, "redstone-mill");
    assert_eq!(fates(&informants).informants, vec![("toban".to_string(), "expose")]);
    reveal(&mut informants, "mittlayd-informant");
    assert_eq!(fates(&informants).informants, vec![("toban".to_string(), "expose"), ("ferryman".to_string(), "turn")]);

    // Без развязки эпилога нет.
    let mut open = base.clone();
    open["autonomy"] = json!({ "encounter_outcomes": [] });
    assert_eq!(scenario_epilogue_fates(&open), None);
    assert_eq!(scenario_composed_epilogue(&open), None);
}

/// Правда лежит заготовкой ведущего, но отряд её не нашёл — судьба `hidden`.
#[test]
fn truth_left_as_a_stub_stays_hidden() {
    let mut state = lair_state("enemies_defeated");
    for clue in TRUTH_CLUES {
        stub(&mut state, clue);
    }
    assert_eq!(fates(&state).ares, Some("hidden"));
    let text = scenario_composed_epilogue(&state).expect("эпилог").text();
    assert!(text.contains(ending_data("slain")["fates"]["ares"]["hidden"].as_str().expect("абзац")), "{text}");
    // Найдены две из трёх — заготовка третьей не мешает.
    discover(&mut state, "camp-gedrik");
    discover(&mut state, "ares-confession");
    assert_eq!(fates(&state).ares, Some("revealed"));
}

/// Нераскрытый осведомитель в эпилоге не упомянут, даже если решение по нему
/// записано: эпилог не выдаёт тайну, которую отряд не нашёл.
#[test]
fn unrevealed_informant_is_not_named() {
    let mut state = lair_state("enemies_defeated");
    state["scenario_attention"] = json!({ "informants": { "ferryman": "turn" } });
    let text = scenario_composed_epilogue(&state).expect("эпилог").text();
    for word in ["Ларс", "Перевозчик", "перевозчик", "перевербован"] {
        assert!(!text.contains(word), "{word}: {text}");
    }
    reveal(&mut state, "mittlayd-informant");
    let composed = scenario_composed_epilogue(&state).expect("эпилог");
    let lars = composed.part("scenario-fate:informant:ferryman:turn").expect("Ларс раскрыт");
    assert!(lars.contains("Ларс"));
    assert!(composed.npc_ids().contains(&"astohan-lars"));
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
    let treaty = &ending_data("treaty")["fates"];
    for paragraph in [&treaty["gedrik"]["surrendered"], &treaty["gedrik"]["protected"], &treaty["tear"]["held"], &treaty["informants"]["toban"]["expose"]] {
        assert!(!text.contains(paragraph.as_str().expect("абзац")), "{paragraph}");
    }
    // «Выбора не было» по Гедрику — молчание, а не «защищён».
    for name in ["Ломар", "Гедрик", "Тобан", "Ларс", "Слеза", "вир"] {
        assert!(!text.contains(name), "{name} не назван состоянием: {text}");
    }
    // Названная судьба — свой абзац с её фактом; сумма виры — из состояния.
    let named = EpilogueFates { gedrik: Some("surrendered"), wergild_cp: Some(123_456), informants: vec![("toban".into(), "turn")], tear_held: true, ..fates };
    let composed = compose_scenario_epilogue(scenario(), &named).expect("эпилог");
    let wergild = composed.part("scenario-fate:wergild:paid:123456").expect("вира");
    assert!(wergild.contains("1234 зм 5 см 6 мм") && !wergild.contains("сполна"), "{wergild}");
    assert!(composed.part("scenario-fate:gedrik:surrendered").is_some());
    assert!(composed.part("scenario-fate:informant:toban:turn").expect("Тобан").contains("Тобан"));
    assert!(composed.part("scenario-fate:tear:held").is_some());
    assert_eq!(composed.npc_ids(), vec!["astohan-ares", "astohan-kaelan", "astohan-gedrik", "astohan-toban"]);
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
        ending.remove("fates");
    }
    let fates = fates(&lair_state("enemies_defeated"));
    assert_eq!(compose_scenario_epilogue(&old, &fates), None);
}

/// У каждой развязки — тексты всех трёх решений по каждому осведомителю
/// Асстохана, и лишних нет.
#[test]
fn every_informant_has_its_fates() {
    let mut expected: Vec<&str> = scenario()["attention"]["informants"].as_array().expect("осведомители").iter().filter_map(|entry| entry["id"].as_str()).collect();
    expected.sort_unstable();
    for (id, _) in ENDINGS {
        let mut listed = variants(id, "informants");
        listed.sort_unstable();
        assert_eq!(listed, expected, "{id}");
    }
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

fn fates_of<'a>(scenario: &'a mut Value, id: &str) -> &'a mut Value {
    &mut scenario["endings"].as_array_mut().expect("развязки").iter_mut().find(|entry| entry["id"] == id).expect("развязка")["fates"]
}

#[test]
fn epilogue_parts_are_validated() {
    assert!(parse_scenario_catalog(&catalog().to_string()).is_ok());
    let missing_variant = rejected(|scenario| {
        fates_of(scenario, "slain")["lomar"].as_object_mut().expect("lomar").remove("untouched");
    });
    assert!(missing_variant.contains("slain.fates.lomar"), "{missing_variant}");
    let unknown_variant = rejected(|scenario| fates_of(scenario, "defeat")["ares"]["forgiven"] = json!("Арес прощён драконом, и равнины забыли о походе."));
    assert!(unknown_variant.contains("defeat.fates.ares"), "{unknown_variant}");
    let unknown_group = rejected(|scenario| fates_of(scenario, "slain")["dragon"] = json!({ "x": "Неизвестная судьба дракона в эпилоге." }));
    assert!(unknown_group.contains("slain.fates.dragon"), "{unknown_group}");
    let no_amount = rejected(|scenario| fates_of(scenario, "treaty")["wergild"]["paid"] = json!("Вира уплачена, и дракон доволен отрядом."));
    assert!(no_amount.contains("treaty.fates.wergild"), "{no_amount}");
    let partial_informant = rejected(|scenario| {
        fates_of(scenario, "banished")["informants"]["toban"].as_object_mut().expect("Тобан").remove("turn");
    });
    assert!(partial_informant.contains("banished.fates.informants"), "{partial_informant}");
    let short = rejected(|scenario| fates_of(scenario, "treaty")["kaelan"]["untouched"] = json!("Стоит."));
    assert!(short.contains("treaty.fates.kaelan"), "{short}");
    let no_plains = rejected(|scenario| {
        scenario["endings"][1].as_object_mut().expect("развязка").remove("plains");
    });
    assert!(no_plains.contains("opening и plains"), "{no_plains}");
    let orphan = rejected(|scenario| {
        let ending = scenario["endings"][0].as_object_mut().expect("развязка");
        ending.remove("opening");
        ending.remove("plains");
    });
    assert!(orphan.contains("opening и plains"), "{orphan}");
}

/// Судьбы линий 5.1/5.2 эпилог читает из реестра `scenario_lines`, который
/// ведёт редьюсер (`line_outcomes`): исход Ломара, судьба Гедрика, уплаченная
/// вира. Гедрика «уже нет» (`gone`) эпилог не называет ни выданным, ни
/// защищённым.
#[test]
fn line_outcomes_reach_the_epilogue() {
    let mut state = lair_state("parley");
    state["scenario_lines"] = json!({
        "lomar": { "outcome": "barrier_broken" },
        "gedrik": { "outcome": "protected" },
        "wergild": { "paid_cp": 30_000 },
    });
    let read = fates(&state);
    assert_eq!(read.lomar, Some("barrier_broken"));
    assert_eq!(read.gedrik, Some("protected"));
    assert_eq!(read.wergild_cp, Some(30_000));
    let text = scenario_composed_epilogue(&state).expect("составной эпилог").text();
    assert!(text.contains(&coins_label(30_000)), "сумма виры — из состояния: {text}");
    assert!(!text.contains("задаток"), "сумма без записи о клятве не доказывает долг");

    state["scenario_lines"]["wergild"] = json!({ "paid_cp": 30_000, "oath": true, "promised_cp": 70_000 });
    let sworn = scenario_composed_epilogue(&state).expect("составной эпилог с клятвой");
    let pledge = sworn.part("scenario-fate:wergild:oath").expect("клятва");
    assert!(pledge.contains("задаток 300 зм") && pledge.contains("700 зм") && pledge.contains("тридцать дней"), "{pledge}");
    assert!(sworn.part("scenario-fate:wergild:paid:30000").is_none());
    let other = EpilogueFates { ending: "slain".into(), ..fates(&state) };
    assert!(!compose_scenario_epilogue(scenario(), &other).expect("другая развязка").text().contains("задаток"));

    state["scenario_lines"]["gedrik"] = json!({ "outcome": "gone" });
    state["scenario_lines"]["wergild"] = json!({ "paid_cp": 0 });
    let read = fates(&state);
    assert_eq!(read.gedrik, None, "Гедрика уже нет — выбора не было");
    assert_eq!(read.wergild_cp, None);

    let mut untouched = lair_state("enemies_defeated");
    untouched["scenario_lines"] = json!({ "lomar": { "outcome": "dissuaded" } });
    assert_eq!(fates(&untouched).lomar, Some("dissuaded"));
}
