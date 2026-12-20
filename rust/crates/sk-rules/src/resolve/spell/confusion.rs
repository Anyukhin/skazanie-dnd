//! «Смятение» PHB 2014. Бросок определяет обычное движение или атаку.
//! Для них остаются общими расход действий, препятствия, урон и реакции.

use serde_json::{json, Value};
use sk_core::{game, js};

use super::super::Resolve;
use crate::combat::weapons::{opportunity_attack_profile, trusted_attack_profile, OpportunityProfile};
use crate::command::rules::rule_ids;
use crate::core::{command_with, command_with_rules, event_from, incapacitating_condition_for};
use crate::pause::{Flow, Interrupt};
use crate::tactical_geometry::{actor_point, point_json};

fn draw(r: &mut Resolve<'_>, actor_id: &str, sides: usize, purpose: &str) -> Result<usize, Interrupt> {
    let actor = json!(actor_id);
    let roll = r.roll_dice(json!(format!("1d{sides}")), purpose, actor.clone(), r.visibility())?;
    let result = js::safe_int(roll.get("total"), 1) as usize;
    r.rolls.push(roll.clone());
    let command = command_with_rules(&command_with(&r.command, "actor_id", actor), &[rule_ids::CONDITIONS]);
    r.events.push(event_from(&command, "DieRolled", Some(roll), Some(&json!([actor_id]))));
    Ok(result)
}

/// Случайная цель выбирается из всех находящихся в досягаемости, в том числе
/// из союзников. Величина дистанции берётся из профиля конкретной атаки.
pub(super) fn melee(r: &mut Resolve<'_>, state: &Value, id: &str, ordered: bool) -> Result<Option<Value>, Interrupt> {
    let actor = game::find_actor(state, id);
    let profile = match opportunity_attack_profile(state, actor)? {
        Some(profile) => profile,
        None => OpportunityProfile { profile: trusted_attack_profile(state, actor, None)?, item_id: Value::Null },
    };
    if profile.profile["kind"] != "melee" {
        return Ok(None);
    }
    let reach = js::safe_int(profile.profile.get("range_feet"), 5) as f64;
    let from = actor_point(state, id);
    let mut candidates = Vec::new();
    for target in game::list_actors(state) {
        let candidate = game::actor_id(target);
        if candidate == id || !game::is_living_actor(target) || sk_combat_content::combat_spells::is_untargetable_summon(Some(target)) {
            continue;
        }
        let to = actor_point(state, &candidate);
        if !crate::targets::distance_between_actors(state, id, &candidate).is_some_and(|distance| distance > 0.0 && distance <= reach)
            || !crate::geometry::forced::has_clear_actor_trajectory(state, id, &candidate, from, to, false)
            || !crate::geometry::footprint::actor_footprint_visible(state, &candidate, to)
            || game::conditions(state, id).iter().any(|entry| entry["id"] == "charmed" && entry["source_actor"] == candidate)
        {
            continue;
        }
        if ordered && (!crate::spells::dominate::visible_enemy(state, &candidate)
            || crate::validate::spell::check_sight(state, &json!({"requiresSight":true}), id, &candidate).is_err()) {
            continue;
        }
        candidates.push(candidate);
    }
    candidates.sort();
    let index = match candidates.len() {
        0 => return Ok(None),
        1 => 0,
        _ if ordered => candidates.iter().enumerate().min_by(|(_, a), (_, b)| {
            let distance = |target: &str| crate::targets::distance_between_actors(state, id, target).unwrap_or(f64::INFINITY);
            distance(a).total_cmp(&distance(b))
        }).unwrap().0,
        count => draw(r, id, count, "spell:confusion:target")? - 1,
    };
    let target = &candidates[index];
    Ok(Some(json!({ "command_type": "MakeAttack", "target_id": target, "target_ids": [target], "item_id": profile.item_id })))
}

pub(crate) fn resolve_turn(r: &mut Resolve<'_>, id: &str) -> Flow {
    // К этому моменту все остальные события EndTurn уже собраны. Команда
    // движения или атаки обработает собственный урон своим обычным путём.
    r.nested_consequences_since(r.state.clone(), 0)?;
    r.nested_consequences_resolved = true;
    let state = r.project_events()?;
    let Some(actor) = game::find_actor(&state, id).filter(|actor| game::is_living_actor(actor)) else { return Ok(()) };
    let Some(effect) = game::conditions(&state, id).iter().find(|condition| condition["spell_id"] == "confusion" && condition["id"] == "confused") else {
        return Ok(());
    };
    let behavior = draw(r, id, 10, "spell:confusion:behavior")?;
    let mut attacked = false;
    match behavior {
        1 => {
            let direction = draw(r, id, 8, "spell:confusion:direction")?;
            let speed = crate::speed::effective_speed_feet(&state, actor, id);
            if let Some(to) = crate::geometry::forced::directed_walk_destination(&state, id, direction, speed, false) {
                super::control::execute(r, &state, id, "confusion", json!({ "command_type": "MoveActor", "to": point_json(to) }))?;
            }
        }
        7 | 8 if incapacitating_condition_for(&state, id).is_none() => {
            if let Some(attack) = melee(r, &state, id, false)? {
                attacked = super::control::execute(r, &state, id, "confusion", attack)?;
            }
        }
        9 | 10 => return Ok(()),
        _ => {}
    }
    // «Не действует» не равно недееспособности. Концентрация самой жертвы
    // сохраняется. Если удар уже сбил концентрацию источника, запрета нет.
    if game::conditions(&r.project_events()?, id).iter().any(|entry| entry["id"] == "confused" && entry["effect_id"] == effect["effect_id"]) {
        let payload = json!({
            "condition": "confusion-turn", "spell_id": "confusion", "duration": "until-own-turn-end",
            "source_actor": effect["source_actor"], "effect_id": effect["effect_id"], "spell_option": if attacked { "attack" } else { "idle" }
        });
        let source = command_with_rules(&command_with(&r.command, "actor_id", json!(id)), &[rule_ids::CONDITIONS]);
        r.events.push(event_from(&source, "ConditionAdded", Some(payload), Some(&json!([id]))));
    }
    Ok(())
}
