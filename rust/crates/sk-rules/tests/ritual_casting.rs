//! Ритуальное сотворение и жемчужина «Опознания» (решение владельца Р13):
//! штатный путь, отказы, право по редакции и replay. Эталона JS у правила
//! нет — оно появилось на Rust. Идемпотентность по ключу и перезапуск —
//! контракт `test/rituals-and-pearl-api.test.mjs`.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct NoRolls;

impl Rng for NoRolls {
    fn randint(&mut self, _minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        panic!("ритуал и «Опознание» не бросают кости")
    }
}

const PEARL: &str = "srd_5_2_1:material-pearl-100gp";

fn hero(id: &str, class: &str, known: &[&str], prepared: &[&str], inventory: Value, x: i64) -> Value {
    json!({
        "id": id, "name": id, "character": id, "characterClass": class, "level": 3, "hp": 18, "maxHp": 18, "armor": 12, "speed": 30, "proficiency": 2,
        "abilities": { "str": 8, "dex": 14, "con": 13, "int": 16, "wis": 12, "cha": 14 },
        "knownSpellIds": known, "preparedSpellIds": prepared, "inventory": inventory, "x": x, "y": 1,
    })
}

fn pearl(id: &str) -> Value {
    sk_items::item_catalog::materialize_catalog_item(PEARL, Some(&json!({ "id": id, "quantity": 1 })))
}

fn pouch() -> Value {
    sk_items::item_catalog::materialize_catalog_item("srd_5_2_1:component-pouch", Some(&json!({ "id": "pouch", "quantity": 1 })))
}

fn ring() -> Value {
    sk_items::item_catalog::materialize_catalog_item("srd_5_2_1:ring-of-protection", Some(&json!({ "id": "ring", "quantity": 1 })))
}

fn cells() -> Value {
    Value::Array((0..30).map(|index| json!({ "x": index % 10, "y": index / 10, "type": "floor", "revealed": true })).collect())
}

fn library(players: Vec<Value>) -> Value {
    let resources: serde_json::Map<String, Value> = players.iter().map(|hero| (hero["id"].as_str().unwrap_or_default().to_string(), json!({ "spell_slots_1": { "current": 4, "max": 4 }, "spell_slots_2": { "current": 2, "max": 2 } }))).collect();
    json!({
        "sessionCode": "RITUAL", "campaign": "Библиотека", "partyMemberIds": players.iter().map(|hero| hero["id"].clone()).collect::<Vec<_>>(), "activePlayerId": players[0]["id"],
        "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0",
        "players": players, "enemies": [],
        "scene": { "turn": 1, "title": "Библиотека", "location": "Библиотека", "cells": cells() },
        "mechanics": { "resources": resources },
        "engine_mode": "enforce",
    })
}

fn cast(actor: &str, spell: &str, ritual: bool) -> Value {
    let mut command = json!({ "command_type": "CastSpell", "command_id": format!("cast-{actor}-{spell}-{ritual}"), "actor_id": actor, "spell_id": spell, "server_authoritative": true });
    if ritual {
        command["as_ritual"] = Value::Bool(true);
    }
    command
}

fn resolve(command: &Value, state: &Value) -> Result<Vec<Value>, (String, String)> {
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRolls, "ritual"));
    let mut uuid = sequence_uuids("ritual");
    let actor = command["actor_id"].clone();
    match api::resolve_command(command, state, &mut dice, &Context::from_json(&json!({ "allowedActorIds": [actor] })), &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => Err(("PENDING".into(), "ритуал не ждёт решения".into())),
        Err(error) => Err((error.code().unwrap_or_default().to_string(), error.to_string())),
    }
}

fn code(result: Result<Vec<Value>, (String, String)>) -> String {
    match result {
        Ok(events) => panic!("ожидался отказ, а прошли события {events:#?}"),
        Err((code, _)) => code,
    }
}

fn events_of<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|event| event["event_type"] == kind).collect()
}

fn slots(state: &Value, id: &str) -> Value {
    state["mechanics"]["resources"][id]["spell_slots_1"]["current"].clone()
}

#[test]
fn ritual_detect_magic_spends_no_slot_and_takes_ten_world_minutes() {
    let state = library(vec![hero("mira", "wizard", &["detect-magic", "identify"], &["detect-magic"], json!([]), 1)]);
    let events = resolve(&cast("mira", "detect-magic", true), &state).expect("ритуал проходит");
    assert!(events_of(&events, "ResourceSpent").is_empty(), "ячейка не тратится: {events:#?}");
    let cast_event = events_of(&events, "SpellCast");
    assert_eq!(cast_event.len(), 1);
    assert_eq!(cast_event[0]["payload"]["ritual"], Value::Bool(true));
    assert_eq!(cast_event[0]["payload"]["slot_level"], json!(1), "ритуал не усиливается");
    let time = events_of(&events, "TimeAdvanced");
    assert_eq!(time.len(), 1, "{events:#?}");
    assert_eq!(time[0]["payload"]["elapsed_minutes"], json!(10));
    let position = |kind: &str| events.iter().position(|event| event["event_type"] == kind).unwrap_or(usize::MAX);
    assert!(position("TimeAdvanced") < position("SpellCast"), "эффект начинается после десяти минут ритуала");
    assert!(events.iter().any(|event| event["event_type"] == "ConditionAdded" && event["payload"]["condition"] == "detect-magic"), "эффект и концентрация — как у обычного сотворения");

    let after = replay_events(&state, &events).expect("replay");
    assert_eq!(after, replay_events(&state, &events).expect("replay повтором"), "replay детерминирован");
    assert_eq!(slots(&after, "mira"), slots(&state, "mira"));

    // Без признака — прежнее сотворение с ячейкой и без лишнего времени.
    let plain = resolve(&cast("mira", "detect-magic", false), &state).expect("обычное сотворение");
    assert_eq!(events_of(&plain, "ResourceSpent").len(), 1);
    assert!(events_of(&plain, "TimeAdvanced").is_empty());
    assert!(plain.iter().all(|event| event["payload"].get("ritual").is_none()));
}

#[test]
fn wizard_casts_unprepared_ritual_from_spellbook_but_not_a_spell_outside_it() {
    let state = library(vec![hero("mira", "wizard", &["detect-magic", "comprehend-languages"], &[], json!([pouch()]), 1)]);
    let events = resolve(&cast("mira", "comprehend-languages", true), &state).expect("книга волшебника");
    assert!(events_of(&events, "ResourceSpent").is_empty());
    assert_eq!(code(resolve(&cast("mira", "comprehend-languages", false), &state)), "SPELL_NOT_AVAILABLE", "без ритуала неподготовленное не творится");
    assert_eq!(code(resolve(&cast("mira", "identify", true), &state)), "SPELL_NOT_AVAILABLE", "не в книге");
}

#[test]
fn ritual_refusals_spend_nothing() {
    let wizard = hero("mira", "wizard", &["detect-magic", "magic-missile"], &["detect-magic", "magic-missile"], json!([]), 1);
    let state = library(vec![wizard.clone()]);
    assert_eq!(code(resolve(&cast("mira", "magic-missile", true), &state)), "SPELL_NOT_RITUAL");

    let mut combat = state.clone();
    combat["mechanics"]["combat"] = json!({ "active": true, "round": 1, "active_index": 0, "initiative": [{ "actor_id": "mira", "total": 15 }] });
    assert_eq!(code(resolve(&cast("mira", "detect-magic", true), &combat)), "RITUAL_IN_COMBAT");

    let mut vote = state.clone();
    vote["agentInteraction"] = json!({ "id": "vote-1", "status": "voting" });
    assert_eq!(code(resolve(&cast("mira", "detect-magic", true), &vote)), "RITUAL_DECISION_OPEN");

    // D&D 2014: у чародея нет «Ритуального колдовства».
    let sorcerer = library(vec![hero("sola", "sorcerer", &["comprehend-languages"], &[], json!([pouch()]), 1)]);
    assert_eq!(code(resolve(&cast("sola", "comprehend-languages", true), &sorcerer)), "RITUAL_CASTING_NOT_ALLOWED");
    assert!(resolve(&cast("sola", "comprehend-languages", false), &sorcerer).is_ok(), "обычное сотворение чародею доступно");
}

#[test]
fn srd_ruleset_lets_any_caster_ritual_a_prepared_spell() {
    let mut state = library(vec![hero("sola", "sorcerer", &["comprehend-languages"], &["comprehend-languages"], json!([pouch()]), 1)]);
    state["ruleset_id"] = json!("srd_5_2_1");
    state.as_object_mut().map(|map| map.remove("ruleset_version"));
    let events = resolve(&cast("sola", "comprehend-languages", true), &state).expect("SRD 5.2.1: ритуал подготовленного");
    assert!(events_of(&events, "ResourceSpent").is_empty());
}

#[test]
fn identify_takes_the_casters_own_pearl_and_keeps_it() {
    let with_pearl = library(vec![hero("mira", "wizard", &["identify"], &["identify"], json!([pearl("pearl"), ring()]), 1)]);
    let events = resolve(&cast("mira", "identify", false), &with_pearl).expect("жемчужина подходит");
    assert!(events_of(&events, "ItemConsumed").is_empty(), "D&D 2014: «Опознание» жемчужину не расходует");
    assert_eq!(events_of(&events, "ResourceSpent").len(), 1, "обычное сотворение тратит ячейку");
    let after = replay_events(&with_pearl, &events).expect("replay");
    assert!(after["players"][0]["inventory"].as_array().is_some_and(|items| items.iter().any(|item| item["catalog_id"] == PEARL)), "жемчужина на месте");

    // Ритуалом — 1 минута сотворения и ещё 10, без ячейки.
    let ritual = resolve(&cast("mira", "identify", true), &with_pearl).expect("ритуал «Опознания»");
    assert!(events_of(&ritual, "ResourceSpent").is_empty());
    assert_eq!(events_of(&ritual, "TimeAdvanced")[0]["payload"]["elapsed_minutes"], json!(11));

    // Без жемчужины, с жемчужиной у соотрядника и с безделушкой «жемчужиной» по имени — отказ.
    let without = library(vec![hero("mira", "wizard", &["identify"], &["identify"], json!([ring()]), 1)]);
    assert_eq!(code(resolve(&cast("mira", "identify", true), &without)), "SPELL_MATERIAL_COMPONENT_REQUIRED");
    let ally = library(vec![hero("mira", "wizard", &["identify"], &["identify"], json!([ring()]), 1), hero("boren", "fighter", &[], &[], json!([pearl("boren-pearl")]), 2)]);
    assert_eq!(code(resolve(&cast("mira", "identify", false), &ally)), "SPELL_MATERIAL_COMPONENT_REQUIRED");
    let trinket = json!({ "id": "trinket", "name": "Жемчужина", "display_name": "Жемчужина", "type": "other", "quantity": 1, "base_price_cp": 50_000 });
    let fake = library(vec![hero("mira", "wizard", &["identify"], &["identify"], json!([trinket, ring()]), 1)]);
    assert_eq!(code(resolve(&cast("mira", "identify", false), &fake)), "SPELL_MATERIAL_COMPONENT_REQUIRED", "по имени вещь компонентом не становится");
}

#[test]
fn engine_item_table_carries_the_same_pearl_as_the_catalog() {
    let catalog = sk_items::item_catalog::catalog_item(PEARL).expect("жемчужина в каталоге предметов");
    let table = sk_rules::tables::catalog_item(PEARL).expect("жемчужина в таблице движка");
    assert_eq!(table, catalog, "rust/data/item-catalog.json и sk-items расходятся");
    assert_eq!(catalog["material_component"], json!({ "kind": "pearl", "value_cp": 10_000, "spell_ids": ["identify"] }));
    assert_eq!(catalog["availability"]["shop"], Value::Bool(true));
}
