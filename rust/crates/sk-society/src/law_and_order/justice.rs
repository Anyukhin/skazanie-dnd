//! Личная ответственность появляется только по явной отметке нового
//! события. Старые общие записи никогда не переназначаются по имени.

use super::*;

pub const JUSTICE_EVENT: &str = "PersonalJusticeResolved";
pub const JUSTICE_POLICY_ID: &str = "skazanie:personal-justice-v1";

pub(super) fn owner(record: &Value) -> Option<&str> {
    record["actor_id"].as_str().filter(|id| !id.is_empty() && id.trim() == *id && id.chars().count() <= 120)
}

// В мастере до пяти мест. Оставляем запас для старых и расширенных
// партий, ограничивая размер даже у входного снимка с поддельными ID.
const MAX_PERSONAL_HISTORIES: usize = 16;

pub(super) fn retain_histories(crimes: Vec<Value>) -> Vec<Value> {
    let mut counts = std::collections::HashMap::<String, usize>::new();
    let mut common = 0;
    let mut retained = Vec::new();
    for crime in crimes.into_iter().rev() {
        let count = if let Some(person) = owner(&crime) {
            if counts.len() == MAX_PERSONAL_HISTORIES && !counts.contains_key(person) {
                continue;
            }
            counts.entry(person.to_owned()).or_default()
        } else {
            &mut common
        };
        if *count < MAX_CRIMES {
            *count += 1;
            retained.push(crime);
        }
    }
    retained.reverse();
    retained
}

fn record_search(source: &Value, out: &mut Value) {
    let count = integer(source.get("evidence_count"), 0).max(0);
    out["searched"] = json!(true);
    out["evidence_count"] = json!(count);
    let names: Vec<_> = array(source.get("evidence_names")).iter().filter_map(Value::as_str)
        .map(|name| text_str(name, 120)).filter(|name| !name.is_empty()).take(count.min(50) as usize).collect();
    if !names.is_empty() {
        out["evidence_names"] = json!(names);
    }
}

pub(super) fn crime_fields(source: &Value, out: &mut Value) {
    let Some(actor) = owner(source) else { return };
    out["actor_id"] = json!(actor);
    if let Some(key) = inquiry_key(&source["case_key"]) {
        out["case_key"] = json!(key);
    } else {
        // У сопротивления на дороге нет события вызова свидетелем.
        let key = digest(&[s(out.get("id")), actor.to_owned()]);
        out["case_key"] = json!(&key[..24]);
    }
    if source["searched"] == true {
        record_search(source, out);
    }
    if source["bribe_attempted"] == true {
        out["bribe_attempted"] = json!(true);
    }
    if source["cleared_reason"] == "bribe" && !out["cleared_at_minutes"].is_null() {
        out["cleared_reason"] = json!("bribe");
    }
}

/// Общие записи старой партии и личные дела затухают независимо.
/// Чужой поступок не продлевает даже прежний общий розыск.
pub fn wanted_here_for_actor(state: &Value, actor: &str) -> Value {
    let region = current_region_id(state);
    let common = wanted_scoped(state, &region, |crime| owner(crime).is_none());
    if !actor.is_empty() && array(state["law"].get("crimes")).iter().any(|c| owner(c) == Some(actor)) {
        let own = wanted_scoped(state, &region, |crime| owner(crime) == Some(actor));
        if crime_int(&own, "points") >= crime_int(&common, "points") {
            return own;
        }
    }
    common
}

pub fn wanted_level_for_actor(state: &Value, actor: &str) -> i64 {
    level_of(&wanted_here_for_actor(state, actor))
}

fn outstanding<'a>(law: &'a Value, region: &'a str, actor: &'a str) -> impl Iterator<Item = &'a Value> {
    let who = (!actor.is_empty()).then_some(actor);
    array(law.get("crimes")).iter().filter(move |c| {
        c["region_id"] == region && c["cleared_at_minutes"].is_null() && owner(c) == who
    })
}

/// Пустой actor используется только для встречи по старому общему долгу.
pub fn pending_crime_ids_for_actor(state: &Value, region: &str, actor: &str) -> Vec<Value> {
    let law = normalize_law_state(state.get("law"));
    outstanding(&law, region, actor).map(|c| c["id"].clone()).collect()
}

/// Долг в текущем крае. Сырые ссылки доступны только движку. Право
/// на обыск и подкуп проверяет обработчик при фактической встрече.
pub fn personal_case(state: &Value, actor: &str) -> Option<Value> {
    if actor.is_empty() {
        return None;
    }
    let region = current_region_id(state);
    let law = normalize_law_state(state.get("law"));
    let records: Vec<_> = outstanding(&law, &region, actor).collect();
    let last = records.last()?;
    let key = inquiry_key(&last["case_key"])?;
    let wanted = wanted_scoped(state, &region, |crime| owner(crime) == Some(actor));
    if crime_int(&wanted, "points") == 0 {
        return None;
    }
    let fine = guard_fine_cp_for(&wanted["level"]);
    let ids: Vec<_> = records.iter().map(|c| &c["id"]).collect();
    let evidence = records.iter().find(|c| c["case_key"] == key && c["searched"] == true);
    let attempted = records.iter().any(|c| c["case_key"] == key && c["bribe_attempted"] == true);
    Some(json!({
        "actor_id":actor, "region_id":region, "case_key":key, "crime_ids":ids,
        "points":wanted["points"], "level":wanted["level"], "fine_cp":fine, "bribe_cp":fine/2,
        "custody_minutes":GUARD_CUSTODY_MINUTES, "escape_dc":guard_escape_dc_for(&wanted["level"]),
        "searched":evidence.is_some(), "evidence_count":evidence.map(|c| &c["evidence_count"]), "bribe_attempted":attempted,
        "evidence_names":evidence.map(|c| array(c.get("evidence_names"))).unwrap_or_default()
    }))
}

pub(super) fn normalize_custody(source: Option<&Value>, law: &mut Value) {
    let mut entries = Vec::new();
    for row in array(get(source, "custody_v1")) {
        let (Some(actor), Some(key), Some(region), Some(start), Some(end)) = (
            owner(row), inquiry_key(&row["case_key"]), row["region_id"].as_str(),
            row["started_at_minutes"].as_i64(), row["until_minutes"].as_i64()
        ) else { continue };
        if start < 0 || end <= start || region.is_empty() || entries.iter().any(|r| owner(r) == Some(actor)) {
            continue;
        }
        let ids: Vec<_> = outstanding(law, region, actor)
            .filter(|crime| array(row.get("crime_ids")).contains(&crime["id"]))
            .map(|crime| &crime["id"]).collect();
        if ids.is_empty() {
            continue;
        }
        entries.push(json!({
            "actor_id":actor, "region_id":region, "case_key":key, "crime_ids":ids,
            "started_at_minutes":start, "until_minutes":end, "escape_attempted":row["escape_attempted"]==true,
            "escape_dc":integer(row.get("escape_dc"),11).clamp(5,30)
        }));
    }
    if !entries.is_empty() {
        law["custody_v1"] = Value::Array(entries);
    }
}

pub fn custody_for(state: &Value, actor: &str) -> Option<Value> {
    let law = state.get("law")?;
    let mut entry = array(law.get("custody_v1")).iter().find(|entry| owner(entry) == Some(actor))?.clone();
    entry["remaining_minutes"] = json!((entry["until_minutes"].as_i64()? - elapsed_minutes(state)).max(0));
    Some(entry)
}

fn close(law: &mut Value, data: &Value, at: i64, reason: &str) {
    let ids = array(data.get("crime_ids"));
    for crime in law["crimes"].as_array_mut().into_iter().flatten() {
        if owner(crime) == owner(data) && crime["region_id"] == data["region_id"]
            && crime["cleared_at_minutes"].is_null() && ids.contains(&crime["id"])
        {
            crime["cleared_at_minutes"] = json!(at);
            crime["cleared_reason"] = json!(reason);
        }
    }
}

/// Время мира изменяется обычными командами. При большом скачке
/// погашение приходится на конец самого срока, а не на конец скачка.
pub(super) fn expire(mut law: Value, minute: i64) -> Value {
    let expired: Vec<_> = array(law.get("custody_v1")).iter()
        .filter(|row| row["until_minutes"].as_i64().is_some_and(|end| end <= minute)).cloned().collect();
    if expired.is_empty() {
        return law;
    }
    for row in &expired {
        close(&mut law, row, crime_int(row,"until_minutes"), "surrender");
    }
    normalize_law_state(Some(&law))
}

fn receipt(law: &mut Value, key: &str) {
    let mut keys = array(law.get("inquiries_v1")).to_vec();
    if !keys.iter().any(|seen| seen == key) {
        keys.push(json!(key));
        law["inquiries_v1"] = Value::Array(keys);
    }
}

pub(super) fn apply(mut law: Value, event: &Value, state: &Value) -> Value {
    let p = &event["payload"];
    if p["schema_version"] != 1 || p["policy_id"] != JUSTICE_POLICY_ID {
        return law;
    }
    let (Some(actor), Some(key), Some(region), Some(resolution)) = (
        owner(p), inquiry_key(&p["case_key"]), p["region_id"].as_str(), p["resolution"].as_str()
    ) else { return law };
    if event.get("actor_id").is_some_and(|id| id != actor) {
        return law;
    }
    let at = integer(p.get("at_minutes"), elapsed_minutes(state)).max(0);
    let mut cells = array(law.get("custody_v1")).to_vec();
    if let Some(index) = cells.iter().position(|row| owner(row) == Some(actor)) {
        let row = &cells[index];
        if row["case_key"] != key || row["region_id"] != region {
            return law;
        }
        match resolution {
            "serve" if integer(p.get("served_minutes"), 0) >= (crime_int(row, "until_minutes") - at).max(0) => {
                close(&mut law, row, at, "surrender");
                cells.remove(index);
            }
            "escape" if row["escape_attempted"] != true && p["success"].is_boolean() => {
                if p["success"] == true {
                    cells.remove(index);
                } else {
                    cells[index]["escape_attempted"] = json!(true);
                }
            }
            _ => return law,
        }
        law["custody_v1"] = Value::Array(cells);
        return normalize_law_state(Some(&law));
    }
    let expected: Vec<_> = outstanding(&law, region, actor).collect();
    if expected.last().is_none_or(|last| last["case_key"] != key)
        || !expected.iter().map(|c| &c["id"]).eq(array(p.get("crime_ids")).iter())
    {
        return law;
    }
    if resolution == "bribe" && expected.iter().any(|c| c["case_key"] == key && c["bribe_attempted"] == true) {
        return law;
    }
    match resolution {
        "search" | "bribe" if resolution == "search" || p["success"] == false => {
            for c in law["crimes"].as_array_mut().into_iter().flatten() {
                if owner(c) != Some(actor) || c["region_id"] != region || c["case_key"] != key || c["cleared_at_minutes"].is_number() {
                    continue;
                }
                if resolution == "search" && c["searched"] != true {
                    record_search(p, c);
                } else if resolution == "bribe" {
                    c["bribe_attempted"] = json!(true);
                }
            }
        }
        "surrender" => {
            let Some(end) = p["until_minutes"].as_i64().filter(|end| *end > at) else { return law };
            cells.push(json!({
                "actor_id":actor, "region_id":region, "case_key":key, "crime_ids":p["crime_ids"],
                "started_at_minutes":at, "until_minutes":end, "escape_dc":p["escape_dc"]
            }));
            law["custody_v1"] = Value::Array(cells);
            receipt(&mut law, key);
        }
        "fine" | "bribe" if resolution == "fine" || p["success"] == true => {
            close(&mut law, p, at, resolution);
            receipt(&mut law, key);
        }
        _ => return law,
    }
    normalize_law_state(Some(&law))
}
