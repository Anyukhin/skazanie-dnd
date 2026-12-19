//! В старой позиции есть только точка атласа. Свободную точку нельзя
//! отнести к прежнему дому — после перестройки там уже может идти герой.

use super::{clear, doorstep, wall, Corridor, Point, MAP};
use std::sync::LazyLock;

static VILLAGE: LazyLock<Corridor> = LazyLock::new(|| Corridor::around(CENTER, 56.));
const CENTER: Point = Point { x: 1064., z: 755. };

pub(super) fn in_village(p: Point) -> bool {
    (p.x - CENTER.x).abs() <= 50. && (p.z - CENTER.z).abs() <= 50.
}

pub(super) fn restore(p: Point) -> Option<Point> {
    if let Some(house) = MAP.buildings.iter().find(|b| b.wall(p, 0.31)) {
        return doorstep(house);
    }
    let mut blockers = VILLAGE.obstacles.iter().filter(|b| b.furniture(p));
    let first = blockers.next()?;
    // Из передвинутого предмета уже разрешён шаг наружу. Иногда у
    // ближайшей грани стоит стена или соседний предмет. Сохраняем
    // обычный выход, если хотя бы с одной стороны до него можно дойти.
    if first.relocated && blockers.next().is_none() && ordinary_exit(p, first.yaw) {
        return None;
    }
    if let Some(house) = MAP.buildings.iter().find(|b| b.contains(p)) {
        return doorstep(house);
    }
    // Для уличной утвари ищем ближайшее место с запасом на первый шаг.
    // Не заводим игрока в здание по другую сторону стены.
    for ring in 1..=16 {
        for ray in 0..16 {
            let (s, c) = (std::f64::consts::TAU * ray as f64 / 16.).sin_cos();
            let r = ring as f64 * 0.25;
            let at = |distance: f64| Point {
                x: p.x + distance * c,
                z: p.z + distance * s,
            };
            let q = at(r);
            let free = |p| VILLAGE.passable(p, false, false, None);
            if free(q)
                && !MAP.buildings.iter().any(|b| b.contains(q))
                && clear(p, q, r, |t| !wall(t, 0.31))
                && clear(q, at(r + 0.25), 0.25, free)
            {
                return Some(q);
            }
        }
    }
    None
}

fn ordinary_exit(p: Point, yaw: f64) -> bool {
    (0..16).any(|ray| {
        let (s, c) = (yaw + std::f64::consts::TAU * ray as f64 / 16.).sin_cos();
        let mut previous = p;
        for i in 1..=100 {
            let r = i as f64 * 0.04;
            let q = Point {
                x: p.x + r * c,
                z: p.z - r * s,
            };
            if !VILLAGE.passable(q, false, false, Some(previous)) {
                break;
            }
            if VILLAGE.passable(q, false, false, None) {
                return true;
            }
            previous = q;
        }
        false
    })
}
