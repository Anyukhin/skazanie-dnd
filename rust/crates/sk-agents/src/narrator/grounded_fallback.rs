//! Короткий ответ, когда модель не справилась, а видимого брифа хватает.
//! Шаблон проходит ту же проверку, что и текст модели.

use serde_json::Value;
use sk_core::{js, re, text};

use super::{arr, event_type, events_of, is_str, narration_sentence, narrator_memory_focus, player_intent, promise_outcome_summary, prop, scene_of, shared_roots, st};

pub(super) fn answer(brief: &Value, plan: &Value) -> Option<String> {
    let events = events_of(brief);
    if events.iter().all(|event| matches!(event_type(event), Some("TimeAdvanced" | "WorldTimeAdvanced" | "NpcPromiseResolved"))) {
        let resolutions: Option<Vec<_>> = events.iter().filter(|event| event_type(event) == Some("NpcPromiseResolved"))
            .map(|event| promise_outcome_summary(event, brief)).collect();
        if let Some([summary]) = resolutions.as_deref() {
            return Some(narration_sentence(summary));
        }
    }
    let intent = player_intent(brief)?;
    let canon = arr(prop(scene_of(brief), "canon"));
    match plan.get("speech_act")?.as_str()? {
        "acknowledge_intent" => choice(intent, canon),
        "describe_scene" if js::s(intent.get("action")).contains('?') => compare_marker(brief, canon),
        _ => None,
    }
}

fn alternatives(labels: &[String]) -> Option<String> {
    if labels.iter().any(|label| label.is_empty()) || labels.iter().collect::<std::collections::HashSet<_>>().len() != labels.len() {
        return None;
    }
    match labels {
        [one, two] => Some(format!("Нужно выбрать — {one} или {two}.")),
        [one, two, three] => Some(format!("Нужно выбрать — {one}, {two} или {three}.")),
        _ => None,
    }
}

fn choice(intent: &Value, canon: &[Value]) -> Option<String> {
    let candidates = arr(intent.get("target_candidates"));
    if !candidates.is_empty() {
        let labels: Vec<_> = candidates.iter().map(|candidate| {
            let key = if candidate.get("known_by_name") == Some(&Value::Bool(false)) { "role" } else { "name" };
            st(candidate.get(key), 80)
        }).collect();
        return alternatives(&labels);
    }
    // Для видимых предметов бывает только описание места. Берём позиции,
    // если прямо названы и число однотипных целей, и отдельное место каждой.
    let pending = re!(r"(?:не\s*выбран|неясно|уточни|како[йяеу])", "iu");
    if !arr(intent.get("constraints")).iter().any(|value| value.as_str().is_some_and(|s| text::test(pending, s))) {
        return None;
    }
    let request = format!("{} {}", st(intent.get("action"), 500), st(intent.get("goal"), 240));
    for fact in canon.iter().filter_map(Value::as_str) {
        let count = re!(r"(?<![а-яё])(два|две|три)\s+([а-яё-]{3,})(?![а-яё])", "iu");
        let Some(noun) = text::capture(count, fact, 2) else { continue };
        if shared_roots(&noun, &request) == 0 {
            continue;
        }
        let expected = if text::capture(count, fact, 1).is_some_and(|s| text::lower(&s) == "три") { 3 } else { 2 };
        let location = re!(r"(?<![а-яё])((?:у|возле|около|под|перед|за|над|на|в)\s+[а-яё-]{3,})[.!]?\s*$", "iu");
        let labels: Option<Vec<_>> = fact.split(',').map(|part| text::capture(location, part, 1)).collect();
        if let Some(labels) = labels.filter(|labels| labels.len() == expected) {
            return alternatives(&labels);
        }
    }
    None
}

fn compare_marker(brief: &Value, canon: &[Value]) -> Option<String> {
    let memory = narrator_memory_focus(brief)?;
    if memory.get("recalled") != Some(&Value::Bool(true)) || !is_str(memory.get("kind"), "interaction") {
        return None;
    }
    let cue = st(memory.get("cue"), 500);
    let direction = re!(r"([а-яё-]{3,})\s+(вверх|вниз|вправо|влево|наружу|внутрь|слева|справа)[.!]?\s*$", "iu");
    let mark = text::capture(direction, &cue, 1)?;
    let mut matching = canon.iter().filter_map(Value::as_str).flat_map(|line| line.split_terminator(['.', '!', '?'])).filter(|line| {
        shared_roots(line, &cue) >= 2 && text::capture(direction, line, 1).as_ref() == Some(&mark)
            && !text::test(re!(r"(?<![а-яё])(?:не|нет)(?![а-яё])", "iu"), line)
    });
    let line = matching.next()?;
    if matching.next().is_some() {
        return None;
    }
    let observed = text::capture(direction, line, 2)?;
    Some(format!("{} Здесь — {mark} {observed}.", narration_sentence(&cue)))
}
