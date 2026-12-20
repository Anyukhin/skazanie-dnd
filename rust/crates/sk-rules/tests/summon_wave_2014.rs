//! Духи из TCE и FTD. Сотворение, журнал, позиция и ход призванного существа.
use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::outcome::Outcome;
use sk_rules::pause::Halt;
use sk_rules::replay::{apply_game_event, replay_events};
use sk_rules::resolve::api;

struct Rolls;
impl Rng for Rolls {
    fn randint(&mut self, _: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok(if maximum == 20 { 15 } else { maximum })
    }
}

fn encounter(id: &str, level: i64) -> Value {
    let class = match id {
        "summon-beast" | "conjure-animals" | "conjure-woodland-beings" => "druid",
        "summon-celestial" | "spiritual-weapon" => "cleric",
        _ => "wizard",
    };
    let cells: Vec<_> = (0..144)
        .map(|i| json!({"x":i%12, "y":i/12, "type":"floor", "revealed":true}))
        .collect();
    let economy = json!({"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0});
    let mut state = json!({
        "sessionCode":"SUMMON", "ruleset_id":"dnd_5e_2014",
        "enabled_house_rules":["skazanie:2014-preview-legacy-catalogs-v1"],
        "partyMemberIds":["caster"],
        "players":[{"id":"caster", "character":"Мира", "characterClass":class, "level":12, "x":1, "y":1,
            "hp":80, "maxHp":80, "armor":12, "speed":30, "proficiency":4,
            "abilities":{"str":10,"dex":12,"con":14,"int":18,"wis":18,"cha":18},
            "inventory":[{"id":"material","catalog_id":format!("srd_5_2_1:material-{id}-{level}00gp"),"quantity":1}],
            "knownSpellIds":[id], "preparedSpellIds":[id]}],
        "enemies":[{"id":"a","name":"Цель","hp":200,"maxHp":200,"armor":10,"speed":30,"alive":true,"x":4,"y":1}],
        "scene":{"turn":1, "cells":cells},
        "mechanics":{"resources":{"caster":{}},
            "combat":{"active":true,"round":1,"active_index":0,
                "initiative":[{"actor_id":"caster","total":20},{"actor_id":"a","total":10}],
                "action_economy":{"caster":economy, "a":economy}}}
    });
    for slot in 1..=6 {
        state["mechanics"]["resources"]["caster"][format!("spell_slots_{slot}")] =
            json!({"current":1,"max":1});
    }
    normalize_campaign_state(&state).unwrap()
}

fn run(state: &Value, command: Value) -> Result<Value, Halt> {
    let mut random = ServiceDice::new(DiceService::deterministic(Rolls, "spirits"));
    let context =
        Context::from_json(&json!({"serverAuthoritativeCombat":true,"allowedActorIds":["caster"]}));
    let mut uuids = sequence_uuids("spirits");
    let Outcome::Committed(result) =
        api::resolve_command(&command, state, &mut random, &context, &mut uuids)?
    else {
        panic!("неожиданное окно реакции");
    };
    replay_events(state, &result.events)
}

fn cast(id: &str, form: &str, slot: i64, x: i64) -> Value {
    json!({"command_type":"CastSpell","actor_id":"caster","spell_id":id,"spell_option":form,
        "slot_level":slot,"to":{"x":x,"y":1},"command_id":"spirit","server_authoritative":true})
}

#[test]
fn spirit_forms_are_controlled_by_caster_and_scale_with_slot() {
    for (id, level, forms, armor, hp) in [
        ("summon-beast", 2, "land air water", 17, 50),
        ("summon-undead", 3, "skeletal ghostly putrid", 17, 60),
        ("summon-shadowspawn", 3, "fury despair fear", 17, 80),
        ("summon-fey", 3, "fuming mirthful tricksy", 18, 60),
        ("summon-aberration", 4, "beholder slaad star-spawn", 17, 60),
        ("summon-construct", 4, "clay metal stone", 19, 70),
        ("summon-elemental", 4, "earth air water fire", 17, 70),
        (
            "summon-draconic-spirit",
            5,
            "chromatic gem metallic",
            20,
            60,
        ),
        ("summon-celestial", 5, "avenger defender", 17, 50),
        ("summon-fiend", 6, "demon devil yugoloth", 18, 50),
    ] {
        let start = encounter(id, level);
        for form in forms.split_whitespace() {
            let state =
                run(&start, cast(id, form, 6, 2)).unwrap_or_else(|e| panic!("{id}/{form}: {e:?}"));
            let actor = &state["actors"][0];
            assert_eq!(actor["spirit_form"], form, "{id}");
            match (id, form) {
                ("summon-draconic-spirit", _) => {
                    assert_eq!(actor["senses"]["blindsight_ft"], 30);
                    assert_eq!(actor["speed"], 60);
                }
                ("summon-undead", "ghostly") | ("summon-celestial", _) => {
                    assert_eq!(actor["speed"], 40)
                }
                _ => {}
            }
            assert_eq!(
                actor["hp"],
                hp + match form {
                    "air" if level == 2 => -10,
                    "skeletal" | "devil" => -10,
                    "yugoloth" => 10,
                    _ => 0,
                }
            );
            assert_eq!(
                actor["armor"],
                armor + if form == "defender" { 2 } else { 0 }
            );
            assert_eq!(actor["controllerId"], "caster");
            assert_eq!(actor["expires_at_seconds"], 3600);
            assert_eq!(actor["attack_profile"]["attack_modifier"], 8);
            assert_eq!(
                state["mechanics"]["combat"]["initiative"][1]["actor_id"],
                actor["id"]
            );
            assert_eq!(
                state["mechanics"]["resources"]["caster"]["spell_slots_6"]["current"],
                0
            );
            assert_eq!(
                sk_combat_content::combat_actions::weapon_attacks_per_action_for(Some(actor)),
                3.0
            );
        }
    }
}

#[test]
fn illegal_form_and_occupied_large_footprint_are_rejected() {
    let start = encounter("summon-celestial", 5);
    for (form, x, code) in [
        ("air", 2, "SPELL_OPTION_REQUIRED"),
        ("defender", 3, "INVALID_DESTINATION"),
    ] {
        assert!(
            matches!(run(&start,cast("summon-celestial",form,5,x)),Err(Halt::Rule(e)) if e.code==code)
        );
    }
}

#[test]
fn spirit_attacks_use_separate_rolls_and_share_one_action() {
    let start = encounter("summon-fey", 3);
    let state = run(&start, cast("summon-fey", "tricksy", 4, 3)).unwrap();
    let id = state["actors"][0]["id"].clone();
    let mut next = apply_game_event(
        &state,
        &json!({"event_type":"TurnStarted","actor_id":id,"target_ids":[id],"payload":{"active_index":1,"round":1}}),
    )
    .unwrap();
    for index in 1..=3 {
        let result = run(
            &next,
            json!({"command_type":"MakeAttack","actor_id":id,"target_id":"a","command_id":format!("hit-{index}"),"server_authoritative":true}),
        );
        if index == 3 {
            assert!(matches!(result,Err(Halt::Rule(e)) if e.code=="ACTION_SPENT"));
        } else {
            next = result.unwrap();
            assert_eq!(next["enemies"][0]["hp"], 200 - 19 * index);
        }
    }
}

#[test]
fn spirit_leaves_the_map_and_initiative_when_concentration_or_hp_end() {
    let start = encounter("summon-elemental", 4);
    let state = run(&start, cast("summon-elemental", "fire", 4, 2)).unwrap();
    let actor = &state["actors"][0];
    let id = actor["id"].as_str().unwrap();
    assert_eq!(actor["damage_immunities"], json!(["poison", "fire"]));
    assert_eq!(actor["attack_profile"]["damage_expression"], "1d10+8");
    assert_eq!(actor["attack_profile"]["damage_type"], "fire");
    assert_eq!(
        state["mechanics"]["concentration"]["caster"]["effect_id"],
        actor["sourceEffectId"]
    );
    for (event, who) in [
        ("ConcentrationEnded", "caster"),
        ("HitPointsReducedToZero", id),
    ] {
        let cleaned = apply_game_event(
            &state,
            &json!({
                "event_type":event,"actor_id":who,"target_ids":[who],
                "payload":{"effect_id":actor["sourceEffectId"],"summon_lifecycle_version":2}
            }),
        )
        .unwrap();
        assert!(sk_core::game::find_actor(&cleaned, id).is_none());
        assert!(cleaned["mechanics"]["positions"].get(id).is_none());
        assert_eq!(
            cleaned["mechanics"]["combat"]["initiative"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
    }
}

#[test]
fn groups_use_a_shared_initiative_and_preserve_the_current_turn() {
    for (id, level) in [("conjure-animals", 3), ("conjure-woodland-beings", 4)] {
        let mut start = encounter(id, level);
        start["players"][0]["inventory"] =
            json!([{"id":"focus","catalog_id":"srd_5_2_1:druidic-focus-mistletoe","quantity":1}]);
        start["mechanics"]["combat"]["initiative"][0]["total"] = json!(11);
        for (form, count) in [
            ("cr-quarter", 8),
            ("cr-half", 4),
            ("cr-one", 2),
            ("cr-two", 1),
        ] {
            for (slot, mult) in [(level, 1), (level + 2, 2)] {
                let mut cmd = cast(id, form, slot, 6);
                cmd["to"]["y"] = json!(6);
                let state =
                    run(&start, cmd).unwrap_or_else(|e| panic!("{id}/{form}/{slot}: {e:?}"));
                let actors = state["actors"].as_array().unwrap();
                assert_eq!(actors.len(), count * mult);
                let combat = &state["mechanics"]["combat"];
                assert_eq!(combat["active_index"], count * mult);
                assert_eq!(combat["initiative"][count * mult]["actor_id"], "caster");
                for (i, summon) in actors.iter().enumerate() {
                    assert_eq!(summon["turnRule"], "group-initiative");
                    assert_eq!(summon["ownerId"], "caster");
                    assert_eq!(combat["initiative"][i]["actor_id"], summon["id"]);
                    assert_eq!(
                        combat["initiative"][i]["total"],
                        combat["initiative"][0]["total"]
                    );
                    assert_eq!(summon["creature_type"], "fey");
                }
            }
        }
    }
}

#[test]
fn object_size_consumes_the_budget_and_sets_the_fixed_attack_bonus() {
    let start = encounter("animate-objects", 5);
    for (form, cost, hp, bonus) in [
        ("tiny", 1, 20, 8),
        ("small", 1, 25, 6),
        ("medium", 2, 40, 5),
        ("large", 4, 50, 6),
        ("huge", 8, 80, 8),
    ] {
        for (slot, budget) in [(5, 10), (6, 12)] {
            let mut cmd = cast("animate-objects", form, slot, 6);
            cmd["to"]["y"] = json!(6);
            let state = run(&start, cmd).unwrap();
            let actors = state["actors"].as_array().unwrap();
            assert_eq!(actors.len(), budget / cost);
            for summon in actors {
                assert_eq!(summon["hp"], hp);
                assert_eq!(summon["creature_type"], "construct");
                assert_eq!(summon["attack_profile"]["attack_modifier"], bonus);
                assert_eq!(summon["expires_at_seconds"], 60);
            }
        }
    }
}

#[test]
fn returning_to_combat_rolls_for_the_pack_once_and_preserves_pack_tactics() {
    let mut start = encounter("conjure-animals", 3);
    start["players"][0]["inventory"] =
        json!([{"id":"focus","catalog_id":"srd_5_2_1:druidic-focus-mistletoe","quantity":1}]);
    let mut state = run(&start, cast("conjure-animals", "cr-quarter", 3, 3)).unwrap();
    let pack = state["actors"].as_array().unwrap().clone();
    assert!(sk_rules::preview_attack::pack_tactics_for(
        &state,
        pack[0]["id"].as_str().unwrap(),
        "a",
        sk_rules::tactical_geometry::actor_point(&state, "a")
    ));
    state["mechanics"]["combat"] = json!({"active":false,"initiative":[]});
    let renewed = run(
        &state,
        json!({"command_type":"StartCombat","command_id":"another-fight","actor_id":"caster"}),
    )
    .unwrap();
    let order = renewed["mechanics"]["combat"]["initiative"]
        .as_array()
        .unwrap();
    for wolf in &pack {
        let entry = order
            .iter()
            .find(|row| row["actor_id"] == wolf["id"])
            .unwrap();
        assert_eq!(entry["total"], 17);
        if wolf["id"] != pack[0]["id"] {
            assert_eq!(entry["shared_with"], pack[0]["id"]);
        }
    }
}

#[test]
fn adjacent_hidden_cells_cannot_be_filled_by_the_rest_of_a_pack() {
    let mut start = encounter("conjure-animals", 3);
    for cell in start["scene"]["cells"].as_array_mut().unwrap() {
        cell["revealed"] = json!(cell["y"] == 1 && cell["x"].as_i64().unwrap() <= 3);
    }
    let result = run(&start, cast("conjure-animals", "cr-quarter", 3, 3));
    assert!(
        matches!(result,Err(Halt::Rule(ref e)) if e.code=="INVALID_DESTINATION"),
        "{:?}",
        result.err()
    );
}

#[test]
fn weapon_creation_and_repeat_share_the_owners_bonus_action() {
    let start = encounter("spiritual-weapon", 2);
    let mut command = cast("spiritual-weapon", "", 2, 3);
    command.as_object_mut().unwrap().remove("spell_option");
    let state = run(&start, command).unwrap();
    let id = state["actors"][0]["id"].clone();
    let end = json!({"command_type":"EndTurn","actor_id":"caster","command_id":"end","server_authoritative":true});
    let first = run(&state, end.clone()).unwrap();
    assert!(sk_rules::combat::weapons::opportunity_attack_profile(
        &first,
        Some(&first["actors"][0])
    )
    .unwrap()
    .is_none());
    let attack = json!({"command_type":"MakeAttack","actor_id":id,"target_id":"a","command_id":"strike","server_authoritative":true});
    let step = json!({"command_type":"MoveActor","actor_id":id,"to":{"x":2,"y":1},"command_id":"move","server_authoritative":true});
    assert!(
        matches!(run(&first,step.clone()),Err(Halt::Rule(e)) if e.code=="WEAPON_CREATION_MOVE")
    );
    let hit = run(&first, attack.clone()).unwrap();
    assert_eq!(hit["enemies"][0]["hp"], 188);
    let round = apply_game_event(
        &hit,
        &json!({"event_type":"TurnStarted","actor_id":"caster","target_ids":["caster"],"payload":{"active_index":0,"round":2}}),
    ).unwrap();
    let second = run(&round, end).unwrap();
    let mut spent = second.clone();
    spent["mechanics"]["combat"]["action_economy"]["caster"]["bonus_action"] = json!(false);
    for action in [attack.clone(), step.clone()] {
        assert!(matches!(run(&spent,action),Err(Halt::Rule(e)) if e.code=="BONUS_ACTION_SPENT"));
    }
    let direct = run(&second, attack.clone()).unwrap();
    assert_eq!(
        direct["mechanics"]["combat"]["action_economy"]["caster"]["bonus_action"],
        false
    );
    assert!(
        matches!(run(&direct,step.clone()),Err(Halt::Rule(e)) if e.code=="WEAPON_ATTACK_FINISHED")
    );
    let moved = run(&second, step).unwrap();
    assert_eq!(
        moved["mechanics"]["combat"]["action_economy"]["caster"]["bonus_action"],
        false
    );
    assert!(matches!(run(&moved,attack.clone()),Err(Halt::Rule(e)) if e.code=="TARGET_OUT_OF_RANGE"));
    let back = run(&moved,json!({"command_type":"MoveActor","actor_id":id,"to":{"x":3,"y":1},"command_id":"back","server_authoritative":true})).unwrap();
    let hit = run(&back, attack.clone()).unwrap();
    assert_eq!(hit["enemies"][0]["hp"], 176);
    assert!(matches!(run(&hit,attack),Err(Halt::Rule(e)) if e.code=="ACTION_SPENT"));
}

#[test]
fn idle_spirit_dodges_but_attacker_cannot_dodge() {
    let start = encounter("summon-beast", 2);
    let state = run(&start, cast("summon-beast", "land", 4, 3)).unwrap();
    let id = state["actors"][0]["id"].as_str().unwrap();
    let first = run(&state, json!({"command_type":"EndTurn","actor_id":"caster","command_id":"end","server_authoritative":true})).unwrap();
    let end = json!({"command_type":"EndTurn","actor_id":id,"command_id":"finish","server_authoritative":true});
    let idle = run(&first, end.clone()).unwrap();
    assert!(sk_core::game::has_condition(&idle, id, "dodging"));
    let attack = json!({"command_type":"MakeAttack","actor_id":id,"target_id":"a","command_id":"strike","server_authoritative":true});
    for (who, condition) in [("caster", "silenced"), (id, "deafened")] {
        let quiet = apply_game_event(&first, &json!({"event_type":"ConditionAdded","actor_id":"a","target_ids":[who],"payload":{"condition":condition}})).unwrap();
        assert!(
            matches!(run(&quiet,attack.clone()),Err(Halt::Rule(e)) if e.code=="SUMMON_ORDER_INAUDIBLE")
        );
        assert!(sk_core::game::has_condition(
            &run(&quiet, end.clone()).unwrap(),
            id,
            "dodging"
        ));
    }
    let active = run(&first, attack).unwrap();
    let done = run(&active, end).unwrap();
    assert!(!sk_core::game::has_condition(&done, id, "dodging"));
}

#[test]
fn slaad_regenerates_and_blocks_healing_until_its_next_turn() {
    let start = encounter("summon-aberration", 4);
    let mut state = run(&start, cast("summon-aberration", "slaad", 4, 3)).unwrap();
    state["actors"][0]["hp"] = json!(32);
    let id = state["actors"][0]["id"].as_str().unwrap();
    let first = run(&state, json!({"command_type":"EndTurn","actor_id":"caster","command_id":"end","server_authoritative":true})).unwrap();
    assert_eq!(first["actors"][0]["hp"], 37);
    let attack = json!({"command_type":"MakeAttack","actor_id":id,"target_id":"a","command_id":"strike","server_authoritative":true});
    let hit = run(&first, attack).unwrap();
    assert!(sk_core::game::has_condition(&hit, "a", "healing-blocked"));
    let next = apply_game_event(
        &hit,
        &json!({"event_type":"TurnStarted","actor_id":id,"target_ids":[id],"payload":{"active_index":1,"round":2}}),
    ).unwrap();
    assert!(!sk_core::game::has_condition(&next, "a", "healing-blocked"));
}

#[test]
fn airborne_beast_flies_out_of_reach_and_fury_hunts_frightened_targets() {
    let start = encounter("summon-beast", 2);
    for form in ["land", "air"] {
        let state = run(&start, cast("summon-beast", form, 2, 3)).unwrap();
        let actor = &state["actors"][0];
        assert_eq!(actor["speed"], if form == "air" { 60 } else { 30 });
        let threats = sk_rules::reactions::opportunity_attackers(
            &state,
            actor["id"].as_str().unwrap(),
            Some(&json!({"x":3,"y":1})),
            &[json!({"x":2,"y":1})],
        )
        .unwrap();
        assert_eq!(threats.is_empty(), form == "air");
    }
    let start = encounter("summon-shadowspawn", 3);
    for form in ["fury", "fear"] {
        let state = run(&start, cast("summon-shadowspawn", form, 3, 3)).unwrap();
        let fear = apply_game_event(&state, &json!({"event_type":"ConditionAdded","actor_id":"caster","target_ids":["a"],"payload":{"condition":"frightened"}})).unwrap();
        let id = state["actors"][0]["id"].as_str().unwrap();
        let shape =
            sk_rules::preview_attack::attack_swing_shape(&fear, id, "a", None, Default::default());
        assert_eq!(
            shape
                .advantage_sources
                .iter()
                .any(|source| source == "безумный ужас"),
            form == "fury"
        );
    }
}

#[test]
fn recast_replaces_only_the_same_casters_weapon() {
    let mut start = encounter("spiritual-weapon", 2);
    start["mechanics"]["combat"] = json!({"active":false,"initiative":[]});
    let mut first = cast("spiritual-weapon", "", 2, 3);
    first.as_object_mut().unwrap().remove("spell_option");
    let mut state = run(&start, first.clone()).unwrap();
    let mut other = state["actors"][0].clone();
    other["ownerId"] = json!("another");
    other["id"] = json!("other-weapon");
    other["x"] = json!(7);
    state["actors"].as_array_mut().unwrap().push(other);
    first["command_id"] = json!("recast");
    first["slot_level"] = json!(4);
    first["to"]["x"] = json!(5);
    let next = run(&state, first).unwrap();
    let actors = next["actors"].as_array().unwrap();
    assert_eq!(actors.len(), 2);
    assert_eq!(actors[0]["id"], "other-weapon");
    assert_eq!(actors[1]["attack_profile"]["damage_expression"], "2d8+4");
    assert_eq!(actors[1]["ownerId"], "caster");
}

#[test]
fn hound_remains_at_one_hundred_feet_and_disappears_beyond_it() {
    let id = "mordenkainen-s-faithful-hound";
    let mut start = encounter(id, 4);
    start["mechanics"]["combat"] = json!({"active":false,"initiative":[]});
    start["scene"]["cells"] = Value::Array(
        (0..90)
            .map(|i| json!({"x":i%30,"y":i/30,"type":"floor","revealed":true}))
            .collect(),
    );
    start["players"][0]["inventory"] =
        json!([{"id":"focus","catalog_id":"srd_5_2_1:arcane-focus-orb","quantity":1}]);
    let mut command = cast(id, "", 4, 2);
    command.as_object_mut().unwrap().remove("spell_option");
    let mut state = run(&start, command).unwrap();
    state["mechanics"]["positions"]["caster"] = json!({"x":21,"y":1});
    state["players"][0]["x"] = json!(21);
    for x in [22, 23] {
        state = run(
            &state,
            json!({"command_type":"MoveActor","actor_id":"caster","to":{"x":x,"y":1},"command_id":format!("walk-{x}"),"server_authoritative":true}),
        )
        .unwrap();
        assert_eq!(
            state["actors"].as_array().unwrap().len(),
            if x == 22 { 1 } else { 0 }
        );
    }
}
