//! Решения владельца Р18 и Р19 на настоящей тактической карте.
//!
//! - Р18: спрятаться можно, только если рядом с героем есть укрытие от тех,
//!   кто смотрит, — обстановка, стена или закрытая дверь, тёмная зона карты.
//!   Иначе — отказ `HIDE_NO_COVER` с ближайшим укрытием в двух-трёх шагах.
//! - Р19: удачная кража сцены (`SceneThingPocketed`) уносит вещь с карты у
//!   всех; украденную вещь с записями читают в любом месте
//!   (`ReadCarriedThing`) — тем же фактом находки, что при осмотре, один раз.
//!
//! Идемпотентность по ключу, перезапуск и проекция — контракт
//! `test/cover-and-stolen-things-api.test.mjs`.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;
use sk_rules::scene_view::{hiding_cover, no_cover_text, CoverKind, HidingCover};
use sk_tactical::tactical_map::{self as tmap, CellPatch, EdgePatch, TacticalMap, TacticalMapOptions};

struct NoRolls;

impl Rng for NoRolls {
    fn randint(&mut self, _minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        panic!("укрытие и краденое не бросают кости")
    }
}

const JOURNAL_PROP: &str = "astohan-ash-watch:burnt-journal";

fn open_map() -> TacticalMap {
    tmap::create_tactical_map(&TacticalMapOptions {
        width: 10,
        height: 8,
        location_id: "astohan-ash-watch",
        fill: Some(CellPatch { passable: Some(true), revealed: Some(true), material: Some("stone"), ..CellPatch::default() }),
        ..TacticalMapOptions::default()
    })
    .expect("карта")
}

fn ruling(id: &str, outcome: &str, skill: &str) -> Value {
    json!({ "id": id, "outcome": outcome, "interpretation": { "skill": skill }, "provenance": { "source": "free-action-adjudication" } })
}

/// Пепельная застава сценария на карте `map`: герой в `hero_at`, налётчик на
/// виду в `watcher_at` (или никого).
fn watch(map: &TacticalMap, hero_at: (i64, i64), watcher_at: Option<(i64, i64)>) -> Value {
    let enemies: Vec<Value> = watcher_at
        .map(|(x, y)| json!({ "id": "raider", "name": "Налётчик", "hp": 10, "maxHp": 10, "armor": 12, "alive": true, "x": x, "y": y }))
        .into_iter()
        .collect();
    json!({
        "sessionCode": "COVER", "campaign": "Пепельная застава", "partyMemberIds": ["hero", "ally"], "activePlayerId": "hero",
        "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0",
        "campaignConcept": { "arc": { "version": sk_scenario::campaign_scenario::SCENARIO_ARC_VERSION, "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } },
        "players": [
            { "id": "hero", "name": "Мирель", "character": "Мирель", "hp": 20, "maxHp": 20, "armor": 14, "x": hero_at.0, "y": hero_at.1, "inventory": [] },
            { "id": "ally", "name": "Борен", "character": "Борен", "hp": 20, "maxHp": 20, "armor": 16, "x": 0, "y": 7, "inventory": [] },
        ],
        "enemies": enemies,
        "scene": {
            "turn": 1, "title": "Пепельная застава", "location": "Пепельная застава", "location_id": "astohan-ash-watch",
            "map": tmap::serialize_tactical_map(map).expect("сериализация"), "cells": tmap::legacy_cells_from_tactical_map(map),
        },
        "social": { "npcs": [] },
        "worldMemory": { "facts": [], "knowledge_revealed": [] },
        "rulings": [ruling("ruling-hide", "success", "stealth"), ruling("ruling-take", "success", "sleight_of_hand")],
        "engine_mode": "enforce",
    })
}

fn resolve(command: &Value, state: &Value, actor: &str) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRolls, "cover"));
    let mut uuid = sequence_uuids("cover");
    match api::resolve_command(command, state, &mut dice, &Context::from_json(&json!({ "allowedActorIds": [actor] })), &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => Err("команда не ждёт решения".into()),
        Err(error) => Err(error.to_string()),
    }
}

fn conceal(check_total: i64) -> Value {
    json!({ "command_type": "ApplyFreeActionOutcome", "command_id": "hide", "actor_id": "hero", "outcome": "conceal", "ruling_id": "ruling-hide", "check_total": check_total })
}

fn events_of<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|event| event["event_type"] == kind).collect()
}

fn crate_at(map: &mut TacticalMap, x: i64, y: i64) {
    tmap::add_prop(map, &json!({ "id": format!("crate-{x}-{y}"), "assetId": "crate", "x": x as f64 + 0.5, "y": y as f64 + 0.5, "footprint": [{ "x": x, "y": y }], "blocksMove": true, "cover": "half" })).expect("ящик");
}

// --- Р18: укрытие -------------------------------------------------------------------------

#[test]
fn open_ground_has_no_cover_and_hiding_is_refused_without_a_roll_or_cost() {
    let state = watch(&open_map(), (1, 4), Some((8, 4)));
    let HidingCover::Exposed { watchers, nearest } = hiding_cover(&state, "hero") else { panic!("на голом месте укрыться негде") };
    assert_eq!(watchers, ["Налётчик"]);
    assert!(nearest.is_none(), "{nearest:?}");
    let text = no_cover_text(&state, "hero").expect("ответ");
    assert!(text.starts_with("Здесь негде укрыться"), "{text}");
    assert!(text.contains("На виду: Налётчик."), "{text}");
    assert!(text.contains("Поблизости укрыться тоже негде."), "{text}");
    assert!(text.ends_with("Попытка ничего не расходует."), "{text}");
    // Правило отказывает при любом итоге Скрытности — без события и цены.
    let refused = resolve(&conceal(30), &state, "hero").expect_err("отказ");
    assert!(refused.contains("HIDE_NO_COVER"), "{refused}");
    assert!(refused.contains("Здесь негде укрыться"), "{refused}");
}

#[test]
fn furnishing_next_to_the_hero_screens_him_and_the_old_check_applies() {
    let mut map = open_map();
    crate_at(&mut map, 3, 4);
    let state = watch(&map, (2, 4), Some((8, 4)));
    let HidingCover::Near(spot) = hiding_cover(&state, "hero") else { panic!("ящик рядом — укрытие") };
    assert!(matches!(spot.cover, CoverKind::Furnishing(_)), "{spot:?}");
    assert!(no_cover_text(&state, "hero").is_none());
    let events = resolve(&conceal(12), &state, "hero").expect("за ящиком можно спрятаться");
    assert_eq!(events_of(&events, "ConditionAdded").len(), 1, "{events:#?}");
    // Прежняя проверка Скрытности осталась: итог ниже пассивного Восприятия — отказ.
    assert!(resolve(&conceal(5), &state, "hero").expect_err("отказ").contains("HIDE_CHECK_TOO_LOW"));
}

#[test]
fn far_cover_is_named_with_its_distance_and_side() {
    let mut map = open_map();
    crate_at(&mut map, 3, 4);
    let state = watch(&map, (1, 1), Some((8, 4)));
    let HidingCover::Exposed { nearest: Some(spot), .. } = hiding_cover(&state, "hero") else { panic!("укрытие есть, но не рядом") };
    assert!(spot.steps >= 2 && spot.steps <= 3, "{spot:?}");
    let text = no_cover_text(&state, "hero").expect("ответ");
    assert!(text.contains("Ближайшее укрытие — "), "{text}");
    assert!(text.contains("шагах к ю"), "ящик южнее героя: {text}");
    assert!(text.contains("сначала нужно туда дойти"), "{text}");
}

#[test]
fn a_wall_or_a_closed_door_between_hero_and_watcher_is_cover_an_open_door_is_not() {
    // Стена на восточном ребре клетки героя.
    let mut walled = open_map();
    tmap::set_edge(&mut walled, 2, 4, 3, 4, &EdgePatch { kind: Some("wall"), blocks_move: Some(true), blocks_sight: Some(true), cover: Some("three_quarters"), ..EdgePatch::default() }).expect("стена");
    let state = watch(&walled, (2, 4), Some((8, 4)));
    let HidingCover::Near(spot) = hiding_cover(&state, "hero") else { panic!("за стеной можно укрыться") };
    assert_eq!(spot.cover, CoverKind::Wall);

    let door = |door_state: &str, blocks: bool| {
        let mut map = open_map();
        tmap::set_door(&mut map, &json!({ "id": "door", "x": 2, "y": 4, "dir": "e", "state": door_state, "blocksMove": blocks, "blocksSight": blocks })).expect("дверь");
        watch(&map, (2, 4), Some((8, 4)))
    };
    assert!(matches!(hiding_cover(&door("closed", true), "hero"), HidingCover::Near(_)), "закрытая дверь — укрытие");
    assert!(matches!(hiding_cover(&door("open", false), "hero"), HidingCover::Exposed { .. }), "в открытую дверь видно");
}

#[test]
fn a_dark_zone_hides_and_no_watchers_or_no_map_keep_the_old_behaviour() {
    let mut map = open_map();
    tmap::add_zone(&mut map, &json!({ "id": "cellar", "kind": "interior", "lightLevel": "dark" })).expect("зона");
    tmap::set_cell(&mut map, 1, 4, &CellPatch { zone: Some("cellar"), ..CellPatch::default() }).expect("клетка");
    let state = watch(&map, (1, 4), Some((8, 4)));
    let HidingCover::Near(spot) = hiding_cover(&state, "hero") else { panic!("в темноте можно укрыться") };
    assert_eq!(spot.cover, CoverKind::Darkness);

    // Никто не смотрит — прятаться не от кого: прежняя проверка.
    let alone = watch(&open_map(), (1, 4), None);
    assert_eq!(hiding_cover(&alone, "hero"), HidingCover::NoWatchers);
    assert!(resolve(&conceal(10), &alone, "hero").is_ok(), "без наблюдателей — прежняя СЛ 10");
    assert!(resolve(&conceal(5), &alone, "hero").expect_err("отказ").contains("HIDE_CHECK_TOO_LOW"));

    // Карты нет — судить нечем: прежнее поведение.
    let mut no_map = watch(&open_map(), (1, 4), Some((8, 4)));
    no_map["scene"].as_object_mut().expect("сцена").remove("map");
    no_map["scene"].as_object_mut().expect("сцена").remove("cells");
    assert_eq!(hiding_cover(&no_map, "hero"), HidingCover::Unknown);
    assert!(no_cover_text(&no_map, "hero").is_none());
}

// --- Р19: украденная вещь -----------------------------------------------------------------

fn journal_map() -> TacticalMap {
    let mut map = open_map();
    tmap::add_prop(&mut map, &json!({ "id": JOURNAL_PROP, "assetId": "paper_scatter", "x": 5.5, "y": 6.5, "footprint": [{ "x": 5, "y": 6 }] })).expect("журнал");
    crate_at(&mut map, 3, 4);
    map
}

/// Застава с журналом на карте и тайной сценария, лежащей заготовкой.
fn journal_watch() -> Value {
    let mut state = watch(&journal_map(), (5, 5), None);
    let scenario = sk_scenario::campaign_scenario::campaign_scenario(&state).expect("сценарий").clone();
    state["worldMemory"]["facts"] = json!([{
        "id": sk_scenario::campaign_scenario::scenario_clue_fact_id(&scenario, "ash-journal"), "subject_id": "astohan-ash-watch",
        "predicate": "gm_secret", "object": "clue", "summary": "Журнал сборщика налогов.", "visibility": "gm_only", "status": "active",
    }]);
    state
}

fn pocket() -> Value {
    json!({ "command_type": "ApplyFreeActionOutcome", "command_id": "take-journal", "actor_id": "hero", "outcome": "pocket", "ruling_id": "ruling-take", "prop_id": JOURNAL_PROP })
}

fn read(actor: &str, command_id: &str) -> Value {
    json!({ "command_type": "ReadCarriedThing", "command_id": command_id, "actor_id": actor, "item_id": "stolen:ash-journal" })
}

fn has_prop(state: &Value, prop_id: &str) -> bool {
    state["scene"]["map"]["props"].as_array().is_some_and(|props| props.iter().any(|prop| prop["id"] == prop_id))
}

#[test]
fn a_stolen_thing_leaves_the_map_for_everyone_and_survives_replay_and_normalization() {
    let state = journal_watch();
    assert!(has_prop(&state, JOURNAL_PROP));
    let events = resolve(&pocket(), &state, "hero").expect("журнал взят");
    let pocketed = events_of(&events, "SceneThingPocketed");
    assert_eq!(pocketed.len(), 1, "{events:#?}");
    assert_eq!(pocketed[0]["visibility"], "party");
    assert_eq!(pocketed[0]["payload"]["removed_prop_ids"], json!([JOURNAL_PROP]));
    assert!(pocketed[0]["payload"].get("item_id").is_none(), "событие не называет вещь в сумке");

    let after = replay_events(&state, &events).expect("replay");
    assert_eq!(after, replay_events(&state, &events).expect("replay повтором"), "replay детерминирован");
    assert!(!has_prop(&after, JOURNAL_PROP), "журнала на карте больше нет");
    assert!(has_prop(&after, "crate-3-4"), "остальная обстановка на месте");
    assert_eq!(after["mechanics"]["scene_interactions"][JOURNAL_PROP]["state"], "pocketed");
    let cells = after["scene"]["cells"].as_array().expect("клетки");
    let map = tmap::deserialize_tactical_map(&after["scene"]["map"]).expect("карта");
    assert_eq!(cells, &tmap::legacy_cells_from_tactical_map(&map), "клетки — производная карты без журнала");

    let normalized = sk_rules::normalize::normalize_campaign_state(&after).expect("нормализация");
    assert!(!has_prop(&normalized, JOURNAL_PROP), "нормализация не возвращает журнал");
    assert_eq!(normalized["mechanics"]["scene_interactions"][JOURNAL_PROP]["state"], "pocketed");
    sk_rules::schema::shape::check_campaign_state(&normalized).expect("форма снимка");

    // Осмотр на месте улику больше не находит, второй раз унести нечего.
    assert!(sk_scenario::campaign_scenario::scenario_inspection_for_prop(&normalized, "astohan-ash-watch", JOURNAL_PROP).is_none());
    let mut later = normalized.clone();
    later["rulings"].as_array_mut().expect("решения").push(ruling("ruling-take-2", "success", "sleight_of_hand"));
    let mut again = pocket();
    again["ruling_id"] = json!("ruling-take-2");
    assert!(resolve(&again, &later, "hero").expect_err("отказ").contains("POCKET_ITEM_NOT_IN_SCENE"));
}

#[test]
fn a_stolen_journal_is_read_anywhere_once_with_the_same_discovery_fact() {
    let state = journal_watch();
    let stolen = replay_events(&state, &resolve(&pocket(), &state, "hero").expect("журнал взят")).expect("replay");
    // Отряд ушёл в другое место — читать можно и там.
    let mut elsewhere = stolen.clone();
    elsewhere["scene"]["location_id"] = json!("astohan-mittlayd");
    elsewhere["scene"]["location"] = json!("Митглайд");

    let events = resolve(&read("hero", "read-1"), &elsewhere, "hero").expect("читает журнал");
    let read_events = events_of(&events, "CarriedThingRead");
    assert_eq!(read_events.len(), 1, "{events:#?}");
    assert_eq!(read_events[0]["visibility"], "party");
    assert_eq!(read_events[0]["payload"]["clue_id"], "ash-journal");
    let facts = events_of(&events, "WorldFactRecorded");
    assert_eq!(facts.len(), 1, "{events:#?}");
    let fact = &facts[0]["payload"]["fact"];
    assert_eq!(fact["predicate"], "discovery");
    assert_eq!(fact["visibility"], "party");
    assert_eq!(fact["subject_id"], "astohan-ash-watch");
    let scenario = sk_scenario::campaign_scenario::campaign_scenario(&state).expect("сценарий").clone();
    assert_eq!(fact["supersedes_fact_id"], json!(sk_scenario::campaign_scenario::scenario_clue_fact_id(&scenario, "ash-journal")));
    assert_eq!(fact["source_event_ids"], json!([read_events[0]["event_id"].clone()]));
    assert!(fact["summary"].as_str().is_some_and(|text| text.contains("Редстоуновка")), "{fact:#?}");

    let after = replay_events(&elsewhere, &events).expect("replay");
    assert_eq!(after, replay_events(&elsewhere, &events).expect("replay повтором"), "replay детерминирован");
    assert!(sk_scenario::campaign_scenario::scenario_found_clue_ids(&after).contains("ash-journal"), "улика найдена");
    // Повтор — отказ без события.
    let again = resolve(&read("hero", "read-2"), &after, "hero").expect_err("уже прочитано");
    assert!(again.contains("CARRIED_THING_ALREADY_READ"), "{again}");
    // Тот же ключ команды даёт тот же факт: id выводится из команды, а не из часов.
    let twice = resolve(&read("hero", "read-1"), &elsewhere, "hero").expect("повтор той же команды");
    assert_eq!(twice, events);
}

#[test]
fn only_the_carrier_reads_and_words_create_nothing() {
    let state = journal_watch();
    // Журнал ещё на карте: в сумке его нет — читать нечего.
    assert!(resolve(&read("hero", "read-early"), &state, "hero").expect_err("отказ").contains("CARRIED_THING_UNKNOWN"));
    let stolen = replay_events(&state, &resolve(&pocket(), &state, "hero").expect("журнал взят")).expect("replay");
    // Чужой герой не читает из чужой сумки и не читает за другого.
    assert!(resolve(&read("ally", "read-ally"), &stolen, "ally").expect_err("отказ").contains("CARRIED_THING_UNKNOWN"));
    assert!(resolve(&read("hero", "read-forged"), &stolen, "ally").is_err(), "за чужого героя — отказ правами");
    // Вещь не из сценария и обычная вещь сумки — не улика.
    let mut forged = stolen.clone();
    forged["players"][0]["inventory"].as_array_mut().expect("сумка").push(json!({ "id": "stolen:royal-seal", "name": "Королевская печать", "quantity": 1, "origin": "stolen" }));
    let mut command = read("hero", "read-seal");
    command["item_id"] = json!("stolen:royal-seal");
    assert!(resolve(&command, &forged, "hero").expect_err("отказ").contains("CARRIED_THING_UNKNOWN"));
    // В бою не до чтения.
    let mut fighting = stolen.clone();
    fighting["mechanics"]["combat"] = json!({ "active": true, "round": 1, "active_index": 0, "initiative": [{ "actor_id": "hero", "total": 10 }] });
    assert!(resolve(&read("hero", "read-fight"), &fighting, "hero").expect_err("отказ").contains("COMBAT_ACTIVE"));
}
