//! Следы стихий на карте (этап Г2 плана `docs/vision-plan.md`): какие клетки
//! метит площадное заклинание, что горит, как событие `TerrainMarked` ложится
//! в состояние и что из этого видит игрок.
//!
//! Сотворение по HTTP, идемпотентность по ключу, перезапуск и replay —
//! контракт `test/terrain-marks-api.test.mjs`.

use serde_json::{json, Value};
use sk_combat_content::combat_spells::canonical_combat_spell_for;
use sk_core::Event;
use sk_rules::terrain_marks::{self as marks, BURN_MINUTES, BURN_ROUNDS, MAX_MARKS};
use sk_tactical::tactical_map::{self as tmap, CellPatch, EdgePatch, TacticalMap, TacticalMapOptions};

fn meadow(material: &'static str) -> TacticalMap {
    tmap::create_tactical_map(&TacticalMapOptions {
        width: 21,
        height: 21,
        location_id: "meadow",
        fill: Some(CellPatch { passable: Some(true), revealed: Some(true), material: Some(material), ..CellPatch::default() }),
        ..TacticalMapOptions::default()
    })
    .expect("карта")
}

fn field(map: &TacticalMap, combat: bool) -> Value {
    json!({
        "ruleset_id": "dnd_5e_2014",
        "players": [{ "id": "mage", "hp": 20, "maxHp": 20, "x": 2, "y": 10 }],
        "enemies": [{ "id": "foe", "hp": 20, "maxHp": 20, "alive": true, "x": 10, "y": 10 }],
        "actors": [],
        "scene": { "turn": 1, "map": tmap::serialize_tactical_map(map).expect("сериализация"), "cells": tmap::legacy_cells_from_tactical_map(map) },
        "mechanics": {
            "conditions": {}, "active_effects": [],
            "world_time": { "amount": 600, "unit": "minute", "elapsed_minutes": 600 },
            "combat": { "active": combat, "round": 3, "active_index": 0, "action_economy": {} },
        },
    })
}

fn spell(id: &str) -> Value {
    canonical_combat_spell_for(Some(&json!(id)), Some(&json!({ "rulesetId": "dnd_5e_2014" }))).expect("заклинание каталога")
}

fn cast(spell_id: &str, to: (i64, i64)) -> Value {
    json!({ "command_type": "CastSpell", "command_id": "cmd", "actor_id": "mage", "spell_id": spell_id, "to": { "x": to.0, "y": to.1 }, "slot_level": 3 })
}

fn mark_of(state: &Value, spell_id: &str, to: (i64, i64), damage_type: &str) -> Option<Value> {
    marks::cast_mark(state, &cast(spell_id, to), &spell(spell_id), damage_type, &format!("event:{spell_id}"))
}

fn cells(mark: &Value, key: &str) -> Vec<(i64, i64)> {
    mark[key].as_array().expect("клетки").iter().map(|cell| (cell["x"].as_i64().unwrap(), cell["y"].as_i64().unwrap())).collect()
}

fn marked(mark: &Value) -> Event {
    serde_json::from_value(json!({ "event_type": marks::EVENT_TYPE, "payload": { "mark": mark } })).expect("событие")
}

#[test]
fn fireball_scorches_its_area_and_sets_grass_on_fire() {
    let state = field(&meadow("grass"), true);
    let mark = mark_of(&state, "fireball", (10, 10), "fire").expect("след");
    assert_eq!(mark["kind"], "scorch");
    assert_eq!(mark["location_id"], "meadow");
    assert_eq!(mark["id"], "terrain-mark:event:fireball");
    let area = cells(&mark, "cells");
    // Радиус 20 футов: круг в клетках, центр внутри, угол квадрата — нет.
    assert!(area.contains(&(10, 10)) && area.contains(&(10, 7)) && area.contains(&(12, 10)), "{area:?}");
    assert!(!area.contains(&(14, 14)) && !area.contains(&(10, 15)) && !area.contains(&(5, 5)));
    assert!(area.len() > 40 && area.len() < 81, "{}", area.len());
    assert_eq!(cells(&mark, "burning_cells"), area, "трава горит под всем следом");
    assert_eq!(mark["round"], 3);
    assert_eq!(mark["burn_until_round"], 3 + BURN_ROUNDS);
    assert_eq!(mark["burn_until_minute"], 600 + BURN_MINUTES);
}

#[test]
fn stone_only_scorches_and_other_elements_leave_their_own_marks() {
    let state = field(&meadow("stone"), true);
    let scorch = mark_of(&state, "fireball", (10, 10), "fire").expect("след");
    assert!(cells(&scorch, "burning_cells").is_empty(), "камень не горит");
    assert!(scorch["burn_until_round"].is_null() && scorch["burn_until_minute"].is_null());
    let grass = field(&meadow("grass"), false);
    let frost = mark_of(&grass, "fireball", (10, 10), "cold").expect("след");
    assert_eq!(frost["kind"], "frost");
    assert!(cells(&frost, "burning_cells").is_empty());
    assert!(frost["round"].is_null(), "вне боя раунда нет");
    assert_eq!(mark_of(&grass, "fireball", (10, 10), "acid").expect("след")["kind"], "acid");
    let lightning = mark_of(&grass, "fireball", (10, 10), "lightning").expect("след");
    assert_eq!(lightning["kind"], "scorch");
    assert!(cells(&lightning, "burning_cells").is_empty(), "молния выжигает, но не поджигает");
    for quiet in ["thunder", "force", "psychic", "radiant", "necrotic", "poison", ""] {
        assert!(mark_of(&grass, "fireball", (10, 10), quiet).is_none(), "{quiet}");
    }
}

#[test]
fn mark_follows_walls_water_and_the_map_edge() {
    let mut map = meadow("grass");
    // Стена западнее центра: за неё огонь не проходит.
    for y in 0..21 {
        tmap::set_edge(&mut map, 8, y, 9, y, &EdgePatch { kind: Some("wall"), blocks_move: Some(true), blocks_sight: Some(true), ..EdgePatch::default() }).expect("стена");
    }
    tmap::set_cell(&mut map, 11, 10, &CellPatch { surface: Some("water"), ..CellPatch::default() }).expect("вода");
    tmap::set_cell(&mut map, 12, 10, &CellPatch { passable: Some(false), ..CellPatch::default() }).expect("скала");
    let state = field(&map, true);
    let area = cells(&mark_of(&state, "fireball", (10, 10), "fire").expect("след"), "cells");
    assert!(area.contains(&(9, 10)) && !area.contains(&(8, 10)) && !area.contains(&(7, 10)), "стена держит огонь");
    assert!(!area.contains(&(11, 10)), "вода не выгорает");
    assert!(!area.contains(&(12, 10)), "непроходимая клетка без следа");
    // Центр у края карты: клетки за краем не попадают.
    let edge = cells(&mark_of(&state, "fireball", (19, 1), "fire").expect("след"), "cells");
    assert!(edge.iter().all(|(x, y)| (0..21).contains(x) && (0..21).contains(y)));
    // Без карты сцены следа нет вовсе.
    let mut bare = state.clone();
    bare["scene"].as_object_mut().unwrap().remove("map");
    assert!(mark_of(&bare, "fireball", (10, 10), "fire").is_none());
}

#[test]
fn cone_from_the_caster_marks_the_cone_and_single_target_spells_mark_nothing() {
    let state = field(&meadow("grass"), true);
    let cone = cells(&mark_of(&state, "burning-hands", (5, 10), "fire").expect("след"), "cells");
    assert!(cone.contains(&(3, 10)) && cone.contains(&(5, 10)), "{cone:?}");
    assert!(!cone.contains(&(2, 10)), "клетка заклинателя не горит");
    assert!(cone.iter().all(|(x, _)| *x > 2 && *x <= 6), "конус смотрит на восток: {cone:?}");
    assert!(mark_of(&state, "fire-bolt", (10, 10), "fire").is_none(), "снаряд по цели области не имеет");
}

#[test]
fn a_new_mark_overwrites_cells_of_older_ones_and_the_list_is_bounded() {
    let mut state = field(&meadow("grass"), true);
    let fire = mark_of(&state, "fireball", (10, 10), "fire").expect("огонь");
    marks::apply_marked(&mut state, &marked(&fire));
    assert_eq!(state["mechanics"]["terrain_marks"].as_array().unwrap().len(), 1);
    // Тот же след повторно — без дубля.
    marks::apply_marked(&mut state, &marked(&fire));
    assert_eq!(state["mechanics"]["terrain_marks"].as_array().unwrap().len(), 1);
    // Иней поверх части пожара забирает общие клетки у огня.
    let mut frost = mark_of(&state, "fireball", (13, 10), "cold").expect("иней");
    frost["id"] = json!("terrain-mark:event:frost");
    marks::apply_marked(&mut state, &marked(&frost));
    let list = state["mechanics"]["terrain_marks"].as_array().unwrap().clone();
    assert_eq!(list.len(), 2);
    let (old, new) = (cells(&list[0], "cells"), cells(&list[1], "cells"));
    assert!(old.iter().all(|cell| !new.contains(cell)), "клетка принадлежит одному следу");
    assert!(cells(&list[0], "burning_cells").iter().all(|cell| !new.contains(cell)));
    assert!(old.contains(&(7, 10)) && new.contains(&(12, 10)));
    // Полностью накрытый след уходит.
    let mut again = fire.clone();
    again["id"] = json!("terrain-mark:event:again");
    marks::apply_marked(&mut state, &marked(&again));
    let ids: Vec<String> = state["mechanics"]["terrain_marks"].as_array().unwrap().iter().map(|mark| mark["id"].as_str().unwrap().to_string()).collect();
    assert!(!ids.contains(&"terrain-mark:event:fireball".to_string()), "{ids:?}");
    // Предел списка: старые вытесняются.
    for index in 0..MAX_MARKS + 5 {
        let mut other = fire.clone();
        other["id"] = json!(format!("terrain-mark:other:{index}"));
        other["location_id"] = json!(format!("place-{index}"));
        marks::apply_marked(&mut state, &marked(&other));
    }
    assert_eq!(state["mechanics"]["terrain_marks"].as_array().unwrap().len(), MAX_MARKS);
}

#[test]
fn burning_ends_by_rounds_in_combat_and_by_minutes_outside() {
    let mut state = field(&meadow("grass"), true);
    let mark = mark_of(&state, "fireball", (10, 10), "fire").expect("след");
    assert!(marks::burning_now(&state, &mark));
    state["mechanics"]["combat"]["round"] = json!(3 + BURN_ROUNDS);
    assert!(marks::burning_now(&state, &mark), "последний раунд горения");
    state["mechanics"]["combat"]["round"] = json!(3 + BURN_ROUNDS + 1);
    assert!(!marks::burning_now(&state, &mark));
    // Бой кончился раньше: догорает до своей минуты.
    state["mechanics"]["combat"]["active"] = json!(false);
    assert!(marks::burning_now(&state, &mark));
    state["mechanics"]["world_time"]["elapsed_minutes"] = json!(600 + BURN_MINUTES);
    assert!(!marks::burning_now(&state, &mark));
    // Камень не горел и не горит.
    let stone = field(&meadow("stone"), true);
    assert!(!marks::burning_now(&stone, &mark_of(&stone, "fireball", (10, 10), "fire").expect("след")));
}

#[test]
fn a_player_sees_marks_only_on_revealed_cells_of_the_current_map() {
    let mut state = field(&meadow("grass"), true);
    let mark = mark_of(&state, "fireball", (10, 10), "fire").expect("след");
    marks::apply_marked(&mut state, &marked(&mark));
    let east = |x: i64, _y: i64| x >= 10;
    let public = marks::public_marks(&state, &east);
    let seen = cells(&public[0], "cells");
    assert!(!seen.is_empty() && seen.iter().all(|(x, _)| *x >= 10), "{seen:?}");
    assert!(cells(&public[0], "burning_cells").iter().all(|(x, _)| *x >= 10));
    assert!(seen.len() < cells(&mark, "cells").len());
    // Ничего не открыто — следа нет; чужая карта — тоже.
    assert_eq!(marks::public_marks(&state, &|_, _| false), json!([]));
    let mut elsewhere = mark.clone();
    elsewhere["location_id"] = json!("other-place");
    let mut moved = field(&meadow("grass"), true);
    marks::apply_marked(&mut moved, &marked(&elsewhere));
    assert_eq!(marks::public_marks(&moved, &|_, _| true), json!([]));
    // Состояние без следов раздела не имеет.
    assert!(field(&meadow("grass"), true)["mechanics"].get("terrain_marks").is_none());
}
