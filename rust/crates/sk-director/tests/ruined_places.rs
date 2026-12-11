use std::collections::{HashMap, HashSet, VecDeque};

use serde_json::{json, Value};
use sk_director::adventure_director::{create_scene_transition_with, generate_scene_geometry_with};
use sk_map_core::map_quality::audit_tactical_map;
use sk_scene_base::scene_requirements::scene_map_requirements_for;
use sk_story::map_library::{library_request_for, LibraryRequestInput};
use sk_tactical::tactical_map::{cell_at, edge_between, movement_step_blocked, reachable_cells, Cover, EdgeKind, TacticalMap};
use sk_themes::scene_themes::resolve_scene_theme;

#[test]
fn both_ruin_stories_have_passable_breaches_and_masonry_on_five_seeds() {
    let corpus: Value = serde_json::from_str(include_str!("../../../../test/fixtures/scene-programs/corpus.json")).unwrap();
    let survey: Value = serde_json::from_str(include_str!("../../../../tools/fixtures/story-map-survey.json")).unwrap();
    let watchtower = corpus["scenes"].as_array().unwrap().iter().find(|scene| scene["id"] == "ruins").unwrap();
    let outpost = survey["scenes"].as_array().unwrap().iter().find(|scene| scene["id"] == "preset-ruins").unwrap();
    let scenes = [
        (watchtower, &watchtower["text"], &["statue", "chest", "campfire"][..]),
        (&outpost["input"], &outpost["input"]["description"], &["broken_obelisk", "chest", "campfire", "rock_small"]),
    ];

    for (scene, description, expected) in scenes {
        let program = scene_map_requirements_for(&json!([scene["location"], scene["theme"], description]), None, None).unwrap().to_value();
        let mut masonry = HashSet::new();
        for seed in ["s1", "s2", "s3", "s7", "s13"] {
            let geometry = generate_scene_geometry_with(&json!({
                "location": scene["location"], "theme": scene["theme"], "description": description,
                "seed": format!("story-map-survey:{seed}"), "program": program,
            }), None).unwrap();
            assert_eq!(geometry.missing, None, "{seed}");
            let map = &geometry.map;
            assert_eq!(map.theme, "ruins", "{seed}");
            let audit = audit_tactical_map(map);
            assert!(audit.problems.is_empty(), "{seed}: {:?}", audit.problems);
            assert!(map.doors.is_empty(), "{seed}");
            // Стены — кладка; решётка ворот — одно ребро у щеки ворот, в
            // стороне от линии входа.
            let grates: Vec<_> = map.edges().filter(|edge| edge.kind == EdgeKind::Grate).map(|edge| (edge.x, edge.y)).collect();
            assert_eq!(grates.len(), 1, "{seed}: решётка ворот {grates:?}");
            let walls: Vec<_> = map.edges().filter(|edge| edge.kind != EdgeKind::Grate).map(|edge| {
                assert_eq!(edge.kind, EdgeKind::Wall);
                assert!(edge.blocks_move && edge.blocks_sight);
                assert_eq!(edge.cover, Cover::ThreeQuarters);
                (edge.x, edge.y, edge.dir.as_str())
            }).collect();
            assert!(walls.len() > 40 && masonry.insert(walls), "{seed}");
            assert!(map.zones.iter().any(|zone| zone.id == "ruin-tower" && zone.material == "stone" && zone.kind == "exterior"));
            // Остов — несколько помещений с подписями.
            let rooms = map.zones.iter().filter(|zone| zone.id.starts_with("ruin-") && !zone.label.is_empty()).count();
            assert!(rooms >= 4, "{seed}: помещений остова {rooms}");
            for id in expected {
                let prop = map.props.iter().find(|prop| prop.asset_id == *id).unwrap_or_else(|| panic!("{seed}: {id}"));
                if *id != "rock_small" {
                    let cell = cell_at(map, prop.x.floor() as i64, prop.y.floor() as i64).unwrap();
                    assert!(["square", "ruin-tower"].contains(&cell.zone), "{seed}: {id} за периметром");
                }
            }
            let occupied: HashSet<_> = map.props.iter().filter(|prop| prop.blocks_move).flat_map(|prop| &prop.footprint).map(|point| (point.x, point.y)).collect();
            let entry = map.spawn_points.iter().find(|spawn| spawn.role == "party").unwrap();
            let tower = map.spawn_points.iter().find(|spawn| spawn.role == "enemy").unwrap();
            assert_eq!(entry.y, tower.y, "{seed}");
            for x in entry.x..tower.x {
                assert!(!movement_step_blocked(map, x, entry.y, x + 1, entry.y).unwrap(), "{seed}: ({x}, {})", entry.y);
                assert!(!occupied.contains(&(x + 1, entry.y)), "{seed}: ({}, {}) {:?}", x + 1, entry.y, map.props.iter().filter(|prop| prop.blocks_move && prop.footprint.iter().any(|point| (point.x, point.y) == (x + 1, entry.y))).map(|prop| &prop.asset_id).collect::<Vec<_>>());
                let tile = cell_at(map, x + 1, entry.y).unwrap();
                assert!(tile.passable && tile.move_cost == 1, "{seed}");
            }
            // Восточная тропа заходит в тот же остов, когда западная часть
            // карты недоступна. Оба пролома восточной стены остаются открыты.
            let far_entry = (0..map.height).find(|&y| cell_at(map, map.width - 1, y).is_some_and(|cell| cell.zone == "path")).unwrap();
            let mut west_blocked = occupied;
            west_blocked.extend((0..tower.x).flat_map(|x| (0..map.height).map(move |y| (x, y))));
            assert!(reachable_cells(map, map.width - 1, far_entry, false, Some(&west_blocked)).contains(&(tower.x, tower.y)), "{seed}");
        }
    }
}

/// Свободная линия взгляда между центрами клеток: рёбра, глухие клетки и
/// предметы, закрывающие обзор, её перекрывают.
fn sight_clear(map: &TacticalMap, from: (i64, i64), to: (i64, i64)) -> bool {
    let screens: HashSet<(i64, i64)> = map.props.iter().filter(|prop| prop.blocks_sight).flat_map(|prop| &prop.footprint).map(|point| (point.x, point.y)).filter(|&cell| cell != from && cell != to).collect();
    let opaque = |(x, y): (i64, i64)| screens.contains(&(x, y)) || sk_tactical::tactical_map::cell_at(map, x, y).is_none_or(|cell| !cell.passable && cell.surface != "water");
    let step = |a: (i64, i64), b: (i64, i64)| !opaque(b) && !sk_tactical::tactical_map::edge_between(map, a.0, a.1, b.0, b.1).ok().flatten().is_some_and(|edge| edge.blocks_sight);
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

/// Длина пути по клеткам с учётом стен и занятых клеток.
fn steps(map: &TacticalMap, from: (i64, i64), to: (i64, i64), blocked: &HashSet<(i64, i64)>) -> Option<usize> {
    let mut distance = HashMap::from([(from, 0usize)]);
    let mut queue = VecDeque::from([from]);
    while let Some((x, y)) = queue.pop_front() {
        if (x, y) == to {
            return distance.get(&to).copied();
        }
        for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
            let next = (x + dx, y + dy);
            if blocked.contains(&next) || distance.contains_key(&next) || !cell_at(map, next.0, next.1).is_some_and(|cell| cell.passable) || movement_step_blocked(map, x, y, next.0, next.1).unwrap_or(true) {
                continue;
            }
            distance.insert(next, distance[&(x, y)] + 1);
            queue.push_back(next);
        }
    }
    None
}

#[test]
fn ruin_breaches_cut_the_way_while_standing_masonry_blocks_and_the_keep_shows_through_the_gate() {
    let corpus: Value = serde_json::from_str(include_str!("../../../../test/fixtures/scene-programs/corpus.json")).unwrap();
    let survey: Value = serde_json::from_str(include_str!("../../../../tools/fixtures/story-map-survey.json")).unwrap();
    let watchtower = corpus["scenes"].as_array().unwrap().iter().find(|scene| scene["id"] == "ruins").unwrap();
    let outpost = survey["scenes"].as_array().unwrap().iter().find(|scene| scene["id"] == "preset-ruins").unwrap();
    for (scene, description) in [(watchtower, &watchtower["text"]), (&outpost["input"], &outpost["input"]["description"])] {
        let program = scene_map_requirements_for(&json!([scene["location"], scene["theme"], description]), None, None).unwrap().to_value();
        for seed in ["s1", "s2", "s3", "s7", "s13"] {
            let geometry = generate_scene_geometry_with(&json!({
                "location": scene["location"], "theme": scene["theme"], "description": description,
                "seed": format!("story-map-survey:{seed}"), "program": program,
            }), None).unwrap();
            let map = &geometry.map;
            let zone = |(x, y): (i64, i64)| cell_at(map, x, y).filter(|cell| cell.passable).map(|cell| cell.zone);
            let occupied: HashSet<_> = map.props.iter().filter(|prop| prop.blocks_move).flat_map(|prop| &prop.footprint).map(|point| (point.x, point.y)).collect();
            let sides = [(1, 0), (-1, 0), (0, 1), (0, -1)];

            // Проломы — клетки двора, открытые прямо в поле мимо тропы.
            let gaps: Vec<(i64, i64)> = (0..map.height).flat_map(|y| (0..map.width).map(move |x| (x, y)))
                .filter(|&cell| zone(cell) == Some("square"))
                .filter(|&(x, y)| sides.iter().any(|(dx, dy)| zone((x + dx, y + dy)) == Some("field") && !movement_step_blocked(map, x, y, x + dx, y + dy).unwrap_or(true)))
                .collect();
            assert!(!gaps.is_empty(), "{seed}: во дворе нет проломов");
            // Хотя бы один пролом сокращает путь: без него в тот же двор идти
            // в обход дольше на шесть клеток и больше.
            let shortcut = gaps.iter().any(|&(x, y)| {
                let Some(outside) = sides.iter().map(|(dx, dy)| (x + dx, y + dy)).find(|&cell| zone(cell) == Some("field") && !occupied.contains(&cell)) else { return false };
                let Some(inside) = sides.iter().map(|(dx, dy)| (x + dx, y + dy)).find(|&cell| zone(cell) == Some("square") && !gaps.contains(&cell) && !occupied.contains(&cell)) else { return false };
                let near: HashSet<_> = gaps.iter().copied().filter(|&(gx, gy)| (gx - x).abs() + (gy - y).abs() <= 3).collect();
                let direct = steps(map, outside, inside, &occupied);
                let mut closed = occupied.clone();
                closed.extend(near);
                let detour = steps(map, outside, inside, &closed);
                matches!((direct, detour), (Some(direct), Some(detour)) if detour >= direct + 6)
            });
            assert!(shortcut, "{seed}: ни один пролом не сокращает путь");

            // Уцелевшая кладка держит и шаг, и взгляд.
            let masonry: Vec<(i64, i64)> = (0..map.height).flat_map(|y| (0..map.width).map(move |x| (x, y)))
                .filter(|&(x, y)| cell_at(map, x, y).is_some_and(|cell| !cell.passable))
                .filter(|&(x, y)| sides.iter().any(|(dx, dy)| zone((x + dx, y + dy)) == Some("field")) && sides.iter().any(|(dx, dy)| zone((x + dx, y + dy)) == Some("square")))
                .collect();
            assert!(masonry.len() >= 10, "{seed}: кладки {}", masonry.len());
            for &(x, y) in &masonry {
                for (dx, dy) in sides {
                    let next = (x + dx, y + dy);
                    if zone(next).is_some() {
                        let edge = edge_between(map, x, y, next.0, next.1).unwrap().unwrap_or_else(|| panic!("{seed}: у кладки ({x}, {y}) нет стены"));
                        assert!(edge.blocks_move && edge.blocks_sight, "{seed}: ({x}, {y})");
                    }
                }
            }

            // Остов виден с тропы через ворота: от входа до логова — свободный взгляд.
            let entry = map.spawn_points.iter().find(|spawn| spawn.role == "party").unwrap();
            let keep = map.spawn_points.iter().find(|spawn| spawn.role == "enemy").unwrap();
            assert!(sight_clear(map, (entry.x, entry.y), (keep.x, keep.y)), "{seed}: остов не виден от входа {:?} {:?}", (entry.x, entry.y), (keep.x, keep.y));
        }
    }
}

#[test]
fn current_ruins_override_inferred_building_but_respect_the_explicit_theme() {
    let routes = [
        ("Сторожевая башня", "Перед вами разрушенная каменная башня.", "", "ruins"),
        ("Сторожевая башня", "Перед отрядом руины сторожевой башни.", "", "ruins"),
        ("Сторожевая башня", "От башни остался только каменный фундамент.", "", "ruins"),
        ("Сторожевая башня", "Перед вами разрушенная каменная башня.", "building", "building"),
        ("Сторожевая башня", "Далеко видна разрушенная башня.", "", "building"),
        ("Сторожевая башня", "Раньше здесь стояла разрушенная башня.", "", "building"),
        ("Сторожевая башня", "Здесь нет разрушенной башни.", "", "building"),
        ("Действующая сторожевая башня", "Перед вами разрушенная каменная башня.", "", "building"),
        ("Дорога мимо руин", "Отряд идёт мимо разрушенной башни.", "", "road"),
        ("Деревня у разрушенной башни", "Жители чинят плетень.", "", "settlement"),
    ];
    for (location, description, explicit, expected) in routes {
        let input = json!({ "location": location, "description": description, "request": { "theme_id": explicit } });
        assert_eq!(resolve_scene_theme(&input).id, expected, "{location}: {description}");
    }
}

#[test]
fn transition_keeps_both_the_ruins_theme_and_a_remembered_map() {
    let state = json!({
        "sessionCode": "RUINS",
        "scene": { "title": "Тропа", "location": "Старая тропа", "location_id": "road", "turn": 2 },
        "worldMap": { "seed": "test", "currentLocationId": "road",
            "locations": [{ "id": "tower", "name": "Сторожевая башня", "kind": "fortress", "x": 1, "y": 1 }] },
    });
    let input = json!({
        "title": "Сторожевая башня", "location": "Сторожевая башня", "location_id": "tower",
        "arrival": "Перед вами разрушенная каменная башня.", "theme": "сторожевая башня", "objective": "Обыскать двор",
    });
    let transition = create_scene_transition_with(&input, &state, None).unwrap();
    let saved = &transition["scene"]["map"];
    assert_eq!(saved["theme"], "ruins");
    let mut returning = state;
    returning["locationMaps"] = json!({ "tower": { "version": 1, "cells": transition["scene"]["cells"], "map": saved } });
    let mut replacement = input;
    replacement["map"] = json!({ "theme_id": "building" });
    let returned = create_scene_transition_with(&replacement, &returning, None).unwrap();
    assert_eq!(&returned["scene"]["map"], saved);
}

#[test]
fn library_must_match_ruins_even_for_a_world_fortress() {
    for world_kind in ["", "ruin", "fortress"] {
        let request = library_request_for(&LibraryRequestInput { theme_id: "ruins", world_kind, ..LibraryRequestInput::default() });
        assert_eq!(request.place_kinds, ["ruins"]);
    }
}
