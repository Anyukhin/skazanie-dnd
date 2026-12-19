//! Мирные шаги после успешного хода. Ни таймера, ни команды клиента для NPC.

use serde_json::{json, Value};
use sk_dice::{DiceService, FixedRng};
use sk_npc_world::npc_positioning::{npc_activity, plan_resident_step};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api::{resolve_commands, ResolvedPlan};
use sk_tactical::tactical_map::{self as map, CellPatch, TacticalMapOptions};

fn village() -> Value {
    let mut field = map::create_tactical_map(&TacticalMapOptions {
        width: 15, height: 9, location_id: "mill",
        fill: Some(CellPatch { passable: Some(true), revealed: Some(true), ..CellPatch::default() }),
        ..TacticalMapOptions::default()
    }).unwrap();
    map::add_prop(&mut field, &json!({ "id":"work", "assetId":"workbench", "x":10, "y":4 })).unwrap();
    let hero = |id, x, y| json!({
        "id":id, "name":id, "x":x, "y":y, "hp":20, "maxHp":20, "speed":30, "level":3,
        "characterClass":"fighter", "inventory":[], "abilities":{"str":14, "dex":14, "con":14, "int":10, "wis":10, "cha":10}
    });
    json!({
        "sessionCode":"WALK", "ruleset_id":"dnd_5e_2014", "resident_policy_id":sk_npc_world::residents::POLICY,
        "partyMemberIds":["hero","ally"], "activePlayerId":"hero", "players":[hero("hero",1,1), hero("ally",1,7)],
        "scene":{"turn":1, "location_id":"mill", "location":"Деревня", "map":map::serialize_tactical_map(&field).unwrap(),
            "cells":map::legacy_cells_from_tactical_map(&field)},
        "social":{"npcs":[{"id":"resident-tom","name":"Том","role":"мельник","location_id":"mill","location":"Деревня",
            "visibility":"gm_only","reveal_on_presence":true,"available":true,"tags":["resident","activity:craft","anchor:work"]}]},
        "npc_world":{"placements":[{"npc_id":"resident-tom","location_id":"mill","x":9,"y":4,"anchor_prop_id":"work"}],
            "vitals":{"resident-tom":{"hp":4,"max_hp":4,"alive":true}}},
        "mechanics":{"world_time":{"elapsed_minutes":600},"combat":{"active":false}}
    })
}

fn run(state: &Value, commands: &[Value]) -> ResolvedPlan {
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(12), "walk"));
    let context = Context::from_json(&json!({"isAdmin":true, "serverAuthoritativeCombat":true}));
    resolve_commands(commands, state, &mut dice, &context, false, &mut sequence_uuids("walk")).unwrap()
}

fn step(x: i64) -> Value {
    json!({"command_type":"MoveActor", "actor_id":"hero", "command_id":format!("step-{x}"), "to":{"x":x,"y":1}})
}

fn moves(plan: &ResolvedPlan) -> Vec<&Value> {
    plan.events.iter().filter(|e| e["event_type"] == "NpcMoved").collect()
}

#[test]
fn repeated_player_steps_advance_one_real_post_and_replay_the_same_result() {
    let mut state = village();
    let initial = state.clone();
    let mut events = Vec::new();
    for x in 2..=4 {
        let plan = run(&state, &[step(x)]);
        assert_eq!(moves(&plan).len(), usize::from(x == 4), "шаг {x}: {:?}", plan.events);
        events.extend(plan.events);
        state = plan.state;
    }
    let event = events.iter().find(|e| e["event_type"] == "NpcMoved").unwrap();
    assert_eq!(event["visibility"], "gm_only");
    assert_eq!(event["payload"]["from"], json!({"x":9,"y":4}));
    assert_eq!(event["payload"]["npc_id"], "resident-tom");
    // После шага пост переходит в конец очереди, первым может стать новый житель.
    let post = sk_npc_world::npc_positioning::npc_placement_for(&state, &event["payload"]["npc_id"], Some(&event["payload"]["location_id"])).unwrap();
    assert_eq!((post["x"].as_i64().unwrap() - 9).abs() + (post["y"].as_i64().unwrap() - 4).abs(), 1);
    assert_eq!(post["anchor_prop_id"], "work");
    assert_eq!(replay_events(&initial, &events).unwrap()["npc_world"], state["npc_world"]);

    let wait = json!({"command_type":"AdvanceTime","actor_id":"hero","command_id":"wait","amount":30,"unit":"minute"});
    let plan = run(&state, std::slice::from_ref(&wait));
    assert_eq!(moves(&plan).len(), 1);
    assert_eq!(moves(&plan), moves(&run(&state, &[wait])));
    assert!(moves(&run(&initial, &[step(4),step(5)])).is_empty());
}

#[test]
fn posted_npcs_do_not_leave_a_speaker_or_change_combat_or_trade() {
    let can_move = |s: &Value| plan_resident_step(s, None, |_, _| false).is_some();
    let state = village();
    assert!(can_move(&state));
    for (pointer, value) in [
        ("/mechanics/combat/active", json!(true)), ("/social/npcs/0/available", json!(false)),
        ("/social/npcs/0/reveal_on_presence", json!(false)), ("/social/npcs/0/tags", json!(["anchor:work"])),
        ("/npc_world/vitals/resident-tom/hp", json!(0)), ("/resident_policy_id", Value::Null),
    ] {
        let mut changed = state.clone();
        *changed.pointer_mut(pointer).unwrap() = value;
        assert!(!can_move(&changed), "{pointer}");
    }
    let mut trade = state.clone();
    trade["merchants"] = json!([{"id":"resident-tom"}]);
    assert!(!can_move(&trade));
    let mut ally = state.clone();
    ally["mechanics"]["positions"]["ally"] = json!({"x":8,"y":3});
    assert!(!can_move(&ally));
    assert!(plan_resident_step(&state, Some(&json!({"x":7,"y":4})), |_, _| false).is_none());
    assert!(plan_resident_step(&state, None, |_, _| true).is_none());
    assert_eq!(npc_activity(&json!({"role":"торговец"})).unwrap()["kind"], "trade");
    assert_eq!(npc_activity(&json!({"role":"король"})).unwrap()["kind"], "study");
    assert!(npc_activity(&json!({"tags":["activity:секрет"]})).is_none());
}

#[test]
fn a_wall_fog_a_door_or_an_occupied_cell_each_stop_a_step() {
    let mut state = village();
    let mut field = map::deserialize_tactical_map(&state["scene"]["map"]).unwrap();
    map::set_edge_json(&mut field, 9,4,9,3,&json!({"kind":"wall","blocksMove":true})).unwrap();
    map::set_cell_json(&mut field, 9,5,&json!({"revealed":false})).unwrap();
    map::set_door(&mut field,&json!({"id":"exit","x":7,"y":4,"dir":"e","state":"open"})).unwrap();
    state["scene"]["map"] = map::serialize_tactical_map(&field).unwrap();
    assert!(plan_resident_step(&state, None, |_, _| false).is_none());
    map::set_cell_json(&mut field, 9,5,&json!({"revealed":true})).unwrap();
    state["scene"]["map"] = map::serialize_tactical_map(&field).unwrap();
    let step = plan_resident_step(&state, None, |_, _| false).unwrap();
    assert_eq!(step["payload"]["y"],5);
    state["npc_world"]["placements"].as_array_mut().unwrap().push(json!({"npc_id":"friend","location_id":"mill","x":9,"y":5}));
    assert!(plan_resident_step(&state, None, |_, _| false).is_none());
}

#[test]
fn generated_residents_move_even_without_suitable_props() {
    for seed in ["north", "east", "south"] {
        let mut state = village();
        state["worldMap"]["seed"] = json!(seed);
        state["scene"]["map"]["props"] = json!([]);
        state["social"]["npcs"] = json!([]);
        state["npc_world"] = json!({});
        sk_npc_world::residents::populate_new_campaign(&mut state);
        let step = plan_resident_step(&state, None, |_, _| false).expect("житель на автокарте");
        assert_eq!(step, plan_resident_step(&state, None, |_, _| false).unwrap());
        assert!(step["payload"]["npc_id"].as_str().unwrap().starts_with("resident-"));
        assert_eq!(step["payload"]["anchor_prop_id"], "");
    }
}

#[test]
fn peaceful_steps_keep_full_replay_with_and_without_newly_revealed_cells() {
    for fog in [true, false] {
        let mut initial = village();
        if fog {
            let mut field = map::deserialize_tactical_map(&initial["scene"]["map"]).unwrap();
            map::set_cell_json(&mut field, 3, 1, &json!({"revealed":false})).unwrap();
            initial["scene"]["map"] = map::serialize_tactical_map(&field).unwrap();
            initial["scene"]["cells"] = Value::Array(map::legacy_cells_from_tactical_map(&field));
        }
        let plan = run(&initial, &[step(2), step(3)]);
        assert_eq!(plan.events.iter().filter(|e| e["event_type"] == "ActorMoved").count(), 2);
        assert_eq!(plan.events.iter().filter(|e| e["event_type"] == "TimeAdvanced").count(), 2);
        assert_eq!(plan.events.iter().any(|e| e["event_type"] == "AreaRevealed"), fog);
        assert_eq!(serde_json::to_vec(&plan.state).unwrap(), serde_json::to_vec(&replay_events(&initial, &plan.events).unwrap()).unwrap());
    }
}

#[test]
fn exploration_step_replays_reveal_damage_and_the_minute_boundary_once() {
    let mut initial = village();
    let mut field = map::deserialize_tactical_map(&initial["scene"]["map"]).unwrap();
    map::set_cell_json(&mut field, 3, 1, &json!({"revealed":false})).unwrap();
    initial["scene"]["map"] = map::serialize_tactical_map(&field).unwrap();
    initial["scene"]["cells"] = Value::Array(map::legacy_cells_from_tactical_map(&field));
    initial["mechanics"]["world_time"]["second_remainder"] = json!(59);
    initial["mechanics"]["conditions"]["hero"] = json!([{"id":"booming-blade-move:1d8","source_actor":"ally"}]);
    let first = run(&initial, &[step(2)]);
    for kind in ["ActorMoved", "AreaRevealed", "DamageApplied", "ConditionRemoved", "TimeAdvanced"] {
        assert_eq!(first.events.iter().filter(|event| event["event_type"] == kind).count(), 1, "{kind}");
    }
    let hp = first.state["players"][0]["hp"].as_i64().unwrap();
    assert!(hp < 20);
    assert_eq!(first.state["mechanics"]["world_time"]["elapsed_minutes"], 601);
    let second = run(&first.state, &[step(3)]);
    assert_eq!(second.state["players"][0]["hp"], hp);
    assert!(!second.events.iter().any(|event| event["event_type"] == "DamageApplied"));
    let events = [first.events, second.events].concat();
    assert_eq!(replay_events(&initial, &events).unwrap(), second.state);
}

fn walk_command(x: f64, y: f64) -> Value {
    json!({
        "command_type":"MoveActor", "command_id":"walk-continuous", "actor_id":"hero",
        "to":{"x":x.floor() as i64,"y":y.floor() as i64},
        "walk":{"from":{"x":1.5,"y":1.5}, "location_id":"mill", "x":x, "y":y}
    })
}

#[test]
fn continuous_walk_can_back_away_after_a_neighbour_arrives_or_closes_a_door() {
    let mut initial = village();
    let mut field = map::deserialize_tactical_map(&initial["scene"]["map"]).unwrap();
    map::set_door(&mut field, &json!({"id":"exit","x":1,"y":1,"dir":"e","state":"open"})).unwrap();
    initial["scene"]["map"] = map::serialize_tactical_map(&field).unwrap();
    initial["scene"]["cells"] = Value::Array(map::legacy_cells_from_tactical_map(&field));
    for (dx, dy) in [(1,0), (-1,0), (0,1), (0,-1), (1,1), (-1,1), (-1,-1), (1,-1)] {
        let edge = walk_command(1.5 + 0.4 * dx as f64, 1.5 + 0.4 * dy as f64);
        let near = run(&initial, std::slice::from_ref(&edge));
        let arrive = json!({"command_type":"MoveActor","actor_id":"ally","command_id":"arrive","to":{"x":1+dx,"y":1+dy}});
        let moved = run(&near.state, &[arrive]);
        let mut events = near.events.clone();
        events.extend(moved.events);
        assert_eq!(replay_events(&initial, &events).unwrap(), moved.state);
        let mut cases = vec![moved.state];
        if (dx, dy) == (1, 0) {
            let close = json!({"event_type":"DoorStateChanged","actor_id":"ally","payload":{"door_id":"exit","state":"closed"}});
            cases.push(replay_events(&near.state, &[close]).unwrap());
        }
        for state in cases {
            assert_eq!(state["mechanics"]["positions"]["hero"], json!({"x":1,"y":1}), "{dx},{dy}");
            let back = run(&state, &[walk_command(1.5 - 0.1 * dx as f64, 1.5 - 0.1 * dy as f64)]);
            assert_eq!(back.events[0]["event_type"], "ActorWalkAdjusted");
            let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(12), "walk"));
            let context = Context::from_json(&json!({"isAdmin":true, "serverAuthoritativeCombat":true}));
            let err = resolve_commands(std::slice::from_ref(&edge), &state, &mut dice, &context, false, &mut sequence_uuids("walk")).unwrap_err();
            assert_eq!(err.code(), Some("WALK_BLOCKED"));
        }
    }
}

#[test]
fn continuous_walk_uses_actual_cells_and_stops_at_a_restraining_area() {
    let mut initial = village();
    initial["mechanics"]["active_effects"] = json!([{
        "effect_id":"web-1", "spell_id":"web", "source_actor":"ally", "cells":[{"x":3,"y":1}],
        "trigger_on_enter":true, "save_ability":"dex", "save_dc":30, "condition":"restrained", "expires_round":10
    }]);
    let command = walk_command(5.65, 1.48);
    let plan = run(&initial, &[command]);
    assert_eq!(plan.events.iter().filter(|e| e["event_type"] == "SpellSavingThrowResolved").count(), 1);
    let moved = plan.events.iter().find(|e| e["event_type"] == "ActorMoved").unwrap();
    assert_eq!(moved["payload"]["path"], json!([{"x":2,"y":1},{"x":3,"y":1}]));
    assert_eq!(plan.state["mechanics"]["positions"]["hero"], json!({"x":3,"y":1}));
    assert_eq!(replay_events(&initial, &plan.events).unwrap(), plan.state);
}

#[test]
fn continuous_walk_does_not_skip_thin_obstacles_or_charge_an_extra_diagonal_cell() {
    let mut initial = village();
    let command = walk_command(3.5, 3.5);
    let plan = run(&initial, std::slice::from_ref(&command));
    let moved = plan.events.iter().find(|e| e["event_type"] == "ActorMoved").unwrap();
    assert_eq!(moved["payload"]["path"], json!([{"x":2,"y":2},{"x":3,"y":3}]));
    assert_eq!(plan.state["mechanics"]["positions"]["hero"]["walk"], json!({"x":3.5,"y":3.5}));
    let mut field = map::deserialize_tactical_map(&initial["scene"]["map"]).unwrap();
    map::set_edge_json(&mut field, 2, 1, 2, 2, &json!({"kind":"wall","blocksMove":true})).unwrap();
    initial["scene"]["map"] = map::serialize_tactical_map(&field).unwrap();
    initial["scene"]["cells"] = Value::Array(map::legacy_cells_from_tactical_map(&field));
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(12), "walk"));
    let context = Context::from_json(&json!({"isAdmin":true, "serverAuthoritativeCombat":true}));
    let err = resolve_commands(&[command], &initial, &mut dice, &context, false, &mut sequence_uuids("walk")).unwrap_err();
    assert_eq!(err.code(), Some("WALK_BLOCKED"));
}

#[test]
fn continuous_walk_in_one_cell_leaves_the_clock_and_effects_alone_and_combat_centers_the_party() {
    let mut initial = village();
    initial["mechanics"]["active_effects"] = json!([{
        "effect_id":"spikes", "source_actor":"ally", "cells":[{"x":1,"y":1}],
        "trigger_on_enter":true, "damage_per_step":true, "damage_amount":4, "damage_type":"piercing"
    }]);
    let plan = run(&initial, &[walk_command(1.62, 1.71)]);
    assert_eq!(plan.events.len(), 1);
    assert_eq!(plan.events[0]["event_type"], "ActorWalkAdjusted");
    assert_eq!(plan.state["mechanics"]["positions"]["hero"]["walk"], json!({"x":1.62,"y":1.71}));
    assert_eq!(replay_events(&initial, &plan.events).unwrap(), plan.state);
    let started = json!({
        "event_type":"CombatStarted", "target_ids":["hero","ally"],
        "payload":{"initiative":[{"actor_id":"hero","total":20},{"actor_id":"ally","total":15}]}
    });
    let battle = replay_events(&plan.state, &[started]).unwrap();
    assert_eq!(battle["mechanics"]["positions"]["hero"], json!({"x":1,"y":1}));
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(12), "walk"));
    let context = Context::from_json(&json!({"isAdmin":true, "serverAuthoritativeCombat":true}));
    let err = resolve_commands(&[walk_command(1.62, 1.71)], &battle, &mut dice, &context, false, &mut sequence_uuids("walk")).unwrap_err();
    assert_eq!(err.code(), Some("WALK_EXPLORATION_ONLY"));
}

#[test]
fn first_move_in_an_old_village_adds_neighbors_once_and_preserves_a_known_post() {
    let mut old = village();
    old.as_object_mut().unwrap().remove("resident_policy_id");
    old["social"]["npcs"][0]["tags"] = json!(["anchor:work"]);
    old["worldMap"] = json!({"seed":"old", "locations":[{"id":"mill","name":"Деревня","kind":"village"}]});
    let untouched = run(&old, &[step(2)]);
    assert!(!untouched.events.iter().any(|e| matches!(e["event_type"].as_str(), Some("NpcPlaced" | "NpcSocialProfileUpserted"))));
    old["campaignConcept"]["generatedBy"] = json!("local-storyteller");
    let first = run(&old, &[step(2)]);
    let created = |plan: &ResolvedPlan| plan.events.iter().filter(|e| e["event_type"] == "NpcSocialProfileUpserted").count();
    assert_eq!(created(&first), 2);
    let posts = first.state["npc_world"]["placements"].as_array().unwrap();
    assert_eq!(posts.len(), 3);
    assert_eq!(posts[0]["npc_id"], "resident-tom");
    assert_eq!((posts[0]["x"].as_i64(), posts[0]["y"].as_i64()), (Some(9), Some(4)));
    let distance = |axis: &str| posts[1][axis].as_i64().unwrap().abs_diff(posts[2][axis].as_i64().unwrap());
    assert_eq!(distance("x") + distance("y"), 1);
    let replayed = replay_events(&old, &first.events).unwrap();
    assert_eq!(replayed["npc_world"], first.state["npc_world"]);
    assert_eq!(replayed["social"], first.state["social"]);
    let second = run(&first.state, &[step(3)]);
    assert_eq!(created(&second), 0);
}

#[test]
fn old_tavern_first_step_keeps_the_court_downstairs_and_waits_for_free_posts() {
    let mut old = village();
    old.as_object_mut().unwrap().remove("resident_policy_id");
    let castle = "astohan-stormberg";
    let mut hall = sk_rules::scene::astohan::build(castle, -2).unwrap().unwrap();
    hall.layers.revealed.clone_from(&hall.layers.present);
    old["scene"] = json!({"turn":1, "location_id":castle, "location":"Штормберг", "level":{"index":-2},
        "map":map::serialize_tactical_map(&hall).unwrap(), "cells":map::legacy_cells_from_tactical_map(&hall)});
    old["social"]["npcs"][0]["location_id"] = json!(castle);
    old["npc_world"]["placements"] = json!([]);
    old["npc_world"]["vitals"]["resident-knots-bor"] = json!({"alive":false,"hp":0});
    old["levelEntities"][castle] = json!({"npc_placements":[{"npc_id":"resident-tom","location_id":castle,"x":5,"y":8}]});
    old["players"][1]["x"] = json!(5);
    old["players"][1]["y"] = json!(7);
    let first = run(&old, &[step(2)]);
    let posts = first.state["npc_world"]["placements"].as_array().unwrap();
    assert_eq!(posts.len(), 6, "{posts:?}");
    assert!(posts.iter().all(|post| post["npc_id"] != "resident-knots-ina" && post["npc_id"] != "resident-knots-bor"));
    assert!(posts.iter().any(|post| post["npc_id"] == "resident-knots-fin" && post["x"] == 5 && post["y"] == 8));
    assert_eq!(first.state["levelEntities"], old["levelEntities"]);
    assert_eq!(first.state["npc_world"]["vitals"]["resident-knots-bor"]["alive"], false);
    assert_eq!(replay_events(&old, &first.events).unwrap()["npc_world"], first.state["npc_world"]);
    let second = run(&first.state, &[step(3)]);
    assert!(!second.events.iter().any(|event| event["event_type"] == "NpcSocialProfileUpserted"));
}

#[test]
fn scheduled_walk_replays_every_cell_and_waits_at_an_impassable_threshold() {
    let mut initial = village();
    let mut field = map::deserialize_tactical_map(&initial["scene"]["map"]).unwrap();
    map::add_prop(&mut field, &json!({"id":"meal","assetId":"table_long","x":4,"y":4,"blocksMove":true})).unwrap();
    for y in 0..field.height {
        if y != 4 {
            map::set_cell_json(&mut field,7,y,&json!({"passable":false})).unwrap();
        }
    }
    map::set_door(&mut field,&json!({"id":"threshold","x":7,"y":4,"dir":"e","state":"open"})).unwrap();
    initial["scene"]["map"] = map::serialize_tactical_map(&field).unwrap();
    initial["scene"]["cells"] = Value::Array(map::legacy_cells_from_tactical_map(&field));
    initial["mechanics"]["world_time"]["elapsed_minutes"] = json!(239);
    let advance = json!({"command_type":"AdvanceTime","actor_id":"hero","command_id":"lunch","amount":1,"unit":"minute"});
    let plan = run(&initial, std::slice::from_ref(&advance));
    let motion = moves(&plan);
    assert!(motion.len() > 1 && motion.len() <= 12, "{motion:?}");
    assert!(motion.iter().all(|e| e["payload"]["npc_id"] == "resident-tom"
        && e["payload"]["placement_reason"] == "resident-route-v1" && e["visibility"] == "gm_only"));
    assert!(motion[..motion.len()-1].iter().all(|e| e["payload"].get("recent_path").is_none()));
    // При первом посещении добавляются соседи, а каждый шаг сдвигает пост в конец списка.
    let post = sk_npc_world::npc_positioning::npc_placement_for(&plan.state, &json!("resident-tom"), Some(&json!("mill"))).unwrap();
    let path = sk_npc_world::npc_positioning::recent_walk(&post).unwrap();
    assert_eq!(path, [(9,4), (8,4), (7,4), (6,4), (5,4)]);
    assert_eq!(path.len(), motion.len()+1);
    assert!(path.windows(2).any(|p| p == [(8,4),(7,4)]));
    assert_eq!(replay_events(&initial, &plan.events).unwrap(), plan.state);
    assert_eq!(moves(&run(&initial, std::slice::from_ref(&advance))), motion);

    for blocked in ["open","closed","locked","fog","fire","npc","conversation","reaction"] {
        let mut state = initial.clone();
        let mut room = field.clone();
        match blocked {
            "closed" | "locked" => {
                map::set_door(&mut room,&json!({"id":"threshold","x":7,"y":4,"dir":"e","state":blocked})).unwrap();
            }
            "fog" => map::set_cell_json(&mut room,7,4,&json!({"revealed":false})).unwrap(),
            "npc" => state["npc_world"]["placements"].as_array_mut().unwrap().push(json!({"npc_id":"local","location_id":"mill","x":7,"y":4})),
            "conversation" => state["agentInteraction"] = json!({"id":"active"}),
            "reaction" => state["mechanics"]["combat"]["reaction_window"] = json!({"id":"pending"}),
            _ => {}
        }
        // Если до стола не дойти, остаётся обычная прогулка у верстака.
        // Проверяем её отдельно и оставляем для проверки порога один выход.
        if blocked == "closed" {
            state["scene"]["map"] = map::serialize_tactical_map(&room).unwrap();
            state["mechanics"]["world_time"]["elapsed_minutes"] = json!(240);
            let local = plan_resident_step(&state, None, |_, _| false).unwrap();
            assert_eq!(local["payload"]["placement_reason"], "resident-step-v1");
            assert_eq!(local["payload"]["x"], 9);
            assert!(matches!(local["payload"]["y"].as_i64(), Some(3 | 5)));
        }
        for y in [3,5] {
            map::set_cell_json(&mut room,9,y,&json!({"passable":false})).unwrap();
        }
        state["scene"]["map"] = map::serialize_tactical_map(&room).unwrap();
        state["scene"]["cells"] = Value::Array(map::legacy_cells_from_tactical_map(&room));
        state["mechanics"]["world_time"]["elapsed_minutes"] = json!(240);
        let steps = sk_npc_world::npc_positioning::plan_resident_steps(&state,None,12,|x,y| {
            blocked == "fire" && (x,y) == (7,4)
        });
        if blocked == "open" {
            assert_eq!(steps.len(), motion.len());
            assert_eq!(steps.last().unwrap()["payload"]["recent_path"], post["recent_path"]);
        } else {
            assert!(steps.is_empty(), "{blocked}");
        }
    }
}
