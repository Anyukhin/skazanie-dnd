//! Мирные сюжетные лица (решение владельца Р11) и розыск за нападение при
//! свидетелях (Р12) через Rules Engine.
//!
//! У короля Ареса и маршала Ивары в Штормберге есть боевые листы, но в
//! кампании по сценарию удар по ним — `AssaultNpc` (отношение, свидетели,
//! закон), а не бой: `AttackNpc`, встреча ведущего или Режиссёра с ними и урон
//! `HarmNpc` получают отказ `SCENARIO_NPC_PROTECTED`. Противник сюжета (Ломар)
//! дерётся, как прежде; вольная кампания того же мира защиты не знает.
//!
//! Р12: нападение `v2` при свидетелях сверх пострадавшего сразу даёт первую
//! ступень розыска («приметили»), с глазу на глаз — как прежде. Старое
//! событие `v1` при replay читается по-старому.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;
use sk_scenario::campaign_scenario::{build_scenario_arc_plan, list_campaign_scenarios};
use sk_society::law_and_order::{guard_encounter_trigger_for, wanted_level_here, wanted_price_bps};
use sk_society::npc_assault::{ASSAULT_POLICY_ID, ASSAULT_POLICY_ID_V1};

const WORLDS: &str = include_str!("../../../../data/campaign-worlds-v1.json");
const ARES: &str = "astohan-ares";
const IVARA: &str = "astohan-ivara";
const LOMAR: &str = "astohan-lomar";

struct NoRolls;

impl Rng for NoRolls {
    fn randint(&mut self, _minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        Ok(10)
    }
}

fn template() -> Value {
    let worlds: Value = serde_json::from_str(WORLDS).expect("миры");
    worlds["templates"].as_array().expect("шаблоны").iter().find(|template| template["id"] == "astohan-plains").cloned().expect("Асстохан")
}

/// Тронный зал Штормберга кампании по сценарию: герой и лица `present` с их
/// боевыми листами из мира Асстохана, все стоят в сцене.
fn stormberg(present: &[&str]) -> Value {
    let template = template();
    let scenario = list_campaign_scenarios().iter().find(|scenario| scenario["world_template_id"] == "astohan-plains").expect("сценарий");
    let opening = template["opening"]["npcs"].as_array().expect("NPC").clone();
    let mut npcs = Vec::new();
    let mut profiles = serde_json::Map::new();
    let mut placements = Vec::new();
    for (index, id) in present.iter().enumerate() {
        let npc = opening.iter().find(|npc| npc["id"] == *id).unwrap_or_else(|| panic!("{id}"));
        npcs.push(json!({ "id": id, "name": npc["name"], "role": npc["role"], "location": "Штормберг", "location_id": "astohan-stormberg", "visibility": "party", "available": true }));
        profiles.insert(id.to_string(), npc["mechanics"].clone());
        placements.push(json!({ "npc_id": id, "location_id": "astohan-stormberg", "x": 4 + index as i64, "y": 3 }));
    }
    let mut world_map = template["world_map"].clone();
    world_map["currentLocationId"] = json!("astohan-stormberg");
    json!({
        "sessionCode": "PROTECTED", "campaign": "Охота на дракона", "partyMemberIds": ["hero"], "activePlayerId": "hero",
        "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0",
        "campaignConcept": { "arc": build_scenario_arc_plan(scenario) },
        "players": [{ "id": "hero", "name": "Борен", "character": "Борен", "hp": 20, "maxHp": 20, "armor": 14, "x": 2, "y": 3 }],
        "enemies": [],
        "scene": { "turn": 1, "title": "Штормберг", "location": "Штормберг", "location_id": "astohan-stormberg" },
        "worldMap": world_map,
        "social": { "npcs": npcs },
        "npc_world": { "placements": placements, "profiles": profiles },
        "mechanics": { "world_time": { "elapsed_minutes": 600 }, "combat": { "active": false } },
        "engine_mode": "enforce",
    })
}

fn persistent(mut state: Value) -> Value {
    state["campaignConcept"]["campaign_mode"] = json!("persistent");
    state
}

fn resolve(command: &Value, state: &Value, context: Value) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRolls, "protected"));
    let mut uuid = sequence_uuids("protected");
    match api::resolve_command(command, state, &mut dice, &Context::from_json(&context), &mut uuid) {
        // Id события ставит журнал при коммите; летопись и закон опираются на него.
        Ok(Outcome::Committed(resolved)) => Ok(resolved
            .events
            .into_iter()
            .enumerate()
            .map(|(index, mut event)| {
                if event.get("event_id").is_none_or(Value::is_null) {
                    event["event_id"] = json!(format!("event-{}-{index}", command["command_id"].as_str().unwrap_or("")));
                }
                event
            })
            .collect()),
        Ok(Outcome::Pending { .. }) => Err("команда ждёт решения".into()),
        Err(error) => Err(format!("{error} {error:?}")),
    }
}

fn hero() -> Value {
    json!({ "allowedActorIds": ["hero"] })
}

fn assault(npc_id: &str) -> Value {
    json!({ "command_type": "AssaultNpc", "command_id": format!("assault-{npc_id}"), "actor_id": "hero", "npc_id": npc_id })
}

fn events_of<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|event| event["event_type"] == kind).collect()
}

#[test]
fn striking_the_king_is_an_assault_not_a_fight() {
    let state = stormberg(&[ARES, IVARA]);
    let events = resolve(&assault(ARES), &state, hero()).expect("нападение на короля проходит, хоть у него и есть лист");
    let assaulted = events_of(&events, "NpcAssaulted");
    assert_eq!(assaulted.len(), 1);
    assert_eq!(assaulted[0]["payload"]["policy_id"], ASSAULT_POLICY_ID);
    for kind in ["CombatStarted", "EncounterCreated", "DamageApplied", "NpcHarmed"] {
        assert!(events_of(&events, kind).is_empty(), "без боя и урона: {kind}");
    }
    // В вольной кампании того же мира у короля обычный боевой лист.
    let free = resolve(&assault(ARES), &persistent(state), hero()).expect_err("с листом — бой, а не побои");
    assert!(free.contains("AUTHORED_NPC_HAS_COMBAT_SHEET"), "{free}");
}

#[test]
fn direct_harmful_spell_cannot_target_protected_npc_during_combat() {
    let mut state = stormberg(&[ARES, IVARA]);
    state["players"][0] = sk_core::js::spread(&state["players"][0], json!({
        "characterClass":"wizard", "level":5, "proficiency":3, "abilities":{"int":18},
        "knownSpellIds":["acid-splash"], "preparedSpellIds":["acid-splash"], "inventory":[]
    }));
    state["enabled_house_rules"] = json!(["skazanie:2014-preview-legacy-catalogs-v1"]);
    state["scene"]["cells"] = Value::Array((0..48).map(|i| json!({"x":i%8,"y":i/8,"type":"floor","revealed":true})).collect());
    state["enemies"] = json!([{"id":"enemy","hp":30,"maxHp":30,"armor":10,"x":4,"y":2,"alive":true}]);
    state["mechanics"]["combat"] = json!({
        "active":true,"round":1,"active_index":0,"initiative":[{"actor_id":"hero"},{"actor_id":"enemy"}],
        "action_economy":{"hero":{"action":true,"bonus_action":true,"reaction":true}}
    });
    let command = json!({
        "command_type":"CastSpell","command_id":"acid-two","actor_id":"hero","spell_id":"acid-splash",
        "target_ids":["enemy",ARES],"server_authoritative":true
    });
    let refusal = resolve(&command, &state, hero()).expect_err("цель заклинания защищена и во время уже идущего боя");
    assert!(refusal.contains("SCENARIO_NPC_PROTECTED"), "{refusal}");
    let free = resolve(&command, &persistent(state), hero()).expect("в вольной кампании есть две цели");
    assert_eq!(events_of(&free, "SpellSavingThrowResolved").len(), 2);
}

#[test]
fn every_road_to_a_fight_with_a_protected_npc_is_refused() {
    let state = stormberg(&[ARES, IVARA, LOMAR]);
    let attack = json!({ "command_type": "AttackNpc", "command_id": "attack-ares", "actor_id": "hero", "npc_id": ARES });
    let refusal = resolve(&attack, &state, hero()).expect_err("бой с королём не начинается");
    assert!(refusal.contains("SCENARIO_NPC_PROTECTED"), "{refusal}");
    assert!(refusal.contains("Арес"), "отказ называет лицо: {refusal}");
    // Удар-открытие из исследования по его фишке идёт через `AttackNpc` — и
    // получает тот же отказ.
    let strike = json!({ "command_type": "MakeAttack", "command_id": "strike-ares", "actor_id": "hero", "target_id": ARES, "weapon_id": "unarmed" });
    let refusal = resolve(&strike, &state, hero()).expect_err("удар-открытие по королю не начинает бой");
    assert!(refusal.contains("SCENARIO_NPC_PROTECTED"), "{refusal}");
    // Встреча с ним — ни ведущему, ни Режиссёру.
    let encounter = json!({ "command_type": "CreateEncounter", "command_id": "encounter-ares", "npc_id": ARES, "theme": "raiders", "difficulty": "medium", "seed": "P:1" });
    for context in [json!({ "isAdmin": true }), json!({ "isDirector": true })] {
        let refusal = resolve(&encounter, &state, context.clone()).expect_err("встреча с мирным лицом не собирается");
        assert!(refusal.contains("SCENARIO_NPC_PROTECTED"), "{context}: {refusal}");
    }
    let mut authored = encounter.clone();
    authored.as_object_mut().expect("команда").remove("npc_id");
    authored["authored_npc_id"] = json!(IVARA);
    assert!(resolve(&authored, &state, json!({ "isAdmin": true })).expect_err("и по authored_npc_id").contains("SCENARIO_NPC_PROTECTED"));
    // Урон командой ведущего — тоже нет.
    let harm = json!({ "command_type": "HarmNpc", "command_id": "harm-ares", "npc_id": ARES, "amount": 5 });
    let refusal = resolve(&harm, &state, json!({ "isAdmin": true })).expect_err("урона королю нет");
    assert!(refusal.contains("SCENARIO_NPC_PROTECTED"), "{refusal}");
    // Противник сюжета защиты не получает: отказ, если будет, — не этот.
    let lomar = json!({ "command_type": "AttackNpc", "command_id": "attack-lomar", "actor_id": "hero", "npc_id": LOMAR });
    if let Err(error) = resolve(&lomar, &state, hero()) {
        assert!(!error.contains("SCENARIO_NPC_PROTECTED"), "{error}");
    }
    let harm_lomar = json!({ "command_type": "HarmNpc", "command_id": "harm-lomar", "npc_id": LOMAR, "amount": 5 });
    if let Err(error) = resolve(&harm_lomar, &state, json!({ "isAdmin": true })) {
        assert!(!error.contains("SCENARIO_NPC_PROTECTED"), "{error}");
    }
    // Вне сценария — прежние правила.
    if let Err(error) = resolve(&attack, &persistent(state), hero()) {
        assert!(!error.contains("SCENARIO_NPC_PROTECTED"), "{error}");
    }
}

#[test]
fn a_witnessed_assault_puts_the_party_on_the_wanted_list_at_once() {
    let state = stormberg(&[ARES, IVARA]);
    let events = resolve(&assault(ARES), &state, hero()).expect("нападение");
    let after = replay_events(&state, &events).expect("replay");
    assert_eq!(after, replay_events(&state, &events).expect("повтор"), "replay детерминирован");
    let deed = after["world_deeds"]["deeds"].as_array().and_then(|deeds| deeds.last()).cloned().expect("поступок");
    let witnesses: Vec<&str> = deed["witness_ids"].as_array().expect("свидетели").iter().filter_map(Value::as_str).collect();
    assert!(witnesses.contains(&IVARA), "Ивара видела: {witnesses:?}");
    assert_eq!(wanted_level_here(&after), 1, "одно нападение при свидетелях — сразу «приметили»: {:#}", after["law"]);
    assert_eq!(wanted_price_bps(&after), 250, "торговцы поднимают цену");
    assert!(guard_encounter_trigger_for(&after, &json!({ "commandId": "next" })).is_some(), "стража остановит при следующей встрече");
}

#[test]
fn an_assault_without_other_witnesses_stays_below_the_wanted_list() {
    let state = stormberg(&[ARES]);
    let events = resolve(&assault(ARES), &state, hero()).expect("нападение");
    let after = replay_events(&state, &events).expect("replay");
    assert_eq!(wanted_level_here(&after), 0, "с глазу на глаз — как прежде: {:#}", after["law"]);
    assert!(guard_encounter_trigger_for(&after, &json!({ "commandId": "next" })).is_none());
}

/// Журнал старой кампании (`v1`) не пересчитывается: то же нападение при
/// свидетелях стоит закону прежнее одно очко.
#[test]
fn an_old_assault_event_replays_with_the_old_wanted_rule() {
    let state = stormberg(&[ARES, IVARA]);
    let mut events = resolve(&assault(ARES), &state, hero()).expect("нападение");
    for event in events.iter_mut().filter(|event| event["event_type"] == "NpcAssaulted") {
        event["payload"]["policy_id"] = json!(ASSAULT_POLICY_ID_V1);
    }
    let after = replay_events(&state, &events).expect("replay старого события");
    assert_eq!(wanted_level_here(&after), 0, "{:#}", after["law"]);
    let crimes = after["law"]["crimes"].to_string();
    assert!(crimes.contains("\"points\":1"), "старое событие — одно очко: {crimes}");
}
