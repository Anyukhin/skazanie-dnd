use super::*;

fn state(location: &str, x: f64, z: f64) -> Value {
    json!({
        "scene":{"location_id":location},
        "players":[{"id":"hero","hp":20}],
        "mechanics":{"positions":{"hero":{"x":1,"y":1,"world":{"x":x,"z":z,"location_id":location}}}}
    })
}

#[test]
fn uses_walk_position_and_rejects_spoofed_points_without_moving() {
    let mut s = state(CITY, 1104., 224.);
    let before = s.clone();
    let target = json!({"x":1104,"z":234});
    assert_eq!(
        validate(&s, "hero", &target, 150.).unwrap(),
        json!({"x":1104.0,"z":234.0,"floor":0,"location_id":CITY})
    );
    assert_eq!(s, before);
    for forged in [
        json!({"x":1104,"z":234,"floor":2}),
        json!({"x":1104,"z":234,"floor":null}),
        json!({"x":1104,"z":234,"location_id":CITY}),
        json!({"x":"1104","z":234}),
        json!({"x":1104,"z":234,"origin":{"x":1104,"z":234}}),
        json!({"x":1e100,"z":234}),
    ] {
        assert_eq!(
            validate(&s, "hero", &forged, 150.).unwrap_err().code(),
            Some("INVALID_WORLD_POINT")
        );
    }
    s["mechanics"]["positions"]["hero"]["world"]["location_id"] = json!("astohan-mittlayd");
    assert_eq!(
        validate(&s, "hero", &target, 150.).unwrap_err().code(),
        Some("WORLD_POSITION_REQUIRED")
    );
    s["mechanics"]["positions"]["hero"]
        .as_object_mut()
        .unwrap()
        .remove("world");
    assert!(validate(&s, "hero", &target, 150.).is_ok());
    s["mechanics"]["combat"] = json!({"active":true});
    assert!(origin(&s, "hero").is_none());
}

#[test]
fn range_and_radius_use_scene_metres_in_fields_and_settlements() {
    let field = state("astohan-mittlayd", 800., 400.);
    let boundary = json!({"x":800.+30.*0.3048/1.25,"z":400});
    let far = json!({"x":808,"z":400});
    assert!(validate(&field, "hero", &boundary, 30.).is_ok());
    assert_eq!(
        validate(&field, "hero", &far, 30.).unwrap_err().code(),
        Some("WORLD_POINT_OUT_OF_RANGE")
    );
    let start = origin(&field, "hero").unwrap();
    assert!(hits(&start, &boundary, 30., false));
    assert!(!hits(&start, &far, 30., true));
    let village = state("astohan-mittlayd", 1064., 755.);
    assert!(validate(&village, "hero", &json!({"x":1065,"z":755}), 5.).is_ok());
}

#[test]
fn walls_and_floors_block_while_water_and_props_remain_targetable() {
    let s = state(CITY, 1104., 224.);
    assert!(validate(&s, "hero", &json!({"x":1096.28,"z":223.43}), 30.).is_ok());
    let wharf = state("astohan-mittlayd", 1046.7, 670.3);
    assert!(validate(&wharf, "hero", &json!({"x":1041,"z":670}), 30.).is_ok());
    let inside = json!({"x":1104,"z":189});
    let outside = json!({"x":1104,"z":187});
    let street = state(CITY, 1104., 187.);
    assert_eq!(
        validate(&street, "hero", &inside, 30.).unwrap_err().code(),
        Some("WORLD_POINT_BLOCKED")
    );
    assert!(!hits(&outside, &inside, 20., true));
    let upstairs = json!({"x":1124.95,"z":207.43,"floor":1});
    let downstairs = json!({"x":1124.95,"z":207.43,"floor":0});
    assert!(!hits(&upstairs, &downstairs, 20., true));
    let mut landing = state(CITY, 1124.95, 207.43);
    landing["mechanics"]["positions"]["hero"]["world"]["floor"] = json!(1);
    assert!(validate(&landing, "hero", &upstairs, 30.).is_ok());
    assert_eq!(
        validate(&landing, "hero", &downstairs, 30.)
            .unwrap_err()
            .code(),
        Some("WORLD_POINT_BLOCKED")
    );
}

#[test]
fn spread_can_round_an_exposed_corner_but_not_ignore_range() {
    let a = json!({"x":1095,"z":190});
    let b = json!({"x":1098,"z":187});
    assert!(!hits(&a, &b, 20., false));
    assert!(hits(&a, &b, 20., true));
    assert!(!hits(&a, &b, 10., true));
}

#[test]
fn observer_must_see_both_endpoints_in_the_same_scene() {
    let street = state(CITY, 1104., 187.);
    let from = json!({"location_id":CITY,"x":1104,"z":186,"floor":0});
    let to = json!({"location_id":CITY,"x":1104,"z":184,"floor":0});
    assert!(sees_world_cast(&street, "hero", &from, &to));
    for hidden in [
        json!({"location_id":CITY,"x":1104,"z":189,"floor":0}),
        json!({"location_id":CITY,"x":1104,"z":186,"floor":1}),
        json!({"location_id":"astohan-mittlayd","x":1104,"z":186,"floor":0}),
        json!({"location_id":CITY,"x":1104,"z":126,"floor":0}),
    ] {
        assert!(!sees_world_cast(&street, "hero", &from, &hidden));
        assert!(!sees_world_cast(&street, "hero", &hidden, &to));
    }
}

#[test]
fn warehouse_walls_block_but_their_open_doors_do_not() {
    for h in &MAP.warehouses {
        let (s, c) = h.yaw.sin_cos();
        let at = |depth: f64| json!({"x":h.x+s*depth,"z":h.z+c*depth});
        let d = h.depth / 2.;
        assert!(!hits(&at(-d - 1.), &at(-d + 1.), 20., true));
        assert!(hits(&at(d + 1.), &at(d - 1.), 20., false));
    }
}
