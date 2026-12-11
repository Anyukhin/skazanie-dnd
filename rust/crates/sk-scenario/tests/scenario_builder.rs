//! Сценарий по сиду (этап В1): сборщик даёт сценарий схемы авторского,
//! который проходит проверку каталога, держит два пути к каждому узлу и к
//! финалу, детерминирован по сиду и различается между сидами.

use std::collections::{BTreeMap, BTreeSet, HashSet, VecDeque};

use serde_json::Value;
use sk_scenario::campaign_scenario::validate_campaign_scenario;
use sk_scenario::scenario_builder::{
    build_generated_scenario, build_generated_scenario_with, check_skeleton_catalog, parse_skeleton_catalog, skeleton_boss_monsters, skeleton_ids, BuildChoice,
    GeneratedScenario, ScenarioBuildInput, WorldNpc,
};

const WORLDS: &str = include_str!("../../../../data/campaign-worlds-v1.json");
const SKELETONS: &str = include_str!("../../../../data/scenario-skeletons-v1.json");
/// Навыки, удача которых открывает запись сцены (как в `scenario_two_paths`).
const RECORD_SKILLS: [&str; 8] = ["perception", "investigation", "survival", "medicine", "history", "arcana", "religion", "nature"];

fn worlds() -> Vec<Value> {
    let raw: Value = serde_json::from_str(WORLDS).expect("каталог миров");
    raw["templates"].as_array().expect("templates").iter().filter(|world| world["id"] != "astohan-plains").cloned().collect()
}

fn start_of(world: &Value) -> String {
    let scene = &world["opening"]["scene"];
    scene["locationId"].as_str().or_else(|| scene["location_id"].as_str()).expect("старт шаблона").to_string()
}

fn world_npcs(world: &Value) -> Vec<WorldNpc> {
    world["opening"]["npcs"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .map(|(index, npc)| WorldNpc {
            id: npc["id"].as_str().map(str::to_string).unwrap_or_else(|| format!("npc-test0000000-{}", index + 1)),
            location_id: npc["location_id"].as_str().unwrap_or_default().to_string(),
        })
        .collect()
}

fn build(world: &Value, seed: &str, level: i64) -> GeneratedScenario {
    let npcs = world_npcs(world);
    let start = start_of(world);
    let input = ScenarioBuildInput { bestiary: sk_scenario::scenario_boss::Bestiary::Mm14, template: world, seed, start_location_id: &start, party_level: level, world_npcs: &npcs };
    build_generated_scenario(&input).unwrap_or_else(|error| panic!("{} / {seed} / {level}: {error}", world["id"]))
}

/// Источники улик — как в сторожe двух путей авторского сценария.
fn clue_sources(scenario: &Value) -> BTreeMap<String, BTreeSet<String>> {
    let mut sources = BTreeMap::new();
    for location in scenario["locations"].as_array().into_iter().flatten() {
        let place = location["location_id"].as_str().unwrap_or_default();
        for secret in location["secrets"].as_array().into_iter().flatten() {
            let mut found = BTreeSet::new();
            if secret["skills"].as_array().into_iter().flatten().filter_map(Value::as_str).any(|skill| RECORD_SKILLS.contains(&skill)) {
                found.insert(format!("search:{place}"));
            }
            for holder in secret["holders"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                found.insert(format!("holder:{holder}"));
            }
            sources.insert(secret["id"].as_str().unwrap_or_default().to_string(), found);
        }
    }
    sources
}

fn closable(condition: &Value, sources: &BTreeMap<String, BTreeSet<String>>, lost: &str) -> bool {
    if let Some(any) = condition["any"].as_array() {
        return any.iter().any(|entry| closable(entry, sources, lost));
    }
    if let Some(all) = condition["all"].as_array() {
        return all.iter().all(|entry| closable(entry, sources, lost));
    }
    if let Some(of) = condition["of"].as_array() {
        let need = condition["count"].as_u64().unwrap_or(1) as usize;
        return of.iter().filter(|entry| closable(entry, sources, lost)).count() >= need;
    }
    if let Some(clue) = condition["clue"].as_str() {
        return sources.get(clue).is_some_and(|found| found.iter().any(|source| source != lost));
    }
    condition.get("left").is_some() || condition.get("visited").is_some()
}

fn assert_two_paths(scenario: &Value) {
    let sources = clue_sources(scenario);
    for (clue, found) in &sources {
        assert!(found.len() >= 2, "{}: у улики {clue} один источник: {found:?}", scenario["id"]);
    }
    for beat in scenario["beats"].as_array().into_iter().flatten() {
        let Some(condition) = beat.get("complete_when").filter(|condition| condition.is_object()) else { continue };
        let used: BTreeSet<String> = sources.values().flatten().cloned().collect();
        assert!(closable(condition, &sources, ""), "{}: узел {} не закрывается", scenario["id"], beat["id"]);
        for lost in &used {
            assert!(closable(condition, &sources, lost), "{}: узел {} запирается без {lost}", scenario["id"], beat["id"]);
        }
    }
}

fn beat<'a>(scenario: &'a Value, id: &str) -> &'a Value {
    scenario["beats"].as_array().unwrap().iter().find(|beat| beat["id"] == id).unwrap()
}

fn ids(list: &Value) -> Vec<String> {
    list.as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect()
}

/// Граф «место → место, куда ведёт его улика» (`leads_to`).
fn clue_graph(scenario: &Value) -> BTreeMap<String, BTreeSet<String>> {
    let mut graph: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for location in scenario["locations"].as_array().into_iter().flatten() {
        let place = location["location_id"].as_str().unwrap().to_string();
        for secret in location["secrets"].as_array().into_iter().flatten() {
            graph.entry(place.clone()).or_default().insert(secret["leads_to"].as_str().expect("leads_to").to_string());
        }
    }
    graph
}

fn reaches(graph: &BTreeMap<String, BTreeSet<String>>, from: &str, to: &str, banned: &HashSet<String>) -> bool {
    let mut seen = HashSet::from([from.to_string()]);
    let mut queue = VecDeque::from([from.to_string()]);
    while let Some(here) = queue.pop_front() {
        if here == to {
            return true;
        }
        for next in graph.get(&here).into_iter().flatten() {
            if !banned.contains(next) && seen.insert(next.clone()) {
                queue.push_back(next.clone());
            }
        }
    }
    false
}

fn all_strings(value: &Value, into: &mut Vec<String>) {
    match value {
        Value::String(text) => into.push(text.clone()),
        Value::Array(items) => items.iter().for_each(|item| all_strings(item, into)),
        Value::Object(map) => map.values().for_each(|item| all_strings(item, into)),
        _ => {}
    }
}

#[test]
fn skeleton_catalog_is_valid_and_has_four_plots() {
    check_skeleton_catalog().expect("каталог скелетов");
    let ids = skeleton_ids();
    for wanted in ["monster-hunt", "lost-relic", "court-conspiracy", "siege"] {
        assert!(ids.iter().any(|id| id == wanted), "нет скелета {wanted}");
    }
}

#[test]
fn broken_skeleton_catalog_names_the_problem() {
    let mut raw: Value = serde_json::from_str(SKELETONS).unwrap();
    raw["skeletons"][0]["cards"]["a1"]["arrival"] = Value::String("Здесь {a3_in}".into());
    let error = parse_skeleton_catalog(&raw.to_string()).unwrap_err().to_string();
    assert!(error.contains("{a3_in}"), "{error}");
    let mut raw: Value = serde_json::from_str(SKELETONS).unwrap();
    raw["bosses"][0]["monster"] = Value::String("no-such-beast".into());
    assert!(parse_skeleton_catalog(&raw.to_string()).unwrap_err().to_string().contains("no-such-beast"));
}

#[test]
fn generated_scenarios_pass_catalog_validation_and_keep_two_paths() {
    for world in worlds() {
        for seed in 0..40 {
            for level in [1, 3, 5, 8] {
                let built = build(&world, &format!("seed-{seed}"), level);
                let scenario = &built.scenario;
                validate_campaign_scenario(scenario).expect("проверка каталога");
                assert_two_paths(scenario);
                // Финал достижим по каждой линии отдельно.
                let graph = clue_graph(scenario);
                let start = ids(&beat(scenario, "prologue")["location_ids"])[0].clone();
                let lair = beat(scenario, "finale")["boss"]["location_id"].as_str().unwrap().to_string();
                let line_a: HashSet<String> = ids(&beat(scenario, "line-a")["location_ids"]).into_iter().collect();
                let line_b: HashSet<String> = ids(&beat(scenario, "line-b")["location_ids"]).into_iter().collect();
                assert!(line_a.is_disjoint(&line_b), "{}: линии делят место", scenario["id"]);
                assert!(reaches(&graph, &start, &lair, &line_b), "{}: без линии B до логова не дойти", scenario["id"]);
                assert!(reaches(&graph, &start, &lair, &line_a), "{}: без линии A до логова не дойти", scenario["id"]);
                // Все места сюжета связаны уликами от старта.
                for location in scenario["locations"].as_array().unwrap() {
                    let place = location["location_id"].as_str().unwrap();
                    assert!(reaches(&graph, &start, place, &HashSet::new()), "{}: место {place} не связано уликами", scenario["id"]);
                }
                // Хранители — NPC мира или хранители карточек.
                let mut people: HashSet<String> = world_npcs(&world).into_iter().map(|npc| npc.id).collect();
                for location in scenario["locations"].as_array().unwrap() {
                    people.extend(location["npcs"].as_array().into_iter().flatten().map(|npc| npc["id"].as_str().unwrap().to_string()));
                }
                for location in scenario["locations"].as_array().unwrap() {
                    for secret in location["secrets"].as_array().into_iter().flatten() {
                        for holder in ids(&secret["holders"]) {
                            assert!(people.contains(&holder), "{}: хранитель {holder} нигде не стоит", scenario["id"]);
                        }
                    }
                }
                // Подстановки раскрыты, развязок не меньше двух.
                let mut texts = Vec::new();
                all_strings(scenario, &mut texts);
                all_strings(&built.boss_npc, &mut texts);
                assert!(texts.iter().all(|text| !text.contains('{') && !text.contains('}')), "{}: нераскрытая подстановка", scenario["id"]);
                assert!(scenario["endings"].as_array().unwrap().len() >= 2);
                assert_eq!(built.boss_npc["id"], beat(scenario, "finale")["boss"]["npc_id"]);
                assert_eq!(built.boss_npc["location_id"], beat(scenario, "finale")["boss"]["location_id"]);
            }
        }
    }
}

#[test]
fn unsupported_features_are_absent_not_stubbed() {
    for world in worlds() {
        let built = build(&world, "absent", 3);
        let scenario = &built.scenario;
        for key in ["lines", "knight", "attention", "progression", "map_reveals"] {
            assert!(scenario.get(key).is_none(), "{key} у собранного сценария");
        }
        assert!(beat(scenario, "finale").get("treaty").is_none());
        for location in scenario["locations"].as_array().unwrap() {
            assert!(location["encounter"].get("table").is_none());
            for secret in location["secrets"].as_array().into_iter().flatten() {
                assert!(secret.get("inspect_prop_ids").is_none() && secret.get("grants_catalog_id").is_none());
            }
        }
    }
}

#[test]
fn same_seed_same_plot_other_seed_other_plot() {
    for world in worlds() {
        let first = build(&world, "2", 1);
        assert_eq!(first, build(&world, "2", 1), "{}: тот же сид — тот же сюжет", world["id"]);
        let second = build(&world, "3", 1);
        assert_ne!(first.scenario["id"], second.scenario["id"]);
        let plot = |built: &GeneratedScenario| {
            (
                built.scenario["generated"]["skeleton"].clone(),
                built.scenario["locations"].as_array().unwrap().iter().map(|card| card["location_id"].clone()).collect::<Vec<_>>(),
                built.boss_npc["name"].clone(),
            )
        };
        assert_ne!(plot(&first), plot(&second), "{}: сиды 2 и 3 дали один сюжет", world["id"]);
        // На двадцати сидах встречаются разные скелеты, логова и противники.
        let mut skeletons = BTreeSet::new();
        let mut lairs = BTreeSet::new();
        let mut bosses = BTreeSet::new();
        for seed in 0..20 {
            let built = build(&world, &format!("variety-{seed}"), 3);
            skeletons.insert(built.scenario["generated"]["skeleton"].as_str().unwrap().to_string());
            lairs.insert(beat(&built.scenario, "finale")["boss"]["location_id"].as_str().unwrap().to_string());
            bosses.insert(built.scenario["generated"]["boss_monster"].as_str().unwrap().to_string());
        }
        assert!(skeletons.len() >= 3, "{}: скелеты {skeletons:?}", world["id"]);
        assert!(lairs.len() >= 2, "{}: логова {lairs:?}", world["id"]);
        assert!(bosses.len() >= 3, "{}: противники {bosses:?}", world["id"]);
    }
}

#[test]
fn old_campaigns_do_not_acquire_a_generated_plot_on_load() {
    use sk_scenario::campaign_scenario::{build_scenario_arc_plan, campaign_scenario};
    let world = &worlds()[0];
    let scenario = build(world, "stored", 3).scenario;
    let mut state = serde_json::json!({ "campaignConcept": { "arc": build_scenario_arc_plan(&scenario) } });
    assert!(campaign_scenario(&state).is_none());
    state["campaign_scenario"] = scenario.clone();
    assert_eq!(campaign_scenario(&state), Some(&scenario));
    state["campaign_scenario"]["version"] = serde_json::json!(2);
    assert!(campaign_scenario(&state).is_none());
    state["campaign_scenario"] = scenario;
    state["campaignConcept"]["arc"]["scenario_id"] = serde_json::json!("old-arc");
    assert!(campaign_scenario(&state).is_none());
    state["campaign_scenario"]["id"] = serde_json::json!("old-arc");
    assert!(campaign_scenario(&state).is_none());
}

#[test]
fn every_skeleton_and_boss_builds_in_every_world() {
    for world in worlds() {
        let npcs = world_npcs(&world);
        let start = start_of(&world);
        for skeleton in skeleton_ids() {
            for boss in skeleton_boss_monsters(&skeleton) {
                for level in [1, 10] {
                    let input = ScenarioBuildInput { bestiary: sk_scenario::scenario_boss::Bestiary::Mm14, template: &world, seed: "forced", start_location_id: &start, party_level: level, world_npcs: &npcs };
                    let built = build_generated_scenario_with(&input, BuildChoice { skeleton: Some(&skeleton), boss: Some(&boss) })
                        .unwrap_or_else(|error| panic!("{} / {skeleton} / {boss}: {error}", world["id"]));
                    assert_eq!(built.scenario["generated"]["boss_monster"], boss.as_str());
                    if matches!(boss.as_str(), "hill-giant" | "young-red-dragon") {
                        use sk_scenario::campaign_scenario::{build_scenario_arc_plan, scenario_boss_morale};
                        let state = serde_json::json!({
                            "campaignConcept": { "arc": build_scenario_arc_plan(&built.scenario) },
                            "campaign_scenario": built.scenario,
                        });
                        let morale = scenario_boss_morale(&state, built.boss_npc["id"].as_str().unwrap()).unwrap();
                        assert_eq!(morale["flies"], boss == "young-red-dragon");
                    }
                }
            }
        }
    }
}

#[test]
fn boss_sheets_pass_authored_npc_validation() {
    for world in worlds() {
        for seed in 0..20 {
            for level in [1, 4, 9, 15] {
                let built = build(&world, &format!("sheet-{seed}"), level);
                sk_heroes::authored_npc::normalize_authored_npc_mechanics(built.boss_npc.get("mechanics"))
                    .unwrap_or_else(|error| panic!("{}: лист {}: {error}", built.scenario["id"], built.scenario["generated"]["boss_monster"]));
            }
        }
    }
    for skeleton in skeleton_ids() {
        for boss in skeleton_boss_monsters(&skeleton) {
            let sheet = sk_scenario::scenario_boss::boss_mechanics(&boss, 5, "deadly", &["держится впереди".to_string()]).unwrap();
            sk_heroes::authored_npc::normalize_authored_npc_mechanics(Some(&sheet)).unwrap_or_else(|error| panic!("{boss}: {error}"));
        }
    }
}

#[test]
fn boss_strength_follows_party_level() {
    let world = worlds().into_iter().next().unwrap();
    let challenge = |level: i64| {
        let built = build(&world, "level", level);
        let monster = built.scenario["generated"]["boss_monster"].as_str().unwrap().to_string();
        sk_scenario::scenario_boss::monster_challenge(sk_scenario::scenario_boss::bestiary_monster(&monster).unwrap())
    };
    assert!(challenge(1) <= 3.0, "отряду первого уровня — противник не выше ПО 3");
    assert!(challenge(10) >= 5.0, "отряду десятого уровня — противник от ПО 5");
}
