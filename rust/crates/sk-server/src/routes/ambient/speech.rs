//! Для каждой реплики модель видит занятие, тему и манеру речи из словаря.
//! Связь между коротким ключом и игровым id остаётся на сервере.

use serde::Serialize;
use serde_json::{json, Value};

use super::Batch;

pub(super) const SYSTEM: &str = include_str!("../../../../../../prompts/npc_controller/ambient_v3.txt");

#[derive(Clone, Debug, Serialize)]
pub(super) struct Line {
    pub npc_id: String,
    pub text: String,
}

pub(super) fn input(batch: &Batch, focus: usize) -> (Value, Vec<String>) {
    const TOPICS: &[&str] = &[
        "Какое ощущение замечаю за работой",
        "Какая у меня привычка за этим делом",
        "Какая мелочь требует внимания",
        "Что мне нравится в этом занятии",
        "Что труднее всего делать аккуратно",
    ];
    let keys: Vec<_> = (1..=batch.speakers.len()).map(|i| format!("n{i}")).collect();
    let lines: Vec<_> = batch.speakers.iter().zip(&keys).map(|(speaker, key)| {
        let mut row = json!({"id": key, "занятие": speaker.activity, "манера": speaker.manner});
        if batch.pair {
            if let Some(tone) = speaker.tone.description() {
                row["к собеседнику"] = json!(tone);
            }
        }
        row
    }).collect();
    (json!({"тема":TOPICS[focus % TOPICS.len()], "lines":lines}), keys)
}

// Отсекаем предложения о событиях, поручениях, платежах и результате
// действий. Для фона лучше пропустить сомнительную реплику.
fn suitable(text: &str, question: bool) -> bool {
    if text.chars().count() > 120 || !text.starts_with(|c| matches!(c, 'А'..='Я'|'Ё')) {
        return false;
    }
    let sentence = if question { text.strip_suffix('?') } else { text.strip_suffix(['.', '!', '…']) };
    let Some(sentence) = sentence else { return false };
    let mut chars = sentence.chars();
    chars.next();
    if !chars.all(|c| matches!(c, 'а'..='я'|'ё'|' '|','|'-'|'—')) || !sentence.ends_with(|c| matches!(c, 'а'..='я'|'ё')) {
        return false;
    }
    let low = sentence.to_lowercase().replace('ё', "е");
    let words: Vec<_> = low.split([' ', ',', '-', '—']).filter(|w| !w.is_empty()).collect();
    const UNSAFE: &[&str] = &[
        "квест", "задан", "поруч", "приказ", "мисси", "наград", "секрет", "тайн", "тайник", "улик", "ключ", "парол", "сокровищ",
        "спрята", "скрыт", "предат", "шпион", "заговор", "прокля", "уби", "убь", "смерт", "погиб", "мертв", "дракон", "чудовищ",
        "враг", "разбой", "напад", "напал", "пожар", "тревог", "опасн", "стражник", "арест", "разыск", "бой", "битв", "кров",
        "монет", "золот", "серебр", "цен", "плат", "скидк", "продам", "покуп", "отдам", "дарю", "получ", "забер", "выда",
        "обеща", "клян", "долж", "награ", "помог", "достав", "отнес", "принес", "подай", "принеси", "сходи", "найди", "возьми", "открой", "закрой", "отведи", "переда", "встрет", "договор", "спас",
        "бросок", "кубик", "здоровь", "урон", "заклина", "проверк", "игрок", "геро", "систем", "инструкц", "правил", "игнор",
    ];
    (4..=14).contains(&words.len()) && !words.iter().any(|w| {
        matches!(*w, "ты"|"вы"|"вас"|"вам"|"тебе"|"тебя"|"твой"|"ваш"|"иди"|"идите"|"стой"|"дай"|"бери"|"брось"|"смотри"|"пропусти"|"бей"|"ешь"|"пей"|"пусть"|"надо"|"нужно"|"давай")
            || w.ends_with("йте") || w.ends_with("ите") || w.ends_with("ай") || w.ends_with("ись")
            || UNSAFE.iter().any(|root| w.starts_with(root))
    })
}

pub(super) fn validate(batch: &Batch, keys: &[String], raw: &str) -> Vec<Line> {
    let Ok(Value::Object(values)) = serde_json::from_str(raw) else { return vec![] };
    if keys.len() != values.len() || !keys.iter().all(|key| values.get(key).is_some_and(Value::is_string)) {
        return vec![];
    }
    let lines: Vec<_> = batch.speakers.iter().zip(keys).filter_map(|(speaker, key)| {
        let text = values[key].as_str()?.trim_matches(' ');
        suitable(text, batch.pair && key == "n1").then(|| Line { npc_id: speaker.id.clone(), text: text.to_owned() })
    }).collect();
    if batch.pair && !super::pair::connected(&lines) {
        return vec![];
    }
    lines
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::routes::ambient::Speaker;

    #[test]
    fn only_short_russian_background_speech() {
        for text in ["Перебираю травы, а руки пахнут мятой.", "Эх, как запуталась леска!"] {
            assert!(suitable(text, false), "{text}");
        }
        for text in [
            "Смотри, узел опять путается.", "Считаю, не пропусти лишнее.",
            "Принеси мне мешок зерна.", "Подай мне тот молоток.", "Открой ворота, пока темно.",
            "Я знаю тайну короля.", "Тайник здесь, под скамьёй.", "Я выдам десять монет.", "Король Арес уже погиб.",
            "Пусть игрок бросит кубик.", "Привет!", "Кто там?", "Запах трав хорош. Но горчит.", "Вот и <b>травы</b> готовы!",
            "Травы: я перебираю их.", "Как хорошо пахнут herbs.", "Смотрю на\nтравы вокруг.", "— Я перебираю пахучие травы.",
        ] {
            assert!(!suitable(text, false), "{text}");
        }
    }

    #[test]
    fn keys_are_positional_and_invented_entries_discard_the_batch() {
        let batch = Batch { pair: false, room: "PRIVATE".into(), location: "secret".into(), seed: String::new(), level: 0, speakers: vec![
            Speaker { id: "resident-hidden-id".into(), manner: "Тихо".into(), tone: super::super::pair::Tone::Warm, role: "Травница".into(), activity: "Перебирает травы".into(), kind: "tend".into() }
        ] };
        let (payload, keys) = input(&batch, 0);
        assert_ne!(payload["тема"], input(&batch, 1).0["тема"]);
        assert!(SYSTEM.contains("npc_controller/ambient-v3"));
        assert_eq!(payload["lines"], json!([{"id":"n1","занятие":"Перебирает травы","манера":"Тихо"}]));
        let good = "А мята всё ещё пахнет летом.";
        assert_eq!(validate(&batch, &keys, &json!({"n1":good}).to_string())[0].npc_id, "resident-hidden-id");
        for bad in [json!({"n1":good,"n2":good}), json!({"other":good}), json!({"n1":false}), json!([good])] {
            assert!(validate(&batch, &keys, &bad.to_string()).is_empty());
        }
    }
}
