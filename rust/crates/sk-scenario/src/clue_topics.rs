//! Темы тайн хранителей и наблюдения косвенным навыком (решения владельца
//! Р21 и Р22, доделки 3.4 и 3.2 плана Асстохана).
//!
//! Модуля JS у этого файла нет: правила появились уже на Rust. Оба решения
//! держатся на данных сценария, а не на словах в коде:
//!
//! - **тема тайны хранителя** (`topic_words`, `lead`). Удачная социальная
//!   проверка открывает тайну, только если реплика касается её темы: основа
//!   слова из `topic_words` — начало слова реплики. Иначе собеседник даёт то,
//!   о чём просили, и зацепку «знает больше …» словами `lead` («о сожжённой
//!   заставе»). Тайна с хранителем без темы каталог не проходит;
//! - **наблюдение** (`observations`: навык → `{ text, lead }`). Полную улику
//!   места дают её навыки (`skills`) и родственный им обыск; удача другого
//!   навыка из [`OBSERVATION_SKILLS`] даёт наблюдение без вывода и зацепку,
//!   куда смотреть дальше, а находкой улику не делает.
//!
//! Проверка формы ([`validate_clue_topics`]) идёт после прежних проверок
//! карточек мест: прежние отказы каталога и их тексты не меняются.

use serde_json::Value;
use sk_core::{re, text};

use crate::campaign_scenario::campaign_scenario;
use crate::util::{array, head, squash};

/// Навыки, которыми можно получить наблюдение у улики места: они читают
/// место не напрямую. Обыск, осмотр и след (`investigation`, `perception`,
/// `survival`) — прямой способ, Проницательность читает человека.
pub const OBSERVATION_SKILLS: [&str; 5] = ["medicine", "history", "arcana", "religion", "nature"];
/// Сколько основ слов может быть в теме одной тайны.
pub const MAX_TOPIC_WORDS: usize = 24;

fn invalid<T>(message: impl AsRef<str>) -> Result<T, String> {
    Err(format!("Сценарий кампании: {}", message.as_ref()))
}

fn clean(value: Option<&Value>, maximum: usize) -> String {
    match value {
        Some(Value::String(text)) => head(&squash(text), maximum),
        _ => String::new(),
    }
}

/// Строчные буквы без «ё»: так сравниваются основа темы и слово реплики.
fn fold(value: &str) -> String {
    text::lower(&text::squash_spaces(&text::nfkc(value))).replace('ё', "е")
}

/// Основа слова темы: строчные буквы, от трёх до двадцати четырёх, без «ё».
fn topic_word_ok(word: &str) -> bool {
    text::test(re!(r"^[а-яa-z][а-яa-z-]{2,23}$", "u"), word)
}

/// Зацепка — предложная группа «о …» / «об …» / «обо …»: её вставляют в
/// «знает больше, чем говорит, — …».
fn lead_ok(lead: &str) -> bool {
    let length = lead.chars().count();
    (6..=120).contains(&length) && text::test(re!(r"^(?:о|об|обо)\s\S", "u"), lead)
}

/// Тема тайны хранителя: основы слов и зацепка словами.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClueTopic {
    /// Основы слов (`topic_words`), строчные, без «ё».
    pub words: Vec<String>,
    /// Зацепка «о …» (`lead`).
    pub lead: String,
}

/// Наблюдение косвенным навыком у улики места.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClueObservation {
    /// Что видит герой — без вывода.
    pub text: String,
    /// Куда смотреть дальше: «Стоит осмотреть …», «стоит расспросить …».
    pub lead: String,
}

fn secret_card<'a>(scenario: &'a Value, clue_id: &str) -> Option<&'a Value> {
    array(scenario.get("locations")).iter().flat_map(|location| array(location.get("secrets"))).find(|secret| secret.get("id").and_then(Value::as_str) == Some(clue_id))
}

/// Тема тайны `clue_id` сценария `scenario`; `None` — у тайны нет темы.
pub fn clue_topic_of(scenario: &Value, clue_id: &str) -> Option<ClueTopic> {
    let secret = secret_card(scenario, clue_id)?;
    let words: Vec<String> = array(secret.get("topic_words")).iter().filter_map(Value::as_str).map(fold).filter(|word| !word.is_empty()).collect();
    let lead = clean(secret.get("lead"), 120);
    (!words.is_empty()).then_some(ClueTopic { words, lead })
}

/// Тема тайны `clue_id` сценария этой кампании.
pub fn scenario_clue_topic(state: &Value, clue_id: &str) -> Option<ClueTopic> {
    clue_topic_of(campaign_scenario(state)?, clue_id)
}

/// Касается ли реплика темы: какая-то основа темы — начало слова реплики.
pub fn touches_topic(message: &str, words: &[String]) -> bool {
    let folded = fold(message);
    let spoken = text::find_all(re!(r"[\p{L}][\p{L}-]*", "gu"), &folded);
    spoken.iter().any(|word| words.iter().any(|stem| word.starts_with(stem.as_str())))
}

/// Наблюдение навыком `skill` у тайны `clue_id` сценария этой кампании.
pub fn scenario_clue_observation(state: &Value, clue_id: &str, skill: &str) -> Option<ClueObservation> {
    let scenario = campaign_scenario(state)?;
    let entry = secret_card(scenario, clue_id)?.get("observations")?.get(skill.replace('_', "-"))?;
    let text = clean(entry.get("text"), 400);
    let lead = clean(entry.get("lead"), 200);
    (!text.is_empty()).then_some(ClueObservation { text, lead })
}

/// Проверка тем, зацепок и наблюдений тайн сценария. Тайна с хранителями
/// (`holders`) без темы и зацепки — отказ: без темы удачная проверка не
/// открыла бы её никогда. Наблюдение — только косвенным навыком: не из
/// `skills` тайны и не обыском.
pub fn validate_clue_topics(scenario: &Value, scenario_id: &str) -> Result<(), String> {
    for location in array(scenario.get("locations")) {
        for secret in array(location.get("secrets")) {
            let secret_id = secret.get("id").and_then(Value::as_str).unwrap_or_default();
            let at = format!("{scenario_id}/{secret_id}");
            let held = !array(secret.get("holders")).is_empty();
            let words = secret.get("topic_words");
            if held || words.is_some() {
                let ok = matches!(words, Some(Value::Array(list))
                    if !list.is_empty() && list.len() <= MAX_TOPIC_WORDS && list.iter().all(|word| word.as_str().is_some_and(topic_word_ok)));
                if !ok {
                    return invalid(format!("{at}: topic_words — тема тайны хранителя: от 1 до {MAX_TOPIC_WORDS} основ слов строчными буквами без «ё»"));
                }
            }
            let lead = secret.get("lead");
            if held || lead.is_some() {
                let ok = matches!(lead, Some(Value::String(lead)) if lead_ok(lead));
                if !ok {
                    return invalid(format!("{at}: lead — зацепка «о …» до 120 символов"));
                }
            }
            let Some(observations) = secret.get("observations") else { continue };
            let Value::Object(observations) = observations else {
                return invalid(format!("{at}: observations — навык → {{ text, lead }}"));
            };
            let skills: Vec<&str> = array(secret.get("skills")).iter().filter_map(Value::as_str).collect();
            for (skill, entry) in observations {
                if !OBSERVATION_SKILLS.contains(&skill.as_str()) || skills.contains(&skill.as_str()) {
                    return invalid(format!("{at}: observations.{skill} — косвенный навык улики, не из её skills"));
                }
                let text_len = clean(entry.get("text"), 401).chars().count();
                let lead_len = clean(entry.get("lead"), 201).chars().count();
                if !(20..=400).contains(&text_len) || !(10..=200).contains(&lead_len) {
                    return invalid(format!("{at}: observations.{skill} — текст наблюдения и зацепка"));
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn topic_stems_start_words_of_the_reply() {
        let words = vec!["печат".to_string(), "чешу".to_string(), "налет".to_string()];
        assert!(touches_topic("Убеждаю Орена рассказать о ПЕЧАТЯХ на пепле", &words));
        assert!(touches_topic("Что за чешуйка лежала в пепле?", &words));
        assert!(touches_topic("Расскажи о налётах", &words), "«ё» как «е»");
        assert!(!touches_topic("Убеждаю Орена пустить нас в архив", &words));
        assert!(!touches_topic("распечатываю письмо", &words), "основа — начало слова, а не его середина");
    }

    #[test]
    fn held_secret_needs_topic_and_lead() {
        let scenario = json!({ "locations": [{ "location_id": "here", "secrets": [
            { "id": "a", "holders": ["npc"], "skills": ["insight"], "topic_words": ["тайн"], "lead": "о тайне" },
            { "id": "b", "skills": ["investigation"] },
        ] }] });
        assert_eq!(validate_clue_topics(&scenario, "s"), Ok(()));
        let mut no_words = scenario.clone();
        no_words["locations"][0]["secrets"][0].as_object_mut().unwrap().remove("topic_words");
        assert!(validate_clue_topics(&no_words, "s").unwrap_err().contains("s/a: topic_words"));
        let mut bad_lead = scenario.clone();
        bad_lead["locations"][0]["secrets"][0]["lead"] = json!("тайна");
        assert!(validate_clue_topics(&bad_lead, "s").unwrap_err().contains("s/a: lead"));
        let mut capital = scenario.clone();
        capital["locations"][0]["secrets"][0]["topic_words"] = json!(["Тайн"]);
        assert!(validate_clue_topics(&capital, "s").is_err());
        let mut direct = scenario.clone();
        direct["locations"][0]["secrets"][1]["observations"] = json!({ "investigation": { "text": "Что-то видно на полу у двери.", "lead": "Стоит осмотреть дверь." } });
        assert!(validate_clue_topics(&direct, "s").unwrap_err().contains("s/b: observations.investigation"));
        let mut indirect = scenario;
        indirect["locations"][0]["secrets"][1]["observations"] = json!({ "medicine": { "text": "Кровь на полу свежая, ей не больше часа.", "lead": "Стоит осмотреть дверь." } });
        assert_eq!(validate_clue_topics(&indirect, "s"), Ok(()));
    }
}
