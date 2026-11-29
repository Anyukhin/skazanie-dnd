//! Запись сцены после удачного осмотра (план Асстохана, 3.2) и авторские
//! правды сценария: `ares-confession`, `stormberg-journal-page`,
//! `camp-gedrik` открываются, только когда их разрешил сюжет, — той же
//! проверкой, что и свободный ответ NPC (`a4_semantics.rs`
//! `authored_truths_are_hidden_from_freeform_npc_until_confirmed`).

use serde_json::{json, Value};
use sk_agents::free_action_outcomes::{scene_record_command, scene_record_secret};
use sk_memory::world_memory::{free_action_discovery_commands, normalize_world_memory};

const SCENARIO: &str = "astohan-dragon-hunt";

fn fact_id(clue: &str) -> String {
    format!("fact:secret:scenario:{SCENARIO}:{clue}")
}

/// Тайны места так, как их заводит смена сцены: `holder` пустой.
fn secret_fact(location: &str, clue: &str, topic: &str, skills: &[&str], summary: &str) -> Value {
    json!({
        "id": fact_id(clue), "subject_id": format!("location:{location}"), "predicate": "gm_secret",
        "visibility": "gm_only", "status": "active",
        "object": json!({ "topic": topic, "skills": skills, "holder": "" }).to_string(),
        "summary": summary,
    })
}

/// Кампания Асстохана в месте `location_id` с тайнами `facts`.
fn state_at(location_id: &str, place: &str, facts: Vec<Value>) -> Value {
    json!({
        "campaignConcept": { "arc": { "version": "skazanie:scenario-arc-v1", "scenario_id": SCENARIO, "scenario_version": 1 } },
        "scene": { "location": place, "location_id": location_id },
        "worldMemory": normalize_world_memory(&json!({
            "entities": [{ "id": format!("location:{location_id}"), "kind": "location", "name": place, "visibility": "public" }],
            "facts": facts,
        })),
    })
}

fn stormberg() -> Value {
    state_at("astohan-stormberg", "Штормберг", vec![
        secret_fact("astohan-stormberg", "stormberg-journal-page", "вырванная страница журнала похода на Вулканиса", &["investigation", "history"],
            "В журнале похода на Вулканиса вырвана одна страница."),
        secret_fact("astohan-stormberg", "ares-confession", "признание короля Ареса о походе", &["insight", "history"], "Король Арес признаётся."),
    ])
}

fn camp() -> Value {
    state_at("astohan-quiet-watch-camp", "Лагерь Тихой Стражи", vec![secret_fact(
        "astohan-quiet-watch-camp", "camp-gedrik", "комендант Гедрик Сол и поход на Вулканиса", &["insight", "investigation"],
        "Гедрик Сол разбил кладку, а король Арес это скрыл.",
    )])
}

fn opened(state: &Value, skill: &str) -> Option<String> {
    scene_record_secret(state, skill).map(|fact| fact["id"].as_str().unwrap_or_default().to_string())
}

#[test]
fn a_successful_inspection_never_opens_an_authored_truth_before_the_story_allows_it() {
    for skill in ["investigation", "perception", "history", "insight", "medicine"] {
        assert_eq!(opened(&stormberg(), skill), None, "Штормберг, {skill}");
        assert_eq!(opened(&camp(), skill), None, "лагерь, {skill}");
        assert!(scene_record_command(&camp(), skill, "check-1").is_none(), "лагерь, {skill}: записи нет");
    }
    // Разрешил сюжет (авторский диалог выдал правду) — запись открывается
    // так же, как разговор с NPC.
    let mut granted = stormberg();
    granted["dialogues"] = json!({ "astohan-oren": { "granted": [fact_id("stormberg-journal-page")] } });
    assert_eq!(opened(&granted, "investigation"), Some(fact_id("stormberg-journal-page")));
    assert_eq!(opened(&granted, "insight"), None, "признание Ареса по-прежнему заперто");
}

#[test]
fn medicine_opens_the_ferryman_but_not_gedrik() {
    let mittlayd = state_at("astohan-mittlayd", "Митлайд", vec![secret_fact(
        "astohan-mittlayd", "mittlayd-informant", "перевозчик, который доносит дракону", &["insight", "investigation", "perception", "medicine"],
        "Перевозчик Ларс каждый вечер оставляет на кромке пристани зажжённую плошку.",
    )]);
    assert_eq!(opened(&mittlayd, "medicine"), Some(fact_id("mittlayd-informant")), "ожоги Ларса читает Медицина");
    assert_eq!(opened(&camp(), "medicine"), None, "шрам Гедрика не рассказывает правду раньше сюжета");
}

/// Прежний путь поиска по теме (`secret_reveal_command`, перенесён из JS) —
/// факт для ведущего, а не правило: удачное Расследование с темой авторской
/// правды открывает её и до 3.2. Решение — за ведущим (отчёт 3.2).
#[test]
fn the_ported_topical_search_still_opens_authored_truths() {
    let check = json!({ "event_id": "check-topic", "event_type": "AbilityCheckResolved", "payload": { "success": true, "skill": "investigation" } });
    let journal = free_action_discovery_commands(&stormberg(), &json!({
        "checkEvent": check, "skill": "investigation", "actionText": "Изучаю вырванную страницу журнала похода на Вулканиса",
    }));
    assert_eq!(journal.first().map(|command| command["fact"]["supersedes_fact_id"].clone()), Some(json!(fact_id("stormberg-journal-page"))));
    let gedrik = free_action_discovery_commands(&camp(), &json!({
        "checkEvent": check, "skill": "investigation", "actionText": "Расспрашиваю, что комендант Гедрик Сол делал в походе на Вулканиса",
    }));
    assert_eq!(gedrik.first().map(|command| command["fact"]["supersedes_fact_id"].clone()), Some(json!(fact_id("camp-gedrik"))));
}
