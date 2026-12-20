//! PHB 2014, главы 9–11. Ожидания заданы по книге независимо от каталога.
//! Первая кость урона даёт на единицу меньше максимума для проверки округления.
use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;

use sk_rules::pause::Halt;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct Rolls {
    saves: std::vec::IntoIter<i64>,
    first: bool,
}
impl Rng for Rolls {
    fn randint(&mut self, _: i64, maximum: i64) -> Result<i64, DiceError> {
        if maximum == 20 {
            return Ok(self.saves.next().expect("лишний спасбросок"));
        }
        Ok(maximum - i64::from(std::mem::take(&mut self.first)))
    }
}

fn scene(id: &str, level: i64) -> Value {
    let player = |name: &str| {
        json!({"id":name,"character":name,"characterClass":"wizard","level":12,"x":1,"y":2,
        "hp":120,"maxHp":120,"armor":12,"speed":30,"proficiency":4,
        "abilities":{"str":10,"dex":10,"con":12,"int":18,"wis":18,"cha":18},
        "inventory":[{"id":"bag","catalog_id":"srd_5_2_1:component-pouch","quantity":1},
        {"id":"pearl","catalog_id":"srd_5_2_1:material-circle-of-death-500gp","quantity":1}],
        "knownSpellIds":[id],"preparedSpellIds":[id]})
    };
    let point =
        |x: i64| json!({"x":1,"y":2,"world":{"x":x,"z":400,"location_id":"astohan-mittlayd"}});
    json!({
        "sessionCode":"AREA", "ruleset_id":"dnd_5e_2014",
        "partyMemberIds":["caster","near","far"], "players":[player("caster"),player("near"),player("far")],
        "scene":{"turn":1,"location_id":"astohan-mittlayd","cells":[{"x":1,"y":2,"type":"floor","revealed":true}]},
        "mechanics":{"positions":{"caster":point(800),"near":point(801),"far":point(845)},
            "resources":{"caster":{(format!("spell_slots_{level}")):{"current":1,"max":1}}},
            "combat":{"active":false}}})
}

fn cast(
    state: &Value,
    fields: Value,
    owners: Value,
    saves: &[i64],
) -> Result<(Value, Vec<Value>), Halt> {
    cast_at(state, fields, owners, saves, None)
}

fn cast_at(
    state: &Value,
    fields: Value,
    owners: Value,
    saves: &[i64],
    now: Option<i64>,
) -> Result<(Value, Vec<Value>), Halt> {
    let initial = normalize_campaign_state(state)?;
    let cmd = if fields["command_type"] == "UseCombatAction" {
        fields
    } else {
        sk_core::js::spread(
            &json!({"command_type":"CastSpell","actor_id":"caster","spell_id":state["players"][0]["knownSpellIds"][0],
        "command_id":"world-spell","server_authoritative":true,"world_to":{"x":800,"z":400}}),
            fields,
        )
    };
    let mut dice = ServiceDice::new(DiceService::deterministic(
        Rolls {
            saves: saves.to_vec().into_iter(),
            first: true,
        },
        "area",
    ));
    let ctx = Context::from_json(
        &json!({"serverAuthoritativeCombat":true,"allowedActorIds":[cmd["actor_id"]], "spellConsentActors":owners,"scenarioTreatyNow":now}),
    );
    let mut uuids = sequence_uuids("area");
    let outcome = api::resolve_command(&cmd, &initial, &mut dice, &ctx, &mut uuids)?;
    let result = outcome.resolved();
    let after = replay_events(&initial, &result.events)?;
    let history: Vec<Value> =
        serde_json::from_slice(&serde_json::to_vec(&result.events).unwrap()).unwrap();
    assert_eq!(after, replay_events(&initial, &history)?);
    Ok((after, history))
}

#[test]
fn shared_roll_world_targets_and_history() {
    for (id, level, damage, radius) in [
        ("fireball", 3, 47, 20),
        ("shatter", 2, 23, 10),
        ("circle-of-death", 6, 47, 60),
    ] {
        let start = scene(id, level);
        let (after, history) =
            cast(&start, json!({}), json!([]), &[1, 20]).unwrap_or_else(|e| panic!("{id}: {e:?}"));
        assert_eq!(after["players"][0]["hp"], 120 - damage);
        assert_eq!(after["players"][1]["hp"], 120 - damage / 2);
        assert_eq!(after["players"][2]["hp"], 120);
        assert_eq!(
            after["mechanics"]["resources"]["caster"][format!("spell_slots_{level}")]["current"],
            0
        );
        let spell = history
            .iter()
            .find(|e| e["event_type"] == "SpellCast")
            .unwrap();
        assert_eq!(spell["payload"]["world_cast"], true);
        assert_eq!(spell["payload"]["world_from"]["floor"], 0);
        assert_eq!(
            spell["payload"]["world_to"]["location_id"],
            "astohan-mittlayd"
        );
        assert_eq!(spell["payload"]["radius_feet"], radius);
        assert!(spell["payload"].get("to").is_none());
        assert_ne!(after["mechanics"]["combat"]["active"], true);
        assert!(after["battleLog"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["worldCast"] == true
                && e["radiusFeet"] == radius
                && e["worldTo"] == spell["payload"]["world_to"]));
    }
}

#[test]
fn empty_point_is_valid_but_forgery_is_not() {
    let start = scene("fireball", 3);
    let (after, events) = cast(
        &start,
        json!({"world_to":{"x":810,"z":400}}),
        json!([]),
        &[],
    )
    .unwrap();
    assert!(!events.iter().any(|e| e["event_type"] == "DamageApplied"));
    assert_eq!(
        after["mechanics"]["resources"]["caster"]["spell_slots_3"]["current"],
        0
    );
    for (extra, code) in [
        (json!({"to":{"x":1,"y":2}}), "INVALID_WORLD_POINT"),
        (json!({"target_ids":["near"]}), "INVALID_WORLD_POINT"),
        (
            json!({"world_to":{"x":800,"z":400,"floor":1}}),
            "WORLD_POINT_BLOCKED",
        ),
        (
            json!({"world_to":{"x":900,"z":400}}),
            "WORLD_POINT_OUT_OF_RANGE",
        ),
        (
            json!({"world_to":{"x":800,"z":400,"location_id":"astohan-mittlayd"}}),
            "INVALID_WORLD_POINT",
        ),
    ] {
        assert_eq!(
            cast(&start, extra, json!([]), &[]).unwrap_err().code(),
            Some(code)
        );
    }
    let mut turn = start.clone();
    turn["mechanics"]["world_turns"] = json!({"actor_id":"near"});
    assert_eq!(
        cast(&turn, json!({}), json!([]), &[]).unwrap_err().code(),
        Some("NOT_WORLD_TURN")
    );
    let mut combat = start.clone();
    combat["mechanics"]["combat"] =
        json!({"active":true,"initiative":[{"actor_id":"caster"}],"active_index":0});
    assert_eq!(
        cast(&combat, json!({}), json!([]), &[]).unwrap_err().code(),
        Some("WORLD_CAST_IN_COMBAT")
    );
}

#[test]
fn ask_before_spending() {
    let start = scene("fireball", 3);
    let (after, events) = cast(&start, json!({}), json!(["near", "far"]), &[]).unwrap();
    assert_eq!(
        after["mechanics"]["resources"]["caster"]["spell_slots_3"]["current"],
        1
    );
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "ReactionWindowOpened" && e["payload"]["actor_id"] == "near"));
    assert!(!events.iter().any(|e| e["event_type"] == "SpellCast"));

    let answer = |action: &str| {
        json!({"command_type":"UseCombatAction","actor_id":"near","command_id":"response",
        "reaction_window_id":after["mechanics"]["combat"]["reaction_window"]["id"],"action_id":action})
    };
    let (declined, _) = cast(&after, answer("decline-reaction"), json!([]), &[]).unwrap();
    assert_eq!(
        declined["mechanics"]["resources"]["caster"]["spell_slots_3"]["current"],
        1
    );
    let (accepted, history) = cast(&after, answer("accept-spell"), json!([]), &[1, 20]).unwrap();
    assert_eq!(
        accepted["mechanics"]["resources"]["caster"]["spell_slots_3"]["current"],
        0
    );
    assert_eq!(
        history
            .iter()
            .filter(|e| e["event_type"] == "SpellCast")
            .count(),
        1
    );
    assert_eq!(accepted["players"][1]["hp"], 97);
}
#[test]
fn availability_and_components_are_checked_before_dice() {
    let mut state = scene("fireball", 3);
    state["players"][0]["preparedSpellIds"] = json!([]);
    assert_eq!(
        cast(&state, json!({}), json!([]), &[]).unwrap_err().code(),
        Some("SPELL_NOT_AVAILABLE")
    );
    let mut state = scene("circle-of-death", 6);
    state["players"][0]["inventory"] = json!([]);
    assert_eq!(
        cast(&state, json!({}), json!([]), &[]).unwrap_err().code(),
        Some("SPELL_MATERIAL_COMPONENT_REQUIRED")
    );
    let state = scene("ice-storm", 4);
    assert_eq!(
        cast(&state, json!({}), json!([]), &[]).unwrap_err().code(),
        Some("WORLD_CAST_UNAVAILABLE")
    );
    let mut state = scene("fireball", 3);
    state["mechanics"]["resources"]["caster"]["spell_slots_3"]["current"] = json!(0);
    assert_eq!(
        cast(&state, json!({"slot_level":3}), json!([]), &[])
            .unwrap_err()
            .code(),
        Some("INSUFFICIENT_RESOURCE")
    );
}

#[test]
fn only_visible_living_enemies_with_world_positions_join_combat() {
    let mut state = scene("shatter", 2);
    let enemy = |name: &str| json!({"id":name,"name":name,"x":1,"y":2,"hp":100,"maxHp":100,"alive":true,"abilities":{"con":10}});
    state["enemies"] = json!([enemy("visible"), enemy("missing"), enemy("hidden")]);
    state["enemies"][2]["hidden"] = json!(true);
    for id in ["visible", "hidden"] {
        state["mechanics"]["positions"][id] =
            json!({"x":1,"y":2,"world":{"x":810,"z":400,"location_id":"astohan-mittlayd"}});
    }
    let (after, history) = cast(
        &state,
        json!({"world_to":{"x":810,"z":400}}),
        json!([]),
        &[1; 16],
    )
    .unwrap();
    assert_eq!(after["enemies"].as_array().unwrap().len(), 1);
    assert_eq!(after["enemies"][0]["id"], "visible");
    assert_eq!(after["enemies"][0]["hp"], 77);
    assert!(history.iter().any(|e| e["event_type"] == "CombatStarted"));
    let mut battle = after;
    battle["enemies"][0]["hp"] = json!(17);
    battle["enemies"][0]["armor"] = json!(16);
    battle["enemies"][0]["charges"] = json!({"remaining":1});
    let command = json!({"command_type":"EndCombat","command_id":"leave",
        "actor_id":battle["mechanics"]["combat"]["initiative"][0]["actor_id"],
        "reason":"party_retreated","expected_state_version":battle["state_version"]});
    let context = Context::from_json(
        &json!({"isAdmin":true,"isDirector":true,"serverAuthoritativeCombat":true}),
    );
    let mut dice = ServiceDice::new(DiceService::deterministic(
        Rolls {
            saves: vec![1; 16].into_iter(),
            first: true,
        },
        "leave",
    ));
    let ended = api::resolve_command(
        &command,
        &battle,
        &mut dice,
        &context,
        &mut sequence_uuids("leave"),
    )
    .unwrap();
    let city = replay_events(&battle, &ended.resolved().events).unwrap();
    assert_eq!(city["enemies"][0]["hp"], 17);
    assert_eq!(city["enemies"][0]["armor"], 16);
    assert_eq!(city["enemies"][0]["charges"]["remaining"], 1);
    assert_eq!(city["enemies"][1]["hp"], 100);
    assert_eq!(city["enemies"][2]["hidden"], true);
    assert_eq!(
        city["mechanics"]["positions"]["visible"]["world"],
        state["mechanics"]["positions"]["visible"]["world"]
    );
}
#[test]
fn blast_kills_residents_once_and_records_only_living_witnesses() {
    let mut state = scene("fireball", 3);
    let city = "astohan-stormberg";
    state["scene"]["location_id"] = json!(city);
    state["scene"]["location"] = json!("Штормберг");
    state["worldMap"] =
        json!({"currentLocationId":city,"locations":[{"id":city,"regionId":"shore"}]});
    state["mechanics"]["positions"]["caster"]["world"] =
        json!({"x":1099.5,"z":215,"location_id":city});
    let (after, events) = cast(
        &state,
        json!({"world_to":{"x":1099.5,"z":212.86}}),
        json!([]),
        &[1; 128],
    )
    .unwrap();
    let hits: Vec<_> = events
        .iter()
        .filter(|e| e["event_type"] == "ResidentDamaged")
        .collect();
    assert!(hits.len() >= 2);
    assert_eq!(
        events
            .iter()
            .filter(|e| e["event_type"] == "NpcSavingThrowResolved")
            .count(),
        hits.len()
    );
    assert_eq!(
        events
            .iter()
            .filter(|e| e["event_type"] == "DieRolled"
                && e["payload"]["purpose"] == "spell_damage:fireball")
            .count(),
        1
    );
    let log = after["battleLog"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["worldCast"] == true)
        .unwrap();
    assert_eq!(after["mechanics"]["world_scorches"][0]["id"], log["id"]);
    assert!(log["worldHits"].as_array().unwrap().len() >= 2);
    for hit in hits {
        let p = &hit["payload"];
        let id = p["target_id"].as_str().unwrap();
        assert_eq!(p["amount"], 47);
        assert_eq!(
            after["mechanics"]["resident_vitals"][id]["hp"],
            p["hp_after"]
        );
        if p["dead"] == true {
            assert!(events
                .iter()
                .filter(|e| e["event_type"] == "NpcAssaulted")
                .all(|e| !e["payload"]["witness_ids"]
                    .as_array()
                    .unwrap()
                    .contains(&p["target_id"])));
        }
    }
    for name in ["Водонос Нильс", "Водоноска Фрида"] {
        let assault = events
            .iter()
            .find(|e| e["event_type"] == "NpcAssaulted" && e["payload"]["npc_name"] == name)
            .unwrap_or_else(|| panic!("{name}"));
        assert_eq!(assault["payload"]["law_actor_id"], "caster");
        assert_eq!(assault["visibility"], "specific_player");
    }
}
#[test]
fn guarded_hostility_rejects_the_whole_area_before_dice() {
    let mut state = scene("fireball", 3);
    state["campaignConcept"] = json!({"campaign_mode":"adventure","arc":{"version":"skazanie:scenario-arc-v1","scenario_id":"astohan-dragon-hunt","scenario_version":1}});
    state["enemies"] = json!([{"id":"astohan-ares","x":1,"y":2,"hp":100,"alive":true}]);
    state["mechanics"]["positions"]["astohan-ares"] =
        json!({"x":1,"y":2,"world":{"x":800,"z":400,"location_id":"astohan-mittlayd"}});
    assert_eq!(
        cast(&state, json!({}), json!([]), &[]).unwrap_err().code(),
        Some("SCENARIO_HOSTILITY_CONFIRMATION_REQUIRED")
    );
}

#[test]
fn successful_resident_saves_halve_the_shared_damage() {
    for (spell, level, half, ability) in [
        ("shatter", 2, 11, "con"),
        ("circle-of-death", 6, 23, "con"),
        ("fireball", 3, 23, "dex"),
    ] {
        let mut state = scene(spell, level);
        let city = "astohan-stormberg";
        state["scene"]["location_id"] = json!(city);
        state["mechanics"]["positions"]["caster"]["world"] =
            json!({"x":1099.5,"z":215,"location_id":city});
        let (after, history) = cast(
            &state,
            json!({"world_to":{"x":1099.5,"z":212.86}}),
            json!([]),
            &[20; 128],
        )
        .unwrap();
        let hits: Vec<_> = history
            .iter()
            .filter(|e| e["event_type"] == "ResidentDamaged")
            .collect();
        assert!(!hits.is_empty(), "{spell}");
        for hit in hits {
            assert_eq!(hit["payload"]["amount"], half, "{spell}");
            let save = history
                .iter()
                .find(|e| {
                    e["event_type"] == "NpcSavingThrowResolved"
                        && e["payload"]["npc_id"] == hit["payload"]["target_id"]
                })
                .unwrap();
            assert_eq!(save["payload"]["saved"], true);
            assert_eq!(save["payload"]["ability"], ability);
        }
        assert_eq!(
            after["mechanics"]["world_scorches"].is_array(),
            spell == "fireball"
        );
    }
}

#[test]
fn upcast_and_second_request_use_the_same_real_slot_pool() {
    let state = scene("fireball", 4);
    let extra =
        json!({"slot_level":4, "world_aim":{"x":845,"z":400,"location_id":"astohan-mittlayd"}});
    let (after, history) = cast(&state, extra.clone(), json!([]), &[1, 20]).unwrap();
    assert_eq!(after["players"][0]["hp"], 67);
    assert_eq!(after["players"][1]["hp"], 94);
    assert_eq!(after["players"][2]["hp"], 120);
    assert_eq!(
        history
            .iter()
            .filter(|e| e["event_type"] == "ResourceSpent")
            .count(),
        1
    );
    let second = sk_core::js::spread(&extra, json!({"command_id":"another-cast"}));
    assert_eq!(
        cast(&after, second, json!([]), &[]).unwrap_err().code(),
        Some("INSUFFICIENT_RESOURCE")
    );
}

#[test]
fn world_spell_consent_keeps_the_patrol_instant_across_replay() {
    let mut state = scene("fireball", 3);
    let city = "astohan-stormberg";
    state["scene"]["location_id"] = json!(city);
    state["scene"]["location"] = json!("Штормберг");
    state["worldMap"] =
        json!({"currentLocationId":city,"locations":[{"id":city,"regionId":"shore"}]});
    for (actor, x) in [("caster", 1099.5), ("near", 1099.0)] {
        state["mechanics"]["positions"][actor]["world"] = json!({"x":x,"z":215,"location_id":city});
    }
    let aim = json!({"world_to":{"x":1099.5,"z":212.86}});
    let launch = 1_800_000_000_000;
    let later = launch + 12_000;
    let (waiting, before) =
        cast_at(&state, aim.clone(), json!(["near"]), &[], Some(launch)).unwrap();
    let window = &waiting["mechanics"]["combat"]["reaction_window"];
    assert_eq!(window["trigger"], "spell-consent");
    assert_eq!(window["pending_execution"]["resident_time_ms"], launch);
    assert!(!before.iter().any(|e| matches!(
        e["event_type"].as_str(),
        Some("DieRolled" | "ResidentDamaged" | "SpellCast")
    )));
    let answer = json!({"command_type":"UseCombatAction","actor_id":"near","command_id":"response",
        "reaction_window_id":window["id"],"action_id":"accept-spell"});
    let (_, resumed) = cast_at(&waiting, answer, json!([]), &[1; 128], Some(later)).unwrap();
    let (_, direct) = cast_at(&state, aim.clone(), json!([]), &[1; 128], Some(launch)).unwrap();
    let (_, fresh) = cast_at(&state, aim, json!([]), &[1; 128], Some(later)).unwrap();
    let hits = |events: &[Value]| {
        events
            .iter()
            .filter(|e| e["event_type"] == "ResidentDamaged")
            .map(|e| json!([e["payload"]["target_id"], e["payload"]["world"]]))
            .collect::<Vec<_>>()
    };
    assert_eq!(hits(&resumed), hits(&direct));
    assert_ne!(hits(&resumed), hits(&fresh));
    assert_eq!(
        resumed
            .iter()
            .filter(|e| e["event_type"] == "SpellCast")
            .count(),
        1
    );
    assert_eq!(
        resumed
            .iter()
            .filter(|e| e["event_type"] == "DieRolled"
                && e["payload"]["purpose"] == "spell_damage:fireball")
            .count(),
        1
    );
}
