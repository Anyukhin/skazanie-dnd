use std::collections::HashSet;

use serde_json::json;
use sk_map_core::map_quality::{audit_tactical_map, program_report, ProgramOptions};
use sk_settlements::scene_program_layout::apply_scene_plan;
use sk_tactical::tactical_map::{self as tm, EdgeKind, TacticalMap};
use sk_themes::scene_themes::build_themed_scene;

/// Свободная линия взгляда между центрами клеток: рёбра, глухие клетки и
/// предметы, закрывающие обзор, её перекрывают. На углу хватает одного
/// открытого обхода.
fn sight_clear(map: &TacticalMap, from: (i64, i64), to: (i64, i64)) -> bool {
    let screens: HashSet<(i64, i64)> = map.props.iter().filter(|prop| prop.blocks_sight).flat_map(|prop| &prop.footprint).map(|point| (point.x, point.y)).filter(|&cell| cell != from && cell != to).collect();
    let opaque = |(x, y): (i64, i64)| screens.contains(&(x, y)) || tm::cell_at(map, x, y).is_none_or(|cell| !cell.passable && cell.surface != "water");
    let step = |a: (i64, i64), b: (i64, i64)| !opaque(b) && !tm::edge_between(map, a.0, a.1, b.0, b.1).ok().flatten().is_some_and(|edge| edge.blocks_sight);
    let steps = 8 * (to.0 - from.0).abs().max((to.1 - from.1).abs()) + 1;
    let mut here = from;
    for index in 1..=steps {
        let t = index as f64 / steps as f64;
        let x = (from.0 as f64 + 0.5 + (to.0 - from.0) as f64 * t).floor() as i64;
        let y = (from.1 as f64 + 0.5 + (to.1 - from.1) as f64 * t).floor() as i64;
        if (x, y) == here {
            continue;
        }
        let open = if x != here.0 && y != here.1 {
            (step(here, (x, here.1)) && step((x, here.1), (x, y))) || (step(here, (here.0, y)) && step((here.0, y), (x, y)))
        } else {
            step(here, (x, y))
        };
        if !open && (x, y) != to {
            return false;
        }
        here = (x, y);
    }
    true
}

#[test]
fn surface_temple_axis_runs_from_door_along_red_runner_to_altar_on_dark_dais() {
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
        let altar = map.props.iter().find(|prop| prop.asset_id == "altar").expect("алтарь");
        let direction = if (spawn.x as f64) < altar.x { 1.0 } else { -1.0 };

        // Высокие окна нефа — парами друг против друга, во двор, не чаще
        // чем через три клетки.
        let nave_windows: Vec<_> = map.edges().filter(|edge| edge.kind == EdgeKind::Window && edge_ends(edge).map(zone_at).contains(&Some("zone-1"))).collect();
        assert!(nave_windows.len() >= 2 && nave_windows.len() % 2 == 0, "{seed}: окон нефа {}", nave_windows.len());
        let mut columns: Vec<i64> = Vec::new();
        for window in &nave_windows {
            let ends = edge_ends(window);
            assert!(ends.map(zone_at).contains(&Some("churchyard")), "{seed}: окно нефа не во двор");
            assert_eq!(ends[0].0, ends[1].0, "{seed}: окно нефа не в боковой стене");
            assert!(window.blocks_move && !window.blocks_sight, "{seed}");
            assert_eq!(nave_windows.iter().filter(|other| other.x == window.x).count(), 2, "{seed}: окно нефа без пары напротив");
            columns.push(window.x);
        }
        columns.sort();
        columns.dedup();
        assert!(columns.windows(2).all(|pair| pair[1] - pair[0] >= 3), "{seed}: окна нефа теснее трёх клеток {columns:?}");
        // За алтарём — от трёх до пяти окон наружу, во двор.
        let windows: Vec<_> = map.edges().filter(|edge| edge.kind == EdgeKind::Window && !edge_ends(edge).map(zone_at).contains(&Some("zone-1"))).collect();
        assert!((3..=5).contains(&windows.len()), "{seed}: окон {}", windows.len());
        for window in windows {
            let ends = edge_ends(window);
            let sides = ends.map(zone_at);
            assert!(sides.contains(&Some("zone-2")) && sides.contains(&Some("churchyard")), "{seed}: {sides:?}");
            assert!(window.blocks_move && !window.blocks_sight, "{seed}");
            let inside = ends.into_iter().find(|&cell| zone_at(cell) == Some("zone-2")).unwrap();
            assert!((inside.0 as f64 + 0.5 - altar.x) * direction >= 0.0, "{seed}: окно {inside:?} не за алтарём");
        }

        // Ризница и часовня — пристройки по обе стороны: двери и из нефа, и из алтарной.
        assert!(map.doors.iter().any(|door| door.id == "temple-front-door"));
        for (from, to) in [("zone-1", "zone-3"), ("zone-2", "zone-3"), ("zone-1", "zone-4"), ("zone-2", "zone-4")] {
            assert!(map.edges().filter(|edge| edge.kind == EdgeKind::Door).any(|edge| {
                let sides = edge_ends(edge).map(zone_at);
                sides.contains(&Some(from)) && sides.contains(&Some(to))
            }), "{seed}: нет двери {from} — {to}");
        }
        let vestry = tm::cells(&map).filter(|cell| cell.zone == "zone-3").map(|cell| cell.y - spawn.y).collect::<Vec<_>>();
        let chapel = tm::cells(&map).filter(|cell| cell.zone == "zone-4").map(|cell| cell.y - spawn.y).collect::<Vec<_>>();
        assert!(vestry.iter().all(|dy| dy.signum() == vestry[0].signum()) && chapel.iter().all(|dy| dy.signum() == -vestry[0].signum()), "{seed}: пристройки не по разные стороны оси");

        let aisle: Vec<_> = tm::cells(&map).filter(|cell| cell.zone == "temple-aisle").collect();
        assert!(aisle.len() > 12 && aisle.iter().all(|cell| cell.passable && cell.y == spawn.y), "{seed}");
        let blocking_on_aisle = map.props.iter().filter(|prop| prop.blocks_move).any(|prop| prop.footprint.iter().any(|point| zone_at((point.x, point.y)) == Some("temple-aisle")));
        assert!(!blocking_on_aisle, "{seed}: неф перекрыт");

        // Помост: алтарь на ступень выше, пол алтарной темнее нефа.
        assert!(altar.footprint.iter().all(|point| point.y == spawn.y && tm::cell_at(&map, point.x, point.y).is_some_and(|cell| cell.elevation == 5)), "{seed}: алтарь не на оси помоста");
        let floor = |id: &str| map.zones.iter().find(|zone| zone.id == id).and_then(|zone| zone.floor().map(str::to_string));
        assert_eq!(floor("zone-2").as_deref(), Some("planks-dark"), "{seed}");
        assert_ne!(floor("zone-1"), floor("zone-2"), "{seed}");

        // Красная дорожка: ковры встык по оси от притвора до подножия помоста.
        let mut runner: Vec<i64> = map.props.iter().filter(|prop| prop.asset_id == "rug_red_large").flat_map(|prop| &prop.footprint).filter(|point| point.y == spawn.y).map(|point| point.x).collect();
        runner.sort_unstable();
        assert!(runner.len() >= 8 && runner.windows(2).all(|pair| pair[1] == pair[0] + 1), "{seed}: дорожка с разрывом {runner:?}");
        let (near, far) = if direction > 0.0 { (runner[0], runner[runner.len() - 1]) } else { (runner[runner.len() - 1], runner[0]) };
        let door = map.doors.iter().find(|door| door.id == "temple-front-door").unwrap();
        assert!((near - door.x).abs() <= 4, "{seed}: дорожка начинается в {near}, дверь в {}", door.x);
        assert!(tm::cell_at(&map, far + direction as i64, spawn.y).is_some_and(|cell| cell.elevation > 0), "{seed}: дорожка не доходит до помоста");

        // Скамьи нефа — зеркально по обе стороны оси.
        let benches: Vec<_> = map.props.iter().filter(|prop| prop.asset_id == "prayer_bench" && zone_at((prop.x.floor() as i64, prop.y.floor() as i64)) == Some("zone-1")).collect();
        let side = |sign: f64| {
            let mut spots: Vec<(i64, i64)> = benches.iter().filter(|prop| (prop.y - spawn.y as f64 - 0.5).signum() == sign).map(|prop| (prop.x.floor() as i64, ((prop.y - spawn.y as f64 - 0.5).abs() * 2.0) as i64)).collect();
            spots.sort_unstable();
            spots
        };
        assert!(side(-1.0).len() >= 4 && side(-1.0) == side(1.0), "{seed}: скамьи несимметричны {:?} / {:?}", side(-1.0), side(1.0));

        // Свет: свечи у алтаря и жаровни у входа.
        let lights = map.props.iter().filter(|prop| matches!(prop.asset_id.as_str(), "candelabra" | "brazier" | "candle_rack")).count();
        assert!(lights >= 6, "{seed}: огней {lights}");
        assert_eq!(map.props.iter().any(|prop| prop.asset_id == "incense_burner"), incense, "{seed}");

        // Алтарь виден прямо с порога.
        let altar_cell = (altar.footprint[0].x, altar.footprint[0].y);
        assert!(sight_clear(&map, (spawn.x, spawn.y), altar_cell), "{seed}: от входа не видно алтаря");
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
