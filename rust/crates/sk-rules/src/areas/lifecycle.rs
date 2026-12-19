//! Срок стационарной области по часам мира. Старые области без версии
//! сохраняют прежний срок в раундах, в том числе при повторе журнала.

use serde_json::{json, Map, Value};
use sk_core::{game, js};

use crate::command::rules::rule_ids;
use crate::core::{command_with, command_with_rules, event_from};
use crate::world_clock::normalized_clock_seconds;

const AREA_LIFECYCLE_VERSION: i64 = 1;

pub(crate) fn stamp(effect: &mut Map<String, Value>, profile: &Value, started_at: f64, extended: bool) {
    let seconds = js::safe_int(profile.get("durationSeconds"), 0).max(0);
    if seconds == 0 && !js::is_true(profile.get("anchoredToScene")) {
        return;
    }
    effect.insert("area_lifecycle_version".into(), json!(AREA_LIFECYCLE_VERSION));
    if seconds > 0 {
        let duration = if extended { seconds.saturating_mul(2).min(86_400).max(seconds) } else { seconds };
        effect.insert("expires_at_seconds".into(), js::num(normalized_clock_seconds(started_at + duration as f64)));
        if duration > seconds {
            let round = js::safe_int(effect.get("expires_round"), 0);
            effect.insert("expires_round".into(), json!(round.saturating_add((duration - seconds) / 6)));
        }
    }
}

/// Снимаем концентрацию только у владельца именно этой области. Отдельное
/// событие удаления для неё не требуется: редьюсер снимет и связанные путы.
pub(crate) fn end_event(state: &Value, command: &Value, effect: &Value, reason: &str) -> Option<Value> {
    let owner = effect.get("source_actor")?.as_str()?;
    let id = effect.get("effect_id")?.as_str().filter(|id| !id.is_empty())?;
    let mut payload = json!({"effect_id": id, "reason": reason, "area_lifecycle_version": AREA_LIFECYCLE_VERSION});
    if let Some(spell) = effect.get("spell_id") {
        payload["spell_id"] = spell.clone();
    }
    let acting = command_with(command, "actor_id", json!(owner));
    let current = game::mechanics(state).get("concentration").and_then(|all| all.get(owner)).and_then(|link| link.get("effect_id")).and_then(Value::as_str);
    if current == Some(id) {
        if reason == "duration-expired" && effect["barrier"]["settles"] == true && effect["barrier"]["kind"] == "stone" {
            payload["settled_wall_version"] = json!(1);
        }
        Some(event_from(&command_with_rules(&acting, &[rule_ids::CONCENTRATION]), "ConcentrationEnded", Some(payload), Some(&json!([owner]))))
    } else {
        Some(event_from(&command_with_rules(&acting, &[rule_ids::CONDITIONS]), "SpellAreaRemoved", Some(payload), Some(&json!([]))))
    }
}

/// Часы и смена карты — разные причины. Переносимая аура следует за героем.
pub(crate) fn expiry_events(state: &Value, command: &Value, now: Option<f64>) -> Vec<Value> {
    game::mechanics(state).get("active_effects").and_then(Value::as_array).into_iter().flatten().filter_map(|effect| {
        if effect.get("area_lifecycle_version").and_then(Value::as_i64) != Some(AREA_LIFECYCLE_VERSION) {
            return None;
        }
        let reason = match now {
            Some(seconds) if effect.get("expires_at_seconds").and_then(Value::as_f64).is_some_and(|expires| expires <= seconds) => "duration-expired",
            None if !js::is_true(effect.get("follows_source")) => "scene-left",
            _ => return None,
        };
        end_event(state, command, effect, reason)
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn world_time_and_departure_respect_legacy_mobile_and_replaced_areas() {
        let state = json!({"mechanics": {
            "active_effects": [
                {"effect_id": "old", "source_actor": "a", "expires_at_seconds": 1},
                {"effect_id": "cloud", "source_actor": "a", "area_lifecycle_version": 1, "expires_at_seconds": 60},
                {"effect_id": "slick", "source_actor": "b", "area_lifecycle_version": 1, "expires_at_seconds": 60},
                {"effect_id": "aura", "source_actor": "c", "area_lifecycle_version": 1, "follows_source": true, "expires_at_seconds": 120}
            ],
            "concentration": {"a": {"effect_id": "cloud"}, "b": {"effect_id": "different"}}
        }});
        let command = json!({"actor_id": "other", "command_id": "time"});
        assert!(expiry_events(&state, &command, Some(59.999)).is_empty());
        for events in [expiry_events(&state, &command, Some(60.0)), expiry_events(&state, &command, None)] {
            assert_eq!(events.len(), 2);
            assert_eq!(events[0]["event_type"], "ConcentrationEnded");
            assert_eq!(events[0]["target_ids"], json!(["a"]));
            assert_eq!(events[1]["event_type"], "SpellAreaRemoved");
            assert_eq!(events[1]["payload"]["effect_id"], "slick");
        }
    }
}
