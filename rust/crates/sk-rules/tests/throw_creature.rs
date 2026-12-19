use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::{
    context::{sequence_uuids, Context},
    dice_record::ServiceDice,
    outcome::Outcome,
    replay::replay_events,
    resolve::api,
};

struct Low;
impl Rng for Low {
    fn randint(&mut self, minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        Ok(minimum)
    }
}
fn run(state: &Value, command: Value, owner: &str) -> Result<Outcome, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(Low, "throw"));
    let mut uuid = sequence_uuids("throw");
    let context = Context::from_json(
        &json!({"isAdmin":true,"serverAuthoritativeCombat":true,"allowedActorIds":[owner],"spellConsentActors":["ally"]}),
    );
    api::resolve_command(&command, state, &mut dice, &context, &mut uuid)
        .map_err(|e| format!("{e:?}"))
}
fn scene() -> Value {
    let actor = |id: &str, x: i64, y: i64, strength: i64| json!({"id":id,"character":id,"hp":20,"maxHp":20,"speed":30,"proficiency":2,"backgroundSkillProficiencies":["athletics"],"abilities":{"str":strength,"dex":10},"weight_lb":100,"inventory":[],"x":x,"y":y});
    let cells: Vec<_> = (0..100)
        .map(|i| json!({"x":i%10,"y":i/10,"type":"floor","revealed":true}))
        .collect();
    json!({"sessionCode":"THROW","ruleset_id":"dnd_5e_2014","ruleset_version":"2014.1.0","engine_mode":"enforce",
 "partyMemberIds":["hero","ally"],"activePlayerId":"hero","players":[actor("hero",1,2,20),actor("ally",2,2,10)],
 "enemies":[actor("foe",1,3,10)],"scene":{"turn":1,"cells":cells},"mechanics":{"combat":{
 "active":true,"active_index":0,"round":1,"initiative":[{"actor_id":"hero","total":18},{"actor_id":"ally","total":16},{"actor_id":"foe","total":12}],
 "action_economy":{"hero":{"action":true},"ally":{"reaction":false}}}}})
}
fn throw(id: &str, x: f64, z: f64) -> Value {
    json!({"command_type":"UseCombatAction","command_id":"t1","actor_id":"hero","action_id":"throw-creature","target_id":id,"combat_point":{"x":x,"z":z}})
}
#[test]
fn consent_and_replay() {
    let state = scene();
    let pending = run(&state, throw("ally", 6.2, 3.2), "hero").unwrap();
    let prompt = pending.prompt().unwrap();
    assert_eq!(prompt.trigger, "throw-consent");
    let after = replay_events(&state, &pending.resolved().events).unwrap();
    let answer = |actor: &str, action: &str| json!({"command_type":"UseCombatAction","command_id":"t2","actor_id":actor,"action_id":action,"reaction_window_id":prompt.window_id});
    let mut yes = answer("ally", "accept-throw");
    // Подмена места в ответе не меняет точку, к которой привязано согласие.
    yes["combat_point"] = json!({"x":3.0,"z":5.0});
    assert!(run(&after, yes.clone(), "hero").is_err());
    assert!(run(&after, answer("hero", "accept-throw"), "hero").is_err());
    let mut blocked = after.clone();
    blocked["scene"]["cells"][23]["type"] = json!("wall");
    assert!(run(&blocked, yes.clone(), "ally").is_err());
    let mut stale = yes.clone();
    stale["reaction_window_id"] = json!("stale");
    assert!(run(&after, stale, "ally").is_err());
    for (actor, action) in [("ally", "decline-reaction"), ("hero", "withdraw-throw")] {
        let result = run(&after, answer(actor, action), actor).unwrap();
        let end = replay_events(&after, &result.resolved().events).unwrap();
        assert!(end["mechanics"]["combat"]["reaction_window"].is_null());
        assert_eq!(
            end["mechanics"]["combat"]["action_economy"]["hero"]["action"],
            true
        );
    }
    let accepted = run(&after, yes.clone(), "ally").unwrap();
    assert!(accepted.resolved().rolls.is_empty());
    let end = replay_events(&after, &accepted.resolved().events).unwrap();
    assert_eq!(
        end["mechanics"]["positions"]["ally"]["combat_point"],
        json!({"x":6.2,"z":3.2})
    );
    assert_eq!(
        end["mechanics"]["combat"]["action_economy"]["hero"]["action"],
        false
    );
    assert_eq!(
        end["mechanics"]["combat"]["action_economy"]["ally"]["reaction"],
        false
    );
    assert!(run(&end, yes, "ally").is_err());
}
#[test]
fn enemy_contest_costs_one_action_even_on_tie() {
    for strength in [10, 20] {
        let mut state = scene();
        state["enemies"][0]["abilities"]["str"] = json!(strength);
        let cmd = throw("foe", 1.7, 7.8);
        let result = run(&state, cmd.clone(), "hero").unwrap();
        let rolls = &result.resolved().rolls;
        assert_eq!(rolls.len(), 2);
        if strength == 20 {
            assert_eq!(rolls[0]["total"], rolls[1]["total"], "{rolls:?}");
        }
        let end = replay_events(&state, &result.resolved().events).unwrap();
        assert_eq!(
            end["mechanics"]["combat"]["action_economy"]["hero"]["action"],
            false
        );
        assert_eq!(
            result
                .resolved()
                .events
                .iter()
                .any(|e| e["event_type"] == "CreatureThrown"),
            strength == 10
        );
        assert_eq!(
            sk_core::game::has_condition(&end, "foe", "prone"),
            strength == 10
        );
        assert!(run(&end, cmd, "hero").is_err());
    }
}
#[test]
fn invalid_attempts() {
    let cmd = throw("ally", 6.2, 3.2);
    for edit in [
        "wall",
        "hidden",
        "weight",
        "turn",
        "distance",
        "incapacitated",
        "occupied",
    ] {
        let mut state = scene();
        match edit {
            "wall" => state["scene"]["cells"][23]["type"] = json!("wall"),
            "hidden" | "incapacitated" => {
                state["mechanics"]["conditions"]["ally"] = json!([{"id":edit}])
            }
            "weight" => state["players"][1]["weight_lb"] = json!(301),
            "turn" => state["mechanics"]["combat"]["active_index"] = json!(1),
            "distance" => state["players"][1]["x"] = json!(4),
            _ => {
                state["enemies"][0]["x"] = json!(4);
                state["enemies"][0]["y"] = json!(2);
            }
        }
        assert!(run(&state, cmd.clone(), "hero").is_err(), "{edit}");
    }
    let mut secret = scene();
    secret["enemies"][0]["visibility"] = json!("gm_only");
    assert!(run(&secret, throw("foe", 1.7, 7.8), "hero").is_err());
    assert!(run(&scene(), cmd, "ally").is_err());
    assert!(run(&scene(), throw("ally", 100., 3.2), "hero").is_err());
    let mut short = scene();
    short["players"][1]["weight_lb"] = json!(300);
    let at = 2. * 1.524;
    assert!(run(&short, throw("ally", at + 3.048, at), "hero").is_ok());
    assert!(run(&short, throw("ally", at + 3.049, at), "hero").is_err());
}

#[test]
fn gate_and_wall_on_world_battlefields() {
    // Одинаковая сетка. Проход и стена к востоку от него различаются в атласе.
    for (field, mid) in [("world_assault", 24), ("road_fight", 13)] {
        for offset in [0, 4] {
            let mut state = scene();
            let x = mid + offset;
            state[field] = json!({"site":{"x":1104.0,"z":175.0}, "positions":{}, "enemies":[]});
            state["scene"]["location_id"] = json!("astohan-stormberg");
            state["scene"]["cells"] = json!((0..100)
                .map(|i| json!({
                    "x": mid-4+i%10, "y":mid-5+i/10, "type":"floor", "revealed":true
                }))
                .collect::<Vec<_>>());
            state["mechanics"]["positions"] = json!({
                "hero":{"x":x,"y":mid-3},"foe":{"x":x,"y":mid-2},
                "ally":{"x":mid-3,"y":mid-3}
            });
            let cmd = throw("foe", x as f64 * 1.524, (mid + 2) as f64 * 1.524);
            let result = run(&state, cmd, "hero");
            if offset == 4 {
                assert!(result.is_err(), "{field}");
                continue;
            }
            let result = result.unwrap_or_else(|e| panic!("{field} {e}"));
            let end = replay_events(&state, &result.resolved().events).unwrap();
            assert_eq!(end["mechanics"]["positions"]["foe"]["y"], mid + 2);
            if field == "world_assault" {
                let w =
                    sk_rules::geometry::stormberg::magic::assault_position(&end, "foe").unwrap();
                assert!(w["z"].as_f64().unwrap() > 175.0);
            }
        }
    }
}
