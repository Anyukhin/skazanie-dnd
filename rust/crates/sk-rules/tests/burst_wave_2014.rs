//! Мгновенные области D&D 2014. Числа и исключения сверены отдельно с PHB,
//! SCAG, XGE, FTD, IDRotF, Strixhaven и The Book of Many Things.
use serde_json::{json, Value};
use sk_core::game;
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
    fn randint(&mut self, _: i64, max: i64) -> Result<i64, DiceError> {
        Ok(if max == 20 {
            self.0.next().expect("лишний к20")
        } else {
            max
        })
    }
}

fn battle(id: &str, level: i64) -> Value {
    let class = match id {
        "word-of-radiance" => "cleric",
        "arms-of-hadar" => "warlock",
        "bones-of-the-earth" => "druid",
        "conjure-barrage" => "ranger",
        "conjure-volley" => "bard",
        _ => "wizard",
    };
    let cells: Vec<_> = (0..35 * 7)
        .map(|i| json!({"x":i%35,"y":i/35,"type":"floor","revealed":true}))
        .collect();
    let abilities = json!({"str":10,"dex":10,"con":10,"int":10,"wis":10,"cha":10});
    let foe = |name: &str, x: i64, y: i64| {
        json!({"id":name,"name":name,"x":x,"y":y,"hp":120,"maxHp":120,
        "alive":true,"speed":30,"abilities":abilities,"armor":10,"creature_type":"humanoid"})
    };
    let mut resources = json!({"pact_slots":{"current":1,"max":1}});
    for slot in 1..=6 {
        resources[format!("spell_slots_{slot}")] = json!({"current":1,"max":1});
    }
    let economy = json!({"action":true,"bonus_action":true,"reaction":true,"movement":true,"movement_spent":0});
    let mut state = json!({
        "sessionCode":"BURSTS","ruleset_id":"dnd_5e_2014","ruleset_version":"2014.1.0",
        "enabled_house_rules":["skazanie:2014-preview-legacy-catalogs-v1"],
        "partyMemberIds":["caster"],"activePlayerId":"caster",
        "players":[{"id":"caster","character":"Зоя","characterClass":class,"level":level,"x":1,"y":3,
            "hp":120,"maxHp":120,"armor":12,"speed":30,"proficiency":4,
            "abilities":{"str":10,"dex":10,"con":12,"int":18,"wis":18,"cha":18},
            "inventory":[{"id":"bag","catalog_id":"srd_5_2_1:component-pouch","quantity":1},
                {"id":"arrows","catalog_id":"srd_5_2_1:arrows-20","quantity":1}],
            "knownSpellIds":[id],"preparedSpellIds":[id]}],
        "enemies":[foe("a",2,3),foe("b",3,3),foe("out",0,6)],
        "scene":{"turn":1,"cells":cells,"location_id":"hall"},
        "mechanics":{"resources":{"caster":resources},"combat":{"active":true,"round":1,"active_index":0,
            "initiative":[{"actor_id":"caster","total":20},{"actor_id":"a","total":10},{"actor_id":"b","total":8}],
            "action_economy":{"caster":economy,"a":economy,"b":economy}}}
    });
    match id {
        "sword-burst" | "thunderclap" | "word-of-radiance" => {
            state["enemies"][1]["x"] = json!(1);
            state["enemies"][1]["y"] = json!(4);
        }
        "snilloc-s-snowball-swarm"
        | "wither-and-bloom"
        | "erupting-earth"
        | "tidal-wave"
        | "vitriolic-sphere"
        | "conjure-volley"
        | "synaptic-static"
        | "bones-of-the-earth"
        | "sleep" => {
            state["enemies"][0]["x"] = json!(12);
            state["enemies"][1]["x"] = json!(12);
            state["enemies"][1]["y"] = json!(2);
        }
        _ => (),
    }
    if id == "conjure-volley" {
        state["players"][0]["bardSecrets"] = json!({"10":["conjure-volley","swift-quiver"]});
    }
    state
}

fn command(id: &str, slot: i64) -> Value {
    let mut cmd = json!({"command_type":"CastSpell","actor_id":"caster","spell_id":id,
        "command_id":format!("burst-{id}"),"server_authoritative":true});
    if slot > 0 {
        cmd["slot_level"] = json!(slot);
    }
    match id {
        "sword-burst" | "thunderclap" | "arms-of-hadar" | "earth-tremor" => (),
        "word-of-radiance" => cmd["target_ids"] = json!(["a", "b"]),
        "frost-fingers"
        | "spray-of-cards"
        | "rime-s-binding-ice"
        | "conjure-barrage"
        | "aganazzar-s-scorcher"
        | "color-spray" => cmd["to"] = json!({"x":2,"y":3}),
        _ => cmd["to"] = json!({"x":12,"y":3}),
    }
    match id {
        "conjure-barrage" | "conjure-volley" => cmd["spell_option"] = json!("piercing"),
        "wither-and-bloom" => cmd["target_ids"] = json!(["a", "b"]),
        "bones-of-the-earth" => cmd["spell_option"] = json!("under-ceiling"),
        _ => (),
    }
    cmd
}

fn step(state: &Value, cmd: Value, saves: &[i64]) -> Result<(Value, Vec<Value>), Halt> {
    let initial = normalize_campaign_state(state)?;
    let mut dice = ServiceDice::new(DiceService::deterministic(
        Rolls(saves.to_vec().into_iter()),
        "bursts",
    ));
    let ctx = Context::from_json(&json!({"serverAuthoritativeCombat":true,"isAdmin":true}));
    let mut ids = sequence_uuids("bursts");
    let Outcome::Committed(result) =
        api::resolve_command(&cmd, &initial, &mut dice, &ctx, &mut ids)?
    else {
        panic!("неожиданный запрос реакции {cmd}")
    };
    let after = replay_events(&initial, &result.events)?;
    let history: Vec<Value> =
        serde_json::from_slice(&serde_json::to_vec(&result.events).unwrap()).unwrap();
    assert_eq!(after, replay_events(&initial, &history)?);
    Ok((after, history))
}

fn turn(state: &Value, event: &str, id: &str, index: i64) -> Value {
    apply_game_event(state,&json!({"event_type":event,"actor_id":id,"target_ids":[id],"payload":{"active_index":index,"round":2}})).unwrap()
}

#[test]
fn thunderclap_alerts_a_distant_enemy_without_damaging_it() {
    let mut state = battle("thunderclap", 5);
    state["mechanics"]["conditions"]["caster"] = json!([{"id":"hidden","check_total":25}]);
    state["mechanics"]["conditions"]["a"] = json!([{"id":"deafened"}]);
    state["mechanics"]["conditions"]["b"] = json!([{"id":"deafened"}]);
    state["enemies"][2]["x"] = json!(21);
    let (after, events) = step(&state, command("thunderclap", 0), &[1, 1]).unwrap();
    let sound = events.iter().find(|e|e["event_type"] == "SpellThunderHeard").unwrap();
    assert_eq!(sound["visibility"], "gm_only");
    assert_eq!(sound["payload"]["witness_ids"], json!(["out"]));
    assert_eq!(after["enemies"][2]["hp"], 120);
    assert!(after["enemies"][0]["hp"].as_i64().unwrap() < 120);
    assert!(!game::has_condition(&after, "caster", "hidden"));
    state["enemies"][2]["x"] = json!(22);
    let (after, _) = step(&state, command("thunderclap", 0), &[1,1]).unwrap();
    assert!(game::has_condition(&after, "caster", "hidden"));
}

#[test]
fn bursts_have_one_damage_roll_individual_saves_and_exact_upcasts() {
    // Уровень, число и размер костей, прибавка от ячейки, спасбросок, тип и половина.
    for (id, base, count, sides, extra, save, kind, half) in [
        ("sword-burst", 0, 1, 6, 0, "dex", "force", false),
        ("thunderclap", 0, 1, 6, 0, "con", "thunder", false),
        ("word-of-radiance", 0, 1, 6, 0, "con", "radiant", false),
        ("earth-tremor", 1, 1, 6, 1, "dex", "bludgeoning", false),
        ("frost-fingers", 1, 2, 8, 1, "con", "cold", true),
        ("arms-of-hadar", 1, 2, 6, 1, "str", "necrotic", true),
        ("aganazzar-s-scorcher", 2, 3, 8, 1, "dex", "fire", true),
        ("spray-of-cards", 2, 2, 10, 1, "dex", "force", true),
        ("rime-s-binding-ice", 2, 3, 8, 1, "con", "cold", true),
        ("snilloc-s-snowball-swarm", 2, 3, 6, 1, "dex", "cold", true),
        ("wither-and-bloom", 2, 2, 6, 1, "con", "necrotic", true),
        ("erupting-earth", 3, 3, 12, 1, "dex", "bludgeoning", true),
        ("conjure-barrage", 3, 3, 8, 0, "dex", "piercing", true),
        ("tidal-wave", 3, 4, 8, 0, "dex", "bludgeoning", true),
        ("vitriolic-sphere", 4, 10, 4, 2, "dex", "acid", true),
        ("conjure-volley", 5, 8, 8, 0, "dex", "piercing", true),
        ("synaptic-static", 5, 8, 6, 0, "int", "psychic", true),
        (
            "bones-of-the-earth",
            6,
            6,
            6,
            0,
            "dex",
            "bludgeoning",
            false,
        ),
    ] {
        let cases: Vec<(i64, i64, i64)> = match id {
            _ if base == 0 => vec![
                (1, 0, 1),
                (4, 0, 1),
                (5, 0, 2),
                (10, 0, 2),
                (11, 0, 3),
                (12, 0, 3),
            ],
            "arms-of-hadar" => (1..=5)
                .map(|slot| (slot * 2 - 1, slot, count + slot - 1))
                .collect(),
            "conjure-barrage" => vec![(12, 3, 3)],
            _ => (base..=6)
                .map(|slot| (12, slot, count + (slot - base) * extra))
                .collect(),
        };
        for (level, slot, n) in cases {
            let state = battle(id, level);
            let (after, events) = step(&state, command(id, slot), &[1, 20])
                .unwrap_or_else(|e| panic!("{id}/{level}/{slot}: {e:?}"));
            let damage = n * sides;
            assert_eq!(after["enemies"][0]["hp"], 120 - damage, "{id}/{slot}");
            assert_eq!(
                after["enemies"][1]["hp"],
                120 - if half { damage / 2 } else { 0 },
                "{id}/{slot}"
            );
            assert_eq!(after["enemies"][2]["hp"], 120, "{id}");
            assert_eq!(after["players"][0]["hp"], 120, "{id}");
            let saves: Vec<_> = events
                .iter()
                .filter(|e| e["event_type"] == "SpellSavingThrowResolved")
                .map(|e| {
                    (
                        e["payload"]["ability"].as_str(),
                        e["payload"]["saved"].as_bool(),
                    )
                })
                .collect();
            assert_eq!(
                saves,
                [(Some(save), Some(false)), (Some(save), Some(true))],
                "{id}"
            );
            assert!(
                events
                    .iter()
                    .any(|e| e["event_type"] == "DamageApplied"
                        && e["payload"]["damage_type"] == kind),
                "{id}"
            );
            assert_eq!(
                events
                    .iter()
                    .filter(|e| e["payload"]["purpose"] == format!("spell_damage:{id}"))
                    .count(),
                1,
                "{id}"
            );
            assert_eq!(
                events
                    .iter()
                    .filter(|e| e["event_type"] == "ResourceSpent")
                    .count(),
                usize::from(slot != 0),
                "{id}"
            );
            if matches!(id, "earth-tremor" | "tidal-wave") {
                assert!(game::has_condition(&after, "a", "prone"));
                assert!(!game::has_condition(&after, "b", "prone"));
            }
            if matches!(id, "earth-tremor" | "erupting-earth") {
                assert!(events.iter().any(|e| e["event_type"] == "SpellAreaCreated"
                    && e["payload"]["effect"]["difficult_terrain"] == true
                    && e["payload"]["effect"]["expires_round"] == 9_007_199_254_740_991_i64));
            }
        }
    }
}

#[test]
fn words_need_sight_targets_and_a_holy_symbol_or_pouch() {
    let id = "word-of-radiance";
    let mut start = battle(id, 12);
    start["mechanics"]["conditions"] = json!({"b":[{"id":"invisible"}]});
    let err = step(&start, command(id, 0), &[]).unwrap_err();
    assert_eq!(err.code(), Some("SPELL_TARGET_REQUIRES_SIGHT"));
    let mut cmd = command(id, 0);
    cmd["target_ids"] = json!(["a"]);
    let (after, _) = step(&start, cmd.clone(), &[1]).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 102);
    assert_eq!(after["enemies"][1]["hp"], 120);
    start["players"][0]["inventory"] = json!([]);
    assert_eq!(
        step(&start, cmd, &[]).unwrap_err().code(),
        Some("SPELL_MATERIAL_COMPONENT_REQUIRED")
    );
}

#[test]
fn arms_expire_at_start_but_cards_last_through_victims_next_turn() {
    for (id, slot, condition, through_turn) in [
        ("arms-of-hadar", 1, "no-reactions", false),
        ("spray-of-cards", 2, "blinded", true),
    ] {
        let start = battle(id, if slot == 1 { 1 } else { 12 });
        let (after, _) = step(&start, command(id, slot), &[1, 20]).unwrap();
        assert!(game::has_condition(&after, "a", condition));
        assert!(!game::has_condition(&after, "b", condition));
        let other = turn(&after, "TurnEnded", "caster", 0);
        assert!(game::has_condition(&other, "a", condition));
        let own = turn(&other, "TurnStarted", "a", 1);
        assert_eq!(game::has_condition(&own, "a", condition), through_turn);
        assert!(!game::has_condition(
            &turn(&own, "TurnEnded", "a", 1),
            "a",
            condition
        ));
    }
}

#[test]
fn cold_sphere_and_fire_line_have_real_edges_and_obstructions() {
    for (id, inside, outside) in [
        ("snilloc-s-snowball-swarm", 12, 13),
        ("aganazzar-s-scorcher", 7, 8),
    ] {
        let mut start = battle(id, 12);
        start["enemies"][0]["x"] = json!(inside);
        start["enemies"][1]["x"] = json!(outside);
        let (after, _) = step(&start, command(id, 2), &[1]).unwrap();
        assert_eq!(
            after["enemies"][0]["hp"],
            if inside == 12 { 102 } else { 96 }
        );
        assert_eq!(after["enemies"][1]["hp"], 120);
        let mut invalid = command(id, 2);
        invalid["to"] = json!({"x":if inside==12{20}else{1},"y":3});
        let error = step(&start, invalid, &[]).unwrap_err();
        assert_eq!(
            error.code(),
            Some(if inside == 12 {
                "TARGET_OUT_OF_RANGE"
            } else {
                "SPELL_DIRECTION_REQUIRED"
            })
        );
        if inside == 7 {
            start["scene"]["cells"][3 * 35 + 4]["type"] = json!("wall");
            let (after, _) = step(&start, command(id, 2), &[]).unwrap();
            assert_eq!(after["enemies"][0]["hp"], 120);
        }
    }
}

#[test]
fn projectile_spells_refuse_a_different_or_magical_missile() {
    for (id, level) in [("conjure-barrage", 3), ("conjure-volley", 5)] {
        let mut start = battle(id, 12);
        let mut cmd = command(id, level);
        cmd["spell_option"] = json!("slashing");
        assert_eq!(
            step(&start, cmd, &[]).unwrap_err().code(),
            Some("SPELL_MATERIAL_COMPONENT_REQUIRED")
        );
        start["players"][0]["inventory"][1]["magical"] = json!(true);
        assert_eq!(
            step(&start, command(id, level), &[]).unwrap_err().code(),
            Some("SPELL_MATERIAL_COMPONENT_REQUIRED")
        );
    }
}

#[test]
fn synaptic_static_excludes_low_intelligence_before_the_roll() {
    let id = "synaptic-static";
    let mut start = battle(id, 12);
    start["enemies"][0]["abilities"]["int"] = json!(2);
    start["enemies"][1]["abilities"]["int"] = json!(3);
    let (after, events) = step(&start, command(id, 5), &[1]).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 120);
    assert_eq!(after["enemies"][1]["hp"], 72);
    assert_eq!(
        events
            .iter()
            .filter(|e| e["event_type"] == "SpellSavingThrowResolved")
            .count(),
        1
    );
}

#[test]
fn vitriol_delays_exactly_five_dice_even_when_upcast() {
    let id = "vitriolic-sphere";
    let mut start = battle(id, 12);
    start["enemies"][0]["damage_resistances"] = json!(["acid"]);
    let (after, _) = step(&start, command(id, 6), &[1, 20]).unwrap();
    assert_eq!(after["enemies"][0]["hp"], 92);
    assert_eq!(after["enemies"][1]["hp"], 92);
    assert!(game::has_condition(&after, "a", "vitriolic-acid-covered"));
    assert!(!game::has_condition(&after, "b", "vitriolic-acid-covered"));
    let end = |id: &str| json!({"command_type":"EndTurn","command_id":format!("end-{id}"),"actor_id":id,"server_authoritative":true});
    let (own, _) = step(&after, end("caster"), &[]).unwrap();
    assert_eq!(own["enemies"][0]["hp"], 92);
    let (spent, events) = step(&own, end("a"), &[]).unwrap();
    assert!(events.iter().any(|e| e["payload"]["purpose"]
        == "spell_turn_end_damage:vitriolic-sphere"
        && e["payload"]["total"] == 20));
    assert_eq!(spent["enemies"][0]["hp"], 82);
    assert!(!game::has_condition(&spent, "a", "vitriolic-acid-covered"));
    let (next, _) = step(&spent, end("b"), &[]).unwrap();
    assert_eq!(next["enemies"][1]["hp"], 92);
}

#[test]
fn hit_point_pools_sort_ignore_immunity_and_use_current_hit_points() {
    for (id, condition, base, die) in [
        ("sleep", "unconscious", 5, 8),
        ("color-spray", "blinded", 6, 10),
    ] {
        for slot in 1..=6 {
            let mut start = battle(id, 12);
            let pool = (base + 2 * (slot - 1)) * die;
            start["enemies"][0]["hp"] = json!(pool / 2 + 1);
            start["enemies"][1]["hp"] = json!(pool / 2);
            start["mechanics"]["temporary_hp"] = json!({"b":80});
            let mut immune = start["enemies"][0].clone();
            immune["id"] = json!("immune");
            immune["hp"] = json!(1);
            immune["x"] = json!(if id == "sleep" { 11 } else { 4 });
            immune["condition_immunities"] =
                json!([if id == "sleep" { "charmed" } else { "blinded" }]);
            start["enemies"].as_array_mut().unwrap().push(immune);
            let (after, events) = step(&start, command(id, slot), &[]).unwrap();
            assert!(events
                .iter()
                .any(|e| e["payload"]["hit_point_pool"] == true && e["payload"]["total"] == pool));
            assert!(!game::has_condition(&after, "a", condition));
            assert!(game::has_condition(&after, "b", condition));
            assert!(!game::has_condition(&after, "immune", condition));
            start["enemies"][0]["hp"] = json!(pool / 2);
            let (exact, _) = step(&start, command(id, slot), &[]).unwrap();
            assert!(game::has_condition(&exact, "a", condition));
            assert!(game::has_condition(&exact, "b", condition));
            if id == "color-spray" {
                let first = turn(&exact, "TurnEnded", "caster", 0);
                assert!(game::has_condition(&first, "a", condition));
                assert!(!game::has_condition(
                    &turn(&first, "TurnEnded", "caster", 0),
                    "a",
                    condition
                ));
            } else {
                assert!(game::conditions(&exact, "b")
                    .iter()
                    .any(|c| c["id"] == "magical-sleep" && c["expires_at_seconds"] == 60));
                let (awake,_)=step(&exact,json!({"command_type":"ApplyDamage","actor_id":"caster","command_id":"wake","target_id":"b","target_ids":["b"],"damage_type":"cold","amount":1}),&[]).unwrap();
                assert!(!game::has_condition(&awake, "b", "magical-sleep"));
                assert!(!game::has_condition(&awake, "b", "unconscious"));
            }
        }
    }
}

#[test]
fn the_same_pool_includes_civilians() {
    let mut start = battle("sleep", 12);
    start["enemies"][0]["hp"] = json!(40);
    start["social"] = json!({"npcs":[{"id":"guest","name":"Гость","location_id":"hall","visibility":"party","available":true}]});
    start["npc_world"] =
        json!({"placements":[{"npc_id":"guest","location_id":"hall","x":11,"y":3}]});
    let (after, _) = step(&start, command("sleep", 1), &[]).unwrap();
    assert!(game::has_condition(&after, "guest", "magical-sleep"));
    assert!(!game::has_condition(&after, "a", "unconscious"));
    let (hurt, events) = step(
        &after,
        json!({"command_type":"HarmNpc","command_id":"harm-guest","npc_id":"guest","amount":1}),
        &[],
    )
    .unwrap();
    assert!(events
        .iter()
        .any(|e| e["event_type"] == "NpcHarmed" && e["payload"]["applied_amount"] == 1));
    assert!(!game::has_condition(&hurt, "guest", "magical-sleep"));
    assert!(!game::has_condition(&hurt, "guest", "unconscious"));
}

#[test]
fn ice_stops_movement_until_victim_or_neighbor_spends_an_action() {
    let id = "rime-s-binding-ice";
    let mut start = battle(id, 12);
    let mut ally = start["players"][0].clone();
    ally["id"] = json!("neighbor");
    ally["characterClass"] = json!("fighter");
    ally["y"] = json!(4);
    start["players"].as_array_mut().unwrap().push(ally);
    start["partyMemberIds"] = json!(["caster", "neighbor"]);
    start["mechanics"]["combat"]["initiative"]
        .as_array_mut()
        .unwrap()
        .push(json!({"actor_id":"neighbor","total":5}));
    start["mechanics"]["combat"]["action_economy"]["neighbor"] =
        start["mechanics"]["combat"]["action_economy"]["caster"].clone();
    let (after, events) = step(&start, command(id, 2), &[1, 20]).unwrap();
    assert!(events.iter().any(|e| e["event_type"] == "ConditionAdded"
        && e["payload"]["condition"] == "rime-encased"
        && e["payload"]["expires_at_seconds"] == 60));
    let speed = |s: &Value| sk_rules::speed::effective_speed_feet(s, &s["enemies"][0], "a");
    assert_eq!(speed(&after), 0);
    assert!(!game::has_condition(&after, "a", "restrained"));
    assert!(!game::has_condition(&after, "b", "rime-encased"));
    let act = |who: &str, action: &str, target: &str| json!({"command_type":"UseCombatAction","command_id":format!("free-{who}"),"actor_id":who,"action_id":action,"target_id":target,"target_ids":[target],"server_authoritative":true});
    let own = turn(&after, "TurnStarted", "a", 1);
    let (released, _) = step(&own, act("a", "break-free", "a"), &[]).unwrap();
    assert_eq!(speed(&released), 30);
    assert_eq!(
        released["mechanics"]["combat"]["action_economy"]["a"]["action"],
        false
    );
    let mut neighbor = turn(&after, "TurnStarted", "neighbor", 3);
    let offered = |state: &Value| {
        sk_rules::derived::combat_actions(Some(state), &state["players"][1])
            .as_array()
            .unwrap()
            .iter()
            .any(|card| card["id"] == "break-ice")
    };
    // По диагонали до цели больше пяти футов. Действие появится только у соседней грани.
    assert!(!offered(&neighbor));
    neighbor["players"][1]["x"] = json!(2);
    neighbor["mechanics"]["positions"]["neighbor"] = json!({"x":2,"y":4});
    assert!(offered(&neighbor));
    for hidden in ["gm_only", "npc_private", "specific_player"] {
        let mut private = neighbor.clone();
        private["enemies"][0]["visibility"] = json!(hidden);
        assert!(!offered(&private));
        assert_eq!(
            step(&private, act("neighbor", "break-ice", "a"), &[])
                .unwrap_err()
                .code(),
            Some("INVALID_COMBAT_ACTION_TARGET")
        );
    }
    let mut unrevealed = neighbor.clone();
    unrevealed["scene"]["cells"][3 * 35 + 2]["revealed"] = json!(false);
    assert!(!offered(&unrevealed));
    let mut distant = neighbor.clone();
    distant["players"][1]["x"] = json!(9);
    distant["mechanics"]["positions"]["neighbor"] = json!({"x":9,"y":4});
    assert!(!offered(&distant));
    assert_eq!(
        step(&distant, act("neighbor", "break-ice", "a"), &[])
            .unwrap_err()
            .code(),
        Some("INVALID_COMBAT_ACTION_TARGET")
    );
    let (freed, _) = step(&neighbor, act("neighbor", "break-ice", "a"), &[]).unwrap();
    assert_eq!(speed(&freed), 30);
    assert_eq!(
        freed["mechanics"]["combat"]["action_economy"]["neighbor"]["action"],
        false
    );
    assert!(!offered(&freed));
}
