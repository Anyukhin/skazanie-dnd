//! Ветки `resolveCommandInternal`: Перемещение `MoveActor`. Задача Р10.
//!
//! JS: `server/rules-engine.mjs`, 18833–19127. Диспетчер — `resolve/dispatch.rs`
//! (Р0); ветка дописывает события в `r.events` и броски в `r.rolls`.
//!
//! Путь — авторитетный (поиск по карте с ценой шага, раскачка на люстре,
//! прыжок в длину) или «доверенный» старого клиента. Уход героя из
//! досягаемости врага вызывает удар вдогонку тут же (`MakeAttack` реакцией);
//! пауза внутри удара (например, окно «Щита») останавливает перемещение
//! целиком: продолжение повторит путь по стенограмме костей этой команды.
//! Уход врага от героя открывает окно реакции герою, подход — заготовленную
//! атаку.

use serde_json::{json, Map, Value};
use sk_combat_content::scene_hazards::SCENE_SWING_POLICY_ID;
use sk_core::js;
use sk_geometry::Point;

use super::kernel::undef;
use super::resume::{at, reduce_events};
use super::{api, Resolve};
use crate::checks::saves::{roll_ability_check_with_conditions, D20Method};
use crate::checks::skills::skill_proficiency_bonus;
use crate::command::rules::rule_ids;
use crate::core::{ability_modifier, coalesce, command_with_rules, condition_ids_for, event_from, monster_trait_for, npc_world_events_from, readied_option_for, spread_value};
use crate::death::zero_hit_point_damage_consequences;
use crate::geometry::walk::combat as metric;
use crate::geometry::footprint::{actor_footprint_fits, FitOptions};
use crate::pause::{pending_execution_for, rule, Fault, Interrupt, Flow};
use crate::reactions::{opportunity_attackers, opportunity_blocking_conditions};
use crate::resolve::world_time::TimeAdvanceOptions;
use crate::speed::{effective_speed_feet, movement_bonus_feet};
use crate::tactical_geometry::{point_json, points_json, scene_tactical_map, shortest_tactical_path, tactical_cell_map, PathOptions};

fn living(actor: Option<&Value>) -> bool {
    actor.is_some_and(sk_core::game::is_living_actor)
}

/// Порядок по инициативе: место в очереди, затем `localeCompare` id.
fn initiative_order(state: &Value) -> sk_core::indexmap::IndexMap<String, usize> {
    let mut order = sk_core::indexmap::IndexMap::new();
    if let Some(Value::Array(entries)) = sk_core::game::combat(state).get("initiative") {
        for (index, entry) in entries.iter().enumerate() {
            order.insert(js::string(entry.get("actor_id")), index);
        }
    }
    order
}

fn order_compare(order: &sk_core::indexmap::IndexMap<String, usize>, left: &str, right: &str) -> std::cmp::Ordering {
    let position = |id: &str| order.get(id).map(|index| *index as f64).unwrap_or(9_007_199_254_740_991.0);
    let difference = position(left) - position(right);
    if difference != 0.0 {
        return difference.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal);
    }
    sk_core::text::locale_compare(left, right)
}

/// Путь перемещения: точки или `null`.
enum Route {
    None,
    Points(Vec<Point>),
}

impl Route {
    fn json(&self) -> Value {
        match self {
            Route::None => Value::Null,
            Route::Points(points) => points_json(points),
        }
    }

    fn points(&self) -> &[Point] {
        match self {
            Route::None => &[],
            Route::Points(points) => points,
        }
    }
}

/// Границы отрезков — число шагов до каждого промежуточного входа.
fn intermediate_entries(state: &Value, id: &str, from: Option<Point>, path: &[Point], mode: Option<&str>) -> Result<Vec<usize>, Interrupt> {
    let Some(mut previous) = from else { return Ok(Vec::new()) };
    if path.len() < 2 || matches!(mode, Some("long_jump" | "swing")) {
        return Ok(Vec::new());
    }
    let effects = sk_core::game::mechanics(state).get("active_effects").and_then(Value::as_array);
    if !effects.is_some_and(|all| all.iter().any(|effect| js::is_true(effect.get("trigger_on_enter")))) {
        return Ok(Vec::new());
    }
    let scene = crate::tactical_geometry::Scene::new(state);
    let terrain = crate::geometry::terrain::movement_step_cost_for(state, id, None);
    let mut entries = Vec::new();
    for (index, &step) in path[..path.len() - 1].iter().enumerate() {
        let mut areas = crate::areas::consequences::entered_areas(&scene, id, Some(previous), Some(step)).peekable();
        if areas.peek().is_some() {
            if terrain.through_creature_at(step) {
                for effect in areas {
                    if crate::areas::consequences::entry_can_stop_mover(state, id, effect)? {
                        return Err(rule("Выберите путь в обход занятой клетки на границе опасной области", "OCCUPIED_AREA_ENTRY"));
                    }
                }
            }
            entries.push(index + 1);
        }
        previous = step;
    }
    Ok(entries)
}

/// Удар вдогонку только за выход из досягаемости на доступном отрезке.
/// На следующем отрезке учитываются уже израсходованные реакции.
fn resolve_opportunities(r: &mut Resolve<'_>, mut reaction_state: Value, actor_id: &str, from: Option<&Value>, path: &[Value]) -> Result<Value, Interrupt> {
    let attackers = opportunity_attackers(&reaction_state, actor_id, from, path)?;
    let command = r.command.clone();
    // Первый противник считается по тому же состоянию, что вернуло список
    // (`reactionState === state`): его карточка — та же ссылка.
    let mut pristine = true;
    for threatening in attackers {
        let threatening_id = sk_core::game::actor_id(&threatening);
        let threatening_ref = if pristine { sk_core::game::find_actor(&reaction_state, &threatening_id).unwrap_or(&threatening) } else { &threatening };
        let opportunity = crate::combat::weapons::opportunity_attack_profile(&reaction_state, Some(threatening_ref))?;
        let Some(opportunity) = opportunity.filter(|_| living(sk_core::game::find_actor(&reaction_state, actor_id))) else { break };
        let mut map = spread_value(Some(&command));
        map.insert("command_id".into(), Value::String(format!("{}:opportunity:{threatening_id}", js::string(command.get("command_id")))));
        map.insert("command_type".into(), Value::String("MakeAttack".into()));
        map.insert("actor_id".into(), Value::String(threatening_id.clone()));
        map.insert("target_id".into(), Value::String(actor_id.to_owned()));
        map.insert("target_ids".into(), json!([actor_id]));
        map.insert("item_id".into(), opportunity.item_id.clone());
        map.insert("reaction_attack".into(), Value::Bool(true));
        map.insert("server_authoritative".into(), Value::Bool(true));
        let mut reaction_command = command_with_rules(&Value::Object(map), &[rule_ids::ATTACK, rule_ids::REACTION]);
        let mut used = Map::new();
        used.insert("action_id".into(), Value::String("opportunity-attack".into()));
        used.insert("name".into(), Value::String("Атака по возможности".into()));
        used.insert("action_type".into(), Value::String("reaction".into()));
        if sk_core::game::uses_2014(&reaction_state) {
            used.insert("spellcasting_2014_version".into(), Value::from(1));
        }
        used.insert("target_id".into(), command.get("actor_id").cloned().unwrap_or(Value::Null));
        let action_event = event_from(&reaction_command, "CombatActionUsed", Some(Value::Object(used)), Some(&json!([actor_id])));
        r.events.push(action_event.clone());
        reaction_state = crate::replay::apply_game_event(&reaction_state, &action_event)?;
        pristine = false;
        if let Some(map) = reaction_command.as_object_mut() {
            match reaction_state.get("state_version") {
                Some(version) => {
                    map.insert("expected_state_version".into(), version.clone());
                }
                None => {
                    map.shift_remove("expected_state_version");
                }
            }
        }
        let mut context = r.context.clone();
        context.set("isAdmin", Value::Bool(true));
        context.set("reactionResolution", Value::Bool(true));
        context.set("serverAuthoritativeCombat", Value::Bool(true));
        let result = match api::resolve_command_inner(&reaction_command, &reaction_state, &mut r.dice, &context, &mut *r.uuid) {
            Ok(result) => result,
            Err(Interrupt::Pause(mut pause)) => {
                // Удар реакцией прерывает перемещение, но не заменяет его:
                // продолжение повторит путь с сохранёнными бросками.
                pause.command = command.clone();
                let transcript = Value::Array(r.dice.transcript.clone());
                let execution = pending_execution_for(&r.context);
                let payload = pause.window_payload_mut();
                payload.insert("pending_command".into(), command.clone());
                payload.insert("pending_dice_transcript".into(), transcript);
                payload.insert("pending_execution".into(), execution);
                return Err(Interrupt::Pause(pause));
            }
            Err(other) => return Err(other),
        };
        r.events.extend(result.events.iter().cloned());
        r.rolls.extend(result.rolls);
        reaction_state = reduce_events(&reaction_state, &result.events)?;
    }
    Ok(reaction_state)
}

/// `MoveActor` (18833–19127).
pub fn move_actor(r: &mut Resolve<'_>) -> Flow {
    let state = r.state.clone();
    let command = r.command.clone();
    let actor_id = js::s(command.get("actor_id"));
    // Та же ссылка, что в состоянии: стат-блок 2014 узнаётся по тождеству.
    let actor = sk_core::game::find_actor(&state, &actor_id);
    if let Some(walk) = command.get("world_walk") {
        if state["agentInteraction"]["worldTravel"]["schemaVersion"] == 1 {
            return Err(rule("Сначала завершите решение о переходе", "PARTY_DECISION_CONFLICT"));
        }
        let (world, distance) = crate::geometry::stormberg::destination(&state, &actor_id, walk)?;
        if effective_speed_feet(&state, actor.unwrap_or(&Value::Null), &actor_id) <= 0 {
            return Err(rule("Скорость не позволяет завершить путь", "SPEED_EXCEEDED"));
        }
        let mut payload = json!({"world_walk_version":1,"policy_id":"skazanie:astohan-walk-v1","world":world});
        if let Some(bank) = walk.get("ferry_from") {
            payload["house_rule_id"] = json!("skazanie:mittlayd-ferry-v1");
            payload["ferry_from"] = bank.clone();
        }
        if let Some(bank) = walk.get("haul_from") {
            payload["house_rule_id"] = json!(if super::errands::willow::booked(&state, 2) {
                super::errands::willow::RULE
            } else {
                super::errands::cargo::RULE
            });
            payload["haul_from"] = bank.clone();
        }
        super::world_turns::charge(&state, &actor_id, distance, &mut payload)?;
        if !super::world_travel::enter(r, &world, &actor_id)? {
            return Ok(());
        }
        r.events.extend(super::spell::scout::world_walk(&state,&command,&actor_id,&world)?);
        r.events.push(event_from(&command, "ActorWalkAdjusted", Some(payload), Some(&json!([actor_id]))));
        if let Some(bank) = walk.get("haul_from") {
            if super::errands::willow::booked(&state, 2) {
                super::errands::willow::arrive(r, bank);
            } else {
                super::errands::cargo::arrive(r, bank);
            }
        }
        return Ok(());
    }
    let is_enemy = sk_core::game::is_enemy_actor(&state, &actor_id);
    let authoritative = js::truthy(command.get("server_authoritative")) || r.context.truthy("serverAuthoritativeCombat") || r.context.truthy("isNpcScheduler") || is_enemy;
    let Some(to_field) = command.get("to").filter(|value| !value.is_null()) else {
        return Err(Fault::type_error(format!("Cannot read properties of {} (reading 'x')", if command.get("to").is_some() { "null" } else { "undefined" })).into());
    };
    let to = Point::new(js::number(to_field.get("x")), js::number(to_field.get("y")));
    let to_json = json!({ "x": js::num(to.x), "y": js::num(to.y) });
    let from = crate::tactical_geometry::actor_point(&state, &actor_id);
    let from_json = from.map(point_json);
    let combat_active = sk_core::game::combat_active(&state);
    // Старый клиент передаёт только якорь. Из дробной позиции идём
    // к его центру по фактическому пути, без бесплатного сдвига в начале.
    let implicit_target = (combat_active && command.get("combat_point").is_none()
        && !js::present(command.get("movement_mode")) && !js::is_true(command.get("reaction_movement"))
        && (state["world_assault"].is_object() || r.context.truthy("metricCombat")
            || metric::offset(&state, &actor_id).is_some())).then(|| metric::center(to));
    let metric_target = command.get("combat_point").or(implicit_target.as_ref());
    let leap = command["jump"] == true;
    let mut running = js::is_true(command.get("jump_running_start"));
    let mode = if leap { Some("long_jump".to_owned()) } else { command.get("movement_mode").and_then(Value::as_str).map(str::to_string) };
    let mut route = Route::None;
    let mut walk_end = None;
    let mut lengths = None;
    let mut distance: f64;
    let mut movement_cost: f64;
    let reaction_movement = js::is_true(command.get("reaction_movement"));
    let retreat = r.context.get("whispersPath").and_then(Value::as_array).filter(|_| {
        reaction_movement && r.context.truthy("spellMovement")
            && command["spell_id"] == "dissonant-whispers" && sk_core::game::uses_2014(&state)
    });
    let retreat = retreat.or_else(|| {
        let route = r.context.get("panicRoute")?;
        (sk_core::game::uses_2014(&state) && route["command_id"] == command["command_id"])
            .then(|| route["path"].as_array()).flatten()
    });
    let compelled_retreat = retreat.is_some();
    let economy = sk_core::game::combat(&state).get("action_economy").and_then(|all| all.get(&actor_id)).cloned();
    let mut movement_spent = if reaction_movement { 0.0 } else { js::safe_int(at(economy.as_ref(), "movement_spent"), 0).max(0) as f64 };
    // При дознании даже старый внутренний вызов обязан пройти полную
    // проверку пути. Ключ запроса не даёт прав и не включает режим ведущего.
    if authoritative || metric_target.is_some() || command.get("walk").is_some() || sk_npc_world::npc_positioning::guard_response::inquiry(&state, &actor_id).is_some() {
        if from.is_none() {
            return Err(rule("Участник должен находиться на карте", "MAP_POSITION_REQUIRED"));
        }
        let cells = tactical_cell_map(&state);
        if cells.is_empty() {
            return Err(rule("Для перемещения нужна тактическая карта", "TACTICAL_MAP_REQUIRED"));
        }
        if mode.as_deref() == Some("swing") {
            if reaction_movement {
                return Err(rule("Swing нельзя выполнить как реакционное перемещение", "SWING_REACTION_FORBIDDEN"));
            }
            let running = js::is_true(command.get("swing_running_start"));
            let details = crate::combat::weapons::swing_details_for(&state, &actor_id, command.get("swing_prop_id"), running)?;
            let jump = crate::geometry::movement::long_jump_movement_for(&state, &actor_id, Some(&to_json), running, 5.0)?;
            let check_profile = details.profile.get("check");
            let ability = at(check_profile, "ability").cloned();
            let skill = at(check_profile, "skill").cloned();
            let difficulty = at(check_profile, "difficulty").cloned();
            let modifier = ability_modifier(at(at(actor, "abilities"), &js::s(ability.as_ref()))) + skill_proficiency_bonus(actor, &js::s(skill.as_ref()), Some(&state));
            let mut options = Map::new();
            options.insert("modifier".into(), Value::from(modifier));
            options.insert("difficulty".into(), undef(difficulty.as_ref()));
            options.insert("purpose".into(), Value::String("scene_swing:athletics".into()));
            options.insert("actorId".into(), undef(command.get("actor_id")));
            options.insert("visibility".into(), r.visibility());
            let check = roll_ability_check_with_conditions(&state, &mut r.dice, &actor_id, ability.as_ref(), &Value::Object(options), D20Method::RollCheck)?;
            r.rolls.push(check.clone());
            let prop_id = js::string(command.get("swing_prop_id"));
            let mut payload = Map::new();
            if let Some(ability) = &ability {
                payload.insert("ability".into(), ability.clone());
            }
            if let Some(skill) = &skill {
                payload.insert("skill".into(), skill.clone());
            }
            for (key, value) in spread_value(Some(&check)) {
                payload.insert(key, value);
            }
            payload.insert("swing_prop_id".into(), Value::String(prop_id.clone()));
            payload.insert("policy_id".into(), Value::String(SCENE_SWING_POLICY_ID.into()));
            r.events.push(event_from(&r.command_with_rules(&[rule_ids::ABILITY_CHECK]), "AbilityCheckResolved", Some(Value::Object(payload)), Some(&json!([actor_id]))));
            let difficulty_field = |map: &mut Map<String, Value>| {
                if let Some(difficulty) = &difficulty {
                    map.insert("difficulty".into(), difficulty.clone());
                }
            };
            if !js::is_true(check.get("success")) {
                r.events.push(event_from(&r.command_with_rules(&[rule_ids::TURNS]), "CombatActionUsed", Some(json!({ "action_id": "scene-swing", "name": "Раскачка на люстре", "action_type": "action" })), Some(&json!([actor_id]))));
                let mut condition = Map::new();
                if let Some(failure) = details.profile.get("failure_condition") {
                    condition.insert("condition".into(), failure.clone());
                }
                condition.insert("duration".into(), Value::String("until-next-turn".into()));
                condition.insert("source_actor".into(), command.get("actor_id").cloned().unwrap_or(Value::Null));
                condition.insert("swing_prop_id".into(), Value::String(prop_id.clone()));
                condition.insert("policy_id".into(), Value::String(SCENE_SWING_POLICY_ID.into()));
                r.events.push(event_from(&r.command_with_rules(&[rule_ids::CONDITIONS]), "ConditionAdded", Some(Value::Object(condition)), Some(&json!([actor_id]))));
                let mut swing = Map::new();
                swing.insert("success".into(), Value::Bool(false));
                swing.insert("prop_id".into(), Value::String(prop_id));
                swing.insert("policy_id".into(), Value::String(SCENE_SWING_POLICY_ID.into()));
                difficulty_field(&mut swing);
                swing.insert("failure".into(), Value::String("сорвался при попытке ухватиться за опору; упал ничком у неё".into()));
                r.events.push(event_from(&command, "SwingResolved", Some(Value::Object(swing)), Some(&json!([actor_id]))));
                return Ok(());
            }
            let mut swing = Map::new();
            swing.insert("success".into(), Value::Bool(true));
            swing.insert("prop_id".into(), Value::String(prop_id));
            swing.insert("policy_id".into(), Value::String(SCENE_SWING_POLICY_ID.into()));
            difficulty_field(&mut swing);
            r.events.push(event_from(&command, "SwingResolved", Some(Value::Object(swing)), Some(&json!([actor_id]))));
            route = Route::Points(jump.path.clone());
            distance = jump.distance_feet;
            movement_cost = jump.distance_feet;
            movement_spent = jump.movement_spent;
        } else if !leap && mode.as_deref() == Some("long_jump") {
            if reaction_movement {
                return Err(rule("Прыжок нельзя выполнить как реакционное перемещение", "JUMP_REACTION_FORBIDDEN"));
            }
            let jump = crate::geometry::movement::long_jump_movement_for(&state, &actor_id, Some(&to_json), js::is_true(command.get("jump_running_start")), 5.0)?;
            route = Route::Points(jump.path.clone());
            distance = jump.distance_feet;
            movement_cost = jump.distance_feet;
            movement_spent = jump.movement_spent;
        } else {
            let movement_map = scene_tactical_map(&state);
            if command.get("walk").is_none() && metric_target.is_none() && !actor_footprint_fits(&state, &actor_id, to, FitOptions { map: Some(movement_map.as_ref()), cells: Some(&cells), ..FitOptions::default() }) {
                return Err(rule("Клетка назначения недоступна", "INVALID_DESTINATION"));
            }
            let cost = crate::geometry::terrain::movement_step_cost_for(&state, &actor_id, Some(movement_map.as_ref()));
            let step = |point: Point, map: Option<&sk_tactical::tactical_map::TacticalMap>| cost.step_cost_on(point, map);
            let shortest = || shortest_tactical_path(&state, &actor_id, to, PathOptions { allow_occupied_destination: false, step_cost: Some(&step), tactical_map: Some(cost.map()) });
            // «Диссонирующий шёпот» уже выбрал безопасный путь. Повторный
            // поиск кратчайшего мог бы срезать его через огонь. Маршрут
            // приходит из контекста сервера, а не из полей команды игрока.
            let mut path = if let Some(retreat) = retreat {
                retreat.iter().map(|point| Point::from_value(Some(point))).collect()
            } else if let Some(point) = metric_target {
                let (cells, segments) = if leap {
                    metric::jump(&state, &actor_id, from.unwrap(), point, &cells, movement_map.as_ref())?
                } else {
                    metric::trace(&state, &actor_id, from.unwrap(), point, &cells, movement_map.as_ref(), shortest)?
                };
                lengths = Some(segments);
                cells
            } else if let Some(walk) = command.get("walk") {
                let origin = from.expect("позиция проверена выше");
                let trace = crate::geometry::walk::trace(&state, &actor_id, origin, to, walk, &cells, movement_map.as_ref())?;
                if trace.cells.is_empty() {
                    // Остаток внутри клетки не означает повторного входа в область.
                    if effective_speed_feet(&state, actor.unwrap_or(&Value::Null), &actor_id) <= 0 {
                        return Err(rule("Скорость не позволяет завершить путь", "SPEED_EXCEEDED"));
                    }
                    let payload = json!({ "walk_version": 1, "walk": point_json(trace.end) });
                    r.events.push(event_from(&command, "ActorWalkAdjusted", Some(payload), Some(&json!([actor_id]))));
                    return Ok(());
                }
                walk_end = Some(trace.end);
                trace.cells
            } else {
                shortest()
                    .filter(|path| !path.is_empty())
                    .ok_or_else(|| rule::<Interrupt>("До клетки назначения нет свободного пути", "PATH_BLOCKED"))?
            };
            let speed = effective_speed_feet(&state, actor.unwrap_or(&Value::Null), &actor_id);
            let bonus = movement_bonus_feet(&state, &actor_id, speed);
            let aggressive = command.get("monster_ability").and_then(Value::as_str) == Some("aggressive")
                && r.context.truthy("isNpcScheduler")
                && is_enemy
                && monster_trait_for(actor, "aggressive").is_some_and(|value| js::truthy(Some(value)))
                && at(economy.as_ref(), "bonus_action") != Some(&Value::Bool(false));
            let aggressive_bonus = if aggressive { speed } else { 0 };
            // В бою скорость за ход ограничена; вне боя ведущий подытоживает путь.
            let limit = speed as f64 + if reaction_movement { 0.0 } else { (bonus + aggressive_bonus) as f64 };
            // Существо сервера обходит горящую траву, если обход укладывается
            // в его движение (`burning_surface`); путь игрока не меняется.
            if lengths.is_none() && walk_end.is_none() && (is_enemy || r.context.truthy("isNpcScheduler")) {
                let budget = if combat_active { limit - movement_spent } else { f64::INFINITY };
                if let Some(detour) = crate::burning_surface::fire_avoiding_path(&state, &actor_id, to, &path, false, budget) {
                    path = detour;
                }
            }
            if !reaction_movement {
                if let Some(parts) = &lengths {
                    let points = parts.movement_points();
                    crate::geometry::movement::assert_voluntary_movement_path(&state, &actor_id, points[0], points[points.len()-1], &points[1..])?;
                } else if let Some(start) = from {
                    crate::geometry::movement::assert_voluntary_movement_path(&state, &actor_id, start, to, &path)?;
                }
            }
            distance = path.len() as f64 * 5.0;
            // Цена пути — тот же предикат, что у взвешенного поиска и у
            // планировщика NPC.
            movement_cost = path.iter().fold(0.0, |total, point| total + cost.step_cost_on(*point, cost.map()));
            if let Some(parts) = &lengths {
                distance = parts.distance(path.len());
                movement_cost = if leap {
                    running = metric::running(&economy.as_ref().unwrap_or(&Value::Null)["run_up"], parts);
                    let strength = actor.and_then(|a| a["abilities"]["str"].as_i64()).unwrap_or(10).max(1) as f64;
                    let limit = (strength * crate::geometry::movement::jump_multiplier(&state, &actor_id) * if running { 1. } else { 0.5 }).floor();
                    if metric::total(distance) > limit {
                        return Err(rule(format!("Длина прыжка ограничена {limit} фт"), "JUMP_DISTANCE_EXCEEDED"));
                    }
                    distance
                } else {
                    parts.cost(0, path.len(), |p| cost.metric_cost(p))
                };
                movement_spent = (movement_spent - metric::credit(economy.as_ref().unwrap_or(&Value::Null))).max(0.0);
            }
            let total = if lengths.is_some() { metric::total(movement_spent + movement_cost) } else { movement_spent + movement_cost };
            if combat_active && total > limit {
                return Err(rule("Недостаточно скорости для этого перемещения", "SPEED_EXCEEDED"));
            }
            movement_spent = if combat_active && !reaction_movement { total } else { 0.0 };
            route = Route::Points(path);
        }
    } else {
        let legacy_from = from.or_else(|| {
            let from_field = command.get("from").filter(|value| js::truthy(Some(value)))?;
            let x = from_field.get("x");
            let y = from_field.get("y");
            (js::is_safe_integer_number(x) && js::is_safe_integer_number(y)).then(|| Point::new(js::number(x), js::number(y)))
        });
        match legacy_from {
            Some(start) => {
                route = Route::Points(vec![to]);
                distance = ((start.x - to.x).abs() + (start.y - to.y).abs()) * 5.0;
            }
            None => {
                let raw = js::number(command.get("distance"));
                distance = js::max_of([0.0, if raw.is_nan() || raw == 0.0 { 0.0 } else { raw }]);
            }
        }
        movement_cost = distance;
    }

    // Реакции и особые способы перемещения могут прийти с готовым
    // маршрутом. Проверяем его от фактического места до записи событий.
    if lengths.is_none() && state["world_assault"].is_object() {
        let start = from.ok_or_else(|| rule::<Interrupt>("Нет исходной позиции", "INVALID_DESTINATION"))?;
        let delta = metric::offset(&state, &actor_id).unwrap_or(Point::new(0., 0.));
        let points: Vec<_> = std::iter::once(Point::new(start.x + delta.x, start.y + delta.y))
            .chain(route.points().iter().copied()).collect();
        metric::check_assault(&state, &actor_id, &points)?;
    }
    super::spell::scout::walk(&state,&actor_id,route.points())?;
    super::spell::flight::path(&state, &actor_id, route.points())?;
    let entries = intermediate_entries(&state, &actor_id, from, route.points(), mode.as_deref())?;
    let crossing_cost = crate::geometry::movement::water_crossing_cost(&state, &actor_id, route.points(), &entries)?;
    let actual_path = lengths.as_ref().map(metric::Lengths::movement_points);
    let duel_path = actual_path.as_ref().map_or_else(|| route.points(), |points| &points[1..]);
    if combat_active && !reaction_movement && !super::spell::duel::permits_path(r, &state, &actor_id, duel_path)? {
        return Ok(());
    }
    let path_values: Vec<Value> = route.points().iter().copied().map(point_json).collect();
    let first = entries.first().copied().unwrap_or(path_values.len());
    let check_opportunities = combat_active && from.is_some() && !is_enemy;
    if check_opportunities {
        let after = if let Some(parts) = &lengths {
            let anchors = parts.anchors(0, first);
            resolve_opportunities(r, state.clone(), &actor_id, anchors.first(), &anchors[1..])?
        } else {
            resolve_opportunities(r, state.clone(), &actor_id, from_json.as_ref(), &path_values[..first])?
        };
        if !living(sk_core::game::find_actor(&after, &actor_id)) {
            return Ok(());
        }
        if let Some(cost) = crossing_cost {
            // Удар за выход из досягаемости совершается до шага. Если после
            // него перейти уже нельзя, сохраняем исход удара без ActorMoved.
            let movement = crate::geometry::movement::movement_for_actor(&after, &actor_id);
            if crate::geometry::movement::water_walk_until(&after, &actor_id).is_none() || js::number(movement.get("movement_remaining")) < cost {
                return Ok(());
            }
        }
    }
    let aggressive_bonus = if command.get("monster_ability").and_then(Value::as_str) == Some("aggressive") && r.context.truthy("isNpcScheduler") && monster_trait_for(actor, "aggressive").is_some_and(|value| js::truthy(Some(value))) {
        effective_speed_feet(&state, actor.unwrap_or(&Value::Null), &actor_id)
    } else {
        0
    };
    let own_speed = effective_speed_feet(&state, actor.unwrap_or(&Value::Null), &actor_id);
    let default_speed = effective_speed_feet(&state, sk_core::game::find_actor(&state, &actor_id).unwrap_or(&Value::Null), &actor_id);
    let speed = own_speed + movement_bonus_feet(&state, &actor_id, default_speed) + aggressive_bonus;
    let mut payload = Map::new();
    let moved_from = from_json.clone().or_else(|| coalesce(&[command.get("from")]).cloned()).unwrap_or(Value::Null);
    payload.insert("from".into(), moved_from);
    payload.insert("to".into(), to_json.clone());
    payload.insert("path".into(), route.json());
    payload.insert("distance".into(), js::num(distance));
    payload.insert("movement_cost".into(), js::num(movement_cost));
    payload.insert("movement_spent".into(), js::num(movement_spent));
    payload.insert("movement_remaining".into(), js::num(js::max_of([0.0, speed as f64 - movement_spent])));
    payload.insert("spend_movement".into(), Value::Bool(!reaction_movement));
    payload.insert("reaction_movement".into(), Value::Bool(reaction_movement));
    if mode.as_deref() == Some("long_jump") {
        payload.insert("movement_mode".into(), Value::String("long_jump".into()));
        payload.insert("jump".into(), json!({ "running_start": running, "distance_feet": js::num(distance) }));
    } else if mode.as_deref() == Some("swing") {
        payload.insert("movement_mode".into(), Value::String("swing".into()));
        payload.insert("swing".into(), json!({ "prop_id": js::string(command.get("swing_prop_id")), "distance_feet": js::num(distance), "policy_id": SCENE_SWING_POLICY_ID }));
    }
    payload.insert("monster_ability".into(), if aggressive_bonus > 0 { Value::String("aggressive".into()) } else { Value::Null });
    payload.insert("phase".into(), Value::String(if combat_active { "combat" } else { "exploration" }.into()));
    if walk_end.is_some() {
        payload.insert("walk_version".into(), json!(1));
    }
    let moved = r.events.len();
    r.events.push(event_from(&command, "ActorMoved", Some(Value::Object(payload)), Some(&json!([actor_id]))));
    // У прыжка и раскачки промежуточные точки проверяют лишь препятствия.
    let entry_from = if path_values.len() > 1 && !matches!(mode.as_deref(), Some("long_jump" | "swing")) {
        path_values.get(path_values.len() - 2)
    } else {
        from_json.as_ref()
    };
    let mut stopped = false;
    if !entries.is_empty() {
        let path = route.points();
        let spent_before = if combat_active && !reaction_movement { movement_spent - movement_cost } else { 0.0 };
        movement_cost = crate::geometry::terrain::movement_cost_of_path(&state, &actor_id, &path[..first], None);
        if let Some(parts) = &lengths {
            let cost = crate::geometry::terrain::movement_step_cost_for(&state, &actor_id, None);
            movement_cost = parts.cost(0, first, |p| cost.metric_cost(p));
        }
        let mut reached = first;
        let mut budget = speed as f64;
        for (index, &entry) in entries.iter().enumerate() {
            // Проекция на границе нужна для спасбросков и аур. В журнал
            // уходит один ActorMoved с фактически пройденным путём.
            let boundary = &path_values[entry - 1];
            r.events[moved]["payload"]["to"] = boundary.clone();
            if let Some(parts) = &lengths {
                r.events[moved]["payload"]["combat_point_version"] = json!(2);
                r.events[moved]["payload"]["combat_point"] = parts.position(entry);
            }
            let at_step = r.project_events()?;
            let start = if entry == 1 { from_json.as_ref() } else { path_values.get(entry - 2) };
            let prior = r.events.len();
            let consequences = r.area_entry_consequences(&at_step, &actor_id, start, Some(boundary), None)?;
            r.events.extend(crate::damage::without_immune_conditions(&at_step, &command, &consequences));
            r.nested_consequences_since(at_step, prior)?;
            let after = r.project_events()?;
            let mover = sk_core::game::find_actor(&after, &actor_id);
            let current_speed = effective_speed_feet(&after, mover.unwrap_or(&Value::Null), &actor_id);
            if !living(mover) || current_speed == 0 {
                budget = 0.0;
                break;
            }
            // Падение меняет цену последующих шагов, потеря концентрации
            // может снять трудную местность. Уже оплаченный путь не меняем.
            let bonus = if reaction_movement { 0 } else { movement_bonus_feet(&after, &actor_id, current_speed) + aggressive_bonus };
            budget = (current_speed + bonus) as f64;
            let end = entries.get(index + 1).copied().unwrap_or(path.len());
            let cost = crate::geometry::terrain::movement_step_cost_for(&after, &actor_id, None);
            let mut next = entry;
            let mut total = movement_cost;
            for step in &path[entry..end] {
                let price = lengths.as_ref().map_or_else(|| cost.step_cost(*step), |parts| parts.cost(next + 1, next + 1, |p| cost.metric_cost(p)));
                if combat_active && metric::total(spent_before + total + price) > budget {
                    break;
                }
                next += 1;
                total += price;
            }
            // Если после падения скорости не хватит выйти из занятой
            // клетки, останавливаемся до входа в неё.
            while next < end && next > entry && cost.through_creature_at(path[next - 1]) {
                next -= 1;
                total -= lengths.as_ref().map_or_else(|| cost.step_cost(path[next]), |parts| parts.cost(next + 1, next + 1, |p| cost.metric_cost(p)));
            }
            if next == entry {
                break;
            }
            if check_opportunities {
                let reacted = if let Some(parts) = &lengths {
                    let anchors = parts.anchors(entry, next);
                    resolve_opportunities(r, after, &actor_id, anchors.first(), &anchors[1..])?
                } else {
                    resolve_opportunities(r, after, &actor_id, Some(boundary), &path_values[entry..next])?
                };
                if !living(sk_core::game::find_actor(&reacted, &actor_id)) {
                    budget = 0.0;
                    break;
                }
            }
            reached = next;
            movement_cost = total;
            if next < end {
                break;
            }
        }
        stopped = reached < path.len();
        if let Route::Points(path) = &mut route {
            path.truncate(reached);
        }
        distance = reached as f64 * 5.0;
        if let Some(parts) = &lengths {
            distance = parts.distance(reached);
        }
        movement_spent = if combat_active && !reaction_movement { metric::total(spent_before + movement_cost) } else { 0.0 };
        let payload = &mut r.events[moved]["payload"];
        payload["to"] = path_values[reached - 1].clone();
        payload["path"] = route.json();
        payload["distance"] = js::num(distance);
        payload["movement_cost"] = js::num(movement_cost);
        payload["movement_spent"] = js::num(movement_spent);
        payload["movement_remaining"] = js::num((budget - movement_spent).max(0.0));
    }
    if let Some(parts) = &lengths {
        let payload = &mut r.events[moved]["payload"];
        payload["combat_point_version"] = json!(2);
        payload["combat_point"] = if stopped { parts.position(route.points().len()) } else { metric_target.expect("цель метрического пути").clone() };
        payload["combat_path"] = parts.path(route.points().len(), &payload["combat_point"]);
        if sk_core::game::uses_2014(&state) && !leap && !sk_core::game::has_condition(&state, &actor_id, "prone")
            && super::spell::flight::height(&state, &actor_id) == 0 {
            payload["run_up"] = metric::run_up(economy.as_ref().unwrap_or(&Value::Null)["run_up"].clone(), &payload["combat_path"]);
        }
    }
    if let Some(end) = walk_end.filter(|_| !stopped) {
        r.events[moved]["payload"]["walk"] = point_json(end);
    }
    let to = route.points().last().copied().unwrap_or(to);
    if leap && crate::geometry::terrain::movement_step_cost_for(&state, &actor_id, None).difficult_at(to) {
        let modifier = ability_modifier(actor.and_then(|a| a["abilities"].get("dex"))) + skill_proficiency_bonus(actor, "acrobatics", Some(&state));
        let options = json!({"modifier":modifier,"difficulty":10,"purpose":"jump:landing","actorId":actor_id,"visibility":r.visibility()});
        let mut check = roll_ability_check_with_conditions(&state, &mut r.dice, &actor_id, Some(&json!("dex")), &options, D20Method::RollCheck)?;
        r.rolls.push(check.clone());
        let prone = check["success"] != true;
        check["ability"] = json!("dex");
        check["skill"] = json!("acrobatics");
        r.events.push(event_from(&r.command_with_rules(&[rule_ids::ABILITY_CHECK]), "AbilityCheckResolved", Some(check), Some(&json!([actor_id]))));
        if prone {
            r.events.push(event_from(&r.command_with_rules(&[rule_ids::CONDITIONS]), "ConditionAdded", Some(json!({"condition":"prone","source_actor":actor_id})), Some(&json!([actor_id]))));
        }
    }
    // Разведка местом, где герой оказался: без неё туман снимался только
    // переходом сцены и открытой дверью, и отряд запирался в стартовом пятне.
    if !is_enemy {
        // Готовая карта читается без изменения сцены. Только старым
        // сохранениям с одними клетками нужна сборка карты и новый проектор.
        let scouted_map = match scene_tactical_map(&r.state) {
            Some(map) => Some(map),
            None => {
                let map = crate::scene_map_sync::ensure_scene_tactical_map(&mut r.state).map_err(|error| Interrupt::Fault(Fault::new(error.name, error.message).with_code(error.code)))?;
                if map.is_some() {
                    r.projector = crate::replay::CommandProjector::new(&r.state);
                }
                map
            }
        };
        if let Some(map) = scouted_map {
            let mut scouted = Vec::new();
            if walk_end.is_some() && route.points().len() > 1 {
                // На повороте открывается и то, что не видно с конца пути.
                for origin in &route.points()[..route.points().len() - 1] {
                    scouted.extend(crate::spells::field::scouted_cells(&r.state, &actor_id, *origin, map.clone()));
                }
            }
            scouted.extend(crate::spells::field::scouted_cells(&r.state, &actor_id, to, map));
            if walk_end.is_some() {
                let mut seen = std::collections::HashSet::new();
                scouted.retain(|p| seen.insert(crate::tactical_geometry::key_of(Point::from_value(Some(p)))));
            }
            if !scouted.is_empty() {
                r.events.push(event_from(&command, "AreaRevealed", Some(json!({ "cells": scouted })), Some(&json!([]))));
            }
        }
    }
    let entered = if !is_enemy && sk_npc_world::npc_positioning::has_unplaced_anchored_npc(&r.state) {
        let placement_state = r.project_events()?;
        let drafts = Value::Array(sk_npc_world::npc_positioning::plan_scene_npc_placement_events(&placement_state));
        let placement_events = npc_world_events_from(&command, &drafts);
        if placement_events.is_empty() {
            placement_state
        } else {
            r.events.extend(placement_events);
            r.project_events()?
        }
    } else {
        r.project_events()?
    };
    let tail = (!entries.is_empty()).then(|| (entered.clone(), r.events.len()));
    let mut walked = entered;
    if !stopped {
        let prior = r.events.len();
        let consequences = r.area_entry_consequences(&walked, &actor_id, entry_from, Some(&to_json), None)?;
        r.events.extend(consequences);
        if r.events.len() != prior {
            walked = r.project_events()?;
        }
    }
    if combat_active && (crate::burning_surface::is_burning(&walked, &actor_id) || !crate::burning_surface::burning_cells(&walked).is_empty()) {
        let burning = crate::burning_surface::entry_events(&walked, &command, &actor_id, route.points(), Some(to), "area-enter");
        if !burning.is_empty() {
            r.events.extend(burning);
            walked = r.project_events()?;
        }
    }
    let mover_conditions = condition_ids_for(&state, &actor_id);
    let walked_event_count = r.events.len();
    let booming = sk_core::game::conditions(&walked, &actor_id).iter().find(|condition| condition_name(condition).starts_with("booming-blade-move:")).cloned();
    let mut alive = living(sk_core::game::find_actor(&walked, &actor_id));
    // Вынужденная реакция на шёпот провоцирует атаку, но движение
    // недобровольное и не высвобождает урон «Громового клинка».
    if let Some(booming) = booming.filter(|_| distance > 0.0 && alive && !compelled_retreat) {
        let id = js::string(booming.get("id"));
        // `String(id).slice('booming-blade-move:'.length)` по единицам UTF-16.
        let units: Vec<u16> = id.encode_utf16().collect();
        let expression = String::from_utf16_lossy(&units[units.len().min("booming-blade-move:".len())..]);
        let source = match coalesce(&[booming.get("source_actor")]) {
            Some(source) => js::string(Some(source)),
            None => actor_id.clone(),
        };
        let visibility = r.visibility();
        let damage_roll = r.roll_dice(Value::String(expression), "spell:booming-blade:movement", Value::String(source), visibility)?;
        r.rolls.push(damage_roll.clone());
        r.events.push(event_from(&command, "DieRolled", Some(damage_roll.clone()), Some(&json!([]))));
        let payload = r.resolve_damage_payload(&walked, &actor_id, damage_roll.get("total").cloned().unwrap_or(Value::Null), &Value::String("thunder".into()), None, None)?;
        let mut damage = spread_value(Some(&payload));
        damage.insert("spell_id".into(), Value::String("booming-blade".into()));
        damage.insert("movement_triggered".into(), Value::Bool(true));
        r.events.push(event_from(&r.command_with_rules(&[rule_ids::DAMAGE]), "DamageApplied", Some(Value::Object(damage)), Some(&json!([actor_id]))));
        let removed = match booming.get("id") {
            Some(id) => json!({ "condition": id }),
            None => json!({}),
        };
        r.events.push(event_from(&r.command_with_rules(&[rule_ids::CONDITIONS]), "ConditionRemoved", Some(removed), Some(&json!([actor_id]))));
        if payload.get("hp_after").and_then(Value::as_f64) == Some(0.0) {
            r.events.extend(zero_hit_point_damage_consequences(&walked, &command, &actor_id, &payload, false));
            alive = living(sk_core::game::find_actor(&r.project_events()?, &actor_id));
        }
    }
    if combat_active && alive && is_enemy && from.is_some() && !["disengaged", "zephyr-strike"].iter().any(|condition| mover_conditions.contains(*condition)) {
        let anchors = lengths.as_ref().map(|parts| parts.anchors(0, route.points().len()));
        let path = anchors.as_ref().map_or_else(|| &path_values[..route.points().len()], |steps| &steps[1..]);
        let start = anchors.as_ref().and_then(|path| path.first()).or(from_json.as_ref()).unwrap_or(&Value::Null);
        if let Some((reactor, entry)) = opportunity_reactor(&state, actor, start, path)? {
            let trigger = if entry.is_some() { "enemy-entered-reach" } else { "enemy-left-reach" };
            let description = if entry.is_some() { "Ударить древковым оружием противника, входящего в вашу досягаемость." } else { "Атаковать оружием противника, покидающего вашу досягаемость." };
            let payload = json!({
                "id": format!("reaction:{}:opportunity", js::string(command.get("command_id"))),
                "trigger": trigger,
                "actor_id": reactor,
                "source_actor_id": command.get("actor_id").cloned().unwrap_or(Value::Null),
                "target_id": command.get("actor_id").cloned().unwrap_or(Value::Null),
                "source_previous_position": entry.as_ref().unwrap_or(start),
                "action_ids": ["opportunity-attack"],
                "action_options": [{ "id": "opportunity-attack", "name": "Атака по возможности", "description": description, "resource": null, "cost": 1 }],
                "damage": null,
            });
            r.events.push(event_from(&r.command_with_rules(&[rule_ids::REACTION]), "ReactionWindowOpened", Some(payload), Some(&json!([reactor]))));
        }
    }
    // Заготовленная атака на подход — только если этим шагом не открылось
    // окно атаки по возможности: слот окна реакции один.
    if combat_active && alive && from.is_some() && !r.events.iter().any(|event| event.get("event_type").and_then(Value::as_str) == Some("ReactionWindowOpened")) {
        let destination = lengths.as_ref().and_then(|parts| parts.anchors(0, route.points().len()).pop())
            .or_else(|| route.points().last().copied().map(point_json)).or_else(|| command.get("to").cloned());
        if let Some((ready_id, readied)) = readied_reactor(&state, &actor_id, from_json.as_ref().unwrap_or(&Value::Null), destination.as_ref()) {
            let option = readied_option_for(Some(&readied), None);
            let payload = json!({
                "id": format!("reaction:{}:readied", js::string(command.get("command_id"))),
                "trigger": "readied",
                "readied_trigger": "enemy-approaches",
                "actor_id": ready_id,
                "source_actor_id": command.get("actor_id").cloned().unwrap_or(Value::Null),
                "target_id": command.get("actor_id").cloned().unwrap_or(Value::Null),
                "action_ids": [option.get("id").cloned().unwrap_or(Value::Null)],
                "action_options": [readied_option_for(Some(&readied), Some("Враг подошёл вплотную"))],
                "damage": null,
            });
            r.events.push(event_from(&r.command_with_rules(&[rule_ids::REACTION]), "ReactionWindowOpened", Some(payload), Some(&json!([ready_id]))));
        }
    }
    if !combat_active && movement_cost > 0.0 && !reaction_movement {
        let seconds = crate::geometry::movement::exploration_movement_duration_seconds(&state, &actor_id, movement_cost)?;
        let source = r.command_with_rules(&[rule_ids::TURNS]);
        // Урон от движения мог дописать события после проекции входа.
        let before_time = if r.events.len() == walked_event_count { walked } else { r.project_events()? };
        r.append_world_time_from(&before_time, &source, Some(&js::num(seconds)), Some(&Value::String("second".into())), TimeAdvanceOptions { policy_id: Some("local-movement-speed/v1".into()), ..TimeAdvanceOptions::default() })?;
    }
    if let Some((before, first)) = tail {
        // Входы и вложенные атаки уже разобраны. Остаются только события
        // конечной клетки и одноразовые эффекты самого перемещения.
        r.nested_consequences_since(before, first)?;
        r.nested_consequences_resolved = true;
    }
    Ok(())
}

/// `String(condition?.id ?? condition)`.
fn condition_name(condition: &Value) -> String {
    match condition.get("id").filter(|value| !value.is_null()) {
        Some(id) => js::string(Some(id)),
        None => js::string(Some(condition)),
    }
}

/// Реакция героя или призыва на выход врага либо его вход в зону древкового оружия.
fn opportunity_reactor(state: &Value, mover: Option<&Value>, from: &Value, path: &[Value]) -> Result<Option<(String, Option<Value>)>, Interrupt> {
    let mover_id = mover.map(sk_core::game::actor_id).unwrap_or_default();
    let invisible = condition_ids_for(state, &mover_id).contains("invisible");
    let order = initiative_order(state);
    let mut candidates: Vec<&Value> = state.get("players").and_then(Value::as_array).map(|players| players.iter().collect()).unwrap_or_default();
    if let Some(Value::Array(actors)) = state.get("actors") {
        candidates.extend(actors.iter().filter(|candidate| sk_combat_content::combat_spells::is_party_summon(Some(candidate))));
    }
    let blocking = opportunity_blocking_conditions();
    let mut eligible: Vec<(String, Option<Value>)> = Vec::new();
    for candidate in candidates {
        let id = sk_core::game::actor_id(candidate);
        if !sk_core::game::is_living_actor(candidate) || !crate::reactions::reaction_available(state, &id) {
            continue;
        }
        if invisible && !crate::spells::senses::sees_invisible_mover(state, &id, &mover_id) {
            continue;
        }
        let conditions = condition_ids_for(state, &id);
        if blocking.iter().any(|condition| conditions.contains(*condition)) {
            continue;
        }
        let Some(position) = sk_core::game::actor_position(state, &id) else { continue };
        let Some(opportunity) = crate::combat::weapons::opportunity_attack_profile(state, Some(candidate))? else { continue };
        let reach = js::safe_int(opportunity.profile.get("range_feet"), 5).max(5) as f64;
        let at = Point::new(position.x as f64, position.y as f64);
        let distance = |step: &Value| crate::geometry::footprint::reach_to_step(state, &id, at, &mover_id, step);
        let before = distance(from);
        if before > reach {
            if sk_core::game::has_feat_2014(state, Some(candidate), crate::combat::polearm::FEAT)
                && crate::combat::polearm::held(candidate, true).is_some_and(|item| item["id"] == opportunity.item_id)
                && state["mechanics"]["shapes"][&id]["form"]["wild_shape"] != true {
                if let Some(entry) = crate::geometry::footprint::reach_entry(state, &id, at, &mover_id, from, path, reach) {
                    if crate::spells::field::sees_departure(state, &id, &mover_id, Point::from_value(Some(&entry))) {
                        eligible.push((id, Some(entry)));
                    }
                }
            }
            continue;
        }
        let Some(exit) = path.iter().position(|step| distance(step) > reach) else { continue };
        let last = if exit == 0 { Point::from_value(Some(from)) } else { Point::from_value(path.get(exit - 1)) };
        if crate::spells::field::sees_departure(state, &id, &mover_id, last) {
            eligible.push((id, None));
        }
    }
    eligible.sort_by(|left, right| order_compare(&order, &left.0, &right.0));
    Ok(eligible.into_iter().next())
}

/// Заготовивший атаку на подход врага (19068–19096).
fn readied_reactor(state: &Value, mover_id: &str, from: &Value, destination: Option<&Value>) -> Option<(String, Value)> {
    let order = initiative_order(state);
    let mover_enemy = sk_core::game::is_enemy_actor(state, mover_id);
    let blocking = opportunity_blocking_conditions();
    let readied = match sk_core::game::combat(state).get("readied") {
        Some(Value::Object(map)) => js::entries(map).into_iter().map(|(key, value)| (key.clone(), value.clone())).collect::<Vec<_>>(),
        _ => Vec::new(),
    };
    let mut eligible: Vec<(String, Value)> = Vec::new();
    for (ready_id, entry) in readied {
        let trigger = match entry.get("trigger") {
            Some(value) => js::string(Some(value)),
            None => "undefined".into(),
        };
        if trigger != "enemy-approaches"
            || ready_id == mover_id
            || sk_core::game::is_enemy_actor(state, &ready_id) == mover_enemy
            || !living(sk_core::game::find_actor(state, &ready_id))
            || !crate::reactions::reaction_available(state, &ready_id)
        {
            continue;
        }
        let conditions = condition_ids_for(state, &ready_id);
        if blocking.iter().any(|condition| conditions.contains(*condition)) {
            continue;
        }
        let Some(position) = sk_core::game::actor_position(state, &ready_id) else { continue };
        let Some(destination) = destination.filter(|value| js::truthy(Some(value))) else { continue };
        let at = Point::new(position.x as f64, position.y as f64);
        let distance = |step: &Value| crate::geometry::footprint::reach_to_step(state, &ready_id, at, mover_id, step);
        // Именно «подошёл»: был дальше досягаемости, стал в её пределах.
        if distance(from) > 5.0 && distance(destination) <= 5.0
            && (!sk_core::game::uses_2014(state) || crate::reactions::readied_source_visible(state, &ready_id, mover_id, Some(Point::from_value(Some(destination)))))
        {
            eligible.push((ready_id, entry));
        }
    }
    eligible.sort_by(|left, right| order_compare(&order, &left.0, &right.0));
    eligible.into_iter().next()
}
