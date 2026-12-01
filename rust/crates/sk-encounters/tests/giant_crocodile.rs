//! Р29 (решение владельца 1 декабря): гигантский крокодил SRD 5.2.1 в
//! каталоге и «Морской змей» Озера Двух Отражений вместо гиппопотама.
//!
//! Числа — SRD 5.2.1, с. 350 (PDF `SRD_CC_v5.2.1.pdf`, SHA-256 из
//! `SRD_5_2_1_SOURCE`). Запись — только для таблиц мест сценария: случайные
//! темы её не берут (`SRD_5_2_1_SCENARIO_ONLY`).

use serde_json::{json, Value};
use sk_encounters::encounter_assembler::{self as ea, place_table};

static SCENARIOS: &str = include_str!("../../../../data/campaign-scenarios-v1.json");
const CROCODILE: &str = "srd_5_2_1:giant-crocodile";

fn record() -> &'static Value {
    ea::SRD_5_2_1_MONSTER_ALLOWLIST.get(CROCODILE).expect("запись крокодила")
}

fn field(width: i64, height: i64) -> Vec<Value> {
    let mut cells = Vec::new();
    for y in 0..height {
        for x in 0..width {
            cells.push(json!({ "x": x, "y": y, "type": "floor", "revealed": true }));
        }
    }
    cells
}

fn input(theme: &str, difficulty: &str, size: i64, level: i64, seed: &str) -> Value {
    let party: Vec<Value> = (0..size).map(|index| json!({ "id": format!("hero-{}", index + 1), "level": level, "x": index, "y": 0 })).collect();
    json!({ "ruleset_id": "srd_5_2_1", "scene": { "cells": field(16, 12) }, "party": party, "difficulty": difficulty, "theme": theme, "seed": seed })
}

#[test]
fn the_record_carries_the_srd_stat_block_from_page_350() {
    let block = record();
    assert_eq!(block["name"], "Гигантский крокодил");
    assert_eq!(block["source_page"], 350);
    assert_eq!(block["creature_type"], "beast");
    // AC 14, Initiative −1, HP 85 (9d12 + 27), Speed 30 ft. (плавание 50 —
    // одно поле скорости каталога его не держит).
    assert_eq!((block["hp"].as_i64(), block["armor"].as_i64(), block["speed"].as_i64(), block["initiative_bonus"].as_i64()), (Some(85), Some(14), Some(30), Some(-1)));
    assert_eq!(block["abilities"], json!({ "str": 21, "dex": 9, "con": 17, "int": 2, "wis": 10, "cha": 7 }));
    // CR 5 (XP 1,800; PB +3).
    assert_eq!((block["challenge_rating"].as_str(), block["xp"].as_i64()), (Some("5"), Some(1_800)));
    assert!(block["source_url"].as_str().is_some_and(|url| url.starts_with("https://dnd.su/bestiary/")));
    assert_eq!(block["image"], "/assets/enemies/giant-crocodile.png");
    // Основная атака (поля старого контракта) — укус +8, 3к10+5.
    assert_eq!((block["attackBonus"].as_i64(), block["damageDice"].as_i64(), block["damageBonus"].as_i64()), (Some(8), Some(10), Some(5)));
}

#[test]
fn bite_and_tail_are_executable_profiles_of_one_multiattack() {
    let block = record();
    let profiles = block["action_profiles"].as_array().expect("профили");
    let ids: Vec<&str> = profiles.iter().filter_map(|profile| profile["id"].as_str()).collect();
    assert_eq!(ids, ["bite", "tail"]);
    // Мультиатака: один укус и один удар хвостом — оба профиля существуют.
    let multiattack = block["traits"].as_array().and_then(|traits| traits.iter().find(|item| item["id"] == "multiattack")).expect("мультиатака");
    assert_eq!(multiattack["action_counts"], json!({ "bite": 1, "tail": 1 }));
    for profile in profiles {
        let id = profile["id"].as_str().unwrap_or("");
        assert_eq!(profile["kind"], "melee", "{id}");
        assert_eq!(profile["attack_modifier"], 8, "{id}");
        sk_dice::parse_dice_expression(profile["damage_expression"].as_str().unwrap_or("")).unwrap_or_else(|error| panic!("{id}: {error}"));
        // Захват и сбивание действуют только на Большую цель и меньше.
        assert_eq!(profile["on_hit"]["target_size_max"], "large", "{id}");
    }
    let bite = &profiles[0];
    assert_eq!((bite["damage_expression"].as_str(), bite["damage_type"].as_str(), bite["range_feet"].as_i64()), (Some("3d10+5"), Some("piercing"), Some(5)));
    // Захват (СЛ высвобождения 15) движок держит так же, как паутину паука:
    // опутывание до начала следующего хода цели с СЛ из листа.
    assert_eq!(bite["on_hit"], json!({ "condition": "restrained", "duration": "until-next-turn", "escape_dc": 15, "target_size_max": "large" }));
    let tail = &profiles[1];
    assert_eq!((tail["damage_expression"].as_str(), tail["damage_type"].as_str(), tail["range_feet"].as_i64()), (Some("3d8+5"), Some("bludgeoning"), Some(10)));
    assert_eq!(tail["on_hit"], json!({ "condition": "prone", "duration": "until-next-turn", "target_size_max": "large" }));
}

#[test]
fn random_themes_never_assemble_the_crocodile() {
    assert_eq!(ea::SRD_5_2_1_SCENARIO_ONLY, [CROCODILE]);
    let mut assembled = 0;
    for theme in ea::ENCOUNTER_THEMES {
        for difficulty in ea::ENCOUNTER_DIFFICULTIES {
            for (size, level) in [(1, 7), (4, 7), (4, 10), (6, 15), (8, 20)] {
                for seed in 0..3 {
                    let Ok(proposal) = ea::assemble_encounter(Some(&input(theme, difficulty, size, level, &format!("croc-{theme}-{seed}")))) else { continue };
                    assembled += 1;
                    let enemies = proposal["enemies"].as_array().expect("враги");
                    assert!(enemies.iter().all(|enemy| enemy["stat_block_id"] != CROCODILE), "{theme}/{difficulty}/{size}×L{level}/{seed}: крокодил в случайной встрече");
                }
            }
        }
    }
    assert!(assembled > 500, "собрано только {assembled} встреч");
}

#[test]
fn the_lake_arrival_brings_the_crocodile_as_the_sea_serpent() {
    let catalog: Value = serde_json::from_str(SCENARIOS).expect("каталог сценариев");
    let scenario = catalog["scenarios"].as_array().and_then(|list| list.iter().find(|entry| entry["id"] == "astohan-dragon-hunt")).expect("Асстохан");
    let lake = scenario["locations"].as_array().and_then(|list| list.iter().find(|card| card["location_id"] == "astohan-mirror-lake")).expect("озеро");
    let encounter = &lake["encounter"];
    let variants = encounter["table"]["srd_5_2_1"].as_array().expect("таблица SRD");
    let serpent = variants.iter().find(|variant| variant["id"] == "lake-serpent").expect("вариант змея");
    assert_eq!(serpent["creatures"][0], json!({ "id": CROCODILE, "min": 1, "max": 1, "name": "Морской змей" }));
    // Гиппопотам остаётся в двух других вариантах озера и в каталоге.
    assert!(ea::SRD_5_2_1_MONSTER_ALLOWLIST.get("srd_5_2_1:hippopotamus").is_some());
    let (theme, difficulty) = (encounter["theme"].as_str().unwrap_or(""), encounter["difficulty"].as_str().unwrap_or(""));
    // Отряд 7–10 уровня из двух и более героев получает змея всегда.
    for (size, level) in [(2, 7), (4, 7), (4, 10), (6, 9)] {
        let request = input(theme, difficulty, size, level, &format!("lake:arrival:{size}x{level}"));
        let table = place_table::PlaceTable { variants, forbidden: &[], arrival: true };
        let mut dice = sk_dice::DiceService::deterministic(sk_dice::FixedRng(i64::MAX), "max");
        let proposal = place_table::assemble_place_encounter(Some(&request), &table, &mut dice).expect("сборка").expect("встреча прихода");
        let label = format!("{size}×L{level}");
        assert_eq!(proposal["place_table"]["variant_id"], "lake-serpent", "{label}");
        let enemies = proposal["enemies"].as_array().expect("враги");
        let crocodiles: Vec<&Value> = enemies.iter().filter(|enemy| enemy["stat_block_id"] == CROCODILE).collect();
        assert_eq!(crocodiles.len(), 1, "{label}");
        let crocodile = crocodiles[0];
        assert_eq!(crocodile["name"], "Морской змей 1", "{label}");
        assert_eq!((crocodile["hp"].as_i64(), crocodile["armor"].as_i64()), (Some(85), Some(14)), "{label}");
        // Огромное существо (Huge) — площадь 3×3 клетки.
        assert_eq!(crocodile["footprint"]["size"], 3, "{label}");
        assert_eq!(crocodile["provenance"]["source_page"], 350, "{label}");
        let spent = proposal["threat"]["spent_xp"].as_f64().unwrap_or(f64::MAX);
        assert!(spent <= proposal["threat"]["budget_xp"].as_f64().unwrap_or(0.0), "{label}: {}", proposal["threat"]);
        // Тело 3×3 не пересекает героев и других врагов.
        let mut occupied = std::collections::HashSet::new();
        for member in request["party"].as_array().into_iter().flatten() {
            occupied.insert((member["x"].as_i64().unwrap_or(0), member["y"].as_i64().unwrap_or(0)));
        }
        for enemy in enemies {
            let side = if enemy["stat_block_id"] == CROCODILE { 3 } else { 1 };
            for dx in 0..side {
                for dy in 0..side {
                    let cell = (enemy["x"].as_i64().unwrap_or(0) + dx, enemy["y"].as_i64().unwrap_or(0) + dy);
                    assert!(occupied.insert(cell), "{label}: клетка {cell:?} занята дважды");
                }
            }
        }
        eprintln!("{label}: {} — {}", proposal["threat"], enemies.len());
    }
}
