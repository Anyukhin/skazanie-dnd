//! Проверяем реальные команды с граничной дистанцией, обеими ветвями
//! броска и обработкой событий через редьюсер.
use super::*;

fn arena(class: &str, spell: &str, level: i64, feet: i64) -> Value {
    let mut state = encounter(class, &[spell], level);
    state["scene"]["cells"] = Value::Array(
        (0..112)
            .map(|i| json!({"x":i%28, "y":i/28, "type":"floor", "revealed":true}))
            .collect(),
    );
    state["enemies"][0]["x"] = json!(1 + feet / 5);
    state
}

#[test]
fn single_target_damage_range_save_and_effects() {
    for (class, id, range, die, ability, condition) in [
        ("wizard", "ray-of-frost", 60, 8, "", "speed-reduced-10"),
        ("wizard", "chill-touch", 120, 8, "", "healing-blocked"),
        ("wizard", "shocking-grasp", 5, 8, "", "no-reactions"),
        (
            "bard",
            "vicious-mockery",
            60,
            4,
            "wis",
            "disadvantage-next-attack",
        ),
        (
            "wizard",
            "frostbite",
            60,
            6,
            "con",
            "disadvantage-next-weapon-attack",
        ),
        ("cleric", "sacred-flame", 60, 8, "dex", ""),
        ("wizard", "poison-spray", 10, 12, "con", ""),
    ] {
        let attack = ability.is_empty();
        for level in 1..=12 {
            let dice = match level {
                1..=4 => 1,
                5..=10 => 2,
                _ => 3,
            };
            let state = arena(class, id, level, range);
            for success in [false, true] {
                let (after, events) = cast(
                    &state,
                    id,
                    json!({}),
                    &[if attack == success { 16 } else { 1 }],
                )
                .unwrap_or_else(|e| panic!("{id} {level}: {e:?}"));
                assert_eq!(
                    after["enemies"][0]["hp"],
                    120 - if success { dice * die } else { 0 },
                    "{id} {level} {success}"
                );
                assert_eq!(
                    after["mechanics"]["combat"]["action_economy"]["caster"]["action"],
                    false
                );
                assert!(events.iter().all(|e| e["event_type"] != "ResourceSpent"));
                if !condition.is_empty() {
                    assert_eq!(has(&after, condition), success, "{id} {level}");
                }
                if !attack {
                    let event = events
                        .iter()
                        .find(|e| e["event_type"] == "SpellSavingThrowResolved")
                        .unwrap();
                    assert_eq!(event["payload"]["ability"], ability);
                    assert_eq!(event["payload"]["saved"], !success);
                }
            }
        }
        let distant = arena(class, id, 12, range + 5);
        assert_eq!(
            cast(&distant, id, json!({}), &[]).unwrap_err().code(),
            Some("TARGET_OUT_OF_RANGE"),
            "{id}"
        );
        let mut state = arena(class, id, 12, range);
        assert_eq!(
            cast(&state, id, json!({"target_ids":["a","b"]}), &[])
                .unwrap_err()
                .code(),
            Some("TOO_MANY_SPELL_TARGETS"),
            "{id}"
        );
        if !attack {
            state["mechanics"]["conditions"]["a"] = json!([{"id":"invisible"}]);
            assert_eq!(
                cast(&state, id, json!({}), &[]).unwrap_err().code(),
                Some("SPELL_TARGET_REQUIRES_SIGHT"),
                "{id}"
            );
        }
    }
}

#[test]
fn each_eldritch_beam_has_its_own_target_attack_and_damage() {
    let id = "eldritch-blast";
    for level in 1..=12 {
        let state = arena("warlock", id, level, 120);
        let count = match level {
            1..=4 => 1,
            5..=10 => 2,
            _ => 3,
        };
        let (after, events) = cast(&state, id, json!({}), &vec![16; count]).unwrap();
        assert_eq!(after["enemies"][0]["hp"], 120 - 10 * count);
        assert_eq!(
            events
                .iter()
                .filter(|e| e["event_type"] == "AttackResolved")
                .count(),
            count
        );
        assert!(events.iter().all(|e| e["event_type"] != "ResourceSpent"));
        assert_eq!(
            after["mechanics"]["combat"]["action_economy"]["caster"]["action"],
            false
        );
    }
    let state = arena("warlock", id, 12, 120);
    for ids in [
        json!(["b", "a", "b"]),
        json!(["a", "b", "a"]),
        json!(["a", "a", "b"]),
        json!(["b", "b", "a"]),
        json!(["a", "b", "b"]),
        json!(["b", "a", "a"]),
    ] {
        let (_, events) = cast(
            &state,
            id,
            json!({"target_ids":["a","b"],"beam_target_ids":ids}),
            &[1, 20, 16],
        )
        .unwrap();
        let hits: Vec<_> = events
            .iter()
            .filter(|e| e["event_type"] == "AttackResolved")
            .map(|e| e["target_ids"][0].clone())
            .collect();
        assert_eq!(json!(hits), ids);
    }
    let (after, _) = cast(&state, id, json!({"target_ids":["a","b"]}), &[1, 20, 16]).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 110);
    assert_eq!(after["enemies"][1]["hp"], 100);
    for ids in [
        json!(["a"]),
        json!(["b", "a", "x"]),
        json!(["a", "a", "a"]),
        json!(["a", "a", "b", "b"]),
    ] {
        assert_eq!(
            cast(
                &state,
                id,
                json!({"target_ids":["a","b"],"beam_target_ids":ids}),
                &[]
            )
            .unwrap_err()
            .code(),
            Some("INVALID_BEAM_TARGETS")
        );
    }
    let distant = arena("warlock", id, 12, 125);
    assert_eq!(
        cast(&distant, id, json!({"target_ids":["b","a"]}), &[])
            .unwrap_err()
            .code(),
        Some("TARGET_OUT_OF_RANGE")
    );
}

#[test]
fn mockery_cannot_reach_through_silence_or_consume_the_next_save() {
    let mut state = arena("bard", "vicious-mockery", 5, 60);
    state["mechanics"]["active_effects"] = json!([{"spell_id":"silence","effect_id":"quiet","center":{"x":13,"y":1},"radius_feet":20,"shape":"sphere"}]);
    state["mechanics"]["conditions"]["a"] = json!([{"id":"next-save-minus-d4"}]);
    for reason in ["silence", "crossing", "deafened", "unconscious"] {
        let mut protected = state.clone();
        if reason == "crossing" {
            protected["mechanics"]["active_effects"][0]["center"]["x"] = json!(7);
        } else if reason != "silence" {
            protected["mechanics"]["active_effects"] = json!([]);
            protected["mechanics"]["conditions"]["a"] =
                json!([{"id":"next-save-minus-d4"},{"id":reason}]);
        }
        let (after, events) = cast(&protected, "vicious-mockery", json!({}), &[]).unwrap();
        assert_eq!(after["enemies"][0]["hp"], 120);
        assert!(has(&after, "next-save-minus-d4"));
        assert!(!has(&after, "disadvantage-next-attack"));
        assert!(events
            .iter()
            .all(|e| e["event_type"] != "SpellSavingThrowResolved"));
        assert_eq!(
            after["mechanics"]["combat"]["action_economy"]["caster"]["action"],
            false
        );
    }
    state["mechanics"]["active_effects"] = json!([]);
    state["mechanics"]["conditions"]["a"] = json!([{"id":"cannot-understand-language"}]);
    let (after, _) = cast(&state, "vicious-mockery", json!({}), &[1]).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 112);
    assert!(has(&after, "disadvantage-next-attack"));
}

#[test]
fn shock_distinguishes_worn_armor_from_other_metal_items() {
    for name in [
        "chain-shirt",
        "scale-mail",
        "breastplate",
        "half-plate-armor",
        "ring-mail",
        "chain-mail",
        "adamantine-chain-mail",
        "splint-armor",
        "plate-armor",
        "chain",
        "shield",
        "leather-armor",
        "dagger",
    ] {
        let mut state = arena("wizard", "shocking-grasp", 1, 5);
        let catalog = format!("srd_5_2_1:{name}");
        if matches!(name, "chain" | "shield" | "leather-armor" | "dagger") {
            state["enemies"][0]["inventory"] =
                json!([{"id":"thing","catalog_id":catalog,"quantity":1,"equipped":true}]);
        } else {
            let item = sk_economy::item_instances::create_item_instance(Some(&json!({
                "catalogId":catalog,"instanceId":"worn","quantity":1,"equipped":true,
                "owner":{"kind":"enemy","actor_id":"a"},"origin":{"kind":"enemy_loadout","source_id":"spawn"}
            }))).unwrap_or_else(|e| panic!("{name}: {e:?}"));
            state["enemies"][0]["loadout"] = json!({"schema_version":1,"items":[item]});
        }
        let (after, _) = cast(&state, "shocking-grasp", json!({}), &[1, 19]).unwrap();
        assert_eq!(
            has(&after, "no-reactions"),
            !matches!(name, "chain" | "shield" | "leather-armor" | "dagger"),
            "{name}"
        );
    }
}

#[test]
fn disadvantage_expires_at_the_targets_turn_end() {
    for (class, id, condition) in [
        ("bard", "vicious-mockery", "disadvantage-next-attack"),
        ("wizard", "frostbite", "disadvantage-next-weapon-attack"),
    ] {
        let state = arena(class, id, 1, 15);
        let (after, _) = cast(&state, id, json!({}), &[1]).unwrap();
        let next = turn(
            &turn(&after, "TurnEnded", "caster", 0),
            "TurnStarted",
            "a",
            1,
        );
        assert!(has(&next, condition));
        assert!(!has(&turn(&next, "TurnEnded", "a", 1), condition));
    }
}

#[test]
fn weapon_disadvantage_ignores_spell_attacks_but_applies_to_a_weapon_cantrip() {
    let weapon = "disadvantage-next-weapon-attack";
    let any = "disadvantage-next-attack";
    for (id, penalty, applies) in [
        ("shocking-grasp", weapon, false),
        ("shocking-grasp", any, true),
        ("booming-blade", weapon, true),
    ] {
        let mut state = arena("wizard", id, 5, 5);
        state["mechanics"]["conditions"]["caster"] = json!([{"id":penalty}]);
        state["players"][0]["inventory"] = json!([{"id":"knife","catalog_id":"srd_5_2_1:dagger","equipped":true,"quantity":1,
            "combat":{"kind":"melee","damage":"1d4","damageType":"piercing","range":5}}]);
        let (after, events) = cast(&state, id, json!({}), &[19, 1]).unwrap();
        let attack = events
            .iter()
            .find(|e| e["event_type"] == "AttackResolved")
            .unwrap();
        assert_eq!(attack["payload"]["kept"], if applies { 1 } else { 19 });
        assert_eq!(
            sk_core::game::condition_ids(&after, "caster").contains(penalty),
            !applies
        );
    }
}
