//! Общий хвост сборки карты сцены (`adventure_director::place_pipeline`):
//! состояние места по словам сцены доходит до карты любого пути сборки,
//! стадия принимается только чистой, а сцена без слов состояния не меняется.

use serde_json::{json, Value};
use sk_director::adventure_director::generate_scene_geometry_with;
use sk_map_core::map_quality::audit_tactical_map;
use sk_props::place_states::{place_states_on_map, PlaceState};
use sk_tactical::tactical_map::{legacy_cells_from_tactical_map, validate_tactical_map};

fn input(location: &str, theme: &str, description: &str, seed: &str) -> Value {
    json!({ "location": location, "theme": theme, "description": description, "seed": seed, "useLibrary": false })
}

/// «Сгоревшая таверна» тематического пути сгорела: стадия принята, на
/// карте копоть, клетки пересобраны из итоговой карты, аудит чист.
#[test]
fn burned_tavern_burns_on_the_themed_path() {
    for seed in ["s1", "s2", "s3"] {
        let geometry = generate_scene_geometry_with(&input("Сгоревшая таверна «Медный котёл»", "таверна", "В общем зале у очага стойка и длинные столы.", seed), None).expect("карта");
        assert_eq!(geometry.stages.len(), 1, "{seed}: {:?}", geometry.stages);
        let stage = &geometry.stages[0];
        assert!(stage.accepted, "{seed}: {:?}", stage.reason);
        assert_eq!(stage.changes["states"], json!(["burned"]));
        assert_eq!(place_states_on_map(&geometry.map), vec![PlaceState::Burned], "{seed}");
        assert_eq!(geometry.cells, legacy_cells_from_tactical_map(&geometry.map), "{seed}: клетки — из итоговой карты");
        assert!(validate_tactical_map(&geometry.map).ok);
        assert!(audit_tactical_map(&geometry.map).problems.is_empty(), "{seed}: {:?}", audit_tactical_map(&geometry.map).problems);
        assert!(geometry.to_json().expect("JSON").get("stages").is_some());
    }
}

/// Та же сцена без слов состояния: отчёта стадий нет, ключа `stages` в
/// JSON нет, карта та же, что без хвоста (детерминированно по сиду).
#[test]
fn plain_tavern_is_untouched() {
    let plain = input("Таверна «Медный котёл»", "таверна", "В общем зале у очага стойка и длинные столы.", "s1");
    let first = generate_scene_geometry_with(&plain, None).expect("карта");
    let second = generate_scene_geometry_with(&plain, None).expect("карта");
    assert!(first.stages.is_empty());
    assert!(first.to_json().expect("JSON").get("stages").is_none());
    assert_eq!(first, second);
    assert!(place_states_on_map(&first.map).is_empty());
}

/// Тот же сид и те же слова дают ту же сгоревшую карту.
#[test]
fn stage_is_deterministic() {
    let burned = input("Сгоревшая таверна", "таверна", "", "s2");
    assert_eq!(generate_scene_geometry_with(&burned, None).expect("карта"), generate_scene_geometry_with(&burned, None).expect("карта"));
}

/// Место без узнаваемой темы (запасная тема каталога) тоже проходит хвост.
/// Прежний процедурный путь (`dynamic_scene_geometry`) зовётся из той же
/// точки, но живой каталог тем сейчас до него не доводит: все темы живые.
#[test]
fn unknown_place_goes_through_the_tail() {
    let geometry = generate_scene_geometry_with(&input("Заброшенное место", "нечто неведомое", "Здесь давно никто не живёт.", "s1"), None).expect("карта");
    assert_eq!(geometry.stages.len(), 1, "{:?}", geometry.stages);
    assert_eq!(geometry.stages[0].changes["states"], json!(["abandoned"]));
    if geometry.stages[0].accepted {
        assert_eq!(geometry.cells, legacy_cells_from_tactical_map(&geometry.map));
    }
}

/// Авторская тема и место сценария вида не меняют, даже если слова сцены
/// называют пожар.
#[test]
fn authored_and_scenario_places_keep_their_look() {
    let authored = json!({ "location": "Сгоревшая гавань", "theme": "гавань", "map": { "theme_id": "authored-harbor" }, "description": "Причал выгорел.", "seed": "s1", "useLibrary": false });
    assert!(generate_scene_geometry_with(&authored, None).expect("карта").stages.is_empty());
    let scenario = json!({ "location": "Сгоревший Штормберг", "theme": "город", "locationId": "astohan-stormberg", "description": "Гавань после пожара.", "seed": "s1", "useLibrary": false });
    assert!(generate_scene_geometry_with(&scenario, None).expect("карта").stages.is_empty());
}
