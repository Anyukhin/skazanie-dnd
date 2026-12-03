//! Внимание Саргата слышно (план Асстохана, 4.3) через Rules Engine: громкий
//! поступок под наблюдением дописывает запись ведущего и поднимает счёт при
//! replay; знак мира ставит только Режиссёр, один раз на порог, а слух знака
//! проходит проверку памяти мира. Эталона JS у правила нет — оно появилось на
//! Rust. Ответ HTTP, проекция и перезапуск — контракт
//! `test/attention-heard-api.test.mjs`.

use serde_json::{json, Value};
use sk_attention::attention_heard::{scenario_omen_commands, scenario_omen_due, scenario_omen_rumor_id, SCENARIO_LOUD_DEED_EVENT, SCENARIO_OMEN_EVENT};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct NoRolls;

impl Rng for NoRolls {
    fn randint(&mut self, _minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        panic!("громкий поступок и знак мира не бросают кости")
    }
}

/// Кампания Асстохана: отряд в `location_id`, счёт внимания `value`.
fn astohan(location_id: &str, value: i64) -> Value {
    let npc = |id: &str, name: &str, place: &str| json!({ "id": id, "name": name, "role": "житель", "location_id": place, "available": true, "public_summary": format!("{name} из этих мест.") });
    json!({
        "sessionCode": "ATTENTION", "campaign": "Охота на Саргата", "partyMemberIds": ["hero"], "activePlayerId": "hero",
        "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0",
        "campaignConcept": { "campaign_mode": "adventure", "arc": { "version": "skazanie:scenario-arc-v1", "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } },
        "players": [{ "id": "hero", "name": "Борен", "character": "Борен", "hp": 20, "maxHp": 20, "armor": 14, "x": 1, "y": 1 }],
        "enemies": [],
        "scene": { "turn": 1, "title": location_id, "location": location_id, "location_id": location_id },
        "social": { "npcs": [
            npc("astohan-toban", "Тобан", "astohan-redstone"),
            npc("redstone-villager", "Прохожий с корзиной", "astohan-redstone"),
            npc("astohan-lars", "Ларс", "astohan-mittlayd"),
            npc("mittlayd-villager", "Торговка рыбой", "astohan-mittlayd"),
            npc("watch-sergeant", "Сержант заставы", "astohan-ash-watch"),
            npc("watch-cook", "Кашевар", "astohan-ash-watch"),
        ] },
        "scenario_attention": { "value": value },
        "engine_mode": "enforce",
    })
}

fn director() -> Value {
    json!({ "isDirector": true, "allowedActorIds": ["hero"] })
}

fn hero() -> Value {
    json!({ "allowedActorIds": ["hero"] })
}

fn resolve(command: &Value, state: &Value, context: Value) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRolls, "attention"));
    let mut uuid = sequence_uuids("attention");
    match api::resolve_command(command, state, &mut dice, &Context::from_json(&context), &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => Err("команда не ждёт решения".into()),
        Err(error) => Err(error.to_string()),
    }
}

fn resolve_all(commands: &[Value], state: &Value, context: Value) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRolls, "attention"));
    let mut uuid = sequence_uuids("attention");
    let numbered: Vec<Value> = commands
        .iter()
        .enumerate()
        .map(|(index, command)| {
            let mut command = command.clone();
            command["command_id"] = json!(format!("omen-{}", index + 1));
            command
        })
        .collect();
    api::resolve_commands(&numbered, state, &mut dice, &Context::from_json(&context), false, &mut uuid).map(|plan| plan.events).map_err(|error| error.to_string())
}

fn events_of<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|event| event["event_type"] == kind).collect()
}

fn assault(npc_id: &str) -> Value {
    json!({ "command_type": "AssaultNpc", "command_id": format!("assault-{npc_id}"), "actor_id": "hero", "npc_id": npc_id })
}

#[test]
fn an_assault_where_the_party_is_watched_is_noticed_for_the_gm_and_replays() {
    let state = astohan("astohan-redstone", 0);
    let events = resolve(&assault("redstone-villager"), &state, hero()).expect("нападение проходит");
    let noticed = events_of(&events, SCENARIO_LOUD_DEED_EVENT);
    assert_eq!(noticed.len(), 1, "{events:#?}");
    assert_eq!(noticed[0]["visibility"], "gm_only", "внимание игроку не видно");
    assert_eq!(noticed[0]["payload"]["deed"], "violence");
    let witnesses = noticed[0]["payload"]["witness_ids"].as_array().cloned().unwrap_or_default();
    assert!(witnesses.contains(&json!("astohan-toban")) && witnesses.contains(&json!("redstone-villager")), "весть разнесут свидетель и сам избитый: {witnesses:?}");
    let after = replay_events(&state, &events).expect("replay");
    assert_eq!(after, replay_events(&state, &events).expect("replay повтором"), "replay детерминирован");
    assert_eq!(after["scenario_attention"]["value"], json!(1));
    assert_eq!(after["scenario_attention"]["history"][0]["reason"], json!("loud-violence"));

    // Там, где за отрядом не следят, нападение — только поступок летописи.
    let watch = astohan("astohan-ash-watch", 0);
    let quiet = resolve(&assault("watch-cook"), &watch, hero()).expect("нападение проходит");
    assert!(events_of(&quiet, SCENARIO_LOUD_DEED_EVENT).is_empty(), "{quiet:#?}");
    assert_eq!(replay_events(&watch, &quiet).expect("replay")["scenario_attention"]["value"], json!(0));
}

#[test]
fn old_events_without_the_record_replay_to_the_old_count() {
    // Журнал до этого правила: то же нападение без записи ведущего. Его replay
    // счёта не меняет — громкость читается только из новой записи.
    let state = astohan("astohan-redstone", 0);
    let events = resolve(&assault("redstone-villager"), &state, hero()).expect("нападение проходит");
    let old: Vec<Value> = events.into_iter().filter(|event| event["event_type"] != SCENARIO_LOUD_DEED_EVENT).collect();
    assert_eq!(replay_events(&state, &old).expect("replay")["scenario_attention"]["value"], json!(0));
}

#[test]
fn only_the_director_stages_an_omen_and_only_the_one_that_is_due() {
    let quiet = astohan("astohan-mittlayd", 1);
    let command = json!({ "command_type": "StageScenarioOmen", "command_id": "omen-1", "omen_id": "ash-whispers" });
    let due = astohan("astohan-mittlayd", 2);
    assert!(resolve(&command, &due, hero()).expect_err("игрок знак не ставит").contains("SCENARIO_STAGE_FORBIDDEN"));
    assert!(resolve(&command, &quiet, director()).expect_err("порог не достигнут").contains("SCENARIO_OMEN_NOT_DUE"));
    let wrong = json!({ "command_type": "StageScenarioOmen", "command_id": "omen-2", "omen_id": "port-watcher" });
    assert!(resolve(&wrong, &due, director()).expect_err("не тот знак").contains("SCENARIO_OMEN_NOT_DUE"));
}

#[test]
fn a_rumor_omen_is_heard_once_and_passes_world_memory_checks() {
    let state = astohan("astohan-mittlayd", 2);
    let commands = scenario_omen_commands(&state);
    let events = resolve_all(&commands, &state, director()).expect("знак ставится");
    let omen = events_of(&events, SCENARIO_OMEN_EVENT);
    assert_eq!(omen.len(), 1, "{events:#?}");
    assert_eq!(omen[0]["visibility"], "public", "знак — событие мира, его видит отряд");
    let shown = omen[0]["payload"].to_string();
    assert!(!shown.contains("\"at\"") && !shown.contains("value") && !shown.contains("watched"), "без числа и мест наблюдения: {shown}");
    assert!(omen[0]["payload"]["text"].as_str().is_some_and(|text| text.contains("огонёк")));
    assert_eq!(events_of(&events, "RumorRecorded").len(), 1, "слух — тем же путём, что молва");

    let after = replay_events(&state, &events).expect("replay");
    assert_eq!(after["scenario_attention"]["value"], json!(2), "знак счёт не двигает");
    let claims = after["worldMemory"]["epistemic_claims"].as_array().cloned().unwrap_or_default();
    let claim = claims.iter().find(|claim| claim["id"] == json!(scenario_omen_rumor_id("ash-whispers"))).unwrap_or_else(|| panic!("слух в памяти мира: {claims:#?}"));
    assert_eq!(claim["holder_entity_id"], "astohan-lars");
    assert_eq!(claim["kind"], "rumor");
    assert_eq!(scenario_omen_due(&after), None, "второй порог отмечен");
    assert!(scenario_omen_commands(&after).is_empty());
    let again = json!({ "command_type": "StageScenarioOmen", "command_id": "omen-again", "omen_id": "ash-whispers" });
    assert!(resolve(&again, &after, director()).expect_err("второй раз — нет").contains("SCENARIO_OMEN_NOT_DUE"));
}

#[test]
fn a_watcher_omen_puts_a_stranger_at_the_pier_who_knows_nothing() {
    let mut state = astohan("astohan-mittlayd", 4);
    state["scenario_attention"]["counted"] = json!(["omen:ash-whispers"]);
    // Незнакомец порога `stranger_at` уже приходил и раскрылся в другом месте.
    state["scenario_attention"]["stranger"] = json!({ "stage": "revealed", "location_id": "astohan-redstone" });
    let commands = scenario_omen_commands(&state);
    assert_eq!(commands, vec![json!({ "command_type": "StageScenarioOmen", "omen_id": "port-watcher" })]);
    let events = resolve_all(&commands, &state, director()).expect("чужак приходит");
    let profile = events_of(&events, "NpcSocialProfileUpserted");
    assert_eq!(profile.len(), 1, "{events:#?}");
    assert_eq!(profile[0]["payload"]["npc"]["id"], "astohan-ash-watcher");
    assert_eq!(profile[0]["payload"]["npc"]["known_fact_ids"], json!([]));
    let after = replay_events(&state, &events).expect("replay");
    let npcs = after["social"]["npcs"].as_array().cloned().unwrap_or_default();
    assert!(npcs.iter().any(|npc| npc["id"] == "astohan-ash-watcher"), "чужак в сцене");
    assert_eq!(scenario_omen_due(&after), None, "четвёртый порог отмечен");
    // Чужак живёт у своего причала: ушёл отряд — его в сцене нет, вернулся —
    // он снова там, и второго профиля знак не ставит.
    let present = |state: &Value| sk_npc_world::npc_positioning::present_scene_npcs(state).iter().any(|npc| npc["id"] == "astohan-ash-watcher");
    assert!(present(&after));
    let mut away = after.clone();
    away["scene"] = json!({ "turn": 2, "title": "astohan-redstone", "location": "astohan-redstone", "location_id": "astohan-redstone" });
    assert!(!present(&away), "чужак не идёт следом за отрядом");
    assert!(scenario_omen_commands(&away).is_empty());
    let mut back = away.clone();
    back["scene"] = after["scene"].clone();
    assert!(present(&back), "вернулись — чужак на месте");
    assert!(scenario_omen_commands(&back).is_empty(), "второго чужака нет");
}
