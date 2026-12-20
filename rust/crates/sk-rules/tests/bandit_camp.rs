use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;
use sk_scenario::campaign_scenario::{build_scenario_arc_plan, list_campaign_scenarios};

struct Fixed;
impl Rng for Fixed {
    fn randint(&mut self, minimum: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok((minimum + maximum) / 2)
    }
}

fn execute(state: &Value, command: Value) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed, "camp"));
    let mut uuid = sequence_uuids("camp");
    let context = if command["command_type"] == "OperateSceneObject"
        && command["actor_id"] != "hero"
    {
        json!({"isNpcScheduler":true,"serverAuthoritativeCombat":true,"allowedActorIds":[command["actor_id"]]})
    } else if command["command_type"] == "AdvanceCityJob"
        || command["command_type"] == "OperateSceneObject"
    {
        json!({"allowedActorIds":["hero"]})
    } else {
        json!({"isAdmin":true,"isDirector":true,"serverAuthoritativeCombat":true})
    };
    let mut command = command;
    command["command_id"] = json!(format!("test-{}", state["state_version"]));
    command["expected_state_version"] = state["state_version"].clone();
    match api::resolve_command(
        &command,
        state,
        &mut dice,
        &Context::from_json(&context),
        &mut uuid,
    ) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => panic!("неожиданный запрос реакции"),
        Err(error) => Err(format!("{error:?}")),
    }
}

fn base(session: &str, level: u64) -> Value {
    let scenario = list_campaign_scenarios()
        .iter()
        .find(|s| s["id"] == "astohan-dragon-hunt")
        .unwrap();
    let id = format!("city-bandits-{level}");
    json!({
        "sessionCode":session,"state_version":0,"partyMemberIds":["hero"],"activePlayerId":"hero","enemies":[],
        "ruleset_id":"dnd_5e_2014","ruleset_version":"2014.1.0","campaignConcept":{"arc":build_scenario_arc_plan(scenario)},
        "players":[{"id":"hero","name":"Руна","hp":30,"maxHp":30,"level":level,"x":2,"y":3,"armor":16,"abilities":{"dex":18}}],
        "scene":{"turn":1,"location":"Штормберг","location_id":"astohan-stormberg","cells":[{"x":2,"y":3,"type":"floor","revealed":true}]},
        "entities":[{"id":"old-chest","kind":"chest","x":2,"y":3}],
        "mechanics":{"positions":{"hero":{"x":2,"y":3,"world":{"x":1106,"z":321,"location_id":"astohan-stormberg"}}},"combat":{"active":false}},
        "city_jobs":{(id.clone()):{"id":id,"kind":"bandits","stage":"active","title":"Грабители","proof_id":"seal","level":level,"site":{"x":1106,"z":321}}},
        "engine_mode":"enforce"
    })
}

fn inspect(level: u64) -> Value {
    json!({"command_type":"AdvanceCityJob","actor_id":"hero","job_id":format!("city-bandits-{level}"),"job_action":"inspect"})
}
fn enter(state: &Value, level: u64) -> Value {
    let events = execute(state, inspect(level)).unwrap();
    for kind in [
        "BanditCampEntered",
        "EncounterCreated",
        "CombatStarted",
        "TurnStarted",
    ] {
        assert_eq!(
            events.iter().filter(|e| e["event_type"] == kind).count(),
            1,
            "{kind}"
        );
    }
    let active = replay_events(state, &events).unwrap();
    assert_eq!(active["mechanics"]["combat"]["active"], true);
    assert_eq!(active["scene"]["location"], "Лагерь бандитов");
    assert_eq!(active["entities"], json!([]));
    assert_eq!(
        active["mechanics"]["encounter"]["location"],
        "Лагерь бандитов"
    );
    let map = sk_rules::tactical_geometry::scene_tactical_map(&active).unwrap();
    assert!(
        map.props
            .iter()
            .any(|p| p.asset_id == "campfire" || p.asset_id == "scout_tent"),
        "{}",
        map.theme
    );
    let enemies = active["enemies"].as_array().unwrap();
    assert!(!enemies.is_empty());
    assert_eq!(
        active["mechanics"]["encounter"]["city_job_id"],
        format!("city-bandits-{level}")
    );
    assert_eq!(active, replay_events(state, &events).unwrap());
    active
}
fn finish(state: &Value, reason: &str) -> Value {
    let combat = &state["mechanics"]["combat"];
    let actor =
        &combat["initiative"][combat["active_index"].as_u64().unwrap() as usize]["actor_id"];
    let events = execute(
        state,
        json!({"command_type":"EndCombat","actor_id":actor,"reason":reason}),
    )
    .unwrap();
    let restored = replay_events(state, &events).unwrap();
    assert_eq!(restored["scene"]["location_id"], "astohan-stormberg");
    assert_eq!(restored["entities"][0]["id"], "old-chest");
    assert_eq!(
        restored["mechanics"]["positions"]["hero"],
        base("a", 1)["mechanics"]["positions"]["hero"]
    );
    assert!(restored.get("bandit_camp_return").is_none());
    assert_eq!(restored, replay_events(state, &events).unwrap());
    restored
}

#[test]
fn camp_encounter_is_replayable_and_returns_to_stormberg() {
    let state = base("BANDIT", 1);
    let active = enter(&state, 1);
    let mut fought = active.clone();
    for enemy in active["enemies"].as_array().unwrap() {
        let damage=execute(&fought,json!({"command_type":"ApplyDamage","actor_id":"hero","target_id":enemy["id"],"amount":200,"damage_type":"bludgeoning"})).unwrap();
        fought = replay_events(&fought, &damage).unwrap();
    }
    let after = finish(&fought, "enemies_defeated");
    assert_eq!(after["city_jobs"]["city-bandits-1"]["proof"]["id"], "seal");
    assert!(after["city_jobs"]["city-bandits-1"].get("site").is_none());
    assert!(execute(&after, inspect(1)).is_err());
    let id = active["enemies"][0]["id"].as_str().unwrap();
    assert!(sk_core::game::actor_position(&after, id).is_none());
    assert!(
        sk_character::encounter_rewards::freeze_encounter_outcome_plan(
            &after,
            Some(&json!("enemies_defeated"))
        )
        .is_ok()
    );
}

#[test]
fn no_credit_for_losses_escape_or_a_claim_without_a_fight() {
    let active = enter(&base("RETREAT", 1), 1);
    for reason in [
        "party_defeated",
        "party_incapacitated",
        "fled",
        "enemies_defeated",
    ] {
        let after = finish(&active, reason);
        assert!(after["city_jobs"]["city-bandits-1"].get("proof").is_none());
        assert_eq!(
            after["city_jobs"]["city-bandits-1"]["stage"],
            "investigating"
        );
        assert!(after["enemies"].as_array().unwrap().is_empty(), "{reason}");
    }
    let retry = finish(&active, "fled");
    assert_ne!(
        enter(&retry, 1)["mechanics"]["encounter"]["id"],
        active["mechanics"]["encounter"]["id"]
    );
    let mut ran = active.clone();
    for enemy in active["enemies"].as_array().unwrap() {
        let id = enemy["id"].as_str().unwrap();
        ran["mechanics"]["conditions"][id] = json!([{"id":"fled"}]);
    }
    assert!(
        finish(&ran, "enemies_defeated")["city_jobs"]["city-bandits-1"]
            .get("proof")
            .is_none()
    );
}

#[test]
fn confirmed_capture_issues_one_receipt_and_keeps_the_captive() {
    let mut active = enter(&base("SURRENDER", 1), 1);
    let enemy = active["enemies"][0]["id"].as_str().unwrap().to_string();
    active["mechanics"]["conditions"][&enemy] = json!([{"id":"surrendered"}]);
    active["enemies"][0]["alive"] = json!(false);
    let result = finish(&active, "enemies_defeated");
    assert_eq!(sk_world_life::captives::held_captives(&result).len(), 1);
    assert_eq!(
        result["city_jobs"]["city-bandits-1"]["proof"]["name"],
        "Роспись караула о приёме пленных"
    );
}

#[test]
fn no_remote_party_pull_another_actor_or_second_camp() {
    let mut state = base("PAIR", 1);
    state["players"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"friend","name":"Ада","level":1,"hp":18,"maxHp":18,"x":3,"y":3}));
    state["partyMemberIds"] = json!(["hero", "friend"]);
    state["mechanics"]["positions"]["friend"] =
        json!({"x":3,"y":3,"world":{"x":1104,"z":220,"location_id":"astohan-stormberg"}});
    assert!(execute(&state, inspect(1))
        .unwrap_err()
        .contains("BANDIT_PARTY_TOO_FAR"));
    let mut other = inspect(1);
    other["actor_id"] = json!("friend");
    assert!(execute(&state, other).is_err());
    state["mechanics"]["positions"]["friend"]["world"] =
        json!({"x":1106,"z":322,"location_id":"astohan-stormberg"});
    let mut active = enter(&state, 1);
    active["city_jobs"]["city-bandits-4"] = json!({
        "id":"city-bandits-4","kind":"bandits","stage":"investigating",
        "site":{"x":990,"z":203},"next_site":{"x":1118,"z":321}
    });
    let project = |state: &Value, own: &[Value]| {
        let mut room = json!({"bandit_camp_return":state["bandit_camp_return"]});
        sk_rules::resolve::city_jobs::project(&mut room, state, own);
        assert!(room.get("bandit_camp_return").is_none());
        room
    };
    for actor in ["hero", "friend"] {
        let room = project(&active, &[json!(actor)]);
        let jobs = room["city_jobs"].as_array().unwrap();
        assert_eq!(jobs.len(), 2);
        assert_eq!(jobs[0]["site"], json!({"x":1106,"z":321}));
        assert!(jobs[1].get("site").is_none());
        assert!(jobs
            .iter()
            .all(|job| job.get("proof_id").is_none() && job.get("next_site").is_none()));
    }
    assert_eq!(project(&active, &[]), json!({}));
    for (path, value) in [
        ("/mechanics/combat/active", json!(false)),
        ("/mechanics/encounter/city_job_id", json!("city-bandits-4")),
        ("/bandit_camp_return/job_id", json!("city-bandits-4")),
        ("/scene/location_id", json!("bandit-camp-other")),
    ] {
        let mut stale = active.clone();
        *stale.pointer_mut(path).unwrap() = value;
        let room = project(&stale, &[json!("hero")]);
        assert!(
            room["city_jobs"]
                .as_array()
                .unwrap()
                .iter()
                .all(|job| job.get("site").is_none()),
            "{path}"
        );
    }
    let mut occupied = std::collections::BTreeSet::new();
    for actor in active["players"]
        .as_array()
        .unwrap()
        .iter()
        .chain(active["enemies"].as_array().unwrap())
    {
        let cell = (actor["x"].as_i64().unwrap(), actor["y"].as_i64().unwrap());
        assert!(occupied.insert(cell), "{cell:?}");
        assert!(active["scene"]["cells"]
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c["x"] == cell.0 && c["y"] == cell.1));
    }
    assert!(execute(&active, inspect(1)).is_err());
    let after = finish(&active, "party_incapacitated");
    assert_eq!(
        after["mechanics"]["positions"]["friend"],
        state["mechanics"]["positions"]["friend"]
    );
}

#[test]
fn both_editions_use_their_own_creatures_and_level_budget() {
    for edition in ["dnd_5e_2014", "srd_5_2_1"] {
        for level in [1, 4, 8, 12] {
            let mut types = std::collections::BTreeSet::new();
            for index in 0..10 {
                let mut state = base(&format!("CAMP-{index}"), level);
                state["ruleset_id"] = json!(edition);

                let current = enter(&state, level);
                assert_eq!(
                    current["mechanics"]["combat"]["alarm"]["status"] == "armed",
                    level == 4,
                    "{edition}: {level}, {index}"
                );
                let encounter = &current["mechanics"]["encounter"];
                assert!(
                    encounter["xp_spent"].as_f64().unwrap()
                        <= encounter["xp_budget"].as_f64().unwrap()
                );
                let kind = current["enemies"][0]["stat_block_id"].as_str().unwrap();
                assert!(kind.starts_with(edition));
                types.insert(kind.to_string());
                if types.len() > 1 {
                    break;
                }
            }
            assert!(types.len() > 1, "{edition} {level}: {types:?}");
        }
    }
}

fn place(state: &mut Value, id: &str, x: i64, y: i64) {
    state["mechanics"]["positions"][id] = json!({"x":x,"y":y});
    let actor = sk_core::game::find_actor_mut(state, id).unwrap();
    actor["x"] = json!(x);
    actor["y"] = json!(y);
}

fn retreat_scene() -> Value {
    let mut state = enter(&base("ESCAPE", 1), 1);
    // Прямой участок без препятствий. Восстановление города и состав
    // встречи берём у настоящего лагеря, путь задаём для точной границы.
    state["scene"].as_object_mut().unwrap().shift_remove("map");
    state["scene"]["cells"] = json!((0..=4)
        .flat_map(|y| (0..=23).map(move |x| json!({"x":x,"y":y,"type":"floor","revealed":true})))
        .collect::<Vec<_>>());
    place(&mut state, "hero", 17, 2);
    for (i, enemy) in state["enemies"]
        .clone()
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
    {
        place(&mut state, enemy["id"].as_str().unwrap(), i as i64, 2);
    }
    state
}

#[test]
fn moving_clear_returns_without_victory_and_allows_retry() {
    let mut state = retreat_scene();
    state["players"][0]["hp"] = json!(19);
    let x = 17 + state["enemies"].as_array().unwrap().len();
    let step = json!({"command_type":"MoveActor","actor_id":"hero","to":{"x":x,"y":2}});
    let events = execute(&state, step).unwrap();
    let after = replay_events(&state, &events).unwrap();
    assert_eq!(
        after["mechanics"]["encounter"]["outcome"],
        "party_retreated"
    );
    assert_eq!(after["mechanics"]["combat"]["active"], false);
    let world = &after["mechanics"]["positions"]["hero"]["world"];
    assert_eq!(world["location_id"], "astohan-stormberg");
    assert!((world["x"].as_f64().unwrap() - (1106. + (x as f64 - 11.5) * 1.524)).abs() < 1e-6);
    assert_eq!(world["z"].as_f64(), Some(321.));
    assert_eq!(after["players"][0]["hp"], 19);
    assert_eq!(
        after["city_jobs"]["city-bandits-1"]["stage"],
        "investigating"
    );
    assert!(after["city_jobs"]["city-bandits-1"].get("proof").is_none());
    assert!(after["enemies"].as_array().unwrap().is_empty());
    assert_eq!(after, replay_events(&state, &events).unwrap());
    let rewards =
        sk_character::encounter_rewards::freeze_encounter_outcome_plan(&after, None).unwrap();
    assert_eq!(rewards["total_xp"], 0);
    assert!(execute(&after, inspect(1))
        .unwrap_err()
        .contains("CITY_JOB_OUT_OF_REACH"));
    let walk = json!({"command_type":"MoveActor","actor_id":"hero","world_walk":{"version":1,"path":[{"x":1106,"z":321}]}});
    let back = replay_events(&after, &execute(&after, walk).unwrap()).unwrap();
    assert_ne!(
        enter(&back, 1)["mechanics"]["encounter"]["id"],
        state["mechanics"]["encounter"]["id"]
    );
}

#[test]
fn retreat_checks_every_hero_the_nearest_enemy_and_metric_distance() {
    let mut state = retreat_scene();
    let last = state["enemies"].as_array().unwrap().len() - 1;
    let step = |d: f64| {
        json!({"command_type":"MoveActor","actor_id":"hero","to":{"x":last+18,"y":2},
        "combat_point":{"x":last as f64*1.524+d,"z":3.048}})
    };
    let retreats = |s: &Value, cmd: Value| {
        execute(s, cmd)
            .unwrap()
            .iter()
            .any(|e| e["event_type"] == "CombatEnded")
    };
    assert!(!retreats(&state, step(26.99)));
    assert!(retreats(&state, step(27.)));
    state["players"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"friend","name":"Ада","hp":8,"maxHp":10}));
    state["partyMemberIds"] = json!(["hero", "friend"]);
    place(&mut state, "friend", 10, 3);
    assert!(!retreats(&state, step(27.)));
    place(&mut state, "friend", 22, 3);
    assert!(retreats(&state, step(27.)));
    state["players"][1]["hp"] = json!(0);
    assert!(!retreats(&state, step(27.)));
}

#[test]
fn retreat_on_an_open_edge_keeps_enemies_in_an_ordinary_encounter() {
    let mut state = retreat_scene();
    state
        .as_object_mut()
        .unwrap()
        .shift_remove("bandit_camp_return");
    state["scene"]["location_id"] = json!("astohan-stormberg");
    state["mechanics"]["combat"]["world_origin"] =
        json!({"version":1,"center":{"x":1106,"z":321},"originCell":{"x":17,"y":2}});
    let enemy = state["enemies"][0]["id"].as_str().unwrap().to_string();
    place(&mut state, &enemy, 16, 2);
    place(&mut state, "hero", 21, 2);
    state["mechanics"]["positions"]["hero"]["world"] =
        json!({"x":1106,"z":321,"location_id":"astohan-stormberg"});
    let step = |x: i64| json!({"command_type":"MoveActor","actor_id":"hero","to":{"x":x,"y":2},"combat_point":{"x":x as f64*1.524,"z":3.048}});
    assert!(!execute(&state, step(23))
        .unwrap()
        .iter()
        .any(|e| e["event_type"] == "CombatEnded"));
    place(&mut state, &enemy, 14, 2);
    assert!(!execute(&state, step(22))
        .unwrap()
        .iter()
        .any(|e| e["event_type"] == "CombatEnded"));
    let after = replay_events(&state, &execute(&state, step(23)).unwrap()).unwrap();
    assert_eq!(after["mechanics"]["combat"]["active"], false);
    assert_eq!(after["enemies"], state["enemies"]);
    let x = after["mechanics"]["positions"]["hero"]["world"]["x"]
        .as_f64()
        .unwrap();
    assert!((x - (1106. + 6. * 1.524)).abs() < 1e-6);

    // Улица у стены трактира. За тактическим краем в мире находится дом.
    state["mechanics"]["combat"]["world_origin"]["center"] = json!({"x":1118,"z":214});
    state["mechanics"]["positions"]["hero"]["world"] =
        json!({"x":1118,"z":214,"location_id":"astohan-stormberg"});
    let blocked = replay_events(&state, &execute(&state, step(23)).unwrap()).unwrap();
    let point = &blocked["mechanics"]["positions"]["hero"]["world"];
    let stop = point["x"].as_f64().unwrap();
    assert!(stop > 1118. && stop < 1122., "{point}");
    let onward = json!({"command_type":"MoveActor","actor_id":"hero","world_walk":{"version":1,"path":[{"x":stop+0.1,"z":214}]}});
    assert!(execute(&blocked, onward)
        .unwrap_err()
        .contains("WORLD_WALK_BLOCKED"));
}

#[test]
fn ordinary_combat_records_the_anchor_without_changing_old_starts() {
    let mut state = retreat_scene();
    state
        .as_object_mut()
        .unwrap()
        .shift_remove("bandit_camp_return");
    state["scene"]["location_id"] = json!("astohan-stormberg");
    state["mechanics"]["positions"]["hero"]["world"] =
        json!({"x":1106,"z":321,"location_id":"astohan-stormberg"});
    state["mechanics"]["combat"] = json!({"active":false});
    state["mechanics"]["encounter"]["status"] = json!("staged");
    let mut events = execute(
        &state,
        json!({"command_type":"StartCombat","actor_id":"hero"}),
    )
    .unwrap();
    let after = replay_events(&state, &events).unwrap();
    assert_eq!(
        after["mechanics"]["combat"]["world_origin"],
        json!({"version":1,"center":{"x":1106.0,"z":321.0},"originCell":{"x":17,"y":2}})
    );
    let old = events
        .iter_mut()
        .find(|e| e["event_type"] == "CombatStarted")
        .unwrap();
    old["payload"]
        .as_object_mut()
        .unwrap()
        .shift_remove("world_origin");
    let legacy = replay_events(&state, &events).unwrap();
    assert!(legacy["mechanics"]["combat"].get("world_origin").is_none());
}

#[test]
fn metric_combat_move_spends_speed_inside_cell_and_replays() {
    let mut state = enter(&base("METRIC", 1), 1);
    let initiative = state["mechanics"]["combat"]["initiative"]
        .as_array()
        .unwrap();
    let turn = initiative
        .iter()
        .position(|a| a["actor_id"] == "hero")
        .unwrap();
    state["mechanics"]["combat"]["active_index"] = json!(turn);
    let p = state["mechanics"]["positions"]["hero"].clone();
    let x = p["x"].as_f64().unwrap() * 1.524;
    let z = p["y"].as_f64().unwrap() * 1.524;
    let movement = |dx: f64| json!({"command_type":"MoveActor","actor_id":"hero","to":p,"combat_point":{"x":x+dx,"z":z}});
    assert!(execute(&state, movement(1.0))
        .unwrap_err()
        .contains("INVALID_COMBAT_POINT"));
    assert!(execute(&state, movement(0.)).is_err());
    let events = execute(&state, movement(0.31)).unwrap();
    let moved = events
        .iter()
        .find(|e| e["event_type"] == "ActorMoved")
        .unwrap();
    assert!((moved["payload"]["movement_cost"].as_f64().unwrap() - 0.31 / 0.3048).abs() < 1e-9);
    let after = replay_events(&state, &events).unwrap();
    assert_eq!(
        after["mechanics"]["positions"]["hero"]["combat_point"],
        movement(0.31)["combat_point"]
    );
    assert_eq!(
        after["mechanics"]["combat"]["action_economy"]["hero"]["movement_spent"],
        2
    );
    assert!(execute(&after, movement(0.31)).is_err());
    let movement_view = |s: &Value| sk_rules::geometry::movement::movement_for_actor(s, "hero");
    let mut split = state.clone();
    for index in 1..=10 {
        let steps = execute(&split, movement(0.31 * index as f64 / 10.0)).unwrap();
        split = replay_events(&split, &steps).unwrap();
    }
    let remaining = |s: &Value| movement_view(s)["movement_remaining"].as_f64().unwrap();
    assert!((remaining(&after) - remaining(&split)).abs() < 1e-9);
    assert!((remaining(&split) - (30.0 - 0.31 / 0.3048)).abs() < 1e-9);
    let mut exhausted = after;
    exhausted["mechanics"]["combat"]["action_economy"]["hero"]["movement_spent"] = json!(30);
    assert!(execute(&exhausted, movement(0.30)).is_ok());
    assert!(execute(&exhausted, movement(0.0)).is_err());
    exhausted["mechanics"]["combat"]["action_economy"]["hero"]["movement_rounding_credit"] =
        json!(0);
    assert!(execute(&exhausted, movement(0.30))
        .unwrap_err()
        .contains("SPEED_EXCEEDED"));
}

#[test]
fn metric_surface_move_checks_the_whole_path_and_keeps_world_anchor() {
    let mut state = enter(&base("SURFACE", 1), 1);
    state
        .as_object_mut()
        .unwrap()
        .shift_remove("bandit_camp_return");
    state["scene"] = base("SURFACE", 1)["scene"].clone();
    state["scene"]["cells"] = json!((0..=10)
        .map(|x| json!({"x":x,"y":3,"type":"floor","revealed":true}))
        .collect::<Vec<_>>());
    place(&mut state, "hero", 2, 3);
    let anchor = base("SURFACE", 1)["mechanics"]["positions"]["hero"]["world"].clone();
    state["mechanics"]["positions"]["hero"]["world"] = anchor.clone();
    for (i, foe) in state["enemies"]
        .clone()
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
    {
        place(&mut state, foe["id"].as_str().unwrap(), 10 - i as i64, 3);
    }
    let turn = state["mechanics"]["combat"]["initiative"]
        .as_array()
        .unwrap()
        .iter()
        .position(|a| a["actor_id"] == "hero")
        .unwrap();
    state["mechanics"]["combat"]["active_index"] = json!(turn);
    let command = json!({"command_type":"MoveActor","actor_id":"hero","to":{"x":4,"y":3},"combat_point":{"x":4.0*1.524-0.1,"z":3.0*1.524}});
    let events = execute(&state, command.clone()).unwrap();
    let after = replay_events(&state, &events).unwrap();
    let pos = &after["mechanics"]["positions"]["hero"];
    assert_eq!(pos["combat_point"], command["combat_point"]);
    assert_eq!(pos["world"], anchor);
    assert_eq!(pos["x"], 4);
    assert_eq!(
        after["mechanics"]["combat"]["action_economy"]["hero"]["movement_spent"],
        10
    );
    state["scene"]["cells"][3]["revealed"] = json!(false);
    assert!(execute(&state, command.clone()).is_err());
    state["mechanics"]["combat"]["active"] = json!(false);
    assert!(execute(&state, command).is_err());
}
fn ordinary_arena() -> Value {
    let mut s = retreat_scene();
    s.as_object_mut()
        .unwrap()
        .shift_remove("bandit_camp_return");
    s["scene"]["location_id"] = json!("arena");
    s
}

fn arena_move(x: f64, y: f64) -> Value {
    json!({"command_type":"MoveActor","actor_id":"hero",
        "to":{"x":x.round() as i64,"y":y.round() as i64},
        "combat_point":{"x":1.524*x,"z":1.524*y}})
}

#[test]
fn arena_metric_diagonal_and_partial_terrain_replay() {
    let mut s = ordinary_arena();
    s["mechanics"]["active_effects"] =
        json!([{"id":"mud","difficult_terrain":true,"cells":[{"x":18,"y":3}]}]);
    let command = arena_move(18.25, 3.25);
    let events = execute(&s, command.clone()).unwrap();
    let payload = &events
        .iter()
        .find(|e| e["event_type"] == "ActorMoved")
        .unwrap()["payload"];
    let diagonal = 5.0 * 2.0_f64.sqrt();
    assert!((payload["distance"].as_f64().unwrap() - 1.25 * diagonal).abs() < 1e-8);
    assert!((payload["movement_cost"].as_f64().unwrap() - 2.0 * diagonal).abs() < 1e-8);
    assert_eq!(payload["combat_path"].as_array().unwrap().len(), 2);
    let after = replay_events(&s, &events).unwrap();
    assert_eq!(
        after["mechanics"]["positions"]["hero"]["combat_point"],
        command["combat_point"]
    );
    let next = execute(&after, arena_move(18.32, 3.25)).unwrap();
    let moved = &next
        .iter()
        .find(|e| e["event_type"] == "ActorMoved")
        .unwrap()["payload"];
    assert_eq!(moved["combat_path"][0], command["combat_point"]);
    assert!((moved["movement_spent"].as_f64().unwrap() - 2.0 * diagonal - 0.7).abs() < 1e-8);
    assert!(execute(&after, command).is_err());
}

#[test]
fn arena_metric_sweeps_large_footprint_and_shortens_detour() {
    let mut s = ordinary_arena();
    let block =
        |s: &mut Value, x: usize, y: usize| s["scene"]["cells"][y * 24 + x]["type"] = json!("wall");
    block(&mut s, 19, 2);
    let events = execute(&s, arena_move(21.0, 2.0)).unwrap();
    let payload = &events
        .iter()
        .find(|e| e["event_type"] == "ActorMoved")
        .unwrap()["payload"];
    let distance = payload["distance"].as_f64().unwrap();
    assert!(distance > 20.0 && distance < 30.0, "{payload}");
    assert!(payload["combat_path"].as_array().unwrap().len() >= 3);
    s["players"][0]["footprint"] = json!({"version":1,"size":2});
    assert!(execute(&s, arena_move(17.1, 2.0)).is_ok());
    assert!(execute(&s, arena_move(17.4, 2.0)).is_err());
    for y in 0..5 {
        block(&mut s, 19, y);
    }
    assert!(execute(&s, arena_move(21.0, 2.0)).is_err());
}

#[test]
fn arena_metric_legacy_destination_cannot_skip_fractional_start() {
    let mut s = ordinary_arena();
    let command = arena_move(16.7, 2.);
    let first = execute(&s, command.clone()).unwrap();
    s = replay_events(&s, &first).unwrap();
    let mut legacy = arena_move(18., 2.);
    legacy.as_object_mut().unwrap().shift_remove("combat_point");
    let events = execute(&s, legacy.clone()).unwrap();
    let payload = &events
        .iter()
        .find(|e| e["event_type"] == "ActorMoved")
        .unwrap()["payload"];
    assert!((payload["distance"].as_f64().unwrap() - 6.5).abs() < 1e-8);
    s["mechanics"]["combat"]["action_economy"]["hero"]["movement_spent"] = json!(25);
    assert!(execute(&s, legacy).unwrap_err().contains("SPEED_EXCEEDED"));
    let mut forged = arena_move(18., 2.);
    forged["to"]["x"] = json!(17);
    assert!(execute(&s, forged)
        .unwrap_err()
        .contains("INVALID_COMBAT_POINT"));
    assert_eq!(
        s["mechanics"]["positions"]["hero"]["combat_point"],
        command["combat_point"]
    );
}

#[test]
fn arena_metric_collision_uses_actual_position_including_same_anchor() {
    let mut s = ordinary_arena();
    let foe = s["enemies"][0]["id"].as_str().unwrap().to_string();
    place(&mut s, &foe, 18, 2);
    s["mechanics"]["positions"][&foe]["combat_point"] =
        arena_move(17.55, 2.)["combat_point"].clone();
    assert!(sk_rules::geometry::walk::combat::fits(
        &s,
        "hero",
        &arena_move(17.1, 2.)["combat_point"]
    ));
    assert!(!sk_rules::geometry::walk::combat::fits(
        &s,
        "hero",
        &arena_move(17.2, 2.)["combat_point"]
    ));
    assert!(execute(&s, arena_move(17.2, 2.)).is_err());
    s["mechanics"]["positions"][&foe]["combat_point"] =
        arena_move(18.45, 2.)["combat_point"].clone();
    assert!(sk_rules::geometry::walk::combat::fits(
        &s,
        "hero",
        &arena_move(17.95, 2.)["combat_point"]
    ));
}

#[test]
fn arena_metric_stop_and_resume_preserves_endpoint_and_budget() {
    let mut s = ordinary_arena();
    let foe = s["enemies"][0]["id"].clone();
    s["mechanics"]["active_effects"] = json!([{
        "effect_id": "net", "spell_id":"web", "source_actor":foe, "cells":[{"x":18,"y":2}],
        "trigger_on_enter":true, "condition":"restrained", "condition_duration":"until-removed",
        "save_ability":"dex","save_dc":30,"expires_round":10
    }]);
    let events = execute(&s, arena_move(20.3, 2.)).unwrap();
    let payload = &events
        .iter()
        .find(|e| e["event_type"] == "ActorMoved")
        .unwrap()["payload"];
    assert_eq!(payload["to"]["x"], 18);
    assert_eq!(
        payload["combat_path"].as_array().unwrap().last().unwrap(),
        &payload["combat_point"]
    );
    let mut after = replay_events(&s, &events).unwrap();
    assert_eq!(
        after["mechanics"]["positions"]["hero"]["combat_point"],
        payload["combat_point"]
    );
    assert!(execute(&after, arena_move(19.2, 2.)).is_err());
    after["mechanics"]["conditions"]["hero"] = json!([]);
    after["mechanics"]["active_effects"] = json!([]);
    let events = execute(&after, arena_move(19.2, 2.)).unwrap();
    let resumed = &events
        .iter()
        .find(|e| e["event_type"] == "ActorMoved")
        .unwrap()["payload"];
    assert_eq!(resumed["combat_path"][0], payload["combat_point"]);
    assert!((resumed["movement_spent"].as_f64().unwrap() - 11.).abs() < 1e-6);
}

#[test]
fn arena_metric_fear_prevents_even_a_fractional_approach() {
    let mut s = ordinary_arena();
    s["mechanics"]["conditions"]["hero"] =
        json!([{"id":"frightened","source_actor":s["enemies"][0]["id"]}]);
    assert!(execute(&s, arena_move(16.95, 2.))
        .unwrap_err()
        .contains("FRIGHTENED_CLOSER"));
    assert!(execute(&s, arena_move(17.05, 2.)).is_ok());
}

#[test]
fn arena_metric_shove_preserves_offset_without_spending_speed() {
    let mut s = ordinary_arena();
    let foe = s["enemies"][0]["id"].as_str().unwrap().to_string();
    place(&mut s, &foe, 18, 2);
    s["players"][0]["abilities"]["str"] = json!(30);
    s["mechanics"]["positions"][&foe]["combat_point"] =
        arena_move(17.85, 2.)["combat_point"].clone();
    let cmd = json!({"command_type":"UseCombatAction","actor_id":"hero","action_id":"shove","shove_mode":"push","target_id":foe,"target_ids":[foe],"server_authoritative":true});
    let events = execute(&s, cmd).unwrap();
    let payload = &events
        .iter()
        .find(|e| e["event_type"] == "ActorMoved")
        .unwrap()["payload"];
    assert_eq!(payload["spend_movement"], false);
    assert_eq!(payload["movement_cost"], 0);
    let after = replay_events(&s, &events).unwrap();
    let at = &after["mechanics"]["positions"][&foe]["combat_point"];
    assert!((at["x"].as_f64().unwrap() - 18.85 * 1.524).abs() < 1e-8);
    assert!((at["z"].as_f64().unwrap() - 2. * 1.524).abs() < 1e-8);
}

fn touch_rope(actor: &str) -> Value {
    json!({"command_type":"OperateSceneObject","prop_id":"alarm-rope","intent":"use","actor_id":actor})
}

fn at_rope(state: &mut Value, actor: &str) {
    let combat = &mut state["mechanics"]["combat"];
    combat["active_index"] = json!(combat["initiative"]
        .as_array()
        .unwrap()
        .iter()
        .position(|e| e["actor_id"] == actor)
        .unwrap());
    let p = combat["alarm"]["anchor"].clone();
    place(
        state,
        actor,
        p["x"].as_i64().unwrap(),
        p["y"].as_i64().unwrap(),
    );
}

#[test]
fn wharf_alarm_is_local_and_cut_once_on_heroes_turn() {
    assert!(enter(&base("SAFE", 1), 1)["mechanics"]["combat"]["alarm"].is_null());
    let mut battle = enter(&base("BELL", 4), 4);
    let alarm = battle["mechanics"]["combat"]["alarm"].clone();
    assert_eq!(alarm["status"], "armed");
    let cut = touch_rope("hero");
    assert!(execute(&battle, cut.clone()).is_err());
    at_rope(&mut battle, "hero");
    let mut too_far = battle.clone();
    place(
        &mut too_far,
        "hero",
        alarm["anchor"]["x"].as_i64().unwrap() + 1,
        alarm["anchor"]["y"].as_i64().unwrap() + 1,
    );
    assert!(execute(&too_far, cut.clone())
        .unwrap_err()
        .contains("ALARM_OUT_OF_REACH"));
    let mut spent = battle.clone();
    spent["mechanics"]["combat"]["action_economy"]["hero"]["action"] = json!(false);
    assert!(execute(&spent, cut.clone()).is_err());
    let events = execute(&battle, cut.clone()).unwrap();
    let mut after = replay_events(&battle, &events).unwrap();
    assert_eq!(after["mechanics"]["combat"]["alarm"]["status"], "cut");
    assert_eq!(
        after["mechanics"]["combat"]["action_economy"]["hero"]["action"],
        false
    );
    assert_eq!(after["enemies"], battle["enemies"]);
    after["mechanics"]["combat"]["action_economy"]["hero"]["action"] = json!(true);
    assert!(execute(&after, cut).is_err());
    let watch = alarm["watchman_id"].as_str().unwrap();
    at_rope(&mut after, watch);
    after["mechanics"]["combat"]["round"] = json!(2);
    assert!(execute(&after, touch_rope(watch)).is_err());
}

#[test]
fn wharf_alarm_adds_two_guards_to_initiative_and_victory_once() {
    for edition in ["dnd_5e_2014", "srd_5_2_1"] {
        let mut state = base("BELL", 4);
        state["ruleset_id"] = json!(edition);
        let mut battle = enter(&state, 4);
        let watch = battle["mechanics"]["combat"]["alarm"]["watchman_id"]
            .as_str()
            .unwrap()
            .to_owned();
        let ring = touch_rope(&watch);
        at_rope(&mut battle, &watch);
        assert!(execute(&battle, ring.clone()).is_err());
        battle["mechanics"]["combat"]["round"] = json!(2);
        let events = execute(&battle, ring.clone()).unwrap();
        let after = replay_events(&battle, &events).unwrap();
        let combat = &after["mechanics"]["combat"];
        assert_eq!(combat["alarm"]["status"], "rung");
        assert_eq!(combat["action_economy"][&watch]["action"], false);
        let n = battle["enemies"].as_array().unwrap().len();
        assert_eq!(after["enemies"].as_array().unwrap().len(), n + 2);
        let mut positions = std::collections::BTreeSet::new();
        for enemy in &after["enemies"].as_array().unwrap()[n..] {
            let id = enemy["id"].as_str().unwrap();
            assert!(enemy["stat_block_id"]
                .as_str()
                .unwrap()
                .starts_with(edition));
            assert!(combat["initiative"]
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e["actor_id"] == id));
            assert_eq!(combat["action_economy"][id]["action"], true);
            assert!(after["mechanics"]["encounter"]["enemy_ids"]
                .as_array()
                .unwrap()
                .contains(&enemy["id"]));
            let p = sk_rules::tactical_geometry::actor_point(&after, id).unwrap();
            assert!(positions.insert((p.x as i64, p.y as i64)));
            assert!(sk_rules::geometry::sees_tactical_ping(&after, "hero", p));
        }
        assert_eq!(after, replay_events(&battle, &events).unwrap());
        assert!(execute(&after, ring).is_err());
        let mut defeated = after.clone();
        for enemy in defeated["enemies"].as_array_mut().unwrap() {
            enemy["hp"] = json!(0);
            enemy["alive"] = json!(false);
        }
        let victory = finish(&defeated, "enemies_defeated");
        assert_eq!(
            victory["city_jobs"]["city-bandits-4"]["proof"]["id"],
            "seal"
        );
        let reward = sk_character::encounter_rewards::freeze_encounter_outcome_plan(
            &victory,
            Some(&json!("enemies_defeated")),
        )
        .unwrap();
        assert_eq!(reward["enemies"].as_array().unwrap().len(), n + 2);
        assert!(
            finish(&after, "enemies_defeated")["city_jobs"]["city-bandits-4"]["proof"].is_null()
        );
    }
}
