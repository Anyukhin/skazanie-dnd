//! План Асстохана, 5.4 «Встречи по месту» через Rules Engine: `CreateEncounter`
//! в месте сценария с таблицей берёт состав из таблицы костями разбора,
//! встреча прихода — обещанный вариант, драконов нет нигде, кроме логова; без
//! сценария и в логове — прежняя сборка по теме байт в байт. Ответ HTTP,
//! повтор ключа и перезапуск — контракт `test/place-encounters-api.test.mjs`.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

/// Источник чисел по сиду (линейный конгруэнтный).
struct SeededRng(u64);

impl Rng for SeededRng {
    fn randint(&mut self, minimum: i64, maximum: i64) -> Result<i64, DiceError> {
        self.0 = self.0.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        Ok(minimum + ((self.0 >> 33) % (maximum - minimum + 1) as u64) as i64)
    }
}

/// Кости, которые не должны понадобиться: прежний путь по теме не бросает.
struct NoRolls;

impl Rng for NoRolls {
    fn randint(&mut self, _minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        panic!("сборка по теме не бросает кости")
    }
}

fn cells() -> Vec<Value> {
    let mut cells = Vec::new();
    for y in 0..12 {
        for x in 0..14 {
            cells.push(json!({ "x": x, "y": y, "type": "floor", "revealed": true }));
        }
    }
    cells
}

/// Отряд из четырёх героев 7-го уровня в месте `location_id`; `scenario` —
/// кампания Асстохана или без сценария.
fn state(location_id: &str, scenario: bool) -> Value {
    let hero = |index: i64| json!({ "id": format!("hero-{index}"), "name": format!("Герой {index}"), "character": format!("Герой {index}"), "level": 7, "hp": 60, "maxHp": 60, "armor": 16, "x": index, "y": 0 });
    let concept = if scenario {
        json!({ "campaign_mode": "adventure", "arc": { "version": "skazanie:scenario-arc-v1", "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } })
    } else {
        json!({ "campaign_mode": "adventure" })
    };
    json!({
        "sessionCode": "PLACE", "campaign": "Охота на Саргата", "partyMemberIds": ["hero-1", "hero-2", "hero-3", "hero-4"], "activePlayerId": "hero-1",
        "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0",
        "campaignConcept": concept,
        "players": [hero(1), hero(2), hero(3), hero(4)],
        "enemies": [],
        "scene": { "turn": 1, "title": location_id, "location": location_id, "location_id": location_id, "cells": cells() },
        "engine_mode": "enforce",
    })
}

fn director() -> Context {
    Context::from_json(&json!({ "isDirector": true, "allowedActorIds": ["hero-1"] }))
}

fn create(theme: &str, difficulty: &str, arrival: bool) -> Value {
    let mut command = json!({ "command_type": "CreateEncounter", "command_id": "encounter-1", "theme": theme, "difficulty": difficulty, "seed": "PLACE:encounter-1" });
    if arrival {
        command["scenario_arrival"] = json!(true);
    }
    command
}

fn resolve_with<R: Rng>(command: &Value, state: &Value, rng: R) -> Vec<Value> {
    let mut dice = ServiceDice::new(DiceService::deterministic(rng, "place"));
    let mut uuid = sequence_uuids("place");
    match api::resolve_command(command, state, &mut dice, &director(), &mut uuid) {
        Ok(Outcome::Committed(resolved)) => resolved.events,
        Ok(Outcome::Pending { .. }) => panic!("встреча не ждёт решения"),
        Err(error) => panic!("отказ: {error}"),
    }
}

fn encounter(events: &[Value]) -> Value {
    events.iter().find(|event| event["event_type"] == "EncounterCreated").map(|event| event["payload"]["encounter"].clone()).expect("EncounterCreated")
}

fn composition(encounter: &Value) -> String {
    encounter["place_table"]["composition"].to_string()
}

fn types(encounter: &Value) -> Vec<String> {
    encounter["enemies"].as_array().into_iter().flatten().map(|enemy| enemy["creature_type"].as_str().unwrap_or("").to_lowercase()).collect()
}

#[test]
fn a_table_place_takes_its_composition_from_the_server_dice_and_replays() {
    for (place, theme, difficulty) in [("astohan-mirror-lake", "wilderness", "hard"), ("astohan-cursed-woods", "undead", "hard")] {
        let start = state(place, true);
        let mut seen = std::collections::BTreeSet::new();
        for seed in 1..=4u64 {
            let events = resolve_with(&create(theme, difficulty, false), &start, SeededRng(seed * 7919));
            let staged = encounter(&events);
            assert!(staged["place_table"]["variant_id"].is_string(), "{place}: состав не из таблицы: {staged}");
            assert!(!types(&staged).iter().any(|kind| kind == "dragon"), "{place}: дракон");
            assert!(staged["threat"]["spent_xp"].as_f64() <= staged["threat"]["budget_xp"].as_f64(), "{place}: вне бюджета");
            // Replay применяет событие и костей не бросает: состав тот же.
            let after = replay_events(&start, &events).expect("replay");
            assert_eq!(after["mechanics"]["encounter"]["enemy_ids"], staged["enemy_ids"], "{place}: replay");
            assert_eq!(replay_events(&start, &events).expect("replay"), after, "{place}: replay детерминирован");
            seen.insert(composition(&staged));
        }
        assert!(seen.len() >= 2, "{place}: кости не меняют состав: {seen:?}");
    }
}

#[test]
fn solo_lake_party_faces_a_smaller_flock_from_the_same_table() {
    let mut start = state("astohan-mirror-lake", true);
    start["players"].as_array_mut().unwrap().truncate(1);
    start["partyMemberIds"] = json!(["hero-1"]);
    for arrival in [true, false] {
        let events = resolve_with(&create("wilderness", "hard", arrival), &start, SeededRng(1));
        let staged = encounter(&events);
        assert_eq!(staged["place_table"]["variant_id"], "lake-harpies");
        assert_eq!(staged["threat"]["spent_xp"], 1500);
        assert_eq!(staged["threat"]["budget_xp"], 1699);
        assert_eq!(staged["enemies"].as_array().unwrap().len(), 3);
        assert!(staged["enemies"].as_array().unwrap().iter().all(|enemy| enemy["stat_block_id"] == "dnd_5e_2014:monster:harpy"));
        let after = replay_events(&start, &events).expect("replay");
        assert_eq!(after["mechanics"]["encounter"]["enemy_ids"], staged["enemy_ids"]);
    }
}

#[test]
fn the_arrival_encounter_at_the_lake_is_the_serpent() {
    for seed in 1..=4u64 {
        let staged = encounter(&resolve_with(&create("wilderness", "hard", true), &state("astohan-mirror-lake", true), SeededRng(seed)));
        assert_eq!(staged["place_table"]["variant_id"], "lake-serpent", "{staged}");
        assert_eq!(staged["place_table"]["arrival"], true);
        let serpent = staged["enemies"].as_array().into_iter().flatten().find(|enemy| enemy["stat_block_id"] == "dnd_5e_2014:monster:water-elemental").expect("змей");
        assert_eq!(serpent["name"], "Морской змей 1");
    }
}

#[test]
fn without_a_scenario_or_in_the_lair_the_theme_path_is_unchanged_and_rolls_nothing() {
    // Тема дикой местности 2014 даёт драконов (находка П8: вирмлинг на заставе).
    // Кампания без сценария и логово финала держат прежний ростер: дракон в
    // составе возможен, костей сборка не просит.
    let mut dragons = 0;
    for (place, scenario) in [("astohan-ash-watch", false), ("astohan-vulkanis-brazier", true)] {
        for difficulty in ["easy", "medium", "hard", "deadly"] {
            for seed in 0..6 {
                let mut command = create("wilderness", difficulty, false);
                command["seed"] = json!(format!("PLACE:{difficulty}:{seed}"));
                let start = state(place, scenario);
                let staged = encounter(&resolve_with(&command, &start, NoRolls));
                assert!(staged.get("place_table").is_none(), "{place}: таблица вне сценария или в логове");
                let input = sk_rules::combat::encounter::encounter_assembly_input(&start, &Default::default()).expect("вход");
                let request = json!({ "ruleset_id": "dnd_5e_2014", "scene": { "cells": input.cells }, "party": input.party, "difficulty": difficulty, "theme": "wilderness", "seed": command["seed"] });
                let plain = sk_encounters::encounter_assembler::assemble_encounter(Some(&request)).expect("сборка по теме");
                assert_eq!(staged["enemies"].as_array().map(Vec::len), plain["enemies"].as_array().map(Vec::len), "{place}/{difficulty}/{seed}");
                assert_eq!(staged["proposal_id"], plain["proposal_id"]);
                assert_eq!(staged["xp_spent"], plain["xp_spent"]);
                let ids = |value: &Value| -> Vec<Value> { value["enemies"].as_array().into_iter().flatten().map(|enemy| enemy["stat_block_id"].clone()).collect() };
                assert_eq!(ids(&staged), ids(&plain), "{place}/{difficulty}/{seed}: прежний ростер");
                dragons += types(&staged).iter().filter(|kind| kind.as_str() == "dragon").count();
            }
        }
    }
    assert!(dragons > 0, "прежний путь не дал ни одного дракона — проверка ничего не стережёт");
}

#[test]
fn a_scenario_place_without_a_table_never_assembles_a_dragon() {
    // Застава Асстохана — со своей таблицей; Забытые Скалы — без встречи, но
    // ведущий может собрать встречу темой: драконов нет и тогда.
    for (place, theme) in [("astohan-forgotten-cliffs", "wilderness"), ("astohan-ash-watch", "beasts"), ("astohan-stormberg", "wilderness")] {
        for difficulty in ["easy", "medium", "hard", "deadly"] {
            for seed in 0..6 {
                let mut command = create(theme, difficulty, false);
                command["seed"] = json!(format!("PLACE:{difficulty}:{seed}"));
                let staged = encounter(&resolve_with(&command, &state(place, true), NoRolls));
                assert!(!types(&staged).iter().any(|kind| kind == "dragon"), "{place}/{theme}/{difficulty}/{seed}: {staged}");
            }
        }
    }
}
