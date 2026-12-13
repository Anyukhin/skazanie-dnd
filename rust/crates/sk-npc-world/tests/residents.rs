//! Профили, посты и границы знаний местных жителей.
use serde_json::{json, Value};
use sk_map_core::authored_location_maps::{authored_location_map_for, authored_location_map_ids};
use sk_npc_world::residents::{new_scene_residents, populate_new_campaign, POLICY};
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
        assert!(new_scene_residents(&state).is_empty(), "старая партия: {id}");
        populate_new_campaign(&mut state);
        let expected = match id.as_str() {
            "astohan-mittlayd" => 4,
            "astohan-redstone" => 3,
            "astohan-quiet-watch-camp" => 2,
            "astohan-mirror-lake" | "astohan-cursed-woods" | "astohan-smugglers-cave" | "astohan-obsidian-pass" => 1,
            _ => 0,
        };
        let npcs = state["social"]["npcs"].as_array().unwrap();
        assert_eq!(npcs.len(), expected, "{id}");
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
        let social = npc_social_for_viewer_in(&state["social"], &json!({"isPartyMember":true,"playerId":"p"}), &state);
        assert_eq!(social["npcs"].as_array().unwrap().len(), expected, "{id}");
        assert!(!social.to_string().contains("anchor:"));
    }
    assert_eq!((visited, seen.len()), (14, 13));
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
