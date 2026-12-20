//! Журнал бесед и внушения остаётся у сервера, даже если проекция
//! запрошена для ведущего. Герой выбирает только собственную беседу.
use serde_json::{json, Value};
use sk_projection::viewer_projection::{
    campaign_state_for_viewer, mechanics_for_viewer, turn_result_for_viewer,
};

#[test]
fn private_entries_never_enter_room_or_command_tail() {
    let id = "astohan-stormberg-palace-0-resident-0";
    let at = json!({"x":1,"y":1,"world":{"x":1101.65,"z":190.6,"location_id":"astohan-stormberg"}});
    let secret = "Только собеседник помнит эти слова";
    let event = json!({"event_type":"MemoryModified","payload":{"schema_version":1,"memory":{"text":secret}},"visibility":"gm_only"});
    let state = json!({"sessionCode":"S","ruleset_id":"dnd_5e_2014","partyMemberIds":["hero","other"],
        "players":[{"id":"hero","character":"Ада","hp":8},{"id":"other","character":"Фил","hp":8}],
        "scene":{"title":"Площадь","location_id":"astohan-stormberg","cells":[],"turn":1},
        "mechanics":{"positions":{"hero":at,"other":at}},
        "worldConversations":[{"id":"talk","npc_id":id,"hero_id":"hero","recorded_at_minutes":0,
            "player_message":"Личный вопрос","npc_reply":secret,"visibility":"specific_player"}],
        "modifiedMemories":[event["payload"]["memory"]],"memoryInProgress":[event["payload"]["memory"]]});
    let events = json!([event,{"event_type":"WorldConversationRecorded","payload":{"conversation":state["worldConversations"][0]},"visibility":"gm_only"}]);
    let result =
        json!({"mechanics":events,"visible_state_changes":events,"authoritative_state":state});
    for (role, actor) in [("player", "hero"), ("player", "other"), ("admin", "other")] {
        let user = json!({"role":role,"heroIds":[actor]});
        let who = json!(actor);
        let room = campaign_state_for_viewer(Some(&state), Some(&user), Some(&who))
            .unwrap()
            .unwrap();
        assert_eq!(
            room["memoryChoices"][0]["event_id"] == json!("talk"),
            actor == "hero"
        );
        let tail = mechanics_for_viewer(Some(&events), Some(&user), Some(&who), Some(&state))
            .unwrap()
            .unwrap();
        assert_eq!(tail, json!([]));
        let turn = turn_result_for_viewer(Some(&result), Some(&user), Some(&who))
            .unwrap()
            .unwrap();
        for public in [room, turn] {
            let text = public.to_string();
            assert!(!text.contains(secret));
            if actor != "hero" {
                assert!(!text.contains("Личный вопрос"));
            }
            assert_eq!(public.get("modifiedMemories"), None::<&Value>);
        }
    }
}
