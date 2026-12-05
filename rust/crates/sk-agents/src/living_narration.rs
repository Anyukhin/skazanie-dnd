//! Живая речь рассказчика без модели.
//!
//! Серверный текст ([`crate::narrator::deterministic_narration`]) пересказывал
//! исход протоколом: «Проверка «Восприятие» завершилась успехом. Штормберг.
//! В сцене присутствуют Орен Фаль, Король Арес». Здесь — те же подтверждённые
//! сведения словами ведущего: что герой делает и чем это кончилось, кто рядом,
//! — и без повтора того, что уже звучало в последних ответах.
//!
//! Правила, на которых держится текст:
//!
//! * только подтверждённое: успех проверки без находки честно говорит, что
//!   нового не открылось, провал — что не вышло; чисел и названия навыка в
//!   тексте нет (бросок игрок видит карточкой);
//! * имя героя стоит в именительном падеже, глаголы — в настоящем времени:
//!   род героя серверу неизвестен;
//! * фразы не обещают того, чего правила не решали (никто не «уходит
//!   незамеченным навсегда»).
//!
//! Модуль Rust-only. Включает его сервер ([`crate::narrator::Narrator::with_living_voice`]);
//! без включения текст прежний — на нём стоят замороженные эталоны JS.

use sk_core::text;

/// Строка исхода проверки навыка: `None` — навык без своей фразы (тогда —
/// общая фраза по исходу).
fn skill_lines(skill: &str, success: bool) -> Option<[&'static str; 2]> {
    Some(match (skill, success) {
        ("perception", true) => [
            "{hero} осматривается и прислушивается — внимательно, без спешки. Чувства не подводят, но ничего нового пока не открывается.",
            "{hero} замирает и вбирает всё вокруг: звуки, тени, движение. Ничего не упущено — и ничего нового.",
        ],
        ("perception", false) => [
            "{hero} осматривается и прислушивается, но ничего определённого уловить не удаётся.",
            "{hero} старается ничего не упустить, и всё же внимание рассеивается: если здесь что-то есть, оно ускользает.",
        ],
        ("investigation", true) => [
            "{hero} обстоятельно перебирает детали одну за другой. Картина складывается ясная, но нового в ней пока нет.",
            "{hero} проверяет всё по порядку, ничего не пропуская. Ответ один: пока ничего сверх уже известного.",
        ],
        ("investigation", false) => ["{hero} перебирает детали, но они не желают складываться в целое.", "{hero} ищет закономерность и не находит: слишком мало зацепок, чтобы сделать вывод."],
        ("stealth", true) => ["{hero} движется бесшумно, держась теней; никто не оборачивается.", "{hero} ступает мягко и вовремя замирает — шаг остаётся неуслышанным."],
        ("stealth", false) => ["{hero} старается двигаться тихо, но шаг выходит громче, чем нужно.", "{hero} крадётся, но тишины не получается: шаг слышен."],
        ("athletics", true) => ["{hero} налегает всем весом — и сила берёт своё.", "{hero} напрягается, находит упор и справляется."],
        ("athletics", false) => ["{hero} напрягается изо всех сил, но этого оказывается мало.", "{hero} пробует взять силой — не поддаётся."],
        ("acrobatics", true) => ["{hero} проделывает это легко, почти играючи.", "{hero} ловит равновесие и движется точно, без единой заминки."],
        ("acrobatics", false) => ["{hero} теряет равновесие и едва удерживается на ногах.", "{hero} не рассчитывает движение: выходит неловко."],
        ("sleight-of-hand", true) => ["{hero} действует быстро и незаметно — руки делают своё дело.", "{hero} отвлекает взгляд одним жестом, а другим довершает начатое."],
        ("sleight-of-hand", false) => ["{hero} торопится, и движение выходит слишком заметным.", "{hero} пробует сделать это незаметно, но пальцы подводят."],
        ("arcana" | "history" | "religion" | "nature", true) => [
            "{hero} перебирает в памяти всё, что известно по этой части. Знания на месте — только нового они сейчас не подсказывают.",
            "{hero} припоминает прочитанное и слышанное. Память не подводит, но готового ответа в ней нет.",
        ],
        ("arcana" | "history" | "religion" | "nature", false) => ["{hero} роется в памяти, но нужное не всплывает.", "{hero} пытается припомнить хоть что-то подходящее — впустую."],
        ("medicine", true) => ["{hero} действует уверенно, со знанием дела.", "{hero} осматривает внимательно и спокойно: руки знают, что делать."],
        ("medicine", false) => ["{hero} пробует помочь, но уверенности в движениях нет.", "{hero} осматривает и хмурится: понять, в чём дело, не выходит."],
        ("survival", true) => ["{hero} читает местность, как раскрытую книгу, — но нового она пока не говорит.", "{hero} примечает ветер, землю и приметы. Всё читается ясно, но нового пока нет."],
        ("survival", false) => ["{hero} ищет следы и приметы, но местность молчит.", "{hero} пробует сориентироваться — приметы путаются."],
        ("animal-handling", true) => ["{hero} находит верный тон: ни резкого слова, ни резкого движения.", "{hero} держится спокойно и уверенно — так, как и нужно."],
        ("animal-handling", false) => ["{hero} пробует подступиться, но выходит неловко.", "{hero} берёт не тот тон, и это заметно."],
        ("insight", true) => ["{hero} наблюдает внимательно: жесты, паузы, взгляд. Зацепиться пока не за что.", "{hero} слушает не только слова, но и то, как они сказаны. Пока — ничего сверх сказанного."],
        ("insight", false) => ["{hero} вглядывается в собеседника, но прочесть его не удаётся.", "{hero} пытается уловить недосказанное — и не может решить, было ли оно."],
        ("persuasion" | "deception" | "intimidation" | "performance", true) => ["{hero} говорит уверенно, и слова ложатся как надо.", "{hero} находит верный тон — и держит его до конца."],
        ("persuasion" | "deception" | "intimidation" | "performance", false) => ["{hero} подбирает слова, но нужного впечатления они не производят.", "{hero} говорит — и чувствует, что слова идут мимо."],
        _ => return None,
    })
}

/// Исход проверки словами ведущего. `hero` — имя в именительном падеже.
pub fn check_line(skill: &str, success: bool, hero: &str, variant: usize) -> String {
    let lines = skill_lines(skill, success).unwrap_or(if success {
        ["{hero} берётся за дело — и оно удаётся.", "{hero} справляется: задуманное выходит как надо."]
    } else {
        ["{hero} пробует, но на этот раз не выходит.", "{hero} берётся за дело, и оно не даётся."]
    });
    lines[variant % 2].replace("{hero}", hero)
}

/// Кто рядом — одной фразой. Имён не больше двух, как у прежнего вступления.
pub fn people_line(names: &[String], variant: usize) -> String {
    match names {
        [] => String::new(),
        [one] => [format!("Рядом — {one}."), format!("Неподалёку {one}."), format!("{one} тоже здесь."), format!("Поблизости — {one}.")][variant % 4].clone(),
        [first, second, ..] => [
            format!("Рядом — {first} и {second}."),
            format!("Неподалёку {second} и {first}."),
            format!("{first} и {second} тоже здесь."),
            format!("Поблизости держатся {second} и {first}."),
        ][variant % 4]
            .clone(),
    }
}

/// Уже звучало в недавних ответах — дословно, без учёта регистра.
pub fn recently_said(recent: &[String], fragment: &str) -> bool {
    let needle = text::lower(text::trim(fragment));
    !needle.is_empty() && recent.iter().any(|entry| text::lower(entry).contains(&needle))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SKILLS: [&str; 18] = [
        "perception", "investigation", "stealth", "athletics", "acrobatics", "sleight-of-hand", "arcana", "history", "religion", "nature", "medicine", "survival", "animal-handling", "insight", "persuasion",
        "deception", "intimidation", "performance",
    ];

    #[test]
    fn every_skill_has_its_own_words_for_success_and_failure() {
        for skill in SKILLS {
            for success in [true, false] {
                for variant in 0..2 {
                    let line = check_line(skill, success, "Мирель", variant);
                    assert!(line.starts_with("Мирель "), "{skill}: {line}");
                    assert!(line.ends_with('.'), "{skill}: {line}");
                    // Без протокола, чисел и названия навыка.
                    assert!(!line.contains("Проверка") && !line.contains("успех") && !line.contains("неудач") && !line.chars().any(|ch| ch.is_ascii_digit()), "{skill}: {line}");
                    assert!(!line.contains("{hero}"), "{skill}: {line}");
                }
                assert_ne!(check_line(skill, success, "Мирель", 0), check_line(skill, success, "Мирель", 1), "{skill}");
            }
            assert_ne!(check_line(skill, true, "Мирель", 0), check_line(skill, false, "Мирель", 0), "{skill}");
        }
        // Незнакомый навык и чистая проверка характеристики — общая фраза.
        assert_eq!(check_line("", true, "Торн", 0), "Торн берётся за дело — и оно удаётся.");
        assert_eq!(check_line("unknown", false, "Торн", 1), "Торн берётся за дело, и оно не даётся.");
    }

    #[test]
    fn lines_do_not_hit_the_dead_end_patterns_of_the_playthrough_stand() {
        // `DEAD_END` в `eval/astohan-playthrough.mjs`.
        let dead_end = ["действие недоступно", "зацепки нет", "пока ничего не меняется", "не понял", "не удалось понять", "ничего не происходит", "сначала уточните"];
        for skill in SKILLS.iter().copied().chain(["", "unknown"]) {
            for success in [true, false] {
                for variant in 0..2 {
                    let line = text::lower(&check_line(skill, success, "Мирель", variant));
                    for pattern in dead_end {
                        assert!(!line.contains(pattern), "{skill}: «{line}» похоже на тупик «{pattern}»");
                    }
                }
            }
        }
    }

    #[test]
    fn people_line_names_whoever_is_near() {
        let two = vec!["Король Арес".to_string(), "Орен Фаль".to_string()];
        assert_eq!(people_line(&two, 0), "Рядом — Король Арес и Орен Фаль.");
        assert_eq!(people_line(&two, 3), "Поблизости держатся Орен Фаль и Король Арес.");
        assert_eq!(people_line(&two[..1], 2), "Король Арес тоже здесь.");
        assert_eq!(people_line(&[], 1), "");
        for variant in 0..4 {
            let line = people_line(&two, variant);
            assert!(!line.contains("присутств") && !line.contains("В сцене") && !line.contains("Здесь есть"), "{line}");
        }
    }

    #[test]
    fn recently_said_matches_whole_fragments_without_case() {
        let recent = vec!["Штормберг. Короткое эхо шагов.".to_string()];
        assert!(recently_said(&recent, "короткое эхо шагов"));
        assert!(recently_said(&recent, " Штормберг "));
        assert!(!recently_said(&recent, "Серая пелена тумана"));
        assert!(!recently_said(&recent, ""));
    }
}
