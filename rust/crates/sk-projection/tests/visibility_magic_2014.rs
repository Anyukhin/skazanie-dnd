//! Одна и та же сцена для двух игроков. Слух даёт только известное место.
use serde_json::{json, Value};
use sk_projection::viewer_projection::{campaign_state_for_viewer, hidden_enemy_ids_for_player};

fn view(state: &Value, id: &str) -> Value {
    campaign_state_for_viewer(
        Some(state),
        Some(&json!({"role":"player","heroIds":[id]})),
        Some(&json!(id)),
    )
    .unwrap()
    .unwrap()
}

#[test]
fn invisible_enemy_is_only_heard_by_the_second_player_and_never_located_in_unexplored_space() {
    let cells: Vec<_> = (0..15)
        .map(|i| json!({"x":i%5,"y":i/5,"type":"floor","revealed":true}))
        .collect();
    let mut state = json!({
        "sessionCode":"VIS","ruleset_id":"dnd_5e_2014","ruleset_version":"2014.1.0",
        "partyMemberIds":["seer","ally"],"activePlayerId":"seer",
        "players":[{"id":"seer","character":"Лира","hp":18,"maxHp":18,"x":1,"y":1},
                   {"id":"ally","character":"Марен","hp":18,"maxHp":18,"x":2,"y":1}],
        "scene":{"title":"Зал","location":"Зал","cells":cells},
        "enemies":[{"id":"foe","name":"Иней","hp":3,"maxHp":15,"x":3,"y":1,"alive":true}],
        "mechanics":{"conditions":{"seer":[{"id":"see-invisibility"}],"foe":[{"id":"invisible"}]}}
    });
    let foe = |state: &Value, id: &str| view(state, id)["enemies"][0].clone();
    assert_eq!(foe(&state, "seer")["name"], "Иней");
    let heard = foe(&state, "ally");
    assert_eq!(heard["name"], "Слышимое существо");
    assert_eq!(heard["x"], 3);
    assert!(heard.get("healthStatus").is_none());
    let by_sound = view(&state, "ally");
    assert!(by_sound["mechanics"]["conditions"].get("foe").is_none());
    assert!(by_sound["actor_appearances"].get("foe").is_none());
    state["mechanics"]["conditions"]["ally"] = json!([{"id":"deafened"}]);
    assert!(hidden_enemy_ids_for_player(&state, &json!("ally")).contains("foe"));
    assert!(!hidden_enemy_ids_for_player(&state, &json!("seer")).contains("foe"));
    state["mechanics"]["conditions"]["foe"] = json!([{"id":"invisible"},{"id":"faerie-fire"}]);
    assert_eq!(foe(&state, "ally")["name"], "Иней");
    state["scene"]["cells"][8]["revealed"] = json!(false);
    for id in ["seer", "ally"] {
        assert!(view(&state, id)["enemies"].as_array().unwrap().is_empty());
        assert!(hidden_enemy_ids_for_player(&state, &json!(id)).contains("foe"));
    }
}

#[test]
fn whispers_are_personal_and_do_not_disclose_the_unexplored_center() {
    let cells: Vec<_> = (0..15)
        .map(|i| json!({"x":i%5,"y":i/5,"type":"floor","revealed":i%5<3}))
        .collect();
    let state = json!({
        "sessionCode":"SOUND","ruleset_id":"dnd_5e_2014","ruleset_version":"2014.1.0",
        "partyMemberIds":["seer","ally"],"activePlayerId":"seer",
        "players":[{"id":"seer","character":"Лира","hp":18,"maxHp":18,"x":1,"y":1},
                   {"id":"ally","character":"Марен","hp":18,"maxHp":18,"x":2,"y":1}],
        "scene":{"title":"Зал","location":"Зал","cells":cells},"enemies":[],
        "mechanics":{"conditions":{"ally":[{"id":"deafened"}]},
            "active_effects":[{"id":"secret-spell","effect_id":"secret-spell","spell_id":"hunger-of-hadar",
             "source_actor":"secret-caster","cells":[{"x":4,"y":1}],"center":{"x":4,"y":1},"radius_feet":20,"obscurement":"heavy"}]}
    });
    let text = |id: &str| view(&state, id).to_string();
    assert!(text("seer").contains("хлюпанье"));
    assert!(!text("ally").contains("хлюпанье"));
    assert!(!text("seer").contains("secret-caster"));
    assert!(!text("seer").contains("secret-spell"));
}
