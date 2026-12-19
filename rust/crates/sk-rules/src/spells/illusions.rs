//! Наблюдаемые образы PHB 2014. Образ не попадает в реестр предметов,
//! клеток, препятствий или существ. Наблюдатели запоминают только свой опыт.
use crate::{
    areas::aim,
    geometry::footprint::combat_center,
    pause::{rule, Step},
    scene_maps::{level_key, scene_level_index, scene_location_id},
    tactical_geometry::{actor_point, Scene},
    world_clock::world_time_seconds,
};
use serde_json::{json, Value};
use sk_core::{game, js, Event};
use sk_geometry::Point;

pub const KEY: &str = "scene_impressions";
pub const CREATED: &str = "SceneImpressionCreated";
pub const CHANGED: &str = "SceneImpressionChanged";
pub const EXAMINED: &str = "SceneImpressionExamined";
pub(crate) const MINOR: &str = "minor-illusion";
pub fn applies(id: &str) -> bool {
    matches!(id, MINOR | "silent-image" | "major-image")
}
pub(crate) fn location(state: &Value) -> String {
    level_key(&scene_location_id(state), scene_level_index(state))
}
pub(crate) fn apply(state: &mut Value, event: &Event) {
    let p = &event.payload;
    if p["version"] != 1 {
        return;
    }
    let Some(actor) = event.actor_id.as_deref() else {
        return;
    };
    if event.event_type == CREATED {
        let list = js::array_mut(state, KEY);
        // У одного автора одновременно возможны заговор и один образ на концентрации.
        list.retain(|entry| {
            entry["owner"] != actor || (entry["spell_id"] == MINOR) != (p["spell_id"] == MINOR)
        });
        let mut entry = p.clone();
        entry["owner"] = json!(actor);
        list.push(entry);
        return;
    }
    let Some(list) = state.get_mut(KEY).and_then(Value::as_array_mut) else {
        return;
    };
    if event.event_type == CHANGED && p["dismiss"] == true {
        list.retain(|e| e["id"] != p["id"] || e["owner"] != actor);
    } else if let Some(e) = list.iter_mut().find(|e| e["id"] == p["id"]) {
        if event.event_type == EXAMINED {
            e["checks"][actor] = p["result"].clone();
        } else if e["owner"] == actor {
            e["to"] = p["to"].clone();
            e["combat_point"] = p["combat_point"].clone();
        }
    }
}

fn visible(state: &Value, actor: &str, item: &Value) -> bool {
    let Some(from) = actor_point(state, actor) else {
        return false;
    };
    let to = Point::from_value(item.get("to"));
    let scene = Scene::for_sight(state);
    scene.cell(to).is_some_and(|c| c["revealed"] == true)
        && !super::field::blind(state, actor)
        && !super::field::obscured_to(state, actor, to)
        && super::illumination::can_see_in_dark_zone_in(&scene, actor, to)
        && aim::clear(
            &scene,
            combat_center(state, actor, from),
            aim::point(item).unwrap_or(to),
        )
}
pub(crate) fn validate(state: &Value, command: &Value, spell: &str, slot: i64) -> Step {
    if spell == "major-image" && slot >= 6 {
        return Err(rule(
            "Бессрочный образ пока недоступен. Выберите ячейку с 3-й по 5-ю.",
            "PERMANENT_IMAGE_UNAVAILABLE",
        ));
    }
    if !visible(state, &js::s(command.get("actor_id")), command) {
        return Err(rule(
            "Выберите видимую точку на карте",
            "SPELL_TARGET_REQUIRES_SIGHT",
        ));
    }
    Ok(())
}
fn distance(state: &Value, actor: &str, item: &Value) -> f64 {
    let Some(from) = actor_point(state, actor) else {
        return f64::INFINITY;
    };
    let to = Point::from_value(item.get("to"));
    if game::combat_active(state) {
        aim::distance(state, actor, from, aim::point(item).unwrap_or(to))
    } else {
        (from.x - to.x).abs().max((from.y - to.y).abs()) * 5.
    }
}
fn active(state: &Value, entry: &Value) -> bool {
    let Some(owner) = entry["owner"].as_str() else {
        return false;
    };
    entry["version"] == 1
        && entry["location"] == location(state)
        && js::number(entry.get("expires")) > world_time_seconds(state)
        && (entry["spell_id"] == MINOR
            || (game::mechanics(state)["concentration"][owner]["effect_id"] == entry["effect_id"]
                && game::conditions(state, owner).iter().any(|c| {
                    c["effect_id"] == entry["effect_id"] && c["id"] == "spell-effect:scene-image"
                })))
}

pub fn observed<'a>(state: &'a Value, actor: &str) -> Vec<&'a Value> {
    let Some(entries) = state[KEY].as_array() else {
        return vec![];
    };
    if !game::uses_2014(state)
        || !game::find_actor(state, actor).is_some_and(game::is_living_actor)
        || game::has_condition(state, actor, "unconscious")
    {
        return vec![];
    }
    entries
        .iter()
        .filter(|e| {
            active(state, e)
                && visible(state, actor, e)
                && (!sound(e)
                    || !(game::has_condition(state, actor, "deafened")
                        || game::has_condition(state, actor, "silenced")))
        })
        .collect()
}
pub fn sound(entry: &Value) -> bool {
    matches!(entry["form"].as_str(), Some("footsteps" | "bell"))
}
pub fn recognized(entry: &Value, actor: &str) -> bool {
    entry["owner"] == actor || entry["checks"][actor]["success"] == true
}
pub fn actions(state: &Value, actor: &str, e: &Value) -> Vec<Value> {
    let mut list = vec![];
    let mut offer = |verb: &str, name: &str, description: &str, range: i64| {
        list.push(json!({"id":format!("observe-{verb}-{}",js::s(e.get("id"))),"name":name,
          "description":description,"target":if range>0 {"point"} else {"self"},"range":range,
          "actionType":"action","category":"class","exploration":"allowed","mechanicsSupport":"partial",
          "effect":{"kind":"scene-impression"}}));
    };
    if e["owner"] == actor {
        if e["spell_id"] == MINOR {
            offer("dismiss", "Отпустить", "Прекратить малую иллюзию.", 0);
        } else if e["spell_id"] != "major-image"
            || distance(state, actor, e) <= js::number(e.get("range"))
        {
            offer(
                "move",
                "Переместить",
                "Выберите новую видимую точку в пределах дистанции.",
                js::safe_int(e.get("range"), 60),
            );
        }
    } else if !recognized(e, actor) {
        offer(
            "study",
            "Исследовать",
            "Внимательно изучить. Проверка Интеллекта (Расследование).",
            0,
        );
        if !sound(e) && distance(state, actor, e) <= 5.0 {
            offer("touch", "Коснуться", "Осторожно протянуть руку.", 0);
        }
    }
    list
}
pub(crate) fn action_for(state: &Value, actor: Option<&Value>, id: &str) -> Option<Value> {
    if !id.starts_with("observe-") {
        return None;
    }
    let actor = actor?.as_str()?;
    observed(state, actor)
        .into_iter()
        .flat_map(|e| actions(state, actor, e))
        .find(|a| a["id"] == id)
}
