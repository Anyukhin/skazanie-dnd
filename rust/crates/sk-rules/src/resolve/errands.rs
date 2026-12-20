//! Поручения жителей. В журнале остаётся уже услышанный ответ, даже если
//! текст в каталоге позднее изменится. Для старых партий отсутствие записи
//! означает, что отряд ещё не взял поручение.
mod bread;
pub(crate) mod cargo;
mod milling;
pub(crate) mod willow;
use super::Resolve;
use crate::core::{command_with, event_from};
use crate::geometry::stormberg::residents;
use crate::pause::{rule, Flow, Step};
use crate::validate::Validation;
use serde::Deserialize;
use serde_json::{json, Value};
use sk_core::content::{self, ContentError, ContentResult};
use sk_core::Event;
use std::collections::HashSet;
use std::sync::LazyLock;

pub const FILE: &str = "data/stormberg-errands.json";
pub const ENTRY: &str = "RequestCitadelEntry";
pub const ENTRY_EVENT: &str = "CitadelEntryAnswered";
const ACCESS: &str = "citadel_access";
const ENTRY_RULE: &str = "skazanie:citadel-entry-v1";
const GUARDS: [&str; 2] = [
    "astohan-stormberg-citadel-resident-0",
    "astohan-stormberg-citadel-resident-1",
];
pub const COMMAND: &str = "AdvanceErrand";
pub const EVENT: &str = "StormbergErrandAdvanced";
pub const KEY: &str = "stormberg_errands";
const RULE: &str = "skazanie:stormberg-errands-v1";
const SOURCE: &str = include_str!("../../../../../data/stormberg-errands.json");
static CATALOG: LazyLock<ContentResult<Vec<Errand>>> = LazyLock::new(|| parse(SOURCE));

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Errand {
    id: String,
    title: String,
    steps: Vec<Meeting>,
    #[serde(default)]
    citadel: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Meeting {
    resident_id: String,
    hint: String,
    line: String,
    choices: Vec<Choice>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Choice {
    id: String,
    label: String,
    reply: String,
}

fn parse(text: &str) -> ContentResult<Vec<Errand>> {
    let raw = content::parse_json(FILE, text)?;
    let mut result = Vec::new();
    for (id, row) in content::keyed_records(FILE, &raw, "errands", "id")? {
        let q: Errand = serde_json::from_value(row.clone())
            .map_err(|e| ContentError::at(FILE, id, e.to_string()))?;
        let mut ids = HashSet::new();
        if matches!(id, milling::ID | bread::ID)
            || q.title.trim().is_empty()
            || q.steps.is_empty()
            || q.steps.iter().any(|s| {
                !residents::always_in_location(&s.resident_id, "astohan-stormberg")
                    || s.hint.trim().is_empty()
                    || s.line.trim().is_empty()
                    || s.choices.is_empty()
                    || s.choices.iter().any(|c| {
                        c.id.trim().is_empty()
                            || !ids.insert(&c.id)
                            || c.label.trim().is_empty()
                            || c.reply.trim().is_empty()
                    })
            })
        {
            return Err(ContentError::at(
                FILE,
                id,
                "проверьте адрес, реплики и уникальность вариантов поручения",
            ));
        }
        result.push(q);
    }
    if result.is_empty() {
        return Err(ContentError::new(FILE, "нет поручений"));
    }
    Ok(result)
}

pub fn check_errands() -> ContentResult<()> {
    CATALOG.as_ref().map_err(Clone::clone)?;
    for s in milling::QUEST.steps.iter().chain(&bread::QUEST.steps) {
        if !residents::always_in_location(&s.resident_id, milling::LOCATION) {
            return Err(ContentError::at(
                residents::FILE,
                &s.resident_id,
                "нужен житель Митглайда",
            ));
        }
    }
    Ok(())
}

pub fn admitted(state: &Value, actor: &str) -> bool {
    state[ACCESS]
        .as_array()
        .is_some_and(|ids| ids.iter().any(|id| id == actor))
}

pub fn private_event(event: &Value) -> bool {
    event["event_type"] == ENTRY_EVENT
        || (event["event_type"] == EVENT && event["payload"]["personal"] == true)
}

fn progress<'a>(state: &'a Value, q: &Errand, actor: &str) -> &'a Value {
    let record = &state[KEY][&q.id];
    if q.citadel {
        &record[actor]
    } else {
        record
    }
}

fn step<'a>(q: &'a Errand, index: usize, record: &Value) -> Option<&'a Meeting> {
    if q.id == milling::ID {
        milling::step(index, record)
    } else {
        q.steps.get(index)
    }
}

pub fn project(room: &mut Value, state: &Value, own: &[Value], viewer: &Value) {
    if let Some(fields) = room.as_object_mut() {
        fields.shift_remove(KEY);
        fields.shift_remove(ACCESS);
    }
    if room.get("awaiting_departure").is_some()
        || !sk_scenario::protected_npcs::astohan_adventure(state)
    {
        return;
    }
    let Ok(catalog) = CATALOG.as_ref() else {
        return;
    };
    let here = state["scene"]["location_id"] == "astohan-stormberg";
    let access: Vec<_> = own
        .iter()
        .filter_map(Value::as_str)
        .filter(|id| admitted(state, id))
        .collect();
    if here || !access.is_empty() {
        room[ACCESS] = json!(access);
    }
    let actor = viewer
        .as_str()
        .filter(|id| own.iter().any(|v| v == id))
        .or_else(|| own.first().and_then(Value::as_str))
        .unwrap_or_default();
    for q in catalog.iter().chain([&*milling::QUEST, &*bread::QUEST]) {
        let here = if matches!(q.id.as_str(), milling::ID | bread::ID) {
            state["scene"]["location_id"] == milling::LOCATION
        } else {
            here
        };
        if q.citadel && !access.contains(&actor) {
            continue;
        }
        let record = progress(state, q, actor);
        let index = record["stage"].as_u64().unwrap_or_default() as usize;
        if !here && index == 0 {
            continue;
        }
        let mut row = json!({"title":q.title,"stage":index,"done":true,"resident_id":"","hint":"","line":"","choices":[]});
        for key in ["actor_id", "choice_id", "last_reply", "route", "receipt"] {
            if let Some(value) = record.get(key) {
                row[key] = value.clone();
            }
        }
        if q.id == milling::ID && record["route"] == "willow" {
            for field in ["waybill", "measures", "outcome", "reward_cp"] {
                if let Some(value) = record.get(field) { row[field] = value.clone(); }
            }
        }
        if let Some(s) = step(q, index, record) {
            row["done"] = json!(false);
            row["hint"] = json!(s.hint);
            if here || (q.id == milling::ID && (s.resident_id == cargo::WHARF || willow::remote(&s.resident_id))) {
                row["resident_id"] = json!(s.resident_id);
                row["line"] = json!(s.line);
                row["choices"] = json!(s
                    .choices
                    .iter()
                    .map(|c| json!({"id":c.id,"label":c.label}))
                    .collect::<Vec<_>>());
            }
        }
        if q.id == bread::ID {
            row["goods"] = bread::goods(index);
        }
        room[KEY][&q.id] = row;
    }
}

fn current(state: &Value, command: &Value) -> Option<(usize, &'static Choice, bool)> {
    let q = CATALOG
        .as_ref()
        .ok()?
        .iter()
        .chain([&*milling::QUEST, &*bread::QUEST])
        .find(|q| command["errand_id"] == q.id)?;
    let actor = command["actor_id"].as_str()?;
    if q.citadel && !admitted(state, actor) {
        return None;
    }
    let index = progress(state, q, actor)["stage"]
        .as_u64()
        .unwrap_or_default() as usize;
    let s = step(q, index, progress(state, q, actor))?;
    if command["resident_id"] != s.resident_id {
        return None;
    }
    Some((
        index,
        s.choices.iter().find(|c| command["choice_id"] == c.id)?,
        q.citadel,
    ))
}

pub(crate) fn validate(v: &mut Validation<'_>) -> Step {
    let entry = v.command["command_type"] == ENTRY;
    if !entry && v.command["command_type"] != COMMAND {
        return Ok(());
    }
    let actor = v.command["actor_id"].as_str().unwrap_or_default();
    let resident = v.command["resident_id"].as_str().unwrap_or_default();
    if !sk_scenario::protected_npcs::astohan_adventure(v.state)
        || (residents::nearby(v.state, actor, resident).is_err()
            && (entry || (!bread::at_millstone(v.state, actor, &v.command)
                && !cargo::at_exchange(v.state, actor, &v.command)
                && !willow::nearby(v.state, actor, &v.command))))
    {
        return Err(rule(
            "Подойдите к собеседнику, чтобы поговорить.",
            "ERRAND_OUT_OF_REACH",
        ));
    }
    if entry {
        if !GUARDS.contains(&resident) || admitted(v.state, actor) {
            return Err(rule(
                "Разрешение можно получить у караула у ворот.",
                "CITADEL_ENTRY_UNAVAILABLE",
            ));
        }
        match v.command["reason"].as_str() {
            Some("duty" | "leave") => (),
            Some("map") => {
                if !v.state["dialogues"]["astohan-ares"]["chosen"]["depart"]
                    .as_array()
                    .is_some_and(|ids| ids.iter().any(|id| id == actor))
                {
                    return Err(rule(
                        "У вас нет карты Ареса. Предложите помощь караулу.",
                        "CITADEL_MAP_REQUIRED",
                    ));
                }
            }
            _ => return Err(rule("Выберите ответ караулу.", "INVALID_CITADEL_REASON")),
        }
        v.command["house_rule_id"] = json!(ENTRY_RULE);
        return Ok(());
    }
    if current(v.state, &v.command).is_none() {
        return Err(rule(
            "Этот ответ сейчас недоступен. Сверьтесь с журналом поручений.",
            "ERRAND_STEP_UNAVAILABLE",
        ));
    }
    if v.command["errand_id"] == bread::ID {
        bread::validate(v.state, actor, &v.command["choice_id"])?;
        v.command["house_rule_id"] = json!(bread::RULE);
    } else if v.command["errand_id"] == milling::ID {
        if v.command["choice_id"] == "willow" || willow::booked(v.state, 2) {
            if v.command["choice_id"] == "willow-redeem" && willow::balance(v.state, actor).is_none() {
                return Err(rule("В кошеле нет места для награды.", "ERRAND_PURSE_FULL"));
            }
            v.command["house_rule_id"] = json!(willow::RULE);
            return Ok(());
        }
        if cargo::choice(&v.command["choice_id"]) {
            if v.command["choice_id"] == "redeem-cargo" && cargo::balance(v.state, actor).is_none() {
                return Err(rule("В кошеле нет места для награды.", "ERRAND_PURSE_FULL"));
            }
            v.command["house_rule_id"] = json!(cargo::RULE);
            return Ok(());
        }
        if v.command["choice_id"] == "redeem" && milling::balance(v.state, actor).is_none() {
            return Err(rule("В кошеле нет места для награды.", "ERRAND_PURSE_FULL"));
        }
        v.command["house_rule_id"] = json!(milling::RULE);
    } else {
        v.command["house_rule_id"] = json!(RULE);
    }
    Ok(())
}

pub(super) fn entry(r: &mut Resolve<'_>) -> Flow {
    let source = command_with(&r.command, "visibility", json!("gm_only"));
    let payload = json!({"schema_version":1,"policy_id":ENTRY_RULE,"resident_id":source["resident_id"],"reason":source["reason"]});
    let mut event = event_from(&source, ENTRY_EVENT, Some(payload), Some(&json!([])));
    event["event_schema_version"] = json!(1);
    r.events.push(event);
    Ok(())
}

pub(super) fn advance(r: &mut Resolve<'_>) -> Flow {
    let (index, choice, personal) = current(&r.state, &r.command).ok_or_else(|| {
        rule::<crate::pause::Interrupt>("Поручение изменилось.", "ERRAND_STEP_UNAVAILABLE")
    })?;
    let source = command_with(
        &r.command,
        "visibility",
        json!(if personal { "gm_only" } else { "party" }),
    );
    let mut payload = json!({"schema_version":1,"policy_id":RULE,"errand_id":source["errand_id"],"resident_id":source["resident_id"],
        "stage":index+1,"choice_id":choice.id,"last_reply":choice.reply});
    if source["errand_id"] == bread::ID {
        bread::describe(&mut payload);
    } else if source["errand_id"] == milling::ID && (source["choice_id"] == "willow" || willow::booked(&r.state, 2)) {
        willow::describe(&r.state, &mut payload);
    } else if source["errand_id"] == milling::ID && cargo::choice(&source["choice_id"]) {
        cargo::describe(&mut payload);
    } else if source["errand_id"] == milling::ID {
        payload["policy_id"] = json!(milling::RULE);
        milling::reward(&mut payload);
    }
    let nobody = json!([]);
    let targets = if personal {
        payload["personal"] = json!(true);
        Some(&nobody)
    } else {
        r.state.get("partyMemberIds")
    };
    let mut event = event_from(&source, EVENT, Some(payload), targets);
    event["event_schema_version"] = json!(1);
    r.events.push(event);
    Ok(())
}

pub(crate) fn apply(state: &mut Value, event: &Event) {
    let p = &event.payload;
    if event.event_type == ENTRY_EVENT {
        if let Some(actor) = event.actor_id.as_deref() {
            if p["schema_version"] == 1
                && p["policy_id"] == ENTRY_RULE
                && matches!(p["reason"].as_str(), Some("map" | "duty"))
                && !admitted(state, actor)
            {
                sk_core::js::array_mut(state, ACCESS).push(json!(actor));
            }
        }
        return;
    }
    let (Some(id), Some(actor), Some(next)) = (
        p["errand_id"].as_str(),
        event.actor_id.as_deref(),
        p["stage"].as_u64(),
    ) else {
        return;
    };
    if id == bread::ID {
        if p["schema_version"] == 1 && p["policy_id"] == bread::RULE {
            bread::apply(state, actor, p, next);
        }
        return;
    }
    if id == milling::ID {
        if p["schema_version"] == 1 && p["policy_id"] == milling::RULE {
            milling::apply(state, actor, p, next);
        } else if p["schema_version"] == 1 && p["policy_id"] == cargo::RULE {
            cargo::apply(state, actor, p, next);
        } else if p["schema_version"] == 1 && p["policy_id"] == willow::RULE {
            willow::apply(state, actor, p, next);
        }
        return;
    }
    if p["schema_version"] != 1 || p["policy_id"] != RULE {
        return;
    }
    let record = if p["personal"] == true {
        &mut state[KEY][id][actor]
    } else {
        &mut state[KEY][id]
    };
    if record["stage"].as_u64().unwrap_or_default().checked_add(1) == Some(next) {
        *record = json!({"stage":next,"actor_id":actor,"choice_id":p["choice_id"],"last_reply":p["last_reply"]});
    }
}

#[test]
fn rejects_missing_resident_and_reused_choice() {
    check_errands().unwrap();
    let mut data: Value = serde_json::from_str(SOURCE).unwrap();
    let mut bad = data.clone();
    bad["errands"][0]["steps"][1]["resident_id"] = json!("ghost");
    assert!(parse(&bad.to_string()).is_err());
    data["errands"][0]["steps"][1]["choices"][0]["id"] = json!("accept");
    assert!(parse(&data.to_string()).is_err());
}
