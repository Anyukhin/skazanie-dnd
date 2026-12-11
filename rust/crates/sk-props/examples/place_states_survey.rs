//! Стенд состояний места: берёт вывод `story_map_survey` и применяет к картам
//! выбранное состояние. Формат вывода тот же, поэтому кадры снимает
//! `tools/story-map-compare.mjs`.
//!
//! ```sh
//! cargo run --release --locked -p sk-props --example place_states_survey -- \
//!   --input before.json --state burned [--scenes preset-tavern,preset-manor] \
//!   [--seeds s1,s2] [--intensity 0.7] > burned.json
//! ```
//!
//! `--state` принимает и несколько состояний через запятую — они применяются
//! по порядку. Отчёт по каждой карте печатается в stderr.

use std::fs;
use std::process::ExitCode;

use serde_json::{json, Value};
use sk_props::place_states::{apply_place_states, PlaceState, PlaceStateOptions};
use sk_tactical::tactical_map::{deserialize_tactical_map, serialize_tactical_map};

fn argument(name: &str) -> Option<String> {
    let mut arguments = std::env::args().skip(1);
    while let Some(key) = arguments.next() {
        if key == name {
            return arguments.next();
        }
    }
    None
}

fn list(name: &str) -> Option<Vec<String>> {
    argument(name).map(|value| value.split(',').filter(|part| !part.is_empty()).map(str::to_string).collect())
}

fn main() -> ExitCode {
    let Some(input) = argument("--input") else {
        eprintln!("нужен --input <вывод story_map_survey>");
        return ExitCode::from(2);
    };
    let Some(states) = list("--state").map(|names| names.iter().filter_map(|name| PlaceState::parse(name)).collect::<Vec<_>>()).filter(|states| !states.is_empty()) else {
        eprintln!("нужен --state burned|flooded|abandoned|occupied (можно несколько через запятую)");
        return ExitCode::from(2);
    };
    let intensity = argument("--intensity").and_then(|value| value.parse::<f64>().ok()).unwrap_or(0.7);
    let scenes = list("--scenes");
    let seeds = list("--seeds");
    let text = match fs::read_to_string(&input) {
        Ok(text) => text,
        Err(error) => {
            eprintln!("не читается {input}: {error}");
            return ExitCode::from(2);
        }
    };
    let mut survey: Value = match serde_json::from_str(text.trim_start_matches('\u{feff}')) {
        Ok(value) => value,
        Err(error) => {
            eprintln!("не разбирается {input}: {error}");
            return ExitCode::from(2);
        }
    };
    let rows = survey.get_mut("results").and_then(Value::as_array_mut).map(std::mem::take).unwrap_or_default();
    let mut kept = Vec::new();
    for mut row in rows {
        let scene = row["scene_id"].as_str().unwrap_or_default().to_string();
        let seed = row["seed"].as_str().unwrap_or_default().to_string();
        if scenes.as_ref().is_some_and(|wanted| !wanted.contains(&scene)) || seeds.as_ref().is_some_and(|wanted| !wanted.contains(&seed)) {
            continue;
        }
        let mut map = match deserialize_tactical_map(&row["map"]) {
            Ok(map) => map,
            Err(error) => {
                eprintln!("{scene} {seed}: карта не читается: {}", error.message);
                continue;
            }
        };
        let reports = apply_place_states(&mut map, &states, &PlaceStateOptions { seed: &seed, intensity, origin: None });
        for report in &reports {
            eprintln!("{scene} {seed}: {}", report.to_json());
        }
        match serialize_tactical_map(&map) {
            Ok(value) => row["map"] = value,
            Err(error) => {
                eprintln!("{scene} {seed}: карта не пишется: {}", error.message);
                continue;
            }
        }
        row["place_states"] = json!(reports.iter().map(|report| report.to_json()).collect::<Vec<_>>());
        kept.push(row);
    }
    survey["results"] = Value::Array(kept);
    println!("{survey}");
    ExitCode::SUCCESS
}
