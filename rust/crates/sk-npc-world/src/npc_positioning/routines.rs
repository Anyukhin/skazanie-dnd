//! Суточные занятия фоновых жителей. Цели выводятся из часов и открытой
//! обстановки. Двигаться или ждать решает общий планировщик.

use super::{actor_occupied_cells, actor_position_of, array, cell_at, npc_activity, opt_integer, placement_cells, prop_cells, routes, square_cells, tag_suffix, world_placements, TacticalMap, TacticalProp};
use serde_json::{json, Value};
use sk_social::promise_words::CAMPAIGN_START_MINUTE_OF_DAY;
use sk_tactical::tactical_map::edge_neighbor;

type Point = (i64, i64);

#[derive(Clone, Copy, PartialEq)]
enum Task {
    Work,
    Meal,
    Rest,
    Kitchen,
    Supplies,
    Accounts,
    Grain,
    Water,
    Firewood,
    LocalWater,
    Yard,
    Break,
    Stock,
}

struct Stop {
    task: Task,
    at: Point,
}

fn task_at(hour: i64, occupation: &str, anchor: &str) -> Task {
    match (hour, occupation, anchor) {
        (22..=23 | 0..=5, _, _) => Task::Rest,
        (10..=11 | 16..=17, "cook", "bar_counter") => Task::Kitchen,
        (9..=10 | 15..=16, "craft", "millstone") => Task::Grain,
        (10..=11, "tend", _) => Task::Water,
        (12..=13, "trade" | "study" | "craft", _)
        | (14..=15, "carry" | "tend" | "fish", _)
        | (19..=20, "idle", "bar_counter") => Task::Meal,
        _ => Task::Work,
    }
}

// Запасные цели проверяем лишь после штатного дела. Наличие стойки
// или повара само по себе не означает, что еда доступна.
fn alternatives(task: Task, occupation: &str) -> &'static [Task] {
    match (task, occupation) {
        (Task::Meal | Task::Rest, _) => &[Task::Break],
        (Task::Accounts, _) => &[Task::Stock],
        (Task::Kitchen, _) | (Task::Supplies, "cook") => &[Task::Firewood, Task::LocalWater],
        (Task::Supplies, "carry") => &[Task::Yard, Task::LocalWater, Task::Firewood],
        (Task::Supplies, _) => &[Task::Firewood, Task::Stock],
        (Task::Water, _) => &[Task::LocalWater],
        _ => &[],
    }
}

// Не посылаем к первому попавшемуся столу в чужую спальню.
// На общей карте допустимы ещё и предметы в пределах самой рабочей зоны.
fn assets(task: Task, zone: &str, home: &str, public_room: bool, yard: bool) -> &'static [&'static str] {
    let common = public_room || zone == home || matches!(zone, "inn-hall" | "tavern-hall" | "tavern" | "fire-circle" | "square");
    match task {
        Task::Meal if common => &["table_long", "table_round", "bar_counter", "campfire", "table"],
        Task::Rest if common => &["bench", "armchair", "campfire", "chair"],
        Task::Supplies if common || yard => &["crate", "sack", "grain_sacks", "barrel", "cart", "woodpile", "market_stall", "goods_baskets"],
        Task::Accounts if common || yard => &["scales_table", "shop_counter", "market_stall", "notice_board", "writing_desk"],
        Task::Kitchen if zone == home || matches!(zone, "inn-kitchen" | "tavern-kitchen" | "kitchen") => &["cauldron", "kitchen_stove", "prep_table"],
        Task::Grain if zone == home || zone == "mill-granary" => &["grain_sacks", "flour_bin"],
        Task::Water if common => &["town_well", "well"],
        Task::LocalWater if common || yard => &["town_well", "well", "water_barrel", "rain_barrel", "fountain"],
        Task::Firewood if common || yard => &["firewood_stack", "woodpile"],
        Task::Yard if common || yard => &["hitching_post", "water_trough", "fruit_cart", "crate_stack", "barrel_stack"],
        Task::Break if common || yard => &["bench", "campfire", "bedroll_cluster", "fallen_log", "tree_stump", "chair"],
        Task::Stock if common || yard => &["crate_stack_goods", "goods_baskets", "fruit_cart", "pottery_stand", "barrel_stack", "crate_stack", "sack"],
        _ => &[],
    }
}

fn visible_prop<'a>(map: &'a TacticalMap, prop: &TacticalProp) -> Option<(&'a str, Point)> {
    if prop.state == "destroyed" || prop.mount.is_some() || prop.transition.is_some() {
        return None;
    }
    let (x, y) = prop.footprint.first().map_or((prop.x.floor() as i64, prop.y.floor() as i64), |p| (p.x, p.y));
    let cell = cell_at(map, x, y)?;
    cell.revealed.then_some((cell.zone, (x, y)))
}

fn distance(a: Point, b: Point) -> u64 {
    a.0.abs_diff(b.0) + a.1.abs_diff(b.1)
}

// Сохраняем уже занятое жителем место. Для нового гостя сначала проверяем
// подход у того же стола, затем другие открытые места по пути от работы.
fn beside(map: &TacticalMap, prop: &TacticalProp, origin: Point, keep: Option<Point>, available: impl Fn(Point) -> bool) -> Option<Point> {
    let (zone, _) = visible_prop(map, prop)?;
    let mut spots = Vec::new();
    for (x, y) in prop_cells(prop) {
        for dy in -1..=1 {
            for dx in -1..=1 {
                let p = (x + dx, y + dy);
                if (dx == 0 && dy == 0) || !cell_at(map, p.0, p.1).is_some_and(|c| {
                    c.zone == zone && c.revealed && c.passable && c.hazard_id.is_none() && c.surface == "none" && c.move_cost == 1
                }) {
                    continue;
                }
                spots.push((Some(p) != keep, distance(p, origin), p.1, p.0));
            }
        }
    }
    spots.sort_unstable();
    spots.dedup();
    spots.into_iter().map(|(_, _, y, x)| (x, y)).find(|&p| {
        !map.doors.iter().any(|d| p == (d.x, d.y) || p == edge_neighbor(d.x, d.y, d.dir))
            && !map.spawn_points.iter().any(|s| p == (s.x, s.y))
            && !map.props.iter().any(|o| {
                o.mount.is_none() && o.state != "destroyed" && if o.footprint.is_empty() {
                    p == (o.x.floor() as i64, o.y.floor() as i64)
                } else {
                    o.footprint.iter().any(|c| p == (c.x, c.y))
                }
            })
            && available(p)
    })
}

fn stop(state: &Value, npc: &Value, post: &Value, map: &TacticalMap) -> Option<Stop> {
    let tags = array(npc.get("tags"));
    if !npc["id"].as_str()?.starts_with("resident-") || post["npc_id"] != npc["id"]
        || !tags.iter().any(|v| v == "resident") || tags.iter().any(|v| v == "fixed-post")
        || npc["available"] == false || !array(npc.get("schedule")).is_empty()
        || state["mechanics"]["combat"]["active"] == true
    {
        return None;
    }
    let elapsed = opt_integer(state["mechanics"]["world_time"].get("elapsed_minutes"))?.max(0);
    let hour = (elapsed.rem_euclid(1440) + CAMPAIGN_START_MINUTE_OF_DAY) % 1440 / 60;
    if post["location_id"].as_str()? != map.location_id || npc.get("location_id").and_then(Value::as_str)
        .is_some_and(|id| !id.is_empty() && id != map.location_id)
    {
        return None;
    }
    let occupation = tag_suffix(npc, "activity:")?;
    if !matches!(occupation.as_str(), "carry" | "cook" | "craft" | "fish" | "idle" | "study" | "tend" | "trade") {
        return None;
    }
    let anchor_id = tag_suffix(npc, "anchor:").unwrap_or_else(|| post["anchor_prop_id"].as_str().unwrap_or_default().to_owned());
    let current = (opt_integer(post.get("x"))?, opt_integer(post.get("y"))?);
    let procedural = crate::residents::temperament(npc).is_some();
    let station: Option<Point> = tag_suffix(npc, "station:").and_then(|value| {
        let (x, y) = value.split_once(',')?;
        Some((x.parse().ok()?, y.parse().ok()?))
    });
    let anchor = map.prop(&anchor_id).and_then(|p| visible_prop(map, p).map(|site| (p, site)));
    // За закрытой дверью может быть кухня. Пока её не видно, известен
    // только назначенный жителю пост во дворе, без данных скрытого предмета.
    let (home, origin, asset) = match anchor {
        Some((prop, (zone, point))) => (zone, point, prop.asset_id.as_str()),
        None if procedural => {
            let at = station?;
            let cell = cell_at(map, at.0, at.1).filter(|c| c.revealed && c.passable && c.hazard_id.is_none())?;
            (cell.zone, at, "")
        }
        None => return None,
    };
    let task = match (procedural, hour, occupation.as_str()) {
        (true, 9..=10, "study") => Task::Accounts,
        (true, 9..=10, "carry" | "craft" | "fish" | "cook") => Task::Supplies,
        (true, 11 | 17, "cook") => Task::Kitchen,
        (true, 15, "cook") => Task::Meal,
        _ => task_at(hour, &occupation, asset),
    };
    let blocked = std::cell::OnceCell::new();
    let available = |at| {
        if at == current {
            return true;
        }
        let cells = blocked.get_or_init(|| {
            let mut occupied = actor_occupied_cells(state);
            for other in world_placements(&state["npc_world"]) {
                if other["location_id"] == post["location_id"] && other["npc_id"] != npc["id"] {
                    occupied.extend(placement_cells(other.get("footprint"), other));
                }
            }
            let mut cells = routes::obstacles(map, &occupied);
            // То же место для беседы, что и при самом шаге. Если герой
            // подошёл к столу, не выбираем путь сквозь его соседей.
            for hero in array(state.get("players")) {
                if let Some((x, y)) = actor_position_of(state, hero) {
                    for (hx, hy) in square_cells(hero.get("footprint"), x, y) {
                        for dy in -2..=2 {
                            for dx in -2..=2 {
                                cells.insert((hx + dx, hy + dy));
                            }
                        }
                    }
                }
            }
            cells
        });
        !cells.contains(&at) && routes::path(map, current, at, cells, |_, _| false).is_some()
    };
    let backup = if procedural { alternatives(task, &occupation) } else { &[] };
    for task in std::iter::once(task).chain(backup.iter().copied()).filter(|t| *t != Task::Work) {
        let mut candidates: Vec<_> = map.props.iter().filter_map(|prop| {
            if prop.id == anchor_id {
                return None;
            }
            let (zone, at) = visible_prop(map, prop)?;
            let public_room = procedural && map.zones.iter().any(|z| z.id == zone && matches!(z.label.as_str(),
                "Таверна" | "Постоялый двор" | "Питейный дом" | "Общий зал" | "Трактир"));
            let yard = procedural && matches!(zone, "street" | "common" | "yard" | "field" | "path");
            let rank = assets(task, zone, home, public_room, yard).iter().position(|a| *a == prop.asset_id)?;
            let span = distance(origin, at);
            (span <= 32).then_some((rank, span, prop))
        }).collect();
        candidates.sort_by_key(|&(rank, span, prop)| {
            let table = matches!(prop.asset_id.as_str(), "table_long" | "table_round" | "table");
            let staying = matches!(task, Task::Meal | Task::Rest | Task::Break)
                && prop_cells(prop).iter().any(|&(x, y)| x.abs_diff(current.0).max(y.abs_diff(current.1)) <= 1);
            let priority = if task == Task::Meal { usize::from(!table) } else { rank };
            (!staying, priority, span, &prop.id)
        });
        for (_, _, prop) in candidates {
            if let Some(at) = beside(map, prop, origin, Some(current), available) {
                return Some(Stop { task, at });
            }
        }
    }
    // До первой вылазки сохраняется обычная прогулка у рабочего места.
    // Якорь хранится в профиле и не меняется даже после смены комнаты.
    if post["placement_reason"] != "resident-route-v1" && anchor.is_none_or(|(prop, _)| {
        prop_cells(prop).iter().any(|&(x, y)| x.abs_diff(current.0).max(y.abs_diff(current.1)) <= 2)
    }) {
        return None;
    }
    if let Some(at) = station {
        if cell_at(map, at.0, at.1).is_some_and(|c| c.revealed && c.passable && c.hazard_id.is_none()) && available(at) {
            return Some(Stop { task: Task::Work, at });
        }
    }
    Some(Stop { task: Task::Work, at: beside(map, anchor?.0, origin, None, available)? })
}

pub fn routine_goal(state: &Value, npc: &Value, post: &Value, map: &TacticalMap) -> Option<Point> {
    stop(state, npc, post, map).map(|goal| goal.at)
}

pub fn routine_activity(state: &Value, npc: &Value, post: &Value, map: &TacticalMap) -> Option<Value> {
    let goal = stop(state, npc, post, map)?;
    let arrived = goal.at == (opt_integer(post.get("x"))?, opt_integer(post.get("y"))?);
    let (kind, text) = match (goal.task, arrived) {
        (Task::Work, true) => return npc_activity(npc),
        (Task::Work, false) => ("return", "Возвращается к работе"),
        (Task::Meal, false) => ("walk", "Идёт перекусить"),
        (Task::Meal, true) => ("idle", "Обедает"),
        (Task::Supplies, false) => ("walk", "Идёт за припасами"),
        (Task::Supplies, true) => ("carry", "Разбирает припасы"),
        (Task::Accounts, false) => ("walk", "Идёт сверить записи"),
        (Task::Accounts, true) => ("study", "Сверяет записи"),
        (Task::Rest, false) => ("walk", "Ищет место для отдыха"),
        (Task::Rest, true) => ("idle", "Отдыхает"),
        (Task::Kitchen, false) => ("walk", "Спешит на кухню"),
        (Task::Kitchen, true) => ("cook", "Готовит горячее"),
        (Task::Grain, false) => ("walk", "Идёт проверить припасы"),
        (Task::Grain, true) => ("craft", "Проверяет запасы для помола"),
        (Task::Firewood, false) => ("walk", "Идёт проверить запас дров"),
        (Task::Firewood, true) => ("carry", "Перебирает дрова"),
        (Task::LocalWater, false) => ("walk", "Идёт за водой для работы"),
        (Task::LocalWater, true) => ("carry", "Набирает воду для работы"),
        (Task::Yard, false) => ("walk", "Идёт осмотреть место разгрузки"),
        (Task::Yard, true) => ("carry", "Проверяет место для груза"),
        (Task::Break, false) => ("walk", "Идёт передохнуть"),
        (Task::Break, true) => ("idle", "Отдыхает"),
        (Task::Stock, false) => ("walk", "Идёт проверить запасы"),
        (Task::Stock, true) => ("study", "Сверяет остатки"),
        (Task::Water, false) => ("walk", "Идёт за водой"),
        (Task::Water, true) => ("carry", "Набирает воду"),
    };
    Some(json!({"kind":kind,"text":text}))
}
