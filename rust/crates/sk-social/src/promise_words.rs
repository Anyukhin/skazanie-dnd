//! «Обещаю…» в свободной реплике собеседнику (план Асстохана, задача 4.4).
//!
//! Модуля JS у файла нет. Обещание прежде рождалось только из ответа модели в
//! социальном ходу; здесь — слова героя, которые сервер читает сам: что
//! обещано и к какому сроку. Записывается обещание тем же путём, что обещание
//! модели: поле `promise` разговора `RecordNpcSocialTurn` → событие
//! `NpcPromiseRecorded` → `social.promises`. Второго хранилища нет.
//!
//! Срок записывается подсказкой `due_hint`, а минуту срока, как и прежде,
//! считает `normalize_conversation_input` прежней функцией
//! `promise_due_offset_minutes`. Ей неизвестны «до заката» и «через два дня»,
//! поэтому подсказка, которую она не разбирает, получает уточнение по мировым
//! часам: «до заката (через 13 часов)». Сама функция, перенесённая с JS, не
//! меняется — у обещаний модели и у прежних журналов срок тот же.
//!
//! Без срока в словах обещание героя получает срок по умолчанию — три дня
//! мирового времени (решение владельца Р23): подсказка
//! [`DEFAULT_PROMISE_DUE_HINT`], которую прежняя функция разбирает в
//! [`DEFAULT_PROMISE_DUE_DAYS`] суток, а собеседник называет срок в ответе
//! ([`DEFAULT_DUE_REPLY`]). Минута срока считается при записи и лежит в
//! событии (`NpcPromiseRecorded.payload.promise.deadline_minutes`), поэтому
//! прежние обещания без срока (`due_hint: ""`, `deadline_minutes: null`) в
//! записанных журналах при replay остаются бессрочными; эта подсказка в
//! событии — метка нового правила. Обещание модели с нераспознанной
//! подсказкой и письмо курьера без срока по-прежнему бессрочны.

use serde_json::Value;
use sk_core::fancy_regex::Regex;
use sk_core::{re, text};

use crate::npc_social::{campaign_elapsed_minutes, promise_due_offset_minutes};

/// Минута суток, с которой начинается кампания (`sk_world_time::weather::CAMPAIGN_START_MINUTE_OF_DAY`;
/// крейт `sk-social` не может зависеть от `sk-world-time`, совпадение держит
/// тест `sk-agents` `promise_words_clock_matches_world_time`).
pub const CAMPAIGN_START_MINUTE_OF_DAY: i64 = 480;
/// Минут в сутках.
pub const MINUTES_PER_DAY: i64 = 1_440;
/// Начало утра и погодных суток (`DAY_PHASES[0]`).
pub const MORNING_MINUTE: i64 = 300;
/// Полдень.
pub const NOON_MINUTE: i64 = 720;
/// Начало вечера (`DAY_PHASES[2]`).
pub const EVENING_MINUTE: i64 = 1_020;
/// Начало ночи (`DAY_PHASES[3]`): закат и темнота в мировых часах.
pub const NIGHT_MINUTE: i64 = 1_320;
/// Дней в неделе.
pub const DAYS_PER_WEEK: i64 = 7;

/// Срок обещания героя, если он не назвал своего (решение владельца Р23):
/// суток мирового времени от минуты обещания.
pub const DEFAULT_PROMISE_DUE_DAYS: i64 = 3;
/// Подсказка срока по умолчанию: прежняя `promise_due_offset_minutes` читает
/// её как [`DEFAULT_PROMISE_DUE_DAYS`] суток, а ответ «что я обещал» — как
/// «срок — три дня». В событии она же — метка правила Р23.
pub const DEFAULT_PROMISE_DUE_HINT: &str = "три дня (через 3 дня)";
/// Как собеседник называет срок по умолчанию в запасном ответе.
pub const DEFAULT_DUE_REPLY: &str = "Три дня. Я запомню.";

/// Слова обещания героя: что обещано и подсказка срока (`due_hint` формы
/// обещания). Без срока в словах — [`DEFAULT_PROMISE_DUE_HINT`] и
/// `default_due`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HeroPromise {
    pub text: String,
    pub due_hint: String,
    /// Срок не назван героем: три дня по умолчанию (Р23).
    pub default_due: bool,
}

fn fold(value: &str) -> String {
    text::lower(&text::squash_spaces(&text::nfkc(value))).replace('ё', "е")
}

/// Глагол обещания от первого лица: «обещаю», «клянусь», «даю слово»; не
/// «не обещаю» и не угроза («обещаю утопить» — Запугивание, 3.4).
fn promise_verb(message: &str) -> Option<(usize, usize)> {
    let verb = re!(r"(?<![\p{L}\p{M}])(?<!не\s)(?:обещаю|клянусь|зарекаюсь|даю\s+(?:тебе\s+|вам\s+|честное\s+)?слово)(?![\p{L}\p{M}])", "iu");
    let found = verb.find(message).ok().flatten()?;
    Some((found.start(), found.end()))
}

/// Читается ли реплика обещанием героя собеседнику. Вопрос («что я
/// обещал?») и угроза обещанием не считаются.
pub fn is_hero_promise(message: &str) -> bool {
    hero_promise_text(message).is_some()
}

/// Что обещано — часть реплики после глагола, без «что» и местоимения адресата.
fn hero_promise_text(message: &str) -> Option<String> {
    let trimmed = text::trim(message);
    if trimmed.ends_with('?') || crate::social_words::free_reply_social_skill(trimmed) == Some("intimidation") {
        return None;
    }
    let (_, end) = promise_verb(trimmed)?;
    let mut rest = text::trim(&trimmed[end..]).to_string();
    rest = text::replace_first(re!(r"^[,:;—–-]+\s*", "u"), &rest, "");
    rest = text::replace_first(re!(r"^(?:тебе|вам|ему|ей|им)(?![\p{L}\p{M}])\s*,?\s*", "iu"), &rest, "");
    rest = text::replace_first(re!(r"^(?:что|чем|и)(?![\p{L}\p{M}])\s*", "iu"), &rest, "");
    let rest = text::trim(&text::replace_first(re!(r"[\s.!…»\x22]+$", "u"), &rest, "")).to_string();
    let rest: String = rest.chars().take(500).collect();
    (rest.chars().filter(|c| c.is_alphabetic()).count() >= 3).then_some(rest)
}

/// Убирает из начала обещанного имя адресата в любом падеже: «Ларсу
/// вернуться…» → «вернуться…», «королю Аресу помочь» → «помочь».
pub fn without_addressee(promise_text: &str, npc_name: &str) -> String {
    let stems: Vec<String> = fold(npc_name)
        .split(|c: char| !c.is_alphabetic())
        .filter(|word| word.chars().count() >= 3)
        .map(|word| {
            let count = word.chars().count();
            word.chars().take((count - 1).max(3)).collect()
        })
        .collect();
    let mut rest = promise_text.to_string();
    for _ in 0..3 {
        let trimmed = text::trim(&rest).to_string();
        let word: String = trimmed.chars().take_while(|c| c.is_alphabetic()).collect();
        if word.is_empty() || !stems.iter().any(|stem| fold(&word).starts_with(stem.as_str())) {
            break;
        }
        rest = text::trim(&trimmed[word.len()..]).trim_start_matches([',', ' ']).to_string();
    }
    let rest = text::replace_first(re!(r"^(?:что|чем)(?![\p{L}\p{M}])\s*", "iu"), &rest, "");
    if rest.chars().filter(|c| c.is_alphabetic()).count() >= 3 { rest } else { promise_text.to_string() }
}

/// Одно ли это обещание: те же слова с точностью до формы и порядка
/// (основы слов от трёх букв совпадают хотя бы на четыре пятых).
pub fn same_promise_text(left: &str, right: &str) -> bool {
    let stems = |value: &str| -> std::collections::BTreeSet<String> {
        fold(value).split(|c: char| !c.is_alphabetic()).filter(|word| word.chars().count() >= 3).map(|word| word.chars().take(5).collect()).collect()
    };
    let (left, right) = (stems(left), stems(right));
    if left.is_empty() || right.is_empty() {
        return false;
    }
    let common = left.intersection(&right).count();
    common * 5 >= left.len().max(right.len()) * 4
}

fn plural(n: i64, one: &str, few: &str, many: &str) -> String {
    let (tens, units) = (n % 100, n % 10);
    let word = if (11..=14).contains(&tens) {
        many
    } else if units == 1 {
        one
    } else if (2..=4).contains(&units) {
        few
    } else {
        many
    };
    format!("{n} {word}")
}

/// Ожидание словами, которые разбирает `promise_due_offset_minutes`
/// (минуты и часы — до 90, дни — от двух): срок не позже названного.
fn wait_words(offset: i64) -> String {
    let offset = offset.max(1);
    if offset <= 90 {
        return format!("через {}", plural(offset, "минуту", "минуты", "минут"));
    }
    let hours = offset / 60;
    if hours <= 90 {
        return format!("через {}", plural(hours, "час", "часа", "часов"));
    }
    let days = (offset / MINUTES_PER_DAY).clamp(2, 90);
    // «день» прежняя функция не разбирает: «21 дней» вместо «21 день».
    let word = if days % 10 == 1 && days % 100 != 11 { "дней" } else if (2..=4).contains(&(days % 10)) && !(12..=14).contains(&(days % 100)) { "дня" } else { "дней" };
    format!("через {days} {word}")
}

fn number_word(word: &str) -> Option<i64> {
    Some(match word {
        "один" | "одну" | "одна" => 1,
        "два" | "две" | "пару" | "пара" => 2,
        "три" => 3,
        "четыре" => 4,
        "пять" => 5,
        "шесть" => 6,
        "семь" => 7,
        "восемь" => 8,
        "девять" => 9,
        "десять" => 10,
        _ => return None,
    })
}

fn unit_minutes(unit: &str) -> i64 {
    if unit.starts_with("мин") {
        1
    } else if unit.starts_with("час") {
        60
    } else if unit.starts_with("недел") {
        DAYS_PER_WEEK * MINUTES_PER_DAY
    } else {
        MINUTES_PER_DAY
    }
}

fn find_first(pattern: &Regex, value: &str) -> Option<String> {
    pattern.find(value).ok().flatten().map(|found| found.as_str().to_string())
}

/// Сколько ждать до ближайшей минуты суток `target` (не «сейчас»).
fn until_clock(absolute: i64, target: i64) -> i64 {
    let wait = (target - absolute.rem_euclid(MINUTES_PER_DAY)).rem_euclid(MINUTES_PER_DAY);
    if wait == 0 { MINUTES_PER_DAY } else { wait }
}

/// Срок из слов реплики: фраза, как сказал герой, и ожидание в минутах.
fn spoken_deadline(message: &str, elapsed: i64) -> Option<(String, i64)> {
    let folded = fold(message);
    let absolute = CAMPAIGN_START_MINUTE_OF_DAY + elapsed;
    let tomorrow = text::test(re!(r"(?<![\p{L}\p{M}])завтра(?![\p{L}\p{M}])", "iu"), &folded);
    let phases: [(&Regex, i64); 4] = [
        (re!(r"(?:до|к)\s+(?:заката|закату|темноты|темноте|ночи|сумерек|сумеркам)", "iu"), NIGHT_MINUTE),
        (re!(r"(?:до|к)\s+(?:вечера|вечеру)", "iu"), EVENING_MINUTE),
        (re!(r"(?:до|к)\s+(?:утра|утру|рассвета|рассвету)", "iu"), MORNING_MINUTE),
        (re!(r"(?:до|к)\s+(?:полудня|полудню)", "iu"), NOON_MINUTE),
    ];
    if let Some(found) = find_first(re!(r"(?:до|к)\s+(?:конца|концу)\s+недели", "iu"), &folded) {
        let day = (absolute - MORNING_MINUTE).div_euclid(MINUTES_PER_DAY);
        let next_week = (day.div_euclid(DAYS_PER_WEEK) + 1) * DAYS_PER_WEEK;
        return Some((found, next_week * MINUTES_PER_DAY + MORNING_MINUTE - absolute));
    }
    for (pattern, target) in phases {
        if let Some(found) = find_first(pattern, &folded) {
            if tomorrow {
                // «Завтра к вечеру» — вечер следующих календарных суток.
                let next_day = (absolute.div_euclid(MINUTES_PER_DAY) + 1) * MINUTES_PER_DAY;
                return Some((format!("{found} следующего дня"), next_day + target - absolute));
            }
            return Some((found, until_clock(absolute, target)));
        }
    }
    if let Some(captures) = re!(r"через\s+(\d{1,3}|один|одну|одна|два|две|пару|пара|три|четыре|пять|шесть|семь|восемь|девять|десять)?\s*(минут\p{L}*|мин|час\p{L}*|дн(?:я|ей)|день|сутки|суток|недел\p{L}*)", "iu").captures(&folded).ok().flatten() {
        let phrase = captures.get(0).map(|group| group.as_str().to_string()).unwrap_or_default();
        let amount = captures.get(1).map(|group| group.as_str()).map_or(Some(1), |word| word.parse::<i64>().ok().or_else(|| number_word(word))).unwrap_or(1).clamp(1, 90);
        let unit = captures.get(2).map(|group| group.as_str()).unwrap_or("");
        return Some((text::trim(&phrase).to_string(), amount * unit_minutes(unit)));
    }
    if tomorrow {
        return Some(("завтра".into(), MINUTES_PER_DAY));
    }
    None
}

/// Подсказка срока для формы обещания: слова героя, а если прежняя
/// `promise_due_offset_minutes` их не разбирает или поняла бы иначе, — с
/// ожиданием по мировым часам в скобках. Пустая — срока в словах нет.
pub fn promise_due_hint(message: &str, state: &Value) -> String {
    let elapsed = campaign_elapsed_minutes(state).max(0.0) as i64;
    let Some((phrase, offset)) = spoken_deadline(message, elapsed) else {
        return String::new();
    };
    if promise_due_offset_minutes(&Value::String(phrase.clone())) == Some(offset) {
        return phrase;
    }
    let hint = format!("{phrase} ({})", wait_words(offset));
    if promise_due_offset_minutes(&Value::String(hint.clone())).is_some() { hint } else { phrase }
}

/// Обещание героя из реплики: что и к какому сроку. `None` — реплика не
/// обещание. Имя адресата из начала обещанного убирается. Срок не назван —
/// три дня ([`DEFAULT_PROMISE_DUE_HINT`], решение владельца Р23).
pub fn hero_promise(message: &str, state: &Value, npc_name: &str) -> Option<HeroPromise> {
    let promised = hero_promise_text(message)?;
    let promised = without_addressee(&promised, npc_name);
    let spoken = promise_due_hint(message, state);
    let default_due = spoken.is_empty();
    let due_hint = if default_due { DEFAULT_PROMISE_DUE_HINT.to_string() } else { spoken };
    Some(HeroPromise { text: promised, due_hint, default_due })
}

/// Сколько осталось до срока словами: «13 ч», «40 мин», «2 дн 3 ч».
pub fn remaining_label(minutes: i64) -> String {
    let minutes = minutes.max(0);
    let (days, hours, rest) = (minutes / MINUTES_PER_DAY, (minutes % MINUTES_PER_DAY) / 60, minutes % 60);
    match (days, hours) {
        (0, 0) => format!("{rest} мин"),
        (0, hours) => format!("{hours} ч"),
        (days, 0) => format!("{days} дн"),
        (days, hours) => format!("{days} дн {hours} ч"),
    }
}

/// Минута кампании по состоянию — для ответа «что я обещал».
pub fn elapsed_of(state: &Value) -> i64 {
    campaign_elapsed_minutes(state).max(0.0) as i64
}
