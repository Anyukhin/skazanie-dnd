//! Совместная учебная арена. Код приглашает за стол, право хода даёт сессия.
//! Блокировка отдельной комнаты упорядочивает выбор состава, старт и ходы.
use super::{body_failure, core_failure, runner, send, setup_failure};
use crate::access::{current_user, require_user};
use crate::core::blocking;
use crate::dispatch::{PassFuture, RouteCtx};
use crate::error::{ApiError, ApiResult};
use crate::http::{json, session_cookie};
use crate::routes::auth;
use crate::state::Shared;
use axum::http::{Method, StatusCode};
use serde_json::{json, Value};
use sk_core::hash::uuid_v4;
use sk_store::accounts::nickname_key;
use sk_tactics::combat_lab::{CombatLabRuns, CombatLabRunsOptions};
use sk_tactics::combat_lab_setup::{
    combat_lab_class_ids, combat_lab_spell_catalog, validate_training_spells, COMBAT_LAB_ENEMY_LIMIT, COMBAT_LAB_PARTY_LIMIT,
};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};
use tokio::sync::Mutex as AsyncMutex;

const TTL: Duration = Duration::from_secs(6 * 3600);
const MAX_ROOMS: usize = 64;

#[derive(Default)]
pub(crate) struct Rooms(Mutex<HashMap<String, Arc<AsyncMutex<Room>>>>);

struct Room {
    id: String,
    host: String,
    members: Vec<Value>,
    version: u64,
    config: Value,
    seed: u32,
    playing: bool,
    closed: bool,
    touched: Instant,
}

fn invalid() -> ApiError {
    ApiError::coded(StatusCode::BAD_REQUEST, "Проверьте настройки учебной арены", "INVALID_COMBAT_LAB_CONFIG")
}

fn missing() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "Комната стенда не найдена")
}

fn forbidden() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "Нет доступа к этому действию в комнате")
}

fn conflict(message: &str) -> ApiError {
    ApiError::new(StatusCode::CONFLICT, message)
}

fn member(user: &Value) -> Value {
    json!({"id":user["id"], "name":user["name"], "ready":false, "auto":false})
}

// В движок отправляем обычный конфиг. Права остаются на сервере отдельно.
fn take_owners(config: &mut Value) -> ApiResult<Vec<Value>> {
    let party = config.get_mut("party").and_then(Value::as_array_mut).ok_or_else(invalid)?;
    party
        .iter_mut()
        .map(|hero| {
            if hero["source"] != "class" || hero.get("campaignId").is_some() || hero.get("heroId").is_some() {
                return Err(invalid());
            }
            Ok(hero.as_object_mut().ok_or_else(invalid)?.remove("ownerId").unwrap_or(Value::Null))
        })
        .collect()
}

fn setup(body: &Value, host: &str, members: &[Value]) -> ApiResult<(Value, u32)> {
    let seed = body["seed"].as_u64().and_then(|n| u32::try_from(n).ok()).ok_or_else(invalid)?;
    let mut config = body["config"].clone();
    let map = sk_map_core::combat_lab_maps::COMBAT_LAB_MAPS
        .iter()
        .find(|map| map["id"] == config["mapId"])
        .ok_or_else(invalid)?;
    let on_board = |actor: &Value| {
        ["x", "y"]
            .iter()
            .zip(["width", "height"])
            .all(|(key, edge)| actor[*key].as_u64().is_some_and(|n| n < map[edge].as_u64().unwrap_or_default()))
    };
    let enemies = config["enemies"].as_array().ok_or_else(invalid)?;
    if config.as_object().is_none_or(|obj| obj.len() != 3)
        || config.to_string().len() > 65536
        || enemies.len() > COMBAT_LAB_ENEMY_LIMIT
        || enemies
            .iter()
            .any(|enemy| !on_board(enemy) || !enemy["monsterId"].is_string() || enemy.as_object().is_none_or(|obj| obj.len() != 3 + usize::from(obj.contains_key("combat_point"))))
    {
        return Err(invalid());
    }
    let owners = take_owners(&mut config)?;
    if owners.len() > COMBAT_LAB_PARTY_LIMIT {
        return Err(invalid());
    }
    for (hero, owner) in config["party"].as_array_mut().ok_or_else(invalid)?.iter_mut().zip(owners) {
        let owner = if owner.is_null() || owner == "" {
            host
        } else {
            owner.as_str().ok_or_else(invalid)?
        };
        if !members.iter().any(|m| m["id"] == owner)
            || !on_board(hero)
            || !hero["level"].as_u64().is_some_and(|n| (1..=12).contains(&n))
            || !hero["classId"].as_str().is_some_and(|id| combat_lab_class_ids().contains(&id))
            || hero
                .get("spellIds")
                .is_some_and(|v| v.as_array().is_none_or(|a| a.iter().any(|id| !id.is_string())))
            || hero.as_object().is_none_or(|o| {
                o.keys()
                    .any(|k| !matches!(k.as_str(), "classId" | "source" | "level" | "spellIds" | "x" | "y" | "combat_point"))
            })
        {
            return Err(invalid());
        }
        validate_training_spells(hero).map_err(setup_failure)?;
        hero["ownerId"] = json!(owner);
    }
    sk_tactics::combat_lab_setup::validate_training_placement(&config).map_err(setup_failure)?;
    Ok((config, seed))
}

impl Room {
    fn snapshot(&self, code: &str, me: &str) -> Value {
        json!({"code":code, "version":self.version, "hostId":self.host, "me":me, "members":self.members,
            "config":self.config, "seed":self.seed, "playing":self.playing})
    }

    fn changed(&mut self) {
        self.version += 1;
        for player in &mut self.members {
            player["ready"] = json!(false);
            player["auto"] = json!(false);
        }
    }

    fn can_join(&self, name: &str) -> ApiResult<()> {
        if self.playing {
            return Err(conflict("Бой уже начался"));
        }
        if self.members.len() >= COMBAT_LAB_PARTY_LIMIT {
            return Err(conflict("Все места заняты"));
        }
        let key = nickname_key(name);
        if self.members.iter().any(|m| nickname_key(m["name"].as_str().unwrap_or_default()) == key) {
            return Err(conflict("Этот никнейм уже занят"));
        }
        Ok(())
    }

    fn check_version(&self, body: &Value) -> ApiResult<()> {
        if body["version"].as_u64() != Some(self.version) {
            return Err(conflict("Настройки комнаты изменились").with_code("STATE_VERSION_CONFLICT"));
        }
        Ok(())
    }
}

impl Rooms {
    fn create(&self, state: &Shared, user: &Value, body: &Value) -> ApiResult<Value> {
        if user["guest"] == true {
            return Err(forbidden());
        }
        let host = user["id"].as_str().ok_or_else(forbidden)?;
        let members = vec![member(user)];
        let (config, seed) = setup(body, host, &members)?;
        let room = Room {
            id: uuid_v4(),
            host: host.into(),
            members,
            config,
            seed,
            version: 1,
            playing: false,
            closed: false,
            touched: Instant::now(),
        };
        let mut rooms = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if rooms.len() >= MAX_ROOMS {
            return Err(auth::too_many());
        }
        let code = loop {
            let code = uuid_v4().replace('-', "")[..10].to_uppercase();
            if !rooms.contains_key(&code) {
                break code;
            }
        };
        let result = room.snapshot(&code, host);
        let room = Arc::new(AsyncMutex::new(room));
        rooms.insert(code.clone(), room.clone());
        let weak = Arc::downgrade(state);
        let weak_room = Arc::downgrade(&room);
        tokio::spawn(async move {
            let mut wait = TTL;
            loop {
                tokio::time::sleep(wait).await;
                let Some(state) = weak.upgrade() else { return };
                let Some(room) = weak_room.upgrade() else { return };
                let mut room = room.lock().await;
                if room.closed {
                    return;
                }
                wait = TTL.saturating_sub(room.touched.elapsed());
                if !wait.is_zero() {
                    continue;
                }
                room.closed = true;
                state.combat_rooms.remove(&code);
                if room.playing {
                    let _ = state.combat_play.room_close(room.id.clone()).await;
                }
                return;
            }
        });
        Ok(result)
    }

    fn remove(&self, code: &str) {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).remove(code);
    }

    fn get(&self, code: &str) -> ApiResult<Arc<AsyncMutex<Room>>> {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(code)
            .cloned()
            .ok_or_else(missing)
    }
}

async fn catalog(path: String, mut input: Value) -> ApiResult<Value> {
    blocking(move || {
        // Без CoreRooms и load_campaign даже при ошибке проверки источника.
        let lab = CombatLabRuns::new(CombatLabRunsOptions::new(Arc::new(runner::LabRunner)));
        if path == "catalog" {
            return lab.catalog().map_err(setup_failure);
        }
        if path == "spells" {
            return Ok(combat_lab_spell_catalog());
        }
        let config = if input.get("config").is_some() {
            &mut input["config"]
        } else {
            &mut input
        };
        let owners = take_owners(config)?;
        if path == "encounter/assess" {
            return lab.assess_encounter(Some(&input)).map_err(setup_failure);
        }
        let mut result = lab.generate_encounter(Some(&input)).map_err(setup_failure)?;
        for (index, owner) in owners.into_iter().enumerate() {
            if owner.is_string() {
                result["config"]["party"][index]["ownerId"] = owner;
            }
        }
        Ok(result)
    })
    .await
    .map_err(core_failure)?
}

pub(super) fn handle(ctx: &mut RouteCtx) -> PassFuture<'_> {
    Box::pin(async move {
        let path = ctx.pathname.trim_start_matches("/api/combat-lab/").to_owned();
        let method = ctx.method.clone();
        let guest = path.starts_with("rooms/") && path.ends_with("/join-guest") && method == Method::POST;
        let user = if guest {
            if !ctx.state.config.friends_mode() {
                return Err(ApiError::api_not_found());
            }
            if ctx.state.limits.rate_limited(ctx.peer) {
                return Err(auth::too_many());
            }
            current_user(ctx).await?
        } else {
            Some(require_user(ctx).await?)
        };
        let body = if matches!(method, Method::POST | Method::DELETE) {
            ctx.json_body().await.map_err(body_failure)?
        } else {
            Value::Null
        };
        if (method == Method::GET && matches!(path.as_str(), "catalog" | "spells"))
            || (method == Method::POST && matches!(path.as_str(), "encounter/assess" | "encounter/generate"))
        {
            return send(StatusCode::OK, &catalog(path, body).await?);
        }
        let rooms = &ctx.state.combat_rooms;
        if path == "rooms" && method == Method::POST {
            let user = user.as_ref().ok_or_else(forbidden)?;
            if ctx.state.limits.exceeds_rate(&format!("lab-create:{}", user["id"]), 12, Some(60_000)) {
                return Err(auth::too_many());
            }
            return send(StatusCode::OK, &rooms.create(&ctx.state, user, &body)?);
        }
        let Some(rest) = path.strip_prefix("rooms/") else { return Ok(None) };
        let (code, action) = rest.split_once('/').unwrap_or((rest, ""));
        let code = code.to_ascii_uppercase();
        let room = rooms.get(&code)?;
        let mut room = room.lock().await;
        if room.closed {
            return Err(missing());
        }
        let (user, cookie) = match user {
            Some(user) => (user, None),
            None if action == "join-guest" && guest => {
                let name = body["nickname"].as_str().unwrap_or_default().to_owned();
                room.can_join(&name)?;
                let accounts = ctx.state.accounts.clone();
                let (user, token) = blocking(move || accounts.lab_guest_session(&name))
                    .await
                    .map_err(core_failure)?
                    .map_err(|e| ApiError::new(StatusCode::BAD_REQUEST, e.message))?;
                (user, Some(token))
            }
            None => return Err(forbidden()),
        };
        let me = user["id"].as_str().ok_or_else(forbidden)?;
        let index = room.members.iter().position(|m| m["id"] == me);
        if method == Method::POST && matches!(action, "join" | "join-guest") {
            if index.is_none() {
                room.can_join(user["name"].as_str().unwrap_or_default())?;
                room.members.push(member(&user));
                room.changed();
            }
            room.touched = Instant::now();
            if guest {
                let response = json(StatusCode::OK, &json!({"user":user, "friendsMode":true,"setupRequired":false}));
                return Ok(Some(match cookie {
                    Some(token) => auth::with_cookie(response, session_cookie(&ctx.headers, &token, false, ctx.state.config.cookie_secure)),
                    None => response,
                }));
            }
            return send(StatusCode::OK, &room.snapshot(&code, me));
        }
        let index = index.ok_or_else(forbidden)?;
        room.touched = Instant::now();
        let play = &ctx.state.combat_play;
        let id = room.id.clone();
        match (method, action) {
            (Method::GET, "") => (),
            (Method::GET, "play") => {
                if !room.playing {
                    return send(StatusCode::OK, &Value::Null);
                }
                let after = ctx.search_param("after").and_then(|n| n.parse().ok());
                return send(StatusCode::OK, &play.room_read(id, me.into(), after).await?);
            }
            (Method::POST, "play/step") => {
                if !room.playing {
                    return Err(conflict("Бой ещё не начат"));
                }
                return send(StatusCode::OK, &play.room_step(id, me.into(), body).await?);
            }
            (verb @ (Method::POST | Method::DELETE), "play") => {
                if room.host != me {
                    return Err(forbidden());
                }
                room.check_version(&body)?;
                if verb == Method::DELETE {
                    play.room_close(id).await?;
                    room.playing = false;
                    room.changed();
                    return send(StatusCode::OK, &Value::Null);
                }
                if room.playing || room.members.iter().any(|m| m["ready"] != true) {
                    return Err(conflict("Для старта нужна готовность всех участников"));
                }
                let mut config = room.config.clone();
                let owners = take_owners(&mut config)?
                    .into_iter()
                    .map(|v| v.as_str().unwrap_or_default().to_owned())
                    .collect();
                let auto = room
                    .members
                    .iter()
                    .filter(|m| m["auto"] == true)
                    .filter_map(|m| m["id"].as_str().map(str::to_owned))
                    .collect();
                let result = play.room_start(id, config, room.seed, owners, me.into(), auto).await?;
                room.playing = true;
                room.version += 1;
                return send(StatusCode::OK, &result);
            }
            (Method::POST, "ready" | "setup" | "leave") => {
                if room.playing {
                    return Err(conflict("Сначала завершите бой"));
                }
                room.check_version(&body)?;
                if action == "ready" {
                    let ready = body["ready"].as_bool().ok_or_else(invalid)?;
                    room.members[index]["ready"] = json!(ready);
                    room.members[index]["auto"] = json!(ready && body["auto"] == true);
                    room.version += 1;
                } else if action == "setup" {
                    let (config, seed) = setup(&body, &room.host, &room.members)?;
                    if room.config != config || room.seed != seed {
                        room.config = config;
                        room.seed = seed;
                        room.changed();
                    }
                } else {
                    if room.host == me {
                        room.closed = true;
                        rooms.remove(&code);
                    } else {
                        room.members.remove(index);
                        let host = room.host.clone();
                        for hero in room.config["party"].as_array_mut().ok_or_else(invalid)? {
                            if hero["ownerId"] == me {
                                hero["ownerId"] = json!(host);
                            }
                        }
                        room.changed();
                    }
                    return send(StatusCode::OK, &Value::Null);
                }
            }
            _ => return Ok(None),
        }
        send(StatusCode::OK, &room.snapshot(&code, me))
    })
}
