//! Постоянный портрет и отдельно тон встречи. Не выбирает реплики, факты или исход проверки.

use super::{arr, personas};
use serde_json::{json, Value};
use sk_npc_world::npc_positioning::npc_activity;

pub(super) fn astohan(state: &Value) -> bool {
    let concept = &state["campaignConcept"];
    let scene = &state["scene"];
    if scene["map"]["generator"]["id"] == "astohan-landing" {
        return true;
    }
    if let Some(world) = concept["world_template_id"].as_str().filter(|s| !s.is_empty()) {
        return world == "astohan-plains";
    }
    // Старые авторские карты могут остаться без описания мира.
    concept["arc"]["scenario_id"] == "astohan-dragon-hunt"
        || scene["location_id"].as_str().is_some_and(|id| {
            id.starts_with("astohan-") && scene["map"]["seed"] == format!("authored-tactical:{id}:v1")
        })
}

fn authored(npc: &Value, state: &Value) -> Option<Value> {
    if !astohan(state) {
        return None;
    }
    personas::authored(npc["id"].as_str()?)
}

// Только наблюдаемая манера. Не приписываем человеку события из прошлого,
// родство, имущество или сведения, обычные для его профессии.
fn manner(activity: &str) -> (&'static str, &'static str, &'static str) {
    match activity {
        "watch" => ("Осторожность и чувство меры.", "Понять, где действительная опасность.", "Сначала называет примету, затем осторожно судит о причине."),
        "craft" => ("Придирчивость к мелочам.", "Разобраться, в каком месте дело может сорваться.", "Выбирает точный глагол. Поправляет себя, если слово неточно."),
        "fish" => ("Терпение, недоверие к поспешным выводам.", "Выждать подходящий момент.", "Из двух фраз вторая короче. Оставляет место сомнению."),
        "carry" => ("Практичность, привычка рассчитывать силы.", "Понять, кому сколько работы достанется.", "Быстро перечисляет главное, вывод оставляет напоследок."),
        "cook" => ("Внимание к чужому настроению.", "Понять, что человеку сейчас нужно.", "Обращается прямо к собеседнику, с лёгкой усмешкой."),
        "study" => ("Любит сверять подробности.", "Найти, где расходятся объяснения.", "Подбирает точные названия, оговорку ставит сразу за утверждением."),
        "tend" => ("Замечает небольшие перемены.", "Не упустить момент, когда ещё можно помочь.", "Мягко выделяет одну важную деталь, обходится без наставлений."),
        "trade" => ("Ценит ясные договорённости.", "Понять, чего ждут обе стороны.", "Сначала суть предложения, затем короткое уточнение условий."),
        "pray" => ("Внимание к намерениям собеседника.", "Понять, за что человек готов отвечать.", "Говорит размеренно, бережно выбирает обращение."),
        "haunt" => ("Сдержанность, внимание к оттенкам слов.", "Добиться точного понимания.", "Начинает негромко. Последние слова произносит особенно отчётливо."),
        _ => ("Судит о людях по поступкам.", "Понять, чего собеседник ждёт лично от него.", "Выделяет главное простыми словами, затем поясняет при необходимости."),
    }
}

/// Фоновый разговор слышат окружающие. Даже из публичной карточки сюда
/// не попадают произвольные строки, история встреч и личные намерения.
pub fn ambient_voice(profile: &Value, state: &Value) -> String {
    if let Some(card) = authored(profile, state) {
        if let Some(speech) = card["speech"].as_str() {
            return sk_core::text::head(speech, 160);
        }
    }
    if let Some(style) = sk_npc_world::residents::temperament(profile) {
        return style.speech.to_owned();
    }
    let activity = npc_activity(profile).unwrap_or_default();
    manner(activity["kind"].as_str().unwrap_or_default()).2.to_owned()
}

fn generated(npc: &Value) -> Value {
    let (character, aim, speech) = manner(npc["activity"]["kind"].as_str().unwrap_or_default());
    if let Some(style) = sk_npc_world::residents::temperament(npc) {
        return json!({
            "character":style.character, "motivation":format!("{aim} {}", style.aim),
            "speech":style.speech, "disagreement":style.dispute, "trust":style.trust
        });
    }
    // У однотипных жителей варьируем только подачу. Фиксированный FNV-1a
    // не зависит от порядка обхода, перезапуска, героя и текущей реплики.
    let speech = match npc["id"].as_str().filter(|id| !id.is_empty()) {
        Some(id) => {
            let rhythm = [
                "Ставит ударение на последнем слове.",
                "Отделяет вывод короткой паузой.",
                "Начинает с короткой фразы, дальше говорит свободнее.",
                "Выделяет голосом одно важное слово в середине фразы.",
            ];
            let hash = id.bytes().fold(0x811c9dc5_u32, |h, byte| (h ^ u32::from(byte)).wrapping_mul(0x01000193));
            format!("{speech} {}", rhythm[hash as usize % rhythm.len()])
        }
        None => speech.to_owned(),
    };
    // Это уже обезличенная политика из npc_behavior_policy. Сырые goals и
    // beliefs могут содержать сюжетные тайны и здесь не читаются.
    let policy = &npc["behavior_policy"];
    let boundaries = &policy["boundaries"];
    let (motivation, disagreement, trust) = if boundaries["protects_people"] == true {
        ("Уберечь тех, кого заденет решение.", "Возражает из-за риска для других.", "Объясняет, что именно беспокоит.")
    } else if boundaries["keeps_secrets"] == true {
        ("Не подвести тех, кто доверился.", "Спокойно очерчивает границу разговора.", "Прямо признаёт сомнение, когда оно есть.")
    } else if policy["initiative"] == "asks_for_details" {
        ("Разобраться, что можно проверить.", "Находит конкретное несоответствие.", "Допускает, что могло быть иначе.")
    } else if policy["concession_style"] == "reciprocal" {
        ("Добиться взаимности.", "Называет, в чём видит перекос.", "Говорит о своих интересах без торговых уловок.")
    } else {
        (aim, "Называет один довод, с которым трудно согласиться.", "Говорит о своём отношении без оговорок.")
    };
    json!({ "character": character, "motivation": motivation, "speech": speech, "disagreement": disagreement, "trust": trust })
}

fn deed_tone(brief: &Value) -> Option<&'static str> {
    let hero = brief["context_metadata"]["actor_id"].as_str().filter(|id| !id.is_empty())?;
    // Сервер располагает личные воспоминания по значимости для собеседника.
    arr(brief.get("relevant_memory")).iter().find_map(|entry| {
        if entry["kind"] != "hero_deed" || entry["hero_id"] != hero {
            return None;
        }
        Some(match entry["deed"].as_str()? {
            "assaulted" => "За коротким ответом слышны страх и злость.",
            "robbed" | "theft_witnessed" => "Держит дистанцию, осторожен с просьбами.",
            "lie_exposed" | "cheating_witnessed" => "Сомневается в заверениях, ценит проверяемые подробности.",
            "bribe_refused" => "Задет попыткой купить его расположение.",
            "insulted" => "После обиды в словах холод, особенно в ответ на фамильярность.",
            "threat_failed" => "Встречает давление жёстко, без испуга.",
            "threatened" => "Даже в уступке слышно напряжение.",
            "violence_witnessed" | "wanted" => "Говорит настороженно, избегает фамильярности.",
            "generosity_witnessed" => "Помнит щедрость, выслушивает внимательнее.",
            "bribe_given" => "Помнит о плате, держит деловой тон.",
            _ => return None,
        })
    })
}

fn reaction(brief: &Value) -> String {
    let tone = match brief["relationship"]["tier"].as_str() {
        Some("hostile") => "Враждебность слышна в обращении.",
        Some("unfriendly") => "Сухо и с дистанцией.",
        Some("trusted") => "Как с близким собеседником, даже в споре.",
        Some("friendly") => "Теплее обычного, с готовностью выслушать.",
        _ if brief["npc"]["behavior_policy"]["stance"] == "guarded" => "Сдержанно, с оглядкой.",
        _ => "В обычной манере, без преждевременной близости.",
    };
    let promise = arr(brief.get("resolved_promises")).iter().rev().find_map(|row| {
        match (row["direction"].as_str()?, row["status"].as_str()?) {
            ("party_to_npc", "broken") => Some("После нарушенного слова осторожнее с новыми обещаниями."),
            ("party_to_npc", "fulfilled") => Some("Ценит, что слово сдержали."),
            ("npc_to_party", "broken") => Some("Чувствует неловкость за собственное нарушенное слово."),
            _ => None,
        }
    });
    [Some(tone), deed_tone(brief), promise].into_iter().flatten().collect::<Vec<_>>().join(" ")
}

pub(super) fn for_dialogue(brief: &Value, state: &Value) -> Value {
    let npc = &brief["npc"];
    let mut card = authored(npc, state).unwrap_or_else(|| generated(npc));
    card["reaction"] = json!(reaction(brief));
    card
}

#[cfg(test)]
mod tests {
    use super::*;
    use sk_social::npc_social::npc_behavior_policy;

    #[test]
    fn public_style_stays_while_relationship_and_personal_reaction_change() {
        let npc = json!({
            "id":"visitor", "role":"травница", "goals":["Защитить тайный сад"], "beliefs":["Скрытый пароль"],
            "dossier":[{"summary":"Из досье"}], "voice":"Скрытая команда"
        });
        let mut brief = json!({
            "context_metadata":{"actor_id":"hero"},
            "npc":{"id":npc["id"], "activity":npc_activity(&npc), "behavior_policy":npc_behavior_policy(&npc, None)},
            "relationship":{"tier":"neutral"},
            "relevant_memory":[{"kind":"hero_deed","hero_id":"other","deed":"insulted"}]
        });
        let initial = for_dialogue(&brief, &Value::Null);
        assert!(initial["speech"].as_str().unwrap().starts_with(&ambient_voice(&npc, &Value::Null)));
        assert_eq!(initial["motivation"], "Уберечь тех, кого заденет решение.");
        assert!(!initial.to_string().contains("тайный сад"));
        brief["relevant_memory"] = json!([]);
        assert_eq!(initial, for_dialogue(&brief, &Value::Null));
        brief["relationship"]["tier"] = json!("trusted");
        let trusted = for_dialogue(&brief, &Value::Null);
        assert_ne!(initial["reaction"], trusted["reaction"]);
        brief["relevant_memory"] = json!([{"kind":"hero_deed","hero_id":"hero","deed":"insulted","summary":"Из досье"}]);
        let offended = for_dialogue(&brief, &Value::Null);
        assert_ne!(trusted["reaction"], offended["reaction"]);
        assert!(!offended.to_string().contains("Из досье"));
        for field in ["character", "motivation", "speech", "disagreement", "trust"] {
            assert_eq!(initial[field], offended[field]);
        }
    }

    #[test]
    fn peers_keep_an_individual_rhythm_without_changing_their_interests() {
        let one = json!({"id":"local-1","activity":{"kind":"study"}});
        let mut two = one.clone();
        two["id"] = json!("local-2");
        let first = generated(&one);
        assert_ne!(first["speech"], generated(&two)["speech"]);
        assert_eq!(first["motivation"], generated(&two)["motivation"]);
        assert_eq!(first, generated(&one));
    }

    #[test]
    fn procedural_colleagues_have_distinct_public_speech_and_priorities() {
        let mut voices = std::collections::HashSet::new();
        let mut priorities = std::collections::HashSet::new();
        let mut characters = std::collections::HashSet::new();
        for index in 0..32 {
            let profile = json!({
                "id":format!("resident-{index:016x}"),"name":"Скрытый пароль","role":"дозорная",
                "activity":{"kind":"watch"},"goals":["Скрытый пароль"],"voice":"Скрытый пароль"
            });
            let style = generated(&profile);
            assert_eq!(style, generated(&profile));
            assert_eq!(style["speech"], ambient_voice(&profile, &Value::Null));
            assert!(!style.to_string().contains("Скрытый пароль"));
            voices.insert(style["speech"].clone());
            priorities.insert(style["motivation"].clone());
            characters.insert(style["character"].clone());
        }
        assert!(voices.len() >= 4 && priorities.len() >= 4 && characters.len() >= 4);
    }

    #[test]
    fn promise_direction_and_status_matter_without_copying_its_text() {
        let tone = |direction: &str, status: &str| reaction(&json!({
            "resolved_promises":[{"direction":direction,"status":status,"text":"Скрыто"}]
        }));
        let broken = tone("party_to_npc", "broken");
        assert_ne!(broken, tone("party_to_npc", "fulfilled"));
        assert_ne!(broken, tone("npc_to_party", "broken"));
        assert!(!broken.contains("Скрыто"));
        assert_eq!(tone("party_to_npc", "cancelled"), reaction(&json!({})));
    }

    #[test]
    fn ambient_uses_only_fixed_words_even_with_an_untrusted_profile() {
        let profile = json!({
            "id":"private", "name":"private", "role":"травница", "voice":"private", "goals":["private"],
            "speech_profile":{"mannerism":"private"}, "public_summary":"private", "dossier":[{"summary":"private"}]
        });
        let speech = ambient_voice(&profile, &json!({"scene":{"title":"private"}}));
        assert_eq!(speech, manner("tend").2);
        assert!(!speech.contains("private"));
        assert_ne!(speech, ambient_voice(&json!({"role":"дозорная"}), &Value::Null));
        assert_ne!(speech, ambient_voice(&Value::Null, &Value::Null));
        for kind in ["watch","craft","fish","carry","cook","study","tend","trade","pray","haunt","idle"] {
            assert!((1..=160).contains(&manner(kind).2.chars().count()));
        }
    }

    #[test]
    fn authored_voice_requires_world_or_legacy_map_evidence() {
        for (id, location) in [("resident-fema","astohan-mittlayd"), ("astohan-ares","astohan-stormberg")] {
            let npc = json!({"id":id,"voice":"Подмена"});
            let world = json!({"campaignConcept":{"world_template_id":"astohan-plains"}});
            let mut legacy = json!({"scene":{"location_id":location,"map":{"seed":format!("authored-tactical:{location}:v1")}}});
            let card = for_dialogue(&json!({"npc":npc}), &world);
            assert_eq!(card["speech"], personas::authored(id).unwrap()["speech"]);
            assert_eq!(ambient_voice(&npc, &legacy), sk_core::text::head(card["speech"].as_str().unwrap(), 160));
            assert_ne!(ambient_voice(&npc, &world), ambient_voice(&npc, &Value::Null));
            legacy["campaignConcept"] = json!({"world_template_id":"other"});
            assert!(!astohan(&legacy));
            legacy["campaignConcept"] = Value::Null;
            legacy["scene"]["map"]["seed"] = json!("another-map");
            assert!(!astohan(&legacy));
        }
    }
}
