//! Профили, посты и границы знаний местных жителей.
use serde_json::{json, Value};
use sk_map_core::authored_location_maps::{authored_location_map_for, authored_location_map_ids};
use sk_npc_world::residents::{needs_first_visit, new_scene_residents, populate_new_campaign, POLICY};
use sk_social::npc_social::{npc_known_fact_ids, npc_social_for_viewer_in, validate_npc_social_command};
use sk_tactical::tactical_map::{legacy_cells_from_tactical_map, serialize_tactical_map};
use std::collections::HashSet;

fn astohan(id: &str, reveal: bool) -> Value {
    let mut map = authored_location_map_for(Some(&json!(id))).expect("авторская карта");
    if reveal {
        map.layers.revealed.clone_from(&map.layers.present);
    } else {
        map.layers.revealed.fill(0);
    }
    json!({
        "campaignConcept": {"world_template_id":"astohan-plains"},
        "scene":{"location":id,"location_id":id, "cells":legacy_cells_from_tactical_map(&map), "map":serialize_tactical_map(&map).unwrap()},
        "social":{"npcs":[]}, "npc_world":{"placements":[]}, "players":[]
    })
}

#[test]
fn authored_workers_have_real_posts_and_no_access_to_plot_secrets() {
    let mut seen = HashSet::new();
    let mut visited = 0;
    for id in authored_location_map_ids().into_iter().filter(|id| id.starts_with("astohan-")) {
        visited += 1;
        let mut state = astohan(&id, true);
        let legacy = new_scene_residents(&state);
        populate_new_campaign(&mut state);
        let expected = match id.as_str() {
            "astohan-mittlayd" => 5,
            "astohan-redstone" => 4,
            "astohan-quiet-watch-camp" => 3,
            "astohan-mirror-lake" | "astohan-smugglers-cave" | "astohan-obsidian-pass" => 2,
            "astohan-cursed-woods" => 1,
            _ => 0,
        };
        let npcs = state["social"]["npcs"].as_array().unwrap();
        assert_eq!(npcs.len(), expected, "{id}");
        assert_eq!(legacy.len(), expected, "старая партия: {id}");
        assert!(legacy.iter().zip(npcs).all(|(old, new)| old["id"] == new["id"]));
        let posts = state["npc_world"]["placements"].as_array().unwrap();
        assert_eq!(posts.len(), expected, "{id}");
        let mut cells = HashSet::new();
        for npc in npcs {
            assert!(seen.insert(npc["id"].clone()));
            assert!(npc["known_fact_ids"].as_array().unwrap().is_empty());
            let command = json!({"command_type":"UpsertNpcSocialProfile","npc":npc});
            let checked = validate_npc_social_command(&command, &state, &json!({"isDirector":true})).expect("принимается при переходе сцены");
            assert_eq!(checked["visibility"], "gm_only");
            let post = posts.iter().find(|p| p["npc_id"] == npc["id"]).unwrap();
            assert!(cells.insert((post["x"].clone(), post["y"].clone())));
            let anchor = post["anchor_prop_id"].as_str().unwrap();
            assert!(npc["tags"].as_array().unwrap().contains(&json!(format!("anchor:{anchor}"))), "{id} {npc} {post}");
            let prop = state["scene"]["map"]["props"].as_array().unwrap().iter().find(|p| p["id"] == anchor).unwrap();
            for axis in ["x", "y"] {
                assert!((post[axis].as_f64().unwrap() - prop[axis].as_f64().unwrap()).abs() <= 4.0, "{id} {post}");
            }
        }
        assert!(new_scene_residents(&state).is_empty(), "повторное посещение: {id}");
        assert!(!needs_first_visit(&state), "повторный шаг: {id}");
        if expected >= 2 {
            assert!(posts.iter().any(|a| posts.iter().any(|b| {
                let distance = |axis: &str| a[axis].as_i64().unwrap().abs_diff(b[axis].as_i64().unwrap());
                distance("x") + distance("y") == 1
            })), "нет соседей в {id}: {posts:?}");
        }
        let social = npc_social_for_viewer_in(&state["social"], &json!({"isPartyMember":true,"playerId":"p"}), &state);
        assert_eq!(social["npcs"].as_array().unwrap().len(), expected, "{id}");
        assert!(!social.to_string().contains("anchor:"));
    }
    assert_eq!((visited, seen.len()), (14, 19));
}

#[test]
fn fog_and_other_locations_hide_profiles_even_when_names_match_a_secret_holder() {
    let mut state = astohan("astohan-mirror-lake", false);
    populate_new_campaign(&mut state);
    let viewer = |state: &Value| npc_social_for_viewer_in(&state["social"], &json!({"isPartyMember":true,"playerId":"p"}), state);
    assert_eq!(state["npc_world"]["placements"], json!([]));
    assert_eq!(viewer(&state)["npcs"], json!([]));
    state["npc_world"]["placements"] = json!([{"npc_id":"resident-inna","location_id":"astohan-mirror-lake","x":1,"y":1}]);
    assert_eq!(viewer(&state)["npcs"], json!([]));
    state["scene"]["cells"] = json!([{"x":1,"y":1,"revealed":true}]);
    assert_eq!(viewer(&state)["npcs"][0]["id"], "resident-inna");
    state["worldMemory"] = json!({"facts":[
        {"id":"private","predicate":"gm_secret","visibility":"gm_only","object":json!({"holder":"Инна Сеть","clue":"Чужие сведения"}).to_string()},
        {"id":"weather","predicate":"weather","visibility":"public","summary":"Дождь"}
    ]});
    let known = npc_known_fact_ids(&state, &state["social"]["npcs"][0]);
    assert!(known.contains("weather"));
    assert!(!known.contains("private"));
    state["scene"]["location_id"] = json!("elsewhere");
    assert_eq!(viewer(&state)["npcs"], json!([]));
}

#[test]
fn seed_history_and_habitation_control_generated_people() {
    let mut state = json!({
        "resident_policy_id":POLICY, "campaignConcept":{"worldHistory":"Космическая станция, где перегружают товары."},
        "worldMap":{"seed":"v1", "locations":[{"id":"dock","kind":"port","name":"Восточный док"}]},
        "scene":{"location_id":"dock","location":"Восточный док","map":{"props":[{"assetId":"workbench","id":"bench"}]}},
        "social":{"npcs":[]}
    });
    let tech = new_scene_residents(&state);
    assert_eq!(tech.len(), 3);
    assert!(tech.iter().any(|npc| npc["role"] == "техник смены" && npc["tags"].as_array().unwrap().contains(&json!("anchor:bench"))));
    state["campaignConcept"]["worldHistory"] = json!("Прибрежный город кормится уловом сельди.");
    let mut samples = HashSet::new();
    for seed in 0..12 {
        state["worldMap"]["seed"] = json!(format!("seed-{seed}"));
        let people = new_scene_residents(&state);
        assert_eq!(people, new_scene_residents(&state));
        assert_ne!(people, tech);
        samples.insert(people[0]["name"].clone());
        assert!(people.iter().all(|npc| npc["role"] != "техник смены"));
    }
    assert!(samples.len() > 5);
    state["worldMap"]["locations"][0]["kind"] = json!("wilds");
    assert!(new_scene_residents(&state).is_empty());
    state["worldMap"]["locations"][0] = json!({"id":"dock","kind":"ruin","summary":"Здесь когда-то стояло поселение."});
    assert!(new_scene_residents(&state).is_empty());
    state["worldMap"]["locations"][0]["kind"] = json!("city");
    state["worldMap"]["locations"][0]["summary"] = json!("Покинутый город без жителей");
    assert!(new_scene_residents(&state).is_empty());
}

#[test]
fn inhabited_sites_have_neighbors_but_do_not_revive_a_lost_resident() {
    let mut state = json!({
        "campaignConcept":{"generatedBy":"ai-storyteller"},
        "worldMap":{"seed":"market", "locations":[{"id":"dock","kind":"port","name":"Док"}]},
        "scene":{"location_id":"dock","location":"Док"},
        "social":{"npcs":[]}
    });
    for kind in ["town", "port", "capital", "city", "village", "fortress", "camp", "outpost", "market", "trading_post"] {
        state["worldMap"]["locations"][0]["kind"] = json!(kind);
        let workers = new_scene_residents(&state);
        assert!(workers.len() >= 2, "{kind}");
        assert_ne!(workers[0]["role"], workers[1]["role"]);
    }
    let workers = new_scene_residents(&state);
    state["npc_world"]["vitals"][workers[0]["id"].as_str().unwrap()] = json!({"alive":false,"hp":0});
    assert_eq!(new_scene_residents(&state), workers[1..]);
    state["worldMap"]["locations"][0]["name"] = json!("Гробница под старым рынком");
    assert!(new_scene_residents(&state).is_empty());
    state["worldMap"]["locations"][0]["name"] = json!("Станция");
    for kind in ["ruin", "wilds", "dungeon", "tomb"] {
        state["worldMap"]["locations"][0]["kind"] = json!(kind);
        assert!(new_scene_residents(&state).is_empty(), "{kind}");
    }
}

#[test]
fn old_town_with_four_familiar_faces_gets_only_the_missing_guest() {
    let mut state = astohan("astohan-mittlayd", true);
    let known: Vec<Value> = new_scene_residents(&state).into_iter().filter(|n| n["id"] != "resident-jost").collect();
    state["social"]["npcs"] = Value::Array(known);
    assert!(needs_first_visit(&state));
    let remaining = new_scene_residents(&state);
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0]["id"], "resident-jost");
    state["npc_world"]["vitals"]["resident-jost"] = json!({"hp":0,"alive":false});
    assert!(new_scene_residents(&state).is_empty());
}

#[test]
fn landing_binding_does_not_change_existing_contacts_on_other_maps() {
    use sk_social::npc_social::{npc_profile_at_world_time, profile_on_level};
    let mut state = json!({
        "scene":{"location_id":"mill","level":{"index":2},"map":{"generator":{"id":"imported"}}},
        "npc_world":{"placements":[{"npc_id":"resident-miller","location_id":"mill","x":2,"y":1}]}
    });
    let local = json!({"id":"resident-miller","name":"Мельник","location_id":"mill","tags":["resident"]});
    assert!(profile_on_level(&state, &local));
    assert_eq!(npc_profile_at_world_time(&local, &state)["available"], true);
    let mut bound = local.clone();
    bound["tags"] = json!(["resident","landing:astohan-landing:seven-knots:v1"]);
    assert!(!profile_on_level(&state, &bound));
    state["scene"]["map"] = json!({"generator":{"id":"astohan-landing"},"seed":"astohan-landing:south-court:v1"});
    assert_eq!(npc_profile_at_world_time(&bound, &state)["available"], false);
    state["scene"]["map"]["seed"] = json!("astohan-landing:seven-knots:v1");
    assert_eq!(npc_profile_at_world_time(&bound, &state)["available"], true);
    state["npc_world"]["placements"] = json!([]);
    assert!(profile_on_level(&state, &bound));
    assert_eq!(npc_profile_at_world_time(&bound, &state)["available"], false);
}

#[test]
fn legacy_town_needs_provenance_from_the_campaign_wizard() {
    let mut state = json!({
        "worldMap":{"seed":"crowd", "locations":[{"id":"market","kind":"city","name":"Рынок"}]},
        "scene":{"location_id":"market","location":"Рынок","map":{"generator":{"id":"dynamic-map"}}},
        "social":{"npcs":[]}
    });
    let enabled = |s: &Value, expected: bool| {
        assert_eq!(needs_first_visit(s), expected);
        assert_eq!(!new_scene_residents(s).is_empty(), expected);
    };
    enabled(&state, false);
    for origin in ["authored-world-template", "unknown", ""] {
        state["campaignConcept"]["generatedBy"] = json!(origin);
        enabled(&state, false);
    }
    for origin in ["local-storyteller", "ai-storyteller"] {
        state["campaignConcept"]["generatedBy"] = json!(origin);
        enabled(&state, true);
    }
    state.as_object_mut().unwrap().remove("campaignConcept");
    state.as_object_mut().unwrap().remove("worldMap");
    state["scene"]["location"] = json!("Деревня");
    enabled(&state, false);
    state["resident_policy_id"] = json!(POLICY);
    enabled(&state, true);
}
