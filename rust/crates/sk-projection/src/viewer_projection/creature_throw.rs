//! Оценку броска получает только герой, чей ход сейчас идёт.
use super::{arr, viewer_for, EnemySight};
use serde_json::{json, Value};
use sk_core::game;

pub(super) fn options(state: &Value, room: &mut Value, actor: &Value, owner: Option<&Value>) {
    let Some(source) = actor.as_str() else { return };
    if !game::combat_active(state)
        || !game::combat(state)["reaction_window"].is_null()
        || !arr(owner.and_then(|m| m.get("heroIds"))).contains(actor)
        || game::active_actor(state).as_deref() != Some(source)
    {
        return;
    }
    let items = sk_rules::throw_item::options(state, source);
    if !items.is_empty() {
        room["mechanics"]["combat"]["throw_item_options"] = Value::Array(items);
    }
    let sight = EnemySight::new(state, &viewer_for(Some(state), None, actor));
    let options: Vec<_> = arr(room.get("players")).iter().chain(arr(room.get("enemies"))).filter_map(|target| {
        let id = target["id"].as_str()?;
        if id == source || sight.conceals_position(id) || sight.heard.contains(id)
            || sk_rules::combat::observations::concealed(state, id)
        {
            return None;
        }
        let (range, reason) = match sk_rules::throw_creature::eligible(state, source, id) {
            Ok(range) => (range, None),
            Err(error) if matches!(error.code.as_str(), "WEIGHT_TOO_HIGH" | "THROW_TOO_LARGE") => (0., Some(error.message)),
            _ => return None,
        };
        let (low, high) = sk_rules::throw_weight::mass_band_kg(state, id)?;
        let mut option = json!({"target_id":id, "range_feet":range, "mass_category":format!("{low}–{high} кг")});
        if let Some(reason) = reason {
            option["unavailable_reason"] = json!(reason);
        }
        Some(option)
    }).collect();
    if !options.is_empty() {
        room["mechanics"]["combat"]["throw_options"] = Value::Array(options);
    }
}

#[cfg(test)]
mod tests {
    use super::super::public_reaction_window_for;
    use super::*;

    #[test]
    fn only_participants_see_a_revealed_landing() {
        let window = json!({"trigger":"throw-consent","source_actor_id":"a","actor_id":"b","target_id":"b","to":{"x":2,"y":1},
            "combat_point":{"x":3.15,"z":1.55},"pending_execution":{"secret":"private"}});
        let view = |id: &str, revealed: bool| {
            let state = json!({"scene":{"cells":[{"x":2,"y":1,"revealed":revealed}]}});
            public_reaction_window_for(
                Some(&window),
                Some(&state),
                &json!(id),
                &EnemySight::default(),
            )
            .unwrap()
        };
        for id in ["a", "b"] {
            let public = view(id, true);
            assert_eq!(public["combat_point"], window["combat_point"]);
            assert_eq!(public["to"], window["to"]);
            assert!(public.get("pending_execution").is_none());
            assert!(view(id, false).get("combat_point").is_none());
        }
        assert!(view("c", true).get("to").is_none());
    }
}
