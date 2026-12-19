//! На узкой улице свидетель и караул могут встретиться только через дверь.
use serde_json::{json, Value};
use sk_npc_world::npc_positioning::guard_response::{
    direct_eyewitnesses, guard_call, guard_response, incorruptible_guard, inquiry, nearby_guard, search_evidence,
};
use sk_tactical::tactical_map::{create_tactical_map, serialize_tactical_map, set_door, CellPatch, TacticalMapOptions};

fn street(closed: bool) -> Value {
    let fill = CellPatch { passable: Some(true), revealed: Some(true), ..Default::default() };
    let mut map = create_tactical_map(&TacticalMapOptions { width: 9, height: 1, location_id: "street", fill: Some(fill), ..Default::default() }).unwrap();
    if closed {
        set_door(&mut map, &json!({"id":"gate","x":3,"y":0,"dir":"e","state":"closed","blocksMove":true,"blocksSight":true})).unwrap();
    }
    json!({
        "scene":{"location_id":"street","map":serialize_tactical_map(&map).unwrap()},
        "players":[{"id":"hero","x":8,"y":0,"hp":8}],
        "mechanics":{"world_time":{"elapsed_minutes":15}},
        "social":{"npcs":[
            {"id":"victim","name":"Павел","location_id":"street","visibility":"party","available":true},
            {"id":"guard","name":"Ада","location_id":"street","role":"дозорная","tags":["station:1,0"],"visibility":"party","available":true}
        ]},
        "npc_world":{"placements":[
            {"npc_id":"guard","location_id":"street","x":1,"y":0},
            {"npc_id":"victim","location_id":"street","x":7,"y":0}
        ]},
        "world_deeds":{"deeds":[{"id":"d","location_id":"street","subject":"Павел","kind":"theft","actor_ids":["hero"],
            "secret":false,"witness_ids":["victim"],"at_minutes":15}]}
    })
}

fn arrived(closed: bool) -> Value {
    let mut state = street(closed);
    state["partyMemberIds"] = json!(["hero","other"]);
    state["players"].as_array_mut().unwrap().push(json!({"id":"other","hp":12,"x":1,"y":0}));
    state["npc_world"]["placements"][0]["x"] = json!(6);
    state["npc_world"]["placements"][0]["placement_reason"] = json!("guard_response");
    state["world_deeds"]["deeds"][0]["source_event_ids"] = json!(["event"]);
    state
}

#[test]
fn inquiry_requires_personal_evidence_and_clear_sight_of_both_participants() {
    let mut state = arrived(false);
    let case = inquiry(&state, "hero").unwrap();
    assert_eq!(case.guard_at, (6, 0));
    assert_eq!(case.witness_count, 1);
    assert_eq!(case.key, guard_call(&state).unwrap().key);
    state["world_deeds"]["deeds"][0]["witness_ids"] = json!(["victim", "guard", "passing-neighbour"]);
    assert_eq!(inquiry(&state, "hero").unwrap().witness_count, 1);
    state["players"][1]["x"] = json!(5);
    assert!(inquiry(&state, "other").is_none());
    state["players"][0]["x"] = json!(3);
    assert!(inquiry(&state, "hero").is_some());
    state["scene"]["cells"] = json!([{"x":4,"y":0,"revealed":false}]);
    assert!(inquiry(&state, "hero").is_none());
    state["scene"]["cells"] = json!([]);
    state["players"][0]["x"] = json!(2);
    assert!(inquiry(&state, "hero").is_none());
    let mut closed = arrived(true);
    closed["players"][0]["x"] = json!(3);
    assert!(guard_call(&closed).unwrap().arrived);
    assert!(inquiry(&closed, "hero").is_none());
    for (path, value) in [
        ("/npc_world/placements/0/x", json!(5)),
        ("/npc_world/placements/1/location_id", json!("elsewhere")),
        ("/players/0/hp", json!(0)),
        ("/world_deeds/deeds/0/source_event_ids", json!([])),
        ("/world_deeds/deeds/0/actor_ids", json!(["hero", "other"])),
        ("/world_deeds/deeds/0/witness_ids", json!(["guard"])),
    ] {
        let mut missing = arrived(false);
        *missing.pointer_mut(path).unwrap() = value;
        assert!(inquiry(&missing, "hero").is_none(), "{path}");
    }
}

#[test]
fn an_eyewitness_must_have_seen_the_deed_and_still_be_able_to_answer() {
    let mut state = street(false);
    state["partyMemberIds"] = json!(["hero"]);
    state["world_deeds"]["deeds"][0]["source_event_ids"] = json!(["event"]);
    state["social"]["npcs"].as_array_mut().unwrap().push(json!({
        "id":"baker","name":"Лука","location_id":"street","visibility":"party","available":true
    }));
    state["npc_world"]["placements"].as_array_mut().unwrap().push(json!({
        "npc_id":"baker","location_id":"street","x":5,"y":0
    }));
    let seen = |s: &Value| direct_eyewitnesses(s, "victim", "hero");
    assert_eq!(seen(&state), ["baker"]);
    let mut shut = state.clone();
    shut["players"][0]["x"] = json!(5);
    shut["npc_world"]["placements"][2]["x"] = json!(4);
    assert_eq!(seen(&shut), ["baker"]);
    let mut map = sk_tactical::tactical_map::deserialize_tactical_map(&shut["scene"]["map"]).unwrap();
    set_door(&mut map, &json!({"id":"gate","x":5,"y":0,"dir":"e","state":"closed","blocksMove":true,"blocksSight":true})).unwrap();
    shut["scene"]["map"] = serialize_tactical_map(&map).unwrap();
    assert!(seen(&shut).is_empty());
    state["npc_world"]["placements"][0]["x"] = json!(6);
    state["world_deeds"]["deeds"][0]["witness_ids"] = json!(["victim","guard","baker"]);
    // У старого события нет сведений о прямой видимости. Присутствия сейчас мало.
    assert_eq!(inquiry(&state, "hero").unwrap().witness_count, 1);
    state["world_deeds"]["deeds"][0]["direct_witness_ids"] = json!(["guard","victim","baker","baker"]);
    let case = inquiry(&state, "hero").unwrap();
    assert_eq!(case.witness_count, 2);
    assert_eq!(case.additional_witness_id.as_deref(), Some("baker"));
    for (path, value) in [
        ("/npc_world/placements/2/x", json!(1)),
        ("/social/npcs/2/available", json!(false)),
        ("/social/npcs/2/visibility", json!("gm_only")),
    ] {
        let mut hidden = state.clone();
        *hidden.pointer_mut(path).unwrap() = value;
        assert_eq!(inquiry(&hidden, "hero").unwrap().witness_count, 1);
        assert!(!seen(&hidden).iter().any(|id| id == "baker"));
    }
    state["mechanics"]["conditions"] = json!({"baker":["deafened"]});
    assert_eq!(inquiry(&state, "hero").unwrap().witness_count, 1);
    state["mechanics"]["conditions"] = json!({"baker":["blinded"]});
    assert!(!seen(&state).iter().any(|id| id == "baker"));
    state["mechanics"]["conditions"] = json!({});
    state["scene"]["cells"] = json!([{"x":5,"y":0,"revealed":false}]);
    assert_eq!(inquiry(&state, "hero").unwrap().witness_count, 1);
}

#[test]
fn resolving_a_case_neither_reopens_an_older_call_nor_covers_a_new_one() {
    let mut state = arrived(false);
    let first = inquiry(&state, "hero").unwrap();
    let mut later = state["world_deeds"]["deeds"][0].clone();
    later["id"] = json!("second");
    later["source_event_ids"] = json!(["new"]);
    later["kind"] = json!("violence");
    state["world_deeds"]["deeds"].as_array_mut().unwrap().push(later);
    state["law"] = json!({"inquiries_v1":[first.key]});
    let second = inquiry(&state, "hero").unwrap();
    assert_ne!(second.key, first.key);
    state["law"]["inquiries_v1"] = json!([second.key]);
    assert!(inquiry(&state, "hero").is_none());
    assert!(guard_call(&state).is_none());
    assert_eq!(guard_response(&state, "guard", None).unwrap().phase, "guard_return");
}

#[test]
fn inspection_requires_exact_instance_current_holder_and_receipt() {
    let mut state = arrived(false);
    let key = inquiry(&state, "hero").unwrap().key;
    let empty = search_evidence(&state, "hero", &key).unwrap();
    assert!(empty.item_ids.is_empty());
    assert_eq!(empty.witness_count, 1);
    assert!(search_evidence(&state, "other", &key).is_none());
    assert!(search_evidence(&state, "hero", "old").is_none());
    state["players"][0]["inventory"] = json!([
        {"id":"stolen:receipt","name":"Факел","origin":"stolen","quantity":1},
        {"id":"ordinary","name":"Факел","origin":"found","quantity":1},
        {"id":"stolen:fake","name":"Факел","origin":"stolen","quantity":1},
        {"id":"stolen:empty","name":"Факел","origin":"stolen","quantity":0},
        {"id":"stolen:clue","name":"Печать","origin":"stolen","quantity":1}
    ]);
    state["economyLog"] = json!([
        {"id":"legacy","actorId":"hero","type":"pickpocket","itemName":"Факел"},
        {"id":"log1","actorId":"hero","type":"pickpocket","itemId":"stolen:receipt"},
        {"id":"log2","actorId":"hero","type":"pickpocket","itemId":"ordinary"},
        {"id":"log3","actorId":"other","type":"pickpocket","itemId":"stolen:fake"},
        {"id":"log4","actorId":"hero","type":"pickpocket","itemId":"stolen:empty"},
        {"id":"log5","actorId":"hero","type":"stolen_receipt","itemId":"stolen:clue"},
        {"id":"log6","actorId":"hero","type":"appraisal","itemId":"stolen:fake"}
    ]);
    let before = state.clone();
    let found = search_evidence(&state, "hero", &key).unwrap();
    assert_eq!(found.item_ids, ["stolen:clue", "stolen:receipt"]);
    assert_eq!(found.item_names, ["Печать", "Факел"]);
    assert_eq!(state, before, "осмотр ничего не изымает");
    let transferred = state["players"][0]["inventory"].as_array_mut().unwrap().remove(0);
    state["players"][1]["inventory"] = json!([transferred]);
    assert_eq!(search_evidence(&state, "hero", &key).unwrap().item_ids, ["stolen:clue"]);
    assert_eq!(found.item_names, ["Печать", "Факел"]);
    state["law"] = json!({"inquiries_v1":[key]});
    assert!(search_evidence(&state, "hero", &key).is_none());
}

#[test]
fn renewed_contact_requires_an_accessible_guard_and_respects_both_authored_tags() {
    let mut state = arrived(false);
    state["law"] = json!({"inquiries_v1":[inquiry(&state, "hero").unwrap().key]});
    assert_eq!(nearby_guard(&state, "hero").as_deref(), Some("guard"));
    assert!(nearby_guard(&state, "other").is_none());
    for tag in ["incorruptible", "неподкупный"] {
        state["social"]["npcs"][1]["tags"] = json!([tag]);
        assert!(incorruptible_guard(&state, "guard"));
    }
    state["scene"]["cells"] = json!([{"x":7,"y":0,"revealed":false}]);
    assert!(nearby_guard(&state, "hero").is_none());
    let mut closed = arrived(true);
    closed["players"][0]["x"] = json!(3);
    assert!(nearby_guard(&closed, "hero").is_none());
}

#[test]
fn arrival_wait_and_return_use_the_same_call_without_mutating_the_world() {
    let mut state = street(false);
    let call = guard_call(&state).unwrap();
    assert_eq!(call.guard_id.as_deref(), Some("guard"));
    assert_eq!(call.witness_id, "victim");
    assert_eq!(call.target, Some((6, 0)));
    assert!(!call.arrived);
    assert_eq!(guard_call(&state).unwrap(), call);
    assert!(guard_response(&state, "victim", Some(&call)).is_none());
    state["npc_world"]["placements"][0]["x"] = json!(6);
    state["npc_world"]["placements"][0]["placement_reason"] = json!("guard_response");
    state["mechanics"]["world_time"]["elapsed_minutes"] = json!(24);
    let arrived = guard_call(&state).unwrap();
    assert!(arrived.arrived);
    assert_eq!(arrived.key, call.key);
    assert_eq!(guard_response(&state, "guard", Some(&arrived)).unwrap().target, (6, 0));
    state["mechanics"]["world_time"]["elapsed_minutes"] = json!(25);
    assert!(guard_call(&state).is_none());
    let back = guard_response(&state, "guard", None).unwrap();
    assert_eq!((back.phase, back.target), ("guard_return", (1, 0)));
    state["npc_world"]["placements"][0]["x"] = json!(1);
    assert!(guard_response(&state, "guard", None).is_none());
}

#[test]
fn no_invented_guard_or_path_through_closed_doors() {
    assert_eq!(guard_call(&street(true)).unwrap().guard_id, None);
    let mut unguarded = street(false);
    unguarded["social"]["npcs"].as_array_mut().unwrap().pop();
    unguarded["npc_world"]["placements"].as_array_mut().unwrap().remove(0);
    let call = guard_call(&unguarded).unwrap();
    assert_eq!(call.guard_id, None);
    assert_eq!(call.witness_id, "victim");
    for (path, value) in [
        ("/social/npcs/1/available", json!(false)),
        ("/social/npcs/1/role", json!("горный проводник")),
        ("/social/npcs/1/visibility", json!("gm_only")),
        ("/npc_world/placements/0/location_id", json!("elsewhere")),
        ("/players/0/x", json!(4)),
    ] {
        let mut state = street(false);
        *state.pointer_mut(path).unwrap() = value;
        let call = guard_call(&state).unwrap();
        assert_eq!(call.guard_id, None, "{path}");
        assert!(!call.arrived);
    }
}

#[test]
fn only_the_reachable_guard_responds_then_reconsiders_when_the_way_closes() {
    let mut state = street(true);
    state["social"]["npcs"].as_array_mut().unwrap().push(json!({
        "id":"reserve","name":"Лука","role":"стражник","tags":["station:5,0"],"location_id":"street","visibility":"party"
    }));
    state["npc_world"]["placements"].as_array_mut().unwrap().push(json!({
        "npc_id":"reserve","location_id":"street","x":5,"y":0
    }));
    let call = guard_call(&state).unwrap();
    assert_eq!(call.guard_id.as_deref(), Some("reserve"));
    assert!(guard_response(&state, "guard", Some(&call)).is_none());
    state["players"][0]["x"] = json!(6);
    assert_eq!(guard_call(&state).unwrap().guard_id, None);
    state["players"][0]["x"] = json!(8);
    state["npc_world"]["stances"] = json!({"reserve":{"stance":"hostile"}});
    assert_eq!(guard_call(&state).unwrap().guard_id, None);
    state["npc_world"]["stances"]["reserve"]["stance"] = json!("guarded");
    assert_eq!(guard_call(&state).unwrap(), call);
}

#[test]
fn no_call_from_hearsay_unknown_witness_or_during_combat() {
    for (path, value) in [
        ("/social/npcs/0/visibility", json!("gm_only")),
        ("/social/npcs/0/available", json!(false)),
        ("/social/npcs/1/name", json!("Павел")),
        ("/world_deeds/deeds/0/witness_ids", json!(["guard"])),
        ("/world_deeds/deeds/0/subject", json!("столовое серебро")),
        ("/world_deeds/deeds/0/secret", json!(true)),
        ("/world_deeds/deeds/0/location_id", json!("elsewhere")),
        ("/world_deeds/deeds/0/at_minutes", json!(16)),
        ("/world_deeds/deeds/0/kind", json!("generosity")),
        ("/world_deeds/deeds/0/actor_ids", json!(["unknown"])),
    ] {
        let mut state = street(false);
        *state.pointer_mut(path).unwrap() = value;
        assert!(guard_call(&state).is_none(), "{path}");
    }
    let mut state = street(false);
    let before = guard_call(&state).unwrap();
    state["mechanics"]["combat"] = json!({"active":true});
    assert!(guard_call(&state).is_none());
    assert!(guard_response(&state, "guard", Some(&before)).is_none());
    state["mechanics"]["combat"] = json!({"active":false});
    assert_eq!(guard_call(&state).unwrap(), before);
    state["npc_world"]["vitals"] = json!({"victim":{"alive":false,"hp":0}});
    assert!(guard_call(&state).is_none());
}
