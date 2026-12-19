//! Дозорный идёт к действующей верёвке. Любое препятствие оставляет ему
//! обычный боевой план, а решение о звонке принимает движок после подхода.

use super::*;
use sk_rules::resolve::alarm::in_reach;

fn armed<'a>(state: &'a Value, enemy: &Value) -> Option<&'a Value> {
    let alarm = game::combat(state).get("alarm")?;
    (alarm["status"] == "armed"
        && alarm["rule_id"] == "skazanie:wharf-alarm-v1"
        && alarm["prop_id"] == "alarm-rope"
        && alarm["watchman_id"] == enemy["id"])
        .then_some(alarm)
}

pub(super) fn tactic(state: &Value, enemy: &Value, commands: &[Value]) -> Option<&'static str> {
    armed(state, enemy)?;
    let first = commands.first()?;
    if commands.iter().any(|command| command.get("monster_ability").is_some()) {
        return None;
    }
    if first["command_type"] == "OperateSceneObject" && first["prop_id"] == "alarm-rope" {
        return Some("поднимает тревогу");
    }
    if commands.len() == 1 && first["command_type"] == "MoveActor" {
        return Some("спешит к сигнальной верёвке");
    }
    if matches!(first["action_id"].as_str(), Some("dodge" | "disengage")) {
        return Some(if commands.len() == 3 {
            "прорывается к сигнальной верёвке"
        } else {
            "охраняет сигнальную верёвку"
        });
    }
    None
}

pub(super) fn plan(state: &NormalizedState, enemy: &Value) -> Result<Option<Vec<Value>>, Halt> {
    let Some(alarm) = armed(state, enemy) else { return Ok(None) };
    if !sk_rules::combat::turn::is_own_combat_turn(state, enemy.get("id")) {
        return Ok(None);
    }
    let id = id_of(enemy);
    let Some(from) = actor_point(state, &id) else { return Ok(None) };
    let can_ring = game::combat(state)["round"].as_i64().is_some_and(|round| round >= 2);
    let defend = |action: &str| json!({"command_type":"UseCombatAction","actor_id":id,"action_id":action});
    if in_reach(state, &id, from) {
        let action = if can_ring {
            json!({"command_type":"OperateSceneObject","actor_id":id,"prop_id":alarm["prop_id"],"intent":"use"})
        } else {
            defend("dodge")
        };
        return Ok(npc_command_valid(state, &action)?.then(|| vec![action, end_turn(&id)]));
    }
    let Some((step, reaches)) = approach(state, enemy, alarm)? else {
        return Ok(None);
    };
    let threatened = !adjacent_hostiles(state, enemy).is_empty();
    if can_ring && reaches && !threatened {
        // Отдельная фаза хода: после возможной реакции проверим реальную
        // позицию, оставшееся действие и состояние цели заново.
        return Ok(Some(vec![step]));
    }
    let guard = defend(if threatened { "disengage" } else { "dodge" });
    Ok(npc_command_valid(state, &guard)?.then(|| vec![guard, step, end_turn(&id)]))
}

fn approach(state: &NormalizedState, enemy: &Value, alarm: &Value) -> Result<Option<(Value, bool)>, Halt> {
    let id = id_of(enemy);
    let budget = remaining_movement_feet(state, &id);
    let (Some(x), Some(y)) = (alarm["anchor"]["x"].as_f64(), alarm["anchor"]["y"].as_f64()) else {
        return Ok(None);
    };
    if budget <= 0.0 {
        return Ok(None);
    }
    let cost = movement_step_cost_for(state, &id, None);
    // Обычный поиск позволяет пройти сквозь союзника за двойную цену.
    // В бою метрическая трассировка запрещает пересечение фигур даже
    // на промежуточном участке. Ищем обход уже при выборе маршрута.
    let occupied = StopBlocked::new(state, &id);
    let step = |point, map: Option<&_>| {
        if occupied.blocked(point) {
            f64::INFINITY
        } else {
            cost.step_cost_on(point, map)
        }
    };
    let options = PathOptions {
        tactical_map: Some(cost.map()),
        step_cost: Some(&step),
        ..Default::default()
    };
    let threats = attackable_targets_for(state, enemy);
    let allies = living_enemies(state);
    let mut routes = Vec::new();
    for (dx, dy) in [(0., 0.), (-1., 0.), (1., 0.), (0., -1.), (0., 1.)] {
        let goal = Point::new(x + dx, y + dy);
        if !in_reach(state, &id, goal) {
            continue;
        }
        let Some(path) = shortest_tactical_path(state, &id, goal, options) else {
            continue;
        };
        let total = path_cost(state, &id, &path);
        if !total.is_finite() {
            continue;
        }
        // На свободной диагонали точная цена бывает меньше суммы шагов
        // ортогонального маршрута. Сначала проверяем путь целиком.
        let steps = if total <= budget {
            path.len()
        } else {
            affordable_path_prefix(state, &id, &path, path.len() as f64, budget).0
        };
        // MoveActor получает только конечную точку. Движок проложит к ней
        // собственный кратчайший путь, который может отличаться от обхода
        // до верёвки. Останавливаемся перед таким поворотом, если нужно.
        let standard_step = |point, map: Option<&_>| cost.step_cost_on(point, map);
        let standard = PathOptions { step_cost: Some(&standard_step), ..options };
        let Some(&at) = path[..steps].iter().rev().find(|&&point| {
            shortest_tactical_path(state, &id, point, standard)
                .is_some_and(|route| path_cost(state, &id, &route) <= budget)
        }) else { continue };
        let near = |actor: &&Value| {
            let other = id_of(actor);
            other != id && distance_between(state, &id, &other, Some(at), actor_point(state, &other)) <= CELL_FEET
        };
        let danger = threats.iter().filter(|actor| near(actor)).count();
        let crowd = allies.iter().filter(|actor| near(actor)).count();
        routes.push((at == goal, total + CELL_FEET * danger as f64 + 2.0 * crowd as f64, at));
    }
    routes.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.total_cmp(&b.1)));
    for (reaches, _, at) in routes {
        let command = json!({"command_type":"MoveActor", "actor_id":id, "to":point_json(at)});
        if npc_command_valid(state, &command)? {
            return Ok(Some((command, reaches)));
        }
    }
    Ok(None)
}
