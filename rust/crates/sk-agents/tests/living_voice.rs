//! Живая речь без модели: собеседник отвечает голосом своего характера
//! (`sk_social::npc_voices`), рассказчик пересказывает исход словами ведущего
//! (`sk_agents::living_narration`). Сведения при этом те же, что у прежнего
//! запасного ответа: каталог голосов фактов не добавляет.

use std::collections::HashSet;
use std::future::Future;
use std::sync::Arc;
use std::task::{Context, Poll, Wake, Waker};

use serde_json::{json, Value};
use sk_agents::narrator::{deterministic_narration, living_deterministic_narration};
use sk_agents::npc_social_controller::NpcSocialController;
use sk_social::npc_voices::{npc_voices, Line};
use sk_tactics::security::build_narration_brief;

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

fn living() -> NpcSocialController {
    NpcSocialController::new(None).with_living_voice()
}

fn legacy() -> NpcSocialController {
    NpcSocialController::new(None)
}

fn reply(controller: &NpcSocialController, state: &Value, npc: &str, message: &str, check: Option<Value>) -> Value {
    let mut input = json!({ "state": state, "playerId": "hero", "npcId": npc, "message": message, "turnId": format!("turn:{npc}:{message}") });
    if let Some(check) = check {
        input["checkOutcome"] = check;
    }
    block_on(controller.respond(&input)).expect("без исключения").expect("собеседник отвечает")
}

fn text_of(result: &Value) -> String {
    result["reply"].as_str().unwrap_or_default().to_string()
}

fn npc(id: &str, name: &str, role: &str) -> Value {
    json!({ "id": id, "name": name, "role": role, "location": "Штормберг", "public_summary": role, "visibility": "party", "available": true })
}

fn hall() -> Value {
    json!({
        "sessionCode": "VOICE",
        "partyMemberIds": ["hero"],
        "scene": { "title": "Зал Штормберга", "location": "Штормберг" },
        "mechanics": { "world_time": { "elapsed_minutes": 60 }, "combat": { "active": false } },
        "players": [{ "id": "hero", "character": "Мирель", "characterClass": "rogue", "characterSetupRequired": false }],
        "worldMemory": { "entities": [], "facts": [], "epistemic_claims": [] },
        "social": {
            "npcs": [
                npc("astohan-ares", "Король Арес", "король Валедора"),
                npc("astohan-oren", "Орен Фаль", "хранитель архива"),
                npc("halv", "Хальв", "стражник у дверей зала"),
                npc("ilsa", "Ильса", "торговка пряностями"),
                npc("nobody", "Вестник", "прохожий"),
            ],
            "relationships": {}, "conversations": [], "promises": [],
        },
    })
}

const CAST: [(&str, &str); 5] = [("astohan-ares", "Король Арес"), ("astohan-oren", "Орен Фаль"), ("halv", "Хальв"), ("ilsa", "Ильса"), ("nobody", "Вестник")];
const LEGACY: [&str; 6] =
    ["Больше мне сказать нечего", "Меня это не убеждает", "Говори, я слушаю", "Обещать пока нечего", "просто так такое не рассказывают", "за словами угадывается что-то недосказанное"];

/// Реплика внутри кавычек: то, что собеседник говорит сам.
fn quoted(reply: &str) -> String {
    let start = reply.find('«').map(|at| at + '«'.len_utf8()).unwrap_or(0);
    let end = reply.rfind('»').unwrap_or(reply.len());
    reply[start..end].to_string()
}

#[test]
fn everyone_refuses_agrees_and_shrugs_in_their_own_words() {
    let state = hall();
    let cases = [
        ("Убеждаю рассказать, чего ждать", Some(json!({ "skill": "persuasion", "success": false })), Line::Refuse),
        ("Убеждаю рассказать, чего ждать", Some(json!({ "skill": "persuasion", "success": true })), Line::Accept),
        ("Кто украл корону прошлой зимой?", None, Line::Nothing),
        ("Как прошло утро?", None, Line::Smalltalk),
        ("Прошу помочь нам", None, Line::AskHelp),
    ];
    for (message, check, slot) in cases {
        let catalog: HashSet<&str> = npc_voices().lines(slot).into_iter().collect();
        let mut said = HashSet::new();
        for (id, name) in CAST {
            let spoken = text_of(&reply(&living(), &state, id, message, check.clone()));
            assert!(spoken.starts_with(name) || spoken.contains(name), "{id}: «{spoken}»");
            assert!(spoken.contains(": «") && spoken.ends_with('»'), "{id}: реплика с ремаркой: «{spoken}»");
            assert!(catalog.contains(quoted(&spoken).as_str()), "{id}/{}: реплика не из каталога голосов: «{spoken}»", slot.key());
            for old in LEGACY {
                assert!(!spoken.contains(old), "{id}: прежняя общая отписка «{old}»: «{spoken}»");
            }
            said.insert(quoted(&spoken));
        }
        assert_eq!(said.len(), CAST.len(), "{}: у каждого свои слова", slot.key());
    }
    // Без включения — прежний текст, на котором стоят эталоны JS.
    assert_eq!(text_of(&reply(&legacy(), &state, "halv", "Кто украл корону прошлой зимой?", None)), "Хальв качает головой: «Больше мне сказать нечего.»");
    assert_eq!(text_of(&reply(&legacy(), &state, "halv", "Убеждаю", Some(json!({ "skill": "persuasion", "success": false })))), "Хальв отвечает: «Нет. Меня это не убеждает.»");
}

#[test]
fn insight_describes_the_manner_and_leaves_the_verdict_to_the_server() {
    let state = hall();
    for (success, legacy_text) in [(true, "недосказанное"), (false, "по лицу ничего не прочесть")] {
        let check = json!({ "skill": "insight", "success": success });
        let spoken = text_of(&reply(&living(), &state, "ilsa", "Пытаюсь понять, не лжёт ли она", Some(check.clone())));
        assert!(spoken.starts_with("Ильса ") && spoken.ends_with('.'), "{spoken}");
        assert!(!spoken.contains('«'), "ремарка без реплики: {spoken}");
        if success {
            // Успех не утверждает, что собеседник что-то скрывает: это решает сервер.
            assert!(!spoken.contains("недосказан") && !spoken.contains("скрыва"), "{spoken}");
        }
        assert!(text_of(&reply(&legacy(), &state, "ilsa", "Пытаюсь понять, не лжёт ли она", Some(check))).contains(legacy_text));
    }
}

#[test]
fn a_repeated_question_gets_another_line() {
    let mut state = hall();
    let first = text_of(&reply(&living(), &state, "astohan-oren", "Кто украл корону прошлой зимой?", None));
    state["social"]["conversations"] = json!([{ "id": "c1", "npc_id": "astohan-oren", "hero_id": "hero", "player_message": "Кто украл корону прошлой зимой?", "npc_reply": first, "stance": "neutral", "visibility": "party" }]);
    let second = text_of(&reply(&living(), &state, "astohan-oren", "Кто украл корону прошлой зимой?", None));
    assert_ne!(quoted(&first), quoted(&second), "повтор той же реплики");
    state["social"]["conversations"].as_array_mut().unwrap().push(json!({ "id": "c2", "npc_id": "astohan-oren", "hero_id": "hero", "player_message": "И всё же?", "npc_reply": second, "stance": "neutral", "visibility": "party" }));
    let third = text_of(&reply(&living(), &state, "astohan-oren", "Кто украл корону прошлой зимой?", None));
    assert!(quoted(&third) != quoted(&first) && quoted(&third) != quoted(&second), "третий ответ тоже новый: {third}");
}

// --- сведения те же, что у прежнего запасного ответа ---------------------------------

const OWNER_CLUE: &str = "Баркас «Чайка» ушёл к маяку той ночью без огней, и правил им чужак.";

fn grey_pier() -> Value {
    json!({
        "sessionCode": "GREY-PIER",
        "partyMemberIds": ["hero"],
        "scene": { "title": "Таверна «Сеть»", "location": "Таверна «Сеть»", "objective": "Узнать, чей пустой баркас прибило к пирсу" },
        "mechanics": { "world_time": { "elapsed_minutes": 60 }, "combat": { "active": false } },
        "players": [{ "id": "hero", "character": "Тарвин", "characterClass": "wizard", "characterSetupRequired": false }],
        "worldMemory": {
            "entities": [
                { "id": "loc:tavern", "kind": "location", "name": "Таверна «Сеть»", "summary": "", "aliases": [], "visibility": "party", "tags": [] },
                { "id": "loc:pier", "kind": "location", "name": "Пирс Серого Причала", "summary": "", "aliases": [], "visibility": "party", "tags": [] },
            ],
            "facts": [
                { "id": "fact:opening", "subject_id": "loc:tavern", "predicate": "opening_narration", "object": "Пролог", "summary": "В таверне «Сеть» пахнет рыбой и дымом.", "visibility": "party", "status": "active", "source_event_ids": [], "recorded_at_minutes": 0 },
                { "id": "fact:secret:owner", "subject_id": "loc:tavern", "predicate": "gm_secret",
                  "object": "{\"topic\":\"чей баркас «Чайка»\",\"skills\":[\"investigation\",\"insight\"],\"holder\":\"Борс\"}",
                  "summary": OWNER_CLUE, "visibility": "gm_only", "status": "active", "source_event_ids": [], "recorded_at_minutes": 0 },
            ],
            "epistemic_claims": [],
        },
        "social": {
            "npcs": [
                { "id": "npc:bors", "name": "Борс", "role": "трактирщик", "location": "Таверна «Сеть»", "public_summary": "Держит таверну у воды.", "visibility": "party", "available": true, "known_fact_ids": ["fact:opening"] },
                { "id": "npc:helga", "name": "Хельга", "role": "рыбачка", "location": "Пирс Серого Причала", "public_summary": "Чинит сети на пирсе.", "visibility": "party", "available": true, "known_fact_ids": [] },
            ],
            "relationships": {}, "conversations": [], "promises": [],
        },
    })
}

#[test]
fn the_voice_changes_the_words_and_not_what_is_known() {
    let state = grey_pier();
    let question = "Кто правил «Чайкой» той ночью?";
    // Не знает сама — отсылает к тому, кто знает; текст тайны не звучит.
    let old = reply(&legacy(), &state, "npc:helga", question, None);
    let new = reply(&living(), &state, "npc:helga", question, None);
    for result in [&old, &new] {
        let spoken = text_of(result);
        assert!(spoken.contains("Об этом больше знает Борс, трактирщик"), "{spoken}");
        assert!(!spoken.contains("без огней") && !spoken.contains("чужак"), "{spoken}");
        assert_eq!(result["disclosed_fact_ids"], json!([]));
    }
    assert!(text_of(&old).contains("Больше мне сказать нечего") && !text_of(&new).contains("Больше мне сказать нечего"));
    assert!(text_of(&new).starts_with("Хельга "), "{}", text_of(&new));

    // Хранитель без рычага уклоняется своими словами и ничего не раскрывает.
    let guarded = reply(&living(), &state, "npc:bors", "Чей это баркас «Чайка»?", None);
    let evasive: HashSet<&str> = npc_voices().lines(Line::Evasive).into_iter().collect();
    assert!(evasive.contains(quoted(&text_of(&guarded)).as_str()), "{}", text_of(&guarded));
    assert_eq!(guarded["disclosed_fact_ids"], json!([]));
    assert_eq!(guarded["visibility"], "party");

    // После успеха тайна звучит дословно и учитывается раскрытой — как прежде.
    let check = json!({ "skill": "persuasion", "ability": "cha", "success": true, "degree": "success" });
    let persuaded = reply(&living(), &state, "npc:bors", "Чей это баркас «Чайка»?", Some(check.clone()));
    assert!(text_of(&persuaded).ends_with(&format!(": «{OWNER_CLUE}»")), "{}", text_of(&persuaded));
    assert!(text_of(&persuaded).starts_with("Борс "));
    let before = reply(&legacy(), &state, "npc:bors", "Чей это баркас «Чайка»?", Some(check));
    for key in ["disclosed_fact_ids", "disclosed_claim_ids", "visibility", "relationship_delta", "stance"] {
        assert_eq!(persuaded[key], before[key], "{key}");
    }
    assert_eq!(persuaded["disclosed_fact_ids"], json!(["fact:secret:owner"]));
}

// --- рассказчик ---------------------------------------------------------------------

fn check_brief(skill: &str, success: bool, extra: Value) -> Value {
    let mut environment = json!({
        "location": "Штормберг",
        "scene": { "title": "Зал Штормберга", "location": "Штормберг", "sensory_anchors": { "sound": "короткое эхо шагов", "light": "косой свет из бойниц", "smell": "воск и холодный камень", "touch": "сквозняк по ногам" } },
        "story_context": { "heroes": [{ "id": "hero", "name": "Мирель" }], "present_npcs": [{ "id": "astohan-ares", "name": "Король Арес" }, { "id": "astohan-oren", "name": "Орен Фаль" }] },
    });
    if let (Some(base), Value::Object(extra)) = (environment.as_object_mut(), extra) {
        base.extend(extra);
    }
    build_narration_brief(Some(&json!({
        "visible_events": [{ "event_type": "AbilityCheckResolved", "actor_id": "hero", "payload": { "skill": skill, "ability": "wis", "success": success }, "visibility": "public" }],
        "known_environment": environment,
    })))
    .expect("бриф собирается")
}

fn narration(value: Result<Value, sk_tactics::security::SecurityValidationError>) -> String {
    value.expect("рассказ")["narration"].as_str().unwrap_or_default().to_string()
}

#[test]
fn narrator_tells_the_outcome_instead_of_reporting_the_check() {
    for (skill, success) in [("perception", true), ("perception", false), ("stealth", true), ("athletics", false)] {
        let brief = check_brief(skill, success, json!({}));
        let old = narration(deterministic_narration(&brief, None, &[]));
        let new = narration(living_deterministic_narration(&brief, None, &[]));
        assert!(old.starts_with("Проверка «"), "{old}");
        assert!(old.contains(if success { "успехом" } else { "неудачей" }), "{old}");
        assert!(new.starts_with("Мирель "), "{skill}: {new}");
        for protocol in ["Проверка", "завершилась", "успехом", "неудачей", "В сцене присутствуют", "Присутствующие:", "Здесь есть"] {
            assert!(!new.contains(protocol), "{skill}: «{protocol}» в «{new}»");
        }
        assert!(!new.chars().any(|ch| ch.is_ascii_digit()), "{new}");
    }
    // Исход различим по словам: успех и провал не звучат одинаково.
    let won = narration(living_deterministic_narration(&check_brief("stealth", true, json!({})), None, &[]));
    let lost = narration(living_deterministic_narration(&check_brief("stealth", false, json!({})), None, &[]));
    assert_ne!(won, lost);
}

#[test]
fn the_scene_is_introduced_once_and_not_on_every_turn() {
    let brief = check_brief("perception", true, json!({}));
    let first = narration(living_deterministic_narration(&brief, None, &[]));
    assert!(first.contains("Штормберг"), "{first}");
    assert!(first.contains("Король Арес") && first.contains("Орен Фаль"), "кто рядом — названо: {first}");
    // Следующий ход в той же сцене: место и люди уже звучали.
    let recent = vec![json!(first.clone())];
    let second = narration(living_deterministic_narration(&check_brief("perception", false, json!({})), None, &recent));
    assert!(!second.contains("Штормберг"), "место повторено: {second}");
    assert!(!second.contains("Король Арес") && !second.contains("Орен Фаль"), "люди перечислены снова: {second}");
    assert!(second.starts_with("Мирель "), "{second}");
    // Вошёл новый человек — он назван.
    let joined = check_brief("perception", false, json!({ "story_context": { "heroes": [{ "id": "hero", "name": "Мирель" }], "present_npcs": [{ "id": "halv", "name": "Хальв" }, { "id": "astohan-ares", "name": "Король Арес" }] } }));
    let third = narration(living_deterministic_narration(&joined, None, &recent));
    assert!(third.contains("Хальв"), "{third}");
}
