//! Внутренний префикс экземпляра раскрывает происхождение даже после
//! удаления origin. Чужой предмет получает стабильный ключ для отображения.
//! Команды владельца и торговые предложения используют настоящий ключ.
use serde_json::{Map, Value};
use sk_core::hash::sha256_hex;

fn display_id(state: &Value, id: &str) -> Option<String> {
    if !id.starts_with("stolen:") {
        return None;
    }
    let room = state["sessionCode"].as_str().unwrap_or_default();
    Some(format!("item:{}", &sha256_hex(format!("{room}\0{id}"))[..24]))
}

fn reference(state: &Value, value: Option<&mut Value>) {
    let Some(Value::String(id)) = value else { return };
    if let Some(public) = display_id(state, id) {
        *id = public;
    }
}

fn item(state: &Value, value: &mut Value) {
    let Some(fields) = value.as_object_mut() else { return };
    for key in ["id", "item_id", "item_instance_id", "itemInstanceId"] {
        reference(state, fields.get_mut(key));
    }
    if fields.get("origin").is_some_and(|origin| origin == "stolen") {
        fields.shift_remove("origin");
    }
}

pub(super) fn room(room: &mut Value, state: &Value, viewer: &str) {
    for player in room.get_mut("players").and_then(Value::as_array_mut).into_iter().flatten() {
        if !viewer.is_empty() && player["id"] == viewer {
            continue;
        }
        for entry in player.get_mut("inventory").and_then(Value::as_array_mut).into_iter().flatten() {
            item(state, entry);
        }
    }
    for key in ["battleLog", "economyLog"] {
        for entry in room.get_mut(key).and_then(Value::as_array_mut).into_iter().flatten() {
            if viewer.is_empty() || entry["actorId"] != viewer {
                reference(state, entry.get_mut("itemId"));
            }
        }
    }
    if let Some(owners) = room.pointer_mut("/mechanics/item_appraisals").and_then(Value::as_object_mut) {
        for (owner, registry) in owners {
            if owner == viewer { continue; }
            if let Some(items) = registry.as_object_mut() {
                let aliases: Vec<_> = items.keys().filter_map(|id| Some((id.clone(), display_id(state, id)?))).collect();
                for (id, public) in aliases {
                    if let Some(mut appraisal) = items.shift_remove(&id) {
                        reference(state, appraisal.get_mut("item_id"));
                        items.insert(public, appraisal);
                    }
                }
            }
        }
    }
    if let Some(owners) = room.pointer_mut("/mechanics/conditions").and_then(Value::as_object_mut) {
        for (owner, conditions) in owners {
            for entry in conditions.as_array_mut().into_iter().flatten() {
                let source = entry["source_actor"].as_str().unwrap_or(owner);
                if viewer.is_empty() || source != viewer {
                    reference(state, entry.get_mut("source_item_id"));
                }
            }
        }
    }
}

pub(super) fn event(payload: &mut Map<String, Value>, state: &Value, event: &Map<String, Value>, viewer: &str) {
    let owner = event.get("actor_id").and_then(Value::as_str);
    if viewer.is_empty() || owner != Some(viewer) {
        for key in ["item_id", "source_item_id", "item_instance_id"] {
            reference(state, payload.get_mut(key));
        }
    }
    let recipient = payload.get("to_actor_id").and_then(Value::as_str).or(owner);
    if viewer.is_empty() || recipient != Some(viewer) {
        if let Some(entry) = payload.get_mut("item") {
            item(state, entry);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn foreign_references_agree_and_never_change_command_ids_or_prose() {
        let state = json!({"sessionCode":"EXAMPLE"});
        let raw = "stolen:loot:1";
        let original = json!({
            "players":[{"id":"a","inventory":[{"id":raw,"origin":"stolen","equipped":true},{"id":"ordinary","name":raw}]}],
            "battleLog":[{"actorId":"a","itemId":raw}],
            "mechanics":{"conditions":{"a":[{"source_item_id":raw}]},
                "item_appraisals":{"a":{(raw):{"item_id":raw}}}}
        });
        let mut own = original.clone();
        room(&mut own, &state, "a");
        assert_eq!(own, original);
        let mut other = original.clone();
        room(&mut other, &state, "b");
        let inventory = &other["players"][0]["inventory"];
        let shown = inventory[0]["id"].as_str().unwrap();
        assert!(!shown.contains("stolen"));
        assert!(inventory[0].get("origin").is_none());
        assert_eq!(inventory[0]["equipped"], true);
        assert_eq!(inventory[1], original["players"][0]["inventory"][1]);
        assert_eq!(other["battleLog"][0]["itemId"], shown);
        assert_eq!(other["mechanics"]["conditions"]["a"][0]["source_item_id"], shown);
        assert_eq!(other["mechanics"]["item_appraisals"]["a"][shown]["item_id"], shown);
        let copy = other.clone();
        room(&mut other, &state, "b");
        assert_eq!(other, copy);
    }

    #[test]
    fn transfer_uses_real_destination_id_only_for_the_recipient() {
        let state = json!({"sessionCode":"EXAMPLE"});
        let event_data = json!({"actor_id":"a"});
        let payload = json!({"item_id":"stolen:one","to_actor_id":"b","item":{"id":"stolen:one:transfer:2","origin":"stolen"}});
        for viewer in ["a","b","third"] {
            let mut projected = payload.as_object().unwrap().clone();
            event(&mut projected, &state, event_data.as_object().unwrap(), viewer);
            assert_eq!(projected["item_id"] == payload["item_id"], viewer == "a");
            assert_eq!(projected["item"]["id"] == payload["item"]["id"], viewer == "b");
            assert_eq!(projected["item"].get("origin").is_some(), viewer == "b");
        }
    }
}
