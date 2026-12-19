//! Хозяин возвращает гостя на его прежнее место. Секрет приходит
//! только в теле POST. Просмотр ссылки не создаёт сессию и не расходует её.

use axum::http::StatusCode;
use serde_json::{json, Value};
use sk_store::accounts::{AccountError, RecoveryAction};

use crate::access::{campaign_membership, require_user};
use crate::core::blocking;
use crate::dispatch::{Matcher, Route, RouteCtx, RouteFuture};
use crate::error::{ApiError, ApiResult};
use crate::http::{json, session_cookie};
use super::campaigns::{get_room, party_ids};

pub(super) const PATHS: [&str; 3] = [
    "/api/campaigns/{id}/guest-recovery",
    "/api/campaigns/{id}/guest-recovery/preview",
    "/api/campaigns/{id}/guest-recovery/accept",
];

pub(super) fn routes() -> Vec<Route> {
    vec![
        Route::get(4993, Matcher::raw_template(PATHS[0]), manage),
        Route::post(4993, Matcher::raw_template(PATHS[0]), manage),
        Route::post(4993, Matcher::raw_template(PATHS[1]), preview),
        Route::post(4993, Matcher::raw_template(PATHS[2]), accept),
    ]
}

fn refusal(error: AccountError) -> ApiError {
    let status = match error.code {
        Some("RECOVERY_FORBIDDEN") => StatusCode::FORBIDDEN,
        Some("RECOVERY_INVALID") => StatusCode::BAD_REQUEST,
        Some("SESSION_ACTIVE" | "RECOVERY_CHANGED") => StatusCode::CONFLICT,
        _ => return error.into(),
    };
    ApiError::coded(status, error.message, error.code.unwrap_or_default())
}

async fn seats(ctx: &RouteCtx, code: &str, require_playable: bool) -> ApiResult<(Vec<String>, i64, bool)> {
    let room = get_room(&ctx.state, code).await??;
    let state = room.state.filter(|s| s["sessionCode"] == code).ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Кампания недоступна."))?;
    let playable = sk_director::campaign_lifecycle::assert_campaign_playable(&state);
    if require_playable {
        if let Err(failure) = &playable { return Err(ApiError::new(StatusCode::CONFLICT, &failure.message)); }
    }
    let mut ids = party_ids(&state);
    ids.retain(|id| state["players"].as_array().is_some_and(|players| players.iter().any(|p| p["id"] == id.as_str())));
    Ok((ids, room.version, playable.is_ok()))
}

fn manage(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        let user = require_user(ctx).await?;
        let code = ctx.param(0).to_uppercase();
        if user["guest"] == true || !campaign_membership(&user, &code).is_some_and(|m| m["role"] == "owner") {
            return Err(ApiError::new(StatusCode::FORBIDDEN, "Вернуть гостя может только хозяин этой кампании."));
        }
        let accounts = ctx.state.accounts.clone();
        let session = ctx.session_token().unwrap_or_default();
        if ctx.method == axum::http::Method::GET {
            let (party, _, playable) = seats(ctx, &code, false).await?;
            let rows = blocking(move || accounts.recovery_seats(&code, &session, &party)).await?.map_err(refusal)?;
            return Ok(json(StatusCode::OK, &json!({ "seats": rows, "playable": playable })));
        }
        let body = ctx.json_body().await?;
        let (action, issue) = match body["action"].as_str() {
            Some("issue") => (RecoveryAction::Issue, true),
            Some("cancel") => (RecoveryAction::Cancel, false),
            _ => return Err(ApiError::new(StatusCode::BAD_REQUEST, "Выберите действие с приглашением.")),
        };
        let (party, version, _) = seats(ctx, &code, issue).await?;
        let result = blocking(move || accounts.change_recovery(&code, &session, &party, version, &body, action)).await?.map_err(refusal)?;
        Ok(json(if issue { StatusCode::CREATED } else { StatusCode::OK }, &result))
    })
}

fn preview(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(visit(ctx, false))
}

fn accept(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(visit(ctx, true))
}

async fn visit(ctx: &mut RouteCtx, redeem: bool) -> ApiResult {
    if ctx.state.limits.rate_limited(ctx.peer) { return Err(super::auth::too_many()); }
    let body: Value = ctx.json_body().await?;
    let token = body["token"].as_str().filter(|s| s.len() == 43).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "Откройте полную ссылку от хозяина."))?.to_owned();
    let code = ctx.param(0).to_uppercase();
    let session = ctx.session_token().unwrap_or_default();
    let accounts = ctx.state.accounts.clone();
    let (campaign, secret, current) = (code.clone(), token.clone(), session.clone());
    blocking(move || accounts.check_recovery(&campaign, &secret, &current)).await?.map_err(refusal)?;
    let (party, version, _) = seats(ctx, &code, true).await?;
    let accounts = ctx.state.accounts.clone();
    if !redeem {
        let result = blocking(move || accounts.preview_recovery(&code, &token, &session, &party)).await?.map_err(refusal)?;
        return Ok(json(StatusCode::OK, &result));
    }
    let result = blocking(move || accounts.recover_guest(&code, &token, &session, &party, version)).await?.map_err(refusal)?;
    for key in result.revoked_keys {
        crate::streams::revoke_for_session(&ctx.state, key).await?;
    }
    let response = json(StatusCode::OK, &json!({ "user": result.user, "setupRequired": false }));
    Ok(super::auth::with_cookie(response, session_cookie(&ctx.headers, &result.cookie, false, ctx.state.config.cookie_secure)))
}
