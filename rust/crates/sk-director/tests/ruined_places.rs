use std::collections::HashSet;

use serde_json::{json, Value};
use sk_director::adventure_director::{create_scene_transition_with, generate_scene_geometry_with};
use sk_map_core::map_quality::audit_tactical_map;
use sk_scene_base::scene_requirements::scene_map_requirements_for;
use sk_story::map_library::{library_request_for, LibraryRequestInput};
use sk_tactical::tactical_map::{cell_at, movement_step_blocked, reachable_cells, Cover, EdgeKind};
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
            let walls: Vec<_> = map.edges().map(|edge| {
                assert_eq!(edge.kind, EdgeKind::Wall);
                assert!(edge.blocks_move && edge.blocks_sight);
                assert_eq!(edge.cover, Cover::ThreeQuarters);
                (edge.x, edge.y, edge.dir.as_str())
            }).collect();
            assert!(walls.len() > 40 && masonry.insert(walls), "{seed}");
            assert!(map.zones.iter().any(|zone| zone.id == "ruin-tower" && zone.material == "stone" && zone.kind == "exterior"));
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
                assert!(!occupied.contains(&(x + 1, entry.y)), "{seed}");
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
