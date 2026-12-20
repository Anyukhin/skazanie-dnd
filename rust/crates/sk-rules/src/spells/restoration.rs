//! Снятие эффектов у одного существа в PHB 2014.
//! Один источник может дать несколько связанных состояний, как «Гипнотический узор».

use serde_json::{json, Value};
use sk_core::{game, js};

use crate::command::rules::rule_ids;
use crate::conditions::{exhaustion_level_of, exhaustion_step_down_events};
use crate::core::{actor_max_hp, command_with_rules, event_from};
use crate::pause::{rule, Halt};

pub(crate) const MAXIMUM_REDUCTION: &str = "hit-point-maximum-reduced";

pub(crate) fn applies(spell: &str) -> bool {
    matches!(spell, "lesser-restoration" | "greater-restoration" | "remove-curse")
}

fn curse(condition: &Value) -> bool {
    let name = game::condition_id(condition);
    match condition.get("spell_id").and_then(Value::as_str) {
        Some("hex") => name.starts_with("hexed:"),
        Some("bestow-curse") => name.starts_with("bestow-curse:"),
        _ => false,
    }
}

/// Проверяется после дальности и видимости, до траты ячейки, действия и пыли.
pub(crate) fn selected<'a>(state: &'a Value, target: &str, spell: &str, option: &str) -> Result<Vec<&'a Value>, Halt> {
    let absent = || rule("На цели нет выбранного эффекта, который можно снять", "RESTORATION_EFFECT_NOT_FOUND");
    let all = game::conditions(state, target);
    let remove_curse = spell == "remove-curse";
    let option = if remove_curse { "curse" } else { option };
    // Проекция убирает идентификаторы источников у противников. Прямой
    // выбор источника возможен лишь у героя с открытым списком состояний.
    let (option, effect) = match option.split_once('@') {
        Some((kind, key)) if game::player_actor(state, target).is_some() && !key.is_empty() => (kind, Some(key)),
        Some(_) => return Err(absent()),
        None => (option, None),
    };
    if option == "exhaustion" {
        return if exhaustion_level_of(state, target) > 0 { Ok(Vec::new()) } else { Err(absent()) };
    }
    let mut selected: Vec<_> = all.iter().filter(|condition| match option {
        "curse" => curse(condition),
        "hit-point-maximum" => {
            super::local_magic::amount(condition, "harm") > 0
                || (game::condition_id(condition) == MAXIMUM_REDUCTION
                    && condition.get("reduction_version").and_then(Value::as_i64) == Some(1)
                    && js::safe_int(condition.get("reduction_amount"), 0) > 0)
        }
        name => game::condition_id(condition) == name,
    }).collect();
    if let Some(key) = effect {
        selected.retain(|entry| entry["effect_id"].as_str() == Some(key));
    }
    if selected.is_empty() && effect.is_none() && (remove_curse || spell == "greater-restoration" && option == "charmed")
        && super::modify_memory::changed(state, target) {
        return Ok(Vec::new());
    }
    let Some(&first) = selected.first() else { return Err(absent()) };
    if remove_curse {
        return Ok(selected);
    }
    if selected.len() > 1 {
        return Err(rule("Подходят несколько источников. Выберите доступный источник для этого героя", "RESTORATION_EFFECT_AMBIGUOUS"));
    }
    if spell == "greater-restoration" && option == "charmed" {
        if let Some(effect) = first.get("effect_id").and_then(Value::as_str).filter(|effect| !effect.is_empty()) {
            selected.extend(all.iter().filter(|condition| {
                game::condition_id(condition) != "charmed" && condition.get("effect_id").and_then(Value::as_str) == Some(effect)
            }));
        }
    }
    Ok(selected)
}

pub(crate) fn events(state: &Value, command: &Value, target: &str, spell: &str, option: &str) -> Result<Vec<Value>, Halt> {
    let selected = selected(state, target, spell, option)?;
    let mut events = Vec::new();
    if selected.is_empty() && option == "exhaustion" && spell == "greater-restoration" {
        events.extend(exhaustion_step_down_events(state, command, target, command.get("spell_id")));
    }
    if matches!(spell, "remove-curse" | "greater-restoration") && super::modify_memory::changed(state, target) {
        events.push(super::modify_memory::restored(command, target));
    }
    let source = command_with_rules(command, &[rule_ids::CONDITIONS]);
    let targets = json!([target]);
    for condition in selected {
        let name = game::condition_id(condition);
        if name == MAXIMUM_REDUCTION {
            let actor = game::find_actor(state, target);
            let maximum = actor_max_hp(actor);
            let hp = actor.map(game::actor_hp).unwrap_or_default();
            let amount = js::safe_int(condition.get("reduction_amount"), 0);
            let restored = maximum.checked_add(amount).ok_or_else(|| rule::<Halt>("Не удалось определить прежний максимум хитов", "RESTORATION_EFFECT_INVALID"))?;
            events.push(event_from(
                &command_with_rules(command, &[rule_ids::HEALING]),
                "HitPointMaximumIncreased",
                Some(json!({
                    "spell_id": spell, "restoration_version": 1, "requested_amount": amount, "applied_amount": amount,
                    "maximum_hp_before": maximum, "maximum_hp_after": restored,
                    "hp_before": hp, "hp_after": hp,
                })),
                Some(&targets),
            ));
        }
        events.push(event_from(
            &source,
            "ConditionRemoved",
            Some(json!({ "condition": name, "spell_id": spell, "trigger": "restoration", "effect_id": condition.get("effect_id") })),
            Some(&targets),
        ));
    }
    Ok(events)
}
