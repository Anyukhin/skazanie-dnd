//! Источники общей памяти и проверка последствий до публикации текста и потока.
use super::{add_violation, arr, environment, event_type, events_of, folded, payload_field, prop, split_re};
use serde_json::{json, Map, Value};
use sk_core::{re, text};

fn knowledge(brief: &Value) -> Value {
    let memory = prop(environment(brief), "world_memory");
    crate::grounded_knowledge::project(
        arr(prop(memory, "facts")),
        arr(prop(memory, "epistemic_claims").or_else(|| prop(memory, "claims"))),
    )
}

// Не даём слуху из старой записи подтвердить историю вещи или повлиять на выбор воспоминания.
pub(super) fn facts(brief: &Value) -> Vec<&Value> {
    let rows = arr(prop(prop(environment(brief), "world_memory"), "facts"));
    let edges = knowledge(brief);
    arr(Some(&edges)).iter().filter(|edge| edge["relation"] == "fact" && edge["source"] == "facts")
        .filter_map(|edge| rows.get(edge["position"].as_u64()? as usize)).collect()
}

pub(super) fn new_facts(brief: &Value) -> impl Iterator<Item = &Value> {
    events_of(brief).iter()
        .filter(|event| event_type(event) == Some("WorldFactRecorded"))
        .filter_map(|event| payload_field(event, "fact"))
        .filter(|fact| crate::grounded_knowledge::project(std::slice::from_ref(*fact), &[])[0]["relation"] == "fact")
}

pub(super) fn project_memory(brief: &Value, environment: &mut Map<String, Value>) {
    if environment.shift_remove("world_memory").is_none() {
        return;
    }
    let edges = knowledge(brief);
    // В прежнем поле оставляем только доступные факты, без произвольных полей исходной записи.
    let facts: Vec<_> = arr(Some(&edges)).iter().filter(|edge| edge["relation"] == "fact").map(|edge| {
        let mut fact = json!({"summary": edge["summary"]});
        if let Some(subject) = edge.get("subject") {
            fact["subject"] = subject.clone();
        }
        fact
    }).collect();
    environment.insert("world_memory".into(), json!({"facts": facts}));
    if !arr(Some(&edges)).is_empty() {
        environment.insert("knowledge_edges".into(), edges);
    }
}

fn words(value: &str) -> Vec<String> {
    text::find_all(re!(r"[\p{L}\p{N}]+", "gu"), &folded(value))
}

// Проверяем только воспроизведённые утверждения. Совпадения темы или пары имён
// недостаточно, чтобы запретить ведущему независимо описывать видимую сцену.
fn rumor_as_fact(current: &str, brief: &Value) -> bool {
    let edges = knowledge(brief);
    let edges = arr(Some(&edges));
    if edges.iter().all(|edge| edge["relation"] == "fact") { return false; }
    let uncertain = re!(r"(?<!\p{L})(?:говорят|поговаривают|молва|слух\p{L}*|якобы|будто|возможно|видимо|предположительно|считает|считают|думает|думают|полагает|полагают|мнению|словам|уверен[аы]?|неизвестно|неясно|кажется|похоже|ли)(?!\p{L})", "iu");
    for edge in edges.iter().filter(|edge| edge["relation"] != "fact") {
        let summary = edge["summary"].as_str().unwrap_or_default();
        let claim = words(summary);
        if claim.len() < 2 {
            continue;
        }
        let confirmed = edges.iter().filter(|entry| entry["relation"] == "fact").filter_map(|entry| entry["summary"].as_str())
            .chain(new_facts(brief).filter_map(|fact| fact["summary"].as_str()))
            .any(|fact| words(fact) == claim);
        if confirmed {
            continue;
        }
        for sentence in current.split_inclusive(['.', '!', '?', ';', '\n']) {
            if sentence.ends_with('?') {
                continue;
            }
            for part in split_re(re!(r",\s*(?:но|зато|однако|а)\s+", "iu"), sentence) {
                if !text::test(uncertain, part) && words(part).windows(claim.len()).any(|window| window == claim) {
                    return true;
                }
            }
        }
    }
    false
}

#[derive(Clone, Copy)]
enum Change {
    Open,
    Close,
    Break,
    Barricade,
}

impl Change {
    fn supported(self, brief: &Value, multiple: bool) -> bool {
        let mut first_id = None;
        events_of(brief).iter().any(|event| {
            let state = match event_type(event) {
                Some("DoorStateChanged") => payload_field(event, "state").and_then(Value::as_str),
                Some("DoorBarricadeCleared") => payload_field(event, "restored_state").and_then(Value::as_str),
                Some("DoorLockpicked") if event["payload"]["success"] == true => Some("open"),
                Some("DoorForced") if event["payload"]["success"] == true => Some("broken"),
                Some("DoorBarricaded") => Some("barricaded"),
                _ => None,
            };
            let matches = match self {
                Self::Open => matches!(state, Some("open" | "broken")),
                Self::Close => matches!(state, Some("closed" | "locked")),
                Self::Break => state == Some("broken"),
                Self::Barricade => state == Some("barricaded"),
            };
            if !matches || !multiple {
                return matches;
            }
            let Some(id) = event["payload"]["door_id"].as_str().filter(|id| !id.is_empty()) else { return false };
            if let Some(first) = first_id {
                return first != id;
            }
            first_id = Some(id);
            false
        })
    }
}

// Только изменение положения. Описание уже закрытой двери, звук у неё,
// предположение и неудачная попытка сами по себе не заявляют перехода.
fn unsupported_change(current: &str, brief: &Value) -> bool {
    let barrier = re!(r"(?<!\p{L})(?:дверь|двери|ворота|створк[аиу]|калитк[аиу]|люк[аи]?|реш[её]тк[аиу]|проход[аы]?)(?!\p{L})", "iu");
    if !text::test(barrier, current) {
        return false;
    }
    let actions = [
        (Change::Open, re!(r"(?<!\p{L})(?:откры(?:л[аио]?|вает|вают)|распах(?:нул[аио]?|ивает|ивают))(?:ся|сь)?(?!\p{L})", "iu")),
        (Change::Close, re!(r"(?<!\p{L})(?:закры(?:л[аио]?|вает|вают)|захлоп(?:нул[аио]?|ывает|ывают))(?:ся|сь)?(?!\p{L})", "iu")),
        (Change::Break, re!(r"(?<!\p{L})(?:выломал[аио]?|выломан[аыо]?|вышиб(?:ла|ли|ло)?|разнес(?:ла|ли|ло)?|разлетел(?:ась|ись|ся))(?!\p{L})", "iu")),
        (Change::Barricade, re!(r"(?<!\p{L})(?:забаррикадировал[аио]?|забаррикадирован[аыо]?|завалил[аио]?)(?!\p{L})", "iu")),
    ];
    let conditional = re!(r"(?<!\p{L})(?:если|бы|может|могут|кажется|будто|ли|возможно|показалось|помнишь|вчера|прежде)(?!\p{L})", "iu");
    let negation = re!(r"(?<!\p{L})не\s+(?:\p{L}+\s+)?$", "iu");
    for sentence in current.split_inclusive(['.', '!', '?', ';', '\n']) {
        if sentence.ends_with('?') {
            continue;
        }
        for part in split_re(re!(r"[,—:]", "u"), sentence) {
            if !text::test(barrier, part) || text::test(conditional, part) {
                continue;
            }
            for (change, action) in actions {
                for verb in action.find_iter(part).filter_map(Result::ok) {
                    let before = &part[..verb.start()];

                    let nearby = barrier.find_iter(part).filter_map(Result::ok).any(|object| {
                        let (prefix, between) = if object.end() <= verb.start() {
                            (&part[..object.start()], &part[object.end()..verb.start()])
                        } else if verb.end() <= object.start() {
                            (&part[verb.end()..object.start()], &part[verb.end()..object.start()])
                        } else {
                            return false;
                        };
                        !text::test(re!(r"(?<!\p{L})(?:у|возле|перед|за|под|над|около|от|к|через|в|на|сквозь|из-за)\s+(?:\p{L}+\s+)?$", "iu"), prefix)
                            && between.split_whitespace().count() <= 3
                    });
                    let multiple = text::test(re!(r"(?<!\p{L})(?:обе|оба|две|два)\s+(?:двери|створки|калитки|люка|прохода|реш[её]тки)(?!\p{L})", "iu"), part);
                    if nearby && !text::test(negation, before) && !change.supported(brief, multiple) {
                        return true;
                    }
                }
            }
        }
    }
    false
}

pub(super) fn check(current: &str, brief: &Value, violations: &mut Vec<Value>) {
    if rumor_as_fact(current, brief) {
        add_violation(violations, "CLAIM_PRESENTED_AS_FACT", "Сохрани источник и неопределённость слуха или мнения.", "");
    }
    if unsupported_change(current, brief) {
        add_violation(violations, "WORLD_CHANGE_NOT_IN_BRIEF", "Изменение преграды не подтверждено. Передай только фактический исход действия.", "");
    }
}
