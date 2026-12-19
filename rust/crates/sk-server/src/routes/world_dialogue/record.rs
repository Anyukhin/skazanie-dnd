//! В журнале остаётся только принятый ответ. Повтор не обращается к модели.
use super::*;
use crate::projection::{persist_authoritative_projection, PersistOptions};
use sk_store::{CommitRequest, CommitResult};

fn key(room: &str, user: &Value, request: &Request) -> String {
    format!(
        "street:{}",
        sha256_hex(json!([room, user["id"], request.idempotency_key]).to_string())
    )
}

fn prior(
    commit: &CommitResult,
    actor: &str,
    npc: &str,
    message: &str,
    offline: bool,
) -> ApiResult<String> {
    let c = &commit.events.first().ok_or_else(denied)?["payload"]["conversation"];
    if c["hero_id"] != actor
        || c["npc_id"] != npc
        || c["player_message"] != message
        || c["offline_fallback"] != offline
    {
        return Err(ApiError::coded(
            StatusCode::CONFLICT,
            "Этот ключ использован для другой реплики.",
            "IDEMPOTENCY_CONFLICT",
        ));
    }
    c["npc_reply"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(denied)
}

pub(super) async fn previous(
    ctx: &RouteCtx,
    room: &str,
    user: &Value,
    request: &Request,
) -> ApiResult<Option<String>> {
    let key = key(room, user, request);
    let room = room.to_owned();
    let result = ctx
        .state
        .core
        .call(move |core| Box::pin(async move { core.events.get_by_idempotency_key(&room, &key) }))
        .await??;
    result
        .as_ref()
        .map(|old| {
            prior(
                old,
                &request.actor_id,
                &request.resident_id,
                &request.message,
                request.offline_fallback,
            )
        })
        .transpose()
}

pub(super) async fn save(
    ctx: &RouteCtx,
    room: &str,
    user: &Value,
    request: &Request,
    line: &str,
    brief: &Value,
    received_at: i64,
) -> ApiResult<Option<Value>> {
    let key = key(room, user, request);
    let room = room.to_owned();
    let actor = request.actor_id.clone();
    let npc = request.resident_id.clone();
    let message = request.message.clone();
    let reply = line.to_owned();
    let offline = request.offline_fallback;
    let revision = brief["memory_revision"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    let version = brief["state_version"].as_i64().ok_or_else(denied)?;
    let user_id = user["id"].as_str().ok_or_else(denied)?.to_owned();
    let accounts = ctx.state.accounts.clone();
    ctx.state.core.call(move |core| {
        Box::pin(async move {
            let stale = || ApiError::coded(
                StatusCode::CONFLICT,
                "Сцена изменилась во время разговора.",
                "STATE_VERSION_CONFLICT",
            );
            let membership = accounts.campaign_membership_for(&user_id, &room)?.ok_or_else(denied)?;
            if membership["status"] == "revoked"
                || !membership["heroIds"].as_array().is_some_and(|ids| ids.iter().any(|id| id == &actor))
            {
                return Err(denied());
            }
            if let Some(old) = core.events.get_by_idempotency_key(&room, &key)? {
                return if prior(&old, &actor, &npc, &message, offline)? == reply { Ok(None) } else { Err(stale()) };
            }
            let state = crate::room::get_room(&core, &room)?.state.ok_or_else(denied)?;
            if state["state_version"] != version
                || state["isNarrating"] == true
                || super::super::table::waiting(&state)
                || !party_hero_ids(&state).contains(&actor)
                || residents::nearby_at(&state, &actor, &npc, received_at).is_err()
            {
                return Err(stale());
            }
            let minutes = sk_rules::world_clock::world_time_seconds(&state) / 60.;
            let recollection = !revision.is_empty() && sk_rules::spells::modify_memory::asks_to_recall(&message);
            let mut event = json!({
                "event_type": "WorldConversationRecorded", "actor_id": actor, "target_ids": [npc],
                "visibility": "gm_only", "source_rule_ids": [], "ruling_id": "world-dialogue-v1",
                "payload": {
                    "schema_version": 1,
                    "conversation": {
                        "id": key, "hero_id": actor, "npc_id": npc, "visibility": "specific_player",
                        "player_message": message, "npc_reply": reply, "recorded_at_minutes": minutes,
                        "memory_revision": revision, "offline_fallback": offline, "subjective_recollection": recollection
                    }
                }
            });
            let now=sk_core::clock::now_ms() as u64;
            let renewed = renew(&state, &actor, &npc, received_at as u64, now, &mut event["payload"]);
            let request = CommitRequest {
                campaign_id: room.clone(),
                expected_state_version: version,
                idempotency_key: key.clone(),
                command_id: Some(key),
                events: vec![event],
                ..Default::default()
            };
            let committed = crate::test_hooks::commit(&core.events, request).map_err(|error| {
                if error.code == "STATE_VERSION_CONFLICT" { stale() } else { ApiError::from(error) }
            })?;
            persist_authoritative_projection(&core, &room, &committed.state, &committed.events, None, PersistOptions::default())?.ok_or_else(stale)?;
            Ok(renewed)
        })
    }).await?
}

// Версия состояния проверена перед записью. Вопрос, заданный до истечения
// срока, можно сохранить, но запоздавший ответ не останавливает жителя вновь.
fn renew(
    state: &Value,
    actor: &str,
    npc: &str,
    received_at: u64,
    now: u64,
    payload: &mut Value,
) -> Option<Value> {
    use residents::conversation::{current, public, TTL_MS};
    let original = current(state, npc, received_at)?;
    let active = current(state, npc, now)?;
    if active["actor_id"] != actor || active["session"].as_str()? != original["session"].as_str()? {
        return None;
    }
    let expires = now + TTL_MS;
    payload["dialogue_session"] = active["session"].clone();
    payload["dialogue_expires_at"] = json!(expires);
    let mut pause = public(npc, active);
    pause["expiresAt"] = json!(expires);
    Some(pause)
}

#[test]
fn slow_reply_is_recorded_without_restarting_an_expired_patrol_pause() {
    use residents::conversation::{current, TTL_MS};
    let end = 1000 + TTL_MS;
    let state = json!({"scene":{"location_id":"city"},"mechanics":{"resident_dialogues":{
        "helga":{"actor_id":"hero","location_id":"city","held_at":1000,"expires_at":end,"session":"one"}
    }}});
    let asked = end - 10;
    // Прежняя проверка только по моменту вопроса проходила и после истечения.
    assert!(current(&state, "helga", asked).is_some());
    let original = json!({"conversation":{"npc_reply":"Меня зовут Хельга."}});
    for (actor, received, now) in [
        ("hero", asked, end),
        ("hero", asked, end + 1000),
        ("other", asked, end - 1),
        ("hero", 999, end - 1),
    ] {
        let mut payload = original.clone();
        assert!(renew(&state, actor, "helga", received, now, &mut payload).is_none());
        assert_eq!(payload, original);
    }
    let mut payload = original.clone();
    let pause = renew(&state, "hero", "helga", asked, end - 1, &mut payload).unwrap();
    assert_eq!(
        pause,
        json!({"id":"helga","heldAt":1000,"expiresAt":end - 1 + TTL_MS})
    );
    assert_eq!(payload["dialogue_session"], "one");
    assert_eq!(payload["dialogue_expires_at"], pause["expiresAt"]);
    assert_eq!(payload["conversation"], original["conversation"]);
}
