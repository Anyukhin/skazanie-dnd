//! Проверка новой водной карты, сюжетной поляны и подходов к берегу.

use std::collections::HashSet;

use serde_json::{json, Value};
use sk_director::adventure_director::generate_scene_geometry_with;
use sk_map_core::map_quality::{audit_tactical_map, program_report, prop_cells, ProgramOptions};
use sk_scene_base::scene_requirements::scene_map_requirements_for;
use sk_tactical::tactical_map::{cell_at, legacy_cells_from_tactical_map, reachable_cells, TacticalMap};

type Cell = (i64, i64);
const SIDES: [Cell; 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];

fn cells_matching(map: &TacticalMap, rule: impl Fn(i64, i64) -> bool) -> HashSet<Cell> {
    (0..map.height).flat_map(|y| (0..map.width).map(move |x| (x, y))).filter(|&(x, y)| rule(x, y)).collect()
}

fn contiguous(start: Cell, candidates: &HashSet<Cell>) -> HashSet<Cell> {
    let mut reached = HashSet::from([start]);
    let mut queue = vec![start];
    let mut next = 0;
    while let Some(&(x, y)) = queue.get(next) {
        for (dx, dy) in SIDES {
            let neighbor = (x + dx, y + dy);
            if candidates.contains(&neighbor) && reached.insert(neighbor) {
                queue.push(neighbor);
            }
        }
        next += 1;
    }
    reached
}

fn lake_input(seed: &str, width: i64, height: i64, program: &Value) -> Value {
    json!({
        "location": "Озеро Мёртвого зеркала",
        "theme": "лес",
        "description": "На берегу озера стоит алтарь, перед ним жаровня.",
        "seed": seed,
        "useLibrary": false,
        "map": { "layout": "open", "pattern": "natural", "width": width, "height": height, "water": 0.5 },
        "program": program,
    })
}

#[test]
fn lake_is_a_connected_basin_with_accessible_banks_and_a_story_clearing() {
    let program = json!({
        "version": "scene-requirements/v3",
        "items": [{ "id": "altar", "count": 1 }, { "id": "brazier", "count": 1 }],
        "focus": "altar"
    });
    for (seed, width, height) in [("willow-47", 26, 26), ("bank-83", 34, 20), ("reed-512", 18, 16), ("lake-197", 52, 40), ("shore-29", 20, 34)] {
        let geometry = generate_scene_geometry_with(&lake_input(seed, width, height, &program), None).expect("геометрия водной сцены");
        let map = &geometry.map;
        let water = cells_matching(map, |x, y| cell_at(map, x, y).is_some_and(|cell| cell.surface == "water"));
        assert!(water.len() >= (width * height / 12) as usize, "{seed}: мелкий водоём");
        assert_eq!(contiguous(*water.iter().next().unwrap(), &water), water, "{seed}: вода разрознена");
        let shallows = water.iter().filter(|&&(x, y)| cell_at(map, x, y).is_some_and(|cell| cell.zone == "shallows")).count();
        assert!(shallows > 0 && shallows < water.len(), "{seed}: не различаются отмель и глубокая вода");
        let entry = map.spawn_points.iter().find(|point| point.role == "party").expect("вход отряда");
        assert!(cell_at(map, entry.x, entry.y).is_some_and(|cell| cell.passable && cell.surface != "water"), "{seed}: мокрый или закрытый вход");
        let blocked: HashSet<Cell> = map.props.iter().filter(|prop| prop.blocks_move && prop.mount.is_none()).flat_map(prop_cells).filter_map(|spot| spot.key()).collect();
        let arrived: HashSet<Cell> = reachable_cells(map, entry.x, entry.y, true, Some(&blocked)).into_iter().collect();
        assert!(!blocked.contains(&(entry.x, entry.y)));
        let shore: Vec<Cell> = arrived.iter().copied().filter(|&(x, y)| cell_at(map, x, y).is_some_and(|cell| cell.zone == "shore")).collect();
        let min_y = water.iter().map(|&(_, y)| y).min().unwrap();
        let max_y = water.iter().map(|&(_, y)| y).max().unwrap();
        assert!(shore.iter().any(|&(_, y)| y < min_y) && shore.iter().any(|&(_, y)| y > max_y), "{seed}: нельзя подойти к берегу с обеих сторон");
        let middle_y = (min_y + max_y) / 2;
        let far_bank = *shore.iter().filter(|&&(_, y)| (y - middle_y).abs() <= 2).max_by_key(|&&(x, y)| (x, -(y - middle_y).abs(), y)).unwrap();
        assert!(far_bank.0 > (width / 2), "{seed}: нет доступного дальнего берега");
        let middle_x = water.iter().map(|&(x, _)| x).sum::<i64>() / water.len() as i64;
        for sign in [-1, 1] {
            let alternative = arrived.iter().copied().filter(|&(x, y)| x != middle_x || (y - middle_y) * sign > 0).collect();
            assert!(contiguous((entry.x, entry.y), &alternative).contains(&far_bank), "{seed}: обход озера доступен только с одной стороны");
        }
        for asset in ["altar", "brazier"] {
            let landmark = map.props.iter().find(|prop| prop.asset_id == asset).unwrap_or_else(|| panic!("{seed}: нет {asset}"));
            assert!(cell_at(map, landmark.x.floor() as i64, landmark.y.floor() as i64).is_some_and(|cell| cell.zone == "square"), "{seed}: {asset} далеко от береговой поляны");
        }
        let report = program_report(map, &program, &ProgramOptions::default());
        assert!(report.problems.is_empty(), "{seed}: {:?}", report.problems);
        assert!(geometry.missing.is_none());
        assert_eq!(geometry.cells, legacy_cells_from_tactical_map(map));
    }
}

#[test]
fn named_water_gets_the_same_geography_without_a_story_program() {
    let input = lake_input("willow-47", 26, 26, &Value::Null);
    let first = generate_scene_geometry_with(&input, None).expect("карта озера без программы");
    let second = generate_scene_geometry_with(&input, None).expect("та же карта озера");
    assert_eq!(first, second);
    assert!(first.map.spawn_points.iter().any(|point| point.role == "party"));
    assert!(first.map.zones.iter().any(|zone| zone.label == "Озеро"));
    assert!(!first.map.props.iter().any(|prop| prop.asset_id == "altar"));
}

#[test]
fn river_crossing_keeps_prop_footprints_inside_the_map() {
    let corpus: Value = serde_json::from_str(include_str!("../../../../test/fixtures/scene-programs/corpus.json")).expect("корпус программ");
    let scene = corpus["scenes"].as_array().unwrap().iter().find(|scene| scene["id"] == "river-crossing").expect("сцена переправы");
    let program = scene_map_requirements_for(&json!([scene["location"], scene["text"]]), scene.get("npcs"), None).expect("программа переправы").to_value();
    for seed in ["corpus:river-crossing", "willow-47", "bank-83", "reed-512", "lake-197"] {
        let geometry = generate_scene_geometry_with(&json!({
            "location": scene["location"], "theme": scene["theme"], "seed": seed, "useLibrary": false,
            "requirements": program["items"], "program": program,
        }), None).expect("геометрия переправы");
        assert!(geometry.missing.is_none(), "{seed}: {:?}", geometry.missing);
        let report = program_report(&geometry.map, &program, &ProgramOptions::default());
        assert!(report.problems.is_empty() && report.warnings.is_empty(), "{seed}: {:?} / {:?}", report.problems, report.warnings);
        let audit = audit_tactical_map(&geometry.map);
        assert!(audit.problems.is_empty(), "{seed}: {:?}", audit.problems);
    }
}
