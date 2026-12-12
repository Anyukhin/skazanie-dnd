//! Время мира в разборе (`appendTimeAdvance`, `appendScenarioKnightPresence`,
//! `appendWorldTimeConsequences`) против JS — задача Р4б.
//!
//! Эталон снимает `fixtures/gen-world-time.mjs`: блок замыканий 13119–13313
//! исполняется в области имён открытой копии движка. Синтетические состояния
//! лежат в эталоне целиком и сверяются всегда; состояния корпуса — по sha из
//! каталога `SK_CORPUS` (тест `#[ignore]`):
//!
//! ```text
//! SK_CORPUS=…/tmp/corpus-v1 cargo test -p sk-rules --test world_time -- --ignored
//! ```

use std::sync::LazyLock;

use serde_json::{json, Value};
use sk_core::{hash, js};
use sk_dice::{DiceService, SequenceRng};
use sk_rules::dice_record::ServiceDice;
use sk_rules::resolve::world_time::{world_time_consequences, TimeAdvanceOptions};

static DATA: LazyLock<Value> = LazyLock::new(|| serde_json::from_str(&std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures/world-time.json")).expect("эталон читается")).expect("эталон"));

fn options(raw: &Value) -> TimeAdvanceOptions {
    TimeAdvanceOptions {
        source_state: None,
        elapsed_seconds: raw.get("elapsedSeconds").and_then(Value::as_f64),
        policy_id: raw.get("policyId").and_then(Value::as_str).map(str::to_string),
    }
}

/// Итог случая: `None` — совпало, иначе текст расхождения.
fn check(case: &Value, state: &Value) -> Option<String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(SequenceRng::new(case["dice"].as_array().expect("кости").iter().filter_map(Value::as_i64).collect::<Vec<i64>>()), "roll"));
    let result = world_time_consequences(state, &case["command"], case.get("amount"), case.get("unit"), options(&case["options"]), &mut dice);
    match (result, case.get("throws")) {
        (Ok((events, rolls)), None) => {
            let actual = hash::sha256_hex(js::stringify(&json!({ "events": events, "rolls": rolls })));
            if actual == case["sha"].as_str().unwrap_or_default() {
                return None;
            }
            let types: Vec<&str> = events.iter().filter_map(|event| event["event_type"].as_str()).collect();
            Some(format!("JS {} / Rust {:?}", case["types"], types))
        }
        (Err(error), Some(message)) => (!error.to_string().contains(message.as_str().unwrap_or_default())).then(|| format!("отказ: JS {message} / Rust {error}")),
        (Ok(_), Some(message)) => Some(format!("JS бросает {message}, Rust нет")),
        (Err(error), None) => Some(format!("Rust бросает {error}")),
    }
}

fn run(filter: impl Fn(&Value) -> Option<Value>) -> (usize, Vec<String>) {
    let mut total = 0;
    let mut failures = Vec::new();
    for (index, case) in DATA["cases"].as_array().expect("случаи").iter().enumerate() {
        let Some(state) = filter(case) else { continue };
        total += 1;
        if let Some(failure) = check(case, &state) {
            failures.push(format!("#{index} {} {} {}: {failure}", case["feature"], case["amount"], case["unit"]));
        }
    }
    (total, failures)
}

#[test]
fn synthetic_states_match_js() {
    let (total, failures) = run(|case| case.get("synthetic").and_then(Value::as_u64).map(|index| DATA["synthetic"][index as usize].clone()));
    assert!(total >= 10, "синтетических случаев: {total}");
    assert!(failures.is_empty(), "{} из {total}:\n{}", failures.len(), failures.join("\n"));
}

#[test]
#[ignore = "читает состояния корпуса из SK_CORPUS"]
fn corpus_states_match_js() {
    let Ok(root) = std::env::var("SK_CORPUS") else { return };
    let (total, failures) = run(|case| {
        let hash = case.get("state_hash")?.as_str()?;
        let text = std::fs::read_to_string(format!("{root}/states/{hash}.json")).ok()?;
        serde_json::from_str(&text).ok()
    });
    assert!(failures.is_empty(), "{} из {total}:\n{}", failures.len(), failures.join("\n"));
    eprintln!("совпало {total} случаев корпуса");
}

fn rage_state(edition: &str) -> Value {
    json!({
        "ruleset_id": edition, "activePlayerId": "bran", "partyMemberIds": ["bran"],
        "players": [{ "id": "bran", "name": "Бран", "characterClass": "barbarian", "level": 7, "hp": 58, "maxHp": 68, "x": 0, "y": 0 }],
        "enemies": [{ "id": "enemy", "name": "Враг", "hp": 20, "maxHp": 20, "alive": true, "x": 1, "y": 0 }],
        "mechanics": {
            "world_time": { "elapsed_minutes": 5, "second_remainder": 3 },
            "combat": { "active": true, "round": 1, "active_index": 0, "initiative": [{ "actor_id": "bran" }, { "actor_id": "enemy" }],
                "action_economy": { "bran": { "action": true, "bonus_action": true } } }
        }
    })
}

fn advance(state: &Value, seconds: i64) -> Vec<Value> {
    let mut dice = ServiceDice::new(DiceService::deterministic(SequenceRng::new(vec![]), "time"));
    let command = json!({ "command_type": "AdvanceTime", "command_id": "advance", "actor_id": "bran" });
    world_time_consequences(state, &command, Some(&json!(seconds)), Some(&json!("second")), TimeAdvanceOptions::default(), &mut dice).expect("часы").0
}

fn raging(state: &Value) -> bool {
    state["mechanics"]["conditions"]["bran"].as_array().is_some_and(|list| list.iter().any(|entry| entry["id"] == "raging"))
}

#[test]
fn rage_has_a_world_clock_deadline_only_in_2014() {
    use sk_rules::context::{sequence_uuids, Context};
    use sk_rules::outcome::Outcome;
    use sk_rules::replay::replay_events;

    for edition in ["dnd_5e_2014", "srd_5_2_1"] {
        let state = rage_state(edition);
        let mut dice = ServiceDice::new(DiceService::deterministic(SequenceRng::new(vec![]), "rage"));
        let command = json!({ "command_type": "UseCombatAction", "action_id": "rage", "actor_id": "bran", "command_id": "test", "server_authoritative": true });
        let context = Context::from_json(&json!({ "allowedActorIds": ["bran"] }));
        let result = sk_rules::resolve::api::resolve_command(&command, &state, &mut dice, &context, &mut sequence_uuids("rage")).expect("Ярость");
        let Outcome::Committed(result) = result else { panic!("Ярость не требует реакции") };
        let active = replay_events(&state, &result.events).expect("активация");
        let condition = &active["mechanics"]["conditions"]["bran"][0];
        if edition == "dnd_5e_2014" {
            assert_eq!(condition["timing_version"], 2);
            assert_eq!(condition["started_at_seconds"], 303);
            assert_eq!(condition["expires_at_seconds"], 363);
        } else {
            assert!(condition.get("timing_version").is_none());
        }
        let before = replay_events(&active, &advance(&active, 59)).expect("до предела");
        assert!(raging(&before));
        let after = replay_events(&before, &advance(&before, 1)).expect("на пределе");
        assert_eq!(raging(&after), edition != "dnd_5e_2014");
    }
}

#[test]
fn legacy_rage_expires_only_on_a_new_step_covering_remaining_rounds() {
    use sk_rules::replay::replay_events;

    let old = [
        json!({ "event_type": "ConditionAdded", "actor_id": "bran", "target_ids": ["bran"], "payload": { "condition": "raging", "duration": "rounds:7", "effect_id": "rage:old" } }),
        json!({ "event_type": "TimeAdvanced", "event_schema_version": 2, "payload": { "clock_version": 2, "elapsed_seconds": 3600, "elapsed_minutes": 60 } }),
    ];
    let state = replay_events(&rage_state("dnd_5e_2014"), &old).expect("старый журнал");
    assert!(raging(&state));
    assert!(raging(&replay_events(&state, &advance(&state, 41)).unwrap()));
    let step = advance(&state, 42);
    let removed = step.iter().find(|event| event["event_type"] == "ConditionRemoved").expect("истекли семь раундов");
    assert_eq!(removed["target_ids"], json!(["bran"]));
    assert_eq!(removed["payload"]["effect_id"], "rage:old");
    assert!(!raging(&replay_events(&state, &step).unwrap()));
}
