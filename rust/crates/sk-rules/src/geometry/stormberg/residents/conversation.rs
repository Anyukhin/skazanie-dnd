//! Останавливаем на маршруте только собеседника. Время в журнале задаёт
//! сервер. Часы кампании по-прежнему определяют смену, этаж и допуск.
use super::{patrol, CATALOG};
use serde_json::{json, Value};
use sk_core::Event;

pub const BEGIN: &str = "ResidentConversationStarted";
pub const END: &str = "ResidentConversationEnded";
pub const TTL_MS: u64 = 75_000;
pub const KEY: &str = "resident_dialogues";

pub fn moving(id: &str) -> bool {
    CATALOG
        .as_ref()
        .is_ok_and(|c| c.records.get(id).is_some_and(|r| !super::has_fixed_post(r)))
}

pub fn current<'a>(state: &'a Value, id: &str, now: u64) -> Option<&'a Value> {
    let p = &state["mechanics"][KEY][id];
    (p["held_at"].as_u64()? <= now
        && now < p["expires_at"].as_u64()?
        && p["location_id"] == state["scene"]["location_id"]
        && !sk_core::game::combat_active(state))
    .then_some(p)
}

pub(super) fn held_at(state: &Value, id: &str, now: u64) -> Option<u64> {
    current(state, id, now)?["held_at"].as_u64()
}

pub fn public(id: &str, p: &Value) -> Value {
    json!({"id":id,"heldAt":p["held_at"],"expiresAt":p["expires_at"]})
}

pub fn visible(state: &Value, now: u64, can_see: impl Fn(&str) -> bool) -> Vec<Value> {
    patrol::at(now, || {
        state["mechanics"][KEY]
            .as_object()
            .into_iter()
            .flat_map(|m| m.keys())
            .filter_map(|id| {
                let p = current(state, id, now)?;
                super::active_position(state, id)?;
                can_see(id).then(|| public(id, p))
            })
            .collect()
    })
}

pub(crate) fn apply(state: &mut Value, event: &Event) {
    let kind = event.event_type.as_str();
    if kind != BEGIN && !state["mechanics"][KEY].is_object() {
        return;
    }
    let payload = &event.payload;
    let actor = event.actor_id.as_deref().unwrap_or_default();
    let id = event
        .target_ids
        .first()
        .map(String::as_str)
        .unwrap_or_default();
    if kind == BEGIN && payload["schema_version"] == 1 && moving(id) {
        let map = sk_core::js::object_mut(&mut state["mechanics"], KEY);
        map.retain(|_, p| {
            p["actor_id"] != actor && p["expires_at"].as_u64() > payload["held_at"].as_u64()
        });
        map.insert(id.to_owned(), payload.clone());
    }
    let Some(entries) = state["mechanics"][KEY].as_object() else {
        return;
    };
    let remove: Vec<_> = entries
        .iter()
        .filter(|(npc, p)| {
            let owner = p["actor_id"].as_str().unwrap_or_default();
            sk_core::game::combat_active(state)
                || p["location_id"] != state["scene"]["location_id"]
                || !sk_core::game::player_actor(state, owner)
                    .is_some_and(sk_core::game::is_living_actor)
                || matches!(kind, "ActorWalkAdjusted" | "ActorMoved")
                    && (actor == owner || event.target_ids.iter().any(|a| a == owner))
                || kind == END
                    && **npc == id
                    && p["session"] == payload["session"]
                    && owner == actor
                || kind == "ResidentDamaged" && payload["target_id"] == npc.as_str()
                || !CATALOG.as_ref().is_ok_and(|c| {
                    c.records
                        .get(*npc)
                        .is_some_and(|r| r.available(state).is_ok())
                })
        })
        .map(|(npc, _)| npc.clone())
        .collect();
    let map = state["mechanics"][KEY].as_object_mut().unwrap();
    for npc in remove {
        map.shift_remove(&npc);
    }
    if kind == "WorldConversationRecorded" {
        if let Some(p) = map
            .get_mut(id)
            .filter(|p| p["actor_id"] == actor && p["session"] == payload["dialogue_session"])
        {
            if let Some(expiry) = payload["dialogue_expires_at"].as_u64() {
                p["expires_at"] = json!(expiry);
            }
        }
    }
    if map.is_empty() {
        state["mechanics"]
            .as_object_mut()
            .unwrap()
            .shift_remove(KEY);
    }
}

#[test]
fn helga_waits_for_the_question_but_other_passers_keep_walking() {
    use super::{active_position, nearby_at};
    use crate::geometry::stormberg::magic;
    let id = "astohan-stormberg-palace-0-resident-11";
    let other = "astohan-stormberg-house-54-resident-0";
    // Моменты из воспроизведения HTTP. За секунду Хельга ушла с 2,50 до 3,75 м.
    let now = 1_797_688_814_912_u64;
    let mut state = json!({"scene":{"location_id":"astohan-stormberg"},
        "players":[{"id":"hero","hp":20,"maxHp":20}],"partyMemberIds":["hero"],"activePlayerId":"hero",
        "mechanics":{"positions":{"hero":{"x":1,"y":1,"world":{"x":1108,"z":203,"location_id":"astohan-stormberg"}}}}});
    let at = |s: &Value, who: &str, t: u64| patrol::at(t, || active_position(s, who).unwrap());
    let first = at(&state, id, now);
    let next = now + 1024;
    assert!(nearby_at(&state, "hero", id, now as i64).is_ok());
    assert!(nearby_at(&state, "hero", id, next as i64).is_err());
    let start = Event {
        event_type: BEGIN.to_owned(),
        actor_id: Some("hero".to_owned()),
        target_ids: vec![id.to_owned()],
        payload: json!({"schema_version":1,"location_id":"astohan-stormberg","held_at":now,"expires_at":now+TTL_MS,"actor_id":"hero","session":"a"}),
        ..Default::default()
    };
    let free = state.clone();
    apply(&mut state, &start);
    assert!(nearby_at(&state, "hero", id, next as i64).is_ok());
    assert_eq!(at(&state, id, next), first);
    assert_eq!(at(&state, other, next), at(&free, other, next));
    assert!(magic::hits(&first, &at(&state, id, next), 1., false));
    assert!(!magic::hits(&first, &at(&free, id, next), 1., false));
    assert_eq!(at(&state, id, now + TTL_MS - 1), first);
    assert_eq!(at(&state, id, now + TTL_MS), at(&free, id, now + TTL_MS));
    assert!(visible(&state, now + TTL_MS, |_| true).is_empty());
    assert!(visible(&state, next, |_| false).is_empty());
    for trigger in [
        "ActorWalkAdjusted",
        "CombatStarted",
        "ResidentDamaged",
        "SceneAdvanced",
        END,
    ] {
        let mut released = state.clone();
        let mut event = start.clone();
        event.event_type = trigger.to_owned();
        match trigger {
            "CombatStarted" => released["mechanics"]["combat"]["active"] = json!(true),
            "SceneAdvanced" => released["scene"]["location_id"] = json!("astohan-mittlayd"),
            "ResidentDamaged" => event.payload["target_id"] = json!(id),
            _ => {}
        }
        apply(&mut released, &event);
        assert!(released["mechanics"].get(KEY).is_none(), "{trigger}");
    }
}
