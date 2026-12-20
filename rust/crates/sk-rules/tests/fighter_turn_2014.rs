//! Экономика воина и положение лёжа 2014 через публичный Rules Engine.

use serde_json::{json, Value};
use sk_core::game;
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::geometry::movement::movement_for_actor;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::replay_events;
use sk_rules::resolve::{api, Resolved};

struct Fixed(i64);

impl Rng for Fixed {
    fn randint(&mut self, min: i64, max: i64) -> Result<i64, DiceError> {
        Ok(self.0.clamp(min, max))
    }
}

fn battle(level: i64) -> Value {
    let cells: Vec<_> = (0..60)
        .map(|i| json!({"x":i%10,"y":i/10,"type":"floor","revealed":true}))
        .collect();
    let economy = json!({"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0});
    json!({
        "sessionCode":"FIGHTER-PHB", "ruleset_id":"dnd_5e_2014", "partyMemberIds":["hero"],
        "players":[{"id":"hero","character":"Ира","characterClass":"fighter","level":level,
            "hp":20,"maxHp":80,"armor":14,"speed":25,"abilities":{"str":18,"dex":12,"con":14,"int":10,"wis":10,"cha":10},
            "inventory":[], "x":2,"y":2}],
        "enemies":[{"id":"foe","name":"Враг","hp":200,"maxHp":200,"armor":18,"speed":30,"x":3,"y":2,"alive":true,
            "abilities":{"str":8,"dex":8,"con":10,"int":10,"wis":10,"cha":10}}],
        "scene":{"turn":1,"title":"Площадь","location":"square","cells":cells},
        "mechanics":{"resources":{"hero":{"action_surge":{"current":1,"max":1},"second_wind":{"current":1,"max":1}}},
            "combat":{"active":true,"round":1,"active_index":0,"initiative":[{"actor_id":"hero","total":25},{"actor_id":"foe","total":15}],
            "action_economy":{"hero":economy,"foe":economy}}}
    })
}

fn action(id: &str) -> Value {
    let mut command = json!({"command_type":"UseCombatAction","actor_id":"hero","command_id":id,"action_id":id,"server_authoritative":true});
    if id == "shove" {
        command["target_id"] = json!("foe");
    }
    command
}

fn attack() -> Value {
    json!({"command_type":"MakeAttack","actor_id":"hero","target_id":"foe","command_id":"attack","server_authoritative":true})
}

fn resolve(state: &Value, command: &Value, face: i64) -> Result<Resolved, Halt> {
    let context =
        Context::from_json(&json!({ "serverAuthoritativeCombat": true, "isAdmin": true }));
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(face), "fighter"));
    let mut ids = sequence_uuids("fighter");
    match api::resolve_command(command, state, &mut dice, &context, &mut ids)? {
        Outcome::Committed(result) => Ok(result),
        Outcome::Pending { .. } => panic!("Неожиданное окно реакции для {command}"),
    }
}

fn step(state: &mut Value, command: Value, face: i64) -> Vec<Value> {
    let result =
        resolve(state, &command, face).unwrap_or_else(|error| panic!("{command}: {error:?}"));
    *state = replay_events(state, &result.events).expect("события команды");
    result.events
}

fn rejects(state: &Value, command: Value, code: &str) {
    match resolve(state, &command, 1) {
        Err(Halt::Rule(error)) => assert_eq!(error.code, code, "{command}"),
        result => panic!("Ожидался отказ {code} для {command}, получено {result:?}"),
    }
}

#[test]
fn fighter_attacks_and_surge_before_during_and_after_an_attack() {
    for (level, attacks) in [(4, 1), (5, 2), (10, 2), (11, 3), (12, 3)] {
        for surge_after in 0..=attacks {
            let initial = battle(level);
            let mut state = initial.clone();
            let mut events = vec![];
            for index in 0..2 * attacks {
                if index == surge_after {
                    events.extend(step(&mut state, action("action-surge"), 5));
                    assert!(resolve(&state, &action("action-surge"), 5).is_err());
                }
                let mut hit = if index == 0 {
                    action("shove")
                } else {
                    attack()
                };
                hit["command_id"] = json!(format!("hit-{index}"));
                events.extend(step(&mut state, hit, 5));
            }
            rejects(&state, attack(), "ACTION_SPENT");
            events.extend(step(&mut state, action("second-wind"), 5));
            assert_eq!(state["players"][0]["hp"], 25 + level);
            let economy = &game::combat(&state)["action_economy"]["hero"];
            assert_eq!(economy["bonus_action"], false);
            assert_eq!(economy["reaction"], true);
            assert_eq!(
                state["mechanics"]["resources"]["hero"]["second_wind"]["current"],
                0
            );
            assert!(resolve(&state, &action("second-wind"), 5).is_err());
            assert_eq!(replay_events(&initial, &events).unwrap(), state);
        }
    }
}

#[test]
fn drop_crawl_rise_and_replay_fractional_movement() {
    let initial = battle(5);
    let mut state = initial.clone();
    let mut events = step(&mut state, action("drop-prone"), 10);
    assert!(game::has_condition(&state, "hero", "prone"));
    rejects(&state, action("drop-prone"), "ACTOR_ALREADY_PRONE");
    let walk = json!({"command_type":"MoveActor","command_id":"crawl","actor_id":"hero","to":{"x":2,"y":3},"server_authoritative":true});
    let mut jump = walk.clone();
    jump["movement_mode"] = json!("long_jump");
    rejects(&state, jump, "PRONE_CANNOT_JUMP");
    events.extend(step(&mut state, walk, 10));
    assert_eq!(movement_for_actor(&state, "hero")["movement_remaining"], 15);
    events.extend(step(&mut state, action("stand-up"), 10));
    assert_eq!(
        movement_for_actor(&state, "hero")["movement_remaining"],
        2.5
    );
    assert!(!game::has_condition(&state, "hero", "prone"));
    rejects(&state, action("stand-up"), "ACTOR_NOT_PRONE");
    assert_eq!(replay_events(&initial, &events).unwrap(), state);
    step(&mut state, action("drop-prone"), 10);
    rejects(&state, action("stand-up"), "SPEED_EXCEEDED");
    for key in ["bonus_action", "action", "reaction"] {
        assert_eq!(game::combat(&state)["action_economy"]["hero"][key], true);
    }
    let mut held = battle(5);
    held["mechanics"]["conditions"]["hero"] = json!([{"id":"prone"},{"id":"restrained"}]);
    rejects(&held, action("stand-up"), "SPEED_EXCEEDED");
}

#[test]
fn shove_size_direction_and_prone_modifiers() {
    use sk_rules::checks::saves::{condition_attack_modifiers, AttackConditionOptions};
    let mut state = battle(11);
    state["enemies"][0]["size"] = json!("huge");
    rejects(&state, action("shove"), "SHOVE_TARGET_TOO_LARGE");
    state["enemies"][0]["size"] = json!("large");
    step(&mut state, action("shove"), 10);
    assert!(game::has_condition(&state, "foe", "prone"));
    for (distance, near) in [(5.0, true), (5.01, false), (10.0, false)] {
        let options = AttackConditionOptions {
            distance_feet: Some(distance),
            melee_reach_feet: Some(&json!(10)),
            ..Default::default()
        };
        let mods = condition_attack_modifiers(&state, "hero", "foe", options);
        assert_eq!(mods.advantage.contains(&"target:prone".into()), near);
        assert_eq!(mods.disadvantage.contains(&"target:prone".into()), !near);
    }
    let mods = condition_attack_modifiers(&state, "foe", "hero", Default::default());
    assert!(mods.disadvantage.contains(&"attacker:prone".into()));
    let mut push = action("shove");
    push["shove_mode"] = json!("push");
    let events = step(&mut state, push, 10);
    let moved = events
        .iter()
        .find(|e| e["event_type"] == "ActorMoved")
        .unwrap();
    assert_eq!(moved["payload"]["to"]["x"], 4);
    assert_eq!(moved["payload"]["forced_movement"], true);
    assert_eq!(moved["payload"]["spend_movement"], false);
    assert!(events
        .iter()
        .all(|e| e["event_type"] != "ReactionWindowOpened"));
}

#[test]
fn push_follows_centres_and_stops_before_walls_or_map_edges() {
    let mut initial = battle(5);
    initial["mechanics"]["positions"] = json!({
        "hero":{"x":2,"y":2,"combat_point":{"x":2.3*1.524,"z":2.3*1.524}},
        "foe":{"x":3,"y":3,"combat_point":{"x":3.0*1.524,"z":3.0*1.524}}
    });
    let mut push = action("shove");
    push["shove_mode"] = json!("push");
    let mut open = initial.clone();
    let events = step(&mut open, push.clone(), 10);
    let at = &open["mechanics"]["positions"]["foe"]["combat_point"];
    for key in ["x", "z"] {
        assert!(
            (at[key].as_f64().unwrap() - (3.0 + std::f64::consts::FRAC_1_SQRT_2) * 1.524).abs()
                < 1e-8
        );
    }
    assert_eq!(open, replay_events(&initial, &events).unwrap());
    for kind in ["wall", "edge"] {
        let mut blocked = initial.clone();
        let cells = blocked["scene"]["cells"].as_array_mut().unwrap();
        if kind == "wall" {
            cells[44]["type"] = json!("wall");
        } else {
            cells.retain(|c| c["x"].as_i64().unwrap() < 4);
        }
        let events = step(&mut blocked, push.clone(), 10);
        assert!(
            events.iter().all(|e| e["event_type"] != "ActorMoved"),
            "{kind}"
        );
        let used = events
            .iter()
            .find(|e| e["event_type"] == "CombatActionUsed")
            .unwrap();
        assert_eq!(used["payload"]["pushed_feet"], 0);
        assert_eq!(
            game::combat(&blocked)["action_economy"]["hero"]["attacks_used"],
            1
        );
    }
}

#[test]
fn drop_prone_is_only_available_in_2014_combat() {
    for case in ["other", "outside"] {
        let mut state = battle(2);
        if case == "other" {
            state["ruleset_id"] = json!("srd_5_2_1");
        } else {
            state["mechanics"]["combat"]["active"] = json!(false);
        }
        assert!(resolve(&state, &action("drop-prone"), 10).is_err());
        let cards = sk_rules::derived::combat_actions(Some(&state), &state["players"][0]);
        assert!(!cards
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c["id"] == "drop-prone"));
    }
}

#[test]
fn crawling_costs_stack_and_leaving_reach_spends_one_reaction() {
    for disengage in [false, true] {
        let mut state = battle(5);
        state["mechanics"]["active_effects"] =
            json!([{"id":"mud","difficult_terrain":true,"cells":[{"x":1,"y":2}]}]);
        state["enemies"][0]["attackRange"] = json!(5);
        state["enemies"][0]["attackBonus"] = json!(3);
        state["enemies"][0]["damageDice"] = json!(4);
        if disengage {
            step(&mut state, action("disengage"), 5);
        }
        step(&mut state, action("drop-prone"), 5);
        let move_actor = json!({"command_type":"MoveActor","command_id":"crawl-away","actor_id":"hero","to":{"x":1,"y":2},"server_authoritative":true});
        let events = step(&mut state, move_actor, 5);
        assert_eq!(movement_for_actor(&state, "hero")["movement_remaining"], 10);
        let reactions = events
            .iter()
            .filter(|e| {
                e["event_type"] == "CombatActionUsed"
                    && e["payload"]["action_id"] == "opportunity-attack"
            })
            .count();
        assert_eq!(reactions, usize::from(!disengage));
        assert_eq!(
            game::combat(&state)["action_economy"]["foe"]["reaction"],
            disengage
        );
        rejects(&state, action("stand-up"), "SPEED_EXCEEDED");
    }
}

fn metric_move(x: f64, leap: bool) -> Value {
    let mut command = json!({"command_type":"MoveActor","actor_id":"hero","command_id":format!("move-{x}"),
        "to":{"x":x.round() as i64,"y":2},"combat_point":{"x":x*1.524,"z":3.048}});
    if leap {
        command["jump"] = json!(true);
    }
    command
}

#[test]
fn metric_jump_uses_actual_run_and_replays() {
    let mut initial = battle(5);
    initial["enemies"] = json!([]);
    let mut state = initial.clone();
    rejects(&state, metric_move(4., true), "JUMP_DISTANCE_EXCEEDED");
    let mut events = step(&mut state, metric_move(3., false), 10);
    rejects(&state, metric_move(5., true), "JUMP_DISTANCE_EXCEEDED");
    events.extend(step(&mut state, metric_move(4., false), 10));
    rejects(&state, metric_move(2., true), "JUMP_DISTANCE_EXCEEDED");
    rejects(&state, metric_move(7.1, true), "SPEED_EXCEEDED");
    let jump = step(&mut state, metric_move(6.5, true), 10);
    let moved = jump
        .iter()
        .find(|e| e["event_type"] == "ActorMoved")
        .unwrap();
    assert_eq!(moved["payload"]["jump"]["running_start"], true);
    assert_eq!(moved["payload"]["movement_spent"], 22.5);
    assert_eq!(moved["payload"]["combat_path"].as_array().unwrap().len(), 2);
    assert_eq!(
        game::combat(&state)["action_economy"]["hero"]["action"],
        true
    );
    events.extend(jump);
    assert_eq!(replay_events(&initial, &events).unwrap(), state);
}

#[test]
fn metric_jump_checks_path_strength_and_conditions() {
    let mut state = battle(5);
    state["mechanics"]["combat"]["active_index"] = json!(1);
    rejects(&state, metric_move(3., true), "OUT_OF_TURN");
    state["mechanics"]["combat"]["active_index"] = json!(0);
    rejects(&state, metric_move(3., true), "WALK_BLOCKED");
    state["enemies"] = json!([]);
    let mut forged = metric_move(3., true);
    forged["jump_running_start"] = json!(true);
    rejects(&state, forged, "INVALID_JUMP");
    state["players"][0]["abilities"]["str"] = json!(8);
    rejects(&state, metric_move(3., true), "JUMP_DISTANCE_EXCEEDED");
    state["mechanics"]["conditions"]["hero"] = json!([{"id":"jump"}]);
    assert!(resolve(&state, &metric_move(4., true), 10).is_ok());
    state["scene"]["cells"][23]["type"] = json!("wall");
    rejects(&state, metric_move(4., true), "WALK_BLOCKED");
    state["scene"]["cells"][23]["type"] = json!("floor");
    state["scene"]["cells"][24]["elevation"] = json!(1);
    rejects(&state, metric_move(4., true), "WALK_BLOCKED");
    state["mechanics"]["conditions"]["hero"] = json!([{"id":"prone"}]);
    rejects(&state, metric_move(3., true), "PRONE_CANNOT_JUMP");
    state["mechanics"]["conditions"]["hero"] = json!([{"id":"restrained"}]);
    rejects(&state, metric_move(3., true), "SPEED_IS_ZERO");
}

#[test]
fn metric_jump_in_world_clears_only_low_scenery() {
    // Те же точки, что у прогулки в world_walk. Герой стоит в центре окна боя.
    let mut state = battle(5);
    state["enemies"] = json!([]);
    state["players"][0]["x"] = json!(24);
    state["players"][0]["y"] = json!(24);
    state["scene"]["cells"] = json!((22..=27)
        .flat_map(|y| (22..=26).map(move |x| json!({"x":x,"y":y,"type":"floor","revealed":true})))
        .collect::<Vec<_>>());
    state["world_assault"] = json!({"site":{"x":1149.44,"z":239.17}});
    let mut jump = metric_move(24., true);
    jump["to"]["y"] = json!(25);
    jump["combat_point"]["z"] = json!(24. * 1.524 + 1.8);
    let mut walk = jump.clone();
    walk.as_object_mut().unwrap().remove("jump");
    assert!(resolve(&state, &walk, 10).is_err());
    let mut landed = state.clone();
    let events = step(&mut landed, jump.clone(), 10);
    assert_eq!(
        landed["mechanics"]["positions"]["hero"]["combat_point"],
        jump["combat_point"]
    );
    assert_eq!(replay_events(&state, &events).unwrap(), landed);
    state["world_assault"]["site"]["floor"] = json!(1);
    rejects(&state, jump.clone(), "WORLD_WALK_BLOCKED");
    state["world_assault"]["site"] = json!({"x":1116.,"z":228.});
    rejects(&state, jump.clone(), "WORLD_WALK_BLOCKED");
    state["world_assault"]["site"] = json!({"x":1149.44,"z":239.17});
    jump["combat_point"]["z"] = json!(24. * 1.524 + 0.9);
    rejects(&state, jump, "WORLD_WALK_BLOCKED");
}

#[test]
fn metric_jump_landing_in_mud_checks_acrobatics_without_walking_cost() {
    for face in [1, 20] {
        let mut state = battle(5);
        state["enemies"] = json!([]);
        state["mechanics"]["active_effects"] = json!([{"id":"mud","spell_id":"earth-tremor","difficult_terrain":true,"cells":[{"x":3,"y":2}]}]);
        let events = step(&mut state, metric_move(3., true), face);
        assert!(events
            .iter()
            .any(|e| e["event_type"] == "AbilityCheckResolved"
                && e["payload"]["skill"] == "acrobatics"));
        assert_eq!(game::has_condition(&state, "hero", "prone"), face == 1);
        assert_eq!(
            game::combat(&state)["action_economy"]["hero"]["movement_spent"],
            5
        );
    }
}
