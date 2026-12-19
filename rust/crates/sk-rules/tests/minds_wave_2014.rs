//! В беседе доступны только мысли авторского жителя и только заклинателю.
use serde_json::{json, Value};
use sk_dice::{DiceService, FixedRng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::geometry::stormberg::residents;
use sk_rules::replay::replay_events;
use sk_rules::resolve::{api::resolve_commands, spell::minds::dialogue};
const GUARD: &str = "astohan-stormberg-citadel-resident-0";
fn state() -> Value {
    let spells = json!(["disguise-self", "magic-mouth", "detect-thoughts"]);
    json!({
 "sessionCode":"MINDS","ruleset_id":"dnd_5e_2014",
 "campaignConcept":{"campaign_mode":"adventure","arc":{"version":"skazanie:scenario-arc-v1","scenario_id":"astohan-dragon-hunt","scenario_version":1}},
 "partyMemberIds":["hero"],"activePlayerId":"hero",
 "players":[{"id":"hero","character":"Ада","characterClass":"wizard","level":7,"hp":35,"maxHp":35,"armor":12,"speed":30,"proficiency":3,
 "abilities":{"str":10,"dex":10,"con":12,"int":18,"wis":10,"cha":10},"x":1,"y":1,
 "knownSpellIds":spells,"preparedSpellIds":spells,
 "inventory":[{"id":"pouch","catalog_id":"srd_5_2_1:component-pouch","quantity":1,"component_pouch":true},{"id":"jade","catalog_id":"srd_5_2_1:material-magic-mouth-10gp","quantity":1}]}],
 "scene":{"turn":1,"location_id":"astohan-stormberg"},
 "mechanics":{"resources":{"hero":{"spell_slots_1":{"current":2,"max":2},"spell_slots_2":{"current":2,"max":2}}},
 "positions":{"hero":{"x":1,"y":1,"world":{"location_id":"astohan-stormberg","x":1000,"z":124}}},"combat":{"active":false}}})
}
fn run(s: &Value, c: Value, die: i64) -> Result<Value, sk_rules::pause::Halt> {
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(die), "minds"));
    let context =
        Context::from_json(&json!({"allowedActorIds":["hero"],"serverAuthoritativeCombat":true}));
    let p = resolve_commands(
        &[c],
        s,
        &mut dice,
        &context,
        false,
        &mut sequence_uuids("minds"),
    )?;
    assert_eq!(p.state, replay_events(s, &p.events).unwrap());
    Ok(p.state)
}
fn cast(id: &str, option: &str) -> Value {
    json!({"command_type":"CastSpell","actor_id":"hero","spell_id":id,"target_ids":[GUARD],"spell_option":option})
}
fn action(id: &str) -> Value {
    json!({"command_type":"InteractWithSpell","actor_id":"hero","resident_id":GUARD,"choice_id":id})
}
fn read(s: &Value) -> Value {
    dialogue(s, "hero", residents::nearby(s, "hero", GUARD).unwrap())
}
#[test]
fn minds_are_private_and_reject_wrong_targets() {
    let s = state();
    assert!(read(&s).is_null());
    let mut wrong = cast("detect-thoughts", "surface");
    wrong["target_ids"] = json!(["hero"]);
    assert!(run(&s, wrong, 1).is_err());
    assert!(run(&s, action("probe"), 1).is_err());
    let active = run(&s, cast("detect-thoughts", "surface"), 1).unwrap();
    let surface = read(&active);
    assert!(surface["thought"].is_string());
    assert!(dialogue(
        &active,
        "other",
        residents::nearby(&active, "hero", GUARD).unwrap()
    )
    .is_null());
    let deep = run(&active, action("probe"), 1).unwrap();
    assert_ne!(surface["thought"], read(&deep)["thought"]);
    assert_eq!(
        deep["mechanics"]["resources"]["hero"]["spell_slots_2"]["current"],
        1
    );
    assert!(run(&deep, action("probe"), 1).is_err());
    let closed = run(&active, action("probe"), 20).unwrap();
    assert!(read(&closed)["thought"].is_null());
    assert!(run(&closed, action("probe"), 1).is_err());
    let ended = run(&active, action("end"), 1).unwrap();
    assert!(read(&ended)["thought"].is_null());
}
#[test]
fn appearance_is_not_authority() {
    let active = run(&state(), cast("disguise-self", "guard"), 1).unwrap();
    assert!(read(&active)["appearance"].is_string());
    let spotted = run(&active, action("inspect"), 20).unwrap();
    assert!(read(&spotted)["appearance"].is_null());
    assert!(!sk_rules::resolve::errands::admitted(&spotted, "hero"));
    assert_eq!(spotted["players"][0]["id"], "hero");
    let dismissed = run(&active, action("dismiss"), 1).unwrap();
    assert!(read(&dismissed)["mask"].is_null());
}
#[test]
fn plaque_charges_material_and_requires_the_right_word() {
    let s = state();
    assert!(run(
        &s,
        cast("magic-mouth", &format!("once|bell|{}", "а ".repeat(26))),
        1
    )
    .is_err());
    let active = run(&s, cast("magic-mouth", "once|bell|Пора менять караул."), 1).unwrap();
    assert!(!active["players"][0]["inventory"]
        .as_array()
        .unwrap()
        .iter()
        .any(|i| i["id"] == "jade" && i["quantity"] == 1));
    assert!(run(&active, action("watch"), 1).is_err());
    let spoken = run(&active, action("bell"), 1).unwrap();
    assert_eq!(read(&spoken)["spoken"], "Пора менять караул.");
    assert!(run(&spoken, action("bell"), 1).is_err());
}

#[test]
fn check_range_time_and_repeated_message() {
    let s = state();
    let mut far = s.clone();
    far["mechanics"]["positions"]["hero"]["world"]["z"] = json!(145);
    assert!(run(&far, cast("detect-thoughts", "surface"), 1).is_err());
    let mut active = run(&s, cast("detect-thoughts", "surface"), 1).unwrap();
    active["mechanics"]["world_time"] = json!({"elapsed_minutes":2,"elapsed_seconds":120});
    assert!(read(&active)["thought"].is_null());
    assert!(run(&active, action("probe"), 1).is_err());
    let mut missing = s.clone();
    missing["players"][0]["inventory"]
        .as_array_mut()
        .unwrap()
        .pop();
    assert!(run(&missing, cast("magic-mouth", "once|watch|Караул"), 1).is_err());
    let plaque = run(&s, cast("magic-mouth", "repeat|watch|Караул"), 1).unwrap();
    let once = run(&plaque, action("watch"), 1).unwrap();
    let twice = run(&once, action("watch"), 1).unwrap();
    assert_eq!(read(&twice)["spoken"], "Караул");
    assert_eq!(read(&twice)["plaque"], true);
}

#[test]
fn a_moving_resident_cannot_carry_a_fixed_plaque() {
    let mut s = state();
    let id = "astohan-stormberg-palace-0-resident-5";
    s["mechanics"]["positions"]["hero"]["world"] =
        json!({"location_id":"astohan-stormberg","x":1110.15,"z":209.12});
    residents::nearby(&s, "hero", id).unwrap();
    let mut c = cast("magic-mouth", "once|bell|Караул");
    c["target_ids"] = json!([id]);
    assert!(
        matches!(run(&s,c,1),Err(sk_rules::pause::Halt::Rule(error)) if error.code=="MOUTH_REQUIRES_FIXED_POST")
    );
}

#[test]
fn shift_attention_requires_nearby_target_and_keeps_slot() {
    let second = "astohan-stormberg-citadel-resident-1";
    let mut active = run(&state(), cast("detect-thoughts", "surface"), 1).unwrap();
    let mut focus = action("focus");
    focus["resident_id"] = json!(second);
    assert!(run(&active, focus.clone(), 1).is_err());
    active["mechanics"]["positions"]["hero"]["world"]["x"] = json!(1008);
    let next = residents::nearby(&active, "hero", second).unwrap();
    assert_eq!(dialogue(&active, "hero", next)["focused"], false);
    let changed = run(&active, focus, 1).unwrap();
    assert_eq!(dialogue(&changed, "hero", next)["focused"], true);
    assert_eq!(
        active["mechanics"]["resources"],
        changed["mechanics"]["resources"]
    );
    assert!(run(&changed, action("probe"), 1).is_err());
}
