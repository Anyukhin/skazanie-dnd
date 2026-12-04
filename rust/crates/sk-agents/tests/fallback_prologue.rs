//! Запасной пролог «Своего мира» без модели: детерминирован по сиду кампании,
//! разный у разных кампаний и держится слов владельца. Угроза из вводных —
//! только молва, без вводных угроз нет.

use std::collections::BTreeSet;
use std::future::Future;
use std::sync::Arc;
use std::task::{Context, Poll, Wake, Waker};

use serde_json::{json, Value};
use sk_agents::campaign_bootstrap::CampaignBootstrapper;
use sk_core::js;

struct ThreadWaker(std::thread::Thread);

impl Wake for ThreadWaker {
    fn wake(self: Arc<Self>) {
        self.0.unpark();
    }
}

fn block_on<F: Future>(future: F) -> F::Output {
    let mut future = Box::pin(future);
    let waker = Waker::from(Arc::new(ThreadWaker(std::thread::current())));
    let mut context = Context::from_waker(&waker);
    loop {
        if let Poll::Ready(value) = future.as_mut().poll(&mut context) {
            return value;
        }
        std::thread::park();
    }
}

fn hero() -> Value {
    json!({
        "id": "nova", "name": "Анна", "character": "Нова Рей", "role": "Пилот · ур. 1", "species": "Человек",
        "background": "Бывший навигатор", "backstory": "Ищет пропавший корабль брата.",
        "speed": 30, "maxHp": 12, "armor": 13, "online": true,
    })
}

/// Кампания без модели и без костей вдохновения: различие даёт только сид.
fn create(code: &str, world: Value) -> Value {
    block_on(CampaignBootstrapper::default().create(&json!({ "code": code, "world": world, "players": [hero()] }))).unwrap_or_else(|error| panic!("{error}"))
}

/// Что видит игрок в прологе: текст, сцена и первый житель.
fn prologue(state: &Value) -> Value {
    let npc = state["social"]["npcs"].as_array().and_then(|npcs| npcs.first()).cloned().unwrap_or(Value::Null);
    json!({
        "narration": state["messages"][0]["text"],
        "title": state["scene"]["title"],
        "objective": state["scene"]["objective"],
        "mood": state["scene"]["mood"],
        "npc": { "name": npc["name"], "role": npc["role"], "summary": npc["public_summary"], "voice": npc["voice"], "goals": npc["goals"] },
    })
}

fn narration(state: &Value) -> String {
    js::s(state["messages"][0].get("text"))
}

/// Слова угрозы, которых в прологе без вводных быть не должно.
const THREAT_WORDS: [&str; 10] = ["угроз", "враг", "напад", "напал", "разбойн", "чудовищ", "засад", "нежит", "убийц", "молва"];

#[test]
fn same_campaign_gets_the_same_prologue() {
    let world = json!({ "preset": "Классическое фэнтези", "premise": "Острова, где ветер приносит голоса умерших." });
    let first = create("SEED-SAME", world.clone());
    let second = create("SEED-SAME", world);
    assert_eq!(first["campaignConcept"]["generatedBy"], "local-storyteller");
    assert_eq!(prologue(&first), prologue(&second));
}

#[test]
fn different_campaigns_get_different_prologues() {
    // Одинаковые вводные, как у двух подряд кампаний из плейтеста: различает только код.
    let codes: Vec<String> = (1..=12).map(|index| format!("WORLD-{index:02}")).collect();
    let states: Vec<Value> = codes.iter().map(|code| create(code, json!({ "preset": "Классическое фэнтези" }))).collect();
    let narrations: BTreeSet<String> = states.iter().map(narration).collect();
    let npcs: BTreeSet<String> = states.iter().map(|state| js::s(state["social"]["npcs"][0].get("name"))).collect();
    let titles: BTreeSet<String> = states.iter().map(|state| js::s(state["scene"].get("title"))).collect();
    let objectives: BTreeSet<String> = states.iter().map(|state| js::s(state["scene"].get("objective"))).collect();
    assert_eq!(narrations.len(), codes.len(), "у каждой кампании свой пролог");
    assert!(npcs.len() >= 4, "житель первой сцены не один и тот же: {npcs:?}");
    assert!(titles.len() >= 4, "{titles:?}");
    assert!(objectives.len() >= 3, "{objectives:?}");
}

#[test]
fn npc_follows_the_theme_of_the_world() {
    let station = create("THEME-STATION", json!({ "preset": "Далёкое будущее", "premise": "Орбитальные станции живут торговлей." }));
    let role = js::s(station["social"]["npcs"][0].get("role"));
    let station_roles = ["диспетчер станции", "техник-ремонтник", "станционный врач", "пилот-перевозчик"];
    assert!(station_roles.contains(&role.as_str()), "житель станции, а не проводница: {role}");
}

#[test]
fn prologue_rests_on_the_owner_words() {
    let world = json!({
        "era": "позднее средневековье",
        "genre": "политическая интрига",
        "tone": "тихая меланхолия",
        "premise": "Торговые гильдии делят остров после смерти старого князя.",
        "startingLocation": "Деревня Заречье",
        "openingSituation": "На рассвете в деревню вернулся паромщик, пропавший год назад.",
    });
    let state = create("OWNER-WORDS", world);
    let text = narration(&state);
    for words in ["Деревня Заречье", "Тихая меланхолия", "Торговые гильдии делят остров после смерти старого князя.", "На рассвете в деревню вернулся паромщик, пропавший год назад."] {
        assert!(text.contains(words), "пролог без «{words}»:\n{text}");
    }
    assert_eq!(state["scene"]["location"], "Деревня Заречье");
    assert_eq!(state["scene"]["mood"], "тихая меланхолия");
    let summary = js::s(state["campaignConcept"].get("worldSummary"));
    assert!(summary.contains("позднее средневековье") && summary.contains("политическая интрига"), "{summary}");
    // Житель пролога назван в тексте — игрок видит, к кому обратиться.
    let npc = js::s(state["social"]["npcs"][0].get("name"));
    assert!(text.contains(&npc), "{npc} не назван:\n{text}");
}

#[test]
fn threat_from_the_owner_is_rumour_and_none_is_invented() {
    for index in 1..=8 {
        let code = format!("RUMOUR-{index}");
        let state = create(&code, json!({ "preset": "Классическое фэнтези", "openingSituation": "Разбойники перехватили обоз с княжеской печатью." }));
        let text = narration(&state);
        let sentence = text.split(". ").find(|sentence| sentence.contains("Разбойники перехватили")).unwrap_or_else(|| panic!("{code}: угроза не названа:\n{text}"));
        assert!(sentence.contains("молва") && sentence.contains("не видели"), "{code}: {sentence}");
        assert_eq!(state["enemies"], json!([]), "{code}");
    }
    // Угроза в основе мира — тоже слух, а не факт.
    let state = create("RUMOUR-PREMISE", json!({ "premise": "Нежить по ночам бродит у старых курганов.", "openingSituation": "Отряд ждёт парома у реки." }));
    let text = narration(&state);
    assert!(text.contains("ходят слухи: „Нежить по ночам бродит у старых курганов“"), "{text}");
    for index in 1..=12 {
        let code = format!("CALM-{index}");
        for world in [json!({}), json!({ "preset": "Классическое фэнтези" }), json!({ "preset": "Постапокалипсис" }), json!({ "preset": "Современная мистика" })] {
            let state = create(&code, world.clone());
            let prologue = js::stringify(&prologue(&state)).to_lowercase();
            for word in THREAT_WORDS {
                assert!(!prologue.contains(word), "{code} {world}: «{word}» без вводных:\n{prologue}");
            }
            assert_eq!(state["enemies"], json!([]));
        }
    }
}
