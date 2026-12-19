//! Прицел, преграды, границы области и replay точной позиции после переноса.
use serde_json::{json, Value};

use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct Rolls(std::vec::IntoIter<i64>);
impl Rng for Rolls {
    fn randint(&mut self, _: i64, max: i64) -> Result<i64, DiceError> {
        Ok(if max == 20 {
            self.0.next().expect("лишний к20")
        } else {
            max
        })
    }
}

fn battle(id: &str) -> Value {
    let class = "wizard";
    let level = 12;
    let cells: Vec<_> = (0..35 * 7)
        .map(|i| json!({"x":i%35,"y":i/35,"type":"floor","revealed":true}))
        .collect();
    let abilities = json!({"str":10,"dex":10,"con":10,"int":10,"wis":10,"cha":10});
    let foe = |name: &str, x: i64, y: i64| {
        json!({"id":name,"name":name,"x":x,"y":y,"hp":120,"maxHp":120,
        "alive":true,"speed":30,"abilities":abilities,"armor":10,"creature_type":"humanoid"})
    };
    let mut resources = json!({"pact_slots":{"current":1,"max":1}});
    for slot in 1..=6 {
        resources[format!("spell_slots_{slot}")] = json!({"current":1,"max":1});
    }
    let economy = json!({"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0});
    let state = json!({
        "sessionCode":"BURSTS","ruleset_id":"dnd_5e_2014","ruleset_version":"2014.1.0",
        "enabled_house_rules":["skazanie:2014-preview-legacy-catalogs-v1"],
        "partyMemberIds":["caster"],"activePlayerId":"caster",
        "players":[{"id":"caster","character":"Зоя","characterClass":class,"level":level,"x":1,"y":3,
            "hp":120,"maxHp":120,"armor":12,"speed":30,"proficiency":4,
            "abilities":{"str":10,"dex":10,"con":12,"int":18,"wis":18,"cha":18},
            "inventory":[{"id":"bag","catalog_id":"srd_5_2_1:component-pouch","quantity":1},
                {"id":"arrows","catalog_id":"srd_5_2_1:arrows-20","quantity":1}],
            "knownSpellIds":[id],"preparedSpellIds":[id]}],
        "enemies":[foe("a",2,3),foe("b",3,3),foe("out",0,6)],
        "scene":{"turn":1,"cells":cells,"location_id":"hall"},
        "mechanics":{"resources":{"caster":resources},"combat":{"active":true,"round":1,"active_index":0,
            "initiative":[{"actor_id":"caster","total":20},{"actor_id":"a","total":10},{"actor_id":"b","total":8}],
            "action_economy":{"caster":economy,"a":economy,"b":economy}}}
    });
    state
}

fn aim(id: &str, x: f64, y: f64) -> Value {
    json!({"command_type":"CastSpell","actor_id":"caster","spell_id":id,
        "command_id":"metric","server_authoritative":true,"slot_level":2,
        "to":{"x":x.round() as i64,"y":y.round() as i64},
        "combat_point":{"x":x*1.524,"z":y*1.524}})
}

fn step(state: &Value, cmd: Value, saves: &[i64]) -> Result<(Value, Vec<Value>), Halt> {
    let initial = normalize_campaign_state(state)?;
    let mut dice = ServiceDice::new(DiceService::deterministic(
        Rolls(saves.to_vec().into_iter()),
        "bursts",
    ));
    let ctx = Context::from_json(&json!({"serverAuthoritativeCombat":true,"isAdmin":true}));
    let mut ids = sequence_uuids("bursts");
    let Outcome::Committed(result) =
        api::resolve_command(&cmd, &initial, &mut dice, &ctx, &mut ids)?
    else {
        panic!("неожиданный запрос реакции {cmd}")
    };
    let after = replay_events(&initial, &result.events)?;
    let history: Vec<Value> =
        serde_json::from_slice(&serde_json::to_vec(&result.events).unwrap()).unwrap();
    assert_eq!(after, replay_events(&initial, &history)?);
    Ok((after, history))
}

#[test]
fn rejects_before_rolling_and_checks_the_real_endpoint() {
    let id = "snilloc-s-snowball-swarm";
    let mut start = battle(id);
    let mut bad = aim(id, 5.25, 3.0);
    bad["to"]["x"] = json!(4);
    assert_eq!(
        step(&start, bad, &[]).unwrap_err().code(),
        Some("INVALID_COMBAT_POINT")
    );
    step(&start, aim(id, 19.0, 3.0), &[]).unwrap();
    assert_eq!(
        step(&start, aim(id, 19.01, 3.0), &[]).unwrap_err().code(),
        Some("TARGET_OUT_OF_RANGE")
    );
    start["scene"]["cells"][3 * 35 + 5]["revealed"] = json!(false);
    assert_eq!(
        step(&start, aim(id, 5.25, 3.0), &[]).unwrap_err().code(),
        Some("TARGET_NOT_VISIBLE")
    );
    start["scene"]["cells"][3 * 35 + 4]["type"] = json!("wall");
    assert_eq!(
        step(&start, aim(id, 6.1, 3.0), &[]).unwrap_err().code(),
        Some("TRAJECTORY_BLOCKED")
    );
}

#[test]
fn exact_radius_and_teleport_survive_replay() {
    let id = "snilloc-s-snowball-swarm";
    let mut start = battle(id);
    start["mechanics"]["positions"]["b"] =
        json!({"x":3,"y":3,"combat_point":{"x":3.2*1.524,"z":3.0*1.524}});
    for (x, hp) in [(4.2, 102), (4.21, 120)] {
        let (after, _) = step(&start, aim(id, x, 3.0), &[1]).unwrap();
        assert_eq!(after["enemies"][1]["hp"], hp);
    }
    let id = "misty-step";
    let cmd = aim(id, 5.29, 3.1);
    let (after, _) = step(&battle(id), cmd.clone(), &[]).unwrap();
    assert_eq!(
        after["mechanics"]["positions"]["caster"]["combat_point"],
        cmd["combat_point"]
    );
}

#[test]
fn same_anchor_distinct_ray_and_cone_directions() {
    for id in ["aganazzar-s-scorcher", "frost-fingers"] {
        let mut start = battle(id);
        start["enemies"][0]["x"] = json!(3);
        start["enemies"][0]["y"] = json!(4);
        start["enemies"][1]["y"] = json!(2);
        for (z, hit) in [(3.4, 0), (2.6, 1)] {
            let (after, _) = step(&start, aim(id, 2.0, z), &[1]).unwrap();
            assert!(after["enemies"][hit]["hp"].as_i64().unwrap() < 120, "{id}");
            assert_eq!(after["enemies"][1 - hit]["hp"], 120, "{id}");
        }
    }
}
