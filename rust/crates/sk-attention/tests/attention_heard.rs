//! Внимание Саргата слышно (план Асстохана, задача 4.3): громкие поступки под
//! наблюдением поднимают счёт, на порогах мир подаёт знак, а тихий и громкий
//! прогон одного маршрута приходят к разному финалу. Контекст кампании —
//! общий контекст эталона `fixtures/scenario-attention.json` (только чтение).

use std::sync::LazyLock;

use serde_json::{json, Value};
use sk_attention::attention_heard::*;
use sk_attention::scenario_attention::*;

const FIXTURE: &str = include_str!("../fixtures/scenario-attention.json");
static DATA: LazyLock<Value> = LazyLock::new(|| serde_json::from_str(FIXTURE).expect("эталон — JSON"));

const HERO: &str = "attention-hero";

/// NPC обоих поселений под наблюдением: осведомитель и прохожий.
fn npcs() -> Value {
    let npc = |id: &str, name: &str, place: &str| json!({ "id": id, "name": name, "location_id": place, "available": true, "public_summary": format!("{name} из этих мест.") });
    json!([
        npc("astohan-toban", "Тобан", "astohan-redstone"),
        npc("redstone-villager", "Прохожий с корзиной", "astohan-redstone"),
        npc("astohan-lars", "Ларс", "astohan-mittlayd"),
        npc("mittlayd-villager", "Торговка рыбой", "astohan-mittlayd"),
    ])
}

/// Кампания Асстохана в месте `location_id` с реестром `ledger`.
fn state_at(location_id: &str, ledger: &Value) -> Value {
    let mut state = DATA["tables"]["context"].clone();
    state["scene"] = json!({ "location_id": location_id });
    state["partyMemberIds"] = json!([HERO]);
    state["social"] = json!({ "npcs": npcs() });
    state["scenario_attention"] = ledger.clone();
    state
}

fn conversation(npc_id: &str, message: &str, skill: Option<&str>) -> Value {
    let mut conversation = json!({ "npc_id": npc_id, "hero_id": HERO, "player_message": message });
    if let Some(skill) = skill {
        conversation["check"] = json!({ "skill": skill, "success": true });
    }
    json!({ "event_id": format!("ev-{npc_id}-{message}"), "event_type": "NpcConversationRecorded", "actor_id": HERO, "payload": { "conversation": conversation } })
}

fn assault(npc_id: &str) -> Value {
    json!({ "event_id": format!("ev-assault-{npc_id}"), "command_id": format!("assault-{npc_id}"), "event_type": "NpcAssaulted", "actor_id": HERO,
        "payload": { "npc_id": npc_id, "hero_id": HERO } })
}

/// Запись ведущего, которую сервер дописал бы к событиям команды.
fn noticed(payload: &Value, index: usize) -> Value {
    json!({ "event_id": format!("ev-loud-{index}"), "event_type": SCENARIO_LOUD_DEED_EVENT, "actor_id": HERO, "visibility": "gm_only", "payload": payload })
}

#[test]
fn only_witnesses_in_earshot_can_report_spell_thunder() {
    let mut state = state_at("astohan-redstone", &normalize_scenario_attention_state(None));
    state["players"] = json!([{"id":HERO}]);
    let boom = |ids: Value| json!({"event_type":"SpellThunderHeard","actor_id":HERO,"visibility":"gm_only",
        "payload":{"schema_version":1,"spell_id":"thunderclap","witness_ids":ids}});
    assert!(scenario_loud_deeds(&state, &[boom(json!(["astohan-lars"]))]).is_empty());
    let found = scenario_loud_deeds(&state, &[boom(json!(["astohan-lars","redstone-villager"]))]);
    assert_eq!(found.len(),1);
    assert_eq!(found[0]["witness_ids"],json!(["redstone-villager"]));
}

#[test]
fn a_loud_deed_needs_a_watched_place_people_around_and_a_loud_kind() {
    let empty = normalize_scenario_attention_state(None);
    let redstone = state_at("astohan-redstone", &empty);
    let threat = conversation("astohan-toban", "Хватаю мельника за ворот: говори, кому носишь вести!", Some("intimidation"));
    let found = scenario_loud_deeds(&redstone, std::slice::from_ref(&threat));
    assert_eq!(found.len(), 1, "{found:?}");
    assert_eq!(found[0]["deed"], json!("intimidation"));
    assert_eq!(found[0]["target_id"], json!("astohan-toban"));
    assert_eq!(found[0]["hero_id"], json!(HERO));
    assert_eq!(found[0]["location_id"], json!("astohan-redstone"));
    assert_eq!(found[0]["witness_ids"], json!(["astohan-toban", "redstone-villager"]), "разнесут и прохожий, и сам допрошенный");

    let watch = state_at("astohan-ash-watch", &empty);
    assert!(scenario_loud_deeds(&watch, std::slice::from_ref(&threat)).is_empty(), "на заставе за отрядом не следят");
    let mut alone = redstone.clone();
    alone["social"]["npcs"] = json!([npcs()[0].clone()]);
    assert_eq!(scenario_loud_deeds(&alone, std::slice::from_ref(&threat))[0]["witness_ids"], json!(["astohan-toban"]), "запуганный один на один всё равно расскажет");
    let mut empty_place = redstone.clone();
    empty_place["social"]["npcs"] = json!([]);
    let hay = json!({ "event_type": "SceneObjectOperated", "command_id": "ignite-0", "actor_id": HERO, "payload": { "prop_id": "redstone:hay", "kind": "furnishing", "intent": "ignite" } });
    assert!(scenario_loud_deeds(&empty_place, &[hay]).is_empty(), "без людей вокруг поджог не слышно");
    let persuasion = conversation("astohan-toban", "Прошу мельника рассказать, кому он носит вести", Some("persuasion"));
    assert!(scenario_loud_deeds(&redstone, &[persuasion]).is_empty(), "уговоры — не шум");
    let stranger = conversation("astohan-ash-stranger", "Говори, кто ты!", Some("intimidation"));
    assert!(scenario_loud_deeds(&redstone, &[stranger]).is_empty(), "угрозы незнакомцу считает его сцена");
    let mut fighting = redstone.clone();
    fighting["mechanics"] = json!({ "combat": { "active": true } });
    assert!(scenario_loud_deeds(&fighting, std::slice::from_ref(&threat)).is_empty(), "бой считает своё правило");
    let started = json!({ "event_type": "CombatStarted", "payload": {} });
    assert!(scenario_loud_deeds(&redstone, &[threat.clone(), started]).is_empty());

    let blow = scenario_loud_deeds(&redstone, &[assault("redstone-villager")]);
    assert_eq!(blow.len(), 1);
    assert_eq!(blow[0]["deed"], json!("violence"));
    assert!(blow[0]["witness_ids"].as_array().is_some_and(|ids| ids.contains(&json!("astohan-toban")) && ids.contains(&json!("redstone-villager"))), "{blow:?}");
    let arson = json!({ "event_type": "SceneObjectOperated", "command_id": "ignite-1", "actor_id": HERO, "payload": { "prop_id": "redstone:hay", "kind": "furnishing", "intent": "ignite" } });
    assert_eq!(scenario_loud_deeds(&redstone, &[arson])[0]["deed"], json!("arson"), "поджог в поселении слышно");
    let cost = json!({ "event_type": "FreeActionCostPaid", "actor_id": HERO, "payload": { "hero_id": HERO, "cost": "attention", "activity": "theft", "ruling_id": "r-1", "witness_ids": ["redstone-villager"] } });
    assert!(scenario_loud_deeds(&redstone, &[cost]).is_empty(), "цену сорванной кражи уже считает правило 3.2");
    let threat_twice = scenario_loud_deeds(&redstone, &[threat.clone(), threat]);
    assert_eq!(threat_twice.len(), 1, "один поступок команды — одна запись");
}

#[test]
fn a_loud_deed_record_raises_once_per_deed_target_and_visit() {
    let empty = normalize_scenario_attention_state(None);
    let redstone = state_at("astohan-redstone", &empty);
    let payload = scenario_loud_deeds(&redstone, &[conversation("astohan-toban", "Говори!", Some("intimidation"))]).remove(0);
    let first = apply_scenario_attention_event(Some(&empty), Some(&noticed(&payload, 1)), &redstone);
    assert_eq!(first["value"], json!(1));
    assert_eq!(first["history"][0]["reason"], json!("loud-intimidation"));
    let again = apply_scenario_attention_event(Some(&first), Some(&noticed(&payload, 2)), &redstone);
    assert_eq!(again["value"], json!(1), "тот же допрос того же человека за визит — один шаг");
    let moved = apply_scenario_attention_event(Some(&again), Some(&json!({ "event_type": "SceneAdvanced" })), &redstone);
    let next_visit = apply_scenario_attention_event(Some(&moved), Some(&noticed(&payload, 3)), &redstone);
    assert_eq!(next_visit["value"], json!(2), "новый визит — новый шаг");
    // Не больше двух шагов громких поступков за визит: драка с тремя людьми
    // за вечер не приводит незнакомца одна.
    let mut ledger = moved.clone();
    let mut values = Vec::new();
    for (index, target) in ["astohan-toban", "redstone-villager", "redstone-smith"].iter().enumerate() {
        let mut blow = payload.clone();
        blow["deed"] = json!("violence");
        blow["target_id"] = json!(target);
        ledger = apply_scenario_attention_event(Some(&ledger), Some(&noticed(&blow, 10 + index)), &redstone);
        values.push(ledger["value"].clone());
    }
    assert_eq!(SCENARIO_LOUD_DEED_VISIT_LIMIT, 2);
    assert_eq!(values, vec![json!(2), json!(3), json!(3)], "с прежней единицы: третий громкий поступок визита счёт не двигает");
    // Запись без счёта сценария ничего не меняет.
    assert_eq!(apply_scenario_attention_event(Some(&empty), Some(&noticed(&payload, 4)), &json!({}))["value"], json!(0));
}

#[test]
fn omens_come_once_per_threshold_where_they_fit() {
    let at = |value: i64, place: &str| state_at(place, &json!({ "value": value }));
    assert_eq!(scenario_omen_due(&at(1, "astohan-mittlayd")), None, "до второго порога мир молчит");
    let second = at(2, "astohan-mittlayd");
    let rumor = scenario_omen_due(&second).expect("слух на втором пороге");
    assert_eq!(rumor["id"], json!("ash-whispers"));
    assert_eq!(scenario_omen_due(&at(2, "astohan-ash-watch")), None, "на заставе слуху не у кого быть");

    let commands = scenario_omen_commands(&at(2, "astohan-mittlayd"));
    assert_eq!(commands[0]["command_type"], json!("StageScenarioOmen"), "знак — первым: без него слух не пишется");
    assert_eq!(commands[0]["omen_id"], json!("ash-whispers"));
    let rumor = commands.last().expect("слух");
    assert_eq!(rumor["command_type"], json!("RecordRumor"));
    assert_eq!(rumor["claim"]["holder_entity_id"], json!("astohan-lars"), "слух у первого местного по id");
    assert_eq!(rumor["claim"]["id"], json!(scenario_omen_rumor_id("ash-whispers")));
    assert!(rumor["claim"].get("predicate").is_none(), "предиката нет — словарь онтологии не расширяется");

    let staged = json!({ "event_type": SCENARIO_OMEN_EVENT, "payload": { "omen_id": "ash-whispers" } });
    let after = apply_scenario_attention_event(Some(&json!({ "value": 3 })), Some(&staged), &at(3, "astohan-mittlayd"));
    assert_eq!(after["value"], json!(3), "знак счёт не двигает");
    let mittlayd = state_at("astohan-mittlayd", &after);
    assert!(scenario_omen_staged(&mittlayd, "ash-whispers"));
    assert_eq!(scenario_omen_due(&mittlayd), None, "второй порог уже отмечен знаком");

    // На четвёртом пороге незнакомец порога `stranger_at` (3) приходит первым:
    // знаки ждут, а у причала, где сидит незнакомец, чужака не будет.
    let due_stranger = state_at("astohan-mittlayd", &json!({ "value": 4, "counted": ["omen:ash-whispers"] }));
    assert_eq!(scenario_omen_due(&due_stranger), None, "пора прийти незнакомцу — знаки ждут");
    let stranger_here = state_at("astohan-mittlayd", &json!({ "value": 4, "counted": ["omen:ash-whispers"], "stranger": { "stage": "arrived", "location_id": "astohan-mittlayd" } }));
    assert_eq!(scenario_omen_due(&stranger_here).expect("осведомитель на месте")["id"], json!("lars-afraid"), "при незнакомце у причала — не чужак, а испуганный Ларс");
    let gone = json!({ "stage": "revealed", "location_id": "astohan-redstone" });
    let mut four = state_at("astohan-mittlayd", &json!({ "value": 4, "counted": ["omen:ash-whispers"], "stranger": gone }));
    assert_eq!(scenario_omen_due(&four).expect("чужак в порту")["id"], json!("port-watcher"));
    let redstone = state_at("astohan-redstone", &json!({ "value": 4, "counted": ["omen:ash-whispers"], "stranger": gone }));
    assert_eq!(scenario_omen_due(&redstone).expect("испуганный мельник")["id"], json!("toban-afraid"));
    let mut exposed = redstone.clone();
    exposed["scenario_attention"]["informants"] = json!({ "toban": "expose" });
    assert_eq!(scenario_omen_due(&exposed), None, "выданный осведомитель уже не пугается");
    for outcome in ["release", "turn"] {
        let mut decided = redstone.clone();
        decided["scenario_attention"]["informants"] = json!({ "toban": outcome });
        assert_eq!(scenario_omen_due(&decided), None, "судьба Тобана решена ({outcome}) — знака о нём нет");
    }
    // Тобана увели или убили: знака о нём нет, но порог не сгорает впустую —
    // его закроет первый уместный знак того же порога в другом месте.
    let mut led_away = redstone.clone();
    led_away["social"]["npcs"][0]["available"] = json!(false);
    assert_eq!(scenario_omen_due(&led_away), None, "Тобана нет в сцене");
    let mut dead = redstone.clone();
    dead["npc_world"] = json!({ "vitals": { "astohan-toban": { "alive": false, "hp": 0 } } });
    assert_eq!(scenario_omen_due(&dead), None, "мёртвый не роняет мешок");
    let later = state_at("astohan-mittlayd", &led_away["scenario_attention"]);
    assert_eq!(scenario_omen_due(&later).expect("порог открыт")["id"], json!("port-watcher"), "четвёртый порог ждёт уместного знака");
    four["mechanics"] = json!({ "combat": { "active": true } });
    assert_eq!(scenario_omen_due(&four), None, "посреди боя знака нет");
    let watcher = scenario_omen(&mittlayd, "port-watcher").expect("знак");
    let profile = scenario_omen_watcher_profile(&mittlayd, watcher).expect("профиль");
    assert_eq!(profile["known_fact_ids"], json!([]), "чужак знает только своё");
    assert_eq!(profile["location_id"], json!("astohan-mittlayd"));
    let payload = scenario_omen_payload(&mittlayd, watcher);
    let shown = payload.to_string();
    assert!(!shown.contains("\"at\"") && !shown.contains("watched") && !shown.contains("value"), "{shown}");
    assert!(shown.contains("причала"));
}

/// Один шаг маршрута: события команды, а в громком прогоне — и записи о
/// громких поступках, которые сервер дописал бы к ним.
fn step(ledger: Value, place: &str, events: &[Value], loud: bool, counter: &mut usize) -> Value {
    let state = state_at(place, &ledger);
    let mut all: Vec<Value> = events.to_vec();
    if loud {
        for payload in scenario_loud_deeds(&state, events) {
            *counter += 1;
            all.push(noticed(&payload, *counter));
        }
    }
    all.iter().fold(ledger, |ledger, event| apply_scenario_attention_event(Some(&ledger), Some(event), &state_at(place, &ledger)))
}

/// Знаки, которые выйдут на маршруте: после каждого шага — знак, если пора.
fn route(loud: bool) -> (Value, Vec<String>) {
    let mut counter = 0;
    let mut omens = Vec::new();
    let mut ledger = normalize_scenario_attention_state(None);
    let arrive = json!({ "event_type": "SceneAdvanced" });
    let visits: [(&str, &str, &str, &str); 2] = [
        ("astohan-redstone", "astohan-toban", "redstone-villager", "Где видели дракона?"),
        ("astohan-mittlayd", "astohan-lars", "mittlayd-villager", "Куда летает Саргат?"),
    ];
    for (place, informant, villager, question) in visits {
        ledger = step(ledger, place, std::slice::from_ref(&arrive), loud, &mut counter);
        // Расспрос о драконе — в обоих прогонах; в громком — с угрозами и
        // побоями при людях, в тихом — вежливо.
        let skill = if loud { "intimidation" } else { "persuasion" };
        ledger = step(ledger, place, &[conversation(informant, question, Some(skill))], loud, &mut counter);
        if loud {
            ledger = step(ledger, place, &[assault(villager)], loud, &mut counter);
        }
        // Незнакомец порога `stranger_at` приходит раньше знаков — как у
        // Режиссёра, где его шаг идёт вместо знака.
        if scenario_stranger_stage(&state_at(place, &ledger)) == Some("arrive") {
            let staged = json!({ "event_type": SCENARIO_STRANGER_EVENT, "payload": { "stage": "arrived", "location_id": place } });
            ledger = apply_scenario_attention_event(Some(&ledger), Some(&staged), &state_at(place, &ledger));
            omens.push(format!("stranger@{place}"));
        }
        let state = state_at(place, &ledger);
        if let Some(omen) = scenario_omen_due(&state) {
            let id = omen["id"].as_str().expect("id").to_string();
            let staged = json!({ "event_type": SCENARIO_OMEN_EVENT, "payload": scenario_omen_payload(&state, omen) });
            ledger = apply_scenario_attention_event(Some(&ledger), Some(&staged), &state);
            omens.push(id);
        }
    }
    (ledger, omens)
}

#[test]
fn the_loud_and_the_quiet_run_of_one_route_reach_different_finales() {
    let (quiet, quiet_omens) = route(false);
    let (loud, loud_omens) = route(true);
    assert_eq!(quiet["value"], json!(2), "{quiet}");
    assert_eq!(loud["value"], json!(6), "{loud}");
    assert_eq!(quiet_omens, ["ash-whispers"]);
    assert_eq!(loud_omens, ["stranger@astohan-redstone", "ash-whispers", "port-watcher"], "чужак в порту — не там, где сел незнакомец");
    let reasons: Vec<&str> = loud["history"].as_array().expect("история").iter().filter_map(|entry| entry["reason"].as_str()).collect();
    assert_eq!(reasons, ["questions", "loud-intimidation", "loud-violence", "questions", "loud-intimidation", "loud-violence"]);

    let boss = ["astohan-sargat".to_string()];
    let lair = |ledger: &Value| {
        let mut state = state_at("astohan-vulkanis-brazier", ledger);
        state["adventure"] = json!({ "history": [{ "location_id": "astohan-obsidian-pass" }] });
        state
    };
    let calm = scenario_finale_tactics(&lair(&quiet), &boss).expect("тихий прогон");
    assert_eq!(calm.to_value(), json!({ "readiness": "unaware", "surprise": "enemies", "ambush": null, "reason": "attention-low" }));
    let ready = scenario_finale_tactics(&lair(&loud), &boss).expect("громкий прогон");
    assert_eq!(ready.to_value(), json!({ "readiness": "ready", "surprise": "none", "ambush": { "theme": "warband", "difficulty": "medium" }, "reason": "attention-ready" }));
}
