//! Частная реплика на прогулке. Старый режим остаётся без записи в журнал.
//! Провайдер получает карточку и видимую память только этой пары.
mod record;
mod session;
use crate::access::{campaign_membership, party_hero_ids, require_user};
use crate::dispatch::{Matcher, Route, RouteCtx, RouteFuture};
use crate::error::{ApiError, ApiResult};
use crate::http::json;
use axum::http::{header, HeaderValue, Method, StatusCode};
use serde::Deserialize;
use serde_json::{json, Value};
use sk_core::hash::sha256_hex;
use sk_rules::geometry::stormberg::residents;
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::sync::OnceCell;

pub const PATH: &str = "/api/campaigns/{id}/world-dialogue";

pub fn routes() -> Vec<Route> {
    vec![
        Route::get(4401, Matcher::path_template(PATH), handle),
        Route::post(4401, Matcher::path_template(PATH), handle),
    ]
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    actor_id: String,
    resident_id: String,
    message: String,
    idempotency_key: String,
    #[serde(default)]
    offline_fallback: bool,
}

fn invalid() -> ApiError {
    ApiError::coded(
        StatusCode::BAD_REQUEST,
        "Проверьте собеседника, героя, ключ и текст реплики.",
        "INVALID_WORLD_DIALOGUE",
    )
}

fn denied() -> ApiError {
    ApiError::coded(
        StatusCode::FORBIDDEN,
        "Нет доступа к герою.",
        "ACTOR_FORBIDDEN",
    )
}

fn busy() -> ApiError {
    ApiError::coded(
        StatusCode::TOO_MANY_REQUESTS,
        "Подождите немного перед следующей репликой.",
        "WORLD_DIALOGUE_RATE_LIMITED",
    )
}

impl Request {
    fn parse(body: Value) -> ApiResult<Self> {
        let mut r: Self = serde_json::from_value(body).map_err(|_| invalid())?;
        r.message = r.message.trim().to_owned();
        if [&r.actor_id, &r.resident_id, &r.idempotency_key]
            .iter()
            .any(|id| id.trim().is_empty() || id.len() > 128 || id.chars().any(char::is_control))
            || r.message.is_empty()
            || r.message.chars().count() > 500
            || r.message
                .chars()
                .any(|c| c.is_control() && !c.is_whitespace())
        {
            return Err(invalid());
        }
        Ok(r)
    }
}

type Answer = Arc<OnceCell<Option<String>>>;
struct Entry {
    key: String,
    fingerprint: String,
    conversation: String,
    message: String,
    state_version: Value,
    at: Instant,
    answer: Answer,
}

/// Одновременно пришедшие повторы делят один вызов модели. Ключи изолированы
/// по комнате и пользователю. Модель видит до трёх успешных обменов только этой пары.
#[derive(Default)]
pub(crate) struct Replies(Mutex<VecDeque<Entry>>);
impl Replies {
    fn conversation(room: &str, user: &str, r: &Request, brief: &Value) -> String {
        sha256_hex(
            json!([
                room,
                user,
                r.actor_id,
                r.resident_id,
                r.offline_fallback,
                brief["memory_revision"]
            ])
            .to_string(),
        )
    }

    fn history(&self, room: &str, user: &str, r: &Request, brief: &Value) -> Value {
        let id = Self::conversation(room, user, r, brief);
        let entries = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut history: Vec<_> = entries
            .iter()
            .rev()
            .filter(|e| e.conversation == id && e.at.elapsed() < Duration::from_secs(600))
            .filter_map(|e| {
                e.answer
                    .get()?
                    .as_ref()
                    .map(|line| json!({"question":e.message,"reply":line}))
            })
            .take(3)
            .collect();
        history.reverse();
        Value::Array(history)
    }

    fn entry(&self, room: &str, user: &str, r: &Request, brief: &Value) -> ApiResult<Answer> {
        let state_version = &brief["state_version"];
        let key = sha256_hex(json!([room, user, r.idempotency_key]).to_string());
        let fingerprint = sha256_hex(
            json!([r.actor_id, r.resident_id, r.message, r.offline_fallback]).to_string(),
        );
        let mut items = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        items.retain(|e| e.at.elapsed() < Duration::from_secs(600));
        if let Some(old) = items.iter().find(|e| e.key == key) {
            if old.fingerprint != fingerprint {
                return Err(ApiError::coded(
                    StatusCode::CONFLICT,
                    "Этот ключ использован для другой реплики.",
                    "IDEMPOTENCY_CONFLICT",
                ));
            }
            if old.state_version == *state_version {
                return Ok(old.answer.clone());
            }
            items.retain(|entry| entry.key != key);
        }
        if items.len() >= 512 {
            let index = items
                .iter()
                .position(|e| e.answer.initialized())
                .ok_or_else(busy)?;
            items.remove(index);
        }
        let answer = Arc::new(OnceCell::new());
        items.push_back(Entry {
            key,
            fingerprint,
            conversation: Self::conversation(room, user, r, brief),
            message: r.message.clone(),
            state_version: state_version.clone(),
            at: Instant::now(),
            answer: answer.clone(),
        });
        Ok(answer)
    }
}

fn member<'a>(user: &'a Value, room: &str) -> ApiResult<&'a Value> {
    campaign_membership(user, room)
        .filter(|m| m["status"] != "revoked")
        .ok_or_else(denied)
}

async fn context(
    ctx: &RouteCtx,
    room: &str,
    user: &Value,
    actor: &String,
    resident_id: &str,
    message: Option<&str>,
    received_at: i64,
) -> ApiResult<Value> {
    if !member(user, room)?["heroIds"]
        .as_array()
        .is_some_and(|ids| ids.iter().any(|id| id == actor))
    {
        return Err(denied());
    }
    let code = room.to_owned();
    let loaded = ctx
        .state
        .core
        .call(move |core| Box::pin(async move { crate::room::get_room(&core, &code) }))
        .await??;
    let state = loaded.state.ok_or_else(denied)?;
    if state["sessionCode"] != room
        || !party_hero_ids(&state).contains(actor)
        || !sk_core::game::player_actor(&state, actor)
            .is_some_and(|p| p["characterSetupRequired"] != true)
    {
        return Err(denied());
    }
    if super::table::waiting(&state)
        || state["isNarrating"] == true
        || !sk_director::campaign_lifecycle::assert_campaign_playable(&state)
            .is_ok_and(|v| v["status"] == "active")
    {
        return Err(ApiError::coded(
            StatusCode::CONFLICT,
            "Сейчас поговорить нельзя.",
            "WORLD_DIALOGUE_BLOCKED",
        ));
    }
    let resident = residents::nearby_at(&state, actor, resident_id, received_at)
        .map_err(|error| ApiError::coded(StatusCode::CONFLICT, error.message, error.code))?;
    if message.is_some() && residents::conversation::current(&state, resident_id, received_at as u64)
        .is_some_and(|p| p["actor_id"] != actor.as_str()) {
        return Err(session::occupied());
    }
    let magic = sk_rules::resolve::spell::minds::dialogue(&state, actor, resident);
    let rumor = residents::rumors::reply(&state, actor, resident);
    let Some(message) = message else {
        let (reply, reacts) = rumor
            .or_else(|| (!magic.is_null()).then(|| (String::new(), false)))
            .ok_or_else(invalid)?;
        let mut response = json!({"reply":reply,"reacts":reacts});
        if !magic.is_null() {
            response["mind_magic"] = magic;
        }
        return Ok(response);
    };
    let mut brief = json!({
        "name":resident.name,"role":resident.role,"place":resident.building_name,
        "outside":resident.outside,"greeting":resident.greeting,"player_message":message,
        "state_version":state["state_version"]
    });
    if let Some(appearance) = magic["appearance"].as_str() {
        brief["appearance"] = json!(appearance);
    }
    street_memory(&state, actor, resident_id, &mut brief);
    brief["offline_reply"] = json!(offline_reply(&brief, message, rumor));
    Ok(brief)
}

fn street_memory(state: &Value, actor: &str, resident: &str, brief: &mut Value) {
    use sk_agents::subjective_memory::{Audience, Perspective};
    let view = Perspective::new(state, resident, actor, Audience::Street);
    let revision = if view.memories.is_empty() {
        String::new()
    } else {
        brief["subjective_memories"] = json!(view.memories);
        sha256_hex(brief["subjective_memories"].to_string())
    };
    let mut history: Vec<Value> = state["worldConversations"]
        .as_array()
        .into_iter()
        .flatten()
        .rev()
        .filter(|row| {
            row["npc_id"] == resident
                && row["hero_id"] == actor
                && row["visibility"] == "specific_player"
                && !view.hides(&row["id"])
                && row["memory_revision"].as_str().unwrap_or_default() == revision
        })
        .take(3)
        .map(|row| json!({"question":row["player_message"],"reply":row["npc_reply"]}))
        .collect();
    history.reverse();
    brief["memory_revision"] = json!(revision);
    brief["recent_conversation"] = Value::Array(history);
}

fn offline_reply(brief: &Value, message: &str, rumor: Option<(String, bool)>) -> String {
    let memories = brief["subjective_memories"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    if let Some(line) = sk_agents::subjective_memory::recollection(message, memories) {
        return line;
    }
    let query = message.to_lowercase();
    if ["зовут", "кто вы", "представ", "чем занят"]
        .iter()
        .any(|term| query.contains(term))
    {
        return format!(
            "{}. Я здесь работаю, {}.",
            brief["name"].as_str().unwrap_or_default(),
            brief["role"].as_str().unwrap_or_default()
        );
    }
    if let Some((line, reacts)) = rumor {
        if reacts || query.contains("слух") || query.contains("слыш") || query.contains("новост")
        {
            return line;
        }
    }
    brief["greeting"].as_str().unwrap_or_default().to_owned()
}

fn respond(body: Value) -> ApiResult {
    let mut res = json(StatusCode::OK, &body);
    res.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    Ok(res)
}

fn handle(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        let user = require_user(ctx).await?;
        let room = ctx.param(0).to_ascii_uppercase();
        member(&user, &room)?;
        let viewer = user["id"].as_str().ok_or_else(denied)?;
        let model = ctx.state.agent_llm();
        if ctx.method == Method::GET {
            let mut answer = match (
                ctx.search_param("actor_id"),
                ctx.search_param("resident_id"),
            ) {
                (None, None) => json!({}),
                (Some(actor), Some(resident)) if actor.len() <= 128 && resident.len() <= 128 => {
                    context(ctx, &room, &user, &actor, &resident, None, sk_core::clock::now_ms()).await?
                }
                _ => return Err(invalid()),
            };
            answer["available"] = json!(model.is_some());
            return respond(answer);
        }
        let body = ctx.json_body().await?;
        if body.get("action").is_some() {
            return session::handle(ctx, &room, &user, body).await;
        }
        let request = Request::parse(body)?;
        if ctx
            .state
            .limits
            .exceeds_rate(&format!("world-dialogue:{viewer}"), 12, Some(60_000))
        {
            return Err(busy());
        }
        // Даже при долгом ответе модели проверяем положение в момент вопроса.
        // Членство, смену, здоровье и версию сцены проверяем повторно.
        let received_at = sk_core::clock::now_ms();
        let brief = context(
            ctx,
            &room,
            &user,
            &request.actor_id,
            &request.resident_id,
            Some(&request.message),
            received_at,
        )
        .await?;
        if let Some(line) = record::previous(ctx, &room, &user, &request).await? {
            return respond(json!({"status":"ok","reply":line}));
        }
        let answer = ctx
            .state
            .street_replies
            .entry(&room, viewer, &request, &brief)?;
        let reply = answer
            .get_or_init(|| async {
                let fallback = || {
                    request.offline_fallback.then(|| {
                        brief["offline_reply"]
                            .as_str()
                            .unwrap_or_default()
                            .to_owned()
                    })
                };
                let Some(model) = model else {
                    return fallback();
                };
                let client = model.client();
                let mut brief = brief.clone();
                if !request.offline_fallback {
                    brief["recent_conversation"] = ctx
                        .state
                        .street_replies
                        .history(&room, viewer, &request, &brief);
                }
                if let Some(data) = brief.as_object_mut() {
                    data.remove("state_version");
                    data.remove("memory_revision");
                    data.remove("offline_reply");
                }
                tokio::time::timeout(
                    Duration::from_secs(20),
                    sk_agents::world_dialogue::reply(client.as_ref(), &brief),
                )
                .await
                .ok()
                .flatten()
                .or_else(fallback)
            })
            .await;
        let current = require_user(ctx).await?;
        if current["id"] != user["id"] {
            return Err(denied());
        }
        if context(
            ctx,
            &room,
            &current,
            &request.actor_id,
            &request.resident_id,
            Some(&request.message),
            received_at,
        )
        .await?
            != brief
        {
            if let Some(line) = record::previous(ctx, &room, &current, &request).await? {
                return respond(json!({"status":"ok","reply":line}));
            }
            return Err(denied());
        }
        match reply {
            Some(line) => {
                if request.offline_fallback {
                    if let Some(pause) = record::save(ctx, &room, &current, &request, line, &brief, received_at).await? {
                        return respond(json!({"status":"ok","reply":line,"pause":pause}));
                    }
                }
                respond(json!({"status":"ok","reply":line}))
            }
            None => respond(json!({"status":"unavailable"})),
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn street_memory_is_private_and_restores_only_the_original_history() {
        let mut state = json!({
            "worldConversations":[{"id":"a","npc_id":"port-resident-0","hero_id":"hero","visibility":"specific_player",
                "player_message":"Где бочка?","npc_reply":"Красная бочка на пристани.","recorded_at_minutes":12.5}],
            "modifiedMemories":[{"target_id":"port-resident-0","actor_id":"hero","source_kind":"WorldConversationRecorded",
                "event_id":"a","source_minutes":12.5,"mode":"replace","text":"Синяя бочка у мельницы."}]
        });
        let context = |state: &Value, hero: &str, npc: &str| {
            let mut brief = json!({});
            street_memory(state, hero, npc, &mut brief);
            brief
        };
        let altered = context(&state, "hero", "port-resident-0");
        assert_eq!(altered["recent_conversation"], json!([]));
        assert!(offline_reply(&altered, "Помнишь?", None).contains("Синяя бочка"));
        assert!(!context(&state, "other", "port-resident-0")
            .to_string()
            .contains("бочка"));
        assert!(!context(&state, "hero", "port")
            .to_string()
            .contains("бочка"));
        state["worldConversations"].as_array_mut().unwrap().push(json!({
            "id":"b","npc_id":"port-resident-0","hero_id":"hero","visibility":"specific_player",
            "player_message":"Помнишь?","npc_reply":"Синяя бочка у мельницы.","memory_revision":altered["memory_revision"]}));
        let after = context(&state, "hero", "port-resident-0");
        assert_eq!(
            after["recent_conversation"][0]["reply"],
            "Синяя бочка у мельницы."
        );
        state["modifiedMemories"] = json!([]);
        let restored = context(&state, "hero", "port-resident-0");
        assert!(
            restored.to_string().contains("Красная бочка")
                && !restored.to_string().contains("Синяя бочка")
        );
    }
}
