//! Длительные зоны 2014. Для совпадающих эффектов действует более сильный,
//! при равной силе — последний. Источники и концентрация остаются отдельными.
use super::shape::position_in_effect_in;
use crate::command::rules::rule_ids;
use crate::core::{command_with, command_with_rules, event_from};
use crate::tactical_geometry::{
    actor_point, is_transparent_cell, point_json, sight_edge_blocked, Scene,
};
use serde_json::{json, Value};
use sk_core::{game, js};
use sk_geometry::Point;

pub(crate) fn strongest(state: &Value, candidates: Vec<Value>) -> Vec<Value> {
    if candidates.len() < 2 || !game::uses_2014(state) {
        return candidates;
    }
    let mut selected: Vec<Value> = Vec::with_capacity(candidates.len());
    for candidate in candidates {
        if candidate["area_lifecycle_version"] == 1 && candidate["spell_id"].is_string() {
            if let Some(old) = selected.iter_mut().find(|e| {
                e["area_lifecycle_version"] == 1 && e["spell_id"] == candidate["spell_id"]
            }) {
                let rank = |e: &Value| {
                    (
                        js::safe_int(e.get("slot_level"), 0),
                        js::safe_int(e.get("save_dc"), 0),
                    )
                };
                if rank(&candidate) >= rank(old) {
                    *old = candidate;
                }
                continue;
            }
        }
        selected.push(candidate);
    }
    selected
}

fn covered(scene: &Scene<'_>, at: Option<Point>, actor: &Value, effect: &Value) -> bool {
    if !position_in_effect_in(scene, at, effect, Some(actor)) {
        return false;
    }
    if !js::is_true(effect.get("fully_covered")) {
        return true;
    }
    crate::tactical_geometry::footprint_cells(Some(actor), at)
        .iter()
        .all(|p| position_in_effect_in(scene, Some(*p), effect, None))
}

/// Условие существует ровно пока существо в области. Удаляем по effect_id,
/// чтобы чужая слепота, глухота или вторая область оставались в силе.
fn contact(
    scene: &Scene<'_>,
    command: &Value,
    actor: &Value,
    at: Option<Point>,
    effect: &Value,
) -> Option<Value> {
    let condition = effect.get("continuous_condition")?.as_str()?;
    let id = game::actor_id(actor);
    let held = game::conditions(scene.state, &id)
        .iter()
        .any(|entry| entry["id"] == condition && entry["effect_id"] == effect["effect_id"]);
    let inside = covered(scene, at, actor, effect);
    if held == inside {
        return None;
    }
    if inside
        && crate::damage::stat_block_condition_immunities(scene.state, &id).contains(condition)
    {
        return None;
    }
    let source = command_with_rules(command, &[rule_ids::CONDITIONS]);
    let payload = json!({"condition":condition,"duration":"concentration","source_actor":effect["source_actor"],
        "effect_id":effect["effect_id"],"spell_id":effect["spell_id"],"trigger":if inside{"area-contact"}else{"area-exit"}});
    Some(event_from(
        &source,
        if inside {
            "ConditionAdded"
        } else {
            "ConditionRemoved"
        },
        Some(payload),
        Some(&json!([id])),
    ))
}

pub(crate) fn initial(
    state: &Value,
    command: &Value,
    effect: &Value,
    npcs: &[sk_npc_world::npc_positioning::NpcTarget],
) -> Vec<Value> {
    if effect.get("continuous_condition").is_none() {
        return vec![];
    }
    let scene = Scene::new(state);
    let mut events = Vec::new();
    for actor in game::list_actors(state) {
        let id = game::actor_id(actor);
        if game::is_living_actor(actor) || crate::targets::is_dying_hero(state, &id) {
            events.extend(contact(
                &scene,
                command,
                actor,
                actor_point(state, &id),
                effect,
            ));
        }
    }
    for target in npcs {
        let Some(id) = target.npc["id"].as_str() else {
            continue;
        };
        if game::find_actor(state, id).is_some() {
            continue;
        }
        if let Some(actor) =
            crate::tactical_geometry::npc_positioning::npc_combat_actor_for(state, id)
        {
            events.extend(contact(
                &scene,
                command,
                &actor,
                Some(Point::from_value(Some(&target.placement))),
                effect,
            ));
        }
    }
    events
}

pub(crate) fn moved(scene: &Scene<'_>, command: &Value, id: &str, to: Option<Point>) -> Vec<Value> {
    let Some(actor) = game::find_actor(scene.state, id) else {
        return vec![];
    };
    game::mechanics(scene.state)
        .get("active_effects")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|effect| contact(scene, command, actor, to, effect))
        .collect()
}

/// Перемещается само облако, поэтому за накрытые им клетки нет урона
/// за вход. Сохраняются исходные сроки, эффект, ячейка и концентрация.
pub(crate) fn drift(state: &Value, command: &Value, owner: &str) -> Vec<Value> {
    let Some(origin) = actor_point(state, owner) else {
        return vec![];
    };
    let mut events = Vec::new();
    for effect in game::mechanics(state)
        .get("active_effects")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|area| area["source_actor"] == owner && area["drift_feet"] == 10)
    {
        let Some(start) = crate::tactical_geometry::truthy_point(effect.get("center")) else {
            continue;
        };
        let dx = start.x - origin.x;
        let dy = start.y - origin.y;
        let length = dx.abs().max(dy.abs());
        if length == 0.0 {
            continue;
        }
        let scene = Scene::new(state);
        let mut center = start;
        for i in [1.0, 2.0] {
            let next = Point::new(
                start.x + (i * dx / length).round(),
                start.y + (i * dy / length).round(),
            );
            if !is_transparent_cell(scene.cell(next))
                || sight_edge_blocked(scene.map(), center, next)
            {
                break;
            }
            center = next;
        }
        if center == start {
            continue;
        }
        let mut updated = effect.clone();
        updated["center"] = point_json(center);
        updated["grid_origin"] = point_json(center);
        let source = command_with_rules(
            &command_with(command, "actor_id", json!(owner)),
            &[rule_ids::CONDITIONS],
        );
        let wind = crate::spells::field::wind_removals(state, &source, &updated);
        if wind.is_empty() {
            events.push(event_from(
                &source,
                "SpellAreaCreated",
                Some(json!({"effect":updated,"reason":"drift","from":point_json(start)})),
                Some(&json!([])),
            ));
        } else {
            events.extend(wind);
        }
    }
    events
}

pub(crate) const ESCAPE: &str = "escape-tentacles-dex";
pub(crate) fn tentacles<'a>(state: &'a Value, id: &str) -> Option<&'a Value> {
    if !game::uses_2014(state) {
        return None;
    }
    game::conditions(state, id).iter().find(|c| {
        c["id"] == "restrained"
            && game::mechanics(state)
                .get("active_effects")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .any(|e| {
                    e["spell_id"] == "evard-s-black-tentacles" && e["effect_id"] == c["effect_id"]
                })
    })
}

pub(crate) fn escape_card() -> Value {
    json!({"id":ESCAPE,"name":"Выскользнуть из щупалец","actionType":"action","category":"common","iconId":"break-free",
        "target":"self","range":0,"mechanicsSupport":"verified","effect":{"kind":"break_free"},
        "description":"Проверка Ловкости против Сл щупалец Эварда. Для проверки Силы выберите «Высвободиться».",
        "sourceUrl":"https://www.dnd.su/spells/67-evards-black-tentacles/"})
}
