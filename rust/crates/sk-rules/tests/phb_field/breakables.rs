use super::*;
use sk_tactical::{
    combat_bounds::{scene_tactical_map, write_scene_tactical_map},
    tactical_map as tm,
};

#[test]
fn strike_replays_damage_and_collapse() {
    for (asset, kind, hp) in [
        ("crate", "suspended", 4),
        ("barrel", "", 10),
        ("woodpile", "bridge-deck", 10),
        ("crate", "", 15),
    ] {
        let mut state = initial("fighter", &[]);
        let mut map = tm::tactical_map_from_legacy_cells(
            state["scene"]["cells"].as_array().unwrap(),
            &Default::default(),
        )
        .unwrap();
        tm::add_prop(&mut map,&json!({"id":"target","assetId":asset,"x":3.5,"y":2.5,"footprint":[{"x":3,"y":2}],"destructible":true,"hp":hp,"state":kind,"blocksMove":kind.is_empty()})).unwrap();
        write_scene_tactical_map(&mut state, &map).unwrap();
        let cmd = json!({"command_type":"OperateSceneObject","command_id":"strike","actor_id":"caster","prop_id":"target","intent":"strike","server_authoritative":true});
        let (_, miss) = resolve(&state, &cmd, 1).unwrap();
        assert_eq!(
            scene_tactical_map(&miss)
                .unwrap()
                .prop("target")
                .unwrap()
                .hp,
            hp
        );
        assert!(resolve(&miss, &cmd, 20).is_err());
        let (events, result) = resolve(&state, &cmd, 20).unwrap();
        let map = scene_tactical_map(&result).unwrap();
        let target = map.prop("target").unwrap();
        assert_eq!(target.hp, (hp - 10).max(0));
        assert_eq!(
            count(&events, "DamageApplied"),
            usize::from(kind == "suspended")
        );
        if hp <= 10 {
            assert!(!target.blocks_move && !target.destructible);
            assert_eq!(tm::cell_at(&map, 3, 2).unwrap().move_cost, 2);
        }
        state["players"][0]["x"] = json!(0);
        reject(&state, &cmd, "SCENE_OBJECT_OUT_OF_REACH");
    }
}

#[test]
fn striking_through_a_door_requires_breaking_it_first() {
    let mut state = initial("fighter", &[]);
    let mut map = tm::tactical_map_from_legacy_cells(
        state["scene"]["cells"].as_array().unwrap(),
        &Default::default(),
    )
    .unwrap();
    tm::set_door(&mut map,&json!({"id":"gate","x":2,"y":2,"dir":"e","state":"closed","blocksMove":true,"blocksSight":true})).unwrap();
    tm::add_prop(&mut map,&json!({"id":"cask","assetId":"barrel","x":3.5,"y":2.5,"footprint":[{"x":3,"y":2}],"destructible":true,"hp":8})).unwrap();
    write_scene_tactical_map(&mut state, &map).unwrap();
    let hit = json!({"command_type":"OperateSceneObject","command_id":"hit","actor_id":"caster","prop_id":"cask","intent":"strike","server_authoritative":true});
    reject(&state, &hit, "SCENE_OBJECT_OUT_OF_REACH");
    let force = json!({"command_type":"OperateDoor","command_id":"force","actor_id":"caster","door_id":"gate","intent":"force","server_authoritative":true});
    let (_, after) = resolve(&state, &force, 20).unwrap();
    assert_eq!(
        scene_tactical_map(&after)
            .unwrap()
            .door("gate")
            .unwrap()
            .state,
        "broken"
    );
    assert_eq!(
        after["mechanics"]["combat"]["action_economy"]["caster"]["action"],
        false
    );
}
