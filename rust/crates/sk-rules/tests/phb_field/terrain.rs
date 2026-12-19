use super::*;
use sk_geometry::Point;
use sk_rules::tactical_geometry::assert_clear_trajectory;

fn advance(state: &Value, seconds: i64) -> Value {
    let command = json!({"command_type":"AdvanceTime","command_id":format!("wait-{seconds}"),"actor_id":"caster","amount":seconds,"unit":"second"});
    resolve(state, &command, 1).unwrap().1
}

fn wall() -> Value {
    let mut state = initial("wizard", &["wall-of-stone", "passwall"]);
    state["mechanics"]["combat"]["active"] = json!(false);
    for cell in state["scene"]["cells"].as_array_mut().unwrap() {
        cell["material"] = json!("stone");
    }
    let mut command = cast("wall-of-stone", 6, 2);
    command["spell_option"] = json!("panels-10");
    reject(&state, &command, "WALL_PLACEMENT_UNAVAILABLE");
    command["spell_option"] = json!("panels-1");
    let (_, after) = resolve(&state, &command, 1).unwrap();
    assert_eq!(
        after["mechanics"]["active_effects"][0]["cells"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    after
}

fn open(state: &Value) -> bool {
    assert_clear_trajectory(state, Point::new(5., 2.), Point::new(6., 2.)).is_ok()
}

#[test]
fn permanent_only_after_full_concentration() {
    let before = advance(&wall(), 599);
    assert!(!open(&before));
    let end = json!({"command_type":"EndConcentration","actor_id":"caster","command_id":"wall-end","server_authoritative":true});
    assert!(open(&resolve(&before, &end, 1).unwrap().1));
    let settled = advance(&before, 1);
    assert_eq!(settled["mechanics"]["active_effects"], json!([]));
    assert!(!open(&settled));
}

#[test]
fn passage_opens_only_one_edge_and_closes_at_an_hour() {
    let state = advance(&wall(), 600);
    let mut command = cast("passwall", 5, 2);
    command["spell_option"] = json!("west");
    reject(&state, &command, "PASSAGE_WALL_REQUIRED");
    command["spell_option"] = json!("east");
    let (_, after) = resolve(&state, &command, 1).unwrap();
    assert!(open(&after));
    assert_eq!(after["scene"]["map"], state["scene"]["map"]);
    assert!(assert_clear_trajectory(&after, Point::new(5., 1.), Point::new(6., 1.)).is_err());
    reject(&after, &command, "PASSAGE_WALL_REQUIRED");
    let expiring = advance(&after, 3599);
    assert!(open(&expiring));
    assert!(!open(&advance(&expiring, 1)));
}

fn cargo(weight: i64) -> Value {
    use sk_tactical::tactical_map as tm;
    let mut state = initial("wizard", &["telekinesis"]);
    let mut map = tm::tactical_map_from_legacy_cells(
        state["scene"]["cells"].as_array().unwrap(),
        &Default::default(),
    )
    .unwrap();
    tm::add_prop(&mut map, &json!({"id":"cargo","assetId":"crate","x":4.5,"y":3.5,"footprint":[{"x":4,"y":3}],"looseWeightLb":weight,"blocksMove":true})).unwrap();
    sk_tactical::combat_bounds::write_scene_tactical_map(&mut state, &map).unwrap();
    state
}

#[test]
fn telekinesis_uses_only_recorded_mass_and_one_slot() {
    let mut command = cast("telekinesis", 10, 3);
    command["item_id"] = json!("cargo");
    command["weight_lb"] = json!(1);
    reject(&cargo(1001), &command, "TELEKINESIS_TOO_HEAVY");
    reject(&cargo(0), &command, "TELEKINESIS_LOOSE_OBJECT_REQUIRED");
    let before = cargo(1000);
    command["to"]["x"] = json!(11);
    reject(&before, &command, "TELEKINESIS_DISTANCE");
    command["to"]["x"] = json!(10);
    let (events, mut state) = resolve(&before, &command, 1).unwrap();
    assert_eq!(count(&events, "SpellObjectMoved"), 1);
    assert_eq!(count(&events, "ResourceSpent"), 1);
    let prop = |state: &Value| {
        sk_tactical::combat_bounds::scene_tactical_map(state)
            .unwrap()
            .props[0]
            .clone()
    };
    assert_eq!(prop(&state).x, 10.5);
    assert_eq!(prop(&state).footprint, [sk_core::Point::new(10, 3)]);
    let repeat = json!({"command_type":"UseCombatAction","command_id":"move-again","actor_id":"caster","action_id":"telekinesis-move","item_id":"cargo","to":{"x":8,"y":3},"server_authoritative":true});
    assert!(resolve(&state, &repeat, 1).is_err());
    state["mechanics"]["combat"]["action_economy"]["caster"] =
        before["mechanics"]["combat"]["action_economy"]["caster"].clone();
    let (again, moved) = resolve(&state, &repeat, 1).unwrap();
    assert_eq!(count(&again, "ResourceSpent"), 0);
    assert_eq!(prop(&moved).x, 8.5);
    assert_eq!(prop(&moved).loose_weight_lb, Some(1000));
}

#[test]
fn telekinesis_does_not_cross_walls() {
    use sk_tactical::tactical_map as tm;
    let mut state = cargo(100);
    let mut map = sk_tactical::combat_bounds::scene_tactical_map(&state).unwrap();
    tm::set_edge(
        &mut map,
        5,
        3,
        6,
        3,
        &tm::EdgePatch {
            kind: Some("wall"),
            ..Default::default()
        },
    )
    .unwrap();
    sk_tactical::combat_bounds::write_scene_tactical_map(&mut state, &map).unwrap();
    let mut command = cast("telekinesis", 7, 3);
    command["item_id"] = json!("cargo");
    assert!(resolve(&state, &command, 1).is_err());
}

#[test]
fn telekinesis_in_exploration_still_costs_a_round() {
    let mut before = cargo(70);
    before["mechanics"]["combat"]["active"] = json!(false);
    let mut command = cast("telekinesis", 6, 3);
    command["item_id"] = json!("cargo");
    let (_, after) = resolve(&before, &command, 1).unwrap();
    let repeat = json!({"command_type":"UseCombatAction","command_id":"carry-again","actor_id":"caster","action_id":"telekinesis-move","item_id":"cargo","to":{"x":8,"y":3},"server_authoritative":true});
    let (_, moved) = resolve(&after, &repeat, 1).unwrap();
    assert_eq!(sk_rules::world_clock::world_time_seconds(&moved), 6.);
    let expired = advance(&moved, 594);
    assert!(resolve(&expired, &repeat, 1).is_err());
}

#[test]
fn move_earth_changes_only_the_chosen_patch_and_takes_ten_minutes() {
    use sk_tactical::tactical_map as tm;
    let mut state = initial("wizard", &["move-earth"]);
    for cell in state["scene"]["cells"].as_array_mut().unwrap() {
        cell["material"] = json!("earth");
    }
    let map = tm::tactical_map_from_legacy_cells(
        state["scene"]["cells"].as_array().unwrap(),
        &Default::default(),
    )
    .unwrap();
    sk_tactical::combat_bounds::write_scene_tactical_map(&mut state, &map).unwrap();
    let mut command = cast("move-earth", 6, 2);
    command["spell_option"] = json!("raise");
    reject(&state, &command, "MOVE_EARTH_REQUIRES_EXPLORATION");
    state["mechanics"]["combat"]["active"] = json!(false);
    let (events, raised) = resolve(&state, &command, 1).unwrap();
    assert_eq!(count(&events, "SpellTerrainShaped"), 1);
    assert_eq!(sk_rules::world_clock::world_time_seconds(&raised), 600.);
    let height = |state: &Value, x, y| {
        tm::cell_at(
            &sk_tactical::combat_bounds::scene_tactical_map(state).unwrap(),
            x,
            y,
        )
        .unwrap()
        .elevation
    };
    assert_eq!(height(&raised, 6, 2), 5);
    assert_eq!(height(&raised, 7, 3), 5);
    assert_eq!(height(&raised, 8, 3), 0);
    let repeat = json!({"command_type":"UseCombatAction","command_id":"earth-again","actor_id":"caster","action_id":"move-earth-repeat","to":{"x":10,"y":2},"server_authoritative":true});
    let (again, next) = resolve(&raised, &repeat, 1).unwrap();
    assert_eq!(count(&again, "ResourceSpent"), 0);
    assert_eq!(sk_rules::world_clock::world_time_seconds(&next), 1200.);
    assert_eq!(height(&next, 10, 2), 5);
    let expired = advance(&next, 6000);
    assert!(resolve(&expired, &repeat, 1).is_err());
    assert_eq!(height(&expired, 6, 2), 5);
}

#[test]
fn thunderwave_moves_only_wholly_covered_loose_cargo_until_a_barrier() {
    use sk_tactical::tactical_map as tm;
    for (weight, wall, span, expected) in [(0,false,1,4), (1200,false,1,6), (50,true,1,5), (50,false,2,6), (50,false,3,4)] {
        let mut state = initial("wizard", &["thunderwave"]);
        let mut map = tm::tactical_map_from_legacy_cells(state["scene"]["cells"].as_array().unwrap(), &Default::default()).unwrap();
        let footprint:Vec<_> = (0..span).map(|i|json!({"x":4+i,"y":3})).collect();
        tm::add_prop(&mut map, &json!({"id":"cargo","assetId":"crate","x":4.5,"y":3.5,"footprint":footprint,
            "looseWeightLb":weight,"blocksMove":true})).unwrap();
        if wall {
            tm::set_edge(&mut map,5,3,6,3,&tm::EdgePatch{kind:Some("wall"),..Default::default()}).unwrap();
        }
        sk_tactical::combat_bounds::write_scene_tactical_map(&mut state, &map).unwrap();
        let (events,after) = resolve(&state,&cast("thunderwave",4,2),1).unwrap();
        let moved = sk_tactical::combat_bounds::scene_tactical_map(&after).unwrap();
        assert_eq!(count(&events,"SpellThunderHeard"),1);
        assert_eq!(count(&events,"SpellObjectMoved"),usize::from(expected!=4));
        assert_eq!(moved.props[0].x,expected as f64 + 0.5);
        for (i,c) in moved.props[0].footprint.iter().enumerate() {
            assert_eq!(c.x,expected + i as i64);
        }
    }
}

#[test]
fn force_dome_closes_every_side_and_panel_count_is_exact() {
    let state = initial("wizard", &["wall-of-force"]);
    let mut command = cast("wall-of-force", 8, 5);
    command["spell_option"] = json!("dome");
    let (_, after) = resolve(&state, &command, 1).unwrap();
    let center = Point::new(8., 5.);
    for (x,y) in [(12.,5.), (4.,5.), (8.,9.), (8.,1.), (11.,8.)] {
        let outside = Point::new(x,y);
        assert!(assert_clear_trajectory(&after, center, outside).is_err(), "{outside:?}");
        assert!(assert_clear_trajectory(&after, outside, center).is_err());
    }
    assert!(assert_clear_trajectory(&after, center, Point::new(7., 5.)).is_ok());
    command["to"] = json!({"x":8,"y":2});
    command["spell_option"] = json!("panels-1");
    let (_, line) = resolve(&state, &command, 1).unwrap();
    assert_eq!(line["mechanics"]["active_effects"][0]["cells"].as_array().unwrap().len(), 2);
    command["spell_option"] = json!("panels-10");
    reject(&state, &command, "WALL_PLACEMENT_UNAVAILABLE");
}
