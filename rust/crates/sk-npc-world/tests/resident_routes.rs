//! На полностью открытой авторской карте каждому фоновому жителю
//! хватает места рядом с рабочим постом. Не меняем карту или её якоря.
use serde_json::{json, Value};
use sk_map_core::authored_location_maps::{authored_location_map_for, authored_location_map_ids};
use sk_npc_world::npc_positioning::{apply_npc_world_event, plan_resident_step};
use sk_npc_world::residents::populate_new_campaign;
use sk_tactical::tactical_map::{legacy_cells_from_tactical_map, serialize_tactical_map};
use std::collections::BTreeSet;

#[test]
fn each_resident_has_a_real_step_near_work_on_the_authored_maps() {
    let mut still = BTreeSet::new();
    let mut moved = BTreeSet::new();
    for id in authored_location_map_ids().into_iter().filter(|id| id.starts_with("astohan-")) {
        let mut map = authored_location_map_for(Some(&json!(id))).unwrap();
        map.layers.revealed.clone_from(&map.layers.present);
        let mut state = json!({
            "campaignConcept":{"world_template_id":"astohan-plains"},
            "scene":{"location":id,"location_id":id, "cells":legacy_cells_from_tactical_map(&map), "map":serialize_tactical_map(&map).unwrap()},
            "social":{"npcs":[]}, "npc_world":{"placements":[]}, "players":[]
        });
        populate_new_campaign(&mut state);
        let npcs = state["social"]["npcs"].as_array().unwrap();
        for npc in npcs {
            still.insert(npc["id"].as_str().unwrap().to_string());
        }
        let count = npcs.len();
        let posts = state["npc_world"]["placements"].as_array().unwrap();
        let away = map.spawn_points.iter().find(|pt| posts.iter().all(|p| {
            pt.x.abs_diff(p["x"].as_i64().unwrap()).max(pt.y.abs_diff(p["y"].as_i64().unwrap())) > 3
        }));
        let (x, y) = away.map_or((0, 0), |pt| (pt.x, pt.y));
        state["players"] = json!([{"id":"hero", "x":x, "y":y, "hp":20}]);
        for _ in 0..count * 2 {
            let Some(step) = plan_resident_step(&state, None, |_, _| false) else { break };
            let who = step["payload"]["npc_id"].as_str().unwrap();
            moved.insert(who.to_string());
            still.remove(who);
            state["npc_world"] = apply_npc_world_event(state.get("npc_world"), &step, &Value::Null);
        }
    }
    assert!(still.is_empty(), "остались на месте {still:?}, ходили {moved:?}");
    assert!(!moved.is_empty());
}
