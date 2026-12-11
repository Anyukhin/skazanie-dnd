//! Позиции собеседников «Асстоханских равнин» (`stances` каталога диалогов,
//! 5 декабря 2026): предложение или вопрос о будущем решении маршалу Иваре,
//! архивисту Орену и Мире получает ответ их словами, а не «назовите, чего вы
//! хотите». Позиция молчит на вопрос о прошлом, на посторонний вопрос и при
//! броске навыка; уже сказанную позицию собеседник повторяет коротко, а не
//! слово в слово.

use std::future::Future;
use std::sync::Arc;
use std::task::{Context, Poll, Wake, Waker};

use serde_json::{json, Value};
use sk_agents::npc_social_controller::NpcSocialController;

struct ThreadWaker(std::thread::Thread);

impl Wake for ThreadWaker {
    fn wake(self: Arc<Self>) {
        self.0.unpark();
    }
}

fn block_on<F: Future>(future: F) -> F::Output {
    let mut future = Box::pin(future);
    let waker = Waker::from(Arc::new(ThreadWaker(std::thread::current())));
    let mut context = Context::from_waker(&waker);
    loop {
        if let Poll::Ready(value) = future.as_mut().poll(&mut context) {
            return value;
        }
        std::thread::park();
    }
}

fn astohan(conversations: Value) -> Value {
    json!({
        "campaignConcept": { "arc": { "version": "skazanie:scenario-arc-v1", "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } },
        "scene": { "location": "Штормберг" },
        "players": [{ "id": "boren", "character": "Борен" }],
        "social": {
            "npcs": [
                { "id": "astohan-ares", "name": "Король Арес", "role": "король Валедора", "location": "Штормберг", "available": true, "visibility": "party" },
                { "id": "astohan-ivara", "name": "Маршал Ивара Тейн", "role": "командующая гарнизоном Штормберга", "location": "Штормберг", "available": true, "visibility": "party" },
                { "id": "astohan-oren", "name": "Орен Фаль", "role": "хранитель Архива Сломанного Клыка", "location": "Штормберг", "available": true, "visibility": "party" },
                { "id": "astohan-mira", "name": "Мира Венн", "role": "посланница Редстоуновки", "location": "Штормберг", "available": true, "visibility": "party" },
            ],
            "relationships": {},
            "promises": [],
            "conversations": conversations,
        },
    })
}

fn say_with(state: &Value, npc: &str, message: &str, check: Value) -> Value {
    let controller = NpcSocialController::new(None).with_living_voice();
    let input = json!({ "state": state, "playerId": "boren", "npcId": npc, "message": message, "turnId": "stance-turn", "checkOutcome": check });
    block_on(controller.respond(&input)).expect("без исключения").expect("собеседник отвечает")
}

fn say(npc: &str, message: &str) -> Value {
    say_with(&astohan(json!([])), npc, message, Value::Null)
}

fn reply(result: &Value) -> String {
    result["reply"].as_str().unwrap_or_default().to_string()
}

/// (собеседник, примета позиции в ответе, предложения, примета повтора)
const STANCES: [(&str, &str, &[&str], &str); 9] = [
    (
        "astohan-ivara",
        "людей не дам",
        &[
            "Уточняю у маршала Ивары, согласится ли она выпустить гарнизон за стены ночью",
            "Маршал, согласитесь ли вы дать нам два десятка лучников?",
            "А если вы выделите нам людей хотя бы на неделю?",
            // 6 декабря: «готовы ли», обращение по имени в середине.
            "Маршал, готовы ли вы выделить нам два десятка лучников?",
            "Ивара, а если вы выделите нам людей хотя бы на неделю?",
        ],
        "ни одного дозора с южных амбаров",
    ),
    (
        "astohan-ivara",
        "мир с драконом — решение короля",
        &["Маршал, а если мы договоримся с драконом миром?", "Вас устроит, если Саргат уйдёт с равнин без боя?", "Предлагаю перемирие с Саргатом — что скажете?"],
        "О том, быть ли миру, решает король",
    ),
    (
        "astohan-oren",
        "Оригинал из архива не выйдет",
        &[
            "Спрашиваю Орена Фаля, позволит ли он вынести летопись из архива",
            "Мастер Орен, а если мы возьмём журнал похода на пару дней?",
            "Предлагаю: вы одолжите нам летопись, а через неделю она снова у вас",
        ],
        "Выносить — нет",
    ),
    (
        "astohan-oren",
        "Перед королём я повторю",
        &[
            "Орен, согласитесь ли вы свидетельствовать перед королём?",
            "А если мы попросим вас подтвердить это при дворе?",
            "Вы бы засвидетельствовали это перед Аресом?",
            "Орен, подтвердите ли вы это перед королём?",
        ],
        "Сказанное в силе",
    ),
    (
        "astohan-oren",
        "Я сличу почерк и печать",
        &["Мастер Орен, а если мы найдём пропавшую страницу и принесём её вам?", "Предлагаю сделку: мы отыщем документ, а вы откроете нам архив"],
        "несите находку сюда",
    ),
    (
        "astohan-mira",
        "Имени не назову",
        &[
            "Мира, а если мы пообещаем не выдавать доносчика страже?",
            "Согласны ли вы назвать нам доносчика?",
            "Предлагаю сделку: вы называете осведомителя, а мы бережём вашу деревню",
            "Согласны ли вы назвать нам доносчика, Мира?",
        ],
        "имени здесь не будет",
    ),
    (
        "astohan-mira",
        "въезжать вместе — плохая мысль",
        &[
            "Мира, а если мы проводим вас до Редстоуновки?",
            "Предлагаю поехать в Редстоуновку вместе",
            "Согласитесь ли вы показать нам дорогу до вашей деревни?",
            "Готовы ли вы ехать в Редстоуновку вместе с нами?",
        ],
        "ехать порознь",
    ),
    (
        "astohan-ares",
        "чья подпись будет стоять под договором",
        &["Кто подпишет мир с Саргатом от вашего имени?", "Кто из нас вправе подписать договор от имени короны?"],
        "Ставить за меня печать",
    ),
    (
        "astohan-ares",
        "Уйдёт Саргат с моих земель",
        &["Арес, а если мы заключим с драконом договор?", "Ваше величество, вас устроит мир с драконом вместо его головы?"],
        "Я своё сказал",
    ),
];

#[test]
fn each_stance_answers_its_proposals_in_the_speakers_voice() {
    for (npc, mark, proposals, _) in STANCES {
        for message in proposals {
            let result = say(npc, message);
            let text = reply(&result);
            assert_eq!(result["provider"], "deterministic-authored-dialogue", "{npc}: {message}: {text}");
            assert!(text.contains(mark), "{npc}: {message}: {text}");
            assert_eq!(result["disclosed_fact_ids"], json!([]), "позиция сведений не раскрывает: {message}");
            assert_eq!(result["disclosed_claim_ids"], json!([]), "{message}");
            assert!(!text.contains("«—"), "тире реплики снято: {text}");
        }
    }
    // Ремарка — голосом собеседника из каталога голосов.
    assert!(reply(&say("astohan-ivara", "Маршал, согласитесь ли вы дать нам два десятка лучников?")).starts_with("Маршал Ивара Тейн "));
    assert!(reply(&say("astohan-oren", "Орен, согласитесь ли вы свидетельствовать перед королём?")).starts_with("Орен Фаль "));
    assert!(reply(&say("astohan-mira", "Мира, а если мы проводим вас до Редстоуновки?")).starts_with("Мира Венн "));
}

#[test]
fn past_and_unrelated_questions_get_no_stance() {
    for (npc, message) in [
        // Вопросы о прошлом со словами темы.
        ("astohan-ivara", "Сколько людей погибло на заставе?"),
        ("astohan-ivara", "Вы уже договаривались с драконом раньше?"),
        ("astohan-ares", "Вы заключали договор с драконом тридцать лет назад?"),
        ("astohan-ares", "Кто подписал договор от имени короны тридцать лет назад?"),
        ("astohan-oren", "Кто вынес страницу из журнала?"),
        ("astohan-oren", "Кто подтвердил при дворе, что монета из похода?"),
        ("astohan-mira", "Доносчик — предатель?"),
        ("astohan-mira", "Кто провожал сборщика налогов по дороге в деревню?"),
        // Посторонние вопросы и предложения о другом.
        ("astohan-ivara", "Сколько у нас времени до нового налёта?"),
        ("astohan-oren", "Что за знаки оставляет дракон?"),
        ("astohan-mira", "Что происходит в Редстоуновке?"),
        ("astohan-mira", "Что если Редстоуновка приютит беженцев с заставы?"),
        ("astohan-oren", "А если мы заключим с драконом договор?"),
        // Вопрос о сведениях с «ли» — не предложение (6 декабря).
        ("astohan-mira", "Знаете ли вы, кто пишет дракону из деревни?"),
        ("astohan-ivara", "Можете ли вы рассказать, сколько людей у южных амбаров?"),
    ] {
        let result = say(npc, message);
        assert_ne!(result["provider"], "deterministic-authored-dialogue", "{npc}: {message}: {}", reply(&result));
        for (owner, mark, _, again) in STANCES {
            if owner == npc {
                assert!(!reply(&result).contains(mark) && !reply(&result).contains(again), "{npc}: {message}: {}", reply(&result));
            }
        }
    }
}

#[test]
fn a_skill_check_speaks_instead_of_the_stance() {
    for (npc, mark, proposals, again) in STANCES {
        for success in [true, false] {
            let check = json!({ "skill": "persuasion", "success": success, "total": if success { 22 } else { 4 }, "dc": 15 });
            let result = say_with(&astohan(json!([])), npc, proposals[0], check);
            let text = reply(&result);
            assert_ne!(result["provider"], "deterministic-authored-dialogue", "{npc}: {text}");
            assert!(!text.contains(mark) && !text.contains(again), "{npc}: бросок говорит своим путём: {text}");
        }
    }
}

#[test]
fn a_repeated_proposal_is_answered_briefly_not_word_for_word() {
    for (npc, mark, proposals, again) in STANCES {
        let first = reply(&say(npc, proposals[0]));
        assert!(first.contains(mark), "{first}");
        let heard = |said: &[&String]| {
            json!(said.iter().enumerate().map(|(index, line)| json!({
                "id": format!("conv-{index}"), "npc_id": npc, "hero_id": "boren", "player_message": proposals[0], "npc_reply": line, "stance": "neutral", "visibility": "party",
            })).collect::<Vec<_>>())
        };
        // Второй раз — короткий повтор своими словами.
        let second = reply(&say_with(&astohan(heard(&[&first])), npc, proposals[proposals.len() - 1], Value::Null));
        assert!(second.contains(again), "{npc}: {second}");
        assert!(!second.contains(mark), "{npc}: не слово в слово: {second}");
        // Третий — снова полная позиция: короткий повтор звучал последним.
        let third = reply(&say_with(&astohan(heard(&[&first, &second])), npc, proposals[0], Value::Null));
        assert!(third.contains(mark), "{npc}: {third}");
        // Сказанное другому герою вслух тоже слышно.
        let mut other = heard(&[&first]);
        other[0]["hero_id"] = json!("ada");
        assert!(reply(&say_with(&astohan(other.clone()), npc, proposals[0], Value::Null)).contains(again), "{npc}");
        // Чужой разговор наедине не меняет ответ первому герою.
        other[0]["visibility"] = json!("specific_player");
        assert_eq!(reply(&say_with(&astohan(other), npc, proposals[0], Value::Null)), first, "{npc}");
    }
}
