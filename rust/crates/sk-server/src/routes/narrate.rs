//! С18.5: `POST /api/narrate` — `server/index.mjs:6144–6477` (с помощниками
//! 2326–2359 `explicitNarrationNpcId` и 3595–3608 `finishFailedRollReservation`).
//!
//! Маршрут сравнивает **сырой** `req.url`: `/api/narrate?x` — 404.
//!
//! Устройство:
//!
//! - проверки до хода (тело, вид реплики, `LEGACY_PAYLOAD_RETIRED`,
//!   `UNVERIFIED_ROLL`, доступ, сверка проекции, герой, собеседник, чей ход,
//!   конец мира, лимит 40) — в HTTP-слое; аккаунты через [`blocking`],
//!   журнал и проекция — заданиями ядра;
//! - сам ход — **одно задание ядра**: резерв броска, решения Режиссёра,
//!   соло-выход, `gameOrchestrator.handle`, проекция голосования, летопись,
//!   финал живого рассказа и ответ зрителю. Ожидание модели — `await` внутри
//!   задания: ядро в это время исполняет другие задания (голоса, кубик,
//!   `typing`), замков через ожидание нет;
//! - живой рассказ — поток ядра [`crate::streams::narration`]: начало и
//!   снимки идут из колбэков оркестратора, канонический финал — после
//!   записи летописи, обрыв — на любом отказе после начала;
//! - приватный ответ (служебная команда `/…`, вопрос, Хранитель знаний,
//!   ответ одному игроку) в общий поток не идёт и пишется в летопись с
//!   `knowledge_gate` только для спрашивающего;
//! - `room_version` ответа перечитывается после хода (6432–6433): рассказ
//!   может пережить чужую запись комнаты.
//!
//! Отказы `catch` (6464–6475): `STATE_VERSION_CONFLICT`, `IDEMPOTENCY_CONFLICT`,
//! `PARTY_DECISION_ALREADY_CONSUMED` — 409; `ROLL_ALREADY_USED`,
//! `ROLL_FORBIDDEN` — 400; `LLM_*` — 502; прочее — 400.

use std::rc::Rc;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use axum::http::StatusCode;
use serde_json::{json, Map, Value};
use sk_agents::free_action_adjudication::assert_free_action_confirmation;
use sk_agents::player_request_router::{propose_agent_interaction, propose_routed_travel, resolve_party_decision};
use sk_character::quest_decisions::{propose_quest_abandonment, QuestDecisionRequest};
use sk_core::{js, text};
use sk_director::director_scene_transition::{director_transition_fingerprint, resolved_party_decision_reference};
use sk_orchestrator::game_orchestrator::{authored_dialogue_request_fingerprint, authored_narration_replay_matches, HandleInput, NarrationProgress, NarrationStart};
use sk_social::npc_social::{ensure_npc_social_state, npc_profile_at_world_time, npc_social_for_viewer};
use sk_story::intent_parser::{infer_request_kind, normalize_request_kind, REQUEST_KINDS};

use crate::access::{access_denied_before_reconcile, campaign_membership, can_access_room, can_use_hero, require_user};
use crate::core::{blocking, GameCore};
use crate::director_transition::{
    empty_effects, execute_director_scene_transition, execute_party_decision_tool, execute_solo_party_exit, orchestrator_failure, policy_error, replay_director_scene_transition, SoloExitInput, TransitionInput,
};
use crate::dispatch::{Matcher, Route, RouteCtx, RouteFuture};
use crate::error::{ApiError, Failure};
use crate::http::json;
use crate::idempotency::narrate_key_or_uuid;
use crate::journal::{append_room_journal, narration_message_id, player_message_id};
use crate::projection::{persist_authoritative_projection, persist_interaction_projection, reconcile_campaign_projection, PersistOptions};
use crate::room::{get_room, Room};
use crate::routes::campaigns::Caught;
use crate::state::AppState;
use crate::streams::NarrationHub;

pub fn routes() -> Vec<Route> {
    // `req.url === '/api/narrate' && req.method === 'POST'` (6144).
    vec![Route::post(6340, Matcher::raw("/api/narrate"), narrate)]
}

/// Коды 409 (6473).
const CONFLICTS: [&str; 3] = ["STATE_VERSION_CONFLICT", "IDEMPOTENCY_CONFLICT", "PARTY_DECISION_ALREADY_CONSUMED"];
const NO_ACCESS: &str = "Нет доступа к этой кампании";
/// `mode` всегда `enforce` (6198).
const MODE: &str = "enforce";

/// `catch` маршрута: статус по коду, `{ error: error.message, code }`.
fn thrown(failure: Failure) -> ApiError {
    let code = failure.code.as_deref().unwrap_or("");
    let status = if CONFLICTS.contains(&code) {
        StatusCode::CONFLICT
    } else if code == "ROLL_ALREADY_USED" || code == "ROLL_FORBIDDEN" {
        StatusCode::BAD_REQUEST
    } else if code.starts_with("LLM_") {
        StatusCode::BAD_GATEWAY
    } else {
        StatusCode::BAD_REQUEST
    };
    failure.respond(status)
}

fn reply(caught: Caught) -> ApiError {
    match caught {
        Caught::Reply(error) => error,
        Caught::Thrown(failure) => thrown(failure),
    }
}

fn get<'a>(value: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    value.and_then(|value| value.get(key))
}

fn at<'a>(value: Option<&'a Value>, keys: &[&str]) -> Option<&'a Value> {
    keys.iter().fold(value, |current, key| get(current, key))
}

/// `String(value || '')`.
fn or_empty(value: Option<&Value>) -> String {
    if js::truthy(value) {
        js::s(value)
    } else {
        String::new()
    }
}

/// `a ?? b`.
fn nullish<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> Option<&'a Value> {
    a.filter(|value| !value.is_null()).or(b)
}

/// `a === b` для значений JSON (объекты и массивы — разные ссылки).
fn strict_eq(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(Value::Null), Some(Value::Null)) => true,
        (Some(Value::Bool(x)), Some(Value::Bool(y))) => x == y,
        (Some(Value::Number(x)), Some(Value::Number(y))) => x.as_f64() == y.as_f64(),
        (Some(Value::String(x)), Some(Value::String(y))) => x == y,
        _ => false,
    }
}

/// `TypeError` JS при чтении поля у `null`.
fn null_read(field: &str) -> Failure {
    Failure::new(format!("Cannot read properties of null (reading '{field}')"), None)
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// `/^\s*\[РЕШЕНИЕ ГРУППЫ\]/iu` по NFKC (`isPartyDecisionAction`, 3025–3027).
fn is_party_decision_action(action: &str) -> bool {
    text::lower(text::trim_start(&text::nfkc(action))).starts_with("[решение группы]")
}

/// `array[index]` JS: индекс — целое число или его каноническая строка.
fn index_of<'a>(list: Option<&'a Value>, index: Option<&Value>) -> Option<&'a Value> {
    let key = match index {
        Some(Value::Number(number)) => js::js_number_string(number),
        Some(Value::String(text)) => text.clone(),
        Some(other) => js::s(Some(other)),
        None => "undefined".to_string(),
    };
    match list? {
        Value::Array(items) => key.parse::<usize>().ok().filter(|position| position.to_string() == key).and_then(|position| items.get(position)),
        Value::Object(map) => map.get(&key),
        _ => None,
    }
}

// --- explicitNarrationNpcId (2327–2360) ---------------------------------------

/// Собеседник, которого игрок выбрал явно: строка безопасных символов, виден
/// игроку, доступен, не в бою и в той же локации; пусто — не выбран.
fn explicit_narration_npc_id(state: &Value, user: &Value, player_id: &str, raw: Option<&Value>) -> Result<String, Failure> {
    let raw = match raw {
        None | Some(Value::Null) => return Ok(String::new()),
        Some(Value::String(text)) if text.is_empty() => return Ok(String::new()),
        Some(Value::String(text)) => text,
        Some(_) => return Err(policy_error("npc_id должен быть строковым идентификатором", "NPC_ID_INVALID")),
    };
    let npc_id = text::trim(raw).to_string();
    let safe = npc_id.chars().all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | ':' | '-'));
    if npc_id.is_empty() || npc_id.encode_utf16().count() > 120 || !safe {
        return Err(policy_error("npc_id должен содержать от 1 до 120 безопасных символов", "NPC_ID_INVALID"));
    }
    let social = ensure_npc_social_state(state.get("social").unwrap_or(&Value::Null), state, &json!({}));
    let viewer = json!({ "playerId": player_id, "isAdmin": user.get("role").and_then(Value::as_str) == Some("admin"), "isPartyMember": true, "state": state });
    let visible = npc_social_for_viewer(&social, &viewer);
    let listed = |social: &Value| social.get("npcs").and_then(Value::as_array).cloned().unwrap_or_default();
    if sk_projection::viewer_projection::street_resident_unavailable(state, &npc_id)
        || !listed(&visible).iter().any(|npc| js::string(npc.get("id")) == npc_id) {
        return Err(policy_error("Выбранный собеседник не виден этому игроку", "NPC_NOT_VISIBLE"));
    }
    let profile = listed(&social).into_iter().find(|npc| js::string(npc.get("id")) == npc_id).map(|persisted| npc_profile_at_world_time(&persisted, state));
    let Some(profile) = profile.filter(|profile| js::truthy(Some(profile)) && profile.get("available") != Some(&Value::Bool(false))) else {
        return Err(policy_error("Выбранный собеседник сейчас недоступен", "NPC_UNAVAILABLE"));
    };
    if js::truthy(at(Some(state), &["mechanics", "combat", "active"])) {
        return Err(policy_error("Развёрнутый разговор недоступен во время боя", "NPC_SOCIAL_BLOCKED_IN_COMBAT"));
    }
    let scene_location = text::lower(text::trim(&js::s(at(Some(state), &["scene", "location"]))));
    let npc_location = text::lower(text::trim(&js::s(profile.get("location"))));
    if !scene_location.is_empty() && !npc_location.is_empty() && scene_location != npc_location {
        return Err(policy_error("Выбранный собеседник находится в другой локации", "NPC_WRONG_LOCATION"));
    }
    Ok(npc_id)
}

// --- HTTP-слой ------------------------------------------------------------------

fn narrate(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        let user = require_user(ctx).await?;
        narrate_body(ctx, user).await.map_err(reply)
    })
}

/// Ход после проверок HTTP-слоя: всё, что JS делает после `exceedsRate`.
struct Turn {
    app: Arc<AppState>,
    user: Value,
    body: Value,
    action: String,
    request_kind: &'static str,
    conversation_only: bool,
    campaign_id: String,
    room: Room,
    state: Value,
    player_id: String,
    explicit_npc_id: String,
    /// Реплика из окна разговора с `explicit_npc_id` — всегда речь ему.
    npc_dialogue: bool,
    authored_dialogue_replay: bool,
    idempotency_key: String,
}

/// Поле `npc_dialogue` (или `npcDialogue`): только логическое значение.
fn npc_dialogue_flag(body: &Value) -> Result<bool, ApiError> {
    let mut flag = false;
    for key in ["npc_dialogue", "npcDialogue"] {
        match body.get(key) {
            None | Some(Value::Null) => {}
            Some(Value::Bool(value)) => flag |= *value,
            Some(_) => return Err(ApiError::coded(StatusCode::BAD_REQUEST, "npc_dialogue должен быть логическим значением", "NPC_DIALOGUE_INVALID")),
        }
    }
    Ok(flag)
}

async fn narrate_body(ctx: &mut RouteCtx, user: Value) -> Result<axum::response::Response, Caught> {
    let body = ctx.json_body().await?;
    let action = text::head(text::trim(&or_empty(body.get("action"))), 2_000);
    let raw_kind = body.get("request_kind").filter(|kind| !kind.is_null());
    if let Some(kind) = raw_kind {
        if !kind.as_str().is_some_and(|kind| REQUEST_KINDS.contains(&kind)) {
            return Err(ApiError::coded(StatusCode::BAD_REQUEST, "Неизвестный тип реплики", "REQUEST_KIND_INVALID").into());
        }
    }
    let request_kind = match raw_kind {
        None if body.get("npc_id").is_some_and(|id| !id.is_null() && id.as_str() != Some("")) => "action",
        // «Что дальше?», «где тут враги?» без выбранного режима — заявка к
        // Режиссёру: шаг истории или ответ об опасностях места (план
        // Асстохана, 4.2). Явно выбранный «Вопрос» остаётся вопросом.
        None if sk_scenario::director_requests::director_request(&action).is_some() => "action",
        None => infer_request_kind(Some(&Value::String(action.clone()))),
        Some(kind) => normalize_request_kind(Some(kind)),
    };
    let conversation_only = request_kind != "action";
    let truthy = |key: &str| js::truthy(body.get(key));
    if conversation_only && (truthy("roll") || truthy("confirmed_proposal_id") || truthy("supersedes_check_id") || truthy("supersedes_proposal_id")) {
        return Err(ApiError::coded(StatusCode::BAD_REQUEST, "Вопрос и обсуждение не могут подтверждать или изменять игровые действия", "NON_ACTION_EXECUTION_FORBIDDEN").into());
    }
    let npc_dialogue = npc_dialogue_flag(&body)?;
    if npc_dialogue {
        if conversation_only {
            return Err(ApiError::coded(StatusCode::BAD_REQUEST, "Реплика собеседнику идёт заявкой, а не вопросом ведущему или обсуждением", "NPC_DIALOGUE_KIND_INVALID").into());
        }
        let named = body.get("npc_id").and_then(Value::as_str).is_some_and(|id| !text::trim(id).is_empty());
        if !named {
            return Err(ApiError::coded(StatusCode::BAD_REQUEST, "Реплика из окна разговора обращена к выбранному собеседнику: нужен npc_id", "NPC_DIALOGUE_TARGET_REQUIRED").into());
        }
        if truthy("roll") || truthy("confirmed_proposal_id") || truthy("supersedes_check_id") || truthy("supersedes_proposal_id") || truthy("clarification_id") {
            return Err(ApiError::coded(StatusCode::BAD_REQUEST, "Реплика собеседнику не подтверждает и не меняет игровые действия", "NPC_DIALOGUE_EXECUTION_FORBIDDEN").into());
        }
    }
    if ["state", "player", "engine_mode", "engineMode", "mode"].iter().any(|key| body.get(*key).is_some()) {
        return Err(ApiError::coded(StatusCode::BAD_REQUEST, "Legacy payload удалён: состояние, игрок и режим определяются сервером", "LEGACY_PAYLOAD_RETIRED").into());
    }
    if truthy("roll") && !body.get("roll").and_then(Value::as_object).is_some_and(|roll| roll.keys().all(|key| key == "roll_id")) {
        return Err(ApiError::coded(StatusCode::BAD_REQUEST, "Разрешена только ссылка на серверный roll_id", "UNVERIFIED_ROLL").into());
    }
    let campaign_id = if truthy("campaignId") { js::s(body.get("campaignId")) } else { or_empty(body.get("campaign_id")) };
    let state = ctx.state.clone();
    // `accessDeniedBeforeReconcile` читает комнату, только если пользователь
    // не администратор и не участник по профилю.
    let prefetched = if user.get("role").and_then(Value::as_str) == Some("admin") || campaign_membership(&user, &campaign_id).is_some() {
        None
    } else {
        let code = campaign_id.clone();
        Some(state.core.call(move |core| Box::pin(async move { get_room(&core, &code) })).await?)
    };
    let accounts = state.accounts.clone();
    let (checked_user, checked_code) = (user.clone(), campaign_id.clone());
    let denied = blocking(move || {
        let fallback = Room::empty(&checked_code);
        access_denied_before_reconcile(&accounts, Some(&checked_user), &checked_code, move |_| prefetched.unwrap_or(Ok(fallback)))
    })
    .await?;
    if denied {
        return Err(ApiError::new(StatusCode::FORBIDDEN, NO_ACCESS).into());
    }
    let reconciled = {
        let code = campaign_id.clone();
        state.core.call(move |core| Box::pin(async move { reconcile_campaign_projection(&core, &code) })).await??
    };
    let room = reconciled.ok_or_else(|| null_read("state"))?;
    let Some(trusted) = room.state.clone() else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Кампания не найдена").into());
    };
    let user = super::table::actor_user(user, Some(&trusted));
    let accounts = state.accounts.clone();
    let (checked_user, checked_room) = (user.clone(), room.clone());
    if !blocking(move || can_access_room(&accounts, Some(&checked_user), &checked_room)).await?? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, NO_ACCESS).into());
    }
    if super::table::waiting(&trusted) {
        return Err(ApiError::coded(StatusCode::FORBIDDEN, super::table::WAIT, "TABLE_WAITING").into());
    }
    let requested_player = js::s(body.get("actor_id"));
    let player_id = if requested_player.is_empty() { or_empty(trusted.get("activePlayerId")) } else { requested_player };
    let accounts = state.accounts.clone();
    let (checked_user, hero, code) = (user.clone(), Value::String(player_id.clone()), campaign_id.clone());
    if !blocking(move || can_use_hero(&accounts, &checked_user, Some(&hero), &code)).await?? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Этот герой не принадлежит вашему аккаунту").into());
    }
    let idempotency_key = narrate_key_or_uuid(&body, &ctx.headers);
    let (explicit_npc_id, authored_dialogue_replay) = if conversation_only {
        (String::new(), false)
    } else {
        let availability = sk_director::campaign_lifecycle::assert_campaign_playable(&trusted)
            .map_err(|error| Failure::new(error.message, error.code.as_deref()))
            .and_then(|_| explicit_narration_npc_id(&trusted, &user, &player_id, body.get("npc_id")));
        let combat = at(Some(&trusted), &["mechanics", "combat"]);
        let combat_actor_id = js::s(get(index_of(get(combat, "initiative"), Some(nullish(get(combat, "active_index"), None).unwrap_or(&json!(0)))), "actor_id"));
        let death = at(Some(&trusted), &["mechanics", "death"]);
        let blocked = if js::truthy(get(combat, "active")) && !combat_actor_id.is_empty()
            && !sk_rules::combat::turn::is_own_combat_turn(&trusted, Some(&json!(player_id)))
        {
            Some(ApiError::coded(StatusCode::CONFLICT, format!("Сейчас ходит другой участник: {combat_actor_id}"), "NOT_ACTIVE_ACTOR"))
        } else if get(death, "campaign_status").and_then(Value::as_str) == Some("party_defeated") {
            Some(ApiError::coded(StatusCode::CONFLICT, "Все герои погибли. Эта история завершена, продолжать игру в этом мире нельзя", "WORLD_ENDED"))
        } else if at(death, &["heroes", &player_id, "status"]).and_then(Value::as_str) == Some("dead") {
            Some(ApiError::coded(StatusCode::CONFLICT, "Сначала воскресите погибшего героя или замените его новым", "HERO_DEAD_UNRESOLVED"))
        } else {
            None
        };
        let requested_npc = body.get("npc_id").and_then(Value::as_str).map(text::trim).unwrap_or("");
        let valid_npc = body.get("npc_id").is_none_or(|id| id.is_null() || id.as_str() == Some(""))
            || (!requested_npc.is_empty() && requested_npc.len() <= 120 && requested_npc.bytes().all(|ch| ch.is_ascii_alphanumeric() || b"._:-".contains(&ch)));
        let authorized_replay = if valid_npc && (availability.is_err() || blocked.is_some()) {
            let (code, key) = (campaign_id.clone(), idempotency_key.clone());
            let duplicate = state.core.call(move |core| Box::pin(async move {
                core.events.get_by_idempotency_key(&code, &key)
            })).await?.map_err(Failure::from)?;
            duplicate.is_some_and(|commit| authored_narration_replay_matches(&commit.events, &campaign_id, &player_id, &action, requested_npc, &body))
        } else {
            false
        };
        if authorized_replay {
            (requested_npc.to_string(), true)
        } else {
            let npc_id = availability?;
            if let Some(error) = blocked {
                return Err(error.into());
            }
            (npc_id, false)
        }
    };
    if state.limits.exceeds_rate(&format!("narrate:{}", js::string(user.get("id"))), 40, None) {
        return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Слишком много ходов за короткое время").into());
    }
    let turn = Turn { app: state.clone(), user, body, action, request_kind, conversation_only, campaign_id, room, state: trusted, player_id, explicit_npc_id, npc_dialogue, authored_dialogue_replay, idempotency_key };
    let run_span = sk_store::perf::span("narrate.run_turn");
    let answered = state.core.call(move |core| Box::pin(async move { run_turn(core, turn).await })).await?;
    drop(run_span);
    Ok(json(StatusCode::OK, &answered?))
}

// --- ход в ядре -------------------------------------------------------------------

/// `narrationTransport` (6200–6206).
#[derive(Default)]
struct Transport {
    started: bool,
    finished: bool,
    last_progress: String,
}

/// Ход целиком с `catch`: на отказе — обрыв начатого рассказа и снятие
/// резерва броска (`finishFailedRollReservation`), затем статус по коду.
async fn run_turn(core: Rc<GameCore>, turn: Turn) -> Result<Value, ApiError> {
    let hub = crate::streams::narration(&core);
    let message_id = narration_message_id(&turn.idempotency_key);
    let transport = Arc::new(Mutex::new(Transport::default()));
    let mut reservation: Option<Value> = None;
    let outcome = turn_body(&core, &turn, &hub, &message_id, &transport, &mut reservation).await;
    let caught = match outcome {
        Ok(answer) => return Ok(answer),
        Err(caught) => caught,
    };
    let (started, finished) = {
        let transport = lock(&transport);
        (transport.started, transport.finished)
    };
    if started && !finished {
        // Ошибка SSE не подменяет исход авторитетного запроса.
        let _ = hub.abort(&turn.campaign_id, &message_id);
    }
    let code = match &caught {
        Caught::Thrown(failure) => failure.code.clone(),
        Caught::Reply(error) => error.body.get("code").and_then(Value::as_str).map(str::to_string),
    };
    finish_failed_roll_reservation(&core, reservation.as_ref(), &turn, code.as_deref());
    Err(reply(caught))
}

/// `finishFailedRollReservation(reservation, error)` (3596–3609): бросок снова
/// доступен, только если коммита по ключу нет; исход неизвестен — потреблён.
fn finish_failed_roll_reservation(core: &GameCore, reservation: Option<&Value>, turn: &Turn, code: Option<&str>) {
    let Some(roll_id) = reservation else { return };
    let committed = if code == Some("ROLL_CONTEXT_MISMATCH") { true } else { core.events.get_by_idempotency_key(&turn.campaign_id, &turn.idempotency_key).map_or(true, |found| found.is_some()) };
    let finished = core.rolls.borrow_mut().finish_reservation(roll_id, &json!({ "idempotencyKey": turn.idempotency_key, "committed": committed }));
    if let Err(error) = finished {
        eprintln!("[Сказание] Резерв броска не снят: {}", error.code().map(str::to_string).unwrap_or_else(|| error.to_string()));
    }
}

/// Итог ветки Режиссёра без коммита (`{ narration, effects, provider:
/// 'AgentDirector', model: 'deterministic-policy', … }`).
fn director_reply(narration: Value, effects: Value, state: &Value) -> Value {
    let mut result = Map::new();
    result.insert("narration".into(), narration);
    result.insert("effects".into(), effects);
    result.insert("provider".into(), json!("AgentDirector"));
    result.insert("model".into(), json!("deterministic-policy"));
    result.insert("engine_mode".into(), json!(MODE));
    // `state_version: trustedState.state_version` (`undefined` не печатается).
    if let Some(version) = state.get("state_version") {
        result.insert("state_version".into(), version.clone());
    }
    result.insert("turn_consumed".into(), Value::Bool(false));
    result.insert("action_kind".into(), json!("free"));
    result.insert("mechanics".into(), json!([]));
    Value::Object(result)
}

/// `effects.interaction.description` (чтение у `null` — `TypeError`).
fn interaction_description(effects: &Value) -> Result<Value, Failure> {
    match effects.get("interaction") {
        Some(interaction) if !interaction.is_null() => Ok(interaction.get("description").cloned().unwrap_or(Value::Null)),
        _ => Err(null_read("description")),
    }
}

/// Уточняем только видимое принятое поручение короля. Голосование остаётся
/// обычным PartyDecisionOpened, ни одного голоса за игрока здесь нет.
async fn propose_crown_refusal(core: &Rc<GameCore>, turn: &Turn, previous: Option<&sk_store::CommitResult>) -> Result<Value, Failure> {
    let Turn { app, campaign_id, player_id, action, idempotency_key, state, .. } = turn;
    let quest = if let Some(previous) = previous {
        previous.events.iter().find_map(|event| event.pointer("/payload/interaction/questAbandonment/questId"))
            .ok_or_else(|| policy_error("Этот ключ уже использован для другого действия", "IDEMPOTENCY_CONFLICT"))?
    } else {
        let mut active = state.pointer("/worldMemory/quests").and_then(Value::as_array).into_iter().flatten().filter(|quest| {
            quest["status"] == "active" && matches!(quest["visibility"].as_str(), Some("party" | "public"))
                && quest.pointer("/responsibility/npc_id").and_then(Value::as_str) == Some(sk_scenario::protected_npcs::ARES_ID)
                && quest["id"].as_str().is_some_and(|id| !id.starts_with("quest:chapter:"))
        });
        let Some(quest) = active.next() else {
            return Ok(director_reply(json!("У отряда нет принятого поручения Ареса. О своём отказе от службы можно сказать королю лично."), empty_effects(), state));
        };
        if active.next().is_some() {
            return Ok(director_reply(json!("У отряда несколько поручений короля. Выберите нужное в журнале заданий и предложите отказаться от него."), empty_effects(), state));
        }
        &quest["id"]
    };
    let voters = crate::access::unanimous_voter_snapshot(app, campaign_id, state).await?;
    let journal = crate::projection::HookedJournal(&core.events);
    let executor = sk_store::executor::AuthoritativeExecutor::new(&journal);
    let actor = json!(player_id);
    let key = json!(idempotency_key);
    let request = QuestDecisionRequest {
        campaign_id,
        actor_id: Some(&actor),
        quest_id: Some(quest),
        idempotency_key: Some(&key),
        voter_snapshot: &|_| voters.clone(),
        now: sk_core::clock::now_ms(),
        action: Some("abandon"),
    };
    let executed = propose_quest_abandonment(&executor, request, action).map_err(|error| Failure::new(error.message(), Some(error.code())))?;
    let commit = executed.commit;
    let current = if executed.replayed { state } else { commit.state.as_ref() };
    let mut result = director_reply(json!("Отказ от поручения Ареса вынесен на голосование. До решения отряда задание остаётся в силе."), empty_effects(), current);
    result["mechanics"] = Value::Array(commit.events);
    result["authoritative_state"] = current.clone();
    result["idempotent_replay"] = Value::Bool(executed.replayed);
    Ok(result)
}

async fn turn_body(core: &Rc<GameCore>, turn: &Turn, hub: &NarrationHub, message_id: &str, transport: &Arc<Mutex<Transport>>, reservation: &mut Option<Value>) -> Result<Value, Caught> {
    let Turn { app, user, body, action, request_kind, conversation_only, campaign_id, room, state, player_id, explicit_npc_id, npc_dialogue, authored_dialogue_replay, idempotency_key } = turn;
    let (conversation_only, request_kind) = (*conversation_only, *request_kind);
    let mut authored_dialogue_replay = *authored_dialogue_replay;
    let start: NarrationStart = {
        let (hub, transport, campaign, id) = (hub.clone(), transport.clone(), campaign_id.clone(), message_id.to_string());
        Arc::new(move |_progress: &Value| {
            if hub.start(&campaign, &id).is_ok() {
                lock(&transport).started = true;
            }
        })
    };
    let progress: NarrationProgress = {
        let (hub, transport, campaign, id) = (hub.clone(), transport.clone(), campaign_id.clone(), message_id.to_string());
        Arc::new(move |text: &str, _progress: &Value| {
            // Рассказ свободной заявки начала заранее не объявляет: кадр
            // начала уходит вместе с первой проверенной фразой модели.
            let announced = lock(&transport).started;
            if !announced && hub.start(&campaign, &id).is_ok() {
                lock(&transport).started = true;
            }
            if hub.progress(&campaign, &id, text).is_ok() {
                lock(&transport).last_progress = text.to_string();
            }
        })
    };

    // Аудит PR #131, SEC-04: резерв броска до исхода хода.
    let mut verified_roll = Value::Null;
    let roll_id = get(body.get("roll"), "roll_id").filter(|roll_id| js::truthy(Some(roll_id))).cloned();
    if let Some(roll_id) = roll_id {
        let previous = core.events.get_by_idempotency_key(campaign_id, idempotency_key).map_err(Failure::from)?;
        let before = nullish(previous.as_ref().and_then(|commit| commit.events.first()).and_then(|event| event.get("state_version_before")), state.get("state_version")).cloned();
        let raw_action = js::s(body.get("action"));
        let mut validate = |context: &Value| -> Result<(), sk_core::RuleError> {
            let kind = context.get("kind").and_then(Value::as_str);
            if kind == Some("custody-escape") {
                let escape = sk_orchestrator::game_orchestrator::inquiry_intent(&raw_action).is_some_and(|(verb, _)| verb == "escape");
                let current = sk_society::law_and_order::custody_for(state, player_id);
                if !escape || context["actor_id"] != *player_id || context["policy"] != sk_society::law_and_order::JUSTICE_POLICY_ID
                    || (previous.is_none() && !current.is_some_and(|case| case["case_key"] == context["case_key"])) {
                    return Err(sk_core::RuleError::new("ROLL_CONTEXT_MISMATCH", "Кость относится к другому делу или действию"));
                }
            }
            if kind == Some("free_action") {
                assert_free_action_confirmation(Some(context), &raw_action, before.as_ref()).map_err(|error| sk_core::RuleError::new(error.code.unwrap_or_default(), error.message))?;
            }
            if kind == Some("ability_action") && (!strict_eq(context.get("action"), Some(&Value::String(action.clone()))) || !strict_eq(context.get("state_version"), before.as_ref())) {
                return Err(sk_core::RuleError::new("ROLL_CONTEXT_MISMATCH", "Проверка относится к другой заявке или прежней обстановке. Согласуйте её заново."));
            }
            Ok(())
        };
        let options = json!({ "campaignId": campaign_id, "actorId": player_id, "idempotencyKey": idempotency_key });
        let consumed = core.rolls.borrow_mut().consume(&roll_id, &options, Some(&mut validate));
        verified_roll = consumed.map_err(Failure::from)?;
        *reservation = Some(roll_id);
    } else if js::truthy(body.get("roll")) {
        return Err(ApiError::coded(StatusCode::BAD_REQUEST, "Enforce-режим принимает только серверный roll_id", "UNVERIFIED_ROLL").into());
    }
    let player = state.get("players").and_then(Value::as_array).and_then(|players| players.iter().find(|candidate| js::string(candidate.get("id")) == *player_id)).cloned();
    let actor_name = js::s(nullish(get(player.as_ref(), "character"), get(player.as_ref(), "name")));
    let campaign_value = Value::String(campaign_id.clone());
    let action_value = Value::String(action.clone());

    let mut director_resolution: Option<Value> = None;
    let mut director_replay: Option<(sk_store::CommitResult, Value)> = None;
    let previous = core.events.get_by_idempotency_key(campaign_id, idempotency_key).map_err(Failure::from)?;
    if let Some(commit) = previous.as_ref().filter(|_| user["role"] == "admin") {
        crate::access::check_street_replay(app, user, campaign_id, state, &commit.events).await?;
    }
    if previous.is_none() && sk_rules::resolve::crown_trial::held(state) {
        return Err(policy_error("Стража не выпускает отряд. Предложите защиту или побег в окне суда.", "CROWN_CUSTODY").into());
    }
    let crown_refusal = !conversation_only && explicit_npc_id.is_empty() && !authored_dialogue_replay && verified_roll.is_null()
        && !js::truthy(body.get("clarification_id")) && !js::truthy(body.get("confirmed_proposal_id"))
        && sk_scenario::protected_npcs::astohan_adventure(state)
        && sk_story::court_intent::proposes_abandonment(action);
    // У аварийного повтора следа оркестратора может ещё не быть. Сверяем
    // маршрут и слова с событием до вопросов, разговора и хода Режиссёра.
    let mut hostility_replay = None;
    if let Some(commit) = &previous {
        let opened = commit.events.iter().find(|event| event["event_type"] == "PartyDecisionOpened");
        let interaction = opened.and_then(|event| event.pointer("/payload/interaction"));
        let conflict = || policy_error("Этот ключ идемпотентности уже использован для другого игрового действия", "IDEMPOTENCY_CONFLICT");
        if get(interaction, "crownTrial").is_some() || (!crown_refusal && get(interaction, "questAbandonment").is_some()) {
            return Err(conflict().into());
        }
        if get(interaction, "scenarioHostility").is_some() {
            let matches = if authored_dialogue_request_fingerprint(&commit.events).is_some() {
                authored_narration_replay_matches(&commit.events, campaign_id, player_id, action, explicit_npc_id, body)
            } else {
                // Первые записи свободных атак содержат только объявление.
                // Команда с кнопки такого объявления не создаёт.
                explicit_npc_id.is_empty() && commit.events.iter().any(|event| {
                    event["event_type"] == "ActionDeclared" && event["actor_id"].as_str() == Some(player_id.as_str())
                        && event.pointer("/payload/action").and_then(Value::as_str) == Some(action.as_str())
                })
            };
            if conversation_only || !verified_roll.is_null() || !matches {
                return Err(conflict().into());
            }
            hostility_replay = Some(commit);
            authored_dialogue_replay = true;
        }
    }
    if !conversation_only && explicit_npc_id.is_empty() && !authored_dialogue_replay {
        let duplicate = previous.as_ref();
        let duplicate_scene = duplicate.as_ref().and_then(|commit| commit.events.iter().find(|event| event.get("event_type").and_then(Value::as_str) == Some("SceneAdvanced"))).cloned();
        let interaction = state.get("agentInteraction");
        if let Some(commit) = duplicate.as_ref().filter(|commit| authored_dialogue_request_fingerprint(&commit.events).is_some()) {
            authored_dialogue_replay = authored_narration_replay_matches(&commit.events, campaign_id, player_id, action, explicit_npc_id, body);
            if !authored_dialogue_replay {
                return Err(policy_error("Этот ключ идемпотентности уже использован для другого игрового действия", "IDEMPOTENCY_CONFLICT").into());
            }
        } else if let Some(scene) = duplicate_scene {
            let fingerprint = director_transition_fingerprint(Some(&campaign_value), Some(&action_value)).map_err(|error| Failure::new(error.message, error.code.as_deref()))?;
            if get(scene.get("payload"), "request_fingerprint").and_then(Value::as_str) != Some(fingerprint.as_str()) {
                return Err(policy_error("Этот ключ идемпотентности уже использован для другого перехода сцены", "IDEMPOTENCY_CONFLICT").into());
            }
            let party_decision = resolved_party_decision_reference(get(scene.get("payload"), "party_decision"), true).map_err(|error| Failure::new(error.message, error.code.as_deref()))?.unwrap_or(Value::Null);
            let resolution = json!({ "type": "scene_request", "decision": action, "destinationHint": "", "partyDecision": party_decision });
            if let Some(duplicate) = duplicate {
                director_replay = Some((duplicate.clone(), resolution));
            }
        } else if get(interaction, "status").and_then(Value::as_str) == Some("resolved") && js::truthy(get(interaction, "resolvedOptionId")) {
            director_resolution = resolve_party_decision(Some(&action_value), state);
        } else if is_party_decision_action(action) {
            if duplicate.is_some() {
                return Err(policy_error("Этот ключ идемпотентности уже использован для другого игрового действия", "IDEMPOTENCY_CONFLICT").into());
            }
            let fingerprint = director_transition_fingerprint(Some(&campaign_value), Some(&action_value)).map_err(|error| Failure::new(error.message, error.code.as_deref()))?;
            if crate::director_transition::committed_scene_for_fingerprint(core, campaign_id, &fingerprint)?.is_some() {
                return Err(policy_error("Это решение группы уже было исполнено переходом сцены", "PARTY_DECISION_ALREADY_CONSUMED").into());
            }
            return Err(policy_error("Нет завершённого решения группы для перехода сцены", "PARTY_DECISION_REQUIRED").into());
        }
    }
    let director_interaction =
        if !conversation_only && explicit_npc_id.is_empty() && !authored_dialogue_replay && director_resolution.is_none() && director_replay.is_none() { propose_agent_interaction(action, state, "", &actor_name) } else { None };
    // Соло-стол не голосует. Бросок судьбы остаётся карточкой и в одиночку:
    // там решение принимает кубик, а не отряд.
    let solo_exit = match director_interaction.as_ref().filter(|proposal| proposal.get("type").and_then(Value::as_str) == Some("vote")) {
        Some(_) => {
            sk_rules::validate::assert_scene_change_available(state).map_err(Failure::from)?;
            if sk_scenario::party_exit_intent::classify_party_decision(action).abandons_quest {
                return Err(crate::director_transition::separate_quest_decision().into());
            }
            let accounts = app.accounts.clone();
            let (campaign, voters_state) = (campaign_id.clone(), state.clone());
            blocking(move || crate::access::campaign_voter_count(&accounts, &campaign, &voters_state)).await?? <= 1
        }
        None => false,
    };

    let settings = {
        let accounts = app.accounts.clone();
        let campaign = campaign_id.clone();
        let stored = blocking(move || accounts.get_campaign_ai_settings(&campaign)).await?.map_err(Failure::from)?;
        let mut settings = stored.to_json();
        if !app.config.allowed_ai_models.contains(&stored.model) {
            settings["model"] = Value::String(app.config.model.clone());
        }
        settings
    };
    let services = crate::orchestration::orchestration(core, app)?;
    let branch = async {
        if let Some(commit) = hostility_replay {
            let mut result = director_reply(json!(sk_agents::hostile_words::hostility_vote_text(&commit.events)), empty_effects(), state);
            result["provider"] = json!("deterministic-free-action");
            result["turn_id"] = json!(sk_orchestrator::game_orchestrator::structured_command_turn_id(campaign_id, idempotency_key));
            result["free_action_outcome"] = json!("hostility_vote");
            result["idempotent_replay"] = Value::Bool(true);
            result["mechanics"] = Value::Array(commit.events.clone());
            result["authoritative_state"] = state.clone();
            return Ok(result);
        }
        if crown_refusal {
            return propose_crown_refusal(core, turn, previous.as_ref()).await;
        }
        if let Some((duplicate, resolution)) = director_replay {
            return replay_director_scene_transition(core, app, &services, campaign_id, state, user, action, idempotency_key, &duplicate, resolution).await;
        }
        match director_resolution {
            Some(resolution) if resolution.get("type").and_then(Value::as_str) == Some("scene_request") => {
                return execute_director_scene_transition(TransitionInput { core, app, services: &services, campaign_id, room_state: state.clone(), user, actor_id: None, action, idempotency_key, resolution }).await;
            }
            Some(resolution) if resolution.get("type").and_then(Value::as_str) == Some("narration") => {
                return Ok(director_reply(resolution.get("narration").cloned().unwrap_or(Value::Null), empty_effects(), state));
            }
            _ => {}
        }
        if let Some(proposal) = director_interaction.as_ref() {
            // Соло-путь возвращает `None`, когда он неприменим, и тогда
            // карточка открывается обычным порядком.
            let solo = if solo_exit {
                execute_solo_party_exit(SoloExitInput { core, app, services: &services, campaign_id, room_state: state.clone(), user, action, idempotency_key, player_id, proposal }).await?
            } else {
                None
            };
            if let Some(result) = solo {
                return Ok(result);
            }
            let mut effects = empty_effects();
            execute_party_decision_tool(proposal, &mut effects, state);
            let narration = interaction_description(&effects)?;
            return Ok(director_reply(narration, effects, state));
        }
        // Бой по просьбе и «дальше» живыми словами — шаг Режиссёра (план
        // Асстохана, 4.2). Уход по маршруту и решение отряда разобраны выше,
        // нападение с названной целью словарь не узнаёт.
        // Слом барьера словами (Р17) разбирает оркестратор, не Режиссёр.
        // Старшее прочтение маршрута — таблица `request_reading`.
        let route = sk_orchestrator::request_reading::RouteClaims::of(action);
        let barrier_request = route.pick() == sk_orchestrator::request_reading::ReadingKind::BarrierBreak;
        if let Some(request) = route.director_request() {
            if !conversation_only && explicit_npc_id.is_empty() && request_kind == "action" && !authored_dialogue_replay && verified_roll.is_null() {
                if let Some(result) = crate::director_acts::narrate_director_request(core, app, &services, campaign_id, idempotency_key, action, request, state).await? {
                    return Ok(result);
                }
            }
        }
        let allowed = crate::director_transition::allowed_actor_ids(app, user, campaign_id).await?;
        let mut patch = Map::new();
        let treaty_voters = crate::access::scenario_treaty_voter_snapshot(app, campaign_id, state, player_id).await?;
        patch.insert("scenarioTreatyVoters".into(), treaty_voters);
        // Состав для нападения определяет сервер независимо от сценария.
        let hostility_voters = if !conversation_only && (!js::truthy(state.pointer("/mechanics/combat/active"))
            || state["world_assault"].is_object() || state["road_fight"].is_object())
        {
            crate::access::hostility_voter_snapshot(app, user, campaign_id, state).await?
        } else {
            Value::Null
        };
        patch.insert("scenarioHostilityVoters".into(), hostility_voters);
        let voters = if !conversation_only && matches!(state["scene"]["location_id"].as_str(), Some("astohan-lomar-tower" | "astohan-stormberg")) {
            crate::access::unanimous_voter_snapshot(app, campaign_id, state).await?
        } else { Value::Null };
        patch.insert("levelTransitionVoters".into(), voters);
        if barrier_request {
            let line_voters = crate::access::scenario_line_voter_snapshot(app, campaign_id, state, player_id).await?;
            if !line_voters.is_null() {
                patch.insert("scenarioLineVoters".into(), line_voters);
            }
        }
        patch.insert("state".into(), state.clone());
        patch.insert("roomVersion".into(), Value::from(room.version));
        patch.insert("campaignId".into(), campaign_value.clone());
        patch.insert("playerId".into(), Value::String(player_id.clone()));
        if let Some(name) = nullish(nullish(get(player.as_ref(), "character"), get(player.as_ref(), "name")), body.get("player")) {
            patch.insert("playerName".into(), name.clone());
        }
        patch.insert("message".into(), action_value.clone());
        patch.insert("requestKind".into(), json!(request_kind));
        patch.insert("idempotencyKey".into(), Value::String(idempotency_key.clone()));
        patch.insert("npcId".into(), Value::String(explicit_npc_id.clone()));
        // Проверенный признак окна разговора — поверх сырого поля тела.
        patch.insert("npcDialogue".into(), Value::Bool(*npc_dialogue && !explicit_npc_id.is_empty()));
        patch.insert("authoredDialogueReplay".into(), Value::Bool(authored_dialogue_replay));
        patch.insert("verifiedRoll".into(), verified_roll.clone());
        patch.insert("manualRoll".into(), Value::Bool(body.get("manual_roll") == Some(&Value::Bool(true))));
        patch.insert("confirmedProposalId".into(), body.get("confirmed_proposal_id").filter(|value| value.is_string()).cloned().unwrap_or(Value::Null));
        patch.insert("user".into(), user.clone());
        let consent = if !conversation_only {
            crate::access::spell_consent_actors(app, campaign_id, state, allowed.as_array().map(Vec::as_slice).unwrap_or_default()).await?
        } else { Value::Null };
        patch.insert("spellConsentActors".into(), consent);
        patch.insert("allowedActorIds".into(), allowed);
        let mut fields = js::spread(body, Value::Object(patch));
        // `/api/narrate` принимает только прозу: пакет команд, его отпечаток и
        // метка Режиссёра — только из серверных веток (CMD-02).
        for key in ["commands", "requestCommands", "commandCapability"] {
            js::delete(&mut fields, key);
        }
        let public_narration = !conversation_only && explicit_npc_id.is_empty() && !text::trim_start(action).starts_with('/');
        let input = HandleInput {
            fields, director_capability: false,
            on_narration_start: public_narration.then(|| start.clone()),
            on_narration_progress: public_narration.then(|| progress.clone()),
        };
        let mut result = sk_agents_base::llm_client::with_model_attempt_trace_budget(
            app.config.ai_turn_timeout_ms, app.config.ai_local_reserve_ms, services.game.handle(input),
        ).await.map_err(orchestrator_failure)?;
        // Судья свободных действий понял заявку как переход: коммита не было;
        // открывается та же карточка решения отряда, что и у фразы ухода.
        if result.get("free_action_outcome").and_then(Value::as_str) == Some("route_travel") {
            let hint = services.autonomous.take_route_hint(campaign_id, idempotency_key);
            if let Some(routed) = propose_routed_travel(hint.as_ref(), state, action, &actor_name) {
                let mut effects = empty_effects();
                execute_party_decision_tool(&routed, &mut effects, state);
                if js::truthy(effects.get("interaction")) {
                    let narration = interaction_description(&effects)?;
                    result = js::spread(&result, json!({ "narration": narration, "effects": effects, "provider": "AgentDirector", "model": "adjudicator-route" }));
                }
            }
        }
        Ok(result)
    };
    let mut result = crate::ai_context::with_campaign_ai(Some(settings), branch).await?;

    // Ход исполнен: бросок остаётся потреблённым, как и прежде.
    if let Some(roll_id) = reservation.as_ref() {
        core.rolls.borrow_mut().finish_reservation(roll_id, &json!({ "idempotencyKey": idempotency_key, "committed": true })).map_err(Failure::from)?;
        *reservation = None;
    }
    if js::truthy(result.get("idempotent_replay")) {
        let current = get_room(core, campaign_id)?;
        let persisted = get(current.state.as_ref(), "messages").and_then(Value::as_array).and_then(|messages| messages.iter().find(|message| js::string(message.get("id")) == message_id)).cloned();
        if let Some(text) = get(persisted.as_ref(), "text").filter(|text| js::truthy(Some(text))) {
            // Повтор обязан вернуть тот же канонический текст, что лежит в летописи.
            result = js::spread(&result, json!({ "narration": js::s(Some(text)) }));
        }
    }
    if !conversation_only {
        let interaction = get(result.get("effects"), "interaction").cloned().unwrap_or(Value::Null);
        persist_interaction_projection(core.clone(), app.accounts.clone(), campaign_id, &interaction).await?;
    }
    // Служебные команды (`/why`) — не часть истории отряда.
    let meta_command = text::trim_start(action).starts_with('/');
    // Ответ из личной памяти получает только спрашивающий: общая рассылка и
    // журнал не расширяют аудиторию.
    let private_narration = meta_command || request_kind == "question" || result.get("provider").and_then(Value::as_str) == Some("AgentWorldkeeper") || result.get("narration_visibility").and_then(Value::as_str) == Some("specific_player");
    let journal_key = if private_narration { format!("{idempotency_key}:private:{player_id}") } else { idempotency_key.clone() };
    // Приглашение к броску не является событием истории.
    let check_required = js::truthy(result.get("check")) || js::truthy(result.get("action_proposal"));
    let narration_origin = if meta_command {
        None
    } else {
        match result.pointer("/verification/origin/source").and_then(Value::as_str) {
            Some("llm") => Some("model"),
            Some("template") => {
                let stopped = matches!(result.pointer("/verification/provider_error").and_then(Value::as_str),
                    Some("NARRATION_DEADLINE" | "LLM_TIMEOUT" | "LLM_ABORTED" | "LLM_TURN_DEADLINE" | "LLM_ATTEMPT_BUDGET" | "LLM_ATTEMPT_INTERRUPTED"));
                Some(if stopped { "interrupted" } else { "template" })
            }
            _ => None,
        }
    };
    let journal_narration_id = (!check_required && !text::trim(&js::s(result.get("narration"))).is_empty()).then(|| narration_message_id(&journal_key));
    let narration_entry = journal_narration_id.as_ref().map(|id| {
        let mut entry = Map::new();
        entry.insert("id".into(), Value::String(id.clone()));
        if let Some(narration) = result.get("narration") {
            entry.insert("text".into(), narration.clone());
        }
        entry.insert("speaker".into(), json!(if meta_command { "system" } else { "narrator" }));
        if let Some(origin) = narration_origin {
            entry.insert("narrationOrigin".into(), json!(origin));
        }
        let author = if meta_command {
            Some(json!("Разбор правил"))
        } else if request_kind == "question" {
            Some(json!("Ведущий · ответ"))
        } else {
            result.get("journal_author").cloned()
        };
        if let Some(author) = author {
            entry.insert("author".into(), author);
        }
        entry.insert("turnConsumed".into(), Value::Bool(result.get("turn_consumed") != Some(&Value::Bool(false)) && !meta_command));
        entry.insert("roll".into(), nullish(get(result.get("effects"), "roll"), None).cloned().unwrap_or(Value::Null));
        entry.insert("stakes".into(), nullish(result.get("stakes"), None).cloned().unwrap_or(Value::Null));
        if private_narration {
            entry.insert("knowledge_gate".into(), json!({ "visibility": "specific_player", "player_ids": [player_id], "fact_ids": [], "source_event_ids": [] }));
        }
        Value::Object(entry)
    });
    // Вторая фаза ручного броска приходит с тем же текстом действия: реплика
    // игрока уже записана первой фазой.
    let player_entry = (!meta_command && !js::truthy(get(body.get("roll"), "roll_id")) && !js::truthy(body.get("confirmed_proposal_id")) && !text::trim(action).is_empty()).then(|| {
        let mut entry = json!({
            "id": player_message_id(idempotency_key),
            "text": action,
            "speaker": "player",
            "author": nullish(nullish(get(player.as_ref(), "character"), get(player.as_ref(), "name")), None).cloned().unwrap_or_else(|| json!("Герой")),
        });
        let personal_explanation = result["mechanics"].as_array().is_some_and(|events| events.iter().any(|event| {
            event["event_type"] == "PersonalJusticeResolved"
                || (event["event_type"] == "GuardInquiryResolved" && event["payload"]["resolution"] == "explain")
        }));
        if personal_explanation || (result["narration_visibility"] == "specific_player" && result["request_kind"] == "question") {
            entry["knowledge_gate"] = json!({ "visibility": "specific_player", "player_ids": [player_id], "fact_ids": [], "source_event_ids": [] });
        }
        entry
    });
    let authoritative = result.get("authoritative_state").filter(|state| js::truthy(Some(state))).cloned();
    let projected = match &authoritative {
        Some(engine_state) => {
            let events = result.get("mechanics").and_then(Value::as_array).cloned().unwrap_or_default();
            persist_authoritative_projection(core, campaign_id, engine_state, &events, None, PersistOptions::default())?
        }
        None => None,
    };
    // Летопись пишется отдельным шагом и всегда.
    let entries: Vec<Value> = [player_entry, narration_entry].into_iter().flatten().collect();
    let journaled = append_room_journal(core, campaign_id, &entries)?;
    let canonical_entry = journal_narration_id.as_ref().and_then(|id| {
        get(journaled.as_ref().and_then(|room| room.state.as_ref()), "messages")
            .and_then(Value::as_array)
            .and_then(|messages| messages.iter().find(|message| js::string(message.get("id")) == *id))
    });
    let canonical_narration = if journal_narration_id.is_some() {
        let written = get(canonical_entry, "text").filter(|text| !text.is_null());
        Some(Value::String(js::string(written.or(result.get("narration")))))
    } else {
        result.get("narration").cloned()
    };
    let mut patch = Map::new();
    patch.insert("request_kind".into(), json!(request_kind));
    patch.insert("narration".into(), canonical_narration.clone().unwrap_or(Value::Null));
    if let Some(id) = &journal_narration_id {
        patch.insert("narration_message_id".into(), Value::String(id.clone()));
        if let Some(origin) = get(canonical_entry, "narrationOrigin") {
            patch.insert("narration_origin".into(), origin.clone());
        }
    }
    if let Some(engine_state) = &authoritative {
        let canonical = journaled.as_ref().and_then(|room| room.state.clone()).or_else(|| projected.as_ref().and_then(|room| room.state.clone())).unwrap_or_else(|| engine_state.clone());
        patch.insert("authoritative_state".into(), canonical);
    }
    // Рассказ может пережить чужую запись комнаты: версия при начале запроса
    // сдвинула бы курсор клиента назад.
    patch.insert("room_version".into(), Value::from(get_room(core, campaign_id)?.version));
    let mut response = js::spread(&result, Value::Object(patch));
    if canonical_narration.is_none() {
        // `narration: undefined` в JSON не попадает.
        js::delete(&mut response, "narration");
    }
    if let Some(id) = journal_narration_id.as_ref().filter(|_| !private_narration) {
        let final_text = js::s(response.get("narration"));
        let last_progress = lock(transport).last_progress.clone();
        let phase = if !last_progress.is_empty() && !final_text.starts_with(&last_progress) { "replaced" } else { "complete" };
        if let Err(error) = hub.complete(campaign_id, id, &final_text, Some(phase), js::truthy(result.get("idempotent_replay"))) {
            eprintln!("[Сказание] Не удалось завершить необязательный поток повествования: {}", error.code);
        }
        lock(transport).finished = true;
    } else if lock(transport).started {
        // Пустой SSE-финал не подменяет авторитетный HTTP-ответ.
        let _ = hub.abort(campaign_id, message_id);
        lock(transport).finished = true;
    }
    let viewer = sk_projection::viewer_projection::turn_result_for_viewer(Some(&response), Some(user), Some(&Value::String(player_id.clone()))).map_err(Failure::from)?;
    Ok(viewer.unwrap_or(Value::Null))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_by_code_like_js() {
        let status = |code: Option<&str>| thrown(Failure::new("x", code)).status;
        assert_eq!(status(Some("STATE_VERSION_CONFLICT")), StatusCode::CONFLICT);
        assert_eq!(status(Some("PARTY_DECISION_ALREADY_CONSUMED")), StatusCode::CONFLICT);
        assert_eq!(status(Some("ROLL_FORBIDDEN")), StatusCode::BAD_REQUEST);
        assert_eq!(status(Some("LLM_TIMEOUT")), StatusCode::BAD_GATEWAY);
        assert_eq!(status(None), StatusCode::BAD_REQUEST);
    }

    #[test]
    fn party_decision_marker_and_index() {
        assert!(is_party_decision_action("  [решение группы] Идти"));
        assert!(is_party_decision_action("[РЕШЕНИЕ ГРУППЫ]"));
        assert!(!is_party_decision_action("идём [РЕШЕНИЕ ГРУППЫ]"));
        let list = json!([{ "actor_id": "a" }, { "actor_id": "b" }]);
        assert_eq!(index_of(Some(&list), Some(&json!(1))).and_then(|entry| entry.get("actor_id")), Some(&json!("b")));
        assert_eq!(index_of(Some(&list), Some(&json!("0"))).and_then(|entry| entry.get("actor_id")), Some(&json!("a")));
        assert!(index_of(Some(&list), Some(&json!(1.5))).is_none());
        assert!(index_of(Some(&list), Some(&json!("01"))).is_none());
    }

    #[test]
    fn npc_id_shape_is_checked_before_social_state() {
        let state = json!({});
        let user = json!({ "role": "player" });
        assert_eq!(explicit_narration_npc_id(&state, &user, "h", None), Ok(String::new()));
        assert_eq!(explicit_narration_npc_id(&state, &user, "h", Some(&json!(""))), Ok(String::new()));
        assert_eq!(explicit_narration_npc_id(&state, &user, "h", Some(&json!(5))).map_err(|error| error.code), Err(Some("NPC_ID_INVALID".to_string())));
        assert_eq!(explicit_narration_npc_id(&state, &user, "h", Some(&json!("a b"))).map_err(|error| error.code), Err(Some("NPC_ID_INVALID".to_string())));
        assert_eq!(explicit_narration_npc_id(&state, &user, "h", Some(&json!("ghost"))).map_err(|error| error.code), Err(Some("NPC_NOT_VISIBLE".to_string())));
    }
}
