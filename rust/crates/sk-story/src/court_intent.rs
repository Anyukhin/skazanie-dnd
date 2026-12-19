//! Речевые поступки при дворе. Слова только называют вариант разговора
//! или предлагают отряду голосование. Доступность и последствия решают правила.

use sk_core::{re, text};

fn normalized(message: &str) -> String {
    text::lower(&text::squash_spaces(message.trim())).replace('ё', "е")
}

/// Отказ от общего задания — только явное предложение отряду. Нельзя
/// распространить личные слова или реплику в окне разговора на всех.
pub fn proposes_abandonment(message: &str) -> bool {
    text::test(
        re!(r"^(?:(?:мы|всем отрядом|мы всем отрядом) )?(?:(?:отказываемся|предлагаю отказаться) от (?:поручения|задания) (?:короля(?: ареса)?|ареса|короны)|(?:бросаем|предлагаю бросить) (?:поручение|задание) (?:короля(?: ареса)?|ареса|короны))[.!…]*$", "u"),
        &normalized(message),
    )
}

/// Вопрос после заявления («…Вы готовы выступить свидетелем?») его не
/// отменяет. Вопрос, цитату или условие вместо заявления не исполняем.
pub fn court_option(npc_id: &str, message: &str) -> Option<&'static str> {
    if !matches!(npc_id, "astohan-ares" | "astohan-ivara") {
        return None;
    }
    let words = normalized(message);
    if words.contains(['«', '»', '"', '“', '”']) || text::test(re!(r"(?<!\p{L})(?:если|бы|либо|иначе|или|пока|когда)(?!\p{L})", "u"), &words) {
        return None;
    }
    let mut selected = None;
    for sentence in words.split_inclusive(['.', '!', '?', '…']) {
        let statement = sentence.trim().trim_end_matches(['.', '!', '…']);
        if statement.ends_with('?') || text::test(re!(r"(?<!\p{L})ли(?!\p{L})", "u"), statement) {
            continue;
        }
        let lead = statement.strip_prefix("я ").or_else(|| statement.strip_prefix("мы ")).unwrap_or(statement);
        let lead = lead.strip_prefix("тоже ").unwrap_or(lead);
        let option = if npc_id == "astohan-ares" && !words.contains('?') && matches!(lead, "берем кошель" | "беру кошель" | "возьмем кошель" | "возьму кошель") {
            "purse"
        } else if npc_id == "astohan-ares" && text::test(
            re!(r"^(?:отказыва(?:юсь|емся) от (?:(?:вашего|этого|королевского|вашей|королевской) )?(?:службы|поручения|задания)(?: (?:королю|короне|аресу|короля(?: ареса)?|ареса|короны))?(?:$| и |,)|(?:отказыва(?:юсь|емся)|не (?:буду|будем|стану|станем)) служить (?:вам|королю(?: аресу)?|короне|аресу)(?:$| и |,)|служить (?:вам|королю(?: аресу)?|короне|аресу) не (?:буду|будем|стану|станем)$)", "u"), lead,
        ) {
            "refuse-service"
        } else if npc_id == "astohan-ares" && text::test(
            re!(r"^(?:приношу (?:вам )?(?:свои )?извинения|прошу (?:у вас )?прощения|извиняюсь|прошу простить меня|предлагаю примирение)(?: за .+)?$", "u"), lead,
        ) {
            "reconcile"
        } else if text::test(
            re!(r"^(?:(?:публично |при всех |при всем дворе |открыто )?обвиня(?:ю|ем) (?:короля(?: ареса)?|ареса) (?:во? |публично во? )|требу(?:ю|ем) публичного (?:признания|расследования)(?:$| ))", "u"), lead,
        ) || (npc_id == "astohan-ares" && text::test(
            re!(r"^(?:публично |при всех |при всем дворе |открыто )?обвиня(?:ю|ем) (?:вас|тебя) во? ", "u"), lead,
        )) {
            "accuse"
        } else {
            continue;
        };
        if selected.is_some_and(|earlier| earlier != option) {
            return None;
        }
        selected = Some(option);
    }
    selected
}

/// Вне окна разговора герой может сразу назвать адресата поступка.
/// Должность и имя сверяются с видимыми собеседниками, чужое имя или
/// неоднозначная должность не должны выбирать первого из них.
pub fn addressed_deed(message: &str, visible_state: &serde_json::Value) -> Option<(String, String)> {
    let words = normalized(message);
    if !text::test(re!(r"(?<!\p{L})(?:ареса|аресу|королю|короля|короне)(?!\p{L})", "u"), &words) {
        return None;
    }
    let option = court_option("astohan-ares", message)?;
    if !matches!(option, "refuse-service" | "accuse") {
        return None;
    }
    let name = if words.contains("арес") { "Арес" } else { "король" };
    let candidates = crate::intent_parser::resolve_present_social_actors(Some(&serde_json::Value::from(name)), Some(visible_state));
    if let [candidate] = candidates.as_slice() {
        if candidate["id"] == "astohan-ares" {
            return Some(("astohan-ares".into(), message.into()));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proposals_are_separate_from_personal_refusals() {
        let king = "astohan-ares";
        assert!(proposes_abandonment("Мы отказываемся от поручения короля Ареса!"));
        for words in ["Я отказываюсь от поручения Ареса", "Отказываемся от поручения Ареса?", "А если откажемся от поручения короля?", "Мы не отказываемся от задания Ареса"] {
            assert!(!proposes_abandonment(words), "{words}");
        }
        assert_eq!(court_option(king, "Я тоже отказываюсь от службы и не возьму ваших денег."), Some("refuse-service"));
        assert_eq!(court_option(king, "Мы отказываемся от вашего поручения. Служить короне не будем."), Some("refuse-service"));
        assert_eq!(court_option(king, "Я отказываюсь служить королю Аресу. Не беру кошель и не принимаю поручение"), Some("refuse-service"));
        assert_eq!(court_option(king, "Я отказываюсь служить королю Аресу, пока он не ответит"), None);
        assert_eq!(court_option(king, "Прошу прощения за свои слова."), Some("reconcile"));
        assert_eq!(court_option(king, "Берём кошель."), Some("purse"));
        assert_eq!(court_option(king, "При всём дворе обвиняю вас в сокрытии правды! Требую публичного признания."), Some("accuse"));
        assert_eq!(court_option("astohan-ivara", "Я требую публичного расследования. Арес солгал нам о Вулканисе. Вы готовы выступить свидетелем?"), Some("accuse"));
        for words in ["Арес солгал", "Если я отказываюсь от службы, то что?", "Я не отказываюсь от службы", "Я отказываюсь от службы?", "Что, если я обвиняю вас во лжи?", "Говорю о словах «прошу прощения»", "Требую публичного признания?", "Отказываюсь от службы. Прошу прощения."] {
            assert_eq!(court_option(king, words), None, "{words}");
        }
    }
}
