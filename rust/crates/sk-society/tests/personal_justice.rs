//! Старые записи остаются общими. У личного дела все проверки и последствия
//! ограничены владельцем, краем и набором преступлений на момент решения.

use serde_json::{json, Value};
use sk_society::law_and_order::*;
use sk_society::reputation_policy::{reputation_price_bps_for_actor, reputation_standing_for_actor};

fn town() -> Value {
    json!({
        "players":[{"id":"ada"},{"id":"ren"}],
        "mechanics":{"world_time":{"elapsed_minutes":0}},
        "worldMap":{"currentLocationId":"town","locations":[
            {"id":"town","kind":"city","name":"Порт","regionId":"north"},
            {"id":"village","kind":"village","name":"Деревня","regionId":"west"}
        ]}
    })
}

fn apply(state: &mut Value, event: &Value) {
    state["law"] = apply_law_event(state.get("law"), event, state);
    assert_eq!(normalize_law_state(state.get("law")), state["law"]);
}

fn crime(state: &mut Value, hero: &str, id: &str, points: i64) {
    let item = json!({
        "id":id, "actor_id":hero, "case_key":&sk_core::hash::sha256_hex(id.as_bytes())[..24],
        "kind":"theft","region_id":current_region_id(state),"points":points,
        "at_minutes":state["mechanics"]["world_time"]["elapsed_minutes"]
    });
    apply(state, &json!({"event_type":"WantedLevelRaised","payload":{"crime":item}}));
}

fn decision(state: &Value, actor: &str, action: &str) -> Value {
    let mut data = custody_for(state, actor).or_else(|| personal_case(state, actor)).unwrap();
    data["schema_version"] = json!(1);
    data["policy_id"] = json!(JUSTICE_POLICY_ID);
    data["resolution"] = json!(action);
    data["at_minutes"] = state["mechanics"]["world_time"]["elapsed_minutes"].clone();
    json!({"event_type":JUSTICE_EVENT,"actor_id":actor,"payload":data})
}

#[test]
fn old_events_do_not_acquire_an_owner_during_replay() {
    let mut state = town();
    state["world_deeds"] = json!({"deeds":[{
        "id":"deed:1","actor_ids":["ada"],"source_event_ids":["notice"],"witness_ids":["mark"],
        "kind":"theft","secret":false
    }]});
    let mut event = json!({"event_type":"NpcPickpocketNoticed","actor_id":"ada","event_id":"notice","payload":{"schema_version":2}});
    let old = crime_from_deed_ledger(&state, &event).unwrap();
    assert!(old.get("actor_id").is_none());
    assert!(old.get("case_key").is_none());
    let mut legacy = state.clone();
    apply(&mut legacy, &event);
    assert!(personal_case(&legacy,"ada").is_none());
    assert_eq!(wanted_level_for_actor(&legacy,"ren"),1);
    event["payload"]["law_actor_id"] = json!("ren");
    assert!(crime_from_deed_ledger(&state, &event).is_none());
    event["payload"]["law_actor_id"] = json!("ada");
    apply(&mut state, &event);
    apply(&mut state, &event);
    let case = personal_case(&state, "ada").unwrap();
    assert_eq!(case["case_key"], &sk_core::hash::sha256_hex("guard-call:deed:1")[..24]);
    assert_eq!(case["crime_ids"], json!([old["id"]]));
    assert_eq!(case["fine_cp"],500);
    assert_eq!(case["bribe_cp"],250);
    assert_eq!(wanted_level_for_actor(&state, "ren"),0);
    assert_eq!(wanted_level_for_actor(&state, ""),0);
}

#[test]
fn merchants_and_road_guards_distinguish_the_owner_and_legacy_debt() {
    let mut state = town();
    crime(&mut state, "ada", "a", 7);
    let shop = json!("shop");
    let ada = reputation_standing_for_actor(&state, &shop, "ada");
    assert_eq!(ada["trade_available"],false);
    assert_eq!(ada["services_available"],false);
    assert_eq!(reputation_price_bps_for_actor(&state, &shop, "ren"),0);
    assert_eq!(reputation_standing_for_actor(&state, &shop, "ren")["trade_available"],true);
    for options in [json!({"actor_id":"ren"}),json!({})] {
        assert!(guard_encounter_trigger_for(&state,&options).is_none());
    }
    let encounter = guard_encounter_trigger_for(&state,&json!({"actor_id":"ada"})).unwrap();
    assert_eq!(encounter["actor_id"],"ada");
    assert_eq!(encounter["fine_cp"],6000);
    apply(&mut state,&json!({"event_type":"GuardEncounterStarted","payload":{"encounter":encounter}}));
    let owned = law_for_viewer(&state,&json!({"actor_id":"ada"}));
    assert_eq!(owned["encounter"]["fine_cp"],6000);
    assert!(owned["encounter"].get("actor_id").is_none());
    let other = law_for_viewer(&state,&json!({"actor_id":"ren"}));
    assert_eq!(other["encounter"],Value::Null);
    assert!(other.get("crimes").is_none());
    assert!(other.get("regions").is_none());
    crime(&mut state, "ren", "b", 2);
    crime(&mut state, "", "legacy", 2);
    assert_eq!(pending_crime_ids_for_actor(&state,"north",""),vec![json!("legacy")]);
    apply(&mut state, &json!({"event_type":"WantedCleared","payload":{
        "region_id":"north","actor_id":"ren","reason":"fine","crime_ids":["a","b","legacy"]
    }}));
    assert_eq!(pending_crime_ids_for_actor(&state,"north","ren").len(),0);
    assert_eq!(pending_crime_ids_for_actor(&state,"north","ada"),vec![json!("a")]);
    assert_eq!(pending_crime_ids_for_actor(&state,"north",""),vec![json!("legacy")]);
    assert_eq!(guard_encounter_for(&state)["actor_id"],"ada");
    state["worldMap"]["currentLocationId"] = json!("village");
    assert!(personal_case(&state, "ada").is_none());
    assert_eq!(wanted_level_for_actor(&state,"ada"),0);
}

#[test]
fn searches_and_rejected_bribes_survive_a_reload_and_fine_only_closes_owned_cases() {
    let mut state = town();
    crime(&mut state,"ada","first",2);
    crime(&mut state,"ren","other",2);
    let mut search = decision(&state,"ada","search");
    search["payload"]["evidence_count"] = json!(2);
    search["payload"]["evidence_names"] = json!(["Кольцо", {"секрет":true}, "Ключ", "Лишнее"]);
    apply(&mut state,&search);
    search["payload"]["evidence_count"] = json!(100);
    apply(&mut state,&search);
    let mut bribe = decision(&state,"ada","bribe");
    bribe["payload"]["success"] = json!(false);
    apply(&mut state,&bribe);
    let mut state: Value = serde_json::from_slice(&serde_json::to_vec(&state).unwrap()).unwrap();
    let case = personal_case(&state,"ada").unwrap();
    assert_eq!(case["bribe_attempted"],true);
    assert_eq!(case["evidence_count"],2);
    assert_eq!(case["evidence_names"], json!(["Кольцо","Ключ"]));
    assert!(!wanted_feed(&state).iter().any(|entry| entry.to_string().contains("Кольцо")));
    assert_eq!(personal_case(&state,"ren").unwrap()["evidence_names"], json!([]));
    assert_eq!(personal_case(&state,"ren").unwrap()["searched"],false);
    let fine = decision(&state,"ada","fine");
    let mut forged = fine.clone();
    forged["payload"]["crime_ids"] = json!(["other"]);
    apply(&mut state,&forged);
    assert_eq!(personal_case(&state,"ada"),Some(case.clone()));
    apply(&mut state,&fine);
    apply(&mut state,&fine);
    assert!(inquiry_resolved(&state,case["case_key"].as_str().unwrap()));
    assert!(personal_case(&state,"ada").is_none());
    assert!(personal_case(&state,"ren").is_some());
    let mut bribe = decision(&state,"ren","bribe");
    bribe["payload"]["success"] = json!(true);
    apply(&mut state,&bribe);
    assert!(personal_case(&state,"ren").is_none());
    assert_eq!(state["law"]["crimes"][1]["cleared_reason"],"bribe");
}

fn arrested() -> Value {
    let mut state = town();
    crime(&mut state,"ada","first",2);
    crime(&mut state,"ren","other",4);
    let mut surrender = decision(&state,"ada","surrender");
    surrender["payload"]["until_minutes"] = json!(1440);
    apply(&mut state,&surrender);
    state
}

#[test]
fn custody_ends_by_clock_or_personal_service_without_clearing_later_or_foreign_crimes() {
    for auto in [true,false] {
        let mut state = arrested();
        assert!(custody_for(&state,"ren").is_none());
        crime(&mut state,"ada","later",2);
        state["worldMap"]["currentLocationId"] = json!("village");
        state["mechanics"]["world_time"]["elapsed_minutes"] = json!(1439);
        let tick = json!({"event_type":"TimeAdvanced"});
        apply(&mut state,&tick);
        assert_eq!(custody_for(&state,"ada").unwrap()["remaining_minutes"],1);
        if auto {
            state["mechanics"]["world_time"]["elapsed_minutes"] = json!(1500);
            apply(&mut state,&tick);
            assert_eq!(state["law"]["crimes"][0]["cleared_at_minutes"],1440);
        } else {
            let mut serve = decision(&state,"ada","serve");
            serve["payload"]["served_minutes"] = json!(1);
            apply(&mut state,&serve);
            assert_eq!(state["mechanics"]["world_time"]["elapsed_minutes"],1439);
        }
        assert!(custody_for(&state,"ada").is_none());
        assert_eq!(pending_crime_ids_for_actor(&state,"north","ada"),vec![json!("later")]);
        assert_eq!(pending_crime_ids_for_actor(&state,"north","ren"),vec![json!("other")]);
    }
}

#[test]
fn escaping_does_not_pay_the_fine_and_a_failed_attempt_is_not_repeatable() {
    let mut state = arrested();
    let mut event = decision(&state,"ada","escape");
    event["payload"]["success"] = json!(true);
    let mut escaped = state.clone();
    apply(&mut escaped,&event);
    assert!(custody_for(&escaped,"ada").is_none());
    assert_eq!(wanted_level_for_actor(&escaped,"ada"),1);
    event["payload"]["success"] = json!(false);
    apply(&mut state,&event);
    event["payload"]["success"] = json!(true);
    apply(&mut state,&event);
    assert_eq!(custody_for(&state,"ada").unwrap()["escape_attempted"],true);
}

#[test]
fn another_players_full_history_cannot_erase_a_sentence_or_legacy_record() {
    let mut state = arrested();
    crime(&mut state, "", "legacy", 2);
    let law = &mut state["law"];
    for n in 0..125 {
        law["crimes"].as_array_mut().unwrap().push(json!({
            "id":format!("recent-{n}"),"actor_id":"ren","region_id":"north","kind":"theft"
        }));
    }
    state["law"] = normalize_law_state(state.get("law"));
    assert_eq!(custody_for(&state,"ada").unwrap()["crime_ids"], json!(["first"]));
    assert_eq!(pending_crime_ids_for_actor(&state,"north",""),vec![json!("legacy")]);
    let other = pending_crime_ids_for_actor(&state,"north","ren");
    assert_eq!(other.len(),120);
    assert_eq!(other.first(),Some(&json!("recent-5")));
    let original = state["law"].clone();
    crime(&mut state, "missing", "unknown", 7);
    assert_eq!(state["law"],original);
    let bad: Vec<_> = (0..100).map(|n| json!({
        "id":format!("crime-{n}"),"actor_id":format!("fake-{n}"),"kind":"theft","region_id":"north"
    })).collect();
    let bounded = normalize_law_state(Some(&json!({"crimes":bad})));
    assert_eq!(bounded["crimes"].as_array().unwrap().len(),16);
    assert_eq!(normalize_law_state(Some(&bounded)), bounded);
}
