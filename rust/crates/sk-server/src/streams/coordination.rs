//! Короткие сигналы отряда. Только адресный опрос, без журнала и SSE.
//! Один синхронный шаг ядра повторно проверяет права и возвращает свежий срез.
use super::{ApiError, GameCore};
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sk_story::campaign_dialogues as dialogue;
use std::collections::HashMap;
use uuid::Uuid;

const TTL: i64 = 120_000;

#[derive(Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Answer {
    Coming,
    Later,
    Decline,
}

#[derive(Deserialize, PartialEq)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
enum Action {
    City {},
    Dialogue {},
    Invite {
        building_id: String,
    },
    Reply {
        id: String,
        answer: Answer,
    },
    Cancel {
        id: String,
    },
    Ask {
        npc_id: String,
        helper_id: String,
    },
    Suggest {
        id: String,
        option_id: Option<String>,
    },
    Dismiss {
        id: String,
    },
}

pub(crate) struct Request {
    actor: String,
    key: Option<String>,
    action: Action,
}

fn forbidden() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "Сигнал недоступен")
}

impl Request {
    pub(crate) fn parse(mut body: Value) -> Result<Self, ApiError> {
        let bad = || ApiError::new(StatusCode::BAD_REQUEST, "Неверный формат сигнала");
        let fields = body.as_object_mut().ok_or_else(bad)?;
        let actor = fields
            .remove("actor_id")
            .and_then(|v| v.as_str().map(str::to_owned))
            .ok_or_else(bad)?;
        let raw_key = fields.remove("request_id");
        if fields.get("action") == Some(&json!("suggest")) && !fields.contains_key("option_id") {
            return Err(bad());
        }
        let action: Action = serde_json::from_value(body).map_err(|_| bad())?;
        let key = if matches!(action, Action::City {} | Action::Dialogue {}) {
            if raw_key.is_some() {
                return Err(bad());
            }
            None
        } else {
            Some(
                raw_key
                    .as_ref()
                    .and_then(Value::as_str)
                    .filter(|k| !k.trim().is_empty() && k.len() <= 128)
                    .ok_or_else(bad)?
                    .to_owned(),
            )
        };
        Ok(Self { actor, key, action })
    }
}

struct Invitation {
    id: String,
    actor: String,
    session: String,
    building: String,
    until: i64,
    answers: HashMap<String, (String, Answer)>,
}

struct Advice {
    id: String,
    actor: String,
    session: String,
    helper: String,
    helper_user: String,
    helper_session: Option<String>,
    npc: String,
    options: Vec<String>,
    choice: Option<String>,
    progress: Value,
    until: i64,
}

#[derive(Default)]
struct Channel {
    place: Value,
    invites: Vec<Invitation>,
    advice: Vec<Advice>,
    seen: HashMap<(String, String), (i64, String, Action)>,
}

#[derive(Default)]
pub(super) struct Registry(HashMap<String, Channel>);

impl Registry {
    pub(super) fn logout(&mut self, session: &str) {
        for room in self.0.values_mut() {
            room.invites.retain_mut(|i| {
                i.answers.retain(|_, (key, _)| key != session);
                i.session != session
            });
            room.advice
                .retain(|a| a.session != session && a.helper_session.as_deref() != Some(session));
            room.seen.retain(|(key, _), _| key != session);
        }
    }

    pub(super) fn update_scene(&mut self, campaign: &str, state: Option<&Value>) {
        let Some(room) = self.0.get_mut(campaign) else {
            return;
        };
        let Some(state) = state else {
            self.0.remove(campaign);
            return;
        };
        let place = json!([state["scene"]["location_id"], state["scene"]["location"]]);
        if room.place != place
            || sk_core::game::combat_active(state)
            || crate::routes::table::waiting(state)
        {
            room.invites.clear();
            room.advice.clear();
            room.place = place;
        }
        room.advice
            .retain(|a| a.progress == progress(state, &a.actor, &a.npc));
    }

    fn expire(&mut self, now: i64) {
        self.0.retain(|_, room| {
            room.invites.retain(|i| i.until > now);
            room.advice.retain(|a| a.until > now);
            room.seen.retain(|_, (until, _, _)| *until > now);
            !room.seen.is_empty() || !room.invites.is_empty() || !room.advice.is_empty()
        });
    }
}

// Общедоступные вывески из tools/open-world/buildings.ts. Координаты, подпись
// и произвольные объекты клиент передать не может.
fn known(state: &Value, actor: &str, building: &str) -> bool {
    if dialogue::awaits_departure(state, actor) {
        return false;
    }
    match state["scene"]["location_id"].as_str() {
        Some("astohan-stormberg") => matches!(
            building,
            "astohan-stormberg-palace-0"
                | "astohan-stormberg-court-1"
                | "astohan-stormberg-tavern-3"
                | "astohan-stormberg-temple-4"
        ),
        Some("astohan-mittlayd") => matches!(
            building,
            "astohan-mittlayd-tavern-0"
                | "astohan-mittlayd-shop-1"
                | "astohan-mittlayd-forge-2"
                | "astohan-mittlayd-hall-3"
        ),
        _ => false,
    }
}

fn progress(state: &Value, actor: &str, npc: &str) -> Value {
    if let Some(dialogue) = dialogue::dialogue_for(state, Some(&json!(npc))) {
        return state["dialogues"][&dialogue.id].clone();
    }
    state["worldConversations"]
        .as_array()
        .into_iter()
        .flatten()
        .rev()
        .find(|row| row["hero_id"] == actor && row["npc_id"] == npc)
        .map(|row| row["id"].clone())
        .unwrap_or_default()
}

// Для общей реплики совпадают и ключ, и слова. Персональные прогнозы
// проверок, текст запроса и сырой прогресс из комнаты не передаются.
fn shared(state: &Value, actor: &str, helper: &str, npc: &str, now: i64) -> Vec<String> {
    use sk_rules::geometry::stormberg::residents;
    let left = dialogue::scene_dialogues_for_viewer(state, Some(&json!(actor)));
    if let Some(options) = left[npc]["options"].as_array() {
        let right = dialogue::scene_dialogues_for_viewer(state, Some(&json!(helper)));
        let others = right[npc]["options"].as_array();
        return options
            .iter()
            .filter(|item| {
                item["id"] != "depart"
                    && others.is_some_and(|list| {
                        list.iter().any(|other| {
                            other["id"] == item["id"] && other["label"] == item["label"]
                        })
                    })
            })
            .filter_map(|item| item["id"].as_str().map(str::to_owned))
            .collect();
    }
    if [actor, helper]
        .iter()
        .all(|id| residents::nearby_at(state, id, npc, now).is_ok())
    {
        return vec!["world-intro".into(), "world-thanks".into()];
    }
    Vec::new()
}

pub(crate) fn handle(
    core: &GameCore,
    session: String,
    campaign: &str,
    request: Request,
) -> Result<Value, ApiError> {
    let live = core.streams.live().ok_or_else(forbidden)?;
    let now = live.now();
    let mut registry = live.coordination.borrow_mut();
    registry.expire(now);
    let mut keys = vec![session.clone()];
    if let Some(channel) = registry.0.get(campaign) {
        for i in &channel.invites {
            keys.push(i.session.clone());
            keys.extend(i.answers.values().map(|(key, _)| key.clone()));
        }
        for a in &channel.advice {
            keys.push(a.session.clone());
            keys.extend(a.helper_session.iter().cloned());
        }
    }
    keys.sort();
    keys.dedup();
    let users = live.accounts.users_for_session_keys(&keys)?;
    let owner = |key: &str, id: &str| {
        users
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, user)| user)
            .filter(|user| {
                crate::access::campaign_membership(user, campaign).is_some_and(|m| {
                    m["status"] != "revoked"
                        && m["heroIds"]
                            .as_array()
                            .is_some_and(|ids| ids.iter().any(|v| v == id))
                })
            })
    };
    let Request { actor, key, action } = request;
    let user = owner(&session, &actor).ok_or_else(forbidden)?;
    let room = crate::room::get_room(core, campaign)?;
    let state = room.state.as_ref().ok_or_else(forbidden)?;
    let party = crate::access::party_hero_ids(state);
    let living = |id: &str| {
        party.iter().any(|v| v == id)
            && sk_core::game::player_actor(state, id).is_some_and(|p| {
                p["characterSetupRequired"] != true && sk_core::game::is_living_actor(p)
            })
    };
    let valid = |id: &str, key: &str| living(id) && owner(key, id).is_some();
    if state["sessionCode"] != campaign || !living(&actor) || crate::routes::table::waiting(state) {
        return Err(forbidden());
    }
    registry.0.entry(campaign.to_owned()).or_default();
    registry.update_scene(campaign, Some(state));
    let channel = registry.0.get_mut(campaign).ok_or_else(forbidden)?;
    let city = matches!(
        action,
        Action::City {} | Action::Invite { .. } | Action::Reply { .. } | Action::Cancel { .. }
    );
    if sk_core::game::combat_active(state) && key.is_some() {
        return Err(forbidden());
    }
    if city {
        channel.invites.retain_mut(|i| {
            i.answers
                .retain(|id, (key, _)| valid(id, key) && known(state, id, &i.building));
            valid(&i.actor, &i.session) && known(state, &i.actor, &i.building)
        });
    }
    let members = if !city && (!channel.advice.is_empty() || matches!(action, Action::Ask { .. })) {
        live.accounts.list_campaign_memberships(campaign)?
    } else {
        Vec::new()
    };
    let helper_user = |id: &str| {
        members
            .iter()
            .find(|m| {
                m["heroIds"]
                    .as_array()
                    .is_some_and(|ids| ids.iter().any(|v| v == id))
            })
            .and_then(|m| m["userId"].as_str())
    };
    if !city {
        channel.advice.retain(|a| {
            valid(&a.actor, &a.session)
                && living(&a.helper)
                && helper_user(&a.helper) == Some(&a.helper_user)
                && a.helper_session
                    .as_ref()
                    .is_none_or(|key| valid(&a.helper, key))
                && a.options == shared(state, &a.actor, &a.helper, &a.npc, now)
        });
    }
    if let Some(request_id) = key {
        let receipt = (session.clone(), request_id);
        if let Some((_, previous_actor, previous_action)) = channel.seen.get(&receipt) {
            if previous_actor != &actor || previous_action != &action {
                return Err(ApiError::coded(
                    StatusCode::CONFLICT,
                    "Ключ уже использован для другого сигнала",
                    "IDEMPOTENCY_CONFLICT",
                ));
            }
        } else {
            let until = now + TTL;
            match &action {
                Action::Invite { building_id } if known(state, &actor, building_id) => {
                    channel.invites.retain(|i| i.actor != actor);
                    channel.invites.push(Invitation {
                        id: Uuid::new_v4().to_string(),
                        actor: actor.clone(),
                        session: session.clone(),
                        building: building_id.clone(),
                        until,
                        answers: HashMap::new(),
                    });
                }
                Action::Reply { id, answer } => {
                    let i = channel
                        .invites
                        .iter_mut()
                        .find(|i| {
                            &i.id == id && i.actor != actor && known(state, &actor, &i.building)
                        })
                        .ok_or_else(forbidden)?;
                    i.answers.insert(actor.clone(), (session.clone(), *answer));
                }
                Action::Cancel { id } => {
                    let index = channel
                        .invites
                        .iter()
                        .position(|i| &i.id == id && i.actor == actor && i.session == session)
                        .ok_or_else(forbidden)?;
                    channel.invites.remove(index);
                }
                Action::Ask { npc_id, helper_id } if helper_id != &actor && living(helper_id) => {
                    let helper = helper_user(helper_id).ok_or_else(forbidden)?;
                    if user["id"] == helper {
                        return Err(forbidden());
                    }
                    let options = shared(state, &actor, helper_id, npc_id, now);
                    if options.is_empty() {
                        return Err(forbidden());
                    }
                    channel.advice.retain(|a| a.actor != actor);
                    channel.advice.push(Advice {
                        id: Uuid::new_v4().to_string(),
                        actor: actor.clone(),
                        session: session.clone(),
                        helper: helper_id.clone(),
                        helper_user: helper.to_owned(),
                        helper_session: None,
                        npc: npc_id.clone(),
                        options,
                        progress: progress(state, &actor, npc_id),
                        choice: None,
                        until,
                    });
                }
                Action::Suggest { id, option_id } => {
                    let a = channel
                        .advice
                        .iter_mut()
                        .find(|a| {
                            &a.id == id
                                && a.helper == actor
                                && user["id"] == a.helper_user
                                && a.helper_session.as_ref().is_none_or(|key| key == &session)
                        })
                        .ok_or_else(forbidden)?;
                    if option_id.as_ref().is_some_and(|id| !a.options.contains(id)) {
                        return Err(forbidden());
                    }
                    a.choice = option_id.clone();
                    a.helper_session = Some(session.clone());
                }
                Action::Dismiss { id } => {
                    let index = channel
                        .advice
                        .iter()
                        .position(|a| &a.id == id && a.visible_to(&actor, &session, user))
                        .ok_or_else(forbidden)?;
                    channel.advice.remove(index);
                }
                _ => return Err(forbidden()),
            }
            channel
                .seen
                .insert(receipt, (now + TTL * 2, actor.clone(), action));
        }
    }
    if city {
        let mut invitations = Vec::new();
        for i in &channel.invites {
            if !known(state, &actor, &i.building) || (actor == i.actor && i.session != session) {
                continue;
            }
            let answers: HashMap<_, _> = i
                .answers
                .iter()
                .filter(|(id, _)| actor == i.actor || *id == &actor)
                .map(|(id, (_, answer))| (id, answer))
                .collect();
            invitations.push(json!({
                "id":i.id, "actor_id":i.actor, "building_id":i.building,
                "expires_in_ms":i.until-now, "answers":answers
            }));
        }
        return Ok(json!({"invitations":invitations}));
    }
    let mut requests = Vec::new();
    for a in &mut channel.advice {
        if !a.visible_to(&actor, &session, user) {
            continue;
        }
        if a.helper == actor {
            a.helper_session = Some(session.clone())
        }
        requests.push(json!({
            "id":a.id, "actor_id":a.actor, "helper_id":a.helper, "npc_id":a.npc,
            "option_ids":a.options, "option_id":a.choice, "expires_in_ms":a.until-now
        }));
    }
    Ok(json!({"requests":requests}))
}

impl Advice {
    fn visible_to(&self, actor: &str, session: &str, user: &Value) -> bool {
        (self.actor == actor && self.session == session)
            || (self.helper == actor
                && user["id"] == self.helper_user
                && self
                    .helper_session
                    .as_deref()
                    .is_none_or(|key| key == session))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn registry() -> Registry {
        let mut registry = Registry::default();
        let channel = registry.0.entry("A".into()).or_default();
        channel.place = json!(["astohan-stormberg", "Штормберг"]);
        channel.invites.push(Invitation {
            id: "1".into(),
            actor: "anna".into(),
            session: "first".into(),
            building: "astohan-stormberg-court-1".into(),
            until: TTL,
            answers: HashMap::from([("boris".into(), ("second".into(), Answer::Coming))]),
        });
        channel.seen.insert(
            ("first".into(), "call".into()),
            (
                2 * TTL,
                "anna".into(),
                Action::Invite {
                    building_id: "astohan-stormberg-court-1".into(),
                },
            ),
        );
        registry
    }

    #[test]
    fn expiration_keeps_receipt_but_never_extends_signal() {
        let mut signals = registry();
        signals.expire(TTL - 1);
        assert_eq!(signals.0["A"].invites.len(), 1);
        signals.expire(TTL);
        assert!(signals.0["A"].invites.is_empty());
        assert_eq!(signals.0["A"].seen.len(), 1);
        signals.expire(2 * TTL);
        assert!(signals.0.is_empty());
    }

    #[test]
    fn logout_scene_and_combat_invalidate_the_right_signals() {
        let mut signals = registry();
        signals.logout("second");
        assert!(signals.0["A"].invites[0].answers.is_empty());
        signals.logout("first");
        assert!(signals.0["A"].invites.is_empty());
        let mut state = json!({"scene":{"location":"Штормберг","location_id":"astohan-stormberg"}});
        let mut signals = registry();
        signals.update_scene("A", Some(&state));
        assert_eq!(signals.0["A"].invites.len(), 1);
        state["mechanics"] = json!({"combat":{"active":true}});
        signals.update_scene("A", Some(&state));
        assert!(signals.0["A"].invites.is_empty());
        let mut signals = registry();
        state["mechanics"] = json!({});
        state["scene"]["location_id"] = json!("astohan-mittlayd");
        signals.update_scene("A", Some(&state));
        assert!(signals.0["A"].invites.is_empty());
    }

    #[test]
    fn public_buildings_are_scoped_to_the_current_town() {
        let mut state = json!({"scene":{"location_id":"astohan-stormberg"}});
        assert!(known(&state, "anna", "astohan-stormberg-court-1"));
        assert!(!known(&state, "anna", "astohan-stormberg-house-99"));
        state["scene"]["location_id"] = json!("astohan-mittlayd");
        assert!(!known(&state, "anna", "astohan-stormberg-court-1"));
        assert!(known(&state, "anna", "astohan-mittlayd-hall-3"));
    }
}
