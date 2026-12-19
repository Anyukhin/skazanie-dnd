use super::common::Cast;
use crate::geometry::stormberg::scouts as atlas;
use crate::{
    command::rules::rule_ids,
    pause::{rule, Flow, Step},
    resolve::Resolve,
    tactical_geometry::{self as geo, actor_point, point_json, Scene},
    world_clock::world_time_seconds,
};
use serde_json::{json, Value};
use sk_core::{game, js};
use sk_geometry::Point;

const EYE: &str = "arcane-eye";
const PET: &str = "find-familiar";
const HUT: &str = "leomund-s-tiny-hut";

fn location(state: &Value) -> String {
    crate::scene_maps::level_key(
        &crate::scene_maps::scene_location_id(state),
        crate::scene_maps::scene_level_index(state),
    )
}
fn active<'a>(state: &'a Value, owner: &str, id: &str) -> Option<&'a Value> {
    game::conditions(state, owner).iter().find(|c| {
        c["scout"]["version"] == 1
            && c["source_actor"] == owner
            && c["spell_id"] == id
            && c["scout"]["location"] == location(state)
            && (id == PET || js::number(c.get("expires_at_seconds")) > world_time_seconds(state))
            && (id != EYE
                || game::mechanics(state)["concentration"][owner]["effect_id"] == c["effect_id"])
    })
}
fn pos(c: &Value) -> Point {
    Point::from_value(c["scout"].get("origin"))
}
fn distance(a: Point, b: Point) -> f64 {
    (a.x - b.x).abs().max((a.y - b.y).abs()) * 5.
}
fn inside(a: Point, b: Point) -> bool {
    (a.x - b.x).hypot(a.y - b.y) <= 2.
}
fn owners(state: &Value) -> impl Iterator<Item = &str> {
    game::mechanics(state)["conditions"]
        .as_object()
        .into_iter()
        .flat_map(|m| m.keys().map(String::as_str))
}
fn crosses(state: &Value, a: Point, b: Point) -> bool {
    owners(state)
        .filter_map(|o| active(state, o, HUT))
        .any(|h| {
            let center = pos(h);
            let start = inside(center, a);
            if inside(center, b) != start {
                return true;
            }
            if start || a == b {
                return false;
            }
            // Оба конца снаружи. Проверяем ближайшую к центру точку отрезка.
            let (dx, dy) = (b.x - a.x, b.y - a.y);
            let t = (((center.x - a.x) * dx + (center.y - a.y) * dy) / (dx * dx + dy * dy))
                .clamp(0., 1.);
            inside(center, Point::new(a.x + t * dx, a.y + t * dy))
        })
}
pub(crate) fn barrier(state: &Value, owner: &str, to: Option<Point>) -> Step {
    if let (Some(a), Some(b)) = (actor_point(state, owner), to) {
        if crosses(state, a, b) {
            return Err(rule("Купол преграждает путь", "HUT_BARRIER"));
        }
    }
    Ok(())
}
pub(crate) fn walk(state: &Value, actor: &str, path: &[Point]) -> Step {
    for h in owners(state).filter_map(|o| active(state, o, HUT)) {
        if !h["scout"]["guests"]
            .as_array()
            .is_some_and(|ids| ids.iter().any(|id| id == actor))
            && path.iter().any(|p| inside(pos(h), *p))
        {
            return Err(rule(
                "Существо не было внутри при создании купола",
                "HUT_BARRIER",
            ));
        }
    }
    Ok(())
}
fn guests(state: &Value, center: Point) -> Vec<&Value> {
    game::list_actors(state)
        .into_iter()
        .filter(|a| {
            game::is_living_actor(a)
                && actor_point(state, &game::actor_id(a)).is_some_and(|p| inside(center, p))
        })
        .collect()
}
pub(crate) fn check(state: &Value, cmd: &Value, id: &str) -> Step {
    let owner = js::s(cmd.get("actor_id"));
    barrier(
        state,
        &owner,
        cmd.get("to").map(|v| Point::from_value(Some(v))),
    )?;
    for target in cmd
        .get("target_id")
        .into_iter()
        .chain(cmd["target_ids"].as_array().into_iter().flatten())
        .filter_map(Value::as_str)
    {
        barrier(state, &owner, actor_point(state, target))?;
    }
    if id == HUT {
        let Some(center) = actor_point(state, &owner) else {
            return Err(rule("Для купола нужна карта", "MAP_POSITION_REQUIRED"));
        };
        let list = guests(state, center);
        if list.len() > 10
            || list.iter().any(|a| {
                sk_geometry::actor_footprint::footprint_size_for(Some(a)) > 1
                    || matches!(a["size"].as_str(), Some("large" | "huge" | "gargantuan"))
            })
        {
            return Err(rule(
                "Внутри помещается заклинатель и до девяти существ не крупнее Среднего",
                "HUT_CAPACITY",
            ));
        }
    }
    Ok(())
}
pub(super) fn begin(r: &mut Resolve<'_>, cast: &Cast) -> Result<bool, crate::pause::Interrupt> {
    let id = cast.spell_id();
    if !matches!(id.as_str(), EYE | PET | HUT) {
        return Ok(false);
    }
    let state = r.project_events()?;
    let owner = &cast.actor_id;
    let origin = if id == HUT {
        actor_point(&state, owner)
            .ok_or_else(|| rule::<crate::pause::Halt>("Нужна карта", "MAP_POSITION_REQUIRED"))?
    } else {
        Point::from_value(cast.command.get("to"))
    };
    let mut scout = json!({"version":1,"location":location(&state),"origin":point_json(origin),"form":cast.command["spell_option"]});
    if let (Some(world), Some(hero)) = (atlas::hero(&state, owner), actor_point(&state, owner)) {
        let Some(place) = atlas::target(&world, hero, origin) else {
            return Err(rule("В мире путь к точке закрыт", "SCOUT_BLOCKED"));
        };
        scout["world"] = place;
    }
    if id == HUT {
        scout["guests"] = json!(guests(&state, origin)
            .into_iter()
            .map(game::actor_id)
            .collect::<Vec<_>>())
    }
    let mut payload = json!({"condition":format!("scout:{id}"),"spell_id":id,"effect_id":cast.effect_id,"source_actor":owner,"scout":scout,"duration":if id==EYE{"concentration"}else{"permanent"}});
    if id != PET {
        let start = world_time_seconds(&state);
        let seconds = if id == HUT { 28800. } else { 3600. };
        payload["timing_version"] = json!(2);
        payload["started_at_seconds"] = js::num(start);
        payload["expires_at_seconds"] = js::num(
            start
                + seconds
                    * if cast.metamagic.contains("metamagic-extended") {
                        2.
                    } else {
                        1.
                    },
        );
        payload["expiry_policy"] =
            json!(sk_combat_content::combat_spells::DND_2014_TIMED_BUFF_EXPIRY_POLICY);
    }
    r.push_ruled(
        &[rule_ids::CONDITIONS],
        "ConditionAdded",
        payload,
        json!([owner]),
    );
    Ok(true)
}
fn source<'a>(state: &'a Value, owner: &str, action: &str) -> Option<&'a Value> {
    let id = match action {
        "move-arcane-eye" => EYE,
        "move-familiar" | "see-familiar" | "dismiss-familiar" | "recall-familiar" => PET,
        _ => return None,
    };
    let c = active(state, owner, id)?;
    if (c["scout"]["away"] == true) != (action == "recall-familiar") {
        return None;
    }
    Some(c)
}
pub(crate) fn card(state: &Value, actor: Option<&Value>, action: &str) -> Option<Value> {
    let c = source(state, actor?.as_str()?, action)?;
    Some(
        json!({"id":action,"name":match action{"move-arcane-eye"=>"Направить глаз","see-familiar"=>"Взгляд фамильяра","dismiss-familiar"=>"Отпустить фамильяра","recall-familiar"=>"Вернуть фамильяра",_=>"Направить фамильяра"},"category":"class","target":"self","actionType":"action","exploration":"allowed","mechanicsSupport":"partial","effect":{"kind":"spell-continuation","spell_id":c["spell_id"],"effect_id":c["effect_id"]}}),
    )
}
pub(crate) fn validate(state: &Value, cmd: &Value) -> Step {
    let owner = js::s(cmd.get("actor_id"));
    let action = js::s(cmd.get("action_id"));
    let Some(c) = source(state, &owner, &action) else {
        return Err(rule("Разведчик недоступен", "SCOUT_UNAVAILABLE"));
    };
    let Some(hero) = actor_point(state, &owner) else {
        return Err(rule("Нужна карта", "MAP_POSITION_REQUIRED"));
    };
    let from = pos(c);
    if c["spell_id"] == PET
        && action != "recall-familiar"
        && action != "dismiss-familiar"
        && (distance(hero, from) > 100.
            || !atlas::within(
                &atlas::hero(state, &owner).unwrap_or_default(),
                &c["scout"]["world"],
                100.,
            ))
    {
        return Err(rule("Фамильяр вне пределов связи", "FAMILIAR_RANGE"));
    }
    if matches!(action.as_str(), "see-familiar" | "dismiss-familiar") {
        return Ok(());
    }
    let to = Point::from_value(cmd.get("to"));
    let recall = action == "recall-familiar";
    let start = if recall { hero } else { from };
    let limit = if recall {
        30.
    } else if c["scout"]["form"] == "owl" {
        60.
    } else if c["scout"]["form"] == "cat" {
        40.
    } else {
        30.
    };
    if !["x", "y"]
        .iter()
        .all(|k| js::is_safe_integer_number(cmd["to"].get(k)))
        || distance(start, to) > limit
        || start == to
    {
        return Err(rule("Выберите точку в пределах движения", "SCOUT_RANGE"));
    }
    world_destination(state, &owner, c, recall, start, to)?;
    let scene = Scene::new(state);
    if !geo::is_walkable_cell(scene.cell(to))
        || geo::combat_ray(&scene, start, to).blocked
        || crosses(state, start, to)
        || (c["spell_id"] == PET
            && (distance(hero, to) > 100.
                || geo::occupied_positions(state, None, true).contains(&geo::key_of(to))))
    {
        return Err(rule("Путь разведчика закрыт", "SCOUT_BLOCKED"));
    }
    Ok(())
}
fn world_destination(
    state: &Value,
    owner: &str,
    c: &Value,
    recall: bool,
    start: Point,
    to: Point,
) -> Result<Value, crate::pause::Halt> {
    let hero = atlas::hero(state, owner).unwrap_or_default();
    let world = if recall { &hero } else { &c["scout"]["world"] };
    if !world.is_object() {
        return Ok(Value::Null);
    }
    let Some(place) = atlas::target(world, start, to) else {
        return Err(rule("Путь разведчика закрыт", "SCOUT_BLOCKED"));
    };
    if c["spell_id"] == PET && !atlas::within(&hero, &place, 100.) {
        return Err(rule("Фамильяр вне пределов связи", "FAMILIAR_RANGE"));
    }
    Ok(place)
}

pub(crate) fn world_walk(
    state: &Value,
    command: &Value,
    actor: &str,
    to: &Value,
) -> Result<Vec<Value>, crate::pause::Halt> {
    let mut events = vec![];
    for owner in owners(state) {
        let Some(c) = active(state, owner, HUT) else {
            continue;
        };
        let center = &c["scout"]["world"];
        if !center.is_object() {
            continue;
        }
        let guest = c["scout"]["guests"]
            .as_array()
            .is_some_and(|ids| ids.iter().any(|id| id == actor));
        let route = command["world_walk"]["path"]
            .as_array()
            .into_iter()
            .flatten()
            .chain(std::iter::once(to));
        for point in route {
            if actor == owner && !atlas::within(center, point, 10.) {
                events.push(crate::core::event_from(
                    &crate::core::command_with_rules(command, &[rule_ids::CONDITIONS]),
                    "ConditionRemoved",
                    Some(
                        json!({"condition":c["id"],"effect_id":c["effect_id"],"reason":"left_hut"}),
                    ),
                    Some(&json!([owner])),
                ));
                break;
            }
            if !guest && atlas::within(center, point, 10.) {
                return Err(rule("Купол преграждает путь", "HUT_BARRIER"));
            }
        }
    }
    Ok(events)
}
pub(super) fn repeat(r: &mut Resolve<'_>) -> Flow {
    let owner = js::s(r.command.get("actor_id"));
    let action = js::s(r.command.get("action_id"));
    let Some(mut c) = source(&r.state, &owner, &action).cloned() else {
        return Err(rule("Разведчик недоступен", "SCOUT_UNAVAILABLE"));
    };
    let elapsed = if game::combat_active(&r.state) {
        0.
    } else {
        6.
    };
    let now = world_time_seconds(&r.state) + elapsed;
    if action == "see-familiar" {
        r.push_ruled(&[rule_ids::CONDITIONS], "ConditionAdded", json!({
            "condition":"familiar-sight", "source_actor":owner, "effect_id":c["effect_id"],
            "duration":"until-source-next-turn", "timing_version":2, "started_at_seconds":now,
            "expires_at_seconds":now+6., "expiry_policy":sk_combat_content::combat_spells::DND_2014_TIMED_BUFF_EXPIRY_POLICY
        }), json!([owner]));
    } else {
        c["condition"] = c["id"].clone();
        c["scout"]["away"] = json!(action == "dismiss-familiar");
        if action != "dismiss-familiar" {
            let recall = action == "recall-familiar";
            let start = if recall {
                actor_point(&r.state, &owner).unwrap_or(pos(&c))
            } else {
                pos(&c)
            };
            c["scout"]["world"] = world_destination(
                &r.state,
                &owner,
                &c,
                recall,
                start,
                Point::from_value(r.command.get("to")),
            )?;
            c["scout"]["origin"] = r.command["to"].clone()
        }
        r.push_ruled(&[rule_ids::CONDITIONS], "ConditionAdded", c, json!([owner]));
    }
    if elapsed > 0. {
        let options = crate::resolve::world_time::TimeAdvanceOptions {
            policy_id: Some("scout-round/v1".into()),
            ..Default::default()
        };
        r.append_world_time_consequences(
            &r.command.clone(),
            Some(&json!(6)),
            Some(&json!("second")),
            options,
        )?;
    }
    Ok(())
}
pub fn view(state: &Value, viewer: &str) -> Vec<Value> {
    let mut out = vec![];
    for owner in owners(state) {
        for id in [HUT, EYE, PET] {
            let Some(c) = active(state, owner, id) else {
                continue;
            };
            let p = pos(c);
            let scene = Scene::for_sight(state);
            if owner != viewer
                && (id != HUT || !scene.cell(p).is_some_and(|cell| cell["revealed"] == true))
            {
                continue;
            }
            let mut item = json!({"ownerId":owner,"spellId":id,"form":c["scout"]["form"],"x":p.x,"y":p.y,"away":c["scout"]["away"]==true,"expiresAt":c["expires_at_seconds"]});
            if owner == viewer && c["scout"]["world"].is_object() {
                item["world"] = c["scout"]["world"].clone();
            }
            let connected = actor_point(state, owner).is_some_and(|a| distance(a, p) <= 100.)
                && atlas::within(
                    &atlas::hero(state, owner).unwrap_or_default(),
                    &c["scout"]["world"],
                    100.,
                );
            if id == EYE
                || (id == PET
                    && connected
                    && item["away"] != true
                    && game::conditions(state, owner).iter().any(|s| {
                        s["id"] == "familiar-sight"
                            && s["effect_id"] == c["effect_id"]
                            && js::number(s.get("expires_at_seconds")) > world_time_seconds(state)
                    }))
            {
                let mut cells = vec![];
                let radius = if item["form"] == "owl" { 12 } else { 6 };
                for dx in -radius..=radius {
                    for dy in -radius..=radius {
                        let q = Point::new(p.x + dx as f64, p.y + dy as f64);
                        if scene.cell(q).is_some()
                            && !geo::combat_ray(&scene, p, q).blocked
                            && !crosses(state, p, q)
                        {
                            cells.push(json!({"x":q.x,"y":q.y,"open":geo::is_walkable_cell(scene.cell(q))}));
                        }
                    }
                }
                item["cells"] = json!(cells);
            }
            out.push(item);
        }
    }
    out
}
pub(crate) fn collapsed(state: &Value, command: &Value) -> Vec<Value> {
    owners(state)
        .filter_map(|owner| {
            let c = game::conditions(state, owner)
                .iter()
                .find(|c| c["spell_id"] == HUT && c["scout"]["version"] == 1)?;
            if c["scout"]["location"] == location(state)
                && actor_point(state, owner).is_some_and(|p| inside(pos(c), p))
            {
                return None;
            }
            Some(crate::core::event_from(
                &crate::core::command_with_rules(command, &[rule_ids::CONDITIONS]),
                "ConditionRemoved",
                Some(json!({"condition":c["id"],"effect_id":c["effect_id"],"reason":"left_hut"})),
                Some(&json!([owner])),
            ))
        })
        .collect()
}
