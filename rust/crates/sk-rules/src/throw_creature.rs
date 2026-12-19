//! Домашнее правило. В журнале отдельно фиксируются попытка, полёт и обычное
//! вынужденное перемещение. Повтор событий не вычисляет траекторию и массу заново.
use crate::{
    checks::saves::grapple_contest,
    combat::turn,
    constants::ACTION_ECONOMY_EVENT_VERSION,
    core::{event_from, incapacitating_condition_for},
    geometry::{footprint, forced, walk::combat as metric},
    pause::{rule, Flow, Interrupt, Step},
    resolve::Resolve,
    tactical_geometry::{actor_point, point_json, points_json, Scene},
    validate::Validation,
};
use serde_json::{json, Value};
use sk_core::{game, RuleError};
use sk_geometry::Point;

const RULE: &str = "throw-creature-v1";

pub(crate) fn handles(state: &Value, command: &Value) -> bool {
    matches!(
        command["action_id"].as_str(),
        Some("throw-creature" | "accept-throw" | "withdraw-throw")
    ) || game::combat(state)["reaction_window"]["trigger"] == "throw-consent"
}

pub fn eligible(state: &Value, source: &str, target: &str) -> Result<f64, RuleError> {
    if !game::combat_active(state) || !turn::is_own_combat_turn(state, Some(&json!(source))) {
        return Err(rule(
            "Бросок возможен только в свой ход в бою.",
            "NOT_YOUR_TURN",
        ));
    }
    if game::combat(state)["action_economy"][source]["action"] == false {
        return Err(rule("Действие уже потрачено.", "ACTION_SPENT"));
    }
    let invalid = || {
        rule::<RuleError>(
            "Выберите видимого участника боя рядом с собой.",
            "THROW_TARGET_INVALID",
        )
    };
    if source == target
        || game::player_actor(state, source).is_none()
        || (game::player_actor(state, target).is_none() && !game::is_enemy_actor(state, target))
        || game::world_bystander(state, target)
    {
        return Err(invalid());
    }
    for id in [source, target] {
        if !game::find_actor(state, id).is_some_and(game::is_living_actor)
            || incapacitating_condition_for(state, id).is_some()
            || crate::resolve::spell::flight::height(state, id) > 0
            || !game::combat(state)["initiative"]
                .as_array()
                .is_some_and(|list| list.iter().any(|e| e["actor_id"] == id))
        {
            return Err(invalid());
        }
    }
    let a = actor_point(state, source).ok_or_else(invalid)?;
    let b = actor_point(state, target).ok_or_else(invalid)?;
    if crate::spells::visibility::unseen(state, source, target)
        || crate::combat::observations::concealed(state, target)
        || !footprint::actor_footprint_visible(state, target, Some(b))
        || !forced::has_clear_actor_trajectory(state, source, target, Some(a), Some(b), false)
    {
        return Err(invalid());
    }
    if footprint::distance_between_actor_positions(state, source, Some(a), target, Some(b))
        .is_none_or(|d| d > 5. + 1e-8)
    {
        return Err(rule(
            "Подойдите к цели на расстояние вытянутой руки.",
            "THROW_OUT_OF_REACH",
        ));
    }
    // В проёме на городской карте центр соседней клетки может быть за стеной.
    let reach = [
        footprint::combat_anchor(state, source, a),
        footprint::combat_anchor(state, target, b),
    ];
    if state["world_assault"].is_object() && metric::check_assault(state, source, &reach).is_err()
        || state["road_fight"].is_object()
            && !crate::geometry::stormberg::road::path_clear(&state["road_fight"]["site"], &reach)
    {
        return Err(invalid());
    }
    crate::throw_weight::throw_range_feet(state, source, target)
}

pub(crate) fn validate(v: &Validation<'_>) -> Step {
    let cmd = &v.command;
    if game::combat(v.state)["reaction_window"]["trigger"] == "throw-consent" {
        // Владельца, идентификатор и вид ответа проверяет check_pending_reaction.
        return Ok(());
    }
    if cmd["action_id"] != "throw-creature" || game::combat(v.state)["reaction_window"].is_object()
    {
        return Err(rule("Нет доступного броска.", "REACTION_NOT_AVAILABLE"));
    }
    let owns = |field: &str, id: &Value| {
        v.context
            .get(field)
            .and_then(Value::as_array)
            .is_some_and(|ids| ids.contains(id))
    };
    if !owns("allowedActorIds", &cmd["actor_id"]) {
        return Err(rule(
            "Действовать может только владелец героя.",
            "ACTOR_FORBIDDEN",
        ));
    }
    let target = cmd["target_id"].as_str().unwrap_or_default();
    if cmd["target_ids"] != json!([target])
        || game::player_actor(v.state, target).is_some()
            && !owns("allowedActorIds", &cmd["target_id"])
            && !owns("spellConsentActors", &cmd["target_id"])
    {
        return Err(rule(
            "Для броска нужен один противник или союзник, который может ответить.",
            "THROW_TARGET_INVALID",
        ));
    }
    eligible(
        v.state,
        cmd["actor_id"].as_str().unwrap_or_default(),
        target,
    )?;
    Ok(())
}

fn trajectory(
    state: &Value,
    cmd: &Value,
    source: &str,
    target: &str,
    ally: bool,
) -> Result<Value, Interrupt> {
    let range = eligible(state, source, target)?;
    let point = &cmd["combat_point"];
    let bad = || {
        rule::<Interrupt>(
            "Нужна свободная видимая точка приземления.",
            "INVALID_COMBAT_POINT",
        )
    };
    let (Some(x), Some(z)) = (point["x"].as_f64(), point["z"].as_f64()) else {
        return Err(bad());
    };
    let aim = Point::new(x / 1.524, z / 1.524);
    let to = Point::new((aim.x + 0.5).floor(), (aim.y + 0.5).floor());
    let from = actor_point(state, target).ok_or_else(bad)?;
    let start = footprint::combat_anchor(state, target, from);
    let distance = (aim.x - start.x).hypot(aim.y - start.y) * 5.;
    if distance > range + 1e-8 {
        return Err(rule(
            "Точка за пределами дальности броска.",
            "THROW_OUT_OF_RANGE",
        ));
    }
    if !point.as_object().is_some_and(|p| p.len() == 2)
        || cmd
            .get("to")
            .is_some_and(|a| a["x"].as_f64() != Some(to.x) || a["y"].as_f64() != Some(to.y))
        || distance < 1e-8
    {
        return Err(bad());
    }
    let scene = Scene::new(state);
    let actor = actor_point(state, source).ok_or_else(bad)?;
    if crate::tactical_geometry::combat_ray(
        &scene,
        footprint::combat_center(state, source, actor),
        aim,
    )
    .blocked
        || !scene.cell(to).is_some_and(|c| c["revealed"] == true)
        || !crate::geometry::sees_tactical_ping(state, source, to)
        || ally && !crate::geometry::sees_tactical_ping(state, target, to)
    {
        return Err(bad());
    }
    let (mut path, lengths) = metric::trace(
        state,
        target,
        from,
        point,
        scene.cells(),
        scene.map(),
        || None,
    )?;
    let combat_path = lengths.path(path.len(), point);
    if path.is_empty() {
        path.push(to);
    }
    Ok(
        json!({"from":point_json(from),"to":point_json(to),"path":points_json(&path),"distance":distance,
 "combat_point_version":2,"combat_point":point,"combat_path":combat_path,
 "action_id":"throw-creature","house_rule_id":RULE,"source_actor_id":source,"target_id":target,"ally":ally,
 "spend_movement":false,"forced_movement":true,"movement_cost":0,"phase":"combat"}),
    )
}

pub(crate) fn resolve(r: &mut Resolve<'_>) -> Flow {
    let window = &game::combat(&r.state)["reaction_window"];
    let answering = window["trigger"] == "throw-consent";
    let mut cmd = r.command.clone();
    if answering {
        let accepted = cmd["action_id"] == "accept-throw";
        let close = json!({
            "id":window["id"], "free_choice":true, "accepted":accepted, "house_rule_id":RULE
        });
        r.events.push(event_from(
            &cmd,
            "ReactionWindowClosed",
            Some(close),
            Some(&json!([window["actor_id"]])),
        ));
        if !accepted {
            return Ok(());
        }
        for field in ["combat_point", "to", "target_id"] {
            cmd[field] = window[field].clone();
        }
        cmd["actor_id"] = window["source_actor_id"].clone();
        cmd["target_ids"] = json!([window["target_id"]]);
        cmd["action_id"] = json!("throw-creature");
        turn::assert_turn(&cmd, &r.state, &r.context)?;
    }
    let source = cmd["actor_id"].as_str().unwrap_or_default();
    let target = cmd["target_id"].as_str().unwrap_or_default();
    let ally = game::player_actor(&r.state, target).is_some();
    let flight = trajectory(&r.state, &cmd, source, target, ally)?;
    let targets = json!([target]);
    if ally && !answering {
        let payload = json!({"id":format!("throw:{}:{}",game::state_version(&r.state),cmd["command_id"].as_str().unwrap_or_default().chars().take(90).collect::<String>()),
 "trigger":"throw-consent","free_choice":true,"actor_id":target,"target_id":target,"source_actor_id":source,
 "action_ids":["accept-throw"],"action_options":[{"id":"accept-throw","name":"Согласиться","description":"Разрешить бросок в указанную точку один раз."}],
 "house_rule_id":RULE,"to":flight["to"],"combat_point":flight["combat_point"]});
        r.events.push(event_from(
            &cmd,
            "ReactionWindowOpened",
            Some(payload),
            Some(&targets),
        ));
        return Ok(());
    }
    let success = if ally {
        true
    } else {
        let contest = grapple_contest(&r.state, &mut r.dice, &cmd, target, &mut r.rolls)?;
        let won = contest["success"] == true;
        r.events.push(event_from(
            &cmd,
            "ContestedCheckResolved",
            Some(contest),
            Some(&targets),
        ));
        won
    };
    let attempt = json!({
        "action_id":"throw-creature", "name":"Бросить существо", "category":"common",
        "action_type":"action", "action_economy_version":ACTION_ECONOMY_EVENT_VERSION,
        "house_rule_id":RULE, "success":success
    });
    r.events.push(event_from(
        &cmd,
        "CombatActionUsed",
        Some(attempt),
        Some(&targets),
    ));
    if !success {
        return Ok(());
    }
    let to = Point::from_value(flight.get("to"));
    r.events.push(event_from(
        &cmd,
        "CreatureThrown",
        Some(flight.clone()),
        Some(&targets),
    ));
    r.events
        .push(event_from(&cmd, "ActorMoved", Some(flight), Some(&targets)));
    if !ally {
        r.events.push(event_from(
            &cmd,
            "ConditionAdded",
            Some(json!({"condition":"prone","duration":null})),
            Some(&targets),
        ));
    } else if game::has_condition(&r.state, target, "prone") {
        r.events.push(event_from(
            &cmd,
            "ConditionRemoved",
            Some(json!({"condition":"prone"})),
            Some(&targets),
        ));
    }
    let entered = r.project_events()?;
    let effects =
        r.forced_area_consequences(&entered, target, actor_point(&r.state, target), &[to])?;
    r.events.extend(effects);
    r.burning_forced_entry(target, &[to])
}
