//! Видимость сквозь области PHB 2014. Облако закрывает обзор и на входе,
//! и на выходе. Саму траекторию и движение обычная завеса не перекрывает.

use serde_json::Value;
use sk_core::{game, js};
use sk_geometry::Point;
use sk_tactical::tactical_map::TacticalMap;
use sk_world_time::weather;

use crate::areas::shape::position_in_effect_in;
use crate::checks::saves::sees_in_magical_darkness;
use crate::core::condition_ids_for;
use crate::tactical_geometry::{actor_footprint_cells_at, actor_point, cells_visible_from, grid_point, is_transparent_map_cell, key_of, line_cells, map_cell_at,
    prop_movement_positions, sight_edge_blocked, trajectory_details_in, KeySet, Scene, MOVEMENT_SIGHT_CELLS};

fn obscurants(state: &Value) -> impl Iterator<Item = &Value> {
    game::mechanics(state).get("active_effects").and_then(Value::as_array).into_iter().flatten()
        .filter(|area| matches!(area.get("obscurement").and_then(Value::as_str), Some("heavy" | "magical-darkness")))
}

pub(crate) fn blind(state: &Value, id: &str) -> bool {
    let conditions = condition_ids_for(state, id);
    conditions.contains("blinded") || conditions.contains("cannot-see")
        || (conditions.contains("magical-darkness") && !sees_in_magical_darkness(game::find_actor(state, id)))
}

fn obscured(state: &Value, viewer_id: &str, targets: &[Point], target_id: &str) -> bool {
    let origins = actor_footprint_cells_at(state, viewer_id, None);
    if origins.is_empty() || targets.is_empty() {
        return false;
    }
    let scene = Scene::for_sight(state);
    let devils_sight = sees_in_magical_darkness(game::find_actor(state, viewer_id));
    // Не совмещаем две разные линии: хотя бы одна пара клеток должна
    // одновременно обходить препятствия и не пересекать завесу.
    let mut has_trajectory = false;
    let metric = game::combat_active(state);
    let center = |id: &str, at: Point| crate::geometry::footprint::combat_center(state, id, at);
    let origins = if metric { vec![center(viewer_id, origins[0])] } else { origins };
    let end = [if metric { center(target_id, targets[0]) } else { targets[0] }];
    let targets = if metric { &end[..] } else { targets };
    for from in origins {
        for &to in targets {
            let ray = if metric { crate::tactical_geometry::combat_ray(&scene, from, to) } else { trajectory_details_in(&scene, from, to) };
            if ray.blocked && !scene.cells().is_empty() {
                continue;
            }
            has_trajectory = true;
            let distance = if metric { (from.x - to.x).hypot(from.y - to.y) } else { (from.x - to.x).abs().max((from.y - to.y).abs()) };
            let penetrates_darkness = devils_sight && distance * 5.0 <= 120.0;
            let blocked = obscurants(state).any(|area| {
                if penetrates_darkness && area["obscurement"] == "magical-darkness" {
                    return false;
                }
                std::iter::once(from).chain(ray.trajectory.iter().copied())
                    .any(|point| position_in_effect_in(&scene, Some(point), area, None))
            });
            if !blocked {
                return false;
            }
        }
    }
    // Отказ из-за стены формирует собственная проверка геометрии.
    has_trajectory
}

/// Плотное облако или магическая тьма на всех свободных лучах до существа.
pub fn obscured_between(state: &Value, viewer_id: &str, target_id: &str) -> bool {
    if viewer_id == target_id || obscurants(state).next().is_none() {
        return false;
    }
    obscured(state, viewer_id, &actor_footprint_cells_at(state, target_id, None), target_id)
}

/// Закрыта ли точка в пределах карты для заклинания, требующего зрения.
pub fn obscured_to(state: &Value, viewer_id: &str, destination: Point) -> bool {
    obscurants(state).next().is_some() && obscured(state, viewer_id, &[destination], "")
}

/// Проверка реакции в клетке, откуда цель выходит за пределы досягаемости.
pub(crate) fn sees_departure(state: &Value, viewer_id: &str, target_id: &str, at: Point) -> bool {
    if !game::uses_2014(state) {
        return true;
    }
    if blind(state, viewer_id) || game::has_condition(state, target_id, "shadow-of-moil")
        || !super::illumination::can_see_in_dark_zone(state, viewer_id, at) {
        return false;
    }
    if (!state["scene"]["cells"].as_array().is_none_or(Vec::is_empty) || crate::spells::barriers::present(state)) && !crate::geometry::forced::has_clear_actor_trajectory(state, viewer_id, target_id, actor_point(state, viewer_id), Some(at), true) {
        return false;
    }
    obscurants(state).next().is_none() || !obscured(state, viewer_id, &actor_footprint_cells_at(state, target_id, Some(at)), target_id)
}

const OUTDOOR_SIGHT_CELLS: f64 = 12.0;

#[cfg(test)]
mod outdoor_tests;

pub(crate) fn outdoor_daylight(state: &Value) -> bool {
    let map = &state["scene"]["map"];
    map["sizeClass"] == "region" && map["theme"] == "forest"
        && matches!(weather::time_of_day_of(weather::elapsed_minutes_of(state)), "morning" | "day")
        && matches!(weather::weather_of(state), "clear" | "overcast")
}

fn open_air(map: &TacticalMap, point: Point) -> bool {
    map_cell_at(map, point.x, point.y).is_some_and(|cell| map.zones.iter().any(|zone| {
        zone.id == cell.zone && zone.kind == "exterior" && matches!(zone.light_level.as_str(), "bright" | "dim")
    }))
}

pub(crate) fn outdoor_scout(state: &Value, id: &str, map: &TacticalMap, origin: Point) -> bool {
    outdoor_daylight(state) && open_air(map, origin) && !blind(state, id)
        && !game::has_condition(state, id, "unconscious")
        && game::find_actor(state, id).is_some_and(|actor| js::number(actor.get("hp")) > 0.0)
}

// Обход в ширину может обойти валун или стену сбоку. Для дальнего обзора
// нужен прямой луч до самой клетки. Ствол или камень видно, за ним — туман.
fn open_ray(map: &TacticalMap, props: &KeySet, origin: Point, target: Point) -> bool {
    let mut previous = origin;
    for next in line_cells(origin, target) {
        if !open_air(map, next) || sight_edge_blocked(Some(map), previous, next) || sight_edge_blocked(Some(map), next, previous) {
            return false;
        }
        if next != target && (props.contains(&key_of(next)) || !is_transparent_map_cell(map_cell_at(map, next.x, next.y).as_ref())) {
            return false;
        }
        previous = next;
    }
    true
}

/// Разведка после хода или телепорта. Даже ослепший герой знает клетку
/// под собой и может уйти из неё, но не открывает помещения вокруг.
pub(crate) fn scouted_cells(state: &Value, id: &str, origin: Point, map: TacticalMap) -> Vec<Value> {
    let Some(map) = super::barriers::map_for(state, Some(map), true) else { return Vec::new() };
    let blind = game::uses_2014(state) && blind(state, id);
    let eyes = sees_in_magical_darkness(game::find_actor(state, id));
    let veils: Vec<_> = obscurants(state).filter(|effect| !eyes || effect["obscurement"] != "magical-darkness").collect();
    let scene = Scene::new(state);
    let outdoor = outdoor_scout(state, id, &map, origin);
    let props = outdoor.then(|| prop_movement_positions(Some(&map)));
    let radius = if outdoor { OUTDOOR_SIGHT_CELLS } else { MOVEMENT_SIGHT_CELLS };
    cells_visible_from(&map, origin, radius, None).into_iter()
        .filter(|cell| !sk_tactical::tactical_map::cell_at(&map, cell.x, cell.y).is_some_and(|tile| tile.revealed))
        .filter(|cell| {
            let target = grid_point(*cell);
            if target == origin {
                return true;
            }
            if blind || !super::illumination::can_see_in_dark_zone_in(&scene, id, target) || props.as_ref().is_some_and(|props| !open_ray(&map, props, origin, target)) {
                return false;
            }
            veils.is_empty() || !std::iter::once(origin).chain(line_cells(origin, target)).any(|point|
                veils.iter().any(|area| position_in_effect_in(&scene, Some(point), area, None)))
        })
        .map(|cell| cell.to_value()).collect()
}

/// Один и тот же радиус для события сотворения и сохраняемой области.
/// Используется фактическая ячейка, выбранная сервером.
pub(crate) fn radius_feet(spell: &Value, command: &Value, fallback: i64) -> i64 {
    let radius = js::safe_int(spell.get("radius"), fallback).max(0);
    let per_level = js::safe_int(spell.get("upcastRadiusPerLevel"), 0).clamp(0, 20);
    let level = js::safe_int(spell.get("level"), 1).clamp(1, 9);
    let extra = js::safe_int(command.get("slot_level"), level).clamp(level, 9) - level;
    radius.saturating_add(per_level * extra)
}

/// «Рост растений» усиливает только существующую растительность. На
/// тактической карте трава — материал клетки, кустарники — объекты.
pub(crate) fn plant_cells(state: &Value, command: &Value, spell: &Value) -> Vec<Point> {
    let scene = Scene::new(state);
    let map = scene.map();
    let bushes: std::collections::HashSet<_> = map.into_iter().flat_map(|map| &map.props)
        .filter(|prop| matches!(prop.asset_id.as_str(), "bush" | "shrub"))
        .flat_map(|prop| prop.footprint.iter().map(|point| (point.x, point.y))).collect();
    crate::terrain_marks::cast_cells(&scene, command, spell).into_iter().filter(|&point| {
        let Some(cell) = scene.cell(point).filter(|cell| crate::tactical_geometry::is_walkable_cell(Some(cell))) else { return false };
        let key = (point.x as i64, point.y as i64);
        let grass = map.and_then(|map| sk_tactical::tactical_map::cell_at(map, key.0, key.1))
            .map_or_else(|| cell["material"] == "grass", |tile| tile.material == "grass");
        grass || bushes.contains(&key) || matches!(cell.get("feature").and_then(Value::as_str), Some("bush" | "shrub"))
    }).collect()
}

/// Ветер, уже существующий на карте, тоже разгоняет появившийся туман.
pub(crate) fn wind_removals(state: &Value, command: &Value, incoming: &Value) -> Vec<Value> {
    let scene = Scene::new(state);
    let wind = js::is_true(incoming.get("disperses_fog"));
    let mut removals = Vec::new();
    for existing in game::mechanics(state).get("active_effects").and_then(Value::as_array).into_iter().flatten() {
        let (gust, cloud) = if wind { (incoming, existing) } else { (existing, incoming) };
        if !js::is_true(gust.get("disperses_fog")) || !js::is_true(cloud.get("dispersed_by_wind")) {
            continue;
        }
        let hit = gust["cells"].as_array().into_iter().flatten().any(|point| position_in_effect_in(&scene, Some(Point::from_value(Some(point))), cloud, None));
        if hit {
            if let Some(event) = crate::areas::lifecycle::end_event(state, command, cloud, "wind") {
                removals.push(event);
            }
            if !wind {
                break;
            }
        }
    }
    removals
}

/// PHB 2014. Горят только пятифутовые кубы, соприкоснувшиеся с огнём.
/// Незатронутая часть сохраняет прежний источник, срок и уже наложенные путы.
pub(crate) fn burn_web(state: &Value, web: &Value, impact: &Value, command: &Value) -> Option<(Vec<Point>, Value, Vec<String>)> {
    use crate::areas::shape::{area_cells_of_in, cells_json};
    use serde_json::json;
    let scene = Scene::new(state);
    let hot: KeySet = area_cells_of_in(&scene, impact).into_iter().map(key_of).collect();
    let (burned, remaining): (Vec<_>, Vec<_>) = area_cells_of_in(&scene, web).into_iter().partition(|p| hot.contains(&key_of(*p)));
    if burned.is_empty() { return None; }
    let released = game::list_actors(state).into_iter().map(game::actor_id).filter(|id| {
        game::conditions(state, id).iter().any(|c| c["id"] == "restrained" && c["effect_id"] == web["effect_id"])
            && !actor_footprint_cells_at(state, id, None).iter().any(|p| remaining.contains(p))
    }).collect();
    let id = format!("{}:burning:{}", web["effect_id"].as_str()?, command["command_id"].as_str()?);
    let mut fire = json!({
        "id":id, "effect_id":id, "source_actor":command["actor_id"], "spell_id":"web:burning",
        "cells":cells_json(&burned), "trigger_on_turn_start":true, "open_flame":true,
        "damage":"2d4", "damage_type":"fire", "web_burn_version":1
    });
    // В бою отсчёт ведём до следующей фазы поджигателя, в том числе
    // при смене раунда. Две границы раунда — страховка на случай его гибели.
    let seconds = if game::combat_active(state) {
        fire["expires_round"] = json!(js::safe_int(game::combat(state).get("round"), 1).saturating_add(2));
        12
    } else { 6 };
    crate::areas::lifecycle::stamp(fire.as_object_mut()?, &json!({"durationSeconds":seconds}), crate::world_clock::world_time_seconds(state), false);
    Some((remaining, fire, released))
}
