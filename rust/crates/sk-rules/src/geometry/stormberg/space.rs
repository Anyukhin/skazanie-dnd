//! Журнал, координаты столкновений и проверка высот используют атлас.
//! Дистанции команд считаются в метрах 3D-сцены по тем же площадкам,
//! что и в tools/open-world/world-space.ts.
use super::Point;
use serde::Deserialize;

#[derive(Deserialize)]
pub(super) struct Space {
    scale: f64,
    zones: Vec<[f64; 5]>,
}

impl Space {
    // Обратное преобразование toAtlas из world-space.ts. В переходной
    // полосе расстояние от центра площадки строго возрастает.
    pub(super) fn atlas(&self, p: Point) -> Point {
        let base = Point {
            x: p.x / self.scale,
            z: p.z / self.scale,
        };
        for &[left, right, top, bottom, margin] in &self.zones {
            let ratio = |q: Point| {
                let dx = (left - q.x).max(q.x - right).max(0.);
                let dz = (top - q.z).max(q.z - bottom).max(0.);
                let t = (dx.hypot(dz) / margin).min(1.);
                1. + (self.scale - 1.) * t * t * (3. - 2. * t)
            };
            if ratio(base) == self.scale {
                continue;
            }
            let cx = (left + right) / 2.;
            let cz = (top + bottom) / 2.;
            let at = |t: f64| Point {
                x: cx + (p.x - cx * self.scale) * t,
                z: cz + (p.z - cz * self.scale) * t,
            };
            if ratio(at(1.)) == 1. {
                return at(1.);
            }
            let (mut lo, mut hi) = (1. / self.scale, 1.);
            for _ in 0..34 {
                let t = (lo + hi) / 2.;
                if t * ratio(at(t)) < 1. {
                    lo = t;
                } else {
                    hi = t;
                }
            }
            return at((lo + hi) / 2.);
        }
        base
    }

    pub(super) fn project(&self, p: Point) -> Point {
        for &[left, right, top, bottom, margin] in &self.zones {
            let dx = (left - p.x).max(p.x - right).max(0.);
            let dz = (top - p.z).max(p.z - bottom).max(0.);
            if dx >= margin || dz >= margin {
                continue;
            }
            let t = (dx * dx + dz * dz).sqrt() / margin;
            if t >= 1. {
                continue;
            }
            let k = 1. + (self.scale - 1.) * t * t * (3. - 2. * t);
            let cx = (left + right) / 2.;
            let cz = (top + bottom) / 2.;
            return Point {
                x: cx * self.scale + (p.x - cx) * k,
                z: cz * self.scale + (p.z - cz) * k,
            };
        }
        Point {
            x: p.x * self.scale,
            z: p.z * self.scale,
        }
    }

    pub(super) fn chord(&self, a: Point, b: Point) -> f64 {
        let p = self.project(a);
        let q = self.project(b);
        (p.x - q.x).hypot(p.z - q.z)
    }

    pub(super) fn distance(&self, a: Point, b: Point, span: f64) -> f64 {
        // Не разбиваем недопустимые координаты клиента на отрезки.
        if !(3.0..=1597.0).contains(&b.x) || !(3.0..=1021.0).contains(&b.z) {
            return f64::INFINITY;
        }
        let n = (span * 2.).ceil().max(1.);
        let mut previous = self.project(a);
        let mut metres = 0.;
        for i in 1..=n as usize {
            let point = self.project(Point {
                x: a.x + (b.x - a.x) * i as f64 / n,
                z: a.z + (b.z - a.z) * i as f64 / n,
            });
            metres += (point.x - previous.x).hypot(point.z - previous.z);
            previous = point;
        }
        metres
    }
}
