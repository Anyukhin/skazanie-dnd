//! Составной эпилог (план Асстохана, 5.3): `CompleteCampaign` с ключами
//! фактов эпилога записывает их в `CampaignCompleted`, комната читает текст
//! из журнала, и replay его не меняет. Команда без ключей — прежняя: в
//! событии нет нового поля, а комната показывает прежний текст развязки.
//!
//! Состояния «бой с Саргатом завершён» — из эталона `sk-scenario`
//! (`fixtures/campaign-scenario.json`), как у `scenario_ending_replay.rs`.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_director::campaign_lifecycle::authored_completed_epilogue;
use sk_director::scenario_epilogue::{scenario_campaign_epilogue, SCENARIO_EPILOGUE_KEY};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct NoRolls;

impl Rng for NoRolls {
    fn randint(&mut self, _minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        panic!("завершение кампании не бросает кости")
    }
}

fn fixture() -> Value {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../sk-scenario/fixtures/campaign-scenario.json");
    serde_json::from_str(&std::fs::read_to_string(&path).expect("эталон sk-scenario")).expect("JSON")
}

fn spread(base: &Value, patch: &Value) -> Value {
    let mut result = base.as_object().cloned().unwrap_or_default();
    for (key, value) in patch.as_object().into_iter().flatten() {
        result.insert(key.clone(), value.clone());
    }
    Value::Object(result)
}

/// Состояния логова после боя — по одному на развязку.
fn ready_states() -> Vec<(String, Value)> {
    let data = fixture();
    let bases = data["bases"].as_array().expect("основы");
    let mut states: Vec<(String, Value)> = Vec::new();
    for case in data["cases"].as_array().expect("случаи") {
        let ending = &case["out"]["ending"];
        let patch_keys: Vec<&String> = case["patch"].as_object().map(|patch| patch.keys().collect()).unwrap_or_default();
        if ending.is_null() || patch_keys.iter().any(|key| *key != "mechanics" && *key != "autonomy") {
            continue;
        }
        let id = ending["id"].as_str().expect("id развязки").to_string();
        if states.iter().any(|(known, _)| *known == id) {
            continue;
        }
        states.push((id, spread(&bases[case["base"].as_u64().expect("основа") as usize], &case["patch"])));
    }
    states
}

fn complete(state: &Value, command: &Value, label: &str) -> Vec<Value> {
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRolls, "complete"));
    let mut uuid = sequence_uuids("complete");
    let outcome = api::resolve_command(command, state, &mut dice, &Context::from_json(&json!({ "isDirector": true })), &mut uuid).unwrap_or_else(|error| panic!("{label}: {error}"));
    let Outcome::Committed(resolved) = outcome else { panic!("{label}: завершение не ждёт решения") };
    resolved.events
}

fn normalized(state: &Value) -> Value {
    sk_rules::normalize::normalize_campaign_state(state).expect("нормализация")
}

#[test]
fn composed_epilogue_is_recorded_and_survives_replay() {
    let states = ready_states();
    let mut texts = Vec::new();
    for (id, ready) in &states {
        let epilogue = scenario_campaign_epilogue(ready).unwrap_or_else(|| panic!("{id}: составной эпилог"));
        let command = json!({
            "command_type": "CompleteCampaign", "command_id": format!("composed-{id}"), "reason": "main_thread_resolved_at_climax",
            "epilogue": epilogue.text, "epilogue_fact_keys": epilogue.fact_keys,
        });
        let events = complete(ready, &command, id);
        let completed = events.iter().find(|event| event["event_type"] == "CampaignCompleted").unwrap_or_else(|| panic!("{id}: нет CampaignCompleted"));
        assert_eq!(completed["payload"]["epilogue"], json!(epilogue.text), "{id}");
        assert_eq!(completed["payload"]["epilogue_fact_keys"], json!(epilogue.fact_keys), "{id}");
        let replayed = normalized(&replay_events(ready, &events).expect("replay"));
        let lifecycle = &replayed["mechanics"]["campaign_lifecycle"];
        assert_eq!(lifecycle["epilogue"], json!(epilogue.text), "{id}");
        assert_eq!(lifecycle["epilogue_fact_keys"][0], SCENARIO_EPILOGUE_KEY, "{id}");
        assert_eq!(authored_completed_epilogue(&replayed).as_deref(), Some(epilogue.text.as_str()), "{id}: комната читает текст из журнала");
        // Второй replay того же журнала — тот же текст.
        let again = normalized(&replay_events(ready, &events).expect("replay"));
        assert_eq!(again["mechanics"]["campaign_lifecycle"], *lifecycle, "{id}");
        texts.push(epilogue.text);
    }
    assert_eq!(states.len(), 4, "все четыре развязки");
    texts.sort();
    texts.dedup();
    assert_eq!(texts.len(), 4, "у каждой развязки свой эпилог");
}

#[test]
fn old_completion_command_is_unchanged() {
    for (id, ready) in ready_states() {
        let old = list_epilogue(&id);
        let command = json!({ "command_type": "CompleteCampaign", "command_id": format!("old-{id}"), "reason": "main_thread_resolved_at_climax", "epilogue": old });
        let events = complete(&ready, &command, &id);
        let completed = events.iter().find(|event| event["event_type"] == "CampaignCompleted").expect("CampaignCompleted");
        assert!(completed["payload"].get("epilogue_fact_keys").is_none(), "{id}: старая команда — без нового поля");
        let replayed = normalized(&replay_events(&ready, &events).expect("replay"));
        assert_eq!(authored_completed_epilogue(&replayed).as_deref(), Some(old.as_str()), "{id}");
    }
}

#[test]
fn fact_keys_are_cleaned() {
    let (id, ready) = ready_states().into_iter().next().expect("развязка");
    let many: Vec<Value> = (0..80).map(|index| json!(format!("  key-{index} "))).chain([json!(""), json!(7)]).collect();
    let command = json!({ "command_type": "CompleteCampaign", "command_id": "keys", "epilogue": "Эпилог для проверки ключей фактов.", "epilogue_fact_keys": many });
    let events = complete(&ready, &command, &id);
    let keys = events.iter().find(|event| event["event_type"] == "CampaignCompleted").expect("CampaignCompleted")["payload"]["epilogue_fact_keys"].clone();
    let keys = keys.as_array().expect("ключи");
    assert_eq!(keys.len(), 64);
    assert_eq!(keys[0], "key-0");
    let not_list = json!({ "command_type": "CompleteCampaign", "command_id": "keys-2", "epilogue": "Эпилог для проверки ключей фактов.", "epilogue_fact_keys": "x" });
    let events = complete(&ready, &not_list, &id);
    assert_eq!(events.iter().find(|event| event["event_type"] == "CampaignCompleted").expect("CampaignCompleted")["payload"]["epilogue_fact_keys"], json!([]));
}

fn list_epilogue(id: &str) -> String {
    sk_scenario::campaign_scenario::list_campaign_scenarios()[0]["endings"]
        .as_array()
        .expect("развязки")
        .iter()
        .find(|entry| entry["id"] == id)
        .and_then(|entry| entry["epilogue"].as_str())
        .expect("прежний текст")
        .to_string()
}
