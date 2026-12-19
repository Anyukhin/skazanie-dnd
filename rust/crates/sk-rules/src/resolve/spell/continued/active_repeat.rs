//! Перемещение области сохраняет её источник, срок, Сл и срабатывания за ход.
use super::{ongoing, Cast};
use crate::areas::{aim, shape};
use crate::command::rules::rule_ids;
use crate::pause::{rule, Flow, Halt, Step};
use crate::resolve::Resolve;
use crate::tactical_geometry::{actor_point, Scene};
use serde_json::{json, Value};
use sk_core::{game, js};
use sk_geometry::Point;

pub(crate) fn handles(id: &str) -> bool {
    matches!(
        id,
        "dawn" | "sunbeam" | "moonbeam" | "flaming-sphere" | "dust-devil" | "storm-sphere"
    )
}

fn area<'a>(state: &'a Value, source: &Value) -> Option<&'a Value> {
    game::mechanics(state)
        .get("active_effects")?
        .as_array()?
        .iter()
        .find(|zone| {
            zone["effect_id"] == source["effect_id"]
                && zone["source_actor"] == source["source_actor"]
                && zone["spell_id"] == source["spell_id"]
        })
}

fn center(zone: &Value) -> Point {
    aim::Area::effect(zone)
        .map(|a| a.center)
        .unwrap_or_else(|| Point::from_value(zone.get("center")))
}

pub(super) fn card(state: &Value, source: &Value, requested: Option<&Value>) -> Option<Value> {
    let id = source["spell_id"].as_str()?;
    let (name, description, cost) = match id {
        "storm-sphere" => ("Вызвать разряд сферы", "Выберите существо в пределах 18,29 м от центра сферы. Внутри сферы атака получает преимущество.", "bonus_action"),
        "sunbeam" => (
            "Выпустить солнечный луч",
            "Выберите направление линии длиной 18,29 м.",
            "action",
        ),
        "dawn" => (
            "Переместить рассвет",
            "Сместите цилиндр на расстояние до 18,29 м, находясь не дальше 18,29 м от него.",
            "bonus_action",
        ),
        "moonbeam" => (
            "Переместить лунный луч",
            "Сместите луч на расстояние до 18,29 м.",
            "action",
        ),
        "flaming-sphere" => (
            "Переместить пылающий шар",
            "Направьте шар на расстояние до 9,14 м. Попадание в существо вызывает таран.",
            "bonus_action",
        ),
        "dust-devil" => (
            "Переместить вихрь",
            "Направьте вихрь на расстояние до 9,14 м.",
            "bonus_action",
        ),
        _ => return None,
    };
    let action = if id == "storm-sphere" {
        "storm-sphere-bolt".to_string()
    } else if id == "sunbeam" {
        "sunbeam-repeat".to_string()
    } else {
        format!("{id}-move")
    };
    if requested.is_some_and(|v| !v.is_null() && v != &action) || !game::combat_active(state) {
        return None;
    }
    if id == "moonbeam"
        && source["cast_turn"] == json!(crate::areas::consequences::area_trigger_turn_key(state))
    {
        return None;
    }
    if id != "sunbeam" {
        area(state, source)?;
    }
    let spell = sk_combat_content::combat_spells::canonical_combat_spell_for(
        source.get("spell_id"),
        Some(&json!("dnd_5e_2014")),
    )?;
    Some(
        json!({"id":action,"name":name,"description":description,"category":"class","target":if id=="storm-sphere" {"creature"} else {"point"},"actionType":cost,
        "range":if id == "sunbeam" {60} else {600},"iconId":id,"mechanicsSupport":spell["mechanicsSupport"],
        "effect":{"kind":"spell-continuation","spell_id":id,"effect_id":source["effect_id"]}}),
    )
}

pub(super) fn free_space(state: &Value, command: &Value) -> Step {
    let point = Point::from_value(command.get("to"));
    if game::list_actors(state).into_iter().any(|actor| {
        crate::tactical_geometry::actor_footprint_cells_at(state, &game::actor_id(actor), None)
            .contains(&point)
    }) {
        return Err(rule(
            "Нужно свободное место для заклинания",
            "INVALID_DESTINATION",
        ));
    }
    Ok(())
}

pub(crate) fn validate(state: &Value, command: &Value, from: Point) -> Step {
    let id = js::s(command.get("actor_id"));
    let unavailable = || {
        rule::<Halt>(
            "Действие заклинания уже закончилось",
            "COMBAT_ACTION_NOT_AVAILABLE",
        )
    };
    let source = ongoing(state, &id).ok_or_else(unavailable)?;
    if source["spell_id"] == "sunbeam" {
        return Ok(());
    }
    let zone = area(state, source).ok_or_else(unavailable)?;
    let start = center(zone);
    let next = aim::point(command).unwrap_or_else(|| Point::from_value(command.get("to")));
    let max = if matches!(
        source["spell_id"].as_str(),
        Some("dust-devil" | "flaming-sphere")
    ) {
        30.
    } else {
        60.
    };
    if (start.x - next.x).hypot(start.y - next.y) * 5. > max + 1e-8
        || source["spell_id"] == "dawn" && aim::distance(state, &id, from, start) > 90.
    {
        return Err(rule(
            "Область нельзя переместить так далеко",
            "TARGET_OUT_OF_RANGE",
        ));
    }
    if !aim::clear(&Scene::new(state), start, next) {
        return Err(rule("Перемещению мешает преграда", "TRAJECTORY_BLOCKED"));
    }
    Ok(())
}

pub(super) fn repeat(r: &mut Resolve<'_>, cast: &mut Cast, source: &Value) -> Flow {
    let id = cast.spell_id();
    cast.command["spell_id"] = json!(id);
    cast.command["slot_level"] = source["slot_level"].clone();
    if id == "storm-sphere" {
        cast.effective_range = Some(json!(60));
        cast.damage_expression = Some(json!(format!(
            "{}d6",
            js::safe_int(source.get("slot_level"), 4).max(4)
        )));
        cast.damage_type = json!("lightning");
        return super::super::attack::spell_attack(r, cast);
    }
    if id == "sunbeam" {
        cast.effective_range = Some(json!(60));
        cast.affected = shape::spell_targets_at(&r.state, &cast.command, &cast.spell);
        cast.npc_affected = crate::society_helpers::spare_protected_npcs::<crate::pause::Interrupt>(
            &r.state,
            &cast.actor_id,
            shape::npc_spell_targets_at(&r.state, &cast.command, &cast.spell),
        )?;
        return super::super::save::saving_throw_spell(r, cast);
    }
    let mut payload = json!({"movement_version":1,"effect_id":source["effect_id"],"spell_id":id,"center":cast.command["to"]});
    if let Some(point) = cast.command.get("combat_point") {
        payload["combat_point"] = point.clone();
    } else if let Some(grid) =
        shape::circular_area_metadata(&cast.spell, cast.command.get("to")).get("grid_origin")
    {
        payload["grid_origin"] = grid.clone();
    }
    r.push_ruled(
        &[rule_ids::CONDITIONS, rule_ids::CONCENTRATION],
        "SpellAreaMoved",
        payload,
        json!([]),
    );
    if id == "moonbeam" {
        let state = r.project_events()?;
        if let Some(zone) = area(&state, source) {
            for actor in game::list_actors(&state) {
                let key = game::actor_id(actor);
                if game::conditions(&state, &key)
                    .iter()
                    .any(|c| c["id"] == "moonbeam-lock" && c["effect_id"] == source["effect_id"])
                    && !shape::area_effect_affects_actor(
                        &state,
                        actor_point(&state, &key),
                        zone,
                        Some(actor),
                    )
                {
                    r.push_ruled(&[rule_ids::CONDITIONS],"ConditionRemoved",json!({"condition":"moonbeam-lock","effect_id":source["effect_id"],"trigger":"area-exit"}),json!([key]));
                }
            }
        }
    }
    if id == "dust-devil" {
        if let Some(zone) = area(&r.state, source) {
            let from = center(zone);
            let to = aim::point(&cast.command)
                .unwrap_or_else(|| Point::from_value(cast.command.get("to")));
            let scene = Scene::new(&r.state);
            let path = crate::tactical_geometry::combat_ray(&scene, from, to);
            let dusty = |p: Point| {
                let material = scene
                    .map()
                    .and_then(|map| crate::tactical_geometry::map_cell_at(map, p.x, p.y))
                    .map(|tile| tile.material)
                    .or_else(|| scene.cell(p)?.get("material")?.as_str());
                matches!(
                    material,
                    Some("sand" | "dust" | "gravel" | "loose-earth" | "loose-dirt")
                )
            };
            if from != to
                && std::iter::once(Point::from_value(zone.get("center")))
                    .chain(path.trajectory)
                    .any(dusty)
            {
                let mut cloud = json!({"id":format!("dust:{}",cast.effect_id),"effect_id":cast.effect_id,"spell_id":"dust-cloud","source_actor":cast.actor_id,
                    "dust_cloud_version":1,"center":cast.command["to"],"radius_feet":10,"area_shape":"sphere","obscurement":"heavy","concentration":true});
                if let Some(point) = cast.command.get("combat_point") {
                    cloud["combat_point"] = point.clone();
                }
                r.push_ruled(
                    &[rule_ids::CONDITIONS],
                    "SpellAreaCreated",
                    json!({"effect":cloud}),
                    json!([]),
                );
            }
        }
    }
    if id == "flaming-sphere" {
        let landing = Point::from_value(cast.command.get("to"));
        let target = game::list_actors(&r.state)
            .into_iter()
            .find(|actor| {
                let key = game::actor_id(actor);
                actor_point(&r.state, &key).is_some_and(|at| {
                    game::is_living_actor(actor)
                        && crate::tactical_geometry::actor_footprint_cells_at(
                            &r.state,
                            &key,
                            Some(at),
                        )
                        .contains(&landing)
                })
            })
            .cloned();
        if let Some(target) = target {
            cast.affected = vec![target];
            super::super::save::saving_throw_spell(r, cast)?;
        }
    }
    Ok(())
}

pub(crate) fn storm<'a>(state: &'a Value, owner: &str) -> Option<&'a Value> {
    let source = ongoing(state, owner).filter(|s| s["spell_id"] == "storm-sphere")?;
    area(state, source)
}

pub(super) fn check_bolt(state: &Value, owner: &str, target: &str) -> Step {
    let Some(zone) = storm(state, owner) else {
        return Err(rule("Сфера уже исчезла", "COMBAT_ACTION_NOT_AVAILABLE"));
    };
    let Some(to) = actor_point(state, target) else {
        return Err(rule(
            "Укажите существо на карте",
            "INVALID_COMBAT_ACTION_TARGET",
        ));
    };
    if !crate::geometry::footprint::actor_footprint_visible(state, target, Some(to)) {
        return Err(rule(
            "Цель находится в нераскрытой части карты",
            "TARGET_NOT_VISIBLE",
        ));
    }
    crate::validate::spell::check_sight(state, &json!({"requiresSight":true}), owner, target)?;
    let start = center(zone);
    if aim::distance(state, target, to, start) > 60. {
        return Err(rule(
            "Цель дальше 18,29 м от центра сферы",
            "TARGET_OUT_OF_RANGE",
        ));
    }
    if !aim::clear(
        &Scene::new(state),
        start,
        crate::geometry::footprint::combat_center(state, target, to),
    ) {
        return Err(rule("Между сферой и целью преграда", "TRAJECTORY_BLOCKED"));
    }
    Ok(())
}
