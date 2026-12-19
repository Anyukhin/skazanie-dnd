//! Окно «Возрождения» PHB 2014. Часы ставим только на новых событиях.
//! Старые смерти без секунд остаются в прежнем расчёте по минутам и раундам.

use serde_json::{json, Value};
use sk_core::{game, js};

use crate::core::{player_actor, same_campaign_party};
use crate::pause::{rule, Step};
use crate::world_clock::{normalized_clock_seconds, world_time_seconds};

pub(crate) const REPOSE: &str = "gentle-repose";
pub(crate) const REPOSE_SECONDS: i64 = 10 * 24 * 60 * 60;

pub(crate) fn death_condition(state: &Value, rules: Value, version: Option<&Value>) -> Value {
    let mut condition = json!({ "id": "dead", "source_rule_ids": rules });
    if version.and_then(Value::as_i64) == Some(1) && game::uses_2014(state) {
        condition["died_world_seconds"] = js::num(world_time_seconds(state));
    }
    condition
}

fn deadline(state: &Value, target: &str) -> Option<f64> {
    let death = game::conditions(state, target).iter().find(|condition| game::condition_id(condition) == "dead")?;
    let died = death.get("died_world_seconds")?.as_f64()?;
    let paused = death.get("repose_seconds").and_then(Value::as_f64).unwrap_or_default();
    Some(normalized_clock_seconds(died + 60.0 + paused))
}

/// Ровно минута ещё входит в окно. Для ритуала проверяем момент завершения:
/// десять минут подготовки сами по себе не сохраняют тело.
pub(crate) fn check_time(state: &Value, target: &str, preserving: bool, ritual: bool) -> Option<Step> {
    if !game::uses_2014(state) {
        return None;
    }
    let id = Value::String(target.to_owned());
    if !same_campaign_party(state, target) || player_actor(state, Some(&id)).is_none() || !crate::targets::is_dead_hero(state, target) {
        return Some(Err(rule("Нужно выбрать погибшего героя отряда", "REVIVIFY_TARGET_NOT_DEAD")));
    }
    let Some(until) = deadline(state, target) else {
        return preserving.then(|| Err(rule("В старой записи нет точного времени смерти. Приостановить отсчёт нельзя", "REPOSE_CLOCK_UNKNOWN")));
    };
    let finish = world_time_seconds(state) + if ritual { super::ritual::RITUAL_EXTRA_MINUTES * 60.0 } else { 0.0 };
    if finish <= until {
        return Some(Ok(()));
    }
    if preserving {
        return Some(Err(rule("К завершению заклинания срок «Возрождения» уже истечёт. Время до наложения «Нетленных останков» учитывается", "GENTLE_REPOSE_TOO_LATE")));
    }
    Some(Err(rule("Слишком поздно для «Возрождения». После смерти прошло больше минуты без защиты останков", "REVIVIFY_TOO_LATE")))
}

/// Суммарная приостановка относится именно к этой смерти. При обновлении
/// защиты совпадающие отрезки времени учитываются один раз.
pub(crate) fn preserve(conditions: &mut [Value], payload: &Value) {
    if payload.get("repose_version").and_then(Value::as_i64) != Some(1) {
        return;
    }
    let Some(start) = payload.get("started_at_seconds").and_then(Value::as_f64) else { return };
    let Some(end) = payload.get("expires_at_seconds").and_then(Value::as_f64) else { return };
    let previous_end = conditions.iter().find(|c| game::condition_id(c) == REPOSE)
        .and_then(|c| c.get("expires_at_seconds")).and_then(Value::as_f64).unwrap_or(start);
    adjust_pause(conditions, (end - previous_end.max(start)).max(0.0));
}

/// Если защита снята досрочно, оставшиеся секунды не продлевают окно.
/// Обычное истечение по мировым часам не требует вычитания.
pub(crate) fn interrupt(conditions: &mut [Value], effect: Option<&str>, now: f64) {
    let Some(until) = conditions.iter().find(|c| {
        game::condition_id(c) == REPOSE && effect.is_none_or(|id| c.get("effect_id").and_then(Value::as_str) == Some(id))
    }).and_then(|c| c.get("expires_at_seconds")).and_then(Value::as_f64) else { return };
    adjust_pause(conditions, -(until - now).max(0.0));
}

fn adjust_pause(conditions: &mut [Value], seconds: f64) {
    if let Some(dead) = conditions.iter_mut().find(|c| game::condition_id(c) == "dead" && c.get("died_world_seconds").is_some()) {
        let old = dead.get("repose_seconds").and_then(Value::as_f64).unwrap_or_default();
        dead["repose_seconds"] = js::num(normalized_clock_seconds(old + seconds));
    }
}
