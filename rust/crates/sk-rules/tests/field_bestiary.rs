//! Полевой бестиарий виден только владельцу и не меняет replay старых боёв.

use serde_json::{json, Value};
use sk_rules::bestiary::{resolve, view, BOOK_ID, STATE_KEY};
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::replay::apply_game_event;

fn state() -> Value {
    let cells: Vec<_> = (0..6).map(|x| json!({"x":x, "y":0, "type":"floor", "revealed":true})).collect();
    normalize_campaign_state(&json!({
        "sessionCode":"BOOK", "ruleset_id":"dnd_5e_2014", "ruleset_version":"2014.1.0", "enabled_rule_packs":["dnd_5e_2014"],
        "partyMemberIds":["a","b"],
        "players":[{"id":"a","hp":30,"maxHp":30,"x":1,"y":0,"currency":{"gold":5}},
                   {"id":"b","hp":30,"maxHp":30,"x":0,"y":0,"currency":{"gold":5}}],
        "enemies":[{"id":"e","name":"Волк 2","stat_block_id":"dnd_5e_2014:monster:wolf","hp":8,"maxHp":8,"x":5,"y":0,"alive":true}],
        "scene":{"location":"Штормберг","location_id":"astohan-stormberg","cells":cells,"turn":1},
        "social":{"npcs":[{"id":"astohan-oren","name":"Орен Фаль","visibility":"party","location":"Штормберг","available":true}]},
        "npc_world":{"schema_version":3,"placements":[{"npc_id":"astohan-oren","location_id":"astohan-stormberg","x":3,"y":0}],
            "vitals":{"astohan-oren":{"hp":4,"max_hp":4,"alive":true}}}
    })).unwrap()
}

fn buy(state: &Value, id: &str) -> Result<Value, sk_core::RuleError> {
    let plan = resolve(state, &json!({"campaign_id":"BOOK","actor_id":id,"command_id":"buy","action":"buy","request_fingerprint":"fingerprint"}),
        &json!({"actor_id":id,"owner":id}))?;
    Ok(apply_game_event(state, &plan["events"][0]).unwrap())
}

fn battle() -> Value {
    let mut state = buy(&buy(&state(), "a").unwrap(), "b").unwrap();
    state["mechanics"]["combat"] = json!({"active":true,"round":1,"active_index":0,"initiative":[{"actor_id":"a"},{"actor_id":"b"},{"actor_id":"e"}]});
    state["scene"]["location_id"] = json!("woods");
    state
}

fn hit() -> Value {
    json!({"event_type":"DamageApplied","actor_id":"a","target_ids":["e"],"visibility":"public",
        "payload":{"field_observation_version":1,"hp_before":8,"hp_after":0,"applied_amount":8,"raw_amount":8}})
}

fn entries(state: &Value, actor: &str) -> Value {
    view(state, actor, actor, &[]).unwrap()["entries"].clone()
}

#[test]
fn inspection_links_only_recognised_species_and_the_readers_own_defense_observations() {
    use sk_rules::bestiary::inspected_page;
    let mut event = hit();
    event["payload"] = json!({"field_observation_version":1,"damage_observation_version":2,
        "hp_before":8,"hp_after":4,"raw_amount":8,"applied_amount":4,"resistant":true,"damage_type":"fire"});
    let mut next = apply_game_event(&battle(), &event).unwrap();
    assert_eq!(inspected_page(&next, "a", "a", "e").as_deref(), Some("wolf"));
    assert!(inspected_page(&next, "a", "b", "e").is_none());
    assert!(entries(&next,"a")[0]["observations"][0].as_str().unwrap().contains("сопротивление"));
    assert_eq!(entries(&next,"b")[0]["observations"], json!([]));
    next["enemies"][0]["masked"] = json!(true);
    assert!(inspected_page(&next, "a", "a", "e").is_none());
}

#[test]
fn purchase_rechecks_the_desk_and_never_charges_on_refusal() {
    let valid = state();
    let after = buy(&valid, "a").unwrap();
    assert_eq!(after["players"][0]["currency"]["gold"], 0);
    assert_eq!(after["players"][0]["inventory"][0]["id"], BOOK_ID);
    assert_eq!(after["players"][0]["inventory"][0]["sellable"], false);
    assert_eq!(after["players"][0]["inventory"][0]["type"], "document");
    assert_eq!(buy(&after, "a").unwrap_err().code, "BOOK_ALREADY_OWNED");
    for (path, value) in [
        ("/mechanics/combat/active",json!(true)), ("/mechanics/campaign_lifecycle/status",json!("paused")),
        ("/players/0/hp",json!(0)), ("/players/0/currency/gold",json!(4)),
        ("/npc_world/vitals/astohan-oren/alive",json!(false)), ("/npc_world/vitals/astohan-oren/hp",json!(0)),
        ("/social/npcs/0/visibility",json!("gm_only")), ("/scene/cells/2/type",json!("wall")),
        ("/scene/cells/3/revealed",json!(false)), ("/npc_world/placements/0/x",json!(5)),
        ("/scene/location_id",json!("woods")), ("/partyMemberIds",json!(["b"])),
    ] {
        let mut state = valid.clone();
        *state.pointer_mut(path).unwrap_or_else(|| panic!("{path}")) = value;
        let before = state.clone();
        assert!(buy(&state, "a").is_err(), "{path}");
        assert_eq!(state, before, "{path}");
    }
    let mut vacant = valid;
    vacant["players"][0]["characterSetupRequired"] = json!(true);
    assert_eq!(buy(&vacant,"a").unwrap_err().code, "ACTOR_FORBIDDEN");
}

#[test]
fn confirmed_visible_defeat_belongs_to_witnesses_but_not_to_blinded_or_absent_heroes() {
    let mut state = battle();
    let won = apply_game_event(&state, &hit()).unwrap();
    for actor in ["a","b"] {
        let pages = entries(&won, actor);
        assert_eq!(pages[0]["id"], "wolf");
        assert_eq!(pages[0]["victories"], 1);
        assert_eq!(pages[0]["encountered"], true);
        assert!(!pages.to_string().contains("stat_block"));
    }
    let again = apply_game_event(&won, &hit()).unwrap();
    assert_eq!(entries(&again, "a")[0]["victories"], 1);
    assert_eq!(view(&won, "a", "other", &[]).unwrap()["entries"], json!([]));
    state["mechanics"]["conditions"]["b"] = json!([{"id":"blinded"}]);
    let unseen = apply_game_event(&state, &hit()).unwrap();
    assert_eq!(entries(&unseen, "a")[0]["victories"], 1);
    assert_eq!(entries(&unseen, "b"), json!([]));
    state["mechanics"]["conditions"]["b"] = json!([]);
    state["mechanics"]["combat"]["initiative"] = json!([{"actor_id":"a"},{"actor_id":"e"}]);
    assert_eq!(entries(&apply_game_event(&state, &hit()).unwrap(), "b"), json!([]));
}

#[test]
fn unconfirmed_hidden_disguised_or_legacy_contacts_never_open_a_page() {
    let base = battle();
    let mut legacy = hit();
    legacy["payload"].as_object_mut().unwrap().remove("field_observation_version");
    assert_eq!(entries(&apply_game_event(&base, &legacy).unwrap(), "a"), json!([]));
    let mut secret = hit();
    secret["visibility"] = json!("gm_only");
    assert_eq!(entries(&apply_game_event(&base,&secret).unwrap(), "a"), json!([]));
    for (field, value) in [
        ("hidden",json!(true)), ("visibility",json!("specific_player")), ("masked",json!(true)), ("identityMasked",json!(true)),
        ("identity_known",json!(false)), ("identified",json!(false)), ("name",json!("Знакомый пёс")),
        ("stat_block_id",json!("srd_5_2_1:wolf")), ("stat_block_id",json!("dnd_5e_2014:monster:no-such-kind")),
    ] {
        let mut state = base.clone();
        state["enemies"][0][field] = value;
        assert_eq!(entries(&apply_game_event(&state,&hit()).unwrap(), "a"), json!([]), "{field}");
    }
    for (field, value) in [("revealed",json!(false)),("type",json!("wall"))] {
        let mut state = base.clone();
        state["scene"]["cells"][if field == "type" { 4 } else { 5 }][field] = value;
        assert_eq!(entries(&apply_game_event(&state,&hit()).unwrap(), "a"), json!([]), "{field}");
    }
    let mut state = base;
    state["players"][0]["inventory"] = json!([]);
    let won = apply_game_event(&state, &hit()).unwrap();
    assert_eq!(won["mechanics"][STATE_KEY]["a"]["entries"], json!({}));
    assert_eq!(entries(&won, "a"), json!([]));
}

#[test]
fn edition_and_personal_observations_are_checked_separately() {
    let mut state = battle();
    state["ruleset_id"] = json!("srd_5_2_1");
    state["enemies"][0]["stat_block_id"] = json!("srd_5_2_1:wolf");
    let won = apply_game_event(&state, &hit()).unwrap();
    assert_eq!(entries(&won, "a")[0]["name"], "Волк");
    let mut immune = hit();
    immune["payload"] = json!({"field_observation_version":1,"damage_observation_version":1,
        "damage_type":"fire","immune":true,"raw_amount":8,"applied_amount":0,"hp_before":8,"hp_after":8});
    let observed = apply_game_event(&battle(), &immune).unwrap();
    assert_eq!(entries(&observed,"a")[0]["observations"].as_array().unwrap().len(), 1);
    assert_eq!(entries(&observed,"b")[0]["observations"], json!([]));
    assert_eq!(entries(&observed,"a")[0]["victories"], 0);
}

#[test]
fn research_is_personal_and_cannot_turn_a_rumour_into_a_fight() {
    let base = battle();
    let identify = json!({"event_type":"EnemyKnowledgeRevealed", "visibility":"party", "actor_id":"a", "target_ids":["e"],
        "payload":{"enemy_id":"e","field_observation_version":1,"scope":"party","facts":{"armor_class":"exact"}}});
    let study = apply_game_event(&base, &identify).unwrap();
    let page = &entries(&study, "a")[0];
    assert_eq!(page["sources"], json!(["Успешное опознание"]));
    assert_eq!(page["victories"], 0);
    assert_eq!(page["encountered"], false);
    assert!(!page.to_string().contains("armor_class"));
    assert_eq!(entries(&study, "b"), json!([]));
    let won = apply_game_event(&study, &hit()).unwrap();
    assert_eq!(entries(&won, "a")[0]["victories"], 1);
    assert_eq!(entries(&won, "a")[0]["encountered"], true);
    assert_eq!(entries(&won, "a")[0]["sources"], page["sources"]);
    let mut hidden = base.clone();
    hidden["enemies"][0]["masked"] = json!(true);
    assert_eq!(entries(&apply_game_event(&hidden, &identify).unwrap(), "a"), json!([]));
    let mut old = identify.clone();
    old["payload"].as_object_mut().unwrap().remove("field_observation_version");
    assert_eq!(entries(&apply_game_event(&base, &old).unwrap(), "a"), json!([]));
    let words = json!({"event_type":"NpcConversationRecorded","visibility":"party","actor_id":"a",
        "payload":{"field_observation_version":1, "conversation":{"id":"talk","npc_id":"astohan-ares","hero_id":"a",
            "player_message":"Вижу волка и молодого красного дракона","npc_reply":"Молодой красный дракон?","visibility":"party"}}});
    assert_eq!(entries(&apply_game_event(&base, &words).unwrap(), "a"), json!([]));
}
