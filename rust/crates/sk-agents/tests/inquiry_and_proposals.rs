//! Разбор 4 декабря 2026: три вида заявок, которые без модели уходили не туда.
//!
//! - Цель-выяснение у действия с предметом («подношу к свету и проверяю,
//!   вскрывали ли их») — проверка навыка, а не переспрос цели; исход говорит о
//!   названном, а не подменяет ответ уликой о другом.
//! - Предложение или вопрос о будущем решении собеседника («устроит ли вас мир
//!   с драконом») — не вопрос о прошлом и не о сведениях.
//! - Заявка-воспоминание записи сцены не открывает, книжное знание — открывает.

use serde_json::{json, Value};
use sk_agents::free_action_adjudication::interpret_free_action;
use sk_agents::free_action_outcomes::{record_request, RecordRequest};
use sk_agents::nearest_check::{inquiry_answered, inquiry_check_reading, inquiry_goal, inquiry_question, inspected_object, nearest_check_reading, refine_pattern_reading, unanswered_inquiry_detail};
use sk_agents::npc_social_controller::{asks_own_decision, proposes_future};

fn skill(reading: &Value) -> String {
    reading["skill"].as_str().unwrap_or_default().replace('_', "-")
}

#[test]
fn inquiry_goal_reads_the_class_not_the_phrase() {
    for phrase in [
        "Подношу донесения к свету и проверяю, вскрывали ли их",
        "Беру донесения, подношу печати к свету: хочу понять, вскрывали ли их до нас",
        "Провожу пальцем по краю печати, проверяя, не подделана ли она",
        "Нюхаю вино в кубке: хочу понять, не отравлено ли оно",
        "Подношу карту к свече, чтобы понять, не стёрты ли на ней пометки",
        "Поднимаю кубок к окну и смотрю, нет ли в вине осадка",
        "Трогаю пепел в жаровне, чтобы узнать, давно ли её погасили",
        "Кручу в руках ключ, чтобы понять, что он отпирает",
    ] {
        assert!(inquiry_goal(phrase), "{phrase}");
        let reading = inquiry_check_reading(phrase).unwrap_or_else(|| panic!("проверка: {phrase}"));
        assert!(["investigation", "perception", "medicine"].contains(&skill(&reading).as_str()), "{phrase}: {}", skill(&reading));
        assert_eq!(reading["risk"], "minor", "{phrase}: неочевидное — за броском");
        assert!(nearest_check_reading(phrase).is_some(), "{phrase}: вторая таблица отвечает проверкой");
    }
    // Чувство — Внимательность, остальное — Расследование.
    assert_eq!(skill(&inquiry_check_reading("Нюхаю вино в кубке: хочу понять, не отравлено ли оно").unwrap()), "perception");
    assert_eq!(skill(&inquiry_check_reading("Подношу донесения к свету и проверяю, вскрывали ли их").unwrap()), "investigation");
    assert_eq!(skill(&inquiry_check_reading("Поднимаю кубок к окну и смотрю, нет ли в вине осадка").unwrap()), "perception");
}

#[test]
fn no_inquiry_without_a_question_a_negation_or_inside_speech() {
    for phrase in [
        "Подношу донесения к свету",
        "Делаю что-нибудь",
        "Не буду проверять, вскрывали ли их",
        "Узнаю у Ивары, вскрывали ли донесения",
        "Говорю: «проверю, вскрывали ли их»",
        "Проверяю снаряжение",
        // Голый глагол без действия до него — прежняя таблица или переспрос.
        "Я проверяю сколько детей у меня в инвентаре",
        "Хочу понять, что здесь произошло",
        "Смотрим на дверь — выйдет ли кто-нибудь?",
        // Ожидание события — время и наблюдение, а не выяснение (эталоны o1, o2).
        "Ждём темноты в укрытии и смотрим на дверь — выйдет ли кто-нибудь?",
    ] {
        assert!(!inquiry_goal(phrase), "{phrase}");
        assert!(inquiry_check_reading(phrase).is_none(), "{phrase}");
    }
}

#[test]
fn inquiry_question_is_the_players_own_clause() {
    assert_eq!(inquiry_question("Подношу донесения к свету и проверяю, вскрывали ли их").as_deref(), Some("вскрывали ли их"));
    // Вопрос — после «понять», а не после «нюхаю».
    assert_eq!(inquiry_question("Нюхаю вино в кубке: хочу понять, не отравлено ли оно").as_deref(), Some("не отравлено ли оно"));
    assert_eq!(inquiry_question("Осматриваю печати на донесениях — их вскрывали?").as_deref(), Some("их вскрывали"));
    assert_eq!(inquiry_question("Осматриваю печати на донесениях"), None);
    assert_eq!(inquiry_question("Делаю что-нибудь"), None);
}

#[test]
fn a_finding_answers_only_when_it_speaks_of_the_asked() {
    let gate = "В донесении о Пепельной заставе сказано, что ворота открыли изнутри, а следы когтей начинаются уже за стенами.";
    assert!(!inquiry_answered("их вскрывали", gate), "улика о воротах не говорит, вскрывали ли печати");
    assert!(inquiry_answered("вскрывали ли их", "Печать вскрывали и залили заново: воск двух цветов."));
    assert!(!inquiry_answered("не отравлено ли оно", "Вино пахнет кислым деревом."));
}

#[test]
fn a_noun_alone_does_not_make_an_inquiry_athletic() {
    // Первая таблица видит в «жаровне» опрокидывание; силы в заявке нет.
    let phrase = "Трогаю пепел в жаровне, чтобы узнать, давно ли её погасили";
    let first = interpret_free_action(phrase);
    let refined = refine_pattern_reading(phrase, first.clone());
    if skill(&first) == "athletics" {
        assert_eq!(skill(&refined), "investigation", "{refined}");
    }
    assert_ne!(skill(&refined), "athletics");
    // Сила названа — Атлетика остаётся.
    let shove = "Опрокидываю жаровню, чтобы узнать, есть ли под ней тайник";
    let shove_reading = refine_pattern_reading(shove, interpret_free_action(shove));
    assert_eq!(skill(&shove_reading), skill(&interpret_free_action(shove)), "силовой глагол — прежнее прочтение");
}

#[test]
fn recollection_opens_no_scene_record_but_book_knowledge_does() {
    let history = json!({ "skill": "history" });
    assert_eq!(record_request("Вспоминаю, зачем Арес позвал нас в галерею", &history), None);
    assert_eq!(record_request("Напоминаю себе, что поручил нам король", &history), None);
    assert_eq!(record_request("Вспоминаю, что я читал о красных драконах", &json!({ "skill": "arcana" })), Some(RecordRequest::Recall));
    // Осмотр с воспоминанием — всё ещё осмотр.
    assert_eq!(record_request("Осматриваю зал и вспоминаю, был ли я здесь", &json!({ "skill": "investigation" })), Some(RecordRequest::Search));
}

#[test]
fn proposals_about_the_future_are_their_own_kind() {
    for phrase in [
        "Спрашиваю Ареса, устроит ли его перемирие с драконом вместо его головы",
        "Ваше величество, а если мы принесём не голову дракона, а перемирие с ним — вас это устроит?",
        "Предлагаю Аресу перемирие с Саргатом",
        "Уточняю у маршала Ивары, согласится ли она выпустить гарнизон за стены ночью",
        "Спрашиваю Орена Фаля, позволит ли он вынести летопись из архива",
        "Спрашиваю Миру Венн, что если Редстоуновка приютит беженцев с заставы",
    ] {
        assert!(proposes_future(phrase), "{phrase}");
        assert!(asks_own_decision(phrase), "{phrase}");
    }
    // Вопрос о прошлом и о сведениях — не предложение.
    for phrase in ["Что было на Пепельной заставе?", "Почему вы отводите взгляд при имени Вулканиса?", "Не могли бы вы рассказать о заставе?", "Кто впустил дракона?"] {
        assert!(!proposes_future(phrase), "{phrase}");
    }
    // Мнение — своё решение, но после сведений.
    assert!(!proposes_future("Что вы думаете о Саргате?"));
    assert!(asks_own_decision("Что вы думаете о Саргате?"));
    // Слова в кавычках — чужая речь.
    assert!(!proposes_future("Пересказываю: «а если дракон согласится»"));
}

/// Пункт 3 дополнения: «Осматриваю печати на донесениях» получил улику о
/// воротах заставы и ни слова о печатях. Находка, где главное слово предмета
/// не звучит, идёт после фразы о самом предмете.
#[test]
fn an_inspection_speaks_of_its_object_before_an_incidental_find() {
    assert_eq!(inspected_object("Осматриваю печати на донесениях"), Some(("печати на донесениях".to_string(), "печати".to_string())));
    assert_eq!(inspected_object("Внимательно осматриваю ворота заставы").map(|(_, head)| head).as_deref(), Some("ворота"));
    for place in ["Осматриваю зал", "Осматриваюсь", "Осматриваю всё вокруг", "Подношу донесения к свету"] {
        assert_eq!(inspected_object(place), None, "{place}");
    }
    let gate = vec!["В донесении о Пепельной заставе сказано, что ворота открыли изнутри, а следы когтей начинаются уже за стенами: дракона кто-то впустил.".to_string()];
    let seals = unanswered_inquiry_detail("Борен", "Осматриваю печати на донесениях", &gate).expect("о печатях в находке ни слова");
    assert_eq!(seals, "Борен осматривает печати на донесениях, но ничего определённого о самом предмете не находит. Зато попутно замечает другое.");
    // Находка о названном — ответ сам по себе, без приставки.
    assert_eq!(unanswered_inquiry_detail("Борен", "Осматриваю ворота заставы", &gate), None);
    assert_eq!(unanswered_inquiry_detail("Борен", "Осматриваю зал", &gate), None);
    // Предмет — до союза; основа без окончания («корму» — «корме»).
    assert_eq!(inspected_object("Осматриваю корму и ищу метку владельца").map(|(object, _)| object).as_deref(), Some("корму"));
    let stern = vec!["На корме выжжена чайка с перебитым крылом — знак артели Ворониных.".to_string()];
    assert_eq!(unanswered_inquiry_detail("Ада", "Осматриваю корму и ищу метку владельца", &stern), None);
    assert_eq!(unanswered_inquiry_detail("Борен", "Осматриваю печати на донесениях", &[]), None, "без находки — прежний исход");
    // Вопрос заявки старше предмета.
    assert!(unanswered_inquiry_detail("Борен", "Осматриваю печати на донесениях — их вскрывали?", &gate).unwrap().contains("«их вскрывали»"));
}

#[test]
fn report_recall_uses_only_the_readers_sources_and_only_for_reading() {
    use sk_agents::player_request_router::{answer_known_lore, KnownLoreOptions};

    let mut state = json!({
        "campaignConcept": { "arc": {
            "version": "skazanie:scenario-arc-v1", "scenario_id": "astohan-dragon-hunt", "scenario_version": 1
        }},
        "scene": { "location_id": "astohan-stormberg" },
        "worldMemory": {
            "facts": [{
                "id": "fact:report", "subject_id": "location:stormberg", "predicate": "gm_secret",
                "object": json!({ "topic": "донесение о сожжённой Пепельной заставе" }).to_string(),
                "summary": "В караульном листе отмечен поднятый засов.", "visibility": "gm_only", "status": "active"
            }],
            "knowledge_revealed": [{ "id": "knowledge:one", "fact_id": "fact:report", "hero_id": "first" }]
        }
    });
    let question = "Изучаю донесение о сожжённой Пепельной заставе: кто открыл ворота и откуда начинаются следы когтей?";
    let read = |state: &Value, id: &str, phrase: &str| {
        let options = KnownLoreOptions { viewer: Some(json!({ "playerId": id, "isAdmin": true })), actor_id: None };
        answer_known_lore(phrase, state, &options).filter(|reply| reply["model"] == "known-ash-report")
    };
    assert!(read(&state, "second", question).is_none());
    let first = read(&state, "first", question).expect("получатель донесения знает его содержание");
    assert!(first["narration"].as_str().unwrap().contains("караульном листе"));
    assert_eq!(first["turn_consumed"], false);

    state["worldMemory"]["facts"].as_array_mut().unwrap().push(json!({
        "id": "fact:gate", "subject_id": "location:ash", "predicate": "discovery",
        "summary": "В пепле у ворот виден след.", "visibility": "party", "status": "active",
        "supersedes_fact_id": "fact:secret:scenario:astohan-dragon-hunt:ash-gate"
    }));
    let second = read(&state, "second", question).expect("найденный отрядом след открыт обоим");
    let report = second["narration"].as_str().unwrap();
    assert!(report.contains("В пепле") && !report.contains("караульном листе"), "{report}");
    assert_eq!(read(&state, "first", question), Some(first));
    for action in [
        "Изучаю донесение о Пепельной заставе: вскрывали ли печать?",
        "Изучаю донесение о Пепельной заставе: кто открыл ворота и не подделана ли подпись?",
        "Изучаю донесение о Пепельной заставе: кто открыл ворота? Прячу лист в сумку.",
        "Изучаю дорожную карту: кто открыл ворота?",
    ] {
        assert!(read(&state, "first", action).is_none(), "{action}");
    }
    state["scene"]["location_id"] = json!("astohan-ash-watch");
    assert!(read(&state, "first", question).is_none());
    state["scene"]["location_id"] = json!("astohan-stormberg");
    state["campaignConcept"]["arc"]["scenario_id"] = json!("another-scenario");
    assert!(read(&state, "first", question).is_none());
}
