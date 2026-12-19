//! Короткая отметка для присутствующих героев. Истории и повторной доставки нет.
use super::{frame, ApiError, GameCore};
use crate::access::{campaign_membership, party_hero_ids};
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sk_rules::geometry;
use std::time::{Duration, Instant};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Request {
    actor_id: String,
    ping: Ping,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "space", rename_all = "lowercase", deny_unknown_fields)]
enum Ping {
    World {
        x: f64,
        z: f64,
        floor: u8,
    },
    Tactical {
        x: i32,
        y: i32,
        #[serde(rename = "locationId")]
        location: String,
    },
}

fn owns(user: &Value, campaign: &str, actor: &str) -> bool {
    campaign_membership(user, campaign).is_some_and(|member| {
        member["status"] != "revoked"
            && member["heroIds"]
                .as_array()
                .is_some_and(|ids| ids.iter().any(|id| id == actor))
    })
}

impl Ping {
    fn visible(&self, state: &Value, user: &Value, actor: &str) -> bool {
        if actor.is_empty()
            || !sk_core::game::player_actor(state, actor)
                .is_some_and(sk_core::game::is_living_actor)
        {
            return false;
        }
        match *self {
            Ping::World { x, z, floor } => {
                geometry::stormberg::sees_world_ping(state, actor, x, z, floor)
            }
            Ping::Tactical { x, y, ref location } => {
                if location.is_empty()
                    || state["scene"]["location_id"].as_str() != Some(location.as_str())
                {
                    return false;
                }
                let Ok(Some(view)) = sk_projection::viewer_projection::campaign_state_for_viewer(
                    Some(state),
                    Some(user),
                    Some(&json!(actor)),
                ) else {
                    return false;
                };
                let point = sk_geometry::Point {
                    x: x.into(),
                    y: y.into(),
                };
                sk_rules::tactical_geometry::Scene::new(&view)
                    .cell(point)
                    .is_some_and(|cell| cell["revealed"] == true)
                    && geometry::sees_tactical_ping(state, actor, point)
            }
        }
    }
}

pub(crate) fn send(
    core: &GameCore,
    session_key: String,
    campaign: &str,
    request: Request,
) -> Result<(), ApiError> {
    let Some(live) = core.streams.live() else {
        return Err(ApiError::internal("Реестр живых потоков не подключён"));
    };
    let forbidden = || ApiError::new(StatusCode::FORBIDDEN, "Отметка недоступна");
    let Request { actor_id, ping } = request;
    // Чтение тела могло занять время. Сверяем отправителя на том же
    // синхронном шаге ядра, что и сессии открытых потоков.
    let (_, user) = live
        .accounts
        .users_for_session_keys(&[session_key])?
        .pop()
        .ok_or_else(forbidden)?;
    if !owns(&user, campaign, &actor_id) {
        return Err(forbidden());
    }
    let room = crate::room::get_room(core, campaign)?;
    let state = room.state.as_ref().ok_or_else(forbidden)?;
    let party = party_hero_ids(state);
    let floor = |id: &str| {
        state["mechanics"]["positions"][id]["world"]["floor"]
            .as_u64()
            .unwrap_or(0)
    };
    if !party.contains(&actor_id)
        || (state["table_mode"] == true && state["party_table"]["met"] != true)
        || !ping.visible(state, &user, &actor_id)
    {
        return Err(forbidden());
    }
    live.revalidate(campaign, Some(state), 0);
    let deadline = Instant::now() + Duration::from_secs(3);
    for connection in live.connections(campaign) {
        let view = connection.view();
        let actor = view.actor_id.clone();
        if !party.contains(&actor)
            || floor(&actor) != floor(&actor_id)
            || !owns(&view.user, campaign, &actor)
            || !ping.visible(state, &view.user, &actor)
        {
            continue;
        }
        drop(view);
        let current = connection.view.clone();
        let sequence = live.sequence.clone();
        let payload = json!(ping);
        let _ = live.write(
            &connection,
            Some("party.ping".into()),
            Box::new(move || {
                if Instant::now() >= deadline || super::lock(&current).actor_id != actor {
                    return Ok(None);
                }
                Ok(Some(frame(&sequence, "party.ping", &payload)))
            }),
        );
    }
    Ok(())
}
