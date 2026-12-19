//! Проверяем PHB 2014 на границе команд и повторного применения событий.
use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct High;
impl Rng for High {
    fn randint(&mut self, _: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok(maximum)
    }
}

const WORD: &str = "mass-healing-word";
const CURE: &str = "mass-cure-wounds";

fn scene() -> Value {
    let actor = |id: &str, x: i64| {
        json!({
            "id":id,"character":id,"characterClass":"cleric","subclass":"Домен обмана","level":12,
            "hp":8,"maxHp":80,"armor":12,"speed":30,"proficiency":4,
            "abilities":{"str":10,"dex":12,"con":14,"int":10,"wis":16,"cha":8},
            "preparedSpellIds":[WORD,CURE,"cure-wounds","healing-word","heal","prayer-of-healing"],
            "knownSpellIds":["light","guidance","mending"],"inventory":[],"x":x,"y":1
        })
    };
    let cells: Vec<_> = (0..60)
        .map(|i| json!({"x":i%20,"y":i/20,"type":"floor","revealed":true}))
        .collect();
    let mut state = json!({
        "sessionCode":"HEAL","ruleset_id":"dnd_5e_2014","ruleset_version":"2014.1.0",
        "partyMemberIds":["hero","ally"],"activePlayerId":"hero","players":[actor("hero",1),actor("ally",4)],
        "scene":{"turn":1,"cells":cells,"location":"Штормберг","location_id":"astohan-stormberg"},
        "social":{"npcs":[{"id":"citizen","name":"Житель","visibility":"party","location":"Штормберг","available":true}]},
        "npc_world":{"schema_version":3,"placements":[{"npc_id":"citizen","location_id":"astohan-stormberg","x":2,"y":1}],
          "vitals":{"citizen":{"hp":2,"max_hp":50,"alive":true}}},
        "enemies":[],"engine_mode":"enforce"
    });
    for (x, (id, kind)) in [
        ("foe", "humanoid"),
        ("skeleton", "undead"),
        ("golem", "construct"),
        ("wolf", "beast"),
        ("bear", "beast"),
    ]
    .into_iter()
    .enumerate()
    {
        state["enemies"].as_array_mut().unwrap().push(
            json!({"id":id,"creature_type":kind,"hp":5,"maxHp":60,"alive":true,"x":x+5,"y":1}),
        );
    }
    for level in 1..=6 {
        state["mechanics"]["resources"]["hero"][format!("spell_slots_{level}")] =
            json!({"current":1,"max":1});
    }
    state
}

fn cast(spell: &str, level: i64, ids: &[&str]) -> Value {
    let mut command = json!({"command_type":"CastSpell","command_id":"heal","actor_id":"hero","server_authoritative":true,
        "spell_id":spell,"slot_level":level,"casting_resource":format!("spell_slots_{level}"),"target_ids":ids});
    if spell == CURE {
        command["to"] = json!({"x":5,"y":1});
    }
    command
}

fn resolve(state: &Value, command: Value) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(High, "heal"));
    let context =
        Context::from_json(&json!({"allowedActorIds":["hero"],"serverAuthoritativeCombat":true}));
    match api::resolve_command(
        &command,
        state,
        &mut dice,
        &context,
        &mut sequence_uuids("heal"),
    ) {
        Ok(Outcome::Committed(result)) => Ok(result.events),
        Ok(Outcome::Pending { .. }) => panic!("Лечение неожиданно приостановлено"),
        Err(e) => Err(e.code().unwrap_or_default().into()),
    }
}

#[test]
fn shared_roll_growth_immunity_slot_and_replay() {
    for (spell, level, amount) in [
        (WORD, 3, 7),
        (WORD, 4, 11),
        (WORD, 6, 19),
        (CURE, 5, 27),
        (CURE, 6, 35),
    ] {
        let mut state = scene();
        state["players"][1]["hp"] = json!(0);
        state["mechanics"]["conditions"]["ally"] = json!([{"id":"unconscious"}]);
        state["players"][0]["hp"] = json!(79);
        let command = cast(
            spell,
            level,
            &["hero", "ally", "foe", "skeleton", "golem", "citizen"],
        );
        let events = resolve(&state, command.clone()).unwrap();
        let count = |kind: &str| events.iter().filter(|e| e["event_type"] == kind).count();
        assert_eq!(count("DieRolled"), 1);
        assert_eq!(count("HealingApplied"), 4);
        assert_eq!(count("ResourceSpent"), 1);
        let after = replay_events(&state, &events).unwrap();
        assert_eq!(after["players"][0]["hp"], 80);
        assert_eq!(after["players"][1]["hp"], amount);
        assert_eq!(after["mechanics"]["conditions"]["ally"], json!([]));
        assert_eq!(after["enemies"][0]["hp"], 5 + amount);
        assert_eq!(after["enemies"][1]["hp"], 5);
        assert_eq!(after["enemies"][2]["hp"], 5);
        assert_eq!(after["npc_world"]["vitals"]["citizen"]["hp"], 2 + amount);
        assert_eq!(
            after["mechanics"]["resources"]["hero"][format!("spell_slots_{level}")]["current"],
            0
        );
        assert!(resolve(&after, command).is_err());
    }
}

#[test]
fn six_unique_targets_and_line_of_sight() {
    for spell in [WORD, CURE] {
        let mut state = scene();
        assert_eq!(
            resolve(&state, cast(spell, 6, &["ally", "ally"])).unwrap_err(),
            "INVALID_SPELL_TARGETS"
        );
        assert_eq!(
            resolve(
                &state,
                cast(
                    spell,
                    6,
                    &["hero", "ally", "foe", "skeleton", "golem", "wolf", "bear"]
                )
            )
            .unwrap_err(),
            "TOO_MANY_SPELL_TARGETS"
        );
        state["mechanics"]["conditions"]["ally"] = json!([{"id":"invisible"}]);
        let command = cast(spell, 6, &["hero", "ally"]);
        if spell == WORD {
            assert_eq!(
                resolve(&state, command.clone()).unwrap_err(),
                "SPELL_TARGET_REQUIRES_SIGHT"
            );
        } else {
            resolve(&state, command.clone()).unwrap();
        }
        state["mechanics"]["conditions"]["ally"] = json!([]);
        state["players"][1]["x"] = json!(14);
        assert_eq!(
            resolve(&state, command).unwrap_err(),
            if spell == WORD {
                "TARGET_OUT_OF_RANGE"
            } else {
                "INVALID_SPELL_TARGET"
            }
        );
    }
    let mut command = cast(CURE, 5, &["ally"]);
    command["to"]["x"] = json!(14);
    assert_eq!(
        resolve(&scene(), command).unwrap_err(),
        "TARGET_OUT_OF_RANGE"
    );
}

#[test]
fn direct_healing_of_visible_social_npc_persists() {
    for (spell, hp) in [("healing-word", 9), ("cure-wounds", 13)] {
        let mut state = scene();
        let command = cast(spell, 1, &["citizen"]);
        let events = resolve(&state, command.clone()).unwrap();
        assert_eq!(
            replay_events(&state, &events).unwrap()["npc_world"]["vitals"]["citizen"]["hp"],
            hp
        );
        state["social"]["npcs"][0]["visibility"] = json!("gm_only");
        assert_eq!(resolve(&state, command).unwrap_err(), "TARGET_NOT_FOUND");
    }
}

#[test]
fn prayer_ends_concentration_before_healing_and_advances_ten_minutes() {
    for (level, amount) in [(2, 19), (6, 51)] {
        let mut state = scene();
        state["mechanics"]["concentration"]["hero"] =
            json!({"effect_id":"prior","spell_id":"bless"});
        state["mechanics"]["conditions"]["ally"] =
            json!([{"id":"healing-blocked","effect_id":"prior"}]);
        let command = cast(
            "prayer-of-healing",
            level,
            &["ally", "foe", "skeleton", "golem", "hero", "citizen"],
        );
        let events = resolve(&state, command.clone()).unwrap();
        let index = |kind: &str| {
            events
                .iter()
                .position(|event| event["event_type"] == kind)
                .unwrap()
        };
        assert!(index("ConcentrationEnded") < index("HealingApplied"));
        let after = replay_events(&state, &events).unwrap();
        assert_eq!(after["mechanics"]["world_time"]["elapsed_minutes"], 10);
        assert!(after["mechanics"]["concentration"]["hero"].is_null());
        assert_eq!(after["players"][1]["hp"], 8 + amount);
        assert_eq!(
            after["npc_world"]["vitals"]["citizen"]["hp"],
            (2_i64 + amount).min(50)
        );
        assert_eq!(after["enemies"][0]["hp"], 5 + amount);
        assert_eq!(after["enemies"][1]["hp"], 5);
        assert_eq!(after["enemies"][2]["hp"], 5);
        assert_eq!(
            after["mechanics"]["resources"]["hero"][format!("spell_slots_{level}")]["current"],
            0
        );
        state["mechanics"]["conditions"]["ally"] = json!([{"id":"invisible"}]);
        assert_eq!(
            resolve(&state, command.clone()).unwrap_err(),
            "SPELL_TARGET_REQUIRES_SIGHT"
        );
        state["mechanics"]["conditions"]["ally"] = json!([]);
        state["players"][1]["x"] = json!(8);
        assert_eq!(
            resolve(&state, command.clone()).unwrap_err(),
            "TARGET_OUT_OF_RANGE"
        );
        state["players"][1]["x"] = json!(4);
        state["mechanics"]["combat"] = combat();
        assert_eq!(
            resolve(&state, command).unwrap_err(),
            "SPELL_CAST_TIME_TOO_LONG"
        );
    }
}

fn combat() -> Value {
    let economy = json!({"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0});
    json!({"active":true,"round":1,"active_index":0,"initiative":[{"actor_id":"hero","total":20},{"actor_id":"foe","total":10}],"action_economy":{"hero":economy,"foe":economy}})
}

#[test]
fn action_cost_and_no_second_spend() {
    for (spell, level, bonus) in [(WORD, 3, true), (CURE, 5, false)] {
        let mut state = scene();
        state["mechanics"]["combat"] = combat();
        state["mechanics"]["conditions"]["ally"] = json!([{"id":"healing-blocked"}]);
        let command = cast(spell, level, &["ally", "hero"]);
        let events = resolve(&state, command.clone()).unwrap();
        let after = replay_events(&state, &events).unwrap();
        let economy = &after["mechanics"]["combat"]["action_economy"]["hero"];
        assert_eq!(economy["action"], bonus);
        assert_eq!(economy["bonus_action"], !bonus);
        assert_eq!(after["players"][1]["hp"], 8);
        assert!(after["players"][0]["hp"].as_i64().unwrap() > 8);
        state["mechanics"]["combat"]["action_economy"]["hero"]
            [if bonus { "bonus_action" } else { "action" }] = json!(false);
        assert!(resolve(&state, command).is_err());
    }
}

#[test]
fn single_target_slot_growth_touch_and_sight() {
    let mut state = scene();
    state["players"][1]["x"] = json!(2);
    state["mechanics"]["conditions"]["ally"] = json!([{"id":"invisible"}]);
    let word = cast("healing-word", 6, &["ally"]);
    let cure = cast("cure-wounds", 6, &["ally"]);
    assert_eq!(
        resolve(&state, word.clone()).unwrap_err(),
        "SPELL_TARGET_REQUIRES_SIGHT"
    );
    let touched = replay_events(&state, &resolve(&state, cure.clone()).unwrap()).unwrap();
    assert_eq!(touched["players"][1]["hp"], 8 + 6 * 8 + 3);
    state["mechanics"]["conditions"]["ally"] = json!([]);
    state["players"][1]["x"] = json!(13);
    assert_eq!(resolve(&state, cure).unwrap_err(), "TARGET_OUT_OF_RANGE");
    let heard = replay_events(&state, &resolve(&state, word).unwrap()).unwrap();
    assert_eq!(heard["players"][1]["hp"], 8 + 6 * 4 + 3);
}

#[test]
fn heal_has_flat_value_and_removes_only_supported_afflictions() {
    let mut state = scene();
    state["mechanics"]["conditions"]["ally"] =
        json!([{"id":"blinded"},{"id":"deafened"},{"id":"poisoned"}]);
    let events = resolve(&state, cast("heal", 6, &["ally"])).unwrap();
    assert!(!events.iter().any(|e| e["event_type"] == "DieRolled"));
    let after = replay_events(&state, &events).unwrap();
    assert_eq!(after["players"][1]["hp"], 78);
    let conditions = after["mechanics"]["conditions"]["ally"].as_array().unwrap();
    assert_eq!(conditions.len(), 1);
    assert_eq!(conditions[0]["id"], "poisoned");
    for id in ["skeleton", "golem"] {
        let events = resolve(&state, cast("heal", 6, &[id])).unwrap();
        assert!(!events.iter().any(|e| e["event_type"] == "HealingApplied"));
    }
}
