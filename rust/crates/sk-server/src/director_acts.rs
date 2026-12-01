//! План Асстохана, 4.2 «Режиссёр действует сам» (находка П7).
//!
//! - **Стадия `director-trigger`** координатора последствий
//!   ([`crate::clocks::run_post_commit`]) — после коммита, в котором отряд
//!   пришёл в новое место (`SceneAdvanced`). У JS эта стадия была без
//!   зависимости и молчала; здесь она ставит встречу, которую назначило само
//!   место сценария (озеро — змей), тем же авторитетным путём, что и шаг
//!   Режиссёра: намерение `request_encounter` →
//!   `AutonomousOrchestrator::run_intent` → `CreateEncounter` и `StartCombat`
//!   в Rules Engine. Решает, пора ли, политика без модели
//!   (`sk_story::campaign_loop_policy::scenario_arrival_encounter_intent`,
//!   граница — `authorize_director_step`; прежняя `authorize_director_intent`
//!   не тронута). Ключ `scenario-arrival:<место>`, метка в истории Режиссёра
//!   и метка в журнале (`DirectorIntentRecorded`) не дают встрече выйти
//!   дважды ни при повторе, ни после перезапуска, ни после смены главы.
//!   Приход без стадии (перезапуск между коммитами) догоняет толчок при
//!   старте ([`nudge_on_startup`]). Журнал целиком не читается: состояние —
//!   голова хранилища, повтор — поиск по ключу, история — события одного
//!   типа. Модель не зовётся.
//! - **Просьба к Режиссёру словами в `/api/narrate`** ([`narrate_director_request`]):
//!   «давай подерёмся», «дальше», «что дальше» — словарь
//!   `sk_scenario::director_requests`. Заявка идёт тем же шагом, что и
//!   `POST /autonomy/advance`, а ответ — обычный ответ хода: строку Режиссёра
//!   и реплику игрока пишет в летопись сам маршрут. «Где тут враги?» —
//!   вопрос: ответ об опасностях места без боя ([`dangers_answer`]); драка в
//!   месте сценария без своей встречи — честный отказ ([`no_fight_here`]).
//! - **Строка Режиссёра без тупика** ([`director_line_without_stall`]): шаг,
//!   после которого запасной рассказчик сказал бы «пока ничего не меняется»,
//!   получает цель, путь дальше и подсказку, что сделать.

use std::cell::RefCell;
use std::collections::HashSet;
use std::rc::Rc;
use std::sync::Arc;

use serde_json::{json, Map, Value};
use sk_core::js;
use sk_scenario::director_requests::DirectorRequest;
use sk_story::campaign_loop_policy::{authorize_director_step, scenario_arrival_encounter_intent, SCENARIO_ARRIVAL_REASON_PREFIX};

use crate::clocks::{run_post_commit, PostCommitRequest};
use crate::core::{spawn_in_context, GameCore};
use crate::director_transition::orchestrator_failure;
use crate::error::Failure;
use crate::orchestration::{orchestration, Orchestration};
use crate::projection::{persist_authoritative_projection, PersistOptions};
use crate::routes::autonomy::{director_agent, director_narration, warn_on_deadly_encounter};
use crate::state::AppState;

thread_local! {
    /// Кампании, где стадия Режиссёра уже идёт: второй толчок её не дублирует.
    static RUNNING: RefCell<HashSet<String>> = RefCell::new(HashSet::new());
}

/// Снимает отметку «идёт» и на панике задания, и на отмене остановкой ядра.
struct Running(String);

impl Drop for Running {
    fn drop(&mut self) {
        RUNNING.with(|running| running.borrow_mut().remove(&self.0));
    }
}

fn is_type(event: &Value, event_type: &str) -> bool {
    event.get("event_type").and_then(Value::as_str) == Some(event_type)
}

fn arrived(events: &[Value]) -> bool {
    events.iter().any(|event| is_type(event, "SceneAdvanced"))
}

/// Толчок после записи проекции: если в коммите отряд пришёл в новое место,
/// фоновая задача ядра прогоняет стадию `director-trigger` по голове журнала.
/// Сам вызов ничего не пишет и не ждёт: стадия идёт после ответа на запрос,
/// а рассылка — после её собственного коммита. На горячем пути (каждый
/// коммит, включая `MoveActor`) это один проход по типам событий без
/// выделений.
pub fn nudge_after_commit(core: &Rc<GameCore>, campaign_id: &str, events: &[Value]) {
    if arrived(events) {
        spawn_director_trigger(core, campaign_id, events.to_vec());
    }
}

/// Толчок при старте: приход записан, а стадия не успела до перезапуска —
/// встреча места всё равно выходит, один раз. Калитка — чистая политика по
/// комнате, без чтения журнала.
pub fn nudge_on_startup(core: &Rc<GameCore>, campaign_id: &str) {
    let Ok(room) = crate::room::get_room(core, campaign_id) else { return };
    if room.state.as_ref().is_some_and(|state| scenario_arrival_encounter_intent(state).is_some()) {
        spawn_director_trigger(core, campaign_id, Vec::new());
    }
}

fn spawn_director_trigger(core: &Rc<GameCore>, campaign_id: &str, events: Vec<Value>) {
    let campaign = campaign_id.to_uppercase();
    if campaign.is_empty() || !RUNNING.with(|running| running.borrow_mut().insert(campaign.clone())) {
        return;
    }
    let guard = Running(campaign.clone());
    let core = core.clone();
    let _ = spawn_in_context(async move {
        let _guard = guard;
        let _span = sk_store::perf::span("director.trigger");
        // Толчок при старте без коммита: координатор стадию без событий не
        // применяет (`applies` ждёт `SceneAdvanced`), зависимость зовётся сама.
        if events.is_empty() {
            if let Err(message) = director_trigger_stage(&core, &campaign, &[]).await {
                eprintln!("[Сказание] Стадия Режиссёра {campaign} при старте: {message}");
            }
            return;
        }
        let loaded = match core.events.load(&campaign, &sk_store::LoadOptions::default()) {
            Ok(loaded) => loaded,
            Err(error) => {
                eprintln!("[Сказание] Стадия Режиссёра {campaign}: журнал не прочитан: {}", error.message);
                return;
            }
        };
        let stages: [&str; 1] = ["director-trigger"];
        run_post_commit(&core, PostCommitRequest { campaign_id: &campaign, state: &loaded.state, events: &events, commit_key: "", stages: Some(&stages), context: Map::new() }).await;
    });
}

/// Ключ встречи места: один на место и кампанию.
fn arrival_key(intent: &Value) -> Option<String> {
    let reason = js::s(intent.get("reason"));
    let location_id = reason.strip_prefix(SCENARIO_ARRIVAL_REASON_PREFIX)?;
    (!location_id.is_empty()).then(|| format!("scenario-arrival:{location_id}"))
}

fn stage_events(result: &Value) -> Vec<Value> {
    result.get("results").and_then(Value::as_array).into_iter().flatten().flat_map(|stage| stage.get("events").and_then(Value::as_array).cloned().unwrap_or_default()).collect()
}

fn short_hash(key: &str) -> String {
    sk_core::hash::sha256_hex(key.as_bytes())[..20].to_string()
}

fn policy_failure(error: sk_world_story::autonomous_campaign::DirectorIntentError) -> Failure {
    Failure::new(error.message, Some(error.code.as_str()))
}

/// Встреча этого места уже выходила в журнале — под ключом места или по
/// просьбе игрока (метка в причине). История Режиссёра в состоянии
/// очищается на смене главы (`CampaignArcCompleted`), журнал — нет; читаются
/// только события `DirectorIntentRecorded`.
fn arrival_played(core: &GameCore, campaign_id: &str, reason: &str) -> Result<bool, Failure> {
    let intents = core.events.get_events_of_types(campaign_id, &["DirectorIntentRecorded"]).map_err(Failure::from)?;
    Ok(intents.iter().any(|event| {
        let intent = event.pointer("/payload/intent");
        intent.and_then(|intent| intent.get("type")).and_then(Value::as_str) == Some("request_encounter")
            && intent.and_then(|intent| intent.get("reason")).and_then(Value::as_str) == Some(reason)
    }))
}

/// Встреча места, которую можно поставить сейчас: политика её ждёт, граница
/// шага Режиссёра её пропускает (сцена незнакомца идёт первой), в журнале её
/// ещё не было.
fn pending_arrival(core: &GameCore, campaign_id: &str, state: &Value) -> Result<Option<Value>, Failure> {
    let Some(intent) = scenario_arrival_encounter_intent(state) else { return Ok(None) };
    let authorized = authorize_director_step(state, Some(&intent), None).map_err(policy_failure)?;
    if authorized.pointer("/intent/reason") != intent.get("reason") || arrival_played(core, campaign_id, &js::s(intent.get("reason")))? {
        return Ok(None);
    }
    Ok(Some(intent))
}

/// Выбор шага Режиссёра для `POST /autonomy/advance` и просьбы словами:
/// ждущая встреча места идёт первой (без модели), иначе — `DirectorAgent`.
pub(crate) async fn choose_director_step(core: &GameCore, app: &AppState, campaign_id: &str, state: &Value, action: &str) -> Result<Value, Failure> {
    if let Some(intent) = pending_arrival(core, campaign_id, state)? {
        return Ok(json!({ "intent": intent, "trace": { "agent": "DirectorAgent", "mode": "deterministic-scenario-arrival", "reason": "scenario location encounter" } }));
    }
    director_agent(app).choose(state, action, None).await.map_err(|error| Failure::new(error.message, (!error.code.is_empty()).then_some(error.code.as_str())))
}

/// Зависимость стадии `director-trigger`: детерминированные шаги Режиссёра
/// после коммита, в котором отряд пришёл в место (`events` — события этого
/// коммита; пусто — толчок при старте). `None` — шагать некуда.
pub async fn director_trigger_stage(core: &Rc<GameCore>, campaign_id: &str, events: &[Value]) -> Result<Option<Value>, String> {
    let app = crate::clocks::app().ok_or_else(|| "игровое ядро остановлено".to_string())?;
    let set = orchestration(core, &app).map_err(|error| error.to_string())?;
    let mut results = Map::new();
    if let Some(done) = with_retries(|| scenario_arrival_encounter(core, &set, campaign_id, events)).await.map_err(|failure| failure.message)? {
        results.insert("scenario_arrival".into(), done);
    }
    // ТОЧКА РАСШИРЕНИЯ (4.3 и дальше): следующее действие мира после прихода
    // отряда — отдельной функцией со своим ключом идемпотентности здесь,
    // после встречи места, через тот же `with_retries`; её итог — новым
    // ключом в `results`.
    Ok((!results.is_empty()).then_some(Value::Object(results)))
}

/// Три попытки на `STATE_VERSION_CONFLICT`, как у часов лавки
/// (`run_merchant_economy_clock`): ход игрока между чтением и коммитом
/// стадии — повтор, а не молчание. Уже записанную часть держат ключи.
async fn with_retries<F, Fut>(mut step: F) -> Result<Option<Value>, Failure>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<Option<Value>, Failure>>,
{
    let mut attempt = 0;
    loop {
        match step().await {
            Err(failure) if failure.code.as_deref() == Some("STATE_VERSION_CONFLICT") && attempt < 2 => attempt += 1,
            result => return result,
        }
    }
}

/// Текст прихода: из `SceneAdvanced` этого коммита, иначе из карточки места.
fn arrival_text(events: &[Value], state: &Value) -> String {
    let from_event = events.iter().filter(|event| is_type(event, "SceneAdvanced")).find_map(|event| event.pointer("/payload/arrival").and_then(Value::as_str)).unwrap_or("").trim();
    if !from_event.is_empty() {
        return from_event.to_string();
    }
    sk_scenario::campaign_scenario::scenario_arrival_encounter(state).and_then(|arrival| arrival.get("arrival").and_then(Value::as_str).map(|text| text.trim().to_string())).unwrap_or_default()
}

/// Встреча места по приходу: та же политика, что у шага Режиссёра, затем
/// `run_intent` под ключом места. Строка — описание места и выход встречи
/// одним сообщением: в летописи они идут по порядку и раньше хода боя.
/// Записанное намерение без итога (сбой между коммитами) дописывается тем же
/// ключом.
async fn scenario_arrival_encounter(core: &Rc<GameCore>, set: &Orchestration, campaign_id: &str, commit_events: &[Value]) -> Result<Option<Value>, Failure> {
    let loaded = set.autonomous.load(campaign_id).map_err(orchestrator_failure)?;
    let state = &loaded.state;
    if sk_director::campaign_lifecycle::assert_campaign_playable(state).is_err() {
        return Ok(None);
    }
    let here = js::s(state.pointer("/scene/location_id"));
    let own_key = format!("{SCENARIO_ARRIVAL_REASON_PREFIX}{here}");
    let recorded = core.events.get_by_idempotency_key(campaign_id, &format!("{own_key}:intent")).map_err(Failure::from)?;
    let intent = match recorded {
        Some(commit) => {
            if core.events.get_by_idempotency_key(campaign_id, &format!("{own_key}:director-outcome")).map_err(Failure::from)?.is_some() {
                return Ok(None);
            }
            match commit.events.iter().find(|event| is_type(event, "DirectorIntentRecorded")).and_then(|event| event.pointer("/payload/intent")) {
                Some(intent) => intent.clone(),
                None => return Ok(None),
            }
        }
        None => match pending_arrival(core, campaign_id, state)? {
            Some(intent) => intent,
            None => return Ok(None),
        },
    };
    let Some(key) = arrival_key(&intent) else { return Ok(None) };
    let result = set.autonomous.run_intent(campaign_id, Some(&intent), Some(&Value::String(key.clone())), None).await.map_err(orchestrator_failure)?;
    let events = stage_events(&result);
    warn_on_deadly_encounter(core, campaign_id, &events)?;
    let authoritative = set.autonomous.load(campaign_id).map_err(orchestrator_failure)?;
    let intent_type = result.pointer("/intent/type").cloned();
    let narration = director_narration(&events, &authoritative.state, intent_type.as_ref())?;
    let narration = director_line_without_stall(&narration, &authoritative.state);
    let arrival = arrival_text(commit_events, &authoritative.state);
    let shown = !arrival.is_empty()
        && crate::room::get_room(core, campaign_id).ok().and_then(|room| room.state).is_some_and(|room| {
            room.get("messages").and_then(Value::as_array).into_iter().flatten().rev().take(6).any(|message| message.get("text").and_then(Value::as_str).is_some_and(|text| text.contains(&arrival)))
        });
    let text = if arrival.is_empty() || shown { narration } else { format!("{arrival} {narration}") };
    let message = json!({ "id": format!("director-arrival-{}", short_hash(&key)), "text": text, "speaker": "narrator", "turnConsumed": false });
    persist_authoritative_projection(core, campaign_id, &authoritative.state, &events, Some(&message), PersistOptions::default())?;
    Ok(Some(json!({ "intent": result.get("intent"), "key": key, "events": events.len() })))
}

/// Начала запасных фраз «ничего не изменилось» (`deterministicNarration`).
const STALL_OPENINGS: [&str; 6] = [
    "Пока ничего не меняется",
    "Пока нет ничего нового",
    "Здесь всё по-прежнему",
    "Решение по линии",
    "Пока нет новых сведений о задаче",
    "Как поступить с задачей",
];

/// Строка Режиссёра, которая не оставляет отряд в тупике: вместо «пока ничего
/// не меняется» — цель, куда идти дальше и что сказать, а если нет и этого —
/// причина и подсказка.
pub fn director_line_without_stall(narration: &str, state: &Value) -> String {
    let trimmed = narration.trim();
    if !trimmed.is_empty() && !STALL_OPENINGS.iter().any(|opening| trimmed.starts_with(opening)) {
        return narration.to_string();
    }
    let hint = sk_orchestrator::autonomous_orchestrator::director_step_narration(Some(&Value::from("offer_next_hook")), &[], state);
    if !hint.is_empty() {
        return format!("Здесь всё, что было на виду, уже сделано. {hint}");
    }
    "Сюжет ждёт хода отряда: здесь всё, что было на виду, уже сделано. Осмотрите место внимательнее, расспросите здешних или выберите путь на карте мира.".to_string()
}

fn place_name(state: &Value) -> String {
    ["/scene/location", "/scene/title"].iter().filter_map(|pointer| state.pointer(pointer).and_then(Value::as_str)).map(str::trim).find(|name| !name.is_empty()).unwrap_or("это место").to_string()
}

/// «Ближайшие неприятности — …» по открытым дорогам к местам сценария со
/// своей встречей; пусто, если таких соседей нет.
fn trouble_nearby_sentence(state: &Value) -> String {
    let nearby = sk_scenario::campaign_scenario::scenario_trouble_nearby(state);
    if nearby.is_empty() {
        return String::new();
    }
    let names = nearby.iter().map(|name| format!("«{name}»")).collect::<Vec<_>>().join(", ");
    format!("Ближайшие неприятности — {names}: туда ведёт дорога на карте мира.")
}

/// Просьба о драке в месте сценария без своей встречи (Штормберг, лагерь):
/// честный отказ вместо пустого боя со случайными зверями посреди города.
/// `None` — бой здесь собирать можно (место со встречей, логово, кампания без
/// сценария).
pub(crate) fn no_fight_here(state: &Value) -> Option<String> {
    if !sk_scenario::campaign_scenario::scenario_place_without_trouble(state) {
        return None;
    }
    let nearby = trouble_nearby_sentence(state);
    let onward = if nearby.is_empty() { "Неприятности ждут за пределами этого места: выберите путь на карте мира.".to_string() } else { nearby };
    Some(format!("Здесь драться не с кем: в «{}» нет врагов, а здешние — собеседники, не противники. {onward}", place_name(state)))
}

/// «Где тут враги?»: что отряд знает об опасностях места — без броска, без
/// коммита и без боя — и как начать драку, если она нужна.
pub(crate) fn dangers_answer(state: &Value) -> String {
    let place = place_name(state);
    let here = if sk_scenario::campaign_scenario::scenario_place_without_trouble(state) {
        format!("Врагов на виду нет: «{place}» — спокойное место.")
    } else {
        let objective = state.pointer("/scene/objective").and_then(Value::as_str).map(str::trim).unwrap_or("");
        if objective.is_empty() { "Врагов на виду нет, но место неспокойное: держитесь настороже.".to_string() } else { format!("Врагов на виду нет, но место неспокойное. Известно одно: {}.", objective.trim_end_matches('.')) }
    };
    let nearby = trouble_nearby_sentence(state);
    [here, nearby, "Если хотите драки — скажите «ищем бой».".to_string()].into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(" ")
}

/// Ответ хода на просьбу к Режиссёру в `/api/narrate` или `None`, если заявка
/// — не просьба к нему или сейчас её решает другой путь: бой идёт, на поле
/// стоят враги, решение отряда открыто или ждёт продолжения, кампания
/// закрыта. Шаг — тот же, что у `POST /autonomy/advance`: завершение
/// прошлой встречи, выбор Режиссёра (без модели — серверная политика),
/// `run_intent` под ключом заявки; повтор ключа возвращает прежний ход.
/// Вид просьбы `request` прочитан маршрутом (`request_reading::RouteClaims`).
#[allow(clippy::too_many_arguments)]
pub async fn narrate_director_request(core: &Rc<GameCore>, app: &Arc<AppState>, services: &Orchestration, campaign_id: &str, idempotency_key: &str, action: &str, request: DirectorRequest, room_state: &Value) -> Result<Option<Value>, Failure> {
    let key = sk_core::text::slice(idempotency_key, 0, Some(120));
    if key.is_empty() {
        return Ok(None);
    }
    let replayed = core.events.get_by_idempotency_key(campaign_id, &format!("{key}:intent")).map_err(Failure::from)?;
    let mut loaded = services.autonomous.load(campaign_id).map_err(orchestrator_failure)?;
    if let Some(commit) = replayed {
        if !commit.events.iter().any(|event| is_type(event, "DirectorIntentRecorded")) {
            return Err(Failure::new("Этот ключ идемпотентности уже использован для другого игрового действия", Some("IDEMPOTENCY_CONFLICT")));
        }
        let mut reply = director_turn_reply(String::new(), &loaded.state, Vec::new(), request);
        reply["idempotent_replay"] = Value::Bool(true);
        return Ok(Some(reply));
    }
    if !applicable(&loaded.state) || !applicable(room_state) {
        return Ok(None);
    }
    // Вопрос об опасностях и просьба о драке там, где драться не с кем, —
    // ответ без коммита: мир не меняется, встреча не собирается.
    let answer = match request {
        DirectorRequest::Dangers => Some(dangers_answer(&loaded.state)),
        DirectorRequest::Encounter => no_fight_here(&loaded.state),
        DirectorRequest::Continue => None,
    };
    if let Some(narration) = answer {
        return Ok(Some(director_turn_reply(narration, &loaded.state, Vec::new(), request)));
    }
    // Завершение прошлой встречи — та же одноразовая стадия, что и у
    // `/autonomy/advance`: сначала награда и итог, потом новый шаг.
    let stages: [&str; 1] = ["encounter-completion"];
    let completion = run_post_commit(core, PostCommitRequest { campaign_id, state: &loaded.state, events: &[], commit_key: &key, stages: Some(&stages), context: Map::new() }).await;
    let mut events: Vec<Value> = Vec::new();
    if let Some(done) = completion.results.get("encounter-completion").cloned().flatten().filter(|done| js::truthy(Some(done))) {
        events.extend(done.get("events").and_then(Value::as_array).cloned().unwrap_or_default());
        loaded = services.autonomous.load(campaign_id).map_err(orchestrator_failure)?;
    }
    let decision = choose_director_step(core, app, campaign_id, &loaded.state, action).await?;
    let key_value = Value::String(key.clone());
    let result = services.autonomous.run_intent(campaign_id, decision.get("intent"), Some(&key_value), Some(&Value::String(action.to_string()))).await.map_err(orchestrator_failure)?;
    events.extend(stage_events(&result));
    warn_on_deadly_encounter(core, campaign_id, &events)?;
    let authoritative = services.autonomous.load(campaign_id).map_err(orchestrator_failure)?;
    let intent_type = result.pointer("/intent/type").cloned();
    let narration = director_line_without_stall(&director_narration(&events, &authoritative.state, intent_type.as_ref())?, &authoritative.state);
    let mut reply = director_turn_reply(narration, &authoritative.state, events, request);
    if let Some(intent) = result.get("intent") {
        reply["intent"] = intent.clone();
    }
    if let Some(trace) = decision.get("trace") {
        reply["director_trace"] = trace.clone();
    }
    Ok(Some(reply))
}

/// Просьбу решает Режиссёр: кампания идёт, боя и врагов на поле нет, решения
/// отряда в работе нет.
fn applicable(state: &Value) -> bool {
    if sk_director::campaign_lifecycle::assert_campaign_playable(state).is_err() || js::truthy(state.pointer("/mechanics/combat/active")) {
        return false;
    }
    let enemy_standing = state.get("enemies").and_then(Value::as_array).into_iter().flatten().any(|enemy| {
        let hp = match enemy.get("hp") {
            None | Some(Value::Null) => 1.0,
            hp => js::number(hp),
        };
        !js::is_false(enemy.get("alive")) && hp > 0.0
    });
    let decision = state.pointer("/agentInteraction/status").and_then(Value::as_str);
    !enemy_standing && !matches!(decision, Some("open" | "resolved"))
}

/// Ответ хода в форме `/api/narrate`: строка Режиссёра, авторитетное состояние
/// для проекции и события хода; ход героя не тратится.
fn director_turn_reply(narration: String, state: &Value, events: Vec<Value>, request: DirectorRequest) -> Value {
    let mut reply = Map::new();
    reply.insert("narration".into(), Value::String(narration));
    reply.insert("effects".into(), crate::director_transition::empty_effects());
    reply.insert("provider".into(), json!("AgentDirector"));
    reply.insert("model".into(), json!("director-request"));
    reply.insert("director_request".into(), json!(request.as_str()));
    if let Some(version) = state.get("state_version") {
        reply.insert("state_version".into(), version.clone());
    }
    reply.insert("turn_consumed".into(), Value::Bool(false));
    reply.insert("action_kind".into(), json!("free"));
    reply.insert("mechanics".into(), Value::Array(events));
    reply.insert("authoritative_state".into(), state.clone());
    Value::Object(reply)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stall_lines_get_a_reason_and_a_hint() {
        let state = json!({ "scene": { "objective": "Обойти озеро" } });
        let line = director_line_without_stall("Пока ничего не меняется: следующий шаг за отрядом.", &state);
        assert!(line.contains("Цель: Обойти озеро."), "{line}");
        let bare = director_line_without_stall("Здесь всё по-прежнему.", &json!({}));
        assert!(bare.contains("расспросите здешних"), "{bare}");
        assert_eq!(director_line_without_stall("Навстречу выходят волки.", &state), "Навстречу выходят волки.");
    }

    #[test]
    fn arrival_key_comes_from_the_reason_mark() {
        assert_eq!(arrival_key(&json!({ "reason": "scenario-arrival:astohan-mirror-lake" })).as_deref(), Some("scenario-arrival:astohan-mirror-lake"));
        assert_eq!(arrival_key(&json!({ "reason": "Игрок явно запросил" })), None);
        assert_eq!(arrival_key(&json!({ "reason": "scenario-arrival:" })), None);
    }
}
