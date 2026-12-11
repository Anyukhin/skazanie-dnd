//! Сюжетное описание должно менять открытую карту только для объекта,
//! который находится в сцене сейчас.

use serde_json::json;
use sk_map_core::map_quality::audit_tactical_map;
use sk_tactical::tactical_map::{self as tm, TacticalMap};
use sk_themes::scene_themes::build_themed_scene;

fn scene(description: &str) -> TacticalMap {
    build_themed_scene(&json!({
        "themeId": "road",
        "location": "Открытая равнина",
        "theme": "дорога",
        "description": description,
        "design": { "climate": "arid" },
        "seed": "story-cues-a",
        "width": 36,
        "height": 30,
    }))
    .expect("сцена")
    .map
}

fn labels(map: &TacticalMap) -> Vec<&str> {
    map.zones.iter().map(|zone| zone.label.as_str()).collect()
}

fn count(map: &TacticalMap, asset_id: &str) -> usize {
    map.props.iter().filter(|prop| prop.asset_id == asset_id).count()
}

#[test]
fn local_bridge_description_builds_a_chasm_but_absent_and_distant_do_not() {
    let bridge = scene("Перед героями мост через ущелье.");
    assert!(labels(&bridge).contains(&"Мост"), "нет зоны моста: {:?}", labels(&bridge));
    let gaps = (2..bridge.height - 2)
        .flat_map(|y| (2..bridge.width - 2).map(move |x| (x, y)))
        .filter(|(x, y)| tm::cell_at(&bridge, *x, *y).is_none())
        .count();
    assert!(gaps > 20, "описание не создало пропасть: {gaps}");

    let neutral = scene("");
    assert!(!labels(&neutral).contains(&"Мост"));
    let absent = scene("Здесь нет моста, только следы прежней переправы.");
    assert!(!labels(&absent).contains(&"Мост"));
    let interior_gaps = |map: &TacticalMap| {
        (2..map.height - 2)
            .flat_map(|y| (2..map.width - 2).map(move |x| (x, y)))
            .filter(|(x, y)| tm::cell_at(map, *x, *y).is_none())
            .count()
    };
    assert_eq!(interior_gaps(&absent), interior_gaps(&neutral), "отрицание создало другую геометрию");

    let distant = scene("Далеко виден мост через ущелье.");
    assert!(!labels(&distant).contains(&"Мост"));
    let wordplay = scene("Герой бродит по мостовой, а в письме лежит обрывок карты.");
    assert!(!labels(&wordplay).contains(&"Мост"));
}

#[test]
fn local_oasis_description_adds_water_but_distant_oasis_does_not() {
    let oasis = scene("В низине стоит оазис с прудом, рядом караван.");
    assert!(labels(&oasis).contains(&"Пруд"), "нет пруда: {:?}", labels(&oasis));

    let neutral = scene("");
    assert!(!labels(&neutral).contains(&"Пруд"));
    let distant = scene("Далеко виден оазис, но здесь нет пруда.");
    assert!(!labels(&distant).contains(&"Пруд"));
    let source = scene("Источник слуха, источник света и источник звона находятся в башне.");
    assert!(!labels(&source).contains(&"Пруд"));
}

#[test]
fn local_camp_description_places_camp_props() {
    let camp = scene("Здесь разбит лагерь разбойников.");
    assert!(count(&camp, "scout_tent") > 0, "нет палатки лагеря");
    assert!(count(&camp, "bedroll_cluster") > 0, "нет лежанок лагеря");

    let neutral = scene("");
    assert_eq!(count(&neutral, "scout_tent"), 0);
    assert_eq!(count(&neutral, "bedroll_cluster"), 0);
    let past = scene("Здесь остались следы прежнего лагеря разбойников.");
    assert_eq!(count(&past, "scout_tent"), 0);
    assert_eq!(count(&past, "bedroll_cluster"), 0);
    let cloak = scene("На дороге лежит плащ разбойника.");
    assert_eq!(count(&cloak, "scout_tent"), 0);
    assert_eq!(count(&cloak, "bedroll_cluster"), 0);
}

#[test]
fn woodland_defaults_respect_a_dry_site_and_absent_camp() {
    let forest = |location: &str, description: &str, seed: &str| {
        build_themed_scene(&json!({
            "themeId": "forest", "location": location, "theme": "лес", "description": description,
            "seed": seed, "width": 26, "height": 26,
        })).expect("лесная карта").map
    };
    for seed in ["s1", "s2", "s3"] {
        for (location, description) in [
            ("Сухой овраг", "Здесь нет моста и лагеря, только сухие камни."),
            ("Лесная опушка", "Здесь нет ручья и лагеря."),
            ("Сухой лес", "Лагеря нет."),
        ] {
            let map = forest(location, description, seed);
            assert!(!tm::cells(&map).any(|cell| cell.surface == "water" || cell.zone == "crossing"), "{location}, {seed}: появилась вода");
            if location == "Сухой овраг" {
                assert!(count(&map, "rock_small") > 0, "{seed}: в овраге нет камней");
            }
            for asset in ["scout_tent", "bedroll_cluster"] {
                assert_eq!(count(&map, asset), 0, "{location}, {seed}: появился лагерь");
            }
        }
        let stream = forest("Лесная опушка", "Здесь протекает ручей. Моста нет.", seed);
        assert!(labels(&stream).contains(&"Ручей"));
        assert!(labels(&stream).contains(&"Брод"));
    }
}

#[test]
fn named_forest_has_its_spruce_birch_and_oak_groves() {
    for seed in ["s1", "s2", "s3", "s7", "s13"] {
        let map = build_themed_scene(&json!({
            "themeId": "forest", "location": "Поляна в Чернолесье", "theme": "лес",
            "description": "На поляне у старого дуба лежит поваленное дерево. Между елями тлеет костёр, на востоке стоят берёзы.",
            "seed": seed, "width": 26, "height": 26,
            "program": { "version": "scene-requirements/v3", "focus": "campfire", "items": [{ "id": "campfire", "count": 1 }] },
        })).expect("лесная карта").map;
        assert!(count(&map, "tree_spruce") >= 2, "{seed}: нет группы елей");
        assert!(count(&map, "tree_birch") >= 2, "{seed}: нет группы берёз");
        assert!(count(&map, "tree_oak") > 0, "{seed}: нет дуба");
        assert_eq!(count(&map, "campfire"), 1, "{seed}: у стоянки должен быть один костёр");
        let campfire = map.props.iter().find(|prop| prop.asset_id == "campfire").unwrap();
        assert_eq!(tm::cell_at(&map, campfire.x.floor() as i64, campfire.y.floor() as i64).map(|cell| cell.zone), Some("square"), "{seed}: костёр в стороне от поляны");
    }
}

#[test]
fn neighboring_spruce_groves_keep_a_gap_between_trunks() {
    for (seed, width, height) in [("r966", 52.0, 44), ("1246", 30.5, 18)] {
        let map = build_themed_scene(&json!({ "themeId": "forest", "seed": seed, "width": width, "height": height })).expect("лесная карта").map;
        let audit = audit_tactical_map(&map);
        assert!(audit.problems.is_empty(), "{seed}: {:?}", audit.problems);
    }
}
