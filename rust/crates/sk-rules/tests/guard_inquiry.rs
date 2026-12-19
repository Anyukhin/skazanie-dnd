//! Дознание на месте проверяет виновника, показания и реальный путь.
//! Карточка встречи на дороге остаётся отдельной механикой.

use serde_json::{json, Value};
use sk_dice::{DiceService, FixedRng};
use sk_npc_world::npc_positioning::guard_response::inquiry;
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::pause::Halt;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api::{resolve_commands, ResolvedPlan};
use sk_society::law_and_order::{inquiry_resolved, wanted_here, INQUIRY_EVENT};
use sk_tactical::tactical_map::{self as map, CellPatch, TacticalMapOptions};

fn street() -> Value {
    let field = map::create_tactical_map(&TacticalMapOptions {
        width: 14, height: 7, location_id: "street",
        fill: Some(CellPatch { passable: Some(true), revealed: Some(true), ..Default::default() }),
        ..Default::default()
    }).unwrap();
    let hero = |id, x, y| json!({
        "id":id,"name":id,"character":id,"x":x,"y":y,"hp":20,"maxHp":20,"speed":30,"level":3,
        "characterClass":"fighter","inventory":[],"abilities":{"str":14,"dex":14,"con":14,"int":10,"wis":10,"cha":10}
    });
    let initial = json!({
        "sessionCode":"TRIAL","ruleset_id":"dnd_5e_2014",
        "partyMemberIds":["hero","ally"],"activePlayerId":"hero","players":[hero("hero",5,3),hero("ally",5,4)],
        "worldMap":{"currentLocationId":"street","locations":[{"id":"street","name":"Улица","regionId":"north","kind":"town"}]},
        "scene":{"turn":1,"location_id":"street","location":"Улица","map":map::serialize_tactical_map(&field).unwrap(),
            "cells":map::legacy_cells_from_tactical_map(&field)},
        "mechanics":{"world_time":{"elapsed_minutes":15},"combat":{"active":false}},
        "social":{"npcs":[
            {"id":"victim","name":"Павел","location_id":"street","visibility":"party","available":true},
            {"id":"guard","name":"Ада","location_id":"street","role":"дозорная","tags":["station:1,3"],"visibility":"party","available":true}
        ]},
        "npc_world":{"placements":[
            {"npc_id":"guard","location_id":"street","x":4,"y":3},
            {"npc_id":"victim","location_id":"street","x":4,"y":2}
        ]}
    });
    replay_events(&initial, &[json!({
        "event_type":"NpcPickpocketNoticed","event_id":"theft-1","actor_id":"hero","target_ids":["victim"],
        "payload":{"hero_id":"hero","npc_id":"victim","npc_name":"Павел"}
    })]).unwrap()
}

fn run(state: &Value, command: Value) -> Result<ResolvedPlan,Halt> {
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(12), "inquiry"));
    let context = Context::from_json(&json!({"isAdmin":true, "serverAuthoritativeCombat":true}));
    resolve_commands(&[command],state,&mut dice,&context,false,&mut sequence_uuids("inquiry"))
}

fn explain(key: &str, text: &str) -> Value {
    json!({"command_type":"ResolveGuardEncounter","command_id":"explain","actor_id":"hero",
        "case_key":key,"resolution":"explain","explanation":text})
}

fn step(x:i64) -> Value {
    json!({"command_type":"MoveActor","actor_id":"hero","command_id":format!("move-{x}"),"to":{"x":x,"y":3}})
}

#[test]
fn words_close_only_the_current_question_without_erasing_or_adding_crimes() {
    let initial = street();
    let key = inquiry(&initial,"hero").unwrap().key;
    assert_eq!(wanted_here(&initial)["points"], 2);
    assert!(initial["law"].get("inquiries_v1").is_none());
    for (answer,verdict) in [
        ("Признаю, я полез в чужой карман.", "warning"),
        ("Ничего не украла.", "warning"),
        ("Я ничего не взял.", "warning"),
        ("Я не брал чужого.", "warning"),
        ("Никого не трогал.", "warning"),
        ("Я не пытался украсть.", "contradicted"),
        ("Я этого не делала, это был мой спутник!", "contradicted"),
    ] {
        let plan = run(&initial,explain(&key,answer)).unwrap();
        let event = plan.events.iter().find(|e| e["event_type"] == INQUIRY_EVENT).unwrap();
        assert_eq!(event["payload"]["verdict"],verdict);
        if verdict == "warning" {
            assert!(sk_rules::summary::event_summary_plain(event).contains("за попытку кражи"));
        }
        assert!(event["payload"].get("witness_count").is_none());
        assert!(event["payload"].get("additional_witness_id").is_none());
        assert!(!event.to_string().contains(answer));
        assert_eq!(wanted_here(&plan.state),wanted_here(&initial));
        assert_eq!(plan.state["law"]["crimes"],initial["law"]["crimes"]);
        assert!(inquiry_resolved(&plan.state,&key));
        assert!(inquiry(&plan.state,"hero").is_none());
        assert_eq!(replay_events(&initial,&plan.events).unwrap(),plan.state);
        assert_eq!(run(&plan.state,explain(&key,answer)).unwrap_err().code(),Some("GUARD_INQUIRY_NOT_ACTIVE"));
    }
}

#[test]
fn rejects_stale_private_or_wrong_actor_commands() {
    let state = street();
    let key = inquiry(&state,"hero").unwrap().key;
    let mut wrong = explain(&key,"Признаю");
    wrong["actor_id"] = json!("ally");
    for request in [wrong,explain("stale","Признаю")] {
        assert_eq!(run(&state,request).unwrap_err().code(),Some("GUARD_INQUIRY_NOT_ACTIVE"));
    }
    for text in ["  ".to_owned(),"123".to_owned(),"а".repeat(501)] {
        assert_eq!(run(&state,explain(&key,&text)).unwrap_err().code(),Some("GUARD_EXPLANATION_REQUIRED"));
    }
    let mut close = step(6);
    close["guard_case_key"] = json!(key);
    assert_eq!(run(&state,close).unwrap_err().code(),Some("GUARD_WITHDRAW_TOO_CLOSE"));
    for (pointer,value) in [
        ("/npc_world/placements/0/x",json!(1)), ("/mechanics/world_time/elapsed_minutes",json!(25)),
        ("/world_deeds/deeds/0/source_event_ids",json!([])), ("/world_deeds/deeds/0/witness_ids",json!([])),
    ] {
        let mut changed = state.clone();
        *changed.pointer_mut(pointer).unwrap() = value;
        assert!(inquiry(&changed,"hero").is_none(),"{pointer}");
        assert_eq!(run(&changed,explain(&key,"Признаю")).unwrap_err().code(),Some("GUARD_INQUIRY_NOT_ACTIVE"));
        assert!(!run(&changed,step(9)).unwrap().events.iter().any(|e| e["event_type"] == INQUIRY_EVENT));
    }
}

#[test]
fn only_effective_departure_escalates_once_even_across_short_steps() {
    let initial = street();
    let key = inquiry(&initial,"hero").unwrap().key;
    let mut explicit = step(8);
    explicit["guard_case_key"] = json!(key);
    let direct = run(&initial,explicit.clone()).unwrap();
    let result = direct.events.iter().find(|e| e["event_type"] == INQUIRY_EVENT).unwrap();
    assert!(result["payload"].get("witness_count").is_none());
    assert!(result["payload"].get("additional_witness_id").is_none());
    assert_eq!(direct.state["mechanics"]["positions"]["hero"]["x"],8);
    assert_eq!(wanted_here(&direct.state)["points"],4);
    assert_eq!(replay_events(&initial,&direct.events).unwrap(),direct.state);
    assert_eq!(run(&direct.state,explicit).unwrap_err().code(),Some("GUARD_INQUIRY_NOT_ACTIVE"));
    let mut state = initial.clone();
    let mut events = Vec::new();
    for x in 6..=9 {
        let plan = run(&state,step(x)).unwrap();
        assert_eq!(plan.events.iter().filter(|e|e["event_type"]==INQUIRY_EVENT).count(),usize::from(x==8));
        assert_eq!(wanted_here(&plan.state)["points"],if x<8 {2} else {4});
        events.extend(plan.events);
        state=plan.state;
    }
    assert_eq!(replay_events(&initial,&events).unwrap(),state);
    assert_eq!(events.iter().filter(|e|e["event_type"]=="WantedLevelRaised").count(),1);
    let mut ally = step(9);
    ally["actor_id"] = json!("ally");
    assert_eq!(wanted_here(&run(&initial,ally).unwrap().state)["points"],2);
}

#[test]
fn unreachable_destination_cannot_substitute_for_flight() {
    let mut state = street();
    let key = inquiry(&state,"hero").unwrap().key;
    let mut field = map::deserialize_tactical_map(&state["scene"]["map"]).unwrap();
    for y in 0..field.height {
        map::set_cell_json(&mut field,7,y,&json!({"passable":false})).unwrap();
    }
    state["scene"]["map"] = map::serialize_tactical_map(&field).unwrap();
    state["scene"]["cells"] = Value::Array(map::legacy_cells_from_tactical_map(&field));
    let mut explicit = step(9);
    explicit["guard_case_key"] = json!(key);
    assert_eq!(run(&state,explicit).unwrap_err().code(),Some("PATH_BLOCKED"));
    assert_eq!(wanted_here(&state)["points"],2);
    assert!(!inquiry_resolved(&state,&key));
}

#[test]
fn old_walks_stay_unchanged_and_amnesty_does_not_reopen_the_question() {
    let initial = street();
    assert!(initial["world_deeds"]["deeds"][0].get("direct_witness_ids").is_none());
    assert!(initial["law"].get("inquiries_v1").is_none());
    assert_eq!(wanted_here(&initial)["points"], 2);
    let key = inquiry(&initial,"hero").unwrap().key;
    let legacy = replay_events(&initial, &[json!({
        "event_type":"ActorMoved","actor_id":"hero","target_ids":["hero"],
        "payload":{"phase":"exploration","from":{"x":5,"y":3},"to":{"x":8,"y":3},
            "path":[{"x":6,"y":3},{"x":7,"y":3},{"x":8,"y":3}],"distance":15,"reaction_movement":false}
    })]).unwrap();
    assert_eq!(legacy["law"], initial["law"]);
    assert!(!inquiry_resolved(&legacy,&key));
    let clear = run(&initial,json!({"command_type":"ClearWantedLevel","command_id":"amnesty","region_id":wanted_here(&initial)["region_id"]})).unwrap();
    assert_eq!(wanted_here(&clear.state)["points"],0);
    assert!(inquiry(&clear.state,"hero").is_none());
    assert_eq!(run(&clear.state,explain(&key,"Признаю")).unwrap_err().code(),Some("GUARD_INQUIRY_NOT_ACTIVE"));
    assert_eq!(wanted_here(&run(&clear.state,step(9)).unwrap().state)["points"],0);
}

#[test]
fn road_encounter_keeps_priority_and_its_original_outcomes() {
    let mut state = street();
    let key = inquiry(&state,"hero").unwrap().key;
    state["law"]["encounter"] = json!({
        "id":"road","region_id":wanted_here(&state)["region_id"],"node_id":"street","fine_cp":500,"level":1,"escape_dc":11
    });
    let encounter = sk_society::law_and_order::guard_encounter_for(&state);
    assert_eq!(sk_society::law_and_order::guard_options_for(Some(&encounter)).len(),4);
    assert!(inquiry(&state,"hero").is_none());
    assert_eq!(run(&state,explain(&key,"Признаю")).unwrap_err().code(),Some("GUARD_INQUIRY_NOT_ACTIVE"));
    let surrender = run(&state,json!({
        "command_type":"ResolveGuardEncounter","command_id":"surrender","actor_id":"hero","resolution":"surrender"
    })).unwrap();
    assert!(surrender.events.iter().any(|e|e["event_type"]=="GuardEncounterResolved"));
    assert!(!surrender.events.iter().any(|e|e["event_type"]==INQUIRY_EVENT));
    assert_eq!(wanted_here(&surrender.state)["points"],0);
}

fn charged() -> Value {
    // Старое событие в street() остаётся общим. Новое имеет отметку
    // установившего виновника сервера и собственный идентификатор журнала.
    let mut before = street();
    before["law"] = json!({});
    before["world_deeds"] = json!({});
    before["players"][0]["currency"] = json!({"gold":30});
    before["players"][1]["currency"] = json!({"gold":6});
    let notice = json!({
        "event_type":"NpcPickpocketNoticed","event_id":"theft-2","actor_id":"hero","target_ids":["victim"],
        "payload":{"hero_id":"hero","npc_id":"victim","npc_name":"Павел","law_actor_id":"hero","schema_version":2}
    });
    let state = replay_events(&before,&[notice]).unwrap();
    assert!(sk_society::law_and_order::personal_case(&state,"ally").is_none());
    assert_eq!(sk_society::law_and_order::wanted_level_for_actor(&state,"ally"),0);
    assert_eq!(sk_society::law_and_order::wanted_level_for_actor(&state,"hero"),1);
    state
}

fn justice(key:&str, action:&str) -> Value {
    json!({"command_type":"ResolveGuardEncounter","actor_id":"hero","command_id":format!("law-{action}"),
        "case_key":key,"resolution":action})
}

fn wallet(state:&Value, index:usize) -> i64 {
    sk_economy::merchant_economy::currency_to_copper(state["players"][index].get("currency"))
}

fn decision(plan:&ResolvedPlan) -> &Value {
    let events:Vec<_> = plan.events.iter().filter(|e| e["event_type"]==sk_society::law_and_order::JUSTICE_EVENT).collect();
    assert_eq!(events.len(),1);
    assert_eq!(events[0]["visibility"],"specific_player");
    assert_eq!(events[0]["target_ids"],json!(["hero"]));
    &events[0]["payload"]
}

#[test]
fn personal_search_uses_confirmed_items_only_and_fine_debits_only_the_owner() {
    let state = charged();
    let key = inquiry(&state,"hero").unwrap().key;
    let item = json!({"id":"silver-torch","origin":"stolen","name":"Факел","quantity":1,"weight":0});
    let receipt = json!({"event_type":"ItemGranted","event_id":"item-1","actor_id":"hero","target_ids":["hero"],
        "payload":{"item":item,"theft_receipt_version":1}});
    let mut old = receipt.clone();
    old["payload"].as_object_mut().unwrap().remove("theft_receipt_version");
    let no_receipt = replay_events(&state,&[old]).unwrap();
    assert_eq!(decision(&run(&no_receipt,justice(&key,"search")).unwrap())["evidence_count"],0);
    // Как перед новой командой: приводим только что выданную вещь к
    // полной форме карточки, затем сравниваем всё содержимое сумки.
    let known = replay_events(&replay_events(&state,&[receipt]).unwrap(), &[]).unwrap();
    let inspected = run(&known,justice(&key,"search")).unwrap();
    assert_eq!(decision(&inspected)["evidence_count"],1);
    assert_eq!(decision(&inspected)["evidence_names"],json!(["Факел"]));
    assert_eq!(inspected.state["players"][0]["inventory"],known["players"][0]["inventory"]);
    assert_eq!(run(&inspected.state,justice(&key,"search")).unwrap_err().code(),Some("GUARD_SEARCH_ALREADY_DONE"));
    let mut other = justice(&key,"fine");
    other["actor_id"] = json!("ally");
    assert!(run(&inspected.state,other).is_err());
    let paid = run(&inspected.state,justice(&key,"fine")).unwrap();
    assert_eq!(decision(&paid)["paid_cp"],500);
    assert_eq!(wallet(&paid.state,0),wallet(&known,0)-500);
    assert_eq!(wallet(&paid.state,1),wallet(&known,1));
    assert_eq!(wanted_here(&paid.state)["points"],0);
    assert!(inquiry(&paid.state,"hero").is_none());
    assert!(run(&paid.state,justice(&key,"fine")).is_err());
    assert_eq!(replay_events(&known,&[inspected.events,paid.events].concat()).unwrap(),paid.state);
}

#[test]
fn failed_bribe_costs_no_money_cannot_repeat_and_leaves_a_lawful_exit() {
    let mut state = charged();
    let key = inquiry(&state,"hero").unwrap().key;
    state["social"]["npcs"][1]["tags"] = json!(["station:1,3","incorruptible"]);
    let refused = run(&state,justice(&key,"bribe")).unwrap();
    assert_eq!(decision(&refused)["success"],false);
    assert_eq!(wallet(&refused.state,0),wallet(&state,0));
    assert_eq!(wanted_here(&refused.state)["points"],4);
    assert_eq!(run(&refused.state,justice(&key,"bribe")).unwrap_err().code(),Some("GUARD_BRIBE_ALREADY_ATTEMPTED"));
    let paid = run(&refused.state,justice(&key,"fine")).unwrap();
    assert_eq!(wallet(&paid.state,0),wallet(&state,0)-2000);
    assert_eq!(wanted_here(&paid.state)["points"],0);
    assert_eq!(replay_events(&state,&[refused.events,paid.events].concat()).unwrap(),paid.state);
}

#[test]
fn custody_is_personal_survives_replay_and_can_end_without_advancing_party_time() {
    use sk_society::law_and_order::custody_for;
    let mut state = charged();
    let key = inquiry(&state,"hero").unwrap().key;
    state["players"][0]["currency"] = json!({"copper":1});
    for action in ["fine","bribe"] {
        assert_eq!(run(&state,justice(&key,action)).unwrap_err().code(),Some("INSUFFICIENT_FUNDS"));
    }
    let held = run(&state,justice(&key,"surrender")).unwrap();
    assert_eq!(decision(&held)["custody_minutes"],1440);
    assert_eq!(held.state["mechanics"]["positions"],state["mechanics"]["positions"]);
    assert_eq!(wallet(&held.state,0),1);
    assert_eq!(custody_for(&held.state,"hero").unwrap()["remaining_minutes"],1440);
    assert!(custody_for(&held.state,"ally").is_none());
    assert_eq!(replay_events(&state,&held.events).unwrap(),held.state);
    for cmd in [step(7),justice(&key,"fine"),explain(&key,"Ответ"),
        json!({"command_type":"PickpocketNpc","actor_id":"hero","npc_id":"victim"})] {
        assert_eq!(run(&held.state,cmd).unwrap_err().code(),Some("HERO_IN_CUSTODY"));
    }
    let mut other = step(7);
    other["actor_id"] = json!("ally");
    assert!(run(&held.state,other).is_ok());
    let mut leveling = held.state.clone();
    leveling["players"][0]["characterSetupRequired"] = json!(true);
    leveling["players"][0]["characterSetupStage"] = json!("leveling");
    let released = run(&leveling,justice(&key,"serve")).unwrap();
    assert!(custody_for(&released.state,"hero").is_none());
    let mut relocated = held.state.clone();
    relocated["worldMap"]["currentLocationId"] = json!("elsewhere");
    let released = run(&relocated,justice(&key,"serve")).unwrap();
    assert_eq!(decision(&released)["served_minutes"],1440);
    assert!(custody_for(&released.state,"hero").is_none());
    assert_eq!(released.state["mechanics"]["world_time"],held.state["mechanics"]["world_time"]);
    assert_eq!(released.state["law"]["crimes"][0]["cleared_reason"],"surrender");
    assert!(run(&released.state,step(7)).is_ok());
    assert_eq!(replay_events(&relocated,&released.events).unwrap(),released.state);
}

#[test]
fn escape_uses_one_verified_athletics_roll_and_rejects_reuse_after_failure() {
    use sk_society::law_and_order::custody_for;
    let state = charged();
    let key = inquiry(&state,"hero").unwrap().key;
    let held = run(&state,justice(&key,"surrender")).unwrap();
    for (die,success) in [(1,false),(20,true)] {
        let mut escape = justice(&key,"escape");
        escape["verified_roll"] = json!({"roll_id":"bound","dice":[die],"success":!success,"total":99});
        let attempt = run(&held.state,escape.clone()).unwrap();
        assert_eq!(attempt.rolls.len(),1);
        assert_eq!(attempt.rolls[0]["visibility"],"specific_player");
        assert_eq!(attempt.rolls[0]["actor_id"],"hero");
        assert_eq!(decision(&attempt)["roll_id"],"bound");
        assert_eq!(decision(&attempt)["success"],success);
        assert_eq!(decision(&attempt)["skill"],"athletics");
        assert_eq!(replay_events(&held.state,&attempt.events).unwrap(),attempt.state);
        if success {
            assert!(custody_for(&attempt.state,"hero").is_none());
            assert_eq!(wanted_here(&attempt.state)["points"],4);
            assert!(run(&attempt.state,escape).is_err());
        } else {
            assert_eq!(custody_for(&attempt.state,"hero").unwrap()["escape_attempted"],true);
            assert_eq!(run(&attempt.state,escape).unwrap_err().code(),Some("GUARD_ESCAPE_ALREADY_ATTEMPTED"));
            assert!(run(&attempt.state,justice(&key,"serve")).is_ok());
        }
    }
}

#[test]
fn automatic_escape_roll_is_visible_only_to_the_prisoner() {
    let state = charged();
    let key = inquiry(&state,"hero").unwrap().key;
    let held = run(&state,justice(&key,"surrender")).unwrap();
    let attempt = run(&held.state,justice(&key,"escape")).unwrap();
    assert_eq!(attempt.rolls.len(),1);
    assert_eq!(attempt.rolls[0]["visibility"],"specific_player");
    assert_eq!(attempt.rolls[0]["actor_id"],"hero");
    assert_eq!(decision(&attempt)["roll_id"],attempt.rolls[0]["roll_id"]);
}

#[test]
fn a_new_notice_marks_only_the_named_actor_and_old_events_stay_collective() {
    let mut before = street();
    assert!(sk_society::law_and_order::personal_case(&before,"hero").is_none());
    before["law"] = json!({});
    before["world_deeds"] = json!({});
    let command = json!({"command_type":"PickpocketNpc","command_id":"new-attempt","actor_id":"hero",
        "npc_id":"victim","verified_roll":{"roll_id":"pocket-die","dice":[1]}});
    let plan = run(&before,command).unwrap();
    let mut events = plan.events;
    let notice = events.iter_mut().find(|e|e["event_type"]=="NpcPickpocketNoticed").unwrap();
    assert_eq!(notice["payload"]["law_actor_id"],"hero");
    // Устойчивый id присваивает журнал при коммите.
    notice["event_id"] = json!("pocket-incident");
    let committed = replay_events(&before,&events).unwrap();
    assert!(sk_society::law_and_order::personal_case(&committed,"hero").is_some());
    assert!(sk_society::law_and_order::personal_case(&committed,"ally").is_none());
    let mut denied = justice(&inquiry(&committed,"hero").unwrap().key,"surrender");
    denied["actor_id"] = json!("ally");
    assert!(run(&committed,denied).is_err());
}

#[test]
fn accepted_bribe_is_paid_once_and_charges_no_one_else() {
    let mut state = charged();
    let key = inquiry(&state,"hero").unwrap().key;
    let code = (0..100).find(|n| {
        state["sessionCode"] = json!(format!("TRIAL-{n}"));
        !sk_npc_world::npc_positioning::guard_response::incorruptible_guard(&state,"guard")
    });
    assert!(code.is_some());
    let plan = run(&state,justice(&key,"bribe")).unwrap();
    assert_eq!(decision(&plan)["paid_cp"],250);
    assert_eq!(wallet(&plan.state,0),wallet(&state,0)-250);
    assert_eq!(wallet(&plan.state,1),wallet(&state,1));
    assert!(sk_society::law_and_order::personal_case(&plan.state,"hero").is_none());
    assert!(run(&plan.state,justice(&key,"bribe")).is_err());
    assert_eq!(replay_events(&state,&plan.events).unwrap(),plan.state);
}

#[test]
fn exact_payment_leaves_zero_and_does_not_clear_a_second_heroes_debt() {
    use sk_society::law_and_order::personal_case;
    let mut state = charged();
    let key = inquiry(&state,"hero").unwrap().key;
    state["players"][0]["currency"] = json!({"gold":5});
    let mut other = state["law"]["crimes"][0].clone();
    other["id"] = json!("crime:other");
    other["actor_id"] = json!("ally");
    other["case_key"] = json!("0123456789abcdef01234567");
    state["law"]["crimes"].as_array_mut().unwrap().push(other);
    let unchanged = personal_case(&state,"ally").unwrap();
    let paid = run(&state,justice(&key,"fine")).unwrap();
    assert_eq!(wallet(&paid.state,0),0);
    assert_eq!(wallet(&replay_events(&paid.state,&[]).unwrap(),0),0);
    assert!(personal_case(&paid.state,"hero").is_none());
    assert_eq!(personal_case(&paid.state,"ally").unwrap(),unchanged);
    let mut blocked = justice(&key,"fine");
    blocked["actor_id"] = json!("ally");
    assert_eq!(run(&state,blocked).unwrap_err().code(),Some("GUARD_INQUIRY_NOT_ACTIVE"));
}

#[test]
fn finishing_an_inquiry_does_not_allow_a_remote_payment_or_another_search() {
    let state = charged();
    let key = inquiry(&state,"hero").unwrap().key;
    let explained = run(&state,explain(&key,"Признаю.")).unwrap();
    assert!(run(&explained.state,justice(&key,"search")).is_err());
    assert!(run(&explained.state,justice(&key,"bribe")).is_err());
    let away = run(&explained.state,step(10)).unwrap();
    assert_eq!(wanted_here(&away.state)["points"],2);
    assert!(run(&away.state,justice(&key,"fine")).is_err());
    assert!(run(&away.state,justice(&key,"surrender")).is_err());
    let near = run(&away.state,step(5)).unwrap();
    assert!(run(&near.state,justice(&key,"fine")).is_ok());
}

#[test]
fn road_fine_and_surrender_can_only_clear_the_stopped_heroes_debt() {
    let mut state = charged();
    let mut foreign = state["law"]["crimes"][0].clone();
    foreign["id"] = json!("crime:companion");
    foreign["actor_id"] = json!("ally");
    foreign["case_key"] = json!("00112233445566778899aabb");
    state["law"]["crimes"].as_array_mut().unwrap().push(foreign.clone());
    state["partyMemberIds"] = json!(["hero"]);
    state["law"]["encounter"] = json!({
        "id":"guard:solo","region_id":wanted_here(&state)["region_id"],"node_id":"street",
        "actor_id":"hero","fine_cp":500,"level":1,"escape_dc":11
    });
    for action in ["fine","surrender"] {
        let plan = run(&state,json!({"command_type":"ResolveGuardEncounter","actor_id":"hero","resolution":action})).unwrap();
        let cleared = plan.events.iter().find(|e|e["event_type"]=="WantedCleared").unwrap();
        assert_eq!(cleared["payload"]["crime_ids"],json!([state["law"]["crimes"][0]["id"]]));
        assert_eq!(plan.state["law"]["crimes"][1],foreign);
        assert_eq!(wallet(&plan.state,1),wallet(&state,1));
        assert_eq!(replay_events(&state,&plan.events).unwrap(),plan.state);
    }
}
