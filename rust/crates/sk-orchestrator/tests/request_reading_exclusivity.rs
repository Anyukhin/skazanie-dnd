//! Сторож исключительности прочтений (общий слой привязки заявки к сцене,
//! решение владельца 30 ноября): каждая фраза корпусов
//! `eval/player-phrases.json`, `eval/playtest-phrases-2026-11-27.json` и
//! `eval/playtest-phrases-2026-12-04.json` на
//! прологе «Асстоханских равнин» спрашивается всеми слоями независимо
//! (`request_reading::phrase_claims`). Проверяется:
//!
//! - совпадение двух прочтений объявлено таблицей (`yields_to` или `with`);
//! - прочтения и выбранное старшее совпадают с эталоном
//!   `tests/request_readings.golden.json`.
//!
//! Эталон пересоздаётся намеренно, когда меняется слой или таблица:
//! `SKAZANIE_UPDATE_READINGS=1 cargo test --release -p sk-orchestrator --test request_reading_exclusivity`
//! (из `rust/`), затем дифф эталона читается глазами — каждая сменившаяся
//! строка должна объясняться правкой.

use std::future::Future;
use std::path::PathBuf;
use std::sync::Arc;
use std::task::{Context as TaskContext, Poll, Wake, Waker};

use serde_json::{json, Value};
use sk_orchestrator::request_reading::{phrase_claims, ReadingInput};

struct ThreadWaker(std::thread::Thread);

impl Wake for ThreadWaker {
    fn wake(self: Arc<Self>) {
        self.0.unpark();
    }
}

fn block_on<F: Future>(future: F) -> F::Output {
    let mut future = Box::pin(future);
    let waker = Waker::from(Arc::new(ThreadWaker(std::thread::current())));
    let mut context = TaskContext::from_waker(&waker);
    loop {
        if let Poll::Ready(value) = future.as_mut().poll(&mut context) {
            return value;
        }
        std::thread::park();
    }
}

const HERO: &str = "boren";

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

fn golden_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/request_readings.golden.json")
}

/// Фразы обоих корпусов без повторов, в порядке замера `eval/phrase-outcomes.mjs`.
fn phrases() -> Vec<Value> {
    let mut seen: Vec<String> = Vec::new();
    let mut phrases = Vec::new();
    for file in ["eval/player-phrases.json", "eval/playtest-phrases-2026-11-27.json", "eval/playtest-phrases-2026-12-04.json"] {
        let content = std::fs::read_to_string(repo_root().join(file)).unwrap_or_else(|error| panic!("{file}: {error}"));
        let corpus: Value = serde_json::from_str(&content).expect("корпус фраз");
        let list = corpus.as_array().cloned().or_else(|| corpus["phrases"].as_array().cloned()).expect("фразы");
        for phrase in list {
            let text = phrase["text"].as_str().unwrap_or_default().to_string();
            if !seen.contains(&text) {
                seen.push(text);
                phrases.push(phrase);
            }
        }
    }
    phrases
}

/// Пролог Асстохана — та же кампания, что у замера фраз.
fn prologue() -> Value {
    let input = json!({
        "code": "READINGS",
        "worldTemplateId": "astohan-plains",
        "rulesetId": "dnd_5e_2014",
        "campaignMode": "adventure",
        "players": [{
            "id": HERO, "character": "Борен", "name": "Борен", "characterClass": "fighter", "level": 5, "hp": 44, "maxHp": 44, "armor": 16,
            "abilities": { "str": 16, "dex": 12, "con": 14, "int": 10, "wis": 12, "cha": 10 }, "inventory": [],
        }],
    });
    let created = block_on(sk_agents::campaign_bootstrap::CampaignBootstrapper::default().create(&input)).unwrap_or_else(|error| panic!("{error}"));
    sk_rules::normalize::normalize_campaign_state(&created).unwrap_or_else(|error| panic!("{error:?}"))
}

/// Проекция игрока с социальным слоем — как в оркестраторе.
fn visible(state: &Value) -> Value {
    let user = json!({ "id": "player-1", "role": "player" });
    let mut visible = sk_projection::viewer_projection::campaign_state_for_viewer(Some(state), Some(&user), Some(&json!(HERO))).expect("проекция").unwrap_or_else(|| json!({}));
    let ensured = sk_social::npc_social::ensure_npc_social_state(state.get("social").unwrap_or(&Value::Null), state, &json!({}));
    let options = json!({ "playerId": HERO, "isAdmin": false, "isPartyMember": true, "state": state });
    visible["social"] = sk_social::npc_social::npc_social_for_viewer(&ensured, &options);
    visible
}

/// Режим реплики, как его выводит маршрут `/api/narrate`.
fn request_kind(phrase: &Value) -> String {
    let text = phrase["text"].as_str().unwrap_or_default();
    if phrase["kind"] == "question" {
        return "question".into();
    }
    if phrase["npc"].as_str().is_some_and(|npc| !npc.is_empty()) || sk_scenario::director_requests::director_request(text).is_some() {
        return "action".into();
    }
    sk_story::intent_parser::infer_request_kind(Some(&json!(text))).to_string()
}

#[test]
fn every_phrase_reads_one_way_or_the_table_says_why() {
    let state = prologue();
    let visible_state = visible(&state);
    let mut rows = Vec::new();
    let mut undeclared = Vec::new();
    for phrase in phrases() {
        let text = phrase["text"].as_str().unwrap_or_default().to_string();
        let kind = request_kind(&phrase);
        let intent = sk_story::intent_parser::parse_intent(Some(&json!(text)), Some(&json!(HERO)), Some(&visible_state));
        let input = ReadingInput {
            message: &text,
            player_id: HERO,
            state: &state,
            original_state: &state,
            visible_state: &visible_state,
            structured: false,
            explicit_npc: phrase["npc"].as_str().is_some_and(|npc| !npc.is_empty()),
            authored_speech: false,
            authored_object: false,
            replay: false,
            recall: true,
            social_controller: true,
        };
        let claims = phrase_claims(&input, &intent, &kind);
        for (left, right) in claims.undeclared_overlaps() {
            undeclared.push(format!("«{text}»: {} и {}", left.as_str(), right.as_str()));
        }
        rows.push(json!({
            "text": text,
            "request_kind": kind,
            "intent": intent["intent"],
            "claims": claims.kinds().iter().map(|kind| kind.as_str()).collect::<Vec<_>>(),
            "reading": claims.pick().as_str(),
        }));
    }
    assert!(undeclared.is_empty(), "совпадения прочтений, которых нет в таблице:\n{}", undeclared.join("\n"));
    let actual = json!({
        "about": "Прочтения фраз корпусов eval/ на прологе Асстохана (request_reading::phrase_claims). Пересоздать: SKAZANIE_UPDATE_READINGS=1 cargo test --release -p sk-orchestrator --test request_reading_exclusivity",
        "phrases": rows.len(),
        "rows": rows,
    });
    if std::env::var("SKAZANIE_UPDATE_READINGS").is_ok_and(|value| value == "1") {
        std::fs::write(golden_path(), format!("{}\n", serde_json::to_string_pretty(&actual).expect("JSON"))).expect("запись эталона");
        return;
    }
    let golden: Value = serde_json::from_str(&std::fs::read_to_string(golden_path()).expect("эталон прочтений")).expect("JSON эталона");
    let expected = golden["rows"].as_array().cloned().unwrap_or_default();
    let got = actual["rows"].as_array().cloned().unwrap_or_default();
    let changed: Vec<String> = got
        .iter()
        .zip(expected.iter().map(Some).chain(std::iter::repeat(None)))
        .filter(|(row, before)| Some(*row) != *before)
        .map(|(row, before)| format!("было {}\nстало {row}", before.map_or("—".to_string(), Value::to_string)))
        .collect();
    assert_eq!(got.len(), expected.len(), "число фраз изменилось");
    assert!(changed.is_empty(), "прочтения разошлись с эталоном:\n{}", changed.join("\n"));
}
