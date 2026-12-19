//! План «Асстоханские равнины», задача 4.1 «Последствия видны дальше»: что
//! собеседник помнит о поступках героя — вывод из состояния
//! (`sk_social::social_memory`), сдвиг СЛ проверки разговора, бриф и строка
//! запасного ответа. Сторож границы знания: кого не было рядом, тот поступка
//! не помнит, а кражу без свидетелей не помнит никто.

use serde_json::{json, Value};
use sk_social::npc_social::*;
use sk_social::social_memory::*;
use sk_social::social_words::*;

static NULL: Value = Value::Null;
const LARS: &str = "astohan-lars";
const OREN: &str = "astohan-oren";
const GUARD: &str = "astohan-guard";

/// Митглайд: перевозчик Ларс, архивист Орен (его не было рядом) и стражник.
fn mittlayd() -> Value {
    let npc = |id: &str, name: &str, role: &str| {
        json!({
            "id": id, "name": name, "role": role, "location": "Митглайд",
            "social_dcs": { "persuasion": 15, "deception": 14, "intimidation": 14, "insight": 13 },
            "known_fact_ids": [], "visibility": "party", "available": true,
        })
    };
    let mut state = json!({
        "sessionCode": "S41",
        "activePlayerId": "hero",
        "partyMemberIds": ["hero", "mirel"],
        "scene": { "title": "Митглайд", "location": "Митглайд", "location_id": "astohan-mittlayd" },
        "mechanics": { "world_time": { "elapsed_minutes": 600 }, "combat": { "active": false } },
        "worldMap": { "currentLocationId": "mittlayd", "locations": [{ "id": "mittlayd", "name": "Митглайд", "kind": "village", "regionId": "plains" }], "regions": [{ "id": "plains", "name": "Равнины" }] },
        "players": [
            { "id": "hero", "name": "Борен", "currency": { "copper": 0, "silver": 0, "gold": 20, "platinum": 0 } },
            { "id": "mirel", "name": "Мирель", "currency": { "copper": 0, "silver": 0, "gold": 20, "platinum": 0 } },
        ],
        "worldMemory": { "entities": [], "facts": [], "epistemic_claims": [] },
        "social": {
            "npcs": [npc(LARS, "Ларс", "перевозчик"), npc(OREN, "Орен", "архивист"), npc(GUARD, "Гуннар", "стражник ворот")],
            "relationships": {}, "conversations": [], "promises": [],
        },
    });
    let social = ensure_npc_social_state(&state["social"], &state, &NULL);
    state["social"] = social;
    state
}

#[test]
fn witnessed_generosity_and_cheating_affect_the_right_conversation_only() {
    for (kind, expected, fragment) in [
        ("generosity", "generosity_witnessed", "щедрый подарок"),
        ("cheating", "cheating_witnessed", "уловки"),
    ] {
        let mut state = mittlayd();
        state["world_deeds"] = json!({ "deeds": [{
            "kind": kind, "actor_ids": ["hero"], "witness_ids": [LARS], "location_name": "Митглайд"
        }] });
        for (npc, hero) in [(OREN, "hero"), (LARS, "mirel"), (OREN, "mirel")] {
            assert!(memory_brief_entries(&state, npc, hero).is_empty());
            assert!(fallback_memory_line(&state, npc, hero, &[]).is_none());
        }
        let brief = memory_brief_entries(&state, LARS, "hero");
        assert_eq!(brief[0]["deed"], expected);
        assert!(brief[0]["summary"].as_str().unwrap_or_default().contains("Митглайд"));
        let line = fallback_memory_line(&state, LARS, "hero", &[]).expect("реакция очевидца");
        assert!(line.contains(fragment));
        assert!(fallback_memory_line(&state, LARS, "hero", &[line]).is_none());
        state["world_deeds"]["deeds"][0]["witness_ids"] = json!([]);
        assert!(memory_brief_entries(&state, LARS, "hero").is_empty());
    }
}

fn policy_for(state: &Value, npc: &str, hero: &str, message: &str) -> Value {
    build_social_outcome_policy(&json!({ "state": state, "npcId": npc, "heroId": hero, "message": message, "turnId": "t1", "bribeReferenceCp": 2_000 })).expect("политика проверки")
}

fn dc(state: &Value, npc: &str, hero: &str, message: &str) -> f64 {
    policy_for(state, npc, hero, message)["difficulty"].as_f64().expect("СЛ")
}

const PERSUADE: &str = "Убеждаю его рассказать, кто переправлялся";
const LIE: &str = "Вру ему, что мы из гильдии перевозчиков";
const THREAT: &str = "Угрожаю ему: говори, или пожалеешь";

fn add_conversation(state: &mut Value, npc: &str, hero: &str, skill: &str, success: bool) {
    let conversations = state["social"]["conversations"].as_array_mut().expect("разговоры");
    let n = conversations.len();
    conversations.push(json!({
        "id": format!("conversation:{n}"), "npc_id": npc, "hero_id": hero,
        "player_message": "…", "npc_reply": "…", "stance": "guarded", "visibility": "party",
        "check": { "check_id": format!("social-check:{n}"), "npc_id": npc, "skill": skill, "success": success, "degree": if success { "success" } else { "failure" } },
    }));
}

fn add_deed(state: &mut Value, kind: &str, subject: &str, witnesses: &[&str], visibility: &str) {
    let deeds = state.pointer_mut("/world_deeds/deeds").and_then(Value::as_array_mut);
    let deed = json!({
        "id": format!("deed:{kind}:{subject}"), "kind": kind, "actor_ids": ["hero"], "witness_ids": witnesses,
        "subject": subject, "location_name": "Митглайд", "at_minutes": 600, "visibility": visibility, "source_event_ids": ["evt-1"],
    });
    match deeds {
        Some(deeds) => deeds.push(deed),
        None => state["world_deeds"] = json!({ "deeds": [deed] }),
    }
}

#[test]
fn exposed_lie_raises_the_next_deception_and_persuasion_dc_for_that_npc_only() {
    let mut state = mittlayd();
    let lie_before = dc(&state, LARS, "hero", LIE);
    let persuade_before = dc(&state, LARS, "hero", PERSUADE);
    let threat_before = dc(&state, LARS, "hero", THREAT);
    add_conversation(&mut state, LARS, "hero", "deception", false);
    let memory = npc_memory_of_hero(&state, LARS, "hero");
    assert!(memory.has(RememberedKind::LieExposed), "проваленный Обман — раскрытая ложь");
    assert_eq!(dc(&state, LARS, "hero", LIE) - lie_before, memory_dc_shift::LIE_EXPOSED_DECEPTION as f64);
    assert_eq!(dc(&state, LARS, "hero", PERSUADE) - persuade_before, memory_dc_shift::LIE_EXPOSED_PERSUASION as f64);
    assert_eq!(dc(&state, LARS, "hero", THREAT), threat_before, "угроза от лжи не дорожает");
    assert_eq!(policy_for(&state, LARS, "hero", LIE)["memory_dc_shift"], memory_dc_shift::LIE_EXPOSED_DECEPTION);
    // Граница: другой герой и другой NPC лжи не помнят.
    assert_eq!(dc(&state, LARS, "mirel", LIE), lie_before);
    assert!(npc_memory_of_hero(&state, OREN, "hero").is_empty());
    // Удачный Обман — не раскрытая ложь.
    let mut fooled = mittlayd();
    add_conversation(&mut fooled, LARS, "hero", "deception", true);
    assert!(npc_memory_of_hero(&fooled, LARS, "hero").is_empty());
}

#[test]
fn threat_is_remembered_and_a_failed_one_makes_the_next_threat_harder() {
    let mut state = mittlayd();
    let threat_before = dc(&state, LARS, "hero", THREAT);
    add_conversation(&mut state, LARS, "hero", "intimidation", false);
    assert!(npc_memory_of_hero(&state, LARS, "hero").has(RememberedKind::ThreatFailed));
    assert_eq!(dc(&state, LARS, "hero", THREAT) - threat_before, memory_dc_shift::THREAT_FAILED as f64);
    assert_eq!(dc(&state, LARS, "hero", PERSUADE), dc(&mittlayd(), LARS, "hero", PERSUADE), "Убеждение после угрозы не дорожает");
    // Удачная угроза помнится, но следующей угрозы не удорожает и заменяет прежнюю.
    add_conversation(&mut state, LARS, "hero", "intimidation", true);
    let memory = npc_memory_of_hero(&state, LARS, "hero");
    assert!(memory.has(RememberedKind::Threatened) && !memory.has(RememberedKind::ThreatFailed));
    assert_eq!(dc(&state, LARS, "hero", THREAT), threat_before);
    let line = fallback_memory_line(&state, LARS, "hero", &[]).expect("строка о угрозе");
    assert!(line.contains("угроз"), "{line}");
}

#[test]
fn witnessed_theft_is_remembered_but_an_unwitnessed_one_is_known_to_nobody() {
    let mut state = mittlayd();
    let before = dc(&state, LARS, "hero", PERSUADE);
    add_deed(&mut state, "theft", "кошель с прилавка", &[], "secret");
    assert!(npc_memory_of_hero(&state, LARS, "hero").is_empty(), "кражу без свидетелей не знает никто");
    assert_eq!(dc(&state, LARS, "hero", PERSUADE), before);

    add_deed(&mut state, "theft", "резная шкатулка", &[LARS], "public");
    let memory = npc_memory_of_hero(&state, LARS, "hero");
    assert!(memory.has(RememberedKind::TheftWitnessed));
    assert_eq!(dc(&state, LARS, "hero", PERSUADE) - before, memory_dc_shift::THEFT_WITNESSED as f64);
    assert_eq!(dc(&state, LARS, "hero", LIE) - dc(&mittlayd(), LARS, "hero", LIE), memory_dc_shift::THEFT_WITNESSED as f64);
    let line = fallback_memory_line(&state, LARS, "hero", &[]).expect("строка о краже");
    assert!(line.contains("резная шкатулка") && line.contains("объяснись"), "{line}");
    // Сторож границы знания: Орена рядом не было — он ничего не помнит, и
    // другой герой для Ларса чист.
    assert!(npc_memory_of_hero(&state, OREN, "hero").is_empty());
    assert_eq!(dc(&state, OREN, "hero", PERSUADE), dc(&mittlayd(), OREN, "hero", PERSUADE));
    assert!(fallback_memory_line(&state, OREN, "hero", &[]).is_none());
    assert!(npc_memory_of_hero(&state, LARS, "mirel").is_empty());
    let brief = memory_brief_entries(&state, LARS, "hero");
    assert_eq!(brief.len(), 1);
    assert_eq!(brief[0]["kind"], "hero_deed");
    assert_eq!(brief[0]["deed"], "theft_witnessed");
    assert!(memory_brief_entries(&state, OREN, "hero").is_empty());
}

#[test]
fn robbed_and_assaulted_npcs_remember_it_harder_and_the_shift_is_capped() {
    let mut state = mittlayd();
    let before = dc(&state, LARS, "hero", PERSUADE);
    add_deed(&mut state, "theft", "Ларс", &[LARS], "public");
    assert!(npc_memory_of_hero(&state, LARS, "hero").has(RememberedKind::Robbed));
    assert_eq!(dc(&state, LARS, "hero", PERSUADE) - before, memory_dc_shift::ROBBED as f64);
    add_deed(&mut state, "violence", "Ларс", &[OREN], "public");
    let memory = npc_memory_of_hero(&state, LARS, "hero");
    assert_eq!(memory.remembered[0].kind, RememberedKind::Assaulted, "нападение — сильнейшее воспоминание");
    assert_eq!(dc(&state, LARS, "hero", PERSUADE) - before, memory_dc_shift::CAP as f64, "сумма сдвигов не больше потолка");
    assert!(fallback_memory_line(&state, LARS, "hero", &[]).expect("строка").contains("удар я помню"));
    // Орен видел побои Ларса.
    assert!(npc_memory_of_hero(&state, OREN, "hero").has(RememberedKind::ViolenceWitnessed));
}

#[test]
fn accepted_bribe_is_remembered_and_the_next_one_does_not_start_from_zero() {
    let mut state = mittlayd();
    let first = policy_for(&state, LARS, "hero", "Даю Ларсу два золотых, пусть расскажет");
    assert_eq!(first["bribe"]["tier_id"], "coin", "2 зм от опорных 20 зм — «монета»");
    state["economyLog"] = json!([{ "id": "bribe-1", "type": "bribe", "actorId": "hero", "npcId": LARS, "amountCp": 200, "insulted": false, "policyId": "underworld" }]);
    assert_eq!(npc_memory_of_hero(&state, LARS, "hero").bribes_given_cp, 200);
    let second = policy_for(&state, LARS, "hero", "Даю Ларсу два золотых, пусть расскажет");
    assert_eq!(second["bribe"]["amount_cp"], 200, "списывается только новая плата");
    assert_eq!(second["bribe"]["prior_cp"], 200);
    assert_eq!(second["bribe"]["tier_id"], "purse", "4 зм вместе с прежней — «кошель»");
    assert!(second["difficulty"].as_f64() < first["difficulty"].as_f64());
    // Чужая взятка и другой NPC — с нуля.
    let other = policy_for(&state, LARS, "mirel", "Даю Ларсу два золотых, пусть расскажет");
    assert_eq!(other["bribe"]["tier_id"], "coin");
    assert!(other["bribe"].get("prior_cp").is_none());
    let brief = memory_brief_entries(&state, LARS, "hero");
    assert!(brief.iter().any(|entry| entry["deed"] == "bribe_given"));
}

#[test]
fn refused_bribe_makes_the_npc_harder_to_persuade() {
    let mut state = mittlayd();
    let before = dc(&state, LARS, "hero", PERSUADE);
    state["economyLog"] = json!([{ "id": "bribe-1", "type": "bribe", "actorId": "hero", "npcId": LARS, "amountCp": 3, "insulted": true, "policyId": "underworld" }]);
    let memory = npc_memory_of_hero(&state, LARS, "hero");
    assert!(memory.has(RememberedKind::BribeRefused));
    assert_eq!(memory.bribes_given_cp, 0, "отвергнутая взятка не копится");
    assert_eq!(dc(&state, LARS, "hero", PERSUADE) - before, memory_dc_shift::BRIBE_REFUSED as f64);
    assert!(fallback_memory_line(&state, LARS, "hero", &[]).expect("строка").contains("Купить меня не вышло"));
}

#[test]
fn wanted_party_is_known_to_the_guard_but_not_to_an_ordinary_villager() {
    let mut state = mittlayd();
    let guard_before = dc(&state, GUARD, "hero", PERSUADE);
    let lars_before = dc(&state, LARS, "hero", PERSUADE);
    state["law"] = json!({ "crimes": [{ "id": "crime-1", "kind": "theft", "points": 4, "region_id": "plains", "at_minutes": 600 }] });
    assert_eq!(sk_society::law_and_order::wanted_level_here(&state), 2);
    let memory = npc_memory_of_hero(&state, GUARD, "hero");
    assert!(memory.has(RememberedKind::Wanted) && memory.guard);
    assert_eq!(dc(&state, GUARD, "hero", PERSUADE) - guard_before, 2.0 * memory_dc_shift::WANTED_PER_LEVEL as f64);
    assert!(fallback_memory_line(&state, GUARD, "hero", &[]).expect("строка").contains("ищет стража"));
    // Перевозчик не страж и не законник — розыск ему не важен.
    assert!(npc_memory_of_hero(&state, LARS, "hero").is_empty());
    assert_eq!(dc(&state, LARS, "hero", PERSUADE), lars_before);
}

#[test]
fn fallback_line_is_said_once_but_the_dc_shift_stays() {
    let mut state = mittlayd();
    add_conversation(&mut state, LARS, "hero", "deception", false);
    let line = fallback_memory_line(&state, LARS, "hero", &[]).expect("первая встреча после лжи");
    assert!(fallback_memory_line(&state, LARS, "hero", &[format!("{line} Ларс отвечает: «Нет.»")]).is_none(), "второй раз не повторяется");
    assert!(memory_dc_shift_for(&npc_memory_of_hero(&state, LARS, "hero"), "deception") > 0);
}

#[test]
fn memory_is_a_pure_function_of_state() {
    let mut state = mittlayd();
    add_conversation(&mut state, LARS, "hero", "deception", false);
    add_deed(&mut state, "theft", "резная шкатулка", &[LARS], "public");
    assert_eq!(npc_memory_of_hero(&state, LARS, "hero"), npc_memory_of_hero(&state.clone(), LARS, "hero"));
    assert_eq!(memory_brief_entries(&state, LARS, "hero"), memory_brief_entries(&state, LARS, "hero"));
}

#[test]
fn insult_words_are_read_from_an_insult_to_someone_not_from_talk_about_it() {
    for message in [
        "Называю архивиста лжецом",
        "Оскорбляю посланницу",
        "Обзываю его трусом",
        "Плюю ему под ноги",
        "Ты жалкий трус!",
        "Вы — лжец, ваше величество",
    ] {
        assert!(insult_words(message), "{message}");
    }
    for message in [
        "Спрашиваю, кто назвал его лжецом",
        "Ты не трус, я знаю",
        "Убеждаю Ларса рассказать, кто переправлялся",
        "Говорю, что трусость стражи нас погубит",
    ] {
        assert!(!insult_words(message), "{message}");
    }
}

/// Оскорбление — разговор социального хода с поступком `insult` (Р24).
fn insult_turn(state: &Value, hero: &str, options: &Value) -> Vec<Value> {
    let validated = validate_npc_social_command(&insult_command(hero), state, options).expect("оскорбление принято");
    npc_social_events(&validated, state)
}

fn insult_command(hero: &str) -> Value {
    json!({
        "command_type": "RecordNpcSocialTurn", "command_id": "cmd-insult", "actor_id": hero,
        "conversation": {
            "id": "conversation:insult", "npc_id": LARS, "hero_id": hero,
            "player_message": "Называю Ларса лжецом", "npc_reply": insult_reply("Ларс"),
            "stance": "hostile", "disclosed_fact_ids": [], "relationship_delta": 0, "visibility": "party", "deed": "insult",
        },
    })
}

#[test]
fn insult_drops_the_relationship_without_a_roll_and_is_remembered_once() {
    let state = mittlayd();
    let persuade_before = dc(&state, LARS, "hero", PERSUADE);
    let threat_before = dc(&state, LARS, "hero", THREAT);
    let events = insult_turn(&state, "hero", &json!({ "isSocialController": true }));
    assert!(events.iter().all(|event| event["event_type"] != "AbilityCheckResolved"), "без броска");
    let adjusted: Vec<&Value> = events.iter().filter(|event| event["event_type"] == "NpcRelationshipAdjusted").collect();
    assert_eq!(adjusted.len(), 1, "{events:?}");
    assert_eq!(adjusted[0]["payload"]["reason"], "insult");
    assert_eq!(adjusted[0]["payload"]["delta"], relationship_shift::INSULTED);
    assert_eq!(relationship_shift::INSULTED, relationship_shift::BRIBE_REFUSED, "по аналогии с отвергнутой взяткой");

    let mut after = state.clone();
    for event in &events {
        after["social"] = apply_npc_social_event(&after["social"], event, &after, &NULL);
    }
    let memory = npc_memory_of_hero(&after, LARS, "hero");
    assert!(memory.has(RememberedKind::Insulted));
    assert_eq!(dc(&after, LARS, "hero", PERSUADE) - persuade_before, memory_dc_shift::INSULTED as f64);
    assert_eq!(dc(&after, LARS, "hero", THREAT), threat_before, "угроза от оскорбления не дорожает");
    let line = fallback_memory_line(&after, LARS, "hero", &[]).expect("строка при следующей встрече");
    assert!(line.contains("извинись"), "{line}");
    assert!(fallback_memory_line(&after, LARS, "hero", &[line.clone()]).is_none(), "упрёк звучит один раз");
    let brief = memory_brief_entries(&after, LARS, "hero");
    assert!(brief.iter().any(|entry| entry["deed"] == "insulted"), "{brief:?}");
    // Честный герой и другой NPC — как прежде.
    assert!(npc_memory_of_hero(&after, LARS, "mirel").is_empty());
    assert_eq!(dc(&after, LARS, "mirel", PERSUADE), persuade_before);
    assert!(npc_memory_of_hero(&after, OREN, "hero").is_empty());
}

#[test]
fn only_the_social_controller_records_an_insult_deed() {
    // Поступок пишет только сервер (контроллер разговора): та же команда не
    // от контроллера отклоняется целиком, сдвига отношения нет.
    let refused = validate_npc_social_command(&insult_command("hero"), &mittlayd(), &json!({})).expect_err("не контроллер");
    assert_eq!(refused.code, "NPC_SOCIAL_FORBIDDEN");
}
