//! Последствия на улице видны только в пределах обзора героя.
use super::{arr, viewer_for, EnemySight};
use serde_json::{json, Map, Value};
use sk_core::indexmap::IndexSet;
use sk_rules::geometry::stormberg::{magic::sees_world_cast, residents};

pub(super) fn position(state: &Value, actor: &Value, point: &Value) -> Option<Value> {
    sees_world_cast(state, actor.as_str()?, point, point).then(|| {
        json!({"x":point["x"],"z":point["z"],"floor":point["floor"].as_u64().unwrap_or(0),"location_id":point["location_id"]})
    })
}

pub(super) fn hits(
    public: &mut Map<String, Value>,
    entry: &Value,
    state: &Value,
    actor: &Value,
    sight: &EnemySight,
) {
    let hits: Vec<_> = arr(entry.get("worldHits")).iter().filter_map(|hit| {
        let id = hit["residentId"].as_str()?;
        if sight.conceals_position(id) || sight.heard.contains(id) { return None; }
        let world = position(state, actor, &hit["position"])?;
        Some(json!({"residentId":id,"damage":hit["damage"],"hp":hit["hp"],"dead":hit["dead"],"position":world}))
    }).collect();
    if !hits.is_empty() {
        public.insert("worldHits".into(), Value::Array(hits));
    }
}

pub(super) fn bystander(state: &Value, actor: &Value) -> bool {
    state["world_assault"].is_object()
        && !actor
            .as_str()
            .is_some_and(|id| state["mechanics"]["positions"][id].is_object())
}

/// После отхода тактическая карта и очередь принадлежат уже другой сцене.
/// У старой записи могло не быть маркера, но есть пострадавшие жители.
pub(super) fn hidden_start(event: &Value, state: &Value, actor: &Value) -> bool {
    if event["event_type"] != "CombatStarted" {
        return false;
    }
    let payload = &event["payload"];
    let origin = &payload["world_origin"];
    let residents = &state["mechanics"]["resident_vitals"];
    let street = origin["world_assault"] == true
        || (origin.is_object()
            && arr(payload.get("initiative"))
                .iter()
                .filter_map(|row| row["actor_id"].as_str())
                .any(|id| residents.get(id).is_some()));
    street
        && (!state["world_assault"].is_object()
            || bystander(state, actor)
            || origin["center"] != state["world_assault"]["site"]
            || (payload["combat_instance_id"].is_string()
                && payload["combat_instance_id"]
                    != state["mechanics"]["combat"]["combat_instance_id"]))
}

pub(super) fn origin(fields: &mut Map<String, Value>, state: &Value, actor: &Value) {
    if !state["world_assault"].is_object() {
        return;
    }
    if bystander(state, actor) {
        fields.shift_remove("world_origin");
    } else if let Some(origin) = fields
        .get_mut("world_origin")
        .and_then(Value::as_object_mut)
    {
        origin.retain(|key, _| matches!(key.as_str(), "version" | "center" | "originCell"));
        if let Some(point) = origin.get_mut("center").and_then(Value::as_object_mut) {
            point.retain(|key, _| matches!(key.as_str(), "x" | "z" | "floor" | "location_id"));
        }
    }
}

/// Администратор видит внутреннее окно реакции, но разрешение на урон
/// сохраняется исключительно в журнале сервера.
pub(super) fn redact_pending(value: &mut Value) {
    match value {
        Value::Object(fields) => {
            fields.shift_remove("world_assault_request");
            fields.values_mut().for_each(redact_pending);
        }
        Value::Array(values) => values.iter_mut().for_each(redact_pending),
        _ => {}
    }
}

/// Пленник отряда остаётся в отдельном реестре. Старый пост и боевые
/// координаты не дают права на обращение к уличной фигуре.
pub fn unavailable(state: &Value, id: &str) -> bool {
    (matches!(
        residents::vitals::captive_status(state, id),
        Some("held" | "handed_over" | "dead")
    ) || state["mechanics"]["resting"][id]["reason"] == "knockout")
        && residents::vitals::by_id(state, id).is_some()
}

fn visible_post(state: &Value, actor: &Value, user: Option<&Value>, id: &str) -> Option<Value> {
    let viewer = viewer_for(Some(state), user, actor);
    if arr(state.get("enemies"))
        .iter()
        .chain(arr(state["social"].get("npcs")))
        .any(|npc| {
            npc["id"] == id
                && !sk_tactics::security::survives_projection(
                    npc,
                    Some(&viewer),
                    Some(&super::for_narrator()),
                )
        })
    {
        return None;
    }
    if sk_core::game::has_condition(state, id, "hidden")
        || sk_rules::spells::visibility::unseen(state, actor.as_str()?, id)
    {
        return None;
    }
    let post = residents::post_position(state, id)?;
    position(state, actor, &post)
}

pub(super) fn project(room: &mut Value, state: &Value, actor: &Value, user: Option<&Value>) {
    if let Some(fields) = room.as_object_mut() {
        fields.shift_remove("world_assault");
        fields.shift_remove("world_assault_request");
        fields.shift_remove("worldBystander");
        fields.shift_remove("worldResidents");
        fields.shift_remove("worldResidentPauses");
        fields.shift_remove("worldUnavailableResidents");
        fields.shift_remove("worldScorches");
    }
    if let Some(mechanics) = room.get_mut("mechanics").and_then(Value::as_object_mut) {
        mechanics.shift_remove("resident_vitals");
        mechanics.shift_remove(residents::conversation::KEY);
        mechanics.shift_remove("world_scorches");
    }
    if let Some(combat) = room
        .pointer_mut("/mechanics/combat")
        .and_then(Value::as_object_mut)
    {
        origin(combat, state, actor);
        for key in ["reaction_window", "readied"] {
            if let Some(pending) = combat.get_mut(key) {
                redact_pending(pending);
            }
        }
    }
    if bystander(state, actor) {
        if let Some(id) = actor.as_str() {
            let world = &state["world_assault"]["positions"][id]["world"];
            if world["x"].is_number()
                && world["z"].is_number()
                && world["location_id"] == state["scene"]["location_id"]
            {
                room["worldBystander"] = json!({"x":world["x"],"z":world["z"],"floor":world["floor"].as_u64().unwrap_or(0),"location_id":world["location_id"]});
            }
        }
    }
    let raw = &state["mechanics"];
    if raw[residents::conversation::KEY].is_object() {
        let pauses=residents::conversation::visible(state,sk_core::clock::now_ms() as u64, |id| {
            visible_post(state,actor,user,id).is_some()
        });
        if !pauses.is_empty(){room["worldResidentPauses"]=Value::Array(pauses);}
    }
    // Старые сохранения могут содержать пленного без записи в реестре ОЗ.
    // Место захвата, дальнейшую судьбу и координаты пленного на карту не выдаём.
    let vitals = raw["resident_vitals"].as_object();
    let ids: IndexSet<&str> = vitals
        .into_iter()
        .flat_map(|map| map.keys().map(String::as_str))
        .chain(
            arr(state["captives"].get("captives"))
                .iter()
                .filter_map(|row| row["npc_id"].as_str()),
        )
        .collect();
    if !ids.is_empty() {
        let sight = EnemySight::new(state, &viewer_for(Some(state), user, actor));
        let mut visible = Vec::new();
        let mut unavailable = Vec::new();
        for id in ids {
            let data = &raw["resident_vitals"][id];
            let status = residents::vitals::captive_status(state, id);
            if self::unavailable(state, id) {
                if let Some(fields) = room.get_mut("mechanics").and_then(Value::as_object_mut) {
                    for key in ["positions", "resources", "movement", "resting"] {
                        if let Some(records) = fields.get_mut(key).and_then(Value::as_object_mut) {
                            records.shift_remove(id);
                        }
                    }
                }
                for path in ["/scene_npcs", "/social/npcs"] {
                    if let Some(npcs) = room.pointer_mut(path).and_then(Value::as_array_mut) {
                        npcs.retain(|npc| npc["id"] != id);
                    }
                }
                if visible_post(state, actor, user, id).is_some() {
                    unavailable.push(json!(id));
                }
                continue;
            }
            if arr(state.get("enemies"))
                .iter()
                .any(|enemy| enemy["world_resident"] == true && enemy["id"] == id)
            {
                continue;
            }
            if status == Some("released") && data["dead"] != true {
                let Some(profile) = residents::vitals::by_id(state, id) else {
                    continue;
                };
                if let Some(positions) = room
                    .pointer_mut("/mechanics/positions")
                    .and_then(Value::as_object_mut)
                {
                    positions.shift_remove(id);
                }
                let Some(point) = visible_post(state, actor, user, id) else {
                    continue;
                };
                visible.push(json!({"id":id,"hp":profile["hp"],"maxHp":profile["max_hp"],"dead":false,"position":point}));
                continue;
            }
            if !data.is_object() || sight.conceals_position(id) {
                continue;
            }
            let Some(point) = position(state, actor, &data["world"]) else {
                continue;
            };
            visible.push(json!({"id":id,"hp":data["hp"],"maxHp":data["max_hp"],"dead":data["dead"],"position":point}));
        }
        if !visible.is_empty() {
            room["worldResidents"] = Value::Array(visible);
        }
        if !unavailable.is_empty() {
            room["worldUnavailableResidents"] = Value::Array(unavailable);
        }
    }
    let traces: Vec<_> = arr(raw.get("world_scorches"))
        .iter()
        .filter_map(|trace| {
            let mut point = position(state, actor, &trace["world"])?;
            point["id"] = trace["id"].clone();
            point["radiusFeet"] = trace["radius_feet"].clone();
            Some(point)
        })
        .collect();
    if !traces.is_empty() {
        room["worldScorches"] = Value::Array(traces);
    }
}
