//! Обстановка склепа по назначению помещений: у входа — светильники и
//! статуи предков у двери в галерею, расколотая плита и паутина; галерея —
//! ниши с костями и урнами вдоль обеих стен и факелы парами; погребальная —
//! саркофаги рядами по обе стороны прохода к главному саркофагу, статуи у
//! торца; оссуарий — ниши-полки и груды костей у стен; тайник — сундук и
//! ларец у дальней стены за запертой дверью. Огни редкие: мрак остаётся.

use sk_tactical::tactical_map::{self as tm, EdgeKind, MapResult, TacticalMap};

use super::dress::{facing, Cell, Dresser, Room, SIDES};
use super::random_for;

fn zone_by_label(map: &TacticalMap, label: &str) -> Option<String> {
    map.zones.iter().find(|zone| zone.label == label).map(|zone| zone.id.clone())
}

/// Двери помещения: клетка внутри и направление наружу.
fn doors_of(map: &TacticalMap, room: &Room) -> Vec<(Cell, Cell, String)> {
    let mut found = Vec::new();
    for &(x, y) in &room.cells {
        for (dx, dy) in SIDES {
            let next = (x + dx, y + dy);
            if room.contains(next) {
                continue;
            }
            let door = tm::edge_between(map, x, y, next.0, next.1).ok().flatten().is_some_and(|edge| edge.kind == EdgeKind::Door);
            let arch = tm::cell_passable(map, next.0, next.1) && tm::edge_between(map, x, y, next.0, next.1).ok().flatten().is_none_or(|edge| !edge.blocks_move);
            if door || arch {
                let zone = tm::cell_at(map, next.0, next.1).map_or(String::new(), |cell| cell.zone.to_string());
                found.push(((x, y), (dx, dy), zone));
            }
        }
    }
    found
}

/// Плоская мелочь у ноги предмета: кости, свечи, монеты.
fn scatter_near(dresser: &mut Dresser, map: &mut TacticalMap, asset: &str, around: &[Cell], random: &mut dyn FnMut() -> f64) -> MapResult<bool> {
    for &cell in around {
        let offset = (0.3 + random() * 0.4, 0.3 + random() * 0.4);
        if dresser.scatter(map, asset, cell, offset, (random() * 8.0).floor() * 45.0, 0.85 + random() * 0.3)? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Паутина в углах помещения: одна-две, порознь.
fn cobwebs(dresser: &mut Dresser, map: &mut TacticalMap, room: &Room, count: usize, random: &mut dyn FnMut() -> f64) -> MapResult<()> {
    let corners = super::shuffled(&room.corners(map), random);
    let mut placed = 0;
    for cell in corners {
        if placed >= count {
            break;
        }
        if dresser.scatter(map, "cobweb", cell, (0.5, 0.5), (random() * 4.0).floor() * 90.0, 1.0)? {
            placed += 1;
        }
    }
    Ok(())
}

fn dress_entrance(dresser: &mut Dresser, map: &mut TacticalMap, zone: &str, gallery: Option<&str>, random: &mut dyn FnMut() -> f64) -> MapResult<()> {
    let Some(room) = Room::of(map, zone) else { return Ok(()) };
    // Дверь в галерею: по сторонам — жаровни, дальше — статуи предков.
    let doors = doors_of(map, &room);
    if let Some(&((x, y), (ox, oy), _)) = doors.iter().find(|(_, _, to)| Some(to.as_str()) == gallery).or(doors.first()) {
        let along = (oy, ox);
        for sign in [-1, 1] {
            let brazier = (x + along.0 * sign, y + along.1 * sign);
            dresser.put(map, "brazier", brazier, 0.0, 1.0, None)?;
            let statue = (x + along.0 * sign * 2, y + along.1 * sign * 2);
            dresser.put(map, "statue", statue, facing((ox, oy)), 1.0, None)?;
        }
    }
    // Колоннада: два ряда колонн парами вдоль длинной оси зала, напротив
    // каждой пары у стен — ниша, между нишами — урна. Пороги и подходы к ним
    // свободны.
    let party = dresser.party();
    let wide = room.wide();
    let (lo, hi) = if wide { (room.min.0, room.max.0) } else { (room.min.1, room.max.1) };
    let (clo, chi) = if wide { (room.min.1, room.max.1) } else { (room.min.0, room.max.0) };
    let span = chi - clo + 1;
    let inset = ((span - 1) / 4).max(1);
    let at = |t: i64, c: i64| -> Cell { if wide { (t, c) } else { (c, t) } };
    let by_door = |dresser: &Dresser, (x, y): Cell| dresser.is_threshold((x, y)) || SIDES.iter().any(|(dx, dy)| dresser.is_threshold((x + dx, y + dy)));
    let mut rows: Vec<i64> = Vec::new();
    if span >= 5 {
        let mut t = lo + 2;
        while t <= hi - 2 {
            let pair = [at(t, clo + inset), at(t, chi - inset)];
            let taken = Dresser::taken(map);
            if pair.iter().all(|&cell| dresser.open(map, &taken, cell) && !by_door(dresser, cell)) {
                let mut placed = 0;
                for cell in pair {
                    if dresser.put(map, "pillar", cell, 0.0, 1.0, None)? {
                        placed += 1;
                    }
                }
                if placed > 0 {
                    rows.push(t);
                }
            }
            t += 2;
        }
    }
    let across: [Cell; 2] = if wide { [(0, -1), (0, 1)] } else { [(-1, 0), (1, 0)] };
    for (wall, side) in long_walls(map, &room).into_iter().zip(across) {
        for cell in wall {
            let t = if wide { cell.0 } else { cell.1 };
            if by_door(dresser, cell) {
                continue;
            }
            if rows.contains(&t) {
                dresser.put(map, "crypt_niche", cell, facing(side), 1.0, None)?;
            } else if rows.contains(&(t - 1)) && random() < 0.7 {
                dresser.put(map, "urn", cell, 0.0, 0.85 + random() * 0.2, None)?;
            }
        }
    }
    // Расколотая плита посреди зала, поодаль от отряда: трещина, обломок, щебень.
    let centre = ((room.min.0 + room.max.0) / 2, (room.min.1 + room.max.1) / 2);
    let mut spots: Vec<Cell> = room.cells.iter().copied().filter(|&(x, y)| party.is_none_or(|(px, py)| (px - x).abs().max((py - y).abs()) >= 3)).collect();
    spots.sort_by_key(|&(x, y)| (x - centre.0).abs() + (y - centre.1).abs());
    if let Some(&slab) = spots.iter().find(|&&cell| room.walls_of(map, cell).is_empty() && !dresser.is_threshold(cell)) {
        dresser.scatter(map, "floor_crack", slab, (0.5, 0.5), (random() * 4.0).floor() * 90.0, 1.2)?;
        let around: Vec<Cell> = SIDES.iter().map(|(dx, dy)| (slab.0 + dx, slab.1 + dy)).collect();
        for asset in ["rubble_heap", "scree"] {
            scatter_near(dresser, map, asset, &around, random)?;
        }
    }
    // Поминальный уголок у глухой стены: стол подношений, урна, свеча.
    let mut rim: Vec<(i64, (Cell, Cell))> = room.rim(map).into_iter().map(|((x, y), side)| (-((x - centre.0).abs() + (y - centre.1).abs()) + (random() * 3.0) as i64, ((x, y), side))).collect();
    rim.sort_by_key(|(key, _)| *key);
    let rim: Vec<(Cell, Cell)> = rim.into_iter().map(|(_, entry)| entry).collect();
    for ((x, y), side) in rim {
        let along = (side.1, side.0);
        let rotation = facing(side);
        let start = if along.0 + along.1 < 0 { (x + along.0, y + along.1) } else { (x, y) };
        if !room.walls_of(map, (x + along.0, y + along.1)).contains(&side) {
            continue;
        }
        if dresser.put(map, "offering_table", start, rotation, 1.0, None)? {
            let beyond = (x + along.0 * 2, y + along.1 * 2);
            let before = (x - along.0, y - along.1);
            dresser.put(map, "urn", beyond, 0.0, 1.0, None)?;
            dresser.put(map, "urn", before, 0.0, 0.9, None)?;
            scatter_near(dresser, map, "candle", &[(x - side.0, y - side.1), (x + along.0 - side.0, y + along.1 - side.1)], random)?;
            break;
        }
    }
    // Свеча у каждой второй ниши колоннады.
    for (wall, side) in long_walls(map, &room).into_iter().zip(across) {
        for (index, cell) in wall.into_iter().filter(|cell| rows.contains(&if wide { cell.0 } else { cell.1 })).enumerate() {
            if index % 2 == 0 {
                scatter_near(dresser, map, "candle", &[(cell.0 - side.0, cell.1 - side.1)], random)?;
            }
        }
    }
    cobwebs(dresser, map, &room, 3, random)
}

/// Длинные стены: клетки у каждой из двух длинных стен по порядку вдоль оси.
fn long_walls(map: &TacticalMap, room: &Room) -> [Vec<Cell>; 2] {
    let wide = room.wide();
    let across: [Cell; 2] = if wide { [(0, -1), (0, 1)] } else { [(-1, 0), (1, 0)] };
    across.map(|side| {
        let mut cells: Vec<Cell> = room.cells.iter().copied().filter(|&cell| room.walls_of(map, cell).contains(&side)).collect();
        cells.sort_by_key(|&(x, y)| if wide { x } else { y });
        cells
    })
}

fn dress_gallery(dresser: &mut Dresser, map: &mut TacticalMap, zone: &str, random: &mut dyn FnMut() -> f64) -> MapResult<()> {
    let Some(room) = Room::of(map, zone) else { return Ok(()) };
    let wide = room.wide();
    let (start, end) = if wide { (room.min.0, room.max.0) } else { (room.min.1, room.max.1) };
    let length = end - start + 1;
    // Факелы парами напротив друг друга: один-два огня на длинную стену.
    let lights: Vec<i64> = if length >= 9 { vec![start + length / 3, start + (2 * length) / 3] } else { vec![start + length / 2] };
    let across: [Cell; 2] = if wide { [(0, -1), (0, 1)] } else { [(-1, 0), (1, 0)] };
    for (wall, side) in long_walls(map, &room).into_iter().zip(across) {
        for (index, cell) in wall.into_iter().enumerate() {
            let t = if wide { cell.0 } else { cell.1 };
            if lights.contains(&t) {
                dresser.on_wall(map, "torch_wall", cell, side)?;
                continue;
            }
            if dresser.is_threshold(cell) {
                continue;
            }
            // Ниши рядами, между ними — урна или кости на полу.
            if (t - start) % 3 == 2 {
                if index % 2 == 0 {
                    dresser.put(map, "urn", cell, facing(side), 0.9 + random() * 0.15, None)?;
                } else {
                    scatter_near(dresser, map, "bone_pile", &[cell], random)?;
                }
            } else {
                dresser.put(map, "crypt_niche", cell, facing(side), 1.0, None)?;
            }
        }
    }
    cobwebs(dresser, map, &room, 1, random)
}

fn dress_burial(dresser: &mut Dresser, map: &mut TacticalMap, zone: &str, random: &mut dyn FnMut() -> f64) -> MapResult<()> {
    let Some(room) = Room::of(map, zone) else { return Ok(()) };
    let Some(centre) = map.props.iter().find(|prop| prop.id == "ritual-sarcophagus").map(|prop| (prop.footprint.iter().map(|p| p.x).collect::<Vec<_>>(), prop.y.floor() as i64)) else { return Ok(()) };
    let (xs, axis) = centre;
    let mid_x = (room.min.0 + room.max.0) / 2;
    let east = xs.iter().copied().max().unwrap_or(mid_x) > mid_x;
    let (entry_x, dir) = if east { (room.min.0, 1) } else { (room.max.0, -1) };
    let base = room.cells.iter().filter_map(|&(x, y)| tm::cell_at(map, x, y).filter(|_| x == entry_x).map(|cell| cell.elevation)).min().unwrap_or(0);
    let level = |map: &TacticalMap, (x, y): Cell| tm::cell_at(map, x, y).is_some_and(|cell| cell.elevation == base);
    // Проход по оси шириной в три клетки остаётся свободным.
    dresser.reserve(room.cells.iter().copied().filter(|&(_, y)| (y - axis).abs() <= 1));
    // Саркофаги поперёк прохода: столбцы через клетку, ряды через клетку.
    // Каждый четвёртый-пятый вскрыт: крышка сдвинута, кости рядом.
    let mut count = 0;
    let opened = 3 + (random() * 2.0) as i64;
    for u in [1, 3, 5, 7] {
        let x = entry_x + dir * u;
        for side in [-1, 1] {
            for k in 0..5 {
                let near = axis + side * (2 + 3 * k);
                let far = axis + side * (3 + 3 * k);
                if !room.contains((x, near)) || !room.contains((x, far)) {
                    break;
                }
                let top = near.min(far);
                if !level(map, (x, top)) || !level(map, (x, top + 1)) {
                    continue;
                }
                let rotation = if side < 0 { 90.0 } else { 270.0 };
                let open = count % (opened + 1) == opened - 1;
                if !dresser.put(map, "sarcophagus", (x, top), rotation, 1.0, if open { Some("open") } else { None })? {
                    continue;
                }
                count += 1;
                let head = (x + dir, if side < 0 { top } else { top + 1 });
                if open {
                    scatter_near(dresser, map, "bone_pile", &[head, (x - dir, top), (x - dir, top + 1)], random)?;
                } else if random() < 0.45 {
                    // Свеча или кости у изголовья — не у каждого.
                    scatter_near(dresser, map, if random() < 0.6 { "candle" } else { "bone_pile" }, &[head], random)?;
                }
            }
        }
    }
    // Подсвечники вдоль прохода между рядами.
    for u in [2, 6] {
        let x = entry_x + dir * u;
        for side in [-1, 1] {
            let cell = (x, axis + side * 2);
            if room.contains(cell) && level(map, cell) {
                dresser.put(map, "candelabra", cell, 0.0, 1.0, None)?;
            }
        }
    }
    // У торца — статуи по сторонам главного саркофага.
    let far_x = if east { room.max.0 } else { room.min.0 };
    for sign in [-1, 1] {
        for offset in [2, 3] {
            if dresser.put(map, "statue", (far_x, axis + sign * offset), if east { 270.0 } else { 90.0 }, 1.0, None)? {
                break;
            }
        }
    }
    dress_dais(map, &room, (&xs, axis), east, &level, random)?;
    cobwebs(dresser, map, &room, 2, random)
}

/// Помост за рядами: алтарь у торцевой стены за главным саркофагом, пара
/// жаровен по сторонам, у боковых стен — подставки со свечами, урны и ниши.
fn dress_dais(map: &mut TacticalMap, room: &Room, (xs, axis): (&[i64], i64), east: bool, level: &dyn Fn(&TacticalMap, Cell) -> bool, random: &mut dyn FnMut() -> f64) -> MapResult<()> {
    let mut dais = Dresser::new(map, "crypt-dais");
    let near_x = if east { xs.iter().copied().min() } else { xs.iter().copied().max() }.unwrap_or(0);
    let far_x = if east { room.max.0 } else { room.min.0 };
    let toward = if east { 1 } else { -1 };
    let on_dais = |cell: Cell| room.contains(cell) && (cell.0 - near_x) * toward >= -1;
    // Алтарь у стены за саркофагом, если там есть место; иначе стол подношений.
    let back = (far_x, axis);
    let rotation = if east { 270.0 } else { 90.0 };
    if !dais.put(map, "altar", (back.0, back.1), rotation, 1.0, None)? {
        dais.put(map, "offering_table", back, rotation, 1.0, None)?;
    }
    // Жаровни по сторонам главного саркофага.
    for sign in [-1, 1] {
        for x in [near_x - toward, near_x] {
            if on_dais((x, axis + sign * 2)) && dais.put(map, "brazier", (x, axis + sign * 2), 0.0, 1.0, None)? {
                break;
            }
        }
    }
    // Боковые стены помоста.
    let sides: Vec<(Cell, Cell)> = room
        .rim(map)
        .into_iter()
        .filter(|&(cell, side)| on_dais(cell) && side.0 == 0 && !level(map, cell))
        .collect();
    for (index, &(cell, side)) in sides.iter().enumerate() {
        let asset = match index % 3 {
            0 => "crypt_niche",
            1 => "urn",
            _ => "candle",
        };
        if asset == "candle" {
            scatter_near(&mut dais, map, asset, &[cell], random)?;
        } else {
            dais.put(map, asset, cell, facing(side), 0.9 + random() * 0.15, None)?;
        }
    }
    Ok(())
}

fn dress_ossuary(dresser: &mut Dresser, map: &mut TacticalMap, zone: &str, random: &mut dyn FnMut() -> f64) -> MapResult<()> {
    let Some(room) = Room::of(map, zone) else { return Ok(()) };
    let wide = room.wide();
    let across: [Cell; 2] = if wide { [(0, -1), (0, 1)] } else { [(-1, 0), (1, 0)] };
    let walls = long_walls(map, &room);
    let shelf = (random() * 2.0) as usize;
    // Одна длинная стена — ниши-полки с черепами, другая — груды костей.
    for (index, cell) in walls[shelf].iter().enumerate() {
        if index % 4 == 3 || dresser.is_threshold(*cell) {
            continue;
        }
        dresser.put(map, "crypt_niche", *cell, facing(across[shelf]), 1.0, None)?;
    }
    let other = 1 - shelf;
    // Факел на середине стены костей, а если там дверь — ближе к краю.
    let middle = walls[other].len() / 2;
    let mut lit = None;
    for step in 0..walls[other].len() {
        let index = if step % 2 == 0 { middle + step / 2 } else { middle.wrapping_sub(step / 2 + 1) };
        if let Some(cell) = walls[other].get(index) {
            if dresser.on_wall(map, "torch_wall", *cell, across[other])? {
                lit = Some(index);
                break;
            }
        }
    }
    for (index, cell) in walls[other].iter().enumerate() {
        if Some(index) == lit {
            continue;
        }
        if index % 2 == 0 {
            scatter_near(dresser, map, if index % 4 == 0 { "bone_heap" } else { "bone_pile" }, &[*cell], random)?;
        }
    }
    for cell in room.corners(map) {
        scatter_near(dresser, map, "bone_pile", &[cell], random)?;
    }
    // Посреди — череп и кости: урны сюда приносит виньетка разграбленного захоронения.
    dresser.scatter(map, "bone_heap", ((room.min.0 + room.max.0) / 2, (room.min.1 + room.max.1) / 2), (0.5, 0.5), 0.0, 1.0)?;
    cobwebs(dresser, map, &room, 1, random)
}

fn dress_vault(dresser: &mut Dresser, map: &mut TacticalMap, zone: &str, random: &mut dyn FnMut() -> f64) -> MapResult<()> {
    let Some(room) = Room::of(map, zone) else { return Ok(()) };
    let Some(&(_, out, _)) = doors_of(map, &room).first() else { return Ok(()) };
    // Дальняя от двери стена: сундук посередине, ларец и урны по сторонам.
    let back = (-out.0, -out.1);
    let mut wall: Vec<Cell> = room.cells.iter().copied().filter(|&cell| room.walls_of(map, cell).contains(&back)).collect();
    wall.sort_by_key(|&(x, y)| if back.0 == 0 { x } else { y });
    if wall.is_empty() {
        return Ok(());
    }
    let middle = wall.len() / 2;
    let rotation = facing(back);
    let at = |offset: i64| -> Option<Cell> { wall.get((middle as i64 + offset) as usize).copied() };
    if let Some(cell) = at(0) {
        if dresser.put(map, "chest", cell, rotation, 1.0, None)? {
            let front = (cell.0 - back.0, cell.1 - back.1);
            scatter_near(dresser, map, "coin_pile", &[front, (front.0 + back.1, front.1 + back.0)], random)?;
        }
        dresser.on_wall(map, "torch_wall", cell, back)?;
    }
    for (offset, asset) in [(-2, "strongbox"), (2, "urn"), (-1, "candle"), (1, "candle"), (3, "urn")] {
        if let Some(cell) = at(offset) {
            if asset == "candle" {
                scatter_near(dresser, map, asset, &[cell], random)?;
            } else {
                dresser.put(map, asset, cell, rotation, 1.0, None)?;
            }
        }
    }
    cobwebs(dresser, map, &room, 2, random)
}

/// Обстановка склепа по помещениям; общая расстановка потом лишь добавляет
/// мелочь в свободные места.
pub(crate) fn dress_crypt(map: &mut TacticalMap, seed: &str) -> MapResult<()> {
    let mut random = random_for(&format!("crypt-dress:{seed}"));
    let mut dresser = Dresser::new(map, "crypt");
    let gallery = zone_by_label(map, "Галерея");
    if let Some(zone) = zone_by_label(map, "Погребальная") {
        dress_burial(&mut dresser, map, &zone, &mut random)?;
    }
    if let Some(zone) = zone_by_label(map, "Вход") {
        dress_entrance(&mut dresser, map, &zone, gallery.as_deref(), &mut random)?;
    }
    if let Some(zone) = &gallery {
        dress_gallery(&mut dresser, map, zone, &mut random)?;
    }
    if let Some(zone) = zone_by_label(map, "Оссуарий") {
        dress_ossuary(&mut dresser, map, &zone, &mut random)?;
    }
    if let Some(zone) = zone_by_label(map, "Тайник") {
        dress_vault(&mut dresser, map, &zone, &mut random)?;
    }
    Ok(())
}
