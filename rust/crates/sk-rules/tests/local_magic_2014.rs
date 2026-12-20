//! Эффекты заклинаний PHB и XGE 2014. Проверяем команду и повторное чтение журнала.
use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::{
    context::{sequence_uuids, Context},
    dice_record::ServiceDice,
    outcome::Outcome,
    replay::replay_events,
    resolve::api,
};

struct Rolls(i64);
impl Rng for Rolls {
    fn randint(&mut self, min: i64, max: i64) -> Result<i64, DiceError> {
        Ok(if max == 20 { self.0 } else { min })
    }
}

fn scene(class: &str, spells: &[&str]) -> Value {
    let cells: Vec<_> = (0..60)
        .map(|i| json!({"x":i%20,"y":i/20,"type":"floor","revealed":true}))
        .collect();
    let mut state = json!({
    "sessionCode":"SUPPORT","ruleset_id":"dnd_5e_2014","ruleset_version":"2014.1.0",
    "enabled_house_rules":["skazanie:2014-preview-legacy-catalogs-v1"],
    "partyMemberIds":["hero","ally"],"activePlayerId":"hero","players":[
    {"id":"hero","character":"Ива","characterClass":class,"level":12,"hp":100,"maxHp":150,"proficiency":4,
    "abilities":{"str":10,"dex":12,"con":12,"int":16,"wis":16,"cha":16},
    "classSkillProficiencies":["arcana","history"],"knownSpellIds":spells,"preparedSpellIds":spells,"inventory":[{"id":"pouch","catalog_id":"srd_5_2_1:component-pouch","quantity":1,"component_pouch":true}],"x":1,"y":1},
    {"id":"ally","character":"Лев","characterClass":"fighter","level":5,"hp":5,"maxHp":150,"x":2,"y":1,"inventory":[]}],
    "scene":{"turn":1,"cells":cells},"enemies":[{"id":"foe","alive":true,"hp":8,"maxHp":150,"x":3,"y":1}],
    "engine_mode":"enforce"
    });
    for level in 1..=6 {
        state["mechanics"]["resources"]["hero"][format!("spell_slots_{level}")] =
            json!({"current":2,"max":2});
    }
    state
}

fn cast(id: &str, target: &str, slot: i64) -> Value {
    let mut c = json!({"command_type":"CastSpell","command_id":format!("cast-{id}-{slot}"),"spell_id":id,"target_id":target});
    if slot > 0 {
        c["slot_level"] = json!(slot);
        c["casting_resource"] = json!(format!("spell_slots_{slot}"));
    }
    c
}

fn run(state: &Value, mut command: Value, save: i64) -> Result<(Value, Vec<Value>), String> {
    command["actor_id"] = json!("hero");
    command["server_authoritative"] = json!(true);
    let ctx = Context::from_json(
        &json!({"allowedActorIds":["hero"],"serverAuthoritativeCombat":true,"spellConsentActors":["ally"]}),
    );
    let mut dice = ServiceDice::new(DiceService::deterministic(Rolls(save), "local"));
    let out = api::resolve_command(
        &command,
        state,
        &mut dice,
        &ctx,
        &mut sequence_uuids("local"),
    )
    .map_err(|e| e.code().unwrap_or_default().to_owned())?;
    let Outcome::Committed(r) = out else {
        return Err("ожидание реакции".into());
    };
    let after = replay_events(state, &r.events).unwrap();
    let events: Vec<Value> =
        serde_json::from_slice(&serde_json::to_vec(&r.events).unwrap()).unwrap();
    assert_eq!(after, replay_events(state, &events).unwrap());
    Ok((after, events))
}
fn step(state: &Value, command: Value) -> Value {
    run(state, command.clone(), 1)
        .unwrap_or_else(|e| panic!("{command} {e}"))
        .0
}
fn advance(state: &Value, minutes: i64) -> Value {
    step(
        state,
        json!({"command_type":"AdvanceTime","command_id":"clock","amount":minutes,"unit":"minute"}),
    )
}
fn combat(state: &mut Value) {
    state["mechanics"]["combat"] = json!({"active":true,"round":1,"active_index":0,"initiative":[{"actor_id":"hero","total":20},{"actor_id":"foe","total":10},{"actor_id":"ally","total":9}],"action_economy":{"hero":{"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0}}});
}
#[test]
fn cone_freezes_only_the_dead() {
    let mut s = scene("wizard", &["cone-of-cold"]);
    combat(&mut s);
    let c = json!({"command_type":"CastSpell","command_id":"cone","spell_id":"cone-of-cold","slot_level":5,"to":{"x":2,"y":1}});
    let after = step(&s, c.clone());
    assert_eq!(after["players"][1]["hp"], 0);
    assert!(!sk_core::game::has_condition(
        &after,
        "ally",
        "frozen-statue"
    ));
    assert!(sk_core::game::has_condition(&after, "foe", "frozen-statue"));
    let (saved, _) = run(&s, c.clone(), 20).unwrap();
    assert_eq!(saved["enemies"][0]["hp"], 4);
    assert!(!sk_core::game::has_condition(
        &saved,
        "foe",
        "frozen-statue"
    ));
    s["players"][1]["maxHp"] = json!(3);
    s["players"][1]["hp"] = json!(3);
    let dead = step(&s, c);
    assert!(sk_core::game::has_condition(&dead, "ally", "frozen-statue"));
}

#[test]
fn death_ward_negates_only_the_first_lethal_drain() {
    let mut state = scene("cleric", &["death-ward"]);
    state["enemies"][0]["x"] = json!(1);
    state["enemies"][0]["y"] = json!(2);
    for (id, group, index) in [("ally", "players", 1), ("foe", "enemies", 0)] {
        let ward = step(&state, cast("death-ward", id, 4));
        let drain = |n| json!({"command_type":"ReduceHitPointMaximum","command_id":format!("drain-{n}"),"target_id":id,"amount":n});
        let partial = step(&ward, drain(1));
        assert!(sk_core::game::has_condition(&partial, id, "death-ward"));
        let spent = step(&partial, drain(149));
        assert_eq!(spent[group][index]["maxHp"], 149);
        assert!(!sk_core::game::has_condition(&spent, id, "death-ward"));
        assert_eq!(step(&spent, drain(150))[group][index]["hp"], 0);
        assert!(sk_core::game::has_condition(
            &advance(&ward, 479),
            id,
            "death-ward"
        ));
        assert!(!sk_core::game::has_condition(
            &advance(&ward, 480),
            id,
            "death-ward"
        ));
    }
}

#[test]
fn stoneskin_spends_dust_and_resists_nonmagical_physical_damage_for_an_hour() {
    let mut state = scene("wizard", &["stoneskin"]);
    let c = cast("stoneskin", "hero", 4);
    assert!(run(&state, c.clone(), 1).is_err());
    state["players"][0]["inventory"][0] = json!({"id":"dust","catalog_id":"srd_5_2_1:material-diamond-dust-100gp","quantity":1,"material_component":{"kind":"diamond-dust","value_cp":10000,"spell_ids":["stoneskin"]}});
    let after = step(&state, c.clone());
    assert!(run(&after, c, 1).is_err());
    let damage = |s: &Value, kind: &str, magic: bool, source: &str| {
        sk_rules::damage::damage_payload(
            s,
            "hero",
            Some(&json!(9)),
            Some(&json!(kind)),
            None,
            Some(&json!({"kind":source,"magical":magic})),
        )
        .unwrap()["applied_amount"]
            .clone()
    };
    let almost = advance(&after, 59);
    for (kind, source) in [
        ("slashing", "weapon"),
        ("bludgeoning", "fall"),
        ("piercing", "scene-object-trap"),
    ] {
        assert_eq!(damage(&almost, kind, false, source), 4);
        assert_eq!(damage(&almost, kind, true, source), 9);
    }
    assert_eq!(damage(&almost, "fire", false, "scene-object-trap"), 9);
    let expired = advance(&after, 60);
    assert_eq!(damage(&expired, "bludgeoning", false, "fall"), 9);
    assert!(expired["mechanics"]["concentration"]["hero"].is_null());
}

#[test]
fn enervation_uses_actual_damage_on_success_and_repeats_only_after_failure() {
    for slot in 5..=6 {
        let mut s = scene("sorcerer", &["enervation"]);
        combat(&mut s);
        s["enemies"][0]["hp"] = json!(120);
        s["mechanics"]["temporary_hp"]["foe"] = json!(2);
        let c = cast("enervation", "foe", slot);
        let (saved, _) = run(&s, c.clone(), 20).unwrap();
        assert_eq!(saved["enemies"][0]["hp"], 120 - (slot - 5));
        assert_eq!(saved["players"][0]["hp"], 101);
        assert!(saved["mechanics"]["concentration"]["hero"].is_null());
        let after = step(&s, c);
        assert_eq!(after["players"][0]["hp"], 102);
        assert_eq!(after["enemies"][0]["hp"], 118 - (slot - 5));
        let repeat = json!({"command_type":"UseCombatAction","command_id":"repeat","action_id":"enervation-repeat","target_id":"foe","target_ids":["foe"]});
        assert!(run(&after, repeat.clone(), 1).is_err());
        let next=replay_events(&after,&[json!({"event_type":"TurnStarted","actor_id":"hero","target_ids":["hero"],"payload":{"active_index":0,"round":2}})]).unwrap();
        let repeated = step(&next, repeat);
        assert_eq!(repeated["players"][0]["hp"], 104);
        assert_eq!(repeated["enemies"][0]["hp"], 114 - 2 * (slot - 5));
        assert_eq!(
            repeated["mechanics"]["resources"]["hero"][format!("spell_slots_{slot}")]["current"],
            1
        );
    }
}

#[test]
fn aid_uses_the_strongest_live_bonus_and_each_cast_keeps_its_deadline() {
    let s = scene("cleric", &["aid"]);
    let strong = step(&s, cast("aid", "ally", 4));
    let hour = advance(&strong, 60);
    let weak = step(&hour, cast("aid", "ally", 2));
    let vitals = |state: &Value| {
        (
            state["players"][1]["hp"].clone(),
            state["players"][1]["maxHp"].clone(),
        )
    };
    assert_eq!(vitals(&weak), (json!(20), json!(165)));
    let last = advance(&weak, 420);
    assert_eq!(vitals(&last), (json!(10), json!(155)));
    assert_eq!(vitals(&advance(&last, 60)), (json!(5), json!(150)));
    let new = step(&step(&s, cast("aid", "ally", 2)), cast("aid", "ally", 4));
    assert_eq!(vitals(&new), (json!(20), json!(165)));
    assert_eq!(vitals(&advance(&new, 480)), (json!(5), json!(150)));
    let mut legacy = s.clone();
    legacy["mechanics"]["conditions"]["ally"] =
        json!([{"id":"aid-hit-point-maximum:5","duration":"until-long-rest"}]);
    assert_eq!(
        run(&legacy, cast("aid", "ally", 2), 1).unwrap_err(),
        "AID_ALREADY_ACTIVE"
    );
}

#[test]
fn harm_respects_the_floor_and_is_cured_by_time_or_disease_removal() {
    let mut s = scene("cleric", &["harm", "lesser-restoration"]);
    combat(&mut s);
    s["players"][1]["hp"] = json!(50);
    let c = cast("harm", "ally", 6);
    let (saved, _) = run(&s, c.clone(), 20).unwrap();
    assert_eq!(saved["players"][1]["hp"], 43);
    assert_eq!(saved["players"][1]["maxHp"], 150);
    let mut after = step(&s, c.clone());
    assert_eq!(after["players"][1]["hp"], 36);
    assert_eq!(after["players"][1]["maxHp"], 136);
    assert!(sk_core::game::has_condition(&after, "ally", "diseased"));
    after["mechanics"]["combat"] = json!({"active":false});
    assert_eq!(advance(&after, 59)["players"][1]["maxHp"], 136);
    let expired = advance(&after, 60);
    assert_eq!(expired["players"][1]["maxHp"], 150);
    assert_eq!(expired["players"][1]["hp"], 36);
    let mut cure = cast("lesser-restoration", "ally", 2);
    cure["spell_option"] = json!("diseased");
    let cured = step(&after, cure);
    assert_eq!(cured["players"][1]["maxHp"], 150);
    assert_eq!(advance(&cured, 60)["players"][1]["maxHp"], 150);
    s["players"][1]["hp"] = json!(4);
    s["mechanics"]["conditions"]["ally"] = json!([{"id":"death-ward"}]);
    let warded = step(&s, c);
    assert_eq!(warded["players"][1]["hp"], 1);
    assert_eq!(warded["players"][1]["maxHp"], 147);
    assert!(sk_core::game::has_condition(&warded, "ally", "death-ward"));
}

#[test]
fn mind_whip_checks_every_pair_and_limits_only_the_next_turn() {
    let id = "tasha-s-mind-whip";
    let mut s = scene("wizard", &[id, "fire-bolt", "misty-step", "shield"]);
    combat(&mut s);
    let mut cast_whip = cast(id, "hero", 3);
    cast_whip["target_ids"] = json!(["hero", "foe"]);
    s["enemies"][0]["x"] = json!(8);
    assert_eq!(
        run(&s, cast_whip.clone(), 1).unwrap_err(),
        "SPELL_TARGETS_TOO_FAR_APART"
    );
    s["enemies"][0]["x"] = json!(7);
    let saved = run(&s, cast_whip.clone(), 20).unwrap().0;
    assert!(!sk_core::game::has_condition(&saved, "hero", "mind-whip"));
    assert_eq!(saved["players"][0]["hp"], 99);
    let can_shield = |state: &Value| {
        sk_rules::reactions::shield_reaction_option(state, Some(&state["players"][0])).is_some()
    };
    assert!(can_shield(&saved));
    let struck = step(&s, cast_whip);
    assert!(!can_shield(&struck));
    assert_eq!(struck["players"][0]["hp"], 97);
    assert!(sk_core::game::has_condition(&struck, "foe", "mind-whip"));
    assert!(sk_core::game::has_condition(&struck, "hero", "mind-whip"));
    let boundary = |state: &Value, event: &str| {
        replay_events(state,&[json!({"event_type":event,"actor_id":"hero","target_ids":["hero"],"payload":{"active_index":0,"round":2}})]).unwrap()
    };
    let next = boundary(&boundary(&struck, "TurnEnded"), "TurnStarted");
    assert!(!can_shield(&next));
    assert!(can_shield(&boundary(&next, "TurnEnded")));
    let move_to =
        |x| json!({"command_type":"MoveActor","command_id":format!("walk-{x}"),"to":{"x":x,"y":0}});
    let attack = cast("fire-bolt", "foe", 0);
    let teleport = json!({"command_type":"CastSpell","command_id":"misty","spell_id":"misty-step","slot_level":2,"to":{"x":4,"y":1}});
    let moved = step(&next, move_to(1));
    step(&moved, move_to(2));
    assert!(run(&moved, attack.clone(), 1).is_err());
    assert!(run(&moved, teleport.clone(), 1).is_err());
    let action = step(&next, attack.clone());
    assert_eq!(
        run(&action, move_to(1), 1).unwrap_err(),
        "MIND_WHIP_MOVEMENT_FORBIDDEN"
    );
    assert!(run(&action, teleport.clone(), 1).is_err());
    let bonus = step(&next, teleport);
    assert_eq!(
        run(&bonus, move_to(1), 1).unwrap_err(),
        "MIND_WHIP_MOVEMENT_FORBIDDEN"
    );
    assert!(run(&bonus, attack, 1).is_err());
    assert!(!sk_core::game::has_condition(
        &boundary(&action, "TurnEnded"),
        "hero",
        "mind-whip"
    ));
}
