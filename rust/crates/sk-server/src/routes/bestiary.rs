//! Личная книга героя. Книгу читают отдельным запросом с проверкой
//! принадлежности. Событие не создаёт реплики в комнате и не зовёт модель.

use axum::http::{header, HeaderValue, Method, StatusCode};
use serde_json::{json, Value};
use sk_core::hash::sha256_hex;
use sk_rules::bestiary;
use sk_store::{executor::AuthoritativeExecutor, LoadOptions};

use crate::access::{campaign_hero_ids, campaign_membership, can_access_room, require_user};
use crate::core::{blocking, GameCore};
use crate::dispatch::{Matcher, Route, RouteCtx, RouteFuture};
use crate::error::{ApiError, Failure};
use crate::http::json;
use crate::projection::{executor_failure, persist_authoritative_projection, HookedJournal, PersistOptions};
use crate::room::get_room;

pub const PATH: &str = "/api/campaigns/{id}/bestiary";

pub fn routes() -> Vec<Route> {
    vec![Route::get(4077, Matcher::path_template(PATH), handle), Route::post(4077, Matcher::path_template(PATH), handle)]
}

fn response_error(failure: Failure) -> ApiError {
    failure.respond_by(&[
        (&["ACTOR_FORBIDDEN", "BOOK_FORBIDDEN"], StatusCode::FORBIDDEN),
        (&["IDEMPOTENCY_CONFLICT", "STATE_VERSION_CONFLICT", "CAMPAIGN_PAUSED", "CAMPAIGN_READ_ONLY", "BOOK_ALREADY_OWNED"], StatusCode::CONFLICT),
    ], StatusCode::BAD_REQUEST)
}

fn handle(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        let write = ctx.method == Method::POST;
        let body = if write { ctx.json_body().await? } else { Value::Null };
        let user = require_user(ctx).await?;
        let code = ctx.param(0).to_string();
        let actor = if write { body["actorId"].as_str().map(str::to_owned) } else { ctx.search_param("actorId") }
            .filter(|s| !s.trim().is_empty() && s.chars().count() <= 120)
            .ok_or_else(|| ApiError::coded(StatusCode::BAD_REQUEST, "Нужен герой", "ACTOR_REQUIRED"))?;
        let app = ctx.state.clone();
        let lookup = code.clone();
        let room = app.core.call(move |core| Box::pin(async move { get_room(&core, &lookup) })).await??;
        if room.state.is_none() { return Err(ApiError::new(StatusCode::NOT_FOUND, "Кампания не найдена")); }
        let accounts = app.accounts.clone();
        let (campaign, hero_id) = (code.clone(), actor.clone());
        let Some(user_id) = user["id"].as_str().filter(|s| !s.is_empty()) else {
            return Err(ApiError::new(StatusCode::UNAUTHORIZED, "Нужно войти в аккаунт"));
        };
        let owner = sha256_hex(&format!("field-book-v1\0{code}\0{user_id}"));
        let allowed = blocking(move || -> Result<bool, Failure> {
            // Администратор без назначенного героя тоже не может читать чужой дневник.
            if campaign_membership(&user, &campaign).is_none() && accounts.campaign_has_memberships(&campaign)? {
                return Ok(false);
            }
            Ok(can_access_room(&accounts, Some(&user), &room)? && campaign_hero_ids(&accounts, &user, &campaign)?.contains(&hero_id))
        }).await??;
        if !allowed { return Err(ApiError::coded(StatusCode::FORBIDDEN, "Нет доступа к герою", "ACTOR_FORBIDDEN")); }
        let output = if write {
            if app.limits.exceeds_rate(&format!("field-book:{owner}"), 60, None) {
                return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Подождите немного и повторите попытку"));
            }
            let key = [ctx.header("x-idempotency-key"), ctx.header("idempotency-key")].into_iter()
                .find(|s| !s.trim().is_empty() && s.len() <= 200)
                .ok_or_else(|| ApiError::coded(StatusCode::BAD_REQUEST, "Нужен ключ запроса", "IDEMPOTENCY_KEY_REQUIRED"))?;
            let action = &body["action"];
            if !body.as_object().is_some_and(|fields| fields.keys().all(|key| matches!(key.as_str(), "actorId" | "action")
                || (action == "read" && key == "entryId")
                || (action == "note" && matches!(key.as_str(), "entryId" | "note")))) {
                return Err(ApiError::coded(StatusCode::BAD_REQUEST, "Лишние поля команды", "INVALID_BOOK_COMMAND"));
            }
            let authority = json!({"actor_id":actor, "owner":owner});
            let fingerprint = sha256_hex(&json!([1,owner,actor,action,body["entryId"],body["note"]]).to_string());
            let command = json!({
                "campaign_id":code, "command_id":format!("field-book:{}",sha256_hex(&key)), "command_type":"UpdateFieldBestiary",
                "actor_id":actor, "action":action, "entryId":body["entryId"], "note":body["note"], "request_fingerprint":fingerprint,
            });
            app.core.call(move |core| Box::pin(async move { execute(&core, &code, &key, command, authority) })).await?.map_err(response_error)?
        } else {
            let target = ctx.search_param("inspect").filter(|id| !id.is_empty() && id.chars().count() <= 120);
            app.core.call(move |core| Box::pin(async move { read(&core, &code, &actor, &owner, target.as_deref()) })).await?.map_err(response_error)?
        };
        let mut response = json(StatusCode::OK, &output);
        response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
        Ok(response)
    })
}

fn read(core: &GameCore, code: &str, actor: &str, owner: &str, target: Option<&str>) -> Result<Value, Failure> {
    let loaded = core.events.load(code, &LoadOptions::default())?;
    let state = sk_rules::normalized::NormalizedState::from_loaded(&loaded)?;
    let notes = if bestiary::has_book(state.value(), actor) {
        core.events.get_events_of_types(code, &[bestiary::NOTE])?
    } else { Vec::new() };
    let mut view = bestiary::view(state.value(), actor, owner, &notes)?;
    if let Some(id) = target {
        if !sk_projection::viewer_projection::hidden_enemy_ids_for_player(state.value(), &json!(actor)).contains(id) {
            if let Some(page) = bestiary::inspected_page(state.value(), actor, owner, id) { view["inspectedPage"] = json!(page); }
        }
    }
    Ok(view)
}

fn execute(core: &std::rc::Rc<GameCore>, code: &str, key: &str, command: Value, authority: Value) -> Result<Value, Failure> {
    let journal = HookedJournal(&core.events);
    let result = AuthoritativeExecutor::new(&journal).execute_commands(code, key, std::slice::from_ref(&command), &authority,
        &|commands, state, context| bestiary::resolve(state, &commands[0], context)).map_err(executor_failure)?;
    let commit = result.commit;
    if !commit.events.first().is_some_and(|e| e["event_type"].as_str().is_some_and(bestiary::private_event)
        && e["actor_id"] == command["actor_id"] && e["payload"]["request_fingerprint"] == command["request_fingerprint"]) {
        return Err(Failure::new("Ключ запроса уже использован для другого действия", Some("IDEMPOTENCY_CONFLICT")));
    }
    if !result.replayed && !commit.duplicate {
        persist_authoritative_projection(core, code, &commit.state, &commit.events, None,
            PersistOptions { force_projector_refresh:true, await_projection:false })?;
    }
    Ok(json!({"ok":true}))
}
