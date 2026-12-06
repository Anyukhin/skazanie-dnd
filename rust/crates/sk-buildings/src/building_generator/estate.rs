//! Усадьба «большим домом»: корпус занимает основную часть участка, внутри —
//! парадный зал у фасада как общий центр, за ним столовая (и библиотека
//! рядом в глубоком доме), по бокам два крыла: хозяйское (гостиная, кабинет,
//! спальни) и служебное (кухня с кладовой у столовой, людская, оружейная).
//! Помещения крыла выходят дверью в центральную полосу; кладовая — только
//! через кухню, спальни — не из парадного зала. Все помещения касаются
//! наружной стены, поэтому у каждого есть окно. Ориентир — авторские карты
//! обжитых домов (`docs/evidence/story-maps/references/
//! thieves-guild-hideout.webp`): много помещений разного пола и назначения
//! вокруг общего центра.
//!
//! Чистые функции плана; карту трогает только [`paint_floors`].

use sk_tactical::tactical_map::{self as tm, CellPatch, MapResult, TacticalMap};

use super::plan::salted;
use super::{Rect, RoomPlan};

/// Версия подписи генератора у усадьбы большим домом.
pub(crate) const ESTATE_GENERATOR_VERSION: &str = "11";

/// Наибольший корпус усадьбы с наружной стеной: дальше растёт сад, а не
/// помещения (площади комнат держит `ROOM_AREA_FT2` тестов).
const MAX_WIDTH: i64 = 24;
const MAX_HEIGHT: i64 = 20;
/// Наименьшие внутренние размеры, при которых раскрой даёт помещения не уже
/// трёх клеток и не меньше восьми помещений; меньше — прежняя усадьба с
/// участком.
const MIN_INTERIOR_WIDTH: i64 = 16;
const MIN_INTERIOR_HEIGHT: i64 = 13;
/// Предел площади парадного зала в клетках плана; тонкие стены добавляют
/// к нему кромку, итог — до 1 800 фт².
const HALL_CELLS: i64 = 60;

/// Подходит ли усадьба большим домом к карте: только назначение `manor`,
/// без заказанного внутреннего двора, схемы и фигурного корпуса.
pub(crate) fn applies(use_: &str, map_width: i64, map_height: i64, topology: Option<&str>, asked_shape: &str, asked_scheme: &str) -> bool {
    use_ == "manor" && asked_scheme.is_empty() && topology != Some("courtyard") && !matches!(asked_shape, "L" | "cross" | "round") && footprint(map_width, map_height, topology == Some("river")).is_some()
}

/// Корпус с наружной стеной `(ширина, высота)`; у речной усадьбы сбоку
/// остаётся место под ручей. `None` — карта мала для большого дома.
pub(crate) fn footprint(map_width: i64, map_height: i64, river: bool) -> Option<(i64, i64)> {
    let frontage = if map_height >= 24 { 7 } else { 6 };
    // Ручью нужно четыре клетки берега к востоку от корпуса (`paint_building_stream`).
    let width = (map_width - if river { 7 } else { 4 }).min(MAX_WIDTH);
    let height = (map_height - 2 - frontage).min(MAX_HEIGHT);
    (width - 2 >= MIN_INTERIOR_WIDTH && height - 2 >= MIN_INTERIOR_HEIGHT).then_some((width, height))
}

/// Левый верхний угол корпуса: по середине участка, у речной — к западу.
pub(crate) fn origin(map_width: i64, building_width: i64, river: bool) -> (i64, i64) {
    if river {
        return (2, 2);
    }
    (2.max((map_width - building_width) / 2), 2)
}

/// Раскрой и связи помещений.
#[derive(Clone, Debug)]
pub(crate) struct EstatePlan {
    pub rooms: Vec<RoomPlan>,
    /// Двери: `(откуда, куда, id двери)`.
    pub links: Vec<(String, String, String)>,
}

/// Полосы вдоль оси: одноклеточные стены между, остаток — первым.
fn split(start: i64, end: i64, count: i64) -> Vec<(i64, i64)> {
    let span = end - start + 1;
    let size = (span - (count - 1)).div_euclid(count);
    let mut extra = span - (count - 1) - size * count;
    let mut result = Vec::new();
    let mut cursor = start;
    for index in 0..count {
        let room_end = if index == count - 1 { end } else { cursor + size - 1 + i64::from(extra > 0) };
        if extra > 0 {
            extra -= 1;
        }
        result.push((cursor, room_end));
        cursor = room_end + 2;
    }
    result
}

/// Сколько помещений встаёт в крыло высотой `height`: глубина 3–5 клеток.
fn wing_count(height: i64, extra: bool) -> i64 {
    let base = ((height + 1) as f64 / 5.5).round() as i64;
    let count = base + i64::from(extra);
    count.clamp(2, 5).min((height + 1) / 4).max(2)
}

/// Хозяйское крыло от фасада вглубь и служебное от глубины к фасаду.
const FAMILY: [&str; 5] = ["salon", "study", "bedroom", "bedroom-2", "bedroom-3"];
const SERVICE: [&str; 5] = ["kitchen", "store", "servants", "armory", "workshop"];

/// `estateRooms(interior, seed)`: раскрой большого дома.
pub(crate) fn rooms(interior: Rect, seed: &str) -> EstatePlan {
    let Rect { min_x, min_y, max_x, max_y } = interior;
    let width = max_x - min_x + 1;
    let height = max_y - min_y + 1;
    // Центральная полоса: зал у фасада, за ним столовая и библиотека.
    // Сид сдвигает ширину центра и глубину зала на клетку: усадьбы одного
    // размера не выходят одинаковыми.
    let jitter = i64::from(salted(seed, "estate:center") % 3) - 1;
    let mut center = ((width as f64 * 0.34).round() as i64 + jitter).clamp(6, 10);
    if width - center - 2 < 2 * 4 {
        center = (width - 2 - 8).max(5);
    }
    // Служебное крыло — с той стороны, куда выпал сид, и не уже хозяйского:
    // в нём на помещение больше, а кухне нужна площадь.
    let sides = width - center - 2;
    let service_west = salted(seed, "estate:service") % 2 == 0;
    let wide = sides - sides / 2;
    let west_width = if service_west { wide } else { sides - wide };
    let center_min_x = min_x + west_width + 1;
    let center_max_x = center_min_x + center - 1;
    let deeper = i64::from(salted(seed, "estate:hall") % 2);
    let hall_rows = ((height as f64 * 0.5).round() as i64 + deeper).min(HALL_CELLS / center).clamp(5, height - 4);
    let hall_min_y = max_y - hall_rows + 1;
    let north_max_y = hall_min_y - 2;
    let north_rows = north_max_y - min_y + 1;

    let mut rooms = vec![RoomPlan::new("hall", center_min_x, hall_min_y, center_max_x, max_y)];
    let mut links: Vec<(String, String, String)> = Vec::new();
    let mut link = |from: &str, to: &str, id: String| links.push((from.to_string(), to.to_string(), id));
    if north_rows >= 8 && center >= 8 {
        // Глубокий дом: столовая и библиотека рядом, обе — у задней стены
        // с окнами; библиотека — со стороны хозяйского крыла.
        let library_width = if center >= 10 { 4 } else { 3 };
        let (dining_x, library_x) = if service_west {
            ((center_min_x, center_max_x - library_width - 1), (center_max_x - library_width + 1, center_max_x))
        } else {
            ((center_min_x + library_width + 1, center_max_x), (center_min_x, center_min_x + library_width - 1))
        };
        rooms.push(RoomPlan::new("dining", dining_x.0, min_y, dining_x.1, north_max_y));
        rooms.push(RoomPlan::new("library", library_x.0, min_y, library_x.1, north_max_y));
        link("hall", "dining", "dining-door".into());
        link("dining", "library", "library-door".into());
    } else {
        rooms.push(RoomPlan::new("dining", center_min_x, min_y, center_max_x, north_max_y));
        link("hall", "dining", "dining-door".into());
    }

    let (service_x, family_x) = if service_west {
        ((min_x, min_x + west_width - 1), (center_max_x + 2, max_x))
    } else {
        ((center_max_x + 2, max_x), (min_x, min_x + west_width - 1))
    };
    let service_bands = split(min_y, max_y, wing_count(height, true));
    // Глубокий дом получает в хозяйском крыле ещё спальню, а не огромные комнаты.
    let family_bands = split(min_y, max_y, wing_count(height, height >= 16));
    let center_rooms: Vec<RoomPlan> = rooms.clone();
    // Сосед в центральной полосе с наибольшим общим участком стены; `None`
    // — общей стены нет. Залу — первенство при равенстве. Библиотека рядом
    // со столовой касается только своего крыла.
    let best_neighbour = |(wing_min_x, wing_max_x): (i64, i64), low: i64, high: i64, skip_hall: bool| -> Option<String> {
        center_rooms
            .iter()
            .filter(|room| !(skip_hall && room.zone_id == "hall"))
            .filter(|room| room.min_x == wing_max_x + 2 || room.max_x == wing_min_x - 2)
            .map(|room| (room.max_y.min(high) - room.min_y.max(low), room.zone_id.clone()))
            .filter(|(overlap, _)| *overlap >= 1)
            .max_by_key(|(overlap, zone)| (*overlap, zone == "hall"))
            .map(|(_, zone)| zone)
    };
    // Служебное крыло — от глубины дома: кухня у столовой, кладовая — только
    // через кухню, дальше людская и оружейная из центра.
    for (index, &(low, high)) in service_bands.iter().enumerate() {
        let zone = SERVICE[index.min(SERVICE.len() - 1)];
        rooms.push(RoomPlan::new(zone, service_x.0, low, service_x.1, high));
        if zone == "store" {
            link("kitchen", "store", "pantry-door".into());
            continue;
        }
        let neighbour = best_neighbour(service_x, low, high, false).unwrap_or_else(|| "hall".into());
        link(&neighbour, zone, format!("{zone}-door"));
    }
    // Хозяйское крыло — от фасада: гостиная и кабинет у зала, спальни — не
    // из зала, а из столовой, библиотеки или соседней комнаты крыла
    // (градиент приватности: зал → гостиная → кабинет → спальни).
    let mut previous = "";
    for (index, &(low, high)) in family_bands.iter().rev().enumerate() {
        let zone = FAMILY[index.min(FAMILY.len() - 1)];
        rooms.push(RoomPlan::new(zone, family_x.0, low, family_x.1, high));
        let neighbour = if zone.starts_with("bedroom") {
            best_neighbour(family_x, low, high, true).unwrap_or_else(|| previous.to_string())
        } else {
            best_neighbour(family_x, low, high, false).unwrap_or_else(|| "hall".into())
        };
        link(&neighbour, zone, format!("{zone}-door"));
        previous = zone;
    }
    EstatePlan { rooms, links }
}

/// Подпись помещения большого дома.
pub(crate) fn label(zone_id: &str) -> Option<&'static str> {
    Some(match zone_id {
        "hall" => "Парадный зал",
        "dining" => "Столовая",
        "library" => "Библиотека",
        "salon" => "Гостиная",
        "study" => "Кабинет",
        "bedroom" => "Хозяйская спальня",
        "bedroom-2" | "bedroom-3" => "Спальня",
        "kitchen" => "Кухня",
        "store" => "Кладовая",
        "servants" => "Людская",
        "armory" => "Оружейная",
        "workshop" => "Мастерская",
        _ => return None,
    })
}

/// Пол помещения большого дома: `(материал клетки, рисунок)`. Соседние
/// помещения различаются: паркет зала, тёмные доски столовой и кабинета,
/// шашка гостиной, плиты кухни и оружейной, простой настил спален.
fn floor(zone_id: &str, architecture: &str) -> Option<(&'static str, Option<&'static str>)> {
    Some(match zone_id {
        "hall" | "library" => ("wood", Some("parquet")),
        "dining" | "study" => ("wood", Some("planks-dark")),
        "salon" => ("marble", Some("checker")),
        "kitchen" | "armory" | "workshop" => ("stone", Some("flagstone")),
        "store" if architecture == "wood" => ("earth", None),
        "store" => ("stone", Some("flagstone")),
        "servants" => ("wood", Some("planks-dark")),
        "bedroom" | "bedroom-2" | "bedroom-3" => ("wood", None),
        _ => return None,
    })
}

/// Пол помещений большого дома поверх общего правила назначения. Дом из
/// льда, металла или песка держит свой материал, как в `room_floors`.
pub(crate) fn paint_floors(map: &mut TacticalMap, architecture: &str) -> MapResult<()> {
    if ["ice", "metal", "sand"].contains(&architecture) {
        return Ok(());
    }
    let mut chosen: Vec<(String, &'static str)> = Vec::new();
    for zone in map.zones.iter_mut() {
        if zone.kind != "interior" {
            continue;
        }
        let Some((material, pattern)) = floor(&zone.id, architecture) else { continue };
        zone.set_floor(pattern.map(str::to_string));
        chosen.push((zone.id.clone(), material));
    }
    for y in 0..map.height {
        for x in 0..map.width {
            let Some(cell) = tm::cell_at(map, x, y) else { continue };
            if !cell.passable {
                continue;
            }
            let Some((_, material)) = chosen.iter().find(|(zone, _)| zone == cell.zone) else { continue };
            if cell.material != *material {
                tm::set_cell(map, x, y, &CellPatch { material: Some(material), ..CellPatch::default() })?;
            }
        }
    }
    Ok(())
}
