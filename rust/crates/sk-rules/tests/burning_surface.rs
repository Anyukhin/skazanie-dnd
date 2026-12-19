//! Горящая трава «как в BG3» — правило дома от 2026-12-04
//! (`sk_rules::burning_surface`): вход в огонь и начало хода в нём поджигают,
//! «Горит» жжёт 1к4 в начале своего хода три хода, повтор продлевает, а не
//! складывает, союзник, вода, зелье и конец боя тушат.
//!
//! HTTP, второй игрок и перезапуск — контракт `test/burning-surface-api.test.mjs`.

use serde_json::{json, Value};
use sk_dice::{DiceService, FixedRng};
use sk_rules::burning_surface::{self as burning, BURNING_TURNS, CONDITION_ID, SOURCE};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;
use sk_tactical::tactical_map::{self as tmap, CellPatch, TacticalMap, TacticalMapOptions};

const LOCATION: &str = "burning-meadow";

/// Луг 15×7, трава; `water` — клетки с водой.
fn meadow(water: &[(i64, i64)]) -> TacticalMap {
    let mut map = tmap::create_tactical_map(&TacticalMapOptions {
        width: 15,
        height: 7,
        location_id: LOCATION,
        fill: Some(CellPatch { passable: Some(true), revealed: Some(true), material: Some("grass"), ..CellPatch::default() }),
        ..TacticalMapOptions::default()
    })
    .expect("карта");
    for (x, y) in water {
        tmap::set_cell(&mut map, *x, *y, &CellPatch { surface: Some("water"), ..CellPatch::default() }).expect("вода");
    }
    map
}

/// След огня: горят `cells`, пока не прошёл раунд `until_round`.
fn fire_mark(cells: &[(i64, i64)], until_round: i64) -> Value {
    let list: Vec<Value> = cells.iter().map(|(x, y)| json!({ "x": x, "y": y })).collect();
    json!({
        "id": "terrain-mark:test-fire", "version": 1, "kind": "scorch", "damage_type": "fire", "spell_id": "fireball",
        "source_event_id": "test-fire", "location_id": LOCATION, "cells": list, "burning_cells": list,
        "round": 1, "minute": 600, "burn_until_round": until_round, "burn_until_minute": 10_000,
    })
}

fn column(x: i64) -> Vec<(i64, i64)> {
    (0..7).map(|y| (x, y)).collect()
}

fn economy() -> Value {
    json!({ "action": true, "bonus_action": true, "reaction": true, "movement": true, "movement_spent": 0 })
}

/// Бой: герои `hero` (2,3) и `ally` (2,4), враг `foe` (12,3); ход героя.
fn field(map: &TacticalMap, fire: &[(i64, i64)]) -> Value {
    let hero = |id: &str, x: i64, y: i64| {
        json!({
            "id": id, "name": id, "characterClass": "fighter", "level": 3, "hp": 30, "maxHp": 30, "armor": 14, "speed": 30, "proficiency": 2,
            "abilities": { "str": 16, "dex": 12, "con": 14, "int": 10, "wis": 10, "cha": 10 }, "inventory": [], "x": x, "y": y,
        })
    };
    json!({
        "sessionCode": "BURNING", "ruleset_id": "dnd_5e_2014", "partyMemberIds": ["hero", "ally"], "activePlayerId": "hero",
        "players": [hero("hero", 2, 3), hero("ally", 2, 4)],
        "enemies": [{ "id": "foe", "name": "Налётчик", "hp": 40, "maxHp": 40, "alive": true, "armor": 10, "speed": 30,
            "abilities": { "str": 8, "dex": 8, "con": 10 }, "attackBonus": 0, "damageDice": 4, "damageBonus": 0, "x": 12, "y": 3 }],
        "actors": [],
        "scene": { "turn": 1, "location": LOCATION, "map": tmap::serialize_tactical_map(map).expect("карта"), "cells": tmap::legacy_cells_from_tactical_map(map) },
        "mechanics": {
            "conditions": {}, "active_effects": [], "concentration": {}, "resources": {},
            "world_time": { "amount": 600, "unit": "minute", "elapsed_minutes": 600 },
            "terrain_marks": if fire.is_empty() { json!([]) } else { json!([fire_mark(fire, 99)]) },
            "combat": {
                "active": true, "round": 1, "active_index": 0,
                "initiative": [{ "actor_id": "hero", "total": 20 }, { "actor_id": "ally", "total": 15 }, { "actor_id": "foe", "total": 1 }],
                "action_economy": { "hero": economy(), "ally": economy(), "foe": economy() },
            },
        },
    })
}

fn context() -> Context {
    Context::from_json(&json!({ "isAdmin": true, "serverAuthoritativeCombat": true, "terrainMarks": true }))
}

/// Разбор команды на кости `FixedRng(face)` (к4 — грань, прижатая к 4).
fn resolve(state: &Value, command: Value, face: i64) -> Result<Vec<Value>, Halt> {
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(face), "burning"));
    let mut uuid = sequence_uuids("burning");
    let outcome = api::resolve_command(&command, state, &mut dice, &context(), &mut uuid)?;
    let (Outcome::Committed(resolved) | Outcome::Pending { resolved, .. }) = outcome;
    Ok(resolved.events)
}

/// Команда и её события поверх состояния.
fn run(state: &Value, command: Value, face: i64) -> (Vec<Value>, Value) {
    let events = resolve(state, command, face).expect("команда");
    let after = replay_events(state, &events).expect("replay");
    (events, after)
}

fn of_type<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|event| event["event_type"] == kind).collect()
}

fn burning_of(state: &Value, id: &str) -> Option<Value> {
    sk_core::game::conditions(state, id).iter().find(|condition| condition["id"] == CONDITION_ID).cloned()
}

fn move_to(id: &str, x: i64, y: i64) -> Value {
    json!({ "command_type": "MoveActor", "command_id": format!("move-{id}-{x}-{y}"), "actor_id": id, "to": { "x": x, "y": y }, "server_authoritative": true })
}

fn end_turn(id: &str, serial: usize) -> Value {
    json!({ "command_type": "EndTurn", "command_id": format!("end-{id}-{serial}"), "actor_id": id })
}

/// Конец ходов, пока снова не начнётся ход `id`; события по пути.
fn round_back_to(state: &Value, id: &str, serial: &mut usize) -> (Vec<Value>, Value) {
    let mut all = Vec::new();
    let mut current = state.clone();
    loop {
        let combat = sk_core::game::combat(&current).clone();
        let index = combat["active_index"].as_u64().unwrap() as usize;
        let active = combat["initiative"][index]["actor_id"].as_str().unwrap().to_string();
        *serial += 1;
        let (events, after) = run(&current, end_turn(&active, *serial), 3);
        all.extend(events);
        current = after;
        let index = sk_core::game::combat(&current)["active_index"].as_u64().unwrap() as usize;
        if sk_core::game::combat(&current)["initiative"][index]["actor_id"] == id {
            return (all, current);
        }
    }
}

#[test]
fn walking_through_fire_sets_the_hero_burning_and_it_ticks_three_turns() {
    let state = field(&meadow(&[]), &column(5));
    let (events, after) = run(&state, move_to("hero", 7, 3), 3);
    let added = of_type(&events, "ConditionAdded");
    assert_eq!(added.len(), 1, "{events:#?}");
    assert_eq!(added[0]["payload"]["condition"], CONDITION_ID);
    assert_eq!(added[0]["payload"]["source"], SOURCE);
    assert_eq!(added[0]["payload"]["duration"], format!("rounds:{}", BURNING_TURNS + 1));
    let condition = burning_of(&after, "hero").expect("герой горит");
    assert_eq!(condition["recurring_damage"], "1d4");
    assert_eq!(condition["recurring_damage_type"], "fire");
    assert!(of_type(&events, "DamageApplied").is_empty(), "урон — в начале хода, не при входе");

    let mut current = after;
    let mut serial = 0;
    let mut hp = 30;
    for tick in 1..=BURNING_TURNS {
        let (events, next) = round_back_to(&current, "hero", &mut serial);
        let damage: Vec<&Value> = of_type(&events, "DamageApplied").into_iter().filter(|event| event["payload"]["source"] == SOURCE).collect();
        assert_eq!(damage.len(), 1, "тик {tick}: {events:#?}");
        assert_eq!(damage[0]["target_ids"], json!(["hero"]));
        assert_eq!(damage[0]["payload"]["applied_amount"], 3, "к4 — внедрённая кость");
        assert_eq!(damage[0]["payload"]["damage_type"], "fire");
        assert_eq!(damage[0]["payload"]["trigger"], "turn-start");
        hp -= 3;
        assert_eq!(sk_core::game::actor_hp(sk_core::game::find_actor(&next, "hero").unwrap()), hp);
        current = next;
    }
    let (events, last) = round_back_to(&current, "hero", &mut serial);
    assert!(of_type(&events, "DamageApplied").is_empty(), "четвёртого тика нет: {events:#?}");
    assert!(burning_of(&last, "hero").is_none(), "огонь сошёл сам");
}

#[test]
fn entering_fire_again_renews_the_duration_instead_of_stacking() {
    let state = field(&meadow(&[]), &column(5));
    let (_, burning_hero) = run(&state, move_to("hero", 6, 3), 3);
    let mut serial = 0;
    let (_, later) = round_back_to(&burning_hero, "hero", &mut serial);
    assert_eq!(burning_of(&later, "hero").unwrap()["duration"], format!("rounds:{BURNING_TURNS}"), "один тик прошёл");
    let (events, again) = run(&later, move_to("hero", 4, 3), 3);
    let added = of_type(&events, "ConditionAdded");
    assert_eq!(added.len(), 1);
    assert_eq!(added[0]["payload"]["renewed"], true);
    let list: Vec<&Value> = sk_core::game::conditions(&again, "hero").iter().filter(|condition| condition["id"] == CONDITION_ID).collect();
    assert_eq!(list.len(), 1, "состояние одно");
    assert_eq!(list[0]["duration"], format!("rounds:{}", BURNING_TURNS + 1), "срок снова полный, не сложенный");
}

#[test]
fn starting_a_turn_in_fire_ignites_and_burns_at_once() {
    // Враг стоит в огне; его ход начинается — загорается и сразу получает тик.
    let mut state = field(&meadow(&[]), &[(12, 3)]);
    state["mechanics"]["combat"]["active_index"] = json!(1);
    let (events, after) = run(&state, end_turn("ally", 1), 2);
    let added = of_type(&events, "ConditionAdded");
    assert_eq!(added.len(), 1, "{events:#?}");
    assert_eq!(added[0]["target_ids"], json!(["foe"]));
    assert_eq!(added[0]["payload"]["duration"], format!("rounds:{BURNING_TURNS}"));
    assert_eq!(added[0]["payload"]["trigger"], "turn-start");
    let damage = of_type(&events, "DamageApplied");
    assert_eq!(damage.len(), 1);
    assert_eq!(damage[0]["payload"]["applied_amount"], 2);
    let types: Vec<&str> = events.iter().map(|event| event["event_type"].as_str().unwrap()).collect();
    let started = types.iter().position(|kind| *kind == "TurnStarted").unwrap();
    let ignited = types.iter().position(|kind| *kind == "ConditionAdded").unwrap();
    let hurt = types.iter().position(|kind| *kind == "DamageApplied").unwrap();
    assert!(started < ignited && ignited < hurt, "{types:?}");
    assert_eq!(sk_core::game::actor_hp(sk_core::game::find_actor(&after, "foe").unwrap()), 38);
}

#[test]
fn burned_out_grass_and_combat_outside_do_not_ignite() {
    let mut state = field(&meadow(&[]), &column(5));
    // Огонь догорел в первом раунде; сейчас третий.
    state["mechanics"]["terrain_marks"] = json!([fire_mark(&column(5), 1)]);
    state["mechanics"]["combat"]["round"] = json!(3);
    let (events, after) = run(&state, move_to("hero", 7, 3), 3);
    assert!(of_type(&events, "ConditionAdded").is_empty(), "{events:#?}");
    assert!(burning_of(&after, "hero").is_none());
    // Вне боя огонь не поджигает: ходов с уроном нет.
    let mut calm = field(&meadow(&[]), &column(5));
    calm["mechanics"]["combat"] = json!({ "active": false, "round": 1, "initiative": [], "active_index": -1, "action_economy": {} });
    let (events, _) = run(&calm, move_to("hero", 7, 3), 3);
    assert!(of_type(&events, "ConditionAdded").is_empty());
    // Без горящих следов разбор прежний: те же события, что на чистом лугу.
    let plain = field(&meadow(&[]), &[]);
    let (clean, _) = run(&plain, move_to("hero", 7, 3), 3);
    let mut empty = plain.clone();
    empty["mechanics"].as_object_mut().unwrap().remove("terrain_marks");
    let (bare, _) = run(&empty, move_to("hero", 7, 3), 3);
    assert_eq!(clean, bare);
}

#[test]
fn water_douses_and_a_wet_creature_does_not_catch_fire() {
    // Через огонь (5,3), затем в воду (6,3): итог — не горит.
    let state = field(&meadow(&[(6, 3)]), &column(5));
    let (events, after) = run(&state, move_to("hero", 6, 3), 3);
    assert!(of_type(&events, "ConditionAdded").is_empty(), "{events:#?}");
    assert!(burning_of(&after, "hero").is_none());
    // Уже горящий выходит в воду — пламя гаснет.
    let (_, burning_hero) = run(&state, move_to("hero", 5, 2), 3);
    assert!(burning_of(&burning_hero, "hero").is_some());
    let (events, doused) = run(&burning_hero, move_to("hero", 6, 3), 3);
    let removed = of_type(&events, "ConditionRemoved");
    assert_eq!(removed.len(), 1, "{events:#?}");
    assert_eq!(removed[0]["payload"]["trigger"], "doused");
    assert!(burning_of(&doused, "hero").is_none());
}

#[test]
fn an_ally_puts_the_flames_out_with_an_action() {
    let state = field(&meadow(&[]), &column(5));
    let (_, burning_hero) = run(&state, move_to("hero", 5, 3), 3);
    let mut serial = 0;
    let (_, ally_turn) = round_back_to(&burning_hero, "ally", &mut serial);
    let (_, near) = run(&ally_turn, move_to("ally", 4, 3), 3);
    let command = json!({ "command_type": "UseCombatAction", "command_id": "put-out", "actor_id": "ally", "action_id": "extinguish-ally", "target_id": "hero", "target_ids": ["hero"], "server_authoritative": true });
    let (events, after) = run(&near, command, 3);
    let removed = of_type(&events, "ConditionRemoved");
    assert_eq!(removed.len(), 1, "{events:#?}");
    assert_eq!(removed[0]["payload"]["condition"], CONDITION_ID);
    assert!(burning_of(&after, "hero").is_none());
    assert_eq!(sk_core::game::combat(&after)["action_economy"]["ally"]["action"], false, "тушение стоит действия");
    // Тушить нечего — отказ.
    let mut again = near.clone();
    again["mechanics"]["conditions"]["hero"] = json!([]);
    let refused = resolve(&again, json!({ "command_type": "UseCombatAction", "command_id": "put-out-2", "actor_id": "ally", "action_id": "extinguish-ally", "target_id": "hero", "target_ids": ["hero"], "server_authoritative": true }), 3);
    assert!(matches!(refused, Err(Halt::Rule(ref rule)) if rule.code == "FLAMES_NOT_ACTIVE"), "{refused:?}");
}

#[test]
fn a_shove_into_the_fire_sets_the_target_burning() {
    let mut state = field(&meadow(&[]), &[(6, 3)]);
    state["enemies"][0]["x"] = json!(5);
    state["enemies"][0]["y"] = json!(3);
    state["players"][0]["x"] = json!(4);
    let command = json!({ "command_type": "UseCombatAction", "command_id": "shove", "actor_id": "hero", "action_id": "shove", "shove_mode": "push", "target_id": "foe", "target_ids": ["foe"], "server_authoritative": true });
    let (events, after) = run(&state, command, 10);
    let moved = of_type(&events, "ActorMoved");
    assert_eq!(moved.len(), 1, "{events:#?}");
    assert_eq!(moved[0]["payload"]["to"], json!({ "x": 6, "y": 3 }));
    let added = of_type(&events, "ConditionAdded");
    assert_eq!(added.len(), 1, "{events:#?}");
    assert_eq!(added[0]["target_ids"], json!(["foe"]));
    assert_eq!(added[0]["payload"]["trigger"], "forced-entry");
    assert!(burning_of(&after, "foe").is_some());
}

#[test]
fn ending_combat_puts_every_fire_out() {
    let state = field(&meadow(&[]), &column(5));
    let (_, burning_hero) = run(&state, move_to("hero", 5, 3), 3);
    let (events, after) = run(&burning_hero, json!({ "command_type": "EndCombat", "command_id": "end-combat", "actor_id": "hero", "reason": "resolved" }), 3);
    let removed = of_type(&events, "ConditionRemoved");
    assert_eq!(removed.len(), 1, "{events:#?}");
    assert_eq!(removed[0]["payload"]["trigger"], "combat-ended");
    assert!(burning_of(&after, "hero").is_none());
}

#[test]
fn the_same_command_resolves_the_same_way_and_the_journal_replays() {
    let state = field(&meadow(&[]), &column(5));
    let first = resolve(&state, move_to("hero", 7, 3), 3).expect("первый разбор");
    let second = resolve(&state, move_to("hero", 7, 3), 3).expect("второй разбор");
    assert_eq!(first, second, "разбор детерминирован: повтор даёт те же события");
    // Журнал целиком — ход, тики, конец боя — сериализуется и сходится при replay.
    let mut journal = first.clone();
    let mut current = replay_events(&state, &first).expect("replay");
    let mut serial = 0;
    for _ in 0..2 {
        let (events, next) = round_back_to(&current, "hero", &mut serial);
        journal.extend(events);
        current = next;
    }
    let stored: Vec<Value> = serde_json::from_str(&serde_json::to_string(&journal).unwrap()).unwrap();
    let replayed = replay_events(&state, &stored).expect("replay журнала");
    assert_eq!(replayed["mechanics"]["conditions"], current["mechanics"]["conditions"]);
    assert_eq!(sk_core::game::actor_hp(sk_core::game::find_actor(&replayed, "hero").unwrap()), 24);
    assert!(burning::is_burning(&replayed, "hero"));
}

#[test]
fn a_healing_potion_puts_the_flames_out() {
    let mut state = field(&meadow(&[]), &column(5));
    let potion = sk_items::item_catalog::materialize_catalog_item("srd_5_2_1:potion-of-healing", Some(&json!({ "id": "potion-1", "quantity": 1 })));
    state["players"][0]["inventory"] = json!([potion]);
    let (_, burning_hero) = run(&state, move_to("hero", 5, 3), 3);
    assert!(burning_of(&burning_hero, "hero").is_some());
    let drink = json!({ "command_type": "UseItem", "command_id": "drink", "actor_id": "hero", "target_id": "hero", "item_id": "potion-1", "server_authoritative": true });
    let (events, after) = run(&burning_hero, drink, 3);
    assert_eq!(of_type(&events, "HealingApplied").len(), 1, "{events:#?}");
    let removed = of_type(&events, "ConditionRemoved");
    assert_eq!(removed.len(), 1, "{events:#?}");
    assert_eq!(removed[0]["payload"]["trigger"], "potion");
    assert!(burning_of(&after, "hero").is_none());
}

#[path = "burning_surface/weapon_dip.rs"]
mod weapon_dip;

#[test]
fn charged_water_applies_one_delayed_tick_after_reentry_and_replay() {
    let mut state = field(&meadow(&[(3, 3), (4, 3)]), &[]);
    state["mechanics"]["terrain_marks"] = json!([{
        "id":"charge", "kind":"scorch", "damage_type":"lightning", "location_id":LOCATION,
        "round":1, "minute":600, "cells":[{"x":3,"y":3,"surface":"charged"},{"x":4,"y":3,"surface":"charged"}]
    }]);
    let (entry, after) = run(&state, move_to("hero", 4, 3), 3);
    assert_eq!(of_type(&entry, "ConditionAdded").len(), 1);
    let (again, returned) = run(&after, move_to("hero", 3, 3), 3);
    assert!(of_type(&again, "ConditionAdded").is_empty());
    let mut serial = 0;
    let (tick, next) = round_back_to(&returned, "hero", &mut serial);
    let damage = of_type(&tick, "DamageApplied");
    assert_eq!(damage.len(), 1);
    assert_eq!(damage[0]["payload"]["source"], "charged-water");
    assert_eq!(damage[0]["payload"]["applied_amount"], 3);
    assert!(sk_core::game::conditions(&next, "hero").iter().all(|c| c["id"] != "surface-charge"));
    let (expired, _) = round_back_to(&next, "hero", &mut serial);
    assert!(of_type(&expired, "DamageApplied").is_empty());
}
