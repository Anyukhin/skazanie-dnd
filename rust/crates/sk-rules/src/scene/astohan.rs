//! Авторские площадки Асстохана. В памяти мира остаётся исходная локация,
//! а у каждой площадки свои клетки, туман, предметы и посты.
//! Карты входа старых партий получают переход только в представлении и
//! при разборе команды. Редьюсер не изменяет их при загрузке или replay.

use serde_json::{json, Value};
use sk_tactical::tactical_map::{
    add_prop, add_zone, cell_passable, create_tactical_map, set_cell, CellPatch, MapResult,
    PropTransition, TacticalMap, TacticalMapOptions,
};

const CASTLE: &str = "astohan-stormberg";
const TOWER: &str = "astohan-lomar-tower";
pub const DECISION: &str = "ResolveLevelTransitionDecision";
pub const RULE: &str = "astohan.party-level-transition.v1";
const GENERATOR: &str = "astohan-landing";
const GATE: &str = "stormberg:south-gate";
const STAIR: &str = "astohan-lomar-tower:stairs-to-upper-floor";
const COURT: &str = "Южный двор и порт";
const TAVERN: &str = "Таверна «Семь узлов»";
const GALLERY: &str = "Круговая галерея";
const DOME: &str = "Обсерватория";

pub fn on_landing(state: &Value) -> bool {
    state["scene"]["map"]["generator"]["id"] == GENERATOR
}

fn exit(map: &mut TacticalMap, id: &str, x: i64, y: i64, level: i64, label: &str) -> MapResult<()> {
    add_prop(map, &json!({
        "id": id, "assetId": if level > map.level_index { "stairs_up" } else { "stairs_down" },
        "x": x as f64 + 0.5, "y": y as f64 + 0.5, "footprint": [{ "x": x, "y": y }],
        "transition": { "toLevel": level, "label": label }
    }))?;
    Ok(())
}

/// Не подменяем импортированные планы, уже назначенные лестницы и этажи.
pub fn entrance(map: &mut TacticalMap) -> MapResult<()> {
    if map.level_index != 0 || map.generator.id != "authored-tactical-scene" || map.props.iter().any(|p| p.transition.is_some()) {
        return Ok(());
    }
    match map.tileset_id.as_str() {
        "authored-tactical:astohan-stormberg:v1" if map.location_id == CASTLE && map.prop(GATE).is_none() && cell_passable(map, 11, 16) => {
            exit(map, GATE, 11, 16, -1, COURT)?;
        }
        "authored-tactical:astohan-lomar-tower:v1" if map.location_id == TOWER => {
            if let Some(prop) = map.props.iter_mut().find(|p| p.id == STAIR && p.asset_id == "stairs_up") {
                prop.transition = Some(PropTransition { to_level: 1, label: GALLERY.into() });
                prop.interactive = true;
            }
        }
        _ => {}
    }
    Ok(())
}

pub fn is_passage(map: &TacticalMap, prop: &str) -> bool {
    map.generator.id == GENERATOR || (map.generator.id == "authored-tactical-scene" &&
        matches!((map.location_id.as_str(), prop), (CASTLE, GATE) | (TOWER, STAIR)))
}

// Центры свободных клеток демо с учётом радиуса героя. Пробел — за
// границей пола, # — мебель, парапет или лестничный колодец. Точка
// прибытия у основания лестницы всегда остаётся проходимой.
const SOUTH: &[&str] = &[
    ".##......##. ",
    ".#.......... ",
    "............ ",
    "..........## ",
    "#.........## ",
    " ###......## ",
    " ###......## ",
    " ###.......# ",
    "#..........#.",
    ".............",
    "..........#..",
    "..........#. ",
    "............ ",
];
const HALL: &[&str] = &[
    "##.####.######",
    "..............",
    "...#....#####.",
    "..###.........",
    "...#..........",
    "..............",
    "..........#...",
    "...#.....###..",
    "..###.....#...",
    "...#..........",
    "..............",
    "##..........##",
];
const RING: &[&str] = &[
    "   ..#..   ",
    "  ...#...  ",
    " ......... ",
    "...........",
    "#.........#",
    "#...###...#",
    "#.........#",
    "...........",
    " ......... ",
    "  ...#...  ",
    "   ..#..   ",
];
const SKY: &[&str] = &[
    "   .#.   ",
    " ...#... ",
    " ....... ",
    "...###...",
    "...###...",
    "...###...",
    " ....... ",
    " ....... ",
    "   ...   ",
];

pub fn build(location: &str, level: i64) -> MapResult<Option<TacticalMap>> {
    let (layout, label, name, material) = match (location, level) {
        (CASTLE, -1) => (SOUTH, COURT, "south-court", "stone"),
        (CASTLE, -2) => (HALL, TAVERN, "seven-knots", "wood"),
        (TOWER, 1) => (RING, GALLERY, "lomar-gallery", "wood"),
        (TOWER, 2) => (SKY, DOME, "lomar-observatory", "marble"),
        _ => return Ok(None),
    };
    let exterior = name == "south-court";
    let key = format!("astohan-landing:{name}:v1");
    let mut map = create_tactical_map(&TacticalMapOptions {
        width: layout[0].len() as i64, height: layout.len() as i64, location_id: location,
        level_index: level, level_label: label, seed: &key, tileset_id: &key,
        generator: Some((GENERATOR, "1")), theme: if exterior { "city" } else { "building" },
        ..Default::default()
    })?;
    add_zone(&mut map, &json!({
        "id": name, "label": label, "kind": if exterior { "exterior" } else { "interior" },
        "material": material, "lightLevel": "bright"
    }))?;
    for (y, row) in layout.iter().enumerate() {
        for (x, byte) in row.bytes().enumerate().filter(|(_, b)| *b != b' ') {
            set_cell(&mut map, x as i64, y as i64, &CellPatch {
                passable: Some(byte == b'.'), material: Some(material), zone: Some(name), ..Default::default()
            })?;
        }
    }
    match level {
        -1 => {
            exit(&mut map, "stormberg:castle", 5, 0, 0, "Галерея Ареса")?;
            exit(&mut map, "stormberg:tavern", 0, 3, -2, TAVERN)?;
        }
        -2 => exit(&mut map, "stormberg:court", 6, 11, -1, COURT)?,
        1 => {
            exit(&mut map, "lomar:ground", 5, 8, 0, "Прихожая башни")?;
            exit(&mut map, "lomar:dome", 5, 2, 2, DOME)?;
        }
        _ => exit(&mut map, "lomar:gallery", 4, 2, 1, GALLERY)?,
    }
    Ok(Some(map))
}

#[cfg(test)]
mod tests {
    use super::*;
    use sk_tactical::tactical_map::{cells, deserialize_tactical_map, reachable_cells, serialize_tactical_map, validate_tactical_map};

    #[test]
    fn all_exits_and_walkable_cells_are_connected() {
        for (location, index) in [(CASTLE, -1), (CASTLE, -2), (TOWER, 1), (TOWER, 2)] {
            let map = build(location, index).unwrap().unwrap();
            let report = validate_tactical_map(&map);
            assert!(report.ok, "{location} {index}: {:?}", report.errors);
            let restored = deserialize_tactical_map(&serialize_tactical_map(&map).unwrap()).unwrap();
            assert_eq!(restored.props, map.props);
            let count = cells(&map).filter(|cell| cell.passable).count();
            assert_eq!(cells(&map).filter(|cell| cell.revealed).count(), 0);
            for exit in &map.props {
                let at = exit.footprint[0];
                assert_eq!(reachable_cells(&map, at.x, at.y, false, None).len(), count, "{}", exit.id);
                let next = exit.transition.as_ref().unwrap().to_level;
                if next != 0 {
                    let target = build(location, next).unwrap().unwrap();
                    assert!(crate::scene::levels::level_transition_back_to(&target, index).is_some());
                }
            }
        }
    }

    #[test]
    fn imported_ground_floor_is_left_alone() {
        let mut map = create_tactical_map(&TacticalMapOptions {
            location_id: CASTLE, width: 24, height: 18, fill: Some(CellPatch { passable: Some(true), ..Default::default() }),
            tileset_id: "authored-tactical:astohan-stormberg:v1", ..Default::default()
        }).unwrap();
        entrance(&mut map).unwrap();
        assert!(map.props.is_empty());
    }
}
