//! Наблюдатели видят одну сцену, но не чужие проверки и служебные поля.
use serde_json::{json, Value};
use sk_projection::viewer_projection::{campaign_state_for_viewer, mechanics_for_viewer};
use sk_rules::{scene_maps::level_key, spells::illusions as images};

fn view(state: &Value, actor: &str) -> Value {
    let user = json!({"id":"one","role":"player","heroIds":["mage","reader","guest"]});
    campaign_state_for_viewer(Some(state), Some(&user), Some(&json!(actor)))
        .unwrap()
        .unwrap()
}

#[test]
fn changing_actor_recomputes_perception_and_hides_private_events() {
    let players:Vec<_>=["mage","reader","guest"].into_iter().enumerate().map(|(i,id)|
        json!({"id":id,"character":id,"characterClass":"wizard","level":5,"hp":20,"maxHp":20,"x":i+1,"y":1})).collect();
    let cells: Vec<_> = (0..24)
        .map(|i| json!({"x":i%6,"y":i/6,"type":"floor","revealed":true}))
        .collect();
    let mut state = json!({"ruleset_id":"dnd_5e_2014","sessionCode":"DEMO","players":players,
        "partyMemberIds":["mage","reader","guest"],"scene":{"location_id":"tower","cells":cells},"enemies":[],
        "mechanics":{"concentration":{"mage":{"effect_id":"major-image:secret-id"}}}});
    let record = json!({"version":1,"id":"mist","owner":"mage","spell_id":"minor-illusion","effect_id":"minor-illusion:secret-id",
        "location":level_key("tower",0),"form":"chest","to":{"x":2,"y":2},"combat_point":{"x":3.10,"z":2.96},
        "dc":17,"expires":60,"checks":{"reader":{"success":true,"total":19}}});
    state[images::KEY] = json!([record]);
    let read = view(&state, "reader");
    assert_eq!(read["scene"]["impressions"][0]["recognized"], true);
    assert_eq!(read["scene"]["impressions"][0]["check"]["total"], 19);
    let guest = view(&state, "guest");
    let impression = &guest["scene"]["impressions"][0];
    assert_eq!(impression["recognized"], false);
    assert_eq!(impression["combat_point"]["x"], 3.10);
    for key in ["check", "dc", "checks", "owner", "effect_id", "spell_id"] {
        assert!(impression.get(key).is_none());
    }
    assert!(guest.get(images::KEY).is_none());
    assert!(!guest.to_string().contains("secret-id"));
    assert_eq!(
        view(&state, "mage")["scene"]["impressions"][0]["recognized"],
        true
    );
    let events = json!([{"event_type":images::CREATED,"actor_id":"mage","payload":record},
        {"event_type":images::EXAMINED,"actor_id":"reader","payload":{"result":{"total":19}}},
        {"event_type":"SpellCast","actor_id":"mage","payload":{"spell_id":"minor-illusion","spell_option":"chest"}}]);
    assert_eq!(
        mechanics_for_viewer(
            Some(&events),
            Some(&json!({"id":"one","role":"player"})),
            Some(&json!("guest")),
            Some(&state)
        )
        .unwrap(),
        Some(json!([]))
    );
    state["scene"]["cells"][14]["revealed"] = json!(false);
    assert!(view(&state, "reader")["scene"].get("impressions").is_none());
}

#[test]
fn illusion_removal_is_private_even_when_only_effect_id_identifies_the_spell() {
    let state = json!({"players":[{"id":"mage"},{"id":"guest"}],"partyMemberIds":["mage","guest"],
        "enemies":[],"scene":{"cells":[]},"mechanics":{}});
    let user = json!({"role":"player","heroIds":["mage","guest"]});
    let events = json!([{"event_type":"SpellAreaRemoved","actor_id":"mage",
        "payload":{"effect_id":"silent-image:secret-command","save_dc":17}}]);
    let project = |actor: &str| {
        mechanics_for_viewer(Some(&events), Some(&user), Some(&json!(actor)), Some(&state))
            .unwrap()
            .unwrap()
    };
    assert_eq!(project("guest"), json!([]));
    assert_eq!(project("mage"), json!([{"event_type":"SpellAreaRemoved","actor_id":"mage",
        "payload":{"effect_id":"area-public-v1:d1f3d956e061617d216ba260"}}]));
}
