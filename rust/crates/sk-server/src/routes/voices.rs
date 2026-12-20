//! Доступ к локальному синтезу только с этой машины и после входа в игру.

use axum::{body::Body, http::{header, uri::Authority, HeaderValue, Response, StatusCode}};
use serde::Deserialize;
use serde_json::json;

use crate::{
    access::require_user,
    dispatch::{Matcher, Route, RouteCtx, RouteFuture},
    error::{ApiError, ApiResult},
    http::json,
    local_voices::Voice,
};

pub(super) const PATHS: [&str; 2] = ["/api/voices", "/api/voices/synthesize"];

pub(super) fn routes() -> Vec<Route> {
    vec![
        Route::get(4082, Matcher::raw(PATHS[0]), catalog),
        Route::post(4082, Matcher::raw(PATHS[1]), synthesize),
    ]
}

fn local_host(name: &str) -> bool {
    !name.contains('@') && name.parse::<Authority>().is_ok_and(|value| {
        matches!(value.host(), "127.0.0.1" | "[::1]" | "localhost")
    })
}

async fn authorize(ctx: &RouteCtx) -> ApiResult<()> {
    require_user(ctx).await?;
    let origin = ctx.header("origin");
    if !ctx.peer.is_some_and(|peer| peer.ip().to_canonical().is_loopback())
        || !local_host(&ctx.header("host"))
        || (!origin.is_empty() && !crate::url::origin_host(&origin).is_some_and(|host| local_host(&host)))
        || ["forwarded", "x-forwarded-for", "x-real-ip"].iter().any(|name| ctx.headers.contains_key(*name))
    {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Локальные голоса доступны только на этом компьютере."));
    }
    Ok(())
}

fn catalog(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        authorize(ctx).await?;
        let voices: &[Voice] = match &ctx.state.voices {
            Some(engine) => engine.catalog().await,
            None => &[],
        };
        Ok(json(StatusCode::OK, &json!({ "available": !voices.is_empty(), "voices": voices })))
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    voice: String,
    text: String,
}

fn synthesize(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        authorize(ctx).await?;
        let bytes = ctx.body.bytes(4096).await?;
        let request: Request = serde_json::from_slice(&bytes)
            .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Укажите голос и текст."))?;
        let text = request.text.trim();
        if text.is_empty() || request.text.chars().count() > 220 || text.contains('\0') {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "Для озвучки нужно от 1 до 220 символов."));
        }
        let invalid = || ApiError::new(StatusCode::BAD_REQUEST, "Выберите голос из списка.");
        if !crate::local_voices::valid_id(&request.voice) {
            return Err(invalid());
        }
        let unavailable = || ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "Локальная озвучка недоступна.");
        let engine = ctx.state.voices.as_ref().ok_or_else(unavailable)?;
        let voices = engine.catalog().await;
        if voices.is_empty() {
            return Err(unavailable());
        }
        let voice = voices.iter().find(|item| item.id == request.voice).ok_or_else(invalid)?;
        let wav = engine.speak(voice, text).await?;
        let mut response = Response::new(Body::from(wav));
        response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("audio/wav"));
        response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        Ok(response)
    })
}
