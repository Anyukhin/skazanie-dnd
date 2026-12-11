//! Перенос `test/building-generator.test.mjs` и проверок генератора зданий из
//! `test/map-quality.test.mjs` и `test/scene-themes.test.mjs`. Сцены, которые
//! JS-тесты строят через `generateSceneGeometry`, берутся входами, пойманными
//! в конвейере (`pipeline:*` эталона): конвейер ещё не перенесён, а
//! предмет проверки — карта генератора.

mod common;

use std::collections::{HashMap, HashSet};

use common::{array, build_case, map_hash, serialized, stringify, FIXTURE};
use serde_json::{json, Value};
use sk_buildings::building_generator::{
    build_ares_fortress_scene, build_building_scene, furnished_cells, generate_ares_fortress_scene, generate_building_scene, plan_rooms, reachability_issues, room_quarters,
    safe_room, tactical_fitness_warnings, Rect, ARES_FORTRESS_GENERATOR, ARES_FORTRESS_SIZE, BUILDING_GENERATOR, FURNISHED_QUARTER_CELLS, REFERENCE_SIZE,
};
use sk_map_core::map_quality::audit_tactical_map;
use sk_scene_base::asset_registry::asset_by_id;
use sk_tactical::tactical_map::{self as tm, EdgeKind, TacticalMap};

fn generate(options: Value) -> TacticalMap {
    generate_building_scene(&options).unwrap_or_else(|error| panic!("здание не собралось: {error}"))
}

fn build(options: Value) -> sk_buildings::building_generator::BuildingScene {
    build_building_scene(&options).unwrap_or_else(|error| panic!("сборка не удалась: {error}"))
}

fn scene() -> TacticalMap {
    generate(json!({ "seed": "reference" }))
}

/// Ассеты предметов, чья опорная клетка — в зоне.
fn assets_in(map: &TacticalMap, zone_id: &str) -> HashSet<String> {
    map.props
        .iter()
        .filter(|prop| tm::cell_at(map, prop.x.floor() as i64, prop.y.floor() as i64).is_some_and(|cell| cell.zone == zone_id))
        .map(|prop| prop.asset_id.clone())
        .collect()
}

fn asset_list_in(map: &TacticalMap, zone_id: &str) -> Vec<String> {
    map.props
        .iter()
        .filter(|prop| tm::cell_at(map, prop.x.floor() as i64, prop.y.floor() as i64).is_some_and(|cell| cell.zone == zone_id))
        .map(|prop| prop.asset_id.clone())
        .collect()
}

fn party(map: &TacticalMap) -> (i64, i64) {
    let spawn = map.spawn_points.iter().find(|point| point.role == "party").expect("точка отряда");
    (spawn.x, spawn.y)
}

fn passable_counts(map: &TacticalMap) -> HashMap<String, usize> {
    let mut counts = HashMap::new();
    for cell in tm::cells(map).filter(|cell| cell.passable) {
        *counts.entry(cell.zone.to_string()).or_insert(0) += 1;
    }
    counts
}

fn zone_bounds(map: &TacticalMap, zone_id: &str) -> (i64, i64, i64, i64) {
    let cells: Vec<(i64, i64)> = tm::cells(map).filter(|cell| cell.zone == zone_id).map(|cell| (cell.x, cell.y)).collect();
    assert!(!cells.is_empty(), "{zone_id}: зона должна иметь клетки");
    (
        cells.iter().map(|cell| cell.0).min().unwrap_or(0),
        cells.iter().map(|cell| cell.1).min().unwrap_or(0),
        cells.iter().map(|cell| cell.0).max().unwrap_or(0),
        cells.iter().map(|cell| cell.1).max().unwrap_or(0),
    )
}

/// Пойманные в конвейере входы по префиксу метки.
fn pipeline_maps(prefix: &str) -> Vec<(String, TacticalMap)> {
    let labels: Vec<String> = array(&FIXTURE["cases"])
        .iter()
        .filter_map(|case| case["label"].as_str())
        .filter(|label| label.starts_with(&format!("pipeline:{prefix}")))
        .map(str::to_string)
        .collect();
    assert!(!labels.is_empty(), "нет случаев конвейера {prefix}");
    labels.into_iter().map(|label| (label.clone(), build_case(&label).map)).collect()
}

#[test]
fn density_changes_prop_count_with_same_layout() {
    let sparse = generate(json!({ "seed": "density-building", "width": 40, "height": 36, "design": { "building_use": "dwelling", "density": "sparse" } }));
    let dense = generate(json!({ "seed": "density-building", "width": 40, "height": 36, "design": { "building_use": "dwelling", "density": "dense" } }));
    assert_eq!(sparse.zones, dense.zones);
    assert!(dense.props.len() > sparse.props.len(), "{} против {}", sparse.props.len(), dense.props.len());
}

#[test]
fn reference_scene_is_about_26_by_26() {
    let map = scene();
    assert_eq!((map.width, map.height), (REFERENCE_SIZE.width, REFERENCE_SIZE.height));
    assert_eq!(map.width * map.height, 676);
}

#[test]
fn plan_rooms_keeps_three_room_scheme() {
    let plan = plan_rooms(Rect { min_x: 4, min_y: 4, max_x: 20, max_y: 20 });
    assert_eq!(plan.rooms.iter().map(|room| room.zone_id.as_str()).collect::<Vec<_>>(), ["hall", "kitchen", "store"]);
    assert_eq!((plan.partition_x, plan.partition_y), (14, 12));
}

#[test]
fn generation_is_deterministic_from_seed() {
    let first = stringify(&serialized(&generate(json!({ "seed": "same" }))));
    assert_eq!(first, stringify(&serialized(&generate(json!({ "seed": "same" })))));
    assert_ne!(first, stringify(&serialized(&generate(json!({ "seed": "other" })))));
}

#[test]
fn default_is_tavern_and_shop_theme_is_shop() {
    let tavern = generate(json!({ "seed": "theme-default" }));
    let shop = generate(json!({ "seed": "theme-shop", "theme": "market-shop" }));
    assert!(assets_in(&tavern, "hall").contains("bar_counter"));
    assert!(!assets_in(&shop, "hall").contains("bar_counter"));
    assert!(assets_in(&shop, "workshop").contains("table_long"));
}

#[test]
fn entry_controls_spawn_and_hall_reveal_keeping_props() {
    let exterior = generate(json!({ "seed": "entry-contract" }));
    let interior = generate(json!({ "seed": "entry-contract", "entry": "interior" }));
    let revealed_in = |map: &TacticalMap, zone: &str| tm::cells(map).filter(|cell| cell.zone == zone && cell.revealed).count();
    let outside = party(&exterior);
    let inside = party(&interior);
    assert_eq!(tm::cell_at(&exterior, outside.0, outside.1).map(|cell| cell.zone), Some("path"));
    assert_eq!(tm::cell_at(&interior, inside.0, inside.1).map(|cell| cell.zone), Some("hall"));
    assert!(revealed_in(&interior, "hall") > 0);
    for zone in ["kitchen", "store"] {
        assert_eq!(revealed_in(&interior, zone), 0, "{zone}");
    }
    assert!(!interior.props.is_empty(), "внутренний вход не должен отключать реквизит");
    assert!(!interior.props.iter().any(|prop| prop.footprint.iter().any(|cell| (cell.x, cell.y) == inside)));
}

#[test]
fn reference_map_is_valid_with_three_rooms_and_yard() {
    let map = scene();
    assert!(tm::validate_tactical_map(&map).errors.is_empty());
    let mut labelled: Vec<&str> = map.zones.iter().filter(|zone| !zone.label.is_empty()).map(|zone| zone.id.as_str()).collect();
    labelled.sort_unstable();
    assert_eq!(labelled, ["forecourt", "hall", "kitchen", "outbuilding", "store", "yard"]);
    assert_eq!(map.zones.iter().find(|zone| zone.id == "yard").map(|zone| zone.kind.as_str()), Some("exterior"));
    let counts = passable_counts(&map);
    for zone in ["forecourt", "hall", "kitchen", "outbuilding", "store", "yard"] {
        assert!(counts.get(zone).copied().unwrap_or(0) > 4, "в зоне {zone} мало клеток");
    }
    assert!(counts["hall"] > counts["kitchen"], "общий зал обязан быть крупнее кухни");
}

#[test]
fn every_room_reachable_from_outside() {
    let map = scene();
    assert!(reachability_issues(&map).is_empty());
    let (x, y) = party(&map);
    let reached = tm::reachable_cells(&map, x, y, true, None);
    for zone in ["hall", "kitchen", "store"] {
        assert!(tm::cells(&map).any(|cell| cell.passable && cell.zone == zone && reached.contains(&(cell.x, cell.y))), "в помещение {zone} нет пути снаружи");
    }
}

#[test]
fn doors_on_edges_and_windows_block_move_not_sight() {
    let map = scene();
    assert_eq!(map.doors.len(), 4, "вход, задняя дверь кухни и две внутренние двери");
    assert!(map.doors.iter().any(|door| door.id == "back-door"));
    for door in &map.doors {
        let edge = map.edge(door.x, door.y, door.dir).unwrap_or_else(|| panic!("у двери {} нет ребра", door.id));
        assert_eq!(edge.kind, EdgeKind::Door);
        assert!(tm::cell_passable(&map, door.x, door.y), "проём обязан быть проходим");
    }
    let windows: Vec<_> = tm::edge_list(&map).into_iter().filter(|edge| edge.kind == EdgeKind::Window).collect();
    assert!(windows.len() >= 4, "окон слишком мало: {}", windows.len());
    assert!(windows.iter().all(|edge| edge.blocks_move && !edge.blocks_sight));
}

#[test]
fn walls_are_thin_edges_that_block_move_and_sight() {
    let map = scene();
    let walls: Vec<_> = tm::edge_list(&map).into_iter().filter(|edge| edge.kind == EdgeKind::Wall).collect();
    assert!(walls.len() > 30, "рёбер-стен всего {}", walls.len());
    let mut thin = 0;
    for edge in walls {
        let (nx, ny) = tm::edge_neighbor(edge.x, edge.y, edge.dir);
        let owner = tm::cell_at(&map, edge.x, edge.y).expect("клетка ребра");
        let neighbor = tm::cell_at(&map, nx, ny).expect("соседняя клетка ребра");
        assert!(edge.blocks_move && edge.blocks_sight);
        if !owner.passable || !neighbor.passable {
            continue;
        }
        thin += 1;
        assert!(tm::movement_step_blocked(&map, edge.x, edge.y, nx, ny).expect("соседи"), "сквозь тонкую стену не пройти");
    }
    assert!(thin > 20, "тонких стен всего {thin}");
}

#[test]
fn fence_has_gap_path_leads_in_and_trees_stay_outside() {
    let map = scene();
    assert!(tm::edge_list(&map).iter().filter(|edge| edge.kind == EdgeKind::Rail).count() > 20);
    let (x, y) = party(&map);
    assert!(tm::reachable_cells(&map, x, y, true, None).len() > 50);
    assert!(tm::cells(&map).filter(|cell| cell.material == "earth").count() >= 8, "тропа слишком короткая");
    assert!(map.props.len() > 20, "предметов всего {}", map.props.len());
    for prop in &map.props {
        let cell = tm::cell_at(&map, prop.x.floor() as i64, prop.y.floor() as i64).unwrap_or_else(|| panic!("предмет {} вне карты", prop.id));
        if prop.asset_id.starts_with("tree_") || prop.asset_id == "bush" || prop.asset_id == "well" {
            assert_eq!(cell.zone, "yard", "{} оказался в помещении", prop.asset_id);
        }
        if ["bar_counter", "fireplace", "table_round", "table_long"].contains(&prop.asset_id.as_str()) {
            assert_ne!(cell.zone, "yard", "{} оказался во дворе", prop.asset_id);
        }
    }
}

#[test]
fn overlays_and_legacy_cells() {
    let map = scene();
    assert!(map.overlays.compass && map.overlays.scale_bar);
    let mut labels: Vec<&str> = map.overlays.room_labels.iter().map(|label| label.zone_id.as_str()).collect();
    labels.sort_unstable();
    assert_eq!(labels, ["forecourt", "hall", "kitchen", "outbuilding", "store", "yard"]);
    let cells = tm::legacy_cells_from_tactical_map(&map);
    assert_eq!(cells.len() as i64, map.width * map.height);
    assert!(cells.iter().any(|cell| cell["type"] == "wall" || cell.get("walls").is_some()), "стены обязаны читаться старым кодом");
    assert!(cells.iter().any(|cell| cell["type"] == "door"));
    assert!(cells.iter().any(|cell| cell.get("feature").is_some()));
    let _warnings = tactical_fitness_warnings(&map);
    assert!(tm::validate_tactical_map(&map).ok, "предупреждения не превращаются в отказ");
}

#[test]
fn fallback_ladder_always_gives_playable_map() {
    let normal = build(json!({ "seed": "ladder" }));
    assert_eq!(normal.fallback, "none");
    assert!(reachability_issues(&normal.map).is_empty());
    let tiny = build(json!({ "seed": "tiny", "width": 16, "height": 16 }));
    assert!(["none", "rect", "no_props", "safe_room"].contains(&tiny.fallback));
    assert!(tm::validate_tactical_map(&tiny.map).errors.is_empty());
    assert!(reachability_issues(&tiny.map).is_empty());
}

#[test]
fn design_changes_layout_size_and_furniture() {
    let dwelling = generate(json!({ "seed": "design-dwelling", "design": { "building_use": "dwelling", "climate": "cold", "architecture": "stone" } }));
    let tavern = generate(json!({ "seed": "design-tavern", "design": { "building_use": "tavern", "climate": "temperate", "architecture": "wood" } }));
    let shop = generate(json!({ "seed": "design-shop", "design": { "building_use": "shop", "climate": "arid", "architecture": "sand" } }));
    let manor = generate(json!({ "seed": "design-manor", "design": { "building_use": "manor", "climate": "wetland", "architecture": "marble" } }));
    let has_zone = |map: &TacticalMap, id: &str| map.zones.iter().any(|zone| zone.id == id);
    assert!(has_zone(&dwelling, "bedroom"));
    assert!(!assets_in(&dwelling, "hall").iter().any(|asset| asset == "bar_counter" || asset == "bar_shelf"));
    assert!(has_zone(&tavern, "hall") && has_zone(&tavern, "kitchen") && has_zone(&tavern, "store"));
    assert!(assets_in(&tavern, "hall").contains("bar_counter"));
    assert!(has_zone(&shop, "workshop"));
    assert!(assets_in(&shop, "workshop").contains("table_long"));
    assert!(has_zone(&manor, "salon"));
    assert_eq!(tm::cell_at(&dwelling, 0, 0).map(|cell| cell.material), Some("ice"));
    assert_eq!(tm::cell_at(&shop, 0, 0).map(|cell| cell.material), Some("sand"));
    let design = json!({ "building_use": "tavern", "climate": "temperate", "architecture": "wood" });
    assert_ne!(map_hash(&generate(json!({ "seed": "layout-a", "design": design }))), map_hash(&generate(json!({ "seed": "layout-b", "design": design }))));
}

#[test]
fn hundred_designed_seeds_are_valid_connected_and_varied() {
    let uses = ["dwelling", "tavern", "shop", "manor"];
    let climates = ["temperate", "arid", "cold", "wetland"];
    let architectures = ["wood", "stone", "sand", "metal", "marble", "ice"];
    let mut signatures = HashSet::new();
    let mut shaped = 0;
    for index in 0..100 {
        let built = build(json!({ "seed": format!("design-{index}"), "design": { "building_use": uses[index % 4], "climate": climates[index % 4], "architecture": architectures[index % 6] } }));
        assert!(["none", "rect"].contains(&built.fallback), "design-{index}: откат {}", built.fallback);
        if built.fallback == "none" {
            shaped += 1;
        }
        let filled: HashSet<&str> = tm::cells(&built.map).filter(|cell| cell.passable).map(|cell| cell.zone).collect();
        let empty: Vec<&str> = built.map.zones.iter().filter(|zone| zone.kind == "interior" && zone.id != "walls" && !filled.contains(zone.id.as_str())).map(|zone| zone.id.as_str()).collect();
        assert!(empty.is_empty(), "design-{index}: помещения без пола {empty:?}");
        assert!(tm::validate_tactical_map(&built.map).errors.is_empty(), "design-{index}");
        assert!(reachability_issues(&built.map).is_empty(), "design-{index}");
        let zones: Vec<&str> = built.map.zones.iter().map(|zone| zone.id.as_str()).collect();
        let doors: Vec<&str> = built.map.doors.iter().map(|door| door.id.as_str()).collect();
        signatures.insert(stringify(&json!({ "width": built.map.width, "height": built.map.height, "zones": zones, "doors": doors })));
    }
    assert!(signatures.len() >= 8, "разнообразие {}", signatures.len());
    assert!(shaped >= 80, "первая попытка удалась лишь {shaped} раз из 100");
}

#[test]
fn schemes_change_geometry_and_courtyard_is_reachable_exterior() {
    let mut samples: Vec<(&str, TacticalMap)> = Vec::new();
    for index in 0..200 {
        if samples.len() == 3 {
            break;
        }
        let map = generate(json!({ "seed": format!("geometry-{index}"), "design": { "building_use": "dwelling" } }));
        let class = if map.zones.iter().any(|zone| zone.id == "courtyard") {
            "courtyard"
        } else {
            let hall = zone_bounds(&map, "hall");
            if hall.2 - hall.0 > hall.3 - hall.1 {
                "long-hall"
            } else {
                "wing"
            }
        };
        match samples.iter_mut().find(|(name, _)| *name == class) {
            Some(entry) => entry.1 = map,
            None => samples.push((class, map)),
        }
    }
    let mut classes: Vec<&str> = samples.iter().map(|(name, _)| *name).collect();
    classes.sort_unstable();
    assert_eq!(classes, ["courtyard", "long-hall", "wing"]);
    let geometry: HashSet<(i64, i64, i64, i64)> = samples.iter().map(|(_, map)| zone_bounds(map, "hall")).collect();
    assert_eq!(geometry.len(), 3, "три схемы различаются геометрией зала");
    let courtyard = &samples.iter().find(|(name, _)| *name == "courtyard").expect("двор").1;
    assert_eq!(courtyard.zones.iter().find(|zone| zone.id == "courtyard").map(|zone| zone.kind.as_str()), Some("exterior"));
    let cells: Vec<(i64, i64)> = tm::cells(courtyard).filter(|cell| cell.zone == "courtyard").map(|cell| (cell.x, cell.y)).collect();
    assert!(cells.len() >= 9);
    let (x, y) = party(courtyard);
    let reached = tm::reachable_cells(courtyard, x, y, true, None);
    assert!(cells.iter().any(|cell| reached.contains(cell)), "во двор должен вести проход");
}

#[test]
fn designed_building_keeps_doors_and_declared_levels() {
    let map = generate(json!({
        "seed": "design-levels", "design": { "building_use": "tavern", "climate": "temperate", "architecture": "wood" },
        "levels": [{ "offset": 1, "label": "Спальни" }, { "offset": -1, "label": "Погреб" }],
    }));
    for id in ["front-door", "kitchen-door", "store-door"] {
        assert!(map.doors.iter().any(|door| door.id == id), "{id}");
    }
    for level in [1, -1] {
        assert!(map.props.iter().any(|prop| prop.transition.as_ref().is_some_and(|transition| transition.to_level == level)), "этаж {level}");
    }
    assert!(tm::validate_tactical_map(&map).errors.is_empty());
    assert!(reachability_issues(&map).is_empty());
}

#[test]
fn safe_room_is_valid_and_connected() {
    let map = safe_room(&json!({ "seed": "fallback" })).expect("комната");
    assert!(tm::validate_tactical_map(&map).errors.is_empty());
    assert!(reachability_issues(&map).is_empty());
    assert!(map.overlays.compass);
}

#[test]
fn ares_fortress_is_stable_and_large() {
    let first = generate_ares_fortress_scene(&json!({ "seed": "ares-stable", "width": 17, "height": 11 })).expect("крепость");
    let second = generate_ares_fortress_scene(&json!({ "seed": "ares-stable", "width": 17, "height": 11 })).expect("крепость");
    assert_eq!(serialized(&first), serialized(&second));
    assert_eq!((first.generator.id.as_str(), first.generator.version.as_str()), (ARES_FORTRESS_GENERATOR.id, ARES_FORTRESS_GENERATOR.version));
    assert!(first.width >= ARES_FORTRESS_SIZE.width - 4 && first.height >= ARES_FORTRESS_SIZE.height);
    assert!(tm::validate_tactical_map(&first).errors.is_empty());
    assert!(reachability_issues(&first).is_empty());
}

#[test]
fn ares_gallery_reaches_courtyard_and_every_wing_through_doors() {
    let map = generate_ares_fortress_scene(&json!({ "seed": "ares-connectivity" })).expect("крепость");
    let spawn = map.spawn_points.iter().find(|point| point.id == "party-war-gallery").expect("точка галереи");
    assert_eq!(spawn.role, "party");
    let reached = tm::reachable_cells(&map, spawn.x, spawn.y, true, None);
    for zone in ["courtyard", "gallery", "barracks", "stables", "storehouse", "workshop"] {
        assert!(reached.iter().any(|(x, y)| tm::cell_at(&map, *x, *y).is_some_and(|cell| cell.zone == zone)), "из галереи недостижима зона {zone}");
    }
    assert_eq!(map.doors.len(), 10);
    for door in &map.doors {
        assert_eq!(map.edge(door.x, door.y, door.dir).map(|edge| edge.kind), Some(EdgeKind::Door), "{}", door.id);
        let (nx, ny) = tm::edge_neighbor(door.x, door.y, door.dir);
        assert!(tm::cell_passable(&map, door.x, door.y) && tm::cell_passable(&map, nx, ny), "{}", door.id);
    }
}

#[test]
fn ares_zones_are_furnished_and_prologue_starts_at_table() {
    let map = build_ares_fortress_scene(&json!({ "seed": "ares-prologue" })).expect("крепость").map;
    let party = map.spawn_points.iter().find(|point| point.id == "party-war-gallery").expect("отряд");
    let king = map.spawn_points.iter().find(|point| point.id == "king-war-gallery").expect("король");
    assert_eq!(tm::cell_at(&map, party.x, party.y).map(|cell| cell.zone), Some("gallery"));
    assert_eq!(tm::cell_at(&map, king.x, king.y).map(|cell| cell.zone), Some("gallery"));
    assert_ne!((party.x, party.y), (king.x, king.y));
    for (zone, required) in [
        ("gallery", &["table_small", "candelabra", "banner", "chandelier"][..]),
        ("barracks", &["bunk_bed", "chest"]),
        ("stables", &["haystack", "water_trough", "hitching_post"]),
        ("storehouse", &["crate_stack", "barrel_stack", "chest"]),
        ("workshop", &["workbench", "crate", "barrel", "firewood_stack"]),
        ("courtyard", &["well", "water_trough", "woodpile"]),
    ] {
        let assets = assets_in(&map, zone);
        for asset in required {
            assert!(assets.contains(*asset), "{zone}: отсутствует {asset}");
        }
    }
}

#[test]
fn ares_courtyard_has_grass_earth_stone_and_exterior_belt() {
    let map = generate_ares_fortress_scene(&json!({ "seed": "ares-surface" })).expect("крепость");
    assert_eq!(map.zones.iter().find(|zone| zone.id == "exterior").map(|zone| zone.kind.as_str()), Some("exterior"));
    let materials: HashSet<&str> = tm::cells(&map).filter(|cell| cell.zone == "courtyard").map(|cell| cell.material).collect();
    for material in ["grass", "earth", "stone"] {
        assert!(materials.contains(material), "{material}");
    }
    assert!(tm::cells(&map).filter(|cell| cell.zone == "exterior").count() > 3);
    assert!(asset_list_in(&map, "exterior").iter().any(|asset| asset.starts_with("tree_") || ["bush", "shrub", "boulder", "rock_small"].contains(&asset.as_str())));
    let center_x = (2 + map.width - 3).div_euclid(2);
    for y in 14..=25 {
        assert_eq!(tm::cell_at(&map, center_x, y).map(|cell| cell.material), Some("stone"), "главная дорожка прервана в {center_x},{y}");
    }
}

#[test]
fn corridor_layout_rooms_open_into_corridor() {
    for (use_, expected) in [("dwelling", "bedroom"), ("tavern", "guest-"), ("manor", "")] {
        let built = build(json!({ "seed": format!("corridor-{use_}"), "width": 44, "height": 40, "design": { "building_use": use_, "scheme": "corridor", "shape": "rect" } }));
        let map = &built.map;
        assert_eq!(built.fallback, "none", "{use_}");
        assert!(map.zones.iter().any(|zone| zone.id == "corridor" && zone.label == "Коридор"), "{use_}: нет коридора");
        let rooms: Vec<&str> = map.zones.iter().filter(|zone| zone.kind == "interior" && !["hall", "corridor", "walls"].contains(&zone.id.as_str())).map(|zone| zone.id.as_str()).collect();
        assert!(rooms.len() >= 3, "{use_}: за коридором {} комнат", rooms.len());
        let matches = |id: &str| if use_ == "manor" { id == "salon" || id == "study" } else { id.starts_with(expected) };
        assert!(rooms.iter().any(|id| matches(id)), "{use_}: нет {expected}");
        for room in &rooms {
            let door = map.doors.iter().find(|door| door.id == format!("{room}-door")).unwrap_or_else(|| panic!("{use_}/{room}: нет двери"));
            let (nx, ny) = tm::edge_neighbor(door.x, door.y, door.dir);
            let sides = [tm::cell_at(map, door.x, door.y).map(|cell| cell.zone), tm::cell_at(map, nx, ny).map(|cell| cell.zone)];
            assert!(sides.contains(&Some("corridor")) && sides.contains(&Some(room)), "{use_}/{room}: дверь ведёт в {sides:?}");
        }
        assert!(reachability_issues(map).is_empty(), "{use_}");
    }
}

// --- пропорции по назначению здания ---------------------------------------------------

/// Целевые площади комнат по назначению, фт² (`ROOM_AREA_FT2`).
fn room_area_range(use_: &str, zone: &str) -> Option<(usize, usize)> {
    Some(match (use_, zone) {
        ("tavern", "hall") => (800, 1600),
        ("tavern", "kitchen") => (400, 1000),
        ("tavern", "store") => (300, 1000),
        ("tavern", "guest") => (300, 900),
        // Постоялый двор «Г» (2026-12-07): общий зал — вся передняя полоса
        // корпуса, комната хозяина, общая спальня в торце крыла и конюшня во
        // дворе (крытая — зона interior). Прежний трактир держит прежние пределы.
        ("inn", "hall") => (1600, 5600),
        ("inn", "kitchen") => (300, 1000),
        ("inn", "store") => (200, 1000),
        ("inn", "guest") => (225, 900),
        ("inn", "bedroom") => (225, 1200),
        ("inn", "dormitory" | "stable") => (300, 1400),
        ("shop", "hall") => (500, 1300),
        // Коридорная лавка (2026-12-07): комнаты за коридором — на всю глубину.
        ("shop", "store") => (300, 800),
        ("shop", "workshop") => (300, 800),
        // Жильё за лавкой коридорного дома (2026-12-07).
        ("shop", "bedroom" | "kitchen") => (300, 900),
        ("dwelling", "hall") => (600, 1600),
        ("dwelling", "kitchen" | "bedroom") => (300, 1250),
        ("dwelling", "store") => (200, 700),
        ("manor", "hall") => (900, 1800),
        ("manor", "salon") => (400, 1100),
        ("manor", "kitchen") => (400, 1400),
        ("manor", "store") => (300, 1000),
        // Усадьба большим домом (2026-12-07): крылья в три-четыре помещения
        // во всю ширину крыла; кухне, первой полосе, достаётся остаток.
        ("manor", "study" | "bedroom") => (300, 1400),
        ("manor", "dining") => (400, 1800),
        ("manor", "library" | "servants" | "armory" | "workshop") => (300, 1400),
        _ => return None,
    })
}

/// Площадь помещений карты, фт²: пол интерьерных зон, кроме кладки и коридора.
fn room_areas(map: &TacticalMap) -> Vec<(String, usize)> {
    let interior: HashSet<&str> = map.zones.iter().filter(|zone| zone.kind == "interior" && zone.id != "walls" && zone.id != "corridor").map(|zone| zone.id.as_str()).collect();
    let mut areas: Vec<(String, usize)> = Vec::new();
    for cell in tm::cells(map).filter(|cell| cell.passable && interior.contains(cell.zone)) {
        match areas.iter_mut().find(|(zone, _)| zone == cell.zone) {
            Some(entry) => entry.1 += 25,
            None => areas.push((cell.zone.to_string(), 25)),
        }
    }
    areas
}

fn assert_proportions(map: &TacticalMap, use_: &str, label: &str) {
    assert!(map.width >= 16 && map.height >= 16, "{label}: карта меньше 16×16");
    let areas = room_areas(map);
    let area = |zone: &str| areas.iter().find(|(id, _)| id == zone).map(|entry| entry.1);
    let hall = area("hall").unwrap_or_else(|| panic!("{label}: нет главного помещения"));
    let use_ = if use_ == "tavern" && area("dormitory").is_some() { "inn" } else { use_ };
    for (zone, size) in &areas {
        let base = sk_core::text::replace_first(sk_core::re!(r"-\d+$", "u"), zone, "");
        let (low, high) = room_area_range(use_, &base).unwrap_or_else(|| panic!("{label}: у комнаты {zone} нет целевой площади"));
        assert!(*size >= low && *size <= high, "{label}: {zone} {size} фт² вне {low}–{high} {areas:?}");
        if zone != "hall" {
            assert!(*size <= hall, "{label}: {zone} больше зала {areas:?}");
        }
    }
    if let (Some(kitchen), Some(store)) = (area("kitchen"), area("store")) {
        assert!(store <= kitchen, "{label}: кладовая больше кухни {areas:?}");
    }
}

const PRESET_USE: [(&str, &str); 4] = [("tavern", "tavern"), ("shop", "shop"), ("house", "dwelling"), ("manor", "manor")];

#[test]
fn preset_buildings_keep_room_areas_of_their_use() {
    assert_eq!(BUILDING_GENERATOR.version, "8");
    for (preset, use_) in PRESET_USE {
        for size in ["16x14", "26x26", "36x30", "40x32"] {
            for (label, map) in pipeline_maps(&format!("preset/{preset}/{size}/")) {
                assert_proportions(&map, use_, &label);
            }
        }
    }
}

#[test]
fn proportions_hold_on_any_seed_and_plot() {
    for use_ in ["tavern", "shop", "dwelling", "manor"] {
        for (width, height) in [(22, 20), (44, 40)] {
            for index in 0..12 {
                let built = build(json!({ "seed": format!("proportions-{use_}-{index}"), "width": width, "height": height, "design": { "building_use": use_ } }));
                assert_eq!(built.fallback, "none", "{use_}/{index}");
                assert_proportions(&built.map, use_, &format!("{use_}/{width}×{height}/{index}"));
            }
        }
        let corridor = build(json!({ "seed": format!("proportions-{use_}-corridor"), "width": 44, "height": 40, "design": { "building_use": use_, "scheme": "corridor", "shape": "rect" } }));
        assert_proportions(&corridor.map, use_, &format!("{use_}/коридор"));
    }
}

#[test]
fn large_plot_grows_yard_not_rooms() {
    for seed in ["plot-a", "plot-b", "plot-c"] {
        let small = build(json!({ "seed": seed, "width": 26, "height": 26, "design": { "building_use": "tavern" } })).map;
        let large = build(json!({ "seed": seed, "width": 44, "height": 40, "design": { "building_use": "tavern" } })).map;
        let mut small_areas = room_areas(&small);
        let mut large_areas = room_areas(&large);
        small_areas.sort();
        large_areas.sort();
        assert_eq!(large_areas, small_areas, "{seed}: комнаты зависят от размера участка");
        let yard = |map: &TacticalMap| tm::cells(map).filter(|cell| cell.zone == "yard").count();
        assert!(yard(&large) > yard(&small) * 2, "{seed}: двор не вырос с участком");
    }
}

#[test]
fn yard_is_farmstead_of_its_use() {
    for seed in ["yard-a", "yard-b", "yard-c"] {
        let tavern = build(json!({ "seed": seed, "width": 36, "height": 30, "design": { "building_use": "tavern", "climate": "temperate" } })).map;
        assert!(assets_in(&tavern, "forecourt").contains("hitching_post"), "{seed}: у трактира нет коновязи");
        let house = build(json!({ "seed": seed, "width": 36, "height": 30, "design": { "building_use": "dwelling", "climate": "temperate" } })).map;
        assert!(assets_in(&house, "forecourt").contains("garden_bed"), "{seed}: у дома нет огорода");
    }
}

#[test]
fn building_plots_distinguish_uses_and_keep_a_route_from_the_gate() {
    for (use_, court) in [
        ("dwelling", "Огород"), ("tavern", "Коновязь"), ("shop", "Торговый навес"), ("manor", "Парадный сад"),
        ("smithy", "Кузнечный двор"), ("barracks", "Учебный двор"), ("mill", "Погрузочный двор"),
    ] {
        let mut layouts = HashSet::new();
        for seed in ["s1", "s2", "s3", "s7", "s13"] {
            let map = build(json!({ "seed": seed, "design": { "building_use": use_ } })).map;
            assert_eq!(map.zones.iter().find(|zone| zone.id == "forecourt").map(|zone| zone.label.as_str()), Some(court), "{use_}/{seed}");
            let (x, y) = party(&map);
            let reached = tm::reachable_cells(&map, x, y, true, None);
            assert!(tm::cells(&map).filter(|cell| cell.zone == "forecourt" && reached.contains(&(cell.x, cell.y))).count() >= 16, "{use_}/{seed}");
            assert!(audit_tactical_map(&map).problems.is_empty(), "{use_}/{seed}");
            let (left, top, right, bottom) = zone_bounds(&map, "hall");
            layouts.insert((right - left, bottom - top));
        }
        assert!(layouts.len() >= 2, "{use_}: одинаковый зал на всех участках");
    }
}

fn assert_furnished(map: &TacticalMap, label: &str) {
    let furnished = furnished_cells(map);
    for (index, quarter) in room_quarters(map, "hall").iter().enumerate() {
        if quarter.len() < FURNISHED_QUARTER_CELLS {
            continue;
        }
        assert!(quarter.iter().any(|cell| furnished.contains(&(cell.x, cell.y))), "{label}: четверть зала №{index} ({} клеток) пустая", quarter.len());
    }
}

#[test]
fn hall_is_furnished_in_every_quarter() {
    for (preset, _) in PRESET_USE {
        for size in ["16x14", "26x26", "40x32"] {
            for (label, map) in pipeline_maps(&format!("preset/{preset}/{size}/")) {
                assert_furnished(&map, &label);
            }
        }
    }
    for index in 0..20 {
        assert_furnished(&build(json!({ "seed": format!("furnished-{index}"), "width": 36, "height": 30, "design": { "building_use": "tavern" } })).map, &format!("таверна/{index}"));
    }
}

// --- test/map-quality.test.mjs: здания -------------------------------------------------

fn windows_of(map: &TacticalMap, zone: &str) -> usize {
    tm::edge_list(map)
        .into_iter()
        .filter(|edge| {
            if edge.kind != EdgeKind::Window {
                return false;
            }
            let (nx, ny) = tm::edge_neighbor(edge.x, edge.y, edge.dir);
            [tm::cell_at(map, edge.x, edge.y), tm::cell_at(map, nx, ny)].iter().any(|cell| cell.is_some_and(|cell| cell.zone == zone))
        })
        .count()
}

#[test]
fn dwelling_has_living_room_bedroom_and_windows_everywhere() {
    for (label, map) in pipeline_maps("quality/Дом мельника/") {
        assert_eq!(map.zones.iter().find(|zone| zone.id == "hall").map(|zone| zone.label.as_str()), Some("Горница"), "{label}");
        for zone in ["hall", "bedroom", "kitchen"] {
            if map.zones.iter().any(|entry| entry.id == zone) {
                assert!(windows_of(&map, zone) > 0, "{label}: в комнате {zone} нет окна");
            }
        }
        let bedroom = asset_list_in(&map, "bedroom");
        assert!(bedroom.iter().any(|asset| asset == "bed"), "{label}: в спальне нет кровати");
        assert!(!bedroom.iter().any(|asset| asset == "bunk_bed"), "{label}: спальня дома — не казарма");
        assert!(!asset_list_in(&map, "hall").iter().any(|asset| asset == "table_long"), "{label}: в горнице трактирные столы");
        assert!(!asset_list_in(&map, "yard").is_empty(), "{label}: двор пустой");
    }
}

#[test]
fn tavern_front_door_faces_spawn_and_kitchen_has_back_door() {
    for (label, map) in pipeline_maps("quality/Таверна «Рыжий рог»/") {
        let front = map.doors.iter().find(|door| door.id == "front-door").unwrap_or_else(|| panic!("{label}: нет парадной двери"));
        let hall_max_y = tm::cells(&map).filter(|cell| cell.zone == "hall").map(|cell| cell.y).max().unwrap_or(0);
        assert!(front.y >= hall_max_y - 1, "{label}: дверь на y={} не на южной стене зала", front.y);
        assert!(map.height - 2 > front.y);
        assert!(map.doors.iter().any(|door| door.id == "back-door"), "{label}: нет задней двери");
    }
}

/// Сколько клеток двора внутри рамки корпуса: форма — не прямоугольник.
fn shaped_outline(map: &TacticalMap) -> usize {
    let interior: HashSet<&str> = map.zones.iter().filter(|zone| zone.kind == "interior").map(|zone| zone.id.as_str()).collect();
    let walls: Vec<(i64, i64)> = tm::cells(map).filter(|cell| cell.zone == "walls" || interior.contains(cell.zone)).map(|cell| (cell.x, cell.y)).collect();
    let (min_x, max_x) = (walls.iter().map(|cell| cell.0).min().unwrap_or(0), walls.iter().map(|cell| cell.0).max().unwrap_or(0));
    let (min_y, max_y) = (walls.iter().map(|cell| cell.1).min().unwrap_or(0), walls.iter().map(|cell| cell.1).max().unwrap_or(0));
    tm::cells(map).filter(|cell| cell.x >= min_x && cell.x <= max_x && cell.y >= min_y && cell.y <= max_y && cell.zone == "yard").count()
}

#[test]
fn shaped_corpus_l_cross_round_keeps_doors_windows_and_largest_hall() {
    for shape in ["L", "cross", "round"] {
        for (label, map) in pipeline_maps(&format!("quality/shape/{shape}/")) {
            assert!(shaped_outline(&map) > 0, "{label}: форма не применилась");
            assert!(audit_tactical_map(&map).problems.is_empty(), "{label}");
            assert!(map.doors.iter().any(|door| door.id == "front-door"), "{label}");
            assert!(tm::edge_list(&map).iter().any(|edge| edge.kind == EdgeKind::Window), "{label}");
            let mut sizes: HashMap<&str, usize> = HashMap::new();
            for cell in tm::cells(&map).filter(|cell| cell.passable && !["yard", "courtyard"].contains(&cell.zone)) {
                *sizes.entry(cell.zone).or_insert(0) += 1;
            }
            let hall = sizes.get("hall").copied().unwrap_or(0);
            assert!(sizes.iter().all(|(zone, size)| *zone == "hall" || *size <= hall), "{label}: зал не самое большое помещение {sizes:?}");
        }
    }
    let (_, tower) = pipeline_maps("quality/tower").remove(0);
    assert!(shaped_outline(&tower) > 0, "круглая башня осталась прямоугольной");
}

#[test]
fn smithy_and_barracks_are_buildings_of_their_use() {
    let (_, smithy) = pipeline_maps("quality/place/Кузница Борга").remove(0);
    assert_eq!(smithy.generator.id, "building-with-yard");
    let assets: HashSet<&str> = smithy.props.iter().map(|prop| prop.asset_id.as_str()).collect();
    assert!(smithy.zones.iter().any(|zone| zone.label == "Кузня") && assets.contains("forge") && assets.contains("anvil"), "в кузне нет горна и наковальни");
    let (_, barracks) = pipeline_maps("quality/place/Казарма городской стражи").remove(0);
    assert_eq!(barracks.generator.id, "building-with-yard");
    assert!(barracks.zones.iter().any(|zone| zone.label == "Спальня стражи"));
    assert!(asset_list_in(&barracks, "barracks").iter().filter(|asset| *asset == "barracks_bed").count() >= 2);
    assert!(assets_in(&barracks, "armory").contains("weapon_rack"));
    assert!(assets_in(&barracks, "hall").contains("training_dummy"));
}

#[test]
fn mills_put_the_wheel_in_water_against_the_workroom() {
    for seed in ["s1", "s2", "s3", "s7", "s13"] {
        let built = build(json!({"seed": seed, "design": {"building_use": "mill"}}));
        let map = &built.map;
        let audit = audit_tactical_map(map);
        assert!(audit.problems.is_empty(), "{seed}: {:?}", audit.problems);
        assert!(!matches!(built.fallback, "safe_room" | "no_props"), "{seed}: {}", built.fallback);
        let wheel = map.props.iter().find(|prop| prop.asset_id == "water_wheel").expect("водяное колесо");
        let (x, y) = (wheel.x.floor() as i64, wheel.y.floor() as i64);
        assert!((y - 1..=y + 1).all(|row| tm::cell_at(map, x, row).is_some_and(|at| at.surface == "water")));
        assert!([-1, 1].into_iter().any(|dx| {
            tm::cell_at(map, x + dx, y).is_some_and(|cell| cell.zone == "hall")
                && tm::edge_between(map, x, y, x + dx, y).unwrap().is_some_and(|edge| edge.kind == EdgeKind::Wall)
        }), "{seed}: ось колеса должна примыкать к глухой стене мельницы");
        assert!(assets_in(map, "hall").contains("millstone"), "{seed}: {:?}", assets_in(map, "hall"));
        assert!(tm::cells(map).any(|cell| cell.y == 0 && cell.surface == "water"), "{seed}");
        assert!(tm::cells(map).any(|cell| cell.y == map.height - 1 && cell.surface == "water"), "{seed}");
    }
}

#[test]
fn building_windows_are_not_blocked_by_furniture() {
    for (label, map) in pipeline_maps("quality/window/") {
        assert!(!audit_tactical_map(&map).problems.iter().any(|problem| problem.code == "PROP_BLOCKS_WINDOW"), "{label}");
    }
}

// --- test/scene-themes.test.mjs: здания --------------------------------------------------

#[test]
fn interior_maps_get_hanging_chandelier() {
    let (_, tavern) = pipeline_maps("themes/swing-tavern").remove(0);
    assert!(tavern.props.iter().any(|prop| prop.asset_id == "chandelier"));
    let (_, palace) = pipeline_maps("themes/swing-palace").remove(0);
    assert!(palace.props.iter().any(|prop| prop.asset_id == "chandelier"));
}

#[test]
fn building_and_fortress_themes_build_valid_connected_maps() {
    for (label, map) in pipeline_maps("themes/building").into_iter().chain(pipeline_maps("themes/same/building")) {
        assert!(tm::validate_tactical_map(&map).errors.is_empty(), "{label}");
        let (x, y) = party(&map);
        assert!(tm::reachable_cells(&map, x, y, true, None).len() > 20, "{label}");
        assert!(map.props.len() > 5, "{label}");
    }
}

/// Клетка, на которую смотрит предмет с поворотом `rotation` (0° — юг, 90° —
/// запад, 180° — север, 270° — восток), и шаг взгляда.
fn facing_from(rotation: f64, x: i64, y: i64) -> (i64, i64, i64, i64) {
    let quarter = ((((rotation % 360.0) + 360.0) % 360.0 / 90.0).round() as usize) % 4;
    let (dx, dy) = [(0, 1), (-1, 0), (0, -1), (1, 0)][quarter];
    (x + dx, y + dy, dx, dy)
}

/// Перенос `test/prop-placement.test.mjs` (#184): поворот карты под сторону
/// входа сохраняет стул лицом к столу и настенную вещь спиной к стене.
#[test]
fn orientation_keeps_seats_facing_tables_and_wall_props_facing_away() {
    let map = generate(json!({ "seed": "orient-seats", "width": 30, "height": 26, "design": { "building_use": "tavern" } }));
    for side in ["west", "east", "north", "south"] {
        let oriented = tm::orient_tactical_map(map.clone(), side).expect("поворот");
        let surface_cells: HashSet<(i64, i64)> = oriented
            .props
            .iter()
            .filter(|prop| prop.asset_id.starts_with("table_") || prop.asset_id == "bar_counter")
            .flat_map(|prop| prop.footprint.iter().map(|cell| (cell.x, cell.y)))
            .collect();
        let seats: Vec<_> = oriented.props.iter().filter(|prop| ["chair", "stool", "bench"].contains(&prop.asset_id.as_str())).collect();
        assert!(!seats.is_empty(), "{side}: в трактире нет сидений");
        for seat in seats {
            let (x, y, _, _) = facing_from(seat.rotation, seat.footprint[0].x, seat.footprint[0].y);
            assert!(surface_cells.contains(&(x, y)), "{side}: {} смотрит не на стол", seat.id);
        }
        let mounted: Vec<_> = oriented.props.iter().filter_map(|prop| match &prop.mount {
            Some(tm::PropMount::Wall { side: wall }) => Some((prop, *wall)),
            _ => None,
        }).collect();
        assert!(!mounted.is_empty(), "{side}: нет настенных вещей");
        for (prop, wall) in mounted {
            let (_, _, dx, dy) = facing_from(prop.rotation, prop.x.floor() as i64, prop.y.floor() as i64);
            let away = match wall {
                "n" => (0, 1),
                "e" => (-1, 0),
                "s" => (0, -1),
                _ => (1, 0),
            };
            assert_eq!((dx, dy), away, "{side}: {} смотрит не от стены {wall}", prop.id);
        }
    }
}

/// Перенос `test/prop-placement.test.mjs` (#184): мебель со спинкой стоит у
/// стены, а не у закрытой на время расстановки точки появления.
#[test]
fn backed_furniture_stands_against_walls_not_the_reserved_spawn() {
    let backed = ["bar_shelf", "bookshelf", "wardrobe", "cupboard", "pantry_shelf", "shelf_wall", "fireplace", "lantern_wall", "torch_wall"];
    for seed in ["spawn-a", "spawn-b", "spawn-c", "spawn-d", "spawn-e", "spawn-f"] {
        let map = generate(json!({ "seed": seed, "width": 30, "height": 26, "design": { "building_use": "tavern" }, "entry": "interior" }));
        for prop in map.props.iter().filter(|prop| backed.contains(&prop.asset_id.as_str())) {
            let cells: Vec<(i64, i64)> =
                if prop.footprint.is_empty() { vec![(prop.x.floor() as i64, prop.y.floor() as i64)] } else { prop.footprint.iter().map(|cell| (cell.x, cell.y)).collect() };
            let against_wall = cells.iter().any(|(x, y)| {
                [(1, 0), (-1, 0), (0, 1), (0, -1)].iter().any(|(dx, dy)| {
                    if tm::edge_between(&map, *x, *y, x + dx, y + dy)
                        .ok()
                        .flatten()
                        .is_some_and(|edge| matches!(edge.kind, EdgeKind::Wall | EdgeKind::Rail | EdgeKind::Window | EdgeKind::Door))
                    {
                        return true;
                    }
                    tm::cell_at(&map, x + dx, y + dy).is_none_or(|cell| !cell.passable)
                })
            });
            assert!(against_wall, "{seed}: {} на {},{} стоит не у стены", prop.asset_id, cells[0].0, cells[0].1);
        }
    }
}

// --- усадьба большим домом (2026-12-07) --------------------------------------------------

const ESTATE_SEEDS: [&str; 5] = ["estate-a", "estate-b", "estate-c", "estate-d", "estate-e"];

fn estate(seed: &str, width: i64, height: i64) -> TacticalMap {
    let built = build(json!({ "seed": seed, "width": width, "height": height, "design": { "building_use": "manor", "topology": "organic" } }));
    assert_eq!(built.fallback, "none", "{seed}");
    assert_eq!(built.map.generator.version.as_str(), "11", "{seed}: не большой дом");
    built.map
}

/// Помещения дома: интерьерные зоны без кладки и коридора.
fn estate_rooms(map: &TacticalMap) -> Vec<&str> {
    map.zones.iter().filter(|zone| zone.kind == "interior" && zone.id != "walls" && zone.id != "corridor").map(|zone| zone.id.as_str()).collect()
}

#[test]
fn estate_manor_has_eight_to_fourteen_rooms_of_clear_purpose() {
    for (width, height) in [(26, 26), (30, 28), (36, 30)] {
        for seed in ESTATE_SEEDS {
            let map = estate(seed, width, height);
            let label = format!("{seed}/{width}×{height}");
            let rooms = estate_rooms(&map);
            assert!((8..=14).contains(&rooms.len()), "{label}: помещений {} {rooms:?}", rooms.len());
            for purpose in ["hall", "dining", "kitchen", "store", "servants", "salon", "study", "bedroom"] {
                assert!(rooms.contains(&purpose), "{label}: нет {purpose} {rooms:?}");
            }
            for zone in map.zones.iter().filter(|zone| rooms.contains(&zone.id.as_str())) {
                assert!(!zone.label.is_empty() && zone.label != zone.id, "{label}: у {} нет подписи", zone.id);
                assert!(windows_of(&map, &zone.id) > 0, "{label}: в {} нет окна", zone.id);
            }
            // Пол различает назначение: паркет зала, плиты кухни, настил спальни.
            let floor = |zone: &str| map.zones.iter().find(|entry| entry.id == zone).and_then(|entry| entry.floor().map(str::to_string));
            let material = |zone: &str| tm::cells(&map).find(|cell| cell.passable && cell.zone == zone).map(|cell| cell.material);
            assert_eq!(floor("hall").as_deref(), Some("parquet"), "{label}");
            assert_eq!(material("kitchen"), Some("stone"), "{label}");
            assert_ne!(floor("salon"), floor("hall"), "{label}");
            assert_ne!(floor("bedroom"), floor("study"), "{label}");
            assert!(reachability_issues(&map).is_empty(), "{label}: {:?}", reachability_issues(&map));
            let problems: Vec<&str> = audit_tactical_map(&map).problems.iter().map(|problem| problem.code).collect();
            assert!(problems.is_empty(), "{label}: {problems:?}");
        }
    }
}

#[test]
fn estate_house_covers_half_of_a_scene_plot_and_keeps_a_small_meaningful_yard() {
    for seed in ESTATE_SEEDS {
        let map = estate(seed, 26, 26);
        let kinds: HashMap<&str, &str> = map.zones.iter().map(|zone| (zone.id.as_str(), zone.kind.as_str())).collect();
        let total = (map.width * map.height) as usize;
        let roofed = tm::cells(&map).filter(|cell| kinds.get(cell.zone) == Some(&"interior")).count();
        assert!(roofed * 2 >= total, "{seed}: под крышей {roofed} из {total}");
        // Двор осмысленный: дорожка от ворот к двери, сад с колодцем, хозяйственная постройка.
        assert!(tm::cells(&map).any(|cell| cell.zone == "path"), "{seed}: нет дорожки");
        assert!(map.zones.iter().any(|zone| zone.id == "outbuilding"), "{seed}: нет конюшни");
        let outside: Vec<String> = ["yard", "forecourt", "outbuilding", "path"].iter().flat_map(|zone| asset_list_in(&map, zone)).collect();
        for asset in ["well", "flower_bed"] {
            assert!(outside.iter().any(|entry| entry == asset), "{seed}: во дворе нет {asset}");
        }
    }
}

#[test]
fn estate_rooms_are_furnished_by_purpose_with_things_on_surfaces() {
    let purpose: [(&str, &[&str]); 8] = [
        ("hall", &["fireplace"]),
        ("dining", &["table_long"]),
        ("kitchen", &["kitchen_stove"]),
        ("study", &["writing_desk"]),
        ("bedroom", &["double_bed"]),
        ("servants", &["bunk_bed"]),
        ("armory", &["weapon_rack"]),
        ("library", &["bookcase_tall"]),
    ];
    for (width, height) in [(26, 26), (36, 30)] {
        for seed in ESTATE_SEEDS {
            let map = estate(seed, width, height);
            let label = format!("{seed}/{width}×{height}");
            for (zone, required) in purpose {
                if !map.zones.iter().any(|entry| entry.id == zone) {
                    continue;
                }
                let assets = assets_in(&map, zone);
                for asset in required {
                    assert!(assets.contains(*asset), "{label}: в {zone} нет {asset}: {assets:?}");
                }
            }
            assert!(!assets_in(&map, "kitchen").contains("bunk_bed"), "{label}: койка на кухне");
            assert!(!assets_in(&map, "hall").contains("cauldron"), "{label}: котёл в парадном зале");
            let mounted = map.props.iter().filter(|prop| matches!(prop.mount, Some(tm::PropMount::Surface { .. }))).count();
            assert!(mounted >= 3, "{label}: на столах и полках {mounted} вещей");
        }
    }
}

#[test]
fn explicit_scheme_or_courtyard_keeps_the_previous_manor() {
    for design in [json!({ "building_use": "manor", "scheme": "wing" }), json!({ "building_use": "manor", "topology": "courtyard" })] {
        let built = build(json!({ "seed": "estate-opt-out", "width": 30, "height": 28, "design": design }));
        assert_ne!(built.map.generator.version.as_str(), "11", "{design}");
    }
    // Мала карта — прежняя усадьба с участком.
    let small = build(json!({ "seed": "estate-small", "width": 22, "height": 20, "design": { "building_use": "manor" } }));
    assert_ne!(small.map.generator.version.as_str(), "11");
}

/// Помещения по обе стороны двери.
fn door_sides<'a>(map: &'a TacticalMap, door: &tm::TacticalDoor) -> [Option<&'a str>; 2] {
    let (nx, ny) = tm::edge_neighbor(door.x, door.y, door.dir);
    [tm::cell_at(map, door.x, door.y).map(|cell| cell.zone), tm::cell_at(map, nx, ny).map(|cell| cell.zone)]
}

/// Граф соседства дома: кухня рядом со столовой, кладовая — только через
/// кухню, спальни — не из парадного зала, у кухни или кладовой дверь во
/// двор; в каждой жилой комнате тёплый свет.
#[test]
fn estate_rooms_follow_a_privacy_gradient_and_every_living_room_is_lit() {
    const LIGHTS: [&str; 8] = ["fireplace", "chandelier", "candelabra", "candle", "desk_candlestick", "kitchen_stove", "lantern_wall", "torch_wall"];
    for (width, height) in [(26, 26), (36, 30)] {
        for seed in ESTATE_SEEDS {
            let map = estate(seed, width, height);
            let label = format!("{seed}/{width}×{height}");
            let doors: Vec<[Option<&str>; 2]> = map.doors.iter().map(|door| door_sides(&map, door)).collect();
            let joins = |a: &str, b: &str| doors.iter().any(|sides| sides.contains(&Some(a)) && sides.contains(&Some(b)));
            for zone in estate_rooms(&map).into_iter().filter(|zone| !["hall", "store"].contains(zone)) {
                assert!(map.doors.iter().any(|door| door.id == format!("{zone}-door")), "{label}: у {zone} нет своей двери");
            }
            assert!(joins("kitchen", "dining"), "{label}: кухня не у столовой");
            let store_doors: Vec<_> = doors.iter().filter(|sides| sides.contains(&Some("store"))).collect();
            assert!(!store_doors.is_empty() && store_doors.iter().all(|sides| sides.contains(&Some("kitchen")) || sides.iter().any(|side| side.is_some_and(|zone| !map.zones.iter().any(|entry| entry.id == zone && entry.kind == "interior")))), "{label}: в кладовую не через кухню {store_doors:?}");
            for zone in estate_rooms(&map).into_iter().filter(|zone| zone.starts_with("bedroom")) {
                assert!(!joins(zone, "hall"), "{label}: {zone} открыта в парадный зал");
            }
            let back = map.doors.iter().find(|door| door.id == "back-door").unwrap_or_else(|| panic!("{label}: нет двери во двор"));
            assert!(door_sides(&map, back).iter().any(|side| matches!(side, Some("kitchen" | "store"))), "{label}: дверь во двор не из службы");
            for zone in estate_rooms(&map).into_iter().filter(|zone| !["store", "armory", "workshop"].contains(zone)) {
                let assets = assets_in(&map, zone);
                assert!(LIGHTS.iter().any(|light| assets.contains(*light)), "{label}: в {zone} нет света: {assets:?}");
            }
            // Ось от парадной двери через зал — дорожка.
            assert!(assets_in(&map, "hall").contains("rug_runner"), "{label}: нет дорожки по оси зала");
        }
    }
}

// --- постоялый двор «Г» (2026-12-07) ----------------------------------------------------

const INN_SEEDS: [&str; 5] = ["inn-a", "inn-b", "inn-c", "inn-d", "inn-e"];
const INN_SIZES: [(i64, i64); 3] = [(26, 26), (30, 28), (36, 30)];

fn inn(seed: &str, width: i64, height: i64) -> TacticalMap {
    let built = build(json!({ "seed": seed, "width": width, "height": height, "design": { "building_use": "tavern", "topology": "organic" } }));
    assert_eq!(built.fallback, "none", "{seed}");
    assert_eq!(built.map.generator.version.as_str(), "12", "{seed}: не постоялый двор");
    built.map
}

/// Помещения дома: интерьерные зоны без кладки и конюшни во дворе.
fn inn_rooms(map: &TacticalMap) -> Vec<&str> {
    map.zones.iter().filter(|zone| zone.kind == "interior" && zone.id != "walls" && zone.id != "stable").map(|zone| zone.id.as_str()).collect()
}

/// Касается ли помещение улицы (двор, участок, тропа) хотя бы ребром.
fn touches_outside(map: &TacticalMap, zone: &str) -> bool {
    let kinds: HashMap<&str, &str> = map.zones.iter().map(|entry| (entry.id.as_str(), entry.kind.as_str())).collect();
    tm::cells(map).filter(|cell| cell.passable && cell.zone == zone).any(|cell| {
        [(1, 0), (-1, 0), (0, 1), (0, -1)].iter().any(|(dx, dy)| tm::cell_at(map, cell.x + dx, cell.y + dy).is_some_and(|near| kinds.get(near.zone) == Some(&"exterior")))
    })
}

#[test]
fn inn_has_eight_rooms_around_a_yard_and_the_l_covers_most_of_the_plot() {
    for (width, height) in INN_SIZES {
        for seed in INN_SEEDS {
            let map = inn(seed, width, height);
            let label = format!("{seed}/{width}×{height}");
            let rooms = inn_rooms(&map);
            assert!(rooms.len() >= 8, "{label}: помещений {} {rooms:?}", rooms.len());
            for purpose in ["hall", "kitchen", "store", "bedroom", "dormitory", "corridor", "guest-1", "guest-2"] {
                assert!(rooms.contains(&purpose), "{label}: нет {purpose} {rooms:?}");
            }
            for zone in map.zones.iter().filter(|zone| rooms.contains(&zone.id.as_str())) {
                assert!(!zone.label.is_empty() && zone.label != zone.id, "{label}: у {} нет подписи", zone.id);
                if touches_outside(&map, &zone.id) {
                    assert!(windows_of(&map, &zone.id) > 0, "{label}: в наружной {} нет окна", zone.id);
                }
            }
            // Корпус с крылом — не меньше 45 % участка за оградой.
            let plot = ((width - 2) * (height - 2)) as usize;
            let house = tm::cells(&map).filter(|cell| rooms.contains(&cell.zone)).count();
            if (width, height) == (26, 26) {
                assert!(house * 100 >= plot * 45, "{label}: дом {house} клеток из {plot}");
            }
            assert!(reachability_issues(&map).is_empty(), "{label}: {:?}", reachability_issues(&map));
            let problems: Vec<String> = audit_tactical_map(&map).problems.iter().map(|problem| format!("{}:{:?}", problem.code, problem.detail)).collect();
            assert!(problems.is_empty(), "{label}: {problems:?}");
        }
    }
}

#[test]
fn inn_hall_keeps_a_free_aisle_from_the_door_to_the_bar_and_service_follows_the_plan() {
    for (width, height) in INN_SIZES {
        for seed in INN_SEEDS {
            let map = inn(seed, width, height);
            let label = format!("{seed}/{width}×{height}");
            let blocked: HashSet<(i64, i64)> = map.props.iter().filter(|prop| prop.blocks_move && prop.mount.is_none()).flat_map(|prop| prop.footprint.iter().map(|cell| (cell.x, cell.y))).collect();
            let front = map.doors.iter().find(|door| door.id == "front-door").unwrap_or_else(|| panic!("{label}: нет входа"));
            let hall_cell = [(front.x, front.y), tm::edge_neighbor(front.x, front.y, front.dir)]
                .into_iter()
                .find(|(x, y)| tm::cell_at(&map, *x, *y).is_some_and(|cell| cell.zone == "hall"))
                .unwrap_or_else(|| panic!("{label}: вход не в зал"));
            let bar = map.props.iter().find(|prop| prop.asset_id == "bar_counter").unwrap_or_else(|| panic!("{label}: нет стойки"));
            let bar_y = bar.footprint.iter().map(|cell| cell.y).max().unwrap_or(0);
            // Проход в две клетки: столбец входа и соседний — от входа до ряда у стойки.
            let free_column = |x: i64| (bar_y + 1..=hall_cell.1).all(|y| tm::cell_at(&map, x, y).is_some_and(|cell| cell.passable && cell.zone == "hall") && !blocked.contains(&(x, y)));
            assert!(free_column(hall_cell.0), "{label}: проход от входа занят");
            assert!(free_column(hall_cell.0 - 1) || free_column(hall_cell.0 + 1), "{label}: проход от входа уже двух клеток");
            assert!(bar.footprint.iter().all(|cell| tm::cell_at(&map, cell.x, cell.y).is_some_and(|cell| cell.zone == "hall")), "{label}: стойка не в зале");
            let hall = assets_in(&map, "hall");
            for asset in ["bar_counter", "bar_shelf", "fireplace", "table_long"] {
                assert!(hall.contains(asset), "{label}: в зале нет {asset}: {hall:?}");
            }
            assert!(!hall.contains("bed") && !hall.contains("cauldron"), "{label}: кровать или котёл в зале {hall:?}");
            // Двери: в погреб — только из кухни, хозяин — из зала, гостевые — из коридора,
            // чёрный ход — из кухни во двор.
            let doors: Vec<[Option<&str>; 2]> = map.doors.iter().map(|door| door_sides(&map, door)).collect();
            let joins = |a: &str, b: &str| doors.iter().any(|sides| sides.contains(&Some(a)) && sides.contains(&Some(b)));
            assert!(joins("hall", "kitchen") && joins("kitchen", "store") && joins("hall", "bedroom") && joins("hall", "corridor"), "{label}: {doors:?}");
            assert!(doors.iter().filter(|sides| sides.contains(&Some("store"))).all(|sides| sides.contains(&Some("kitchen"))), "{label}: в погреб не из кухни");
            for zone in inn_rooms(&map).into_iter().filter(|zone| zone.starts_with("guest-") || *zone == "dormitory") {
                assert!(joins(zone, "corridor"), "{label}: {zone} не из коридора");
            }
            let back = map.doors.iter().find(|door| door.id == "back-door").unwrap_or_else(|| panic!("{label}: нет чёрного хода"));
            assert!(door_sides(&map, back).contains(&Some("kitchen")), "{label}: чёрный ход не из кухни");
        }
    }
}

#[test]
fn inn_yard_is_a_working_yard_with_a_stable_and_little_bare_lawn() {
    for (width, height) in INN_SIZES {
        for seed in INN_SEEDS {
            let map = inn(seed, width, height);
            let label = format!("{seed}/{width}×{height}");
            let stable = assets_in(&map, "stable");
            assert!(stable.contains("hay_bales") && stable.contains("water_trough"), "{label}: в конюшне {stable:?}");
            let yard: HashSet<String> = ["inn-yard", "garden", "yard", "path"].iter().flat_map(|zone| asset_list_in(&map, zone)).collect();
            for asset in ["well", "woodpile", "cart", "hitching_post", "water_trough", "chicken_coop", "garden_bed", "lamp_post", "sign_board"] {
                assert!(yard.contains(asset), "{label}: во дворе нет {asset}: {yard:?}");
            }
            // Голого газона — не больше трети участка.
            let total = (width * height) as usize;
            let lawn = tm::cells(&map).filter(|cell| cell.passable && cell.zone == "yard").count();
            assert!(lawn * 3 <= total, "{label}: газона {lawn} из {total}");
        }
    }
}

#[test]
fn inn_needs_a_scene_design_and_room_for_the_l() {
    let tavern = |design: Value, width: i64, height: i64| build(json!({ "seed": "inn-opt-out", "width": width, "height": height, "design": design })).map;
    let requested = tavern(json!({ "building_use": "tavern", "topology": "organic", "shape": "L" }), 26, 26);
    assert!(requested.zones.iter().any(|zone| zone.id == "dormitory"));
    // Явная форма, несовместимая с крылом, и ограничения участка сохраняют прежний трактир.
    for (design, width, height) in [
        (json!({ "building_use": "tavern", "topology": "organic", "shape": "rect" }), 30, 28),
        (json!({ "building_use": "tavern" }), 26, 26),
        (json!({ "building_use": "tavern", "topology": "courtyard" }), 30, 28),
        (json!({ "building_use": "tavern", "topology": "organic" }), 22, 20),
        (json!({ "building_use": "tavern", "topology": "organic" }), 25, 30),
        (json!({ "building_use": "tavern", "topology": "organic" }), 30, 25),
        (json!({ "building_use": "tavern", "topology": "river" }), 30, 28),
        (json!({ "building_use": "tavern", "topology": "organic", "shape": "round" }), 30, 28),
        (json!({ "building_use": "tavern", "topology": "organic", "shape": "cross" }), 30, 28),
        (json!({ "building_use": "tavern", "topology": "organic", "scheme": "wing" }), 30, 28),
    ] {
        let map = tavern(design.clone(), width, height);
        assert_ne!(map.generator.version.as_str(), "12", "{design} {width}×{height}");
        assert!(!map.zones.iter().any(|zone| zone.id == "dormitory"), "{design}");
    }
}

// --- заготовки комнат (2026-12-07) ------------------------------------------------------

/// Комнаты здания и те из них, что обставлены заготовкой: её предметы помечены
/// `prefab-<зона>-`.
fn prefab_rooms(map: &TacticalMap) -> (Vec<String>, Vec<String>) {
    let rooms: Vec<String> = map
        .zones
        .iter()
        .filter(|zone| zone.kind == "interior" && zone.id != "walls" && zone.id != "corridor")
        .map(|zone| zone.id.clone())
        .filter(|zone| tm::cells(map).any(|cell| cell.zone == zone.as_str() && cell.passable))
        .collect();
    // Опорная клетка в самой зоне: у «bedroom» и «bedroom-2» общий префикс.
    let prefabbed = rooms
        .iter()
        .filter(|zone| map.props.iter().any(|prop| prop.id.starts_with(&format!("prefab-{zone}-")) && tm::cell_at(map, prop.x.floor() as i64, prop.y.floor() as i64).is_some_and(|cell| cell.zone == zone.as_str())))
        .cloned()
        .collect();
    (rooms, prefabbed)
}

#[test]
fn room_prefabs_furnish_most_rooms_and_keep_the_map_playable() {
    // (назначение, топология, участок, наименьшая доля комнат с заготовкой)
    let cases: [(&str, Option<&str>, (i64, i64), f64); 6] = [
        ("manor", Some("organic"), (26, 26), 0.6),
        ("manor", Some("organic"), (36, 30), 0.6),
        ("tavern", None, (26, 26), 0.5),
        ("tavern", None, (22, 20), 0.5),
        ("dwelling", None, (26, 26), 0.8),
        ("dwelling", None, (22, 20), 0.8),
    ];
    for (use_, topology, (width, height), floor) in cases {
        let (mut total, mut furnished) = (0_usize, 0_usize);
        for seed in ["prefab-a", "prefab-b", "prefab-c", "prefab-d", "prefab-e"] {
            let mut design = json!({ "building_use": use_ });
            if let Some(topology) = topology {
                design["topology"] = json!(topology);
            }
            let built = build(json!({ "seed": seed, "width": width, "height": height, "design": design }));
            let label = format!("{use_}/{width}×{height}/{seed}");
            assert_eq!(built.fallback, "none", "{label}: сборка ушла на запасную ступень");
            let audit = audit_tactical_map(&built.map);
            assert!(audit.problems.is_empty(), "{label}: {:?}", audit.problems);
            assert!(reachability_issues(&built.map).is_empty(), "{label}: {:?}", reachability_issues(&built.map));
            let (rooms, prefabbed) = prefab_rooms(&built.map);
            for zone in &prefabbed {
                // Заготовка — ядро комнаты, прежняя расстановка её дополняет: чужие
                // предметы не стоят на клетках заготовки и не загораживают подход к её
                // мебели у стены (клетка перед лицом шкафа, кровати, очага).
                let in_zone = |prop: &&tm::TacticalProp| tm::cell_at(&built.map, prop.x.floor() as i64, prop.y.floor() as i64).is_some_and(|cell| cell.zone == zone.as_str());
                let core: Vec<&tm::TacticalProp> = built.map.props.iter().filter(|prop| prop.id.starts_with(&format!("prefab-{zone}-"))).filter(in_zone).collect();
                let taken: HashSet<(i64, i64)> = core.iter().flat_map(|prop| prop.footprint.iter().map(|cell| (cell.x, cell.y))).collect();
                let mut approaches: HashSet<(i64, i64)> = HashSet::new();
                for prop in core.iter().filter(|prop| prop.footprint.len() > 0 && prop.mount.is_none()) {
                    let Some(asset) = asset_by_id(&prop.asset_id) else { continue };
                    if !matches!(asset.anchor.as_str(), "wall" | "corner") {
                        continue;
                    }
                    let (dx, dy) = match (prop.rotation as i64).rem_euclid(360) {
                        90 => (-1, 0),
                        180 => (0, -1),
                        270 => (1, 0),
                        _ => (0, 1),
                    };
                    let own: HashSet<(i64, i64)> = prop.footprint.iter().map(|cell| (cell.x, cell.y)).collect();
                    approaches.extend(own.iter().map(|(x, y)| (x + dx, y + dy)).filter(|cell| !own.contains(cell)));
                }
                for prop in built.map.props.iter().filter(|prop| !prop.id.starts_with("prefab-")).filter(in_zone) {
                    for cell in prop.footprint.iter().map(|cell| (cell.x, cell.y)) {
                        assert!(!taken.contains(&cell), "{label}: {} {} на клетке заготовки {cell:?}", prop.id, prop.asset_id);
                        assert!(!(prop.blocks_move && approaches.contains(&cell)), "{label}: {} {} загородил подход к мебели заготовки {cell:?}", prop.id, prop.asset_id);
                    }
                }
            }
            total += rooms.len();
            furnished += prefabbed.len();
        }
        let share = furnished as f64 / total as f64;
        eprintln!("заготовки: {use_} {width}×{height} — {furnished}/{total} ({:.0} %)", share * 100.0);
        assert!(share >= floor, "{use_} {width}×{height}: заготовки в {furnished} из {total} комнат");
    }
}

/// Плотность обстановки до заготовок (ветка сведения a503927b, сиды prefab-a…e,
/// участок 26×26): предметов всего и мебели со следом на 10 клеток пола — по
/// назначению здания и роли комнаты. Числа — docs/room-prefabs.md.
const DENSITY_BEFORE: [(&str, &str, f64, f64); 20] = [
    ("dwelling", "bedroom", 2.58, 2.25),
    ("dwelling", "hall", 2.24, 1.68),
    ("dwelling", "kitchen", 2.21, 2.21),
    ("dwelling", "store", 2.50, 2.50),
    ("manor", "armory", 3.30, 3.08),
    ("manor", "bedroom", 4.10, 2.93),
    ("manor", "dining", 4.38, 2.64),
    ("manor", "hall", 2.70, 2.01),
    ("manor", "kitchen", 3.46, 2.76),
    ("manor", "salon", 4.93, 3.55),
    ("manor", "servants", 4.09, 3.62),
    ("manor", "store", 3.68, 3.68),
    ("manor", "study", 4.20, 2.82),
    ("shop", "hall", 2.60, 2.05),
    ("shop", "store", 2.92, 2.92),
    ("shop", "workshop", 1.77, 1.77),
    ("tavern", "guest", 3.10, 2.50),
    ("tavern", "hall", 3.93, 2.88),
    ("tavern", "kitchen", 2.31, 2.24),
    ("tavern", "store", 2.91, 2.91),
];

/// Предметов всего и мебели со следом на 10 клеток пола по ролям комнат.
fn room_density(use_: &str, topology: Option<&str>) -> HashMap<String, (f64, f64)> {
    let mut sums: HashMap<String, (usize, usize, usize)> = HashMap::new();
    for seed in ["prefab-a", "prefab-b", "prefab-c", "prefab-d", "prefab-e"] {
        let mut design = json!({ "building_use": use_ });
        if let Some(topology) = topology {
            design["topology"] = json!(topology);
        }
        let map = build(json!({ "seed": seed, "width": 26, "height": 26, "design": design })).map;
        for zone in map.zones.iter().filter(|zone| zone.kind == "interior" && zone.id != "walls" && zone.id != "corridor") {
            let cells = tm::cells(&map).filter(|cell| cell.zone == zone.id.as_str() && cell.passable).count();
            let inside: Vec<&tm::TacticalProp> = map.props.iter().filter(|prop| tm::cell_at(&map, prop.x.floor() as i64, prop.y.floor() as i64).is_some_and(|cell| cell.zone == zone.id.as_str())).collect();
            let furniture = inside.iter().filter(|prop| asset_by_id(&prop.asset_id).is_some_and(|asset| asset.base_footprint.w > 0.0 && asset.base_footprint.h > 0.0)).count();
            let role = zone.id.trim_end_matches(|char: char| char.is_ascii_digit()).trim_end_matches('-').to_string();
            let entry = sums.entry(role).or_insert((0, 0, 0));
            entry.0 += cells;
            entry.1 += inside.len();
            entry.2 += furniture;
        }
    }
    sums.into_iter().filter(|(_, (cells, _, _))| *cells > 0).map(|(role, (cells, all, furniture))| (role, (all as f64 * 10.0 / cells as f64, furniture as f64 * 10.0 / cells as f64))).collect()
}

/// Заготовка — ядро, прежняя расстановка её дополняет: комната с заготовкой не
/// беднее прежней больше чем на 10 % ни по предметам, ни по мебели (ведущий,
/// 2026-12-07 — «после» на листе усадьбы вышло реже «до»).
#[test]
fn prefab_rooms_are_not_sparser_than_the_previous_furnishing() {
    let mut densities: HashMap<&str, HashMap<String, (f64, f64)>> = HashMap::new();
    for (use_, topology) in [("manor", Some("organic")), ("dwelling", None), ("shop", None), ("tavern", None)] {
        densities.insert(use_, room_density(use_, topology));
    }
    for (use_, role, all_before, furniture_before) in DENSITY_BEFORE {
        let (all, furniture) = densities[use_].get(role).copied().unwrap_or_else(|| panic!("{use_}: нет комнат {role}"));
        eprintln!("плотность: {use_} {role} — предметов {all_before:.2} → {all:.2}, мебели {furniture_before:.2} → {furniture:.2}");
        assert!(all >= all_before * 0.9, "{use_} {role}: предметов на 10 клеток {all:.2} против прежних {all_before:.2}");
        assert!(furniture >= furniture_before * 0.9, "{use_} {role}: мебели на 10 клеток {furniture:.2} против прежних {furniture_before:.2}");
    }
}
