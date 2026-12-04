//! Враг обходит горящую траву (правило дома от 2026-12-04,
//! `sk_rules::burning_surface`): планировщик ведёт маршрут в обход огня, а
//! разбор `MoveActor` для существа сервера выбирает путь без горящих клеток,
//! если обход укладывается в движение. Обхода нет — враг идёт через огонь и
//! загорается.

use serde_json::{json, Value};
use sk_dice::{DiceService, FixedRng};
use sk_rules::burning_surface::CONDITION_ID;
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;
use sk_turns::npc_turn_scheduler::plan_npc_turn;

fn economy() -> Value {
    json!({ "action": true, "bonus_action": true, "reaction": true, "movement": true, "movement_spent": 0 })
}

/// Поле 15×7: враг `foe` (1,3), герой `hero` (8,3); горят клетки `fire`.
fn field(fire: &[(i64, i64)]) -> Value {
    let cells: Vec<Value> = (0..7).flat_map(|y| (0..15).map(move |x| json!({ "x": x, "y": y, "type": "floor", "revealed": true }))).collect();
    let mut state = json!({
        "sessionCode": "BURNING-NPC", "ruleset_id": "dnd_5e_2014", "partyMemberIds": ["hero"], "activePlayerId": "hero",
        "players": [{ "id": "hero", "name": "Герой", "characterClass": "fighter", "level": 3, "hp": 30, "maxHp": 30, "armor": 14, "speed": 30, "proficiency": 2,
            "abilities": { "str": 16, "dex": 12, "con": 14, "int": 10, "wis": 10, "cha": 10 }, "inventory": [], "x": 8, "y": 3 }],
        "enemies": [{ "id": "foe", "name": "Налётчик", "hp": 40, "maxHp": 40, "alive": true, "armor": 10, "speed": 30,
            "abilities": { "str": 12, "dex": 10, "con": 10 }, "attackBonus": 2, "damageDice": 6, "damageBonus": 0, "x": 1, "y": 3 }],
        "actors": [],
        "scene": { "turn": 1, "location_id": "npc-meadow", "cells": cells },
        "mechanics": {
            "conditions": {}, "active_effects": [], "concentration": {}, "resources": {},
            "world_time": { "amount": 600, "unit": "minute", "elapsed_minutes": 600 },
            "combat": {
                "active": true, "round": 1, "active_index": 0,
                "initiative": [{ "actor_id": "foe", "total": 20 }, { "actor_id": "hero", "total": 1 }],
                "action_economy": { "hero": economy(), "foe": economy() },
            },
        },
    });
    let map = sk_rules::scene_map_sync::ensure_scene_tactical_map(&mut state).expect("карта").expect("карта по клеткам");
    let list: Vec<Value> = fire.iter().map(|(x, y)| json!({ "x": x, "y": y })).collect();
    state["mechanics"]["terrain_marks"] = json!([{
        "id": "terrain-mark:npc-fire", "version": 1, "kind": "scorch", "damage_type": "fire", "spell_id": "fireball",
        "source_event_id": "npc-fire", "location_id": map.location_id, "cells": list, "burning_cells": list,
        "round": 1, "minute": 600, "burn_until_round": 99, "burn_until_minute": 10_000,
    }]);
    state
}

/// Ход врага по плану до его `MoveActor` включительно (рывок и прочее —
/// по порядку), разбор как у планировщика (`isNpcScheduler`); итог — путь
/// перемещения, его события и состояние после.
fn enemy_move(state: &Value) -> (Vec<(i64, i64)>, Vec<Value>, Value) {
    let plan = plan_npc_turn(state, "foe").expect("план");
    assert!(plan.iter().any(|command| command["command_type"] == "MoveActor"), "враг должен идти: {plan:#?}");
    let context = Context::from_json(&json!({ "isAdmin": true, "isNpcScheduler": true, "serverAuthoritativeCombat": true }));
    let mut current = state.clone();
    for (index, command) in plan.iter().enumerate() {
        let mut command = command.clone();
        command["command_id"] = json!(format!("npc-{index}"));
        let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(3), "npc"));
        let mut uuid = sequence_uuids("npc");
        let (Outcome::Committed(resolved) | Outcome::Pending { resolved, .. }) = api::resolve_command(&command, &current, &mut dice, &context, &mut uuid).expect("команда плана");
        let after = replay_events(&current, &resolved.events).expect("replay");
        if command["command_type"] == "MoveActor" {
            let moved = resolved.events.iter().find(|event| event["event_type"] == "ActorMoved").expect("перемещение").clone();
            let path = moved["payload"]["path"].as_array().unwrap().iter().map(|point| (point["x"].as_i64().unwrap(), point["y"].as_i64().unwrap())).collect();
            return (path, resolved.events, after);
        }
        current = after;
    }
    unreachable!()
}

fn burning(state: &Value, id: &str) -> bool {
    sk_core::game::conditions(state, id).iter().any(|condition| condition["id"] == CONDITION_ID)
}

#[test]
fn an_enemy_walks_around_burning_grass_when_there_is_a_way() {
    // Без огня враг идёт прямо по ряду 3.
    let (straight, _, _) = enemy_move(&field(&[]));
    assert!(straight.contains(&(5, 3)), "{straight:?}");
    // Стена огня в столбце 5 с проходами сверху и снизу.
    let wall: Vec<(i64, i64)> = (1..6).map(|y| (5, y)).collect();
    let (path, events, after) = enemy_move(&field(&wall));
    assert!(path.iter().all(|cell| !wall.contains(cell)), "обход огня: {path:?}");
    assert!(!events.iter().any(|event| event["event_type"] == "ConditionAdded"), "{events:#?}");
    assert!(!burning(&after, "foe"));
    let spent = after["mechanics"]["combat"]["action_economy"]["foe"]["movement_spent"].as_f64().unwrap();
    // Обход длиннее прямого пути, поэтому враг берёт рывок, но в движение укладывается.
    assert_eq!(spent, path.len() as f64 * 5.0);
    assert!(spent <= 60.0, "обход в пределах скорости с рывком: {spent}");
}

#[test]
fn without_a_way_around_the_enemy_crosses_the_fire_and_burns() {
    let wall: Vec<(i64, i64)> = (0..7).map(|y| (5, y)).collect();
    let (path, _, after) = enemy_move(&field(&wall));
    assert!(path.iter().any(|cell| wall.contains(cell)), "{path:?}");
    assert!(burning(&after, "foe"), "через огонь — значит, горит");
}
