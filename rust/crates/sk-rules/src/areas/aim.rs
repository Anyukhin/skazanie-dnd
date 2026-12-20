//! Прицел в метрах. Целый якорь нужен для рельефа и старых событий.
use crate::geometry::footprint::{combat_center, combat_radius};
use crate::tactical_geometry::{actor_point, Scene};
use serde_json::Value;
use sk_geometry::Point;

fn anchor(p: Point) -> Point {
    Point::new((p.x + 0.5).floor(), (p.y + 0.5).floor())
}

fn local(p: &Value) -> Option<Point> {
    if p.as_object()?.len() != 2 {
        return None;
    }
    Some(Point::new(
        p["x"].as_f64()? / 1.524,
        p["z"].as_f64()? / 1.524,
    ))
}

pub(crate) fn point(command: &Value) -> Option<Point> {
    let at = local(command.get("combat_point")?)?;
    let to = command.get("to")?;
    (anchor(at) == Point::new(to["x"].as_f64()?, to["y"].as_f64()?)).then_some(at)
}

pub(crate) fn distance(state: &Value, id: &str, from: Point, to: Point) -> f64 {
    crate::geometry::footprint::combat_distance_to_point(state,id,from,to)
}

pub(crate) fn clear(scene: &Scene<'_>, from: Point, to: Point) -> bool {
    !crate::tactical_geometry::combat_ray(scene, from, to).blocked
}

pub(crate) struct Area<'a> {
    pub center: Point,
    toward: Point,
    shape: &'a str,
    directed: bool,
    radius: f64,
    width: f64,
    spread: super::shape::AreaSpell<'a>,
}

impl<'a> Area<'a> {
    pub(crate) fn for_cast(
        state: &Value,
        command: &Value,
        spell: &'a Value,
        radius: f64,
    ) -> Option<Self> {
        if crate::spells::barriers::ring_radius(state, command, spell).is_some() {
            return None;
        }
        let aim = point(command)?;
        let caster = command["actor_id"].as_str()?;
        let source = combat_center(state, caster, actor_point(state, caster)?);
        let directed = spell["areaOrigin"] == "self";
        let shape = spell["areaShape"].as_str().unwrap_or("sphere");
        Some(Self {
            center: if directed { source } else { aim },
            toward: if directed { aim } else { source },
            shape,
            directed,
            radius: radius / 5.0,
            width: if shape == "cube" {
                spell["areaSideFeet"]
                    .as_f64()
                    .filter(|x| *x > 0.0)
                    .unwrap_or(radius * 2.0)
            } else {
                spell["areaWidthFeet"].as_f64().unwrap_or(5.0)
            } / 5.0,
            spread: super::shape::AreaSpell::from_spell(spell),
        })
    }

    pub(crate) fn effect(effect: &'a Value) -> Option<Self> {
        let center = local(effect.get("combat_point")?)?;
        let radius = effect["radius_feet"].as_f64()? / 5.0;
        let shape = effect["area_shape"].as_str().unwrap_or("sphere");
        let angle = effect["combat_angle"].as_f64().unwrap_or_default();
        Some(Self {
            center,
            toward: Point::new(center.x + angle.cos(), center.y + angle.sin()),
            directed: false,
            shape,
            radius,
            width: if shape == "cube" {
                effect["area_side_feet"]
                    .as_f64()
                    .filter(|x| *x > 0.0)
                    .unwrap_or(radius * 10.0)
            } else {
                effect["area_width_feet"].as_f64().unwrap_or(5.0)
            } / 5.0,
            spread: super::shape::AreaSpell::from_effect(effect, false),
        })
    }

    pub(crate) fn covers(&self, scene: &Scene<'_>, at: Point, id: Option<&str>) -> bool {
        let p = id.map_or(at, |id| combat_center(scene.state, id, at));
        let extra = id.map_or(0.0, |id| combat_radius(scene.state, id)) + 1e-9;
        let x = p.x - self.center.x;
        let y = p.y - self.center.y;
        let dx = self.toward.x - self.center.x;
        let dy = self.toward.y - self.center.y;
        let len = dx.hypot(dy);
        let along = (dx * x + dy * y) / len;
        let across = (dx * y - dy * x).abs() / len;
        let rectangle = |x: f64, y: f64| x.max(0.0).hypot(y.max(0.0)) <= extra;
        let inside = match self.shape {
            "cone" => {
                along > 0.0
                    && across <= along * 0.5 + extra * 1.25_f64.sqrt()
                    && x.hypot(y) <= self.radius + extra
            }
            "line" | "cube" if self.directed => {
                let half = if self.shape == "cube" {
                    self.radius / 2.0
                } else {
                    self.width / 2.0
                };
                along > 0.0 && rectangle(along - self.radius, across - half)
            }
            "line" => {
                len > 0.0 && rectangle(along.abs() - self.width / 2.0, across - self.radius / 2.0)
            }
            "cube" => rectangle(x.abs() - self.width / 2.0, y.abs() - self.width / 2.0),
            _ => x.hypot(y) <= self.radius + extra,
        };
        inside
            && (clear(scene, self.center, p)
                || (super::shape::spreads_around_corners(&self.spread)
                    && super::shape::area_line_of_effect_clear_in(
                        scene,
                        Some(anchor(self.center)),
                        Some(anchor(p)),
                        &self.spread,
                    )))
    }
}
