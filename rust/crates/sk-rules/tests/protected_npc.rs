//! Мирные сюжетные лица (решение владельца Р11) и розыск за нападение при
//! свидетелях (Р12) через Rules Engine.
//!
//! С Аресом бой возможен после согласия отряда. Для остальных семи лиц
//! действуют `AssaultNpc` и прежние гарантии Р11. Вольная кампания того же
//! мира не требует решения отряда о судьбе Ареса.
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
use sk_scenario::protected_npcs::{ares_dead, crown_conflict, crown_independent, HOSTILITY_DECISION_COMMAND, INDEPENDENT_QUEST_ID};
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

fn attack_king() -> Value {
    json!({ "command_type": "AttackNpc", "command_id": "attack-ares", "actor_id": "hero", "npc_id": ARES })
}

fn resolve_vote(open: &Value, option: &str) -> Value {
    let input = json!({ "interactionId": open["agentInteraction"]["id"], "heroId": "hero", "optionId": option });
    let result = sk_memory::party_decision::resolve_party_vote(open, &input).expect("голос игрока");
    replay_events(open, result["events"].as_array().expect("события голосования")).expect("состояние решения")
}

#[test]
fn proposing_an_attack_spends_nothing_even_for_a_single_player() {
    let mut state = stormberg(&[ARES, IVARA]);
    state["world_offices"] = json!({ "schema_version": 1, "offices": [{
        "id": "office:astohan-crown", "title": "Корона Валедора", "holder_npc_id": ARES,
        "status": "held", "defender_npc_ids": [IVARA], "visibility": "party",
    }] });
    let strike = json!({ "command_type": "MakeAttack", "command_id": "strike-ares", "actor_id": "hero", "target_id": ARES, "weapon_id": "unarmed" });
    for action in [attack_king(), strike] {
        let events = resolve(&action, &state, hero()).expect("предложение нападения");
        assert_eq!(events.len(), 1, "{events:#?}");
        assert_eq!(events[0]["event_type"], "PartyDecisionOpened");
        assert_eq!(events[0]["payload"]["request_command_type"], action["command_type"]);
        let open = replay_events(&state, &events).expect("голосование");
        let card = &open["agentInteraction"];
        assert_eq!(card["scenarioHostility"]["npcId"], ARES);
        assert_eq!(card["requiredVotes"], 1);
        assert!(!crown_independent(&open) && !crown_conflict(&open));
        let finish = json!({ "command_type": HOSTILITY_DECISION_COMMAND, "command_id": "finish", "interaction_id": card["id"] });
        let server = json!({ "isDirector": true });
        assert!(resolve(&finish, &open, server.clone()).expect_err("ещё не голосовали").contains("PARTY_DECISION_REQUIRED"));
        let declined = resolve_vote(&open, "decline");
        let pass = resolve(&finish, &declined, server.clone()).expect("отказ");
        assert_eq!(pass.len(), 1);
        assert_eq!(pass[0]["event_type"], "PartyDecisionConsumed");
        let after = replay_events(&declined, &pass).expect("сняли голосование");
        assert!(after["agentInteraction"].is_null() && !crown_independent(&after));
        let accepted = resolve_vote(&open, "accept");
        assert!(resolve(&finish, &accepted, hero()).is_err(), "сам игрок не исполняет решение");
        let mut stale = accepted.clone();
        stale["npc_world"]["vitals"][ARES] = json!({"hp":0,"max_hp":168,"alive":false});
        let skipped = resolve(&finish, &stale, server.clone()).expect("цель уже недоступна");
        assert_eq!(skipped.len(), 1);
        assert!(skipped[0]["payload"]["unavailable"].is_string());
        let started = resolve(&finish, &accepted, server.clone()).expect("бой по результатам голосования");
        for kind in ["PartyDecisionConsumed", "EncounterCreated", "CombatStarted", "WorldFactRecorded"] {
            assert_eq!(events_of(&started, kind).len(), 1, "{kind}");
        }
        assert!(events_of(&started, "DamageApplied").is_empty());
        let battle = replay_events(&accepted, &started).expect("бой");
        assert_eq!(battle["mechanics"]["encounter"]["enemy_ids"], json!([ARES]));
        assert!(battle["agentInteraction"].is_null() && battle["mechanics"]["combat"]["active"] == true);
        assert!(crown_independent(&battle) && crown_conflict(&battle) && !ares_dead(&battle));
        assert!(battle["worldMemory"]["quests"].as_array().unwrap().iter().any(|q| q["id"] == INDEPENDENT_QUEST_ID && q["status"] == "active"));
        assert!(resolve(&finish, &battle, server).is_err(), "решение исполняется один раз");
    }
}

#[test]
fn an_encounter_or_damage_cannot_replace_the_decision() {
    let state = stormberg(&[ARES, IVARA]);
    for command in [
        json!({ "command_type": "CreateEncounter", "command_id": "encounter", "npc_id": ARES, "theme": "raiders", "difficulty": "medium", "seed": "P:1" }),
        json!({ "command_type": "HarmNpc", "command_id": "harm", "npc_id": ARES, "amount": 5 }),
    ] {
        let denied = resolve(&command, &state, json!({ "isAdmin": true })).expect_err("нельзя обойти решение");
        assert!(denied.contains("SCENARIO_HOSTILITY_CONFIRMATION_REQUIRED"), "{denied}");
    }
    let forged = json!({ "allowedActorIds": ["hero"], "scenarioHostilityResolution": true });
    assert!(resolve(&attack_king(), &state, forged).expect_err("нет карточки и голосов").contains("SCENARIO_HOSTILITY_CONFIRMATION_REQUIRED"));
    let free = resolve(&attack_king(), &persistent(state), hero()).expect("вне сценария действуют обычные правила");
    assert_eq!(events_of(&free, "CombatStarted").len(), 1);
    assert_eq!(events_of(&free, "PartyDecisionOpened").len(), 0);
}

#[test]
fn striking_the_marshal_is_an_assault_not_a_fight() {
    let state = stormberg(&[ARES, IVARA]);
    let events = resolve(&assault(IVARA), &state, hero()).expect("Ивара остаётся под защитой");
    let assaulted = events_of(&events, "NpcAssaulted");
    assert_eq!(assaulted.len(), 1);
    assert_eq!(assaulted[0]["payload"]["policy_id"], ASSAULT_POLICY_ID);
    for kind in ["CombatStarted", "EncounterCreated", "DamageApplied", "NpcHarmed"] {
        assert!(events_of(&events, kind).is_empty(), "без боя и урона: {kind}");
    }
    let free = resolve(&assault(IVARA), &persistent(state), hero()).expect_err("с листом — бой, а не побои");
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
    assert!(refusal.contains("SCENARIO_HOSTILITY_CONFIRMATION_REQUIRED"), "{refusal}");
    let mut marshal = command.clone();
    marshal["target_ids"] = json!(["enemy", IVARA]);
    let refusal = resolve(&marshal, &state, hero()).expect_err("Ивара защищена независимо от голосования об Аресе");
    assert!(refusal.contains("SCENARIO_NPC_PROTECTED"), "{refusal}");
    let free = resolve(&command, &persistent(state), hero()).expect("в вольной кампании есть две цели");
    assert_eq!(events_of(&free, "SpellSavingThrowResolved").len(), 2);
}

#[test]
fn every_road_to_a_fight_with_a_protected_npc_is_refused() {
    let state = stormberg(&[ARES, IVARA, LOMAR]);
    let attack = json!({ "command_type": "AttackNpc", "command_id": "attack-ivara", "actor_id": "hero", "npc_id": IVARA });
    let refusal = resolve(&attack, &state, hero()).expect_err("бой с маршалом не начинается");
    assert!(refusal.contains("SCENARIO_NPC_PROTECTED"), "{refusal}");
    assert!(refusal.contains("Ивара"), "отказ называет лицо: {refusal}");
    // Удар-открытие из исследования по его фишке идёт через `AttackNpc` — и
    // получает тот же отказ.
    let strike = json!({ "command_type": "MakeAttack", "command_id": "strike-ivara", "actor_id": "hero", "target_id": IVARA, "weapon_id": "unarmed" });
    let refusal = resolve(&strike, &state, hero()).expect_err("удар-открытие по маршалу не начинает бой");
    assert!(refusal.contains("SCENARIO_NPC_PROTECTED"), "{refusal}");
    // Встреча с ним — ни ведущему, ни Режиссёру.
    let encounter = json!({ "command_type": "CreateEncounter", "command_id": "encounter-ivara", "npc_id": IVARA, "theme": "raiders", "difficulty": "medium", "seed": "P:1" });
    for context in [json!({ "isAdmin": true }), json!({ "isDirector": true })] {
        let refusal = resolve(&encounter, &state, context.clone()).expect_err("встреча с мирным лицом не собирается");
        assert!(refusal.contains("SCENARIO_NPC_PROTECTED"), "{context}: {refusal}");
    }
    let mut authored = encounter.clone();
    authored.as_object_mut().expect("команда").remove("npc_id");
    authored["authored_npc_id"] = json!(IVARA);
    assert!(resolve(&authored, &state, json!({ "isAdmin": true })).expect_err("и по authored_npc_id").contains("SCENARIO_NPC_PROTECTED"));
    // Урон командой ведущего — тоже нет.
    let harm = json!({ "command_type": "HarmNpc", "command_id": "harm-ivara", "npc_id": IVARA, "amount": 5 });
    let refusal = resolve(&harm, &state, json!({ "isAdmin": true })).expect_err("урона маршалу нет");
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
    let events = resolve(&assault(IVARA), &state, hero()).expect("нападение");
    let after = replay_events(&state, &events).expect("replay");
    assert_eq!(after, replay_events(&state, &events).expect("повтор"), "replay детерминирован");
    let deed = after["world_deeds"]["deeds"].as_array().and_then(|deeds| deeds.last()).cloned().expect("поступок");
    let witnesses: Vec<&str> = deed["witness_ids"].as_array().expect("свидетели").iter().filter_map(Value::as_str).collect();
    assert!(witnesses.contains(&ARES), "Арес видел: {witnesses:?}");
    assert_eq!(wanted_level_here(&after), 1, "одно нападение при свидетелях — сразу «приметили»: {:#}", after["law"]);
    assert_eq!(wanted_price_bps(&after), 250, "торговцы поднимают цену");
    assert!(guard_encounter_trigger_for(&after, &json!({ "commandId": "next", "actor_id":"hero" })).is_some(), "стража остановит виновника при следующей встрече");
    assert!(guard_encounter_trigger_for(&after, &json!({ "commandId": "others" })).is_none(), "весь отряд за героя не останавливают");
}

#[test]
fn an_assault_without_other_witnesses_stays_below_the_wanted_list() {
    let state = stormberg(&[IVARA]);
    let events = resolve(&assault(IVARA), &state, hero()).expect("нападение");
    let after = replay_events(&state, &events).expect("replay");
    assert_eq!(wanted_level_here(&after), 0, "с глазу на глаз — как прежде: {:#}", after["law"]);
    assert!(guard_encounter_trigger_for(&after, &json!({ "commandId": "next" })).is_none());
}

/// Журнал старой кампании (`v1`) не пересчитывается: то же нападение при
/// свидетелях стоит закону прежнее одно очко.
#[test]
fn an_old_assault_event_replays_with_the_old_wanted_rule() {
    let state = stormberg(&[ARES, IVARA]);
    let mut events = resolve(&assault(IVARA), &state, hero()).expect("нападение");
    for event in events.iter_mut().filter(|event| event["event_type"] == "NpcAssaulted") {
        event["payload"]["policy_id"] = json!(ASSAULT_POLICY_ID_V1);
        event["payload"].as_object_mut().unwrap().remove("law_actor_id");
    }
    let after = replay_events(&state, &events).expect("replay старого события");
    assert_eq!(wanted_level_here(&after), 0, "{:#}", after["law"]);
    let crimes = after["law"]["crimes"].to_string();
    assert!(crimes.contains("\"points\":1"), "старое событие — одно очко: {crimes}");
}

#[test]
fn old_defeat_is_only_an_offer_and_does_not_change_replay_or_revive_anyone() {
    use sk_rules::resolve::crown_trial::{held, legacy_offer, DECIDE, PROPOSE};
    let mut before = stormberg(&[ARES]);
    before["enemies"] = json!([{"id":ARES, "name":"Арес", "hp":64, "maxHp":168, "alive":true}]);
    before["partyMemberIds"] = json!(["hero","fallen"]);
    before["players"].as_array_mut().expect("герои").push(json!({"id":"fallen","name":"Рина","character":"Рина","hp":0,"maxHp":30,"alive":false}));
    before["mechanics"]["death"] = json!({"campaign_status":"active","heroes":{"fallen":{"status":"dead"}},"saving_throws":{}});
    before["mechanics"]["encounter"] = json!({"id":"fight","status":"active","enemy_ids":[ARES]});
    let events = vec![
        json!({"event_type":"CombatEnded","event_id":"end","payload":{"reason":"party_incapacitated","round":3}}),
        json!({"event_type":"EncounterEnded","event_id":"loss","payload":{"encounter_id":"fight","enemy_ids":[ARES],"outcome":"party_incapacitated","reason":"party_incapacitated"}}),
    ];
    let old = replay_events(&before, &events).expect("старый бой");
    assert!(old["mechanics"].get("crown_trial").is_none() && !held(&old));
    assert_eq!(legacy_offer(&old).expect("продолжение")["survivors"], json!(["hero"]));
    assert_eq!(old, replay_events(&before, &events).expect("повтор"));
    let mut recovered = old.clone();
    recovered["enemies"][0]["alive"] = json!(false);
    recovered["mechanics"]["conditions"][ARES] = json!([{"id":"fled"}]);
    assert!(legacy_offer(&recovered).is_some(), "король ушёл после победы, но не погиб");
    let mut dead = old.clone();
    dead["npc_world"]["vitals"][ARES] = json!({"alive":false,"hp":0});
    assert!(legacy_offer(&dead).is_none());
    let mut defeated = old.clone();
    defeated["enemies"][0]["hp"] = json!(0);
    assert!(legacy_offer(&defeated).is_none());
    let mut elsewhere = old.clone();
    elsewhere["scene"]["location_id"] = json!("astohan-ash-watch");
    assert!(legacy_offer(&elsewhere).is_none());
    for (choice, statement, outcome) in [("serve","","served"), ("defend","Приношу извинения.","sentenced"), ("escape","","escaped")] {
        let mut state = old.clone();
        state["players"][0]["abilities"] = json!({"cha":8,"dex":20});
        let action = json!({"command_type":PROPOSE,"actor_id":"hero","command_id":choice,"choice":choice,"statement":statement});
        let context = json!({"allowedActorIds":["hero"],"crownTrialVoters":{"eligibleHeroIds":["hero"]}});
        let proposed = resolve(&action, &state, context).expect("предложение");
        let open = replay_events(&state, &proposed).expect("голосование");
        let expiry = sk_memory::party_decision::party_decision_expiry_events(&open, Some(9_000_000_000_000.0)).expect("нет срока");
        assert_eq!(expiry["events"], json!([]));
        let approved = resolve_vote(&open, "accept");
        let finish = json!({"command_type":DECIDE,"command_id":"judge","interaction_id":approved["agentInteraction"]["id"]});
        let result = resolve(&finish, &approved, json!({"isDirector":true})).expect("решение");
        let after = replay_events(&approved, &result).expect("приговор");
        assert_eq!(after["mechanics"]["crown_trial"]["status"], outcome);
        assert!(legacy_offer(&after).is_none() && !held(&after));
        assert_eq!(after["mechanics"]["death"]["heroes"]["fallen"]["status"], "dead");
        assert_eq!(after["players"][1]["hp"], 0);
        assert_eq!(after, replay_events(&approved, &result).expect("повтор приговора"));
    }
}

#[test]
fn attack_cantrips_cannot_bypass_story_protection_with_direct_or_later_beams() {
    const OREN: &str = "astohan-oren";
    for (class, id, rider) in [
        ("wizard","chill-touch","healing-blocked"),
        ("wizard","frostbite","disadvantage-next-weapon-attack"),
        ("wizard","shocking-grasp","no-reactions"),
        ("warlock","eldritch-blast",""),
    ] {
        let mut state = stormberg(&[ARES, IVARA, OREN]);
        // Все трое в пяти футах от героя (5,4). По диагонали касание недоступно.
        state["npc_world"]["placements"][0]["y"] = json!(4);
        state["npc_world"]["placements"][2]["y"] = json!(4);
        state["players"][0] = sk_core::js::spread(&state["players"][0], json!({
            "x":5,"y":4,"characterClass":class,"level":11,"proficiency":4,"abilities":{"int":18,"cha":18},
            "knownSpellIds":[id],"preparedSpellIds":[id],"inventory":[]
        }));
        state["enabled_house_rules"] = json!(["skazanie:2014-preview-legacy-catalogs-v1"]);
        state["scene"]["cells"] = Value::Array((0..48).map(|i| json!({"x":i%8,"y":i/8,"type":"floor","revealed":true})).collect());
        state["enemies"] = json!([{"id":"enemy","hp":30,"maxHp":30,"armor":10,"x":4,"y":2,"alive":true}]);
        state["mechanics"]["combat"] = json!({
            "active":true,"round":1,"active_index":0,"initiative":[{"actor_id":"hero"},{"actor_id":"enemy"}],
            "action_economy":{"hero":{"action":true,"bonus_action":true,"reaction":true}}
        });
        for (target, code) in [(ARES,"SCENARIO_HOSTILITY_CONFIRMATION_REQUIRED"),(IVARA,"SCENARIO_NPC_PROTECTED")] {
            let mut command = json!({
                "command_type":"CastSpell","command_id":"direct","actor_id":"hero","spell_id":id,
                "target_ids":[target],"server_authoritative":true
            });
            if id == "eldritch-blast" {
                command["target_ids"] = json!(["enemy",target]);
                command["beam_target_ids"] = json!(["enemy","enemy",target]);
            }
            let refusal = resolve(&command,&state,hero()).expect_err("сюжетная защита до броска");
            assert!(refusal.contains(code),"{id}: {refusal}");
        }
        // В вольной кампании разрешённая цель с листом остаётся мирным
        // NPC сцены. Состояние из события должно пережить удаление прокси.
        if !rider.is_empty() {
            let free = persistent(state);
            let command = json!({
                "command_type":"CastSpell","command_id":"civilian","actor_id":"hero","spell_id":id,
                "target_ids":[OREN],"server_authoritative":true
            });
            let events = resolve(&command,&free,hero()).unwrap_or_else(|e| panic!("{id}: {e}"));
            assert!(events_of(&events,"ConditionAdded").iter().any(|e| e["target_ids"][0] == OREN && e["payload"]["condition"] == rider), "{id}: {events:?}");
            let after = replay_events(&free,&events).expect("повтор без временного листа NPC");
            assert!(sk_core::game::condition_ids(&after,OREN).contains(rider), "{id}");
        }
    }
}
