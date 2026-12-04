//! Разбор 4 декабря 2026, класс B: вопрос, условие или предложение названному
//! собеседнику косвенной речью («спрашиваю Ареса, устроит ли…»).
//!
//! - Косвенное обращение называет присутствующего собеседника и реплику
//!   (`indirect_dialogue_speech`), разбор намерения — разговор с ним.
//! - Позиция собеседника по теме (`stances` каталога диалогов) отвечает на
//!   предложение его словами; каталог с битой позицией не загружается.

use serde_json::{json, Value};
use sk_story::campaign_dialogues::{dialogue_stance_for, parse_dialogue_catalog, DIALOGUES_FILE};
use sk_story::intent_parser::{indirect_dialogue_speech, parse_intent};

const CATALOG: &str = include_str!("../../../../data/campaign-dialogues-v1.json");

fn astohan() -> Value {
    json!({
        "campaignConcept": { "arc": { "version": "skazanie:scenario-arc-v1", "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } },
        "scene": { "location": "Штормберг" },
        "social": { "npcs": [
            { "id": "astohan-ares", "name": "Король Арес", "role": "король Валедора", "location": "Штормберг", "available": true },
            { "id": "astohan-ivara", "name": "Маршал Ивара Тейн", "role": "командующая гарнизоном", "location": "Штормберг", "available": true },
            { "id": "astohan-lars", "name": "Ларс", "role": "перевозчик", "location": "Митглайд", "available": true },
        ] },
    })
}

#[test]
fn indirect_address_names_the_present_partner() {
    let state = astohan();
    let (npc, said) = indirect_dialogue_speech("Спрашиваю Ареса, устроит ли его перемирие с драконом", &state).expect("Арес");
    assert_eq!(npc, "astohan-ares");
    assert_eq!(said, "устроит ли его перемирие с драконом");
    let (npc, said) = indirect_dialogue_speech("Уточняю у маршала Ивары, согласится ли она выпустить гарнизон", &state).expect("Ивара");
    assert_eq!(npc, "astohan-ivara");
    assert_eq!(said, "согласится ли она выпустить гарнизон");
    // Нет адресата, адресат не здесь, адресата нет вовсе — не обращение.
    assert_eq!(indirect_dialogue_speech("Спрашиваю, устроит ли кого-нибудь перемирие", &state), None);
    assert_eq!(indirect_dialogue_speech("Спрашиваю Ларса, кому он светит плошкой", &state), None);
    assert_eq!(indirect_dialogue_speech("Спрашиваю", &state), None);

    let intent = parse_intent(Some(&json!("Спрашиваю короля, согласится ли он на мир с драконом")), Some(&json!("hero")), Some(&state));
    assert_eq!(intent["intent"], "social", "{intent}");
    assert_eq!(intent["targets"], json!(["astohan-ares"]), "{intent}");
}

#[test]
fn ares_answers_a_truce_proposal_from_his_stance() {
    let state = astohan();
    for message in [
        "устроит ли его перемирие с драконом вместо его головы",
        "Арес, а если мы заключим с драконом договор?",
        "Ваше величество, а если дракон уйдёт с равнин без боя — вас это устроит?",
        "Предлагаю перемирие с Саргатом",
    ] {
        let stance = dialogue_stance_for(&state, "astohan-ares", message).unwrap_or_else(|| panic!("позиция: {message}"));
        assert_eq!(stance.id, "truce");
        assert!(stance.reply.contains("тишина на юге"), "{}", stance.reply);
    }
    // Не о мире с драконом, не тот собеседник, не сценарий — позиции нет.
    assert!(dialogue_stance_for(&state, "astohan-ares", "Что было на Пепельной заставе?").is_none());
    assert!(dialogue_stance_for(&state, "astohan-ares", "Спрашиваю Миру о дороге в Митглайд").is_none(), "«Мира» — не «мир»");
    assert!(dialogue_stance_for(&state, "astohan-ivara", "А если мы заключим с драконом договор?").is_none());
    assert!(dialogue_stance_for(&json!({}), "astohan-ares", "А если мы заключим с драконом договор?").is_none());
}

fn broken(edit: impl FnOnce(&mut Value)) -> String {
    let mut raw: Value = serde_json::from_str(CATALOG).expect("каталог — JSON");
    edit(&mut raw);
    match parse_dialogue_catalog(&raw.to_string()) {
        Ok(_) => String::new(),
        Err(error) => error.to_string(),
    }
}

#[test]
fn a_broken_stance_stops_the_catalog() {
    assert!(parse_dialogue_catalog(CATALOG).is_ok(), "настоящий каталог проходит проверку");
    let unknown = broken(|raw| raw["stances"]["astohan-nobody"] = raw["stances"]["astohan-ares"].clone());
    assert!(unknown.contains(DIALOGUES_FILE) && unknown.contains("нет такого диалога"), "{unknown}");
    let empty = broken(|raw| raw["stances"]["astohan-ares"][0]["reply"] = json!(""));
    assert!(empty.contains("нет ответа"), "{empty}");
    let latin = broken(|raw| raw["stances"]["astohan-ares"][0]["topic"][1] = json!(["dragon"]));
    assert!(latin.contains("русских букв"), "{latin}");
    let twice = broken(|raw| {
        let first = raw["stances"]["astohan-ares"][0].clone();
        raw["stances"]["astohan-ares"].as_array_mut().unwrap().push(first);
    });
    assert!(twice.contains("id позиции"), "{twice}");
}
