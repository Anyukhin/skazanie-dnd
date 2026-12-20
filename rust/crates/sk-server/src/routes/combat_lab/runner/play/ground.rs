//! На новой учебной арене лежит один настоящий факел. Предмет входит
//! в начальный снимок и не создаётся повторно при чтении журнала.
use super::*;
use sk_director::loot_containers::{apply_loot_container_event, thrown_weapon_drop_draft, ThrownWeaponInfo};
use sk_rules::tactical_geometry::{key, occupied_positions, scene_tactical_map};
use sk_tactical::tactical_map::{cell_at, movement_step_blocked};

fn free_ground(state: &Value) -> Option<Value> {
    let map = scene_tactical_map(state)?;
    let hero = actor_position(state, state["players"][0]["id"].as_str()?)?;
    let occupied = occupied_positions(state, None, true);
    let floor = cell_at(&map, hero.x, hero.y)?;
    for (dx, dy) in [(0, 1), (0, -1), (1, 0), (-1, 0)] {
        let (x, y) = (hero.x + dx, hero.y + dy);
        let Some(cell) = cell_at(&map, x, y) else { continue };
        if !cell.passable || cell.hazard_id.is_some() || cell.elevation != floor.elevation
            || occupied.contains(&key(x as f64, y as f64))
            || movement_step_blocked(&map, hero.x, hero.y, x, y).unwrap_or(true)
            || map.props.iter().any(|prop| {
                (prop.x.round() == x as f64 && prop.y.round() == y as f64) || prop.footprint.contains(&Point::new(x, y))
            })
            || list(state["loot_containers"].get("containers")).iter().any(|c| c["x"] == x && c["y"] == y)
        {
            continue;
        }
        return Some(json!({ "x": x, "y": y }));
    }
    None
}

pub(super) fn place_torch(state: &mut Value) -> ApiResult<()> {
    let Some(position) = free_ground(state) else { return Ok(()) };
    let item = sk_items::item_catalog::materialize_catalog_item("srd_5_2_1:torch", Some(&json!({
        "id": "arena-torch", "quantity": 1, "equipped": false,
    })));
    let info = ThrownWeaponInfo {
        command_id: Some(&json!("arena-start")), owner_id: Some(&json!("arena")),
        item: Some(&item), position: Some(&position),
    };
    let mut draft = thrown_weapon_drop_draft(state, info)
        .map_err(|error| ApiError::internal(error.message))?
        .ok_or_else(|| ApiError::internal("Не удалось разместить факел на арене"))?;
    // Нет бросившего героя и списания из его рюкзака.
    draft["payload"]["thrown_weapon"] = Value::Null;
    let container = &mut draft["payload"]["container"];
    container["name"] = json!("На земле: Факел");
    container["combat_point"] = json!({
        "x": position["x"].as_f64().unwrap() * 1.524,
        "z": position["y"].as_f64().unwrap() * 1.524,
    });
    apply_loot_container_event(state, &draft).map_err(|error| ApiError::internal(error.message))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arena_torch_is_reachable_and_taken_once() {
        let mut battle = Battle::new(1, fixture("duel").unwrap()).unwrap();
        let card = &battle.view["loot_containers"]["containers"][0];
        assert_eq!(card["kind"], "dropped");
        assert_eq!(card["can_inspect"], true);
        let item = &card["items"][0];
        assert_eq!(item["catalog_id"], "srd_5_2_1:torch");
        let mut request = json!({"version":battle.version, "command":{
            "command_type":"LootContainer", "actor_id":"hero", "container_id":card["id"],
            "lines":[{"item_instance_id":item["item_instance_id"], "quantity":1}]
        }});
        let after = battle.step(request.clone()).unwrap();
        assert_eq!(battle.step(request.clone()).unwrap(), after);
        request["version"] = json!(battle.version);
        assert!(battle.step(request).is_err());
        assert_eq!(battle.view["mechanics"]["combat"]["action_economy"]["hero"]["object_interaction"], false);
    }
}
