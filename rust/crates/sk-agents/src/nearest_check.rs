//! Ближайшая проверка вместо переспроса (план Асстохана, задача 3.1).
//!
//! Модуля JS у этого файла нет: он появился уже на Rust. Детерминированное
//! прочтение заявки (`free_action_adjudication::interpret_free_action`) знает
//! два десятка способов; фраза вне этого списка без модели получала вопрос
//! «Чего герой хочет добиться». Здесь — вторая таблица «глагол → навык»: её
//! спрашивают только тогда, когда первая промолчала, а модель прочтения не
//! дала. Прежние прочтения и их эталоны она не меняет.
//!
//! Прямая речь героя в таблицу не идёт: «…и говорю: „я читал об этом“» —
//! реплика, а не чтение.

use std::sync::LazyLock;

use serde_json::{json, Map, Value};
use sk_core::fancy_regex::Regex;
use sk_core::{re, text};

use crate::free_action_adjudication::{clean, normalize_free_action_reading};

/// Источник прочтения в `reading.source`.
pub const NEAREST_CHECK_SOURCE: &str = "deterministic-nearest";

struct NearestPattern {
    test: &'static Regex,
    ability: &'static str,
    /// Навык; `None` — знание по теме фразы ([`knowledge_skill`]).
    skill: Option<&'static str>,
    plausibility: &'static str,
    risk: &'static str,
    obstacle: &'static str,
    consequence: &'static str,
}

/// Таблица в порядке приоритета: частный случай стоит раньше общего.
static NEAREST_PATTERNS: LazyLock<Vec<NearestPattern>> = LazyLock::new(|| {
    let entry = |test, ability, skill, plausibility, risk, obstacle, consequence| NearestPattern { test, ability, skill, plausibility, risk, obstacle, consequence };
    vec![
        // Спрятать вещь на себе — Ловкость рук, а не Скрытность: прячут предмет, не себя.
        entry(
            re!(r"(?<![\p{L}\p{M}])(?:прячу|спрячу|засовыва\p{L}*|засуну|сую|суну|убира\p{L}*|запихива\p{L}*|запихну)(?![\p{L}\p{M}])[^.!?]{0,80}?(?:за\s+пазух\p{L}*|под\s+(?:плащ\p{L}*|одежд\p{L}*|рубах\p{L}*|куртк\p{L}*)|в\s+(?:рукав\p{L}*|карман\p{L}*|сапог\p{L}*|(?:сво\p{L}+\s+)?сумк\p{L}*))", "iu"),
            "dex", Some("sleight-of-hand"), "plausible", "serious", "чужие глаза", "exposure",
        ),
        entry(re!(r"(?<![\p{L}\p{M}])(?:подслуш\p{L}*|прислуш\p{L}*|вслуш\p{L}*)", "iu"), "wis", Some("perception"), "plausible", "minor", "чужой разговор", "exposure"),
        // Схватить и надавить силой — Сила (Запугивание), вариант PHB.
        entry(
            re!(r"(?<![\p{L}\p{M}])(?:хвата\p{L}*|схвачу|схватыва\p{L}*|сгреба\p{L}*|сгребу|трясу|встряхива\p{L}*|прижима\p{L}*|прижму|припира\p{L}*|припру)(?![\p{L}\p{M}])[^.!?]{0,60}?(?:за\s+(?:ворот\p{L}*|грудки|горло|шиворот|шкирку|плеч\p{L}*|руку|волосы)|к\s+(?:стен\p{L}*|стеллаж\p{L}*|двер\p{L}*|столу|полу|борту))", "iu"),
            "str", Some("intimidation"), "plausible", "serious", "собеседник", "lost_opportunity",
        ),
        entry(
            re!(r"(?<![\p{L}\p{M}])(?:ставлю|поставлю|устанавлива\p{L}*|натягива\p{L}*|натяну|мастерю|смастерю|сооружа\p{L}*|сооружу|устраива\p{L}*|устрою|готовлю)(?![\p{L}\p{M}])[^.!?]{0,80}?(?:растяжк\p{L}*|ловушк\p{L}*|капкан\p{L}*|сил(?:ок|ки|ков)|западн\p{L}*|сигнал\p{L}*|засад\p{L}*)", "iu"),
            "wis", Some("survival"), "plausible", "minor", "ловушка", "time",
        ),
        entry(re!(r"(?<![\p{L}\p{M}])(?:выслежива\p{L}*|выслежу|ид[уё]\p{L}*\s+по\s+след\p{L}*|читаю\s+след\p{L}*|беру\s+след)", "iu"), "wis", Some("survival"), "plausible", "minor", "след", "time"),
        entry(
            re!(r"(?<![\p{L}\p{M}])(?:перевязыва\p{L}*|перевяжу|вправля\p{L}*|вправлю|промыва\p{L}*\s+ран\p{L}*|останавлива\p{L}*\s+кров\p{L}*|(?:щупаю|проверяю)\s+пульс|(?:ощупыва\p{L}*|прощупыва\p{L}*|смотрю)\s+[^.!?]{0,40}?(?:ран\p{L}*|ожог\p{L}*|шрам\p{L}*|больн\p{L}*))", "iu"),
            "wis", Some("medicine"), "plausible", "minor", "рана", "time",
        ),
        entry(
            re!(r"(?<![\p{L}\p{M}])(?:исполня\p{L}*|исполню|пляш\p{L}*|пляс\p{L}*|танцу\p{L}*|станцу\p{L}*|пою|спою|запева\p{L}*|напева\p{L}*|декламиру\p{L}*|жонглиру\p{L}*|(?:играю|сыграю)\s+на|показыва\p{L}*\s+фокус\p{L}*)(?![\p{L}\p{M}])", "iu"),
            "cha", Some("performance"), "plausible", "none", "публика", "time",
        ),
        entry(
            re!(r"(?<![\p{L}\p{M}])(?:вспомн\p{L}*|вспомин\p{L}*|припомн\p{L}*|припомин\p{L}*|что\s+(?:я|мы|мне|нам)\s+(?:знаю|знаем|читал\p{L}*|слышал\p{L}*|известно))", "iu"),
            "int", None, "plausible", "none", "память", "time",
        ),
        entry(
            re!(r"(?<![\p{L}\p{M}])(?:забраться|заберусь|забира\p{L}*сь|вскарабк\p{L}*|взобраться|взберусь|влезть|залезть|перелез\p{L}*|перелаз\p{L}*)", "iu"),
            "str", Some("athletics"), "strenuous", "serious", "высота", "time",
        ),
        entry(
            re!(r"(?<![\p{L}\p{M}])(?:ныря\p{L}*|нырну\p{L}*|плыв\p{L}*|плыть|поплыв\p{L}*|переплыв\p{L}*|вплавь|вброд|(?:вхож\p{L}*|войти|войду|войд[её]м|захож\p{L}*|зайти|зайду|лезу|полезу)\s+в\s+(?:вод\p{L}*|рек\p{L}*|озер\p{L}*|болот\p{L}*|прибой))", "iu"),
            "str", Some("athletics"), "plausible", "minor", "вода", "time",
        ),
        entry(
            re!(r"(?<![\p{L}\p{M}])(?:читаю|прочитыва\p{L}*|прочту|перечитыва\p{L}*|изучить|изучу|исследу\p{L}*|исследовать|сверя\p{L}*|сопоставля\p{L}*|сравнива\p{L}*|перебира\p{L}*|листа\p{L}*|пролистыва\p{L}*|просматрива\p{L}*|просмотрю)(?![\p{L}\p{M}])", "iu"),
            "int", Some("investigation"), "trivial", "none", "записи и детали", "time",
        ),
        entry(re!(r"(?<![\p{L}\p{M}])(?:броса\p{L}*|брошу|кида\p{L}*|кину|швыря\p{L}*|швырну|мета\p{L}*|метну|подбрасыва\p{L}*|подброшу)(?![\p{L}\p{M}])", "iu"), "dex", Some("athletics"), "trivial", "none", "бросок", "time"),
        entry(
            re!(r"(?<![\p{L}\p{M}])(?:поднима\p{L}*|подниму|подбира\p{L}*|подберу)(?![\p{L}\p{M}])[^.!?]{0,60}?(?:с\s+(?:пола|земли|дороги|травы|песка)|со\s+стола)", "iu"),
            "dex", Some("sleight-of-hand"), "trivial", "none", "вещь под рукой", "time",
        ),
        entry(re!(r"(?<![\p{L}\p{M}])(?:ищу|ищем|разыскива\p{L}*|отыскива\p{L}*|высмотреть|высмотрю|найти|найду)(?![\p{L}\p{M}])", "iu"), "wis", Some("perception"), "plausible", "none", "то, что нужно найти", "time"),
        entry(re!(r"(?<![\p{L}\p{M}])(?:тайком|украдкой|исподтишка|втихаря)(?![\p{L}\p{M}])", "iu"), "dex", Some("stealth"), "plausible", "minor", "наблюдатели", "exposure"),
    ]
});

/// Навык знания по теме фразы: Магия, Религия, Природа, иначе История.
fn knowledge_skill(value: &str) -> &'static str {
    if text::test(re!(r"(?:дракон|маг|заклин|чар|колдов|рун|артефакт|демон|дьявол|элементал|зачарован|волшеб)", "iu"), value) {
        "arcana"
    } else if text::test(re!(r"(?:бог|божеств|храм|нежит|культ|обряд|молитв|свят|проклят|жрец|реликв)", "iu"), value) {
        "religion"
    } else if text::test(re!(r"(?:звер|зверь|растен|трав|гриб|погод|болезн|яд|лес|болот|птиц|насеком|хищник)", "iu"), value) {
        "nature"
    } else {
        "history"
    }
}

/// Глагол найден и не отрицается: «не читаю журнал», «не буду лезть в воду» —
/// отказ от действия, а не действие.
fn negated_before(before: &str) -> bool {
    let negation = re!(r"(?<![\p{L}\p{M}])(?:не|ни)\s+(?:(?:буду|будем|стану|станем|хочу|хотим|собираюсь|собираемся|намерен\p{L}*)\s+)?$", "iu");
    text::test(negation, before)
}

fn affirmed(pattern: &Regex, value: &str) -> bool {
    pattern.find_iter(value).filter_map(Result::ok).any(|found| !negated_before(&value[..found.start()]))
}

/// Глагол выяснения, за которым идёт косвенный вопрос: «проверяю, вскрывали ли
/// их», «хочу понять, не отравлено ли вино», «чтобы узнать, что внутри»,
/// «смотрю, нет ли осадка». «Узнаю у Ивары…» — расспрос, а не выяснение.
fn inquiry_pattern() -> &'static Regex {
    re!(
        r"(?<![\p{L}\p{M}])(?:проверя\p{L}*|провер(?:ю|им|ить|ь)|выясня\p{L}*|выясн(?:ю|им|ить)|понять|пойму|разобраться|разберусь|узнать|узна(?:ю|ем|ём)(?!\s+у(?![\p{L}\p{M}]))|убеди(?:ться|тся)|убежда(?:юсь|емся)|удостовери\p{L}*|определи(?:ть|м)|определя\p{L}*|смотр(?:ю|им)|посмотр(?:еть|ю|им)|гляжу|глядим|взгляну(?:ть)?|приглядыва\p{L}*|всматрива\p{L}*|вглядыва\p{L}*|слуша(?:ю|ем)|прислушива\p{L}*|нюха(?:ю|ем)|принюхива\p{L}*)(?![\p{L}\p{M}])[\s,:—–-]+(?:[^.!?]{0,80}?(?<![\p{L}\p{M}])ли(?![\p{L}\p{M}])|(?:кто|что|чем|где|когда|откуда|куда|как|сколько|как(?:ой|ая|ое|ие|ого|ую)|чей|чья|чь[её]|чьи)(?![\p{L}\p{M}]))",
        "iu"
    )
}

/// Слова в кавычках — речь героя, а не его действие.
fn narrated_text(value_text: &str) -> String {
    let value = clean(value_text, 1_000);
    text::replace_all(re!(r#"«[^»]*»|"[^"]*"|“[^”]*”|„[^“”]*[“”]"#, "gu"), &value, " ")
}

/// В заявке названа цель-выяснение (класс «делаю X с предметом, чтобы
/// узнать Y»): способ и цель уже есть, переспрашивать нечего — нужна проверка.
///
/// Не цель-выяснение: голый глагол без действия до него («Я проверяю, сколько
/// детей у меня в инвентаре», «Смотрим на дверь — выйдет ли кто-нибудь?») —
/// его читает прежняя таблица или общий вопрос; ожидание события («ждём
/// темноты и смотрим, выйдет ли кто-нибудь») — время и наблюдение, как прежде
/// (эталоны оркестратора o1 #46, o2 #68 и прогоны корпуса).
pub fn inquiry_goal(value_text: &str) -> bool {
    let narrated = narrated_text(value_text);
    let waits = re!(
        r"(?<![\p{L}\p{M}])(?:жд(?:у|ём|ем|ать)|подожд\p{L}*|дожида\p{L}*|выжида\p{L}*|караул(?:ю|им|ить)|подкараулива\p{L}*|стерег(?:у|ём|ем)|стереж(?:ём|ем)|сторож(?:у|им)|след(?:им|ить)|слежу|наблюда(?:ю|ем|ть))(?![\p{L}\p{M}])",
        "iu"
    );
    if text::test(waits, &narrated) {
        return false;
    }
    // Совпадения перекрываются («нюхаю вино: хочу понять, не…»): каждое
    // следующее ищется со следующего символа после начала предыдущего.
    let mut from = 0;
    while let Ok(Some(found)) = inquiry_pattern().find_from_pos(&narrated, from) {
        let before = &narrated[..found.start()];
        if !negated_before(before) && acts_before(before) {
            return true;
        }
        from = found.start() + narrated[found.start()..].chars().next().map_or(1, char::len_utf8);
    }
    false
}

/// До глагола выяснения названо действие: «подношу донесения к свету и
/// проверяю», «нюхаю вино: хочу понять». Местоимения, связки и «хочу» — не
/// действие.
fn acts_before(before: &str) -> bool {
    const FILLER: &[&str] = &[
        "я", "мы", "и", "а", "но", "ну", "вот", "сам", "сама", "сами", "потом", "затем", "сначала", "тогда", "теперь", "снова", "ещё", "еще", "тоже", "также",
        "внимательно", "осторожно", "тихо", "быстро", "хочу", "хотим", "пытаюсь", "пытаемся", "попытаюсь", "пробую", "пробуем", "стараюсь", "чтобы",
    ];
    before
        .split(|ch: char| !ch.is_alphabetic())
        .filter(|word| !word.is_empty())
        .any(|word| !FILLER.contains(&word.to_lowercase().as_str()))
}

/// Что именно игрок хочет выяснить — его словами: «вскрывали ли их» из
/// «проверяю, вскрывали ли их», «их вскрывали» из «осматриваю печати — их
/// вскрывали?». `None` — вопроса в заявке нет. Нужен исходу проверки: он
/// говорит о названном, а не подменяет ответ уликой о другом (разбор 4
/// декабря 2026).
pub fn inquiry_question(value_text: &str) -> Option<String> {
    let narrated = narrated_text(value_text);
    let tidy = |clause: &str| -> Option<String> {
        let clause = clause.trim().trim_matches(|ch: char| ",:;—–-?!. ".contains(ch)).trim();
        (clause.chars().any(char::is_alphabetic) && clause.chars().count() <= 160).then(|| clause.to_string())
    };
    if inquiry_goal(value_text) {
        // Глагол выяснения, за которым сразу вопрос: «нюхаю вино: хочу понять,
        // не отравлено ли оно» — вопрос после «понять», а не после «нюхаю».
        let verb = re!(
            r"(?<![\p{L}\p{M}])(?:проверя\p{L}*|провер(?:ю|им|ить|ь)|выясня\p{L}*|выясн(?:ю|им|ить)|понять|пойму|разобраться|разберусь|узнать|узна(?:ю|ем|ём)|убеди(?:ться|тся)|убежда(?:юсь|емся)|удостовери\p{L}*|определи(?:ть|м)|определя\p{L}*|смотр(?:ю|им)|посмотр(?:еть|ю|им)|гляжу|глядим|взгляну(?:ть)?|приглядыва\p{L}*|всматрива\p{L}*|вглядыва\p{L}*|слуша(?:ю|ем)|прислушива\p{L}*|нюха(?:ю|ем)|принюхива\p{L}*)(?![\p{L}\p{M}])[\s,:—–-]+",
            "iu"
        );
        let asks = re!(r"^(?:[^.!?]{0,80}?(?<![\p{L}\p{M}])ли(?![\p{L}\p{M}])|(?:кто|что|чем|где|когда|откуда|куда|как|сколько|как(?:ой|ая|ое|ие|ого|ую)|чей|чья|чь[её]|чьи)(?![\p{L}\p{M}]))", "iu");
        let ends: Vec<usize> = verb.find_iter(&narrated).filter_map(Result::ok).map(|found| found.end()).collect();
        for end in ends.into_iter().rev() {
            let rest = narrated[end..].split(['.', '!', '?']).next().unwrap_or_default();
            if text::test(asks, rest) {
                return tidy(rest);
            }
        }
    }
    // «Осматриваю печати на донесениях — их вскрывали?»: вопрос после тире
    // или двоеточия в конце заявки.
    let asked = re!(r"[—–:]\s*([^—–:.!?]+)\?\s*$", "u");
    asked.captures(narrated.trim()).ok().flatten().and_then(|caps| caps.get(1)).and_then(|found| tidy(found.as_str()))
}

/// Ответил ли найденный текст на вопрос заявки: общая основа значимого слова
/// вопроса («вскрывали» — «вскрыта»). Местоимения и частицы не в счёт.
pub fn inquiry_answered(question: &str, found: &str) -> bool {
    const SKIP: &[&str] = &["ли", "не", "ни", "их", "его", "её", "ее", "они", "она", "оно", "он", "это", "этот", "эта", "там", "тут", "здесь", "нет", "был", "была", "было", "были", "уже", "ещё", "еще", "что", "кто", "как", "где"];
    let stem = |word: &str| -> String { word.chars().take(5).collect() };
    let words = |value: &str| -> Vec<String> {
        text::find_all(re!(r"\p{L}+", "gu"), &value.to_lowercase().replace('ё', "е")).into_iter().filter(|word| word.chars().count() >= 4 && !SKIP.contains(&word.as_str())).collect()
    };
    let found_stems: std::collections::HashSet<String> = words(found).iter().map(|word| stem(word)).collect();
    words(question).iter().any(|word| found_stems.contains(&stem(word)))
}

/// Первая фраза исхода, когда найденное не отвечает на вопрос заявки: ответ
/// о названном словами ведущего, без новых фактов — данных о нём нет; находка
/// идёт следом как попутная.
pub fn inquiry_unanswered_text(hero: &str, question: &str) -> String {
    format!("{hero} ищет ответ на вопрос «{question}», но ничего определённого на этот счёт не находит. Зато попутно замечает другое.")
}

/// Осмотренный предмет словами игрока: «Осматриваю печати на донесениях» →
/// («печати на донесениях», «печати»). Главное слово — первое после глагола
/// осмотра; место целиком («осматриваю зал», «осматриваюсь») — не предмет:
/// находка места и есть ответ о нём.
pub fn inspected_object(value_text: &str) -> Option<(String, String)> {
    let narrated = narrated_text(value_text);
    let inspect = re!(
        r"^\s*(?:я\s+|мы\s+)?(?:(?:внимательно|тщательно|осторожно|ещё раз|еще раз|снова)\s+)*(?:осматрива(?:ю|ем)|осмотр(?:ю|им)|разглядыва(?:ю|ем)|рассматрива(?:ю|ем)|изуча(?:ю|ем)|обследу(?:ю|ем))\s+(?:(?:внимательно|тщательно|осторожно|ещё раз|еще раз|снова)\s+)*([^.,!?—–:;]+)",
        "iu"
    );
    let captured = inspect.captures(&narrated).ok().flatten().and_then(|caps| caps.get(1)).map(|found| found.as_str().to_string())?;
    // «Осматриваю корму и ищу метку владельца»: предмет — до союза.
    let conjunction = re!(r"\s+(?:и|а|но|чтобы|пока|затем|потом)\s+", "iu");
    let cut = conjunction.find(&captured).ok().flatten().map_or(captured.len(), |found| found.start());
    let object = captured[..cut].trim().to_string();
    let head = object.split_whitespace().next()?.to_lowercase();
    const PLACE: &[&str] = &[
        "место", "местность", "округу", "окрестности", "вокруг", "всё", "все", "зал", "комнату", "помещение", "площадь", "двор", "улицу", "лагерь", "поляну", "пещеру", "территорию",
        "здание", "дом", "окрестность", "обстановку", "пространство", "себя",
    ];
    (object.chars().count() <= 80 && head.chars().count() >= 3 && !PLACE.contains(&head.as_str())).then_some((object, head))
}

/// Первая фраза исхода, когда находка удачной проверки не о названном: ни
/// вопрос заявки («проверяю, вскрывали ли их»), ни осмотренный предмет
/// («осматриваю печати на донесениях») в найденном не звучат. Тогда сначала
/// ответ о названном — без новых фактов, — а находка следом как попутная.
pub fn unanswered_inquiry_detail(hero: &str, value_text: &str, found: &[String]) -> Option<String> {
    if found.is_empty() {
        return None;
    }
    if let Some(question) = inquiry_question(value_text) {
        return (!found.iter().any(|line| inquiry_answered(&question, line))).then(|| inquiry_unanswered_text(hero, &question));
    }
    let (object, head) = inspected_object(value_text)?;
    // Основа главного слова — без окончания: «корму» — «корме», «печати» — «печать».
    let stem: String = head.replace('ё', "е").chars().take((head.chars().count().saturating_sub(1)).clamp(3, 5)).collect();
    let mentions = |line: &String| line.to_lowercase().replace('ё', "е").split(|ch: char| !ch.is_alphabetic()).any(|word| word.starts_with(&stem));
    (!found.iter().any(mentions))
        .then(|| format!("{hero} осматривает {object}, но ничего определённого о самом предмете не находит. Зато попутно замечает другое."))
}

/// То же без находки: удача проверки, а о названном в данных сцены ничего нет
/// — так и сказать, ничего не выдумывая.
pub fn inquiry_nothing_text(hero: &str, question: &str) -> String {
    format!("{hero} ищет ответ на вопрос «{question}», но ничего определённого на этот счёт не находит.")
}

/// Проверка по цели-выяснению: Медицина для раны и недуга, Внимательность для
/// «смотрю/слушаю/нюхаю», иначе Расследование. Неочевидное за броском: риск
/// «minor», СЛ лёгкая (10); провал стоит времени и ничего не открывает.
pub fn inquiry_check_reading(value_text: &str) -> Option<Value> {
    if !inquiry_goal(value_text) {
        return None;
    }
    let narrated = narrated_text(value_text);
    let senses = re!(
        r"(?<![\p{L}\p{M}])(?:смотр(?:ю|им)|посмотр(?:еть|ю|им)|гляжу|глядим|взгляну(?:ть)?|приглядыва\p{L}*|всматрива\p{L}*|вглядыва\p{L}*|слуша(?:ю|ем)|прислушива\p{L}*|нюха(?:ю|ем)|принюхива\p{L}*)(?![\p{L}\p{M}])[\s,:—–-]",
        "iu"
    );
    let (ability, skill, obstacle) = if medical_examination(value_text) {
        ("wis", "medicine", "рана")
    } else if affirmed(senses, &narrated) {
        ("wis", "perception", "неприметные признаки")
    } else {
        ("int", "investigation", "скрытые признаки")
    };
    let mut input = Map::new();
    input.insert("ability".into(), json!(ability));
    input.insert("skill".into(), json!(skill));
    input.insert("plausibility".into(), json!("trivial"));
    input.insert("risk".into(), json!("minor"));
    input.insert("obstacle".into(), json!(obstacle));
    input.insert("effect".into(), json!("none"));
    input.insert("consequence_type".into(), json!("time"));
    input.insert("source".into(), json!(NEAREST_CHECK_SOURCE));
    Some(normalize_free_action_reading(&Value::Object(input), &clean(value_text, 1_000)))
}

/// Прочтение по второй таблице; `None` — глагол не узнан и здесь. Цель-выяснение
/// ([`inquiry_check_reading`]) старше глагола: «бросаю монету в колодец и
/// слушаю, есть ли вода» — проверка Внимательности, а не бросок.
pub fn nearest_check_reading(value_text: &str) -> Option<Value> {
    if let Some(reading) = inquiry_check_reading(value_text) {
        return Some(reading);
    }
    let value = clean(value_text, 1_000);
    // Слова в кавычках — речь героя, а не его действие.
    let narrated = narrated_text(value_text);
    let found = NEAREST_PATTERNS.iter().find(|pattern| affirmed(pattern.test, &narrated))?;
    let mut input = Map::new();
    input.insert("ability".into(), json!(found.ability));
    input.insert("skill".into(), json!(found.skill.unwrap_or_else(|| knowledge_skill(&narrated))));
    input.insert("plausibility".into(), json!(found.plausibility));
    input.insert("risk".into(), json!(found.risk));
    input.insert("obstacle".into(), json!(found.obstacle));
    input.insert("effect".into(), json!("none"));
    input.insert("consequence_type".into(), json!(found.consequence));
    input.insert("source".into(), json!(NEAREST_CHECK_SOURCE));
    Some(normalize_free_action_reading(&Value::Object(input), &value))
}

/// Поправка навыка в прочтении первой таблицы: «незаметно краду со стола
/// печать» и «засовываю журнал под плащ» там попадают в Скрытность по слову
/// «незаметно», хотя прячут вещь, а не себя — это Ловкость рук (находка
/// плейтеста 27.11.2026). Заявка, где герой прячется или крадётся сам,
/// остаётся Скрытностью. Прочтение модели не трогается.
///
/// Осмотр с целью-выяснением («простукиваю стену и проверяю, нет ли за ней
/// пустоты») — проверка, а не автоуспех: ответ на «есть ли» решает бросок
/// ([`inquiry_goal`], разбор 4 декабря 2026). Сложность прежняя.
pub fn refine_pattern_reading(value_text: &str, reading: Value) -> Value {
    let mut reading = refine_pattern_skill(value_text, reading);
    let from_pattern = reading.get("source").and_then(Value::as_str).is_some_and(|source| source.starts_with("deterministic-pattern"));
    // «Трогаю пепел в жаровне, чтобы узнать, давно ли её погасили»: первая
    // таблица видит в «жаровне» опрокидывание (Атлетика, СЛ 20), хотя силы в
    // заявке нет. Цель-выяснение без силового глагола — проверка выяснения.
    let forceful = re!(
        r"(?<![\p{L}\p{M}])(?:опрокид\p{L}*|сбива\p{L}*|сбить|собью|толка\p{L}*|толкну\p{L}*|рывк\p{L}*|рвану\p{L}*|поднож\p{L}*|сталкива\p{L}*|столкн\p{L}*|спихива\p{L}*|спихну\p{L}*|взлам\p{L}*|взлома\p{L}*|выбива\p{L}*|выбью|лома\p{L}*|слома\p{L}*|прыга\p{L}*|прыгн\p{L}*|перепрыг\p{L}*|лезу|залеза\p{L}*|залез\p{L}*|карабка\p{L}*|подтягива\p{L}*|баррикад\p{L}*|подпира\p{L}*|держ\p{L}*|тащ\p{L}*|волоку|тяну|бросаю|кидаю|швыря\p{L}*|бегу|бежим|ныря\p{L}*|плыв\p{L}*)(?![\p{L}\p{M}])",
        "iu"
    );
    let athletic = matches!(reading.get("skill").and_then(Value::as_str), Some("athletics" | "acrobatics"));
    if from_pattern && athletic && inquiry_goal(value_text) && !affirmed(forceful, &narrated_text(value_text)) {
        if let Some(inquiry) = inquiry_check_reading(value_text) {
            return inquiry;
        }
    }
    let searching = matches!(reading.get("skill").and_then(Value::as_str), Some("perception" | "investigation" | "medicine"));
    if from_pattern && searching && reading.get("risk").and_then(Value::as_str) == Some("none") && inquiry_goal(value_text) {
        if let Some(map) = reading.as_object_mut() {
            map.insert("risk".into(), json!("minor"));
        }
    }
    reading
}

fn refine_pattern_skill(value_text: &str, reading: Value) -> Value {
    let from_pattern = reading.get("source").and_then(Value::as_str).is_some_and(|source| source.starts_with("deterministic-pattern"));
    if from_pattern && reading.get("skill").and_then(Value::as_str) == Some("perception") {
        return refine_medicine_reading(value_text, reading);
    }
    if !from_pattern || reading.get("skill").and_then(Value::as_str) != Some("stealth") {
        return reading;
    }
    let value = clean(value_text, 1_000);
    let narrated = text::replace_all(re!(r#"«[^»]*»|"[^"]*"|“[^”]*”|„[^“”]*[“”]"#, "gu"), &value, " ");
    let takes_object = re!(
        r"(?<![\p{L}\p{M}])(?:краду|украду|ворую|сворую|стащу|стащить|стяну|забираю|заберу|беру|хватаю|сгребаю|засовыва\p{L}*|засуну|запихива\p{L}*|запихну|прячу|спрячу|сую|суну|подменя\p{L}*|подменю|подкладыва\p{L}*|подложу)(?![\p{L}\p{M}])",
        "iu"
    );
    let hides_self = re!(r"(?<![\p{L}\p{M}])(?:прячусь|спрячусь|крадусь|подкрад\p{L}*|пробира\p{L}*|проскальз\p{L}*|проскольз\p{L}*|затаи\p{L}*|залега\p{L}*|укрыва\p{L}*сь)", "iu");
    if !affirmed(takes_object, &narrated) || text::test(hides_self, &narrated) {
        return reading;
    }
    let mut reading = reading;
    if let Some(map) = reading.as_object_mut() {
        map.insert("skill".into(), json!("sleight-of-hand"));
        map.insert("ability".into(), json!("dex"));
        map.insert("obstacle".into(), json!("чужие глаза"));
    }
    reading
}

/// Осмотр больного, раненого или обожжённого — Медицина, а не Восприятие
/// (план Асстохана, 3.2): первая таблица читает «осматриваю» как осмотр
/// обстановки. Тело и труп остаются обыском.
pub fn medical_examination(value_text: &str) -> bool {
    let value = clean(value_text, 1_000);
    let narrated = text::replace_all(re!(r#"«[^»]*»|"[^"]*"|“[^”]*”|„[^“”]*[“”]"#, "gu"), &value, " ");
    let examines = re!(r"(?<![\p{L}\p{M}])(?:осматрива\p{L}*|осмотр\p{L}*|ощупыва\p{L}*|ощупа\p{L}*|щупаю|прощупыва\p{L}*|разгляд\p{L}*|рассматрива\p{L}*|проверя\p{L}*|смотрю)(?![\p{L}\p{M}])", "iu");
    let patient = re!(r"(?<![\p{L}\p{M}])(?:больн\p{L}*|ранен\p{L}*|ран[уыеа]?|раны|ожог\p{L}*|обожж[её]нн\p{L}*|шрам\p{L}*|рубц\p{L}*|недуг\p{L}*|хвор\p{L}*|лихорад\p{L}*|отравлен\p{L}*|увечь\p{L}*|перелом\p{L}*|ушиб\p{L}*)(?![\p{L}\p{M}])", "iu");
    let corpse = re!(r"(?<![\p{L}\p{M}])(?:труп\p{L}*|тел[оау]|мертв\p{L}*|мёртв\p{L}*|останк\p{L}*)(?![\p{L}\p{M}])", "iu");
    affirmed(examines, &narrated) && text::test(patient, &narrated) && !text::test(corpse, &narrated)
}

fn refine_medicine_reading(value_text: &str, reading: Value) -> Value {
    if !medical_examination(value_text) {
        return reading;
    }
    let mut reading = reading;
    if let Some(map) = reading.as_object_mut() {
        map.insert("skill".into(), json!("medicine"));
        map.insert("ability".into(), json!("wis"));
        map.insert("obstacle".into(), json!("рана"));
    }
    reading
}

/// Что известно о сцене в момент заявки ([`plain_answer_for`]).
#[derive(Debug, Clone, Default)]
pub struct PlainAnswerContext {
    pub hero_name: String,
    pub in_combat: bool,
    /// Имена тех, с кем здесь можно говорить.
    pub npc_names: Vec<String>,
}

/// Прямой ответ там, где проверка не нужна, а общий вопрос «чего герой хочет
/// добиться» ничего не объясняет: конец хода вне боя, реплика тому, кого
/// рядом нет, текст не на русском и не на латинице.
pub fn plain_answer_for(value_text: &str, context: &PlainAnswerContext) -> Option<String> {
    let value = clean(value_text, 1_000);
    if value.is_empty() {
        return None;
    }
    let hero = clean(&context.hero_name, 80);
    let hero = if hero.is_empty() { "Герой".to_string() } else { hero };
    let has_letters = value.chars().any(char::is_alphabetic);
    let readable = text::test(re!(r"[\p{Cyrillic}\p{Latin}]", "u"), &value);
    if has_letters && !readable {
        return Some(format!("Ведущий не разобрал заявку. Напишите по-русски, что делает {hero}: например, «осматриваю зал» или «спрашиваю, что случилось». Попытка ничего не расходует."));
    }
    if !context.in_combat && text::test(re!(r"(?<![\p{L}\p{M}])(?:(?:заканчива\p{L}*|закончу|заверша\p{L}*|завершу|пропуска\p{L}*|пропущу|переда\p{L}*)\s+(?:сво\p{L}+\s+)?ход\p{L}*|конец\s+хода|end\s+turn)(?![\p{L}\p{M}])", "iu"), &value) {
        return Some(format!("Сейчас не бой: очерёдности ходов нет, и заканчивать нечего. {hero} может действовать, говорить или идти дальше в любой момент. Попытка ничего не расходует."));
    }
    // Реплика в кавычках, а из присутствующих никто не назван: адресата здесь нет.
    let speech = text::test(re!(r#"«[^»]{2,}»|"[^"]{2,}"|“[^”]{2,}”|„[^“”]{2,}[“”]"#, "u"), &value);
    if speech && !context.in_combat {
        let narrated = text::replace_all(re!(r#"«[^»]*»|"[^"]*"|“[^”]*”|„[^“”]*[“”]"#, "gu"), &value, " ");
        let folded = text::lower(&narrated).replace('ё', "е");
        let named = context.npc_names.iter().any(|name| {
            text::find_all(re!(r"\p{L}+", "gu"), &text::lower(name).replace('ё', "е")).into_iter().filter(|part| part.chars().count() >= 3).any(|part| {
                let stem: String = part.chars().take(part.chars().count().saturating_sub(1).max(3)).collect();
                folded.contains(&stem)
            })
        });
        if !named {
            let names: Vec<String> = context.npc_names.iter().take(6).map(|name| clean(name, 60)).filter(|name| !name.is_empty()).collect();
            return Some(sk_rules::scene_view::absence_text(&sk_rules::scene_view::Absence::SpeechAddressee { names }));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn skill_of(value: &str) -> Option<(String, String, String, String)> {
        let reading = nearest_check_reading(value)?;
        let field = |key: &str| reading[key].as_str().unwrap_or_default().to_string();
        Some((field("ability"), field("skill"), field("plausibility"), field("risk")))
    }

    fn expect(value: &str, ability: &str, skill: &str) {
        let (found_ability, found_skill, ..) = skill_of(value).unwrap_or_else(|| panic!("нет прочтения: {value}"));
        assert_eq!((found_ability.as_str(), found_skill.as_str()), (ability, skill), "{value}");
    }

    #[test]
    fn playtest_phrases_get_a_skill() {
        expect("Отхожу к двери и подслушиваю, о чём шепчутся маршал и посланница", "wis", "perception");
        expect("Встаю на стол короля и исполняю орочью боевую пляску", "cha", "performance");
        expect("Пытаюсь вспомнить, что я читал в книгах о красных драконах", "int", "arcana");
        expect("Вспоминаю, какому богу посвящён этот храм", "int", "religion");
        expect("Припоминаю, кто правил здесь до Ареса", "int", "history");
        expect("Тайком прячу одно из донесений себе за пазуху", "dex", "sleight-of-hand");
        expect("Хочу забраться на стену башни — с высоты высмотреть, в какую сторону ведут следы дракона.", "str", "athletics");
        expect("Ставлю у распахнутых ворот растяжку из верёвки с колокольчиками — если ночью кто-то подойдёт, мы услышим", "wis", "survival");
        expect("Хватаю Ларса за ворот, подтаскиваю к краю пристани и держу над водой, пока не скажет имя.", "str", "intimidation");
        expect("Читаю три донесения внимательно, ищу, что их связывает", "int", "investigation");
        expect("Осторожно войти в воду вдоль берега", "str", "athletics");
        expect("Ныряю у дальнего берега", "str", "athletics");
        expect("Иду по следу до самой опушки", "wis", "survival");
        expect("Перевязываю рану товарищу", "wis", "medicine");
        expect("Смотрю ожоги на руках перевозчика", "wis", "medicine");
        expect("Ищу по деревне торговца Мартена Рыжего.", "wis", "perception");
        expect("Исследовать затопленный коридор вперёд", "int", "investigation");
    }

    #[test]
    fn plain_answers_replace_the_general_question() {
        let scene = PlainAnswerContext { hero_name: "Борен".into(), in_combat: false, npc_names: vec!["Король Арес".into(), "Орен Фаль".into()] };
        let reply = |value: &str| plain_answer_for(value, &scene);
        assert!(reply("Заканчиваю свой ход").is_some_and(|text| text.starts_with("Сейчас не бой")));
        assert!(reply("我不是丽儿啊歪了").is_some_and(|text| text.starts_with("Ведущий не разобрал заявку")));
        let absent = reply("Подсаживаюсь к перевозчику Ларсу: «Слыхал, у вас сборщик налогов пропал»").expect("ответ");
        assert!(absent.contains("рядом нет") && absent.contains("Король Арес"), "{absent}");
        // Назван тот, кто здесь: это разговор, а не ошибка адреса.
        assert_eq!(reply("Кладу перед Ореном монету: «Это тебе за память»"), None);
        assert_eq!(reply("Поднимаю шишку с пола"), None);
        let fight = PlainAnswerContext { in_combat: true, ..scene.clone() };
        assert_eq!(plain_answer_for("Заканчиваю свой ход", &fight), None);
    }

    #[test]
    fn hiding_a_thing_is_sleight_of_hand_not_stealth() {
        use crate::free_action_adjudication::interpret_free_action;
        let skill = |value: &str| refine_pattern_reading(value, interpret_free_action(value))["skill"].as_str().unwrap_or_default().to_string();
        assert_eq!(skill("Пока все смотрят на карту, незаметно краду со стола королевскую печать"), "sleight-of-hand");
        assert_eq!(skill("Пока Орен отворачивается к полкам, незаметно засовываю журнал охоты себе под плащ."), "sleight-of-hand");
        // Прячется сам герой — это Скрытность, как и раньше.
        assert_eq!(skill("Прячусь за высоким стеллажом, чтобы меня никто не видел"), "stealth");
        assert_eq!(skill("Незаметно пробираюсь к столу и беру печать"), "stealth");
        // Прочтение не из таблицы и другие навыки не трогаются.
        let model = json!({ "skill": "stealth", "source": "model" });
        assert_eq!(refine_pattern_reading("незаметно краду печать", model.clone()), model);
        assert_eq!(skill("Осматриваю засов ворот"), "perception");
    }

    #[test]
    fn examining_the_sick_or_wounded_is_medicine() {
        use crate::free_action_adjudication::interpret_free_action;
        let skill = |value: &str| refine_pattern_reading(value, interpret_free_action(value))["skill"].as_str().unwrap_or_default().to_string();
        assert_eq!(skill("Осматриваю обожжённые ладони Ларса"), "medicine");
        assert_eq!(skill("Осматриваю рану на руке стражника"), "medicine");
        assert_eq!(skill("Внимательно осматриваю больного у очага"), "medicine");
        assert_eq!(skill("Осматриваю шрам на шее Гедрика"), "medicine");
        // Тело и обстановка — по-прежнему осмотр, а не лечение.
        assert_eq!(skill("Осматриваю тело убитого стражника"), "perception");
        assert_eq!(skill("Осматриваю засов ворот"), "perception");
        assert!(!medical_examination("Говорю: «осмотри мою рану»"));
    }

    #[test]
    fn harmless_gestures_need_no_roll() {
        for value in ["Бросаю шишку и пытаюсь поймать её ртом", "Поднимаю шишку с пола", "Встаю на стол и пою"] {
            let (.., risk) = skill_of(value).unwrap_or_else(|| panic!("нет прочтения: {value}"));
            assert_eq!(risk, "none", "{value}");
        }
    }

    #[test]
    fn speech_and_unknown_verbs_stay_unread() {
        // Глагол только в прямой речи — это слова героя.
        assert!(nearest_check_reading("Говорю Орену: «Я читал об этом в ваших книгах»").is_none());
        assert!(nearest_check_reading("Заканчиваю свой ход").is_none());
        // Отказ от действия — не действие: улика от «не читаю» не открывается.
        assert!(nearest_check_reading("Не читаю обгоревший журнал.").is_none());
        assert!(nearest_check_reading("Не буду нырять в это озеро").is_none());
        assert!(nearest_check_reading("В воду не лезу, но читаю надпись на камне").is_some_and(|reading| reading["skill"] == "investigation"));
        assert!(nearest_check_reading("Действую дальше").is_none());
        assert_eq!(nearest_check_reading("Тайком прячу письмо за пазуху").map(|reading| reading["source"].clone()), Some(json!(NEAREST_CHECK_SOURCE)));
    }
}
