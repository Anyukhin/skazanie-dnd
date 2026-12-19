//! «Движение почвы» PHB 2014. Поддерживаем один плавный перепад
//! на ровном свободном участке без зданий и заложенных опасностей.
use super::{ongoing, rule, rule_ids, Flow, Halt, Resolve};
use crate::tactical_geometry::{
    actor_footprint_cells_at, actor_point, combat_ray, map_cell_at, map_edge_between, point_json,
    Scene,
};
use serde_json::{json, Value};
use sk_core::{game, js};
use sk_geometry::Point;

pub(crate) const ACTION: &str = "move-earth-repeat";

pub(crate) fn plan(state: &Value, command: &Value) -> Result<Value, Halt> {
    let owner = js::s(command.get("actor_id"));
    let invalid = || {
        rule::<Halt>("Нужен ровный свободный квадрат 3 × 3 м земли или песка без построек, предметов и существ. Укажите его верхний левый угол", "MOVE_EARTH_SOIL_REQUIRED")
    };
    if game::combat_active(state) {
        return Err(rule(
            "Для изменения грунта нужны 10 минут непрерывной работы вне боя",
            "MOVE_EARTH_REQUIRES_EXPLORATION",
        ));
    }
    let mode = if command["command_type"] == "UseCombatAction" {
        let source = ongoing(state, &owner)
            .filter(|effect| effect["spell_id"] == "move-earth")
            .ok_or_else(invalid)?;
        if js::number(source.get("expires_at_seconds"))
            < crate::world_clock::world_time_seconds(state) + 600.
        {
            return Err(rule(
                "До окончания заклинания осталось меньше 10 минут",
                "MOVE_EARTH_TIME_REQUIRED",
            ));
        }
        source["spell_option"].as_str()
    } else {
        command["spell_option"].as_str()
    };
    let change = match mode {
        Some("raise") => 5,
        Some("lower") => -5,
        _ => return Err(invalid()),
    };
    let scene = Scene::new(state);
    let map = scene.map().ok_or_else(invalid)?;
    let origin = actor_point(state, &owner).ok_or_else(invalid)?;
    let a = Point::from_value(command.get("to"));
    let bodies: Vec<_> = game::list_actors(state)
        .into_iter()
        .flat_map(|actor| actor_footprint_cells_at(state, &game::actor_id(actor), None))
        .collect();
    let mut cells = Vec::new();
    let start = map_cell_at(map, a.x, a.y).ok_or_else(invalid)?.elevation;
    if (start + change).abs() > 100 {
        return Err(invalid());
    }
    for (dx, dy) in [(0., 0.), (1., 0.), (0., 1.), (1., 1.)] {
        let p = Point::new(a.x + dx, a.y + dy);
        let tile = map_cell_at(map, p.x, p.y).ok_or_else(invalid)?;
        if !tile.passable
            || !tile.revealed
            || tile.elevation != start
            || tile.hazard_id.is_some()
            || !matches!(tile.material, "earth" | "sand")
            || tile.surface != "none"
            || map
                .zones
                .iter()
                .any(|z| z.id == tile.zone && z.kind == "interior")
            || bodies.contains(&p)
            || (origin.x - p.x).hypot(origin.y - p.y) * 5. > 120.
            || combat_ray(&scene, origin, p).blocked
            || map.props.iter().any(|prop| {
                prop.footprint
                    .contains(&sk_core::Point::new(tile.x, tile.y))
                    || (prop.x.floor() == p.x && prop.y.floor() == p.y)
            })
        {
            return Err(invalid());
        }
        for side in ["west", "east", "north", "south"] {
            let other = crate::spells::barriers::neighbour(p, side).ok_or_else(invalid)?;
            if map_edge_between(map, p, other).is_some()
                || !map_cell_at(map, other.x, other.y).is_some_and(|c| {
                    c.passable && c.revealed && (c.elevation - start - change).abs() <= 5
                })
            {
                return Err(invalid());
            }
        }
        cells.push(point_json(p));
    }
    Ok(
        json!({"version":1,"spell_id":"move-earth","cells":cells,"from_ft":start,"to_ft":start+change}),
    )
}

pub(crate) fn apply(r: &mut Resolve<'_>) -> Flow {
    let command = r.command.clone();
    let payload = plan(&r.state, &command)?;
    let options = crate::resolve::world_time::TimeAdvanceOptions {
        policy_id: Some("move-earth/v1".into()),
        ..Default::default()
    };
    r.append_world_time_consequences(&command, Some(&json!(600)), Some(&json!("second")), options)?;
    r.push_ruled(
        &[rule_ids::CONCENTRATION],
        "SpellTerrainShaped",
        payload,
        json!([]),
    );
    Ok(())
}
