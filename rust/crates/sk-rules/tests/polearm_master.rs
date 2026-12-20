//! Мастер древкового оружия, 2014.
use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;

use sk_rules::resolve::{api, Resolved};

struct Fixed(i64);

impl Rng for Fixed {
    fn randint(&mut self, min: i64, max: i64) -> Result<i64, DiceError> {
        Ok(self.0.clamp(min, max))
    }
}

fn battle() -> Value {
    let cells: Vec<_> = (0..20)
        .map(|i| json!({"x":i%5,"y":i/5,"type":"floor","revealed":true}))
        .collect();
    let economy = json!({"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0});
    json!({
        "sessionCode":"METRIC","ruleset_id":"dnd_5e_2014","partyMemberIds":["hero"],
        "players":[{"id":"hero","character":"Зоя","characterClass":"wizard","level":4,"hp":40,"maxHp":40,"armor":12,"speed":30,"x":1,"y":1,
            "knownSpellIds":["shocking-grasp"],"preparedSpellIds":["shocking-grasp"],"abilities":{"int":18}}],
        "enemies":[{"id":"foe","name":"Враг","x":2,"y":1,"hp":40,"maxHp":40,"alive":true,"armor":12,"attackBonus":4,"damageDice":4,"damageBonus":1,"attackRange":5}],
        "scene":{"turn":1,"title":"Арена","location":"arena","cells":cells},
        "mechanics":{"positions":{"foe":{"x":2,"y":1},"hero":{"x":1,"y":1}},
            "combat":{"active":true,"round":1,"active_index":0,"initiative":[{"actor_id":"foe","total":20},{"actor_id":"hero","total":10}],
            "action_economy":{"hero":economy,"foe":economy}}}
    })
}

fn resolve(state: &Value, command: &Value, face: i64) -> Result<Resolved, Halt> {
    let context =
        Context::from_json(&json!({ "serverAuthoritativeCombat": true, "isAdmin": true }));
    let mut dice = ServiceDice::new(DiceService::deterministic(Fixed(face), "control"));
    let mut ids = sequence_uuids("control");
    match api::resolve_command(command, state, &mut dice, &context, &mut ids)? {
        Outcome::Committed(result) => Ok(result),
        Outcome::Pending { resolved, .. } => {
            assert_eq!(command["command_type"], "MoveActor");
            Ok(resolved)
        }
    }
}

fn setup(weapon: &str) -> Value {
    let mut state = battle();
    let item = sk_items::item_catalog::materialize_catalog_item(
        &format!("srd_5_2_1:{weapon}"),
        Some(&json!({"id":"pole","equipped":true})),
    );
    let hero = &mut state["players"][0];
    hero["abilities"]["str"] = json!(16);
    hero["creationBenefits"] = json!({"feat":{"id":"polearm-master"}});
    hero["inventory"] = json!([item]);
    state
}

fn replay(state: &Value, result: &Resolved) -> Value {
    sk_rules::replay::replay_events(state, &result.events).unwrap()
}

#[test]
fn butt_uses_same_weapon_and_bonus_even_after_miss() {
    for weapon in [
        "glaive",
        "halberd",
        "spear",
        "quarterstaff",
        "pike",
        "longsword",
    ] {
        let mut state = setup(weapon);
        state["mechanics"]["combat"]["active_index"] = json!(1);
        let attack = json!({"command_type":"MakeAttack","command_id":"a","actor_id":"hero","target_id":"foe","target_ids":["foe"],"item_id":"pole","server_authoritative":true});
        let butt = json!({"command_type":"UseCombatAction","command_id":"b","actor_id":"hero","action_id":"polearm-butt-attack","target_id":"foe","target_ids":["foe"],"server_authoritative":true});
        assert!(resolve(&state, &butt, 16).is_err());
        let next = replay(&state, &resolve(&state, &attack, 1).unwrap());
        let result = resolve(&next, &butt, 16);
        if matches!(weapon, "pike" | "longsword") {
            assert!(result.is_err());
            continue;
        }
        let result = result.unwrap();
        let event = result
            .events
            .iter()
            .find(|e| e["event_type"] == "AttackResolved")
            .unwrap();
        assert_eq!(event["payload"]["damage_expression"], "1d4+3");
        assert_eq!(event["payload"]["attack_action_resource"], "bonus_action");
        assert!(
            result
                .events
                .iter()
                .any(|e| e["event_type"] == "DamageApplied"
                    && e["payload"]["damage_type"] == "bludgeoning"),
            "{:?}",
            result.events
        );
        let after = replay(&next, &result);
        assert_eq!(
            after["mechanics"]["combat"]["action_economy"]["hero"]["bonus_action"],
            false
        );
        assert!(resolve(&after, &butt, 16).is_err());
    }
}

#[test]
fn entry_is_optional() {
    for weapon in [
        "glaive",
        "halberd",
        "pike",
        "spear",
        "quarterstaff",
        "longsword",
    ] {
        let mut state = setup(weapon);
        state["mechanics"]["positions"]["foe"] = json!({"x":4,"y":1});
        state["enemies"][0]["x"] = json!(4);
        let movement = json!({"command_type":"MoveActor","command_id":"move","actor_id":"foe","to":{"x":3,"y":1},"server_authoritative":true});
        let result = resolve(&state, &movement, 12).unwrap();
        let windows: Vec<_> = result
            .events
            .iter()
            .filter(|e| e["event_type"] == "ReactionWindowOpened")
            .collect();
        if matches!(weapon, "quarterstaff" | "spear" | "longsword") {
            assert!(windows.is_empty());
            continue;
        }
        assert_eq!(windows.len(), 1, "{weapon} {:?}", result.events);
        assert_eq!(windows[0]["payload"]["trigger"], "enemy-entered-reach");
        let next = replay(&state, &result);
        for action in ["decline-reaction", "opportunity-attack"] {
            let cmd = json!({"command_type":"UseCombatAction","command_id":"react","actor_id":"hero","action_id":action,"target_id":"foe","target_ids":["foe"],"server_authoritative":true});
            let after = replay(&next, &resolve(&next, &cmd, 14).unwrap());
            assert_eq!(
                after["mechanics"]["combat"]["action_economy"]["hero"]["reaction"],
                action == "decline-reaction"
            );
            assert!(resolve(&after, &cmd, 14).is_err());
        }
    }
}

#[test]
fn metric_entry_and_pass_use_real_contact() {
    for (x, expected) in [(4.573, false), (4.572, true), (4.571, true)] {
        let mut state = setup("glaive");
        state["mechanics"]["positions"]["foe"] = json!({"x":4,"y":1});
        state["enemies"][0]["x"] = json!(4);
        let movement = json!({"command_type":"MoveActor","command_id":"move","actor_id":"foe","to":{"x":3,"y":1},"combat_point":{"x":x,"z":1.524},"server_authoritative":true});
        let result = resolve(&state, &movement, 12).unwrap();
        assert_eq!(
            result
                .events
                .iter()
                .any(|e| e["payload"]["trigger"] == "enemy-entered-reach"),
            expected,
            "{x}"
        );
    }
    let mut state = setup("halberd");
    state["players"][0]["x"] = json!(2);
    state["mechanics"]["positions"]["hero"] = json!({"x":2,"y":1});
    state["mechanics"]["positions"]["foe"] = json!({"x":4,"y":2});
    state["enemies"][0]["x"] = json!(4);
    state["enemies"][0]["y"] = json!(2);
    let movement = json!({"command_type":"MoveActor","command_id":"pass","actor_id":"foe","to":{"x":0,"y":2},"combat_point":{"x":0,"z":3.048},"server_authoritative":true});
    let next = replay(&state, &resolve(&state, &movement, 12).unwrap());
    assert_eq!(
        next["mechanics"]["combat"]["reaction_window"]["trigger"],
        "enemy-entered-reach"
    );
    let cmd = json!({"command_type":"UseCombatAction","command_id":"react","actor_id":"hero","action_id":"opportunity-attack","server_authoritative":true});
    let hit = resolve(&next, &cmd, 14).unwrap();
    let after = replay(&next, &hit);
    assert_eq!(
        after["mechanics"]["positions"]["foe"],
        next["mechanics"]["positions"]["foe"]
    );
    assert_eq!(
        hit.events
            .iter()
            .filter(|e| e["event_type"] == "AttackResolved")
            .count(),
        1
    );
}

#[test]
fn entry_requires_feat_reaction_and_provoking_movement() {
    for reason in [
        "spent",
        "2014-only",
        "no-feat",
        "disengaged",
        "inside",
        "exit",
    ] {
        let mut state = setup("spear");
        let (x, to) = match reason {
            "inside" => (2, 2),
            "exit" => (2, 3),
            _ => (3, 2),
        };
        state["mechanics"]["positions"]["foe"] = json!({"x":x,"y":1});
        state["enemies"][0]["x"] = json!(x);
        match reason {
            "spent" => {
                state["mechanics"]["combat"]["action_economy"]["hero"]["reaction"] = json!(false)
            }
            "2014-only" => state["ruleset_id"] = json!("srd_5_2_1"),
            "no-feat" => state["players"][0]["creationBenefits"] = Value::Null,
            "disengaged" => state["mechanics"]["conditions"]["foe"] = json!([{"id":"disengaged"}]),
            _ => {}
        }
        let mut cmd = json!({"command_type":"MoveActor","command_id":"move","actor_id":"foe","to":{"x":to,"y":1},"server_authoritative":true});
        if reason == "inside" {
            cmd["combat_point"] = json!({"x":2.95,"z":1.524});
        }
        let result = resolve(&state, &cmd, 12).unwrap();
        let trigger = result
            .events
            .iter()
            .find(|e| e["event_type"] == "ReactionWindowOpened")
            .map(|e| &e["payload"]["trigger"]);
        assert_eq!(
            trigger.cloned(),
            (reason == "exit").then(|| json!("enemy-left-reach")),
            "{reason}"
        );
    }
}

#[test]
fn level_feat_and_negative_modifier_survive_replay() {
    let mut state = setup("quarterstaff");
    state["players"][0]["creationBenefits"] = Value::Null;
    state["players"][0]["levelFeats"] = json!({"4":{"id":"polearm-master"}});
    state["players"][0]["abilities"]["str"] = json!(8);
    state["mechanics"]["combat"]["active_index"] = json!(1);
    let shown = |s: &Value| {
        sk_rules::derived::combat_actions(Some(s), &s["players"][0])
            .as_array()
            .unwrap()
            .iter()
            .any(|a| a["id"] == "polearm-butt-attack" && a["range"] == 5)
    };
    assert!(shown(&state));
    let attack = json!({"command_type":"MakeAttack","command_id":"a","actor_id":"hero","target_id":"foe","target_ids":["foe"],"item_id":"pole","server_authoritative":true});
    let next = replay(&state, &resolve(&state, &attack, 1).unwrap());
    let butt = json!({"command_type":"UseCombatAction","command_id":"b","actor_id":"hero","action_id":"polearm-butt-attack","target_id":"foe","target_ids":["foe"],"server_authoritative":true,"attack_ability":"dex","damage_expression":"20d20","item_id":"wrong"});
    let result = resolve(&next, &butt, 16).unwrap();
    let swing = result
        .events
        .iter()
        .find(|e| e["event_type"] == "AttackResolved")
        .unwrap();
    assert_eq!(swing["payload"]["damage_expression"], "1d4-1");
    assert_eq!(swing["payload"]["attack_ability"], "str");
    let mut revised = next;
    revised["ruleset_id"] = json!("srd_5_2_1");
    assert!(!shown(&revised));
    assert!(resolve(&revised, &butt, 16).is_err());
}
