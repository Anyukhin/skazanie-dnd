//! Пошаговый бой комнаты. Членство и изменение состава проверяет маршрут.
//! Ключ комнаты служебный, конфигурация не имеет доступа к реальным партиям.

use super::*;
use sk_projection::viewer_projection::{campaign_state_for_viewer, mechanics_for_viewer};
use sk_tactics::combat_lab_setup::{build_combat_lab_state, Sources};

const SPECTATOR: &str = "lab-spectator";

pub(super) struct SharedBattle {
    battle: Battle,
    owners: Vec<(String, String)>,
    auto: Vec<String>,
    last_user: Option<String>,
}

fn invalid_party() -> ApiError {
    ApiError::coded(StatusCode::BAD_REQUEST, "Назначьте каждому учебному герою участника комнаты", "INVALID_COMBAT_LAB_OWNERS")
}

impl Play {
    pub(crate) async fn room_start(&self, room_id: String, config: Value, seed: u32, owners: Vec<String>, user_id: String, auto: Vec<String>) -> ApiResult<Value> {
        self.thread()?.call(move |sessions| Box::pin(async move {
            let party = list(config.get("party"));
            if party.len() != owners.len() || party.iter().any(|entry| entry["source"] != "class") || owners.iter().any(String::is_empty) {
                return Err(invalid_party());
            }
            // Даже неправильно составленный запрос комнаты не может получить
            // доступ к загрузчику кампании или журналу настоящей партии.
            let initial = build_combat_lab_state(Some(&config), &Sources::default()).map_err(super::super::super::setup_failure)?;
            let heroes = list(initial.get("players"));
            if heroes.len() != owners.len() {
                return Err(invalid_party());
            }
            let owners: Vec<(String, String)> = heroes.iter().zip(owners).map(|(hero, user)| (js::s(hero.get("id")), user)).collect();
            let mut battle = Battle::create(seed, initial, true)?;
            battle.consent_actors.retain(|id| owners.iter().any(|(hero, owner)| id == hero && !auto.contains(owner)));
            let shared = SharedBattle { battle, owners, auto, last_user: None };
            let result = shared.snapshot(&user_id, 0)?;
            sessions.borrow_mut().rooms.insert(room_id, shared);
            Ok(result)
        })).await.map_err(super::super::super::core_failure)?
    }

    pub(crate) async fn room_read(&self, room_id: String, user_id: String, after: Option<i64>) -> ApiResult<Value> {
        self.thread()?.call(move |sessions| Box::pin(async move {
            let sessions = sessions.borrow();
            let Some(shared) = sessions.rooms.get(&room_id) else { return Ok(Value::Null) };
            let from = shared.battle.history.partition_point(|frame| frame["index"].as_i64().is_some_and(|index| index <= after.unwrap_or(-1)));
            shared.snapshot(&user_id, from)
        })).await.map_err(super::super::super::core_failure)?
    }

    pub(crate) async fn room_step(&self, room_id: String, user_id: String, body: Value) -> ApiResult<Value> {
        self.thread()?.call(move |sessions| Box::pin(async move {
            let mut sessions = sessions.borrow_mut();
            let shared = sessions.rooms.get_mut(&room_id).filter(|shared| body["id"] == shared.battle.id)
                .ok_or_else(|| ApiError::coded(StatusCode::NOT_FOUND, "Бой не найден", "COMBAT_LAB_PLAY_NOT_FOUND"))?;
            let retry = shared.battle.last.as_ref().is_some_and(|(previous, _)| previous == &body);
            if retry && shared.last_user.as_deref() != Some(&user_id) {
                return Err(ApiError::coded(StatusCode::FORBIDDEN, "Повторить команду может только её отправитель", "ACTOR_FORBIDDEN"));
            }
            let command = &body["command"];
            let permitted = if shared.battle.withdraws(command) {
                shared.owners.iter().any(|(hero, owner)| command["actor_id"] == *hero && owner == &user_id)
            } else {
                shared.allowed(&user_id, body.get("command").is_none())
            };
            if !retry && !shared.battle.actor.is_null() && !permitted {
                return Err(ApiError::coded(StatusCode::FORBIDDEN, "Сейчас решение принимает другой участник", "ACTOR_FORBIDDEN"));
            }
            let from = shared.battle.apply(body)?;
            shared.last_user = Some(user_id.clone());
            shared.snapshot(&user_id, from)
        })).await.map_err(super::super::super::core_failure)?
    }

    pub(crate) async fn room_close(&self, room_id: String) -> ApiResult<Value> {
        if self.thread.get().is_none() {
            return Ok(Value::Null);
        }
        self.thread()?.call(move |sessions| Box::pin(async move {
            sessions.borrow_mut().rooms.remove(&room_id);
            Value::Null
        })).await.map_err(super::super::super::core_failure)
    }
}

impl SharedBattle {
    fn allowed(&self, user: &str, automatic: bool) -> bool {
        if automatic && self.battle.throw_pending() {
            return false;
        }
        self.owners.iter().any(|(hero, owner)| self.battle.actor == *hero && (user == owner || automatic && self.auto.contains(owner)))
    }

    fn snapshot(&self, user: &str, from: usize) -> ApiResult<Value> {
        let own: Vec<&str> = self.owners.iter().filter(|(_, owner)| owner == user).map(|(id, _)| id.as_str()).collect();
        let battle = &self.battle;
        let can_act = self.allowed(user, false);
        let mut view = if can_act || battle.actor.is_null() {
            battle.view.clone()
        } else {
            let source = &battle.view["mechanics"]["combat"]["reaction_window"]["source_actor_id"];
            let actor = if battle.throw_pending() && own.iter().any(|id| source == *id) {
                source.clone()
            } else {
                json!(own.first().copied().unwrap_or(SPECTATOR))
            };
            let loaded = battle.store.load(&battle.campaign, &LoadOptions::default()).map_err(|error| ApiError::internal(error.message))?;
            sk_projection::viewer_projection::combat_lab_state_for_player(&loaded.state, &player(&actor), &actor)
                .map_err(|error| ApiError::internal(error.message))?.ok_or_else(|| ApiError::internal("Нет проекции комнаты"))?
        };
        if let Some(options) = view.get_mut("mechanics").and_then(|m| m.get_mut("combat"))
            .and_then(|c| c.get_mut("throw_options")).and_then(Value::as_array_mut) {
            for option in options {
                if self.owners.iter().any(|(hero, owner)| option["target_id"] == *hero && self.auto.contains(owner)) {
                    option["range_feet"] = json!(0);
                    option["unavailable_reason"] = json!("У союзника включён автоход. Для согласия нужно ручное управление.");
                }
            }
        }
        let mut result = battle.snapshot_with_view(from, &view);
        result["heroIds"] = json!(own);
        result["canAct"] = json!(can_act);
        result["canAuto"] = json!(self.allowed(user, true));
        Ok(result)
    }
}

/// Общая запись для повтора — только события и фигуры, доступные зрителю.
/// Текст строится после фильтрации, чтобы не раскрыть скрытые броски и цели.
pub(in crate::routes::combat_lab::runner) fn public_frame(state: &Value, events: &[Value], index: i64) -> Try<Value> {
    let actor = json!(SPECTATOR);
    let viewer = player(&actor);
    let projected = campaign_state_for_viewer(Some(state), Some(&viewer), Some(&actor))
        .map_err(|error| Thrown { message: error.message, code: error.code })?
        .ok_or_else(|| Thrown::assertion("Нет проекции наблюдателя"))?;
    let events = mechanics_for_viewer(Some(&Value::Array(events.to_vec())), Some(&viewer), Some(&actor), Some(state))
        .map_err(|error| Thrown { message: error.message, code: error.code })?;
    let mut frame = frame_for_viewer(&projected, list(events.as_ref()), index, state);
    if let Some(actors) = frame["actors"].as_array_mut() {
        for entry in actors {
            entry["arsenal"] = json!([]);
            entry["resources"] = json!({});
            if entry["side"] == "enemy" {
                let alive = list(projected.get("enemies")).iter().any(|enemy| enemy["id"] == entry["id"] && enemy["alive"] != false);
                entry["hp"] = json!(if alive { 1 } else { 0 });
                entry["maxHp"] = json!(1);
                entry["healthHidden"] = json!(true);
            }
        }
    }
    Ok(frame)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config() -> Value {
        json!({
            "mapId":"open-courtyard",
            "party":[
                {"source":"class","classId":"fighter","level":3,"x":0,"y":0},
                {"source":"class","classId":"cleric","level":3,"x":0,"y":1}
            ],
            "enemies":[{"monsterId":"dnd_5e_2014:monster:goblin","x":8,"y":5}]
        })
    }

    #[tokio::test]
    async fn only_assigned_member_moves_and_retry_never_returns_another_players_view() {
        let play = Play::default();
        let id = String::from("room");
        let owners = vec![String::from("a"), String::from("b")];
        let mut bad = config();
        bad["party"][0] = json!({"source":"hero","campaignId":"SOURCE","heroId":"secret","x":0,"y":0});
        assert_eq!(play.room_start(id.clone(), bad, 1, owners.clone(), "a".into(), vec![]).await.unwrap_err().body["code"], "INVALID_COMBAT_LAB_OWNERS");
        let a = play.room_start(id.clone(), config(), 1, owners.clone(), "a".into(), vec![]).await.unwrap();
        let b = play.room_read(id.clone(), "b".into(), None).await.unwrap();
        assert_ne!(a["heroIds"], b["heroIds"]);
        assert_ne!(a["canAct"], b["canAct"]);
        for snapshot in [&a, &b] {
            let enemy = &snapshot["view"]["enemies"][0];
            assert_eq!(enemy["speed"], 30);
            assert_eq!(enemy["melee_reach_ft"], 5);
            assert_eq!(enemy["ranged_range_ft"], 320);
            for key in ["attack_profile", "action_profiles", "armor", "hp", "stat_block_id"] {
                assert!(enemy.get(key).is_none());
            }
        }
        assert!(a["frame"]["actors"].as_array().unwrap().iter().filter(|actor| actor["side"] == "enemy")
            .all(|actor| actor["healthHidden"] == true && actor["maxHp"] == 1 && actor["arsenal"] == json!([])));
        let (owner, other) = if a["canAct"] == true { ("a", "b") } else { ("b", "a") };
        let mut body = json!({"id":a["id"],"version":a["version"]});
        assert_eq!(play.room_step(id.clone(), other.into(), body.clone()).await.unwrap_err().status, StatusCode::FORBIDDEN);
        body["command"] = json!({"command_type":"EndTurn","actor_id":a["actorId"]});
        assert_eq!(play.room_step(id.clone(), other.into(), body.clone()).await.unwrap_err().status, StatusCode::FORBIDDEN);
        let after = play.room_step(id.clone(), owner.into(), body.clone()).await.unwrap();
        assert_eq!(play.room_step(id.clone(), owner.into(), body).await.unwrap(), after);
        let delta = play.room_read(id.clone(), other.into(), a["frame"]["index"].as_i64()).await.unwrap();
        assert_eq!(delta["frames"], after["frames"]);
        assert_ne!(delta["heroIds"], after["heroIds"]);
        let observer = play.room_read(id.clone(), "watch".into(), None).await.unwrap();
        assert_eq!(observer["heroIds"], json!([]));
        assert_eq!(observer["canAct"], false);
        assert_eq!(observer["canAuto"], false);
        let second = play.room_start(id.clone(), config(), 1, owners, other.into(), vec![owner.into()]).await.unwrap();
        assert_eq!(second["canAct"], false);
        assert_eq!(second["canAuto"], true);
        let mut order = json!({"id":second["id"],"version":second["version"],"command":{"command_type":"EndTurn","actor_id":second["actorId"]}});
        assert_eq!(play.room_step(id.clone(), other.into(), order.clone()).await.unwrap_err().status, StatusCode::FORBIDDEN);
        order.as_object_mut().unwrap().shift_remove("command");
        play.room_step(id.clone(), other.into(), order).await.unwrap();
        play.room_close(id.clone()).await.unwrap();
        assert!(play.room_read(id, owner.into(), None).await.unwrap().is_null());
    }
}
