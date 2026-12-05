//! Окно разговора с NPC (решение владельца 5 декабря 2026, вариант А):
//! написанное там — всегда речь этому собеседнику, а не свободное действие.
//! Вопрос «Где искать следы Саргата?» без модели раньше становился проверкой
//! Восприятия по глаголу «искать», и король не отвечал. Теперь отвечает
//! собеседник — из своего знания (`npcKnownFactIds`), со встречной зацепкой,
//! когда не знает, и уклончиво о своей тайне. Тот же текст без признака окна
//! (кнопки меню NPC, общая строка) идёт прежним маршрутом.

use std::cell::RefCell;
use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::task::{Context as TaskContext, Poll, Wake, Waker};

use serde_json::{json, Value};
use sk_agents::npc_social_controller::NpcSocialController;
use sk_dice::{DiceError, DiceService, Rng};
use sk_orchestrator::autonomous_orchestrator::OrchestratorJournal;
use sk_orchestrator::game_orchestrator::{GameOrchestrator, GameOrchestratorOptions, HandleInput, SocialResponder, TurnRules, TurnTraceStore};
use sk_projection::trace_store::FileTraceStore;
use sk_rules::constants::GAME_STATE_PROJECTOR_VERSION;
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::replay::{apply_game_event, with_retention_mode, RETENTION_REDUCER_VERSION};
use sk_rules::resolve::api::RulesEngine;
use sk_store::{EventStore, InitializeRequest, LoadOptions, Reducer, RetentionMode, StoreOptions};

const CODE: &str = "SPEECH";

struct GameReducer;

fn mode_name(mode: RetentionMode) -> &'static str {
    match mode {
        RetentionMode::Legacy => "legacy",
        RetentionMode::Current => "current",
    }
}

impl Reducer for GameReducer {
    fn reducer_version(&self) -> i64 {
        RETENTION_REDUCER_VERSION
    }

    fn snapshot_projector_version(&self) -> i64 {
        GAME_STATE_PROJECTOR_VERSION
    }

    fn normalize(&self, state: Value, mode: RetentionMode) -> Value {
        match with_retention_mode(mode_name(mode), || normalize_campaign_state(&state)) {
            Ok(Ok(normalized)) => normalized,
            _ => state,
        }
    }

    fn apply(&self, state: Value, event: &Value, mode: RetentionMode) -> Result<Value, String> {
        with_retention_mode(mode_name(mode), || apply_game_event(&state, event))?.map_err(|error| error.to_string())
    }
}

/// Кость всегда 3: любая проверка проваливается, успехов «по удаче» нет.
struct Fixed(i64);

impl Rng for Fixed {
    fn randint(&mut self, minimum: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok(self.0.clamp(minimum, maximum))
    }
}

fn npc(id: &str, name: &str, role: &str, location: &str) -> Value {
    json!({ "id": id, "name": name, "role": role, "location": location, "visibility": "party", "available": true, "public_summary": role })
}

fn secret(id: &str, topic: &str, holder: &str, summary: &str) -> Value {
    json!({ "id": id, "subject_id": format!("entity:{id}"), "predicate": "gm_secret", "object": json!({ "topic": topic, "holder": holder }).to_string(), "summary": summary, "status": "active", "visibility": "gm_only" })
}

fn campaign() -> Value {
    normalize_campaign_state(&json!({
        "sessionCode": CODE, "campaign": "Охота на Саргата", "partyMemberIds": ["hero"], "activePlayerId": "hero",
        "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0",
        "players": [{ "id": "hero", "name": "Мирель", "character": "Мирель", "characterClass": "rogue", "level": 3, "hp": 20, "maxHp": 20, "armor": 14, "speed": 30, "proficiency": 2,
            "abilities": { "str": 10, "dex": 16, "con": 12, "int": 12, "wis": 12, "cha": 14 }, "inventory": [], "x": 2, "y": 2 }],
        "enemies": [], "actors": [],
        "scene": { "turn": 3, "title": "Тронный зал Штормберга", "location": "Штормберг", "objective": "Узнать, куда улетел дракон",
            "cells": (0..64).map(|index| json!({ "x": index % 8, "y": index / 8, "type": "floor", "revealed": true })).collect::<Vec<_>>() },
        "social": {
            "npcs": [
                npc("ares", "Король Арес", "король Валедора", "Штормберг"),
                npc("oren", "Орен Фаль", "хранитель архива", "Штормберг"),
                npc("lars", "Ларс", "перевозчик", "Митглайд"),
                npc("ghost", "Призрачная служанка", "служанка замка", "Замок Забытых Скал"),
            ],
            "conversations": [], "promises": [], "relationships": [],
        },
        "worldMemory": {
            "entities": [{ "id": "entity:sargat", "name": "Саргат", "kind": "creature" }],
            "facts": [
                { "id": "fact:sargat-tracks", "subject_id": "entity:sargat", "subject": "Саргат", "predicate": "seen_at", "summary": "Следы Саргата видели у Обсидианового перевала: оплавленные скалы и обглоданные кости скота.", "status": "active", "visibility": "public" },
                secret("fact:night-boats", "ночные лодки через реку", "Ларс", "По ночам через реку уходят лодки с грузом для Пепельной сети."),
                secret("fact:ares-debt", "долг короля перед гильдией", "Король Арес", "Король Арес тайно задолжал гильдии магов за защиту столицы."),
            ],
            "summaries": [], "quests": [], "threads": [], "relationships": [], "epistemic_claims": [], "knowledge_ledger": [],
        },
        "mechanics": { "conditions": {}, "active_effects": [], "combat": { "active": false, "round": 0, "initiative": [], "active_index": 0, "action_economy": {} } },
        "engine_mode": "enforce",
    }))
    .expect("состояние")
}

static DIRS: AtomicU64 = AtomicU64::new(0);

struct Table {
    journal: Arc<EventStore>,
    game: GameOrchestrator,
}

fn table() -> Table {
    let journal = Arc::new(EventStore::in_memory(Arc::new(GameReducer), StoreOptions::default()).expect("журнал"));
    journal.initialize_campaign(InitializeRequest::new(CODE, campaign())).expect("кампания");
    let mut serial = 0u64;
    let dice = DiceService::new(
        Fixed(3),
        Box::new(move || {
            serial += 1;
            format!("roll-{serial}")
        }),
        Box::new(|| "2026-12-05T19:00:00.000Z".to_string()),
    );
    let rules = Arc::new(RefCell::new(RulesEngine { dice: Box::new(ServiceDice::new(dice)), uuid: Box::new(sk_core::hash::uuid_v4), terrain_marks: false }));
    let dir = std::env::temp_dir().join(format!("sk-npc-speech-{}-{}", std::process::id(), DIRS.fetch_add(1, Ordering::SeqCst)));
    let _ = std::fs::remove_dir_all(&dir);
    let traces = Arc::new(FileTraceStore::new(dir).expect("трассы"));
    let journal_dyn: Arc<dyn OrchestratorJournal> = journal.clone();
    let mut options = GameOrchestratorOptions::new(journal_dyn, rules as Arc<dyn TurnRules>);
    options.trace_store = Some(traces as Arc<dyn TurnTraceStore>);
    // Как на сервере без ключа модели: запасной ответ живым голосом.
    options.npc_social_controller = Some(Arc::new(NpcSocialController::new(None).with_living_voice()) as Arc<dyn SocialResponder>);
    let ids = Arc::new(AtomicU64::new(0));
    options.id_factory = Some(Arc::new(move || format!("turn-{}", ids.fetch_add(1, Ordering::SeqCst) + 1)));
    let mut game = GameOrchestrator::new(options).expect("оркестратор");
    game.campaign_recall = true;
    game.living_voice = true;
    Table { journal, game }
}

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
        std::thread::park_timeout(std::time::Duration::from_millis(5));
    }
}

fn head(table: &Table) -> (i64, Value) {
    let loaded = sk_store::executor::Journal::load(table.journal.as_ref(), CODE).expect("голова");
    (loaded.state_version, (*loaded.state).clone())
}

/// Заявка игрока; `npc` — выбранный собеседник, `dialogue` — признак окна разговора.
fn say(table: &Table, key: &str, message: &str, npc: Option<&str>, dialogue: bool) -> Result<Value, sk_orchestrator::autonomous_orchestrator::OrchestratorError> {
    let (_, state) = head(table);
    let mut fields = json!({ "state": state, "playerId": "hero", "message": message, "idempotencyKey": key, "requestKind": "action", "manualRoll": true, "user": { "role": "player" }, "allowedActorIds": ["hero"] });
    if let Some(npc) = npc {
        fields["npcId"] = json!(npc);
    }
    if dialogue {
        fields["npcDialogue"] = json!(true);
    }
    block_on(table.game.handle(HandleInput::new(fields)))
}

fn first_difference(path: &str, left: &Value, right: &Value) -> Option<String> {
    match (left, right) {
        (Value::Object(a), Value::Object(b)) => {
            let keys: std::collections::BTreeSet<&String> = a.keys().chain(b.keys()).collect();
            keys.into_iter().find_map(|key| first_difference(&format!("{path}.{key}"), a.get(key).unwrap_or(&Value::Null), b.get(key).unwrap_or(&Value::Null)))
        }
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => a.iter().zip(b).enumerate().find_map(|(index, (x, y))| first_difference(&format!("{path}[{index}]"), x, y)),
        _ if left == right => None,
        _ => Some(format!("{path}: {left} ≠ {right}")),
    }
}

fn events(response: &Value) -> Vec<Value> {
    response["mechanics"].as_array().cloned().unwrap_or_default()
}

fn kinds(response: &Value) -> Vec<String> {
    events(response).iter().map(|event| event["event_type"].as_str().unwrap_or("").to_string()).collect()
}

fn conversation(response: &Value) -> Value {
    events(response).iter().find(|event| event["event_type"] == "NpcConversationRecorded").map(|event| event["payload"]["conversation"].clone()).unwrap_or(Value::Null)
}

/// Реплика без проверки навыка: ни карточки броска, ни разрешённой проверки.
fn assert_speech_without_check(response: &Value, npc: &str) {
    assert!(response.get("check").is_none_or(Value::is_null), "окно разговора выдало проверку: {}", response["check"]);
    assert!(!kinds(response).iter().any(|kind| kind == "AbilityCheckResolved"), "в ответе проверка: {:?}", kinds(response));
    let talk = conversation(response);
    assert_eq!(talk["npc_id"], json!(npc), "ответ не того собеседника: {response}");
    assert!(!talk["npc_reply"].as_str().unwrap_or("").is_empty(), "собеседник промолчал: {response}");
}

#[test]
fn question_from_dialogue_window_is_answered_by_npc_from_his_knowledge_without_a_check() {
    let table = table();
    let answer = say(&table, "speech-tracks", "Где искать следы Саргата?", Some("ares"), true).expect("ответ короля");
    assert_speech_without_check(&answer, "ares");
    let reply = conversation(&answer)["npc_reply"].as_str().unwrap_or("").to_string();
    println!("знает: {reply}");
    assert!(reply.contains("Обсидианового перевала"), "король не назвал известное ему: {reply}");
    assert!(conversation(&answer)["disclosed_fact_ids"].as_array().is_some_and(|ids| ids.contains(&json!("fact:sargat-tracks"))), "{}", conversation(&answer));
    assert_eq!(answer["narration"].as_str().map(|text| text.contains("Обсидианового")), Some(true), "{}", answer["narration"]);
}

#[test]
fn same_words_with_npc_but_without_dialogue_flag_keep_the_old_action_route() {
    // Кнопки меню NPC («обчищаю карманы», подкуп) шлют `npc_id` без признака
    // окна: их маршрут прежний — здесь вопрос по глаголу ведёт к проверке.
    let table = table();
    let action = say(&table, "speech-old-route", "Где искать следы Саргата?", Some("ares"), false).expect("прежний маршрут");
    let checked = action.get("check").is_some_and(|check| !check.is_null()) || kinds(&action).iter().any(|kind| kind == "AbilityCheckResolved");
    assert!(checked, "без признака окна прежний маршрут проверки пропал: {action}");
    assert!(conversation(&action).is_null());
}

#[test]
fn general_line_without_npc_is_not_a_dialogue() {
    let table = table();
    // Общая строка — прежний маршрут: вопрос по глаголу «искать» — осмотр с
    // проверкой, а не разговор с королём.
    let checked = |response: &Value| response.get("check").is_some_and(|check| !check.is_null()) || kinds(response).iter().any(|kind| kind == "AbilityCheckResolved");
    let general = say(&table, "speech-general", "Где искать следы Саргата?", None, false).expect("общая строка");
    assert!(conversation(&general).is_null(), "общая строка стала разговором: {general}");
    assert!(checked(&general), "{general}");
    // Признак окна без собеседника ничего не меняет: сервер его не принимает.
    let flagged = say(&table, "speech-general-flag", "Где искать следы Саргата?", None, true).expect("общая строка с признаком");
    assert!(conversation(&flagged).is_null(), "{flagged}");
    assert!(checked(&flagged), "{flagged}");
}

#[test]
fn unknown_topic_leads_to_who_knows_and_own_secret_is_evaded() {
    let table = table();
    let unknown = say(&table, "speech-boats", "Кто переправляет лодки через реку по ночам?", Some("ares"), true).expect("не знает");
    assert_speech_without_check(&unknown, "ares");
    let reply = conversation(&unknown)["npc_reply"].as_str().unwrap_or("").to_string();
    println!("не знает: {reply}");
    assert!(reply.contains("Ларс"), "отказ без встречной зацепки: {reply}");
    assert!(!reply.contains("Пепельной сети"), "король выдал чужую тайну: {reply}");

    let own = say(&table, "speech-debt", "Расскажите про ваш долг перед гильдией магов", Some("ares"), true).expect("своя тайна");
    assert_speech_without_check(&own, "ares");
    let reply = conversation(&own)["npc_reply"].as_str().unwrap_or("").to_string();
    println!("секрет: {reply}");
    assert!(!reply.contains("задолжал"), "тайна раскрыта без проверки: {reply}");

    // Угроза в окне — тоже речь, а не нападение.
    let threat = say(&table, "speech-threat", "Я сожгу твой трон, если не скажешь правду!", Some("ares"), true).expect("угроза");
    assert!(!kinds(&threat).iter().any(|kind| kind.contains("Assault") || kind == "CombatStarted"), "{:?}", kinds(&threat));
    assert_eq!(conversation(&threat)["npc_id"], json!("ares"), "{threat}");
}

#[test]
fn repeated_question_is_not_answered_with_the_same_line() {
    let table = table();
    let first = say(&table, "speech-repeat-1", "Где искать следы Саргата?", Some("ares"), true).expect("первый");
    let second = say(&table, "speech-repeat-2", "Где искать следы Саргата?", Some("ares"), true).expect("второй");
    let one = conversation(&first)["npc_reply"].as_str().unwrap_or("").to_string();
    let two = conversation(&second)["npc_reply"].as_str().unwrap_or("").to_string();
    println!("повтор: {two}");
    assert!(!two.is_empty());
    assert_ne!(one, two, "собеседник повторил свою реплику дословно");
}

#[test]
fn same_key_replays_the_commit_and_a_different_route_under_it_conflicts() {
    let table = table();
    let first = say(&table, "speech-idem", "Где искать следы Саргата?", Some("ares"), true).expect("ход");
    let (version, _) = head(&table);
    let again = say(&table, "speech-idem", "Где искать следы Саргата?", Some("ares"), true).expect("повтор");
    assert_eq!(again["idempotent_replay"], json!(true));
    assert_eq!(again["narration"], first["narration"]);
    assert_eq!(head(&table).0, version, "повтор с тем же ключом записал второй ход");
    // Тот же ключ без признака окна — другая заявка.
    let other = say(&table, "speech-idem", "Где искать следы Саргата?", Some("ares"), false).expect_err("конфликт ключа");
    assert_eq!(other.code(), Some("IDEMPOTENCY_CONFLICT"));
    // Тот же ключ другому собеседнику — тоже конфликт.
    let elsewhere = say(&table, "speech-idem", "Где искать следы Саргата?", Some("oren"), true).expect_err("конфликт ключа");
    assert_eq!(elsewhere.code(), Some("IDEMPOTENCY_CONFLICT"));
}

#[test]
fn absent_npc_gets_no_conversation_and_nothing_is_committed() {
    let table = table();
    let (version, _) = head(&table);
    let absent = say(&table, "speech-absent", "Где искать следы Саргата?", Some("lars"), true).expect("ответ без коммита");
    assert!(conversation(&absent).is_null(), "{absent}");
    assert!(events(&absent).is_empty(), "{absent}");
    assert!(absent.get("check").is_none_or(Value::is_null));
    assert_eq!(head(&table).0, version);
}

#[test]
fn dialogue_turns_replay_to_the_same_state() {
    let table = table();
    for (index, message) in ["Где искать следы Саргата?", "Кто переправляет лодки через реку по ночам?", "Как прошло ваше утро, ваше величество?"].iter().enumerate() {
        say(&table, &format!("speech-replay-{index}"), message, Some("ares"), true).expect("ход");
    }
    let (version, state) = head(&table);
    assert!(version >= 3, "реплики не записались: версия {version}");
    // Повтор от исходного снимка кампании (v0) по всем событиям, без снимков и кэша головы.
    let replayed = table.journal.load(CODE, &LoadOptions { use_snapshots: Some(false), ..LoadOptions::default() }).expect("повтор журнала");
    assert_eq!(replayed.events_applied, table.journal.get_events(CODE, 0, None).expect("события").len(), "повтор шёл не со всех событий");
    assert_eq!(replayed.state_version, version);
    assert!(*replayed.state == state, "replay разошёлся с головой журнала: {:?}", first_difference("", &replayed.state, &state));
    let talks = state["social"]["conversations"].as_array().map_or(0, Vec::len);
    assert_eq!(talks, 3, "{}", state["social"]["conversations"]);
}
