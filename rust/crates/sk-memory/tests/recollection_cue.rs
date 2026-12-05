//! Заявка-воспоминание читает только известное (разбор 4 декабря 2026):
//! «Вспоминаю, зачем Арес позвал нас в галерею» уходило в автоуспех Истории
//! и открывало тайну темы. Что считается памятью кампании —
//! `memory_recollection_cue`; находка удачной проверки для такой заявки не
//! рождается (`free_action_discovery_commands`).

use serde_json::{json, Value};
use sk_memory::recall::memory_recollection_cue;
use sk_memory::world_memory::{free_action_discovery_commands, normalize_world_memory};

#[test]
fn memory_cue_is_recollection_not_books_speech_or_search() {
    for phrase in [
        "Вспоминаю, зачем Арес позвал нас в галерею",
        "Припоминаю, что король говорил о драконе",
        "Напомни, что нам поручил король",
        "Напоминаю себе, зачем мы пришли в Штормберг",
        "Пытаюсь вспомнить, кто нас встретил у ворот",
    ] {
        assert!(memory_recollection_cue(phrase), "{phrase}");
    }
    for phrase in [
        "Вспоминаю, что я читал о красных драконах",
        "Пытаюсь вспомнить, что я читал в книгах о красных драконах",
        "Напоминаю Ларсу о долге",
        "Осматриваю зал и вспоминаю, был ли я здесь",
        "Осматриваю ворота",
    ] {
        assert!(!memory_recollection_cue(phrase), "{phrase}");
    }
}

fn gate_state() -> Value {
    let secret = json!({
        "id": "fact:secret:scenario:astohan-dragon-hunt:ash-gate", "subject_id": "location:astohan-ash-watch", "predicate": "gm_secret",
        "visibility": "gm_only", "status": "active",
        "object": json!({ "topic": "ворота заставы и следы когтей", "skills": ["investigation", "history"], "holder": "" }).to_string(),
        "summary": "Засов ворот снят изнутри, а не выбит.",
    });
    json!({
        "campaignConcept": { "arc": { "version": "skazanie:scenario-arc-v1", "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } },
        "scene": { "location": "Глава 1 · Пепельная застава", "location_id": "astohan-ash-watch" },
        "worldMemory": normalize_world_memory(&json!({
            "entities": [{ "id": "location:astohan-ash-watch", "kind": "location", "name": "Глава 1 · Пепельная застава", "visibility": "public" }],
            "facts": [secret],
        })),
    })
}

fn success(skill: &str, action: &str) -> Value {
    json!({
        "checkEvent": { "event_id": "evt-check-1", "event_type": "AbilityCheckResolved", "payload": { "success": true, "skill": skill } },
        "skill": skill,
        "actionText": action,
    })
}

#[test]
fn recollection_reveals_nothing_even_on_a_successful_check() {
    let state = gate_state();
    let looked = free_action_discovery_commands(&state, &success("investigation", "Осматриваю ворота заставы и следы когтей"));
    assert!(!looked.is_empty(), "осмотр по теме тайны открывает находку — иначе проверка ниже ничего не доказывает");
    for action in ["Вспоминаю ворота заставы и следы когтей", "Напоминаю себе, что было с воротами заставы"] {
        assert!(free_action_discovery_commands(&state, &success("history", action)).is_empty(), "{action}");
        assert!(free_action_discovery_commands(&state, &success("investigation", action)).is_empty(), "{action}");
    }
}
