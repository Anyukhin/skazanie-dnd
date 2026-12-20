//! Выход с площади Митглайда, настоящий порог постоялого двора и обратный путь.

use serde_json::{json, Value};
use sk_map_core::authored_location_maps::authored_location_map_for;
use sk_npc_world::npc_positioning::{apply_npc_world_event, plan_resident_steps, project_activities, recent_walk, scene_npcs_for_viewer};
use sk_tactical::tactical_map::{cell_at, legacy_cells_from_tactical_map, movement_step_blocked, serialize_tactical_map};

#[test]
fn mittlayd_lunch_crosses_an_open_door_in_bounded_segments_and_returns_to_work() {
    let location = "astohan-mittlayd";
    let mut map = authored_location_map_for(Some(&json!(location))).unwrap();
    map.layers.revealed.clone_from(&map.layers.present);
    let anchor = "astohan-mittlayd:scales_table-176";
    let id = "resident-rina";
    let mut state = json!({
        "campaignConcept":{"world_template_id":"astohan-plains"},
        "scene":{"location":location,"location_id":location,"cells":legacy_cells_from_tactical_map(&map),"map":serialize_tactical_map(&map).unwrap()},
        "social":{"npcs":[{"id":id,"name":"Рина Вест","location_id":location,"available":true,
            "visibility":"gm_only","reveal_on_presence":true,"tags":["resident","resident-walk","activity:trade",format!("anchor:{anchor}")]}]},
        "players":[{"id":"hero","x":55,"y":20,"hp":20}],
        "mechanics":{"world_time":{"elapsed_minutes":240}},
        "npc_world":{"placements":[{"npc_id":id,"location_id":location,"anchor_prop_id":anchor,"x":45,"y":16}]}
    });
    let activity = |s: &Value| {
        let mut visible = scene_npcs_for_viewer(s);
        project_activities(s, &mut visible);
        visible[0]["activity"]["kind"].clone()
    };
    assert_eq!(activity(&state), "walk");
    let mut previous = (45_i64,16_i64);
    for (minute, expected) in [(240,"idle"), (360,"trade")] {
        state["mechanics"]["world_time"]["elapsed_minutes"] = json!(minute);
        let mut crossed = false;
        for _ in 0..6 {
            let steps = plan_resident_steps(&state, None, 200, |_,_| false);
            if steps.is_empty() { break; }
            assert!(steps.len() <= 12);
            let mut segment = vec![previous];
            for event in &steps {
                let p = &event["payload"];
                assert_eq!(event["event_type"], "NpcMoved");
                assert_eq!(event["visibility"], "gm_only");
                assert_eq!(p["from"], json!({"x":previous.0,"y":previous.1}));
                let next = (p["x"].as_i64().unwrap(), p["y"].as_i64().unwrap());
                assert_eq!(previous.0.abs_diff(next.0) + previous.1.abs_diff(next.1), 1);
                assert!(!movement_step_blocked(&map,previous.0,previous.1,next.0,next.1).unwrap());
                let cell = cell_at(&map,next.0,next.1).unwrap();
                assert!(cell.passable && cell.revealed && cell.hazard_id.is_none());
                crossed |= matches!((previous,next), ((59,17),(59,16)) | ((59,16),(59,17)));
                previous = next;
                segment.push(next);
                state["npc_world"] = apply_npc_world_event(state.get("npc_world"),event,&Value::Null);
            }
            let post = &state["npc_world"]["placements"][0];
            assert_eq!(recent_walk(post), Some(segment));
            assert_eq!(post["anchor_prop_id"], anchor);
        }
        assert!(crossed, "Не прошла через порог, остановка {previous:?}");
        assert_eq!(activity(&state), expected);
        if minute == 240 {
            assert_eq!(previous, (59,15));
        } else {
            assert!(previous.0.abs_diff(45).max(previous.1.abs_diff(17)) <= 1);
        }
    }
}
