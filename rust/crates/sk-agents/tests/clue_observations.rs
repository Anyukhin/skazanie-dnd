//! Решение владельца Р22: полную улику места даёт прямой способ — навык из
//! `skills` улики или родственный ему обыск; удачный осмотр косвенным
//! навыком даёт наблюдение и зацепку из данных сценария (`observations`), а
//! находкой улику не делает. Нет наблюдения для навыка — прежний ответ.

use serde_json::{json, Value};
use sk_agents::free_action_outcomes::{record_request, reveals_scenario_clue, scene_observation, scene_record_command, scene_record_secret, RecordRequest};
use sk_memory::world_memory::{normalize_world_memory, secret_discovery_command};

const SCENARIO: &str = "astohan-dragon-hunt";

fn fact_id(clue: &str) -> String {
    format!("fact:secret:scenario:{SCENARIO}:{clue}")
}

fn secret_fact(clue: &str, topic: &str, skills: &[&str], summary: &str) -> Value {
    json!({
        "id": fact_id(clue), "subject_id": "location:astohan-ash-watch", "predicate": "gm_secret",
        "visibility": "gm_only", "status": "active",
        "object": json!({ "topic": topic, "skills": skills, "holder": "" }).to_string(),
        "summary": summary,
    })
}

/// Пепельная застава кампании Асстохана; `found` — тайны, уже найденные отрядом.
fn ash_watch(found: &[&str]) -> Value {
    let mut facts = vec![
        secret_fact("ash-gate", "ворота заставы и следы когтей", &["investigation", "survival", "perception"], "Засов ворот снят изнутри, а не выбит."),
        secret_fact("ash-journal", "обгоревший журнал сборщика налогов", &["investigation", "perception"], "Под обломками караулки — обгоревший журнал."),
        secret_fact("ash-seal", "чешуя с печатью на пепле", &["arcana", "history", "perception"], "В пепле лежит чешуйка с выжженным знаком."),
    ];
    for clue in found {
        facts.push(json!({
            "id": format!("fact-found-{clue}"), "subject_id": "location:astohan-ash-watch", "predicate": "discovery", "object": "clue",
            "summary": "Находка", "visibility": "party", "status": "active", "source_event_ids": ["evt-1"], "supersedes_fact_id": fact_id(clue),
        }));
    }
    json!({
        "campaignConcept": { "arc": { "version": "skazanie:scenario-arc-v1", "scenario_id": SCENARIO, "scenario_version": 1 } },
        "scene": { "location": "Глава 1 · Пепельная застава", "location_id": "astohan-ash-watch" },
        "worldMemory": normalize_world_memory(&json!({
            "entities": [{ "id": "location:astohan-ash-watch", "kind": "location", "name": "Глава 1 · Пепельная застава", "visibility": "public" }],
            "facts": facts,
        })),
    })
}

const BURNS: &str = "Осматриваю ожоги";

#[test]
fn medicine_at_the_burnt_watch_gives_an_observation_not_the_clue() {
    let state = ash_watch(&[]);
    let request = record_request(BURNS, &json!({ "skill": "medicine" }));
    assert_eq!(request, Some(RecordRequest::Search), "осмотр ожогов — осмотр Медициной");
    assert!(scene_record_secret(&state, "medicine").is_none(), "Медицина ни одной улики заставы не открывает");
    let observation = scene_observation(&state, "medicine", request).expect("наблюдение");
    assert_eq!(observation.clue_id, "ash-gate");
    assert!(observation.text.starts_with("Ожоги на останках дозорных не от факелов"), "{}", observation.text);
    assert!(observation.lead.starts_with("Стоит осмотреть ворота"), "{}", observation.lead);
    assert!(observation.detail().contains(&observation.lead));
    // Наблюдение — не находка: команды записи сцены нет.
    assert!(scene_record_command(&state, "medicine", "evt-check").is_none());
}

#[test]
fn direct_search_gives_the_full_clue_and_no_observation() {
    let state = ash_watch(&[]);
    for skill in ["investigation", "perception"] {
        let request = record_request("Обыскиваю двор заставы", &json!({ "skill": skill }));
        assert!(scene_observation(&state, skill, request).is_none(), "{skill}: прямой способ — без наблюдения");
        let command = scene_record_command(&state, skill, "evt-check").expect("полная улика");
        assert!(reveals_scenario_clue(&[command]), "{skill}");
    }
    // Навык из skills улики — тоже прямой: История открывает печать.
    assert_eq!(scene_record_secret(&state, "history").map(|fact| fact["id"].clone()), Some(json!(fact_id("ash-seal"))));
    assert!(scene_observation(&state, "history", Some(RecordRequest::Search)).is_none());
}

#[test]
fn observation_follows_unfound_clues_and_requests_to_look() {
    // Ворота найдены — у Медицины на заставе наблюдений больше нет: прежний ответ.
    assert!(scene_observation(&ash_watch(&["ash-gate"]), "medicine", Some(RecordRequest::Search)).is_none());
    // Природа: печать ещё не найдена — пепел, спёкшийся в стекло.
    let nature = scene_observation(&ash_watch(&["ash-gate"]), "nature", Some(RecordRequest::Search)).expect("наблюдение Природой");
    assert_eq!(nature.clue_id, "ash-seal");
    // Воспоминание и след — не осмотр места: наблюдения нет.
    assert!(scene_observation(&ash_watch(&[]), "medicine", Some(RecordRequest::Recall)).is_none());
    assert!(scene_observation(&ash_watch(&[]), "medicine", None).is_none());
    // Вне сценария наблюдений нет.
    let mut plain = ash_watch(&[]);
    plain["campaignConcept"] = json!({});
    assert!(scene_observation(&plain, "medicine", Some(RecordRequest::Search)).is_none());
    // Бой — не осмотр.
    let mut fight = ash_watch(&[]);
    fight["mechanics"] = json!({ "combat": { "active": true } });
    assert!(scene_observation(&fight, "medicine", Some(RecordRequest::Search)).is_none());
}

#[test]
fn only_a_fact_replacing_a_scenario_secret_is_a_found_clue() {
    let secret = secret_fact("ash-gate", "ворота", &["investigation"], "Засов снят изнутри.");
    assert!(reveals_scenario_clue(&[secret_discovery_command(&secret, "evt-1")]));
    let surface = json!({ "command_type": "RecordWorldFact", "fact": { "id": "fact-surface-1", "predicate": "discovery", "object": "surface", "summary": "Пепел." } });
    assert!(!reveals_scenario_clue(&[surface]));
    assert!(!reveals_scenario_clue(&[]));
}
