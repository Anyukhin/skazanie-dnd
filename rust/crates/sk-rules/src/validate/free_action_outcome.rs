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
use sk_society::free_action_outcome::{COST_ACTIVITIES, COST_KINDS, OUTCOME_COMMAND_TYPE, OUTCOME_KINDS};

use super::Validation;
use crate::core::{player_actor, same_campaign_party, slice_utf16};
use crate::pause::{rule, Step};
use crate::society_helpers::{free_action_hide_difficulty, free_action_observers, free_action_trinket_refusal};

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
    let Some(actor) = player_actor(state, v.command.get("actor_id")).filter(|actor| sk_core::game::is_living_actor(actor)) else {
        return Err(rule("Исход действия бывает только у живого героя отряда", "ACTOR_DEFEATED"));
    };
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
            let name = sk_core::text::trim(&js::s(v.command.get("item_name"))).to_string();
            if name.is_empty() {
                return Err(rule("Не названо, что именно герой взял", "ITEM_NAME_REQUIRED"));
            }
            // Со сцены тайком берут только безделушку без механики: деньги,
            // ключи, зелья и предметы каталога словами заявки не появляются.
            if let Some(code) = free_action_trinket_refusal(&name) {
                return Err(rule("Такой вещи на виду нет: тайком со сцены можно прибрать только мелочь без цены и силы", code));
            }
            let item_id = format!("stolen:{}", slice_utf16(&ruling_id, 120));
            let owned = actor.get("inventory").and_then(Value::as_array).is_some_and(|items| items.iter().any(|item| js::s(item.get("id")) == item_id));
            if owned {
                return Err(rule("Эта вещь уже у героя", "OUTCOME_ALREADY_APPLIED"));
            }
            json!({ "item_id": item_id, "name": slice_utf16(&name, 80) })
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
