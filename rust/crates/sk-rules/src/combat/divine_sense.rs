//! Божественное чувство (SRD 5.1, с. 30). Положение и тип известны только
//! паладину и меняются при движении. В журнале достаточно срока умения.

use serde_json::{json, Value};
use sk_core::game;

use crate::spells::slots::creature_type_for;
use crate::tactical_geometry::{actor_point, actor_trajectory_details_in, Scene};

/// Пустой результат отличается от неактивного чувства. Возвращаем ровно
/// одну доступную клетку на существо, без имени, размера и идентификатора.
pub fn perception_for(state: &Value, id: &str) -> Option<Vec<Value>> {
    if id.is_empty() || !game::combat_active(state) || !game::uses_2014(state) {
        return None;
    }
    if !game::conditions(state, id).iter().any(|entry| {
        entry.get("id").and_then(Value::as_str) == Some("divine-sense")
            && entry.get("source_actor").and_then(Value::as_str) == Some(id)
            && matches!(entry.get("duration").and_then(Value::as_str), Some("source-turns:1" | "source-turns:2"))
    }) {
        return None;
    }
    let from = actor_point(state, id)?;
    let scene = Scene::new(state);
    let mut found = Vec::new();
    for actor in game::list_actors(state) {
        if !game::is_living_actor(actor) {
            continue;
        }
        let kind = match creature_type_for(Some(actor)).as_str() {
            "undead" => "undead",
            "fiend" | "исчадие" => "fiend",
            "celestial" | "небожитель" => "celestial",
            _ => continue,
        };
        let target = game::actor_id(actor);
        let Some(to) = actor_point(state, &target) else { continue };
        // Не нужна видимость. Проверяем одну и ту же пару клеток и на
        // дальность, и на полное укрытие, в том числе у крупной цели.
        let lines = actor_trajectory_details_in(&scene, id, &target, Some(from), Some(to), true);
        if let Some(line) = lines.iter().find(|line| {
            !line.blocked && (line.start.x - line.end.x).abs().max((line.start.y - line.end.y).abs()) * 5.0 <= 60.0
        }) {
            found.push(json!({ "type": kind, "x": line.end.x as i64, "y": line.end.y as i64 }));
        }
    }
    Some(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hall() -> Value {
        let cells: Vec<Value> = (0..=13).map(|x| json!({"x": x, "y": 0, "type": "floor", "revealed": x == 0})).collect();
        json!({
            "ruleset_id": "dnd_5e_2014",
            "scene": {"cells": cells},
            "players": [{"id":"paladin", "x":0, "y":0, "hp":10}, {"id":"ally", "creature_type":"celestial", "x":2, "y":0, "hp":5}],
            "enemies": [
                {"id":"unseen", "name":"Тайное имя", "creature_type":"fiend", "x":3, "y":0, "hp":35, "visibility":"gm_only"},
                {"id":"masked", "creature_type":"undead", "x":12, "y":0, "hp":8, "armor":18},
                {"id":"outside", "creature_type":"undead", "x":13, "y":0, "hp":10},
                {"id":"person", "creature_type":"humanoid", "x":4, "y":0, "hp":15},
                {"id":"corpse", "creature_type":"undead", "x":1, "y":0, "hp":0, "alive":false}
            ],
            "mechanics": {
                "combat":{"active":true},
                "conditions":{"paladin":[{"id":"divine-sense","source_actor":"paladin","duration":"source-turns:2"}], "unseen":[{"id":"invisible"}]}
            }
        })
    }

    #[test]
    fn identity_and_stats_stay_hidden_even_at_the_range_boundary() {
        let state = hall();
        let sensed = perception_for(&state, "paladin").unwrap();
        assert_eq!(json!(sensed), json!([
            {"type":"celestial","x":2,"y":0},
            {"type":"fiend","x":3,"y":0},
            {"type":"undead","x":12,"y":0}
        ]));
        assert!(perception_for(&state, "ally").is_none());
    }

    #[test]
    fn wall_blocks_sense_and_movement_refreshes_it_without_another_charge() {
        let mut state = hall();
        state["scene"]["cells"][1]["type"] = json!("wall");
        assert_eq!(perception_for(&state, "paladin"), Some(vec![]));
        state["players"][0]["x"] = json!(2);
        assert_eq!(perception_for(&state, "paladin").unwrap().len(), 4);
        state["mechanics"]["combat"]["active"] = json!(false);
        assert!(perception_for(&state, "paladin").is_none());
    }
}
