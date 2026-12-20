//! Образы PHB 2014 проходят настоящую команду, сериализацию и replay.
use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct Rolls(std::vec::IntoIter<i64>);
impl Rng for Rolls {
    fn randint(&mut self, _: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok(if maximum == 20 {
            self.0.next().expect("лишний бросок к20")
        } else {
            maximum
        })
    }
}

use sk_rules::spells::illusions as images;
fn execute(state: &Value, fields: Value, dice: &[i64]) -> Result<(Value, Vec<Value>), Halt> {
    let state = normalize_campaign_state(state)?;
    let command = sk_core::js::spread(
        &json!({"actor_id":"hero","command_id":"cast","server_authoritative":true}),
        fields,
    );
    let mut random = ServiceDice::new(DiceService::deterministic(
        Rolls(dice.to_vec().into_iter()),
        "impressions",
    ));
    let context = Context::from_json(
        &json!({"serverAuthoritativeCombat":true,"allowedActorIds":[command["actor_id"]]}),
    );
    let mut uuids = sequence_uuids("impressions");
    let Outcome::Committed(result) =
        api::resolve_command(&command, &state, &mut random, &context, &mut uuids)?
    else {
        panic!("неожиданное окно для {command}")
    };
    let after = replay_events(&state, &result.events)?;
    let decoded: Vec<Value> =
        serde_json::from_slice(&serde_json::to_vec(&result.events).unwrap()).unwrap();
    assert_eq!(after, replay_events(&state, &decoded)?);
    Ok((after, result.events))
}
fn scene() -> Value {
    let cells: Vec<_> = (0..108)
        .map(|i| json!({"x":i%27,"y":i/27,"type":"floor","revealed":true}))
        .collect();
    let mut heroes = vec![];
    for (name, x) in [("hero", 1), ("ally", 2), ("friend", 4)] {
        heroes.push(json!({"id":name,"character":name,"characterClass":"wizard","level":12,"hp":42,"maxHp":42,"armor":14,"speed":30,"x":x,"y":1,
            "abilities":{"str":10,"dex":10,"con":14,"int":18,"wis":10,"cha":10},"proficiency":4,
            "inventory":[{"id":"pouch","catalog_id":"srd_5_2_1:component-pouch","quantity":1}],
            "knownSpellIds":["minor-illusion","silent-image","major-image"],"preparedSpellIds":["silent-image","major-image"]}));
    }
    let mut state = json!({"sessionCode":"IMAGES","ruleset_id":"dnd_5e_2014","partyMemberIds":["hero","ally","friend"],"activePlayerId":"hero",
        "enabled_house_rules":["skazanie:2014-preview-legacy-catalogs-v1"],
        "players":heroes,"scene":{"location_id":"tower","turn":1,"cells":cells},"enemies":[],"mechanics":{"combat":{"active":false}}});
    for n in 1..=6 {
        state["mechanics"]["resources"]["hero"][format!("spell_slots_{n}")] =
            json!({"current":1,"max":1});
    }
    state
}
fn cast(id: &str, form: &str, x: i64) -> Value {
    json!({"command_type":"CastSpell","spell_id":id,"spell_option":form,"to":{"x":x,"y":1}})
}
fn action(state: &Value, actor: &str, verb: &str) -> Value {
    let e = images::observed(state, actor)[0];
    let card = images::actions(state, actor, e)
        .into_iter()
        .find(|c| {
            c["id"]
                .as_str()
                .unwrap()
                .starts_with(&format!("observe-{verb}-"))
        })
        .unwrap();
    json!({"command_type":"UseCombatAction","command_id":verb,"actor_id":actor,"action_id":card["id"]})
}
#[test]
fn perception_is_personal_and_touch_never_loots() {
    let (state, _) = execute(&scene(), cast("minor-illusion", "chest", 3), &[]).unwrap();
    let e = images::observed(&state, "ally")[0];
    assert!(images::recognized(e, "hero"));
    assert!(!images::recognized(e, "ally"));
    let study = action(&state, "ally", "study");
    let (failed, _) = execute(&state, study.clone(), &[1]).unwrap();
    let e = images::observed(&failed, "ally")[0];
    assert!(!images::recognized(e, "ally"));
    // Интеллект +4 и владение Расследованием +4.
    assert_eq!(e["checks"]["ally"]["total"], 9);
    let (success, _) = execute(&failed, study.clone(), &[20]).unwrap();
    let e = images::observed(&success, "ally")[0];
    assert!(images::recognized(e, "ally"));
    assert!(!images::recognized(e, "friend"));
    assert!(execute(&success, study, &[]).is_err());
    let (touched, _) = execute(&success, action(&success, "friend", "touch"), &[]).unwrap();
    assert!(images::recognized(
        images::observed(&touched, "friend")[0],
        "friend"
    ));
    assert_eq!(
        touched["players"][2]["inventory"],
        state["players"][2]["inventory"]
    );
    assert_eq!(touched["loot_containers"], state["loot_containers"]);
    let (after, _) = execute(&touched, action(&touched, "hero", "dismiss"), &[]).unwrap();
    assert!(images::observed(&after, "ally").is_empty());
}
#[test]
fn small_sounds_replace_only_their_own_image_and_expire() {
    for form in ["footsteps", "bell"] {
        let (first, _) = execute(&scene(), cast("minor-illusion", "barrel", 3), &[]).unwrap();
        let stale = action(&first, "ally", "touch");
        let (mut second, _) = execute(&first, cast("minor-illusion", form, 3), &[]).unwrap();
        assert_eq!(second[images::KEY].as_array().unwrap().len(), 1);
        assert!(execute(&second, stale, &[]).is_err());
        let entry = images::observed(&second, "ally")[0];
        assert_eq!(images::actions(&second, "ally", entry).len(), 1);
        second["mechanics"]["world_time"]["elapsed_minutes"] = json!(1);
        assert!(images::observed(&second, "ally").is_empty());
    }
}
#[test]
fn placement_limits_and_slot_guard_precede_spending() {
    for (id, limit) in [
        ("minor-illusion", 7),
        ("silent-image", 13),
        ("major-image", 25),
    ] {
        let mut state = scene();
        assert!(
            execute(&state, cast(id, "barrel", limit), &[]).is_ok(),
            "{id}"
        );
        assert_eq!(
            execute(&state, cast(id, "barrel", limit + 1), &[])
                .unwrap_err()
                .code(),
            Some("TARGET_OUT_OF_RANGE")
        );
        state["scene"]["cells"][30]["revealed"] = json!(false);
        assert!(execute(&state, cast(id, "chest", 3), &[]).is_err());
        assert!(execute(&scene(), cast(id, "treasure", 3), &[]).is_err());
    }
    let mut high = cast("major-image", "knight", 3);
    high["slot_level"] = json!(6);
    assert_eq!(
        execute(&scene(), high, &[]).unwrap_err().code(),
        Some("PERMANENT_IMAGE_UNAVAILABLE")
    );
}
#[test]
fn only_caster_can_move_and_loss_of_concentration_ends_the_image() {
    for (id, slot) in [("silent-image", 1), ("major-image", 3)] {
        let (state, events) = execute(&scene(), cast(id, "knight", 3), &[]).unwrap();
        assert_eq!(
            events
                .iter()
                .filter(|e| e["event_type"] == "ResourceSpent")
                .count(),
            1
        );
        let mut move_image = action(&state, "hero", "move");
        move_image["to"] = json!({"x":5,"y":1});
        let mut stolen = move_image.clone();
        stolen["actor_id"] = json!("ally");
        assert!(execute(&state, stolen, &[]).is_err());
        let (mut moved, _) = execute(&state, move_image, &[]).unwrap();
        assert_eq!(images::observed(&moved, "ally")[0]["to"]["x"], 5);
        assert_eq!(
            moved["mechanics"]["resources"]["hero"][format!("spell_slots_{slot}")]["current"],
            0
        );
        moved["mechanics"]["concentration"]["hero"] = Value::Null;
        assert!(images::observed(&moved, "ally").is_empty());
    }
}

#[test]
fn metric_point_and_combat_action_are_bound_to_the_viewer() {
    let mut before = scene();
    let economy = json!({"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0});
    before["mechanics"]["combat"] = json!({"active":true,"active_index":0,"round":1,
        "initiative":[{"actor_id":"hero","total":20},{"actor_id":"ally","total":15},{"actor_id":"friend","total":12}],
        "action_economy":{"hero":economy,"ally":economy,"friend":economy}});
    let mut cmd = cast("silent-image", "chest", 3);
    cmd["combat_point"] = json!({"x":12.5,"z":1.5});
    assert_eq!(
        execute(&before, cmd.clone(), &[]).unwrap_err().code(),
        Some("INVALID_COMBAT_POINT")
    );
    cmd["combat_point"] = json!({"x":4.45,"z":1.5});
    let (mut after, _) = execute(&before, cmd, &[]).unwrap();
    let entry = images::observed(&after, "ally")[0];
    assert_eq!(entry["combat_point"]["x"], 4.45);
    assert_eq!(
        after["mechanics"]["combat"]["action_economy"]["hero"]["action"],
        false
    );
    let mut change = action(&after, "hero", "move");
    change["to"] = json!({"x":4,"y":1});
    assert!(execute(&after, change, &[]).is_err());
    after["mechanics"]["combat"]["active_index"] = json!(1);
    let study = action(&after, "ally", "study");
    let (checked, _) = execute(&after, study, &[20]).unwrap();
    assert_eq!(
        checked["mechanics"]["combat"]["action_economy"]["ally"]["action"],
        false
    );
    assert!(images::recognized(
        images::observed(&checked, "ally")[0],
        "ally"
    ));
    after["scene"]["cells"][30]["revealed"] = json!(false);
    assert!(images::observed(&after, "ally").is_empty());
}
