//! Перемещение одной вещи на землю без активации её свойств.
use crate::{
    combat::turn,
    constants::ACTION_ECONOMY_EVENT_VERSION,
    core::{event_from, incapacitating_condition_for},
    geometry::{footprint, stormberg::road, walk::combat as metric},
    pause::{rule, Flow, Interrupt, Step},
    resolve::Resolve,
    tactical_geometry::{actor_point, point_json, Scene},
    validate::Validation,
};
use serde_json::{json, Value};
use sk_core::{game, js};
use sk_director::loot_containers as loot;
use sk_geometry::Point;

const RULE: &str = "throw-item-v1";

// Описание добычи нормализует текст. Для идентификаторов допустимо только точное совпадение.
fn stable_id(id: &str) -> bool {
    !id.is_empty()
        && id.encode_utf16().count() <= 120
        && sk_core::text::squash_spaces(&sk_core::text::nfkc(id)) == id
}

fn candidates<'a>(state: &'a Value, actor: &'a str) -> impl Iterator<Item = (&'a Value, f64)> {
    game::player_actor(state, actor)
        .filter(|a| {
            stable_id(actor)
                && game::combat_active(state)
                && game::is_living_actor(a)
                && incapacitating_condition_for(state, actor).is_none()
                && turn::is_own_combat_turn(state, Some(&json!(actor)))
                && !game::combat(state)["reaction_window"].is_object()
                && game::combat(state)["action_economy"][actor]["action"] != false
        })
        .and_then(|a| a["inventory"].as_array())
        .into_iter()
        .flatten()
        .filter_map(move |item| {
            let entry = sk_items::item_catalog::catalog_item(item["catalog_id"].as_str()?)?;
            let id = item["id"].as_str()?;
            if !stable_id(id)
                || item["quantity"].as_f64()? < 1.
                || js::truthy(item.get("equipped"))
                || js::truthy(item.get("attuned_to"))
                || js::truthy(item.get("charges"))
                || js::truthy(item.get("conjured_item_version"))
                || js::truthy(item.get("activated"))
                || js::truthy(item.get("quest_item"))
                || entry["lifecycle"]["transferable"] != true
                || !matches!(
                    entry["category"].as_str(),
                    Some("gear" | "tool" | "consumable")
                )
                || entry["use"]["kind"] == "thrown_flask"
            {
                return None;
            }
            let range =
                crate::throw_weight::item_throw_range_feet(state, actor, entry["weight"].as_f64()?)
                    .ok()?;
            Some((item, range))
        })
}

/// Только для проекции владельца героя.
pub fn options(state: &Value, actor: &str) -> Vec<Value> {
    candidates(state, actor)
        .map(|(item, range)| json!({"item_id":item["id"],"range_feet":range}))
        .collect()
}

pub(crate) fn validate(v: &Validation<'_>) -> Step {
    let cmd = &v.command;
    if !v
        .context
        .get("allowedActorIds")
        .and_then(Value::as_array)
        .is_some_and(|ids| ids.contains(&cmd["actor_id"]))
    {
        return Err(rule(
            "Действовать может только владелец героя.",
            "ACTOR_FORBIDDEN",
        ));
    }
    if !metric::valid(v.state, cmd)
        || cmd["target_ids"].as_array().is_some_and(|a| !a.is_empty())
        || cmd["target_id"].is_string()
    {
        return Err(rule("Укажите точку на поле боя.", "INVALID_COMBAT_POINT"));
    }
    Ok(())
}

pub(crate) fn resolve(r: &mut Resolve<'_>) -> Flow {
    let state = &r.state;
    let cmd = &r.command;
    let actor = cmd["actor_id"].as_str().unwrap_or_default();
    let bad = || {
        rule::<Interrupt>(
            "Нужна свободная видимая точка приземления.",
            "INVALID_COMBAT_POINT",
        )
    };
    let invalid = || rule::<Interrupt>("Эту вещь сейчас нельзя бросить.", "THROW_ITEM_INVALID");
    let (item, range) = candidates(state, actor)
        .find(|(i, _)| i["id"] == cmd["item_id"])
        .ok_or_else(invalid)?;
    if game::player_actor(state, actor)
        .and_then(|a| a["inventory"].as_array())
        .is_none_or(|inv| inv.iter().filter(|i| i["id"] == item["id"]).count() != 1)
    {
        return Err(invalid());
    }
    let point = &cmd["combat_point"];
    let aim = Point::new(
        point["x"].as_f64().ok_or_else(bad)? / 1.524,
        point["z"].as_f64().ok_or_else(bad)? / 1.524,
    );
    let from = actor_point(state, actor).ok_or_else(bad)?;
    let to = Point::from_value(cmd.get("to"));
    if footprint::combat_distance_to_point(state, actor, from, aim) > range + 1e-8 {
        return Err(rule(
            "Точка за пределами дальности броска.",
            "THROW_OUT_OF_RANGE",
        ));
    }
    let scene = Scene::new(state);
    if !scene.cell(to).is_some_and(|c| c["revealed"] == true)
        || !crate::geometry::sees_tactical_ping(state, actor, to)
    {
        return Err(bad());
    }
    let (_, path) = metric::trace(
        state,
        actor,
        from,
        point,
        scene.cells(),
        scene.map(),
        || None,
    )?;
    if state["world_assault"].is_object() {
        metric::check_assault(state, actor, &path.movement_points())?
    }
    let key = json!(format!(
        "item:{}:{}",
        game::state_version(state),
        js::s(cmd.get("command_id"))
    ));
    let draft = loot::thrown_weapon_drop_draft(
        state,
        loot::ThrownWeaponInfo {
            command_id: Some(&key),
            owner_id: cmd.get("actor_id"),
            item: Some(item),
            position: cmd.get("to"),
        },
    )
    .map_err(|_| invalid())?
    .ok_or_else(invalid)?;
    let mut payload = draft["payload"].clone();
    let mut thrown = payload
        .as_object_mut()
        .unwrap()
        .remove("thrown_weapon")
        .unwrap();
    // Списание и возврат обязаны ссылаться на ту же стопку и того же владельца.
    let instance = &payload["container"]["items"][0];
    if thrown["item_id"] != item["id"]
        || thrown["owner_id"] != cmd["actor_id"]
        || instance["origin"]["template_id"] != item["id"]
        || instance["origin"]["source_id"] != cmd["actor_id"]
        || instance["catalog_id"] != item["catalog_id"]
        || instance["quantity"].as_f64() != Some(1.)
    {
        return Err(invalid());
    }
    let start = footprint::combat_anchor(state, actor, from);
    thrown["origin"] = point_json(from);
    thrown["origin_point"] = json!({"x":start.x * 1.524,"z":start.y * 1.524});
    thrown["container_id"] = payload["container"]["id"].clone();
    thrown["position"] = point_json(to);
    thrown["combat_point"] = point.clone();
    payload["thrown_item"] = thrown;
    payload["house_rule_id"] = json!(RULE);
    let c = &mut payload["container"];
    c["name"] = json!(format!(
        "На земле: {}",
        item["name"].as_str().unwrap_or("вещь")
    ));
    c["combat_point"] = point.clone();
    let loc = &state["scene"]["location_id"];
    if state["world_assault"].is_object() {
        c["drop_site"] = state["world_assault"]["site"].clone();
        c["world"] =
            road::assault_world(&state["world_assault"]["site"], c, loc).ok_or_else(bad)?;
    } else if state["road_fight"].is_object() {
        c["drop_site"] = state["road_fight"]["site"].clone();
        c["world"] = road::world(&state["road_fight"]["site"], c, loc).ok_or_else(bad)?;
    }
    if loot::loot_container_for(state, c.get("id")).is_some()
        || loot::loot_container_list(state)
            .iter()
            .filter(|c| !loot::is_world_chest(c) && c["status"] == "available")
            .count()
            >= loot::MAX_LOOT_CONTAINERS
    {
        return Err(rule(
            "Сначала соберите оставленную добычу.",
            "LOOT_CONTAINER_LIMIT",
        ));
    }
    let action = json!({
        "action_id":"throw-item", "name":"Бросить предмет", "category":"common",
        "action_type":"action", "action_economy_version":ACTION_ECONOMY_EVENT_VERSION,
        "house_rule_id":RULE
    });
    r.events.push(event_from(
        cmd,
        "CombatActionUsed",
        Some(action),
        draft.get("target_ids"),
    ));
    let mut source = cmd.clone();
    source["visibility"] = draft["visibility"].clone();
    let mut event = event_from(
        &source,
        "LootContainerCreated",
        Some(payload),
        draft.get("target_ids"),
    );
    event["event_schema_version"] = draft["event_schema_version"].clone();
    r.events.push(event);
    Ok(())
}

/// Для подбора после завершения уличного боя координаты сетки больше не пригодны.
pub fn world_distance_feet(state: &Value, actor: &str, container: &Value) -> Option<f64> {
    if game::combat_active(state) {
        return None;
    }
    crate::geometry::stormberg::ground_item_distance(state, actor, &container["world"])
}
