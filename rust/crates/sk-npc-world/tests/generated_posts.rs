//! Старые посты с координатами остаются на месте. Только у нового
//! рабочего с открытой опорой в событии есть идентификатор предмета.
use serde_json::{json, Value};
use sk_npc_world::npc_positioning::{apply_npc_world_event, plan_scene_npc_placement_events};
use sk_npc_world::residents::{needs_first_visit, new_scene_residents, POLICY};
use sk_tactical::tactical_map::{add_prop, create_tactical_map, serialize_tactical_map, CellPatch, TacticalMapOptions};

#[test]
fn legacy_stations_and_remembered_residents_are_not_relocated_or_recreated() {
    let mut map = create_tactical_map(&TacticalMapOptions {
        width: 18, height: 12, location_id: "town",
        fill: Some(CellPatch {passable:Some(true),revealed:Some(true),..CellPatch::default()}),
        ..TacticalMapOptions::default()
    }).unwrap();
    add_prop(&mut map, &json!({"id":"desk","assetId":"writing_desk","x":7,"y":7})).unwrap();
    let mut state = json!({
        "resident_policy_id":POLICY, "worldMap":{"locations":[{"id":"town","kind":"city","name":"Город"}]},
        "players":[{"id":"hero","x":1,"y":1,"hp":15}],
        "scene":{"location_id":"town","location":"Город","map":serialize_tactical_map(&map).unwrap()},
        "social":{"npcs":[
            {"id":"resident-old","name":"Тим","role":"носильщик","location_id":"town","visibility":"party","available":true,
                "tags":["resident","station:5,5","activity:carry"]},
            {"id":"resident-worker","name":"Ада","role":"писарь","location_id":"town","visibility":"party","available":true,
                "tags":["resident","station:7,6","anchor:desk","activity:study"]}
        ]}, "npc_world":{"placements":[]}
    });
    let planned = plan_scene_npc_placement_events(&state);
    assert_eq!(planned.len(), 2);
    for e in &planned {
        state["npc_world"] = apply_npc_world_event(state.get("npc_world"), e, &Value::Null);
    }
    let posts = state["npc_world"]["placements"].as_array().unwrap();
    let old = posts.iter().find(|p| p["npc_id"]=="resident-old").unwrap();
    assert_eq!((old["x"].clone(),old["y"].clone(),old["anchor_prop_id"].clone()),(json!(5),json!(5),json!("")));
    assert_eq!(posts.iter().find(|p| p["npc_id"]=="resident-worker").unwrap()["anchor_prop_id"], "desk");
    assert!(!needs_first_visit(&state));
    assert!(new_scene_residents(&state).is_empty());
    assert!(plan_scene_npc_placement_events(&state).is_empty());
    let mut restored = json!({"placements":[]});
    for e in &planned {
        restored = apply_npc_world_event(Some(&restored),e,&Value::Null);
    }
    assert_eq!(restored,state["npc_world"]);
}
