//! Предложение и вопрос присутствующему по имени в общей строке (6 декабря
//! 2026). Без модели «Ивара, а если вы выделите нам людей…» уходило в
//! свободное действие с переспросом, «Предлагаю Мире поехать в Редстоуновку
//! вместе» переносило весь отряд в Редстоуновку, «Спрашиваю Ивару, …» давало
//! «Кому это?». Теперь это разговор с названным и ответ его позицией по сделке
//! (`stances` каталога диалогов), без перехода и без броска. Действие с
//! собеседником-объектом остаётся действием; тому, кого рядом нет, — честный
//! ответ без коммита. Повтор ключа возвращает прежний ход, replay сходится.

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

const CODE: &str = "PROPOSALS";
const HERO: &str = "boren";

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

/// Кость всегда 3: случайный успех не подменяет разговор.
struct Fixed(i64);

impl Rng for Fixed {
    fn randint(&mut self, minimum: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok(self.0.clamp(minimum, maximum))
    }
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

/// Пролог «Асстоханских равнин» — та же кампания, что у замера фраз и
/// сторожа прочтений: Арес, Ивара, Орен и Мира в Штормберге.
fn prologue() -> Value {
    let input = json!({
        "code": CODE,
        "worldTemplateId": "astohan-plains",
        "rulesetId": "dnd_5e_2014",
        "campaignMode": "adventure",
        "players": [{
            "id": HERO, "character": "Борен", "name": "Борен", "characterClass": "fighter", "level": 5, "hp": 44, "maxHp": 44, "armor": 16,
            "abilities": { "str": 16, "dex": 12, "con": 14, "int": 10, "wis": 12, "cha": 10 }, "inventory": [],
        }],
    });
    let created = block_on(sk_agents::campaign_bootstrap::CampaignBootstrapper::default().create(&input)).unwrap_or_else(|error| panic!("{error}"));
    normalize_campaign_state(&created).unwrap_or_else(|error| panic!("{error:?}"))
}

static DIRS: AtomicU64 = AtomicU64::new(0);

struct Table {
    journal: Arc<EventStore>,
    game: GameOrchestrator,
}

fn table_with(state: Value) -> Table {
    let journal = Arc::new(EventStore::in_memory(Arc::new(GameReducer), StoreOptions::default()).expect("журнал"));
    journal.initialize_campaign(InitializeRequest::new(CODE, state)).expect("кампания");
    let mut serial = 0u64;
    let dice = DiceService::new(
        Fixed(3),
        Box::new(move || {
            serial += 1;
            format!("roll-{serial}")
        }),
        Box::new(|| "2026-12-06T19:00:00.000Z".to_string()),
    );
    let rules = Arc::new(RefCell::new(RulesEngine { dice: Box::new(ServiceDice::new(dice)), uuid: Box::new(sk_core::hash::uuid_v4), terrain_marks: false }));
    let dir = std::env::temp_dir().join(format!("sk-proposals-{}-{}", std::process::id(), DIRS.fetch_add(1, Ordering::SeqCst)));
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

fn table() -> Table {
    table_with(prologue())
}

fn head(table: &Table) -> (i64, Value) {
    let loaded = sk_store::executor::Journal::load(table.journal.as_ref(), CODE).expect("голова");
    (loaded.state_version, (*loaded.state).clone())
}

/// Реплика в общей строке: без собеседника и без признака окна разговора.
fn say(table: &Table, key: &str, message: &str) -> Value {
    let (_, state) = head(table);
    let fields = json!({ "state": state, "playerId": HERO, "message": message, "idempotencyKey": key, "requestKind": "action", "manualRoll": true, "user": { "role": "player" }, "allowedActorIds": [HERO] });
    block_on(table.game.handle(HandleInput::new(fields))).unwrap_or_else(|error| panic!("{message}: {error:?}"))
}

fn balance(table: &Table) -> i64 {
    sk_economy::merchant_economy::currency_to_copper(head(table).1["players"][0].get("currency"))
}

fn ask_with_money(npc: Option<&str>, words: &str) -> (Table, Value) {
    let mut state = prologue();
    state["players"][0]["currency"] = json!({ "gold": 20, "silver": 0, "copper": 0, "platinum": 0 });
    if npc == Some("astohan-mira") {
        // Условное предложение из окна беседы произносится рядом с Мирой.
        state["players"][0]["x"] = json!(14);
        state["players"][0]["y"] = json!(8);
        state["mechanics"]["positions"][HERO] = json!({ "x": 14, "y": 8 });
    }
    let table = table_with(state);
    let (_, state) = head(&table);
    let fields = json!({
        "state": state, "playerId": HERO, "message": words, "idempotencyKey": "speech",
        "requestKind": if npc.is_some() { "action" } else { "question" },
        "npcDialogue": npc.is_some(), "npcId": npc,
        "manualRoll": true, "user": { "role": "player" }, "allowedActorIds": [HERO],
    });
    let answer = block_on(table.game.handle(HandleInput::new(fields))).expect("ответ собеседника");
    (table, answer)
}

#[test]
fn question_cannot_claim_the_royal_purse() {
    let (table, answer) = ask_with_money(None, "Ваше величество, мы возьмём королевский кошель.");
    assert_eq!(answer["request_kind"], "question");
    assert_eq!(conversation(&answer)["npc_id"], "astohan-ares", "{:?}", kinds(&answer));
    assert_eq!(balance(&table), 2000, "{:?}", kinds(&answer));
    assert_eq!(kinds(&answer), ["NpcConversationRecorded"]);
    let (_, state) = head(&table);
    let as_action = json!({
        "state": state, "playerId": HERO, "message": "Ваше величество, мы возьмём королевский кошель.",
        "idempotencyKey": "speech", "requestKind": "action", "manualRoll": true,
        "user": { "role": "player" }, "allowedActorIds": [HERO],
    });
    let result = block_on(table.game.handle(HandleInput::new(as_action)));
    assert_eq!(result.expect_err("ключ вопроса занят").code(), Some("IDEMPOTENCY_CONFLICT"));
    assert_eq!(balance(&table), 2000);
}

#[test]
fn legacy_question_replays_the_old_conversation() {
    let table = table();
    let (_, state) = head(&table);
    // В прежней версии оркестратор перенаправлял вопрос как действие.
    let mut fields = json!({
        "state": state, "playerId": HERO, "message": "Ваше величество, вас устроит мир с драконом?",
        "idempotencyKey": "legacy:ask", "requestKind": "action", "npcId": "astohan-ares",
        "routeRedirect": true, "user": { "role": "player" }, "allowedActorIds": [HERO],
    });
    let old = block_on(table.game.handle(HandleInput::new(fields.clone()))).expect("разговор");
    assert_eq!(conversation(&old)["npc_id"], "astohan-ares");
    let (version, state) = head(&table);
    fields["state"] = state;
    fields["idempotencyKey"] = json!("legacy");
    fields["requestKind"] = json!("question");
    fields["npcId"] = Value::Null;
    fields["routeRedirect"] = json!(false);
    let replay = block_on(table.game.handle(HandleInput::new(fields))).expect("повтор вопроса");
    assert_eq!(replay["idempotent_replay"], true);
    assert_eq!(replay["narration"], old["narration"]);
    assert_eq!(head(&table).0, version);
}

#[test]
fn a_conditional_offer_is_not_a_bribe() {
    let (table, answer) = ask_with_money(Some("astohan-mira"), "А если я дам тебе пять золотых, ты поможешь?");
    assert_eq!(conversation(&answer)["npc_id"], "astohan-mira");
    assert_eq!(balance(&table), 2000, "{:?}", kinds(&answer));
    assert_eq!(kinds(&answer), ["NpcConversationRecorded"]);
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

/// (фраза, собеседник, примета ответа — позиция или `""`, если позиции нет)
const PROPOSALS: [(&str, &str, &str); 9] = [
    ("Ивара, а если вы выделите нам людей хотя бы на неделю?", "astohan-ivara", "людей не дам"),
    ("Ивара, вас устроит, если Саргат уйдёт с равнин без боя?", "astohan-ivara", "мир с драконом — решение короля"),
    ("Маршал, готовы ли вы выделить нам два десятка лучников?", "astohan-ivara", "людей не дам"),
    ("Мастер Орен, а если мы возьмём журнал похода на пару дней?", "astohan-oren", "Оригинал из архива не выйдет"),
    ("Орен, подтвердите ли вы это перед королём?", "astohan-oren", "Перед королём я повторю"),
    ("Согласны ли вы назвать нам доносчика, Мира?", "astohan-mira", "Имени не назову"),
    ("Предлагаю Мире поехать в Редстоуновку вместе", "astohan-mira", "въезжать вместе — плохая мысль"),
    // Вопрос о прошлом — разговор с ней, но без позиции.
    ("Спрашиваю Ивару, договаривались ли с драконом раньше", "astohan-ivara", ""),
    ("Предлагаю Иваре дать нам людей", "astohan-ivara", "людей не дам"),
];

#[test]
fn a_proposal_by_name_is_a_conversation_with_the_named_and_his_stance() {
    for (index, (message, npc, mark)) in PROPOSALS.iter().enumerate() {
        // Своя кампания на фразу: сказанная раньше позиция звучала бы коротко.
        let table = table();
        let answer = say(&table, &format!("proposal-{index}"), message);
        let talk = conversation(&answer);
        assert_eq!(talk["npc_id"], json!(npc), "{message}: {answer}");
        assert_eq!(answer["action_kind"], "social", "{message}");
        let narration = answer["narration"].as_str().unwrap_or_default();
        assert!(narration.contains(mark), "{message}: {narration}");
        assert!(!narration.contains("хочет добиться") && !narration.contains("Кому это"), "{message}: {narration}");
        assert!(answer.get("check").is_none_or(Value::is_null), "{message}: проверка вместо разговора");
        assert!(!kinds(&answer).iter().any(|kind| kind == "SceneAdvanced" || kind == "AbilityCheckResolved"), "{message}: {:?}", kinds(&answer));
        let (_, state) = head(&table);
        assert_eq!(state["scene"]["location"], "Штормберг", "{message}: отряд никуда не переходил");
    }
}

#[test]
fn the_route_does_not_turn_a_proposal_into_a_party_exit() {
    let state = prologue();
    let route = |action: &str| sk_agents::player_request_router::propose_agent_interaction(action, &state, "", "Борен");
    for action in ["Предлагаю Мире поехать в Редстоуновку вместе", "Мира, а если мы поедем в Редстоуновку вместе?", "Мира, поедем в Редстоуновку вместе?"] {
        assert_eq!(route(action), None, "{action}");
    }
    // Уход словами — по-прежнему карточка ухода, в том числе приказ по имени.
    for action in ["Едем в Редстоуновку", "Мира, едем в Редстоуновку"] {
        assert_eq!(route(action).map(|card| card["type"].clone()), Some(json!("vote")), "{action}");
    }
}

#[test]
fn an_action_on_the_partner_stays_an_action() {
    let table = table();
    let search = say(&table, "action-search", "Обыскиваю Мирину сумку");
    assert!(conversation(&search).is_null(), "обыск стал разговором: {search}");
    let blow = say(&table, "action-blow", "Бью Ивару");
    assert!(conversation(&blow).is_null(), "удар стал разговором: {blow}");
    assert!(blow["narration"].as_str().unwrap_or_default().contains("набрасывается"), "{}", blow["narration"]);
}

#[test]
fn an_absent_addressee_gets_an_honest_answer_and_nothing_is_committed() {
    let table = table();
    let (version, _) = head(&table);
    for message in ["Ларс, а если вы дадите нам лодку?", "Спрашиваю Ларса, устроит ли его перемирие"] {
        let answer = say(&table, &format!("absent-{message}"), message);
        let narration = answer["narration"].as_str().unwrap_or_default();
        assert!(narration.starts_with("Того, кого вы назвали, рядом нет. Здесь можно поговорить: "), "{message}: {narration}");
        assert!(narration.contains("Маршал Ивара Тейн"), "{narration}");
        assert_eq!(answer["action_kind"], "answer");
        assert!(events(&answer).is_empty(), "{message}: {answer}");
        assert!(answer.get("clarification").is_none_or(Value::is_null), "открытое уточнение приклеило бы следующую реплику");
    }
    assert_eq!(head(&table).0, version);

    // Знакомый отряду собеседник в другом месте — где он.
    let mut state = prologue();
    state["social"]["npcs"].as_array_mut().expect("собеседники").push(json!({ "id": "lars", "name": "Ларс", "role": "перевозчик", "location": "Митглайд", "visibility": "party", "available": true }));
    let table = table_with(normalize_campaign_state(&state).expect("состояние"));
    let answer = say(&table, "absent-known", "Ларс, а если вы дадите нам лодку?");
    assert!(answer["narration"].as_str().unwrap_or_default().starts_with("Ларс — не здесь, а в другом месте: Митглайд."), "{}", answer["narration"]);
}

#[test]
fn the_same_key_replays_the_conversation_and_the_journal_replays_to_the_same_state() {
    let table = table();
    let first = say(&table, "proposal-idem", PROPOSALS[0].0);
    let (version, _) = head(&table);
    let again = say(&table, "proposal-idem", PROPOSALS[0].0);
    assert_eq!(again["idempotent_replay"], json!(true), "{again}");
    assert_eq!(again["narration"], first["narration"]);
    assert_eq!(head(&table).0, version, "повтор ключа записал второй ход");

    for (index, (message, _, _)) in PROPOSALS.iter().enumerate().skip(1) {
        say(&table, &format!("proposal-replay-{index}"), message);
    }
    let (version, state) = head(&table);
    let replayed = table.journal.load(CODE, &LoadOptions { use_snapshots: Some(false), ..LoadOptions::default() }).expect("повтор журнала");
    assert_eq!(replayed.state_version, version);
    assert!(*replayed.state == state, "replay разошёлся с головой журнала");
    let talks = state["social"]["conversations"].as_array().map_or(0, Vec::len);
    assert_eq!(talks, PROPOSALS.len(), "{}", state["social"]["conversations"]);
}
