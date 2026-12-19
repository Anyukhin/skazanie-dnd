//! Предметы сцены (PHB 2014). Инвентарь, декорации, переходы и опоры
//! составных моделей не являются самостоятельными целями этого обработчика.
use super::{super::Resolve, common::Cast};
use crate::{
    areas::shape::active_area_effects_at_in, command::rules::rule_ids, spells::globe,
    tactical_geometry::Scene,
};
use serde_json::{json, Value};
use sk_core::game;
use sk_tactical::tactical_map::{cell_at, PropMount, TacticalMap, TacticalProp};
use std::collections::HashSet;

// Материал только известных немагических моделей реестра. Произвольный
// декоративный меш или пользовательское имя не задают свойства предмета.
fn material(prop: &TacticalProp) -> Option<&'static str> {
    Some(match prop.asset_id.as_str() {
        "crate" | "crate_stack" | "barrel" | "barrel_stack" | "cart" | "wagon_wheel" | "chair"
        | "woodpile" | "bench" | "prayer_bench" | "tree_dead" => "wood",
        "haystack" => "straw",
        "sack" => "cloth",
        "boulder" => "stone",
        "rug" | "temple_banner" | "banner" => "cloth",
        _ if sk_combat_content::scene_hazards::ignite_definition_for(Some(&json!(
            prop.asset_id
        )))
        .is_some() =>
        {
            "wood"
        }
        _ => return None,
    })
}

fn eligible(state: &Value, map: &TacticalMap, p: &TacticalProp) -> bool {
    p.destructible && p.hp > 0 && !p.footprint.is_empty() && material(p).is_some()
        && matches!(p.state.as_str(), "" | "intact" | "burning-object" | "burning-intact")
        && p.transition.is_none() && p.mount.is_none() && !p.interaction.as_ref().is_some_and(|i|i.point_of_interest)
        && sk_scenario::campaign_scenario::scenario_inspection_for_prop(state, &map.location_id, &p.id).is_none()
        && !map.props.iter().any(|other| matches!(&other.mount, Some(PropMount::Surface { prop_id }) if prop_id == &p.id))
}

fn targets(state: &Value, cast: &Cast, ignite: bool) -> Vec<TacticalProp> {
    let scene = Scene::new(state);
    let Some(map) = scene.map() else {
        return vec![];
    };
    let barriers = globe::barriers(&scene, &cast.actor_id, &cast.spell);
    // Общий расчёт области учитывает метрический прицел, укрытия и огибание углов.
    let cells: HashSet<_> = crate::terrain_marks::cast_cells(&scene, &cast.command, &cast.spell)
        .into_iter()
        .filter(|&p| {
            !globe::excludes(&scene, &barriers, Some(p), None)
                && (!ignite
                    || (cell_at(map, p.x as i64, p.y as i64).is_some_and(|c| c.surface != "water")
                        && !active_area_effects_at_in(&scene, Some(p), None)
                            .iter()
                            .any(|e| e["douses_flames"] == true)))
        })
        .map(|p| (p.x as i64, p.y as i64))
        .collect();
    map.props
        .iter()
        .filter(|p| {
            p.footprint.iter().any(|c| cells.contains(&(c.x, c.y))) && eligible(state, map, p)
        })
        .cloned()
        .collect()
}

pub(super) fn shatter_targets(state: &Value, cast: &Cast) -> Vec<TacticalProp> {
    if cast.spell["id"] == "shatter" && game::uses_2014(state) {
        targets(state, cast, false)
    } else {
        vec![]
    }
}

fn change(r: &mut Resolve<'_>, cast: &Cast, p: &TacticalProp, amount: i64, state: &str) {
    let hp = (p.hp - amount.max(0)).max(0);
    if p.hp == hp && p.state == state {
        return;
    }
    // Состояние публикуется через проекцию карты. В журнале игрока
    // не раскрываем состав закрытой комнаты, задетой взрывом за углом.
    let source = crate::core::command_with_rules(&cast.command, &[rule_ids::CONDITIONS]);
    let source = crate::core::command_with(&source, "visibility", json!("gm_only"));
    r.events.push(crate::core::event_from(&source, "SpellObjectChanged", Some(json!({
        "version":1, "spell_id":cast.spell_id(), "prop_id":p.id, "material":material(p),
        "before_hp":p.hp, "before_state":p.state, "hp":hp, "state":if hp==0 { "destroyed" } else { state },
        "damage":amount, "damage_type":cast.damage_type
    })), Some(&json!([]))));
    if hp == 0 {
        let old = game::mechanics(&r.state)["active_effects"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|e| e["burning_prop_id"] == p.id);
        if let Some(old) = old {
            r.events.extend(crate::areas::lifecycle::end_event(
                &r.state,
                &cast.command,
                old,
                "destroyed",
            ));
        }
    }
    if hp > 0 && p.state != state && state.starts_with("burning-") {
        use sk_combat_content::scene_hazards as hazards;
        let definition = hazards::ignite_definition_for(Some(&json!(p.asset_id))).unwrap_or_else(
            || json!({"damage":"1d4","damage_type":"fire","rounds":2,"save_ability":"dex"}),
        );
        let cells = hazards::hazard_prop_cells(Some(&p.to_json()));
        let mut effect = hazards::burning_prop_effect(hazards::BurningPropInput {
            prop_id: Some(&json!(p.id)),
            command_id: cast.command.get("command_id"),
            cells: &cells,
            definition: &definition,
            source_actor_id: cast.command.get("actor_id"),
            round: game::combat(&r.state).get("round"),
        });
        effect["burning_prop_id"] = json!(p.id);
        effect["burning_prop_version"] = json!(1);
        crate::areas::lifecycle::stamp(
            effect.as_object_mut().unwrap(),
            &json!({"durationSeconds":definition["rounds"].as_i64().unwrap_or(2)*6}),
            crate::world_clock::world_time_seconds(&r.state),
            false,
        );
        r.push_ruled(
            &[rule_ids::CONDITIONS],
            "SpellAreaCreated",
            json!({"effect":effect}),
            json!([]),
        );
    }
}

pub(super) fn damage(r: &mut Resolve<'_>, cast: &Cast, objects: &[TacticalProp], amount: i64) {
    for p in objects {
        change(r, cast, p, amount, &p.state);
    }
}

pub(super) fn apply_area(r: &mut Resolve<'_>, state: &Value, cast: &Cast) {
    let ignite = matches!(
        cast.spell["id"].as_str(),
        Some("fireball" | "burning-hands" | "lightning-bolt" | "create-bonfire")
    );
    if !ignite || !game::uses_2014(state) {
        return;
    }
    for p in targets(state, cast, ignite) {
        if material(&p) == Some("stone") {
            continue;
        }
        let next = match (ignite, p.state.as_str()) {
            (true, "") => "burning-object",
            (true, "intact") => "burning-intact",
            _ => continue,
        };
        change(r, cast, &p, 0, next);
    }
}

use crate::geometry::footprint::{combat_center, combat_distance_to_point};
use crate::pause::{rule, Flow, Halt};
use crate::spells::field;
use crate::tactical_geometry::{actor_point, combat_ray};
use sk_geometry::Point;

pub(crate) struct ObjectTarget {
    prop: TacticalProp,
    pub point: Point,
    pub armor: f64,
    pub distance: f64,
    dry: bool,
}

impl ObjectTarget {
    pub fn id(&self) -> &str {
        &self.prop.id
    }
}

pub(crate) fn aimed(state: &Value, spell: &Value, command: &Value) -> bool {
    spell["id"] == "fire-bolt"
        && game::uses_2014(state)
        && command["item_id"].as_str().is_some_and(|s| !s.is_empty())
}

pub(crate) fn target(
    state: &Value,
    spell: &Value,
    command: &Value,
    range: f64,
) -> Result<ObjectTarget, Halt> {
    let invalid = || {
        rule::<Halt>(
            "Выберите видимый разрушаемый предмет в пределах дальности с открытым путём к нему",
            "INVALID_SPELL_OBJECT",
        )
    };
    if command["target_id"].as_str().is_some_and(|v| !v.is_empty())
        || command["target_ids"]
            .as_array()
            .is_some_and(|ids| !ids.is_empty())
    {
        return Err(invalid());
    }
    let scene = Scene::new(state);
    let actor = command["actor_id"].as_str().ok_or_else(invalid)?;
    let from = actor_point(state, actor).ok_or_else(invalid)?;
    let point = Point::from_value(command.get("to"));
    let map = scene.map().ok_or_else(invalid)?;
    let p = map
        .prop(command["item_id"].as_str().ok_or_else(invalid)?)
        .ok_or_else(invalid)?;
    let cell = cell_at(map, point.x as i64, point.y as i64).ok_or_else(invalid)?;
    let distance = combat_distance_to_point(state, actor, from, point);
    if !eligible(state, map, p)
        || !cell.revealed
        || !p
            .footprint
            .iter()
            .any(|c| c.x as f64 == point.x && c.y as f64 == point.y)
        || distance > range
        || field::blind(state, actor)
        || field::obscured_to(state, actor, point)
        || combat_ray(&scene, combat_center(state, actor, from), point).blocked
        || globe::excludes(
            &scene,
            &globe::barriers(&scene, actor, spell),
            Some(point),
            None,
        )
    {
        return Err(invalid());
    }
    let armor = match material(p) {
        Some("stone") => 17.,
        Some("wood") => 15.,
        _ => 11.,
    };
    let dry = cell.surface != "water"
        && !active_area_effects_at_in(&scene, Some(point), None)
            .iter()
            .any(|e| e["douses_flames"] == true);
    Ok(ObjectTarget {
        prop: p.clone(),
        point,
        armor,
        distance,
        dry,
    })
}

pub(super) fn hit(r: &mut Resolve<'_>, cast: &Cast, object: &ObjectTarget, critical: bool) -> Flow {
    let base = sk_core::js::string(cast.damage_expression.as_ref());
    let expression = if critical {
        crate::combat::weapons::critical_damage_expression(&base)?
    } else {
        base
    };
    let roll = r.spell_roll(
        json!(expression),
        &format!("spell_damage:{}", cast.spell_id()),
    )?;
    let amount = sk_core::js::safe_int(roll.get("total"), 0);
    r.rolls.push(roll.clone());
    r.push_die(roll);
    let p = &object.prop;
    let next = match (object.dry && material(p) != Some("stone"), p.state.as_str()) {
        (true, "") => "burning-object",
        (true, "intact") => "burning-intact",
        _ => p.state.as_str(),
    };
    change(r, cast, p, amount, next);
    super::common::burn_flammable_areas(r, &r.state.clone(), cast, None)
}
