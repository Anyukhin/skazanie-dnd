//! Каменный двор и остов башни. Проломы — разрывы настоящих стен карты.

use std::collections::BTreeSet;

use serde_json::json;
use sk_props::prop_placement::{ensure_prop_access, place_props, ZonePlacementPlan};
use sk_scene_base::asset_registry::asset_by_id;
use sk_tactical::tactical_map::{self as tm, CellPatch, EdgePatch, TacticalMap, TacticalMapOptions, TacticalSpawnPoint};

use super::cave::{area_limits, safe_side, LayoutOptions};
use super::open::asset_prop;
use super::{random_for, Result, DIRS};

#[derive(Clone, Copy, PartialEq, Eq)]
enum Ground {
    Field,
    Court,
    Tower,
}

struct Footprint {
    left: i64,
    right: i64,
    top: i64,
    bottom: i64,
    chamfer: i64,
}

impl Footprint {
    fn contains(&self, x: i64, y: i64) -> bool {
        let dx = (x - self.left).min(self.right - x);
        let dy = (y - self.top).min(self.bottom - y);
        dx >= 0 && dy >= 0 && dx + dy >= self.chamfer
    }
}

pub(super) fn build_ruins(options: &LayoutOptions<'_>, climate: &str) -> Result<TacticalMap> {
    let area = area_limits();
    let width = safe_side(options.width, 22, area.max_width);
    let height = safe_side(options.height, 20, area.max_height);
    let seed = options.seed;
    let mut random = random_for(&format!("masonry:{seed}"));
    let mut roll = |limit: i64| (random() * limit as f64).floor() as i64;
    let court = Footprint {
        left: width / 5 + roll(2),
        right: width - width / 6 - 2 - roll(2),
        top: height / 7 + roll(2),
        bottom: height - height / 7 - 2 - roll(2),
        chamfer: 1 + roll(2),
    };
    let entry_y = height / 2 - 1 + roll(3);
    let tower = Footprint {
        left: court.left + (court.right - court.left) / 2 + roll(2),
        right: court.right - 1,
        top: court.top + 1 + roll(2),
        bottom: entry_y + 3 + roll(2),
        chamfer: 1,
    };
    let flank_x = court.left + 2 + roll(3);
    let flank_breach = 1 + roll(2);
    let far_y = entry_y - 1 - roll(2);
    let mirror = roll(2) == 0;
    let map_y = |y: i64| if mirror { height - 1 - y } else { y };
    let ground = |x: i64, y: i64| {
        if tower.contains(x, y) {
            Ground::Tower
        } else if court.contains(x, y) {
            Ground::Court
        } else {
            Ground::Field
        }
    };
    // Западная тропа ведёт через два пролома, боковая — во двор.
    // С восточного края есть отдельный вход прямо в остов.
    let approach = |x: i64, y: i64| {
        ((y - entry_y).abs() <= 1 && x <= tower.right - 2)
            || ((x - flank_x).abs() <= 1 && y <= entry_y)
            || ((y - far_y).abs() <= 1 && x >= tower.right - 2)
    };
    let terrain = match climate {
        "arid" => "sand",
        "cold" => "ice",
        "wetland" => "earth",
        _ => "grass",
    };
    let mut map = tm::create_tactical_map(&TacticalMapOptions {
        width,
        height,
        location_id: options.location_id,
        seed,
        generator: Some(("theme-ruins", "1")),
        theme: "ruins",
        ..TacticalMapOptions::default()
    })?;
    for (id, label, material) in [
        ("field", "Подступы", terrain),
        ("square", "Двор между стенами", terrain),
        ("ruin-tower", "Остов башни", "stone"),
        ("path", "", "earth"),
    ] {
        tm::add_zone(&mut map, &json!({ "id": id, "kind": "exterior", "label": label, "material": material, "wall": "fortress", "lightLevel": "bright" }))?;
    }

    let mut rubble_candidates = BTreeSet::new();
    let wall = EdgePatch { kind: Some("wall"), blocks_move: Some(true), blocks_sight: Some(true), cover: Some("three_quarters"), door_id: None };
    for y in 0..height {
        for x in 0..width {
            let local = ground(x, y);
            let path = approach(x, y);
            let variant = tm::floor_variant_at(seed, x, y, tm::FLOOR_VARIANTS);
            let court_rim = local == Ground::Court && DIRS.iter().any(|(dx, dy)| ground(x + dx, y + dy) != local);
            let worn_paving = local == Ground::Court && y >= court.bottom - 2 && x >= court.left + 3 && variant != 0;
            let stone = local == Ground::Tower || court_rim || worn_paving;
            let (zone, material) = if path {
                ("path", if stone { "stone" } else { "earth" })
            } else {
                match local {
                    Ground::Field => ("field", terrain),
                    Ground::Court => ("square", if stone { "stone" } else { terrain }),
                    Ground::Tower => ("ruin-tower", "stone"),
                }
            };
            tm::set_cell(&mut map, x, map_y(y), &CellPatch {
                zone: Some(zone), material: Some(material), passable: Some(true),
                revealed: Some(true), variant: Some(i64::from(variant)), ..CellPatch::default()
            })?;
            for (nx, ny) in [(x + 1, y), (x, y + 1)] {
                if nx >= width || ny >= height || local == ground(nx, ny) {
                    continue;
                }
                let outer_west = x == court.left - 1 && nx == court.left;
                let outer_north = y == court.top - 1 && ny == court.top;
                let far_east = nx > x && (x == tower.right || x == court.right);
                let inner_west = x == tower.left - 1 && nx == tower.left;
                let breach = (outer_west || inner_west) && (y - entry_y).abs() <= 2
                    || outer_north && (x - flank_x).abs() <= flank_breach
                    || far_east && (y - far_y).abs() <= 1;
                if !breach {
                    tm::set_edge(&mut map, x, map_y(y), nx, map_y(ny), &wall)?;
                }
                // Кладка рассыпается вдоль стены и у краёв проломов. Полоса
                // подхода остаётся свободной от предметов и щебня.
                if breach || roll(6) == 0 {
                    for point in [(x, y), (nx, ny), (x - 1, y), (nx + 1, ny)] {
                        if point.0 > 0 && point.0 < width - 1 && !approach(point.0, point.1) {
                            rubble_candidates.insert(point);
                        }
                    }
                }
            }
        }
    }
    for (index, (x, y)) in rubble_candidates.into_iter().enumerate() {
        tm::set_cell(&mut map, x, map_y(y), &CellPatch { surface: Some("rubble"), move_cost: Some(2.0), ..CellPatch::default() })?;
        if index % 3 != 0 {
            continue;
        }
        let id = ["rubble_heap", "rock_small", "mossy_rock", "scree"][index / 3 % 4];
        let y = map_y(y);
        let repeated_nearby = map.props.iter().any(|prop| {
            prop.asset_id == id && (prop.x.floor() as i64 - x).abs() <= 1 && (prop.y.floor() as i64 - y).abs() <= 1
        });
        if let Some(asset) = asset_by_id(id).filter(|_| !repeated_nearby) {
            let footprint = [(x, y)];
            let footprint = if asset.base_footprint.w > 0.0 { footprint.as_slice() } else { &[] };
            let prop = asset_prop(
                &format!("ruins-debris-{index}"), asset, x as f64 + 0.5, y as f64 + 0.5,
                roll(4) as f64 * 90.0, 0.85 + roll(4) as f64 * 0.1, footprint,
            );
            tm::add_prop(&mut map, &prop)?;
        }
    }
    map.spawn_points.push(TacticalSpawnPoint { id: "party".into(), role: "party".into(), x: 0, y: map_y(entry_y) });
    map.spawn_points.push(TacticalSpawnPoint { id: "enemy".into(), role: "enemy".into(), x: tower.right - 3, y: map_y(entry_y) });

    let vegetation: &[&str] = match climate {
        "arid" => &["dead_scrub", "cactus_cluster", "tree_dead"],
        "cold" => &["tree_pine", "tree_spruce", "snowy_boulder"],
        "wetland" => &["bush", "tree_dead", "fallen_log"],
        _ => &["tree_oak", "tree_birch", "tree_stump", "bush", "fern"],
    };
    let props = ZonePlacementPlan::from_json(&json!({ "zoneId": "field", "theme": "forest", "extraThemes": ["desert", "winter", "swamp"], "require": vegetation, "density": 0 }));
    if let Some(props) = props {
        let limit = map.props.len() as i64 + vegetation.len() as i64;
        place_props(&mut map, &format!("{seed}:rim"), &[props], limit)?;
    }
    ensure_prop_access(&mut map);
    Ok(map)
}
