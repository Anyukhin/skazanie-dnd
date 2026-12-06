//! Обжитое убежище в пещере: казарма и склад врезаны в скалу, тропа от
//! устья ведёт к ним, пруд в боковом гроте можно обойти, путь освещён.

use std::collections::{HashSet, VecDeque};

use serde_json::json;
use sk_map_core::map_quality::audit_tactical_map;
use sk_tactical::tactical_map::{self as tm, TacticalMap};
use sk_themes::scene_themes::build_themed_scene;

const SEEDS: [&str; 5] = ["s1", "s2", "s3", "s7", "s13"];
const AROUND: [(i64, i64); 8] = [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)];

/// Свободная линия взгляда между центрами клеток (как в `temple.rs`).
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

fn reachable(map: &TacticalMap, from: (i64, i64)) -> HashSet<(i64, i64)> {
    let blocked: HashSet<_> = map.props.iter().filter(|prop| prop.blocks_move).flat_map(|prop| &prop.footprint).map(|point| (point.x, point.y)).collect();
    tm::reachable_cells(map, from.0, from.1, false, Some(&blocked)).into_iter().collect()
}

fn cave(location: &str, seed: &str) -> TacticalMap {
    build_themed_scene(&json!({ "location": location, "theme": "пещера", "seed": seed, "width": 26, "height": 26 })).expect("пещера").map
}

#[test]
fn hideout_chambers_trail_pond_and_lights_in_both_caves() {
    for location in ["Пещера контрабандистов", "Пещера"] {
        let mut ponds = 0;
        for seed in SEEDS {
            let label = format!("{location}/{seed}");
            let map = cave(location, seed);
            let spawn = map.spawn_points.iter().find(|point| point.role == "party").expect("вход");
            let reached = reachable(&map, (spawn.x, spawn.y));
            let zone_cells = |id: &str| tm::cells(&map).filter(|cell| cell.zone == id).map(|cell| (cell.x, cell.y)).collect::<Vec<_>>();

            // Казарма — прямоугольная комната с настилом и рядом коек, до неё дойти можно.
            let barracks = zone_cells("cave-barracks");
            assert!(barracks.len() >= 9, "{label}: казармы нет");
            let (xs, ys): (Vec<i64>, Vec<i64>) = barracks.iter().copied().unzip();
            let area = (xs.iter().max().unwrap() - xs.iter().min().unwrap() + 1) * (ys.iter().max().unwrap() - ys.iter().min().unwrap() + 1);
            assert_eq!(area as usize, barracks.len(), "{label}: казарма не прямоугольная");
            assert!(barracks.iter().any(|cell| reached.contains(cell)), "{label}: в казарму не войти");
            let beds = map.props.iter().filter(|prop| prop.asset_id == "barracks_bed").count();
            assert!(beds >= 2, "{label}: коек {beds}");
            assert_eq!(map.zones.iter().find(|zone| zone.id == "cave-barracks").and_then(|zone| zone.floor()), Some("planks-dark"));

            // Тропа: от устья до двери казармы, вся проходима.
            let trail = zone_cells("path");
            assert!(trail.len() >= 8 && trail.iter().all(|cell| reached.contains(cell)), "{label}: тропа отрезана");
            assert!(trail.iter().any(|&(x, y)| (x - spawn.x).abs() + (y - spawn.y).abs() <= 2), "{label}: тропа не начинается у устья");
            let room: HashSet<_> = barracks.iter().copied().collect();
            assert!(trail.iter().any(|&(x, y)| AROUND[..4].iter().any(|(dx, dy)| room.contains(&(x + dx, y + dy)))), "{label}: тропа не доходит до казармы");

            // Пруд: вода в гроте, вокруг — сухой берег одним кольцом.
            let water: Vec<_> = zone_cells("cave-pool").into_iter().filter(|&(x, y)| tm::cell_at(&map, x, y).is_some_and(|cell| cell.surface == "water")).collect();
            if !water.is_empty() {
                ponds += 1;
                assert!(water.iter().all(|&(x, y)| tm::cell_at(&map, x, y).is_some_and(|cell| !cell.passable && cell.surface == "water")), "{label}");
                let pool: HashSet<_> = water.iter().copied().collect();
                let shore: HashSet<(i64, i64)> = water.iter().flat_map(|&(x, y)| AROUND.iter().map(move |(dx, dy)| (x + dx, y + dy))).filter(|cell| !pool.contains(cell)).collect();
                // Берег под ящиком или сталагмитом не мешает обходу, если кольцо цело.
                let occupied: HashSet<_> = map.props.iter().filter(|prop| prop.blocks_move).flat_map(|prop| &prop.footprint).map(|point| (point.x, point.y)).collect();
                let shore: HashSet<_> = shore.into_iter().filter(|&(x, y)| !occupied.contains(&(x, y)) && tm::cell_passable(&map, x, y)).collect();
                assert!(shore.len() >= 8 && shore.iter().all(|cell| reached.contains(cell)), "{label}: к пруду не подойти");
                // Обход: берег связан шагами, не уходя от воды дальше двух клеток.
                let band = |(x, y): (i64, i64)| water.iter().any(|&(wx, wy)| (wx - x).abs().max((wy - y).abs()) <= 2) && reached.contains(&(x, y));
                let start = *shore.iter().next().unwrap();
                let mut seen = HashSet::from([start]);
                let mut queue = VecDeque::from([start]);
                while let Some((x, y)) = queue.pop_front() {
                    for (dx, dy) in &AROUND[..4] {
                        let next = (x + dx, y + dy);
                        if band(next) && !tm::movement_step_blocked(&map, x, y, next.0, next.1).unwrap_or(true) && seen.insert(next) {
                            queue.push_back(next);
                        }
                    }
                }
                assert!(shore.iter().all(|cell| seen.contains(cell)), "{label}: пруд не обойти кругом");
            }

            // Огни по пути и в жилье: в объёме пещера не тонет во тьме.
            let lights = map.props.iter().filter(|prop| matches!(prop.asset_id.as_str(), "campfire" | "torch_wall" | "guard_brazier" | "brazier")).count();
            assert!(lights >= 5, "{label}: огней {lights}");

            // Сюжетный центр — зал — открывается с тропы после первого поворота.
            let hall = tm::cells(&map).filter(|cell| map.zones.iter().any(|zone| zone.id == cell.zone && zone.label == "Зал") && cell.passable).map(|cell| (cell.x, cell.y)).collect::<Vec<_>>();
            assert!(!hall.is_empty(), "{label}: зала нет");
            let seen_from_trail = trail.iter().any(|&from| hall.iter().any(|&to| (to.0 - from.0).abs() + (to.1 - from.1).abs() >= 4 && sight_clear(&map, from, to)));
            assert!(seen_from_trail, "{label}: с тропы зал не виден");

            let audit = audit_tactical_map(&map);
            assert!(audit.problems.is_empty(), "{label}: {:?}", audit.problems);
        }
        assert!(ponds >= 3, "{location}: пруд только в {ponds} из {}", SEEDS.len());
    }
}
