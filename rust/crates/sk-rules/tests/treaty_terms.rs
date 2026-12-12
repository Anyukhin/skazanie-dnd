//! Гедрик и вира (план Асстохана, 5.2) через Rules Engine: в договоре с
//! Саргатом отряд выдаёт Гедрика или защищает его вирой. Выдача и защита дают
//! разные события и факты; нехватка денег — отказ до броска; вира делится
//! между кошельками по правилу и попадает в торговый журнал; клятва — обещание
//! Саргату со сроком; мёртвый или ушедший Гедрик — выбора нет, и договор это
//! говорит. Ответ HTTP, голосование двух игроков и перезапуск — контракт
//! `test/treaty-terms-api.test.mjs`.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;
use sk_scenario::line_outcomes::{gedrik_outcome, wergild_paid_cp, SCENARIO_LINES_KEY, SCENARIO_TREATY_TERMS_EVENT, SCENARIO_WERGILD_PAID_EVENT};

/// d20 всегда наибольшая: проверка Убеждения у Саргата проходит.
struct Highest;

impl Rng for Highest {
    fn randint(&mut self, _minimum: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok(maximum)
    }
}

/// Кости, которых быть не должно: отказ — до броска.
struct NoRolls;

impl Rng for NoRolls {
    fn randint(&mut self, _minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        panic!("отказ до проверки не требует броска")
    }
}

const GEDRIK: &str = "astohan-gedrik";
const SARGAT: &str = "astohan-sargat";
const LAIR: &str = "astohan-vulkanis-brazier";
const CLUE_PREFIX: &str = "fact:secret:scenario:astohan-dragon-hunt:";

fn hero(id: &str, gold: i64) -> Value {
    json!({ "id": id, "name": id, "character": id, "hp": 60, "maxHp": 60, "armor": 16, "x": 1, "y": 1, "level": 9,
        "abilities": { "str": 14, "dex": 12, "con": 14, "int": 10, "wis": 12, "cha": 16 },
        "inventory": [], "currency": { "copper": 0, "silver": 0, "gold": gold, "platinum": 0 } })
}

/// Логово Саргата: правда о походе раскрыта; `heroes` — (id, золото).
fn lair(heroes: &[(&str, i64)], gedrik: Option<Value>) -> Value {
    let players: Vec<Value> = heroes.iter().map(|(id, gold)| hero(id, *gold)).collect();
    let ids: Vec<&str> = heroes.iter().map(|(id, _)| *id).collect();
    let mut npcs = vec![json!({ "id": SARGAT, "name": "Саргат", "role": "дракон", "location": "Жаровня Вулканиса", "location_id": LAIR, "available": true, "public_summary": "Красный дракон равнин." })];
    npcs.extend(gedrik);
    json!({
        "sessionCode": "TREATY", "campaign": "Охота на Саргата", "partyMemberIds": ids, "activePlayerId": ids[0],
        "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0",
        "campaignConcept": { "campaign_mode": "adventure", "arc": { "version": "skazanie:scenario-arc-v1", "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } },
        "players": players,
        "enemies": [],
        "scene": { "turn": 1, "title": "Жаровня Вулканиса", "location": "Жаровня Вулканиса", "location_id": LAIR },
        "social": { "npcs": npcs },
        "worldMemory": { "facts": [], "knowledge_revealed": [
            { "fact_id": format!("{CLUE_PREFIX}stormberg-journal-page") },
            { "fact_id": format!("{CLUE_PREFIX}ares-confession") },
        ] },
        "engine_mode": "enforce",
    })
}

fn gedrik_profile() -> Value {
    json!({ "id": GEDRIK, "name": "Гедрик Сол", "role": "комендант", "location": "Лагерь Тихой Стражи", "location_id": "astohan-quiet-watch-camp", "available": true, "public_summary": "Комендант Тихой Стражи." })
}

fn treaty(id: &str, actor: &str, choice: Option<&str>) -> Value {
    let mut command = json!({ "command_type": "NegotiateScenarioTreaty", "command_id": id, "actor_id": actor });
    if let Some(choice) = choice {
        command["gedrik_choice"] = json!(choice);
    }
    command
}

fn as_hero(ids: &[&str]) -> Value {
    json!({ "allowedActorIds": ids })
}

#[test]
fn flight_rejects_direct_treaty_even_with_a_signed_confession() {
    let mut state = lair(&[("hero", 2_000)], Some(gedrik_profile()));
    state["mechanics"] = json!({ "encounter": { "id": "boss", "status": "ended", "outcome": "fled", "enemy_ids": [SARGAT] } });
    for signed in [false, true] {
        if signed {
            state["dialogues"] = json!({ "astohan-ares": { "flags": ["ares-signed-confession"] } });
        }
        let result = resolve_with(NoRolls, &treaty("offer", "hero", Some("protect")), &state, as_hero(&["hero"]));
        let error = result.expect_err("после бегства не открываем голосование и не списываем виру");
        assert!(error.contains("Договариваться больше не с кем"), "{error}");
    }
}

#[test]
fn loss_of_the_king_does_not_replace_missing_evidence() {
    let mut state = lair(&[("hero", 2_000)], None);
    state["npc_world"] = json!({ "vitals": { "astohan-ares": { "alive": false } } });
    state["worldMemory"]["knowledge_revealed"] = json!([{ "fact_id": format!("{CLUE_PREFIX}stormberg-journal-page") }]);
    let error = resolve_with(NoRolls, &treaty("offer", "hero", None), &state, as_hero(&["hero"])).expect_err("одной улики недостаточно");
    assert!(error.contains("SCENARIO_TREATY_TRUTH_MISSING"), "{error}");
}

#[test]
fn empty_voter_snapshot_cannot_authorize_a_treaty() {
    let state = lair(&[("hero", 2_000)], None);
    let context = json!({ "allowedActorIds": ["hero"], "scenarioTreatyVoters": { "eligibleVoterIds": [] } });
    let error = resolve_with(NoRolls, &treaty("offer", "hero", None), &state, context).expect_err("голосующие не определены");
    assert!(error.contains("PARTY_DECISION_REQUIRED"), "{error}");
}

fn resolve_with(rng: impl Rng + 'static, command: &Value, state: &Value, context: Value) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(rng, "treaty"));
    let mut uuid = sequence_uuids("treaty");
    match api::resolve_command(command, state, &mut dice, &Context::from_json(&context), &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => Err("команда не ждёт решения".into()),
        Err(error) => Err(error.to_string()),
    }
}

fn resolve(command: &Value, state: &Value, context: Value) -> Result<Vec<Value>, String> {
    resolve_with(Highest, command, state, context)
}

fn events_of<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|event| event["event_type"] == kind).collect()
}

fn gold(state: &Value, id: &str) -> i64 {
    let hero = state["players"].as_array().into_iter().flatten().find(|hero| hero["id"] == id).cloned().unwrap_or_default();
    sk_economy::merchant_economy::currency_to_copper(hero.get("currency"))
}

fn gedrik_fact(state: &Value) -> Option<Value> {
    state["worldMemory"]["facts"].as_array().into_iter().flatten().find(|fact| fact["id"].as_str().is_some_and(|id| id.starts_with("fact:scenario-treaty:gedrik:"))).cloned()
}

fn replayed(state: &Value, events: &[Value]) -> Value {
    let after = replay_events(state, events).expect("replay");
    assert_eq!(after, replay_events(state, events).expect("replay повтором"), "replay детерминирован");
    after
}

#[test]
fn surrender_and_protection_are_different_events_facts_and_worlds() {
    let state = lair(&[("hero", 1_500)], Some(gedrik_profile()));
    let surrendered = resolve(&treaty("treaty-surrender", "hero", Some("surrender")), &state, as_hero(&["hero"])).expect("договор с выдачей");
    assert_eq!(events_of(&surrendered, "ScenarioTreatyConcluded").len(), 1, "{surrendered:#?}");
    let terms = events_of(&surrendered, SCENARIO_TREATY_TERMS_EVENT);
    assert_eq!(terms.len(), 1);
    assert_eq!(terms[0]["payload"]["gedrik"], "surrendered");
    assert!(events_of(&surrendered, SCENARIO_WERGILD_PAID_EVENT).is_empty(), "за выдачу не платят");
    let given = replayed(&state, &surrendered);
    assert_eq!(gedrik_outcome(&given), Some("surrendered"));
    assert_eq!(wergild_paid_cp(&given), None);
    assert_eq!(gold(&given, "hero"), 150_000, "кошелёк не тронут");
    let profile = given["social"]["npcs"].as_array().into_iter().flatten().find(|npc| npc["id"] == GEDRIK).cloned().unwrap_or_default();
    assert_eq!(profile["available"], false, "Гедрика уводят: {profile:#?}");
    assert_eq!(gedrik_fact(&given).map(|fact| fact["object"].clone()), Some(json!("surrendered")));
    let camp = sk_scenario::scenario_lines::line_arrival_text(&given, "astohan-quiet-watch-camp");
    assert!(camp.is_some_and(|text| text.chars().count() >= 40), "лагерь встречает без коменданта");

    let protected = resolve(&treaty("treaty-protect", "hero", Some("protect")), &state, as_hero(&["hero"])).expect("договор с защитой");
    let terms = events_of(&protected, SCENARIO_TREATY_TERMS_EVENT);
    assert_eq!(terms[0]["payload"]["gedrik"], "protected");
    assert_eq!(terms[0]["payload"]["wergild_cp"], 100_000);
    let paid = events_of(&protected, SCENARIO_WERGILD_PAID_EVENT);
    assert_eq!(paid.len(), 1);
    assert_eq!(paid[0]["payload"]["paid_cp"], 100_000);
    let kept = replayed(&state, &protected);
    assert_eq!(gedrik_outcome(&kept), Some("protected"));
    assert_eq!(wergild_paid_cp(&kept), Some(100_000));
    assert_eq!(gold(&kept, "hero"), 50_000);
    let log = kept["economyLog"].as_array().cloned().unwrap_or_default();
    assert!(log.iter().any(|entry| entry["type"] == "wergild" && entry["amountCp"] == 100_000), "вира в торговом журнале, как взятка: {log:#?}");
    assert_eq!(gedrik_fact(&kept).map(|fact| fact["object"].clone()), Some(json!("protected")));
    let stays = kept["social"]["npcs"].as_array().into_iter().flatten().find(|npc| npc["id"] == GEDRIK).cloned().unwrap_or_default();
    assert_eq!(stays["available"], true, "защищённый Гедрик остаётся");
    assert_ne!(given[SCENARIO_LINES_KEY], kept[SCENARIO_LINES_KEY]);
}

#[test]
fn a_short_purse_is_refused_before_the_roll_with_the_ways_out() {
    let poor = lair(&[("hero", 100)], Some(gedrik_profile()));
    let error = resolve_with(NoRolls, &treaty("treaty-poor", "hero", Some("protect")), &poor, as_hero(&["hero"])).expect_err("денег нет");
    assert!(error.contains("SCENARIO_TREATY_WERGILD_SHORT"), "{error}");
    assert!(error.contains("1000 зм") && error.contains("100 зм") && error.contains("выдать Гедрика") && error.contains("отказаться"), "{error}");
    assert!(!error.contains("поклясться"), "на клятву тоже не хватает: {error}");
    let some = lair(&[("hero", 500)], Some(gedrik_profile()));
    let error = resolve_with(NoRolls, &treaty("treaty-some", "hero", Some("protect")), &some, as_hero(&["hero"])).expect_err("на полную не хватает");
    assert!(error.contains("300 зм") && error.contains("поклясться"), "меньшая сумма с клятвой: {error}");
    assert!(resolve_with(NoRolls, &treaty("treaty-oath-poor", "hero", Some("protect_oath")), &poor, as_hero(&["hero"])).expect_err("и на клятву нет").contains("SCENARIO_TREATY_WERGILD_SHORT"));
}

#[test]
fn the_wergild_splits_from_the_negotiator_then_the_party_in_order() {
    // Переговорщик Б: сначала его 600 зм, затем 400 из кошелька А.
    let state = lair(&[("hero-a", 900), ("hero-b", 600)], Some(gedrik_profile()));
    let events = resolve(&treaty("treaty-split", "hero-b", Some("protect")), &state, as_hero(&["hero-b"])).expect("договор");
    let paid: Vec<(String, i64)> = events_of(&events, SCENARIO_WERGILD_PAID_EVENT).iter().map(|event| (event["payload"]["hero_id"].as_str().unwrap_or_default().to_string(), event["payload"]["paid_cp"].as_i64().unwrap_or(0))).collect();
    assert_eq!(paid, vec![("hero-b".to_string(), 60_000), ("hero-a".to_string(), 40_000)]);
    let after = replayed(&state, &events);
    assert_eq!((gold(&after, "hero-a"), gold(&after, "hero-b")), (50_000, 0));
    assert_eq!(wergild_paid_cp(&after), Some(100_000));
}

#[test]
fn protection_under_oath_pays_less_now_and_swears_to_sargat_with_a_deadline() {
    let state = lair(&[("hero", 500)], Some(gedrik_profile()));
    let events = resolve(&treaty("treaty-oath", "hero", Some("protect_oath")), &state, as_hero(&["hero"])).expect("договор под клятву");
    let terms = events_of(&events, SCENARIO_TREATY_TERMS_EVENT);
    assert_eq!(terms[0]["payload"]["oath"], true);
    assert_eq!(terms[0]["payload"]["wergild_cp"], 30_000);
    assert_eq!(terms[0]["payload"]["promised_cp"], 70_000);
    let promise = events_of(&events, "NpcPromiseRecorded");
    assert_eq!(promise.len(), 1, "{events:#?}");
    assert_eq!(promise[0]["payload"]["promise"]["npc_id"], SARGAT);
    assert_eq!(promise[0]["payload"]["promise"]["direction"], "party_to_npc");
    let after = replayed(&state, &events);
    let promises = after["social"]["promises"].as_array().cloned().unwrap_or_default();
    let sworn = promises.iter().find(|promise| promise["npc_id"] == SARGAT).cloned().unwrap_or_else(|| panic!("клятва записана: {promises:#?}"));
    assert_eq!(sworn["status"], "open");
    assert_eq!(sworn["deadline_minutes"].as_i64(), Some(sworn["created_at_minutes"].as_i64().unwrap_or(0) + 43_200));
    assert_eq!(gold(&after, "hero"), 20_000);
    // Саргат после договора уходит с равнин, а клятва остаётся записанной.
    let sargat = after["social"]["npcs"].as_array().into_iter().flatten().find(|npc| npc["id"] == SARGAT).cloned().unwrap_or_default();
    assert_eq!(sargat["available"], false);
    assert_eq!(after[SCENARIO_LINES_KEY]["wergild"]["oath"], true);

    // Решение владельца Р17: клятву, как любое обещание, отмечает ведущий —
    // «исполнено» или «нарушено»; игрок той же командой получает отказ.
    let settle = |status: &str| json!({ "command_type": "ResolveNpcPromise", "command_id": format!("oath-{status}"), "promise_id": sworn["id"], "status": status });
    assert!(resolve(&settle("fulfilled"), &after, as_hero(&["hero"])).expect_err("игрок не отмечает").contains("NPC_SOCIAL_FORBIDDEN"));
    let gm = json!({ "isAdmin": true, "allowedActorIds": ["hero"] });
    for (status, delta) in [("fulfilled", 8), ("broken", -15)] {
        let marked = resolve(&settle(status), &after, gm.clone()).unwrap_or_else(|error| panic!("{status}: {error}"));
        let settled = replayed(&after, &marked);
        let oath = settled["social"]["promises"].as_array().into_iter().flatten().find(|promise| promise["id"] == sworn["id"]).cloned().unwrap_or_default();
        assert_eq!(oath["status"], status);
        let before = after["social"]["relationships"][SARGAT]["hero"].as_i64().unwrap_or(0);
        let now = settled["social"]["relationships"][SARGAT]["hero"].as_i64().unwrap_or(0);
        assert_eq!(now - before, delta, "{status}: отношение Саргата");
    }
}

#[test]
fn a_dead_or_departed_gedrik_leaves_no_choice_and_the_treaty_says_so() {
    let mut dead = lair(&[("hero", 1_500)], Some(gedrik_profile()));
    dead["npc_world"] = json!({ "vitals": { GEDRIK: { "alive": false } } });
    let mut gone_profile = gedrik_profile();
    gone_profile["available"] = json!(false);
    let departed = lair(&[("hero", 1_500)], Some(gone_profile));
    for (label, state) in [("погиб", dead), ("ушёл", departed)] {
        let events = resolve(&treaty("treaty-gone", "hero", Some("protect")), &state, as_hero(&["hero"])).unwrap_or_else(|error| panic!("{label}: {error}"));
        let terms = events_of(&events, SCENARIO_TREATY_TERMS_EVENT);
        assert_eq!(terms.len(), 1, "{label}");
        assert_eq!(terms[0]["payload"]["gedrik"], "gone", "{label}");
        assert!(terms[0]["payload"]["text"].as_str().is_some_and(|text| text.contains("Гедрик")), "{label}: договор говорит, что выбора нет");
        assert!(events_of(&events, SCENARIO_WERGILD_PAID_EVENT).is_empty(), "{label}: виры нет");
        let after = replayed(&state, &events);
        assert_eq!(gedrik_outcome(&after), None, "{label}: ни выдан, ни защищён");
        assert_eq!(gold(&after, "hero"), 150_000, "{label}");
    }
}

#[test]
fn an_unknown_gedrik_keeps_the_old_treaty_and_refuses_a_choice() {
    let state = lair(&[("hero", 1_500)], None);
    let events = resolve(&treaty("treaty-old", "hero", None), &state, as_hero(&["hero"])).expect("договор по-старому");
    assert_eq!(events_of(&events, "ScenarioTreatyConcluded").len(), 1);
    assert!(events_of(&events, SCENARIO_TREATY_TERMS_EVENT).is_empty() && events_of(&events, SCENARIO_WERGILD_PAID_EVENT).is_empty());
    let after = replayed(&state, &events);
    assert!(after.get(SCENARIO_LINES_KEY).is_none(), "журнал без условий — «выбора не было»");
    let error = resolve_with(NoRolls, &treaty("treaty-unknown", "hero", Some("surrender")), &state, as_hero(&["hero"])).expect_err("о Гедрике речи нет");
    assert!(error.contains("SCENARIO_TREATY_GEDRIK_UNKNOWN"), "{error}");
}

#[test]
fn without_a_choice_the_party_decides_on_one_card_and_a_bare_command_stays_old() {
    let state = lair(&[("hero", 500)], Some(gedrik_profile()));
    // Маршрут передаёт состав голосующих — и для одного героя карточка одна.
    let voters = json!({ "allowedActorIds": ["hero"], "scenarioTreatyVoters": { "eligibleActorIds": ["hero"], "eligibleVoterIds": ["user-1"], "voterByActorId": { "hero": "user-1" } } });
    let events = resolve_with(NoRolls, &treaty("treaty-card", "hero", None), &state, voters).expect("карточка решения");
    let opened = events_of(&events, "PartyDecisionOpened");
    assert_eq!(opened.len(), 1, "{events:#?}");
    let card = opened[0]["payload"]["interaction"].clone();
    let options: Vec<&str> = card["options"].as_array().into_iter().flatten().filter_map(|option| option["id"].as_str()).collect();
    assert_eq!(options, vec!["decline", "surrender", "oath"], "на полную виру не хватает — меньшая с клятвой: {card:#?}");
    let description = card["description"].as_str().unwrap_or_default();
    assert!(description.contains("Гедрик") && description.contains("не хватает") && description.contains("эпилог"), "{description}");
    assert!(events_of(&events, "ScenarioTreatyConcluded").is_empty(), "до решения отряда — ни броска, ни договора");
    // Команда без выбора и без состава голосующих (ведущий, старая запись) — прежний договор.
    let bare = resolve(&treaty("treaty-bare", "hero", None), &state, as_hero(&["hero"])).expect("договор по-старому");
    assert_eq!(events_of(&bare, "ScenarioTreatyConcluded").len(), 1);
    assert!(events_of(&bare, SCENARIO_TREATY_TERMS_EVENT).is_empty());
}
