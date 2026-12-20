//! PHB 2014. Свободный груз поднимается, проходит по прямой и опускается
//! за одно действие. Карту и массу берём только из текущей сцены.
use super::{rule, rule_ids, Flow, Halt, Resolve};
use crate::spells::field;
use crate::tactical_geometry::{
    actor_footprint_cells_at, actor_point, combat_ray, map_cell_at, map_step_blocked, point_json,
    Scene,
};
use serde_json::{json, Value};
use sk_core::{game, js};
use sk_geometry::Point;
use sk_tactical::tactical_map::PropMount;

pub(crate) const ACTION: &str = "telekinesis-move";

pub(crate) fn movement(state: &Value, command: &Value) -> Result<Value, Halt> {
    let owner = js::s(command.get("actor_id"));
    let id = js::s(command.get("item_id"));
    let scene = Scene::new(state);
    let invalid = || {
        rule::<Halt>("Нужен видимый свободный предмет с известной массой. Предметы в руках и существа пока недоступны", "TELEKINESIS_LOOSE_OBJECT_REQUIRED")
    };
    let map = scene.map().ok_or_else(invalid)?;
    let actor = actor_point(state, &owner).ok_or_else(invalid)?;
    let prop = map.prop(&id).ok_or_else(invalid)?;
    let weight = prop.loose_weight_lb.ok_or_else(invalid)?;
    let source = Point::new(prop.x.floor(), prop.y.floor());
    let to = Point::from_value(command.get("to"));
    let distance = |a: Point, b: Point| (a.x - b.x).hypot(a.y - b.y) * 5.;
    let open = |p: Point| map_cell_at(map, p.x, p.y).is_some_and(|c| c.revealed && c.passable);
    if prop.mount.is_some()
        || prop.transition.is_some()
        || !prop.state.is_empty()
        || prop.footprint.as_slice() != [sk_core::Point::new(source.x as i64, source.y as i64)]
        || map.props.iter().any(
            |other| matches!(&other.mount, Some(PropMount::Surface { prop_id }) if prop_id == &id),
        )
        || !open(source)
        || distance(actor, source) > 60.
        || field::blind(state, &owner)
        || field::obscured_to(state, &owner, source)
        || combat_ray(&scene, actor, source).blocked
    {
        return Err(invalid());
    }
    if weight > 1000 {
        return Err(rule(
            "Груз тяжелее 1000 фунтов (около 454 кг)",
            "TELEKINESIS_TOO_HEAVY",
        ));
    }
    if !open(to) || to == source || distance(source, to) > 30. || distance(actor, to) > 60. {
        return Err(rule(
            "Перенесите груз не дальше 9,14 м в пределах 18,29 м от себя",
            "TELEKINESIS_DISTANCE",
        ));
    }
    let path = combat_ray(&scene, source, to);
    let blocked = || {
        rule::<Halt>(
            "Нужен свободный прямой путь и место, чтобы опустить груз",
            "TELEKINESIS_PATH_BLOCKED",
        )
    };
    if path.blocked || path.trajectory.last() != Some(&to) {
        return Err(blocked());
    }
    let bodies: Vec<_> = game::list_actors(state)
        .into_iter()
        .flat_map(|actor| actor_footprint_cells_at(state, &game::actor_id(actor), None))
        .collect();
    let clear = |p: Point| {
        open(p)
            && !bodies.contains(&p)
            && !map.props.iter().any(|other| {
                other.id != id
                    && (other
                        .footprint
                        .contains(&sk_core::Point::new(p.x as i64, p.y as i64))
                        || (other.x.floor() == p.x && other.y.floor() == p.y))
            })
    };
    let mut previous = source;
    for &p in &path.trajectory {
        if !clear(p) || distance(actor, p) > 60. {
            return Err(blocked());
        }
        if p.x != previous.x && p.y != previous.y {
            for corner in [Point::new(p.x, previous.y), Point::new(previous.x, p.y)] {
                if !clear(corner)
                    || map_step_blocked(map, previous, corner)
                    || map_step_blocked(map, corner, p)
                {
                    return Err(blocked());
                }
            }
        } else if map_step_blocked(map, previous, p) {
            return Err(blocked());
        }
        previous = p;
    }
    Ok(
        json!({"version":1,"spell_id":"telekinesis","prop_id":id,"from":point_json(source),"to":point_json(to),"weight_lb":weight}),
    )
}

pub(crate) fn apply(r: &mut Resolve<'_>) -> Flow {
    let payload = movement(&r.state, &r.command)?;
    r.push_ruled(
        &[rule_ids::CONCENTRATION],
        "SpellObjectMoved",
        payload,
        json!([]),
    );
    if !game::combat_active(&r.state) && r.command["command_type"] == "UseCombatAction" {
        let command = r.command.clone();
        let options = crate::resolve::world_time::TimeAdvanceOptions {
            policy_id: Some("telekinesis-round/v1".into()),
            ..Default::default()
        };
        r.append_world_time_consequences(&command, Some(&json!(6)), Some(&json!("second")), options)?;
    }
    Ok(())
}
