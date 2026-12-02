//! Блок проверки `ApplyFreeActionOutcome` — исхода свободного действия вне
//! боя (план Асстохана, 3.2; словарь — `sk_society::free_action_outcome`).
//! Блока JS у него нет: правило появилось уже на Rust.
//!
//! Исход пишется только по решению судьи свободного действия, уже лежащему в
//! журнале (`RulingRecorded` с `provenance.source = free-action-adjudication`):
//! удачному — для `conceal` и `pocket`, проваленному — для `cost`. Команду
//! ставит сервер после броска; клиент её не шлёт (`command_guard`).

use serde_json::{json, Value};
use sk_core::js;
use sk_society::free_action_outcome::{COST_ACTIVITIES, COST_KINDS, HIDE_NO_COVER_CODE, OUTCOME_COMMAND_TYPE, OUTCOME_KINDS, READ_ALREADY_CODE, READ_COMMAND_TYPE, READ_UNKNOWN_CODE};

use super::Validation;
use crate::core::{player_actor, same_campaign_party, slice_utf16};
use crate::pause::{rule, Step};
use crate::society_helpers::{free_action_hide_difficulty, free_action_observers, free_action_scene_take, free_action_scene_take_owned, free_action_scene_take_props};

/// Источник решения судьи свободного действия.
const RULING_SOURCE: &str = "free-action-adjudication";

/// Навык решения без различия `sleight_of_hand` / `sleight-of-hand`.
fn skill_of(ruling: &Value) -> String {
    js::s(ruling.get("interpretation").and_then(|interpretation| interpretation.get("skill"))).replace('-', "_")
}

/// Последнее решение судьи с этим id.
fn free_action_ruling<'a>(state: &'a Value, ruling_id: &str) -> Option<&'a Value> {
    state.get("rulings").and_then(Value::as_array)?.iter().rev().find(|ruling| {
        js::s(ruling.get("id")) == ruling_id && js::s(ruling.get("provenance").and_then(|provenance| provenance.get("source"))) == RULING_SOURCE
    })
}

/// Исход свободного действия: проверка и дописанные в команду поля исхода.
pub fn check_free_action_outcome(v: &mut Validation<'_>) -> Step {
    if js::s(v.command.get("command_type")) != OUTCOME_COMMAND_TYPE {
        return Ok(());
    }
    let state = v.state;
    let actor_id = js::s(v.command.get("actor_id"));
    if !player_actor(state, v.command.get("actor_id")).is_some_and(|actor| sk_core::game::is_living_actor(actor)) {
        return Err(rule("Исход действия бывает только у живого героя отряда", "ACTOR_DEFEATED"));
    }
    if !same_campaign_party(state, &actor_id) {
        return Err(rule("Исход действия бывает только у героя отряда", "ACTOR_FORBIDDEN"));
    }
    if sk_core::game::combat_active(state) {
        return Err(rule("Идёт бой: исход решают правила боя", "COMBAT_ACTIVE"));
    }
    let outcome = js::s(v.command.get("outcome"));
    if !OUTCOME_KINDS.contains(&outcome.as_str()) {
        return Err(rule("Неизвестный исход свободного действия", "FREE_ACTION_OUTCOME_UNKNOWN"));
    }
    let ruling_id = js::s(v.command.get("ruling_id"));
    let Some(ruling) = (!ruling_id.is_empty()).then(|| free_action_ruling(state, &ruling_id)).flatten() else {
        return Err(rule("Исход пишется только по решению судьи свободного действия", "RULING_NOT_FOUND"));
    };
    let wanted = if outcome == "cost" { "failure" } else { "success" };
    if js::s(ruling.get("outcome")) != wanted {
        return Err(rule("Исход не совпадает с итогом проверки", "RULING_OUTCOME_MISMATCH"));
    }
    let skill = skill_of(ruling);
    let record = match outcome.as_str() {
        "conceal" => {
            if skill != "stealth" {
                return Err(rule("Спрятаться можно только проверкой Скрытности", "RULING_SKILL_MISMATCH"));
            }
            // Р18: спрятаться можно, только если рядом есть укрытие от тех, кто
            // смотрит. Без карты или позиции судить нечем — как прежде.
            if let crate::scene_view::HidingCover::Exposed { watchers, nearest } = crate::scene_view::hiding_cover(state, &actor_id) {
                let hero = sk_core::game::actor_position(state, &actor_id);
                let nearest = nearest.zip(hero).map(|(spot, hero)| crate::scene_view::hiding_spot_text(hero.x, hero.y, &spot));
                return Err(rule(crate::scene_view::absence_text(&crate::scene_view::Absence::Cover { watchers, nearest }), HIDE_NO_COVER_CODE));
            }
            let total = js::safe_int(v.command.get("check_total"), i64::MIN);
            let difficulty = free_action_hide_difficulty(state);
            if total == i64::MIN || total < difficulty {
                return Err(rule("Итог Скрытности ниже пассивного Восприятия тех, кто рядом", "HIDE_CHECK_TOO_LOW"));
            }
            let observer_ids: Vec<String> = free_action_observers(state).into_iter().map(|(id, _)| id).collect();
            json!({ "check_total": total, "difficulty": difficulty, "observer_ids": observer_ids })
        }
        "pocket" => {
            if skill != "sleight_of_hand" {
                return Err(rule("Стащить вещь можно только проверкой Ловкости рук", "RULING_SKILL_MISMATCH"));
            }
            // Со сцены тайком берут только вещь, которую сцена знает: предмет
            // карты этого места, объявленный переносным в данных сценария. Имя
            // вещи — подпись из данных; слова заявки вещь не создают.
            let prop_id = js::s(v.command.get("prop_id"));
            let Some(take) = (!prop_id.is_empty()).then(|| free_action_scene_take(state, &prop_id)).flatten() else {
                return Err(rule("Такой вещи здесь на виду нет: тайком берут только то, что лежит в этом месте", "POCKET_ITEM_NOT_IN_SCENE"));
            };
            if free_action_scene_take_owned(state, &take) {
                return Err(rule("Эту вещь отряд уже взял", "OUTCOME_ALREADY_APPLIED"));
            }
            // Р19: вещь уходит с карты, а предметы карты её улики к ней больше
            // не ведут — ровно эти id пишет событие кражи.
            let (marked, removed) = free_action_scene_take_props(state, &take);
            json!({ "item_id": take.item_id(), "name": slice_utf16(&take.label, 80), "prop_id": take.prop_id, "clue_id": take.clue_id, "marked_prop_ids": marked, "removed_prop_ids": removed })
        }
        _ => {
            let cost = js::s(v.command.get("cost"));
            let activity = js::s(v.command.get("activity"));
            if !COST_KINDS.contains(&cost.as_str()) || !COST_ACTIVITIES.contains(&activity.as_str()) {
                return Err(rule("Неизвестная цена провала", "FREE_ACTION_COST_UNKNOWN"));
            }
            let item_label = sk_core::text::trim(&js::s(v.command.get("item_name"))).to_string();
            let witness_ids: Vec<String> = sk_npc_world::npc_positioning::present_scene_npcs(state)
                .iter()
                .filter(|npc| !(npc.get("visibility").and_then(Value::as_str) == Some("gm_only") && !js::is_true(npc.get("reveal_on_presence"))))
                .map(|npc| js::s(npc.get("id")))
                .filter(|id| !id.is_empty())
                .collect();
            json!({ "cost": cost, "activity": activity, "item_label": slice_utf16(&item_label, 80), "witness_ids": witness_ids })
        }
    };
    if let Some(map) = v.command.as_object_mut() {
        map.insert("free_action_outcome".into(), record);
    }
    Ok(())
}

/// `ReadCarriedThing` — чтение украденной вещи из сумки (решение владельца
/// Р19): вещь улики (`stolen:<clue_id>`) лежит в сумке самого героя, улика
/// ещё не известна отряду, а её тайна записана в памяти мира. Блока JS нет.
/// В команду дописываются данные улики — те же, что дал бы осмотр её предмета
/// на месте.
pub fn check_read_carried_thing(v: &mut Validation<'_>) -> Step {
    if js::s(v.command.get("command_type")) != READ_COMMAND_TYPE {
        return Ok(());
    }
    let state = v.state;
    let actor_id = js::s(v.command.get("actor_id"));
    let Some(actor) = player_actor(state, v.command.get("actor_id")).filter(|actor| sk_core::game::is_living_actor(actor)) else {
        return Err(rule("Читать может только живой герой отряда", "ACTOR_DEFEATED"));
    };
    if !same_campaign_party(state, &actor_id) {
        return Err(rule("Читать может только герой отряда", "ACTOR_FORBIDDEN"));
    }
    if sk_core::game::combat_active(state) {
        return Err(rule("Идёт бой: читать некогда", "COMBAT_ACTIVE"));
    }
    let item_id = js::s(v.command.get("item_id"));
    let carried = actor.get("inventory").and_then(Value::as_array).is_some_and(|items| items.iter().any(|item| js::s(item.get("id")) == item_id));
    let clue = (carried && !item_id.is_empty()).then(|| sk_scenario::campaign_scenario::scenario_portable_clue_for_item(state, &item_id)).flatten();
    let Some(clue) = clue else {
        return Err(rule("В сумке героя нет такой вещи с записями", READ_UNKNOWN_CODE));
    };
    let clue_id = js::s(clue.get("clue_id"));
    if sk_scenario::campaign_scenario::scenario_found_clue_ids(state).contains(&clue_id) {
        return Err(rule("Эти записи уже прочитаны: отряд знает, что в них", READ_ALREADY_CODE));
    }
    let fact_id = js::s(clue.get("fact_id"));
    let facts = state.get("worldMemory").and_then(|memory| memory.get("facts")).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    let Some(subject_id) = facts.iter().find(|fact| js::s(fact.get("id")) == fact_id).map(|fact| js::s(fact.get("subject_id"))).filter(|subject| !subject.is_empty()) else {
        return Err(rule("В этих записях нечего прочесть", READ_UNKNOWN_CODE));
    };
    let record = json!({
        "item_id": item_id,
        "clue_id": clue_id,
        "fact_id": fact_id,
        "subject_id": subject_id,
        "clue": clue.get("clue").cloned().unwrap_or(Value::Null),
        "label": clue.get("label").cloned().unwrap_or(Value::Null),
    });
    if let Some(map) = v.command.as_object_mut() {
        map.insert("carried_thing".into(), record);
    }
    Ok(())
}
