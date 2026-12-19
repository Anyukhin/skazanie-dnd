//! «Множественное внушение» PHB 2014. Выполняем безопасную часть поручения
//! обычными командами участника. Путь не проходит сквозь огонь и опасные области.
use super::super::Resolve;
use crate::command::rules::rule_ids;
use crate::core::{command_with_rules, event_from};
use crate::pause::{rule, Flow, Step};
use crate::tactical_geometry::{actor_point, point_json};
use serde_json::{json, Value};
use sk_core::{game, js};

pub(crate) const SPELL: &str = "mass-suggestion";
pub(crate) const CONDITION: &str = "suggested-course";

pub(crate) fn check(state: &Value, caster: &str, target: &str) -> Step {
    if !game::combat_active(state)
        || game::is_enemy_actor(state, caster)
        || !crate::spells::dominate::visible_enemy(state, target)
        || js::is_true(game::combat(state).get("group_initiative"))
        || game::has_condition(state, target, CONDITION)
    {
        return Err(rule(
            "Нужен видимый противник без другого поручения в бою с отдельными ходами.",
            "INVALID_SPELL_TARGET",
        ));
    }
    Ok(())
}

fn order<'a>(state: &'a Value, id: &str) -> Option<&'a Value> {
    if !crate::spells::dominate::enemy(state, id)
        || !game::combat_active(state)
        || js::is_true(game::combat(state).get("group_initiative"))
    {
        return None;
    }
    game::conditions(state, id).iter().find(|c| {
        c["id"] == CONDITION
            && c["spell_id"] == SPELL
            && c["source_actor"]
                .as_str()
                .is_some_and(|caster| !game::is_enemy_actor(state, caster))
            && js::number(c.get("expires_at_seconds"))
                > crate::world_clock::world_time_seconds(state)
    })
}

// Для «подойти» и «отойти» есть точка завершения. «Следовать» и
// «сопровождать» каждый ход сверяются с новым положением заклинателя.
fn direction(
    state: &Value,
    id: &str,
    source: &str,
    choice: &str,
    speed: i64,
) -> (Option<(usize, i64)>, bool) {
    if let Some(index) = crate::spells::compulsion::direction_index(choice) {
        return (Some((index, speed)), false);
    }
    let (Some(a), Some(b)) = (actor_point(state, id), actor_point(state, source)) else {
        return (None, false);
    };
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let cells = dx.abs().max(dy.abs()) as i64;
    let away = matches!(choice, "withdraw" | "leave");
    let distance = match choice {
        "approach" | "escort" => cells - 1,
        "follow" => cells - 2,
        "withdraw" => 4 - cells,
        "leave" => speed / 5,
        _ => return (None, false),
    };
    if distance <= 0 {
        return (None, matches!(choice, "approach" | "withdraw"));
    }
    let sign = if away { -1 } else { 1 };
    let axis = |v: f64| {
        if v.abs() < 0.5 {
            0
        } else if v > 0.0 {
            sign
        } else {
            -sign
        }
    };
    let index = match (axis(dx), axis(dy)) {
        (0, -1) => 1,
        (1, -1) => 2,
        (1, 0) => 3,
        (1, 1) => 4,
        (0, 1) => 5,
        (-1, 1) => 6,
        (-1, 0) => 7,
        (-1, -1) => 8,
        _ => return (None, false),
    };
    let straight = if dx.abs() > 0.0 && dy.abs() > 0.0 && !away {
        dx.abs().min(dy.abs()) as i64
    } else {
        distance
    };
    (Some((index, speed.min(distance.min(straight) * 5))), false)
}

pub(crate) fn resolve_turn(r: &mut Resolve<'_>, id: &str) -> Flow {
    r.nested_consequences_since(r.state.clone(), 0)?;
    r.nested_consequences_resolved = true;
    let state = r.project_events()?;
    let Some(c) = order(&state, id) else {
        return Ok(());
    };
    if crate::core::incapacitating_condition_for(&state, id).is_some() {
        return Ok(());
    }
    let source = js::s(c.get("source_actor"));
    let choice = js::s(c.get("spell_option"));
    let actor = game::find_actor(&state, id).expect("живой противник");
    let speed = crate::speed::effective_speed_feet(&state, actor, id);
    let (movement, done) = direction(&state, id, &source, &choice, speed);
    let to = movement.and_then(|(index, limit)| {
        crate::geometry::forced::directed_walk_destination(&state, id, index, limit, true)
    });
    let action = if to.is_some() { "disengage" } else { "dodge" };
    let use_action = json!({"command_type":"UseCombatAction","action_id":action,"target_id":id,"target_ids":[id]});
    let acted = super::control::execute(r, &state, id, SPELL, use_action)?;
    if let Some(dest) = to.filter(|_| acted) {
        let moving = r.project_events()?;
        super::control::execute(
            r,
            &moving,
            id,
            SPELL,
            json!({"command_type":"MoveActor","to":point_json(dest)}),
        )?;
    }
    let after = r.project_events()?;
    if order(&after, id).is_none() {
        return Ok(());
    }
    let command = command_with_rules(&r.command, &[rule_ids::CONDITIONS]);
    let targets = json!([id]);
    if done || direction(&after, id, &source, &choice, speed).1 {
        let payload =
            json!({"condition":CONDITION,"effect_id":c["effect_id"],"reason":"task-completed"});
        r.events.push(event_from(
            &command,
            "ConditionRemoved",
            Some(payload),
            Some(&targets),
        ));
    }
    let payload = json!({"condition":"suggestion-turn","spell_id":SPELL,"spell_option":choice,
        "duration":"until-own-turn-end","source_actor":source,"effect_id":c["effect_id"]});
    r.events.push(event_from(
        &command,
        "ConditionAdded",
        Some(payload),
        Some(&targets),
    ));
    Ok(())
}
