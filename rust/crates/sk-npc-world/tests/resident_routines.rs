//! Расписание вычисляется заново из времени и неизменного якоря.
//! Проход по рёбрам и события NpcMoved проверяются планировщиком отдельно.

use serde_json::{json, Value};
use sk_map_core::authored_location_maps::authored_location_map_for;
use sk_npc_world::npc_positioning::routines::{routine_activity, routine_goal};
use sk_tactical::tactical_map::{add_prop, cell_at, create_tactical_map, CellPatch, TacticalMap, TacticalMapOptions};

fn clock(elapsed: i64) -> Value {
    json!({"mechanics":{"world_time":{"elapsed_minutes":elapsed}}})
}

fn resident(id: &str, activity: &str, location: &str, anchor: &str) -> Value {
    json!({"id":id, "location_id":location, "tags":["resident",format!("activity:{activity}"),format!("anchor:{anchor}")]})
}

fn post(npc: &Value, x: i64, y: i64) -> Value {
    json!({"npc_id":npc["id"], "location_id":npc["location_id"], "x":x, "y":y})
}

fn town() -> TacticalMap {
    let mut map = authored_location_map_for(Some(&json!("astohan-mittlayd"))).unwrap();
    map.layers.revealed.clone_from(&map.layers.present);
    map
}

#[test]
fn weigher_goes_to_the_inn_and_finds_the_scales_again_after_a_day_or_reload() {
    let map = town();
    let npc = resident("resident-rina", "trade", &map.location_id, "astohan-mittlayd:scales_table-176");
    let start = post(&npc, 45, 16);
    assert_eq!(routine_goal(&clock(239), &npc, &start, &map), None);
    assert_eq!(cell_at(&map, 45, 16).unwrap().zone, "square");
    assert_eq!(cell_at(&map, 59, 15).unwrap().zone, "inn-hall");
    let mut at_table = post(&npc, 59, 15);
    at_table["placement_reason"] = json!("resident-route-v1");
    let restored: Value = serde_json::from_slice(&serde_json::to_vec(&at_table).unwrap()).unwrap();
    for minute in [240, 359, 240 + 1440] {
        let state = clock(minute);
        assert_eq!(routine_goal(&state, &npc, &start, &map), Some((59, 15)));
        assert_eq!(routine_goal(&state, &npc, &restored, &map), Some((59, 15)));
        assert_eq!(routine_activity(&state, &npc, &start, &map).unwrap()["kind"], "walk");
        assert_eq!(routine_activity(&state, &npc, &restored, &map).unwrap()["text"], "Обедает");
    }
    for minute in [360, 361, 360 + 1440] {
        let state = clock(minute);
        assert_eq!(routine_goal(&state, &npc, &restored, &map), Some((45, 16)));
        assert_eq!(routine_activity(&state, &npc, &restored, &map).unwrap()["kind"], "return");
    }
}

#[test]
fn kitchen_work_uses_the_inns_own_cauldron() {
    let map = town();
    let npc = resident("resident-fema", "cook", &map.location_id, "astohan-mittlayd:bar_counter-53");
    let state = clock(120);
    let goal = routine_goal(&state, &npc, &post(&npc, 67, 13), &map).unwrap();
    let cell = cell_at(&map, goal.0, goal.1).unwrap();
    assert!(cell.passable && cell.revealed && cell.zone == "inn-kitchen");
    assert_eq!(goal.0.abs_diff(70).max(goal.1.abs_diff(5)), 1);
    assert_eq!(routine_activity(&state, &npc, &post(&npc, goal.0, goal.1), &map).unwrap()["kind"], "cook");
}

#[test]
fn common_maps_require_a_real_visible_destination_and_allow_rest_across_midnight() {
    let mut map = create_tactical_map(&TacticalMapOptions {
        width: 15, height: 9, location_id: "yard",
        fill: Some(CellPatch {passable:Some(true), revealed:Some(true), ..CellPatch::default()}),
        ..TacticalMapOptions::default()
    }).unwrap();
    let npc = resident("resident-artisan", "craft", "yard", "work");
    let start = post(&npc, 4, 3);
    add_prop(&mut map, &json!({"id":"work","assetId":"workbench","x":4,"y":4})).unwrap();
    let lunch = clock(240);
    assert_eq!(routine_goal(&lunch, &npc, &start, &map), None);
    add_prop(&mut map, &json!({"id":"table","assetId":"table_long","x":10,"y":4})).unwrap();
    let seat = routine_goal(&lunch, &npc, &start, &map).unwrap();
    assert_eq!(seat, (9, 4));
    map.prop_mut("table").unwrap().state = "destroyed".into();
    assert_eq!(routine_goal(&lunch, &npc, &start, &map), None);
    add_prop(&mut map, &json!({"id":"seat","assetId":"bench","x":4,"y":7})).unwrap();
    for minute in [840, 960, 1319] {
        assert_eq!(routine_goal(&clock(minute), &npc, &start, &map), Some((4, 6)));
    }
    assert_eq!(routine_goal(&clock(1320), &npc, &start, &map), None);
    map.layers.revealed.fill(0);
    assert!(routine_activity(&clock(960), &npc, &start, &map).is_none());
}

#[test]
fn fixed_and_scripted_characters_are_never_reassigned() {
    let map = town();
    let npc = resident("resident-rina", "trade", &map.location_id, "astohan-mittlayd:scales_table-176");
    for patch in [
        json!({"tags":["resident","fixed-post","activity:trade","anchor:astohan-mittlayd:scales_table-176"]}),
        json!({"id":"astohan-ares"}), json!({"available":false}), json!({"location_id":"another"}),
        json!({"schedule":[{"start_minute":0,"end_minute":1440}]}),
    ] {
        let mut other = npc.clone();
        other.as_object_mut().unwrap().extend(patch.as_object().unwrap().clone());
        assert_eq!(routine_goal(&clock(240), &other, &post(&other, 45, 16), &map), None);
    }
}

#[test]
fn diners_keep_their_own_place_and_avoid_other_guests_and_heroes() {
    let mut map = create_tactical_map(&TacticalMapOptions {
        width: 18, height: 12, location_id: "hall",
        fill: Some(CellPatch { passable: Some(true), revealed: Some(true), ..CellPatch::default() }),
        ..TacticalMapOptions::default()
    }).unwrap();
    let npc = resident("resident-weigher", "trade", "hall", "work");
    let start = post(&npc, 3, 5);
    for (id, asset, x, y) in [("work", "scales_table", 3, 6), ("near", "table", 7, 6), ("far", "table_long", 13, 6)] {
        add_prop(&mut map, &json!({"id":id,"assetId":asset,"x":x,"y":y,"blocksMove":true})).unwrap();
    }
    let mut state = clock(240);
    assert_eq!(routine_goal(&state, &npc, &start, &map), Some((6, 6)));
    state["npc_world"] = json!({"placements":[{"npc_id":"resident-guest","location_id":"hall","x":6,"y":6}]});
    let (x, y) = routine_goal(&state, &npc, &start, &map).unwrap();
    assert_ne!((x, y), (6, 6));
    assert_eq!(x.abs_diff(7).max(y.abs_diff(6)), 1);
    // Даже после ухода соседей не пересаживается в середине обеда.
    let seated = post(&npc, x, y);
    assert_eq!(routine_goal(&clock(245), &npc, &seated, &map), Some((x, y)));
    state["players"] = json!([{"id":"hero","x":7,"y":5,"hp":8}]);
    let (x, y) = routine_goal(&state, &npc, &start, &map).unwrap();
    assert_eq!(x.abs_diff(13).max(y.abs_diff(6)), 1);
    state["players"] = json!([]);
    // За непроходимой полосой доступен только дальний стол.
    for y in 3..=9 {
        for x in 5..=9 {
            if x == 5 || x == 9 || y == 3 || y == 9 {
                sk_tactical::tactical_map::set_cell(&mut map, x, y, &CellPatch { passable: Some(false), ..CellPatch::default() }).unwrap();
            }
        }
    }
    let (x, y) = routine_goal(&state, &npc, &start, &map).unwrap();
    assert_eq!(x.abs_diff(13).max(y.abs_diff(6)), 1);
}

#[test]
fn an_unseen_kitchen_does_not_hide_the_water_barrel_or_allow_a_walk_through_fog() {
    use sk_tactical::tactical_map::set_cell;
    let mut map = create_tactical_map(&TacticalMapOptions {
        width: 18, height: 12, location_id: "yard",
        fill: Some(CellPatch { passable: Some(true), revealed: Some(true), ..CellPatch::default() }),
        ..TacticalMapOptions::default()
    }).unwrap();
    let mut npc = resident("resident-0123456789abcdef", "cook", "yard", "hidden-stove");
    npc["name"] = json!("Марла Дорн");
    npc["tags"].as_array_mut().unwrap().push(json!("station:3,5"));
    let start = post(&npc, 3, 5);
    let morning = clock(60);
    add_prop(&mut map, &json!({"id":"hidden-stove","assetId":"kitchen_stove","x":14,"y":7})).unwrap();
    set_cell(&mut map, 14, 7, &CellPatch { revealed: Some(false), ..CellPatch::default() }).unwrap();
    assert!(routine_goal(&morning, &npc, &start, &map).is_none());
    add_prop(&mut map, &json!({"id":"rain","assetId":"rain_barrel","x":10,"y":5})).unwrap();
    assert_eq!(routine_goal(&morning, &npc, &start, &map), Some((9, 5)));
    let activity = routine_activity(&morning, &npc, &start, &map).unwrap();
    assert_eq!(activity["text"], "Идёт за водой для работы");
    let mut away = post(&npc, 9, 5);
    away["placement_reason"] = json!("resident-route-v1");
    assert_eq!(routine_goal(&clock(240), &npc, &away, &map), Some((3, 5)));
    let mut occupied = morning.clone();
    occupied["players"] = json!([{"id":"hero","x":10,"y":5,"hp":8}]);
    assert!(routine_goal(&occupied, &npc, &start, &map).is_none());
    for y in 0..map.height {
        set_cell(&mut map, 6, y, &CellPatch { revealed: Some(false), ..CellPatch::default() }).unwrap();
    }
    assert!(routine_goal(&morning, &npc, &start, &map).is_none());
    // Работа с припасами у своего поста важнее запасного похода за водой.
    add_prop(&mut map, &json!({"id":"grain","assetId":"sack","x":5,"y":5})).unwrap();
    assert_eq!(routine_goal(&morning, &npc, &start, &map), Some((4, 5)));
    assert_eq!(routine_activity(&morning, &npc, &start, &map).unwrap()["text"], "Идёт за припасами");
}
