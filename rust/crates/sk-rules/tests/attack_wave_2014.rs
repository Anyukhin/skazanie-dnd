//! Проверяем решения игрока, исходы атак и длительность эффектов по правилам 2014.
//! Максимальные кости урона и отдельная последовательность для атак и спасбросков.
use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::{apply_game_event, replay_events};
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

fn scene(id: &str, level: i64, feet: i64) -> Value {
    let class = if matches!(
        id,
        "primal-savagery" | "thorn-whip" | "produce-flame" | "magic-stone"
    ) {
        "druid"
    } else {
        "wizard"
    };
    let cells: Vec<_> = (0..135)
        .map(|i| json!({"x":i%27,"y":i/27,"type":"floor","revealed":true}))
        .collect();
    let enemy = |name: &str, x: i64, y: i64| {
        json!({"id":name,"name":name,"hp":150,"maxHp":150,"speed":30,"armor":12,"alive":true,"x":x,"y":y,
        "abilities":{"str":10,"dex":10,"con":10,"int":10,"wis":10,"cha":10}})
    };
    let mut items =
        vec![json!({"id":"pouch","catalog_id":"srd_5_2_1:component-pouch","quantity":1})];
    if matches!(
        id,
        "green-flame-blade" | "booming-blade" | "steel-wind-strike"
    ) {
        items.push(sk_items::item_catalog::materialize_catalog_item(
            "srd_5_2_1:dagger",
            Some(&json!({"id":"blade","quantity":1,"equipped":true})),
        ));
    }
    let economy = json!({"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0});
    let mut state = json!({
        "sessionCode":"ATTACKS","ruleset_id":"dnd_5e_2014","partyMemberIds":["hero"],"activePlayerId":"hero",
        "enabled_house_rules":["skazanie:2014-preview-legacy-catalogs-v1"],
        "players":[{"id":"hero","character":"Мира","characterClass":class,"level":level,"hp":20,"maxHp":90,"armor":14,"speed":30,"x":1,"y":1,
            "abilities":{"str":10,"dex":10,"con":14,"int":18,"wis":18,"cha":18},"proficiency":4,
            "inventory":items,"knownSpellIds":[id],"preparedSpellIds":[id]}],
        "scene":{"turn":1,"cells":cells},
        "enemies":[enemy("a",1+feet/5,1),enemy("b",2+feet/5,1),enemy("c",1+feet/5,2)],
        "mechanics":{"combat":{"active":true,"active_index":0,"round":1,
            "initiative":[{"actor_id":"hero","total":20},{"actor_id":"a","total":9},{"actor_id":"b","total":7},{"actor_id":"c","total":5}],
            "action_economy":{"hero":economy,"a":economy,"b":economy,"c":economy}}}
    });
    for n in 1..=6 {
        state["mechanics"]["resources"]["hero"][format!("spell_slots_{n}")] =
            json!({"max":1,"current":1});
    }
    state
}

fn execute(state: &Value, fields: Value, dice: &[i64]) -> Result<(Value, Vec<Value>), Halt> {
    let state = normalize_campaign_state(state)?;
    let command = sk_core::js::spread(
        &json!({"actor_id":"hero","command_id":"cast","server_authoritative":true}),
        fields,
    );
    let mut random = ServiceDice::new(DiceService::deterministic(
        Rolls(dice.to_vec().into_iter()),
        "attacks",
    ));
    let context = Context::from_json(
        &json!({"serverAuthoritativeCombat":true,"allowedActorIds":[command["actor_id"]]}),
    );
    let mut uuids = sequence_uuids("attacks");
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
fn cast(
    state: &Value,
    slot: i64,
    fields: Value,
    rolls: &[i64],
) -> Result<(Value, Vec<Value>), Halt> {
    let id = &state["players"][0]["knownSpellIds"][0];
    let mut command = json!({"command_type":"CastSpell","spell_id":id,"target_ids":["a"]});
    if slot > 0 {
        command["slot_level"] = json!(slot);
    }
    let (after, events) = execute(state, sk_core::js::spread(&command, fields), rolls)?;
    assert_eq!(
        events
            .iter()
            .filter(|e| e["event_type"] == "ResourceSpent")
            .count(),
        usize::from(slot > 0),
        "{id}"
    );
    assert_eq!(
        after["mechanics"]["combat"]["action_economy"]["hero"]["action"],
        false
    );
    Ok((after, events))
}
fn turn(state: &Value, kind: &str, id: &str) -> Value {
    apply_game_event(state,&json!({"event_type":kind,"actor_id":id,"target_ids":[id],"payload":{"active_index":if id=="hero"{0}else{1},"round":2}})).unwrap()
}
fn next(state: &Value) -> Value {
    turn(&turn(state, "TurnEnded", "hero"), "TurnStarted", "hero")
}
fn hp(state: &Value, index: usize) -> i64 {
    state["enemies"][index]["hp"].as_i64().unwrap()
}
fn has(state: &Value, id: &str) -> bool {
    sk_core::game::condition_ids(state, "a").contains(id)
}

#[test]
fn attack_cantrip_dice_range_misses_and_criticals() {
    for (id, feet, die, kind) in [
        ("primal-savagery", 5, 10, "acid"),
        ("thorn-whip", 30, 6, "piercing"),
        ("fire-bolt", 120, 10, "fire"),
        ("produce-flame", 30, 8, "fire"),
    ] {
        for (level, dice) in [(1, 1), (4, 1), (5, 2), (10, 2), (11, 3), (12, 3)] {
            let state = scene(id, level, feet);
            for (d20, mult) in [(1, 0), (16, 1), (20, 2)] {
                let (after, events) =
                    cast(&state, 0, json!({}), &[d20]).unwrap_or_else(|e| panic!("{id}: {e}"));
                assert_eq!(hp(&after, 0), 150 - die * dice * mult, "{id} {level}");
                assert_eq!(
                    events
                        .iter()
                        .filter(|e| e["event_type"] == "DamageApplied"
                            && e["payload"]["damage_type"] == kind)
                        .count(),
                    usize::from(mult > 0)
                );
            }
        }
        let distant = scene(id, 12, feet + 5);
        assert_eq!(
            cast(&distant, 0, json!({}), &[]).unwrap_err().code(),
            Some("TARGET_OUT_OF_RANGE"),
            "{id}"
        );
    }
}

#[test]
fn thorn_whip_honors_chosen_distance_size_and_miss() {
    for (size, option, d20, expected) in [
        ("medium", "pull-0", 15, 7),
        ("large", "pull-5", 15, 6),
        ("large", "pull-10", 15, 5),
        ("huge", "pull-10", 15, 7),
        ("medium", "pull-10", 1, 7),
    ] {
        let mut state = scene("thorn-whip", 5, 30);
        state["enemies"][0]["size"] = json!(size);
        let (after, events) = cast(&state, 0, json!({"spell_option":option}), &[d20]).unwrap();
        assert_eq!(
            after["mechanics"]["positions"]["a"]["x"], expected,
            "{size} {option}"
        );
        assert_eq!(hp(&after, 0), if d20 == 1 { 150 } else { 138 });
        assert_eq!(events.iter().any(|e|e["event_type"]=="ActorMoved"&&e["payload"]["forced_movement"]==true),expected!=7);
    }
    assert_eq!(
        cast(
            &scene("thorn-whip", 5, 30),
            0,
            json!({"spell_option":"pull-15"}),
            &[]
        )
        .unwrap_err()
        .code(),
        Some("SPELL_OPTION_REQUIRED")
    );
}

#[test]
fn sickness_requires_a_hit_and_a_failed_save_and_expires_at_the_casters_next_end() {
    for slot in 1..=6 {
        let state = scene("ray-of-sickness", 12, 60);
        let (miss, events) = cast(&state, slot, json!({}), &[1]).unwrap();
        assert_eq!(hp(&miss, 0), 150);
        assert!(events
            .iter()
            .all(|e| e["event_type"] != "SpellSavingThrowResolved"));
        for save in [1, 20] {
            let (after, events) = cast(&state, slot, json!({}), &[16, save]).unwrap();
            assert_eq!(hp(&after, 0), 150 - 8 * (slot + 1));
            assert_eq!(has(&after, "poisoned"), save == 1);
            let event = events
                .iter()
                .find(|e| e["event_type"] == "SpellSavingThrowResolved")
                .unwrap();
            assert_eq!(event["payload"]["ability"], "con");
            assert_eq!(event["payload"]["saved"], save == 20);
            let later = next(&after);
            assert_eq!(has(&later, "poisoned"), save == 1);
            assert!(!has(&turn(&later, "TurnEnded", "hero"), "poisoned"));
        }
    }
    let mut immune = scene("ray-of-sickness", 12, 15);
    immune["enemies"][0]["condition_immunities"] = json!(["poisoned"]);
    let (after, _) = cast(&immune, 1, json!({}), &[16, 1]).unwrap();
    assert_eq!(hp(&after, 0), 134);
    assert!(!has(&after, "poisoned"));
}

#[test]
fn ice_knife_bursts_on_miss_saves_separately_and_upcasts_only_cold() {
    for slot in 1..=6 {
        for (attack, impact) in [(1, 0), (17, 10), (20, 20)] {
            let mut state = scene("ice-knife", 12, 60);
            state["enemies"][2]["y"] = json!(3);
            let (after, events) = cast(&state, slot, json!({}), &[attack, 1, 20]).unwrap();
            assert_eq!(hp(&after, 0), 150 - impact - 6 * (slot + 1));
            assert_eq!(hp(&after, 1), 150);
            assert_eq!(hp(&after, 2), 150);
            assert_eq!(
                events
                    .iter()
                    .filter(|e| e["event_type"] == "SpellSavingThrowResolved"
                        && e["payload"]["ability"] == "dex")
                    .count(),
                2
            );
            assert_eq!(
                events
                    .iter()
                    .filter(|e| e["event_type"] == "DieRolled"
                        && e["payload"]["secondary_burst"] == true)
                    .count(),
                1
            );
        }
    }
}

#[test]
fn magic_missile_shared_roll_shield_distribution_and_sight() {
    for slot in 1..=6 {
        let state = scene("magic-missile", 12, 100);
        let mut ids = vec!["a"; (slot + 1) as usize];
        ids.push("b");
        let fields = json!({"target_ids":["a","b"],"missile_target_ids":ids});
        let (after, events) = cast(&state, slot, fields.clone(), &[]).unwrap();
        assert_eq!(hp(&after, 0), 150 - 5 * (slot + 1));
        assert_eq!(hp(&after, 1), 145);
        assert_eq!(
            events
                .iter()
                .filter(|e| e["event_type"] == "DieRolled"
                    && e["payload"]["purpose"] == "spell_damage:magic-missile")
                .count(),
            1
        );
        assert_eq!(
            events
                .iter()
                .filter(|e| e["event_type"] == "DamageApplied")
                .count(),
            2
        );
        let mut shield = state.clone();
        shield["mechanics"]["conditions"]["a"] = json!([{"id":"shielded"}]);
        let (after, _) = cast(&shield, slot, fields.clone(), &[]).unwrap();
        assert_eq!(hp(&after, 0), 150);
        assert_eq!(hp(&after, 1), 145);
        shield["mechanics"]["conditions"]["b"] = json!([{"id":"invisible"}]);
        assert_eq!(
            cast(&shield, slot, fields, &[]).unwrap_err().code(),
            Some("SPELL_TARGET_REQUIRES_SIGHT")
        );
    }
    // Выбор в панели можно изменить, оставив первой цели ноль дротиков.
    let (salvo, _) = cast(
        &scene("magic-missile", 5, 15),
        1,
        json!({"target_ids":["a","b"],"missile_target_ids":["b","b","b"]}),
        &[],
    )
    .unwrap();
    assert_eq!((hp(&salvo, 0), hp(&salvo, 1)), (150, 135));
    for ids in [
        json!(["a", "b"]),
        json!(["a", "b", "c"]),
        json!(["a", "b", 1]),
    ] {
        assert_eq!(
            cast(
                &scene("magic-missile", 5, 15),
                1,
                json!({"target_ids":["a","b"],"missile_target_ids":ids}),
                &[]
            )
            .unwrap_err()
            .code(),
            Some("INVALID_MISSILE_TARGETS")
        );
    }
}

#[test]
fn green_flame_only_jumps_to_the_chosen_visible_neighbor_after_a_hit() {
    for (level, bonus) in [(1, 0), (4, 0), (5, 8), (10, 8), (11, 16), (12, 16)] {
        let state = scene("green-flame-blade", level, 5);
        let (single, _) = cast(&state, 0, json!({}), &[16]).unwrap();
        assert_eq!(
            (hp(&single, 0), hp(&single, 1), hp(&single, 2)),
            (146 - bonus, 150, 150)
        );
        for (roll, primary, second) in [
            (1, 0, 0),
            (16, 4 + bonus, 4 + bonus),
            (20, 2 * (4 + bonus), 4 + bonus),
        ] {
            let (after, _) = cast(&state, 0, json!({"target_ids":["a","c"]}), &[roll]).unwrap();
            assert_eq!(
                (hp(&after, 0), hp(&after, 1), hp(&after, 2)),
                (150 - primary, 150, 150 - second)
            );
        }
    }
    let mut state = scene("green-flame-blade", 11, 5);
    let two = json!({"target_ids":["a","b"]});
    let (beyond_reach, _) = cast(&state, 0, two.clone(), &[16]).unwrap();
    assert_eq!(hp(&beyond_reach, 1), 130);
    state["mechanics"]["conditions"]["b"] = json!([{"id":"invisible"}]);
    assert_eq!(
        cast(&state, 0, two.clone(), &[]).unwrap_err().code(),
        Some("SPELL_TARGET_REQUIRES_SIGHT")
    );
    state["mechanics"]["conditions"]["b"] = json!([]);
    state["enemies"][1]["x"] = json!(4);
    assert_eq!(
        cast(&state, 0, two, &[]).unwrap_err().code(),
        Some("SPELL_TARGETS_TOO_FAR_APART")
    );
    state["players"][0]["inventory"] = json!([]);
    assert!(cast(&state, 0, json!({}), &[]).is_err());
}

#[test]
fn booming_blade_is_spent_once_on_voluntary_movement_or_expires() {
    for (level, extra) in [(1, 0), (4, 0), (5, 8), (10, 8), (11, 16), (12, 16)] {
        let mut state = scene("booming-blade", level, 5);
        state["enemies"][1]["x"] = json!(8);
        let (miss, _) = cast(&state, 0, json!({}), &[1]).unwrap();
        let marker = format!("booming-blade-move:{}d8", extra / 8 + 1);
        assert!(!has(&miss, &marker));
        let (after, _) = cast(&state, 0, json!({}), &[16]).unwrap();
        assert_eq!(hp(&after, 0), 146 - extra);
        assert!(has(&after, &marker));
        assert!(!has(&next(&after), &marker));
        let mut moving = turn(&turn(&after, "TurnEnded", "hero"), "TurnStarted", "a");
        moving["mechanics"]["combat"]["action_economy"]["hero"]["reaction"] = json!(false);
        for x in [3, 4] {
            let (walked,events)=execute(&moving,json!({"actor_id":"a","command_id":format!("walk-{x}"),"command_type":"MoveActor","to":{"x":x,"y":1}}),&[]).unwrap();
            assert_eq!(hp(&walked, 0), 146 - extra - 8 - extra);
            assert!(!has(&walked, &marker));
            assert_eq!(
                events.iter().any(|e| e["event_type"] == "DamageApplied"
                    && e["payload"]["movement_triggered"] == true),
                x == 3
            );
            moving = walked;
        }
    }
}

#[test]
fn steel_wind_does_not_repeat_attacks_on_the_first_target() {
    let mut state = scene("steel-wind-strike", 12, 20);
    for ids in [json!(["a"]), json!(["b", "a"]), json!(["b", "a", "c"])] {
        let n = ids.as_array().unwrap().len();
        let (after, events) =
            cast(&state, 5, json!({"target_ids":ids}), &[1, 16, 20][..n]).unwrap();
        let order: Vec<_> = events
            .iter()
            .filter(|e| e["event_type"] == "AttackResolved")
            .map(|e| e["target_ids"][0].clone())
            .collect();
        assert_eq!(json!(order), ids);
        assert_eq!(hp(&after, 0), if n == 1 { 150 } else { 90 });
        assert_eq!(hp(&after, 2), if n == 3 { 30 } else { 150 });
    }
    state["mechanics"]["conditions"]["b"] = json!([{"id":"invisible"}]);
    assert_eq!(
        cast(&state, 5, json!({"target_ids":["a","b"]}), &[])
            .unwrap_err()
            .code(),
        Some("SPELL_TARGET_REQUIRES_SIGHT")
    );
    assert_eq!(
        cast(
            &state,
            5,
            json!({"beam_target_ids":["a","a","a","a","a"]}),
            &[]
        )
        .unwrap_err()
        .code(),
        Some("INVALID_BEAM_TARGETS")
    );
}

fn repeat(id: &str, target: &str) -> Value {
    json!({"command_type":"UseCombatAction","command_id":"again","action_id":format!("{id}-repeat"),"target_id":target})
}

#[test]
fn witch_bolt_repeats_on_the_same_target_without_attack_or_upcast() {
    for slot in 1..=6 {
        let state = scene("witch-bolt", 12, 25);
        let (after, _) = cast(&state, slot, json!({}), &[16]).unwrap();
        assert_eq!(hp(&after, 0), 150 - 12 * slot);
        let later = next(&after);
        let (again, events) = execute(&later, repeat("witch-bolt", "a"), &[]).unwrap();
        assert_eq!(hp(&again, 0), 150 - 12 * slot - 12);
        assert!(events
            .iter()
            .all(|e| e["event_type"] != "ResourceSpent" && e["event_type"] != "AttackResolved"));
        assert!(execute(&again, repeat("witch-bolt", "a"), &[]).is_err());
        assert_eq!(
            execute(&later, repeat("witch-bolt", "b"), &[])
                .unwrap_err()
                .code(),
            Some("WITCH_BOLT_TARGET_MISMATCH")
        );
    }
}

#[test]
fn vampiric_touch_can_retry_a_miss_change_target_and_respects_healing_blocks() {
    for slot in 3..=6 {
        let mut state = scene("vampiric-touch", 12, 5);
        // Вторая доступная цель в соседней клетке к югу от героя.
        state["enemies"][2]["x"] = json!(1);
        let (after, _) = cast(&state, slot, json!({}), &[1]).unwrap();
        assert_eq!(after["players"][0]["hp"], 20);
        let later = next(&after);
        let (again, events) = execute(&later, repeat("vampiric-touch", "c"), &[16]).unwrap();
        assert_eq!(hp(&again, 2), 150 - 6 * slot);
        assert_eq!(again["players"][0]["hp"], 20 + 3 * slot);
        assert!(events.iter().all(|e| e["event_type"] != "ResourceSpent"));
        assert_eq!(execute(&later, repeat("vampiric-touch", "b"), &[]).unwrap_err().code(), Some("TARGET_OUT_OF_RANGE"));
        let mut blocked = state.clone();
        blocked["mechanics"]["conditions"]["hero"] = json!([{"id":"healing-blocked"}]);
        let (hit, _) = cast(&blocked, slot, json!({}), &[16]).unwrap();
        assert_eq!(hp(&hit, 0), 150 - 6 * slot);
        assert_eq!(hit["players"][0]["hp"], 20);
    }
}

#[test]
fn wind_strike_teleports_once_after_all_attacks_even_if_the_neighbor_was_missed() {
    let state = scene("steel-wind-strike", 12, 20);
    let fields = json!({"target_ids":["a","b"],"to":{"x":7,"y":1}});
    let (after, events) = cast(&state, 5, fields, &[16, 1]).unwrap();
    assert_eq!(hp(&after, 0), 90);
    assert_eq!(hp(&after, 1), 150);
    assert_eq!(after["mechanics"]["positions"]["hero"]["x"], 7);
    let actions: Vec<_> = events
        .iter()
        .filter_map(|e| e["event_type"].as_str())
        .filter(|kind| matches!(*kind, "AttackResolved" | "ActorMoved"))
        .collect();
    assert_eq!(actions, ["AttackResolved", "AttackResolved", "ActorMoved"]);
    let movement = events
        .iter()
        .find(|e| e["event_type"] == "ActorMoved")
        .unwrap();
    assert_eq!(movement["payload"]["teleport"], true);
    assert_eq!(movement["payload"]["movement_cost"], 0);
    for point in [
        json!({"x":9,"y":1}),
        json!({"x":6,"y":1}),
        json!({"x":5,"y":2}),
    ] {
        assert_eq!(
            cast(&state, 5, json!({"target_ids":["a","b"],"to":point}), &[])
                .unwrap_err()
                .code(),
            Some("INVALID_DESTINATION")
        );
    }
    let mut hidden = state.clone();
    hidden["scene"]["cells"][34]["revealed"] = json!(false);
    assert_eq!(
        cast(
            &hidden,
            5,
            json!({"target_ids":["a","b"],"to":{"x":7,"y":1}}),
            &[]
        )
        .unwrap_err()
        .code(),
        Some("TARGET_NOT_VISIBLE")
    );
}

#[test]
fn attacks_and_continuations_allow_creatures_on_either_side() {
    for (id, slot, feet, damage) in [("witch-bolt", 3, 20, 12), ("vampiric-touch", 4, 5, 24)] {
        let mut state = scene(id, 12, feet);
        let mut ally = state["enemies"][0].clone();
        ally["id"] = json!("ally");
        ally["character"] = json!("Тар");
        ally["characterClass"] = json!("fighter");
        state["players"].as_array_mut().unwrap().push(ally);
        state["partyMemberIds"] = json!(["hero", "ally"]);
        state["enemies"][0]["x"] = json!(11);
        let (after, _) = cast(&state, slot, json!({"target_ids":["ally"]}), &[16]).unwrap();
        let later = next(&after);
        let (again, _) = execute(&later, repeat(id, "ally"), &[16]).unwrap();
        assert_eq!(
            again["players"][1]["hp"],
            150 - if id == "witch-bolt" { 36 } else { 24 } - damage
        );
        let mut expired = later.clone();
        expired["mechanics"]["world_time"]["elapsed_minutes"] = json!(2);
        assert!(execute(&expired, repeat(id, "ally"), &[]).is_err());
    }
}
#[test]
fn produced_flame_burns_for_ten_minutes_or_until_dismissed_or_recast() {
    use sk_rules::spells::illumination::removes_night_penalty;
    let mut scene = scene("produce-flame", 11, 10);
    scene["mechanics"]["combat"] = json!({"active":false});
    let hold = json!({"command_type":"CastSpell","spell_id":"produce-flame","spell_option":"flame-hold","target_id":"hero"});
    let (lit, events) = execute(&scene, hold.clone(), &[]).unwrap();
    assert!(events
        .iter()
        .all(|e| e["event_type"] != "AttackResolved" && e["event_type"] != "CombatStarted"));
    assert!(removes_night_penalty(&lit, "hero"));
    assert!(removes_night_penalty(&lit, "a"));
    assert!(!removes_night_penalty(&lit, "b"));
    let active =
        |state: &Value| sk_core::game::condition_ids(state, "hero").contains("produce-flame");
    let advance = |state: &Value, amount: i64| {
        execute(state,json!({"command_type":"AdvanceTime","amount":amount,"unit":"minute","command_id":format!("time-{amount}")}),&[]).unwrap().0
    };
    let nine = advance(&lit, 9);
    assert!(active(&nine));
    assert!(!active(&advance(&nine, 1)));
    let (fresh, _) = execute(
        &nine,
        sk_core::js::spread(&hold, json!({"command_id":"recast"})),
        &[],
    )
    .unwrap();
    assert!(active(&advance(&fresh, 1)));
    assert_eq!(
        sk_core::game::conditions(&fresh, "hero")
            .iter()
            .filter(|e| e["id"] == "produce-flame")
            .count(),
        1
    );
    let dismiss = json!({"command_type":"UseCombatAction","command_id":"out","action_id":"dismiss-produced-flame"});
    let (dark, _) = execute(&fresh, dismiss.clone(), &[]).unwrap();
    assert!(!active(&dark));
    assert!(!removes_night_penalty(&dark, "hero"));
    assert!(execute(&dark, dismiss, &[]).is_err());
}

#[test]
fn throwing_held_fire_is_an_action_not_another_cast_and_spends_on_miss() {
    for (level, damage) in [(1, 8), (5, 16), (11, 24), (12, 24)] {
        let state = scene("produce-flame", level, 30);
        let hold = json!({"spell_option":"flame-hold","target_ids":["hero"]});
        let (after, _) = cast(&state, 0, hold, &[]).unwrap();
        let hurl = json!({"command_type":"UseCombatAction","action_id":"hurl-produced-flame","target_id":"a","command_id":"hurl"});
        assert!(execute(&after, hurl.clone(), &[]).is_err());
        let mut later = next(&after);
        let actions = sk_rules::derived::combat_actions(Some(&later), &later["players"][0]);
        for id in ["hurl-produced-flame", "dismiss-produced-flame"] {
            assert!(actions.as_array().unwrap().iter().any(|a| a["id"] == id));
        }
        later["mechanics"]["conditions"]["hero"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":"silenced"}));
        let distant = sk_core::js::spread(&hurl, json!({"target_id":"b"}));
        assert_eq!(
            execute(&later, distant, &[]).unwrap_err().code(),
            Some("TARGET_OUT_OF_RANGE")
        );
        for (roll, amount) in [(1, 0), (16, damage), (20, 2 * damage)] {
            let (thrown, events) = execute(&later, hurl.clone(), &[roll]).unwrap();
            assert_eq!(hp(&thrown, 0), 150 - amount);
            assert!(!sk_core::game::condition_ids(&thrown, "hero").contains("produce-flame"));
            assert!(events
                .iter()
                .all(|e| e["event_type"] != "ResourceSpent" && e["event_type"] != "SpellCast"));
            assert!(execute(&next(&thrown), hurl.clone(), &[]).is_err());
        }
    }
}
#[test]
fn ray_of_enfeeblement_repeat_checks_constitution_and_ends_only_on_success() {
    let state = scene("ray-of-enfeeblement", 12, 60);
    let (after, events) = cast(&state, 2, json!({}), &[16]).unwrap();
    assert!(has(&after, "enfeebled"));
    assert!(events.iter().all(
        |e| e["event_type"] != "SpellSavingThrowResolved" && e["event_type"] != "DamageApplied"
    ));
    let later = turn(&turn(&after, "TurnEnded", "hero"), "TurnStarted", "a");
    for save in [1, 20] {
        let (ended, events) = execute(
            &later,
            json!({"command_type":"EndTurn","command_id":"end","actor_id":"a"}),
            &[save],
        )
        .unwrap();
        let event = events
            .iter()
            .find(|e| e["event_type"] == "SpellSavingThrowResolved")
            .unwrap();
        assert_eq!(event["payload"]["ability"], "con");
        assert_eq!(event["payload"]["saved"], save == 20);
        assert_eq!(has(&ended, "enfeebled"), save == 1);
        assert_eq!(
            ended["mechanics"]["concentration"]["hero"].is_null(),
            save == 20
        );
    }
}

#[test]
fn regular_strength_weapon_damage_is_halved_but_dexterity_is_unchanged() {
    for ability in ["str", "dex"] {
        let mut state = scene("ray-of-enfeeblement", 5, 5);
        let dagger = sk_items::item_catalog::materialize_catalog_item(
            "srd_5_2_1:dagger",
            Some(&json!({"id":"knife","quantity":1,"equipped":true})),
        );
        state["players"][0]["inventory"] = json!([dagger]);
        state["players"][0]["abilities"][ability] = json!(18);
        let attack = json!({"command_type":"MakeAttack","item_id":"knife","attack_ability":ability,"target_id":"a"});
        let (ordinary, _) = execute(&state, attack.clone(), &[16]).unwrap();
        state["mechanics"]["conditions"]["hero"] =
            json!([{"id":"enfeebled","spell_id":"ray-of-enfeeblement"}]);
        let (weakened, _) = execute(&state, attack, &[16]).unwrap();
        assert_eq!(hp(&ordinary, 0), 142);
        assert_eq!(hp(&weakened, 0), if ability == "str" { 146 } else { 142 });
    }
}

#[test]
fn melee_spells_require_distinct_targets_before_normalization() {
    for (id, slot) in [("green-flame-blade", 0), ("steel-wind-strike", 5)] {
        let state = scene(id, 12, 5);
        assert_eq!(
            cast(&state, slot, json!({"target_ids":["a","a"]}), &[])
                .unwrap_err()
                .code(),
            Some("INVALID_SPELL_TARGETS")
        );
    }
}
#[test]
fn declining_enfeeblement_does_not_skip_other_saves_or_survive_the_turn() {
    let state = scene("ray-of-enfeeblement", 12, 20);
    let (after, _) = cast(&state, 2, json!({}), &[16]).unwrap();
    let mut later = turn(&turn(&after, "TurnEnded", "hero"), "TurnStarted", "a");
    later["mechanics"]["conditions"]["a"].as_array_mut().unwrap().push(json!({
        "id":"poisoned","spell_id":"other","repeat_save_timing":"turn-end","save_ability":"con","save_dc":12,
        "duration":"rounds:3","source_actor":"b","effect_id":"other:1"
    }));
    let (skipped,events)=execute(&later,json!({"command_type":"EndTurn","command_id":"decline","actor_id":"a","skip_enfeeblement_save":true}),&[20]).unwrap();
    assert!(events.iter().any(
        |e| e["event_type"] == "TurnEnded" && e["payload"]["skipped_enfeeblement_save"] == true
    ));
    assert!(has(&skipped, "enfeebled"));
    assert!(!has(&skipped, "poisoned"));
    let later = turn(&skipped, "TurnStarted", "a");
    let (saved, _) = execute(
        &later,
        json!({"command_type":"EndTurn","command_id":"retry","actor_id":"a"}),
        &[20],
    )
    .unwrap();
    assert!(!has(&saved, "enfeebled"));
}

#[test]
fn enfeeblement_applies_to_strength_weapon_cantrips_but_not_to_the_movement_trigger() {
    for ability in ["str", "dex"] {
        let mut state = scene("booming-blade", 5, 5);
        // У кинжала по умолчанию Ловкость. Для той же кости от Силы берём дубинку.
        if ability == "str" {
            state["players"][0]["inventory"][1] = sk_items::item_catalog::materialize_catalog_item(
                "srd_5_2_1:club",
                Some(&json!({"id":"club","quantity":1,"equipped":true})),
            );
        }
        state["players"][0]["abilities"][ability] = json!(18);
        state["mechanics"]["conditions"]["hero"] =
            json!([{"id":"enfeebled","spell_id":"ray-of-enfeeblement"}]);
        let (after, _) = cast(&state, 0, json!({}), &[16]).unwrap();
        assert_eq!(
            hp(&after, 0),
            if ability == "str" { 142 } else { 134 },
            "{ability}"
        );
        assert!(has(&after, "booming-blade-move:2d8"));
    }
}
