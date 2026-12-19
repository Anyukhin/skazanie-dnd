use serde_json::json;
use sk_projection::viewer_projection::{
    campaign_state_for_viewer, mechanics_for_viewer, turn_explanation_for_viewer,
};

#[test]
fn multiclass_spells_are_visible_only_to_owner() {
    let user = json!({"id":"one","role":"player","heroIds":["mage","guest"]});
    let choices = json!({"wizard":{"knownSpellIds":["private-choice"],"preparedSpellIds":[]}});
    let state = json!({"ruleset_id":"dnd_5e_2014","sessionCode":"DEMO","players":[
        {"id":"mage","character":"Маг","characterClass":"fighter","level":2,"classLevels":{"fighter":1,"wizard":1},
         "classHistory":["fighter","wizard"],"classSpells":choices,"hp":8,"maxHp":8,"x":1,"y":1},
        {"id":"guest","character":"Друг","characterClass":"fighter","level":2,"hp":14,"maxHp":14,"x":2,"y":1}],
        "partyMemberIds":["mage","guest"],"scene":{"location_id":"tower","cells":[
            {"x":1,"y":1,"type":"floor","revealed":true},{"x":2,"y":1,"type":"floor","revealed":true}]},"enemies":[],"mechanics":{}});
    let patch = json!({"class_id":"wizard","version":1,"patch":{"classSpells":choices}});
    let events = json!([{"event_type":"CharacterLeveledUp","actor_id":"mage","visibility":"party","payload":{"multiclass":patch}},
        {"event_type":"SpellSelectionsUpdated","actor_id":"mage","visibility":"party","payload":{"spell_class":"wizard","known_spell_ids":["private-choice"]}}]);
    for id in ["mage", "guest"] {
        let actor = json!(id);
        let room = campaign_state_for_viewer(Some(&state), Some(&user), Some(&actor))
            .unwrap()
            .unwrap();
        let log = mechanics_for_viewer(Some(&events), Some(&user), Some(&actor), Some(&state))
            .unwrap()
            .unwrap();
        let why=turn_explanation_for_viewer(Some(&json!({"events":events,"commands":[{"actor_id":"mage","command_type":"LevelUp","multiclass":patch}]})),Some(&user),Some(&actor),Some(&state)).unwrap().unwrap();
        for (label, view) in [("room", room), ("log", log), ("why", why)] {
            assert_eq!(
                view.to_string().contains("private-choice"),
                id == "mage",
                "{id} {label}"
            );
        }
    }
}
