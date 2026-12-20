//! Ветка `ApplyFreeActionOutcome` — исход свободного действия вне боя (план
//! Асстохана, 3.2; словарь — `sk_society::free_action_outcome`). Ветки JS у
//! неё нет: правило появилось уже на Rust.
//!
//! - `conceal`: `ConditionAdded` `hidden` с длительностью `until-revealed` и
//!   итогом Скрытности (его читает внезапность боя);
//! - `pocket`: `ItemGranted` — вещь со сцены в сумку героя, происхождение
//!   `stolen` (чужим не видно), и `SceneThingPocketed` — вещь уходит с карты
//!   у всех (решение владельца Р19, редьюсер — `reduce::free_action`);
//! - `cost`: `FreeActionCostPaid` (всегда `gm_only`) — шум или внимание
//!   главного противника; любой срыв выдаёт спрятавшегося героя.
//!
//! Ветка `ReadCarriedThing` ([`read_carried_thing`]) — чтение украденной
//! вещи в любом месте: факт находки улики, как при осмотре на месте.
//!
//! Здесь же [`reveal_hidden_actor`]: шаг, слово, заклинание и нападение
//! снимают скрытность этого исхода, смена места и отдых — у всех, начало боя
//! переводит её в боевую. Бросков нет — replay сходится.

use serde_json::{json, Value};
use sk_core::js;
use sk_society::free_action_outcome::{COST_EVENT_TYPE, HIDDEN_DURATION, OUTCOME_POLICY_ID, POCKETED_EVENT_TYPE, READ_EVENT_TYPE, REVEALING_COMMAND_TYPES};

use super::super::Resolve;
use super::{elapsed_minutes, with_visibility};
use crate::command::rules::rule_ids;
use crate::core::{command_with, command_with_rules, event_from, item_granted_event_from};
use crate::pause::{Fault, Flow, Interrupt};

/// Герой спрятан исходом свободного действия (а не «Спрятаться» в бою).
fn hidden_until_revealed(state: &Value, actor_id: &str) -> bool {
    sk_core::game::conditions(state, actor_id)
        .iter()
        .any(|condition| sk_core::game::condition_id(condition) == "hidden" && js::s(condition.get("duration")) == HIDDEN_DURATION)
}

/// `ConditionRemoved` `hidden` героя.
fn reveal_event(command: &Value, actor_id: &str) -> Value {
    let source = command_with_rules(&with_visibility(command, "party"), &[rule_ids::CONDITIONS]);
    event_from(&source, "ConditionRemoved", Some(json!({ "condition": "hidden" })), Some(&json!([actor_id])))
}

/// `ApplyFreeActionOutcome`: событие исхода.
pub fn apply_free_action_outcome(r: &mut Resolve<'_>) -> Flow {
    let Some(record) = r.command.get("free_action_outcome").filter(|value| value.is_object()).cloned() else {
        return Err(Interrupt::from(Fault::type_error("Cannot read properties of undefined (reading 'free_action_outcome')")));
    };
    let actor_id = js::s(r.command.get("actor_id"));
    let targets = json!([actor_id]);
    match js::s(r.command.get("outcome")).as_str() {
        "conceal" => {
            let source = command_with_rules(&with_visibility(&r.command, "party"), &[rule_ids::CONDITIONS]);
            let payload = json!({
                "condition": "hidden",
                "duration": HIDDEN_DURATION,
                "source_actor": actor_id,
                "check_total": record.get("check_total").cloned().unwrap_or(Value::Null),
            });
            r.events.push(event_from(&source, "ConditionAdded", Some(payload), Some(&targets)));
        }
        "pocket" => {
            let item = json!({
                "id": record.get("item_id").cloned().unwrap_or(Value::Null),
                "name": record.get("name").cloned().unwrap_or(Value::Null),
                "quantity": 1,
                "weight": 0,
                "equipped": false,
                "origin": "stolen",
            });
            let source = command_with(&r.command, "visibility", json!("party"));
            r.events.push(item_granted_event_from(&source, Some(json!({ "item": item, "theft_receipt_version": 1 })), Some(&targets)));
            // Р19: вещь уходит с карты у всех. Кто её унёс, событие не
            // называет: краденое чужим не видно.
            let payload = json!({
                "schema_version": 1,
                "clue_id": record.get("clue_id").cloned().unwrap_or(Value::Null),
                "location_id": sk_scenario::campaign_scenario::scenario_location_id(&r.state),
                "marked_prop_ids": record.get("marked_prop_ids").cloned().unwrap_or_else(|| json!([])),
                "removed_prop_ids": record.get("removed_prop_ids").cloned().unwrap_or_else(|| json!([])),
                "policy_id": OUTCOME_POLICY_ID,
            });
            r.events.push(event_from(&source, POCKETED_EVENT_TYPE, Some(payload), Some(&json!([]))));
        }
        _ => {
            let cost = js::s(record.get("cost"));
            // Сорванная попытка выдаёт спрятавшегося при любой цене: иначе по
            // скрытности после провала игрок узнал бы, следят ли за местом.
            if hidden_until_revealed(&r.state, &actor_id) {
                r.events.push(reveal_event(&r.command, &actor_id));
            }
            let payload = json!({
                "schema_version": 1,
                "hero_id": actor_id,
                "cost": cost,
                "activity": record.get("activity").cloned().unwrap_or(Value::Null),
                "item_label": record.get("item_label").cloned().unwrap_or(Value::Null),
                "ruling_id": r.command.get("ruling_id").cloned().unwrap_or(Value::Null),
                "location_id": sk_scenario::campaign_scenario::scenario_location_id(&r.state),
                "witness_ids": record.get("witness_ids").cloned().unwrap_or_else(|| json!([])),
                "at_minutes": elapsed_minutes(&r.state),
                "policy_id": OUTCOME_POLICY_ID,
            });
            // Цена — запись ведущего при любом её виде: внимание главного
            // противника игроку не видно (AGENTS.md §5), а разница видимости
            // шума и внимания выдала бы, где за отрядом следят. Игрок узнаёт
            // о провале из одинаковых для обеих цен слов ведущего.
            r.events.push(event_from(&with_visibility(&r.command, "gm_only"), COST_EVENT_TYPE, Some(payload), Some(&targets)));
        }
    }
    Ok(())
}

/// `ReadCarriedThing`: украденная вещь прочитана в любом месте (решение
/// владельца Р19). Улика открывается тем же фактом находки, что при осмотре
/// её предмета на месте (`OperateSceneObject` `inspect`): `WorldFactRecorded`
/// с `predicate: discovery`, заменяющий тайну сценария; источник факта —
/// событие чтения. Бросков нет — replay сходится.
pub fn read_carried_thing(r: &mut Resolve<'_>) -> Flow {
    let Some(record) = r.command.get("carried_thing").filter(|value| value.is_object()).cloned() else {
        return Err(Interrupt::from(Fault::type_error("Cannot read properties of undefined (reading 'carried_thing')")));
    };
    let actor_id = js::s(r.command.get("actor_id"));
    let fact_id = js::s(record.get("fact_id"));
    let digest = sk_core::hash::sha256_hex(format!("{}\u{0}{}", js::s(r.command.get("command_id")), fact_id));
    let digest = &digest[..24];
    let event_id = format!("carried-thing-read:{digest}");
    let party = with_visibility(&r.command, "party");
    let payload = json!({
        "schema_version": 1,
        "hero_id": actor_id,
        "item_id": record.get("item_id").cloned().unwrap_or(Value::Null),
        "clue_id": record.get("clue_id").cloned().unwrap_or(Value::Null),
        "label": record.get("label").cloned().unwrap_or(Value::Null),
        "location_id": sk_scenario::campaign_scenario::scenario_location_id(&r.state),
        "at_minutes": elapsed_minutes(&r.state),
        "policy_id": OUTCOME_POLICY_ID,
    });
    let mut read = event_from(&party, READ_EVENT_TYPE, Some(payload), Some(&json!([actor_id])));
    read["event_id"] = Value::String(event_id.clone());
    r.events.push(read);
    let discovery = json!({
        "id": format!("fact-secret-found-{digest}"),
        "subject_id": record.get("subject_id").cloned().unwrap_or(Value::Null),
        "predicate": "discovery",
        "object": "clue",
        "summary": record.get("clue").cloned().unwrap_or(Value::Null),
        "visibility": "party",
        "source_event_ids": [event_id],
        "supersedes_fact_id": fact_id,
        "status": "active",
    });
    r.events.push(event_from(&party, "WorldFactRecorded", Some(json!({ "fact": discovery })), Some(&json!([]))));
    Ok(())
}

/// Шаг под наблюдением, слово, заклинание или нападение снимают
/// скрытность. Смена места, отдых и
/// переход уровня снимают её у всех героев ([`SCENE_RESET_COMMAND_TYPES`]).
/// Начало боя (`CombatStarted` в событиях команды) приводит её к боевой
/// `until-next-turn` с тем же итогом Скрытности: внезапность прочла его при
/// старте боя, дальше скрытность живёт по правилам боя и снимается в начале
/// хода героя. Только для команды верхнего уровня: вложенный разбор идёт от её
/// имени.
pub fn reveal_hidden_actor(r: &mut Resolve<'_>) {
    if r.depth != 0 {
        return;
    }
    let command_type = r.command_type();
    let hidden: Vec<(String, Value)> = r
        .state
        .get("players")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|hero| {
            let id = js::s(hero.get("id"));
            let condition = sk_core::game::conditions(&r.state, &id)
                .iter()
                .find(|condition| sk_core::game::condition_id(condition) == "hidden" &&
                    (js::s(condition.get("duration")) == HIDDEN_DURATION || condition["duration"] == "until-next-turn"))?
                .clone();
            Some((id, condition))
        })
        .collect();
    if hidden.is_empty() {
        return;
    }
    let touched = |events: &[Value], id: &str| {
        events.iter().any(|event| {
            let kind = js::s(event.get("event_type"));
            (kind == "ConditionRemoved" || kind == "ConditionAdded")
                && js::s(event.get("payload").and_then(|payload| payload.get("condition"))) == "hidden"
                && event.get("target_ids").and_then(Value::as_array).is_some_and(|ids| ids.iter().any(|entry| js::s(Some(entry)) == id))
        })
    };
    let combat_started = r.events.iter().any(|event| js::s(event.get("event_type")) == "CombatStarted");
    let scene_reset = SCENE_RESET_COMMAND_TYPES.contains(&command_type.as_str());
    let actor_id = js::s(r.command.get("actor_id"));
    let mut pushed = Vec::new();
    for (id, condition) in hidden {
        if touched(&r.events, &id) {
            continue;
        }
        let exploration = condition["duration"] == HIDDEN_DURATION;
        if crate::stealth::revealed_on_path(&r.state, &id, &r.events, &r.command) {
            // Не называем заметившего героя противника в публичном событии.
            let source = command_with(&r.command, "actor_id", json!(id));
            pushed.push(reveal_event(&source, &id));
        } else if exploration && combat_started && !scene_reset {
            let source = command_with_rules(&with_visibility(&r.command, "party"), &[rule_ids::CONDITIONS]);
            let payload = json!({
                "condition": "hidden",
                "duration": "until-next-turn",
                "source_actor": condition.get("source_actor").cloned().unwrap_or_else(|| json!(id)),
                "check_total": condition.get("check_total").cloned().unwrap_or(Value::Null),
            });
            pushed.push(event_from(&source, "ConditionAdded", Some(payload), Some(&json!([id]))));
        } else if scene_reset || (id == actor_id && (exploration || command_type != "MoveActor") &&
            REVEALING_COMMAND_TYPES.contains(&command_type.as_str())) {
            pushed.push(reveal_event(&r.command, &id));
        }
    }
    r.events.extend(pushed);
}

/// Команды, после которых скрытность исхода снимается у всех героев: другое
/// место, отдых, переход уровня — прежнее укрытие уже не укрывает.
pub const SCENE_RESET_COMMAND_TYPES: [&str; 4] = ["AdvanceScene", "StartRest", "CompleteRest", "UseLevelTransition"];
