use serde_json::json;
use sk_map_core::map_quality::{audit_tactical_map, program_report, ProgramOptions};
use sk_settlements::scene_program_layout::apply_scene_plan;
use sk_tactical::tactical_map::{self as tm, EdgeKind};
use sk_themes::scene_themes::build_themed_scene;

#[test]
fn surface_temple_has_clear_aisle_side_approach_and_daylight_at_altar() {
    for (seed, description, incense) in [
        ("s1", "Перед алтарём стоит купель и жаровня, у колонн горят курильницы.", true),
        ("s2", "Перед алтарём стоит купель и жаровня, у колонн горят курильницы.", true),
        ("s3", "Перед алтарём стоит купель и жаровня, у колонн горят курильницы.", true),
        ("s4", "Перед алтарём стоит купель и жаровня, у колонн горят курильницы.", true),
        ("s5", "Перед алтарём стоит купель и жаровня, у колонн горят курильницы.", true),
        ("holdout", "В храме при монастыре паломники сидят на скамьях перед реликварием.", false),
    ] {
        let scene = build_themed_scene(&json!({ "location": "Храм", "description": description, "seed": seed })).expect("храм");
        let map = scene.map;
        let spawn = map.spawn_points.iter().find(|point| point.role == "party").expect("вход");
        let edge_ends = |edge: &tm::TacticalEdge| [(edge.x, edge.y), tm::edge_neighbor(edge.x, edge.y, edge.dir)];
        let zone_at = |(x, y)| tm::cell_at(&map, x, y).filter(|cell| cell.passable).map(|cell| cell.zone);
        let windows: Vec<_> = map.edges().filter(|edge| edge.kind == EdgeKind::Window).collect();
        assert_eq!(windows.len(), 3, "{seed}");
        for window in windows {
            let sides = edge_ends(window).map(zone_at);
            assert!(sides.contains(&Some("zone-2")) && sides.contains(&Some("churchyard")), "{seed}: {sides:?}");
            assert!(window.blocks_move && !window.blocks_sight, "{seed}");
        }
        assert!(map.doors.iter().any(|door| door.id == "temple-front-door"));
        for (from, to) in [("zone-1", "zone-3"), ("zone-2", "zone-3")] {
            assert!(map.edges().filter(|edge| edge.kind == EdgeKind::Door).any(|edge| {
                let sides = edge_ends(edge).map(zone_at);
                sides.contains(&Some(from)) && sides.contains(&Some(to))
            }), "{seed}: нет бокового подхода из {from}");
        }
        let aisle: Vec<_> = tm::cells(&map).filter(|cell| cell.zone == "temple-aisle").collect();
        assert!(aisle.len() > 12 && aisle.iter().all(|cell| cell.passable && cell.y == spawn.y), "{seed}");
        let altar = map.props.iter().find(|prop| prop.asset_id == "altar").expect("алтарь");
        assert!(altar.footprint.iter().all(|point| tm::cell_at(&map, point.x, point.y).is_some_and(|cell| cell.elevation == 5)));
        assert!(map.props.iter().filter(|prop| prop.asset_id == "prayer_bench").count() >= 4, "{seed}");
        assert_eq!(map.props.iter().any(|prop| prop.asset_id == "incense_burner"), incense, "{seed}");
        assert!(map.props.iter().all(|prop| prop.footprint.iter().all(|point| zone_at((point.x, point.y)) != Some("temple-aisle"))), "{seed}: неф перекрыт");
        let audit = audit_tactical_map(&map);
        assert!(audit.problems.is_empty(), "{seed}: {:?}", audit.problems);
    }
}

#[test]
fn outdoor_scene_focus_gets_space_in_front_of_temple() {
    for (id, asset, count) in [("well", "well", 3), ("shelter", "market_awning", 2)] {
        let program = json!({ "focus": id, "items": [{ "id": id, "count": count }] });
        let scene = build_themed_scene(&json!({ "location": "Храм", "seed": id, "program": program })).expect("храм");
        let mut map = scene.map;
        apply_scene_plan(&mut map, &program, id).expect("расстановка");
        let focus = map.props.iter().find(|prop| prop.asset_id == asset).expect("центр сцены");
        assert!(focus.footprint.iter().all(|point| tm::cell_at(&map, point.x, point.y).is_some_and(|cell| cell.zone == "square")));
        let report = program_report(&map, &program, &ProgramOptions::default());
        let placed: Vec<_> = map.props.iter().filter(|prop| prop.asset_id == asset).map(|prop| (&prop.id, &prop.footprint)).collect();
        assert!(report.problems.is_empty() && report.missing.is_empty(), "{id}: {report:?} {placed:?}");
    }
}
