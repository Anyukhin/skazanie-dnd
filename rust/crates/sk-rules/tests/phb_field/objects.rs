use super::*;
use sk_tactical::{
    combat_bounds::{scene_tactical_map, write_scene_tactical_map},
    tactical_map as tm,
};

fn yard(wall: bool) -> Value {
    let mut state = initial(
        "wizard",
        &[
            "fire-bolt",
            "fireball",
            "lightning-bolt",
            "create-bonfire",
            "burning-hands",
            "sleet-storm",
            "shatter",
        ],
    );
    let mut map = tm::tactical_map_from_legacy_cells(
        state["scene"]["cells"].as_array().unwrap(),
        &Default::default(),
    )
    .unwrap();
    for (id, asset, x, y, hp) in [
        ("load", "crate_stack", 4, 2, 50),
        ("rock", "boulder", 5, 2, 30),
        ("decor", "crate", 4, 3, 0),
        ("far", "sack", 11, 6, 3),
    ] {
        let footprint = if id == "load" {
            json!([{"x":4,"y":2},{"x":4,"y":1}])
        } else {
            json!([{"x":x,"y":y}])
        };
        tm::add_prop(&mut map,&json!({"id":id,"assetId":asset,"x":x as f64+0.5,"y":y as f64+0.5,"footprint":footprint,"destructible":hp>0,"hp":hp})).unwrap();
    }
    if wall {
        for y in 0..10 {
            tm::set_edge(
                &mut map,
                3,
                y,
                4,
                y,
                &tm::EdgePatch {
                    kind: Some("wall"),
                    ..Default::default()
                },
            )
            .unwrap();
        }
    }
    write_scene_tactical_map(&mut state, &map).unwrap();
    state
}

#[test]
fn fire_ignites_one_object_once_and_storm_puts_it_out() {
    for spell in [
        "fireball",
        "burning-hands",
        "lightning-bolt",
        "create-bonfire",
    ] {
        let state = yard(false);
        let (events, mut after) = resolve(&state, &cast(spell, 4, 2), 1).unwrap();
        assert_eq!(count(&events, "SpellObjectChanged"), 1, "{spell}");
        let map = scene_tactical_map(&after).unwrap();
        assert_eq!(map.prop("load").unwrap().state, "burning-object");
        assert_eq!(map.prop("load").unwrap().hp, 50);
        assert!(map.prop("rock").unwrap().state.is_empty());
        assert!(map.prop("decor").unwrap().state.is_empty());
        assert!(after["mechanics"]["active_effects"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["burning_prop_id"] == "load"));
        after["mechanics"]["combat"]["action_economy"] =
            state["mechanics"]["combat"]["action_economy"].clone();
        let (_, doused) = resolve(&after, &cast("sleet-storm", 4, 2), 1).unwrap();
        assert!(scene_tactical_map(&doused)
            .unwrap()
            .prop("load")
            .unwrap()
            .state
            .is_empty());
        assert!(!doused["mechanics"]["active_effects"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["burning_prop_id"] == "load"));
    }
}

#[test]
fn line_stops_at_wall_and_metric_aim_matches_objects() {
    let mut command = cast("lightning-bolt", 3, 2);
    command["combat_point"] = json!({"x":4.572,"z":3.048});
    for wall in [false, true] {
        let (events, _) = resolve(&yard(wall), &command, 1).unwrap();
        assert_eq!(count(&events, "SpellObjectChanged"), usize::from(!wall));
    }
}

#[test]
fn shatter_uses_shared_damage_and_destroys_an_isolated_object() {
    let state = yard(false);
    let (events, after) = resolve(&state, &cast("shatter", 4, 2), 2).unwrap();
    assert_eq!(count(&events, "SpellObjectChanged"), 2);
    let map = scene_tactical_map(&after).unwrap();
    assert_eq!(map.prop("rock").unwrap().hp, 24);
    assert_eq!(map.prop("load").unwrap().hp, 44);
    assert_eq!(after["enemies"][0]["hp"], 94);
    let (events, after) = resolve(&state, &cast("shatter", 11, 6), 2).unwrap();
    assert_eq!(count(&events, "SpellObjectChanged"), 1);
    assert!(scene_tactical_map(&after).unwrap().prop("far").is_none());
}

#[test]
fn bolt_requires_a_visible_object_and_only_ignites_on_a_hit() {
    let mut command = cast("fire-bolt", 4, 2);
    command["item_id"] = json!("load");
    reject(&yard(true), &command, "INVALID_SPELL_OBJECT");
    let mut invalid = command.clone();
    invalid["item_id"] = json!("decor");
    reject(&yard(false), &invalid, "INVALID_SPELL_OBJECT");
    let (events, after) = resolve(&yard(false), &command, 1).unwrap();
    assert_eq!(count(&events, "AttackResolved"), 1);
    assert_eq!(count(&events, "SpellObjectChanged"), 0);
    assert_eq!(
        scene_tactical_map(&after).unwrap().prop("load").unwrap().hp,
        50
    );
    let (events, after) = resolve(&yard(false), &command, 10).unwrap();
    assert_eq!(count(&events, "SpellObjectChanged"), 1);
    assert_eq!(count(&events, "DamageApplied"), 0);
    for kind in ["SpellCast", "AttackResolved"] {
        let event = events.iter().find(|e| e["event_type"] == kind).unwrap();
        assert_eq!(event["target_ids"], json!([]));
        assert_eq!(event["payload"]["prop_id"], "load");
    }
    assert!(events
        .iter()
        .filter(|e| e["event_type"] == "SpellObjectChanged")
        .all(|e| e["visibility"] == "gm_only"));
    let map = scene_tactical_map(&after).unwrap();
    assert_eq!(map.prop("load").unwrap().hp, 20);
    assert_eq!(map.prop("load").unwrap().state, "burning-object");
    let (_, after) = resolve(&yard(false), &command, 20).unwrap();
    assert!(scene_tactical_map(&after).unwrap().prop("load").is_none());
}

#[test]
fn no_reignition_before_expiry_or_damage_to_the_caster() {
    let mut before = yard(false);
    before["mechanics"]["combat"]["active"] = json!(false);
    let mut shot = cast("fire-bolt", 4, 2);
    shot["item_id"] = json!("load");
    let (_, mut lit) = resolve(&before, &shot, 10).unwrap();
    assert_eq!(lit["players"][0]["hp"], 100);
    lit["mechanics"]["combat"] = before["mechanics"]["combat"].clone();
    let (events, mut after) = resolve(&lit, &cast("fireball", 4, 2), 1).unwrap();
    after["mechanics"]["combat"]["active"] = json!(false);
    assert_eq!(count(&events, "SpellObjectChanged"), 0);
    assert_eq!(
        after["mechanics"]["active_effects"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|e| e["burning_prop_id"] == "load")
            .count(),
        1
    );
    let advance = json!({"command_type":"AdvanceTime","command_id":"wait","actor_id":"caster","amount":18,"unit":"second"});
    let (_, cooled) = resolve(&after, &advance, 1).unwrap();
    let map = scene_tactical_map(&cooled).unwrap();
    assert_eq!(map.prop("load").unwrap().hp, 20);
    assert!(map.prop("load").unwrap().state.is_empty());
}

#[test]
fn cannot_mix_object_and_actor_or_select_a_hidden_load() {
    let mut command = cast("fire-bolt", 4, 2);
    command["item_id"] = json!("load");
    let mut state = yard(false);
    let mut map = scene_tactical_map(&state).unwrap();
    tm::set_cell(
        &mut map,
        4,
        2,
        &tm::CellPatch {
            revealed: Some(false),
            ..Default::default()
        },
    )
    .unwrap();
    write_scene_tactical_map(&mut state, &map).unwrap();
    reject(&state, &command, "INVALID_SPELL_OBJECT");
    command["target_id"] = json!("enemy");
    reject(&yard(false), &command, "INVALID_SPELL_OBJECT");
}

#[test]
fn ally_in_area_is_not_spared_when_a_prop_is_ignited() {
    for spell in ["fireball", "burning-hands", "lightning-bolt"] {
        let mut state = yard(false);
        state["players"][1]["x"] = json!(4);
        state["players"][1]["y"] = json!(2);
        let (events, after) = resolve(&state, &cast(spell, 4, 2), 1).unwrap();
        assert!(after["players"][1]["hp"].as_i64().unwrap() < 100, "{spell}");
        assert_eq!(count(&events, "SpellObjectChanged"), 1);
    }
}
