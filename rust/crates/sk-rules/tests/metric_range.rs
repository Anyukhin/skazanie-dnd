//! Домашнее правило skazanie.combat.metric.v1, включая команды без передвижения.
use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::preview_attack::attack_forecast;
use sk_rules::resolve::{api, Resolved};
use sk_rules::targets::distance_between_actors;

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
        Outcome::Pending { .. } => panic!("Неожиданное окно реакции для {command}"),
    }
}

#[test]
fn action_and_forecast_use_same_exact_range() {
    let command = json!({"command_type":"MakeAttack","command_id":"strike","actor_id":"foe","target_id":"hero","target_ids":["hero"],"server_authoritative":true});
    for (x, y, allowed) in [
        (2.0, 2.0, false),
        (2.0, 1.0, true),
        (2.00001, 1.0, false),
        (1.6, 1.0, true),
        (1.4, 1.0, true),
    ] {
        let mut state = battle();
        state["mechanics"]["positions"]["foe"] = json!({"x":(x+0.5_f64).floor() as i64,"y":y as i64,"combat_point":{"x":x*1.524,"z":y*1.524}});
        let forecast = attack_forecast(&state, "foe", "hero", Default::default())
            .unwrap()
            .unwrap();
        assert_eq!(forecast["in_range"], allowed, "{x} {y} {forecast}");
        match resolve(&state, &command, 2) {
            Ok(_) if allowed => (),
            Err(Halt::Rule(error)) if !allowed => assert_eq!(error.code, "TARGET_OUT_OF_RANGE"),
            result => panic!("{x} {y} {result:?}"),
        }
    }
}

#[test]
fn reaction_uses_previous_point_without_rewinding_movement() {
    let mut state = battle();
    state["mechanics"]["positions"]["hero"]["combat_point"] = json!({"x":1.4,"z":1.524});
    let command = json!({"command_type":"MakeAttack","command_id":"strike","actor_id":"foe","target_id":"hero","target_ids":["hero"],
        "server_authoritative":true,"reaction_attack":true,"reaction_target_position":{"x":1,"y":1,"combat_point":{"x":1.6,"z":1.524}}});
    let result = resolve(&state, &command, 2).unwrap();
    let after = sk_rules::replay::replay_events(&state, &result.events).unwrap();
    assert_eq!(
        after["mechanics"]["positions"]["hero"]["combat_point"],
        state["mechanics"]["positions"]["hero"]["combat_point"]
    );
}

#[test]
fn touch_spell_checks_actual_distance() {
    let mut state = battle();
    state["mechanics"]["combat"]["active_index"] = json!(1);
    let command = json!({"command_type":"CastSpell","command_id":"cast","actor_id":"hero","spell_id":"shocking-grasp","target_id":"foe","target_ids":["foe"],"server_authoritative":true});
    resolve(&state, &command, 2).unwrap();
    state["mechanics"]["positions"]["foe"]["combat_point"] = json!({"x":3.049,"z":1.524});
    assert!(
        matches!(resolve(&state,&command,2),Err(Halt::Rule(e)) if e.code=="TARGET_OUT_OF_RANGE")
    );
}

#[test]
fn ally_must_really_be_within_reach_of_target() {
    use sk_rules::combat::class_features::sneak_attack_supporting_ally;
    let mut state = battle();
    state["players"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"ally","hp":30,"maxHp":30,"x":2,"y":2}));
    for (z, expected) in [(3.049, false), (3.048, true), (2.8, true)] {
        state["mechanics"]["positions"]["ally"] =
            json!({"x":2,"y":2,"combat_point":{"x":3.048,"z":z}});
        assert_eq!(
            sneak_attack_supporting_ally(&state, "hero", "foe").is_some(),
            expected
        );
    }
}

#[test]
fn large_radius_and_stale_anchor() {
    let mut state = battle();
    state["enemies"][0]["footprint"] = json!({"version":1,"size":2});
    state["mechanics"]["positions"]["foe"]["combat_point"] = json!({"x":1.524,"z":1.524});
    let feet = distance_between_actors(&state, "hero", "foe").unwrap();
    assert!((feet - (1.5_f64.hypot(0.5) - 0.5) * 5.0).abs() < 1e-9);
    state["mechanics"]["combat"]["active"] = json!(false);
    assert_eq!(distance_between_actors(&state, "hero", "foe"), Some(5.0));
}

#[test]
fn same_anchor_exit_triggers_reaction() {
    let state = battle();
    let at = |x| json!({"x":1,"y":1,"combat_point":{"x":x,"z":1.524}});
    let attacks = |x| {
        sk_rules::reactions::opportunity_attackers(&state, "hero", Some(&at(1.7)), &[at(x)])
            .unwrap()
    };
    assert!(attacks(1.524).is_empty());
    assert_eq!(attacks(1.523).len(), 1);
}

#[test]
fn ray_respects_offset_and_closed_corner() {
    let mut state = battle();
    state["scene"]["cells"][7]["type"] = json!("wall");
    let clear = |s: &Value| {
        sk_rules::geometry::forced::has_clear_actor_trajectory(
            s,
            "hero",
            "foe",
            sk_rules::tactical_geometry::actor_point(s, "hero"),
            sk_rules::tactical_geometry::actor_point(s, "foe"),
            false,
        )
    };
    state["mechanics"]["positions"]["foe"] = json!({"x":2,"y":2});
    assert!(!clear(&state));
    state["mechanics"]["positions"]["hero"]["combat_point"] = json!({"x":1.524,"z":1.7});
    assert!(clear(&state));
}
