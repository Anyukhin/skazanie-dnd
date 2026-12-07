//! Заготовки комнат: каталог проходит проверку, раскладки держат правила
//! при повороте, зеркале и растяжении, подбор детерминирован и уважает двери.

use std::collections::HashSet;

use serde_json::{json, Value};
use sk_props::room_prefabs::{
    check_room_prefab_catalog, fit_room_prefab, fit_room_prefab_from, parse_room_prefab_catalog, prefab_prop_values, room_prefabs, PrefabFit, RoomPrefab, RoomSlot, MAX_STRETCH_RATIO,
};
use sk_scene_base::asset_registry::asset_by_id;

const SOURCE: &str = include_str!("../../../../data/room-prefabs-v1.json");

fn slot<'a>(prefab: &'a RoomPrefab, width: i64, height: i64, doors: &'a [(i64, i64)]) -> RoomSlot<'a> {
    RoomSlot { role: &prefab.role, building_use: "", width, height, doors, windows: &[], outside: &[], exterior: [true; 4] }
}

/// Клетки, занятые мебелью подбора (плоские штампы и утварь не в счёт).
fn footprints(fit: &PrefabFit) -> Vec<(i64, i64)> {
    let mut cells = Vec::new();
    for prop in &fit.props {
        let asset = asset_by_id(&prop.asset).expect("предмет каталога");
        if prop.w == 0 || prop.h == 0 || asset.kind == "decal" {
            continue;
        }
        for dy in 0..prop.h {
            for dx in 0..prop.w {
                cells.push((prop.x + dx, prop.y + dy));
            }
        }
    }
    cells
}

/// Свойства раскладки в комнате `width`×`height`: всё в границах, следы не
/// пересекаются, утварь лежит на своей опоре, свободные клетки связны.
fn assert_sound(fit: &PrefabFit, width: i64, height: i64) {
    let cells = footprints(fit);
    let unique: HashSet<(i64, i64)> = cells.iter().copied().collect();
    assert_eq!(unique.len(), cells.len(), "{}: следы пересекаются", fit.prefab_id);
    for prop in &fit.props {
        assert!(prop.x >= 0 && prop.y >= 0 && prop.x + prop.w.max(1) <= width && prop.y + prop.h.max(1) <= height, "{}: «{}» вне комнаты", fit.prefab_id, prop.asset);
        if let Some(target) = prop.on {
            let support = &fit.props[target];
            let inside = prop.x >= support.x && prop.x < support.x + support.w && prop.y >= support.y && prop.y < support.y + support.h;
            assert!(inside, "{}: «{}» лежит мимо опоры «{}»", fit.prefab_id, prop.asset, support.asset);
        }
    }
    let blocked: HashSet<(i64, i64)> = fit
        .props
        .iter()
        .filter(|prop| asset_by_id(&prop.asset).is_some_and(|asset| asset.blocks_move))
        .flat_map(|prop| (0..prop.h).flat_map(move |dy| (0..prop.w).map(move |dx| (prop.x + dx, prop.y + dy))))
        .collect();
    let free: Vec<(i64, i64)> = (0..height).flat_map(|y| (0..width).map(move |x| (x, y))).filter(|cell| !blocked.contains(cell)).collect();
    let mut seen: HashSet<(i64, i64)> = HashSet::from([free[0]]);
    let mut queue = vec![free[0]];
    while let Some((x, y)) = queue.pop() {
        for next in [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)] {
            if next.0 >= 0 && next.1 >= 0 && next.0 < width && next.1 < height && !blocked.contains(&next) && seen.insert(next) {
                queue.push(next);
            }
        }
    }
    assert_eq!(seen.len(), free.len(), "{}: мебель отрезает часть комнаты {width}×{height}", fit.prefab_id);
}

#[test]
fn built_in_catalog_passes_the_startup_check() {
    check_room_prefab_catalog().expect("каталог заготовок");
    let catalog = parse_room_prefab_catalog(SOURCE).expect("разбор каталога");
    assert_eq!(catalog.prefabs.len(), room_prefabs().len());
    assert!(room_prefabs().len() >= 12, "заготовок: {}", room_prefabs().len());
    for prefab in room_prefabs() {
        for prop in &prefab.props {
            assert!(asset_by_id(&prop.asset).is_some(), "{}: {}", prefab.id, prop.asset);
        }
    }
}

#[test]
fn every_prefab_fits_its_own_size_in_all_turns() {
    for prefab in room_prefabs() {
        let own = std::slice::from_ref(prefab);
        for (width, height) in [(prefab.width, prefab.height), (prefab.height, prefab.width)] {
            // Сиды перебирают раскладки: повороты и зеркала одной заготовки.
            let mut variants = HashSet::new();
            for seed in 0..40 {
                let fit = fit_room_prefab_from(own, &slot(prefab, width, height, &[]), &format!("turns-{seed}")).unwrap_or_else(|| panic!("{} не встала в {width}×{height}", prefab.id));
                assert_sound(&fit, width, height);
                variants.insert(fit.variant);
            }
            assert!(variants.len() >= 2, "{}: раскладок в {width}×{height} — {}", prefab.id, variants.len());
        }
    }
}

#[test]
fn stretch_fills_a_larger_room_and_refuses_beyond_the_limit() {
    for prefab in room_prefabs() {
        let own = std::slice::from_ref(prefab);
        // Растяжение ограничено и разрезом, и полутора длинами стороны.
        let (ratio, base) = MAX_STRETCH_RATIO;
        let extra_x = prefab.stretch_x.map_or(0, |stretch| stretch.max).min(prefab.width * ratio / base - prefab.width);
        let extra_y = prefab.stretch_y.map_or(0, |stretch| stretch.max).min(prefab.height * ratio / base - prefab.height);
        let (width, height) = (prefab.width + extra_x, prefab.height + extra_y);
        let fit = fit_room_prefab_from(own, &slot(prefab, width, height, &[]), "stretch").unwrap_or_else(|| panic!("{} не растянулась до {width}×{height}", prefab.id));
        assert_sound(&fit, width, height);
        assert_eq!(fit.props.len(), prefab.props.len());
        // Комната больше предела растяжения по обеим осям заготовке не подходит.
        let too_wide = prefab.width.max(prefab.height) + extra_x.max(extra_y) + 1;
        assert!(fit_room_prefab_from(own, &slot(prefab, too_wide, too_wide, &[]), "stretch").is_none(), "{} встала в {too_wide}×{too_wide}", prefab.id);
        // Дальше полутора длин по стороне — отказ, даже если разрез позволяет.
        if let Some(stretch) = prefab.stretch_x.filter(|stretch| prefab.width + stretch.max > prefab.width * ratio / base) {
            let wide = prefab.width + stretch.max;
            assert!(fit_room_prefab_from(own, &slot(prefab, wide, prefab.height, &[]), "ratio").is_none() || wide * base <= prefab.height * ratio, "{} растянулась до {wide}×{}", prefab.id, prefab.height);
        }
        // Комната меньше заготовки — тоже отказ.
        assert!(fit_room_prefab_from(own, &slot(prefab, prefab.width.min(prefab.height) - 1, prefab.width.min(prefab.height) - 1, &[]), "small").is_none());
    }
}

#[test]
fn doors_stay_clear_of_furniture() {
    for prefab in room_prefabs() {
        let own = std::slice::from_ref(prefab);
        let (width, height) = (prefab.width, prefab.height);
        let border: Vec<(i64, i64)> = (0..height).flat_map(|y| (0..width).map(move |x| (x, y))).filter(|(x, y)| *x == 0 || *y == 0 || *x == width - 1 || *y == height - 1).collect();
        let mut served = 0;
        for door in &border {
            let doors = [*door];
            for seed in 0..6 {
                let Some(fit) = fit_room_prefab_from(own, &slot(prefab, width, height, &doors), &format!("door-{seed}")) else { continue };
                assert!(!footprints(&fit).contains(door), "{}: мебель в дверной клетке {door:?}", prefab.id);
                served += 1;
            }
        }
        assert!(served > 0, "{}: ни одна дверь по периметру не подошла", prefab.id);
    }
}

#[test]
fn choice_is_deterministic_and_respects_role_use_and_exterior() {
    let study = room_prefabs().iter().find(|prefab| prefab.id == "study-desk-window").expect("кабинет");
    let request = RoomSlot { role: "study", building_use: "manor", width: 5, height: 5, doors: &[(2, 4)], windows: &[], outside: &[], exterior: [true, false, false, false] };
    let first = fit_room_prefab(&request, "seed-a").expect("кабинет подобран");
    assert_eq!(first, fit_room_prefab(&request, "seed-a").expect("повтор"));
    assert_eq!(first.prefab_id, study.id);
    // Окно за столом: без наружной стены заготовка не подходит.
    let inner = RoomSlot { exterior: [false; 4], ..request.clone() };
    assert!(fit_room_prefab_from(std::slice::from_ref(study), &inner, "seed-a").is_none());
    // Наружная стена на востоке — заготовка поворачивается к ней столом.
    let east = RoomSlot { exterior: [false, true, false, false], doors: &[(0, 2)], ..request.clone() };
    let turned = fit_room_prefab_from(std::slice::from_ref(study), &east, "seed-a").expect("поворот к восточной стене");
    let desk = turned.props.iter().find(|prop| prop.asset == "writing_desk").expect("стол");
    assert_eq!(desk.x + desk.w, 5, "стол у восточной стены: {desk:?}");
    // Чужое назначение здания и неизвестная роль — отказ.
    assert!(fit_room_prefab(&RoomSlot { building_use: "smithy", ..request.clone() }, "seed-a").is_none());
    assert!(fit_room_prefab(&RoomSlot { role: "throne", ..request }, "seed-a").is_none());
}

#[test]
fn prop_values_carry_mounts_and_map_coordinates() {
    let prefab = room_prefabs().iter().find(|prefab| prefab.id == "study-desk-window").expect("кабинет");
    let fit = fit_room_prefab_from(std::slice::from_ref(prefab), &RoomSlot { role: "study", building_use: "", width: 5, height: 5, doors: &[], windows: &[], outside: &[], exterior: [true; 4] }, "values").expect("подбор");
    let values = prefab_prop_values(&fit, (10, 20), "prefab-study");
    assert_eq!(values.len(), fit.props.len());
    let ids: Vec<&str> = values.iter().map(|value| value["id"].as_str().expect("id")).collect();
    assert_eq!(ids.iter().collect::<HashSet<_>>().len(), ids.len(), "идентификаторы уникальны");
    let desk = values.iter().find(|value| value["assetId"] == "writing_desk").expect("стол");
    assert_eq!(desk["footprint"].as_array().map(Vec::len), Some(2));
    for cell in desk["footprint"].as_array().expect("след") {
        assert!(cell["x"].as_i64().expect("x") >= 10 && cell["y"].as_i64().expect("y") >= 20);
    }
    let book = values.iter().find(|value| value["assetId"] == "single_book").expect("книга");
    assert_eq!(book["mount"], json!({ "kind": "surface", "propId": desk["id"] }));
    assert_eq!(book["footprint"], json!([]));
    // Опора записана раньше своей утвари: `add_prop` увидит её первой.
    let position = |id: &Value| values.iter().position(|value| &value["id"] == id).expect("позиция");
    assert!(position(&desk["id"]) < position(&book["id"]));
}

/// Правка одной заготовки каталога: функция меняет запись, разбор обязан отказать.
fn broken(edit: impl FnOnce(&mut Value)) -> String {
    let mut root: Value = serde_json::from_str(SOURCE).expect("каталог");
    edit(&mut root["prefabs"][0]);
    let failure = parse_room_prefab_catalog(&root.to_string()).expect_err("сломанный каталог принят");
    failure.to_string()
}

#[test]
fn broken_copies_are_refused_with_the_entry_named() {
    let unknown = broken(|prefab| prefab["props"][0]["asset"] = json!("no_such_thing"));
    assert!(unknown.contains("no_such_thing") && unknown.contains("bedroom-master-hearth"), "{unknown}");
    let overlap = broken(|prefab| prefab["props"][1]["at"] = json!([0, 0]));
    assert!(overlap.contains("стоит на клетке"), "{overlap}");
    let outside = broken(|prefab| prefab["props"][1]["at"] = json!([5, 4]));
    assert!(outside.contains("выходит за комнату"), "{outside}");
    let loose = broken(|prefab| {
        let props = prefab["props"].as_array_mut().expect("props");
        props.iter_mut().find(|prop| prop["asset"] == "candle").expect("свеча").as_object_mut().expect("объект").remove("on");
    });
    assert!(loose.contains("нужно поле «on»"), "{loose}");
    let away = broken(|prefab| prefab["props"][5]["rot"] = json!(90));
    assert!(away.contains("спиной к стене"), "{away}");
    let cut = broken(|prefab| prefab["stretch"]["x"]["at"] = json!(2));
    assert!(cut.contains("разрез растяжения"), "{cut}");
    let role = broken(|prefab| prefab["role"] = json!("dungeon"));
    assert!(role.contains("roles"), "{role}");
    let field = broken(|prefab| prefab["colour"] = json!("red"));
    assert!(field.contains("неизвестное поле"), "{field}");
}
