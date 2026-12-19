//! Прорицание PHB 2014 через команду, события и повтор журнала без модели.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct Minimum;

impl Rng for Minimum {
    fn randint(&mut self, minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        Ok(minimum)
    }
}

fn library(class: &str, spells: &[&str]) -> Value {
    let pouch = sk_items::item_catalog::materialize_catalog_item("srd_5_2_1:component-pouch", Some(&json!({ "id": "pouch", "quantity": 1 })));
    let cells: Vec<Value> = (0..36).map(|i| json!({"x": i % 12, "y": i / 12, "type": "floor", "revealed": true})).collect();
    json!({
        "sessionCode": "DIVINE", "campaign": "Библиотека", "partyMemberIds": ["mira", "boren"], "activePlayerId": "mira",
        "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0", "engine_mode": "enforce",
        "players": [
            {"id":"mira", "character":"Мира", "characterClass": class, "hp":18, "maxHp":18, "level":3, "speed":30, "proficiency":2,
             "abilities":{"wis":16,"int":16,"cha":16}, "knownSpellIds":spells, "preparedSpellIds":spells, "inventory":[pouch], "x":1, "y":1},
            {"id":"boren", "character":"Борен", "characterClass":"fighter", "hp":9, "maxHp":18, "level":3, "x":3, "y":1}
        ],
        "enemies": [],
        "scene":{"title":"Библиотека", "location":"Библиотека", "turn":1, "cells":cells},
        "mechanics":{"resources":{"mira":{"spell_slots_1":{"current":4,"max":4},"spell_slots_2":{"current":2,"max":2}}}}
    })
}

fn cast(spell: &str) -> Value {
    json!({"command_type":"CastSpell", "command_id":format!("cast-{spell}"), "actor_id":"mira", "spell_id":spell, "server_authoritative":true})
}

fn execute(state: &Value, command: &Value) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(Minimum, "divination"));
    let mut uuid = sequence_uuids("divination");
    let context = Context::from_json(&json!({"allowedActorIds":["mira"], "serverAuthoritativeCombat":true}));
    match api::resolve_command(command, state, &mut dice, &context, &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => panic!("ожидалось завершённое действие"),
        Err(error) => Err(error.code().unwrap_or_default().into()),
    }
}

fn apply(state: &Value, command: &Value) -> Value {
    let events = execute(state, command).unwrap_or_else(|code| panic!("{command}: {code}"));
    replay_events(state, &events).expect("повтор журнала")
}

fn advance(state: &Value, minutes: u32) -> Value {
    apply(state, &json!({"command_type":"AdvanceTime", "command_id":format!("tick-{minutes}"), "actor_id":"mira", "amount":minutes, "unit":"minute", "server_authoritative":true}))
}

fn active(state: &Value, id: &str) -> bool {
    sk_core::game::conditions(state, "mira").iter().any(|entry| entry["id"] == id)
}

#[test]
fn ritual_duration_starts_after_casting_and_focus_ends_on_expiry() {
    for (class, spell, duration) in [("wizard", "detect-magic", 10), ("wizard", "comprehend-languages", 60), ("cleric", "detect-poison-and-disease", 10)] {
        let state = library(class, &[spell]);
        let mut ritual = cast(spell);
        ritual["as_ritual"] = json!(true);
        let after = apply(&state, &ritual);
        assert_eq!(after["mechanics"]["world_time"]["elapsed_minutes"], 10);
        assert_eq!(after["mechanics"]["resources"]["mira"]["spell_slots_1"]["current"], 4);
        let before_expiry = advance(&after, duration - 1);
        assert!(active(&before_expiry, spell), "{spell}");
        assert_eq!(before_expiry["mechanics"]["concentration"]["mira"].is_object(), spell != "comprehend-languages");
        let expired = advance(&before_expiry, 1);
        assert!(!active(&expired, spell), "{spell}");
        assert!(expired["mechanics"]["concentration"]["mira"].is_null(), "{spell}");
    }
}

#[test]
fn sight_reveals_an_invisible_target_to_the_caster_until_expiry_but_cannot_overcome_blindness() {
    let mut state = library("bard", &["see-invisibility", "healing-word"]);
    state["mechanics"]["conditions"] = json!({"boren":[{"id":"invisible","duration":null}]});
    let mut heal = cast("healing-word");
    heal["target_id"] = json!("boren");
    assert_eq!(execute(&state, &heal).unwrap_err(), "SPELL_TARGET_REQUIRES_SIGHT");
    let sight = cast("see-invisibility");
    let mut denied = sight.clone();
    denied["actor_id"] = json!("boren");
    assert!(execute(&state, &denied).is_err());
    let after = apply(&state, &sight);
    assert_eq!(after["mechanics"]["resources"]["mira"]["spell_slots_2"]["current"], 1);
    let before_expiry = advance(&after, 59);
    let healed = apply(&before_expiry, &heal);
    assert!(healed["players"][1]["hp"].as_i64().unwrap() > 9);
    assert_eq!(healed["mechanics"]["conditions"]["boren"][0]["id"], "invisible");
    let mut blind = before_expiry.clone();
    blind["mechanics"]["conditions"]["mira"].as_array_mut().unwrap().push(json!({"id":"blinded","duration":null}));
    assert_eq!(execute(&blind, &heal).unwrap_err(), "SPELL_TARGET_REQUIRES_SIGHT");
    assert_eq!(execute(&advance(&before_expiry, 1), &heal).unwrap_err(), "SPELL_TARGET_REQUIRES_SIGHT");
    state["ruleset_id"] = json!("srd_5_2_1");
    state.as_object_mut().unwrap().remove("ruleset_version");
    assert_eq!(execute(&state, &sight).unwrap_err(), "MECHANICS_NOT_VERIFIED");
}

#[test]
fn detection_follows_the_caster_without_publishing_a_hidden_creature_or_opening_the_map() {
    let mut state = library("cleric", &["detect-evil-and-good", "detect-poison-and-disease"]);
    state["enemies"] = json!([
        {"id":"secret-wight","name":"Секрет","creature_type":"undead","hp":18,"maxHp":18,"x":7,"y":1},
        {"id":"distant","creature_type":"fiend","hp":18,"maxHp":18,"x":8,"y":1},
        {"id":"ordinary","creature_type":"humanoid","hp":18,"maxHp":18,"x":2,"y":1}
    ]);
    state["scene"]["cells"][19]["revealed"] = json!(false);
    state["mechanics"]["conditions"] = json!({"boren":[{"id":"poisoned","duration":null}]});
    let events = execute(&state, &cast("detect-evil-and-good")).expect("обнаружение");
    assert!(!serde_json::to_string(&events).unwrap().contains("secret-wight"));
    let after = replay_events(&state, &events).unwrap();
    assert_eq!(after["scene"]["cells"][19]["revealed"], false);
    assert!(sk_rules::spells::senses::detection_for(&after, "boren").is_none());
    let report = sk_rules::spells::senses::detection_for(&after, "mira").unwrap();
    assert_eq!(report["signals"], json!([{"kind":"undead", "x":7, "y":1}]));
    let mut wall = after.clone();
    wall["scene"]["cells"][17]["type"] = json!("wall");
    assert_eq!(sk_rules::spells::senses::detection_for(&wall, "mira").unwrap()["signals"], json!([]));
    let mut ritual = cast("detect-poison-and-disease");
    ritual["as_ritual"] = json!(true);
    let events = execute(&after, &ritual).expect("смена концентрации");
    assert_eq!(events.iter().filter(|event| event["event_type"] == "ConcentrationEnded").count(), 1);
    let switched = replay_events(&after, &events).unwrap();
    assert!(!active(&switched, "detect-evil-and-good"));
    assert_eq!(sk_rules::spells::senses::detection_for(&switched, "mira").unwrap()["signals"], json!([{"kind":"poisoned", "x":3, "y":1}]));
    assert!(sk_rules::spells::senses::detection_for(&advance(&switched, 10), "mira").is_none());
}

#[test]
fn invisible_threat_provokes_only_for_an_observer_who_sees_it() {
    let mut state = apply(&library("wizard", &["see-invisibility"]), &cast("see-invisibility"));
    state["enemies"] = json!([{"id":"spy", "name":"Разведчик", "hp":12, "maxHp":12, "alive":true, "x":2, "y":1, "abilities":{"dex":20}}]);
    state["mechanics"]["positions"]["spy"] = json!({"x":2,"y":1});
    state["mechanics"]["conditions"]["spy"] = json!([{"id":"invisible","duration":null}]);
    state["mechanics"]["combat"] = json!({
        "active":true,"round":1,"active_index":0,
        "initiative":[{"actor_id":"spy","total":19},{"actor_id":"boren","total":15},{"actor_id":"mira","total":11}],
        "action_economy":{"mira":{"reaction":true},"boren":{"reaction":true}}
    });
    let reactors = |state: &Value| {
        sk_rules::reactions::opportunity_attackers(state, "spy", Some(&json!({"x":2,"y":1})), &[json!({"x":6,"y":1})])
            .expect("проверка реакции").iter().map(sk_core::game::actor_id).collect::<Vec<_>>()
    };
    assert_eq!(reactors(&state), ["mira"]);
    assert_eq!(sk_rules::checks::saves::surprised_participants(&state, &["mira".into(),"boren".into()], &["spy".into()]), ["boren"]);
    state["mechanics"]["conditions"]["spy"].as_array_mut().unwrap().push(json!({"id":"disengaged"}));
    assert!(reactors(&state).is_empty());
}

fn trapped_library(x: i64, wall: bool, revealed: bool) -> Value {
    use sk_tactical::tactical_map::{add_prop, create_tactical_map, legacy_cells_from_tactical_map, serialize_tactical_map, set_cell_json, set_edge_json, CellPatch, TacticalMapOptions};
    let mut state = library("cleric", &["find-traps"]);
    let mut map = create_tactical_map(&TacticalMapOptions {
        width: 30, height: 4, seed: "container-9", location_id: "library",
        fill: Some(CellPatch {passable:Some(true), revealed:Some(true), material:Some("stone"), ..Default::default()}),
        ..Default::default()
    }).unwrap();
    add_prop(&mut map, &json!({"id":"prop-chest", "assetId":"chest", "x":x as f64 + 0.5, "y":1.5, "footprint":[{"x":x,"y":1}], "interactive":true})).unwrap();
    set_cell_json(&mut map, x, 1, &json!({"revealed":revealed})).unwrap();
    if wall {
        set_edge_json(&mut map, 2, 1, 3, 1, &json!({"kind":"wall"})).unwrap();
    }
    state["scene"]["cells"] = Value::Array(legacy_cells_from_tactical_map(&map));
    state["scene"]["map"] = serialize_tactical_map(&map).unwrap();
    state
}

#[test]
fn find_traps_respects_existing_sight_distance_and_consumed_traps() {
    let command = cast("find-traps");
    let danger = |state: &Value| {
        let events = execute(state, &command).unwrap();
        let event = events.iter().find(|event| event["event_type"] == "SpellCast").unwrap();
        assert_eq!(event["visibility"], "specific_player");
        assert!(sk_rules::spells::senses::trap_notice(&events,"boren").is_none());
        assert!(sk_rules::spells::senses::trap_notice(&events,"mira").is_some());
        event["payload"]["trap_sense"]["danger"].clone()
    };
    assert_eq!(danger(&trapped_library(25,false,true)), json!("piercing"));
    assert_eq!(danger(&trapped_library(26,false,true)), Value::Null);
    assert_eq!(danger(&trapped_library(5,true,true)), Value::Null);
    assert_eq!(danger(&trapped_library(5,false,false)), Value::Null);
    let mut disarmed = trapped_library(5,false,true);
    disarmed["mechanics"]["scene_interactions"] = json!({"prop-chest":{"trap_detected":true}});
    assert_eq!(danger(&disarmed), Value::Null);
    let mut blind = trapped_library(5,false,true);
    blind["mechanics"]["conditions"] = json!({"mira":[{"id":"blinded","duration":null}]});
    assert_eq!(execute(&blind, &command).unwrap_err(), "SPELL_TARGET_REQUIRES_SIGHT");
}

#[test]
fn identify_reads_only_owned_items_or_active_spells_on_the_caster_after_casting() {
    let mut state = library("wizard", &["identify","see-invisibility","detect-magic"]);
    let item = |catalog: &str, id: &str| sk_items::item_catalog::materialize_catalog_item(catalog, Some(&json!({"id":id,"quantity":1})));
    let inventory = state["players"][0]["inventory"].as_array_mut().unwrap();
    inventory.push(item("srd_5_2_1:material-pearl-100gp","pearl"));
    inventory.push(item("srd_5_2_1:ring-of-protection","ring"));
    state["players"][1]["inventory"] = json!([item("srd_5_2_1:ring-of-protection","other")]);
    let mut identify = cast("identify");
    identify["item_id"] = json!("other");
    assert_eq!(execute(&state, &identify).unwrap_err(), "IDENTIFY_ITEM_REQUIRED");
    identify["item_id"] = json!("ring");
    let events = execute(&state, &identify).unwrap();
    let cast_event = events.iter().find(|event| event["event_type"] == "SpellCast").unwrap();
    assert_eq!(cast_event["visibility"], "specific_player");
    assert_eq!(cast_event["payload"]["identification"]["item"]["id"], "ring");
    assert!(events.iter().all(|event| event["event_type"] != "ItemConsumed"));
    let with_sight = apply(&state, &cast("see-invisibility"));
    let focused = apply(&with_sight, &cast("detect-magic"));
    let mut ritual = cast("identify");
    ritual["as_ritual"] = json!(true);
    let events = execute(&focused, &ritual).unwrap();
    let report = &events.iter().find(|event| event["event_type"] == "SpellCast").unwrap()["payload"]["identification"];
    assert_eq!(report["subject"], "caster");
    assert_eq!(report["spells"], json!(["Видение невидимого"]));
    let after = replay_events(&focused, &events).unwrap();
    assert_eq!(after["mechanics"]["world_time"]["elapsed_minutes"], 11);
    assert_eq!(after["mechanics"]["resources"]["mira"]["spell_slots_1"]["current"], 3);
    assert!(!active(&after,"detect-magic"));
    assert!(active(&after,"see-invisibility"));
}

#[test]
fn detect_poison_recognizes_catalog_supplies_and_a_venomous_beast_without_revealing_their_identity() {
    let mut state = library("cleric", &["detect-poison-and-disease"]);
    let poison = sk_items::item_catalog::materialize_catalog_item("srd_5_2_1:poison-basic", Some(&json!({"id":"private-vial","quantity":1})));
    state["players"][1]["inventory"] = json!([poison]);
    state["enemies"] = json!([{
        "id":"hidden-serpent","creature_type":"beast","name":"Коварный аспид","hp":6,"maxHp":6,"x":4,"y":1,
        "action_profiles":[{"id":"bite","on_hit":{"damage_type":"poison","damage_expression":"2d4"}}]
    }]);
    let sensed = apply(&state, &cast("detect-poison-and-disease"));
    let report = sk_rules::spells::senses::detection_for(&sensed, "mira").unwrap();
    assert_eq!(report["signals"], json!([{"kind":"basic-poison","x":3,"y":1},{"kind":"venomous","x":4,"y":1}]));
    let mut hidden = sensed.clone();
    hidden["mechanics"]["conditions"]["hidden-serpent"] = json!([{"id":"nondetection"}]);
    hidden["players"][1]["inventory"] = json!([{"name":"Простой яд", "id":"rumour", "quantity":1}]);
    assert_eq!(sk_rules::spells::senses::detection_for(&hidden,"mira").unwrap()["signals"], json!([]));
}

#[test]
fn ritual_silence_starts_in_exploration_and_grants_thunder_immunity_only_inside_the_zone() {
    let state = library("cleric", &["silence","detect-magic"]);
    let mut silence = cast("silence");
    silence["to"] = json!({"x":2,"y":1});
    silence["as_ritual"] = json!(true);
    let after = apply(&state, &silence);
    assert_eq!(after["mechanics"]["resources"]["mira"]["spell_slots_2"]["current"], 2);
    assert_eq!(after["mechanics"]["world_time"]["elapsed_minutes"],10);
    let harm = |state: &Value, kind: &str| {
        sk_rules::damage::damage_payload(state,"boren",Some(&json!(7)),Some(&json!(kind)),None,None).unwrap()["applied_amount"].clone()
    };
    assert_eq!(harm(&after,"thunder"),0);
    assert_eq!(harm(&after,"fire"),7);
    let mut outside = after.clone();
    outside["mechanics"]["positions"]["boren"] = json!({"x":10,"y":1});
    assert_eq!(harm(&outside,"thunder"),7);
    let before_expiry = advance(&after, 9);
    assert_eq!(execute(&before_expiry,&cast("detect-magic")).unwrap_err(), "SPELL_VERBAL_COMPONENT_BLOCKED");
    let ended = advance(&before_expiry,1);
    assert_eq!(harm(&ended,"thunder"),7);
    assert!(ended["mechanics"]["concentration"]["mira"].is_null());
    assert!(execute(&ended,&cast("detect-magic")).is_ok());
}

#[test]
fn lighting_and_darkvision_open_a_dark_zone_but_do_not_cross_a_wall_or_reveal_a_fogged_cell() {
    use sk_tactical::tactical_map as tmap;
    let mut state = library("wizard", &["darkvision","dancing-lights","light"]);
    let mut map = tmap::create_tactical_map(&tmap::TacticalMapOptions {
        width:18, height:4, location_id:"library",
        fill: Some(tmap::CellPatch { passable:Some(true), revealed:Some(true), material:Some("stone"), ..Default::default() }),
        ..Default::default()
    }).unwrap();
    tmap::add_zone(&mut map, &json!({"id":"cellar","kind":"interior","lightLevel":"dark"})).unwrap();
    for x in [5,14] {
        tmap::set_cell(&mut map,x,1,&tmap::CellPatch {zone:Some("cellar"), ..Default::default()}).unwrap();
    }
    tmap::set_cell(&mut map,6,1,&tmap::CellPatch {revealed:Some(false), ..Default::default()}).unwrap();
    state["scene"]["cells"] = Value::Array(tmap::legacy_cells_from_tactical_map(&map));
    state["scene"]["map"] = tmap::serialize_tactical_map(&map).unwrap();
    let visible = |state: &Value, x: f64| {
        sk_rules::spells::illumination::can_see_in_dark_zone(state, "mira", sk_geometry::Point::new(x,1.0))
    };
    assert!(!visible(&state,5.0));
    let mut personal = cast("darkvision");
    personal["target_id"] = json!("mira");
    let darkvision = apply(&state,&personal);
    assert!(visible(&darkvision,5.0));
    assert!(!visible(&darkvision,14.0));
    assert!(!visible(&advance(&darkvision,480),5.0));
    let mut lamp = cast("dancing-lights");
    lamp["to"] = json!({"x":6,"y":1});
    assert_eq!(execute(&state,&lamp).unwrap_err(),"TARGET_NOT_VISIBLE");
    lamp["to"] = json!({"x":5,"y":1});
    let lit = apply(&state,&lamp);
    assert!(visible(&lit,5.0));
    assert_eq!(lit["mechanics"]["resources"]["mira"]["spell_slots_1"]["current"],4);
    assert!(!visible(&advance(&lit,1),5.0));
    let mut light = cast("light");
    light["target_id"] = json!("mira");
    let lit = apply(&state,&light);
    assert!(visible(&lit,5.0));
    let mut wall = lit.clone();
    tmap::set_edge_json(&mut map,3,1,4,1,&json!({"kind":"wall"})).unwrap();
    wall["scene"]["map"] = tmap::serialize_tactical_map(&map).unwrap();
    assert!(!visible(&wall,5.0));
}

#[test]
fn daylight_dispels_overlapping_darkness_only_up_to_third_level_and_expires() {
    let mut state = library("cleric",&["daylight"]);
    state["players"][0]["level"] = json!(5);
    state["mechanics"]["resources"]["mira"]["spell_slots_3"] = json!({"current":2,"max":2});
    let mut sun = cast("daylight");
    sun["to"] = json!({"x":4,"y":1});
    for level in [3,4] {
        state["mechanics"]["active_effects"] = json!([{
            "id":"night","effect_id":"night","spell_id":"darkness","source_actor":"boren","slot_level":level,
            "area_shape":"sphere","radius_feet":15,"center":{"x":4,"y":1},"concentration":true
        }]);
        state["mechanics"]["concentration"] = json!({"boren":{"effect_id":"night"}});
        let lit = apply(&state, &sun);
        assert_eq!(lit["mechanics"]["concentration"]["boren"].is_null(),level == 3);
        assert_eq!(lit["mechanics"]["active_effects"].as_array().unwrap().len(),if level == 3 { 1 } else { 2 });
        assert_eq!(lit["mechanics"]["resources"]["mira"]["spell_slots_3"]["current"],1);
        if level == 3 {
            assert!(sk_rules::spells::illumination::removes_night_penalty(&lit,"boren"));
            assert!(!sk_rules::spells::illumination::removes_night_penalty(&advance(&lit,60),"boren"));
        }
    }
}

#[test]
fn language_magic_changes_a_spoken_suggestion_but_does_not_restore_hearing_or_grant_a_beast_a_language() {
    let mut state = library("wizard",&["tongues","suggestion","comprehend-languages"]);
    state["players"][0]["level"] = json!(5);
    state["players"][0]["creationBenefits"] = json!({"languages":["common"]});
    state["mechanics"]["resources"]["mira"]["spell_slots_3"] = json!({"current":2,"max":2});
    state["enemies"] = json!([{
        "id":"troll","name":"Тролль","creature_type":"giant","hp":38,"maxHp":38,"alive":true,"x":5,"y":1,
        "languages":{"spoken":["giant"],"understood_only":[],"notes_ru":null}, "abilities":{"wis":10}
    }]);
    let understands = |state:&Value| {
        let mut scene = state.clone();
        scene["mechanics"]["combat"] = json!({
            "active":true,"round":1,"active_index":0,"initiative":[{"actor_id":"mira","total":18},{"actor_id":"troll","total":12}],
            "action_economy":{"mira":{"action":true,"bonus_action":true,"reaction":true}}
        });
        let mut suggest = cast("suggestion");
        suggest["target_id"] = json!("troll");
        let events=execute(&scene,&suggest).unwrap();
        let save = events.iter().find(|event| event["event_type"] == "SpellSavingThrowResolved").unwrap();
        !save["payload"]["automatic_success"].as_bool().unwrap()
    };
    assert!(!understands(&state));
    let mut tongues=cast("tongues");
    tongues["target_id"]=json!("mira");
    let translated = apply(&state,&tongues);
    assert!(understands(&translated));
    assert!(!understands(&advance(&translated,60)));
    let mut deaf = translated.clone();
    deaf["mechanics"]["conditions"]["troll"] = json!([{"id":"deafened","duration":null}]);
    assert!(!understands(&deaf));
    let mut beast = translated.clone();
    beast["enemies"][0]["languages"] = json!({"spoken":[],"understood_only":[],"notes_ru":null});
    assert!(!understands(&beast));
    let mut hearing = state.clone();
    hearing["mechanics"]["conditions"]["troll"] = json!([{"id":"comprehend-languages","duration":"seconds:3600"}]);
    assert!(understands(&hearing));
    let mut passive = state.clone();
    passive["enemies"][0]["languages"]["understood_only"] = json!(["common"]);
    assert!(understands(&passive));
}
