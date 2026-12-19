//! Спутник «Переносящей двери» и «Громового шага» в редакции 2014.
//! Согласие запрашивается общим окном заклинаний после проверки цели.
use serde_json::Value;
use sk_core::{game, js};
use sk_geometry::Point;
use sk_items_life::item_lifecycle::{carrying_capacity, inventory_weight};

use crate::geometry::footprint::{actor_footprint_fits, distance_between_actor_positions, FitOptions};
use crate::pause::{rule, Step};
use crate::tactical_geometry::{actor_footprint_cells_at, actor_point, creature_size_rank, key_of, occupied_positions};

pub(crate) fn passenger<'a>(command: &'a Value, caster: &str) -> Option<&'a str> {
    command["target_ids"].as_array()?.iter().filter_map(Value::as_str).find(|id| *id != caster)
}

fn check_load(actor: Option<&Value>) -> Step {
    let weight = inventory_weight(actor).map_err(|_| rule::<crate::pause::Halt>("Не удалось определить вес снаряжения", "TELEPORT_LOAD_INVALID"))?;
    if js::number(Some(&weight)) > js::number(Some(&carrying_capacity(actor))) {
        return Err(rule("Вес вещей превышает грузоподъёмность участника переноса", "TELEPORT_OVERLOADED"));
    }
    Ok(())
}

pub(crate) fn validate(state: &Value, command: &Value, caster: &str) -> Step {
    let actor = game::find_actor(state, caster);
    check_load(actor)?;
    let id = passenger(command, caster);
    if command["target_ids"].as_array().is_some_and(|ids| ids.len() > 1)
        || command["target_id"].as_str().is_some_and(|target| !target.is_empty() && target != caster && Some(target) != id)
    {
        return Err(rule("Выберите не более одного спутника", "TELEPORT_COMPANION_UNAVAILABLE"));
    }
    let Some(id) = id else { return Ok(()) };
    let other = game::find_actor(state, id);
    let from = actor_point(state, caster);
    let at = actor_point(state, id);
    if !other.is_some_and(game::is_living_actor) || game::is_enemy_actor(state, id) != game::is_enemy_actor(state, caster)
        || creature_size_rank(other) > creature_size_rank(actor)
        || !distance_between_actor_positions(state, caster, from, id, at).is_some_and(|feet| feet <= 5.0)
        || !crate::geometry::forced::has_clear_actor_trajectory(state, caster, id, from, at, false)
    {
        return Err(rule("Нужен согласный спутник не крупнее вас на расстоянии до 5 футов", "TELEPORT_COMPANION_UNAVAILABLE"));
    }
    check_load(other)
}

/// Сначала сохраняем взаимное положение, затем перебираем места у края
/// новой площади. Заклинатель уже освободил своё исходное место.
pub(crate) fn landing(state: &Value, caster: &str, id: &str, destination: Point) -> Option<Point> {
    let from = actor_point(state, caster)?;
    let other = actor_point(state, id)?;
    let mut occupied = occupied_positions(state, Some(id), true);
    for cell in actor_footprint_cells_at(state, caster, Some(from)) {
        occupied.remove(&key_of(cell));
    }
    let cells = actor_footprint_cells_at(state, caster, Some(destination));
    occupied.extend(cells.iter().copied().map(key_of));
    let preferred = Point::new(destination.x + other.x - from.x, destination.y + other.y - from.y);
    let size = sk_geometry::actor_footprint::footprint_size_for(game::find_actor(state, id));
    let candidates = cells.iter().flat_map(|cell| {
        (-size..=1).flat_map(move |dx| (-size..=1).map(move |dy| Point::new(cell.x + dx as f64, cell.y + dy as f64)))
    });
    std::iter::once(preferred).chain(candidates).find(|point| {
        actor_footprint_fits(state, id, *point, FitOptions { occupied: Some(&occupied), ..Default::default() })
            && distance_between_actor_positions(state, caster, Some(destination), id, Some(*point)).is_some_and(|feet| feet <= 5.0)
    })
}
