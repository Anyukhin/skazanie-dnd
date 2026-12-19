//! Повторный огненный шар с локальной карты не повторяет урон первого.
use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct Fixed;
impl Rng for Fixed {
    fn randint(&mut self, minimum: i64, _: i64) -> Result<i64, DiceError> {
        Ok(minimum)
    }
}

fn fixture(field: &str, mid: i64, precise: bool) -> (Value, Value) {
    let cells: Vec<_> = (0..63)
        .map(|i| json!({"x":mid-7+i%9,"y":mid-3+i/9,"type":"floor","revealed":true}))
        .collect();
    let mut state = json!({
        "sessionCode":"ASH","ruleset_id":"dnd_5e_2014","partyMemberIds":["caster"],
        "players":[{"id":"caster","x":mid-6,"y":mid,"characterClass":"wizard","level":12,
            "hp":100,"maxHp":100,"armor":12,"speed":30,"proficiency":4,
            "abilities":{"str":10,"dex":12,"con":12,"int":18,"wis":18,"cha":18},
            "inventory":[{"id":"pouch","catalog_id":"srd_5_2_1:component-pouch","component_pouch":true,"quantity":1}],
            "knownSpellIds":["fireball"],"preparedSpellIds":["fireball"]}],
        "enemies":[{"id":"guard","hp":90,"maxHp":100,"x":mid,"y":mid,"alive":true,"armor":16,"speed":30,"abilities":{"dex":12}}],
        "scene":{"turn":2,"location_id":"astohan-stormberg","cells":cells},
        "mechanics":{"resources":{"caster":{"spell_slots_3":{"current":1,"max":2}}},
            "world_scorches":[{"id":"first","world":{"x":1104,"z":224,"floor":0,"location_id":"astohan-stormberg"},"radius_feet":20}],
            "positions":{"caster":{"x":mid-6,"y":mid},"guard":{"x":mid,"y":mid}},
            "combat":{"active":true,"round":2,"active_index":0,"initiative":[{"actor_id":"caster","total":20},{"actor_id":"guard","total":10}],
            "action_economy":{"caster":{"action":true,"bonus_action":true,"reaction":true}}}}
    });
    if !field.is_empty() {
        state[field] = json!({"road_id":"road","positions":{},"enemies":[],"site":{"x":1104.0,"z":224.0,"floor":if field=="world_assault"{1}else{0},"assault_mid":mid}});
    }
    let mut cmd = json!({"command_type":"CastSpell","command_id":"second","actor_id":"caster","server_authoritative":true,"spell_id":"fireball","to":{"x":mid,"y":mid}});
    if precise {
        cmd["combat_point"] = json!({"x":mid as f64*1.524+0.31,"z":mid as f64*1.524-0.18});
    }
    (state, cmd)
}

fn cast(field: &str, mid: i64, precise: bool) -> (Value, Vec<Value>) {
    let (state, cmd) = fixture(field, mid, precise);
    execute(state, cmd)
}

fn execute(state: Value, cmd: Value) -> (Value, Vec<Value>) {
    let ctx = Context::from_json(
        &json!({"serverAuthoritativeCombat":true,"allowedActorIds":[cmd["actor_id"]],"isNpcScheduler":cmd["actor_id"]=="guard",
    "scenarioHostilityVoters":{"eligibleHeroIds":["caster"],"eligibleVoterIds":["owner"],"voterByHeroId":{"caster":"owner"}}}),
    );
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed, "ash"));
    let outcome =
        api::resolve_command(&cmd, &state, &mut dice, &ctx, &mut sequence_uuids("ash")).unwrap();
    (state, outcome.resolved().events.clone())
}

#[test]
fn second_blast_keeps_its_exact_world_point_and_floor_after_exit() {
    for (field, mid, level, finish, rule) in [
        (
            "world_assault",
            31,
            1,
            "WorldAssaultFinished",
            "skazanie:world-assault-v1",
        ),
        (
            "road_fight",
            13,
            0,
            "RoadFightFinished",
            "skazanie:road-fight-v1",
        ),
    ] {
        let (state, events) = cast(field, mid, true);
        let after = replay_events(&state, &events).unwrap();
        let scars = &after["mechanics"]["world_scorches"];
        assert_eq!(scars.as_array().unwrap().len(), 2);
        let trace = &scars[1];
        assert_eq!(trace["radius_feet"], 20);
        assert_eq!(trace["world"]["floor"], level);
        assert_eq!(trace["world"]["location_id"], "astohan-stormberg");
        assert!((trace["world"]["x"].as_f64().unwrap() - 1104.31).abs() < 1e-8);
        assert!((trace["world"]["z"].as_f64().unwrap() - 223.82).abs() < 1e-8);
        assert_eq!(after["enemies"][0]["hp"], 82);
        let event = events
            .iter()
            .find(|e| e["event_type"] == "SpellCast")
            .unwrap();
        assert_eq!(trace["id"], event["event_id"]);
        assert!(event["payload"].get("world_cast").is_none());
        let again = replay_events(&after, &[event.clone()]).unwrap();
        assert_eq!(&again["mechanics"]["world_scorches"], scars);
        let exit = json!({"event_type":finish,"event_id":"exit","payload":{"schema_version":1,"policy_id":rule,"road_id":"road","victory":true,"worlds":{}}});
        let outside = replay_events(&after, &[exit]).unwrap();
        assert!(outside.get(field).is_none());
        assert_eq!(&outside["mechanics"]["world_scorches"], scars);
    }
}

#[test]
fn no_retroactive_trace_on_old_events_and_no_world_trace_in_an_arena() {
    let (state, events) = cast("", 24, true);
    let arena = replay_events(&state, &events).unwrap();
    assert_eq!(
        arena["mechanics"]["world_scorches"],
        state["mechanics"]["world_scorches"]
    );
    let (state, mut events) = cast("world_assault", 24, false);
    let centered = replay_events(&state, &events).unwrap();
    assert_eq!(
        centered["mechanics"]["world_scorches"][1]["world"]["x"],
        1104.0
    );
    for e in &mut events {
        if e["event_type"] == "SpellCast" {
            let p = e["payload"].as_object_mut().unwrap();
            p.shift_remove("world_scorch_version");
            p.shift_remove("world_scorch_point");
        }
    }
    let old = replay_events(&state, &events).unwrap();
    assert_eq!(
        old["mechanics"]["world_scorches"],
        state["mechanics"]["world_scorches"]
    );
}

#[test]
fn combat_residents_share_damage_with_fighters_without_using_old_posts() {
    const FIGHTER: &str = "astohan-stormberg-palace-0-resident-4";
    const CIVILIAN: &str = "astohan-stormberg-palace-0-resident-6";
    for (field, mid) in [("world_assault", 24), ("road_fight", 13)] {
        for (spell, level, damage) in [
            ("fireball", 3, 8),
            ("shatter", 2, 3),
            ("circle-of-death", 6, 8),
        ] {
            let (mut state, mut cmd) = fixture(field, mid, true);
            state[field]["site"] = json!({"x":1099.5,"z":212.86,"floor":0});
            state["players"][0]["knownSpellIds"] = json!([spell]);
            state["players"][0]["preparedSpellIds"] = json!([spell]);
            state["players"][0]["inventory"].as_array_mut().unwrap().push(json!({"id":"pearl","catalog_id":"srd_5_2_1:material-circle-of-death-500gp","quantity":1}));
            state["mechanics"]["resources"]["caster"] =
                json!({(format!("spell_slots_{level}")):{"current":1,"max":1}});
            cmd["spell_id"] = json!(spell);
            state["enemies"][0]["origin"] = json!({"npc_id":FIGHTER});
            state["actors"] =
                json!([{"id":"old-ally","hp":30,"maxHp":30,"x":mid,"y":mid,"alive":true}]);
            state["social"] = json!({"npcs":[{"id":"stale","name":"Старый пост","available":true,"location_id":"astohan-stormberg","visibility":"party"}]});
            state["npc_world"] = json!({"placements":[{"npc_id":"stale","x":mid,"y":mid,"location_id":"astohan-stormberg"}]});
            let (before, events) = execute(state, cmd);
            let after = replay_events(&before, &events).unwrap();
            assert_eq!(after["enemies"][0]["hp"], 90 - damage, "{field} {spell}");
            assert_eq!(after["actors"][0]["hp"], 30);
            let hits: Vec<_> = events
                .iter()
                .filter(|e| e["event_type"] == "ResidentDamaged")
                .collect();
            assert_eq!(
                hits.iter()
                    .filter(|e| e["payload"]["target_id"] == CIVILIAN)
                    .count(),
                1,
                "{field} {spell}"
            );
            assert!(hits
                .iter()
                .all(|e| e["payload"]["target_id"] != FIGHTER && e["payload"]["amount"] == damage));
            assert!(!events
                .iter()
                .any(|e| e["payload"]["npc_id"] == "stale" || e["event_type"] == "CombatStarted"));
            assert_eq!(
                events
                    .iter()
                    .filter(|e| e["event_type"] == "ResourceSpent")
                    .count(),
                1
            );
            assert_eq!(
                events
                    .iter()
                    .filter(|e| e["event_type"] == "DieRolled"
                        && e["payload"]["purpose"] == format!("spell_damage:{spell}"))
                    .count(),
                1
            );
            assert_eq!(
                after["mechanics"]["resident_vitals"][CIVILIAN]["hp"],
                (4 - damage).max(0)
            );
            assert!(after["mechanics"]["resident_vitals"].get(FIGHTER).is_none());
        }
    }
}

#[test]
fn an_enemy_blast_harms_bystanders_without_charging_the_heroes() {
    let (mut state, mut cmd) = fixture("world_assault", 24, true);
    state["world_assault"]["site"] = json!({"x":1099.5,"z":212.86,"floor":0});
    state["mechanics"]["combat"]["active_index"] = json!(1);
    state["mechanics"]["combat"]["action_economy"]["guard"] =
        json!({"action":true,"reaction":true});
    state["enemies"][0]["spellcasting"] = json!({"ability":"int","caster_level":9,"save_dc":16,"spells":[{"id":"fireball","uses":1}],"components_not_required":["material","verbal","somatic"]});
    cmd["actor_id"] = json!("guard");
    let (before, events) = execute(state, cmd);
    let after = replay_events(&before, &events).unwrap();
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "ResidentDamaged" && e["payload"]["witness_ids"].is_array()));
    assert!(events
        .iter()
        .all(|e| e["event_type"] != "NpcAssaulted" && e["event_type"] != "PartyDecisionOpened"));
    assert!(after["law"]["crimes"].as_array().is_none_or(Vec::is_empty));
}
