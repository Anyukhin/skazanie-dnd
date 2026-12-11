//! Берега, тропы и группы растительности для новых открытых карт.

use super::{asset_prop, decal_prop, near_party_entrance, prop_cells, random_for, tm, v8math, Cell, EdgeKind, MapResult, OpenLayout, TacticalMap, TerrainCell, TerrainCells, TerrainPatch};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashSet};

use super::super::dress::Dresser;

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
    // Упомянутые в описании камни встречаются и вдали от берега.
    let rock = if theme["rockyGround"] == true { "rock_small" } else { "mossy_rock" };
    let mut woodland_groups: [&[&str]; 3] = [
        &["tree_spruce", "tree_spruce", "tree_spruce", "fern", "leaf_litter", rock],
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
        &[&["reed_cluster", "reeds", "flowers", "river_rocks"], &["tree_birch", "mossy_rock", "fern", "flowers"]]
    };
    let mut occupied = prop_cells(map).0;
    let mut anchors = Vec::<Cell>::new();
    let size = (map.width * map.height / 175).clamp(2, 15);
    let land_count = (size + if woodland { 3 } else { i64::from(forest) } + match density { "dense" => 2, "sparse" => -1, _ => 0 }).max(2).max(named_trees.len() as i64);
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
                    // Земля только под самой кроной: широкие пятна рвали
                    // лес на заплаты и спорили с тропой.
                    if distance <= 2 && !layout.road.contains(&(x, y)) && tm::cell_at(map, x, y).is_some_and(|cell| {
                        cell.passable && cell.zone == "field" && (distance <= 1 || cell.variant != 0)
                    }) {
                        tm::set_cell(map, x, y, &tm::CellPatch { material: Some("earth"), ..Default::default() })?;
                    }
                }
            }
        }
    }
    if woodland {
        tree_ring(map, layout, seed, named_trees, &mut occupied)?;
    }
    Ok(())
}

/// Место на лесной поляне, к которому ведёт тропа: стоянка (кострище,
/// навес, лежанки, дрова, бревно-скамья) или святилище (камень с подношением
/// в кругу валунов). Тропа через поляну остаётся свободной; по краю поляны —
/// одно-два укрытия.
pub(crate) fn place_woodland_feature(map: &mut TacticalMap, layout: &OpenLayout, seed: &str, kind: &str) -> MapResult<()> {
    let mut random = random_for(&format!("woodland-feature:{kind}:{seed}"));
    let glade: Vec<Cell> = (0..map.height)
        .flat_map(|y| (0..map.width).map(move |x| (x, y)))
        .filter(|&(x, y)| tm::cell_at(map, x, y).is_some_and(|cell| cell.passable && cell.zone == "square"))
        .collect();
    if glade.len() < 9 {
        return Ok(());
    }
    let glade_set: HashSet<Cell> = glade.iter().copied().collect();
    let trail: HashSet<Cell> = glade.iter().copied().filter(|&(x, y)| tm::cell_at(map, x, y).is_some_and(|cell| cell.material == "earth")).collect();
    let n = glade.len() as f64;
    let centre = (glade.iter().map(|c| c.0 as f64).sum::<f64>() / n, glade.iter().map(|c| c.1 as f64).sum::<f64>() / n);
    let mut occupied = prop_cells(map).0;
    // Предмет — на клетках поляны вне тропы, ближе к нужному расстоянию от
    // точки; плоские вещи следа не имеют.
    let mut place_random = random_for(&format!("woodland-place:{kind}:{seed}"));
    let mut put = |map: &mut TacticalMap, occupied: &mut HashSet<Cell>, id: &str, around: (f64, f64), distance: f64, state: Option<&str>| -> MapResult<Option<Cell>> {
        let Some(asset) = super::asset_by_id(id) else { return Ok(None) };
        let w = asset.base_footprint.w.ceil() as i64;
        let h = asset.base_footprint.h.ceil() as i64;
        let mut spots = glade.clone();
        spots.sort_by(|a, b| {
            let key = |c: &Cell| ((v8math::hypot(c.0 as f64 + 0.5 - around.0, c.1 as f64 + 0.5 - around.1) - distance).abs() * 4.0).round() as i64;
            key(a).cmp(&key(b))
        });
        let free = |occupied: &HashSet<Cell>, cell: Cell| glade_set.contains(&cell) && !trail.contains(&cell) && !occupied.contains(&cell) && !near_party_entrance(map, Some(layout), cell.0, cell.1, 0);
        let start = (place_random() * 3.0) as usize;
        let ordered: Vec<Cell> = spots.iter().skip(start.min(spots.len().saturating_sub(1))).chain(spots.iter().take(start)).copied().collect();
        // Одинаковые вещи вплотную не встают: камни круга и лежанки — порознь.
        let same_beside = |x: i64, y: i64| map.props.iter().filter(|prop| prop.asset_id == id).any(|prop| {
            let cells: Vec<Cell> = if prop.footprint.is_empty() { vec![(prop.x.floor() as i64, prop.y.floor() as i64)] } else { prop.footprint.iter().map(|point| (point.x, point.y)).collect() };
            cells.iter().any(|&(px, py)| px >= x - 1 && px <= x + w.max(1) && py >= y - 1 && py <= y + h.max(1))
        });
        let Some((x, y)) = ordered.into_iter().find(|&(x, y)| !same_beside(x, y) && (0..h.max(1)).all(|dy| (0..w.max(1)).all(|dx| free(occupied, (x + dx, y + dy)) && open_inside(map, x + dx, y + dy, dx, dy)))) else { return Ok(None) };
        let rotation = (place_random() * 4.0).floor() * 90.0;
        let scale = asset.scale_range.min + place_random() * (asset.scale_range.max - asset.scale_range.min);
        let prop_id = format!("woodland-{id}-{x}-{y}");
        let mut prop = if w == 0 || h == 0 {
            occupied.insert((x, y));
            decal_prop(&prop_id, &asset.id, x as f64 + 0.5, y as f64 + 0.5, rotation, scale)
        } else {
            let footprint: Vec<Cell> = (0..h).flat_map(|dy| (0..w).map(move |dx| (x + dx, y + dy))).collect();
            let rotation = if w == h { rotation } else { (rotation / 180.0).floor() * 180.0 };
            occupied.extend(footprint.iter().copied());
            asset_prop(&prop_id, asset, x as f64 + w as f64 / 2.0, y as f64 + h as f64 / 2.0, rotation, scale, &footprint)
        };
        if let (Some(state), Some(object)) = (state, prop.as_object_mut()) {
            object.insert("state".into(), json!(state));
        }
        tm::add_prop(map, &prop)?;
        Ok(Some((x, y)))
    };
    match kind {
        "camp" => {
            // Кострище, если его уже поставила примета или программа сцены, —
            // середина стоянки.
            let fire = map.props.iter().find(|prop| prop.asset_id == "campfire" && glade_set.contains(&(prop.x.floor() as i64, prop.y.floor() as i64))).map(|prop| (prop.x, prop.y));
            let fire = match fire {
                Some(point) => point,
                None => match put(map, &mut occupied, "campfire", centre, 1.5, None)? {
                    Some((x, y)) => (x as f64 + 0.5, y as f64 + 0.5),
                    None => return Ok(()),
                },
            };
            put(map, &mut occupied, "scout_tent", fire, 3.0, None)?;
            put(map, &mut occupied, "bedroll_cluster", fire, 1.5, None)?;
            put(map, &mut occupied, "bedroll_cluster", fire, 1.6, None)?;
            put(map, &mut occupied, "fallen_log", fire, 1.8, None)?;
            put(map, &mut occupied, if random() < 0.5 { "woodpile" } else { "firewood_stack" }, fire, 3.2, None)?;
            // Хозяйство стоянки: котелок у огня, вьюки у навеса, шкура на
            // просушке, колода для колки дров и ящик припасов.
            put(map, &mut occupied, "cauldron", fire, 1.1, None)?;
            put(map, &mut occupied, "sack", fire, 2.7, None)?;
            put(map, &mut occupied, "sack", fire, 2.9, None)?;
            put(map, &mut occupied, if random() < 0.5 { "hide_rug" } else { "wolf_pelt" }, fire, 2.4, None)?;
            put(map, &mut occupied, "tree_stump", fire, 3.6, None)?;
            put(map, &mut occupied, "crate", fire, 3.4, None)?;
        }
        _ => {
            // Святилище: камень с подношением или старый алтарный столб,
            // вокруг — круг валунов с разрывами.
            let Some(heart) = put(map, &mut occupied, if random() < 0.5 { "roadside_shrine" } else { "broken_obelisk" }, centre, 1.2, None)? else { return Ok(()) };
            let heart = (heart.0 as f64 + 0.5, heart.1 as f64 + 0.5);
            put(map, &mut occupied, "ritual_circle", heart, 0.0, None)?;
            put(map, &mut occupied, "flowers", heart, 1.0, None)?;
            let stones = 5 + (random() * 3.0) as i64;
            let turn = random() * std::f64::consts::TAU;
            for index in 0..stones {
                let angle = turn + index as f64 * std::f64::consts::TAU / stones as f64;
                let spot = (heart.0 + 2.6 * v8math::cos(angle), heart.1 + 2.6 * v8math::sin(angle));
                put(map, &mut occupied, if index % 3 == 2 { "arcane_stone" } else { "mossy_rock" }, spot, 0.0, None)?;
            }
        }
    }
    // Укрытие по краю поляны у тропы: валун или поваленный ствол.
    let rim: Vec<Cell> = glade.iter().copied().filter(|&(x, y)| DIRS4.iter().any(|(dx, dy)| !glade_set.contains(&(x + dx, y + dy)))).collect();
    if !rim.is_empty() {
        for id in ["boulder", "fallen_log"] {
            let spot = rim[(random() * rim.len() as f64) as usize % rim.len()];
            put(map, &mut occupied, id, (spot.0 as f64 + 0.5, spot.1 as f64 + 0.5), 0.0, None)?;
        }
    }
    Ok(())
}

/// Предмет в несколько клеток не стоит сквозь стену: между клеткой следа
/// и предыдущей по строке или столбцу нет стены, окна или двери.
fn open_inside(map: &TacticalMap, x: i64, y: i64, dx: i64, dy: i64) -> bool {
    let clear = |nx, ny| tm::edge_between(map, x, y, nx, ny).ok().flatten().is_none_or(|edge| !matches!(edge.kind, EdgeKind::Wall | EdgeKind::Window | EdgeKind::Door));
    (dx == 0 || clear(x - 1, y)) && (dy == 0 || clear(x, y - 1))
}

const DIRS4: [(i64, i64); 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];

/// Кольцо леса: у края карты деревья стоят густо, к середине редеют.
/// Расстояние до края — шаги по проходимым клеткам от глухой или пустой.
fn tree_ring(map: &mut TacticalMap, layout: &OpenLayout, seed: &str, named_trees: &[&str], occupied: &mut HashSet<Cell>) -> MapResult<()> {
    let mut random = random_for(&format!("tree-ring:{seed}"));
    let open = |map: &TacticalMap, x: i64, y: i64| tm::cell_at(map, x, y).is_some_and(|cell| cell.passable);
    let mut depth: std::collections::HashMap<Cell, i64> = std::collections::HashMap::new();
    let mut queue = std::collections::VecDeque::new();
    for y in 0..map.height {
        for x in 0..map.width {
            if open(map, x, y) && [(1, 0), (-1, 0), (0, 1), (0, -1)].iter().any(|(dx, dy)| !open(map, x + dx, y + dy) && !tm::cell_at(map, x + dx, y + dy).is_some_and(|cell| cell.surface == "water")) {
                depth.insert((x, y), 1);
                queue.push_back((x, y));
            }
        }
    }
    while let Some((x, y)) = queue.pop_front() {
        let next_depth = depth[&(x, y)] + 1;
        for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
            let next = (x + dx, y + dy);
            if open(map, next.0, next.1) && !depth.contains_key(&next) {
                depth.insert(next, next_depth);
                queue.push_back(next);
            }
        }
    }
    let mut palette: Vec<&str> = named_trees.to_vec();
    for id in ["tree_spruce", "tree_oak", "tree_birch", "tree_pine"] {
        palette.push(id);
    }
    let mut cells: Vec<Cell> = depth.iter().filter(|(_, d)| **d <= 3).map(|(cell, _)| *cell).collect();
    cells.sort();
    cells = super::shuffled(&cells, &mut random);
    for (x, y) in cells {
        let chance = match depth[&(x, y)] {
            1 => 0.75,
            2 => 0.5,
            _ => 0.15,
        };
        let roll = random();
        let free = |map: &TacticalMap, occupied: &HashSet<Cell>, px: i64, py: i64| {
            px > 0 && px < map.width - 1 && py > 0 && py < map.height - 1
                && !occupied.contains(&(px, py)) && !layout.road.contains(&(px, py)) && !near_party_entrance(map, Some(layout), px, py, 1)
                && tm::cell_at(map, px, py).is_some_and(|cell| cell.passable && cell.zone == "field" && cell.move_cost <= 2)
        };
        if roll >= chance + 0.1 || !free(map, occupied, x, y) {
            continue;
        }
        // Подлесок у подножия кольца — папоротник и куст, без следа.
        // Одинаковые вещи вплотную не ставятся: соседние деревья — разных
        // пород, и аудит не видит кучек одного предмета.
        let choices: &[&str] = if roll >= chance { &["fern", "bush"] } else { &palette };
        let first = (random() * choices.len() as f64) as usize % choices.len();
        let same_beside = |map: &TacticalMap, id: &str| {
            let asset = super::asset_by_id(id);
            let (w, h) = asset.map_or((1, 1), |asset| ((asset.base_footprint.w.ceil() as i64).max(1), (asset.base_footprint.h.ceil() as i64).max(1)));
            map.props.iter().filter(|prop| prop.asset_id == id).any(|prop| {
                let cells: Vec<Cell> = if prop.footprint.is_empty() { vec![(prop.x.floor() as i64, prop.y.floor() as i64)] } else { prop.footprint.iter().map(|point| (point.x, point.y)).collect() };
                cells.iter().any(|&(px, py)| px >= x - 1 && px <= x + w && py >= y - 1 && py <= y + h)
            })
        };
        let Some(id) = (0..choices.len()).map(|step| choices[(first + step) % choices.len()]).find(|id| !same_beside(map, id)) else { continue };
        let Some(asset) = super::asset_by_id(id) else { continue };
        let w = asset.base_footprint.w.ceil() as i64;
        let h = asset.base_footprint.h.ceil() as i64;
        let rotation = (random() * 8.0).floor() * 45.0;
        let scale = asset.scale_range.min + random() * (asset.scale_range.max - asset.scale_range.min);
        let prop_id = format!("ring-{x}-{y}");
        if w == 0 || h == 0 || !asset.blocks_move {
            tm::add_prop(map, &decal_prop(&prop_id, &asset.id, x as f64 + 0.2 + random() * 0.6, y as f64 + 0.2 + random() * 0.6, rotation, scale))?;
            occupied.insert((x, y));
            continue;
        }
        // Крона в две клетки у края ложится той стороной, где есть место.
        let Some((x, y)) = [(x, y), (x - 1, y), (x, y - 1), (x - 1, y - 1)]
            .into_iter()
            .find(|&(x, y)| (0..h).all(|dy| (0..w).all(|dx| free(map, occupied, x + dx, y + dy) && open_inside(map, x + dx, y + dy, dx, dy))))
        else {
            continue;
        };
        let footprint: Vec<Cell> = (0..h).flat_map(|dy| (0..w).map(move |dx| (x + dx, y + dy))).collect();
        // Дерево не встаёт вплотную к другому дереву по стороне: между
        // стволами остаётся просвет, кольцо не становится стеной.
        let touching = footprint.iter().any(|&(px, py)| [(1, 0), (-1, 0), (0, 1), (0, -1)].iter().any(|(dx, dy)| {
            let near = (px + dx, py + dy);
            !footprint.contains(&near) && map.props.iter().any(|prop| prop.blocks_move && prop.footprint.iter().any(|point| (point.x, point.y) == near))
        }));
        if touching && depth.get(&(x, y)).copied().unwrap_or(3) > 2 {
            continue;
        }
        let rotation = if w == h { rotation } else { (rotation / 180.0).floor() * 180.0 };
        // У самого края кроны крупнее и смыкаются, как сплошная стена леса.
        let scale = if depth.get(&(x, y)).copied().unwrap_or(3) <= 2 { (scale * 1.25).max(1.15).min(1.6) } else { scale };
        tm::add_prop(map, &asset_prop(&prop_id, asset, x as f64 + w as f64 / 2.0, y as f64 + h as f64 / 2.0, rotation, scale, &footprint))?;
        occupied.extend(footprint);
    }
    Ok(())
}

/// Лесная мелочь по смыслу: у тропы — укрытия группами (поваленный ствол с
/// валуном и папоротником), у деревьев — пни, на отшибе — грибной круг,
/// папоротник пятнами, у воды — цветы. Тропа, поляна и вход свободны.
pub(crate) fn dress_woodland_floor(map: &mut TacticalMap, layout: &OpenLayout, seed: &str) -> MapResult<()> {
    let mut random = random_for(&format!("woodland-floor:{seed}"));
    let mut dresser = Dresser::outdoors(map, "woodland");
    dresser.reserve(layout.road.iter().copied());
    let entrance: Vec<Cell> = (0..map.height).flat_map(|y| (0..map.width).map(move |x| (x, y))).filter(|&(x, y)| near_party_entrance(map, Some(layout), x, y, 1)).collect();
    dresser.reserve(entrance);
    plant_groves(map, layout, &mut dresser, &mut random)?;
    let zone_is =|map: &TacticalMap, (x, y): Cell, zone: &str| tm::cell_at(map, x, y).is_some_and(|cell| cell.passable && cell.zone == zone && cell.move_cost <= 1);
    let field = |map: &TacticalMap, cell: Cell| zone_is(map, cell, "field");
    let jitter = |random: &mut dyn FnMut() -> f64| (0.25 + random() * 0.5, 0.25 + random() * 0.5);
    // Укрытия у тропы: через семь-девять клеток пути, по очереди с разных сторон.
    let mut trail: Vec<Cell> = layout.road.iter().copied().filter(|&(x, y)| tm::cell_at(map, x, y).is_some_and(|cell| cell.zone == "path" || cell.zone == "field")).collect();
    trail.sort();
    let mut anchors: Vec<Cell> = Vec::new();
    let mut side = if random() < 0.5 { 1 } else { -1 };
    for &(x, y) in &trail {
        if anchors.iter().any(|&(ax, ay)| (ax - x).abs() + (ay - y).abs() < 8) {
            continue;
        }
        side = -side;
        let horizontal = layout.road.contains(&(x + 1, y)) || layout.road.contains(&(x - 1, y));
        let mut placed = false;
        for reach in [2, 3] {
            let (lx, ly) = if horizontal { (x, y + side * reach) } else { (x + side * reach, y) };
            if !(field(map, (lx, ly)) && field(map, if horizontal { (lx + 1, ly) } else { (lx, ly + 1) })) {
                continue;
            }
            let rotation = if horizontal { 0.0 } else { 90.0 };
            if dresser.put(map, "fallen_log", (lx, ly), rotation, 0.95 + random() * 0.15, None)? {
                let (bx, by) = if horizontal { (lx + 2, ly + side) } else { (lx + side, ly + 2) };
                if field(map, (bx, by)) {
                    dresser.put(map, if random() < 0.5 { "boulder" } else { "mossy_rock" }, (bx, by), (random() * 4.0).floor() * 90.0, 0.9 + random() * 0.3, None)?;
                }
                let (fx, fy) = if horizontal { (lx - 1, ly) } else { (lx, ly - 1) };
                if field(map, (fx, fy)) {
                    let offset = jitter(&mut random);
                    dresser.scatter(map, "fern", (fx, fy), offset, (random() * 8.0).floor() * 45.0, 1.0)?;
                }
                placed = true;
                break;
            }
        }
        if placed {
            anchors.push((x, y));
        }
        if anchors.len() >= 4 {
            break;
        }
    }
    let cells: Vec<Cell> = (0..map.height).flat_map(|y| (0..map.width).map(move |x| (x, y))).collect();
    let far_from_trail = |cell: Cell, distance: i64| layout.road.iter().all(|&(rx, ry)| (rx - cell.0).abs().max((ry - cell.1).abs()) >= distance);
    // Пни — у деревьев: здесь рубили.
    let trees: Vec<Cell> = map.props.iter().filter(|prop| prop.asset_id.starts_with("tree_") && prop.blocks_move).map(|prop| (prop.x.floor() as i64, prop.y.floor() as i64)).collect();
    let mut stumps = 0;
    for &(tx, ty) in super::shuffled(&trees, &mut random).iter() {
        if stumps >= 4 {
            break;
        }
        for (dx, dy) in [(2, 1), (-2, 1), (1, -2), (-1, 2)] {
            let cell = (tx + dx, ty + dy);
            if field(map, cell) && dresser.put(map, "tree_stump", cell, (random() * 4.0).floor() * 90.0, 0.85 + random() * 0.3, None)? {
                stumps += 1;
                break;
            }
        }
    }
    // Грибной круг на отшибе.
    let ring: [Cell; 5] = [(2, 0), (1, 2), (-2, 1), (-2, -1), (1, -2)];
    let spots = super::shuffled(&cells.iter().copied().filter(|&cell| field(map, cell) && far_from_trail(cell, 4)).collect::<Vec<_>>(), &mut random);
    for (cx, cy) in spots {
        if !ring.iter().all(|(dx, dy)| field(map, (cx + dx, cy + dy)) && dresser.open(map, &Dresser::taken(map), (cx + dx, cy + dy))) {
            continue;
        }
        for (dx, dy) in ring {
            let offset = jitter(&mut random);
            dresser.scatter(map, "mushroom_cluster", (cx + dx, cy + dy), offset, (random() * 8.0).floor() * 45.0, 0.8 + random() * 0.3)?;
        }
        dresser.scatter(map, "clover_patch", (cx, cy), (0.5, 0.5), 0.0, 1.1)?;
        break;
    }
    // Папоротник пятнами по три-четыре штампа.
    let patch: [(Cell, &str); 4] = [((0, 0), "fern"), ((1, 0), "forest_plant"), ((1, 1), "fern"), ((0, 1), "leaf_litter")];
    let mut patches = 0;
    let spots = super::shuffled(&cells.iter().copied().filter(|&cell| field(map, cell) && far_from_trail(cell, 2)).collect::<Vec<_>>(), &mut random);
    for (cx, cy) in spots {
        if patches >= 4 {
            break;
        }
        let taken = Dresser::taken(map);
        if !patch.iter().all(|((dx, dy), _)| field(map, (cx + dx, cy + dy)) && dresser.open(map, &taken, (cx + dx, cy + dy))) {
            continue;
        }
        for ((dx, dy), asset) in patch {
            let offset = jitter(&mut random);
            dresser.scatter(map, asset, (cx + dx, cy + dy), offset, (random() * 8.0).floor() * 45.0, 0.9 + random() * 0.3)?;
        }
        patches += 1;
    }
    // Цветы у воды.
    let mut shore: Vec<Cell> = cells.iter().copied().filter(|&cell| zone_is(map, cell, "shore")).collect();
    shore = super::shuffled(&shore, &mut random);
    let mut flowers = 0;
    for cell in shore {
        if flowers >= 6 {
            break;
        }
        let offset = jitter(&mut random);
        if dresser.scatter(map, "flowers", cell, offset, (random() * 8.0).floor() * 45.0, 0.9 + random() * 0.3)? {
            flowers += 1;
        }
    }
    // На полянах — трава и цветы: подальше от деревьев и тропы.
    let trunks: Vec<Cell> = map.props.iter().filter(|prop| prop.asset_id.starts_with("tree_")).flat_map(|prop| prop.footprint.iter().map(|point| (point.x, point.y)).collect::<Vec<_>>()).collect();
    let clearing = super::shuffled(
        &cells.iter().copied().filter(|&cell| field(map, cell) && far_from_trail(cell, 2) && trunks.iter().all(|&(tx, ty)| (tx - cell.0).abs().max((ty - cell.1).abs()) >= 2)).collect::<Vec<_>>(),
        &mut random,
    );
    let mut tufts = 0;
    for cell in clearing {
        if tufts >= 10 {
            break;
        }
        let offset = jitter(&mut random);
        if dresser.scatter(map, if tufts % 3 == 2 { "flowers" } else { "grass_tuft" }, cell, offset, (random() * 8.0).floor() * 45.0, 0.9 + random() * 0.3)? {
            tufts += 1;
        }
    }
    Ok(())
}

/// Доля суши под непроходимым: глухие клетки и вещи, мешающие шагу.
fn blocked_share(map: &TacticalMap) -> f64 {
    let blocked: HashSet<Cell> = map.props.iter().filter(|prop| prop.blocks_move && prop.mount.is_none()).flat_map(|prop| prop.footprint.iter().map(|point| (point.x, point.y))).collect();
    let land: Vec<tm::TacticalCell> = tm::cells(map).filter(|cell| cell.surface != "water").collect();
    let solid = land.iter().filter(|cell| !cell.passable || blocked.contains(&(cell.x, cell.y))).count();
    solid as f64 / land.len().max(1) as f64
}

/// Рощи: деревья разных пород вплотную по четыре–восемь стволов, вытянутые
/// полосой. Каждая встаёт посреди самого большого пустого луга, так что лес
/// делится на поляны, а между рощами и у тропы остаются проходы. Внутри
/// рощи — подлесок. Досягаемость держит `Dresser::put`.
fn plant_groves(map: &mut TacticalMap, layout: &OpenLayout, dresser: &mut Dresser, random: &mut dyn FnMut() -> f64) -> MapResult<()> {
    let near_road = |cell: Cell, distance: i64| layout.road.iter().any(|&(rx, ry)| (rx - cell.0).abs().max((ry - cell.1).abs()) <= distance);
    let ground = |map: &TacticalMap, (x, y): Cell| {
        x > 0 && y > 0 && x < map.width - 1 && y < map.height - 1 && tm::cell_at(map, x, y).is_some_and(|cell| cell.passable && cell.zone == "field" && cell.move_cost <= 1)
    };
    let palettes: [[&str; 4]; 3] = [["tree_oak", "tree_birch", "tree_spruce", "tree_birch"], ["tree_spruce", "tree_pine", "tree_birch", "tree_oak"], ["tree_pine", "tree_oak", "tree_birch", "tree_spruce"]];
    let directions: [Cell; 4] = [(1, 0), (0, 1), (1, 1), (1, -1)];
    for grove in 0..6 {
        if blocked_share(map) >= 0.27 {
            break;
        }
        // Расстояние до ближайшего препятствия, тропы, воды или края.
        let taken = Dresser::taken(map);
        let blocked: HashSet<Cell> = map.props.iter().filter(|prop| prop.blocks_move).flat_map(|prop| prop.footprint.iter().map(|point| (point.x, point.y))).collect();
        let mut distance: std::collections::HashMap<Cell, i64> = std::collections::HashMap::new();
        let mut queue = std::collections::VecDeque::new();
        for y in 0..map.height {
            for x in 0..map.width {
                let free = ground(map, (x, y)) && !blocked.contains(&(x, y)) && !near_road((x, y), 1);
                if !free {
                    distance.insert((x, y), 0);
                    queue.push_back((x, y));
                }
            }
        }
        while let Some((x, y)) = queue.pop_front() {
            let next = distance[&(x, y)] + 1;
            for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                let cell = (x + dx, y + dy);
                if cell.0 >= 0 && cell.1 >= 0 && cell.0 < map.width && cell.1 < map.height && !distance.contains_key(&cell) {
                    distance.insert(cell, next);
                    queue.push_back(cell);
                }
            }
        }
        let mut roomy: Vec<(Cell, i64)> = distance.iter().filter(|(_, d)| **d >= 3).map(|(&cell, &d)| (cell, d)).collect();
        roomy.sort();
        let mut open: Vec<(i64, i64, Cell)> = roomy.into_iter().map(|(cell, d)| (-d, (random() * 1000.0) as i64, cell)).collect();
        if open.is_empty() {
            break;
        }
        open.sort();
        let centre = open[0].2;
        let (dx, dy) = directions[(random() * 4.0) as usize % 4];
        let palette = palettes[grove % palettes.len()];
        let length = 3 + (random() * 2.0) as i64;
        let mut trunks: Vec<Cell> = Vec::new();
        for step in 0..length {
            let offset = step * 2 - length + 1;
            let spot = (centre.0 + dx * offset, centre.1 + dy * offset);
            let asset = palette[step as usize % palette.len()];
            let scale = 1.15 + random() * 0.35;
            let rotation = (random() * 4.0).floor() * 90.0;
            if ground(map, spot) && dresser.put(map, asset, spot, rotation, scale, None)? {
                trunks.push(spot);
            } else if ground(map, spot) && dresser.put(map, "tree_birch", spot, rotation, scale, None)? {
                trunks.push(spot);
            }
        }
        if trunks.is_empty() {
            continue;
        }
        // Берёзы и кусты по бокам полосы, подлесок между стволами.
        let side = (-dy, dx);
        for (index, &(tx, ty)) in trunks.iter().enumerate() {
            let sign = if index % 2 == 0 { 1 } else { -1 };
            for reach in [2, -1] {
                let cell = (tx + side.0 * reach * sign, ty + side.1 * reach * sign);
                if ground(map, cell) && !near_road(cell, 1) {
                    let asset = if random() < 0.55 { "tree_birch" } else { "bush" };
                    if dresser.put(map, asset, cell, 0.0, 1.0 + random() * 0.3, None)? {
                        break;
                    }
                }
            }
        }
        let around: Vec<Cell> = trunks.iter().flat_map(|&(tx, ty)| [(tx - 1, ty), (tx + 2, ty + 1), (tx, ty + 2), (tx + 1, ty - 1)]).collect();
        for (index, &cell) in around.iter().enumerate() {
            if !ground(map, cell) || taken.contains(&cell) {
                continue;
            }
            let asset = match index % 4 {
                0 => "fern",
                1 => "forest_plant",
                2 => "leaf_litter",
                _ => "fern",
            };
            dresser.scatter(map, asset, cell, (0.3 + random() * 0.4, 0.3 + random() * 0.4), (random() * 8.0).floor() * 45.0, 0.9 + random() * 0.3)?;
        }
    }
    Ok(())
}
