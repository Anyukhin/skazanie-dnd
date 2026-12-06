//! Участок здания: подход от ворот к порогу и соседнее рабочее или парадное место.

use serde_json::json;
use sk_props::prop_placement::ZonePlacementPlan;
use sk_tactical::tactical_map::{self as tm, CellPatch, MapResult, TacticalMap};

use super::plan::salted;
use super::rail_between;

struct Court {
    label: &'static str,
    material: &'static str,
    floor: &'static str,
    assets: &'static [&'static str],
    themes: &'static [&'static str],
}

fn court(use_: &str) -> Court {
    let (label, material, floor, assets, themes): (&str, &str, &str, &[&str], &[&str]) = match use_ {
        "manor" => ("Парадный сад", "grass", "cobble", &["flower_bed", "fountain", "bench"], &["farm", "street", "interior"]),
        "tavern" => ("Коновязь", "earth", "gravel", &["hitching_post", "water_trough", "bench"], &["interior"]),
        "shop" => ("Торговый навес", "stone", "cobble", &["market_awning", "goods_baskets", "cart"], &["street", "market", "shop", "settlement"]),
        "smithy" => ("Кузнечный двор", "stone", "flagstone", &["firewood_stack", "coal_pile", "quench_tub"], &["forge", "workshop"]),
        "barracks" => ("Учебный двор", "earth", "gravel", &["training_dummy", "archery_target", "ammo_crates"], &["barracks"]),
        "mill" => ("Погрузочный двор", "earth", "gravel", &["grain_sacks", "flour_bin", "cart"], &["farm", "shop"]),
        _ => ("Огород", "grass", "gravel", &["garden_bed", "chicken_coop", "woodpile"], &["farm"]),
    };
    Court { label, material, floor, assets, themes }
}

pub(super) fn plan(use_: &str) -> ZonePlacementPlan {
    let court = court(use_);
    ZonePlacementPlan {
        zone_id: "forecourt".into(),
        theme: "yard".into(),
        density: 0.0,
        require: court.assets.iter().map(|id| (*id).into()).collect(),
        extra_themes: court.themes.iter().map(|theme| (*theme).into()).collect(),
        ..ZonePlacementPlan::default()
    }
}

pub(super) fn paint(map: &mut TacticalMap, use_: &str, (door_x, start_y): (i64, i64), seed: &str) -> MapResult<()> {
    let court = court(use_);
    let paving = if matches!(use_, "manor" | "shop" | "smithy") { "stone" } else { "earth" };
    tm::add_zone(map, &json!({ "id": "path", "kind": "exterior", "material": paving, "lightLevel": "bright",
        "floorDirection": "vertical", "floor": if paving == "stone" { "cobble" } else { "gravel" } }))?;
    let yard = |map: &TacticalMap, x, y| tm::cell_at(map, x, y).is_some_and(|cell| cell.passable && cell.zone == "yard" && cell.surface != "water");
    for y in start_y..map.height {
        let half = if y <= start_y + 2 && matches!(use_, "manor" | "tavern" | "barracks") { 1 } else { 0 };
        for x in door_x - half..=door_x + 1 {
            if yard(map, x, y) {
                tm::set_cell(map, x, y, &CellPatch { zone: Some("path"), material: Some(paving), surface: Some("none"), ..Default::default() })?;
            }
        }
    }

    let preferred_side = if salted(seed, "forecourt:side") % 2 == 0 { -1 } else { 1 };
    let mut best = None;
    for (wide, deep) in [(5, 5), (4, 5), (4, 4)] {
        for y in (start_y - 2).max(1)..=map.height - deep - 2 {
            for x in 2..=map.width - wide - 2 {
                if x <= door_x + 1 && x + wide > door_x || !(y..y + deep).all(|row| (x..x + wide).all(|column| yard(map, column, row))) {
                    continue;
                }
                let side = if x + wide <= door_x { -1 } else { 1 };
                let distance = if side < 0 { door_x - x - wide } else { x - door_x - 2 };
                let rank = (distance * 2 + (y - start_y).abs(), side != preferred_side, x, y);
                if best.is_none_or(|(prior, _, _, _, _)| rank < prior) {
                    best = Some((rank, x, y, wide, deep));
                }
            }
        }
        if best.is_some() {
            break;
        }
    }
    let Some((_, x, y, wide, deep)) = best else { return Ok(()) };
    let floor = if court.material == "grass" { None } else { Some(court.floor) };
    tm::add_zone(map, &json!({ "id": "forecourt", "kind": "exterior", "material": court.material, "lightLevel": "bright",
        "floorDirection": "horizontal", "floor": floor, "label": court.label }))?;
    for row in y..y + deep {
        for column in x..x + wide {
            let material = if court.material == "grass" && (column == x || column == x + wide - 1) { paving } else { court.material };
            tm::set_cell(map, column, row, &CellPatch { zone: Some("forecourt"), material: Some(material), surface: Some("none"), ..Default::default() })?;
        }
    }
    let access_y = (y + deep / 2).max(start_y);
    let (left, right) = if x < door_x { (x + wide, door_x) } else { (door_x + 1, x - 1) };
    for column in left..=right {
        if yard(map, column, access_y) {
            tm::set_cell(map, column, access_y, &CellPatch { zone: Some("path"), material: Some(paving), surface: Some("none"), ..Default::default() })?;
        }
    }
    Ok(())
}

/// Хозяйственный угол участка по другую сторону тропы от площадки: загон
/// конюшни, сеновал, стрельбище. Двор перестаёт быть пустой травой.
struct Outbuilding {
    label: &'static str,
    floor: &'static str,
    purpose: &'static str,
    require: &'static [&'static str],
    prefer: &'static [&'static str],
    themes: &'static [&'static str],
    fenced: bool,
}

fn outbuilding(use_: &str) -> Outbuilding {
    let (label, floor, purpose, require, prefer, themes, fenced): (&str, &str, &str, &[&str], &[&str], &[&str], bool) = match use_ {
        "manor" | "tavern" => ("Конюшня", "straw", "stable", &["haystack", "water_trough", "hitching_post"], &["hay_bales", "cart", "sack"], &["farm"], true),
        "smithy" => ("Коновязь", "straw", "stable", &["hitching_post", "water_trough", "hay_bales"], &["hitching_post", "sack", "cart"], &["farm"], true),
        "barracks" => ("Стрельбище", "gravel", "range", &["archery_target", "archery_target", "ammo_crates"], &["training_dummy", "weapon_rack", "barrel"], &["barracks"], false),
        "mill" => ("Сеновал", "straw", "stable", &["haystack", "hay_bales", "cart"], &["sack", "grain_sacks", "hay_bales"], &["farm", "shop"], true),
        "shop" => ("Задний двор", "gravel", "store", &["crate_stack", "barrel_stack", "cart"], &["crate", "barrel", "sack", "goods_baskets"], &["shop", "street"], false),
        _ => ("Дровник", "gravel", "woodshed", &["woodpile", "chicken_coop", "hay_bales"], &["firewood_stack", "sawhorse", "barrel", "basket"], &["farm", "workshop"], false),
    };
    Outbuilding { label, floor, purpose, require, prefer, themes, fenced }
}

pub(super) fn outbuilding_plan(use_: &str) -> ZonePlacementPlan {
    let shed = outbuilding(use_);
    ZonePlacementPlan {
        zone_id: "outbuilding".into(),
        theme: "yard".into(),
        density: 0.0,
        purpose: shed.purpose.into(),
        require: shed.require.iter().map(|id| (*id).into()).collect(),
        prefer: shed.prefer.iter().map(|id| (*id).into()).collect(),
        extra_themes: shed.themes.iter().map(|theme| (*theme).into()).collect(),
        ..ZonePlacementPlan::default()
    }
}

/// Хозяйственный угол: прямоугольник двора у тропы, с другой стороны от
/// площадки. Загон обнесён жердями, проход — со стороны тропы.
pub(super) fn paint_outbuilding(map: &mut TacticalMap, use_: &str, (door_x, start_y): (i64, i64), seed: &str) -> MapResult<bool> {
    let shed = outbuilding(use_);
    let court_side = tm::cells(map).find(|cell| cell.zone == "forecourt").map(|cell| if cell.x < door_x { -1 } else { 1 });
    let yard = |map: &TacticalMap, x, y| tm::cell_at(map, x, y).is_some_and(|cell| cell.passable && cell.zone == "yard" && cell.surface != "water");
    let mut best = None;
    for (wide, deep) in [(6, 4), (5, 4), (4, 4), (4, 3)] {
        for y in (start_y - 2).max(1)..=map.height - deep - 2 {
            for x in 2..=map.width - wide - 2 {
                if x <= door_x + 2 && x + wide > door_x - 1 || !(y - 1..y + deep + 1).all(|row| (x - 1..x + wide + 1).all(|column| yard(map, column, row))) {
                    continue;
                }
                let side = if x + wide <= door_x { -1 } else { 1 };
                let distance = if side < 0 { door_x - x - wide } else { x - door_x - 2 };
                let rank = (court_side == Some(side), distance * 2 + (y - start_y).abs(), salted(seed, &format!("outbuilding:{x}:{y}")));
                if best.is_none_or(|(prior, _, _, _, _, _)| rank < prior) {
                    best = Some((rank, x, y, wide, deep, side));
                }
            }
        }
        if best.is_some() {
            break;
        }
    }
    let Some((_, x, y, wide, deep, side)) = best else { return Ok(false) };
    tm::add_zone(map, &json!({ "id": "outbuilding", "kind": "exterior", "material": "earth", "lightLevel": "bright",
        "floorDirection": "horizontal", "floor": shed.floor, "label": shed.label }))?;
    for row in y..y + deep {
        for column in x..x + wide {
            tm::set_cell(map, column, row, &CellPatch { zone: Some("outbuilding"), material: Some("earth"), surface: Some("none"), ..Default::default() })?;
        }
    }
    if shed.fenced {
        // Жерди по контуру; к тропе — проход в две клетки посредине стороны.
        let gate_y = y + deep / 2;
        for column in x..x + wide {
            rail_between(map, column, y - 1, column, y)?;
            rail_between(map, column, y + deep - 1, column, y + deep)?;
        }
        for row in y..y + deep {
            let toward_path = |near: i64| (side < 0 && near == x + wide - 1) || (side > 0 && near == x);
            for (inner, outer) in [(x, x - 1), (x + wide - 1, x + wide)] {
                if toward_path(inner) && (row == gate_y || row == gate_y - 1) {
                    continue;
                }
                rail_between(map, outer.min(inner), row, outer.max(inner), row)?;
            }
        }
    }
    Ok(true)
}
