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
    assert!(dialogue_stance_for(&state, "astohan-lars", "А если мы заключим с драконом договор?").is_none());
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

/// Позиции маршала Ивары, архивиста Орена и Миры (5 декабря 2026): тема
/// узнаёт сделку, о которой с ними договариваются по сюжету, и не путает
/// одну позицию с другой.
#[test]
fn ivara_oren_and_mira_have_their_own_stances() {
    let mut state = astohan();
    state["social"]["npcs"].as_array_mut().unwrap().extend([
        json!({ "id": "astohan-oren", "name": "Орен Фаль", "role": "хранитель Архива Сломанного Клыка", "location": "Штормберг", "available": true }),
        json!({ "id": "astohan-mira", "name": "Мира Венн", "role": "посланница Редстоуновки", "location": "Штормберг", "available": true }),
    ]);
    for (npc, id, message) in [
        ("astohan-ivara", "garrison", "согласится ли она выпустить гарнизон за стены ночью"),
        ("astohan-ivara", "garrison", "Маршал, согласитесь ли вы дать нам два десятка лучников?"),
        ("astohan-ivara", "truce", "Маршал, а если мы договоримся с драконом миром?"),
        ("astohan-ivara", "truce", "Вас устроит, если Саргат уйдёт с равнин без боя?"),
        ("astohan-oren", "archive-loan", "позволит ли он вынести летопись из архива"),
        ("astohan-oren", "archive-loan", "А если мы возьмём журнал похода на пару дней?"),
        ("astohan-oren", "testimony", "Согласитесь ли вы свидетельствовать перед королём?"),
        ("astohan-oren", "found-document", "А если мы найдём пропавшую страницу и принесём её вам?"),
        ("astohan-mira", "informant", "А если мы пообещаем не выдавать доносчика страже?"),
        ("astohan-mira", "informant", "Предлагаю сделку: вы называете осведомителя, а мы бережём вашу деревню"),
        ("astohan-mira", "together", "А если мы проводим вас до Редстоуновки?"),
        ("astohan-mira", "together", "Предлагаю поехать в Редстоуновку вместе"),
    ] {
        let stance = dialogue_stance_for(&state, npc, message).unwrap_or_else(|| panic!("позиция: {npc}: {message}"));
        assert_eq!(stance.id, id, "{npc}: {message}");
        assert!(stance.again.as_deref().is_some_and(|again| !again.is_empty() && again != stance.reply), "{npc}.{id}: короткий повтор");
    }
    for (npc, message) in [
        ("astohan-ivara", "Сколько у нас времени до нового налёта?"),
        ("astohan-oren", "Что за знаки оставляет дракон?"),
        ("astohan-oren", "А если мы заключим с драконом договор?"),
        ("astohan-mira", "Что происходит в Редстоуновке?"),
        ("astohan-mira", "Что если Редстоуновка приютит беженцев с заставы?"),
    ] {
        assert!(dialogue_stance_for(&state, npc, message).is_none(), "{npc}: {message}");
    }
}

#[test]
fn a_broken_stance_reprise_stops_the_catalog() {
    let blank = broken(|raw| raw["stances"]["astohan-ivara"][0]["again"] = json!(""));
    assert!(blank.contains("повтор позиции"), "{blank}");
    let number = broken(|raw| raw["stances"]["astohan-ivara"][0]["again"] = json!(7));
    assert!(number.contains("повтор позиции"), "{number}");
    let same = broken(|raw| raw["stances"]["astohan-mira"][1]["again"] = raw["stances"]["astohan-mira"][1]["reply"].clone());
    assert!(same.contains("совпадает с ответом"), "{same}");
    // Без повтора позиция по-прежнему допустима.
    assert_eq!(broken(|raw| { raw["stances"]["astohan-oren"][0].as_object_mut().unwrap().remove("again"); }), "");
}
