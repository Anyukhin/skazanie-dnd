use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_items::item_catalog::materialize_catalog_item;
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
    let abilities = json!({"str":14,"dex":12,"con":12,"int":16,"wis":16,"cha":16});
    json!({
        "sessionCode":"PHB-ITEMS", "ruleset_id":"dnd_5e_2014", "engine_mode":"enforce",
        "enabled_house_rules":["skazanie:2014-preview-legacy-catalogs-v1"],
        "partyMemberIds":["hero"], "activePlayerId":"hero",
        "players":[{"id":"hero", "character":"Лиона", "characterClass":"druid", "level":5,
            "hp":30,"maxHp":36,"armor":14,"speed":30,"abilities":abilities,"x":1,"y":1,
            "inventory":[pouch],"knownSpellIds":["goodberry"],"preparedSpellIds":["goodberry"]}],
        "enemies":[{"id":"foe","name":"Дозорный","hp":70,"maxHp":70,"alive":true,"armor":14,
            "speed":30,"abilities":abilities,"x":3,"y":1}],
        "scene":{"title":"Проверка предметов","location":"Тропа","turn":1,"cells":cells},
        "mechanics":{
            "resources":{"hero":{"spell_slots_1":{"current":4,"max":4},"spell_slots_2":{"current":2,"max":2}}},
            "combat":{"active":true,"round":1,"active_index":0,"initiative":[{"actor_id":"hero","total":18}],
                "action_economy":{"hero":{"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0}}}
        }
    })
}

fn resolve(state: &Value, fields: Value) -> Result<(Value, Vec<Value>), Halt> {
    let state = normalize_campaign_state(state)?;
    let command = sk_core::js::spread(
        &json!({
            "actor_id":"hero", "command_id":"test-action", "server_authoritative":true
        }),
        fields,
    );
    let mut random = ServiceDice::new(DiceService::deterministic(Rolls(10), "phb-items"));
    let context = Context::from_json(&json!({"serverAuthoritativeCombat":true,"allowedActorIds":["hero","friend"]}));
    let mut uuids = sequence_uuids(command["command_id"].as_str().unwrap());
    let Outcome::Committed(result) = api::resolve_command(&command, &state, &mut random, &context, &mut uuids)? else {
        panic!("неожиданное окно реакции");
    };
    Ok((replay_events(&state, &result.events)?, result.events))
}

fn next_turn(state: &Value) -> Value {
    let turn = |state: &Value, kind: &str| {
        apply_game_event(
            state,
            &json!({
                "event_type":kind, "event_id":format!("next-{kind}"), "actor_id":"hero", "target_ids":["hero"],
                "payload":{"active_index":0,"round":2}
            }),
        )
        .unwrap()
    };
    turn(&turn(state, "TurnEnded"), "TurnStarted")
}

fn cast() -> Value {
    json!({"command_type":"CastSpell","spell_id":"goodberry","slot_level":1,"target_id":"hero"})
}

fn advance(state: &Value, seconds: i64) -> Value {
    apply_game_event(
        state,
        &json!({"event_type":"TimeAdvanced","event_id":format!("time-{seconds}"),
        "payload":{"clock_version":2,"elapsed_seconds":seconds}}),
    )
    .unwrap()
}

fn eat(item: &Value) -> Value {
    json!({"command_type":"UseItem","item_id":item["id"],"command_id":"eat"})
}

#[test]
fn cast_then_eat_costs_two_actions_and_never_rolls_or_douses() {
    let input = encounter();
    let (state, events) = resolve(&input, cast()).unwrap();
    assert_eq!(state, replay_events(&normalize_campaign_state(&input).unwrap(), &events).unwrap());
    assert_eq!(state["mechanics"]["resources"]["hero"]["spell_slots_1"]["current"], 3);
    assert_eq!(state["players"][0]["hp"], 30);
    let berry = &state["players"][0]["inventory"][1];
    assert_eq!(berry["quantity"], 10);
    assert_eq!(berry["sellable"], false);
    let menu = sk_items::item_catalog::item_viewer_capabilities(Some(berry), "dnd_5e_2014").unwrap();
    assert_eq!(menu["use"]["action_type"], "action");
    assert_eq!(menu["use"]["target"], "self");
    assert_eq!(resolve(&state, eat(berry)).unwrap_err().code(), Some("ACTION_SPENT"));
    let (after, events) = resolve(&next_turn(&state), eat(berry)).unwrap();
    assert_eq!(after["players"][0]["hp"], 31);
    assert_eq!(after["players"][0]["inventory"][1]["quantity"], 9);
    assert_eq!(after["mechanics"]["combat"]["action_economy"]["hero"]["action"], false);
    assert_eq!(resolve(&after, eat(berry)).unwrap_err().code(), Some("ACTION_SPENT"));
    assert!(!events
        .iter()
        .any(|e| e["event_type"] == "DieRolled" || e["event_type"] == "ConditionRemoved"));
}

#[test]
fn expiry_is_exact_and_nutrition_starts_at_consumption() {
    let mut input = encounter();
    input["mechanics"]["combat"] = json!({"active":false});
    input["mechanics"]["world_time"] = json!({"elapsed_minutes":12,"second_remainder":3.5});
    input["players"][0]["hp"] = json!(36);
    let (state, _) = resolve(&input, sk_core::js::spread(&cast(), json!({"spell_option":"2"}))).unwrap();
    let berry = &state["players"][0]["inventory"][1];
    assert_eq!(berry["quantity"], 2);
    let (after, _) = resolve(&advance(&state, 86399), eat(berry)).unwrap();
    assert_eq!(after["players"][0]["hp"], 36);
    let expired = advance(&after, 1);
    assert_eq!(expired["players"][0]["inventory"].as_array().unwrap().len(), 1);
    assert_eq!(resolve(&expired, eat(berry)).unwrap_err().code(), Some("ITEM_NOT_FOUND"));
    let expired = apply_game_event(
        &expired,
        &json!({"event_type":"RestCompleted","event_id":"rest",
        "target_ids":["hero"], "actor_id":"hero","payload":{"kind":"long"}}),
    )
    .unwrap();
    assert_eq!(expired["mechanics"]["conditions"]["hero"][0]["id"], "well-fed");
    assert!(advance(&expired, 86399)["mechanics"]["conditions"]["hero"].as_array().unwrap().is_empty());
}

#[test]
fn transferred_batches_keep_their_own_deadlines() {
    let mut input = encounter();
    input["mechanics"]["combat"] = json!({"active":false});
    input["partyMemberIds"] = json!(["hero", "friend"]);
    let friend = sk_core::js::spread(&input["players"][0], json!({"id":"friend","x":2,"inventory":[]}));
    input["players"].as_array_mut().unwrap().push(friend);
    let mut state = input;
    for id in ["one", "two"] {
        let (created, _) = resolve(&state, sk_core::js::spread(&cast(), json!({"command_id":id,"spell_option":"1"}))).unwrap();
        let berry = &created["players"][0]["inventory"][1];
        assert!(resolve(&created, sk_core::js::spread(&eat(berry), json!({"target_id":"friend"}))).is_err());
        let (given, _) = resolve(
            &created,
            json!({"command_type":"TransferItem","recipient_id":"friend",
            "item_id":berry["id"],"quantity":1,"command_id":format!("give-{id}")}),
        )
        .unwrap();
        state = advance(&given, 1);
    }
    assert_eq!(state["players"][1]["inventory"].as_array().unwrap().len(), 2);
    assert_eq!(state["players"][1]["inventory"][0]["sellable"], false);
    let state = advance(&state, 86398);
    assert_eq!(state["players"][1]["inventory"].as_array().unwrap().len(), 1);
    let use_it = eat(&state["players"][1]["inventory"][0]);
    let (after, _) = resolve(&state, sk_core::js::spread(&use_it, json!({"actor_id":"friend"}))).unwrap();
    assert_eq!(after["players"][1]["hp"], 31);
    assert!(after["players"][1]["inventory"].as_array().unwrap().is_empty());
}

#[test]
fn unsupported_edition_and_invalid_count_are_rejected() {
    let mut state = encounter();
    for option in ["0", "11"] {
        assert_eq!(
            resolve(&state, sk_core::js::spread(&cast(), json!({"spell_option":option})))
                .unwrap_err()
                .code(),
            Some("SPELL_OPTION_REQUIRED")
        );
    }
    state["ruleset_id"] = json!("srd_5_2_1");
    assert_eq!(resolve(&state, cast()).unwrap_err().code(), Some("MECHANICS_NOT_VERIFIED"));
}
