//! Исход свободного действия (`ApplyFreeActionOutcome`, план Асстохана 3.2):
//! скрытность, вещь со сцены и цена провала — штатный путь, отказы, права,
//! снятие скрытности и replay. Эталона JS у правила нет — оно появилось на
//! Rust. Идемпотентность по ключу — контракт `test/free-action-outcomes-api.test.mjs`.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct NoRolls;

impl Rng for NoRolls {
    fn randint(&mut self, _minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        panic!("исход свободного действия не бросает кости")
    }
}

fn ruling(id: &str, outcome: &str, skill: &str) -> Value {
    json!({ "id": id, "outcome": outcome, "interpretation": { "skill": skill }, "provenance": { "source": "free-action-adjudication" } })
}

fn ferry() -> Value {
    json!({
        "sessionCode": "OUTCOME", "campaign": "Переправа", "partyMemberIds": ["hero"], "activePlayerId": "hero",
        "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0",
        "players": [{ "id": "hero", "name": "Мирель", "character": "Мирель", "hp": 20, "maxHp": 20, "armor": 14, "x": 1, "y": 1, "inventory": [] }],
        "enemies": [],
        "scene": { "turn": 1, "title": "Переправа", "location": "Переправа", "location_id": "ferry" },
        "social": { "npcs": [
            { "id": "lars", "name": "Ларс", "role": "перевозчик", "location": "Переправа", "location_id": "ferry", "available": true },
            { "id": "away", "name": "Бранн", "location": "Митглайд", "location_id": "mittlayd", "available": true },
        ] },
        "rulings": [
            ruling("ruling-hide", "success", "stealth"),
            ruling("ruling-take", "success", "sleight_of_hand"),
            ruling("ruling-fail", "failure", "sleight_of_hand"),
        ],
        "engine_mode": "enforce",
    })
}

fn outcome(kind: &str, ruling_id: &str, extra: Value) -> Value {
    let mut command = json!({ "command_type": "ApplyFreeActionOutcome", "command_id": format!("outcome-{kind}-{ruling_id}"), "actor_id": "hero", "outcome": kind, "ruling_id": ruling_id });
    for (key, value) in extra.as_object().cloned().unwrap_or_default() {
        command[key] = value;
    }
    command
}

fn hero() -> Value {
    json!({ "allowedActorIds": ["hero"] })
}

fn resolve(command: &Value, state: &Value, context: Value) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRolls, "outcome"));
    let mut uuid = sequence_uuids("outcome");
    match api::resolve_command(command, state, &mut dice, &Context::from_json(&context), &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => Err("исход не ждёт решения".into()),
        Err(error) => Err(error.to_string()),
    }
}

fn events_of<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|event| event["event_type"] == kind).collect()
}

fn hidden(state: &Value) -> Option<Value> {
    state["mechanics"]["conditions"]["hero"].as_array().and_then(|conditions| conditions.iter().find(|condition| condition["id"] == "hidden").cloned())
}

#[test]
fn conceal_hides_the_hero_until_a_step_word_or_assault_and_replays() {
    let state = ferry();
    let events = resolve(&outcome("conceal", "ruling-hide", json!({ "check_total": 14 })), &state, hero()).expect("герой прячется");
    let added = events_of(&events, "ConditionAdded");
    assert_eq!(added.len(), 1, "{events:#?}");
    assert_eq!(added[0]["payload"]["condition"], "hidden");
    assert_eq!(added[0]["payload"]["duration"], "until-revealed");
    assert_eq!(added[0]["payload"]["check_total"], 14);
    let after = replay_events(&state, &events).expect("replay");
    assert_eq!(after, replay_events(&state, &events).expect("replay повтором"), "replay детерминирован");
    let condition = hidden(&after).expect("герой спрятан");
    assert_eq!(condition["duration"], "until-revealed");
    assert_eq!(condition["check_total"], 14, "итог Скрытности читает внезапность боя");

    // Нападение на виду выдаёт героя: тем же коммитом снимается скрытность.
    let assault = json!({ "command_type": "AssaultNpc", "command_id": "assault-lars", "actor_id": "hero", "npc_id": "lars" });
    let revealed = resolve(&assault, &after, hero()).expect("нападение проходит");
    let removed = events_of(&revealed, "ConditionRemoved");
    assert_eq!(removed.len(), 1, "{revealed:#?}");
    assert_eq!(removed[0]["payload"]["condition"], "hidden");
    assert_eq!(removed[0]["target_ids"], json!(["hero"]));
    assert!(hidden(&replay_events(&after, &revealed).expect("replay")).is_none(), "после нападения герой виден");

    // Без скрытности то же нападение ничего не снимает.
    let plain = resolve(&assault, &state, hero()).expect("нападение проходит");
    assert!(events_of(&plain, "ConditionRemoved").is_empty());
}

#[test]
fn conceal_needs_stealth_over_the_passive_perception_of_those_present() {
    let state = ferry();
    let refuse = |command: &Value| resolve(command, &state, hero()).expect_err("отказ");
    // Ларс без листа — пассивное Восприятие 10.
    assert!(refuse(&outcome("conceal", "ruling-hide", json!({ "check_total": 9 }))).contains("HIDE_CHECK_TOO_LOW"));
    assert!(refuse(&outcome("conceal", "ruling-hide", json!({}))).contains("HIDE_CHECK_TOO_LOW"));
    assert!(resolve(&outcome("conceal", "ruling-hide", json!({ "check_total": 10 })), &state, hero()).is_ok(), "ничья — у того, кто прячется");
    assert!(refuse(&outcome("conceal", "ruling-take", json!({ "check_total": 20 }))).contains("RULING_SKILL_MISMATCH"));
    assert!(refuse(&outcome("conceal", "ruling-fail", json!({ "check_total": 20 }))).contains("RULING_OUTCOME_MISMATCH"));
}

const JOURNAL_PROP: &str = "astohan-ash-watch:burnt-journal";

/// Пепельная застава сценария: на карте лежит обгоревший журнал (переносная
/// вещь сцены) и ящик (обстановка).
fn watch() -> Value {
    let mut state = ferry();
    state["campaignConcept"] = json!({ "arc": { "version": sk_scenario::campaign_scenario::SCENARIO_ARC_VERSION, "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } });
    state["scene"] = json!({
        "turn": 1, "title": "Пепельная застава", "location": "Пепельная застава", "location_id": "astohan-ash-watch",
        "map": { "props": [
            { "id": JOURNAL_PROP, "assetId": "paper_scatter", "x": 2, "y": 2 },
            { "id": "astohan-ash-watch:crate-1", "assetId": "crate", "x": 4, "y": 4 },
        ] },
    });
    state
}

#[test]
fn pocket_takes_a_thing_the_scene_holds_once_and_names_it_from_the_data() {
    let state = watch();
    // Имя из заявки сервер не слушает: вещь называет подпись предмета сцены.
    let command = outcome("pocket", "ruling-take", json!({ "prop_id": JOURNAL_PROP, "item_name": "Мешок с тысячей золотых" }));
    let events = resolve(&command, &state, hero()).expect("вещь взята");
    let granted = events_of(&events, "ItemGranted");
    assert_eq!(granted.len(), 1, "{events:#?}");
    assert_eq!(granted[0]["event_schema_version"], 2);
    assert_eq!(granted[0]["payload"]["item"]["name"], "Обгоревший журнал");
    assert_eq!(granted[0]["payload"]["item"]["id"], "stolen:ash-journal");
    assert_eq!(granted[0]["payload"]["item"]["weight"], 0);
    assert!(granted[0]["payload"]["item"].get("catalog_id").is_none(), "без механики каталога");
    assert_eq!(granted[0]["payload"]["item"]["origin"], "stolen");
    let after = replay_events(&state, &events).expect("replay");
    let bag = after["players"][0]["inventory"].as_array().cloned().unwrap_or_default();
    assert!(bag.iter().any(|item| item["id"] == "stolen:ash-journal" && item["origin"] == "stolen"), "{bag:#?}");
    // Р19: вещь уходит со сцены — отметка предмета; кто унёс, событие не говорит.
    let pocketed = events_of(&events, "SceneThingPocketed");
    assert_eq!(pocketed.len(), 1, "{events:#?}");
    assert_eq!(pocketed[0]["payload"]["clue_id"], "ash-journal");
    assert_eq!(pocketed[0]["payload"]["marked_prop_ids"], json!([JOURNAL_PROP]));
    assert_eq!(after["mechanics"]["scene_interactions"][JOURNAL_PROP]["state"], "pocketed");
    // Вещь одна на сцену, а не на попытку: после кражи на сцене её больше нет.
    let mut later = after.clone();
    later["rulings"].as_array_mut().expect("решения").push(ruling("ruling-take-2", "success", "sleight_of_hand"));
    let again = resolve(&outcome("pocket", "ruling-take-2", json!({ "prop_id": JOURNAL_PROP })), &later, hero()).expect_err("второй раз — отказ");
    assert!(again.contains("POCKET_ITEM_NOT_IN_SCENE"), "{again}");
    assert!(resolve(&outcome("pocket", "ruling-hide", json!({ "prop_id": JOURNAL_PROP })), &state, hero()).expect_err("не тот навык").contains("RULING_SKILL_MISMATCH"));
}

#[test]
fn pocket_never_takes_what_the_scene_does_not_hold() {
    let state = watch();
    let refuse = |state: &Value, extra: Value| resolve(&outcome("pocket", "ruling-take", extra), state, hero()).expect_err("отказ");
    // Названная словами вещь без предмета сцены: печать, золото, ключ, меч.
    for name in ["Королевская печать", "Мешок золотых", "Ключ от сокровищницы", "Меч короля", "Обгоревший флажок"] {
        assert!(refuse(&state, json!({ "item_name": name })).contains("POCKET_ITEM_NOT_IN_SCENE"), "{name}");
    }
    // Обстановка — не переносная вещь; чужой предмет — не из этой сцены.
    assert!(refuse(&state, json!({ "prop_id": "astohan-ash-watch:crate-1" })).contains("POCKET_ITEM_NOT_IN_SCENE"));
    assert!(refuse(&state, json!({ "prop_id": "astohan-forgotten-cliffs:executioner-diary" })).contains("POCKET_ITEM_NOT_IN_SCENE"));
    // Журнал унесли с карты — брать нечего.
    let mut bare = watch();
    bare["scene"]["map"]["props"] = json!([]);
    assert!(refuse(&bare, json!({ "prop_id": JOURNAL_PROP })).contains("POCKET_ITEM_NOT_IN_SCENE"));
    // Кампания без сценария переносных вещей сцены не знает.
    assert!(refuse(&ferry(), json!({ "prop_id": JOURNAL_PROP })).contains("POCKET_ITEM_NOT_IN_SCENE"));
    assert!(sk_rules::society_helpers::free_action_scene_takes(&ferry()).is_empty());
    let takes = sk_rules::society_helpers::free_action_scene_takes(&state);
    assert_eq!(takes.iter().map(|take| take.label.as_str()).collect::<Vec<_>>(), ["Обгоревший журнал"]);
}

#[test]
fn cost_records_noise_with_witnesses_and_the_deed_book_reads_a_seen_theft() {
    let state = ferry();
    let events = resolve(&outcome("cost", "ruling-fail", json!({ "cost": "noise", "activity": "theft", "item_name": "кошель" })), &state, hero()).expect("цена провала");
    let paid = events_of(&events, "FreeActionCostPaid");
    assert_eq!(paid.len(), 1, "{events:#?}");
    // Цена — запись ведущего при любом виде: по видимости игрок не отличит
    // шум от внимания главного противника.
    assert_eq!(paid[0]["visibility"], "gm_only");
    assert_eq!(paid[0]["payload"]["cost"], "noise");
    assert_eq!(paid[0]["payload"]["witness_ids"], json!(["lars"]));
    assert_eq!(paid[0]["payload"]["ruling_id"], "ruling-fail");
    let after = replay_events(&state, &events).expect("replay");
    let deeds = after["world_deeds"]["deeds"].as_array().cloned().unwrap_or_default();
    let deed = deeds.iter().find(|deed| deed["kind"] == "theft").unwrap_or_else(|| panic!("кража в книге деяний: {deeds:#?}"));
    assert_eq!(deed["subject"], "кошель");
    assert_eq!(deed["actor_ids"], json!(["hero"]));
    assert!(deed["witness_ids"].as_array().is_some_and(|ids| ids.contains(&json!("lars"))), "{deed:#?}");

    // Внимание главного противника — событие, которого игрок не видит.
    let attention = resolve(&outcome("cost", "ruling-fail", json!({ "cost": "attention", "activity": "loud" })), &state, hero()).expect("цена провала");
    assert_eq!(events_of(&attention, "FreeActionCostPaid")[0]["visibility"], "gm_only");

    // Сорванная попытка выдаёт спрятавшегося при любой цене.
    let hidden_state = replay_events(&state, &resolve(&outcome("conceal", "ruling-hide", json!({ "check_total": 15 })), &state, hero()).expect("спрятался")).expect("replay");
    for cost in ["noise", "attention"] {
        let noisy = resolve(&outcome("cost", "ruling-fail", json!({ "cost": cost, "activity": "stealth" })), &hidden_state, hero()).expect("цена провала");
        assert_eq!(events_of(&noisy, "ConditionRemoved").len(), 1, "{cost}: {noisy:#?}");
        assert!(hidden(&replay_events(&hidden_state, &noisy).expect("replay")).is_none());
    }

    // Редьюсер цену не применяет: кроме книги деяний и версии всё прежнее.
    let strip = |value: &Value| {
        let mut value = sk_rules::normalize::normalize_campaign_state(value).expect("нормализация");
        if let Some(map) = value.as_object_mut() {
            for key in ["state_version", "world_deeds"] {
                map.remove(key);
            }
        }
        value
    };
    let quiet = resolve(&outcome("cost", "ruling-fail", json!({ "cost": "noise", "activity": "loud" })), &state, hero()).expect("цена провала");
    assert_eq!(strip(&state), strip(&replay_events(&state, &quiet).expect("replay")), "FreeActionCostPaid состояния не меняет");

    let refuse = |command: &Value| resolve(command, &state, hero()).expect_err("отказ");
    assert!(refuse(&outcome("cost", "ruling-fail", json!({ "cost": "gold", "activity": "theft" }))).contains("FREE_ACTION_COST_UNKNOWN"));
    assert!(refuse(&outcome("cost", "ruling-take", json!({ "cost": "noise", "activity": "theft" }))).contains("RULING_OUTCOME_MISMATCH"));
}

#[test]
fn outcome_refuses_without_a_ruling_for_foreign_heroes_and_in_combat() {
    let state = ferry();
    let refuse = |command: &Value, state: &Value, context: Value| resolve(command, state, context).expect_err("отказ");
    assert!(refuse(&outcome("conceal", "ruling-missing", json!({ "check_total": 20 })), &state, hero()).contains("RULING_NOT_FOUND"));
    assert!(refuse(&outcome("conceal", "", json!({ "check_total": 20 })), &state, hero()).contains("RULING_NOT_FOUND"));
    assert!(refuse(&outcome("steal", "ruling-take", json!({})), &state, hero()).contains("FREE_ACTION_OUTCOME_UNKNOWN"));
    // Решение не судьи свободного действия не годится.
    let mut foreign_ruling = state.clone();
    foreign_ruling["rulings"] = json!([{ "id": "ruling-hide", "outcome": "success", "interpretation": { "skill": "stealth" }, "provenance": { "source": "gm" } }]);
    assert!(refuse(&outcome("conceal", "ruling-hide", json!({ "check_total": 20 })), &foreign_ruling, hero()).contains("RULING_NOT_FOUND"));
    // Чужой герой — отказ правами.
    assert!(!refuse(&outcome("conceal", "ruling-hide", json!({ "check_total": 20 })), &state, json!({ "allowedActorIds": ["someone-else"] })).is_empty());
    let mut fighting = state.clone();
    fighting["mechanics"] = json!({ "combat": { "active": true, "round": 1, "active_index": 0, "initiative": [{ "actor_id": "hero", "total": 10 }] } });
    assert!(refuse(&outcome("conceal", "ruling-hide", json!({ "check_total": 20 })), &fighting, hero()).contains("COMBAT_ACTIVE"));
}

struct Tens;

impl Rng for Tens {
    fn randint(&mut self, minimum: i64, maximum: i64) -> Result<i64, DiceError> {
        Ok(10.clamp(minimum, maximum))
    }
}

fn resolve_rolling(command: &Value, state: &Value, context: Value) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(Tens, "outcome"));
    let mut uuid = sequence_uuids("outcome-rolling");
    match api::resolve_command(command, state, &mut dice, &Context::from_json(&context), &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => Err("команда не ждёт решения".into()),
        Err(error) => Err(error.to_string()),
    }
}

fn concealed(check_total: i64) -> Value {
    let state = ferry();
    let events = resolve(&outcome("conceal", "ruling-hide", json!({ "check_total": check_total })), &state, hero()).expect("спрятался");
    sk_rules::normalize::normalize_campaign_state(&replay_events(&state, &events).expect("replay")).expect("нормализация")
}

fn hidden_events<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events_of(events, kind).into_iter().filter(|event| event["payload"]["condition"] == "hidden").collect()
}

#[test]
fn hidden_until_revealed_survives_normalization_and_ends_with_the_place_rest_or_a_step() {
    let state = concealed(17);
    // Нормализация и форма снимка не срезают итог Скрытности: его читает внезапность.
    let condition = hidden(&state).expect("герой спрятан после нормализации");
    assert_eq!(condition["duration"], "until-revealed");
    assert_eq!(condition["check_total"], 17);
    assert_eq!(condition["source_actor"], "hero");
    sk_rules::schema::shape::check_campaign_state(&state).expect("форма снимка");
    assert_eq!(sk_rules::checks::saves::hidden_stealth_total(&state, "hero"), 17);

    // Другое место и отдых снимают скрытность у всех героев.
    for (command, context) in [
        (json!({ "command_type": "StartRest", "command_id": "rest", "actor_id": "hero", "rest_type": "short" }), hero()),
        (json!({ "command_type": "AdvanceScene", "command_id": "scene", "scene_args": { "title": "Брод", "location": "Брод", "location_id": "ford", "objective": "Перейти реку" } }), json!({ "isAdmin": true })),
        (json!({ "command_type": "MoveActor", "command_id": "step", "actor_id": "hero", "to": { "x": 2, "y": 1 } }), hero()),
    ] {
        let kind = command["command_type"].clone();
        let events = resolve_rolling(&command, &state, context).unwrap_or_else(|error| panic!("{kind}: {error}"));
        assert_eq!(hidden_events(&events, "ConditionRemoved").len(), 1, "{kind}: {events:#?}");
        assert!(hidden(&replay_events(&state, &events).expect("replay")).is_none(), "{kind}");
    }
}

#[test]
fn combat_start_reads_the_stealth_total_once_and_turns_it_into_combat_hiding() {
    let mut state = concealed(18);
    state["enemies"] = json!([{ "id": "bandit", "name": "Разбойник", "hp": 11, "maxHp": 11, "armor": 12, "x": 6, "y": 1, "abilities": { "wis": 10, "dex": 12 }, "alive": true }]);
    let start = json!({ "command_type": "StartCombat", "command_id": "fight" });
    let events = resolve_rolling(&start, &state, json!({ "isAdmin": true })).expect("бой начат");
    let started = events_of(&events, "CombatStarted");
    assert_eq!(started.len(), 1);
    assert!(started[0]["payload"]["surprised"].as_array().is_some_and(|ids| ids.contains(&json!("bandit"))), "итог 18 против пассивного 10 — внезапность: {:#?}", started[0]["payload"]);
    let combat_hidden = hidden_events(&events, "ConditionAdded");
    assert_eq!(combat_hidden.len(), 1, "{events:#?}");
    assert_eq!(combat_hidden[0]["payload"]["duration"], "until-next-turn");
    assert_eq!(combat_hidden[0]["payload"]["check_total"], 18);
    let after = replay_events(&state, &events).expect("replay");
    assert_eq!(hidden(&after).expect("в бою — боевая скрытность")["duration"], "until-next-turn", "вечной скрытности в бою нет");
}
