//! Фоновые реплики не являются игровым действием. Здесь нет команды,
//! коммита, отправки в SSE или обращения к модели кампании.

use axum::http::{header, HeaderValue, StatusCode};
use serde::Deserialize;
use serde_json::{json, Value};
use sk_geometry::Point;
use sk_projection::viewer_projection::campaign_state_for_viewer;
use sk_rules::normalized::NormalizedState;
use sk_rules::tactical_geometry::{actor_point, is_transparent_map_cell, map_cell_at, sight_edge_blocked, Scene};
use sk_store::LoadOptions;

use crate::access::{campaign_membership, party_hero_ids, require_user};
use crate::dispatch::{RouteCtx, RouteFuture};
use crate::error::{ApiError, ApiResult, Failure};
use crate::http::json;

mod pair;
mod queue;
mod speech;
pub(crate) use queue::Ambient;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    actor_id: String,
    npc_ids: Vec<String>,
    #[serde(default)]
    pair: bool,
    #[serde(default)]
    social_scene: bool,
}

impl Request {
    fn parse(body: Value) -> ApiResult<Self> {
        let invalid = || ApiError::coded(StatusCode::BAD_REQUEST, "Проверьте героя, режим и список собеседников", "INVALID_AMBIENT_REQUEST");
        if !body.is_object() {
            return Err(invalid());
        }
        let mut req: Self = serde_json::from_value(body).map_err(|_| invalid())?;
        let valid = |id: &String| !id.trim().is_empty() && id.chars().count() <= 120;
        let count = if req.social_scene { 2..=12 } else { 1..=4 };
        if (req.pair && req.social_scene) || !count.contains(&req.npc_ids.len()) || !valid(&req.actor_id) || !req.npc_ids.iter().all(valid) {
            return Err(invalid());
        }
        if req.pair {
            if req.npc_ids.len() != 2 {
                return Err(invalid());
            }
        } else {
            req.npc_ids.sort_unstable();
        }
        if req.npc_ids.windows(2).any(|ids| ids[0] == ids[1]) {
            return Err(invalid());
        }
        Ok(req)
    }

    fn authorize(&self, user: &Value, room: &str) -> ApiResult<()> {
        // Даже ведущему требуется герой в действующем членстве этой комнаты.
        if !campaign_membership(user, room).is_some_and(|member| array(&member["heroIds"]).iter().any(|id| id == &self.actor_id)) {
            return Err(ApiError::coded(StatusCode::FORBIDDEN, "Нет доступа к герою", "ACTOR_FORBIDDEN"));
        }
        Ok(())
    }
}

fn array(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct Speaker {
    id: String,
    role: String,
    manner: String,
    tone: pair::Tone,
    activity: String,
    kind: String,
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct Batch {
    room: String,
    location: String,
    level: i64,
    seed: String,
    speakers: Vec<Speaker>,
    pair: bool,
}

fn in_sight(scene: &Scene<'_>, from: Point, to: Point) -> bool {
    if [from.x, from.y, to.x, to.y].iter().any(|v| !v.is_finite() || v.fract() != 0.0) {
        return false;
    }
    let (dx, dy) = (to.x - from.x, to.y - from.y);
    if dx.hypot(dy) > 12.0 {
        return false;
    }
    let Some(map) = scene.map() else { return false };
    let clear = |p: Point| {
        let Some(cell) = map_cell_at(map, p.x, p.y) else { return false };
        is_transparent_map_cell(Some(&cell))
            && scene.cell(p).map_or(cell.revealed, |entry| entry["revealed"] == true && entry["type"] != "wall")
            && !map.props.iter().any(|prop| prop.blocks_sight && prop.footprint.iter().any(|at| at.x as f64 == p.x && at.y as f64 == p.y))
    };
    if !clear(from) || !clear(to) {
        return false;
    }
    // Как в mistTraceVisible, проверяем все пересечённые клетки и обе
    // стороны угла. Линия по центрам может проскочить через тонкую стену.
    let (mut col, mut row) = (1.0, 1.0);
    let mut previous = from;
    for _ in 0..=24 {
        if previous == to {
            return true;
        }
        let (a, b) = (col * dy.abs(), row * dx.abs());
        let mut point = previous;
        if a <= b {
            point.x += dx.signum();
            col += 2.0;
        }
        if b <= a {
            point.y += dy.signum();
            row += 2.0;
        }
        if !clear(point) || sight_edge_blocked(Some(map), previous, point) || sight_edge_blocked(Some(map), point, previous) {
            return false;
        }
        if point.x != previous.x && point.y != previous.y
            && (!clear(Point::new(point.x, previous.y)) || !clear(Point::new(previous.x, point.y))) {
            return false;
        }
        previous = point;
    }
    false
}

fn visible_speakers(state: &Value, room: &str, user: &Value, req: &Request) -> Result<Option<Vec<(Point, Speaker)>>, Failure> {
    let combat = &state["mechanics"]["combat"];
    if state["sessionCode"] != room || combat["active"] == true || !combat["reaction_window"].is_null()
        || !state["agentInteraction"].is_null() || state["isNarrating"] == true
        || !sk_director::campaign_lifecycle::assert_campaign_playable(state).is_ok_and(|lifecycle| lifecycle["status"] == "active")
        || !party_hero_ids(state).contains(&req.actor_id)
        || !array(&state["players"]).iter().any(|hero| hero["id"] == req.actor_id && hero["hp"].as_f64().is_some_and(|hp| hp > 0.0))
    {
        return Ok(None);
    }
    let Some(origin) = actor_point(state, &req.actor_id) else { return Ok(None) };
    let Some(location) = state["scene"]["location_id"].as_str().filter(|s| !s.is_empty()) else { return Ok(None) };
    let viewer = json!({"role":"player","id":user["id"]});
    let Some(view) = campaign_state_for_viewer(Some(state), Some(&viewer), Some(&json!(req.actor_id)))? else { return Ok(None) };
    let scene = Scene::new(state);
    let visible: Vec<_> = req.npc_ids.iter().filter_map(|id| {
        let npc = array(&view["scene_npcs"]).iter().find(|npc| npc["id"] == *id)?;
        let profile = array(&view["social"]["npcs"]).iter().find(|npc| npc["id"] == *id)?;
        let at = Point::new(npc["x"].as_i64()? as f64, npc["y"].as_i64()? as f64);
        if npc["alive"] != true || npc["stance"] != "neutral" || npc["location_id"] != location
            || profile["available"] == false || state["npc_world"]["vitals"][id]["hp"].as_f64().is_some_and(|hp| hp <= 0.0)
            || !in_sight(&scene, origin, at)
        {
            return None;
        }
        Some((at, Speaker {
            id: id.clone(),
            role: sk_core::text::head(npc["role"].as_str()?, 80),
            manner: sk_agents::npc_social_controller::ambient_voice(profile, state),
            tone: pair::Tone::Neutral,
            activity: npc["activity"]["text"].as_str()?.to_owned(),
            kind: npc["activity"]["kind"].as_str()?.to_owned(),
        }))
    }).collect();
    Ok(Some(visible))
}

fn batch_for(state: &Value, room: &str, user: &Value, req: &Request) -> Result<Option<Batch>, Failure> {
    let Some(visible) = visible_speakers(state, room, user, req)? else { return Ok(None) };
    let Some(location) = state["scene"]["location_id"].as_str() else { return Ok(None) };
    let scene = Scene::new(state);
    if req.pair {
        let [(a, _), (b, _)] = visible.as_slice() else { return Ok(None) };
        if a == b || (a.x - b.x).hypot(a.y - b.y) > 3.0 || !in_sight(&scene, *a, *b) {
            return Ok(None);
        }
    }
    let mut speakers: Vec<_> = visible.into_iter().map(|(_, speaker)| speaker).collect();
    if req.pair {
        let [first, second] = speakers.as_mut_slice() else { return Ok(None) };
        first.tone = pair::tone(state, &first.id, &second.id);
        second.tone = pair::tone(state, &second.id, &first.id);
    }
    let Some(map) = scene.map() else { return Ok(None) };
    Ok((!speakers.is_empty()).then(|| Batch {
        room: room.to_owned(), location: location.to_owned(), seed: map.seed.clone(), level: map.level_index, speakers, pair: req.pair
    }))
}

/// Одна проекция на всех кандидатов. При равном расстоянии порядок
/// определяется отсортированными id, независимо от порядка в запросе.
fn meeting(state: &Value, room: &str, user: &Value, req: &Request) -> Result<Option<Value>, Failure> {
    let Some(visible) = visible_speakers(state, room, user, req)? else { return Ok(None) };
    let scene = Scene::new(state);
    let mut pairs = Vec::new();
    for (index, (a, first)) in visible.iter().enumerate() {
        for (b, second) in &visible[index + 1..] {
            let distance = (a.x - b.x).hypot(a.y - b.y);
            if distance > 0.0 && distance <= 4.0 && in_sight(&scene, *a, *b) && in_sight(&scene, *b, *a) {
                pairs.push((distance, [first.id.as_str(), second.id.as_str()]));
            }
        }
    }
    pairs.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut greeting = None;
    for (_, ids) in pairs {
        let Some(event) = sk_agents::npc_social_controller::social_scene(state, &ids) else { continue };
        let (Some(from), Some(to)) = (event["from"].as_str(), event["to"].as_str()) else { continue };
        if [from, to] != ids && [to, from] != ids {
            continue;
        }
        let [first, second] = array(&event["lines"]) else { continue };
        if !first.is_string() || !second.is_string() || !event["key"].is_string() {
            continue;
        }
        // Передаём только публичные поля сцены, без источников и состояния.
        let public = json!({"key":event["key"],"from":from,"to":to,"kind":event["kind"],"lines":[first, second]});
        match event["kind"].as_str() {
            Some("support" | "respect" | "dispute") => return Ok(Some(public)),
            Some("greeting") if greeting.is_none() => greeting = Some(public),
            _ => {}
        }
    }
    Ok(greeting)
}

// Ядро отдаёт неизменяемую голову журнала. Построение проекции, кэш и
// ожидание локального процесса остаются на стороне HTTP.
async fn head(ctx: &RouteCtx, room: &str) -> ApiResult<(i64, NormalizedState)> {
    let code = room.to_owned();
    Ok(ctx.state.core.call(move |core| Box::pin(async move {
        let loaded = core.events.load(&code, &LoadOptions::default())?;
        Ok::<_, Failure>((loaded.state_version, NormalizedState::from_loaded(&loaded)?))
    })).await??)
}

fn response(lines: &[speech::Line], retry_ms: u64) -> ApiResult {
    private_response(json!({"lines":lines,"retry_after_ms":retry_ms}))
}

fn private_response(body: Value) -> ApiResult {
    let mut result = json(StatusCode::OK, &body);
    result.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    Ok(result)
}

pub(super) fn handle(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        let req = Request::parse(ctx.json_body().await?)?;
        let user = require_user(ctx).await?;
        let room = ctx.param(0).to_ascii_uppercase();
        req.authorize(&user, &room)?;
        let viewer = user["id"].as_str().unwrap_or_default();
        if req.social_scene {
            if ctx.state.limits.exceeds_rate(&format!("ambient-meeting:{viewer}"), 24, Some(60_000)) {
                return private_response(json!({"scene":null,"retry_after_ms":60_000}));
            }
            let (_, state) = head(ctx, &room).await?;
            let selected = meeting(&state, &room, &user, &req)?;
            return private_response(json!({"scene":selected,"retry_after_ms":5_000}));
        }
        let engine = ctx.state.ambient_engine.as_ref();
        if !req.pair && engine.is_none() {
            return response(&[], 300_000);
        }
        if ctx.state.limits.exceeds_rate(&format!("ambient:{viewer}"), 24, Some(60_000)) {
            return response(&[], 60_000);
        }
        let (version, state) = head(ctx, &room).await?;
        let Some(batch) = batch_for(&state, &room, &user, &req)? else { return response(&[], 10_000) };
        drop(state);
        let ambient = &ctx.state.ambient;
        if let Some(engine) = engine {
            let prepare = ambient.prepare(engine, &batch, &ctx.state.limits, viewer);
            if batch.pair {
                // На холодном запуске Inkling закончит подготовку в фоне.
                let _ = tokio::time::timeout(std::time::Duration::from_millis(1200), prepare).await;
            } else if let Some(ms) = prepare.await {
                return response(&[], ms);
            }
        }
        // За время генерации могли измениться сессия, назначение героя,
        // карта, двери, туман, занятие или бой. Пакет выдаётся целиком только
        // при прежнем наборе видимых говорящих, включая попадание в кэш.
        let current = require_user(ctx).await?;
        req.authorize(&current, &room)?;
        let (latest, state) = head(ctx, &room).await?;
        if current["id"] != user["id"] || (latest != version && batch_for(&state, &room, &current, &req)?.as_ref() != Some(&batch)) {
            return response(&[], 5_000);
        }
        if batch.pair {
            let now = sk_core::clock::now_ms().max(0) as u64;
            return response(&ambient.exchange(&batch, now / 45_000), 45_000 - now % 45_000);
        }
        let lines = ambient.take(&batch, viewer);
        response(&lines, 45_000)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn positional_arguments_cannot_replace_the_request_object() {
        assert!(Request::parse(json!(["hero", ["npc"]])).is_err());
    }

    #[test]
    fn invalid_coordinates_never_start_a_trace() {
        let scene = Scene::new(&Value::Null);
        for value in [f64::NAN, f64::INFINITY, 0.1] {
            assert!(!in_sight(&scene, Point::new(value, 0.0), Point::new(1.0, 0.0)));
            assert!(!in_sight(&scene, Point::new(0.0, 0.0), Point::new(1.0, value)));
        }
    }
}
