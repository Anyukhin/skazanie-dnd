//! Участок здания: подход от ворот к порогу и соседнее рабочее или парадное место.

use serde_json::json;
use sk_props::prop_placement::ZonePlacementPlan;
use sk_tactical::tactical_map::{self as tm, CellPatch, MapResult, TacticalMap};

use super::plan::salted;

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
