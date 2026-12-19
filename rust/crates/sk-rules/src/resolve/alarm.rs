//! Местное правило соляного обоза. Позиция рынды и весь состав подмоги
//! фиксируются в событиях. Воспроизведение не читает каталог и не ищет пути.
use super::Resolve;
use crate::combat::{observations::concealed, turn::is_own_combat_turn};
use crate::core::{command_with, command_with_rules, event_from, incapacitating_condition_for};
use crate::geometry::{
    footprint::{actor_footprint_visible, combat_distance_to_point},
    forced::has_clear_actor_trajectory,
    sees_tactical_ping,
};
use crate::pause::{rule, Flow, Step};
use crate::tactical_geometry::{self as tg, actor_point};
use crate::turn_economy::action_economy;
use crate::validate::Validation;
use serde_json::{json, Value};
use sk_core::{game, js, Event};
use sk_encounters::encounter_assembler::place_table;
use sk_geometry::Point;

pub(crate) const RULE: &str = "skazanie:wharf-alarm-v1";
pub(crate) const EVENT: &str = "WharfAlarmResolved";
pub(crate) const ROPE: &str = "alarm-rope";

fn distance(p: Point, q: Point) -> f64 {
    (p.x - q.x).hypot(p.y - q.y)
}
fn heroes(state: &Value) -> impl Iterator<Item = (String, Point)> + '_ {
    state["players"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|a| game::is_living_actor(a))
        .filter_map(|a| {
            let id = game::actor_id(a);
            Some((id.clone(), actor_point(state, &id)?))
        })
}

fn free_positions(state: &Value) -> Vec<Point> {
    let mut occupied = tg::occupied_positions(state, None, true);
    let bodies: Vec<_> = game::list_actors(state)
        .into_iter()
        .filter_map(|actor| {
            let id = game::actor_id(actor);
            if !tg::occupies_space(state, actor, true) {
                return None;
            }
            let p = crate::geometry::footprint::combat_anchor(state, &id, actor_point(state, &id)?);
            Some((
                crate::geometry::walk::combat::center(p),
                sk_geometry::actor_footprint::footprint_size_for(Some(actor)),
            ))
        })
        .collect();
    let map = crate::spells::barriers::map_for(state, tg::scene_tactical_map(state), false);
    occupied.extend(tg::prop_movement_positions(map.as_ref()));
    state["scene"]["cells"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| c["revealed"] == true && tg::is_walkable_cell(Some(c)))
        .map(|c| Point::from_value(Some(c)))
        .filter(|p| occupied.insert(tg::key_of(*p)))
        .filter(|p| {
            let at = crate::geometry::walk::combat::center(*p);
            !bodies
                .iter()
                .any(|(other, size)| crate::geometry::walk::combat::overlap(&at, 1, other, *size))
        })
        .collect()
}

pub(super) fn prepare(state: &Value, enemies: &[String]) -> Option<Value> {
    let camp = state["bandit_camp_return"]["job_id"] == "city-bandits-4"
        && state["mechanics"]["encounter"]["city_job_id"] == "city-bandits-4";
    if !camp && state["scene"]["location"] != "combat-lab:salt-wharf" {
        return None;
    }
    let id = enemies.iter().find(|id| {
        let Some(actor) = game::find_actor(state, id) else {
            return false;
        };
        let kind = actor["stat_block_id"]
            .as_str()
            .unwrap_or("")
            .rsplit(':')
            .next();
        (camp || matches!(kind, Some("guard" | "bandit")))
            && !concealed(state, id)
            && actor_footprint_visible(state, id, actor_point(state, id))
    })?;
    let from = actor_point(state, id)?;
    let (hero, start) =
        heroes(state).min_by(|a, b| distance(a.1, from).total_cmp(&distance(b.1, from)))?;
    let mut positions = free_positions(state);
    // Оставляем герою время на подход, а дозорному — путь, который можно перекрыть.
    let score = |p: Point| (distance(start, p) - 4.).abs() * 2. + (distance(from, p) - 5.).abs();
    positions.sort_by(|a, b| score(*a).total_cmp(&score(*b)));
    let p = positions.into_iter().find(|p| {
        sees_tactical_ping(state, &hero, *p)
            && tg::shortest_tactical_path(state, &hero, *p, Default::default()).is_some()
            && tg::shortest_tactical_path(state, id, *p, Default::default()).is_some()
    })?;
    Some(
        json!({"rule_id":RULE,"prop_id":ROPE,"watchman_id":id,"anchor":tg::point_json(p),
        "x":p.x*1.524,"z":p.y*1.524,"status":"armed","warning":"Со второго раунда дозорный может ударить в рынду и вызвать двух стражников. Перережьте верёвку действием или задержите его."}),
    )
}

/// Временная цель видна в проекции боя и не добавляется в постоянный реквизит карты.
pub fn visible_rope(state: &Value) -> bool {
    let alarm = &game::combat(state)["alarm"];
    if !game::combat_active(state)
        || alarm["rule_id"] != RULE
        || alarm["prop_id"] != ROPE
        || !alarm["anchor"].is_object()
    {
        return false;
    }
    let at = Point::from_value(Some(&alarm["anchor"]));
    let scene = tg::Scene::new(state);
    scene.cell(at).is_some_and(|cell| cell["revealed"] == true)
        && scene
            .map()
            .is_none_or(|map| tg::map_cell_at(map, at.x, at.y).is_some_and(|cell| cell.revealed))
}

pub fn in_reach(state: &Value, actor: &str, from: Point) -> bool {
    let anchor = &game::combat(state)["alarm"]["anchor"];
    if !anchor.is_object() {
        return false;
    }
    let at = Point::from_value(Some(anchor));
    combat_distance_to_point(state, actor, from, at) <= 5.
        && has_clear_actor_trajectory(state, actor, "", Some(from), Some(at), false)
}

fn arrivals(state: &Value, actor: &str) -> Vec<Point> {
    let mut positions = free_positions(state);
    let heroes: Vec<_> = heroes(state).collect();
    let anchor = Point::from_value(Some(&game::combat(state)["alarm"]["anchor"]));
    let nearest = |p: Point| {
        heroes
            .iter()
            .map(|(_, h)| distance(*h, p))
            .fold(f64::INFINITY, f64::min)
    };
    positions.sort_by(|a, b| nearest(*b).total_cmp(&nearest(*a)));
    positions
        .into_iter()
        .filter(|p| {
            distance(*p, anchor) > 0.
                && nearest(*p) >= 1.5
                && heroes
                    .iter()
                    .any(|(id, _)| sees_tactical_ping(state, id, *p))
                && tg::shortest_tactical_path(state, actor, *p, Default::default()).is_some()
        })
        .take(2)
        .collect()
}

pub(crate) fn validate(v: &mut Validation<'_>) -> Step {
    let state = v.state;
    let combat = game::combat(state);
    let alarm = &combat["alarm"];
    let actor = js::s(v.command.get("actor_id"));
    if !game::combat_active(state)
        || alarm["rule_id"] != RULE
        || alarm["status"] != "armed"
        || v.command["intent"] != "use"
    {
        return Err(rule("Рында недоступна", "ALARM_UNAVAILABLE"));
    }
    let watch = js::s(alarm.get("watchman_id"));
    if !game::find_actor(state, &watch).is_some_and(game::is_living_actor) {
        return Err(rule("Дозорный выбыл из боя", "ALARM_UNAVAILABLE"));
    }
    if !is_own_combat_turn(state, v.command.get("actor_id")) {
        return Err(rule("Сейчас чужой ход", "NOT_YOUR_TURN"));
    }
    if !game::find_actor(state, &actor).is_some_and(game::is_living_actor)
        || incapacitating_condition_for(state, &actor).is_some()
    {
        return Err(rule("Участник не может действовать", "ACTOR_INCAPACITATED"));
    }
    if combat["action_economy"][&actor]["action"] != true {
        return Err(rule("Действие уже потрачено", "ACTION_SPENT"));
    }
    if !actor_point(state, &actor).is_some_and(|p| in_reach(state, &actor, p)) {
        return Err(rule(
            "Подойдите к верёвке на полтора метра",
            "ALARM_OUT_OF_REACH",
        ));
    }
    if actor == watch {
        if !v.context.is_npc_scheduler() || combat["round"].as_u64().unwrap_or(0) < 2 {
            return Err(rule(
                "Дозорный ещё не может поднять тревогу",
                "ALARM_UNAVAILABLE",
            ));
        }
        if arrivals(state, &actor).len() != 2 {
            return Err(rule("Для подмоги нет прохода", "ALARM_BLOCKED"));
        }
    } else if game::player_actor(state, &actor).is_none() {
        return Err(rule(
            "Верёвку может перерезать только герой",
            "ALARM_UNAVAILABLE",
        ));
    }
    Ok(())
}

pub(super) fn operate(r: &mut Resolve<'_>) -> Flow {
    let combat = game::combat(&r.state);
    let actor = js::s(r.command.get("actor_id"));
    let ring = combat["alarm"]["watchman_id"] == actor;
    let mut wave = Vec::new();
    if ring {
        let ruleset = place_table::place_table_ruleset(r.state.get("ruleset_id"));
        let kind = if ruleset == "dnd_5e_2014" {
            "dnd_5e_2014:monster:guard"
        } else {
            "srd_5_2_1:guard"
        };
        let forbidden = sk_scenario::campaign_scenario::scenario_forbidden_creature_types(&r.state);
        let seed = format!("wharf:{}", combat["combat_instance_id"]);
        wave = place_table::reinforcements(ruleset, kind, &forbidden, &seed, 2)
            .map_err(crate::combat::encounter::assemble_failure)?;
        for (enemy, p) in wave.iter_mut().zip(arrivals(&r.state, &actor)) {
            enemy["x"] = json!(p.x as i64);
            enemy["y"] = json!(p.y as i64);
            enemy["alive"] = json!(true);
        }
    }
    let source = command_with_rules(&r.command, &[RULE]);
    let name = if ring {
        "Дозорный ударил в рынду. Подоспели два стражника."
    } else {
        "Верёвка перерезана. Подмога не придёт."
    };
    r.events.push(event_from(
        &source,
        "CombatActionUsed",
        Some(json!({"action_id":ROPE,"name":name,"action_type":"action"})),
        Some(&json!([actor])),
    ));
    let mut event = event_from(
        &command_with(&source, "visibility", json!("gm_only")),
        EVENT,
        Some(json!({"schema_version":1,"rule_id":RULE,
        "combat_instance_id":combat["combat_instance_id"],"status":if ring{"rung"}else{"cut"},"wave":wave})),
        Some(&json!([])),
    );
    event["event_schema_version"] = json!(1);
    r.events.push(event);
    Ok(())
}

pub(crate) fn apply(state: &mut Value, event: &Event) -> crate::reduce::Reduced {
    let p = &event.payload;
    let combat = game::combat(state);
    if p["schema_version"] != 1
        || p["rule_id"] != RULE
        || !game::combat_active(state)
        || combat["alarm"]["status"] != "armed"
        || combat["combat_instance_id"] != p["combat_instance_id"]
    {
        return Ok(());
    }
    let watch = combat["alarm"]["watchman_id"].clone();
    let Some(index) = combat["initiative"]
        .as_array()
        .and_then(|list| list.iter().position(|e| e["actor_id"] == watch))
    else {
        return Ok(());
    };
    let entry = combat["initiative"][index].clone();
    state["mechanics"]["combat"]["alarm"]["status"] = p["status"].clone();
    for (n, enemy) in p["wave"].as_array().into_iter().flatten().enumerate() {
        let id = game::actor_id(enemy);
        let position = json!({"x":enemy["x"],"y":enemy["y"]});
        state["enemies"].as_array_mut().unwrap().push(enemy.clone());
        let mechanics = &mut state["mechanics"];
        mechanics["positions"][&id] = position.clone();
        if mechanics["encounter"]["status"] == "active" {
            if let Some(ids) = mechanics["encounter"]["enemy_ids"].as_array_mut() {
                ids.push(json!(id));
            }
            // При выдаче опыта сверяются и идентификаторы, и замороженные листы.
            if let Some(descriptors) = mechanics["encounter"]["enemies"].as_array_mut() {
                let mut descriptor = enemy.clone();
                if let Some(fields) = descriptor.as_object_mut() {
                    fields.shift_remove("loadout");
                }
                descriptors.push(descriptor);
            }
        }
        let combat = &mut mechanics["combat"];
        combat["action_economy"][&id] = action_economy();
        // Стражники вступают следом за дозорным с его общей инициативой.
        let mut next = entry.clone();
        next["actor_id"] = json!(id);
        next["shared_with"] = watch.clone();
        combat["initiative"]
            .as_array_mut()
            .unwrap()
            .insert(index + 1 + n, next);
        sk_tactical::combat_bounds::grow_combat_bounds(state, Some(&position), Some(&id))
            .map_err(crate::scene::placement::map_error)?;
    }
    Ok(())
}
