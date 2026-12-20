//! Мирная сцена и голоса владельцев до первого броска атаки или заклинания.
use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::{
    context::{sequence_uuids, Context},
    dice_record::ServiceDice,
    normalize::normalize_campaign_state,
    replay::replay_events,
    resolve::api,
};
use sk_scenario::protected_npcs::HOSTILITY_DECISION_COMMAND;

const ID: &str = "astohan-stormberg-palace-0-resident-4";
const CITY: &str = "astohan-stormberg";
struct Dice(bool);
impl Rng for Dice {
    fn randint(&mut self, _: i64, _: i64) -> Result<i64, DiceError> {
        assert!(self.0, "Бросок до согласия");
        Ok(1)
    }
}
fn scene() -> Value {
    let hero = |id: &str| {
        json!({"id":id,"character":id,"characterClass":"wizard","level":5,"hp":42,"maxHp":42,"speed":30,"armor":14,"proficiency":3,
        "abilities":{"str":10,"dex":10,"con":12,"int":16,"wis":10,"cha":10},
        "inventory":[{"id":"bag","catalog_id":"srd_5_2_1:component-pouch","quantity":1}],
        "knownSpellIds":["fireball"],"preparedSpellIds":["fireball"]})
    };
    let pos = |x: f64| json!({"x":1,"y":2,"world":{"x":x,"z":214.,"location_id":CITY}});
    normalize_campaign_state(&json!({"sessionCode":"VOTE","ruleset_id":"dnd_5e_2014","partyMemberIds":["a","b","c","free"],
        "worldMap":{"currentLocationId":CITY,"locations":[{"id":CITY,"regionId":"shore"}]},
        "players":[hero("a"),hero("b"),hero("c"),hero("free")],
        "scene":{"turn":1,"location_id":CITY,"location":"Штормберг","cells":[{"x":1,"y":2,"type":"floor","revealed":true}]},
        "mechanics":{"positions":{"a":pos(1099.5),"b":pos(1100.5),"c":pos(1102.5),"free":pos(1103.5)},
        "resources":{"a":{"spell_slots_3":{"current":1,"max":1}}},"combat":{"active":false}}})).unwrap()
}
fn voters() -> Value {
    json!({"eligibleHeroIds":["a","b","c"],"eligibleVoterIds":["one","two"],"voterByHeroId":{"a":"one","b":"two","c":"one"}})
}
fn run(state: &Value, command: Value, roster: Value, roll: bool) -> (Value, Vec<Value>) {
    let now = if command["command_type"] == HOSTILITY_DECISION_COMMAND {
        1_800_000_012_000_i64
    } else {
        1_800_000_000_000_i64
    };
    let ctx = Context::from_json(
        &json!({"serverAuthoritativeCombat":true,"allowedActorIds":["a"],"spellConsentActors":if roster["eligibleVoterIds"].as_array().unwrap().len()>1 {json!(["b"])}else{json!([])},
        "scenarioTreatyNow":now,"scenarioHostilityVoters":roster,"isDirector":command["command_type"]==HOSTILITY_DECISION_COMMAND}),
    );
    let mut dice = ServiceDice::new(DiceService::deterministic(Dice(roll), "vote"));
    let outcome = api::resolve_command(
        &command,
        state,
        &mut dice,
        &ctx,
        &mut sequence_uuids("vote"),
    )
    .unwrap();
    let events: Vec<Value> =
        serde_json::from_slice(&serde_json::to_vec(&outcome.resolved().events).unwrap()).unwrap();
    (replay_events(state, &events).unwrap(), events)
}
fn pocket() -> Value {
    json!({"command_type":"PickpocketNpc","command_id":"pocket","actor_id":"a","npc_id":ID,"server_authoritative":true})
}

#[test]
fn street_theft_waits_for_every_owner_and_records_only_the_thief() {
    let (open, events) = run(&scene(), pocket(), voters(), false);
    assert_eq!(open["agentInteraction"]["requiredVotes"], 2);
    assert!(events.iter().all(|e| e["event_type"] != "AbilityCheckResolved"));
    let (_, refused) = finish(&vote(&open, "b", "decline"), voters(), false);
    assert!(refused.iter().all(|e| e["event_type"] != "ConditionAdded"));
    let voted = vote(&open, "b", "accept");
    let (_, mut events) = finish(&voted, voters(), true);
    let notice = events.iter_mut().find(|e| e["event_type"] == "NpcPickpocketNoticed").unwrap();
    notice["event_id"] = json!("street-theft");
    assert_eq!(notice["payload"]["law_actor_id"], "a");
    assert!(notice["payload"]["witness_ids"].as_array().unwrap().contains(&json!(ID)));
    let done = replay_events(&voted,&events).unwrap();
    assert!(sk_society::law_and_order::personal_case(&done,"a").is_some());
    assert!(sk_society::law_and_order::personal_case(&done,"b").is_none());
}

#[test]
fn street_pocket_is_finite_and_rechecks_range_before_the_roll() {
    let roster = json!({"eligibleHeroIds":["a","c"],"eligibleVoterIds":["one"],"voterByHeroId":{"a":"one","c":"one"}});
    let initial = scene();
    let mut command = pocket();
    command["verified_roll"] = json!({"roll_id":"pocket-success","dice":[20]});
    let (after, events) = run(&initial, command, roster.clone(), false);
    assert_eq!(events.iter().filter(|e| e["event_type"] == "NpcPocketPicked").count(), 1);
    assert!(events.iter().any(|e| e["event_type"] == "ConditionAdded" && e["payload"]["duration"] == "until-removed"));
    assert!(events.iter().all(|e| e["event_type"] != "NpcPickpocketNoticed"));
    assert_eq!(after["players"][1]["inventory"],initial["players"][1]["inventory"]);
    let mut far = scene();
    far["mechanics"]["positions"]["a"]["world"]["x"] = json!(1150.);
    let mut dead = scene();
    dead["mechanics"]["resident_vitals"][ID] = json!({"hp":0,"max_hp":4});
    let mut other = pocket();
    other["npc_id"] = json!("b");
    let ctx = Context::from_json(&json!({"scenarioHostilityVoters":roster,"allowedActorIds":["a"]}));
    for (state,input,code) in [
        (after,pocket(),"PICKPOCKET_POCKET_EMPTY"),
        (far,pocket(),"PICKPOCKET_OUT_OF_REACH"),
        (dead,pocket(),"PICKPOCKET_OUT_OF_REACH"),
        (initial,other,"PICKPOCKET_PARTY_TARGET_FORBIDDEN"),
    ] {
        let mut dice = ServiceDice::new(DiceService::deterministic(Dice(false), "pocket"));
        let error = api::resolve_command(&input,&state,&mut dice,&ctx,&mut sequence_uuids("pocket")).err().unwrap();
        assert_eq!(error.code(),Some(code));
    }
}

#[test]
fn street_watch_needs_sight_and_takes_the_culprit_into_custody() {
    use sk_rules::geometry::stormberg::residents::{nearby_watch, rumors};
    const WATCH: &str = "astohan-stormberg-palace-0-resident-5";
    let mut before = scene();
    before["mechanics"]["positions"][WATCH] = json!({"x":1,"y":2,"world":{"x":1100.5,"z":214.,"location_id":CITY}});
    let roster = json!({"eligibleHeroIds":["a"],"eligibleVoterIds":["one"],"voterByHeroId":{"a":"one"}});
    for blind in [true,false] {
        let mut state = before.clone();
        if blind {
            state["mechanics"]["conditions"][WATCH] = json!([{"id":"blinded","duration":"until-removed"}]);
        }
        let (_,mut events) = run(&state,pocket(),roster.clone(),true);
        let notice = events.iter_mut().find(|e| e["event_type"] == "NpcPickpocketNoticed").unwrap();
        assert_eq!(notice["payload"]["witness_ids"].as_array().unwrap().contains(&json!(WATCH)),!blind);
        if blind { continue; }
        notice["event_id"] = json!("pocket-guard");
        let done = replay_events(&state,&events).unwrap();
        let watch = nearby_watch(&done,"a").unwrap();
        assert_eq!(watch.id,WATCH);
        assert!(rumors::reply(&done,"a",watch).unwrap().1);
        let case = sk_society::law_and_order::personal_case(&done,"a").unwrap();
        let surrender = json!({"command_type":"ResolveGuardEncounter","actor_id":"a","command_id":"surrender",
            "case_key":case["case_key"],"resolution":"surrender","server_authoritative":true});
        let (held,_) = run(&done,surrender,roster.clone(),false);
        assert!(sk_society::law_and_order::custody_for(&held,"a").is_some());
        assert!(sk_society::law_and_order::custody_for(&held,"b").is_none());
    }
}

fn strike() -> Value {
    json!({"command_type":"MakeAttack","command_id":"strike","actor_id":"a","resident_id":ID,"server_authoritative":true,"attack_modifier":777})
}
fn fire() -> Value {
    json!({"command_type":"CastSpell","command_id":"cast","actor_id":"a","spell_id":"fireball","casting_resource":"spell_slots_3","world_to":{"x":1099.5,"z":212.86},"server_authoritative":true})
}
fn vote(state: &Value, id: &str, choice: &str) -> Value {
    let result = sk_memory::party_decision::resolve_party_vote(
        state,
        &json!({"interactionId":state["agentInteraction"]["id"],"heroId":id,"optionId":choice}),
    )
    .unwrap();
    replay_events(state, result["events"].as_array().unwrap()).unwrap()
}
fn finish(state: &Value, roster: Value, roll: bool) -> (Value, Vec<Value>) {
    run(
        state,
        json!({"command_type":HOSTILITY_DECISION_COMMAND,"command_id":"finish","interaction_id":state["agentInteraction"]["id"]}),
        roster,
        roll,
    )
}
#[test]
fn one_vote_per_owner_and_replay() {
    for command in [strike(), fire()] {
        let (open, events) = run(&scene(), command.clone(), voters(), false);
        assert!(events.iter().any(|e| e["event_type"] == "PartyVoteCast"));
        let card = &open["agentInteraction"];
        assert_eq!(
            open["world_assault_request"]["resident_time_ms"],
            1_800_000_000_000_i64
        );
        if command["command_type"] == "CastSpell" {
            assert_eq!(
                open["world_assault_request"]["command"]["casting_resource"],
                "spell_slots_3"
            );
            assert_eq!(
                open["world_assault_request"]["targets"]["resource"],
                "spell_slots_3"
            );
        }
        assert_eq!(card["votes"]["a"], "accept");
        assert_eq!(card["requiredVotes"], 2);
        assert!(!card.to_string().contains(ID));
        assert!(open["world_assault_request"]["command"]
            .get("attack_modifier")
            .is_none());
        assert_eq!(
            open["mechanics"]["resources"]["a"]["spell_slots_3"]["current"],
            1
        );
        assert_eq!(
            vote(&open, "c", "accept")["agentInteraction"]["status"],
            "open"
        );
        let voted = vote(&open, "b", "accept");
        let (done, result) = finish(&voted, voters(), true);
        assert!(done["agentInteraction"].is_null() && done.get("world_assault_request").is_none());
        if command["command_type"] == "CastSpell" {
            assert!(card["description"]
                .as_str()
                .unwrap()
                .contains("своего героя"));
            assert_eq!(
                done["mechanics"]["resources"]["a"]["spell_slots_3"]["current"], 0,
                "{result:?}"
            );
            assert!(result
                .iter()
                .all(|e| e["payload"]["trigger"] != "spell-consent"));
        } else {
            assert!(
                result.iter().any(|e| e["event_type"] == "AttackResolved"),
                "{result:?}"
            );
        }
    }
}
#[test]
fn veto_changed_owners_or_changed_targets_cost_nothing() {
    let (open, _) = run(&scene(), strike(), voters(), false);
    let cancel = vote(&open, "b", "decline");
    assert_eq!(cancel["agentInteraction"]["resolvedOptionId"], "decline");
    let mut bad_owner = voters();
    bad_owner["voterByHeroId"]["a"] = json!("two");
    let approved = vote(&open, "b", "accept");
    let mut missing = approved.clone();
    missing["mechanics"]["resident_vitals"][ID] = json!({"hp":0,"max_hp":4,"dead":true});
    for (state, map) in [
        (cancel, voters()),
        (approved, bad_owner),
        (missing, voters()),
    ] {
        let (after, events) = finish(&state, map, false);
        assert!(
            after["agentInteraction"].is_null() && after.get("world_assault_request").is_none()
        );
        assert!(!events.iter().any(|e| e["event_type"] == "AttackResolved"));
    }
    let (open, _) = run(&scene(), fire(), voters(), false);
    let mut changed = vote(&open, "b", "accept");
    changed["mechanics"]["positions"]["b"]["world"]["x"] = json!(1150.);
    let (after, _) = finish(&changed, voters(), false);
    assert_eq!(
        after["mechanics"]["resources"]["a"]["spell_slots_3"]["current"],
        1
    );
}
#[test]
fn one_owner_acts_without_waiting_for_other_characters() {
    let roster = json!({"eligibleHeroIds":["a","c"],"eligibleVoterIds":["one"],"voterByHeroId":{"a":"one","c":"one"}});
    let (_, events) = run(&scene(), strike(), roster, true);
    assert!(events.iter().any(|e| e["event_type"] == "AttackResolved"));
    assert!(!events
        .iter()
        .any(|e| e["event_type"] == "PartyDecisionOpened"));
}

#[test]
fn empty_area_skips_vote_and_a_friendly_target_keeps_personal_consent() {
    let mut state = scene();
    let location = "astohan-mittlayd";
    state["scene"]["location_id"] = json!(location);
    state["worldMap"] =
        json!({"currentLocationId":location,"locations":[{"id":location,"regionId":"shore"}]});
    for (id, x) in [("a", 800), ("b", 801), ("c", 845), ("free", 850)] {
        state["mechanics"]["positions"][id]["world"] =
            json!({"x":x,"z":400,"location_id":location});
    }
    let mut command = fire();
    command["world_to"] = json!({"x":810,"z":400});
    let (_, events) = run(&state, command.clone(), voters(), true);
    assert!(!events
        .iter()
        .any(|e| e["event_type"] == "PartyDecisionOpened"));
    assert!(events.iter().any(|e| e["event_type"] == "SpellCast"));
    command["world_to"] = json!({"x":800,"z":400});
    let (_, events) = run(&state, command, voters(), false);
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "ReactionWindowOpened"
            && e["payload"]["trigger"] == "spell-consent"));
    assert!(!events
        .iter()
        .any(|e| e["event_type"] == "PartyDecisionOpened"));
}

#[test]
fn vote_keeps_the_patrol_instant_and_the_chosen_resource() {
    let initial = scene();
    let (open, _) = run(&initial, fire(), voters(), false);
    let approved = vote(&open, "b", "accept");
    let (_, resumed) = finish(&approved, voters(), true);
    let solo = json!({"eligibleHeroIds":["a","c"],"eligibleVoterIds":["one"],"voterByHeroId":{"a":"one","c":"one"}});
    let (_, direct) = run(&initial, fire(), solo, true);
    let hits = |events: &[Value]| {
        events
            .iter()
            .filter(|e| e["event_type"] == "ResidentDamaged")
            .map(|e| json!([e["payload"]["target_id"], e["payload"]["world"]]))
            .collect::<Vec<_>>()
    };
    assert!(!hits(&direct).is_empty());
    assert_eq!(hits(&resumed), hits(&direct));
    let mut stale = approved;
    stale["mechanics"]["resources"]["a"]["spell_slots_3"]["current"] = json!(0);
    stale["mechanics"]["resources"]["a"]["spell_slots_4"] = json!({"current":1,"max":1});
    let (after, events) = finish(&stale, voters(), false);
    assert!(!events.iter().any(|e| e["event_type"] == "SpellCast"));
    assert_eq!(
        after["mechanics"]["resources"]["a"]["spell_slots_4"]["current"],
        1
    );
}

fn street(floor: i64) -> (Value, Value) {
    let mut s = scene();
    let cells: Vec<_> = (0..63)
        .map(|i| json!({"x":17+i%9,"y":21+i/9,"type":"floor","revealed":true}))
        .collect();
    s["scene"]["cells"] = json!(cells);
    s["enemies"] = json!([{"id":"guard","hp":90,"maxHp":100,"x":24,"y":24,"alive":true,"armor":16,"speed":30,"abilities":{"dex":12}}]);
    s["world_assault"] = json!({"site":{"x":1099.5,"z":212.86,"floor":floor,"assault_mid":24},"positions":{},"enemies":[]});
    s["mechanics"]["positions"] = json!({"a":{"x":18,"y":24},"guard":{"x":24,"y":24}});
    s["mechanics"]["combat"] = json!({"active":true,"round":2,"active_index":0,"initiative":[{"actor_id":"a","total":20},{"actor_id":"guard","total":10}],
        "action_economy":{"a":{"action":true,"bonus_action":true,"reaction":true},"guard":{"action":true,"bonus_action":true,"reaction":true}}});
    let cmd = json!({"command_type":"CastSpell","command_id":"second","actor_id":"a","server_authoritative":true,"spell_id":"fireball",
        "to":{"x":24,"y":24},"combat_point":{"x":36.576,"z":36.576}});
    (s, cmd)
}

#[test]
fn board_control_cannot_give_consent_for_another_heroes_civilian_targets() {
    let (state, mut command) = street(0);
    command["initiatorHeroIds"] = json!(["a"]);
    command["worldAssaultApproval"] = json!({});
    command["scenarioHostilityVoters"] = voters();
    let mut roster = voters();
    roster["initiatorHeroIds"] = json!([]);
    for owners in [json!(["one","two"]), json!(["one"])] {
        roster["eligibleVoterIds"] = owners;
        let ctx = Context::from_json(&json!({"isAdmin":true,"serverAuthoritativeCombat":true,
            "allowedActorIds":["a"],"scenarioHostilityVoters":roster}));
        let mut dice = ServiceDice::new(DiceService::deterministic(Dice(false), "foreign"));
        let err = api::resolve_command(&command, &state, &mut dice, &ctx, &mut sequence_uuids("foreign")).unwrap_err();
        assert_eq!(err.code(), Some("ACTOR_FORBIDDEN"));
    }
    let (empty, cmd) = street(1);
    let (_, events) = run(&empty, cmd, roster, true);
    assert!(events.iter().any(|e| e["event_type"] == "SpellCast"));
    let mut own = voters();
    own["initiatorHeroIds"] = json!(["a","c"]);
    let (_, cmd) = street(0);
    let (open, events) = run(&state, cmd, own, false);
    assert!(!serde_json::to_string(&events).unwrap().contains("initiatorHeroIds"));
    let (_, result) = finish(&vote(&open, "b", "accept"), voters(), true);
    assert!(result.iter().any(|e| e["event_type"] == "ResidentDamaged"));
}

#[test]
fn ongoing_combat_requires_only_new_civilian_consent() {
    let (state, cmd) = street(0);
    let (open, events) = run(&state, cmd.clone(), voters(), false);
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "PartyDecisionOpened"));
    assert_eq!(
        open["mechanics"]["combat"]["action_economy"]["a"]["action"],
        true
    );
    let voted = vote(&open, "b", "accept");
    let (done, result) = finish(&voted, voters(), true);
    assert!(
        result.iter().any(|e| e["event_type"] == "ResidentDamaged"),
        "{result:?}"
    );
    assert_eq!(
        done["mechanics"]["resources"]["a"]["spell_slots_3"]["current"],
        0
    );
    let (empty, _) = street(1);
    let (_, events) = run(&empty, cmd, voters(), true);
    assert!(events.iter().any(|e| e["event_type"] == "SpellCast"));
    assert!(!events
        .iter()
        .any(|e| e["event_type"] == "PartyDecisionOpened"));
}

#[test]
fn readied_interruption_replays_the_approved_spell_once() {
    let (mut state, cmd) = street(0);
    state["mechanics"]["combat"]["readied"] =
        json!({"guard":{"trigger":"enemy-casts-spell","range_feet":60,"target_kind":"enemy"}});
    let (open, _) = run(&state, cmd, voters(), false);
    let (waiting, _) = finish(&vote(&open, "b", "accept"), voters(), false);
    let window = &waiting["mechanics"]["combat"]["reaction_window"];
    assert_eq!(window["trigger"], "readied");
    assert!(window["pending_spell_command"]["world_assault_request"].is_object());
    assert!(waiting["agentInteraction"].is_null());
    let decline = json!({"command_type":"UseCombatAction","command_id":"decline","actor_id":"guard","action_id":"decline-reaction",
        "server_authoritative":true,"reaction_window_id":window["id"]});
    let ctx = Context::from_json(
        &json!({"isAdmin":true,"serverAuthoritativeCombat":true,"scenarioHostilityVoters":voters(),"scenarioTreatyNow":1_800_000_020_000_i64}),
    );
    let mut dice = ServiceDice::new(DiceService::deterministic(Dice(true), "decline"));
    let outcome = api::resolve_command(
        &decline,
        &waiting,
        &mut dice,
        &ctx,
        &mut sequence_uuids("decline"),
    )
    .unwrap();
    let events = &outcome.resolved().events;
    assert!(!events
        .iter()
        .any(|e| e["event_type"] == "PartyDecisionOpened"));
    assert_eq!(
        events
            .iter()
            .filter(|e| e["event_type"] == "SpellCast")
            .count(),
        1
    );
    let done = replay_events(&waiting, events).unwrap();
    assert_eq!(
        done["mechanics"]["resources"]["a"]["spell_slots_3"]["current"],
        0
    );
}

#[test]
fn no_combat_roster_cannot_authorize_new_harm() {
    let (state, cmd) = street(0);
    let ctx =
        Context::from_json(&json!({"allowedActorIds":["a"],"serverAuthoritativeCombat":true}));
    let mut dice = ServiceDice::new(DiceService::deterministic(Dice(false), "no-roster"));
    let error = api::resolve_command(
        &cmd,
        &state,
        &mut dice,
        &ctx,
        &mut sequence_uuids("no-roster"),
    )
    .unwrap_err();
    assert_eq!(error.code(), Some("WORLD_ASSAULT_VOTERS_REQUIRED"));
}
