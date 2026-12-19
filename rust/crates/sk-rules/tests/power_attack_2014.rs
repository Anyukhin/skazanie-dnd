//! Черты оружия 2014 через публичный Rules Engine.

use serde_json::{json, Value};
use sk_core::game;
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::preview_attack::{attack_forecast, ForecastOptions};
use sk_rules::replay::replay_events;
use sk_rules::resolve::{api, Resolved};

struct Fixed(i64);

impl Rng for Fixed {
    fn randint(&mut self, min: i64, max: i64) -> Result<i64, DiceError> {
        Ok(self.0.clamp(min, max))
    }
}

fn battle(feat: &str, weapon: &str) -> Value {
    let cells: Vec<_> = (0..60)
        .map(|i| json!({"x":i%10,"y":i/10,"type":"floor","revealed":true}))
        .collect();
    let economy = json!({"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0});
    json!({
        "sessionCode":"FIGHTER-PHB", "ruleset_id":"dnd_5e_2014", "partyMemberIds":["hero"],
        "players":[{"id":"hero","character":"Ира","characterClass":"fighter","level":3, "proficiency":2,"creationBenefits":{"feat":{"id":feat},"weapon_proficiencies":["simple","martial"]},
            "hp":20,"maxHp":80,"armor":14,"speed":25,"abilities":{"str":18,"dex":12,"con":14,"int":10,"wis":10,"cha":10},
            "inventory":[{"id":"weapon","type":"weapon","catalog_id":format!("srd_5_2_1:{weapon}"),"quantity":1,"equipped":true},{"id":"arrows","catalog_id":"srd_5_2_1:arrows-20","quantity":1}], "x":2,"y":2}],
        "enemies":[{"id":"foe","name":"Враг","hp":200,"maxHp":200,"armor":18,"speed":30,"x":3,"y":2,"alive":true,
            "abilities":{"str":8,"dex":8,"con":10,"int":10,"wis":10,"cha":10}}],
        "scene":{"turn":1,"title":"Площадь","location":"square","cells":cells},
        "mechanics":{"resources":{"hero":{"action_surge":{"current":1,"max":1},"second_wind":{"current":1,"max":1}}},
            "combat":{"active":true,"round":1,"active_index":0,"initiative":[{"actor_id":"hero","total":25},{"actor_id":"foe","total":15}],
            "action_economy":{"hero":economy,"foe":economy}}}
    })
}

fn attack() -> Value {
    json!({"command_type":"MakeAttack","actor_id":"hero","target_id":"foe","item_id":"weapon","command_id":"attack","server_authoritative":true})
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

fn power() -> Value {
    let mut command = attack();
    command["power_attack"] = json!(true);
    command
}
fn shot(state: &Value) -> Value {
    attack_forecast(
        state,
        "hero",
        "foe",
        ForecastOptions {
            item_id: Some(&json!("weapon")),
            ..Default::default()
        },
    )
    .unwrap()
    .unwrap()
}
fn payload(events: &[Value]) -> &Value {
    &events
        .iter()
        .find(|e| e["event_type"] == "AttackResolved")
        .unwrap()["payload"]
}
#[test]
fn optional_before_roll_and_flat_on_crit() {
    for (feat, weapon) in [
        ("great-weapon-master", "greatsword"),
        ("sharpshooter", "longbow"),
    ] {
        let start = battle(feat, weapon);
        let mut regular = start.clone();
        let mut powered = start.clone();
        let normal = step(&mut regular, attack(), 20);
        let bonus = step(&mut powered, power(), 20);
        assert_eq!(payload(&bonus)["power_attack_feat"], feat);
        assert_eq!(
            payload(&bonus)["modifier"].as_i64().unwrap() + 5,
            payload(&normal)["modifier"]
        );
        assert_eq!(
            regular["enemies"][0]["hp"].as_i64().unwrap() - 10,
            powered["enemies"][0]["hp"]
        );
        assert_eq!(shot(&start)["power_attack_feat"], feat);
        assert_eq!(powered, replay_events(&start, &bonus).unwrap());
    }
}

#[test]
fn requires_feat_weapon_training_and_edition() {
    for (feat, weapon) in [
        ("great-weapon-master", "longsword"),
        ("sharpshooter", "dagger"),
        ("great-weapon-master", "longbow"),
        ("actor", "greatsword"),
    ] {
        rejects(&battle(feat, weapon), power(), "POWER_ATTACK_UNAVAILABLE");
    }
    let mut state = battle("sharpshooter", "longbow");
    state["players"][0]["creationBenefits"]["weapon_proficiencies"] = json!(["simple"]);
    rejects(&state, power(), "POWER_ATTACK_UNAVAILABLE");
    state["players"][0]["creationBenefits"]["weapon_proficiencies"] = json!(["longbow"]);
    assert!(resolve(&state, &power(), 20).is_ok());
    state["ruleset_id"] = json!("dnd_5e_2024");
    rejects(&state, power(), "POWER_ATTACK_UNAVAILABLE");
}

#[test]
fn melee_crit_allows_one_bonus_strike() {
    let mut state = battle("great-weapon-master", "longsword");
    let mut bonus = attack();
    bonus["great_weapon_bonus"] = json!(true);
    bonus["command_id"] = json!("follow");
    rejects(&state, bonus.clone(), "GREAT_WEAPON_BONUS_UNAVAILABLE");
    step(&mut state, attack(), 20);
    assert_eq!(shot(&state)["great_weapon_bonus_available"], true);
    step(&mut state, bonus.clone(), 20);
    assert_eq!(
        game::combat(&state)["action_economy"]["hero"]["bonus_action"],
        false
    );
    rejects(&state, bonus, "BONUS_ACTION_SPENT");
}

#[test]
fn ranged_attacks_ignore_partial_cover_and_long_range_but_not_walls() {
    for (feature, bonus) in [("crate", 2), ("pillar", 5)] {
        let mut state = battle("sharpshooter", "shortbow");
        state["scene"]["cells"] = json!((0..180)
            .map(|i| json!({"x":i%30,"y":i/30,"type":"floor","revealed":true}))
            .collect::<Vec<_>>());
        state["scene"]["cells"][65]["feature"] = json!(feature);
        state["enemies"][0]["x"] = json!(23);
        let mut ordinary = state.clone();
        ordinary["players"][0]["creationBenefits"]["feat"] = Value::Null;
        let normal = shot(&ordinary);
        assert_eq!(normal["cover_bonus"], bonus, "{normal}");
        assert_eq!(normal["disadvantage"], true);
        let special = shot(&state);
        assert_eq!(special["cover_bonus"], 0);
        assert_eq!(special["disadvantage"], false);
        let result = resolve(&state, &attack(), 17).unwrap();
        assert_eq!(
            payload(&result.events)["armor_class"],
            special["armor_class"]
        );
        assert_eq!(payload(&result.events)["hit"], true);
        state["scene"]["cells"][65]["type"] = json!("wall");
        state["scene"]["cells"][65]["feature"] = Value::Null;
        assert_eq!(shot(&state)["in_range"], false);
        rejects(&state, power(), "TRAJECTORY_BLOCKED");
    }
}

#[test]
fn reducing_to_zero_unlocks_bonus_but_a_normal_hit_does_not() {
    for (hp, allowed) in [(1, true), (100, false)] {
        let mut state = battle("great-weapon-master", "greatsword");
        state["enemies"][0]["hp"] = json!(hp);
        let mut other = state["enemies"][0].clone();
        other["id"] = json!("other");
        other["x"] = json!(2);
        other["y"] = json!(3);
        state["enemies"].as_array_mut().unwrap().push(other);
        let events = step(&mut state, attack(), 18);
        assert_eq!(payload(&events)["great_weapon_trigger"] == true, allowed);
        let mut bonus = power();
        bonus["target_id"] = json!("other");
        bonus["great_weapon_bonus"] = json!(true);
        bonus["command_id"] = json!("other-hit");
        if allowed {
            step(&mut state, bonus, 19);
        } else {
            rejects(&state, bonus, "GREAT_WEAPON_BONUS_UNAVAILABLE");
        }
    }
}

#[test]
fn thrown_melee_weapon_has_only_passive_benefits() {
    let mut state = battle("sharpshooter", "dagger");
    state["enemies"][0]["x"] = json!(9);
    state["scene"]["cells"][25]["feature"] = json!("crate");
    let mut command = attack();
    command["attack_mode"] = json!("thrown");
    let result = resolve(&state, &command, 17).unwrap();
    let hit = payload(&result.events);
    assert_eq!(hit["armor_class"], 18);
    assert_eq!(hit["long_range"], true);
    assert_eq!(hit["hit"], true);
    command["power_attack"] = json!(true);
    rejects(&state, command, "POWER_ATTACK_UNAVAILABLE");
}

#[test]
fn penalty_can_turn_a_normal_hit_into_a_miss() {
    let state = battle("great-weapon-master", "greatsword");
    let plain = resolve(&state, &attack(), 14).unwrap();
    let powered = resolve(&state, &power(), 14).unwrap();
    assert_eq!(payload(&plain.events)["hit"], true);
    assert_eq!(payload(&powered.events)["hit"], false);
    assert!(!powered
        .events
        .iter()
        .any(|e| e["event_type"] == "DamageApplied"));
}
