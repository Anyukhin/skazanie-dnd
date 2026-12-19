//! Предметные заклинания 2014 через разбор серверной команды и полное
//! применение событий. На входе повторов подменяем только состояние сцены.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_items::item_catalog::materialize_catalog_item;
use sk_rules::checks::saves::{check_disadvantage_condition_for, condition_attack_modifiers, AttackConditionOptions};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::{apply_game_event, replay_events};
use sk_rules::resolve::api;

struct Rolls(i64);

impl Rng for Rolls {
    fn randint(&mut self, _: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok(if maximum == 20 { self.0 } else { maximum })
    }
}

fn encounter() -> Value {
    let cells: Vec<_> = (0..60).map(|i| json!({"x":i%12,"y":i/12,"type":"floor","revealed":true})).collect();
    let pouch = materialize_catalog_item("srd_5_2_1:component-pouch", Some(&json!({"id":"pouch","quantity":1})));
    let item = sk_economy::item_instances::create_item_instance(Some(&json!({
        "catalogId":"srd_5_2_1:longsword","instanceId":"worn","quantity":1,"equipped":true,
        "owner":{"kind":"enemy","actor_id":"foe"},"origin":{"kind":"enemy_loadout","source_id":"spawn"}
    }))).unwrap();
    let abilities = json!({"str":14,"dex":12,"con":12,"int":16,"wis":16,"cha":16});
    json!({
        "sessionCode":"PHB-ITEMS", "ruleset_id":"dnd_5e_2014", "engine_mode":"enforce",
        "enabled_house_rules":["skazanie:2014-preview-legacy-catalogs-v1"],
        "partyMemberIds":["hero"], "activePlayerId":"hero",
        "players":[{"id":"hero", "character":"Лиона", "characterClass":"druid", "level":5,
            "hp":30,"maxHp":36,"armor":14,"speed":30,"abilities":abilities,"x":1,"y":1,
            "inventory":[pouch],"knownSpellIds":["heat-metal","goodberry"],"preparedSpellIds":["heat-metal","goodberry"]}],
        "enemies":[{"id":"foe","name":"Дозорный","hp":70,"maxHp":70,"alive":true,"armor":14,
            "speed":30,"abilities":abilities,"x":3,"y":1,"loadout":{"schema_version":1,"items":[item]}}],
        "scene":{"title":"Проверка предметов","location":"Тропа","turn":1,"cells":cells},
        "mechanics":{
            "resources":{"hero":{"spell_slots_1":{"current":4,"max":4},"spell_slots_2":{"current":2,"max":2}}},
            "combat":{"active":true,"round":1,"active_index":0,"initiative":[{"actor_id":"hero","total":18}],
                "action_economy":{"hero":{"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0}}}
        }
    })
}

fn resolve(state: &Value, fields: Value, d20: i64) -> Result<(Value, Vec<Value>), Halt> {
    let state = normalize_campaign_state(state)?;
    let command = sk_core::js::spread(&json!({
        "actor_id":"hero", "command_id":"test-action", "server_authoritative":true
    }), fields);
    let mut random = ServiceDice::new(DiceService::deterministic(Rolls(d20), "phb-items"));
    let context = Context::from_json(&json!({"serverAuthoritativeCombat":true,"allowedActorIds":["hero"]}));
    let mut uuids = sequence_uuids("phb-items");
    let Outcome::Committed(result) = api::resolve_command(&command, &state, &mut random, &context, &mut uuids)? else {
        panic!("неожиданное окно реакции");
    };
    Ok((replay_events(&state, &result.events)?, result.events))
}

fn heat() -> Value {
    json!({"command_type":"CastSpell","spell_id":"heat-metal","slot_level":2,"target_id":"foe"})
}

fn repeat() -> Value {
    json!({"command_type":"UseCombatAction","action_id":"heat-metal-repeat","command_id":"again"})
}

fn next_turn(state: &Value) -> Value {
    let turn = |state: &Value, kind: &str| apply_game_event(state, &json!({
        "event_type":kind, "event_id":format!("next-{kind}"), "actor_id":"hero", "target_ids":["hero"],
        "payload":{"active_index":0,"round":2}
    })).unwrap();
    turn(&turn(state, "TurnEnded"), "TurnStarted")
}

#[test]
fn saved_holder_keeps_weapon_but_has_disadvantage_until_casters_next_turn() {
    let (after, events) = resolve(&encounter(), heat(), 20).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 54);
    assert_eq!(after["enemies"][0]["loadout"]["items"][0]["quantity"], 1);
    let save = events.iter().find(|event| event["event_type"] == "SpellSavingThrowResolved").unwrap();
    assert_eq!(save["payload"]["saved"], true);
    let disadvantage = |state: &Value| {
        condition_attack_modifiers(state, "foe", "hero", AttackConditionOptions::default())
            .disadvantage.iter().any(|entry| entry == "attacker:heat-metal-disadvantage")
    };
    assert!(disadvantage(&after));
    assert_eq!(check_disadvantage_condition_for(&after, "foe", Some(&json!("str"))).as_deref(), Some("heat-metal-disadvantage"));
    let next = next_turn(&after);
    assert!(!disadvantage(&next));
    assert_eq!(check_disadvantage_condition_for(&next, "foe", Some(&json!("str"))), None);
    let (ended, _) = resolve(&next, repeat(), 1).unwrap();
    assert_eq!(ended["enemies"][0]["hp"], 38);
    assert!(ended["enemies"][0]["loadout"]["items"].as_array().unwrap().is_empty());
    assert!(ended["mechanics"]["concentration"]["hero"].is_null());
}

#[test]
fn heat_is_bound_to_original_instance_wearer_and_live_concentration() {
    let (after, _) = resolve(&encounter(), heat(), 20).unwrap();
    let next = next_turn(&after);
    for change in ["removed", "unequipped", "replaced", "owner", "expired", "concentration", "legacy"] {
        let mut state = next.clone();
        let entry = &mut state["enemies"][0]["loadout"]["items"][0];
        match change {
            "removed" => state["enemies"][0]["loadout"]["items"] = json!([]),
            "unequipped" => entry["equipped"] = json!(false),
            "replaced" => entry["item_instance_id"] = json!("another"),
            "owner" => entry["owner"]["actor_id"] = json!("other"),
            "expired" => state["mechanics"]["world_time"]["elapsed_minutes"] = json!(1),
            "concentration" => state["mechanics"]["concentration"]["hero"]["effect_id"] = json!("other:1"),
            "legacy" => state["mechanics"]["conditions"]["foe"] = json!([]),
            _ => unreachable!(),
        }
        let error = resolve(&state, repeat(), 20).unwrap_err();
        assert_eq!(error.code(), Some("HEAT_METAL_NOT_ACTIVE"), "{change}: {error}");
    }
}

#[test]
fn previous_edition_does_not_acquire_phb_item_binding() {
    let mut state = encounter();
    state["ruleset_id"] = json!("srd_5_2_1");
    state["enemies"][0]["loadout"]["items"] = json!([]);
    let (after, events) = resolve(&state, heat(), 20).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 54);
    assert!(!events.iter().any(|e| e["event_type"] == "SpellSavingThrowResolved" || e["event_type"] == "ConditionAdded"));
}
