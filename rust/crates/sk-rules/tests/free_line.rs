//! Линия «от себя» в любом направлении (решение владельца 2026-12-05: «как в
//! Baldur's Gate 3»). Правило клеток — `areas::shape::self_line_cells`:
//! центр клетки не дальше 2,5 фута от оси, длина — шагами главной оси, обрыв
//! на первой преграде. Здесь — формула, обрыв стеной и кромкой, длина,
//! крупная цель, сотворение «Молнии» с replay и детерминизмом, приём монстра
//! и сверка с эталоном `test/fixtures/free-line-cases.json`, который читает и
//! клиент (`selfLineCells` в `src/area-geometry.ts`).
//!
//! Эталон пересоздаётся так: `SK_WRITE_FREE_LINE_CASES=1 cargo test --release
//! -p sk-rules --test free_line` (пишет файл, затем тест сверяет его).

use std::collections::HashSet;

use serde_json::{json, Value};
use sk_combat_content::combat_spells::canonical_combat_spell_for;
use sk_dice::{DiceError, DiceService, Rng};
use sk_geometry::Point;
use sk_rules::areas::shape::{self as area, self_line_cells};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;
use sk_tactical::tactical_map::{self as tmap, CellPatch, EdgePatch, TacticalMap, TacticalMapOptions};

fn p(x: i64, y: i64) -> Point {
    Point::new(x as f64, y as f64)
}

fn free(origin: (i64, i64), toward: (i64, i64), length: i64) -> Vec<(i64, i64)> {
    self_line_cells(p(origin.0, origin.1), p(toward.0, toward.1), length as f64, |_, _| true).into_iter().map(|cell| (cell.x as i64, cell.y as i64)).collect()
}

/// Прежнее правило восьми лучей — для сверки прямых и диагоналей.
fn eight_way(origin: (i64, i64), toward: (i64, i64), length: i64) -> Vec<(i64, i64)> {
    let (sx, sy) = ((toward.0 - origin.0).signum(), (toward.1 - origin.1).signum());
    (1..=length).map(|step| (origin.0 + sx * step, origin.1 + sy * step)).collect()
}

#[test]
fn knight_move_and_shallow_angle_follow_the_axis() {
    assert_eq!(free((0, 0), (2, 1), 4), vec![(1, 0), (1, 1), (2, 1), (3, 1), (3, 2), (4, 2)], "«конём»: одна или две клетки на шаг");
    assert_eq!(free((0, 0), (5, 1), 6), vec![(1, 0), (2, 0), (3, 1), (4, 1), (5, 1), (6, 1)], "пологий угол");
    // Случай вечера вдвоём 2026-12-05: (61,30) → (58,35) — враг в линии.
    assert!(free((61, 30), (58, 35), 20).contains(&(58, 35)));
    // Направление задаёт любая клетка; длина всегда полная, а не до щелчка.
    assert_eq!(free((0, 0), (2, 1), 20), free((0, 0), (4, 2), 20));
    assert_eq!(free((0, 0), (1, 0), 20).len(), 20);
}

#[test]
fn every_cell_within_reach_lies_on_the_line_toward_it() {
    for x in -20..=20 {
        for y in -20..=20 {
            if (x, y) == (0, 0) {
                continue;
            }
            assert!(free((0, 0), (x, y), 20).contains(&(x, y)), "{x},{y}");
        }
    }
}

#[test]
fn straight_and_diagonal_lines_keep_the_eight_way_cells() {
    for (dx, dy) in [(1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)] {
        for far in 1..=7 {
            let toward = (3 + dx * far, -2 + dy * far);
            assert_eq!(free((3, -2), toward, 12), eight_way((3, -2), toward, 12), "{dx},{dy}×{far}");
        }
    }
}

#[test]
fn line_is_contiguous_band_and_its_length_is_counted_in_grid_steps() {
    for a in -30_i64..=30 {
        for b in -30_i64..=30 {
            if (a, b) == (0, 0) {
                continue;
            }
            let line = free((0, 0), (a, b), 20);
            let mut previous = (0, 0);
            let norm = (a * a + b * b) as f64;
            for &(x, y) in &line {
                assert!((x - previous.0).abs() <= 1 && (y - previous.1).abs() <= 1, "{a},{b}: шаг {previous:?} → {x},{y}");
                let offset = (x * b - y * a) as f64 / norm.sqrt();
                assert!(offset.abs() <= 0.5, "{a},{b}: центр {x},{y} дальше 2,5 фута от оси");
                assert!(x.abs().max(y.abs()) <= 20, "{a},{b}: {x},{y} дальше длины");
                previous = (x, y);
            }
            let reach = line.iter().map(|(x, y)| x.abs().max(y.abs())).max();
            assert_eq!(reach, Some(20), "{a},{b}: линия полной длины");
            let unique: HashSet<_> = line.iter().collect();
            assert_eq!(unique.len(), line.len());
        }
    }
}

#[test]
fn passable_cuts_the_line_at_the_first_obstacle() {
    let blocked = (3, 1);
    let cut = self_line_cells(p(0, 0), p(2, 1), 8.0, |_, next| (next.x as i64, next.y as i64) != blocked);
    let cells: Vec<(i64, i64)> = cut.into_iter().map(|cell| (cell.x as i64, cell.y as i64)).collect();
    assert_eq!(cells, vec![(1, 0), (1, 1), (2, 1)]);
}

// --- через состояние сцены ----------------------------------------------------

fn open_map(width: i64, height: i64) -> TacticalMap {
    tmap::create_tactical_map(&TacticalMapOptions {
        width,
        height,
        location_id: "free-line",
        fill: Some(CellPatch { passable: Some(true), revealed: Some(true), material: Some("stone"), ..CellPatch::default() }),
        ..TacticalMapOptions::default()
    })
    .expect("карта")
}

fn enemy(id: &str, x: i64, y: i64) -> Value {
    json!({ "id": id, "name": id, "hp": 200, "maxHp": 200, "armor": 10, "speed": 30, "alive": true, "x": x, "y": y,
        "abilities": { "str": 10, "dex": 10, "con": 10, "wis": 10, "int": 10, "cha": 10 } })
}

fn field(map: &TacticalMap, enemies: Value, mage: (i64, i64)) -> Value {
    json!({
        "ruleset_id": "srd_5_2_1",
        "players": [{ "id": "mage", "characterClass": "wizard", "level": 9, "hp": 40, "maxHp": 40, "x": mage.0, "y": mage.1 }],
        "enemies": enemies,
        "actors": [],
        "scene": { "turn": 1, "map": tmap::serialize_tactical_map(map).expect("сериализация"), "cells": tmap::legacy_cells_from_tactical_map(map) },
        "mechanics": { "conditions": {}, "active_effects": [], "combat": { "active": true, "round": 1, "active_index": 0, "action_economy": {} } },
    })
}

fn lightning() -> Value {
    canonical_combat_spell_for(Some(&json!("lightning-bolt")), Some(&json!({ "rulesetId": "srd_5_2_1" }))).expect("заклинание каталога")
}

fn bolt(to: (i64, i64)) -> Value {
    json!({ "command_type": "CastSpell", "actor_id": "mage", "spell_id": "lightning-bolt", "to": { "x": to.0, "y": to.1 } })
}

fn ids(actors: &[Value]) -> Vec<String> {
    let mut ids: Vec<String> = actors.iter().map(|actor| actor["id"].as_str().unwrap_or_default().to_string()).collect();
    ids.sort();
    ids
}

fn wall_keys(state: &Value, to: (i64, i64)) -> Vec<(i64, i64)> {
    area::wall_cells(state, &bolt(to), &lightning()).into_iter().map(|cell| (cell.x as i64, cell.y as i64)).collect()
}

#[test]
fn lightning_bolt_hits_enemies_off_the_eight_rays() {
    let map = open_map(30, 20);
    // «Конём» и под пологим углом от мага в (2,2); мимо оси — «сосед».
    let state = field(&map, json!([enemy("knight", 6, 4), enemy("far", 22, 12), enemy("aside", 6, 6)]), (2, 2));
    assert_eq!(ids(&area::spell_targets_at(&state, &bolt((6, 4)), &lightning())), vec!["far", "knight"]);
    // Длина «Молнии» — 100 футов: 20 шагов главной оси.
    let cells = wall_keys(&state, (6, 4));
    assert_eq!(cells.iter().map(|(x, _)| x - 2).max(), Some(20));
    assert_eq!(cells.last(), Some(&(22, 12)));
}

#[test]
fn lightning_bolt_stops_at_a_wall_cell_and_a_closed_edge_at_any_angle() {
    let mut map = open_map(30, 20);
    tmap::set_cell(&mut map, 8, 5, &CellPatch { passable: Some(false), surface: Some("none"), ..CellPatch::default() }).expect("клетка");
    let state = field(&map, json!([enemy("knight", 6, 4), enemy("behind", 12, 7)]), (2, 2));
    assert_eq!(ids(&area::spell_targets_at(&state, &bolt((6, 4)), &lightning())), vec!["knight"], "стена на оси обрывает линию");
    assert!(wall_keys(&state, (6, 4)).iter().all(|(x, _)| *x < 8));

    let mut thin = open_map(30, 20);
    for y in 0..20 {
        tmap::set_edge(&mut thin, 7, y, 8, y, &EdgePatch { kind: Some("wall"), blocks_move: Some(true), blocks_sight: Some(true), cover: Some("three_quarters"), ..EdgePatch::default() }).expect("ребро");
    }
    let state = field(&thin, json!([enemy("knight", 6, 4), enemy("behind", 12, 7)]), (2, 2));
    assert_eq!(ids(&area::spell_targets_at(&state, &bolt((6, 4)), &lightning())), vec!["knight"], "закрытая кромка обрывает линию");
}

#[test]
fn a_large_creature_is_caught_by_any_of_its_cells() {
    let map = open_map(30, 20);
    // Огр 2×2 с якорем (6,5): линия (2,2) → (6,4) задевает его клетку (7,5), но не якорь.
    let mut ogre = enemy("ogre", 6, 5);
    ogre["size"] = json!("large");
    ogre["footprint"] = json!({ "version": 1, "size": 2 });
    let state = field(&map, json!([ogre]), (2, 2));
    let cells: HashSet<(i64, i64)> = wall_keys(&state, (6, 4)).into_iter().collect();
    assert!(cells.contains(&(7, 5)), "{cells:?}");
    assert!(!cells.contains(&(6, 5)), "якорь огра мимо линии");
    assert_eq!(ids(&area::spell_targets_at(&state, &bolt((6, 4)), &lightning())), vec!["ogre"]);
}

// --- сотворение, replay, детерминизм -----------------------------------------

struct Fixed(i64);

impl Rng for Fixed {
    fn randint(&mut self, minimum: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok(self.0.clamp(minimum, maximum))
    }
}

fn battle() -> Value {
    let cells: Vec<Value> = (0..30 * 20).map(|index| json!({ "x": index % 30, "y": index / 30, "type": "floor", "revealed": true })).collect();
    let economy = json!({ "action": true, "bonus_action": true, "reaction": true, "movement": true, "movement_spent": 0 });
    normalize_campaign_state(&json!({
        "sessionCode": "RUST-FREE-LINE",
        "ruleset_id": "dnd_5e_2014",
        "enabled_house_rules": ["skazanie:2014-preview-legacy-catalogs-v1"],
        "partyMemberIds": ["mage"],
        "players": [{ "id": "mage", "character": "Маг", "characterClass": "wizard", "level": 5,
            "hp": 30, "maxHp": 30, "armor": 12, "speed": 30, "proficiency": 3,
            "abilities": { "int": 18, "dex": 14, "con": 14, "wis": 10, "str": 8, "cha": 10 },
            "knownSpellIds": ["lightning-bolt"], "preparedSpellIds": ["lightning-bolt"], "x": 2, "y": 2,
            "inventory": [sk_items::item_catalog::materialize_catalog_item("srd_5_2_1:component-pouch", Some(&json!({ "id": "pouch", "quantity": 1 })))] }],
        "enemies": [enemy("knight", 6, 4), enemy("aside", 6, 7)],
        "scene": { "turn": 1, "cells": cells },
        "mechanics": {
            "resources": { "mage": { "spell_slots_3": { "current": 2, "max": 2 } } },
            "combat": { "active": true, "round": 1, "active_index": 0,
                "initiative": [{ "actor_id": "mage", "total": 20 }, { "actor_id": "knight", "total": 10 }, { "actor_id": "aside", "total": 5 }],
                "action_economy": { "mage": economy, "knight": economy, "aside": economy } }
        }
    }))
    .expect("состояние нормализуется")
}

fn cast_at(state: &Value, to: (i64, i64)) -> sk_rules::resolve::Resolved {
    let command = json!({ "command_type": "CastSpell", "command_id": "free-line", "actor_id": "mage", "spell_id": "lightning-bolt",
        "to": { "x": to.0, "y": to.1 }, "slot_level": 3, "server_authoritative": true });
    let context = Context::from_json(&json!({ "serverAuthoritativeCombat": true, "allowedActorIds": ["mage"] }));
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(3), "free-line"));
    let mut uuids = sequence_uuids("free-line");
    match api::resolve_command(&command, state, &mut dice, &context, &mut uuids).expect("«Молния» разрешается") {
        Outcome::Committed(value) | Outcome::Pending { resolved: value, .. } => value,
    }
}

#[test]
fn cast_at_a_knight_move_enemy_hits_it_replays_and_is_deterministic() {
    let initial = battle();
    let resolved = cast_at(&initial, (6, 4));
    let cast = resolved.events.iter().find(|event| event["event_type"] == "SpellCast").expect("SpellCast");
    let targets: Vec<&str> = cast["target_ids"].as_array().expect("цели").iter().filter_map(Value::as_str).collect();
    assert_eq!(targets, vec!["knight"], "враг «конём» в линии, сосед мимо неё");
    let damaged: Vec<&str> = resolved.events.iter().filter(|event| event["event_type"] == "DamageApplied").filter_map(|event| event["target_ids"][0].as_str()).collect();
    assert_eq!(damaged, vec!["knight"]);
    let after = replay_events(&initial, &resolved.events).expect("replay");
    let hp = |state: &Value, id: &str| state["enemies"].as_array().expect("враги").iter().find(|enemy| enemy["id"] == id).expect("враг")["hp"].as_i64();
    assert!(hp(&after, "knight") < Some(200), "урон по врагу «конём» лёг в состояние");
    assert_eq!(hp(&after, "aside"), Some(200));
    assert_eq!(replay_events(&initial, &resolved.events).expect("повторный replay"), after, "replay сходится");
    let again = cast_at(&initial, (6, 4));
    assert_eq!(again.events, resolved.events, "та же команда и те же кости — те же события");
}

#[test]
fn monster_line_breath_aims_freely() {
    let map = open_map(30, 20);
    let state = field(&map, json!([]), (6, 4));
    // Приём монстра считает линию той же функцией (`wall_cells` с `areaOrigin: self`).
    let spell = json!({ "areaOrigin": "self", "radius": 30 });
    let command = json!({ "actor_id": "mage", "to": { "x": 2, "y": 2 } });
    let cells: Vec<(i64, i64)> = area::wall_cells(&state, &command, &spell).into_iter().map(|cell| (cell.x as i64, cell.y as i64)).collect();
    assert_eq!(cells, free((6, 4), (2, 2), 6));
    assert!(cells.contains(&(2, 2)));
}

// --- эталон для клиента ------------------------------------------------------

const CASES_PATH: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../test/fixtures/free-line-cases.json");

fn cases() -> Value {
    let mut list = Vec::new();
    for a in -7_i64..=7 {
        for b in -7_i64..=7 {
            if (a, b) == (0, 0) {
                continue;
            }
            list.push(json!({ "origin": [0, 0], "toward": [a, b], "length": 8, "blocked": [] }));
        }
    }
    for (origin, toward, length) in [((61, 30), (58, 35), 20), ((2, 2), (6, 4), 20), ((0, 0), (17, 3), 24), ((5, 5), (5, 5), 6), ((0, 0), (-9, 40), 12)] {
        list.push(json!({ "origin": [origin.0, origin.1], "toward": [toward.0, toward.1], "length": length, "blocked": [] }));
    }
    for (toward, blocked) in [((2, 1), vec![[3, 1]]), ((2, 1), vec![[3, 2]]), ((5, 1), vec![[3, 1]]), ((3, 3), vec![[2, 2]]), ((-4, 3), vec![[-3, 2], [-2, 1]])] {
        list.push(json!({ "origin": [0, 0], "toward": [toward.0, toward.1], "length": 8, "blocked": blocked }));
    }
    for case in &mut list {
        let at = |key: &str, index: usize| case[key][index].as_i64().expect("число");
        let (origin, toward, length) = (p(at("origin", 0), at("origin", 1)), p(at("toward", 0), at("toward", 1)), case["length"].as_i64().expect("длина"));
        let blocked: HashSet<(i64, i64)> = case["blocked"].as_array().expect("преграды").iter().map(|cell| (cell[0].as_i64().unwrap(), cell[1].as_i64().unwrap())).collect();
        let cells: Vec<Value> = self_line_cells(origin, toward, length as f64, |_, next| !blocked.contains(&(next.x as i64, next.y as i64)))
            .into_iter()
            .map(|cell| json!([cell.x as i64, cell.y as i64]))
            .collect();
        case["cells"] = Value::Array(cells);
    }
    json!({
        "rule": "Линия «от себя» шириной 5 футов: центр клетки не дальше 2,5 фута от оси (центр клетки origin → центр клетки toward), впереди, не дальше length шагов главной оси; порядок — шаг, затем проекция; обрыв на первой непроходимой клетке.",
        "source": "rust/crates/sk-rules/src/areas/shape.rs self_line_cells; клиент — src/area-geometry.ts selfLineCells",
        "cases": list,
    })
}

#[test]
fn client_fixture_matches_the_server_formula() {
    let expected = cases();
    if std::env::var_os("SK_WRITE_FREE_LINE_CASES").is_some() {
        let mut text = serde_json::to_string_pretty(&expected).expect("JSON");
        text.push('\n');
        std::fs::write(CASES_PATH, text).expect("эталон пишется");
    }
    let stored: Value = serde_json::from_str(&std::fs::read_to_string(CASES_PATH).expect("эталон test/fixtures/free-line-cases.json")).expect("JSON");
    assert_eq!(stored, expected, "эталон клиента разошёлся с формулой сервера; пересоздать — SK_WRITE_FREE_LINE_CASES=1");
}
