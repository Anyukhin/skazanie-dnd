//! Свои картинки игроков: портрет героя и изображение предмета (этап В5
//! плана `docs/vision-plan.md`, маршрута JS нет).
//!
//! - `POST /api/campaigns/:id/custom-images?target=hero|item&hero_id=…&item_id=…`
//!   — тело запроса — **сырые байты файла** (как WAV голосового ввода: в
//!   JSON-строке base64 картинка 2 МБ не уложилась бы в предел тела);
//!   ключ идемпотентности — заголовок `X-Idempotency-Key` или параметр
//!   `idempotency_key`. Расширению и `Content-Type` клиента не верят: формат,
//!   размер и размеры в пикселях проверяет `sk-infra` `uploaded_image`, там же
//!   снимаются EXIF и прочие метаданные;
//! - `DELETE` того же адреса — «вернуть прежнюю»: своя картинка снимается;
//! - `GET /api/campaigns/:id/custom-images/:hash` — файл, только тем, кто
//!   видит героя или вещь по проекции, с `Content-Type` записи и
//!   `X-Content-Type-Options: nosniff`.
//!
//! Байты лежат по хешу в SQLite (`sk-store` `images`), привязка — событием
//! `CustomImageSet` через Rules Engine (`sk-rules` `custom_images`): права и
//! цель проверяет движок по полномочию, которое ставит только этот маршрут
//! (`customImageAuthority`: ведущий — администратор или владелец кампании, и
//! герои пользователя). Маршрут проверяет права и до чтения тела, чтобы
//! чужой файл не попал в хранилище.
//!
//! Повтор того же ключа с тем же намерением — прежний коммит (`duplicate`),
//! с другим — 409 `IDEMPOTENCY_CONFLICT`.

use std::rc::Rc;

use axum::body::Body;
use axum::http::{header, HeaderValue, Method, Response, StatusCode};
use serde_json::{json, Map, Value};
use sk_core::js;
use sk_infra::uploaded_image::{inspect_uploaded_image, is_image_hash, CODE_TOO_LARGE, UPLOADED_IMAGE_MAX_BYTES};
use sk_rules::custom_images::{self as rules, image_url, visible_hashes, TARGET_HERO, TARGET_ITEM};
use sk_store::executor::AuthoritativeExecutor;
use sk_store::images::{ImageRead, StoredImage};
use sk_store::CommitResult;

use crate::access::{can_access_room, can_manage_campaign_assets, campaign_hero_ids, owned_viewer_actor_id, require_user, viewer_state_for};
use crate::core::{blocking, GameCore};
use crate::dispatch::{Matcher, Methods, Route, RouteCtx, RouteFuture};
use crate::error::{ApiError, ApiResult, Failure};
use crate::http::json;
use crate::projection::{executor_failure, latest_campaign_state, persist_authoritative_projection, with_rules_plan, HookedJournal, PersistOptions};
use crate::room::{self, Room};
use crate::routes::campaigns::Caught;
use crate::state::AppState;

const WRITE_METHODS: &[Method] = &[Method::POST, Method::DELETE];

/// Пути маршрутов только Rust: в архивном `index.mjs` их нет, поэтому сверка
/// строк таблицы (`routes::tests::route_lines_point_at_js_checks`) их пропускает.
pub const RUST_ONLY_PATHS: [&str; 2] = ["/api/campaigns/{id}/custom-images", "/api/campaigns/{id}/custom-images/{seg}"];

pub fn routes() -> Vec<Route> {
    // Своей строки в JS нет: стоят на строке подключения импорта карт (4077)
    // и в таблице идут сразу за ним — до голоса (4078) и портретов NPC.
    vec![
        Route::new(4077, Methods::Set(WRITE_METHODS), Matcher::path_template(RUST_ONLY_PATHS[0]), write_image),
        Route::get(4077, Matcher::path_template(RUST_ONLY_PATHS[1]), serve_image),
    ]
}

/// Коды отказа движка и маршрута с их статусами; прочие коды — 400.
const CONFLICT_CODES: [&str; 4] = ["STATE_VERSION_CONFLICT", "IDEMPOTENCY_CONFLICT", "CAMPAIGN_READ_ONLY", "CAMPAIGN_PAUSED"];
const FORBIDDEN_CODES: [&str; 1] = [rules::CODE_FORBIDDEN];
const NOT_FOUND_CODES: [&str; 1] = [rules::CODE_TARGET_UNKNOWN];

/// `createHash('sha256').update(text).digest('hex').slice(0, 24)`.
fn digest24(text: &str) -> String {
    sk_core::text::head(&sk_core::hash::sha256_hex(text), 24)
}

fn campaign_not_found() -> ApiError {
    ApiError::coded(StatusCode::NOT_FOUND, "Кампания не найдена", "CAMPAIGN_NOT_FOUND")
}

fn forbidden(message: &str) -> ApiError {
    ApiError::coded(StatusCode::FORBIDDEN, message, rules::CODE_FORBIDDEN)
}

async fn get_room(state: &AppState, code: &str) -> ApiResult<Room> {
    let code = code.to_string();
    Ok(state.core.call(move |core| Box::pin(async move { room::get_room(&core, &code) })).await??)
}

async fn room_access(state: &AppState, user: &Value, room: &Room) -> ApiResult<bool> {
    let accounts = state.accounts.clone();
    let (user, room) = (user.clone(), room.clone());
    Ok(blocking(move || can_access_room(&accounts, Some(&user), &room)).await??)
}

/// Полномочие пользователя в кампании: ведущий (администратор или владелец
/// кампании) и его герои.
async fn authority(state: &AppState, user: &Value, room: &Room, campaign_id: &str, target: &Target) -> ApiResult<Value> {
    let accounts = state.accounts.clone();
    let personal = room.state.as_ref().is_some_and(|s| s["table_mode"] == true);
    let (user, room, campaign) = (user.clone(), room.clone(), campaign_id.to_string());
    let (admin, hero_ids) = blocking(move || -> Result<(bool, Vec<String>), Failure> {
        Ok((can_manage_campaign_assets(&accounts, Some(&user), &room)?, campaign_hero_ids(&accounts, &user, &campaign)?))
    }).await??;
    if (personal || !admin) && !hero_ids.contains(&target.hero_id) {
        let message = if target.kind == TARGET_HERO { "Портрет меняет только хозяин героя или ведущий" } else { "Картинку вещи меняет только тот, у кого она, или ведущий" };
        return Err(forbidden(message));
    }
    Ok(json!({ "admin": admin, "hero_ids": hero_ids }))
}

/// Цель запроса из строки адреса.
struct Target {
    kind: String,
    hero_id: String,
    item_id: Option<String>,
}

fn target_from(ctx: &RouteCtx, state: &Value, previous: Option<&Value>) -> Result<Target, ApiError> {
    let param = |name: &str| ctx.search_param(name).map(|value| crate::merchant_guard::slice_utf16(sk_core::text::trim(&value), 120)).unwrap_or_default();
    let kind = param("target");
    if kind != TARGET_HERO && kind != TARGET_ITEM {
        return Err(ApiError::coded(StatusCode::BAD_REQUEST, "Картинка ставится герою (target=hero) или предмету (target=item)", rules::CODE_TARGET_INVALID));
    }
    let mut hero_id = param("hero_id");
    let item_id = (kind == TARGET_ITEM).then(|| param("item_id"));
    // При повторе исходный экземпляр мог уже сменить id или уйти из сумки.
    // Сверяем намерение по событию, текущие права — по исходному герою.
    if let Some(payload) = previous {
        let recorded_hero = js::s(payload.get("hero_id"));
        if payload["target"] != kind || payload["item_id"].as_str() != item_id.as_deref() || (!hero_id.is_empty() && recorded_hero != hero_id) {
            return Err(conflict());
        }
        if kind == TARGET_ITEM {
            hero_id = recorded_hero;
        }
    } else if let Some(item_id) = item_id.as_deref() {
        if item_id.is_empty() {
            return Err(ApiError::coded(StatusCode::BAD_REQUEST, "Не назван предмет", rules::CODE_TARGET_INVALID));
        }
        // Хозяин вещи — тот герой, у кого она в сумке; названный клиентом
        // герой должен с ним совпасть.
        let holder = rules::unique_holder(state, item_id);
        let holder_id = holder.map(|player| js::s(player.get("id"))).unwrap_or_default();
        if holder_id.is_empty() || (!hero_id.is_empty() && hero_id != holder_id) {
            return Err(ApiError::coded(StatusCode::NOT_FOUND, "У героя нет такой вещи", rules::CODE_TARGET_UNKNOWN));
        }
        hero_id = holder_id;
    }
    if hero_id.is_empty() {
        return Err(ApiError::coded(StatusCode::BAD_REQUEST, "Не назван герой", rules::CODE_TARGET_INVALID));
    }
    Ok(Target { kind, hero_id, item_id })
}

fn idempotency_key(ctx: &RouteCtx) -> String {
    let raw = if crate::http::has_header(&ctx.headers, "x-idempotency-key") { ctx.header("x-idempotency-key") } else { ctx.search_param("idempotency_key").unwrap_or_default() };
    crate::merchant_guard::slice_utf16(sk_core::text::trim(&raw), 200)
}

fn conflict() -> ApiError {
    ApiError::coded(StatusCode::CONFLICT, "Ключ запроса уже использован для другой картинки или другим игроком", "IDEMPOTENCY_CONFLICT")
}

/// Событие `CustomImageSet` коммита.
fn image_event(events: &[Value]) -> Option<&Value> {
    events.iter().find(|event| event.get("event_type").and_then(Value::as_str) == Some(rules::EVENT_TYPE))
}

/// Итог команды для ответа.
struct Committed {
    duplicate: bool,
    state: Value,
    version: Option<i64>,
    event: Option<Value>,
}

/// Задание ядра: сверка ключа, файл в хранилище, команда через общий
/// исполнитель с полномочием, проекция.
fn execute(core: &Rc<GameCore>, campaign_id: &str, idempotency_key: &str, command: Value, blob: Option<StoredImage>, authority: Value) -> Result<Committed, Caught> {
    let journal = HookedJournal(&core.events);
    let context = json!({ rules::CONTEXT_KEY: authority });
    let executed = with_rules_plan(core, |resolve| {
        AuthoritativeExecutor::new(&journal).with_image(blob).execute_commands(campaign_id, idempotency_key, std::slice::from_ref(&command), &context, resolve)
    }).map_err(executor_failure)?;
    let duplicate = executed.replayed || executed.commit.duplicate;
    let CommitResult { state: committed_state, events, .. } = executed.commit;
    // Между чтением ключа на входе и коммитом (приём тела) мог победить
    // другой запрос. Единственная окончательная сверка — по событию итога.
    let recorded = image_event(&events).and_then(|event| event.get("payload"));
    if duplicate && !recorded.is_some_and(|payload| {
        ["request_fingerprint", "target", "hero_id", "item_id", "image"].iter().all(|field| payload.get(*field) == command.get(*field))
    }) {
        return Err(conflict().into());
    }
    let committed_state = std::sync::Arc::unwrap_or_clone(committed_state);
    let (state, version) = if duplicate {
        let current = room::get_room(core, campaign_id)?;
        (current.state.unwrap_or(committed_state), Some(current.version))
    } else {
        let projected = persist_authoritative_projection(core, campaign_id, &committed_state, &events, None, PersistOptions { force_projector_refresh: true, await_projection: false })?;
        match projected {
            Some(room) => (room.state.unwrap_or(committed_state), Some(room.version)),
            None => (committed_state, None),
        }
    };
    let event = image_event(&events).cloned();
    Ok(Committed { duplicate, state, version, event })
}

/// Проекция зрителя: первый свой герой, который есть в состоянии.
async fn viewer_state(state: &AppState, user: &Value, campaign_id: &str, response_state: &Value) -> Result<Value, Failure> {
    let accounts = state.accounts.clone();
    let (viewer, campaign, checked) = (user.clone(), campaign_id.to_string(), response_state.clone());
    let actor_id = blocking(move || owned_viewer_actor_id(&accounts, &checked, &viewer, &campaign)).await??;
    Ok(viewer_state_for(response_state, user, Some(&Value::String(actor_id)))?.unwrap_or(Value::Null))
}

// --- загрузка и возврат ---------------------------------------------------------

fn write_image(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        let user = require_user(ctx).await?;
        let campaign_id = ctx.param(0).to_uppercase();
        match handle_write(ctx, &user, &campaign_id).await {
            Ok(response) => Ok(response),
            Err(Caught::Reply(error)) => Err(error),
            Err(Caught::Thrown(failure)) => match failure.code {
                None => Err(ApiError::from(failure)),
                Some(_) => Err(failure.respond_by(&[(&CONFLICT_CODES, StatusCode::CONFLICT), (&FORBIDDEN_CODES, StatusCode::FORBIDDEN), (&NOT_FOUND_CODES, StatusCode::NOT_FOUND)], StatusCode::BAD_REQUEST)),
            },
        }
    })
}

async fn handle_write(ctx: &mut RouteCtx, user: &Value, campaign_id: &str) -> Result<Response<Body>, Caught> {
    let app = ctx.state.clone();
    let room = get_room(&app, campaign_id).await?;
    let Some(state) = room.state.as_ref().filter(|state| js::truthy(Some(state))) else {
        return Err(campaign_not_found().into());
    };
    if !room_access(&app, user, &room).await? {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Нет доступа к этой кампании").into());
    }
    let key = idempotency_key(ctx);
    if key.is_empty() {
        return Err(ApiError::coded(StatusCode::BAD_REQUEST, "Нужен idempotency_key", "IDEMPOTENCY_KEY_REQUIRED").into());
    }
    let request_fingerprint = digest24(&format!("{campaign_id}\0{key}\0{}", js::s(user.get("id"))));
    let lookup = (campaign_id.to_owned(), key.clone());
    let previous = app.core.call(move |core| Box::pin(async move {
        let commit = core.events.get_by_idempotency_key(&lookup.0, &lookup.1).map_err(Failure::from)?;
        Ok::<_, Failure>(commit.map(|commit| image_event(&commit.events).map(|event| event["payload"].clone()).unwrap_or_default()))
    })).await??;
    if previous.as_ref().is_some_and(|payload| payload["request_fingerprint"] != request_fingerprint) {
        return Err(conflict().into());
    }
    if previous.is_none() && sk_director::campaign_lifecycle::campaign_is_read_only(state) {
        return Err(ApiError::coded(StatusCode::CONFLICT, "Завершённая или архивная кампания доступна только для чтения", "CAMPAIGN_READ_ONLY").into());
    }
    let target = target_from(ctx, state, previous.as_ref())?;
    // Быстрый отказ до чтения тела.
    authority(&app, user, &room, campaign_id, &target).await?;
    let (image, blob) = if ctx.method == Method::DELETE {
        (Value::Null, None)
    } else {
        let bytes = match ctx.body.bytes(UPLOADED_IMAGE_MAX_BYTES + 1).await {
            Ok(bytes) => bytes,
            Err(error) if error == crate::http::TOO_LARGE => return Err(ApiError::coded(StatusCode::PAYLOAD_TOO_LARGE, "Картинка больше 2 МБ", CODE_TOO_LARGE).into()),
            Err(error) => return Err(ApiError::from(error).into()),
        };
        let inspected = blocking(move || inspect_uploaded_image(&bytes)).await?.map_err(|rejection| {
            let status = if rejection.code == CODE_TOO_LARGE { StatusCode::PAYLOAD_TOO_LARGE } else { StatusCode::BAD_REQUEST };
            ApiError::coded(status, rejection.message, rejection.code)
        })?;
        let record = json!({
            "hash": inspected.hash,
            "mime": inspected.format.mime(),
            "width": inspected.width,
            "height": inspected.height,
            "bytes": inspected.bytes.len(),
            "url": image_url(campaign_id, &inspected.hash),
        });
        (record, Some(StoredImage { mime: inspected.format.mime().to_string(), bytes: inspected.bytes }))
    };
    // За время приёма файла сессия или право на героя могли измениться.
    let user = require_user(ctx).await?;
    if !room_access(&app, &user, &room).await? {
        return Err(forbidden("Нет доступа к этой кампании").into());
    }
    let authority = authority(&app, &user, &room, campaign_id, &target).await?;
    let command = json!({
        "command_type": rules::COMMAND_TYPE,
        "command_id": format!("custom-image:{}", digest24(&format!("{campaign_id}\0{key}"))),
        "request_fingerprint": request_fingerprint,
        "target": target.kind,
        "hero_id": target.hero_id,
        "item_id": target.item_id,
        "image": image,
    });
    let job = (campaign_id.to_string(), key);
    let committed = app.core.call(move |core| Box::pin(async move { execute(&core, &job.0, &job.1, command, blob, authority) })).await??;
    let viewer = viewer_state(&app, &user, campaign_id, &committed.state).await?;
    let payload = committed.event.as_ref().and_then(|event| event.get("payload"));
    let field = |key: &str| payload.and_then(|payload| payload.get(key)).cloned().unwrap_or(Value::Null);
    let mut reply = Map::new();
    reply.insert("duplicate".into(), Value::Bool(committed.duplicate));
    reply.insert("target".into(), field("target"));
    reply.insert("hero_id".into(), field("hero_id"));
    reply.insert("item_id".into(), field("item_id"));
    reply.insert("image".into(), field("image"));
    reply.insert("version".into(), Value::from(committed.version.unwrap_or(room.version)));
    reply.insert("state".into(), viewer);
    Ok(json(StatusCode::OK, &Value::Object(reply)))
}

// --- отдача файла ---------------------------------------------------------------

fn serve_image(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        let user = require_user(ctx).await?;
        let campaign_id = ctx.param(0).to_uppercase();
        let hash = ctx.param(1).to_string();
        let hidden = || ApiError::coded(StatusCode::NOT_FOUND, "Картинка не найдена", "CUSTOM_IMAGE_NOT_VISIBLE");
        if !is_image_hash(&hash) {
            return Err(hidden());
        }
        let app = ctx.state.clone();
        let room = get_room(&app, &campaign_id).await?;
        if room.state.is_none() {
            return Err(campaign_not_found());
        }
        if !room_access(&app, &user, &room).await? {
            return Err(ApiError::new(StatusCode::FORBIDDEN, "Нет доступа к этой кампании"));
        }
        // Видимость решает проекция зрителя: картинка героя или вещи, которых
        // он не видит, для него не существует.
        let code = campaign_id.clone();
        let fallback = room.state;
        let authoritative = app.core.call(move |core| Box::pin(async move { latest_campaign_state(&core, &code, fallback.as_ref()) })).await??;
        let projected = viewer_state(&app, &user, &campaign_id, &authoritative).await?;
        if !visible_hashes(&authoritative, &projected).contains(&hash) {
            return Err(hidden());
        }
        let wanted = hash.clone();
        let read = app.core.call(move |core| Box::pin(async move { core.events.campaign_image(&campaign_id, &wanted).map_err(Failure::from) })).await??;
        let ImageRead::Found(image) = read else { return Err(hidden()) };
        let etag = format!("\"{hash}\"");
        let not_modified = ctx.header("if-none-match") == etag;
        let mut response = Response::new(if not_modified { Body::empty() } else { Body::from(image.bytes) });
        *response.status_mut() = if not_modified { StatusCode::NOT_MODIFIED } else { StatusCode::OK };
        let headers = response.headers_mut();
        let mime = HeaderValue::from_str(&image.mime).map_err(|_| ApiError::internal("Тип картинки"))?;
        headers.insert(header::CONTENT_TYPE, mime);
        headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
        headers.insert(header::CONTENT_DISPOSITION, HeaderValue::from_static("inline"));
        headers.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("default-src 'none'; sandbox"));
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-cache, must-revalidate"));
        headers.insert(header::ETAG, HeaderValue::from_str(&etag).map_err(|_| ApiError::internal("ETag"))?);
        Ok(response)
    })
}
