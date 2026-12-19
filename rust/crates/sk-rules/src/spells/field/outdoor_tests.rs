use serde_json::{json, Value};
use sk_geometry::Point;
use sk_tactical::tactical_map as tm;

use super::scouted_cells;

fn meadow() -> (Value, tm::TacticalMap) {
    let mut map = tm::create_tactical_map(&tm::TacticalMapOptions {
        width: 18, height: 5, size_class: "region", theme: "forest", ..Default::default()
    }).unwrap();
    tm::add_zone(&mut map, &json!({ "id": "meadow", "kind": "exterior", "lightLevel": "bright" })).unwrap();
    for y in 0..5 {
        for x in 0..18 {
            tm::set_cell(&mut map, x, y, &tm::CellPatch { passable: Some(true), zone: Some("meadow"), ..Default::default() }).unwrap();
        }
    }
    let state = json!({
        "ruleset_id": "dnd_5e_2014", "players": [{"id":"hero","hp":30}],
        "scene": {"map": {"sizeClass":"region","theme":"forest"}},
        "mechanics": { "world_time":{"elapsed_minutes":240}, "weather_pins":[{"day":0,"weather":"clear"}] }
    });
    (state, map)
}

fn visible(state: &Value, map: &tm::TacticalMap, x: i64) -> bool {
    scouted_cells(state, "hero", Point::new(1.0, 2.0), map.clone()).contains(&json!({"x":x, "y":2}))
}

#[test]
fn distant_scouting_requires_an_open_lit_ray() {
    let (state, map) = meadow();
    assert!(visible(&state, &map, 13));
    assert!(!visible(&state, &map, 14));
    for asset in ["boulder", "tree_birch"] {
        let mut blocked = map.clone();
        tm::add_prop(&mut blocked, &json!({"id":"prop","assetId":asset,"x":8.5,"y":2.5,"blocksMove":true,"footprint":[{"x":8,"y":2}]})).unwrap();
        assert!(visible(&state, &blocked, 8));
        assert!(!visible(&state, &blocked, 9));
    }
    let mut wall = map.clone();
    tm::set_edge_json(&mut wall, 8, 2, 9, 2, &json!({"kind":"wall","blocksSight":true})).unwrap();
    assert!(!visible(&state, &wall, 9));
    for (kind, light) in [("interior", "bright"), ("exterior", "dark")] {
        let mut blocked = map.clone();
        tm::add_zone(&mut blocked, &json!({"id":"shade","kind":kind,"lightLevel":light})).unwrap();
        tm::set_cell(&mut blocked, 8, 2, &tm::CellPatch {zone:Some("shade"), ..Default::default()}).unwrap();
        assert!(!visible(&state, &blocked, 8));
        assert!(!visible(&state, &blocked, 9));
    }
}

#[test]
fn daylight_does_not_extend_other_scenes_or_poor_visibility() {
    let (state, map) = meadow();
    for (path, value) in [
        ("/mechanics/world_time/elapsed_minutes", json!(900)),
        ("/mechanics/weather_pins/0/weather", json!("fog")),
        ("/mechanics/weather_pins/0/weather", json!("rain")),
        ("/mechanics/weather_pins/0/weather", json!("storm")),
        ("/scene/map/theme", json!("settlement")),
        ("/scene/map/sizeClass", json!("arena")),
    ] {
        let mut changed = state.clone();
        *changed.pointer_mut(path).unwrap() = value;
        assert!(visible(&changed, &map, 7), "{path}");
        assert!(!visible(&changed, &map, 8), "{path}");
    }
    let mut blind = state.clone();
    blind["mechanics"]["conditions"] = json!({"hero":[{"id":"blinded"}]});
    assert!(!visible(&blind, &map, 2));
}
