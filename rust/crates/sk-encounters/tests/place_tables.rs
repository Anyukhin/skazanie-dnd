//! План Асстохана, 5.4 «Встречи по месту» (находка П8): таблица места
//! сценария, кости сервера и запрет типов существ.
//!
//! Таблицы берутся из настоящего каталога сценариев
//! (`data/campaign-scenarios-v1.json`); кости — `sk_dice::DiceService` с
//! детерминированным источником чисел по сиду.

use std::collections::{BTreeSet, HashSet};

use serde_json::{json, Value};
use sk_encounters::encounter_assembler::{self as ea, place_table};

static SCENARIOS: &str = include_str!("../../../../data/campaign-scenarios-v1.json");

/// Источник чисел по сиду (линейный конгруэнтный): разные сиды — разные броски.
struct SeededRng(u64);

impl sk_dice::Rng for SeededRng {
    fn randint(&mut self, minimum: i64, maximum: i64) -> Result<i64, sk_dice::DiceError> {
        self.0 = self.0.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        let span = (maximum - minimum + 1) as u64;
        Ok(minimum + ((self.0 >> 33) % span) as i64)
    }
}

fn dice(seed: u64) -> sk_dice::DiceService<SeededRng> {
    sk_dice::DiceService::deterministic(SeededRng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ 0xD1B5_4A32_D192_ED03), "place-table")
}

fn scenario() -> Value {
    let catalog: Value = serde_json::from_str(SCENARIOS).expect("каталог сценариев");
    catalog["scenarios"].as_array().and_then(|list| list.iter().find(|entry| entry["id"] == "astohan-dragon-hunt")).cloned().expect("сценарий Асстохана")
}

fn forbidden(scenario: &Value) -> Vec<String> {
    scenario["forbidden_creature_types"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect()
}

/// Места с таблицей: `(location_id, theme, difficulty, encounter.table)`.
fn table_places(scenario: &Value) -> Vec<(String, String, String, Value)> {
    scenario["locations"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|card| card["encounter"]["table"].is_object())
        .map(|card| {
            let encounter = &card["encounter"];
            (card["location_id"].as_str().unwrap_or("").to_string(), encounter["theme"].as_str().unwrap_or("").to_string(), encounter["difficulty"].as_str().unwrap_or("").to_string(), encounter["table"].clone())
        })
        .collect()
}

/// Сцена 16×10: комната отряда (x 0–9) и за стеной с дверью (x 10) — вторая
/// комната (x 11–15). Враг встречи обязан стоять по эту сторону двери.
const WALL_X: i64 = 10;

fn two_rooms() -> Vec<Value> {
    let mut cells = Vec::new();
    for y in 0..10 {
        for x in 0..16 {
            let kind = if x == WALL_X { if y == 5 { "door" } else { "wall" } } else { "floor" };
            cells.push(json!({ "x": x, "y": y, "type": kind, "revealed": true }));
        }
    }
    cells
}

fn party(size: i64, level: i64) -> Vec<Value> {
    (0..size).map(|index| json!({ "id": format!("hero-{}", index + 1), "level": level, "x": index, "y": 0 })).collect()
}

fn input(ruleset: &str, theme: &str, difficulty: &str, size: i64, level: i64, seed: &str) -> Value {
    json!({ "ruleset_id": ruleset, "scene": { "cells": two_rooms() }, "party": party(size, level), "difficulty": difficulty, "theme": theme, "seed": seed })
}

fn composition(proposal: &Value) -> String {
    proposal["place_table"]["composition"].as_array().into_iter().flatten().map(|entry| format!("{}×{}", entry["id"].as_str().unwrap_or(""), entry["count"])).collect::<Vec<_>>().join(",")
}

fn assert_proposal_sound(proposal: &Value, forbidden: &[String], label: &str) {
    let enemies = proposal["enemies"].as_array().expect("враги");
    assert!(!enemies.is_empty(), "{label}: пустая встреча");
    let spent = proposal["threat"]["spent_xp"].as_f64().expect("опыт");
    let budget = proposal["threat"]["budget_xp"].as_f64().expect("бюджет");
    assert!(spent > 0.0 && spent <= budget, "{label}: {spent} вне бюджета {budget}");
    assert!(enemies.len() as i64 <= proposal["threat"]["quantity_cap"].as_i64().unwrap_or(0), "{label}: сверх предела числа");
    let composition = proposal["place_table"]["composition"].as_array().expect("состав");
    let counted: i64 = composition.iter().map(|entry| entry["count"].as_i64().unwrap_or(0)).sum();
    assert_eq!(counted, enemies.len() as i64, "{label}: состав и враги расходятся");
    for entry in composition {
        let kind = entry["creature_type"].as_str().unwrap_or("");
        assert!(!kind.is_empty() && !forbidden.iter().any(|banned| banned == kind), "{label}: тип {kind}");
    }
    let ids: HashSet<&str> = composition.iter().filter_map(|entry| entry["id"].as_str()).collect();
    let mut occupied = HashSet::new();
    for enemy in enemies {
        assert!(ids.contains(enemy["stat_block_id"].as_str().unwrap_or("")), "{label}: враг вне состава {enemy}");
        let (x, y) = (enemy["x"].as_i64().expect("x"), enemy["y"].as_i64().expect("y"));
        let width = enemy["footprint"]["width"].as_i64().unwrap_or(1).max(1);
        let height = enemy["footprint"]["height"].as_i64().unwrap_or(1).max(1);
        for dx in 0..width {
            for dy in 0..height {
                // По эту сторону стены с дверью: ни клетки тела за стеной.
                assert!(x + dx < WALL_X, "{label}: {} за стеной ({x},{y})", enemy["name"]);
                assert!(occupied.insert((x + dx, y + dy)), "{label}: тела пересеклись");
            }
        }
    }
}

#[test]
fn the_scenario_forbids_dragons_and_six_places_hold_tables() {
    let scenario = scenario();
    assert_eq!(forbidden(&scenario), vec!["dragon".to_string()]);
    let places: BTreeSet<String> = table_places(&scenario).into_iter().map(|(id, ..)| id).collect();
    let expected: BTreeSet<String> =
        ["astohan-ash-watch", "astohan-wild-forest", "astohan-mirror-lake", "astohan-cursed-woods", "astohan-smugglers-cave", "astohan-obsidian-pass"].into_iter().map(str::to_string).collect();
    assert_eq!(places, expected);
    for (place, _, _, table) in table_places(&scenario) {
        for ruleset in place_table::PLACE_TABLE_RULESETS {
            let variants = table[ruleset].as_array().unwrap_or_else(|| panic!("{place}: нет таблицы {ruleset}"));
            place_table::check_place_table(ruleset, variants, &forbidden(&scenario)).unwrap_or_else(|error| panic!("{place}: {error}"));
        }
    }
}

fn assemble(request: &Value, variants: &[Value], banned: &[String], arrival: bool, seed: u64) -> Option<Value> {
    let table = place_table::PlaceTable { variants, forbidden: banned, arrival };
    place_table::assemble_place_encounter(Some(request), &table, &mut dice(seed)).expect("сборка")
}

/// Вариант встречи прихода таблицы.
fn arrival_variant(variants: &[Value]) -> &Value {
    variants.iter().find(|variant| variant["arrival"] == true).expect("вариант прихода")
}

#[test]
fn four_dice_seeds_give_three_compositions_per_place_within_budget_without_dragons() {
    let scenario = scenario();
    let banned = forbidden(&scenario);
    for (place, theme, difficulty, table) in table_places(&scenario) {
        for ruleset in place_table::PLACE_TABLE_RULESETS {
            let variants = table[ruleset].as_array().expect("варианты");
            // Отряд бота Асстохана — четыре героя 7-го уровня (старт сценария).
            let request = input(ruleset, &theme, &difficulty, 4, 7, &format!("{place}:encounter-1"));
            let mut seen = BTreeSet::new();
            for seed in 1..=4u64 {
                let label = format!("{place}/{ruleset}/4×L7/сид {seed}");
                let proposal = assemble(&request, variants, &banned, false, seed).unwrap_or_else(|| panic!("{label}: ни один вариант не годится"));
                assert_proposal_sound(&proposal, &banned, &label);
                assert_eq!(proposal["theme"], theme.as_str(), "{label}");
                assert_eq!(proposal["place_table"]["ruleset_id"], ruleset, "{label}");
                // Тот же сид — тот же состав: выбор — только кости.
                assert_eq!(assemble(&request, variants, &banned, false, seed), Some(proposal.clone()), "{label}: недетерминированно");
                seen.insert(composition(&proposal));
            }
            eprintln!("{place}/{ruleset}: {seen:?}");
            assert!(seen.len() >= 3, "{place}/{ruleset}: четыре сида дали {} состава: {seen:?}", seen.len());
        }
    }
}

#[test]
fn party_size_caps_the_group_and_unfit_variants_are_not_chosen() {
    let scenario = scenario();
    let banned = forbidden(&scenario);
    let mut below_floor = Vec::new();
    for (place, theme, difficulty, table) in table_places(&scenario) {
        for ruleset in place_table::PLACE_TABLE_RULESETS {
            let variants = table[ruleset].as_array().expect("варианты");
            for (size, level) in [(1, 7), (2, 7), (4, 7), (4, 10)] {
                let request = input(ruleset, &theme, &difficulty, size, level, &format!("{place}:encounter-1"));
                // Варианты, которые на `min` не помещаются (сухой прогон на
                // минимальных костях каждого варианта по отдельности).
                let fits: Vec<&str> = variants
                    .iter()
                    .filter(|variant| assemble(&request, std::slice::from_ref(*variant), &banned, false, 1).is_some())
                    .filter_map(|variant| variant["id"].as_str())
                    .collect();
                for seed in 1..=4u64 {
                    let label = format!("{place}/{ruleset}/{size}×L{level}/сид {seed}");
                    let Some(proposal) = assemble(&request, variants, &banned, false, seed) else {
                        assert!(fits.is_empty(), "{label}: годные варианты {fits:?}, а состава нет");
                        continue;
                    };
                    assert_proposal_sound(&proposal, &banned, &label);
                    let quantity = proposal["enemies"].as_array().map_or(0, Vec::len);
                    let cap = place_table::PLACE_TABLE_CREATURES_PER_HERO * size as usize + place_table::PLACE_TABLE_LEADERS;
                    assert!(quantity <= cap, "{label}: {quantity} существ на {size} героев");
                    let variant_id = proposal["place_table"]["variant_id"].as_str().unwrap_or("");
                    assert!(fits.contains(&variant_id), "{label}: выбран вариант {variant_id}, не помещающийся на min");
                    let (spent, lower) = (proposal["threat"]["spent_xp"].as_f64().unwrap_or(0.0), proposal["threat"]["lower_xp"].as_f64().unwrap_or(0.0));
                    if spent < lower {
                        below_floor.push(format!("{label}: {variant_id} {spent}/{lower}"));
                    }
                }
            }
        }
    }
    eprintln!("ниже нижней границы сложности ({}):\n{}", below_floor.len(), below_floor.join("\n"));
}

#[test]
fn the_arrival_encounter_is_always_the_promised_variant() {
    let scenario = scenario();
    let banned = forbidden(&scenario);
    for (place, theme, difficulty, table) in table_places(&scenario) {
        for ruleset in place_table::PLACE_TABLE_RULESETS {
            let variants = table[ruleset].as_array().expect("варианты");
            let promised = arrival_variant(variants)["id"].as_str().expect("id").to_string();
            let request = input(ruleset, &theme, &difficulty, 4, 7, &format!("{place}:arrival"));
            for seed in 1..=8u64 {
                let label = format!("{place}/{ruleset}/сид {seed}");
                let proposal = assemble(&request, variants, &banned, true, seed).unwrap_or_else(|| panic!("{label}: нет встречи прихода"));
                assert_proposal_sound(&proposal, &banned, &label);
                assert_eq!(proposal["place_table"]["variant_id"], promised.as_str(), "{label}");
                assert_eq!(proposal["place_table"]["arrival"], true, "{label}");
            }
        }
    }
    // Озеро обещает змея: замена на листе водяного элементаля (2014) и
    // гигантского крокодила (SRD 5.2.1, Р29) зовётся в сцене «Морской змей».
    let (place, theme, difficulty, table) = table_places(&scenario).into_iter().find(|(id, ..)| id == "astohan-mirror-lake").expect("озеро");
    for (ruleset, sheet) in [("dnd_5e_2014", "dnd_5e_2014:monster:water-elemental"), ("srd_5_2_1", "srd_5_2_1:giant-crocodile")] {
        let request = input(ruleset, &theme, &difficulty, 4, 7, &format!("{place}:arrival"));
        let proposal = assemble(&request, table[ruleset].as_array().expect("варианты"), &banned, true, 3).expect("змей");
        let serpent = proposal["enemies"].as_array().into_iter().flatten().find(|enemy| enemy["stat_block_id"] == sheet).unwrap_or_else(|| panic!("{ruleset}: нет змея в {proposal}"));
        assert_eq!(serpent["name"], "Морской змей 1", "{ruleset}");
    }
}

#[test]
fn rolls_go_through_the_server_dice_with_hidden_visibility() {
    let scenario = scenario();
    let (place, theme, difficulty, table) = table_places(&scenario).into_iter().find(|(id, ..)| id == "astohan-mirror-lake").expect("озеро");
    let variants = table["dnd_5e_2014"].as_array().expect("варианты");
    let request = input("dnd_5e_2014", &theme, &difficulty, 4, 7, &format!("{place}:encounter-1"));
    // Последовательность исчерпается — сборщик обязан был спросить кости, а
    // не выбрать сам; отказ костей — отказ сборки, а не тихий вариант.
    let mut empty = sk_dice::DiceService::deterministic(sk_dice::SequenceRng::new(Vec::<i64>::new()), "empty");
    let table = place_table::PlaceTable { variants, forbidden: &[], arrival: false };
    let error = place_table::assemble_place_encounter(Some(&request), &table, &mut empty).expect_err("без костей нет состава");
    assert_eq!(error.code(), Some("ENCOUNTER_DICE_FAILED"));
    // Минимальные кости — первый годный вариант, добранный до нижней границы сложности.
    let mut minimum = sk_dice::DiceService::deterministic(sk_dice::FixedRng(i64::MIN), "min");
    let proposal = place_table::assemble_place_encounter(Some(&request), &table, &mut minimum).expect("сборка").expect("состав");
    assert_eq!(proposal["place_table"]["variant_id"], "lake-serpent");
    assert!(proposal["threat"]["spent_xp"].as_f64() >= proposal["threat"]["lower_xp"].as_f64(), "{}", proposal["threat"]);
}

#[test]
fn a_table_that_does_not_fit_the_party_yields_none() {
    // Отряд первого уровня: стихийный «змей» озера (ПО 5) вне бестиария
    // уровня, и ни один вариант озера в бюджет не помещается.
    let scenario = scenario();
    let (_, theme, difficulty, table) = table_places(&scenario).into_iter().find(|(id, ..)| id == "astohan-mirror-lake").expect("озеро");
    let variants = table["dnd_5e_2014"].as_array().expect("варианты");
    let request = input("dnd_5e_2014", &theme, &difficulty, 1, 1, "lake:weak");
    assert_eq!(assemble(&request, variants, &[], false, 1), None);
    assert_eq!(assemble(&request, variants, &[], true, 1), None, "и встреча прихода не обрезается до пустой");
}

#[test]
fn forbidden_types_leave_the_theme_and_an_empty_list_keeps_it_byte_for_byte() {
    let banned = vec!["dragon".to_string()];
    let mut dragons_before = 0;
    for level in [3, 5, 7, 10] {
        for seed in 0..12 {
            for difficulty in ea::ENCOUNTER_DIFFICULTIES {
                let request = input("dnd_5e_2014", "wilderness", difficulty, 4, level, &format!("wild-{level}-{seed}"));
                let before = ea::assemble_encounter(Some(&request)).expect("сборка по теме");
                assert_eq!(place_table::assemble_encounter_excluding(Some(&request), &[]).expect("без запрета"), before, "пустой список — прежний путь");
                let types = |proposal: &Value| -> Vec<String> {
                    proposal["enemies"].as_array().into_iter().flatten().map(|enemy| enemy["creature_type"].as_str().or_else(|| enemy["type"].as_str()).unwrap_or("").to_lowercase()).collect()
                };
                dragons_before += types(&before).iter().filter(|kind| kind.as_str() == "dragon").count();
                let after = place_table::assemble_encounter_excluding(Some(&request), &banned).expect("сборка без драконов");
                assert!(!types(&after).iter().any(|kind| kind == "dragon"), "L{level}/{difficulty}/{seed}: дракон в {after}");
                // В теме без драконов в ростере запрет ничего не меняет.
                for (ruleset, theme) in [("dnd_5e_2014", "undead"), ("dnd_5e_2014", "raiders"), ("srd_5_2_1", "undead"), ("srd_5_2_1", "goblinoids")] {
                    let request = input(ruleset, theme, difficulty, 4, level, &format!("{theme}-{level}-{seed}"));
                    let plain = ea::assemble_encounter(Some(&request)).expect("сборка по теме");
                    assert_eq!(place_table::assemble_encounter_excluding(Some(&request), &banned).expect("с запретом"), plain, "{ruleset}/{theme}/L{level}/{difficulty}/{seed}");
                }
            }
        }
    }
    // Тема дикой местности 2014 и правда выдаёт драконов (находка П8: вирмлинг
    // на заставе) — иначе проверка выше ничего не стережёт.
    assert!(dragons_before > 0, "тема wilderness 2014 не дала ни одного дракона");
}
