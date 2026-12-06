//! Берега, тропы и группы растительности для новых открытых карт.

use super::{asset_prop, decal_prop, near_party_entrance, prop_cells, random_for, tm, v8math, Cell, EdgeKind, MapResult, OpenLayout, TacticalMap, TerrainCell, TerrainCells, TerrainPatch};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashSet};

pub(super) struct WaterfrontOptions<'a> {
    pub seed: &'a str,
    pub theme: &'a Value,
    pub entrance_y: i64,
    pub river: bool,
    pub trail_y: &'a dyn Fn(i64) -> i64,
    pub on_road_at: &'a dyn Fn(i64, i64) -> bool,
}

/// Неровная котловина с пологими заливами и крутыми мысами. Глубокая вода
/// и отмель сохраняют один уровень, берег остаётся проходимым.
pub(super) fn shape_waterfront(map: &mut TacticalMap, terrain: &mut TerrainCells, options: &WaterfrontOptions<'_>) -> MapResult<HashSet<Cell>> {
    let theme = options.theme;
    let wetland = theme["wetland"] == true;
    let cold = theme["material"] == "ice";
    let large_lake = theme["largeLake"] == true;
    let ford = options.river && theme["ford"] == true;
    let (map_width, map_height) = (map.width, map.height);
    let width = map_width as f64;
    let height = map_height as f64;
    let short_side = width.min(height);
    let mut random = random_for(&format!("waterfront:{}", options.seed));
    let phase = random() * std::f64::consts::TAU;
    let width_taper = if large_lake { 0.21 } else { 0.18 } + random() * 0.032;
    let rx = width * width_taper;
    let ry = height * (if wetland { 0.26 } else { 0.24 } + random() * 0.04);
    let cx = width * (0.57 + random() * 0.045);
    let cy = (height * 0.49 + (random() - 0.5) * height * 0.1).round();
    let bearing = |x: i64, y: i64| v8math::atan2((y as f64 - cy) / ry, (x as f64 - cx) / rx);
    let depth = |x: i64, y: i64| {
        if options.river {
            let t = y as f64 / height;
            let axis = width * 0.5 + width * 0.15 * v8math::sin(t * 4.7 + phase) + width * 0.036 * v8math::sin(t * 11.0 + phase);
            let half = (short_side * (0.125 + 0.03 * v8math::sin(t * 8.0 + phase))).max(1.7);
            return half - (x as f64 - axis).abs();
        }
        let dx = (x as f64 - cx) / rx;
        let dy = (y as f64 - cy) / ry;
        let a = bearing(x, y);
        let rim = 1.0 + 0.16 * v8math::sin(a * 2.0 + phase) + 0.13 * v8math::sin(a * 3.0 - phase) + 0.05 * v8math::sin(a * 5.0 + phase);
        let lake_depth = (rim - v8math::hypot(dx, dy)) * rx.min(ry);
        let margin = x.min(map_width - 1 - x).min(y).min(map_height - 1 - y);
        lake_depth.min(margin as f64 - 1.5)
    };
    let shelf = |x: i64, y: i64| {
        let angle = if options.river { y as f64 / height * 8.0 + (x as f64 / width - 0.5) * 4.0 } else { bearing(x, y) };
        let bend = 0.95 + 0.70 * v8math::cos(angle * 2.0 + phase) + 0.26 * v8math::sin(angle * 3.0 - phase);
        let width = (bend * if wetland { 1.45 } else { 1.0 } * (short_side / 24.0).clamp(0.75, 1.5)).clamp(0.12, rx.min(ry) * 0.48);
        if ford { width.max(0.9) } else { width }
    };
    let label = if options.river { "Река" } else if large_lake { "Озеро" } else { "Пруд" };
    let shore = if cold || wetland { "earth" } else { "sand" };
    tm::add_zone(map, &json!({ "id": "water", "kind": "exterior", "label": label, "floor": options.river.then_some("river"), "lightLevel": "bright" }))?;
    tm::add_zone(map, &json!({ "id": "shallows", "kind": "exterior", "label": "Отмель", "floor": "shallows", "lightLevel": "bright" }))?;
    tm::add_zone(map, &json!({ "id": "shore", "kind": "exterior", "label": "Берег", "material": shore, "lightLevel": "bright" }))?;
    let crossing = if options.river {
        let material = if ford { "sand" } else { theme["bridgeMaterial"].as_str().unwrap_or("wood") };
        let floor = if ford { "shallows" } else if material == "wood" { "dock" } else { "cobble" };
        tm::add_zone(map, &json!({
            "id": "crossing", "kind": "exterior", "label": if ford { "Брод" } else { "Мост" },
            "material": material, "floor": floor, "lightLevel": "bright"
        }))?;
        Some(material)
    } else {
        tm::add_zone(map, &json!({ "id": "square", "kind": "exterior", "label": "Береговая поляна", "material": "earth", "lightLevel": "bright" }))?;
        None
    };
    // Просвет у воды продолжает входную тропу. Дальше берега обходятся
    // по обеим сторонам водоёма, а переход через реку остаётся на дороге.
    let shore_y = cy as i64;
    let shore_x = (5..map.width).find(|x| depth(*x, shore_y) >= 0.0).unwrap_or(map.width / 2);
    let glade_x = (shore_x - 3).max(4);
    let mut lake_bank = BTreeSet::new();
    if !options.river {
        let water: HashSet<Cell> = terrain.keys().copied().filter(|&(x, y)| depth(x, y) >= 0.0).collect();
        // Соседи по диагонали замыкают углы берега, чтобы их можно было обойти обычным шагом.
        for &(x, y) in &water {
            for dy in -1..=1 {
                for dx in -1..=1 {
                    let next = (x + dx, y + dy);
                    if !water.contains(&next) {
                        lake_bank.insert(next);
                    }
                }
            }
        }
        for &(x, y) in &lake_bank {
            terrain.entry((x, y)).or_insert_with(|| TerrainCell { x, y, patch: TerrainPatch { revealed: true, ..TerrainPatch::default() } });
        }
    }
    let mut paths = HashSet::new();
    for cell in terrain.values_mut() {
        let (x, y) = (cell.x, cell.y);
        let patch = &mut cell.patch;
        let d = depth(x, y);
        let shallows = shelf(x, y);
        let bank = if cold || wetland || theme["material"] == "sand" {
            shore
        } else if shallows < 0.64 {
            "earth"
        } else if shallows > 1.0 {
            "sand"
        } else {
            theme["material"].as_str().unwrap_or("grass")
        };
        if let Some(material) = crossing.filter(|_| d >= -0.75 && (y - (options.trail_y)(x)).abs() <= 1) {
            patch.passable = true;
            patch.zone = "crossing".into();
            patch.surface = Some(if ford { "water" } else { "none" }.into());
            patch.material = Some(material.into());
            patch.move_cost = if ford { 2.0 } else { 1.0 };
        } else if d >= 0.0 {
            patch.passable = false;
            patch.zone = if d < shallows { "shallows" } else { "water" }.into();
            patch.surface = Some("water".into());
            patch.material = Some(bank.into());
        } else if lake_bank.contains(&(x, y)) {
            paths.insert((x, y));
            patch.passable = true;
            patch.zone = "shore".into();
            patch.material = Some(bank.into());
            patch.surface = Some("none".into());
            patch.move_cost = 1.0;
        } else if patch.passable && !(options.on_road_at)(x, y) {
            let glade = !options.river && (x - glade_x).abs() <= 2 && (y - shore_y).abs() <= 2 && d < -0.9;
            let apron = (x as f64 / glade_x as f64).clamp(0.0, 1.0);
            let approach_y = options.entrance_y + ((shore_y - options.entrance_y) as f64 * apron).round() as i64;
            let approach = !options.river && x <= glade_x && (y - approach_y).abs() <= 1;
            if glade || approach {
                paths.insert((x, y));
                patch.material = Some("earth".into());
                patch.zone = if glade { "square" } else { "path" }.into();
                patch.surface = Some("none".into());
                patch.move_cost = 1.0;
            } else if d >= -0.65 - shallows * 0.65 {
                patch.zone = "shore".into();
                patch.material = Some(bank.into());
                if wetland && v8math::sin(y as f64 * 0.45 + x as f64 * 0.32 + phase) > 0.15 {
                    patch.surface = Some("mud".into());
                    patch.move_cost = 2.0;
                }
            }
        }
    }
    if !options.river {
        tm::add_zone(map, &json!({ "id": "path", "kind": "exterior", "label": "Тропа", "material": "earth", "lightLevel": "bright" }))?;
    }
    Ok(paths)
}

/// Группы природного реквизита оставляют открытые просветы, а на оазисе
/// живая растительность держится около воды. Предметы с физическим следом
/// получают клетки по реестру и не занимают тропу или площадку.
pub(crate) fn dress_natural_ground(map: &mut TacticalMap, layout: &OpenLayout, seed: &str, theme: &Value, density: &str, named_trees: &[&str]) -> MapResult<()> {
    let arid = theme["material"] == "sand";
    let cold = theme["material"] == "ice";
    let wetland = theme["wetland"] == true;
    let forest = theme["id"] == "forest";
    let woodland = forest && !arid && !cold && !wetland;
    let mut random = random_for(&format!("groves:{seed}"));
    let cells: Vec<Cell> = (0..map.height).flat_map(|y| (0..map.width).map(move |x| (x, y))).collect();
    let mut shore = Vec::new();
    let mut field = Vec::new();
    for &(x, y) in &cells {
        let Some(cell) = tm::cell_at(map, x, y).filter(|cell| cell.passable) else { continue };
        match cell.zone {
            "shore" => shore.push((x, y)),
            "field" if !near_party_entrance(map, Some(layout), x, y, 0) && !layout.road.contains(&(x, y)) => field.push((x, y)),
            _ => {}
        }
    }
    let mut woodland_groups: [&[&str]; 3] = [
        &["tree_spruce", "tree_spruce", "tree_spruce", "fern", "leaf_litter", "mossy_rock"],
        &["tree_birch", "tree_birch", "tree_birch", "bush", "clover_patch", "fern"],
        &["tree_oak", "tree_oak", "fallen_log", "bush", "leaf_litter", "fern"],
    ];
    woodland_groups.sort_by_key(|palette| !named_trees.contains(&palette[0]));
    let land_groups: &[&[&str]] = if woodland {
        &woodland_groups
    } else if arid {
        &[&["tree_dead", "desert_boulders", "rock_small", "dead_scrub"], &["cactus_cluster", "dead_scrub", "sand_dune", "pebbles"]]
    } else if cold {
        &[&["tree_spruce", "tree_pine", "snowdrift"], &["snowy_boulder", "snowdrift", "tree_dead"]]
    } else if wetland {
        &[&["tree_dead", "rotten_log", "peat_mound"], &["mangrove_roots", "reed_cluster", "fern", "mud_patch"]]
    } else {
        &[&["tree_oak", "tree_birch", "bush", "fern"], &["boulder", "mossy_rock", "fallen_log", "leaf_litter"]]
    };
    let bank_groups: &[&[&str]] = if arid {
        &[&["shrub", "bush", "grass_tuft", "fern", "clover_patch"], &["bush", "reed_cluster", "flowers", "river_rocks"]]
    } else if cold {
        &[&["snowy_boulder", "river_rocks", "snowdrift"]]
    } else if wetland {
        &[&["reed_cluster", "reeds", "fern", "peat_mound"], &["mangrove_roots", "reeds", "river_rocks"]]
    } else {
        &[&["reed_cluster", "reeds", "grass_tuft", "river_rocks"], &["tree_birch", "mossy_rock", "fern", "river_rocks"]]
    };
    let mut occupied = prop_cells(map).0;
    let mut anchors = Vec::<Cell>::new();
    let size = (map.width * map.height / 175).clamp(2, 15);
    let land_count = (size + i64::from(forest) + match density { "dense" => 2, "sparse" => -1, _ => 0 }).max(2).max(named_trees.len() as i64);
    let clear_edge = |map: &TacticalMap, x, y, nx, ny| {
        tm::edge_between(map, x, y, nx, ny).ok().flatten().is_none_or(|edge| !matches!(edge.kind, EdgeKind::Wall | EdgeKind::Window | EdgeKind::Door))
    };
    for (spots, groups, count, beside_water) in [(&shore, bank_groups, (shore.len() as i64 / 15).clamp(2, 12), true), (&field, land_groups, land_count, false)] {
        if spots.is_empty() {
            continue;
        }
        for index in 0..count {
            let start = (random() * spots.len() as f64) as usize;
            let mut candidates = spots[start..].iter().chain(&spots[..start]);
            let Some(&(ax, ay)) = candidates.find(|&&(x, y)| {
                let inside = !woodland || beside_water || (3..map.width - 3).contains(&x) && (3..map.height - 3).contains(&y);
                inside && anchors.iter().all(|&(ax, ay)| (x - ax).pow(2) + (y - ay).pow(2) >= if beside_water { 14 } else { 34 })
            }) else { break };
            anchors.push((ax, ay));
            let firm_bank = beside_water && !arid && !cold && !wetland && tm::cell_at(map, ax, ay).is_some_and(|cell| cell.material == "earth");
            let palette = if firm_bank { &["river_rocks", "mossy_rock", "rock_small", "fern"][..] } else { groups[index as usize % groups.len()] };
            let tree_grove = woodland && !beside_water;
            let radius = if tree_grove { 18 } else { 10 };
            let mut candidates: Vec<Cell> = cells.iter().copied().filter(|(x, y)| (x - ax).pow(2) + (y - ay).pow(2) <= radius).collect();
            candidates = super::shuffled(&candidates, &mut random);
            if tree_grove {
                candidates.sort_by_key(|&(x, y)| ((x - ax).pow(2) + (y - ay).pow(2)) / 4);
            }
            for (slot, &id) in palette.iter().enumerate() {
                let Some(asset) = super::asset_by_id(id) else { continue };
                let w = asset.base_footprint.w.ceil() as i64;
                let h = asset.base_footprint.h.ceil() as i64;
                let growing = |x, y| {
                    x > 0 && x < map.width - 1 && y > 0 && y < map.height - 1
                        && !occupied.contains(&(x, y)) && !near_party_entrance(map, Some(layout), x, y, 0)
                        && tm::cell_at(map, x, y).is_some_and(|cell| {
                            let on_bank = beside_water && cell.zone == "shore";
                            cell.passable && cell.move_cost <= 2 && (on_bank || cell.zone == "field")
                                && (!layout.road.contains(&(x, y)) || on_bank && !asset.blocks_move)
                        })
                };
                let Some((x, y)) = candidates.iter().copied().find(|&(x, y)| {
                    growing(x, y) && (0..h).all(|dy| (0..w).all(|dx| {
                        let (px, py) = (x + dx, y + dy);
                        growing(px, py)
                            && (dx == 0 || clear_edge(map, px, py, px - 1, py))
                            && (dy == 0 || clear_edge(map, px, py, px, py - 1))
                    }))
                        && map.props.iter().filter(|prop| prop.asset_id == id).all(|prop| {
                            let dx = (prop.x.floor() as i64 - (x + w / 2)).abs();
                            let dy = (prop.y.floor() as i64 - (y + h / 2)).abs();
                            dx.max(dy) > w.max(h).max(1)
                        })
                }) else { continue };
                let rotation = (random() * 8.0).floor() * 45.0;
                let scale = asset.scale_range.min + random() * (asset.scale_range.max - asset.scale_range.min);
                let id = format!("grove-{}-{slot}", anchors.len());
                if w == 0 || h == 0 {
                    tm::add_prop(map, &decal_prop(&id, &asset.id, x as f64 + 0.2 + random() * 0.6, y as f64 + 0.2 + random() * 0.6, rotation, scale))?;
                    occupied.insert((x, y));
                } else {
                    let footprint: Vec<Cell> = (0..h).flat_map(|dy| (0..w).map(move |dx| (x + dx, y + dy))).collect();
                    // Для прямоугольных моделей сохраняем совпадение следа и поворота.
                    let rotation = if w == h { rotation } else { (rotation / 180.0).floor() * 180.0 };
                    tm::add_prop(map, &asset_prop(&id, asset, x as f64 + w as f64 / 2.0, y as f64 + h as f64 / 2.0, rotation, scale, &footprint))?;
                    occupied.extend(footprint);
                }
            }
            if tree_grove {
                for &(x, y) in &candidates {
                    let distance = (x - ax).pow(2) + (y - ay).pow(2);
                    if distance <= 8 && !layout.road.contains(&(x, y)) && tm::cell_at(map, x, y).is_some_and(|cell| {
                        cell.passable && cell.zone == "field" && (distance <= 4 || cell.variant != 0)
                    }) {
                        tm::set_cell(map, x, y, &tm::CellPatch { material: Some("earth"), ..Default::default() })?;
                    }
                }
            }
        }
    }
    Ok(())
}
