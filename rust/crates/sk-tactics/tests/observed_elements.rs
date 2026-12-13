//! Автотактика заклинателей 2014. Убираем список иммунитетов из входа
//! планировщика. Попадание и следующий ход проводим через движок и replay.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;
use sk_tactics::party_tactics::plan_hero_combat_command;

struct Rolls;

impl Rng for Rolls {
    fn randint(&mut self, _: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok(if maximum == 20 { 15 } else { 3 })
    }
}

fn battle(class: &str, level: i64, spells: &[&str], immunities: &[&str]) -> Value {
    let cells: Vec<_> = (0..36).map(|i| json!({"x":i%12,"y":i/12,"type":"floor","revealed":true})).collect();
    let economy = json!({"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0});
    normalize_campaign_state(&json!({
        "sessionCode":"ELEMENTS", "ruleset_id":"dnd_5e_2014",
        "enabled_house_rules":["skazanie:2014-preview-legacy-catalogs-v1"],
        "partyMemberIds":["mage"],
        "players":[{"id":"mage","characterClass":class,"level":level,"x":1,"y":1,
            "hp":40,"maxHp":40,"armor":12,"speed":30,"proficiency":3,
            "abilities":{"str":10,"dex":12,"con":14,"int":18,"wis":10,"cha":16},
            "inventory":[{"id":"diamond","catalog_id":"srd_5_2_1:diamond-50gp","quantity":1}],
            "knownSpellIds":spells,"preparedSpellIds":spells}],
        "enemies":[{"id":"foe","hp":90,"maxHp":90,"armor":13,"speed":30,"alive":true,
            "x":8,"y":1,"damage_immunities":immunities}],
        "scene":{"turn":1,"cells":cells},
        "mechanics":{
            "resources":{"mage":{"spell_slots_1":{"current":2,"max":2}}},
            "combat":{"active":true,"round":1,"active_index":0,
                "initiative":[{"actor_id":"mage","total":20},{"actor_id":"foe","total":10}],
                "action_economy":{"mage":economy,"foe":economy}
            }
        }
    })).unwrap()
}

fn plan(state: &Value) -> Value {
    let mut view = state.clone();
    for enemy in view["enemies"].as_array_mut().unwrap() {
        enemy.as_object_mut().unwrap().shift_remove("damage_immunities");
    }
    plan_hero_combat_command(&view, "mage").unwrap().command
}

fn execute(state: &Value, command: Value) -> Value {
    let actor = &command["actor_id"];
    let context = Context::from_json(&json!({"serverAuthoritativeCombat":true,"allowedActorIds":[actor],"isNpcScheduler":actor=="foe"}));
    let mut dice = ServiceDice::new(DiceService::deterministic(Rolls, "elements"));
    let mut ids = sequence_uuids("elements");
    let result = api::resolve_command(&command, state, &mut dice, &context, &mut ids).unwrap().into_resolved();
    replay_events(state, &result.events).unwrap()
}

fn next_round(state: &Value) -> Value {
    let end = |id| json!({"command_type":"EndTurn","actor_id":id,"server_authoritative":true});
    execute(&execute(state, end("mage")), end("foe"))
}

#[test]
fn observed_acid_changes_the_next_orb_without_access_to_the_stat_block() {
    let start = battle("wizard", 1, &["chromatic-orb"], &["acid"]);
    let mut missing = start.clone();
    missing["players"][0]["inventory"] = json!([]);
    assert_ne!(plan(&missing)["spell_id"], "chromatic-orb");
    let first = plan(&start);
    assert_eq!(first["spell_option"], "acid", "{first}");
    let hit = execute(&start, first);
    assert_eq!(hit["enemies"][0]["hp"], 90);
    assert_eq!(hit["mechanics"]["resources"]["mage"]["spell_slots_1"]["current"], 1);
    let again = next_round(&hit);
    let second = plan(&again);
    assert_eq!(second["spell_option"], "cold", "{second}");
    let after = execute(&again, second);
    assert_eq!(after["enemies"][0]["hp"], 81);
    assert_eq!(after["mechanics"]["resources"]["mage"]["spell_slots_1"]["current"], 0);
    assert_ne!(plan(&next_round(&after))["spell_id"], "chromatic-orb");
}

#[test]
fn observed_fire_changes_the_cantrip_and_cold_immunity_does_not_cancel_slowing() {
    let start = battle("wizard", 5, &["fire-bolt","ray-of-frost"], &["fire","cold"]);
    let first = plan(&start);
    assert_eq!(first["spell_id"], "fire-bolt", "{first}");
    let second = next_round(&execute(&start, first));
    let ray = plan(&second);
    assert_eq!(ray["spell_id"], "ray-of-frost", "{ray}");
    let hit = execute(&second, ray);
    assert_eq!(hit["enemies"][0]["hp"], 90);
    let speed = |state: &Value| sk_rules::speed::effective_speed_feet(state, &state["enemies"][0], "foe");
    assert_eq!(speed(&hit), 20);
    let third = next_round(&hit);
    assert_eq!(speed(&third), 30);
    let control = plan(&third);
    assert_eq!(control["spell_id"], "ray-of-frost", "{control}");
    assert_eq!(speed(&execute(&third, control)), 20);
}

#[test]
fn observed_fireball_still_hits_another_target_but_changes_to_force_when_only_the_immune_one_is_visible() {
    let mut start = battle("wizard", 5, &["fireball","magic-missile"], &["fire"]);
    start["players"][0]["inventory"] = json!([{"id":"pouch","catalog_id":"srd_5_2_1:component-pouch","quantity":1}]);
    start["mechanics"]["resources"]["mage"]["spell_slots_3"] = json!({"current":2,"max":2});
    let mut other = start["enemies"][0].clone();
    other["id"] = json!("other");
    other["x"] = json!(9);
    other["damage_immunities"] = json!([]);
    start["enemies"].as_array_mut().unwrap().push(other);
    start["mechanics"]["positions"]["other"] = json!({"x":9,"y":1});
    let fire = plan(&start);
    assert_eq!(fire["spell_id"], "fireball", "{fire}");
    let again = next_round(&execute(&start, fire));
    assert_eq!(again["enemies"][0]["hp"], 90);
    assert_eq!(again["enemies"][1]["hp"], 78);
    let area = plan(&again);
    assert_eq!(area["spell_id"], "fireball", "{area}");
    assert_eq!(execute(&again, area)["enemies"][1]["hp"], 66);
    let mut hidden = again;
    hidden["mechanics"]["conditions"]["other"] = json!([{"id":"invisible"}]);
    let missile = plan(&hidden);
    assert_eq!(missile["spell_id"], "magic-missile", "{missile}");
    assert_eq!(missile["target_id"], "foe");
    let slot = format!("spell_slots_{}", missile["slot_level"]);
    let next = execute(&hidden, missile);
    assert!(next["enemies"][0]["hp"].as_i64().unwrap() < 90);
    assert_eq!(next["mechanics"]["resources"]["mage"][&slot]["current"].as_i64().unwrap() + 1,
        hidden["mechanics"]["resources"]["mage"][&slot]["current"].as_i64().unwrap());
}

#[test]
fn observed_fire_saves_the_reaction_and_slot_on_the_second_rebuke() {
    let mut start = battle("warlock", 3, &["hellish-rebuke"], &["fire"]);
    start["mechanics"]["resources"]["mage"]["pact_slots"] = json!({"current":2,"max":2});
    start["enemies"][0]["x"] = json!(2);
    start["mechanics"]["positions"]["foe"]["x"] = json!(2);
    start["enemies"][0]["action_profiles"] = json!([{"id":"claw","kind":"melee","attack_modifier":5,
        "damage_type":"slashing","damage_expression":"1d6","range_feet":5}]);
    let hit = |state: &Value| {
        let turn = execute(state, json!({"command_type":"EndTurn","actor_id":"mage","server_authoritative":true}));
        execute(&turn, json!({"command_type":"MakeAttack","actor_id":"foe","target_id":"mage","action_id":"claw","server_authoritative":true}))
    };
    let first = hit(&start);
    let rebuke = plan(&first);
    assert_eq!(rebuke["action_id"], "cast:hellish-rebuke", "{rebuke}");
    let after = execute(&first, rebuke);
    assert_eq!(after["mechanics"]["resources"]["mage"]["pact_slots"]["current"], 1);
    let round = execute(&after, json!({"command_type":"EndTurn","actor_id":"foe","server_authoritative":true}));
    let again = hit(&round);
    let pass = plan(&again);
    assert_eq!(pass["action_id"], "decline-reaction", "{pass}");
    let end = execute(&again, pass);
    assert_eq!(end["mechanics"]["resources"]["mage"]["pact_slots"]["current"], 1);
    assert_eq!(end["mechanics"]["combat"]["action_economy"]["mage"]["reaction"], true);
}
