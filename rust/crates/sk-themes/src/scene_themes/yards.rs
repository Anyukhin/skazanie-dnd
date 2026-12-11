//! Дворы деревни: у каждого дома — хозяйство по назначению вдоль стен.
//! Жильё — поленница с колодой, бочка под водостоком, грядки за плетнём,
//! скамья у двери; амбар — стог, тюки, курятник, козлы и корыто; таверна —
//! бочки, ящик, коновязь и скамья; лавка и мастерская — ящики, мешки,
//! козлы и доски; усадьба — клумбы и скамья. Вещи встают на общую землю
//! деревни, не на улицу, площадь и тропу; клетка перед дверью и подход к
//! ней свободны.

use std::collections::HashSet;

use sk_core::indexmap::IndexMap;
use sk_tactical::tactical_map::{self as tm, EdgeKind, MapResult, TacticalMap};

use super::dress::{Cell, Dresser, SIDES};
use super::random_for;

const COMMON: &str = "common";

/// Клетки дома: основная зона и пристройки (`-back`, `-side`).
fn house_cells(map: &TacticalMap, zone: &str) -> HashSet<Cell> {
    let back = format!("{zone}-back");
    let side = format!("{zone}-side");
    tm::cells(map).filter(|cell| cell.zone == zone || cell.zone == back || cell.zone == side).map(|cell| (cell.x, cell.y)).collect()
}

/// Земля у стены дома: клетка снаружи и направление к стене.
fn wall_ring(map: &TacticalMap, house: &HashSet<Cell>) -> Vec<(Cell, Cell)> {
    let mut ring = Vec::new();
    for &(x, y) in house {
        for (dx, dy) in SIDES {
            let out = (x + dx, y + dy);
            if house.contains(&out) {
                continue;
            }
            if tm::cell_at(map, out.0, out.1).is_some_and(|cell| cell.passable && cell.zone == COMMON) {
                ring.push((out, (-dx, -dy)));
            }
        }
    }
    ring.sort();
    ring.dedup();
    ring
}

/// Клетки снаружи у дверей дома.
fn door_steps(map: &TacticalMap, house: &HashSet<Cell>) -> Vec<(Cell, Cell)> {
    let mut steps = Vec::new();
    for &(x, y) in house {
        for (dx, dy) in SIDES {
            let out = (x + dx, y + dy);
            if house.contains(&out) {
                continue;
            }
            if tm::edge_between(map, x, y, out.0, out.1).ok().flatten().is_some_and(|edge| edge.kind == EdgeKind::Door) {
                steps.push((out, (dx, dy)));
            }
        }
    }
    steps.sort();
    steps
}

/// Набор двора по назначению дома: предмет и ряд от стены (1 — вплотную).
fn kit(use_: &str, random: &mut dyn FnMut() -> f64) -> Vec<(&'static str, i64)> {
    match use_ {
        "barn" => vec![("haystack", 1), ("hay_bales", 1), ("chicken_coop", 1), ("sawhorse", 2), ("water_trough", 1), ("scarecrow", 3)],
        "tavern" => vec![("barrel_stack", 1), ("crate", 1), ("hitching_post", 1), ("hitching_post", 1), ("water_trough", 1), ("bench", 1)],
        "shop" => vec![("crate_stack", 1), ("sack", 1), ("grain_sacks", 1), ("barrel", 1), ("rain_barrel", 1)],
        "workshop" => vec![("lumber_pile", 1), ("sawhorse", 2), ("crate", 1), ("tree_stump", 2), ("rain_barrel", 1)],
        "manor" => vec![("flower_bed", 2), ("flower_bed", 2), ("bench", 1), ("rain_barrel", 1), ("tree_oak", 3)],
        _ => {
            let mut items = vec![("woodpile", 1), ("tree_stump", 2), ("rain_barrel", 1), ("garden_bed", 2), ("garden_bed", 2), ("village_fence", 3), ("bench", 1)];
            if random() < 0.4 {
                items.push(("chicken_coop", 1));
            }
            items
        }
    }
}

/// Дворы у домов деревни. `uses` — назначение по зоне дома.
pub(crate) fn dress_yards(map: &mut TacticalMap, uses: &IndexMap<String, String>, seed: &str) -> MapResult<()> {
    let mut random = random_for(&format!("village-yards:{seed}"));
    let mut dresser = Dresser::outdoors(map, "yard");
    let houses: Vec<String> = map
        .zones
        .iter()
        .filter(|zone| zone.kind == "interior" && !zone.id.ends_with("-back") && !zone.id.ends_with("-side"))
        .map(|zone| zone.id.clone())
        .collect();
    // Подходы к дверям свободны: клетка у двери и ещё две от неё. Окна
    // ничем не заставлены.
    let mut approaches: Vec<Cell> = Vec::new();
    for edge in tm::edge_list(map) {
        if edge.kind == EdgeKind::Window {
            let (nx, ny) = tm::edge_neighbor(edge.x, edge.y, edge.dir);
            approaches.extend([(edge.x, edge.y), (nx, ny)]);
        }
    }
    for zone in &houses {
        let house = house_cells(map, zone);
        for ((x, y), (dx, dy)) in door_steps(map, &house) {
            for step in 0..3 {
                let (cx, cy) = (x + dx * step, y + dy * step);
                approaches.extend([(cx, cy), (cx + dy, cy + dx), (cx - dy, cy - dx)]);
            }
        }
    }
    dresser.reserve(approaches);
    for zone in &houses {
        let use_ = uses.get(zone).map_or("dwelling", String::as_str);
        let house = house_cells(map, zone);
        let doors = door_steps(map, &house);
        let ring = wall_ring(map, &house);
        if ring.is_empty() {
            continue;
        }
        // Стены по порядку: сперва задняя (напротив двери), потом боковые.
        let front = doors.first().map(|&(_, side)| side);
        let mut sides: Vec<Cell> = SIDES.to_vec();
        sides.sort_by_key(|&side| match front {
            Some(front) if (-side.0, -side.1) == front => 0,
            Some(front) if side == front => 2,
            _ => 1,
        });
        for (asset, row) in kit(use_, &mut random) {
            let mut placed = false;
            for &side in &sides {
                if placed {
                    break;
                }
                // `side` — направление от клетки снаружи к стене.
                let mut line: Vec<Cell> = ring.iter().filter(|(_, toward)| *toward == side).map(|(cell, _)| *cell).collect();
                line = super::shuffled(&line, &mut random);
                let along_x = side.0 == 0;
                let rotation = if along_x { if side.1 > 0 { 0.0 } else { 180.0 } } else if side.0 > 0 { 270.0 } else { 90.0 };
                for (x, y) in line {
                    let spot = (x - side.0 * (row - 1), y - side.1 * (row - 1));
                    let fits = tm::cell_at(map, spot.0, spot.1).is_some_and(|cell| cell.zone == COMMON);
                    if fits && dresser.put(map, asset, spot, rotation, 0.95 + random() * 0.1, None)? {
                        placed = true;
                        break;
                    }
                }
            }
        }
    }
    Ok(())
}
