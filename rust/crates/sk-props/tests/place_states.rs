//! Состояния места (`sk_props::place_states`): пожар, затопление, запустение
//! и захват поверх готовой карты.
//!
//! Карта теста собрана руками: двор, дом из зала и кухни, кладовая за запертой
//! дверью, колодец во дворе, улика в зале. На ней видно всё, что оператор
//! обязан беречь: пути отряда, подходы к дверям, запертую дверь и улику.

use std::collections::HashSet;

use serde_json::{json, Value};
use sk_props::place_states::{place_states_of_scene, apply_place_state, apply_place_states, party_reach, place_state_intensity_named_by, place_states_named_by, place_states_on_map, PlaceState, PlaceStateOptions, FIREPROOF, FLAMMABLE, HEARTHS, LIGHTS, LIGHT_FURNITURE, PERISHABLE, STAGED, WATER_SOURCES};
use sk_scene_base::asset_registry::asset_by_id;
use sk_tactical::tactical_map::{self as t, CellPatch, EdgeKind, EdgePatch, PropMount, TacticalMap, TacticalMapOptions};

const WALL: EdgePatch<'static> = EdgePatch { kind: Some("wall"), blocks_move: Some(true), blocks_sight: Some(true), cover: Some("three_quarters"), door_id: None };
const WINDOW: EdgePatch<'static> = EdgePatch { kind: Some("window"), blocks_move: Some(true), blocks_sight: Some(false), cover: Some("half"), door_id: None };

fn zone_of(x: i64, y: i64) -> &'static str {
    if (4..=8).contains(&x) && (3..=9).contains(&y) {
        "hall"
    } else if (9..=12).contains(&x) && (3..=9).contains(&y) {
        "kitchen"
    } else if (13..=15).contains(&x) && (4..=6).contains(&y) {
        "vault"
    } else {
        "yard"
    }
}

fn prop(map: &mut TacticalMap, id: &str, asset_id: &str, x: i64, y: i64, extra: Value) {
    let asset = asset_by_id(asset_id).unwrap_or_else(|| panic!("нет ассета {asset_id}"));
    let (w, h) = (asset.base_footprint.w as i64, asset.base_footprint.h as i64);
    let footprint: Vec<Value> = (0..h).flat_map(|dy| (0..w).map(move |dx| json!({ "x": x + dx, "y": y + dy }))).collect();
    let mut record = json!({
        "id": id, "assetId": asset_id,
        "x": x as f64 + w.max(1) as f64 / 2.0, "y": y as f64 + h.max(1) as f64 / 2.0,
        "rotation": 0, "scale": 1, "footprint": footprint, "zOrder": 0,
        "blocksMove": asset.blocks_move, "blocksSight": asset.blocks_sight, "cover": asset.cover,
        "destructible": asset.destructible, "hp": asset.hp, "interactive": asset.interactive,
    });
    for (key, value) in extra.as_object().cloned().unwrap_or_default() {
        record[key] = value;
    }
    t::add_prop(map, &record).expect("предмет");
}

/// Двор 18×14 с домом: зал (дерево), кухня (камень), кладовая за запертой дверью.
fn house(seed: &str) -> TacticalMap {
    let fill = CellPatch { passable: Some(true), revealed: Some(true), material: Some("grass"), ..CellPatch::default() };
    let mut map = t::create_tactical_map(&TacticalMapOptions { width: 18, height: 14, location_id: "house", seed, theme: "manor", fill: Some(fill), ..TacticalMapOptions::default() }).expect("карта");
    t::add_zone(&mut map, &json!({ "id": "yard", "kind": "exterior", "material": "grass", "label": "Двор" })).unwrap();
    t::add_zone(&mut map, &json!({ "id": "hall", "kind": "interior", "material": "wood", "label": "Зал" })).unwrap();
    t::add_zone(&mut map, &json!({ "id": "kitchen", "kind": "interior", "material": "stone", "label": "Кухня" })).unwrap();
    t::add_zone(&mut map, &json!({ "id": "vault", "kind": "interior", "material": "stone", "label": "Кладовая" })).unwrap();
    for y in 0..14 {
        for x in 0..18 {
            let zone = zone_of(x, y);
            let material = match zone {
                "yard" => "grass",
                "hall" => "wood",
                _ => "stone",
            };
            t::set_cell(&mut map, x, y, &CellPatch { material: Some(material), zone: Some(zone), ..CellPatch::default() }).unwrap();
        }
    }
    // Стена — между клетками разных зон.
    for y in 0..14 {
        for x in 0..18 {
            for (nx, ny) in [(x + 1, y), (x, y + 1)] {
                if nx < 18 && ny < 14 && zone_of(x, y) != zone_of(nx, ny) {
                    t::set_edge(&mut map, x, y, nx, ny, &WALL).unwrap();
                }
            }
        }
    }
    t::set_edge(&mut map, 3, 5, 4, 5, &WINDOW).unwrap();
    t::set_door(&mut map, &json!({ "id": "d-front", "x": 6, "y": 9, "dir": "s", "state": "closed" })).unwrap();
    t::set_door(&mut map, &json!({ "id": "d-inner", "x": 8, "y": 6, "dir": "e", "state": "closed" })).unwrap();
    t::set_door(&mut map, &json!({ "id": "d-vault", "x": 12, "y": 5, "dir": "e", "state": "locked", "lockDc": 15 })).unwrap();
    t::add_spawn_point(&mut map, &json!({ "id": "party-1", "x": 6, "y": 12, "role": "party" })).unwrap();

    prop(&mut map, "fireplace", "fireplace", 5, 3, json!({}));
    prop(&mut map, "table", "table_round", 5, 5, json!({}));
    prop(&mut map, "chair-1", "chair", 4, 5, json!({}));
    prop(&mut map, "chair-2", "chair", 7, 6, json!({}));
    prop(&mut map, "mug", "mug", 5, 5, json!({ "mount": { "kind": "surface", "propId": "table" }, "zOrder": 1 }));
    prop(&mut map, "bread", "bread_loaf", 6, 6, json!({ "mount": { "kind": "surface", "propId": "table" }, "zOrder": 1 }));
    prop(&mut map, "rug", "rug", 6, 8, json!({}));
    prop(&mut map, "clue", "chest", 4, 9, json!({ "interaction": { "pointOfInterest": true } }));
    prop(&mut map, "torch", "torch_wall", 10, 3, json!({ "mount": { "kind": "wall", "side": "n" } }));
    prop(&mut map, "barrel", "barrel", 11, 9, json!({}));
    prop(&mut map, "crate", "crate", 12, 9, json!({}));
    prop(&mut map, "cupboard", "cupboard", 12, 3, json!({}));
    prop(&mut map, "well", "well", 14, 10, json!({}));
    prop(&mut map, "tree", "tree_oak", 1, 2, json!({}));
    map
}

fn options(seed: &str, intensity: f64) -> PlaceStateOptions<'_> {
    PlaceStateOptions { seed, intensity, origin: None }
}

fn by_id<'m>(map: &'m TacticalMap, id: &str) -> Option<&'m t::TacticalProp> {
    map.props.iter().find(|prop| prop.id == id)
}

fn staged<'m>(map: &'m TacticalMap, asset: &str) -> Vec<&'m t::TacticalProp> {
    map.props.iter().filter(|prop| prop.id.starts_with("state-") && prop.asset_id == asset).collect()
}

/// Подходы к дверям: клетки двери и по одной за каждой.
fn door_approaches(map: &TacticalMap) -> HashSet<(i64, i64)> {
    let mut cells = HashSet::new();
    for door in &map.doors {
        let next = t::edge_neighbor(door.x, door.y, door.dir);
        let step = (next.0 - door.x, next.1 - door.y);
        cells.extend([(door.x, door.y), next, (door.x - step.0, door.y - step.1), (next.0 + step.0, next.1 + step.1)]);
    }
    cells
}

#[test]
fn lists_name_real_assets() {
    for (name, list) in [("STAGED", &STAGED[..]), ("FLAMMABLE", &FLAMMABLE[..]), ("FIREPROOF", &FIREPROOF[..]), ("LIGHTS", &LIGHTS[..]), ("HEARTHS", &HEARTHS[..]), ("LIGHT_FURNITURE", &LIGHT_FURNITURE[..]), ("PERISHABLE", &PERISHABLE[..]), ("WATER_SOURCES", &WATER_SOURCES[..])] {
        for asset in list {
            assert!(asset_by_id(asset).is_some(), "{name}: в реестре нет предмета {asset}");
        }
    }
}

#[test]
fn every_state_keeps_the_party_paths_and_what_the_plot_holds() {
    for state in PlaceState::ALL {
        for seed in 1..=16 {
            for intensity in [0.2, 0.6, 1.0] {
                let seed = format!("s{seed}");
                let mut map = house(&seed);
                let before = party_reach(&map);
                let clue = by_id(&map, "clue").cloned();
                let report = apply_place_state(&mut map, state, &options(&seed, intensity));
                let context = format!("{} {seed} сила {intensity}", state.id());

                let after = party_reach(&map);
                let taken: HashSet<(i64, i64)> = map.props.iter().filter(|prop| prop.id.starts_with("state-") && prop.blocks_move).flat_map(|prop| prop.footprint.iter().map(|cell| (cell.x, cell.y))).collect();
                for cell in &before {
                    assert!(after.contains(cell) || taken.contains(cell), "{context}: клетка {cell:?} отрезана от входа");
                }
                assert_eq!(map.door("d-vault").map(|door| door.state.as_str()), Some("locked"), "{context}: запертая дверь тронута");
                assert_eq!(by_id(&map, "clue").cloned(), clue, "{context}: улика тронута");
                for y in 4..=6 {
                    let edge = t::edge_between(&map, 12, y, 13, y).unwrap();
                    assert!(edge.is_some(), "{context}: пробита стена кладовой за запертой дверью");
                }
                let approaches = door_approaches(&map);
                for added in map.props.iter().filter(|prop| prop.id.starts_with("state-")) {
                    assert!(asset_by_id(&added.asset_id).is_some(), "{context}: неизвестный предмет {}", added.asset_id);
                    for cell in &added.footprint {
                        assert!(!approaches.contains(&(cell.x, cell.y)), "{context}: {} стоит в проходе двери", added.id);
                        assert!(t::cell_passable(&map, cell.x, cell.y), "{context}: {} вне пола", added.id);
                    }
                }
                let ids: HashSet<&str> = map.props.iter().map(|prop| prop.id.as_str()).collect();
                assert_eq!(ids.len(), map.props.len(), "{context}: повтор идентификатора предмета");
                for held in map.props.iter().filter_map(|prop| match &prop.mount {
                    Some(PropMount::Surface { prop_id }) => Some(prop_id),
                    _ => None,
                }) {
                    assert!(ids.contains(held.as_str()), "{context}: утварь осталась без опоры {held}");
                }
                let check = t::validate_tactical_map(&map);
                assert!(check.ok, "{context}: карта не прошла проверку: {:?}", check.errors);
                let stored = t::serialize_tactical_map(&map).expect("запись карты");
                let restored = t::deserialize_tactical_map(&stored).expect("чтение карты");
                assert_eq!(t::tactical_map_hash(&restored).unwrap(), t::tactical_map_hash(&map).unwrap(), "{context}: карта не переживает запись");
                assert_eq!(report.state, state.id());
            }
        }
    }
}

#[test]
fn same_seed_gives_the_same_place() {
    for state in PlaceState::ALL {
        let (mut first, mut second, mut other) = (house("a"), house("a"), house("a"));
        let one = apply_place_state(&mut first, state, &options("x", 0.7));
        let two = apply_place_state(&mut second, state, &options("x", 0.7));
        apply_place_state(&mut other, state, &options("y", 0.7));
        assert_eq!(one, two, "{}", state.id());
        assert_eq!(t::tactical_map_hash(&first).unwrap(), t::tactical_map_hash(&second).unwrap(), "{}", state.id());
        assert_ne!(t::tactical_map_hash(&first).unwrap(), t::tactical_map_hash(&other).unwrap(), "{}: другой сид дал ту же карту", state.id());
    }
}

#[test]
fn fire_starts_at_the_hearth_and_eats_the_hall() {
    let mut map = house("fire");
    let report = apply_place_state(&mut map, PlaceState::Burned, &options("fire", 0.8));
    let origin = report.origin.expect("очаг");
    assert_eq!(zone_of(origin.0, origin.1), "hall", "огонь начинается у камина в зале");
    assert!(report.cells >= 20, "выгорело {} клеток", report.cells);
    assert_eq!(by_id(&map, "table").map(|prop| prop.state.as_str()), Some("burned"));
    assert_eq!(by_id(&map, "fireplace").map(|prop| prop.state.as_str()), Some("burned"), "камин в сгоревшем доме не горит");
    assert!(by_id(&map, "mug").is_none() && by_id(&map, "bread").is_none(), "утварь со сгоревшего стола пропала");
    assert_eq!(by_id(&map, "well").map(|prop| prop.state.as_str()), Some(""), "колодец не горит");
    assert!(map.doors.iter().any(|door| door.state == "broken"), "хотя бы одна дверь прогорела");
    assert!(staged(&map, "scorch_mark").len() >= 8, "копоть на полу");
    assert!(report.props_changed >= 3 && report.props_removed >= 2);
}

#[test]
fn water_comes_from_the_well_and_respects_walls() {
    let mut map = house("water");
    let report = apply_place_state(&mut map, PlaceState::Flooded, &options("water", 0.6));
    let origin = report.origin.expect("источник");
    assert!((origin.0 - 14).abs() <= 2 && (origin.1 - 10).abs() <= 2, "вода идёт от колодца, а не от {origin:?}");
    let wet: Vec<(i64, i64)> = t::cells(&map).filter(|cell| cell.surface == "water").map(|cell| (cell.x, cell.y)).collect();
    assert_eq!(wet.len(), report.cells);
    assert!(wet.len() >= 20);
    // Кладовая заперта и без окон: вода в неё не попадает.
    assert!(wet.iter().all(|cell| zone_of(cell.0, cell.1) != "vault"));
    // Вход отряда сух.
    assert!(wet.iter().all(|cell| (cell.0 - 6).abs() > 1 || (cell.1 - 12).abs() > 1));
    // Глубина — только в окружении воды.
    for cell in t::cells(&map).filter(|cell| cell.surface == "water" && cell.move_cost == 2) {
        for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
            assert!(wet.contains(&(cell.x + dx, cell.y + dy)), "глубокая клетка {},{} у берега", cell.x, cell.y);
        }
    }
}

#[test]
fn abandoned_house_is_dark_and_dusty() {
    let mut map = house("dust");
    let report = apply_place_state(&mut map, PlaceState::Abandoned, &options("dust", 0.8));
    assert_eq!(by_id(&map, "fireplace").map(|prop| prop.state.as_str()), Some("burned"));
    assert_eq!(by_id(&map, "torch").map(|prop| prop.state.as_str()), Some("burned"));
    let webs = staged(&map, "cobweb");
    assert!(webs.len() >= 3, "паутины {}", webs.len());
    for web in webs {
        assert!(matches!(web.mount, Some(PropMount::Wall { .. })), "паутина висит на стене");
        assert_ne!(zone_of(web.x.floor() as i64, web.y.floor() as i64), "yard", "паутина — в доме");
    }
    assert!(report.props_added >= 6, "сор и зелень: {}", report.props_added);
    // Брошенный дом не пробивает стен и ничего не запирает.
    assert_eq!(report.walls_breached, 0);
    assert!(map.doors.iter().filter(|door| door.id != "d-vault").all(|door| door.state != "locked"));
}

#[test]
fn squatters_camp_in_the_biggest_room() {
    let mut map = house("camp");
    let report = apply_place_state(&mut map, PlaceState::Occupied, &options("camp", 0.8));
    let center = report.origin.expect("лагерь");
    assert_eq!(zone_of(center.0, center.1), "hall", "лагерь — в самой просторной комнате");
    assert_eq!(staged(&map, "guard_brazier").len(), 1, "огонь лагеря");
    assert!(staged(&map, "bedroll_cluster").len() >= 3, "спальники");
    assert!(staged(&map, "crate_stack").len() + staged(&map, "ammo_crates").len() + staged(&map, "strongbox").len() >= 1, "добыча у стены");
    let guards: Vec<_> = map.spawn_points.iter().filter(|point| point.role == "enemy").collect();
    assert!(guards.len() >= 2, "посты хозяев лагеря");
    for guard in guards {
        assert_eq!(zone_of(guard.x, guard.y), "hall");
        assert!(t::cell_passable(&map, guard.x, guard.y));
        assert!(!map.props.iter().any(|prop| prop.blocks_move && prop.footprint.iter().any(|cell| (cell.x, cell.y) == (guard.x, guard.y))), "пост стоит на мебели");
    }
    // Повтор не плодит одноимённых предметов.
    apply_place_state(&mut map, PlaceState::Occupied, &options("camp-2", 0.8));
    let ids: HashSet<&str> = map.props.iter().map(|prop| prop.id.as_str()).collect();
    assert_eq!(ids.len(), map.props.len());
}

#[test]
fn states_stack_in_order() {
    let mut map = house("stack");
    let reports = apply_place_states(&mut map, &[PlaceState::Burned, PlaceState::Abandoned, PlaceState::Occupied], &options("stack", 0.6));
    assert_eq!(reports.iter().map(|report| report.state).collect::<Vec<_>>(), ["burned", "abandoned", "occupied"]);
    assert!(t::validate_tactical_map(&map).ok);
    assert!(map.edges().any(|edge| edge.kind == EdgeKind::Door));
}

#[test]
fn scene_text_names_the_state() {
    assert_eq!(place_states_named_by("Сгоревшая таверна у тракта, где засели разбойники"), [PlaceState::Burned, PlaceState::Occupied]);
    assert_eq!(place_states_named_by("Заброшенная мельница: подвал затоплен по колено"), [PlaceState::Flooded, PlaceState::Abandoned]);
    assert!(place_states_named_by("Тёплая таверна, полная народу").is_empty());
    for state in PlaceState::ALL {
        assert_eq!(PlaceState::parse(state.id()), Some(state));
        assert!(!state.label().is_empty());
    }
}

/// Сила состояния по словам сцены: «дотла» сильнее, «местами» и
/// «подтоплен» слабее, иначе — обычная.
#[test]
fn intensity_follows_the_words() {
    assert_eq!(place_state_intensity_named_by("Таверна выгорела дотла"), 0.9);
    assert_eq!(place_state_intensity_named_by("Склеп полностью затоплен"), 0.9);
    assert_eq!(place_state_intensity_named_by("Подтопленный склеп"), 0.35);
    assert_eq!(place_state_intensity_named_by("Местами обугленный зал"), 0.35);
    assert_eq!(place_state_intensity_named_by("Сгоревшая таверна"), 0.6);
    assert_eq!(place_state_intensity_named_by("Местами выгорела дотла"), 0.9, "сильное слово важнее");
}

/// Карта сама говорит, что с местом случилось: по предметам и постам
/// оператора; на нетронутой карте состояний нет. Факт для Рассказчика —
/// короткая строка.
#[test]
fn map_tells_its_state() {
    assert!(place_states_on_map(&house("clean")).is_empty());
    for state in PlaceState::ALL {
        let mut map = house("mark");
        apply_place_state(&mut map, state, &options("mark", 0.7));
        let found = place_states_on_map(&map);
        if state == PlaceState::Flooded {
            // Вода у колодца во дворе даёт камыш и кувшинки, но может и не дать.
            assert!(found.is_empty() || found == vec![PlaceState::Flooded], "{found:?}");
        } else {
            assert_eq!(found, vec![state]);
        }
        assert!(state.fact().chars().count() <= 60, "{}", state.fact());
    }
}

/// Штампы операторов не складывают одинаковые предметы в кучки по три
/// вплотную (аудит карты `REPEATED_CLUSTER`).
#[test]
fn stamps_do_not_pile_up() {
    for state in PlaceState::ALL {
        for seed in ["a", "b", "c", "d"] {
            let mut map = house(seed);
            apply_place_state(&mut map, state, &options(seed, 1.0));
            let problems = sk_map_core::map_quality::richness_report(&map).problems;
            assert!(problems.iter().all(|problem| problem.code != "REPEATED_CLUSTER"), "{} {seed}: {problems:?}", state.id());
        }
    }
}

#[test]
fn part_of_a_place_does_not_name_the_whole_place() {
    use PlaceState::{Abandoned, Burned, Flooded, Occupied};
    // Имя места называет состояние всегда.
    assert_eq!(place_states_of_scene("Заброшенный маяк", ""), vec![Abandoned]);
    assert_eq!(place_states_of_scene("Затопленная часовня руины", "Тихо капает вода."), vec![Flooded]);
    // Часть места — не всё место.
    assert!(place_states_of_scene("Пещера контрабандистов пещера", "В заброшенном штреке стоит вагонетка, дальше растут грибы.").is_empty());
    assert!(place_states_of_scene("Деревня у реки", "У сгоревшего амбара играют дети.").is_empty());
    // То же определение при слове из имени места — всё место.
    assert_eq!(place_states_of_scene("Таверна у тракта", "В сгоревшей таверне пахнет гарью."), vec![Burned]);
    // Сказуемое о месте считается, отрицание — нет.
    assert_eq!(place_states_of_scene("Таверна у тракта", "Таверна сгорела неделю назад."), vec![Burned]);
    assert!(place_states_of_scene("Усадьба", "Дом не заброшен: в окнах свет.").is_empty());
    assert_eq!(place_states_of_scene("Старая шахта", "В шахте засели разбойники, после пожара тут пусто."), vec![Burned, Occupied]);
}
