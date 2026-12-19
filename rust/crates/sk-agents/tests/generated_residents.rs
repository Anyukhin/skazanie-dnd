//! Реальный мастер создания без сети. Сид задают разные коды кампаний.
use serde_json::{json, Value};
use sk_agents::campaign_bootstrap::CampaignBootstrapper;
use sk_npc_world::npc_positioning::{apply_npc_world_event, plan_resident_steps};
use sk_npc_world::residents::{needs_first_visit, new_scene_residents, populate_new_campaign, temperament};
use sk_rules::normalize::normalize_campaign_state;
use std::collections::HashSet;

fn local(npc: &Value) -> bool {
    npc["tags"].as_array().is_some_and(|tags| tags.iter().any(|tag| tag == "resident"))
}

#[tokio::test]
async fn generated_towns_have_individual_residents_and_reachable_posts() {
    let places = [
        "Торговый город Бережки", "Лесная деревня Липки", "Морской порт Речник", "Военный лагерь Дубки",
        "Рынок Старого моста", "Трактир на развилке", "Безлюдные руины", "Дикий лес",
    ];
    let mut seeds = HashSet::new();
    let mut voices = HashSet::new();
    let mut aims = HashSet::new();
    let mut routed = HashSet::new();
    for index in 0..48 {
        let place = index / 6;
        let mut state = CampaignBootstrapper::default().create(&json!({
            "code":format!("TOWN-{index:03}"),
            "players":[{"id":"mirta","name":"Мирта","character":"Мирта","level":3,"hp":30,"maxHp":30,"armor":12,"speed":30,"inventory":[]}],
            "world":{"genre":"фэнтези","startingLocation":places[place],"premise":"За перевалом пропал караван."}
        })).await.unwrap();
        seeds.insert(state["scene"]["map"]["seed"].clone());
        let story = state["social"]["npcs"].clone();
        populate_new_campaign(&mut state);
        let all = state["social"]["npcs"].as_array().unwrap();
        assert!(all.starts_with(story.as_array().unwrap()));
        let residents: Vec<_> = all.iter().filter(|n| local(n)).collect();
        if place >= 6 {
            assert!(residents.is_empty(), "{index}: необитаемое место");
            continue;
        }
        assert!(residents.len() >= 2, "{index}: {residents:?}");
        let mut guards = 0;
        let mut cells = HashSet::new();
        for npc in residents {
            let post = state["npc_world"]["placements"].as_array().unwrap().iter().find(|p| p["npc_id"] == npc["id"])
                .unwrap_or_else(|| panic!("{index}: нет поста у {}", npc["name"]));
            assert!(cells.insert((post["x"].clone(), post["y"].clone())));
            let tags = npc["tags"].as_array().unwrap();
            if tags.iter().any(|tag| tag == "guard") {
                assert!(tags.iter().any(|tag| tag.as_str().is_some_and(|s| s.starts_with("station:"))));
                guards += 1;
                let traits = temperament(npc).unwrap();
                voices.insert(traits.speech);
                aims.insert(traits.aim);
            }
        }
        assert_eq!(guards, usize::from(matches!(place, 0 | 2 | 3 | 4)), "{index}");
        assert!(!needs_first_visit(&state));
        assert!(new_scene_residents(&state).is_empty());
        let restored = normalize_campaign_state(&state).unwrap();
        assert!(new_scene_residents(&restored).is_empty());
        let before = restored["social"]["npcs"].clone();
        let mut again = restored;
        populate_new_campaign(&mut again);
        assert_eq!(again["social"]["npcs"], before, "повторное посещение {index}");
        for elapsed in [60, 240, 360, 840] {
            state["mechanics"]["world_time"]["elapsed_minutes"] = json!(elapsed);
            let steps = plan_resident_steps(&state, None, 12, |_, _| false);
            for step in steps {
                if step["payload"]["placement_reason"] == "resident-route-v1" {
                    routed.insert(index);
                }
                state["npc_world"] = apply_npc_world_event(state.get("npc_world"), &step, &Value::Null);
            }
        }
    }
    assert_eq!(seeds.len(), 48);
    assert!(voices.len() >= 4 && aims.len() >= 4);
    assert!(!routed.is_empty());
    println!("Карт с движением по распорядку: {}, манер караула: {}, мотивов: {}",routed.len(),voices.len(),aims.len());
}
