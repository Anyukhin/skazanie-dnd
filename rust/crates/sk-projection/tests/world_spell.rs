use serde_json::{json, Value};
use sk_projection::viewer_projection::{campaign_state_for_viewer, mechanics_for_viewer};

#[test]
fn world_spell_requires_both_points_and_visible_caster_in_room_and_events() {
    let viewer = json!({"role":"player","heroIds":["viewer"]});
    let actor = json!("viewer");
    let city = "astohan-stormberg";
    let from = json!({"x":1104,"z":224,"floor":0,"location_id":city,"internal":"private"});
    let to = json!({"x":1104,"z":234,"floor":0,"location_id":city});
    let mut state = json!({
        "sessionCode":"VIS","partyMemberIds":["viewer","mage"],
        "players":[{"id":"viewer","hp":30,"character":"Ада"},{"id":"mage","hp":30,"character":"Лев"}],
        "scene":{"location_id":city,"cells":[]},
        "mechanics":{"positions":{"viewer":{"x":3,"y":3,"world":{"x":1104,"z":222,"location_id":city}}}},
        "battleLog":[{"id":"cast","type":"spell","actorId":"mage","spellId":"fireball","worldCast":true,
            "worldFrom":from,"worldTo":to,"radiusFeet":20,"targetId":"private","targetIds":["private"]}]
    });
    let events = json!([{"event_type":"SpellCast","actor_id":"mage","target_ids":["private"],
        "payload":{"spell_id":"fireball","world_cast":true,"world_from":from,"world_to":to,"radius_feet":20,"roll":"private"}}]);
    let project = |state: &Value| {
        let room = campaign_state_for_viewer(Some(state), Some(&viewer), Some(&actor))
            .unwrap()
            .unwrap();
        let mechanics =
            mechanics_for_viewer(Some(&events), Some(&viewer), Some(&actor), Some(state))
                .unwrap()
                .unwrap();
        json!([room["battleLog"], mechanics])
    };
    let visible = project(&state);
    assert_eq!(visible[0][0]["worldTo"]["z"], 234);
    assert_eq!(visible[1][0]["payload"]["world_from"]["z"], 224);
    assert!(!visible.to_string().contains("private"));
    let mut voting = state.clone();
    voting["agentInteraction"] = json!({"status":"voting","type":"vote"});
    assert_eq!(project(&voting), visible);
    let mut consent = state.clone();
    consent["mechanics"]["combat"]["reaction_window"] = json!({
        "trigger":"spell-consent","actor_id":"viewer",
        "pending_execution":{"resident_time_ms":1250,"secret":"private-execution"}
    });
    let room = campaign_state_for_viewer(Some(&consent), Some(&viewer), Some(&actor))
        .unwrap()
        .unwrap();
    let window = &room["mechanics"]["combat"]["reaction_window"];
    assert_eq!(window["opened_at"], 1250);
    assert!(window.get("pending_execution").is_none());
    let mut tactical = state.clone();
    tactical["battleLog"] = json!([{"type":"spell","actorId":"mage","spellId":"fireball",
        "to":{"x":2,"y":1},"area":{"x":2,"y":1,"radiusFeet":20},
        "worldHits":[{"residentId":"private","position":to,"damage":11}]}]);
    assert!(!project(&tactical).to_string().contains("private"));
    let mut other_scene = state.clone();
    other_scene["scene"]["location_id"] = json!("astohan-mittlayd");
    assert_eq!(project(&other_scene), json!([[], []]));
    let mut remote = state.clone();
    remote["mechanics"]["positions"]["viewer"]["world"]["z"] = json!(400);
    assert_eq!(project(&remote), json!([[], []]));
    state["players"].as_array_mut().unwrap().pop();
    assert_eq!(project(&state), json!([[], []]));
}

#[test]
fn street_projection_limits_damage_traces_and_initiative_to_the_observer() {
    let city = "astohan-stormberg";
    let at = json!({"x":1104,"z":224,"floor":0,"location_id":city,"secret":"private"});
    let far = json!({"x":1104,"z":400,"floor":0,"location_id":city});
    let state = json!({
        "sessionCode":"VIS","partyMemberIds":["viewer","mage"],
        "players":[{"id":"viewer","hp":30,"character":"Ада"},{"id":"mage","hp":30,"character":"Лев"}],
        "scene":{"location_id":city,"cells":[]},
        "world_assault":{"site":at,"map":"private","positions":{"viewer":{"world":far}}},
        "enemies":[{"id":"guard","world_resident":true,"hp":8,"name":"Караульный"}],
        "mechanics":{
            "positions":{"mage":{"x":24,"y":24},"guard":{"x":24,"y":25}},
            "combat":{"active":true,"initiative":[{"actor_id":"guard"}],"world_origin":{"center":at}},
            "resident_vitals":{"lost":{"hp":0,"max_hp":4,"dead":true,"world":at},"private":{"hp":0,"world":far}},
            "world_scorches":[{"id":"cast","world":at,"radius_feet":20},{"id":"private","world":far}]
        },
        "battleLog":[{"id":"cast","type":"spell","actorId":"mage","spellId":"fireball","worldCast":true,
            "worldFrom":at,"worldTo":at,"radiusFeet":20,"worldHits":[{"residentId":"lost","position":at,"damage":12,"hp":0,"dead":true},{"residentId":"private","position":far}]},
            {"id":"shot","type":"attack","actorId":"mage","worldWeapon":true,"targetId":"guard","worldFrom":at,"worldTo":at}]
    });
    let events = json!([
        {"event_type":"WorldAssaultStarted","payload":{"map":"private"}},
        {"event_type":"NpcAssaulted","actor_id":"mage","payload":{"schema_version":2,"cause":"world_weapon","npc_id":"guard","witness_ids":["private"]}},
        {"event_type":"ResidentDamaged","actor_id":"mage","payload":{"target_id":"lost","world":at,"hp_after":0,"internal":"private"}},
        {"event_type":"AttackResolved","actor_id":"mage","target_ids":["guard"],"payload":{"world_weapon":true,"world_from":at,"world_to":at,"request_fingerprint":"private"}}
    ]);
    let project = |id: &str| {
        let user = json!({"role":"player","heroIds":[id]});
        let actor = json!(id);
        let room = campaign_state_for_viewer(Some(&state), Some(&user), Some(&actor))
            .unwrap()
            .unwrap();
        let log = mechanics_for_viewer(Some(&events), Some(&user), Some(&actor), Some(&state))
            .unwrap()
            .unwrap();
        assert!(!room.to_string().contains("private"));
        assert!(!log.to_string().contains("private"));
        (room, log)
    };
    let (near, log) = project("mage");
    assert_eq!(near["enemies"][0]["world_resident"], true);
    assert_eq!(near["worldResidents"][0]["id"], "lost");
    assert_eq!(near["worldScorches"][0]["id"], "cast");
    assert_eq!(near["battleLog"][0]["worldHits"][0]["damage"], 12);
    assert_eq!(near["battleLog"][1]["worldWeapon"], true);
    assert_eq!(log.as_array().unwrap().len(), 3);
    let (distant, log) = project("viewer");
    assert_eq!(distant["worldBystander"]["z"], 400);
    assert!(distant["mechanics"]["combat"]["world_origin"].is_null());
    assert!(distant["worldResidents"].is_null() && distant["worldScorches"].is_null());
    assert_eq!(distant["battleLog"], json!([]));
    assert_eq!(log, json!([]));
    assert!(!distant.to_string().contains("\"guard\""));
}

#[test]
fn restored_street_hides_participants_and_the_previous_combat_origin() {
    let city = "astohan-stormberg";
    let at = json!({"x":1104,"z":224,"floor":0,"location_id":city});
    let far = json!({"x":1104,"z":400,"floor":0,"location_id":city});
    let state = json!({
        "sessionCode":"VIS","partyMemberIds":["viewer","mage"],
        "players":[{"id":"viewer","hp":30,"character":"Ада"},{"id":"mage","hp":30,"character":"Лев"}],
        "scene":{"location_id":city,"cells":[]},"enemies":[],
        "mechanics":{
            "positions":{"mage":{"x":2,"y":1,"world":at},"viewer":{"x":2,"y":2,"world":far},"private-guard":{"x":1,"y":1,"world":at}},
            "resources":{"private-guard":{"action":1}},
            "resident_vitals":{"private-guard":{"hp":2,"max_hp":11,"dead":false,"world":at}}
        },
        "battleLog":[{"type":"combat-start","participantIds":["mage","private-guard"]}]
    });
    let events = json!([
        {"event_type":"CombatStarted","actor_id":"mage","target_ids":["mage","private-guard"],
            "payload":{"initiative":[{"actor_id":"private-guard"}],"world_origin":{"version":1,"center":at,"world_assault":true}}},
        {"event_type":"TurnStarted","actor_id":"private-guard","payload":{"active_index":1}},
        {"event_type":"WorldAssaultFinished","payload":{"residents":{"private-guard":{"world":at}}}}
    ]);
    let user = json!({"role":"player","heroIds":["viewer"]});
    let actor = json!("viewer");
    let room = campaign_state_for_viewer(Some(&state), Some(&user), Some(&actor))
        .unwrap()
        .unwrap();
    let log = mechanics_for_viewer(Some(&events), Some(&user), Some(&actor), Some(&state))
        .unwrap()
        .unwrap();
    assert_eq!(log, json!([]));
    let explanation = json!({"events":events,"commands":[{"actor_id":"mage","resident_id":"private-guard"}],
        "rolls":[{"purpose":"initiative","actorId":"private-guard","total":18},{"purpose":"initiative","actorId":"mage","total":14}]});
    let shown = sk_projection::viewer_projection::turn_explanation_for_viewer(
        Some(&explanation),
        Some(&user),
        Some(&actor),
        Some(&state),
    )
    .unwrap()
    .unwrap();
    assert_eq!(shown["rolls"], json!([]));
    assert!(!shown.to_string().contains("private-guard"));
    assert_eq!(room["battleLog"][0]["participantIds"], json!(["mage"]));
    assert!(!room.to_string().contains("private-guard"));
}

#[test]
fn pending_assault_request_is_server_only() {
    let request = json!({"targets":["private-target"],"command":{"resident_id":"private-target"}});
    let state = json!({"sessionCode":"VIS","players":[{"id":"hero","hp":20}],"partyMemberIds":["hero"],
        "scene":{"cells":[]},"world_assault_request":request,
        "mechanics":{"combat":{"reaction_window":{"trigger":"spell-consent","pending_command":{"world_assault_request":request}}}}});
    let events = json!([{"event_type":"PartyDecisionOpened","payload":{"world_assault_request":request,
        "interaction":{"scenarioHostility":{"npcId":"world-assault","schemaVersion":1}}}}]);
    for role in ["player", "admin"] {
        let user = json!({"role":role,"heroIds":["hero"]});
        let actor = json!("hero");
        let room = campaign_state_for_viewer(Some(&state), Some(&user), Some(&actor))
            .unwrap()
            .unwrap();
        let log = mechanics_for_viewer(Some(&events), Some(&user), Some(&actor), Some(&state))
            .unwrap()
            .unwrap();
        assert_eq!(
            log[0]["payload"]["interaction"]["scenarioHostility"]["npcId"],
            "world-assault"
        );
        assert!(!json!([room, log]).to_string().contains("private-target"));
    }
}

#[test]
fn captive_post_is_hidden_until_release_without_disclosing_a_remote_position() {
    let city = "astohan-stormberg";
    let id = "astohan-stormberg-palace-0-resident-4";
    let point = json!({"x":1099.5,"z":212.86,"floor":0,"location_id":city});
    let mut state = json!({
        "sessionCode":"VIS","partyMemberIds":["near","far"],
        "players":[{"id":"near","hp":30,"character":"Ада"},{"id":"far","hp":30,"character":"Лев"}],
        "scene":{"location_id":city,"cells":[]},
        "mechanics":{"positions":{
            "near":{"x":2,"y":1,"world":{"x":1099.5,"z":215,"floor":0,"location_id":city}},
            "far":{"x":2,"y":2,"world":{"x":1104,"z":400,"floor":0,"location_id":city}},
            (id):{"x":3,"y":3,"world":point}
        }},
        "captives":{"schema_version":1,"captives":[{"id":"captive-post","npc_id":id,"status":"held","name":"Нильс"}]}
    });
    let project = |state: &Value, hero: &str| {
        let user = json!({"role":"player","heroIds":[hero]});
        campaign_state_for_viewer(Some(state), Some(&user), Some(&json!(hero)))
            .unwrap()
            .unwrap()
    };
    for status in ["held", "handed_over", "dead"] {
        state["captives"]["captives"][0]["status"] = json!(status);
        let near = project(&state, "near");
        let far = project(&state, "far");
        assert_eq!(near["worldUnavailableResidents"], json!([id]), "{status}");
        assert!(near["worldResidents"].is_null());
        assert!(near["mechanics"]["positions"].get(id).is_none());
        assert!(far["worldUnavailableResidents"].is_null());
        assert!(far["mechanics"]["positions"].get(id).is_none());
        assert!(far["worldResidents"].is_null());
    }
    state["captives"]["captives"][0]["status"] = json!("released");
    let released = project(&state, "near");
    assert!(released["worldUnavailableResidents"].is_null());
    assert_eq!(released["worldResidents"][0]["id"], id);
    assert_eq!(released["worldResidents"][0]["dead"], false);
    assert!(project(&state, "far")["worldResidents"].is_null());
    assert!(project(&state, "far")["mechanics"]["positions"]
        .get(id)
        .is_none());
    state["mechanics"]["resting"][id] = json!({"reason":"knockout"});
    assert_eq!(
        project(&state, "near")["worldUnavailableResidents"],
        json!([id])
    );
    assert!(project(&state, "far")["mechanics"]["resting"]
        .get(id)
        .is_none());
    state["mechanics"]["resting"] = json!({});
    assert_eq!(project(&state, "near")["worldResidents"][0]["id"], id);
    state["captives"]["captives"] = json!([]);
    state["mechanics"]["resident_vitals"][id] =
        json!({"hp":0,"max_hp":4,"dead":true,"world":point,"captive_status":"dead"});
    let executed = project(&state, "near");
    assert!(executed["worldResidents"].is_null());
    assert_eq!(executed["worldUnavailableResidents"], json!([id]));
    state["mechanics"]["resident_vitals"][id]
        .as_object_mut()
        .unwrap()
        .remove("captive_status");
    assert_eq!(project(&state, "near")["worldResidents"][0]["dead"], true);
}

#[test]
fn captured_shopkeeper_disappears_even_at_the_inner_edge_of_the_shop_wall() {
    use sk_rules::geometry::stormberg::{magic, residents};
    let city = "astohan-stormberg";
    let vendor = "astohan-stormberg-shop-38-resident-0";
    let keep = "astohan-stormberg-keep-resident-0";
    let mut state = json!({
        "sessionCode":"VIS","partyMemberIds":["runa"],"players":[{"id":"runa","hp":30}],
        "scene":{"location_id":city,"cells":[]},
        "mechanics":{"positions":{"runa":{"x":5,"y":3,"world":{"x":1117.0500000000002,"z":235.44,"location_id":city}}}},
        "captives":{"schema_version":1,"captives":[{"id":"captive-vendor","npc_id":vendor,"status":"held"}]}
    });
    let project = |state: &Value| {
        campaign_state_for_viewer(
            Some(state),
            Some(&json!({"role":"player","heroIds":["runa"]})),
            Some(&json!("runa")),
        )
        .unwrap()
        .unwrap()
    };
    // В исходном случае беседа распознаёт пост, но не разрешает говорить.
    let post = residents::post_position(&state, vendor).unwrap();
    assert_eq!(
        residents::nearby(&state, "runa", vendor)
            .err()
            .unwrap()
            .code,
        "NPC_UNAVAILABLE"
    );
    let outside = json!({"x":1118.5,"z":235.44,"floor":0,"location_id":city});
    assert!(magic::sees_world_cast(&state, "runa", &post, &post));
    assert!(!magic::sees_world_cast(&state, "runa", &post, &outside));
    let before = state.clone();
    assert_eq!(
        project(&state)["worldUnavailableResidents"],
        json!([vendor])
    );
    assert_eq!(state, before);
    let mut counter = state.clone();
    counter["mechanics"]["positions"]["runa"]["world"] =
        json!({"x":1115.65,"z":236.84,"location_id":city});
    assert!(magic::sees_world_cast(&counter, "runa", &post, &post));
    assert!(!magic::sees_world_cast(&counter, "runa", &post, &outside));
    assert_eq!(
        project(&counter)["worldUnavailableResidents"],
        json!([vendor])
    );
    for (x, z, floor) in [
        (1118., 235.44, 0),
        (1126., 237., 0),
        (1117.05, 235.44, 1),
        (1104., 400., 0),
    ] {
        let mut other = state.clone();
        other["mechanics"]["positions"]["runa"]["world"] =
            json!({"x":x,"z":z,"floor":floor,"location_id":city});
        assert!(!magic::sees_world_cast(&other, "runa", &post, &post));
        assert!(
            project(&other)["worldUnavailableResidents"].is_null(),
            "{x}, {z}, {floor}"
        );
    }
    for (id, condition) in [
        ("runa", "blinded"),
        (vendor, "hidden"),
        (vendor, "invisible"),
    ] {
        let mut hidden = state.clone();
        hidden["mechanics"]["conditions"][id] = json!([condition]);
        assert!(
            project(&hidden)["worldUnavailableResidents"].is_null(),
            "{condition}"
        );
    }
    let mut secret = state.clone();
    secret["social"]["npcs"] = json!([{"id":vendor,"visibility":"gm_only"}]);
    assert!(project(&secret)["worldUnavailableResidents"].is_null());
    let mut denied = state.clone();
    denied["captives"]["captives"][0]["npc_id"] = json!(keep);
    denied["mechanics"]["positions"]["runa"]["world"] =
        json!({"x":1001.5,"z":109.55,"location_id":city});
    assert!(project(&denied)["worldUnavailableResidents"].is_null());
    state["captives"]["captives"][0]["status"] = json!("released");
    let released = project(&state);
    assert!(released["worldUnavailableResidents"].is_null());
    assert_eq!(released["worldResidents"][0]["id"], vendor);
    assert!(residents::nearby(&state, "runa", vendor).is_ok());
}
