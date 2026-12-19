use super::*;

fn watch(round: i64, x: i64) -> Value {
    let mut state = fixture();
    state["ruleset_id"] = json!("dnd_5e_2014");
    state["ruleset_version"] = json!("2014.1.0");
    state["enabled_rule_packs"] = json!(["dnd_5e_2014"]);
    state["mechanics"]["combat"]["active_index"] = json!(1);
    state["mechanics"]["combat"]["round"] = json!(round);
    state["mechanics"]["combat"]["alarm"] = json!({
        "rule_id":"skazanie:wharf-alarm-v1","prop_id":"alarm-rope","status":"armed",
        "watchman_id":"wolf","anchor":{"x":x,"y":1},"x":x as f64 * 1.524,"z":1.524
    });
    state
}

fn schedule(state: Value) -> SchedulerResult {
    let journal = store();
    initialize(&journal, "WHARF", state);
    let result = block_on(run_npc_turn_scheduler(run("WHARF", &journal, &bounded(), None))).unwrap();
    assert_eq!(result.state["activePlayerId"], "hero", "{:?}", result.turns);
    result
}

#[test]
fn alarm_first_round_advances_within_speed_without_ringing() {
    let result = schedule(watch(1, 8));
    assert_eq!(result.state["mechanics"]["combat"]["alarm"]["status"], "armed");
    let movement = result.events.iter().find(|e| e["event_type"] == "ActorMoved").unwrap();
    assert_eq!(result.state["mechanics"]["positions"]["wolf"]["x"], 5);
    assert!(movement["payload"]["movement_cost"].as_f64().unwrap() <= 10.);
    let guard = schedule(watch(1, 4));
    assert_eq!(guard.state["mechanics"]["combat"]["alarm"]["status"], "armed");
    assert_eq!(guard.state["mechanics"]["positions"]["wolf"]["x"], 3);
}

#[test]
fn alarm_player_cuts_between_enemy_turns_and_watchman_resumes_combat() {
    let journal = store();
    let engine = bounded();
    initialize(&journal, "WHARF", watch(1, 2));
    let first = block_on(run_npc_turn_scheduler(run("WHARF", &journal, &engine, None))).unwrap();
    assert_eq!(first.state["activePlayerId"], "hero");
    let commands = [
        json!({"command_type":"MoveActor", "actor_id":"hero","to":{"x":1,"y":1}}),
        json!({"command_type":"OperateSceneObject","actor_id":"hero","prop_id":"alarm-rope","intent":"use"}),
        json!({"command_type":"EndTurn","actor_id":"hero"}),
    ];
    let context = json!({"allowedActorIds":["hero"],"serverAuthoritativeCombat":true,"metricCombat":true});
    sk_turns::npc_turn_scheduler::execute_plan(&journal, &engine, "WHARF", "cut", &commands, &context, 1).unwrap();
    let second = block_on(run_npc_turn_scheduler(run("WHARF", &journal, &engine, None))).unwrap();
    assert_eq!(second.state["mechanics"]["combat"]["alarm"]["status"], "cut");
    assert_eq!(second.state["enemies"].as_array().unwrap().len(), 1);
    assert!(second.events.iter().any(|e| e["event_type"] == "AttackResolved"));
    assert_eq!(second.state["activePlayerId"], "hero");
}

#[test]
fn alarm_second_round_rechecks_after_approach_and_rings_once() {
    let state = watch(2, 6);
    let approach = plan_npc_turn(&state, "wolf").unwrap();
    assert_eq!(event_types_of_commands(&approach), ["MoveActor"]);
    let result = schedule(state);
    assert_eq!(result.state["mechanics"]["combat"]["alarm"]["status"], "rung", "{:?}", result.turns);
    assert_eq!(result.turns[0]["tactic"], "спешит к сигнальной верёвке");
    assert_eq!(result.turns[1]["tactic"], "поднимает тревогу");
    assert_eq!(result.turns.iter().filter(|t| t["tactic"] == "поднимает тревогу").count(), 1);
    assert_eq!(result.events.iter().filter(|e| e["event_type"] == "WharfAlarmResolved").count(), 1);
    assert_eq!(result.state["enemies"].as_array().unwrap().len(), 3);
}

#[test]
fn alarm_obstruction_and_inactive_rope_restore_the_ordinary_plan() {
    let mut blocked = watch(2, 6);
    for cell in [4, 13, 22] {
        blocked["scene"]["cells"][cell]["type"] = json!("wall");
    }
    let mut cut = watch(2, 4);
    cut["mechanics"]["combat"]["alarm"]["status"] = json!("cut");
    let mut rung = watch(2, 4);
    rung["mechanics"]["combat"]["alarm"]["status"] = json!("rung");
    let mut other = watch(2, 4);
    other["mechanics"]["combat"]["alarm"]["watchman_id"] = json!("another");
    let mut spent = watch(2, 4);
    spent["mechanics"]["combat"]["action_economy"]["wolf"]["action"] = json!(false);
    let mut wrong_turn = watch(2, 4);
    wrong_turn["mechanics"]["combat"]["active_index"] = json!(0);
    let mut no_room = watch(2, 4);
    no_room["scene"]["cells"] = json!(cells(5, 2).into_iter().filter(|cell| cell["y"] == 1).collect::<Vec<_>>());
    for mut state in [blocked, cut, rung, other, spent, wrong_turn, no_room] {
        let plan = plan_npc_turn(&state, "wolf").unwrap();
        state["mechanics"]["combat"].as_object_mut().unwrap().remove("alarm");
        assert_eq!(plan, plan_npc_turn(&state, "wolf").unwrap());
    }
}

#[test]
fn alarm_threat_requires_disengaging_before_the_approach() {
    let mut state = watch(2, 6);
    state["players"][0]["x"] = json!(2);
    state["mechanics"]["positions"]["hero"]["x"] = json!(2);
    let plan = plan_npc_turn(&state, "wolf").unwrap();
    assert_eq!(plan[0]["action_id"], "disengage", "{plan:?}");
    let result = schedule(state);
    assert_eq!(result.state["mechanics"]["combat"]["alarm"]["status"], "armed");
    assert_eq!(result.state["mechanics"]["positions"]["wolf"]["x"], 5);
}

#[test]
fn alarm_metric_offset_and_occupied_destination_need_a_real_approach() {
    let mut state = watch(2, 4);
    state["mechanics"]["positions"]["wolf"]["combat_point"] = json!({"x":2.7 * 1.524,"z":1.524});
    let plan = plan_npc_turn(&state, "wolf").unwrap();
    assert_eq!(event_types_of_commands(&plan), ["MoveActor"]);
    assert_eq!(schedule(state).state["mechanics"]["combat"]["alarm"]["status"], "rung");

    let mut occupied = watch(2, 6);
    let mut ally = occupied["enemies"][0].clone();
    ally["id"] = json!("ally");
    ally["x"] = json!(5);
    occupied["enemies"].as_array_mut().unwrap().push(ally);
    occupied["mechanics"]["positions"]["ally"] = json!({"x":5,"y":1});
    let result = schedule(occupied);
    assert_ne!(result.state["mechanics"]["positions"]["wolf"], result.state["mechanics"]["positions"]["ally"]);
    assert_eq!(result.state["mechanics"]["combat"]["alarm"]["status"], "armed");
}

#[test]
fn alarm_detours_around_an_ally_in_the_middle_of_a_long_route() {
    // Медленный дозорный видит союзника далеко впереди. Быстрый уже
    // в первый ход может зайти за него, если движок подтвердит весь обход.
    for speed in [10, 30] {
        follow_detour(speed);
    }
}

fn follow_detour(speed: i64) {
    let mut state = watch(1, 13);
    state["enemies"][0]["speed"] = json!(speed);
    state["scene"]["cells"] = json!(cells(15, 3));
    let mut ally = state["enemies"][0].clone();
    ally["id"] = json!("ally");
    ally["x"] = json!(6);
    state["enemies"].as_array_mut().unwrap().push(ally);
    state["mechanics"]["positions"]["ally"] = json!({"x":6,"y":1});
    for _ in 0..7 {
        let result = schedule(state);
        state = (*result.state).clone();
        if state["mechanics"]["combat"]["alarm"]["status"] == "rung" {
            return;
        }
        assert!(result.events.iter().any(|e| e["event_type"] == "ActorMoved"), "{:?}", result.turns);
        let end = json!({"command_type":"EndTurn","actor_id":"hero"});
        state = bounded().resolve_plan(&[end], &state, &json!({"isAdmin":true})).unwrap()["state"].take();
    }
    panic!("Дозорный так и не обошёл союзника");
}
