//! С9: живой поток и присутствие: `presence/typing` PUT (4173), `stream` GET (4194).
//!
//! Обработчики только разбирают запрос и ждут ядро: реестр соединений,
//! сверка прав и рассылка — в [`crate::streams`].

use axum::body::Body;
use axum::http::{header, HeaderValue, Method, Response, StatusCode};
use serde_json::{json, Value};

use crate::access::require_user;
use crate::dispatch::{Matcher, Methods, Route, RouteCtx, RouteFuture};
use crate::streams::TYPING_TTL_MS;

pub fn routes() -> Vec<Route> {
    vec![
        Route::new(4291, Methods::One(Method::PUT), Matcher::path_template("/api/campaigns/{id}/presence/typing"), typing),
        Route::new(4292, Methods::One(Method::PUT), Matcher::path_template("/api/campaigns/{id}/presence/ping"), ping),
        Route::new(4293, Methods::One(Method::PUT), Matcher::path_template("/api/campaigns/{id}/presence/coordination"), coordination),
        Route::get(4312, Matcher::path_template("/api/campaigns/{id}/stream"), stream),
    ]
}

fn coordination(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        use crate::error::ApiError;
        let user = require_user(ctx).await?;
        let campaign_id = ctx.param(0).to_uppercase();
        if ctx.state.limits.exceeds_rate(&format!("coordination:{}", user["id"]), 30, Some(3_000)) {
            return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Слишком частые сигналы"));
        }
        let session = ctx.state.accounts.session_key(&ctx.session_token().unwrap_or_default());
        let request = crate::streams::coordination::Request::parse(ctx.json_body().await?)?;
        let result = ctx.state.core.call(move |core| Box::pin(async move {
            crate::streams::coordination::handle(&core, session, &campaign_id, request)
        })).await??;
        Ok(crate::http::json(StatusCode::OK, &result))
    })
}

fn ping(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        use crate::error::ApiError;
        let user = require_user(ctx).await?;
        let campaign_id = ctx.param(0).to_uppercase();
        if ctx.state.limits.exceeds_rate(&format!("party-ping:{}", user["id"]), 8, Some(3_000)) {
            return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Слишком частые сигналы"));
        }
        let session_key = ctx.state.accounts.session_key(&ctx.session_token().unwrap_or_default());
        let request = serde_json::from_value(ctx.json_body().await?)
            .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Неверная отметка"))?;
        ctx.state.core.call(move |core| Box::pin(async move {
            crate::streams::ping::send(&core, session_key, &campaign_id, request)
        })).await??;
        Ok(crate::http::json(StatusCode::OK, &json!({ "ok": true })))
    })
}

/// `PUT /api/campaigns/:id/presence/typing` (4173–4192): тело читается после
/// проверки комнаты и доступа, как в JS.
fn typing(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        let user = require_user(ctx).await?;
        let campaign_id = ctx.param(0).to_uppercase();
        let user = {
            let campaign_id = campaign_id.clone();
            ctx.state.core.call(move |core| Box::pin(async move { crate::streams::typing_room_check(&core, &user, &campaign_id) })).await??
        };
        let body = ctx.json_body().await?;
        // `String(body.actor_id ?? '')`.
        let actor_id = match body.get("actor_id") {
            None | Some(Value::Null) => String::new(),
            value => sk_core::js::string(value),
        };
        let typing = body.get("typing") == Some(&Value::Bool(true));
        ctx.state.core.call(move |core| Box::pin(async move { crate::streams::set_typing(&core, &user, &campaign_id, &actor_id, typing) })).await??;
        Ok(crate::http::json(StatusCode::OK, &json!({ "ok": true, "typing": typing, "ttl_ms": TYPING_TTL_MS })))
    })
}

/// `GET /api/campaigns/:id/stream` (4194–4281): рукопожатие в ядре, затем
/// тело SSE до отзыва доступа, переполнения очереди или ухода клиента.
fn stream(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        let user = require_user(ctx).await?;
        let campaign_id = ctx.param(0).to_uppercase();
        let session_key = ctx.state.accounts.session_key(&ctx.session_token().unwrap_or_default());
        let (pending, body) = crate::streams::prepare_stream(&ctx.state, &campaign_id);
        ctx.state.core.call(move |core| Box::pin(async move { crate::streams::open_stream(&core, &user, &campaign_id, session_key, pending) })).await??;
        let mut response = Response::new(body.into_body());
        *response.status_mut() = StatusCode::OK;
        let headers = response.headers_mut();
        headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/event-stream; charset=utf-8"));
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache, no-transform"));
        headers.insert(header::CONNECTION, HeaderValue::from_static("keep-alive"));
        headers.insert("x-accel-buffering", HeaderValue::from_static("no"));
        Ok::<Response<Body>, crate::error::ApiError>(response)
    })
}
