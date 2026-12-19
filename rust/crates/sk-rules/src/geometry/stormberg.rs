//! Прогулка по Асстохану в метрах. В пределах одной локации клетка остаётся
//! на месте. Геометрия входит в сборку, в журнале хранится только итог шага.

use crate::pause::{rule, Interrupt};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::LazyLock;

mod jobs;
pub mod magic;
mod space;
pub(crate) mod scouts;
pub(crate) mod road;

const CITY: &str = "astohan-stormberg";
const SPAWN: Point = Point { x: 1104., z: 224. };

#[derive(Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
struct Point {
    x: f64,
    z: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Walk {
    version: u8,
    path: Vec<Waypoint>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Waypoint {
    x: f64,
    z: f64,
    #[serde(default)]
    jump: bool,
    #[serde(default)]
    floor: u8,
}

#[derive(Deserialize)]
struct Shape {
    x: f64,
    z: f64,
    #[serde(default)]
    yaw: f64,
    width: f64,
    depth: f64,
    #[serde(default)]
    radius: f64,
    #[serde(default)]
    jumpable: bool,
    #[serde(default)]
    relocated: bool,
    #[serde(default)]
    partition: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Water {
    z: f64,
    min_x: f64,
    max_x: f64,
}

#[derive(Deserialize)]
struct Place {
    id: String,
    x: f64,
    z: f64,
    radius: f64,
}

#[derive(Deserialize)]
struct Map {
    space: space::Space,
    places: Vec<Place>,
    buildings: Vec<Shape>,
    obstacles: Vec<Shape>,
    water: Vec<Water>,
    bridge: Vec<Water>,
    piers: Vec<Shape>,
    fortifications: Vec<Shape>,
    keep: Shape,
    warehouses: Vec<Shape>,
    #[serde(rename = "upperFloors")]
    upper_floors: Vec<UpperFloor>,
}

#[derive(Deserialize)]
struct UpperFloor {
    bounds: Shape,
    stairs: Shape,
    landing: Shape,
    obstacles: Vec<Shape>,
}

impl UpperFloor {
    fn passable(&self, p: Point) -> bool {
        self.bounds.contains(p) && !self.obstacles.iter().any(|b| b.furniture(p))
    }

    // В координатах марша подъём идёт от +z к −z. Оба этажа
    // перекрываются только на площадке. Если старый герой стоял в
    // дальней половине до появления лестницы, его выпускаем к площадке.
    fn stair_step(&self, previous: Point, p: Point, upper: bool) -> bool {
        if !self.stairs.contains(p) || self.landing.contains(p) {
            return true;
        }
        let (_, z) = self.landing.local(p);
        if upper {
            z < 0.
        } else {
            z > 0. || (self.stairs.contains(previous) && self.landing.local(previous).1 < z)
        }
    }
}

static MAP: LazyLock<Map> = LazyLock::new(|| {
    serde_json::from_str(include_str!("stormberg.json")).expect("Геометрия Асстохана")
});

impl Shape {
    fn contains(&self, p: Point) -> bool {
        let (u, v) = self.local(p);
        u <= self.width * 0.5 && v.abs() <= self.depth * 0.5
    }

    fn local(&self, p: Point) -> (f64, f64) {
        let (x, z) = (p.x - self.x, p.z - self.z);
        let (s, c) = self.yaw.sin_cos();
        ((x * c - z * s).abs(), x * s + z * c)
    }

    fn wall(&self, p: Point, radius: f64) -> bool {
        if (p.x - self.x).abs() > 12. || (p.z - self.z).abs() > 12. {
            return false;
        }
        let (u, v) = self.local(p);
        let (w, d) = (self.width / 2., self.depth / 2.);
        u <= w + 0.28 + radius
            && v.abs() <= d + 0.28 + radius
            && (u >= w - 0.46 - radius
                || v <= -d + 0.46 + radius
                || (v >= d - 0.46 - radius && u >= 1. - radius))
    }

    // Старая позиция может оказаться внутри переставленного декора площади.
    // Разрешаем только выход через ближайшую грань или наружу от угла.
    fn exiting(&self, from: Point, to: Point) -> bool {
        if !self.relocated || self.radius > 0. {
            return false;
        }
        let (s, c) = self.yaw.sin_cos();
        let local = |p: Point| {
            let (x, z) = (p.x - self.x, p.z - self.z);
            (x * c - z * s, x * s + z * c)
        };
        let (x, z) = local(from);
        let (a, b) = local(to);
        let (u, v) = (x.abs() - self.width / 2., z.abs() - self.depth / 2.);
        let outward = |p: f64, q: f64| {
            if p == 0. {
                q.abs()
            } else {
                p.signum() * (q - p)
            }
        };
        let (dx, dz) = (outward(x, a), outward(z, b));
        if u <= 0. && v <= 0. {
            return (u >= v && dx > 0.) || (v >= u && dz > 0.);
        }
        let (u, v) = (u.max(0.), v.max(0.));
        u * u + v * v < 0.29 * 0.29 && u * dx + v * dz > 0.
    }

    fn furniture(&self, p: Point) -> bool {
        let (x, z) = (p.x - self.x, p.z - self.z);
        if self.radius > 0. {
            return x * x + z * z < (self.radius + 0.29).powi(2);
        }
        if x.abs() + z.abs() > self.width + self.depth + 1. {
            return false;
        }
        let (u, v) = self.local(p);
        (u - self.width / 2.).max(0.).powi(2) + (v.abs() - self.depth / 2.).max(0.).powi(2)
            < 0.29 * 0.29
    }
}

fn wall(p: Point, radius: f64) -> bool {
    wall_except(p, radius, None)
}

fn wall_except(p: Point, radius: f64, except: Option<&Shape>) -> bool {
    let (x, z) = ((p.x - 1104.).abs(), (p.z - 175.).abs());
    ((3. - radius..=14. + radius).contains(&x) && z <= 1.36 + radius)
        || (x - 14.).powi(2) + z * z <= (2.9 + radius).powi(2)
        || MAP.buildings.iter().any(|b| !except.is_some_and(|house| std::ptr::eq(b, house)) && b.wall(p, radius))
        || MAP.fortifications.iter().any(|b| {
            if (p.x - b.x).abs() + (p.z - b.z).abs() > b.width + b.depth + 2. {
                return false;
            }
            let (u, v) = b.local(p);
            u < b.width / 2. + radius && v.abs() < b.depth / 2. + radius
        })
}

// У заклинаний отрезок может быть длиннее шага. Перегородок всего
// несколько, поэтому учитываем их на всей карте без отсечения по шагу.
fn visible_from_floor(a: Point, b: Point, distance: f64) -> bool {
    // Стены складов выгружены как отдельные препятствия на периметре,
    // в том числе два простенка по сторонам открытого прохода.
    static PARTITIONS: LazyLock<Vec<&Shape>> = LazyLock::new(|| {
        MAP.obstacles.iter().filter(|o| {
            o.partition || MAP.warehouses.iter().any(|house| {
                let (u, v) = house.local(Point { x: o.x, z: o.z });
                let edge = (u - house.width * 0.5).max(v.abs() - house.depth * 0.5);
                edge.abs() < 0.001
            })
        }).collect()
    });
    clear(a, b, distance, |p| {
        !wall(p, 0.) && !PARTITIONS.iter().any(|o| o.contains(p))
    })
}

// Перед проходом по отрезкам оставляем лишь препятствия в радиусе
// максимального шага с запасом на габариты предметов.
struct Corridor {
    obstacles: Vec<&'static Shape>,
    water: Vec<&'static Water>,
}

impl Corridor {
    fn new(p: Point) -> Self {
        Self::around(p, 12.)
    }

    fn around(p: Point, radius: f64) -> Self {
        Self {
            obstacles: MAP
                .obstacles
                .iter()
                .filter(|b| (b.x - p.x).abs() <= radius + 8. && (b.z - p.z).abs() <= radius + 8.)
                .collect(),
            water: MAP
                .water
                .iter()
                .filter(|w| {
                    (w.z - p.z).abs() <= radius + 1.
                        && w.min_x <= p.x + radius + 1.
                        && w.max_x >= p.x - radius - 1.
                })
                .collect(),
        }
    }

    fn passable(&self, p: Point, airborne: bool, over_gap: bool, previous: Option<Point>) -> bool {
        (3.0..=1597.0).contains(&p.x)
            && (3.0..=1021.0).contains(&p.z)
            && !wall(p, 0.31)
            && !self.obstacles.iter().any(|b| {
                !(airborne && b.jumpable && b.radius == 0.)
                    && b.furniture(p)
                    && !previous.is_some_and(|from| b.exiting(from, p))
            })
            && (over_gap
                || pier(p)
                || !self.water.iter().any(|w| {
                    (w.z - p.z).abs() <= 0.25 && p.x >= w.min_x - 0.25 && p.x <= w.max_x + 0.25
                }))
    }
}

// Створки открываются на клиенте при подходе. Не даём миновать порог
// прыжком, даже если на сервере проём доступен для обычного шага.
fn crosses_threshold(a: Point, b: Point) -> bool {
    MAP.buildings
        .iter()
        .chain(&MAP.warehouses)
        .chain([&MAP.keep])
        .any(|shape| {
            let inside = |p| {
                let (x, z) = shape.local(p);
                x < shape.width / 2. && z.abs() < shape.depth / 2.
            };
            inside(a) != inside(b)
        })
}

fn in_keep(p: Point) -> bool {
    let (u, v) = MAP.keep.local(p);
    u < MAP.keep.width * 0.5 && v.abs() < MAP.keep.depth * 0.5
}

fn pier(p: Point) -> bool {
    MAP.piers
        .iter()
        .any(|d| (p.x - d.x).abs() <= d.width / 2. && (p.z - d.z).abs() <= d.depth / 2.)
}

fn on_deck(p: Point) -> bool {
    pier(p)
        || MAP
            .bridge
            .iter()
            .any(|w| (w.z - p.z).abs() <= 0.25 && p.x >= w.min_x - 0.25 && p.x <= w.max_x + 0.25)
}

// Те же треугольники, что в terrain.ts. Высоты записаны в сантиметрах.
fn height(p: Point) -> f64 {
    const DATA: &[u8; 801 * 513 * 2] = include_bytes!("asstohan-height.bin");
    let sample = |k: usize| i16::from_le_bytes([DATA[2 * k], DATA[2 * k + 1]]) as f64 / 100.;
    let (x, z) = (p.x / 2., p.z / 2.);
    let k = z.floor() as usize * 801 + x.floor() as usize;
    let (a, b) = (x.fract(), z.fract());
    if a + b <= 1. {
        (1. - a - b) * sample(k) + a * sample(k + 1) + b * sample(k + 801)
    } else {
        (a + b - 1.) * sample(k + 802) + (1. - a) * sample(k + 801) + (1. - b) * sample(k + 1)
    }
}

fn clear(a: Point, b: Point, d: f64, mut free: impl FnMut(Point) -> bool) -> bool {
    let n = (d / 0.08).ceil().max(1.) as usize;
    (1..=n).all(|i| {
        let t = i as f64 / n as f64;
        free(Point {
            x: a.x + (b.x - a.x) * t,
            z: a.z + (b.z - a.z) * t,
        })
    })
}

fn request(input: &Value) -> Option<Walk> {
    let path = input["path"].as_array()?;
    if !(1..=128).contains(&path.len())
        || path.iter().filter(|p| p.get("jump").is_some()).count() > 1
        || path.iter().any(|p| {
            p.get("jump").is_some_and(|flag| flag != true)
                || p.get("floor").is_some_and(|floor| floor != 1)
        })
    {
        return None;
    }
    Walk::deserialize(input).ok().filter(|w| w.version == 1)
}

// Сходни и радиус вызова Ларса из tools/open-world/ferry-trip.ts.
const PORTAGE: Point = Point { x: 837., z: 794. };
const WILLOW: Point = Point { x: 631., z: 998. };
const UPSTREAM: Point = Point { x: 1035., z: 675. };
const DOWNSTREAM: Point = Point { x: 870., z: 752. };
const NORTH: Point = Point { x: 1017.25, z: 602.5 };
// Причалы лежат вне круга входа в Митглайд. Локация зависит от пути отряда.
fn ferry_route(input: &Value) -> Option<(Point, Point)> {
    const SOUTH: Point = Point { x: 1046.7, z: 670.3 };
    if input.as_object()?.len() != 2 || input["version"] != 1 {
        return None;
    }
    match (input["ferry_from"].as_str(), input["haul_from"].as_str()) {
        (Some("south"), None) => Some((SOUTH, NORTH)),
        (Some("north"), None) => Some((NORTH, SOUTH)),
        (None, Some("upstream")) => Some((UPSTREAM, DOWNSTREAM)),
        (None, Some("downstream")) => Some((DOWNSTREAM, UPSTREAM)),
        (None, Some("portage")) => Some((PORTAGE, WILLOW)),
        (None, Some("willow")) => Some((WILLOW, PORTAGE)),
        _ => None,
    }
}

pub(crate) fn at_willow_counter(state: &Value, actor: &str, x: f64, z: f64) -> bool {
    if state["mechanics"]["world_turns"].is_object()
        || sk_story::campaign_dialogues::awaits_departure(state, actor) {
        return false;
    }
    let Some(p) = position(state, actor) else { return false };
    let d = (x - p.x).hypot(z - p.z);
    // Сам прилавок непроходим. Проверяем подход к нему с улицы.
    d <= 2.6 && !crosses_threshold(p, Point { x, z })
        && Corridor::new(p).passable(p, false, false, None)
}

pub(crate) fn at_lower_wharf(state: &Value, actor: &str) -> bool {
    !state["mechanics"]["world_turns"].is_object()
        && state["mechanics"]["positions"][actor]["world"].is_object()
        && near_world_job(state, actor, state["scene"]["location_id"].as_str().unwrap_or_default(),
            DOWNSTREAM.x, DOWNSTREAM.z, 4.5)
}

pub fn valid_request(input: &Value) -> bool {
    request(input).is_some() || ferry_route(input).is_some()
}

pub(crate) fn world_surface(state: &Value) -> bool {
    MAP.places.iter().any(|place| state["scene"]["location_id"] == place.id)
        && sk_director::adventure_director::scene_level_index(state) == 0
}

fn active(state: &Value, actor: &str) -> bool {
    let decision = &state["agentInteraction"];
    let deciding = decision.is_object()
        && matches!(
            decision["status"].as_str(),
            None | Some("open" | "pending" | "voting")
        );
    world_surface(state)
        && !deciding
        && !state["pendingCheck"].is_object()
        && !state["pendingAction"].is_object()
        && !state["pendingClarification"].is_object()
        && !sk_core::game::combat(state)["reaction_window"].is_object()
        && crate::validate::assert_world_walk_available(state).is_ok()
        && sk_society::law_and_order::custody_for(state, actor).is_none()
        && sk_core::game::player_actor(state, actor).is_some_and(sk_core::game::is_living_actor)
        && sk_npc_world::npc_positioning::guard_response::inquiry(state, actor).is_none()
}

mod flooded_bank;
mod indoor_origin;
mod mittlayd;

// Переправу и перестроенные поселения восстанавливаем по их прежним
// правилам. В остальных домах разрешаем лишь отступ внутрь той же комнаты.
fn restored_origin(state: &Value, actor: &str, world: &Value) -> Option<Point> {
    if flooded_bank::stranded(state, world) {
        return Some(NORTH);
    }
    let p = Point { x: world["x"].as_f64()?, z: world["z"].as_f64()? };
    let ford = (594.0..=625.0).contains(&p.x) && (970.0..=1014.0).contains(&p.z);
    if world.get("floor").is_some() || world["location_id"] != state["scene"]["location_id"]
        || !world_surface(state) || sk_core::game::combat_active(state) {
        return None;
    }
    if ford {
        return doorstep(MAP.buildings.iter().find(|b| b.wall(p, 0.31))?);
    }
    if mittlayd::in_village(p) {
        return mittlayd::restore(p);
    }
    indoor_origin::restore(state, actor, p)
}

fn doorstep(house: &Shape) -> Option<Point> {
    let (sin, cos) = house.yaw.sin_cos();
    let outward = house.depth / 2. + 1.25;
    let exit = Point { x: house.x + outward * sin, z: house.z + outward * cos };
    Corridor::new(exit).passable(exit, false, false, None).then_some(exit)
}

// После фильтрации видимости корректируем только уже доступные координаты.
// Исходный журнал и тактическая позиция остаются без изменений.
pub fn project_ferry_bank(state: &Value, room: &mut Value) {
    let Some(positions) = room.pointer_mut("/mechanics/positions").and_then(Value::as_object_mut) else {
        return;
    };
    for (id, position) in positions {
        let Some(world) = position.get_mut("world") else { continue };
        if let Some(exit) = restored_origin(state, id, world) {
            if sk_core::game::player_actor(state, id).is_some() {
                world["x"] = json!(exit.x);
                world["z"] = json!(exit.z);
            }
        }
    }
}

fn walk_origin(state: &Value, actor: &str) -> Option<Point> {
    if !active(state, actor) {
        return None;
    }
    actor_point(state, actor)
}

fn actor_point(state: &Value, actor: &str) -> Option<Point> {
    let point = &state["mechanics"]["positions"][actor];
    if !point.is_object() {
        return None;
    }
    let Some(world) = point.get("world") else {
        let place = MAP
            .places
            .iter()
            .find(|place| state["scene"]["location_id"] == place.id)?;
        return Some(if place.id == CITY {
            SPAWN
        } else {
            Point {
                x: place.x,
                z: place.z,
            }
        });
    };
    if world["location_id"] != state["scene"]["location_id"] {
        return None;
    }
    if let Some(exit) = restored_origin(state, actor, world) {
        return Some(exit);
    }
    let p = Point {
        x: world["x"].as_f64()?,
        z: world["z"].as_f64()?,
    };
    ((3.0..=1597.0).contains(&p.x) && (3.0..=1021.0).contains(&p.z)).then_some(p)
}

pub(crate) fn under_roof(state: &Value, id: &str, cell: sk_geometry::Point) -> bool {
    let site = &sk_core::game::combat(state)["world_origin"]["center"];
    let convert = if state["world_assault"].is_object() { road::assault_world } else { road::world };
    let at = convert(site, &crate::tactical_geometry::point_json(cell), &state["scene"]["location_id"]);
    let world = at.as_ref().unwrap_or(&state["mechanics"]["positions"][id]["world"]);
    let (Some(x), Some(z)) = (world["x"].as_f64(), world["z"].as_f64()) else { return false };
    let p = Point { x, z };
    world["floor"] == 1 || MAP.buildings.iter().chain(&MAP.warehouses).chain([&MAP.keep]).any(|shape| shape.contains(p))
}

pub mod residents;

/// У предметов есть и тактические цели. В бою дальность и уровни задаёт
/// его собственная карта, а в мирной сцене учитываем этаж прогулки.
pub(crate) fn same_floor(state: &Value, actor: &str, target: &str) -> bool {
    let up = |id: &str| {
        let world = &state["mechanics"]["positions"][id]["world"];
        world["location_id"] == CITY && world["floor"] == 1
    };
    state["scene"]["location_id"] != CITY
        || sk_core::game::combat_active(state)
        || up(actor) == up(target)
}

/// Стационарные собеседники, прилавки и уличные объекты стоят внизу.
/// Их досягаемость нельзя определять только по горизонтальной проекции.
fn position(state: &Value, actor: &str) -> Option<Point> {
    let world = &state["mechanics"]["positions"][actor]["world"];
    if world.get("floor").is_some() {
        return None;
    }
    let p = walk_origin(state, actor)?;
    (!MAP.upper_floors.iter().any(|room| room.stairs.contains(p))).then_some(p)
}

/// Площадь, окрестности и нижний этаж ратуши проверяются в одной системе
/// координат. Открытая цель на карте не даёт права действовать сквозь стену.
pub(crate) fn near_city_job(state: &Value, actor: &str, x: f64, z: f64, range: f64) -> bool {
    near_world_job(state, actor, CITY, x, z, range)
}

pub(crate) fn near_world_job(state: &Value, actor: &str, location: &str, x: f64, z: f64, range: f64) -> bool {
    if state["scene"]["location_id"] != location || sk_story::campaign_dialogues::awaits_departure(state, actor) {
        return false;
    }
    let Some(p) = position(state, actor) else { return false };
    let d = (p.x - x).hypot(p.z - z);
    d <= range && Corridor::new(p).passable(p, false, false, None)
        && visible_from_floor(p, Point {x,z}, d)
}

/// Для дорожных встреч и камеры прогулки радиус измеряется в метрах мира.
/// Проверку преград выполняем в исходных координатах атласа.
pub(crate) fn near_road_event(state: &Value, actor: &str, x: f64, z: f64, metres: f64) -> bool {
    if !state["mechanics"]["positions"][actor]["world"].is_object()
        || state["mechanics"]["world_turns"].is_object()
        || sk_story::campaign_dialogues::awaits_departure(state, actor)
    {
        return false;
    }
    let Some(p) = position(state, actor) else { return false };
    let target = Point { x, z };
    MAP.space.chord(p, target) <= metres
        && Corridor::new(p).passable(p, false, false, None)
        && visible_from_floor(p, target, (p.x - x).hypot(p.z - z))
}

/// Центр чаши совпадает с detail_fountain из interiors-streets.ts.
/// У края нельзя набирать воду изнутри самой чаши или сквозь предметы.
pub(crate) fn at_fountain(state: &Value, actor: &str) -> bool {
    if state["scene"]["location_id"] != CITY
        || sk_story::campaign_dialogues::awaits_departure(state, actor)
    {
        return false;
    }
    let Some(p) = position(state, actor) else {
        return false;
    };
    let center = Point {
        x: 1098.2,
        z: 210.48,
    };
    let d = (p.x - center.x).hypot(p.z - center.z);
    d <= 2.6
        && Corridor::new(p).passable(p, false, false, None)
        && clear(p, center, d, |q| !wall(q, 0.))
}

pub fn vendor_nearby(state: &Value, actor: &str, vendor: &str) -> bool {
    if state["scene"]["location_id"] != CITY {
        return false;
    }
    let Some(p) = position(state, actor) else {
        return false;
    };
    let Some(shop) = crate::merchants::stormberg_vendor(vendor) else {
        return false;
    };
    let (Some(x), Some(z)) = (shop["x"].as_f64(), shop["z"].as_f64()) else {
        return false;
    };
    let d = (p.x - x).hypot(p.z - z);
    d <= 3. && visible_from_floor(p, Point { x, z }, d)
}

pub(crate) fn can_walk(state: &Value, actor: &str) -> bool {
    walk_origin(state, actor).is_some() && !sk_story::campaign_dialogues::awaits_departure(state, actor)
}

pub(crate) fn destination(state: &Value, actor: &str, input: &Value) -> Result<(Value, f64), Interrupt> {
    let mut p = walk_origin(state, actor).ok_or_else(|| {
        rule::<Interrupt>(
            "Для прогулки нужен свободный герой в Асстохане вне боя",
            "WORLD_WALK_UNAVAILABLE",
        )
    })?;
    if sk_story::campaign_dialogues::awaits_departure(state, actor) {
        return Err(rule(
            "Сначала завершите встречу с Аресом и выберите отправление в путь.",
            "WORLD_DEPARTURE_REQUIRED",
        ));
    }
    if let Some((from, to)) = ferry_route(input) {
        if input["haul_from"] == "upstream" && !crate::resolve::errands::cargo::booked(state)
            && !crate::resolve::errands::willow::booked(state, 2) {
            return Err(rule("Сначала договоритесь с Гердом о доставке ржи.", "HAUL_NOT_BOOKED"));
        }
        if input["haul_from"] == "portage" && !crate::resolve::errands::willow::booked(state, 4) {
            return Err(rule("Заберите накладную до перехода за мост.", "WAYBILL_REQUIRED"));
        }
        let world = &state["mechanics"]["positions"][actor]["world"];
        if state["mechanics"]["world_turns"].is_object() || world.get("floor").is_some() {
            return Err(rule("Для переправы вернитесь к свободной прогулке.", "FERRY_UNAVAILABLE"));
        }
        let distance = (from.x - p.x).hypot(from.z - p.z);
        if !world.is_object() || distance > 4.5 || !Corridor::new(p).passable(p, false, false, None) {
            return Err(rule("Подойдите к причалу отправления.", "FERRY_TOO_FAR"));
        }
        if !Corridor::new(to).passable(to, false, false, None) {
            return Err(rule("Выход с парома перекрыт.", "FERRY_UNAVAILABLE"));
        }
        return Ok((
            json!({"location_id":world["location_id"],"x":to.x,"z":to.z}),
            MAP.space.chord(from, to),
        ));
    }
    let walk = request(input).ok_or_else(|| {
        rule::<Interrupt>("Нужны точки маршрута по Асстохану", "INVALID_WORLD_WALK")
    })?;
    // В переходной полосе проекция отклоняет путь в сторону. Охватываем
    // все точки атласа, даже если длина в метрах укладывается в один шаг.
    let radius = walk.path.iter().fold(12_f64, |r, q| {
        r.max((q.x - p.x).abs()).max((q.z - p.z).abs())
    });
    let corridor = Corridor::around(p, radius);
    let obstacles = jobs::obstacles(state);
    let admitted = crate::resolve::errands::admitted(state, actor);
    let mut location = state["scene"]["location_id"].as_str().unwrap_or_default();
    let mut total = 0.;
    let mut previous = p;
    let mut floor = match state["mechanics"]["positions"][actor]["world"].get("floor") {
        None => 0,
        Some(n) if n == 1 && location == CITY => 1,
        _ => return Err(rule("Неизвестный этаж прогулки", "WORLD_WALK_UNAVAILABLE")),
    };
    for Waypoint {
        x,
        z,
        jump,
        floor: next,
    } in walk.path
    {
        let q = Point { x, z };
        let d = (p.x - q.x).hypot(p.z - q.z);
        let metres = MAP.space.distance(p, q, d);
        total += metres;
        let upper = if floor == 1 {
            Some(
                MAP.upper_floors
                    .iter()
                    .find(|room| room.passable(p))
                    .ok_or_else(|| {
                        rule::<Interrupt>("Герой вне верхнего этажа", "WORLD_WALK_UNAVAILABLE")
                    })?,
            )
        } else {
            None
        };
        if jump
            && (floor == 1
                || next == 1
                || MAP.upper_floors.iter().any(|room| room.stairs.contains(p)))
        {
            return Err(rule(
                "На лестнице и верхнем этаже идите шагом",
                "WORLD_WALK_BLOCKED",
            ));
        }
        if jump {
            // Прыжок в длину с места: половина Силы в футах.
            let strength = sk_core::game::player_actor(state, actor)
                .and_then(|hero| hero["abilities"]["str"].as_f64())
                .unwrap_or(10.)
                .clamp(1., 30.);
            if metres <= 0. || metres > strength * 0.1524 + 1e-9 {
                return Err(rule(
                    "Дальность прыжка с места ограничена Силой героя.",
                    "WORLD_JUMP_DISTANCE",
                ));
            }
            if crosses_threshold(p, q)
                || !corridor.passable(p, false, false, None)
                || !corridor.passable(q, false, false, None)
            {
                return Err(rule("Для прыжка нужны свободные места отрыва и приземления без дверного порога между ними.", "WORLD_WALK_BLOCKED"));
            }
        }
        let over_gap = jump && pier(p) && pier(q);
        if total > 12.000001
            || !total.is_finite()
            || (floor == 0 && obstacles.iter().any(|prop| prop.blocks(p, q)))
            || !clear(p, q, d, |point| {
                if let Some(room) = upper {
                    if !room.passable(point) || !room.stair_step(previous, point, true) {
                        return false;
                    }
                    previous = point;
                    return true;
                }
                if (!admitted && in_keep(point))
                    || MAP.upper_floors.iter().any(|room| {
                        (jump && room.stairs.contains(point))
                            || !room.stair_step(previous, point, false)
                    })
                    || !corridor.passable(point, jump, over_gap, (!jump).then_some(previous))
                {
                    return false;
                }
                let step = (point.x - previous.x).hypot(point.z - previous.z);
                if !over_gap
                    && !(on_deck(point) && on_deck(previous))
                    && (height(point) - height(previous)).abs() > 1.12 * step + 0.01
                {
                    return false;
                }
                if let Some(place) = MAP.places.iter().find(|place| {
                    place.id != location
                        && (point.x - place.x).powi(2) + (point.z - place.z).powi(2)
                            <= place.radius.powi(2)
                }) {
                    location = &place.id;
                }
                previous = point;
                true
            })
        {
            let message = if floor == 0 && !corridor.passable(p, false, false, None)
                && MAP.buildings.iter().any(|house| house.contains(p)) {
                "Сохранённое место занято препятствием. Безопасный выход по этому пути не найден."
            } else {
                "Маршрут слишком длинный или проходит через препятствие"
            };
            return Err(rule(message, "WORLD_WALK_BLOCKED"));
        }
        if next != floor {
            // Последняя точка отрезка принадлежит обоим этажам. Ни адрес
            // здания, ни исходный этаж не принимаем от клиента.
            if location != CITY
                || !corridor.passable(q, false, false, None)
                || !MAP
                    .upper_floors
                    .iter()
                    .any(|room| room.landing.contains(q) && room.passable(q))
            {
                return Err(rule(
                    "Между этажами можно пройти только по лестнице",
                    "WORLD_WALK_BLOCKED",
                ));
            }
            floor = next;
        }
        p = q;
    }
    if total == 0. {
        return Err(rule("Выберите новую точку маршрута", "INVALID_WORLD_WALK"));
    }
    let mut world = json!({"location_id":location,"x":p.x,"z":p.z});
    if floor == 1 {
        world["floor"] = json!(1);
    }
    Ok((world, total))
}
/// Временная отметка доступна только с собственной позиции на том же этаже.
/// Радиус ограничен коридором, для которого собраны все перегородки.
pub fn sees_world_ping(state: &Value, actor: &str, x: f64, z: f64, floor: u8) -> bool {
    let Some(p) = walk_origin(state, actor) else { return false };
    let world = &state["mechanics"]["positions"][actor]["world"];
    if world["floor"].as_u64().unwrap_or(0) != u64::from(floor)
        || sk_story::campaign_dialogues::awaits_departure(state, actor)
        || crate::spells::field::blind(state, actor) {
        return false;
    }
    let q = Point { x, z };
    let d = (p.x - x).hypot(p.z - z);
    if d > 12. || MAP.space.chord(p, q) > 18. {
        return false;
    }
    match floor {
        0 => visible_from_floor(p, q, d) && Corridor::new(p).passable(q, false, false, None),
        1 => MAP.upper_floors.iter().any(|room| room.passable(p) && clear(p, q, d, |at| room.passable(at))),
        _ => false,
    }
}

/// На нижнем этаже учитываем стены, но сама мебель сундука не преграждает
/// руку. Наверху обе точки обязаны лежать в одном помещении.
pub(crate) fn near_world_chest(state: &Value, actor: &str, x: f64, z: f64, floor: u8) -> bool {
    if floor == 0 {
        return near_road_event(state, actor, x, z, 1.8);
    }
    let world = &state["mechanics"]["positions"][actor]["world"];
    if world["floor"] != 1 || state["mechanics"]["world_turns"].is_object()
        || sk_story::campaign_dialogues::awaits_departure(state, actor) {
        return false;
    }
    let Some(p) = walk_origin(state, actor) else { return false };
    let q = Point { x, z };
    MAP.space.chord(p, q) <= 1.8 && MAP.upper_floors.iter().any(|room| {
        room.passable(p) && room.bounds.contains(q)
            && clear(p, q, (p.x-x).hypot(p.z-z), |at| {
                !room.obstacles.iter().any(|o| o.partition && o.contains(at))
            })
    })
}

/// После боя вещь остаётся на том же этаже, за теми же преградами.
pub(crate) fn ground_item_distance(state: &Value, actor: &str, at: &Value) -> Option<f64> {
    let x = at["x"].as_f64()?;
    let z = at["z"].as_f64()?;
    let floor = u8::from(at["floor"] == 1);
    if state["mechanics"]["world_turns"].is_object() || !sees_world_ping(state, actor, x, z, floor) {
        return None;
    }
    Some(MAP.space.chord(walk_origin(state, actor)?, Point { x, z }) / 0.3048)
}
