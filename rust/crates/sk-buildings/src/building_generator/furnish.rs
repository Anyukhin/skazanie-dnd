//! Обстановка здания: заявки расстановки по назначению комнат, четверти
//! главного помещения и добивка пустой четверти мебелью.

use std::collections::HashSet;

use serde_json::{json, Map, Value};
use sk_core::indexmap::IndexSet;
use sk_core::{js, re, text, Point};
use sk_props::prop_placement::{seat_around_surface, SeatOptions, SeatSurface, ZonePlacementPlan, KEY_FURNITURE};
use sk_scene_base::asset_registry::{asset_by_id, AssetEntry};
use sk_tactical::tactical_map::{self as tm, TacticalMap, TacticalProp};

use super::plan::{seed_hash, Design};
use super::{Result, RoomPlan, DIRS};

/// С какой площади помещение здания получает опоры под крышу.
pub(crate) const ROOF_POST_HALL_CELLS: usize = 240;

/// Главная вещь помещения большого дома: ставится первой, отдельным
/// проходом с несколькими сидами, чтобы назначение комнаты читалось всегда
/// (2026-12-07: очаг зала и стол кабинета терялись на одном сиде из десяти).
pub(crate) const ESTATE_ANCHORS: [(&str, &str); 9] = [
    ("hall", "fireplace"),
    ("dining", "table_long"),
    ("library", "bookcase_tall"),
    ("salon", "fireplace"),
    ("study", "writing_desk"),
    ("kitchen", "kitchen_stove"),
    ("servants", "bunk_bed"),
    ("armory", "weapon_rack"),
    ("bedroom", "double_bed"),
];

/// Четверть помещения от стольких клеток пола обязана быть обставлена.
pub const FURNISHED_QUARTER_CELLS: usize = 9;

/// Чем обставляется пустая четверть (`QUARTER_FURNITURE`): предмет и спутник.
fn quarter_furniture(use_: &str) -> (&'static str, &'static str) {
    match use_ {
        "dwelling" | "manor" | "barracks" => ("table_small", "chair"),
        "shop" | "smithy" => ("crate", "barrel"),
        "mill" => ("sack", "barrel"),
        _ => ("table_small", "stool"),
    }
}

/// Потолки предметов участка (`caps` заявки `yard`) в порядке ключей JS.
const YARD_CAPS: [(&str, i64); 15] = [
    ("water_trough", 1),
    ("boulder", 3),
    ("rock_small", 4),
    ("barrel", 2),
    ("woodpile", 2),
    ("rain_barrel", 2),
    ("flower_bed", 2),
    ("garden_bed", 3),
    ("hay_bales", 1),
    ("chicken_coop", 1),
    ("scarecrow", 1),
    ("tree_stump", 2),
    ("cart", 1),
    ("well", 1),
    ("hitching_post", 2),
];

fn strings(items: &[&str]) -> Value {
    Value::Array(items.iter().map(|item| Value::String((*item).into())).collect())
}

/// `designPropPlans(design, rooms, includeDecorativeTransition)`: заявки
/// расстановки объектами JS — в той же форме, что `placeProps` получает в JS.
pub(crate) fn design_prop_plans_json(design: &Design, rooms: &[RoomPlan], include_decorative_transition: bool) -> Vec<Value> {
    let has = |zone_id: &str| rooms.iter().any(|room| room.zone_id == zone_id);
    let factor = match design.density {
        "sparse" => 0.65,
        "dense" => 1.3,
        _ => 1.0,
    };
    let mut plans: Vec<Value> = Vec::new();
    let mut add = |zone_id: &str, purpose: &str, require: &[&str], prefer: &[&str], theme: &str, density: f64, caps: Option<&[(&str, i64)]>| {
        if !(has(zone_id) || zone_id == "yard") {
            return;
        }
        let mut plan = Map::new();
        plan.insert("zoneId".into(), Value::String(zone_id.into()));
        plan.insert("purpose".into(), Value::String(purpose.into()));
        plan.insert("theme".into(), Value::String(theme.into()));
        plan.insert("density".into(), js::num(js::round(density * factor)));
        plan.insert("require".into(), strings(require));
        plan.insert("prefer".into(), strings(prefer));
        if let Some(caps) = caps {
            plan.insert("caps".into(), Value::Object(caps.iter().map(|(key, cap)| ((*key).to_string(), Value::from(*cap))).collect()));
        }
        plans.push(Value::Object(plan));
    };
    let interior = "interior";
    match design.use_ {
        "tavern" => {
            let mut hall_required = vec!["bar_counter", "bar_shelf", "fireplace", "table_round", "table_small", "table_long", "chandelier", "lantern_wall"];
            if include_decorative_transition {
                hall_required.push("stairs_up");
            }
            add("hall", "hall", &hall_required, &["table_round", "table_small", "table_long", "fireplace", "bar_counter", "bar_shelf"], interior, 26.0, None);
            add("kitchen", "kitchen", &["cupboard", "barrel", "crate", "shelf_wall"], &["cupboard", "barrel", "crate", "shelf_wall"], interior, 24.0, None);
            add("store", "store", &["crate_stack", "barrel_stack", "sack", "chest"], &["crate_stack", "barrel_stack", "sack", "chest"], interior, 28.0, None);
            // Постоялый двор (2026-12-07): комната хозяина и общая спальня.
            add("bedroom", "bedroom", &["bed", "strongbox"], &["bed", "chest", "strongbox", "night_table", "candle", "coat_rack"], interior, 26.0, Some(&[("double_bed", 0), ("wardrobe", 0)]));
            add("dormitory", "barracks", &["bunk_bed", "bunk_bed", "footlocker"], &["bunk_bed", "footlocker", "washbasin", "straw_mat", "lantern_wall"], interior, 28.0, Some(&[("barracks_bed", 0), ("bed", 0), ("bunk_bed", 3)]));
        }
        "shop" => {
            add("hall", "shop", &["chest", "lantern_wall"], &["table_small", "chair", "shelf_wall"], interior, 25.0, None);
            add("store", "store", &["crate_stack", "barrel_stack", "sack", "chest"], &["crate_stack", "barrel_stack", "sack", "chest"], interior, 30.0, None);
            add("workshop", "workshop", &["table_long", "shelf_wall", "crate"], &["table_long", "shelf_wall", "crate", "barrel", "chest"], interior, 28.0, None);
            add("bedroom", "bedroom", &["bed", "chest"], &["bed", "chest", "night_table", "wardrobe", "candle"], interior, 26.0, None);
            add("kitchen", "kitchen", &["fireplace", "cupboard", "prep_table"], &["fireplace", "cupboard", "cauldron", "crate", "shelf_wall", "barrel", "pot"], interior, 25.0, None);
        }
        "smithy" => {
            add("hall", "forge", &["forge", "anvil", "quench_tub", "grindstone"], &["coal_pile", "tool_rack", "workbench", "firewood_stack", "bucket"], interior, 24.0, None);
            add("store", "store", &["crate_stack", "barrel", "chest"], &["crate_stack", "barrel", "sack", "crate"], interior, 26.0, None);
            add("bedroom", "bedroom", &["bed", "chest"], &["bed", "chest", "night_table"], interior, 24.0, None);
            add("workshop", "workshop", &["workbench", "tool_rack", "crate"], &["workbench", "tool_peg_rack", "lumber_pile", "crate", "barrel", "chain_coil"], interior, 26.0, None);
            add("kitchen", "kitchen", &["fireplace", "cupboard", "prep_table"], &["fireplace", "cupboard", "cauldron", "crate", "shelf_wall", "barrel", "pot"], interior, 25.0, None);
        }
        "barracks" => {
            add("hall", "guardroom", &["war_table", "training_dummy", "weapon_rack", "torch_wall"], &["map_table", "guard_brazier", "banner", "bench"], interior, 21.0, Some(&[("jailer_desk", 0), ("table_long", 0), ("table_small", 0), ("weapon_rack", 1), ("weapon_rack_wall", 0)]));
            add("barracks", "barracks", &["barracks_bed", "barracks_bed", "barracks_bed", "footlocker"], &["barracks_bed", "footlocker", "washbasin"], interior, 28.0, Some(&[("bunk_bed", 0), ("bed", 0), ("barracks_bed", 5)]));
            add("armory", "store", &["weapon_rack", "ammo_crates", "armor_stand"], &["chest", "ammo_crates", "weapon_rack", "shield_display"], interior, 25.0, Some(&[("weapon_rack", 2)]));
            add("store", "store", &["crate_stack", "barrel_stack", "sack"], &["crate_stack", "barrel_stack", "sack", "crate", "barrel"], interior, 26.0, None);
            add("kitchen", "kitchen", &["kitchen_stove", "prep_table", "table_long"], &["cupboard", "barrel", "water_barrel", "pot", "bench", "cauldron"], interior, 25.0, None);
        }
        "mill" => {
            add("hall", "mill", &["millstone", "flour_bin", "grain_sacks", "sack"], &["sack", "crate", "barrel", "barrel_stack", "basket"], interior, 24.0, Some(&[("millstone", 0)]));
            add("store", "store", &["sack", "crate_stack"], &["sack", "crate", "barrel"], interior, 26.0, None);
            add("bedroom", "bedroom", &["bed", "chest"], &["bed", "chest", "table_small", "chair"], interior, 24.0, None);
            add("kitchen", "kitchen", &["fireplace", "cupboard", "prep_table"], &["fireplace", "cupboard", "cauldron", "flour_bin", "shelf_wall", "barrel", "pot"], interior, 25.0, None);
        }
        "dwelling" => {
            add("hall", "living", &["fireplace", "table_small", "chair", "lantern_wall"], &["table_small", "chair", "fireplace", "rug"], interior, 23.0, None);
            add("bedroom", "bedroom", &["bed", "wardrobe", "night_table", "chest"], &["bed", "wardrobe", "night_table", "chest", "candle"], interior, 28.0, None);
            add("kitchen", "kitchen", &["fireplace", "cupboard", "crate"], &["fireplace", "cupboard", "cauldron", "crate", "shelf_wall"], interior, 25.0, None);
            add("store", "store", &["crate_stack", "barrel_stack", "sack", "chest"], &["crate_stack", "barrel_stack", "sack", "chest"], interior, 25.0, None);
        }
        _ if has("dining") => {
            // Усадьба большим домом: зал — приёмный, с дорожкой от дверей и
            // креслами у камина; длинный стол — в столовой; у каждого
            // помещения своя обстановка по назначению, утварь — на столах.
            add("hall", "reception", &["fireplace", "rug_runner", "chandelier", "candelabra", "candelabra", "armchair", "armchair", "bench", "banner"], &["armchair", "table_small", "candelabra", "banner", "bookshelf", "bear_pelt", "rug_red_large", "standing_mirror"], interior, 30.0, Some(&[("table_long", 0), ("table_round", 0), ("bench", 2), ("armchair", 3), ("cauldron", 0), ("candelabra", 3)]));
            add("dining", "dining", &["table_long", "table_long", "cupboard", "chandelier", "candelabra"], &["chair", "candelabra", "rug_red_large", "cupboard", "fireplace", "banner", "cutlery_set"], interior, 36.0, Some(&[("cauldron", 0)]));
            add("library", "study", &["bookcase_tall", "bookcase_tall", "bookshelf", "book_lectern", "table_small", "book_piles", "candelabra"], &["bookcase_tall", "bookshelf", "reading_nook", "scroll_rack", "arch_shelf", "book_piles", "book_row", "single_book", "armchair", "globe", "rug_round"], interior, 36.0, Some(&[("bookcase_tall", 4), ("bookshelf", 3), ("writing_desk", 0)]));
            if design.arcane {
                add("salon", "laboratory", &["candelabra"], &["candle", "rug"], interior, 24.0, None);
            } else {
                add("salon", "salon", &["fireplace", "table_round", "armchair", "armchair", "rug_red_large", "bookshelf"], &["armchair", "chair", "candelabra", "table_small", "standing_mirror", "cupboard", "bear_pelt"], interior, 34.0, Some(&[("table_round", 1), ("table_long", 0), ("bench", 0), ("armchair", 3), ("cauldron", 0)]));
            }
            add("study", if design.arcane { "laboratory" } else { "study" }, &["writing_desk", "bookcase_tall", "bookcase_tall", "armchair", "book_piles", "single_book", "desk_candlestick", "candelabra", "globe"], &["telescope", "map_table", "scroll_rack", "strongbox", "rug_round", "paper_scatter", "scroll_pile"], interior, 36.0, Some(&[("bookcase_tall", 3)]));
            add("kitchen", "kitchen", &["kitchen_stove", "prep_table", "pantry_shelf", "butcher_block", "hanging_pots", "cutting_board", "pot"], &["bread_oven", "cupboard", "washtub", "water_barrel", "spice_crates", "barrel", "cutlery_set", "sack", "flour_spill"], interior, 36.0, None);
            add("store", "store", &["crate_stack", "barrel_stack", "sack", "shelf_wall"], &["crate_stack", "barrel_stack", "sack", "chest", "grain_sacks", "crate", "barrel"], interior, 40.0, None);
            add("servants", "servants", &["bunk_bed", "bunk_bed", "chest", "washbasin", "table_small", "candelabra"], &["bunk_bed", "footlocker", "washbasin", "coat_rack", "straw_mat", "stool", "chest"], interior, 34.0, Some(&[("bunk_bed", 3), ("double_bed", 0), ("wardrobe", 0)]));
            add("armory", "armory", &["weapon_rack", "weapon_rack", "armor_stand", "armor_stand", "chest", "training_dummy"], &["weapon_rack_wall", "shield_display", "ammo_crates", "chest", "strongbox", "grindstone"], interior, 34.0, Some(&[("weapon_rack", 3), ("armor_stand", 3)]));
            add("workshop", "workshop", &["workbench", "tool_rack"], &["sawhorse", "lumber_pile", "crate", "tool_peg_rack"], interior, 30.0, None);
            add("bedroom", "bedroom", &["double_bed", "wardrobe", "night_table", "chest", "rug_blue", "dresser", "candelabra"], &["standing_mirror", "night_table", "armchair", "candle", "bathtub", "bear_pelt", "folding_screen"], interior, 34.0, Some(&[("bed", 0)]));
        }
        _ => {
            add("hall", "dining", &["fireplace", "candelabra"], &["table_small", "chair", "candelabra", "chandelier"], interior, 25.0, None);
            if design.arcane {
                add("salon", "laboratory", &["candelabra"], &["candle", "rug"], interior, 24.0, None);
            } else {
                add("salon", "hall", &["table_small", "chair", "candelabra"], &["table_small", "chair", "candelabra", "rug"], interior, 22.0, None);
            }
            add("kitchen", "kitchen", &["fireplace", "cupboard", "crate"], &["fireplace", "cupboard", "cauldron", "crate", "shelf_wall"], interior, 25.0, None);
            add("store", "store", &["crate_stack", "barrel_stack", "chest"], &["crate_stack", "barrel_stack", "sack", "chest"], interior, 28.0, None);
            // Хозяйская спальня (#184): плана у неё не было вовсе — только у
            // `bedroom-2` и дальше, и спальня усадьбы стояла голой.
            add("bedroom", "bedroom", &["bed", "wardrobe", "night_table", "chest"], &["bed", "wardrobe", "night_table", "chest", "rug", "candle"], interior, 28.0, None);
        }
    }
    for room in rooms {
        if text::test(re!(r"^bedroom-\d+$", "u"), &room.zone_id) {
            // Спальни большого дома — со своим светом (2026-12-07).
            let require: &[&str] = if has("dining") { &["bed", "chest", "candelabra"] } else { &["bed", "chest"] };
            add(&room.zone_id, "bedroom", require, &["bed", "chest", "night_table", "wardrobe", "candle"], interior, 26.0, None);
        }
        if text::test(re!(r"^store-\d+$", "u"), &room.zone_id) {
            add(&room.zone_id, "store", &["sack", "crate_stack"], &["sack", "grain_sacks", "crate", "barrel", "crate_stack"], interior, 26.0, None);
        }
        if text::test(re!(r"^barracks-\d+$", "u"), &room.zone_id) {
            add(&room.zone_id, "barracks", &["barracks_bed", "barracks_bed", "footlocker"], &["barracks_bed", "footlocker", "washbasin"], interior, 28.0, Some(&[("bunk_bed", 0), ("bed", 0), ("barracks_bed", 5)]));
        }
        if text::test(re!(r"^guest-\d+$", "u"), &room.zone_id) {
            add(&room.zone_id, "bedroom", &["bed", "night_table"], &["bed", "chest", "night_table", "washbasin", "candle"], interior, 26.0, None);
        }
    }
    if !has("dining") {
        add("study", if design.arcane { "laboratory" } else { "study" }, &["chair"], &["bookshelf", "chest", "candle", "rug"], interior, 24.0, None);
    }
    add("corridor", "corridor", &["lantern_wall"], &["lantern_wall", "banner", "chest"], interior, 6.0, None);
    add("courtyard", "courtyard", &["well", "cart"], &["well", "cart", "woodpile", "bush", "tree_oak", "tree_birch"], "yard", 14.0, None);
    let yard_require: &[&str] = match design.climate {
        "arid" => &["tree_dead"],
        "cold" => &["tree_pine", "woodpile"],
        _ => &["tree_oak", "woodpile"],
    };
    let yard_by_use: &[&str] = match design.use_ {
        "tavern" => &["hitching_post", "water_trough"],
        "dwelling" => &["garden_bed"],
        "manor" => &["flower_bed", "well"],
        _ => &[],
    };
    let mut require: Vec<&str> = yard_require.to_vec();
    if design.climate != "arid" {
        require.extend_from_slice(yard_by_use);
    }
    add(
        "yard",
        "exterior",
        &require,
        &["tree_oak", "tree_birch", "tree_pine", "bush", "boulder", "woodpile", "water_trough", "barrel", "flowers", "shrub", "tree_stump", "rain_barrel", "flower_bed", "garden_bed", "hay_bales", "chicken_coop"],
        "yard",
        if design.climate == "arid" { 4.0 } else { 6.0 },
        Some(&YARD_CAPS),
    );
    drop(add);
    if let Some(yard) = plans.iter_mut().find(|plan| plan["zoneId"] == "yard") {
        js::assign(yard, json!({ "extraThemes": ["farm"] }));
    }
    if let Some(armory) = plans.iter_mut().find(|plan| plan["zoneId"] == "armory") {
        js::assign(armory, json!({ "extraThemes": ["barracks"] }));
    }
    // Комнаты большого дома без профиля назначения берут вещи своих тем.
    for (zone_id, themes) in [("hall", json!(["hall", "study", "bedroom"])), ("salon", json!(["hall", "study", "bedroom"])), ("servants", json!(["barracks", "bedroom"]))] {
        if !has("dining") {
            break;
        }
        if let Some(plan) = plans.iter_mut().find(|plan| plan["zoneId"] == zone_id) {
            js::assign(plan, json!({ "extraThemes": themes }));
        }
    }
    plans
}

/// Заявки расстановки в форме `placeProps` Rust.
pub(crate) fn design_prop_plans(design: &Design, rooms: &[RoomPlan], include_decorative_transition: bool) -> Vec<ZonePlacementPlan> {
    design_prop_plans_json(design, rooms, include_decorative_transition).iter().filter_map(ZonePlacementPlan::from_json).collect()
}

/// `roomQuarters(map, zoneId)`: клетки пола зоны по четвертям габарита —
/// северо-запад, северо-восток, юго-запад, юго-восток. Пустая зона — пусто.
pub fn room_quarters(map: &TacticalMap, zone_id: &str) -> Vec<Vec<Point>> {
    let cells: Vec<Point> = tm::cells(map).filter(|cell| cell.passable && cell.zone == zone_id).map(|cell| Point::new(cell.x, cell.y)).collect();
    if cells.is_empty() {
        return Vec::new();
    }
    let min_x = cells.iter().map(|cell| cell.x).min().unwrap_or(0);
    let max_x = cells.iter().map(|cell| cell.x).max().unwrap_or(0);
    let min_y = cells.iter().map(|cell| cell.y).min().unwrap_or(0);
    let max_y = cells.iter().map(|cell| cell.y).max().unwrap_or(0);
    let middle_x = (min_x + max_x) as f64 / 2.0;
    let middle_y = (min_y + max_y) as f64 / 2.0;
    let mut quarters = vec![Vec::new(), Vec::new(), Vec::new(), Vec::new()];
    for cell in cells {
        let index = usize::from(cell.x as f64 > middle_x) + if cell.y as f64 > middle_y { 2 } else { 0 };
        quarters[index].push(cell);
    }
    quarters
}

/// Четверти в форме JS: `[[{ x, y }, …], …]`.
pub fn quarters_json(quarters: &[Vec<Point>]) -> Value {
    Value::Array(quarters.iter().map(|quarter| Value::Array(quarter.iter().map(|cell| json!({ "x": cell.x, "y": cell.y })).collect())).collect())
}

/// `furnishedCells(map)`: клетки под стоящей мебелью — футпринт предметов
/// без опоры (`mount`), в порядке обхода JS.
pub fn furnished_cells(map: &TacticalMap) -> IndexSet<(i64, i64)> {
    let mut cells = IndexSet::new();
    for prop in map.props.iter().filter(|prop| prop.mount.is_none()) {
        for point in &prop.footprint {
            cells.insert((point.x, point.y));
        }
    }
    cells
}

fn footprints(map: &TacticalMap, blocking_only: bool) -> HashSet<(i64, i64)> {
    map.props
        .iter()
        .filter(|prop| prop.mount.is_none() && (!blocking_only || prop.blocks_move))
        .flat_map(|prop| prop.footprint.iter().map(|point| (point.x, point.y)))
        .collect()
}

/// `furnishEmptyQuarters(map, zoneId, use, seed)`: пустая четверть главного
/// помещения получает предмет по назначению и спутника рядом — ближе к
/// середине четверти, не у двери и не отрезая пол. Возвращает, сколько
/// предметов поставлено.
pub(crate) fn furnish_empty_quarters(map: &mut TacticalMap, zone_id: &str, use_: &str, seed: &str) -> Result<usize> {
    let (main_id, companion_id) = quarter_furniture(use_);
    let mut near_doors: HashSet<(i64, i64)> = HashSet::new();
    for door in &map.doors {
        for (x, y) in [(door.x, door.y), tm::edge_neighbor(door.x, door.y, door.dir)] {
            for (dx, dy) in [(0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)] {
                near_doors.insert((x + dx, y + dy));
            }
        }
    }
    let reach_count = |map: &TacticalMap, from: (i64, i64), blocked: &HashSet<(i64, i64)>| tm::reachable_cells(map, from.0, from.1, true, Some(blocked)).len() as i64;
    let mut placed = 0;
    for (index, quarter) in room_quarters(map, zone_id).iter().enumerate() {
        let furnished = furnished_cells(map);
        let quarter: Vec<(i64, i64)> = quarter.iter().map(|cell| (cell.x, cell.y)).collect();
        if quarter.len() < FURNISHED_QUARTER_CELLS || quarter.iter().any(|cell| furnished.contains(cell)) {
            continue;
        }
        let taken = footprints(map, false);
        let length = quarter.len() as f64;
        let center_x = quarter.iter().map(|cell| cell.0).sum::<i64>() as f64 / length;
        let center_y = quarter.iter().map(|cell| cell.1).sum::<i64>() as f64 / length;
        let mut free: Vec<(i64, i64)> = quarter.iter().copied().filter(|cell| !taken.contains(cell) && !near_doors.contains(cell)).collect();
        let tie = |cell: &(i64, i64)| f64::from(seed_hash(&format!("{seed}:quarter:{},{}", cell.0, cell.1)));
        crate::v8_sort::sort_by(&mut free, |left, right| {
            let distance = (left.0 as f64 - center_x).abs() + (left.1 as f64 - center_y).abs() - (right.0 as f64 - center_x).abs() - (right.1 as f64 - center_y).abs();
            if distance != 0.0 {
                distance
            } else {
                tie(left) - tie(right)
            }
        });
        for cell in &free {
            let Some(asset) = asset_by_id(main_id) else { break };
            let blocked = footprints(map, true);
            let anchor = free.iter().find(|other| *other != cell).or_else(|| quarter.iter().find(|other| *other != cell)).copied();
            if let Some(anchor) = anchor.filter(|_| asset.blocks_move) {
                let before = reach_count(map, anchor, &blocked);
                let mut with_cell = blocked.clone();
                with_cell.insert(*cell);
                if reach_count(map, anchor, &with_cell) != before - 1 {
                    continue;
                }
            }
            let surface = add_furniture(map, asset, *cell, &format!("quarter-{zone_id}-{index}"))?;
            placed += 1;
            let companion = asset_by_id(companion_id);
            if let Some(companion) = companion.filter(|companion| ["chair", "stool", "bench"].contains(&companion.id.as_str())) {
                // Стол четверти — с гарнитуром: два сиденья по сторонам, лицом к столу.
                let prefix = format!("quarter-{zone_id}-{index}-seat");
                let options = SeatOptions { id_prefix: &prefix, blocked: near_doors.clone(), spec: Some(vec![(companion.id.clone(), 2)]), random: None };
                placed += seat_around_surface(map, &SeatSurface::from_prop(&surface), options).len();
                break;
            }
            let occupied = footprints(map, false);
            let besides = DIRS.iter().map(|(dx, dy)| (cell.0 + dx, cell.1 + dy)).find(|point| {
                tm::cell_at(map, point.0, point.1).is_some_and(|near| near.passable && near.zone == zone_id) && !occupied.contains(point) && !near_doors.contains(point)
            });
            if let (Some(companion), Some(besides)) = (companion, besides) {
                if !companion.blocks_move {
                    add_furniture(map, companion, besides, &format!("quarter-{zone_id}-{index}-companion"))?;
                    placed += 1;
                }
            }
            break;
        }
    }
    Ok(placed)
}

/// `addFurniture(map, asset, cell, id)`: предмет каталога в одну клетку —
/// масштаб посредине разброса, укрытие и прочность из реестра. Возвращает
/// поставленный предмет.
fn add_furniture(map: &mut TacticalMap, asset: &AssetEntry, cell: (i64, i64), id: &str) -> Result<TacticalProp> {
    let span = asset.scale_range.max - asset.scale_range.min;
    let scale = js::parse_number(&js::to_fixed(asset.scale_range.min + span / 2.0, 3));
    let prop = json!({
        "id": id, "assetId": asset.id, "x": js::num(cell.0 as f64 + 0.5), "y": js::num(cell.1 as f64 + 0.5), "rotation": 0,
        "scale": js::num(scale), "footprint": [{ "x": cell.0, "y": cell.1 }], "zOrder": 0,
        "blocksMove": asset.blocks_move, "blocksSight": asset.blocks_sight, "cover": asset.cover,
        "destructible": asset.destructible, "hp": js::num(asset.hp), "interactive": asset.interactive,
    });
    Ok(tm::add_prop(map, &prop)?.clone())
}

/// `lostKeyFurniture(map, design, zones)`: главная мебель, которую план
/// помещения требовал, а корпус не вместил (стойка и очаг трактира, кровать
/// спальни). Лестница не в счёт — её ставит `ensureDeclaredTransitions`;
/// двор и внутренний двор — не помещения.
pub(crate) fn lost_key_furniture(map: &TacticalMap, design: &Design) -> Vec<String> {
    let rooms: Vec<RoomPlan> = map.zones.iter().map(|zone| RoomPlan::new(&zone.id, 0, 0, 0, 0)).collect();
    let interior: HashSet<&str> = map.zones.iter().filter(|zone| zone.kind == "interior").map(|zone| zone.id.as_str()).collect();
    let mut lost = Vec::new();
    for plan in design_prop_plans(design, &rooms, true) {
        if !interior.contains(plan.zone_id.as_str()) {
            continue;
        }
        let mut seen: HashSet<&str> = HashSet::new();
        for asset_id in &plan.require {
            if !seen.insert(asset_id.as_str()) || !KEY_FURNITURE.contains(&asset_id.as_str()) || asset_id.starts_with("stairs_") {
                continue;
            }
            let present = map.props.iter().any(|prop| prop.asset_id == *asset_id && floor_zone(map, prop.x, prop.y).is_some_and(|zone| zone == plan.zone_id));
            if !present {
                lost.push(format!("LOST_FURNITURE:{}:{asset_id}", plan.zone_id));
            }
        }
    }
    lost
}

/// `cellAt(map, Math.floor(x), Math.floor(y))?.zone`.
fn floor_zone(map: &TacticalMap, x: f64, y: f64) -> Option<String> {
    let (fx, fy) = (x.floor(), y.floor());
    if !fx.is_finite() || !fy.is_finite() {
        return None;
    }
    tm::cell_at(map, fx as i64, fy as i64).map(|cell| cell.zone.to_string())
}
