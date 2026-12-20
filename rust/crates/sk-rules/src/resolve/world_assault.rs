//! Нападение в мире. В журнале сохраняем локальное окно атласа, участников
//! и точки выхода. Повтор событий не обращается к нынешнему расписанию.
use super::{api, Resolve};
use crate::context::Context;
use crate::core::{command_with, event_from};
use crate::geometry::stormberg::{
    magic,
    residents::{self, vitals},
    road,
};
use crate::pause::{rule, Flow, Interrupt};
use crate::scene::placement::scene_advance_party_ids;
use serde_json::{json, Value};
use sk_core::{game, js, Event};
use sk_tactical::tactical_map::{tactical_map_from_legacy_cells, LegacyMapOptions};

pub(crate) const START: &str = "WorldAssaultStarted";
pub(crate) const FINISH: &str = "WorldAssaultFinished";
const RULE: &str = "skazanie:world-assault-v1";

fn change(command: &Value, kind: &str, mut payload: Value) -> Value {
    payload["schema_version"] = json!(1);
    payload["policy_id"] = json!(RULE);
    let src = command_with(command, "visibility", json!("gm_only"));
    let mut event = event_from(&src, kind, Some(payload), Some(&json!([])));
    event["event_schema_version"] = json!(1);
    event
}

pub(super) fn participates(state: &Value, id: &str) -> bool {
    !state["world_assault"].is_object()
        || (!game::world_bystander(state, id) && state["mechanics"]["positions"][id].is_object())
}

fn opponents(state: &Value, people: &[Value], actor: &str, from: &Value) -> Vec<Value> {
    let mut survivors = vec![];
    for person in people {
        let id = game::actor_id(person);
        if vitals::alive(state, &id) {
            let mut enemy = person.clone();
            if let Some(hp) = state["mechanics"]["resident_vitals"][&id].get("hp") {
                enemy["hp"] = hp.clone();
            }
            survivors.push(enemy);
        }
    }
    if people.is_empty() || game::has_condition(state, actor, "hidden") {
        return survivors;
    }
    // Свободный пост не порождает подкрепление. Выбираем только живого
    // караульного с прямой видимостью места происшествия в пределах 60 футов.
    let closest = residents::active_posts(state)
        .filter(|(r, _)| {
            vitals::is_guard(r)
                && vitals::alive(state, &r.id)
                && !people.iter().any(|person| person["id"] == r.id)
                && !crate::spells::visibility::unseen(state, &r.id, actor)
                && !sk_scenario::protected_npcs::protected_from_incidental_harm(state, &r.id)
        })
        .filter_map(|(r, p)| {
            if !magic::hits(from, &p, 60., false) {
                return None;
            }
            let d = people
                .iter()
                .map(|v| &v["world"])
                .filter(|v| magic::hits(v, &p, 60., false))
                .filter_map(|v| magic::distance_feet(v, &p))
                .min_by(f64::total_cmp)?;
            Some((d, r, p))
        })
        .min_by(|a, b| a.0.total_cmp(&b.0).then_with(|| a.1.id.cmp(&b.1.id)));
    if let Some((_, guard, world)) = closest {
        let mut enemy = vitals::profile(state, guard);
        enemy["world"] = world;
        survivors.push(enemy);
    }
    survivors
}

pub(crate) fn start(r: &mut Resolve<'_>, people: &[Value]) -> Flow {
    start_with_enemies(r, people, &[])
}

pub(crate) fn start_with_enemies(r: &mut Resolve<'_>, people: &[Value], actors: &[Value]) -> Flow {
    // Только подтверждённые цели области, без скрытых и оставшихся на старой карте.
    let hit: Vec<_> = actors
        .iter()
        .map(game::actor_id)
        .filter(|id| game::is_enemy_actor(&r.state, id))
        .collect();
    if (people.is_empty() && hit.is_empty()) || game::combat_active(&r.state) {
        return Ok(());
    }
    let state = r.project_events()?;
    let actor = js::s(r.command.get("actor_id"));
    let Some(from) = magic::position(&state, &actor) else {
        return Ok(());
    };
    let mut opponents = opponents(&state, people, &actor, &from);
    let residents_count = opponents.len();
    for id in hit {
        let world = &state["mechanics"]["positions"][&id]["world"];
        if world["location_id"] != state["scene"]["location_id"]
            || opponents.iter().any(|e| e["id"] == id)
        {
            continue;
        }
        if let Some(enemy) = game::find_actor(&state, &id).filter(|e| game::is_living_actor(e)) {
            let mut placed = enemy.clone();
            placed["world"] = world.clone();
            opponents.push(placed);
        }
    }
    if opponents.is_empty() {
        if state["mechanics"]["world_turns"].is_object()
            || !crate::geometry::stormberg::can_walk(&state, &actor)
        {
            return Ok(());
        }
        let command = json!({"command_type":super::world_turns::START,"actor_id":actor,
            "command_id":format!("aftermath:{}",r.command["command_id"]),"expected_state_version":state["state_version"]});
        let context = r.context.with("__resolve_depth", json!(r.depth + 1));
        let result =
            api::resolve_command_inner(&command, &state, &mut r.dice, &context, &mut *r.uuid)?;
        r.events.extend(result.events);
        r.rolls.extend(result.rolls);
        return Ok(());
    }
    let site = road::assault_site(&from, &opponents);
    let mut positions = json!({});
    for id in scene_advance_party_ids(&state) {
        if let Some(pos) = magic::position(&state, &id).and_then(|w| road::assault_local(&site, &w))
        {
            positions[&id] = pos;
        }
    }
    let blocked = || {
        rule::<Interrupt>(
            "Не удалось разместить участников на месте нападения.",
            "WORLD_ASSAULT_BLOCKED",
        )
    };
    if positions.get(&actor).is_none() {
        return Err(blocked());
    }
    let mut enemies = vec![];
    for (index, person) in opponents.into_iter().enumerate() {
        let pos = road::assault_local(&site, &person["world"]).ok_or_else(blocked)?;
        let enemy = if index < residents_count {
            combatant(person, &pos).ok_or_else(blocked)?
        } else {
            let mut card = game::find_actor(&state, &game::actor_id(&person))
                .ok_or_else(blocked)?
                .clone();
            card["x"] = pos["x"].clone();
            card["y"] = pos["y"].clone();
            card
        };
        positions[game::actor_id(&enemy)] = pos;
        enemies.push(enemy);
    }
    let cells = road::assault_cells(&site, &positions);
    let map = tactical_map_from_legacy_cells(
        &cells,
        &LegacyMapOptions {
            location_id: state["scene"]["location_id"].as_str().unwrap_or_default(),
            seed: RULE,
            ..Default::default()
        },
    )
    .map_err(|_| blocked())?;
    let scene =
        super::scene::entrance_transition(&map, &super::scene::serialize(&map)?)["scene"].clone();
    let mut origin = road::assault_origin(&site);
    origin["world_assault"] = json!(true);
    r.events.push(change(
        &r.command,
        START,
        json!({"site":site,"origin":origin,
        "geometry":scene,"positions":positions,"enemies":enemies,"opener":actor}),
    ));
    let staged = r.project_events()?;
    let command = json!({"command_type":"StartCombat","command_id":format!("assault:{}",r.command["command_id"]),
        "actor_id":actor,"server_authoritative":true,"expected_state_version":staged["state_version"]});
    let context = Context::from_json(
        &json!({"isDirector":true,"serverAuthoritativeCombat":true,"__resolve_depth":r.depth+1}),
    );
    let started =
        api::resolve_command_inner(&command, &staged, &mut r.dice, &context, &mut *r.uuid)?;
    r.events.extend(started.events);
    r.rolls.extend(started.rolls);
    Ok(())
}

pub(super) fn finish(r: &mut Resolve<'_>) {
    let state = &r.state;
    let field = &state["world_assault"];
    if !field.is_object() {
        return;
    }
    let mut worlds = json!({});
    let mut residents = json!({});
    for (id, pos) in state["mechanics"]["positions"]
        .as_object()
        .into_iter()
        .flatten()
    {
        if !participates(state, id) {
            continue;
        }
        let Some(world) = road::assault_world(&field["site"], pos, &state["scene"]["location_id"])
        else {
            continue;
        };
        if let Some(enemy) = game::find_actor(state, id).filter(|v| v["world_resident"] == true) {
            residents[id] = json!({"hp":game::actor_hp(enemy),"max_hp":game::actor_max_hp(enemy),"world":world});
        } else if game::player_actor(state, id).is_some() || game::is_enemy_actor(state, id) {
            worlds[id] = world;
        }
    }
    r.events.push(change(
        &r.command,
        FINISH,
        json!({"worlds":worlds,"residents":residents,"captive_status_version":1}),
    ));
}

pub(crate) fn apply(state: &mut Value, event: &Event) {
    let p = &event.payload;
    if p["schema_version"] != 1 || p["policy_id"] != RULE {
        return;
    }
    if event.event_type == START && !state["world_assault"].is_object() {
        let mut saved = json!({"site":p["site"],"origin":p["origin"],"opener":p["opener"]});
        for key in [
            "map",
            "cells",
            "entities",
            "mapFeedback",
            "positions",
            "enemies",
            "encounter",
        ] {
            let target = match key {
                "map" | "cells" => &mut state["scene"],
                "positions" | "encounter" => &mut state["mechanics"],
                _ => &mut *state,
            };
            if let Some(old) = target.get_mut(key) {
                saved[key] = old.take();
            }
            target[key] = match key {
                "map" | "cells" => p["geometry"][key].clone(),
                "positions" | "enemies" => p[key].clone(),
                "encounter" => Value::Null,
                _ => json!([]),
            };
        }
        // Клетки старой сцены не принадлежат локальному полю даже при
        // совпадении чисел. Сохраняем также отсутствие каждого ключа.
        let mut outside = json!({});
        for key in ["players", "actors"] {
            for actor in state[key].as_array_mut().into_iter().flatten() {
                let id = game::actor_id(actor);
                if p["positions"].get(&id).is_some() {
                    continue;
                }
                let mut prior = json!({});
                for axis in ["x", "y"] {
                    if let Some(coord) =
                        actor.as_object_mut().and_then(|map| map.shift_remove(axis))
                    {
                        prior[axis] = coord;
                    }
                }
                outside[id] = prior;
            }
        }
        saved["bystanders"] = outside;
        state["world_assault"] = saved;
    } else if event.event_type == FINISH && state["world_assault"].is_object() {
        let mut saved = state["world_assault"].take();
        js::delete(state, "world_assault");
        for (id, prior) in saved["bystanders"].as_object().into_iter().flatten() {
            if let Some(actor) = game::find_actor_mut(state, id) {
                for axis in ["x", "y"] {
                    if let Some(coord) = prior.get(axis) {
                        actor[axis] = coord.clone();
                    } else {
                        js::delete(actor, axis);
                    }
                }
            }
        }
        // Сохраняем изменения листа обычного противника, включая заряды и
        // состояния. Скрытых участников, не попавших в область, не заменяем.
        for prior in saved["enemies"].as_array_mut().into_iter().flatten() {
            let id = game::actor_id(prior);
            if let Some(current) =
                game::find_actor(state, &id).filter(|e| e["world_resident"] != true)
            {
                *prior = current.clone();
            }
        }
        for key in [
            "map",
            "cells",
            "entities",
            "mapFeedback",
            "positions",
            "enemies",
            "encounter",
        ] {
            let target = match key {
                "map" | "cells" => &mut state["scene"],
                "positions" | "encounter" => &mut state["mechanics"],
                _ => &mut *state,
            };
            if let Some(old) = saved.get_mut(key) {
                target[key] = old.take();
            } else {
                js::delete(target, key);
            }
        }
        for (id, world) in p["worlds"].as_object().into_iter().flatten() {
            if saved["bystanders"].get(id).is_none() {
                state["mechanics"]["positions"][id]["world"] = world.clone();
            }
        }
        for (id, v) in p["residents"].as_object().into_iter().flatten() {
            vitals::record(
                state,
                id,
                game::actor_hp(v),
                game::actor_max_hp(v),
                &v["world"],
            );
            if p["captive_status_version"] == 1 {
                vitals::sync_captive(state, id);
            }
        }
    } else {
        return;
    }
    let positions = state["mechanics"]["positions"].clone();
    for (id, pos) in positions.as_object().into_iter().flatten() {
        if event.event_type == FINISH && p["worlds"].get(id).is_none() {
            continue;
        }
        if let Some(actor) = game::find_actor_mut(state, id) {
            actor["x"] = pos["x"].clone();
            actor["y"] = pos["y"].clone();
        }
    }
}

// Инициатива уже определена. Списание относится к первой фазе напавшего,
// даже если сначала отвечает противник или ходит союзник из той же группы.
pub(crate) fn spend_opening(state: &mut Value, event: &Event) {
    let Some(id) = state["world_assault"]["opener"].as_str().map(str::to_owned) else {
        return;
    };
    if crate::reduce::target_of(event) == id
        || crate::combat::turn::initiative_group_ids(state).contains(&id)
    {
        crate::turn_economy::spend_combat_economy(state, &id, "action", false, false);
        js::delete(&mut state["world_assault"], "opener");
    }
}

fn combatant(person: Value, pos: &Value) -> Option<Value> {
    let kind = person["stat_block"].as_str()?;
    let block = vitals::stat_block(kind)?;
    let mut enemy = sk_combat_content::combat_lab_monsters::enemy_from_2014(block, Some(pos), 0.);
    for key in ["id", "name", "role", "hp", "abilities"] {
        enemy[key] = person[key].clone();
    }
    enemy["armor"] = person["ac"].clone();
    enemy["maxHp"] = person["max_hp"].clone();
    enemy["world_resident"] = json!(true);
    Some(enemy)
}
