//! Только исходная точка прогулки. Исправление не записывается в снимок.
//! Следующая команда и проекция независимо получают одну и ту же точку.
use super::{clear, in_keep, jobs, wall_except, Corridor, Point, Shape, Value, MAP};

pub(super) fn restore(state: &Value, actor: &str, p: Point) -> Option<Point> {
    let house = MAP.buildings.iter().find(|house| house.contains(p))?;
    if sk_core::game::player_actor(state, actor).is_none()
        || sk_society::law_and_order::custody_for(state, actor).is_some()
        || state["world_assault"].is_object()
        || state["road_fight"].is_object()
        || in_keep(p)
        || MAP.warehouses.iter().any(|b| b.contains(p))
    {
        return None;
    }
    let mut corridor = Corridor::new(p);
    let at_wall = house.wall(p, 0.31);
    let mut props = corridor
        .obstacles
        .iter()
        .copied()
        .filter(|o| o.furniture(p));
    let prop = props.next();
    if props.next().is_some() || at_wall && prop.is_some() {
        return None;
    }
    // Отступаем перпендикулярно ближайшей грани. У стены разрешено
    // только движение внутрь дома, у предмета — наружу с той же стороны.
    let shape = if at_wall { house } else { prop? };
    if !at_wall {
        // Предмет с вложенными препятствиями (например, камера с койкой)
        // нельзя считать обычной мебелью. Переставленный декор уже имеет выход.
        if shape.relocated
            || shape.partition
            || shape.radius > 0.
            || corridor.obstacles.iter().any(|other| {
                !std::ptr::eq(*other, shape)
                    && shape.contains(Point {
                        x: other.x,
                        z: other.z,
                    })
            })
        {
            return None;
        }
        corridor
            .obstacles
            .retain(|other| !std::ptr::eq(*other, shape));
    }
    let q = nearest_face(shape, p, at_wall)?;
    let d = (p.x - q.x).hypot(p.z - q.z);
    if d > 1.5 || !corridor.passable(q, false, false, None) || shape.furniture(q) && !at_wall {
        return None;
    }
    let jobs = jobs::obstacles(state);
    if jobs.iter().any(|prop| prop.blocks(p, q)) {
        return None;
    }
    clear(p, q, d, |t| {
        house.contains(t)
            && !wall_except(t, 0.31, at_wall.then_some(house))
            && !corridor.obstacles.iter().any(|o| o.furniture(t))
            && !MAP.upper_floors.iter().any(|room| room.stairs.contains(t))
            && !in_keep(t)
            && !MAP.warehouses.iter().any(|b| b.contains(t))
    })
    .then_some(q)
}

fn nearest_face(shape: &Shape, p: Point, inside: bool) -> Option<Point> {
    let (s, c) = shape.yaw.sin_cos();
    let (dx, dz) = (p.x - shape.x, p.z - shape.z);
    let (u, v) = (dx * c - dz * s, dx * s + dz * c);
    let (w, h) = (shape.width * 0.5, shape.depth * 0.5);
    let (a, b) = if inside {
        // Не втягиваем внутрь с внешней половины стены и из самого проёма.
        if u.abs() >= w - 0.09 || v.abs() >= h - 0.09 || (v >= h - 0.77 && u.abs() < 1.) {
            return None;
        }
        (u.clamp(-w + 0.82, w - 0.82), v.clamp(-h + 0.82, h - 0.82))
    } else if w - u.abs() < h - v.abs() {
        (u.signum() * (w + 0.34), v)
    } else {
        (u, v.signum() * (h + 0.34))
    };
    Some(Point {
        x: shape.x + a * c + b * s,
        z: shape.z - a * s + b * c,
    })
}
