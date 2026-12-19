//! Открытие и завершение беседы разделяют ключ. Повтор старого закрытия
//! не затрагивает новую беседу, даже если герой и собеседник те же.
use super::*;
use crate::projection::{persist_authoritative_projection, PersistOptions};
use residents::conversation as pause;
use sk_store::CommitRequest;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Session {
    actor_id: String,
    resident_id: String,
    action: String,
    idempotency_key: String,
}

pub(super) fn occupied() -> ApiError {
    ApiError::coded(StatusCode::CONFLICT, "Собеседник сейчас занят.", "NPC_BUSY")
}

pub(super) async fn handle(ctx: &RouteCtx, room: &str, user: &Value, body: Value) -> ApiResult {
    let Session {
        actor_id: actor,
        resident_id: npc,
        action,
        idempotency_key: key,
    } = serde_json::from_value(body).map_err(|_| invalid())?;
    if [&actor, &npc, &key]
        .iter()
        .any(|id| id.trim().is_empty() || id.len() > 128 || id.chars().any(char::is_control))
        || !pause::moving(&npc)
    {
        return Err(invalid());
    }
    let begin = match action.as_str() {
        "begin" => true,
        "end" => false,
        _ => return Err(invalid()),
    };
    let uid = user["id"].as_str().ok_or_else(denied)?.to_owned();
    if begin
        && ctx
            .state
            .limits
            .exceeds_rate(&format!("world-dialogue-begin:{uid}"), 30, Some(60_000))
    {
        return Err(busy());
    }
    let accounts = ctx.state.accounts.clone();
    let room = room.to_owned();
    let session = sha256_hex(json!([room, uid, key]).to_string());
    let command = format!("street-{action}:{session}");
    let result=ctx.state.core.call(move |core| Box::pin(async move {
        let member=accounts.campaign_membership_for(&uid,&room)?.ok_or_else(denied)?;
        if member["status"]=="revoked" || !member["heroIds"].as_array().is_some_and(|ids|ids.iter().any(|id|id==&actor)){return Err(denied())}
        let state=crate::room::get_room(&core,&room)?.state.ok_or_else(denied)?;
        if state["sessionCode"]!=room || !party_hero_ids(&state).contains(&actor)
            || !sk_core::game::player_actor(&state,&actor).is_some_and(|p|p["characterSetupRequired"]!=true){return Err(denied())}
        let now=sk_core::clock::now_ms() as u64;
        let prior=pause::current(&state,&npc,now);
        let done=json!({"status":"ok"});
        if let Some(old)=core.events.get_by_idempotency_key(&room,&command)? {
            let event=old.events.first().ok_or_else(denied)?;
            if event["actor_id"]!=actor || event["target_ids"][0]!=npc {
                return Err(ApiError::coded(StatusCode::CONFLICT,"Ключ уже использован для другой беседы.","IDEMPOTENCY_CONFLICT"))
            }
            if !begin {return Ok(done)}
            if !prior.is_some_and(|p|p["session"]==session) {return Err(ApiError::coded(StatusCode::CONFLICT,"Беседа завершена.","WORLD_DIALOGUE_ENDED"))}
        }
        if begin {
            if state["isNarrating"]==true || super::super::table::waiting(&state)
                || !sk_director::campaign_lifecycle::assert_campaign_playable(&state).is_ok_and(|v|v["status"]=="active"){
                return Err(ApiError::coded(StatusCode::CONFLICT,"Сейчас поговорить нельзя.","WORLD_DIALOGUE_BLOCKED"))
            }
            residents::nearby_at(&state,&actor,&npc,now as i64)
                .map_err(|e| ApiError::coded(StatusCode::CONFLICT,e.message,e.code))?;
            if let Some(p)=prior {
                if p["session"]==session {return Ok(pause::public(&npc,p))}
                if p["actor_id"]!=actor {return Err(occupied())}
            }
        } else if !prior.is_some_and(|p|p["actor_id"]==actor&&p["session"]==session) {
            return Ok(done)
        }
        let payload=if begin {json!({"schema_version":1,"actor_id":actor,"session":session,
            "location_id":state["scene"]["location_id"],"held_at":now,"expires_at":now+pause::TTL_MS})}
            else {json!({"schema_version":1,"session":session})};
        let event=json!({"event_type":if begin {pause::BEGIN}else{pause::END},"actor_id":actor,
            "target_ids":[npc],"visibility":"gm_only","source_rule_ids":[],"ruling_id":"world-dialogue-v1","payload":payload});
        let committed=crate::test_hooks::commit(&core.events,CommitRequest{
            campaign_id:room.clone(),expected_state_version:state["state_version"].as_i64().ok_or_else(denied)?,
            idempotency_key:command.clone(),command_id:Some(command),events:vec![event],..Default::default()
        })?;
        persist_authoritative_projection(&core,&room,&committed.state,&committed.events,None,PersistOptions::default())?.ok_or_else(denied)?;
        Ok(if begin {pause::public(&npc,&payload)} else {done})
    })).await??;
    respond(result)
}
