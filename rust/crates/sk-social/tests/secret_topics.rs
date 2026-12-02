//! Решение владельца Р21: удачная социальная проверка открывает тайну
//! хранителя, только если реплика касается её темы (`topic_words` тайны в
//! данных сценария); иначе — то, о чём просили, и зацепка «знает больше …»
//! (`lead`). Граница правил `RecordNpcSocialTurn` держит то же условие, что бы
//! ни написала модель.

use serde_json::{json, Value};
use sk_core::js;
use sk_social::npc_social::*;
use sk_social::secret_topics::*;
use sk_social::social_words::{SecretTurn, AUTHORED_SCENARIO_TRUTH_FACT_IDS};

static NULL: Value = Value::Null;
const OREN: &str = "astohan-oren";
const PAGE: &str = "fact:secret:scenario:astohan-dragon-hunt:stormberg-journal-page";
const SEAL: &str = "fact:secret:scenario:astohan-dragon-hunt:ash-seal";
const PAGE_LEAD: &str = "Орен Фаль явно знает больше, чем говорит, — о журнале похода на Вулканиса.";
const SEAL_LEAD: &str = "Орен Фаль явно знает больше, чем говорит, — о знаках, что дракон оставляет на пепелищах.";

fn secret_fact(id: &str, subject: &str) -> Value {
    json!({ "id": id, "subject": subject, "predicate": "gm_secret", "object": "тайна", "status": "active", "visibility": "gm" })
}

/// Штормберг: архивист Орен хранит вырванную страницу (авторская правда) и
/// печать Пепельной заставы. `visited_ash_watch` — факт печати уже есть.
fn stormberg(visited_ash_watch: bool) -> Value {
    let mut facts = vec![secret_fact(PAGE, "astohan-stormberg")];
    if visited_ash_watch {
        facts.push(secret_fact(SEAL, "astohan-ash-watch"));
    }
    let mut state = json!({
        "sessionCode": "R21",
        "activePlayerId": "hero",
        "partyMemberIds": ["hero", "other"],
        "campaignConcept": { "arc": { "version": "skazanie:scenario-arc-v1", "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } },
        "scene": { "title": "Штормберг", "location": "Штормберг", "location_id": "astohan-stormberg" },
        "mechanics": { "world_time": { "elapsed_minutes": 0 }, "combat": { "active": false } },
        "players": [{ "id": "hero", "name": "Борен" }, { "id": "other", "name": "Мирель" }],
        "worldMemory": { "entities": [], "facts": facts, "epistemic_claims": [] },
        "social": {
            "npcs": [
                { "id": OREN, "name": "Орен Фаль", "role": "архивист", "location": "Штормберг", "known_fact_ids": [PAGE, SEAL], "visibility": "party", "available": true },
                { "id": "astohan-ivara", "name": "Ивара", "role": "маршал", "location": "Штормберг", "known_fact_ids": [], "visibility": "party", "available": true },
            ],
            "relationships": {},
            "conversations": [],
            "promises": [],
        },
    });
    let social = ensure_npc_social_state(&state["social"], &state, &NULL);
    state["social"] = social;
    state
}

fn outcome(npc_id: &str, skill: &str, success: bool) -> Value {
    json!({ "check_id": "social-check:1", "npc_id": npc_id, "skill": skill, "ability": "cha", "roll_id": "roll-1", "total": if success { 20 } else { 3 }, "modifier": 2, "success": success, "degree": if success { "success" } else { "failure" } })
}

fn conversation(npc_id: &str, message: &str, disclosed: Value) -> Value {
    json!({
        "id": format!("conversation:{npc_id}"), "npc_id": npc_id, "hero_id": "hero",
        "player_message": message, "npc_reply": "Хорошо, пойдёмте.",
        "stance": "guarded", "disclosed_fact_ids": disclosed, "relationship_delta": 0, "visibility": "party",
    })
}

const ARCHIVE: &str = "Убеждаю Орена пустить нас в архив";
const SEAL_ASKED: &str = "Убеждаю Орена рассказать, что за печать на чешуе из пепла";

#[test]
fn off_topic_success_gives_a_lead_and_keeps_the_secret() {
    let persuasion = outcome(OREN, "persuasion", true);
    // До заставы печать Орен назвать не может: зацепка — о журнале (авторская правда).
    let before = stormberg(false);
    assert!(topic_opened_scenario_secret(&before, OREN, Some(&persuasion), ARCHIVE).is_none());
    assert_eq!(
        topic_secret_turn(&before, OREN, Some(&persuasion), ARCHIVE, false),
        Some(TopicTurn::Lead { clue_id: "stormberg-journal-page".into(), lead: "о журнале похода на Вулканиса".into() })
    );
    // После заставы зацепка — сперва о тайне, которую проверка может открыть.
    let after = stormberg(true);
    assert!(topic_opened_scenario_secret(&after, OREN, Some(&persuasion), ARCHIVE).is_none(), "реплика не о печати — тайна заперта");
    assert_eq!(topic_locked_scenario_secret_fact_ids(&after, OREN, Some(&persuasion), ARCHIVE), [PAGE.to_string(), SEAL.to_string()].into_iter().collect());
    let mut talk = conversation(OREN, ARCHIVE, json!([]));
    settle_topic_secret_turn(&mut talk, &after, OREN, Some(&persuasion), ARCHIVE, true);
    assert_eq!(talk["npc_reply"], json!(format!("Хорошо, пойдёмте.\n{SEAL_LEAD}")), "просимое и зацепка одной фразой");
    assert_eq!(talk["disclosed_fact_ids"], json!([]), "зацепка не раскрывает факт");
    // Та же зацепка второй раз не звучит.
    let mut heard = after.clone();
    heard["social"]["conversations"] = json!([{ "npc_id": OREN, "hero_id": "hero", "npc_reply": format!("Хорошо.\n{SEAL_LEAD}") }]);
    let mut again = conversation(OREN, ARCHIVE, json!([]));
    settle_topic_secret_turn(&mut again, &heard, OREN, Some(&persuasion), ARCHIVE, true);
    assert_eq!(again["npc_reply"], "Хорошо, пойдёмте.");
    // Провал не даёт ни тайны, ни зацепки.
    assert_eq!(topic_secret_turn(&after, OREN, Some(&outcome(OREN, "persuasion", false)), ARCHIVE, false), None);
    assert!(PAGE_LEAD.starts_with("Орен Фаль"));
}

#[test]
fn on_topic_success_tells_the_secret_once() {
    let after = stormberg(true);
    let persuasion = outcome(OREN, "persuasion", true);
    let opened = topic_opened_scenario_secret(&after, OREN, Some(&persuasion), SEAL_ASKED).expect("реплика о печати");
    assert_eq!(opened.fact_id, SEAL);
    let mut talk = conversation(OREN, SEAL_ASKED, json!([]));
    settle_topic_secret_turn(&mut talk, &after, OREN, Some(&persuasion), SEAL_ASKED, true);
    assert_eq!(talk["disclosed_fact_ids"], json!([SEAL]));
    assert!(js::s(talk.get("npc_reply")).contains("печатью Вулканиса"), "улика звучит текстом: {}", talk["npc_reply"]);
    // Авторская правда свободной проверкой не открывается и по теме; нажим ничего не добавляет.
    let page_asked = "Убеждаю Орена рассказать о вырванной странице журнала";
    assert!(topic_opened_scenario_secret(&after, OREN, Some(&persuasion), page_asked).is_none());
    assert_eq!(topic_secret_turn(&after, OREN, Some(&persuasion), page_asked, false), None);
    assert!(AUTHORED_SCENARIO_TRUTH_FACT_IDS.contains(&PAGE));
    // Проницательность по теме тайны, которую она не открывает, слышит недоговорённое.
    let insight = outcome(OREN, "insight", true);
    assert_eq!(
        topic_secret_turn(&after, OREN, Some(&insight), "Слежу за Ореном, когда спрашиваю о печати на пепле", false),
        Some(TopicTurn::Secret(SecretTurn::Withholds { topic: "чешуя с печатью на пепле".into() }))
    );
    // Проницательность не о тайне — как прежде, тема первой недоговорённой.
    assert_eq!(
        topic_secret_turn(&after, OREN, Some(&insight), "Слежу за Ореном, не врёт ли он", false),
        Some(TopicTurn::Secret(SecretTurn::Withholds { topic: "вырванная страница журнала похода на Вулканиса".into() }))
    );
}

#[test]
fn rules_boundary_keeps_the_topic_condition() {
    let after = stormberg(true);
    let persuasion = outcome(OREN, "persuasion", true);
    let context = json!({ "isSocialController": true, "socialCheckOutcome": persuasion });
    let turn = |message: &str| json!({ "command_type": "RecordNpcSocialTurn", "command_id": "cmd-1", "actor_id": "hero", "conversation": conversation(OREN, message, json!([SEAL])) });
    // Модель назвала печать на реплику об архиве — сервер вычеркнул.
    let off = validate_npc_social_command(&turn(ARCHIVE), &after, &context).expect("реплика принята");
    assert_eq!(off["conversation"]["disclosed_fact_ids"], json!([]));
    assert!(npc_social_events(&off, &after).iter().all(|event| event["event_type"] != "KnowledgeRevealed"));
    // Реплика о печати — тайна проходит, знание рождается у героя разговора.
    let on = validate_npc_social_command(&turn(SEAL_ASKED), &after, &context).expect("реплика принята");
    assert_eq!(on["conversation"]["disclosed_fact_ids"], json!([SEAL]));
    let revealed: Vec<Value> = npc_social_events(&on, &after).into_iter().filter(|event| event["event_type"] == "KnowledgeRevealed").collect();
    assert_eq!(revealed.len(), 1);
    assert_eq!(revealed[0]["payload"]["fact_id"], SEAL);
}

#[test]
fn another_npc_does_not_tell_what_he_does_not_hold() {
    let after = stormberg(true);
    let ivara = "astohan-ivara";
    let persuasion = outcome(ivara, "persuasion", true);
    assert!(topic_opened_scenario_secret(&after, ivara, Some(&persuasion), "Убеждаю Ивару рассказать о печати на чешуе").is_none());
    assert_eq!(topic_secret_turn(&after, ivara, Some(&persuasion), "Убеждаю Ивару рассказать о печати на чешуе", false), None, "тайн Орена Ивара не хранит — и зацепки о них не даёт");
    // Проверка у Орена не открывает тайну в разговоре с Иварой.
    let at_oren = outcome(OREN, "persuasion", true);
    assert!(topic_opened_scenario_secret(&after, ivara, Some(&at_oren), SEAL_ASKED).is_none());
}

#[test]
fn free_world_has_no_topic_lock() {
    let mut plain = stormberg(true);
    plain["campaignConcept"] = json!({});
    let persuasion = outcome(OREN, "persuasion", true);
    assert!(topic_locked_scenario_secret_fact_ids(&plain, OREN, Some(&persuasion), ARCHIVE).is_empty());
    assert_eq!(topic_secret_turn(&plain, OREN, Some(&persuasion), ARCHIVE, false), None);
}
