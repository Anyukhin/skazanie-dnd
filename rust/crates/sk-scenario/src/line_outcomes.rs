//! Исходы развилок линий (план Асстохана, 5.1 и 5.2) — то, что записал
//! редьюсер.
//!
//! Реестр `scenario_lines` состояния кампании ведут только новые события
//! сценария: [`SCENARIO_LINE_RESOLVED_EVENT`] (судьба линии Ломара),
//! [`SCENARIO_TREATY_TERMS_EVENT`] (условия договора: судьба Гедрика и вира) и
//! [`SCENARIO_WERGILD_PAID_EVENT`] (вира, списанная с героя). В журнале,
//! записанном до этих событий, реестра нет вовсе — кампания читается как
//! «выбора не было», а прежние события редьюсер не пересчитывает.
//!
//! Исход записывается один раз: повторное событие той же линии реестр не
//! переписывает. Функции модуля — чистые функции от состояния; их читает
//! эпилог (задача 5.3), карта, финал и оберег.

use serde_json::{json, Map, Value};
use sk_core::js;

/// Ключ реестра в состоянии кампании.
pub const SCENARIO_LINES_KEY: &str = "scenario_lines";
/// Версия формы реестра.
pub const SCENARIO_LINES_SCHEMA_VERSION: i64 = 1;
/// Судьба линии решена (Ломар отговорён, барьер сломан, Ломар побеждён).
pub const SCENARIO_LINE_RESOLVED_EVENT: &str = "ScenarioLineResolved";
/// Условия договора с главным противником: судьба Гедрика и сумма виры.
pub const SCENARIO_TREATY_TERMS_EVENT: &str = "ScenarioTreatyTermsSettled";
/// Вира, списанная с кошелька одного героя.
pub const SCENARIO_WERGILD_PAID_EVENT: &str = "ScenarioWergildPaid";

/// Исходы линии Ломара в порядке таблицы сценария.
pub const LOMAR_OUTCOMES: [&str; 3] = ["dissuaded", "barrier_broken", "defeated"];
/// Записанные судьбы Гедрика: выдан, защищён, выбора не было (его нет).
const GEDRIK_RECORDS: [&str; 3] = ["surrendered", "protected", "gone"];

fn registry(state: &Value) -> Option<&Value> {
    state.get(SCENARIO_LINES_KEY).filter(|value| value.is_object())
}

fn known(value: Option<&Value>, list: &'static [&'static str]) -> Option<&'static str> {
    let text = value.and_then(Value::as_str)?;
    list.iter().find(|entry| **entry == text).copied()
}

/// Исход линии Ломара: "dissuaded" | "barrier_broken" | "defeated".
pub fn lomar_outcome(state: &Value) -> Option<&'static str> {
    known(registry(state)?.get("lomar").and_then(|lomar| lomar.get("outcome")), &LOMAR_OUTCOMES)
}

/// Судьба Гедрика по договору: "surrendered" | "protected".
pub fn gedrik_outcome(state: &Value) -> Option<&'static str> {
    known(registry(state)?.get("gedrik").and_then(|gedrik| gedrik.get("outcome")), &GEDRIK_RECORDS[..2])
}

/// Вира по договору в медных монетах, если она уплачена.
pub fn wergild_paid_cp(state: &Value) -> Option<i64> {
    let paid = registry(state)?.get("wergild")?.get("paid_cp")?.as_i64()?;
    (paid > 0).then_some(paid)
}

/// Договор записан с условиями (судьба Гедрика решена или её не было).
pub fn treaty_terms_settled(state: &Value) -> bool {
    known(registry(state).and_then(|lines| lines.get("gedrik")).and_then(|gedrik| gedrik.get("outcome")), &GEDRIK_RECORDS).is_some()
}

/// Дала ли развилка вещь этого каталога (награда исхода линии).
pub fn line_reward_granted(state: &Value, catalog_id: &str) -> bool {
    registry(state)
        .and_then(|lines| lines.get("lomar"))
        .and_then(|lomar| lomar.get("reward_catalog_id"))
        .and_then(Value::as_str)
        .is_some_and(|granted| granted == catalog_id)
}

fn object(value: Option<&Value>) -> Map<String, Value> {
    match value {
        Some(Value::Object(map)) => map.clone(),
        _ => Map::new(),
    }
}

fn payload(event: &Value) -> &Value {
    static EMPTY: Value = Value::Null;
    event.get("payload").unwrap_or(&EMPTY)
}

/// Шаг реестра после события. Событие не из этого модуля состояние не
/// трогает — ключ реестра появляется только с первым событием развилки.
pub fn apply_scenario_lines_event(state: &mut Value, event: &Value) {
    let kind = event.get("event_type").and_then(Value::as_str).unwrap_or_default();
    if ![SCENARIO_LINE_RESOLVED_EVENT, SCENARIO_TREATY_TERMS_EVENT, SCENARIO_WERGILD_PAID_EVENT].contains(&kind) {
        return;
    }
    let Some(map) = state.as_object_mut() else { return };
    let mut lines = object(map.get(SCENARIO_LINES_KEY));
    lines.insert("schema_version".into(), json!(SCENARIO_LINES_SCHEMA_VERSION));
    let payload = payload(event);
    let command_id = event.get("command_id").cloned().unwrap_or(Value::Null);
    match kind {
        SCENARIO_LINE_RESOLVED_EVENT => {
            let outcome = known(payload.get("outcome"), &LOMAR_OUTCOMES);
            let lomar_line = payload.get("line_id").and_then(Value::as_str) == Some("lomar");
            if let (Some(outcome), true) = (outcome, lomar_line) {
                if !lines.get("lomar").is_some_and(|lomar| lomar.get("outcome").is_some_and(Value::is_string)) {
                    let mut record = Map::new();
                    record.insert("outcome".into(), json!(outcome));
                    record.insert("hidden_route".into(), payload.get("hidden_route").cloned().unwrap_or(Value::Null));
                    record.insert("reward_catalog_id".into(), payload.get("reward_catalog_id").cloned().unwrap_or(Value::Null));
                    record.insert("command_id".into(), command_id);
                    lines.insert("lomar".into(), Value::Object(record));
                }
            }
        }
        SCENARIO_TREATY_TERMS_EVENT => {
            if let Some(outcome) = known(payload.get("gedrik"), &GEDRIK_RECORDS) {
                if !lines.get("gedrik").is_some_and(|gedrik| gedrik.get("outcome").is_some_and(Value::is_string)) {
                    lines.insert("gedrik".into(), json!({ "outcome": outcome, "command_id": command_id }));
                    let due = js::safe_int(payload.get("wergild_cp"), 0).max(0);
                    let mut wergild = object(lines.get("wergild"));
                    wergild.insert("due_cp".into(), json!(due));
                    wergild.insert("oath".into(), json!(js::is_true(payload.get("oath"))));
                    wergild.entry("paid_cp").or_insert(json!(0));
                    lines.insert("wergild".into(), Value::Object(wergild));
                }
            }
        }
        _ => {
            let paid = js::safe_int(payload.get("paid_cp"), 0).max(0);
            let mut wergild = object(lines.get("wergild"));
            let before = wergild.get("paid_cp").and_then(Value::as_i64).unwrap_or(0);
            wergild.insert("paid_cp".into(), json!(before + paid));
            lines.insert("wergild".into(), Value::Object(wergild));
        }
    }
    map.insert(SCENARIO_LINES_KEY.into(), Value::Object(lines));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(kind: &str, payload: Value) -> Value {
        json!({ "event_type": kind, "command_id": "c-1", "payload": payload })
    }

    #[test]
    fn foreign_event_leaves_state_without_registry() {
        let mut state = json!({ "players": [] });
        apply_scenario_lines_event(&mut state, &event("ItemGranted", json!({})));
        assert_eq!(state, json!({ "players": [] }));
        assert_eq!(lomar_outcome(&state), None);
        assert_eq!(gedrik_outcome(&state), None);
        assert_eq!(wergild_paid_cp(&state), None);
    }

    #[test]
    fn outcome_is_written_once() {
        let mut state = json!({});
        apply_scenario_lines_event(&mut state, &event(SCENARIO_LINE_RESOLVED_EVENT, json!({ "line_id": "lomar", "outcome": "dissuaded", "hidden_route": "open" })));
        apply_scenario_lines_event(&mut state, &event(SCENARIO_LINE_RESOLVED_EVENT, json!({ "line_id": "lomar", "outcome": "defeated" })));
        assert_eq!(lomar_outcome(&state), Some("dissuaded"));
        apply_scenario_lines_event(&mut state, &event(SCENARIO_LINE_RESOLVED_EVENT, json!({ "line_id": "lomar", "outcome": "nonsense" })));
        assert_eq!(lomar_outcome(&state), Some("dissuaded"));
    }

    #[test]
    fn treaty_terms_and_wergild_add_up() {
        let mut state = json!({});
        apply_scenario_lines_event(&mut state, &event(SCENARIO_TREATY_TERMS_EVENT, json!({ "gedrik": "protected", "wergild_cp": 100000, "oath": false })));
        assert_eq!(wergild_paid_cp(&state), None, "вира назначена, но ещё не списана");
        apply_scenario_lines_event(&mut state, &event(SCENARIO_WERGILD_PAID_EVENT, json!({ "hero_id": "a", "paid_cp": 60000 })));
        apply_scenario_lines_event(&mut state, &event(SCENARIO_WERGILD_PAID_EVENT, json!({ "hero_id": "b", "paid_cp": 40000 })));
        assert_eq!(gedrik_outcome(&state), Some("protected"));
        assert_eq!(wergild_paid_cp(&state), Some(100000));
        apply_scenario_lines_event(&mut state, &event(SCENARIO_TREATY_TERMS_EVENT, json!({ "gedrik": "surrendered" })));
        assert_eq!(gedrik_outcome(&state), Some("protected"), "условия договора не переписываются");
        let mut gone = json!({});
        apply_scenario_lines_event(&mut gone, &event(SCENARIO_TREATY_TERMS_EVENT, json!({ "gedrik": "gone" })));
        assert_eq!(gedrik_outcome(&gone), None);
        assert!(treaty_terms_settled(&gone));
    }
}
