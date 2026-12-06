//! Повторяемый стенд сюжетных карт.
//!
//! Входной каталог — JSON-массив сцен или объект `{ "scenes": [...] }`.
//! Поле `corpusId` берёт исходное описание и жителей из корпуса сцен.
//! Поле `expected` задаёт независимый список конкретных assetId для проверки.
//!
//! Пример:
//! ```text
//! cargo run --manifest-path rust/Cargo.toml --release -p sk-director --example story_map_survey -- --catalog tools/fixtures/story-map-survey.json --seeds s1,s2,s3
//! ```
//!
//! Стенд намеренно вызывает тот же `generate_scene_geometry`, что и сервер.
//! Он только читает каталог и печатает JSON, production-код не меняет.

use std::collections::HashSet;
use std::env;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};
use sk_director::adventure_director::generate_scene_geometry_with;
use sk_map_core::map_quality::{audit_tactical_map, count_platforms, platform_cells, prop_cells, program_report, ProgramOptions, SETTLEMENT_MIN_SIZE};
use sk_scene_base::scene_requirements::{requirement_assets, requirement_terrain, scene_map_requirements_for};
use sk_tactical::tactical_map::{edge_between, reachable_cells, serialize_tactical_map, TacticalMap};
use sk_themes::scene_themes::resolve_scene_theme;

const DEFAULT_CORPUS: &str = "test/fixtures/scene-programs/corpus.json";

#[derive(Debug)]
struct Options {
    catalog: PathBuf,
    corpus: PathBuf,
    seeds: Vec<String>,
}

fn usage() -> &'static str {
    "story_map_survey --catalog <file> --seeds <seed[,seed...]> [--corpus <file>]"
}

fn parse_options() -> Result<Options, String> {
    let mut catalog = None;
    let mut corpus = PathBuf::from(DEFAULT_CORPUS);
    let mut seeds = Vec::new();
    let args: Vec<String> = env::args().skip(1).collect();
    let mut index = 0;
    while index < args.len() {
        let flag = &args[index];
        match flag.as_str() {
            "--catalog" | "--corpus" | "--seeds" => {
                index += 1;
                let value = args.get(index).ok_or_else(|| format!("{flag} требует значения\n{}", usage()))?;
                match flag.as_str() {
                    "--catalog" => catalog = Some(PathBuf::from(value)),
                    "--corpus" => corpus = PathBuf::from(value),
                    "--seeds" => seeds.extend(value.split(',').map(str::trim).filter(|seed| !seed.is_empty()).map(str::to_string)),
                    _ => unreachable!(),
                }
            }
            "-h" | "--help" => {
                println!("{}", usage());
                std::process::exit(0);
            }
            other => return Err(format!("неизвестный аргумент {other}\n{}", usage())),
        }
        index += 1;
    }
    let catalog = catalog.ok_or_else(|| format!("не указан --catalog\n{}", usage()))?;
    if seeds.is_empty() {
        return Err(format!("нужен хотя бы один seed через --seeds\n{}", usage()));
    }
    Ok(Options { catalog, corpus, seeds })
}

fn read_json(path: &Path) -> Result<Value, String> {
    let text = fs::read_to_string(path).map_err(|error| format!("{}: {error}", path.display()))?;
    serde_json::from_str(&text).map_err(|error| format!("{}: {error}", path.display()))
}

fn scenes_from_catalog(value: &Value) -> Result<&[Value], String> {
    match value {
        Value::Array(scenes) => Ok(scenes),
        Value::Object(object) => object
            .get("scenes")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .ok_or_else(|| "каталог должен быть массивом или объектом со списком scenes".into()),
        _ => Err("каталог должен быть массивом или объектом со списком scenes".into()),
    }
}

fn corpus_scenes(value: &Value) -> &[Value] {
    value.get("scenes").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn scene_id(value: &Value, fallback: usize) -> String {
    value.get("id").and_then(Value::as_str).filter(|id| !id.is_empty()).map(str::to_string).unwrap_or_else(|| format!("scene-{fallback}"))
}

fn overlay(base: &Value, extra: &Value) -> Value {
    let mut result = match base {
        Value::Object(object) => object.clone(),
        _ => Map::new(),
    };
    if let Value::Object(object) = extra {
        for (key, value) in object {
            if key != "input" && key != "corpusId" {
                result.insert(key.clone(), value.clone());
            }
        }
        if let Some(Value::Object(input)) = object.get("input") {
            let mut nested = result.get("input").and_then(Value::as_object).cloned().unwrap_or_default();
            nested.extend(input.clone());
            result.insert("input".into(), Value::Object(nested));
        }
    }
    Value::Object(result)
}

fn linked_scene(scene: &Value, corpus: &[Value]) -> Result<Value, String> {
    let Some(id) = scene.get("corpusId").and_then(Value::as_str) else { return Ok(scene.clone()) };
    let base = corpus.iter().find(|candidate| candidate.get("id").and_then(Value::as_str) == Some(id));
    base.map(|base| overlay(base, scene)).ok_or_else(|| format!("corpusId {id:?} не найден в корпусе"))
}

fn build_input(scene: &Value, seed: &str) -> (Value, Value) {
    let nested = scene.get("input").and_then(Value::as_object).cloned().unwrap_or_default();
    let mut input = nested;
    for key in ["location", "theme", "settlementType", "worldKind", "sceneKind", "danger", "map", "levels", "requirements", "program", "entrySide", "useLibrary", "biome", "worldDescription"] {
        if !input.contains_key(key) {
            if let Some(value) = scene.get(key) {
                input.insert(key.into(), value.clone());
            }
        }
    }
    if !input.contains_key("description") {
        if let Some(value) = scene.get("description").or_else(|| scene.get("text")) {
            input.insert("description".into(), value.clone());
        }
    }
    input.insert("seed".into(), Value::String(seed.to_string()));
    if !input.contains_key("useLibrary") {
        input.insert("useLibrary".into(), Value::Bool(false));
    }

    let program = input.get("program").cloned().filter(|value| value.is_object() || value.is_array()).unwrap_or_else(|| {
        let location = input.get("location").cloned().unwrap_or_else(|| Value::String(String::new()));
        let description = input.get("description").cloned().unwrap_or_else(|| Value::String(String::new()));
        let texts = json!([location, description]);
        let npcs = scene.get("npcs");
        let landmarks = input.get("map").and_then(|map| map.get("design")).and_then(|design| design.get("landmarks"));
        scene_map_requirements_for(&texts, npcs, landmarks).map(|program| program.to_value()).unwrap_or(Value::Null)
    });
    if !program.is_null() {
        input.insert("program".into(), program.clone());
        if !input.contains_key("requirements") {
            input.insert("requirements".into(), program.get("items").cloned().unwrap_or_else(|| Value::Array(Vec::new())));
        }
    }
    (Value::Object(input), program)
}

fn explicit_expected_values(scene: &Value) -> Vec<String> {
    let candidate = scene
        .get("expected")
        .or_else(|| scene.get("expectedAssetIds"))
        .or_else(|| scene.get("expected_asset_ids"))
        .or_else(|| scene.get("expect").and_then(|expect| expect.get("assetIds")));
    candidate
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect()
}

fn blocked_cells(map: &TacticalMap) -> HashSet<(i64, i64)> {
    map.props
        .iter()
        .filter(|prop| prop.blocks_move && prop.mount.is_none())
        .flat_map(prop_cells)
        .filter_map(|spot| spot.key())
        .collect()
}

fn entry_reachability(map: &TacticalMap) -> (Value, HashSet<(i64, i64)>) {
    let Some(point) = map.spawn_points.iter().find(|point| point.role == "party") else {
        return (Value::Null, HashSet::new());
    };
    let blocked = blocked_cells(map);
    let reached = reachable_cells(map, point.x, point.y, true, Some(&blocked));
    (json!({ "x": point.x, "y": point.y, "role": point.role }), reached.into_iter().collect())
}

/// Подход к предмету не пересекает стену. Проверка повторяет смысл `near` в
/// `program_report`, но оставляет результат стенда самодостаточным.
fn reachable_near(map: &TacticalMap, reached: &HashSet<(i64, i64)>, x: i64, y: i64) -> bool {
    if reached.contains(&(x, y)) {
        return true;
    }
    [(1, 0), (-1, 0), (0, 1), (0, -1)].iter().any(|(dx, dy)| {
        let next = (x + dx, y + dy);
        reached.contains(&next) && !edge_between(map, next.0, next.1, x, y).ok().flatten().is_some_and(|edge| edge.blocks_move)
    })
}

fn prop_reachable(map: &TacticalMap, prop: &sk_tactical::tactical_map::TacticalProp, reached: &HashSet<(i64, i64)>) -> bool {
    prop_cells(prop).iter().filter_map(|spot| spot.key()).any(|(x, y)| reachable_near(map, reached, x, y))
}

fn expected_asset_report(map: &TacticalMap, expected: &[String], reached: &HashSet<(i64, i64)>) -> Value {
    let rows = expected.iter().map(|requested| {
        let matching: Vec<_> = map.props.iter().filter(|prop| prop.asset_id == *requested).collect();
        let reachable = matching.iter().any(|prop| prop_reachable(map, prop, reached));
        json!({
            "asset_id": requested,
            "present": !matching.is_empty(),
            "count": matching.len(),
            "reachable": reachable,
        })
    }).collect();
    Value::Array(rows)
}

fn required_count(item: &Value) -> usize {
    item.get("count").and_then(Value::as_f64).filter(|count| count.is_finite() && *count > 0.0).map(|count| count.round() as usize).unwrap_or(1)
}

fn requirement_report(map: &TacticalMap, program: &Value, reached: &HashSet<(i64, i64)>) -> Value {
    let rows = program
        .get("items")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let id = item.get("id")?.as_str()?;
            let assets: Vec<String> = requirement_assets(id).into_iter().map(str::to_string).collect();
            let required = required_count(item);
            let (count, reachable) = if requirement_terrain(id) == Some("platform") {
                let cells = platform_cells(map);
                let connected = cells.iter().filter(|(x, y)| reachable_near(map, reached, *x, *y)).count();
                (count_platforms(map), connected > 0)
            } else {
                let matching: Vec<_> = map.props.iter().filter(|prop| assets.iter().any(|asset| asset == &prop.asset_id)).collect();
                (matching.len(), matching.iter().any(|prop| prop_reachable(map, prop, reached)))
            };
            Some(json!({
                "requirement": id,
                "asset_ids": assets,
                "required_count": required,
                "count": count,
                "present": count >= required,
                "reachable": reachable,
                "terrain": requirement_terrain(id),
            }))
        })
        .collect();
    Value::Array(rows)
}

fn survey_scene(scene: &Value, scene_index: usize, seed: &str, catalog_version: &Value) -> Result<Value, String> {
    let (input, program) = build_input(scene, seed);
    let geometry = generate_scene_geometry_with(&input, None).map_err(|error| format!("{}", error))?;
    // Отчёт хвоста отделки: какие стадии приняты, какие откачены и почему.
    let stages: Vec<Value> = geometry.stages.iter().map(|stage| stage.to_json()).collect();
    let map = geometry.map;
    let structural = audit_tactical_map(&map);
    let theme_input = if let Value::Object(mut object) = input.clone() {
        let request = object.get("map").cloned().unwrap_or_else(|| json!({}));
        object.insert("request".into(), request);
        Value::Object(object)
    } else {
        input.clone()
    };
    let matched = resolve_scene_theme(&theme_input);
    let settlement = matched.kind == "settlement";
    let program_result = program_report(&map, &program, &ProgramOptions { min_size: settlement.then_some(SETTLEMENT_MIN_SIZE), open_scene: settlement });
    let (entry, reached) = entry_reachability(&map);
    let expected = explicit_expected_values(scene);
    let serialized = serialize_tactical_map(&map).map_err(|error| format!("{}", error))?;
    Ok(json!({
        "scene_id": scene_id(scene, scene_index),
        "seed": seed,
        "catalog_version": catalog_version,
        "metadata": {
            "map_version": map.version,
            "generator": { "id": map.generator.id, "version": map.generator.version },
            "map_seed": map.seed,
            "width": map.width,
            "height": map.height,
        },
        "entry": entry,
        "stages": stages,
        "reachable_cells": reached.len(),
        "expected_assets": expected_asset_report(&map, &expected, &reached),
        "requirements": requirement_report(&map, &program, &reached),
        "structural": structural.to_json(),
        "program": program_result.to_json(),
        "problems": {
            "structure": structural.problems.iter().map(|problem| problem.to_json()).collect::<Vec<_>>(),
            "program": program_result.problems.iter().map(|problem| problem.to_json()).collect::<Vec<_>>(),
        },
        "map": serialized,
    }))
}

fn main() -> Result<(), String> {
    let options = parse_options()?;
    let catalog = read_json(&options.catalog)?;
    let corpus_value = read_json(&options.corpus)?;
    let scenes = scenes_from_catalog(&catalog)?;
    let corpus = corpus_scenes(&corpus_value);
    let catalog_version = catalog.get("version").cloned().unwrap_or(Value::Null);
    let stdout = io::stdout();
    let mut output = io::BufWriter::new(stdout.lock());
    output.write_all(b"{\"tool\":\"story_map_survey\",\"tool_version\":\"1\",\"catalog\":").map_err(|error| error.to_string())?;
    serde_json::to_writer(&mut output, &options.catalog.to_string_lossy().to_string()).map_err(|error| error.to_string())?;
    output.write_all(b",\"corpus\":").map_err(|error| error.to_string())?;
    serde_json::to_writer(&mut output, &options.corpus.to_string_lossy().to_string()).map_err(|error| error.to_string())?;
    output.write_all(b",\"seeds\":").map_err(|error| error.to_string())?;
    serde_json::to_writer(&mut output, &options.seeds).map_err(|error| error.to_string())?;
    output.write_all(b",\"results\":[").map_err(|error| error.to_string())?;
    let mut first = true;
    for (scene_index, scene) in scenes.iter().enumerate() {
        let linked = linked_scene(scene, corpus)?;
        for seed in &options.seeds {
            if !first {
                output.write_all(b",").map_err(|error| error.to_string())?;
            }
            first = false;
            let result = survey_scene(&linked, scene_index, seed, &catalog_version)?;
            serde_json::to_writer(&mut output, &result).map_err(|error| error.to_string())?;
        }
    }
    output.write_all(b"]}\n").map_err(|error| error.to_string())?;
    output.flush().map_err(|error| error.to_string())?;
    Ok(())
}
