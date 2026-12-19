//! Вход и учётные записи (С0): `/api/auth/*` и `/api/admin/users`
//! (`server/index.mjs:3971–4027`).
//!
//! Маршруты сравнивают **сырой** `req.url`, поэтому
//! `/api/auth/me?x` в JS — 404; так и здесь ([`Matcher::raw`]).
//! Тексты отказов и что ловит `try` маршрута — как в JS:
//! `setup-admin`, `register` и `PATCH users` отвечают 400 без кода на любую
//! ошибку внутри `try` (включая тело и `createSession`), `login` глотает
//! ошибку тела (`readBody(req).catch(() => ({}))`), а сбой хранилища вне
//! `try` (`verifyUser`, `createSession` при входе, `hasAdmin`,
//! `listUsers`) — необработанная ошибка, 500 `INTERNAL_ERROR`.

use axum::body::Body;
use axum::http::{header, HeaderValue, Method, Response, StatusCode};
use serde_json::{json, Value};
use sk_store::accounts::{AccessPatch, Accounts};
use subtle::ConstantTimeEq;

use crate::access::{current_user, require_admin};
use crate::core::blocking;
use crate::dispatch::{Matcher, Methods, Route, RouteCtx, RouteFuture};
use crate::error::ApiError;
use crate::http::{json, session_cookie};

const TOO_MANY: &str = "Слишком много попыток. Попробуйте позже";
pub(super) const OWNER_PATH: &str = "/api/auth/owner";

pub fn routes() -> Vec<Route> {
    vec![
        Route::get(4088, Matcher::raw("/api/auth/me"), me),
        Route::post(4089, Matcher::raw(OWNER_PATH), owner),
        Route::post(4092, Matcher::raw("/api/auth/setup-admin"), setup_admin),
        Route::post(4102, Matcher::raw("/api/auth/register"), register),
        Route::post(4111, Matcher::raw("/api/auth/login"), login),
        Route::post(4120, Matcher::raw("/api/auth/logout"), logout),
        Route::get(4129, Matcher::raw("/api/admin/users"), admin_users),
        // `req.url?.match(/^\/api\/admin\/users\/([a-f0-9-]+)$/i)` — сырой адрес, флаг `i`, без предела длины.
        Route::new(4133, Methods::One(Method::PATCH), Matcher::raw_template("/api/admin/users/{hex}").ignore_case(), admin_update_user),
    ]
}

/// `String(body.x || '')` — так поля тела читает JS-хранилище
/// (`store.mjs:110, 112, 121, 139, 146`): `0` и `false` дают пустую строку.
fn text(body: &Value, key: &str) -> String {
    crate::access::string_or_empty(body.get(key))
}

pub(super) fn with_cookie(mut response: Response<Body>, cookie: HeaderValue) -> Response<Body> {
    response.headers_mut().insert(header::SET_COOKIE, cookie);
    response
}

pub(super) fn too_many() -> ApiError {
    ApiError::new(StatusCode::TOO_MANY_REQUESTS, TOO_MANY)
}

/// Аккаунты для блокирующего вызова.
fn accounts(ctx: &RouteCtx) -> std::sync::Arc<Accounts> {
    ctx.state.accounts.clone()
}

/// `GET /api/auth/me` (3970–3973).
fn me(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        let user = current_user(ctx).await?;
        if ctx.state.config.friends_mode() {
            return Ok(json(StatusCode::OK, &json!({ "user": user, "setupRequired": false, "friendsMode": true })));
        }
        let accounts = accounts(ctx);
        let has_admin = blocking(move || accounts.has_admin()).await??;
        Ok(json(StatusCode::OK, &json!({ "user": user, "setupRequired": !has_admin })))
    })
}

fn require_password_mode(ctx: &RouteCtx) -> Result<(), ApiError> {
    if ctx.state.config.friends_mode() {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "В этой игре доступ для друзей только по приглашению"));
    }
    Ok(())
}

fn owner(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        if !ctx.state.config.friends_mode() {
            return Err(ApiError::api_not_found());
        }
        if ctx.state.limits.rate_limited(ctx.peer) {
            return Err(too_many());
        }
        let body = ctx.json_body().await?;
        let expected = ctx.state.config.friends_owner_hash.as_deref().ok_or_else(ApiError::api_not_found)?;
        let key = body.get("key").and_then(Value::as_str).unwrap_or_default();
        let provided = sk_core::hash::sha256_hex(key);
        if !bool::from(provided.as_bytes().ct_eq(expected.as_bytes())) {
            return Err(ApiError::new(StatusCode::UNAUTHORIZED, "Неверный ключ владельца"));
        }
        let nickname = body.get("nickname").and_then(Value::as_str).unwrap_or_default().to_owned();
        let store = accounts(ctx);
        let (user, token) = match blocking(move || store.friends_owner_session(&nickname)).await? {
            Ok(session) => session,
            Err(error) if error.code == Some("OWNER_CONFLICT") => return Err(ApiError::new(StatusCode::CONFLICT, error.message)),
            Err(error) if error.code == Some("INVALID_NICKNAME") => return Err(ApiError::new(StatusCode::BAD_REQUEST, error.message)),
            Err(error) => return Err(error.into()),
        };
        let response = json(StatusCode::OK, &json!({ "user": user, "setupRequired": false, "friendsMode": true }));
        Ok(with_cookie(response, session_cookie(&ctx.headers, &token, false, ctx.state.config.cookie_secure)))
    })
}

/// Тело `setup-admin`/`register` внутри `try`: ошибка тела и хранилища — 400
/// без кода с её текстом (`error.message`; запасной текст JS — только для
/// бросков не-`Error`). Паника и отмена блокирующего вызова — не ошибка
/// хранилища: она идёт через `?` на границу (500 `INTERNAL_ERROR`, текст —
/// только в лог).
async fn create_account(ctx: &mut RouteCtx, admin: bool) -> Result<Result<(Value, String), String>, ApiError> {
    let body = match ctx.json_body().await {
        Ok(body) => body,
        Err(error) => return Ok(Err(error.message.to_string())),
    };
    let accounts = accounts(ctx);
    let expected = ctx.state.config.admin_setup_token.clone();
    let created = blocking(move || {
        let user = if admin {
            accounts.create_admin(&text(&body, "email"), &text(&body, "password"), &text(&body, "name"), &text(&body, "setupToken"), &expected)?
        } else {
            accounts.register_user(&text(&body, "email"), &text(&body, "password"), &text(&body, "name"))?
        };
        let token = accounts.create_session(&text(&user, "id"))?;
        Ok::<_, sk_store::accounts::AccountError>((user, token))
    })
    .await?;
    Ok(created.map_err(|error| error.message))
}

/// `POST /api/auth/setup-admin` (3974–3983).
fn setup_admin(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        require_password_mode(ctx)?;
        if ctx.state.limits.rate_limited(ctx.peer) {
            return Err(too_many());
        }
        match create_account(ctx, true).await? {
            Ok((user, token)) => Ok(with_cookie(json(StatusCode::CREATED, &json!({ "user": user, "setupRequired": false })), session_cookie(&ctx.headers, &token, false, ctx.state.config.cookie_secure))),
            Err(message) => Err(ApiError::new(StatusCode::BAD_REQUEST, message)),
        }
    })
}

/// `POST /api/auth/register` (3984–3992).
fn register(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        require_password_mode(ctx)?;
        if ctx.state.limits.rate_limited(ctx.peer) {
            return Err(too_many());
        }
        match create_account(ctx, false).await? {
            Ok((user, token)) => Ok(with_cookie(json(StatusCode::CREATED, &json!({ "user": user })), session_cookie(&ctx.headers, &token, false, ctx.state.config.cookie_secure))),
            Err(message) => Err(ApiError::new(StatusCode::BAD_REQUEST, message)),
        }
    })
}

/// `POST /api/auth/login` (3993–4001): тело `null` или битое — как `{}`.
fn login(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        require_password_mode(ctx)?;
        if ctx.state.limits.rate_limited(ctx.peer) {
            return Err(too_many());
        }
        let body = ctx.json_body().await.unwrap_or_else(|_| json!({}));
        let store = accounts(ctx);
        let user = blocking(move || store.verify_user(&text(&body, "email"), &text(&body, "password"))).await??;
        let Some(user) = user else {
            return Err(ApiError::new(StatusCode::UNAUTHORIZED, "Неверная почта или пароль"));
        };
        let store = accounts(ctx);
        let id = text(&user, "id");
        let token = blocking(move || store.create_session(&id)).await??;
        Ok(with_cookie(json(StatusCode::OK, &json!({ "user": user })), session_cookie(&ctx.headers, &token, false, ctx.state.config.cookie_secure)))
    })
}

/// `POST /api/auth/logout` (4002–4010): потоки этой сессии закрываются сразу.
fn logout(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        let token = ctx.session_token().unwrap_or_default();
        if !token.is_empty() {
            let store = accounts(ctx);
            let deleted = token.clone();
            blocking(move || store.delete_session(&deleted)).await??;
        }
        let session_key = ctx.state.accounts.session_key(&token);
        crate::streams::revoke_for_session(&ctx.state, session_key).await?;
        Ok(with_cookie(json(StatusCode::OK, &json!({ "ok": true })), session_cookie(&ctx.headers, "", true, ctx.state.config.cookie_secure)))
    })
}

/// `GET /api/admin/users` (4011–4014).
fn admin_users(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        require_admin(ctx).await?;
        let accounts = accounts(ctx);
        let users = blocking(move || accounts.list_users()).await??;
        Ok(json(StatusCode::OK, &json!({ "users": users })))
    })
}

/// `updateUserAccess(userId, patch)`: поля тела так, как их читает JS-хранилище
/// (`store.mjs:222–234`).
fn access_patch(body: &Value) -> AccessPatch {
    AccessPatch {
        hero_ids: body.get("heroIds").and_then(Value::as_array).map(|list| list.iter().map(|item| sk_core::js::string(Some(item))).collect()),
        name: body.get("name").and_then(Value::as_str).map(str::to_string),
        role: body.get("role").and_then(Value::as_str).map(str::to_string),
        engine_mode: match body.get("engineMode") {
            Some(Value::Null) => Some(None),
            Some(Value::String(mode)) => Some(Some(mode.clone())),
            _ => None,
        },
    }
}

/// `PATCH /api/admin/users/:id` (4015–4025).
fn admin_update_user(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        require_admin(ctx).await?;
        let id = ctx.param(0).to_string();
        // Ошибка тела и хранилища — 400 без кода (`try` маршрута); паника
        // блокирующего вызова — через `?` на границу, 500.
        let body = match ctx.json_body().await {
            Ok(body) => body,
            Err(error) => return Err(ApiError::new(StatusCode::BAD_REQUEST, error.message)),
        };
        let accounts = accounts(ctx);
        if ctx.state.config.friends_mode() && body.get("role").is_some() {
            return Err(ApiError::new(StatusCode::FORBIDDEN, "В игре с друзьями роли менять нельзя"));
        }
        let patch = access_patch(&body);
        let updated = match blocking(move || accounts.update_user_access(&id, patch)).await? {
            Ok(updated) => updated,
            Err(error) => return Err(ApiError::new(StatusCode::BAD_REQUEST, error.message)),
        };
        crate::streams::refresh_for_user(&ctx.state, sk_core::js::s(updated.get("id"))).await?;
        Ok(json(StatusCode::OK, &json!({ "user": updated })))
    })
}
