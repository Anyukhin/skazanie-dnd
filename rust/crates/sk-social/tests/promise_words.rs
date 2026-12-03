//! План «Асстоханские равнины», задача 4.4 «Обещания»: «обещаю…» в свободной
//! реплике собеседнику — обещание со сроком по мировым часам
//! (`sk_social::promise_words`) той же формы, что обещание модели: подсказка
//! срока разбирается прежней `promise_due_offset_minutes`, а разговор с
//! обещанием рождает `NpcPromiseRecorded` с минутой срока.

use serde_json::{json, Value};
use sk_social::npc_social::*;
use sk_social::promise_words::*;

static NULL: Value = Value::Null;
const LARS: &str = "astohan-lars";

/// Митглайд в минуту `elapsed` кампании (старт — 08:00).
fn mittlayd(elapsed: i64) -> Value {
    let mut state = json!({
        "sessionCode": "S44",
        "activePlayerId": "hero",
        "partyMemberIds": ["hero"],
        "scene": { "title": "Митглайд", "location": "Митглайд", "location_id": "astohan-mittlayd" },
        "mechanics": { "world_time": { "elapsed_minutes": elapsed }, "combat": { "active": false } },
        "players": [{ "id": "hero", "name": "Борен" }],
        "worldMemory": { "entities": [], "facts": [], "epistemic_claims": [] },
        "social": {
            "npcs": [{ "id": LARS, "name": "Ларс", "role": "перевозчик", "location": "Митглайд", "known_fact_ids": [], "visibility": "party", "available": true }],
            "relationships": {}, "conversations": [], "promises": [],
        },
    });
    let social = ensure_npc_social_state(&state["social"], &state, &NULL);
    state["social"] = social;
    state
}

/// Сколько минут до срока даст подсказка — прежней функцией, как при записи.
fn wait(message: &str, elapsed: i64) -> Option<i64> {
    let hint = promise_due_hint(message, &mittlayd(elapsed));
    promise_due_offset_minutes(&Value::String(hint))
}

#[test]
fn deadlines_follow_the_world_clock() {
    // Старт кампании — 08:00; закат (начало ночи) — 22:00, утро — 05:00.
    assert_eq!(wait("Обещаю вернуться до заката", 0), Some(14 * 60));
    assert_eq!(promise_due_hint("Обещаю вернуться до заката", &mittlayd(0)), "до заката (через 14 часов)");
    assert_eq!(wait("Обещаю вернуться до заката", 13 * 60 + 30), Some(30), "в 21:30 до заката полчаса");
    assert_eq!(wait("Клянусь, к утру всё будет", 0), Some(21 * 60), "утро — следующее, 05:00");
    assert_eq!(wait("Обещаю вернуться к вечеру", 0), Some(9 * 60));
    assert_eq!(wait("Обещаю прийти завтра к вечеру", 0), Some(33 * 60), "вечер следующих суток");
    assert!(!promise_due_hint("Обещаю прийти завтра к вечеру", &mittlayd(0)).contains("завтра"), "прежняя функция прочла бы «завтра» как сутки");
    assert_eq!(promise_due_hint("Обещаю вернуться завтра", &mittlayd(0)), "завтра", "«завтра» прежняя функция понимает сама");
    assert_eq!(wait("Обещаю вернуться завтра", 0), Some(1_440));
    assert_eq!(wait("Даю слово: через два дня принесу", 0), Some(2 * 1_440));
    assert_eq!(wait("Обещаю вернуться через три часа", 0), Some(180));
    assert_eq!(wait("Обещаю вернуться через час", 0), Some(60));
    assert_eq!(wait("Обещаю принести через неделю", 0), Some(7 * 1_440));
    // Неделя кончается с утром седьмых суток: из 08:00 нулевых суток — 6 дн 21 ч,
    // подсказка не позже срока — целых шесть суток.
    assert_eq!(wait("Обещаю найти его до конца недели", 0), Some(6 * 1_440));
    assert_eq!(promise_due_hint("Обещаю помочь", &mittlayd(0)), "", "без срока — бессрочно, как обещание модели без подсказки");
}

#[test]
fn promise_words_are_read_only_from_a_first_person_promise() {
    let state = mittlayd(0);
    let promise = hero_promise("Обещаю Ларсу вернуться до заката с вестями", &state, "Ларс").expect("обещание");
    assert_eq!(promise.text, "вернуться до заката с вестями");
    assert_eq!(promise.due_hint, "до заката (через 14 часов)");
    let oath = hero_promise("Клянусь королю Аресу, что найду предателя", &state, "Король Арес").expect("клятва");
    assert_eq!(oath.text, "найду предателя");
    let word = hero_promise("Даю тебе слово, что лодка будет цела", &state, "Ларс").expect("слово");
    assert_eq!(word.text, "лодка будет цела");
    for message in ["Не обещаю ничего", "Что я обещал?", "Хватаю Ларса за ворот и обещаю утопить, если не скажет правду", "Обещаю!", "Ларс обещал нам лодку"] {
        assert!(!is_hero_promise(message), "{message}");
    }
}

#[test]
fn hero_promise_goes_through_the_same_social_turn_and_gets_a_deadline() {
    let state = mittlayd(60);
    let words = hero_promise("Обещаю Ларсу вернуться до заката с вестями", &state, "Ларс").expect("обещание");
    let command = json!({
        "command_type": "RecordNpcSocialTurn", "command_id": "cmd-1", "actor_id": "hero",
        "conversation": {
            "id": "conversation:promise", "npc_id": LARS, "hero_id": "hero",
            "player_message": "Обещаю Ларсу вернуться до заката с вестями", "npc_reply": "Ларс кивает: «Ловлю на слове.»",
            "stance": "neutral", "disclosed_fact_ids": [], "relationship_delta": 0, "visibility": "party",
            "promise": { "id": "promise:1", "direction": "party_to_npc", "text": words.text, "due_hint": words.due_hint, "visibility": "party" },
        },
    });
    let validated = validate_npc_social_command(&command, &state, &json!({ "isSocialController": true })).expect("разговор с обещанием принят");
    let events = npc_social_events(&validated, &state);
    let recorded: Vec<&Value> = events.iter().filter(|event| event["event_type"] == "NpcPromiseRecorded").collect();
    assert_eq!(recorded.len(), 1, "{events:?}");
    let promise = &recorded[0]["payload"]["promise"];
    assert_eq!(promise["direction"], "party_to_npc");
    assert_eq!(promise["status"], "open");
    assert_eq!(promise["text"], "вернуться до заката с вестями");
    assert_eq!(promise["deadline_minutes"], 60 + 13 * 60, "в 09:00 до заката 13 часов");
    // Срок вышел — то же нарушение по сроку, что у обещания модели.
    let mut after = state.clone();
    for event in &events {
        after["social"] = apply_npc_social_event(&after["social"], event, &after, &NULL);
    }
    assert_eq!(after["social"]["promises"].as_array().map(Vec::len), Some(1));
    let broken: Vec<Value> = npc_promise_deadline_events(&after, &json!(13 * 60)).into_iter().filter(|event| event["event_type"] == "NpcPromiseResolved").collect();
    assert_eq!(broken.len(), 1);
    assert_eq!(broken[0]["event_type"], "NpcPromiseResolved");
    assert_eq!(broken[0]["payload"]["status"], "broken");
    assert!(npc_promise_deadline_events(&after, &json!(13 * 60 - 1)).is_empty(), "до срока обещание в силе");
}

#[test]
fn remaining_time_is_spoken_in_hours_and_days() {
    assert_eq!(remaining_label(40), "40 мин");
    assert_eq!(remaining_label(13 * 60), "13 ч");
    assert_eq!(remaining_label(2 * 1_440 + 180), "2 дн 3 ч");
}

#[test]
fn the_same_promise_is_recognised_in_other_words_order() {
    assert!(same_promise_text("вернуться до заката с вестями", "Вернуться с вестями до заката!"));
    assert!(!same_promise_text("вернуться до заката с вестями", "найти предателя"));
    let words = hero_promise("Даю слово и пять золотых", &mittlayd(0), "Ларс").expect("слово");
    assert_eq!(words.text, "пять золотых");
}

#[test]
fn promised_payment_is_a_word_not_a_bribe() {
    use sk_social::social_words::{build_social_outcome_policy, named_coin_offer, promised_payment};
    let state = mittlayd(0);
    let policy = |message: &str| build_social_outcome_policy(&json!({ "state": state, "npcId": LARS, "heroId": "hero", "message": message, "turnId": "t1", "bribeReferenceCp": 2_000 }));
    assert!(promised_payment("Обещаю заплатить пять золотых потом"));
    assert!(promised_payment("Отдам тебе пять золотых завтра"));
    assert!(!promised_payment("Даю Ларсу пять золотых"));
    assert!(named_coin_offer("Обещаю Ларсу заплатить пять золотых завтра").is_none());
    assert!(named_coin_offer("Даю Ларсу пять золотых").is_some(), "подкуп сейчас — прежний");
    let plain = policy("Убеждаю Ларса рассказать, кто переправлялся").expect("убеждение");
    let later = policy("Убеждаю Ларса рассказать, кто переправлялся, обещаю заплатить пять золотых потом").expect("убеждение");
    assert!(later.get("bribe").is_none(), "{later}");
    assert_eq!(later["difficulty"], plain["difficulty"], "обещанная плата СЛ не снижает");
    assert!(policy("Обещаю Ларсу заплатить пять золотых завтра").is_none(), "одно обещание платы — не проверка разговора");
}

/// Разговор с обещанием `words` — как его записывает социальный ход.
fn promise_events(state: &Value, message: &str, text: &str, due_hint: &str) -> Vec<Value> {
    let command = json!({
        "command_type": "RecordNpcSocialTurn", "command_id": "cmd-default", "actor_id": "hero",
        "conversation": {
            "id": "conversation:default", "npc_id": LARS, "hero_id": "hero",
            "player_message": message, "npc_reply": "Ларс кивает: «Ловлю на слове.»",
            "stance": "neutral", "disclosed_fact_ids": [], "relationship_delta": 0, "visibility": "party",
            "promise": { "id": "promise:default", "direction": "party_to_npc", "text": text, "due_hint": due_hint, "visibility": "party" },
        },
    });
    let validated = validate_npc_social_command(&command, state, &json!({ "isSocialController": true })).expect("разговор с обещанием принят");
    npc_social_events(&validated, state)
}

fn applied(state: &Value, events: &[Value]) -> Value {
    let mut after = state.clone();
    for event in events {
        after["social"] = apply_npc_social_event(&after["social"], event, &after, &NULL);
    }
    after
}

#[test]
fn a_promise_without_a_named_deadline_gets_three_days_and_breaks_the_same_way() {
    // Решение владельца Р23: срок по умолчанию — три дня мирового времени.
    let state = mittlayd(60);
    let words = hero_promise("Обещаю вернуться с головой дракона", &state, "Ларс").expect("обещание");
    assert!(words.default_due, "срок не назван");
    assert_eq!(words.text, "вернуться с головой дракона");
    assert_eq!(words.due_hint, DEFAULT_PROMISE_DUE_HINT);
    assert_eq!(promise_due_offset_minutes(&Value::String(words.due_hint.clone())), Some(DEFAULT_PROMISE_DUE_DAYS * 1_440), "подсказку читает прежняя функция");
    let named = hero_promise("Обещаю Ларсу вернуться до заката", &state, "Ларс").expect("обещание");
    assert!(!named.default_due, "названный срок — свой");

    let events = promise_events(&state, "Обещаю вернуться с головой дракона", &words.text, &words.due_hint);
    let promise = &events.iter().find(|event| event["event_type"] == "NpcPromiseRecorded").expect("обещание записано")["payload"]["promise"];
    assert_eq!(promise["due_hint"], DEFAULT_PROMISE_DUE_HINT, "правило срока видно в событии");
    assert_eq!(promise["deadline_minutes"], 60 + 3 * 1_440);
    let after = applied(&state, &events);
    assert!(npc_promise_deadline_events(&after, &json!(3 * 1_440 - 1)).is_empty(), "до срока обещание в силе");
    let broken: Vec<Value> = npc_promise_deadline_events(&after, &json!(3 * 1_440)).into_iter().filter(|event| event["event_type"] == "NpcPromiseResolved").collect();
    assert_eq!(broken.len(), 1, "по сроку — то же нарушение, что у названного срока");
    assert_eq!(broken[0]["payload"]["resolution_reason"], "deadline");
}

#[test]
fn an_old_recorded_promise_without_a_deadline_stays_without_one() {
    // Журнал до Р23: событие без срока. Replay его не пересчитывает, и срок не
    // наступает никогда — новое правило только для новых событий.
    let state = mittlayd(60);
    let old = json!({
        "event_type": "NpcPromiseRecorded",
        "payload": { "promise": {
            "id": "promise:old", "npc_id": LARS, "hero_id": "hero", "direction": "party_to_npc", "text": "помочь",
            "due_hint": "", "visibility": "party", "status": "open", "source_conversation_id": "conversation:old",
            "created_at_minutes": 0, "deadline_minutes": null,
        } },
    });
    let after = applied(&state, &[old]);
    let promises = after["social"]["promises"].as_array().expect("обещания");
    assert_eq!(promises.len(), 1);
    assert_eq!(promises[0]["deadline_minutes"], Value::Null, "старое обещание без срока");
    assert_eq!(promises[0]["due_hint"], "");
    assert!(npc_promise_deadline_events(&after, &json!(365 * 1_440)).is_empty(), "без срока не ломается и через год");
}
