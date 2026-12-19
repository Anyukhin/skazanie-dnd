//! Дознание на месте. Сведения о свидетелях, виновнике и положении
//! берутся из журнала и карты. Реплика героя не меняет фактов происшествия.

use super::Resolve;
use super::society::{elapsed_minutes, with_visibility};
use crate::core::{command_with, event_from};
use crate::pause::{rule, Flow, Halt, Step};
use serde_json::{json, Value};
use sk_npc_world::npc_positioning::guard_response::{inquiry, GuardInquiry, INQUIRY_RADIUS};
use sk_society::law_and_order::{
    current_region_id, current_world_node, wanted_here, INQUIRY_EVENT, INQUIRY_POLICY_ID, LAW_POLICY_ID, WANTED_ESCAPE_FAILURE_POINTS,
};

fn active(state: &Value, command: &Value, field: &str) -> Result<GuardInquiry, Halt> {
    let hero = command["actor_id"].as_str().unwrap_or_default();
    inquiry(state, hero).filter(|case| command[field] == case.key)
        .ok_or_else(|| rule("Стража сейчас не ждёт от вас ответа по этому делу", "GUARD_INQUIRY_NOT_ACTIVE"))
}

pub(crate) fn validate_explanation(state: &Value, command: &Value) -> Step {
    active(state, command, "case_key")?;
    let text = command["explanation"].as_str().unwrap_or_default();
    if text.chars().nth(500).is_some() || !text.chars().any(char::is_alphabetic) {
        return Err(rule("Объясните случившееся своими словами, до 500 знаков", "GUARD_EXPLANATION_REQUIRED"));
    }
    Ok(())
}

fn outside(case: &GuardInquiry, point: &Value) -> bool {
    let (Some(x), Some(y)) = (point["x"].as_i64(), point["y"].as_i64()) else { return false };
    x.abs_diff(case.guard_at.0).max(y.abs_diff(case.guard_at.1)) > INQUIRY_RADIUS
}

pub(crate) fn validate_departure(state: &Value, command: &Value) -> Step {
    let case = active(state, command, "guard_case_key")?;
    if command["reaction_movement"] == true || !outside(&case, &command["to"]) {
        return Err(rule("Для побега нужно отойти дальше от стражи", "GUARD_WITHDRAW_TOO_CLOSE"));
    }
    Ok(())
}

fn result(command: &Value, case: &GuardInquiry, verdict: &str) -> Value {
    let source = command_with(&with_visibility(command, "party"), "house_rule_id", json!(INQUIRY_POLICY_ID));
    let payload = json!({
        "schema_version":1, "policy_id":INQUIRY_POLICY_ID, "case_key":case.key, "kind":case.kind,
        "verdict":verdict,
        "resolution":if verdict == "escaped" { "withdraw" } else { "explain" }
    });
    event_from(&source, INQUIRY_EVENT, Some(payload), Some(&json!([case.hero_id])))
}

// Свидетель подтверждает только наблюдаемое действие. Отрицание результата,
// намерения или другого поступка не противоречит этому показанию.
fn denies(text: &str, kind: &str) -> bool {
    let words = sk_core::text::lower(text.trim()).replace('ё', "е");
    let words = words.strip_prefix("нет,").unwrap_or(&words).trim_start();
    // Учитываем первую самостоятельную фразу. Например, в «Это не я украл»
    // отрицается завершённая кража, в «Это не я!» — участие в происшествии.
    let words = words.split([',', '.', '!', '?', ';', ':', '…']).next().unwrap_or_default();
    let plain = words.split(|c: char| !c.is_alphabetic()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ");
    let answer = plain.strip_prefix("нет ").unwrap_or(&plain);
    let answer = answer.strip_prefix("я ").unwrap_or(answer);
    if matches!(answer, "это не я" | "меня там не было" | "этого не делал" | "этого не делала" | "тут ни при чем") {
        return true;
    }
    let starts = |parts: &[&str]| parts.iter().any(|&part| answer == part || answer.strip_prefix(part).is_some_and(|tail| tail.starts_with(' ')));
    match kind {
        "theft" => starts(&[
            "не лез в карман", "не лезла в карман", "не лез в чужой карман", "не лезла в чужой карман",
            "в карман не лез", "в карман не лезла", "не пытался украсть", "не пыталась украсть",
            "не пытался обокрасть", "не пыталась обокрасть",
        ]),
        "violence" => starts(&["не нападал", "не нападала", "никого не бил", "никого не била", "никого не трогал", "никого не трогала"]),
        _ => false,
    }
}

#[cfg(test)]
#[test]
fn denial_distinguishes_the_act_from_intent_and_outcome() {
    for words in ["Я не пытался украсть.", "Нет, в карман не лезла!", "Это не я!", "Я не лез в чужой карман."] {
        assert!(denies(words, "theft"), "{words}");
    }
    for words in [
        "Я не хотел.", "Не успел взять.", "Я ничего не украла.", "Я не нападал.", "Я не хотел лезть в карман.",
        "Я не брал чужого.", "Нет, чужого не брала!", "Никого не трогал.", "Я ничего не взял.", "Это не я украл монеты.",
    ] {
        assert!(!denies(words, "theft"), "{words}");
    }
    assert!(denies("Я не нападала.", "violence"));
    assert!(denies("Никого не трогал.", "violence"));
    assert!(!denies("Я не пыталась украсть.", "violence"));
    assert!(!denies("Я не брал чужого.", "violence"));
}

pub(super) fn explain(r: &mut Resolve<'_>) -> Flow {
    let case = active(&r.state, &r.command, "case_key")?;
    let said = r.command["explanation"].as_str().unwrap_or_default();
    let verdict = if denies(said, &case.kind) { "contradicted" } else { "warning" };
    let mut event = result(&r.command, &case, verdict);
    super::city_justice::personal(&r.state,&case.hero_id,&mut event["payload"]);
    r.events.push(event);
    Ok(())
}

/// До команды страж уже должен находиться рядом. После команды смотрим
/// только на достигнутую клетку, включая остановку на пути из-за эффекта.
/// Переход всей группы без личной инициативы не считается бегством.
pub(super) fn append_departure(state: &Value, command: &Value, events: &mut Vec<Value>) {
    if !matches!(command["command_type"].as_str(), Some("MoveActor" | "UseLevelTransition")) || command["reaction_movement"] == true {
        return;
    }
    let Some(hero) = command["actor_id"].as_str() else { return };
    let Some(case) = inquiry(state, hero) else { return };
    let departed = events.iter().any(|e| {
        if e["actor_id"] != hero { return false; }
        match e["event_type"].as_str() {
            Some("ActorMoved") if command["command_type"] == "MoveActor" => {
                let payload = &e["payload"];
                payload["phase"] == "exploration" && payload["reaction_movement"] == false
                    && payload["distance"].as_f64().is_some_and(|d| d > 0.0) && outside(&case, &payload["to"])
            }
            Some("MapLevelChanged") => command["command_type"] == "UseLevelTransition",
            _ => false,
        }
    });
    if !departed {
        return;
    }
    events.push(result(command, &case, "escaped"));
    let region = current_region_id(state);
    if region.is_empty() {
        return;
    }
    let wanted = wanted_here(state);
    let node = current_world_node(state).unwrap_or(&Value::Null);
    let crime = json!({
        "id":format!("crime:inquiry:{}", case.key), "kind":"defiance", "points":WANTED_ESCAPE_FAILURE_POINTS,
        "actor_id":hero, "case_key":case.key,
        "region_id":region, "region_name":wanted["region_name"], "node_id":node["id"], "place_name":node["name"],
        "at_minutes":elapsed_minutes(state), "witnesses":1, "summary":"Уход от опроса после требования стражи остановиться."
    });
    let source = command_with(&with_visibility(command, "gm_only"), "house_rule_id", json!(INQUIRY_POLICY_ID));
    let payload = json!({"reason":"inquiry_escape","crime":crime,"policy_id":LAW_POLICY_ID});
    events.push(event_from(&source, "WantedLevelRaised", Some(payload), Some(&json!([]))));
}
