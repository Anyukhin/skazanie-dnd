//! Припоминание: что из всей истории кампании относится к тому, что игрок
//! делает сейчас (план `docs/vision-plan.md`, этап А2).
//!
//! Модуля JS у этого файла нет: правило появилось уже на Rust. Рассказчик
//! получал только «недавнее» — две последние сводки сцен, два последних
//! решения, разговоры с теми, кто рядом, — и выбирал одну деталь прошлого по
//! словам сцены. Обещание, данное пять сцен назад, поступок в другом городе
//! или улика из начала кампании до него не доходили вовсе.
//!
//! Здесь — детерминированный поиск по всей видимой отряду памяти, без модели:
//!
//! - **эпизоды** ([`episodes`]): обещания, разговоры, сводки сцен, решения
//!   приключения, поступки отряда (`world_deeds`), находки и смерти из
//!   фактов мира — только то, что отряду видно;
//! - **повод** ([`RecallCue`]): слова игрока, место и те, кто рядом;
//! - **счёт** ([`recall`]): общие основы слов повода и эпизода, участник
//!   эпизода сейчас рядом, эпизод случился в этом месте; вес эпизода — по
//!   значимости (нарушенное обещание, насилие, смерть весят больше болтовни).
//!   Давность счёт не обнуляет: важное помнится, сколько бы сцен ни прошло.
//!
//! Итог — несколько записей для контекста рассказчика (`recalled`); первую он
//! может вплести как `memory_focus`, а без модели её называет запасной
//! рассказчик. Событий припоминание не пишет и состояние не меняет.

use std::collections::HashSet;

use serde_json::{json, Value};
use sk_core::{js, re, text};

use crate::world_memory::memory_search_terms;

/// Сколько записей отдаётся рассказчику.
pub const RECALL_LIMIT: usize = 3;
/// Ниже этого счёта эпизод не вспоминается.
pub const RECALL_THRESHOLD: f64 = 2.0;
/// Сколько общих слов повода и эпизода засчитывается (дальше — шум длинного текста).
const WORD_CAP: usize = 4;

/// Заявка — обращение к памяти кампании: «вспоминаю, зачем Арес позвал нас»,
/// «припоминаю мельницу», «напомни, что мы решили», «напоминаю себе, что
/// поручил король». Такая заявка читает только уже известное отряду и ничего
/// не открывает: ни улики, ни факта, ни заготовки (разбор 4 декабря 2026 —
/// «вспоминаю…» уходило в автоуспех Истории и выдавало тайну темы).
///
/// Книжное знание («вспоминаю, что читал о красных драконах») — не память
/// кампании, а проверка знания, и сюда не входит. «Напоминаю Ларсу о долге» —
/// реплика собеседнику, а не память: «напомина…» считается только с «себе».
pub fn memory_recollection_cue(message: &str) -> bool {
    let cue = re!(
        r"(?<![\p{L}\p{M}])(?:вспомина\p{L}*|вспомн\p{L}*|припомина\p{L}*|припомн\p{L}*|напомни(?:те)?|напомина\p{L}*\s+(?:себе|сам\p{L}*\s+себе))(?![\p{L}\p{M}])",
        "iu"
    );
    let books = re!(
        r"(?<![\p{L}\p{M}])(?:чита\p{L}*|прочита\p{L}*|книг\p{L}*|легенд\p{L}*|предани\p{L}*|сказани\p{L}*|учил\p{L}*|учени\p{L}*|изуча\p{L}*|летопис\p{L}*|трактат\p{L}*)(?![\p{L}\p{M}])",
        "iu"
    );
    // «Осматриваю зал и вспоминаю, был ли я здесь» — осмотр, а не только память.
    let inspects = re!(
        r"(?<![\p{L}\p{M}])(?:осматр\p{L}*|осмотр\p{L}*|обыск\p{L}*|обшарива\p{L}*|ищу|ищем|поищ\p{L}*|исследу\p{L}*|разгляд\p{L}*|рассматр\p{L}*|проверя\p{L}*|ощупыва\p{L}*|простукива\p{L}*|нюха\p{L}*|принюхива\p{L}*|прислушива\p{L}*)(?![\p{L}\p{M}])",
        "iu"
    );
    text::test(cue, message) && !text::test(books, message) && !text::test(inspects, message)
}

/// Повод припомнить: что происходит сейчас.
#[derive(Debug, Clone, Default)]
pub struct RecallCue<'a> {
    /// Слова игрока (заявка, реплика).
    pub text: &'a str,
    /// Id текущего места (`scene.location_id` или id места сценария).
    pub location_id: &'a str,
    /// Название текущего места.
    pub location_name: &'a str,
    /// NPC в сцене.
    pub present_npc_ids: &'a [String],
    /// Записи, рождённые этим же ходом (разговор, обещание): их не «вспоминают».
    pub exclude_ids: &'a [String],
}

/// Эпизод памяти кампании.
#[derive(Debug, Clone)]
pub struct Episode {
    /// `promise`, `interaction`, `summary`, `decision`, `deed`, `discovery`, `death`.
    pub kind: &'static str,
    pub id: String,
    /// Кто или что: имя NPC, заголовок сцены, место поступка.
    pub label: String,
    /// Что помнится — фраза для рассказчика.
    pub text: String,
    /// Весь текст эпизода для сопоставления слов.
    pub haystack: String,
    pub npc_id: String,
    pub location_id: String,
    pub location_name: String,
    /// Значимость: множитель счёта.
    pub weight: f64,
    /// Порядок в истории: больше — позже.
    pub order: usize,
}

fn s(value: Option<&Value>) -> String {
    value.and_then(Value::as_str).map(|text| text.split_whitespace().collect::<Vec<_>>().join(" ")).unwrap_or_default()
}

fn list<'a>(value: Option<&'a Value>) -> &'a [Value] {
    value.and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn clip(text: &str, maximum: usize) -> String {
    if text.chars().count() <= maximum {
        return text.to_string();
    }
    let cut: String = text.chars().take(maximum).collect();
    format!("{}…", cut.trim_end())
}

/// Запись видна отряду: открытая или общая; без пометки — как решит источник.
fn party_visible(record: &Value, default_visible: bool) -> bool {
    match record.get("visibility").and_then(Value::as_str) {
        Some("party" | "public") => true,
        Some(_) => false,
        None => default_visible,
    }
}

fn name_of(entries: &[Value], id: &str) -> String {
    entries.iter().find(|entry| js::s(entry.get("id")) == id).map(|entry| s(entry.get("name"))).unwrap_or_default()
}

/// Все эпизоды, видимые отряду, в порядке источников (внутри источника —
/// как записаны, то есть по времени).
pub fn episodes(state: &Value) -> Vec<Episode> {
    let mut out: Vec<Episode> = Vec::new();
    let social = state.get("social");
    let npcs = list(social.and_then(|social| social.get("npcs")));
    let memory = state.get("worldMemory");
    let entities = list(memory.and_then(|memory| memory.get("entities")));
    let mut push = |episode: Episode| {
        if !episode.text.is_empty() {
            out.push(episode);
        }
    };

    for (order, promise) in list(social.and_then(|social| social.get("promises"))).iter().enumerate() {
        if !party_visible(promise, true) {
            continue;
        }
        let npc_id = js::s(promise.get("npc_id"));
        let npc = name_of(npcs, &npc_id);
        let status = js::s(promise.get("status"));
        let text = s(promise.get("text"));
        let (verdict, weight) = match status.as_str() {
            "broken" => ("оно нарушено", 1.7),
            "fulfilled" => ("оно исполнено", 1.1),
            "cancelled" => ("оно отменено", 0.8),
            _ => ("оно ещё не исполнено", 1.5),
        };
        push(Episode {
            kind: "promise",
            id: js::s(promise.get("id")),
            label: if npc.is_empty() { "Обещание".into() } else { npc.clone() },
            text: format!("{} обещание «{}», {verdict}", if npc.is_empty() { "Дано".to_string() } else { format!("{npc} —") }, clip(&text, 220)),
            haystack: format!("{npc} {text} {}", s(promise.get("due_hint"))),
            npc_id,
            location_id: String::new(),
            location_name: String::new(),
            weight,
            order,
        });
    }

    for (order, talk) in list(social.and_then(|social| social.get("conversations"))).iter().enumerate() {
        if !party_visible(talk, false) {
            continue;
        }
        let npc_id = js::s(talk.get("npc_id"));
        let npc = name_of(npcs, &npc_id);
        let said = s(talk.get("player_message"));
        let reply = s(talk.get("npc_reply"));
        let insult = talk.get("deed").and_then(Value::as_str) == Some("insult");
        let failed = talk.get("check").is_some_and(|check| check.get("success") == Some(&Value::Bool(false)));
        push(Episode {
            kind: "interaction",
            id: js::s(talk.get("id")),
            label: if npc.is_empty() { "Разговор".into() } else { npc.clone() },
            text: {
                let who = if npc.is_empty() { "Собеседник".to_string() } else { npc.clone() };
                if insult { format!("{who} — в прежнем разговоре прозвучало оскорбление: «{}»", clip(&said, 160)) } else { format!("{who}, прежний разговор: «{}»", clip(&reply, 240)) }
            },
            haystack: format!("{npc} {said} {reply}"),
            npc_id,
            location_id: String::new(),
            location_name: String::new(),
            weight: if insult { 1.6 } else if failed { 1.2 } else { 1.0 },
            order,
        });
    }

    for (order, summary) in list(memory.and_then(|memory| memory.get("summaries"))).iter().enumerate() {
        if !party_visible(summary, false) {
            continue;
        }
        let title = s(summary.get("title"));
        let body = s(summary.get("summary"));
        push(Episode {
            kind: "summary",
            id: js::s(summary.get("id")),
            label: if title.is_empty() { "Прошлая сцена".into() } else { title.clone() },
            text: if title.is_empty() { clip(&body, 300) } else { format!("{title} — {}", clip(&body, 300)) },
            haystack: format!("{title} {body}"),
            npc_id: String::new(),
            location_id: String::new(),
            location_name: String::new(),
            weight: 1.0,
            order,
        });
    }

    for (order, step) in list(state.get("adventure").and_then(|adventure| adventure.get("history"))).iter().enumerate() {
        if step.get("visibility").is_some_and(|visibility| !visibility.is_null()) && !party_visible(step, true) {
            continue;
        }
        let title = s(step.get("title"));
        let place = s(step.get("location"));
        let goal = s(step.get("objective"));
        let outcome = s(step.get("outcome"));
        let told = if outcome.is_empty() { goal.clone() } else { outcome.clone() };
        push(Episode {
            kind: "decision",
            id: js::s(step.get("id")),
            label: if title.is_empty() { place.clone() } else { title.clone() },
            text: if told.is_empty() { String::new() } else if title.is_empty() { clip(&told, 260) } else { format!("{title} — {}", clip(&told, 260)) },
            haystack: format!("{title} {place} {goal} {outcome}"),
            npc_id: String::new(),
            location_id: js::s(step.get("location_id")),
            location_name: place,
            weight: 1.1,
            order,
        });
    }

    for (order, deed) in list(state.get("world_deeds").and_then(|deeds| deeds.get("deeds"))).iter().enumerate() {
        let summary = s(deed.get("summary"));
        let subject = s(deed.get("subject"));
        let place = s(deed.get("location_name"));
        let kind = js::s(deed.get("kind"));
        let told = if summary.is_empty() { subject.clone() } else { summary.clone() };
        push(Episode {
            kind: "deed",
            id: js::s(deed.get("id")),
            label: if place.is_empty() { "Поступок отряда".into() } else { place.clone() },
            text: if told.is_empty() { String::new() } else if place.is_empty() { clip(&told, 240) } else { format!("{place} — {}", clip(&told, 240)) },
            haystack: format!("{summary} {subject} {place} {kind}"),
            npc_id: js::s(deed.get("subject_id")),
            location_id: js::s(deed.get("location_id")),
            location_name: place,
            weight: if matches!(kind.as_str(), "violence" | "killing" | "theft" | "assault") { 1.6 } else { 1.4 },
            order,
        });
    }

    for (order, fact) in list(memory.and_then(|memory| memory.get("facts"))).iter().enumerate() {
        if fact.get("status").and_then(Value::as_str) != Some("active") || !party_visible(fact, false) {
            continue;
        }
        let predicate = js::s(fact.get("predicate"));
        let subject_id = js::s(fact.get("subject_id"));
        let subject = { let name = name_of(entities, &subject_id); if name.is_empty() { s(fact.get("subject")) } else { name } };
        let summary = s(fact.get("summary"));
        let (kind, text, weight) = match predicate.as_str() {
            "discovery" => ("discovery", clip(&summary, 280), 1.3),
            "died" => ("death", if subject.is_empty() { clip(&summary, 200) } else { format!("Не стало: {subject}") }, 1.6),
            _ => continue,
        };
        push(Episode {
            kind,
            id: js::s(fact.get("id")),
            label: if kind == "death" { "Погибший".into() } else if subject.is_empty() { "Находка".into() } else { subject.clone() },
            text,
            haystack: format!("{subject} {summary}"),
            npc_id: subject_id,
            location_id: js::s(fact.get("location_id")),
            location_name: String::new(),
            weight,
            order,
        });
    }
    out
}

/// Счёт эпизода для повода и причины, по которым он вспомнился.
fn score(episode: &Episode, cue: &RecallCue<'_>, cue_terms: &HashSet<String>) -> (f64, Vec<&'static str>) {
    let mut reasons = Vec::new();
    let mut points = 0.0;
    if !cue_terms.is_empty() {
        let shared = memory_search_terms(&episode.haystack).intersection(cue_terms).count().min(WORD_CAP);
        if shared > 0 {
            points += shared as f64;
            reasons.push("words");
        }
    }
    if !episode.npc_id.is_empty() && cue.present_npc_ids.iter().any(|id| id == &episode.npc_id) {
        points += 1.5;
        reasons.push("npc");
    }
    let same_place = (!episode.location_id.is_empty() && episode.location_id == cue.location_id)
        || (!episode.location_name.is_empty() && !cue.location_name.is_empty() && episode.location_name.to_lowercase() == cue.location_name.to_lowercase());
    if same_place {
        points += 1.4;
        reasons.push("place");
    }
    (points * episode.weight, reasons)
}

/// Что из истории кампании относится к поводу: до `limit` записей со счётом
/// не ниже [`RECALL_THRESHOLD`], сильнейшие первыми, при равенстве — поздние.
/// Запись: `{ kind, source_id, label, cue, score, why }`.
pub fn recall(state: &Value, cue: &RecallCue<'_>, limit: usize) -> Vec<Value> {
    let cue_terms = memory_search_terms(cue.text);
    let mut scored: Vec<(f64, Vec<&'static str>, Episode)> = episodes(state)
        .into_iter()
        .map(|episode| {
            let (points, reasons) = score(&episode, cue, &cue_terms);
            (points, reasons, episode)
        })
        .filter(|(points, _, episode)| *points >= RECALL_THRESHOLD && (episode.id.is_empty() || !cue.exclude_ids.contains(&episode.id)))
        .collect();
    scored.sort_by(|left, right| right.0.partial_cmp(&left.0).unwrap_or(std::cmp::Ordering::Equal).then_with(|| right.2.order.cmp(&left.2.order)));
    let mut seen: HashSet<String> = HashSet::new();
    scored
        .into_iter()
        .filter(|(_, _, episode)| seen.insert(episode.text.to_lowercase()))
        .take(limit)
        .map(|(points, reasons, episode)| {
            json!({
                "kind": episode.kind,
                "source_id": episode.id,
                "label": episode.label,
                "cue": episode.text,
                "score": (points * 100.0).round() / 100.0,
                "why": reasons,
            })
        })
        .collect()
}
