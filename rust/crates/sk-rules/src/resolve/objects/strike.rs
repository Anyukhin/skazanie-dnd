//! Домашнее правило: отдельное действие удара в упор по неподвижной цели.
use super::*;
use crate::{
    core::incapacitating_condition_for,
    scene::breakables,
    tactical_geometry::{
        actor_footprint_cells_at, assert_clear_trajectory_in, sight_edge_blocked, Scene,
    },
};
use sk_tactical::tactical_map::{cell_at, TacticalProp};

pub(super) fn operate(r: &mut Resolve<'_>, map: &TacticalMap, p: &TacticalProp) -> Flow {
    let actor_id = js::s(r.command.get("actor_id"));
    let actor = game::find_actor(&r.state, &actor_id);
    if !actor.is_some_and(game::is_living_actor)
        || incapacitating_condition_for(&r.state, &actor_id).is_some()
    {
        return Err(rule("Нельзя нанести удар", "ACTOR_INCAPACITATED"));
    }
    let kind = breakables::kind(p, &map.props)
        .filter(|_| {
            sk_scenario::campaign_scenario::scenario_inspection_for_prop(
                &r.state,
                &map.location_id,
                &p.id,
            )
            .is_none()
                && p.footprint
                    .iter()
                    .all(|c| cell_at(map, c.x, c.y).is_some_and(|cell| cell.revealed))
        })
        .ok_or_else(|| -> Interrupt {
            rule(
                "Этот объект нельзя разрушить",
                "SCENE_OBJECT_INTENT_NOT_ALLOWED",
            )
        })?;
    let scene = Scene::new(&r.state);
    let origins = actor_footprint_cells_at(&r.state, &actor_id, None);
    if !p.footprint.iter().any(|c| {
        let to = sk_geometry::Point::new(c.x as f64, c.y as f64);
        origins.iter().any(|from| {
            (from.x - to.x).abs().max((from.y - to.y).abs()) <= 1.
                && assert_clear_trajectory_in(&scene, *from, to).is_ok()
                && !sight_edge_blocked(Some(map), to, *from)
        })
    }) {
        return Err(rule(
            "Подойдите к предмету вплотную со свободной стороны",
            "SCENE_OBJECT_OUT_OF_REACH",
        ));
    }
    if action_spent(&r.state, &actor_id) {
        return Err(rule("Действие уже потрачено", "ACTION_SPENT"));
    }
    let strength = ability_modifier(at(at(actor, "abilities"), "str"));
    let armor = if kind == "cargo" { 10 } else { 12 };
    let check = roll_check(
        r,
        &json!({"modifier":strength,"difficulty":armor,"actorId":actor_id,"visibility":r.visibility(),"purpose":"scene-object:strike"}),
    )?;
    r.rolls.push(check.clone());
    let damage = if check["success"] == true {
        let roll = r.roll_dice(
            json!("1d8"),
            "scene-object:impact",
            json!(actor_id),
            r.visibility(),
        )?;
        r.rolls.push(roll.clone());
        r.events.push(event_from(
            &r.command,
            "DieRolled",
            Some(roll.clone()),
            Some(&json!([])),
        ));
        (js::safe_int(roll.get("total"), 0) + strength).max(1)
    } else {
        0
    };
    let hp = (p.hp - damage).max(0);
    r.events.push(event_from(&r.command,"SceneObjectStruck",Some(json!({
        "version":1,"house_rule_id":"skazanie:breakables:v1","prop_id":p.id,"kind":kind,
        "before_hp":p.hp,"hp":hp,"damage":damage,"check":check,"action_spent":game::combat_active(&r.state)
    })),Some(&json!([]))));
    if hp == 0 && kind == "cargo" {
        let state = r.state.clone();
        for victim in game::list_actors(&state) {
            let id = game::actor_id(victim);
            if game::is_living_actor(victim)
                && actor_footprint_cells_at(&state, &id, None)
                    .iter()
                    .any(|pt| {
                        p.footprint
                            .iter()
                            .any(|c| pt.x == c.x as f64 && pt.y == c.y as f64)
                    })
            {
                let fall = r.roll_dice(
                    json!("2d6"),
                    "scene-object:fall",
                    json!(id),
                    json!("gm_only"),
                )?;
                r.rolls.push(fall.clone());
                let start = r.events.len();
                r.events.push(event_from(
                    &r.command,
                    "DieRolled",
                    Some(fall.clone()),
                    Some(&json!([])),
                ));
                apply_object_damage(
                    r,
                    &state,
                    &id,
                    fall["total"].clone(),
                    Some(&json!("bludgeoning")),
                    &json!(p.id),
                    "falling-cargo",
                )?;
                for event in &mut r.events[start..] {
                    event["visibility"] = json!("gm_only");
                }
            }
        }
    }
    Ok(())
}
