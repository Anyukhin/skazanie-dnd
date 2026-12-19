//! Запоминание результата удара, а не чтение листа противника.

use serde_json::{json, Value};
use sk_rules::combat::observations::{observed_immunities, observed_immunity, spell_effect, spell_ineffective, SpellEffect};
use sk_rules::core::event_from;
use sk_rules::damage::damage_payload;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::replay::apply_game_event;

fn battle() -> Value {
    let cells: Vec<_> = (0..5).map(|x| json!({"x":x, "y":0, "type":"floor", "revealed":true})).collect();
    normalize_campaign_state(&json!({
        "ruleset_id": "dnd_5e_2014", "ruleset_version":"2014.1.0", "enabled_rule_packs":["dnd_5e_2014"],
        "partyMemberIds": ["mage", "friend"],
        "players": [{"id":"mage", "hp":30, "maxHp":30, "x":0, "y":0}, {"id":"friend", "hp":30, "maxHp":30, "x":1, "y":0}],
        "enemies": [{"id":"enemy", "hp":40, "maxHp":40, "x":4, "y":0, "alive":true, "damage_immunities":["fire","poison"]}],
        "scene":{"cells":cells, "turn":1}, "mechanics":{"combat":{"active":true,"round":1,"active_index":0,
            "initiative":[{"actor_id":"mage"},{"actor_id":"friend"},{"actor_id":"enemy"}]}}
    })).unwrap()
}

fn hit(state: &Value, raw: i64, kind: &str) -> Value {
    let command = json!({"ruleset_id":"dnd_5e_2014", "command_type":"CastSpell","actor_id":"mage","command_id":"first-hit","target_ids":["enemy"]});
    let payload = damage_payload(state, "enemy", Some(&json!(raw)), Some(&json!(kind)), None, None).unwrap();
    event_from(&command, "DamageApplied", Some(payload), None)
}

#[test]
fn inspection_remembers_only_personal_visible_hits_and_preserves_old_replay() {
    let mut state = battle();
    state["enemies"][0]["damage_resistances"] = json!(["cold"]);
    state["enemies"][0]["damage_vulnerabilities"] = json!(["acid"]);
    for (kind, response) in [("acid", "vulnerable"), ("cold", "resistant")] {
        let mut event = hit(&state, 6, kind);
        let next = apply_game_event(&state, &event).unwrap();
        let observations = &next["mechanics"]["combat"]["observed_defenses"];
        assert_eq!(observations, &json!([{"actor_id":"mage","target_id":"enemy","damage_type":kind,"response":response}]));
        assert_eq!(&normalize_campaign_state(&next).unwrap()["mechanics"]["combat"]["observed_defenses"], observations);
        event["payload"].as_object_mut().unwrap().shift_remove("damage_observation_version");
        assert!(apply_game_event(&state, &event).unwrap()["mechanics"]["combat"]["observed_defenses"].is_null());
    }
    let mut shielded = state.clone();
    shielded["mechanics"]["temporary_hp"]["enemy"] = json!(10);
    assert!(apply_game_event(&shielded, &hit(&shielded, 6, "cold")).unwrap()["mechanics"]["combat"]["observed_defenses"].is_null());
    state["mechanics"]["conditions"]["mage"] = json!([{"id":"blinded"}]);
    assert!(apply_game_event(&state, &hit(&state, 6, "cold")).unwrap()["mechanics"]["combat"]["observed_defenses"].is_null());
}

#[test]
fn only_own_confirmed_hit_teaches_one_type_for_this_combat() {
    let state = battle();
    let knows = |state: &Value| observed_immunity(state, "mage", "enemy", Some(&json!("fire")));
    assert!(!knows(&state));
    let event = hit(&state, 8, "fire");
    let mut legacy = event.clone();
    legacy["payload"].as_object_mut().unwrap().shift_remove("damage_observation_version");
    let old_replay = apply_game_event(&state, &legacy).unwrap();
    assert!(old_replay["mechanics"]["combat"].get("observed_immunities").is_none());
    let first = apply_game_event(&state, &event).unwrap();
    assert!(knows(&first));
    assert!(!observed_immunity(&first, "mage", "enemy", Some(&json!("poison"))));
    assert!(!observed_immunity(&first, "friend", "enemy", Some(&json!("fire"))));
    assert!(!spell_ineffective(&first, "mage", "enemy", &json!({"damageType":"fire", "bonusDamage":"1d8", "bonusDamageType":"cold"})));
    let second = apply_game_event(&first, &hit(&first, 4, "fire")).unwrap();
    assert_eq!(observed_immunities(&second, "mage").count(), 1);
    let ended = apply_game_event(&second, &json!({"event_type":"CombatEnded","payload":{"reason":"withdrawal"}})).unwrap();
    assert!(!knows(&ended));
    assert!(ended["mechanics"]["combat"].get("observed_immunities").is_none());
}

#[test]
fn each_damage_component_and_independent_control_use_only_the_casters_observations() {
    let start = battle();
    let fire = apply_game_event(&start, &hit(&start, 7, "fire")).unwrap();
    let both = apply_game_event(&fire, &hit(&fire, 5, "poison")).unwrap();
    let mixed = json!({"damage":"2d6","damageType":"fire","bonusDamage":"1d8","bonusDamageType":"poison"});
    let choice = json!({"damage":"2d6","damageTypes":["fire","poison"],"spellOptions":["fire","poison"]});
    let control = json!({"damage":"2d6","damageType":"poison","onHitConditions":["poisoned"]});
    assert_eq!(spell_effect(&fire, "mage", "enemy", &mixed), SpellEffect::Usual);
    assert_eq!(spell_effect(&fire, "mage", "enemy", &choice), SpellEffect::Element(&json!("poison")));
    assert!(spell_ineffective(&both, "mage", "enemy", &mixed));
    assert!(spell_ineffective(&both, "mage", "enemy", &choice));
    assert_eq!(spell_effect(&both, "friend", "enemy", &choice), SpellEffect::Element(&json!("fire")));
    assert_eq!(spell_effect(&both, "mage", "enemy", &control), SpellEffect::ControlOnly);
    let mut sick = both;
    sick["mechanics"]["conditions"]["enemy"] = json!([{"id":"poisoned"}]);
    assert!(spell_ineffective(&sick, "mage", "enemy", &control));
    sick["ruleset_id"] = json!("srd_5_2_1");
    assert_eq!(spell_effect(&sick, "mage", "enemy", &choice), SpellEffect::Usual);
}

#[test]
fn missed_hidden_or_absorbed_damage_teaches_nothing() {
    let no_lesson = |state: &Value, event: Value| {
        let next = apply_game_event(state, &event).unwrap();
        assert_eq!(observed_immunities(&next, "mage").count(), 0, "{event}");
    };
    let mut state = battle();
    no_lesson(&state, hit(&state, 0, "fire"));
    let mut private = hit(&state, 8, "fire");
    private["visibility"] = json!("gm_only");
    no_lesson(&state, private);
    state["mechanics"]["temporary_hp"]["enemy"] = json!(10);
    let absorbed = hit(&state, 8, "cold");
    assert_eq!(absorbed["payload"]["temporary_hp_absorbed"], 8);
    no_lesson(&state, absorbed);
    for (actor, condition) in [("enemy", "hidden"), ("enemy", "invisible"), ("mage", "blinded")] {
        let mut hidden = state.clone();
        hidden["mechanics"]["conditions"][actor] = json!([{"id":condition}]);
        no_lesson(&hidden, hit(&hidden, 8, "fire"));
    }
    state["scene"]["cells"][2]["type"] = json!("wall");
    no_lesson(&state, hit(&state, 8, "fire"));
}

#[test]
fn a_temporary_protection_is_forgotten_when_the_effect_ends() {
    let mut state = battle();
    state["mechanics"]["conditions"]["enemy"] = json!([{"id":"resilient-sphere"}]);
    let protected = apply_game_event(&state, &hit(&state, 6, "cold")).unwrap();
    assert!(observed_immunity(&protected, "mage", "enemy", Some(&json!("cold"))));
    let expired = apply_game_event(&protected, &json!({"event_type":"ConditionRemoved","target_ids":["enemy"],"payload":{"condition":"resilient-sphere"}})).unwrap();
    assert!(!observed_immunity(&expired, "mage", "enemy", Some(&json!("cold"))));
    assert_eq!(hit(&expired, 6, "cold")["payload"]["applied_amount"], 6);
}
