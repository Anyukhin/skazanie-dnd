//! Непрерывная геометрия заклинаний. Точки хранятся в атласе прогулки,
//! дальность и радиус измеряются в метрах отображаемого мира.
use super::{
    active, actor_point, clear, in_keep, visible_from_floor, world_surface, Corridor, Point, CITY,
    MAP,
};
use crate::pause::{rule, Halt};
use serde_json::{json, Value};

const METRES_PER_FOOT: f64 = 0.3048;

fn floor(v: &Value) -> Option<u8> {
    match v.get("floor") {
        None => Some(0),
        Some(n) if n == 0 => Some(0),
        Some(n) if n == 1 => Some(1),
        _ => None,
    }
}

pub(crate) fn distance_feet(a: &Value, b: &Value) -> Option<f64> {
    Some(MAP.space.chord(point(a)?, point(b)?) / METRES_PER_FOOT)
}

fn inside(p: Point) -> bool {
    (3.0..=1597.0).contains(&p.x) && (3.0..=1021.0).contains(&p.z)
}

fn point(v: &Value) -> Option<Point> {
    let p = Point {
        x: v["x"].as_f64()?,
        z: v["z"].as_f64()?,
    };
    inside(p).then_some(p)
}

/// Проверка формы команды на границе HTTP. Геометрию проверяем в движке.
pub fn valid_world_point(input: &Value) -> bool {
    input
        .as_object()
        .is_some_and(|o| o.keys().all(|k| matches!(k.as_str(), "x" | "z" | "floor")))
        && input["x"].is_number()
        && input["z"].is_number()
        && floor(input).is_some()
}

/// Позиция участника области. Неспособность ходить не защищает от взрыва.
pub(crate) fn position(state: &Value, actor: &str) -> Option<Value> {
    if !world_surface(state)
        || sk_core::game::combat_active(state)
        || sk_story::campaign_dialogues::awaits_departure(state, actor)
        || sk_core::game::player_actor(state, actor).is_none()
    {
        return None;
    }
    let p = actor_point(state, actor)?;
    let level = floor(&state["mechanics"]["positions"][actor]["world"])?;
    let location = &state["scene"]["location_id"];
    if level == 1 && (location != CITY || !MAP.upper_floors.iter().any(|room| room.passable(p))) {
        return None;
    }
    Some(json!({"x":p.x,"z":p.z,"floor":level,"location_id":location}))
}

pub(crate) fn origin(state: &Value, actor: &str) -> Option<Value> {
    if !active(state, actor) {
        return None;
    }
    observer_position(state, actor)
}

// Дознание, голосование и очередность блокируют действия, но не зрение.
fn observer_position(state: &Value, actor: &str) -> Option<Value> {
    let world = position(state, actor)?;
    let p = point(&world)?;
    if world["floor"] == 0
        && (!Corridor::new(p).passable(p, false, false, None)
            || (in_keep(p) && !crate::resolve::errands::admitted(state, actor)))
    {
        return None;
    }
    Some(world)
}

fn unobstructed(a: Point, b: Point, level: u8) -> bool {
    let d = (a.x - b.x).hypot(a.z - b.z);
    if level == 0 {
        // Над водой и предметами разрешено целиться, стены и перегородки
        // перекрывают линию как у отметок и взаимодействия с жителями.
        visible_from_floor(a, b, d)
    } else {
        MAP.upper_floors
            .iter()
            .any(|room| room.passable(a) && clear(a, b, d, |p| room.passable(p)))
    }
}

pub(crate) fn validate(
    state: &Value,
    actor: &str,
    input: &Value,
    range_ft: f64,
) -> Result<Value, Halt> {
    let invalid = || rule::<Halt>("Выберите точку на карте Асстохана.", "INVALID_WORLD_POINT");
    let missing = || {
        rule::<Halt>(
            "Для заклинания нужна доступная позиция на карте Асстохана.",
            "WORLD_POSITION_REQUIRED",
        )
    };
    let q = point(input)
        .filter(|_| valid_world_point(input))
        .ok_or_else(invalid)?;
    let level = floor(input).ok_or_else(invalid)?;
    let start = origin(state, actor).ok_or_else(missing)?;
    let p = point(&start).ok_or_else(missing)?;
    if !range_ft.is_finite() || MAP.space.chord(p, q) > range_ft * METRES_PER_FOOT + 1e-6 {
        return Err(rule(
            "Точка вне дальности заклинания.",
            "WORLD_POINT_OUT_OF_RANGE",
        ));
    }
    if start["floor"] != level
        || crate::spells::field::blind(state, actor)
        || !unobstructed(p, q, level)
        || (in_keep(q) && !crate::resolve::errands::admitted(state, actor))
    {
        return Err(rule(
            "Выберите открытую точку на своём этаже.",
            "WORLD_POINT_BLOCKED",
        ));
    }
    Ok(json!({"x":q.x,"z":q.z,"floor":level,"location_id":start["location_id"]}))
}

/// Для эффектов, огибающих углы, ищем открытый путь с поворотом в пределах
/// радиуса. Проверяем обе части пути, даже если цель совсем близко к стене.
fn around_corner(a: Point, b: Point, level: u8, radius: f64) -> bool {
    let (p, q) = (MAP.space.project(a), MAP.space.project(b));
    let (dx, dz) = (q.x - p.x, q.z - p.z);
    let distance = dx.hypot(dz);
    if distance == 0. || distance >= radius {
        return false;
    }
    // Эллипс с фокусами в центре эффекта и у цели ограничивает длину пути.
    let width = (radius * radius - distance * distance).sqrt() * 0.5;
    (0..24).any(|i| {
        let (s, c) = (std::f64::consts::TAU * i as f64 / 24.).sin_cos();
        let along = 0.5 + 0.5 * c * radius / distance;
        let across = s * width / distance;
        let pivot = MAP.space.atlas(Point {
            x: p.x + dx * along - dz * across,
            z: p.z + dz * along + dx * across,
        });
        inside(pivot) && unobstructed(a, pivot, level) && unobstructed(pivot, b, level)
    })
}

pub(crate) fn hits(center: &Value, target: &Value, radius_ft: f64, around_corners: bool) -> bool {
    let (Some(a), Some(b), Some(level)) = (point(center), point(target), floor(center)) else {
        return false;
    };
    let radius = radius_ft * METRES_PER_FOOT;
    if floor(target) != Some(level)
        || !radius.is_finite()
        || MAP.space.chord(a, b) > radius + 1e-6
        || target
            .get("location_id")
            .is_some_and(|id| id != &center["location_id"])
    {
        return false;
    }
    unobstructed(a, b, level) || (around_corners && around_corner(a, b, level, radius))
}

pub fn assault_position(state: &Value, id: &str) -> Option<Value> {
    super::road::assault_world(
        &state["world_assault"]["site"],
        &state["mechanics"]["positions"][id],
        &state["scene"]["location_id"],
    )
}

/// Наблюдателю показываем весь бросок, только если он видит и место
/// сотворения, и центр эффекта. Указатель прогулки имеет свой радиус.
pub fn sees_world_cast(state: &Value, viewer: &str, from: &Value, to: &Value) -> bool {
    if !sk_core::game::player_actor(state, viewer).is_some_and(sk_core::game::is_living_actor) {
        return false;
    }
    let eye = if state["world_assault"].is_object() {
        assault_position(state, viewer)
    } else if state["road_fight"].is_object() {
        super::road::world(
            &state["road_fight"]["site"],
            &state["mechanics"]["positions"][viewer],
            &state["scene"]["location_id"],
        )
    } else {
        observer_position(state, viewer)
    };
    let Some(eye) = eye else { return false };
    let Some(p) = point(&eye) else { return false };
    if crate::spells::field::blind(state, viewer) {
        return false;
    }
    [from, to].iter().all(|world| {
        let (Some(q), Some(level)) = (point(world), floor(world)) else {
            return false;
        };
        world["location_id"] == eye["location_id"]
            && floor(&eye) == Some(level)
            && MAP.space.chord(p, q) <= 60.
            && (!in_keep(q) || crate::resolve::errands::admitted(state, viewer))
            && unobstructed(p, q, level)
    })
}

#[cfg(test)]
#[path = "magic_tests.rs"]
mod tests;
