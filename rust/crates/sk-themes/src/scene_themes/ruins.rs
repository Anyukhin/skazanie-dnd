//! Руины сторожевой башни: толстая кладка двора с угловыми башнями, остов
//! башни из двух помещений с частично уцелевшим полом, проломы с веером
//! завала. Стена — непроходимые клетки кладки с настоящими стенами карты по
//! кромке; пролом — разрыв кладки, через который можно пройти во двор.

use std::collections::{BTreeSet, HashMap, HashSet};

use serde_json::json;
use sk_props::prop_placement::{ensure_prop_access, place_props, ZonePlacementPlan};
use sk_scene_base::asset_registry::asset_by_id;
use sk_tactical::tactical_map::{self as tm, CellPatch, EdgePatch, TacticalMap, TacticalMapOptions, TacticalSpawnPoint};

use super::cave::{area_limits, outline_impassable_cells, safe_side, LayoutOptions};
use super::open::asset_prop;
use super::{random_for, Result, DIRS};

type Cell = (i64, i64);

/// Зона кладки: непроходимые клетки толстых стен и башен.
pub(crate) const RUIN_WALL: &str = "ruin-wall";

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

/// Сглаженный шум по узлам решётки через `step` клеток.
fn lattice(random: &mut dyn FnMut() -> f64, width: i64, height: i64, step: i64) -> impl Fn(i64, i64) -> f64 {
    let columns = width / step + 2;
    let rows = height / step + 2;
    let values: Vec<f64> = (0..columns * rows).map(|_| random()).collect();
    move |x: i64, y: i64| {
        let (fx, fy) = (x as f64 / step as f64, y as f64 / step as f64);
        let (ix, iy) = (fx.floor() as i64, fy.floor() as i64);
        let get = |cx: i64, cy: i64| values.get(((cy.clamp(0, rows - 1)) * columns + cx.clamp(0, columns - 1)) as usize).copied().unwrap_or(0.5);
        let smooth = |t: f64| t * t * (3.0 - 2.0 * t);
        let (sx, sy) = (smooth(fx - ix as f64), smooth(fy - iy as f64));
        let top = get(ix, iy) + (get(ix + 1, iy) - get(ix, iy)) * sx;
        let bottom = get(ix, iy + 1) + (get(ix + 1, iy + 1) - get(ix, iy + 1)) * sx;
        top + (bottom - top) * sy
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
    // Южный пролом в глухой стене двора вдали от троп: короткий лаз, ради
    // которого не нужно обходить кладку к воротам.
    let rear_x = (court.left + 4).max(tower.left - 3);
    let mirror = roll(2) == 0;
    let towers_skip = roll(3);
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
        generator: Some(("theme-ruins", "2")),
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
    tm::add_zone(&mut map, &json!({ "id": RUIN_WALL, "kind": "exterior", "label": "", "material": "stone", "wall": "fortress", "lightLevel": "bright" }))?;

    // Пятна земли во дворе и проросший пол остова — по крупному шуму, а не
    // по клеткам: так заросль читается пятном.
    let mut patch_random = random_for(&format!("ruins-patches:{seed}"));
    let overgrowth = lattice(&mut patch_random, width, height, 3);
    let mass_noise = lattice(&mut patch_random, width, height, 4);
    let wall = EdgePatch { kind: Some("wall"), blocks_move: Some(true), blocks_sight: Some(true), cover: Some("three_quarters"), door_id: None };
    for y in 0..height {
        for x in 0..width {
            let local = ground(x, y);
            let path = approach(x, y);
            let variant = tm::floor_variant_at(seed, x, y, tm::FLOOR_VARIANTS);
            let near_keep = local == Ground::Court && (-2..=2).any(|dy: i64| (-2..=2).any(|dx: i64| ground(x + dx, y + dy) == Ground::Tower));
            let worn_paving = near_keep && variant != 0 && overgrowth(x, y) < 0.62;
            let bare = overgrowth(x, y) > 0.64;
            let keep_floor = if overgrowth(x, y) < 0.3 { if variant % 2 == 0 { terrain } else { "earth" } } else { "stone" };
            let centre = (y - entry_y).abs() == 0 && x <= tower.right - 2 || (x - flank_x).abs() == 0 && y <= entry_y || (y - far_y).abs() == 0 && x >= tower.right - 2;
            let trodden = centre || overgrowth(x, y) < 0.5;
            let (zone, material) = if path {
                ("path", if local == Ground::Tower { "stone" } else if trodden { "earth" } else { terrain })
            } else {
                match local {
                    Ground::Field => ("field", terrain),
                    Ground::Court => ("square", if worn_paving { "stone" } else if bare { "earth" } else { terrain }),
                    Ground::Tower => ("ruin-tower", keep_floor),
                }
            };
            tm::set_cell(&mut map, x, map_y(y), &CellPatch {
                zone: Some(zone), material: Some(material), passable: Some(true),
                revealed: Some(true), variant: Some(i64::from(variant)), ..CellPatch::default()
            })?;
            // Тонкие стены — только у остова башни; двор обнесён кладкой.
            for (nx, ny) in [(x + 1, y), (x, y + 1)] {
                if nx >= width || ny >= height || local == ground(nx, ny) {
                    continue;
                }
                let keep_edge = local == Ground::Tower || ground(nx, ny) == Ground::Tower;
                if !keep_edge {
                    continue;
                }
                let far_east = nx > x && x == tower.right;
                let inner_west = x == tower.left - 1 && nx == tower.left;
                let breach = inner_west && (y - entry_y).abs() <= 2 || far_east && (y - far_y).abs() <= 1;
                if !breach {
                    tm::set_edge(&mut map, x, map_y(y), nx, map_y(ny), &wall)?;
                }
            }
        }
    }

    // Перегородка остова: заднее помещение отделено стеной с проходом.
    let partition_y = tower.top + 2;
    if partition_y + 1 <= entry_y.min(far_y) - 2 {
        let span: Vec<i64> = (tower.left..=tower.right).filter(|&x| tower.contains(x, partition_y) && tower.contains(x, partition_y + 1)).collect();
        if span.len() >= 4 {
            let gap = span[1 + roll(span.len() as i64 - 3) as usize];
            for &x in &span {
                if x != gap && x != gap + 1 {
                    tm::set_edge(&mut map, x, map_y(partition_y), x, map_y(partition_y + 1), &wall)?;
                }
            }
        }
    }

    // Кладка. Кромка двора — стена, кроме проломов: западного на тропе к
    // остову, северного — короткого пути с боковой тропы, восточного — к
    // задней двери остова и южного лаза в глухой стене.
    let breach_at = |x: i64, y: i64| -> Option<&'static str> {
        let field = |dx: i64, dy: i64| ground(x + dx, y + dy) == Ground::Field;
        if field(-1, 0) && (y - entry_y).abs() <= 2 {
            return Some("west");
        }
        if field(0, -1) && (x - flank_x).abs() <= flank_breach {
            return Some("north");
        }
        if field(1, 0) && (y - far_y).abs() <= 1 {
            return Some("east");
        }
        if field(0, 1) && (x - rear_x).abs() <= 1 && y > entry_y + 2 {
            return Some("south");
        }
        None
    };
    let mut solid: BTreeSet<Cell> = BTreeSet::new();
    let mut breaches: HashMap<&'static str, Vec<Cell>> = HashMap::new();
    for y in 0..height {
        for x in 0..width {
            if ground(x, y) != Ground::Court || !DIRS.iter().any(|(dx, dy)| ground(x + dx, y + dy) == Ground::Field) {
                continue;
            }
            match breach_at(x, y) {
                Some(side) => breaches.entry(side).or_default().push((x, y)),
                None if !approach(x, y) => {
                    solid.insert((x, y));
                }
                None => {}
            }
        }
    }
    // Угловые башни: скруглённая масса кладки на трёх углах двора.
    let corners = [(court.left, court.top), (court.right, court.top), (court.left, court.bottom), (court.right, court.bottom)];
    for (index, &(cx, cy)) in corners.iter().enumerate() {
        // Северо-западный угол у боковой тропы и один случайный — без башни.
        if index == 0 || index as i64 == 1 + towers_skip {
            continue;
        }
        // Круглая башня: клетки в двух клетках от внешней вершины угла.
        let (vx, vy) = (cx as f64 + if cx == court.left { 0.0 } else { 1.0 }, cy as f64 + if cy == court.top { 0.0 } else { 1.0 });
        for dy in -2i64..=2 {
            for dx in -2i64..=2 {
                let (x, y) = (cx + dx, cy + dy);
                if (x as f64 + 0.5 - vx).powi(2) + (y as f64 + 0.5 - vy).powi(2) > 4.0 {
                    continue;
                }
                if x <= 0 || y <= 0 || x >= width - 1 || y >= height - 1 || approach(x, y) || ground(x, y) == Ground::Tower || breach_at(x, y).is_some() {
                    continue;
                }
                solid.insert((x, y));
            }
        }
    }
    // Утолщение: местами стена в две клетки, где за ней остаётся проход.
    let thick: Vec<Cell> = (0..height)
        .flat_map(|y| (0..width).map(move |x| (x, y)))
        .filter(|&(x, y)| {
            ground(x, y) == Ground::Court
                && !solid.contains(&(x, y))
                && !approach(x, y)
                && breach_at(x, y).is_none()
                && DIRS.iter().any(|(dx, dy)| solid.contains(&(x + dx, y + dy)))
                && !(-1..=1).any(|dy: i64| (-1..=1).any(|dx: i64| ground(x + dx, y + dy) == Ground::Tower))
                && !breaches.values().flatten().any(|&(bx, by)| (bx - x).abs() + (by - y).abs() <= 2)
                && mass_noise(x, y) > 0.52
        })
        .collect();
    for (x, y) in solid.iter().copied() {
        tm::set_cell(&mut map, x, map_y(y), &CellPatch { passable: Some(false), zone: Some(RUIN_WALL), material: Some("stone"), ..CellPatch::default() })?;
    }
    let party = (0, entry_y);
    let reach = |map: &TacticalMap| tm::reachable_cells(map, party.0, map_y(party.1), true, None).len();
    let mut reached = reach(&map);
    for (x, y) in thick {
        tm::set_cell(&mut map, x, map_y(y), &CellPatch { passable: Some(false), zone: Some(RUIN_WALL), material: Some("stone"), ..CellPatch::default() })?;
        let now = reach(&map);
        if now + 1 == reached {
            reached = now;
            solid.insert((x, y));
        } else {
            tm::set_cell(&mut map, x, map_y(y), &CellPatch { passable: Some(true), zone: Some("square"), ..CellPatch::default() })?;
        }
    }
    outline_impassable_cells(&mut map)?;

    // Веер завала у каждого пролома: обломки разлетаются наружу и внутрь,
    // тропа остаётся чистой. Вдоль целой кладки — редкие осыпи, без рядов.
    let mut scatter = random_for(&format!("ruins-scatter:{seed}"));
    let mut debris: Vec<(Cell, &'static str)> = Vec::new();
    let mut rubble_cells: BTreeSet<Cell> = BTreeSet::new();
    let open = |x: i64, y: i64| x > 0 && y > 0 && x < width - 1 && y < height - 1 && !approach(x, y) && !solid.contains(&(x, y));
    let mut big: HashSet<&'static str> = HashSet::new();
    for side in ["west", "north", "east", "south"] {
        let Some(cells) = breaches.get(side) else { continue };
        let count = cells.len() as f64;
        let (cx, cy) = cells.iter().fold((0.0, 0.0), |(sx, sy), &(x, y)| (sx + x as f64 / count, sy + y as f64 / count));
        for dy in -3i64..=3 {
            for dx in -3i64..=3 {
                let (x, y) = ((cx.round() as i64) + dx, (cy.round() as i64) + dy);
                let distance = ((x as f64 - cx).powi(2) + (y as f64 - cy).powi(2)).sqrt();
                if distance > 3.2 || !open(x, y) || ground(x, y) == Ground::Tower {
                    continue;
                }
                let chance = 0.75 - distance * 0.2;
                // Крупный выпавший блок кладки — у края веера, в стороне от тропы.
                let clear = DIRS.iter().filter(|(ox, oy)| approach(x + ox, y + oy)).count() <= 1;
                if !big.contains(&side) && clear && (1.9..=3.2).contains(&distance) && scatter() < 0.5 {
                    big.insert(side);
                    debris.push(((x, y), if scatter() < 0.5 { "mossy_rock" } else { "boulder" }));
                    continue;
                }
                // Осыпь гуще у самого пролома и редеет к краю веера.
                if distance <= 2.3 && scatter() < 0.85 - distance * 0.3 {
                    rubble_cells.insert((x, y));
                    debris.push(((x, y), if scatter() < 0.5 { "rubble_heap" } else { "scree" }));
                }
                if scatter() < chance {
                    let kind = ["rubble_heap", "rock_small", "scree", "rubble_heap", "pebbles"][(scatter() * 5.0) as usize % 5];
                    debris.push(((x, y), kind));
                }
            }
        }
    }
    for &(x, y) in &solid {
        for (dx, dy) in DIRS {
            let (nx, ny) = (x + dx, y + dy);
            if open(nx, ny) && ground(nx, ny) != Ground::Tower && scatter() < 0.07 {
                debris.push(((nx, ny), if scatter() < 0.5 { "rock_small" } else { "scree" }));
                // Осыпавшийся верх стены: под обломком — завал.
                rubble_cells.insert((nx, ny));
            }
        }
    }
    // Обломки внутри остова: обвалившаяся кладка у стен заднего помещения.
    for y in tower.top..=tower.bottom {
        for x in tower.left..=tower.right {
            if tower.contains(x, y) && open(x, y) && overgrowth(x, y) > 0.5 && scatter() < 0.22 {
                debris.push(((x, y), if scatter() < 0.6 { "rubble_heap" } else { "scree" }));
            }
        }
    }
    let mut taken: HashSet<Cell> = HashSet::new();
    // Одинаковые обломки не ложатся вплотную: куча из трёх одинаковых камней
    // читается штампом (`REPEATED_CLUSTER`).
    let mut kinds: HashMap<Cell, &'static str> = HashMap::new();
    let alike = |kinds: &HashMap<Cell, &'static str>, (x, y): Cell, id: &str| {
        (-1..=1).any(|dy: i64| (-1..=1).any(|dx: i64| kinds.get(&(x + dx, y + dy)).is_some_and(|other| *other == id)))
    };
    for (index, ((x, y), wanted)) in debris.into_iter().enumerate() {
        if taken.contains(&(x, y)) {
            continue;
        }
        let order = ["rubble_heap", "rock_small", "scree", "pebbles"];
        let Some(id) = std::iter::once(wanted).chain(order).find(|id| !alike(&kinds, (x, y), id)) else { continue };
        let id: &'static str = id;
        taken.insert((x, y));
        kinds.insert((x, y), id);
        let Some(asset) = asset_by_id(id) else { continue };
        let y = map_y(y);
        let flat = asset.base_footprint.w == 0.0;
        let footprint = [(x, y)];
        let footprint = if flat { &[][..] } else { footprint.as_slice() };
        let jitter = |value: f64| (value - 0.5) * if flat { 0.7 } else { 0.36 };
        let prop = asset_prop(
            &format!("ruins-debris-{index}"), asset, x as f64 + 0.5 + jitter(scatter()), y as f64 + 0.5 + jitter(scatter()),
            (scatter() * 8.0).floor() * 45.0, 0.75 + scatter() * 0.45, footprint,
        );
        tm::add_prop(&mut map, &prop)?;
    }
    // Завал — трудная клетка под самим обломком: осыпь видна предметами, а
    // не плиткой покрытия по клеткам.
    for &(x, y) in &rubble_cells {
        if kinds.contains_key(&(x, y)) {
            tm::set_cell(&mut map, x, map_y(y), &CellPatch { move_cost: Some(2.0), ..CellPatch::default() })?;
        }
    }
    // Зелень внутри: кусты и папоротник на заросших пятнах двора и остова.
    let mut green = 0;
    for y in 1..height - 1 {
        for x in 1..width - 1 {
            if green >= 7 || !open(x, y) || ground(x, y) == Ground::Field || taken.contains(&(x, y)) || overgrowth(x, y) < 0.58 || scatter() > 0.3 {
                continue;
            }
            let wanted = if ground(x, y) == Ground::Tower { "fern" } else { ["bush", "fern", "grass_tuft", "fern"][(scatter() * 4.0) as usize % 4] };
            let Some(id) = [wanted, "grass_tuft", "fern", "bush"].into_iter().find(|id| !alike(&kinds, (x, y), id)) else { continue };
            kinds.insert((x, y), id);
            let Some(asset) = asset_by_id(id) else { continue };
            let footprint = [(x, map_y(y))];
            let footprint = if asset.base_footprint.w == 0.0 { &[][..] } else { footprint.as_slice() };
            let prop = asset_prop(&format!("ruins-green-{green}"), asset, x as f64 + 0.5, map_y(y) as f64 + 0.5, (scatter() * 4.0).floor() * 90.0, 0.8 + scatter() * 0.4, footprint);
            tm::add_prop(&mut map, &prop)?;
            taken.insert((x, y));
            green += 1;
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
