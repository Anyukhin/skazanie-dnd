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
fn affirmed(pattern: &Regex, value: &str) -> bool {
    let negation = re!(r"(?<![\p{L}\p{M}])(?:не|ни)\s+(?:(?:буду|будем|стану|станем|хочу|хотим|собираюсь|собираемся|намерен\p{L}*)\s+)?$", "iu");
    pattern.find_iter(value).filter_map(Result::ok).any(|found| !text::test(negation, &value[..found.start()]))
}

/// Прочтение по второй таблице; `None` — глагол не узнан и здесь.
pub fn nearest_check_reading(value_text: &str) -> Option<Value> {
    let value = clean(value_text, 1_000);
    // Слова в кавычках — речь героя, а не его действие.
    let narrated = text::replace_all(re!(r#"«[^»]*»|"[^"]*"|“[^”]*”|„[^“”]*[“”]"#, "gu"), &value, " ");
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
pub fn refine_pattern_reading(value_text: &str, reading: Value) -> Value {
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
            return Some(if names.is_empty() {
                "Эти слова некому услышать: рядом никого, кто бы ответил. Попытка ничего не расходует.".to_string()
            } else {
                format!("Того, к кому обращены эти слова, рядом нет. Здесь можно поговорить: {}. Попытка ничего не расходует.", names.join(", "))
            });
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
