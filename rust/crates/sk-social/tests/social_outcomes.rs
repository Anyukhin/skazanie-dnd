//! План «Асстоханские равнины», задача 3.4 «Социальный исход — командой»:
//! подкуп названной суммой, Запугивание, Обман и Проницательность в свободной
//! реплике идут той же политикой проверки, что вариант диалога, а тайну
//! сценария хранитель открывает только после проверки — граница правил
//! `RecordNpcSocialTurn`, что бы ни написала модель.

use serde_json::{json, Value};
use sk_core::js;
use sk_social::npc_social::*;
use sk_social::social_words::*;

static NULL: Value = Value::Null;
const LARS: &str = "astohan-lars";
const SECRET: &str = "fact:secret:scenario:astohan-dragon-hunt:mittlayd-informant";

/// Митглайд кампании по сценарию Асстохана: Ларс с карточными СЛ и его тайна в памяти мира.
fn mittlayd() -> Value {
    let mut state = json!({
        "sessionCode": "S34",
        "activePlayerId": "hero",
        "partyMemberIds": ["hero"],
        "campaignConcept": { "arc": { "version": "skazanie:scenario-arc-v1", "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } },
        "scene": { "title": "Митглайд", "location": "Митглайд", "location_id": "astohan-mittlayd" },
        "mechanics": { "world_time": { "elapsed_minutes": 0 }, "combat": { "active": false } },
        "players": [{ "id": "hero", "name": "Борен", "currency": { "copper": 0, "silver": 0, "gold": 20, "platinum": 0 } }],
        "worldMemory": {
            "entities": [],
            "facts": [{ "id": SECRET, "subject": LARS, "predicate": "gm_secret", "object": "Ларс светит плошкой дракону", "status": "active", "visibility": "gm" }],
            "epistemic_claims": [],
        },
        "social": {
            "npcs": [{
                "id": LARS, "name": "Ларс", "role": "перевозчик", "location": "Митглайд",
                "social_dcs": { "persuasion": 15, "deception": 14, "intimidation": 14, "insight": 13 },
                "known_fact_ids": [SECRET], "visibility": "party", "available": true,
            }],
            "relationships": {},
            "conversations": [],
            "promises": [],
        },
    });
    let social = ensure_npc_social_state(&state["social"], &state, &NULL);
    state["social"] = social;
    state
}

fn policy(state: &Value, message: &str) -> Option<Value> {
    build_social_outcome_policy(&json!({ "state": state, "npcId": LARS, "heroId": "hero", "message": message, "turnId": "t1", "bribeReferenceCp": 2_000 }))
}

fn outcome(skill: &str, success: bool) -> Value {
    json!({ "check_id": "social-check:1", "npc_id": LARS, "skill": skill, "ability": "cha", "roll_id": "roll-1", "total": if success { 20 } else { 3 }, "modifier": 2, "success": success, "degree": if success { "success" } else { "failure" } })
}

fn turn(disclosed: Value, check: Option<&Value>) -> Value {
    let mut conversation = json!({
        "id": "conversation:lars", "npc_id": LARS, "hero_id": "hero",
        "player_message": "Кому ты светишь плошкой с пристани?", "npc_reply": "Ладно, слушай.",
        "stance": "guarded", "disclosed_fact_ids": disclosed, "relationship_delta": 0, "visibility": "party",
    });
    if let Some(check) = check {
        conversation["check"] = check.clone();
    }
    json!({ "command_type": "RecordNpcSocialTurn", "command_id": "cmd-1", "actor_id": "hero", "conversation": conversation })
}

#[test]
fn named_bribe_is_the_bribe_and_shifts_the_persuasion_dc_by_tier() {
    let state = mittlayd();
    let plain = policy(&state, "Убеждаю Ларса рассказать, кто переправлялся").expect("убеждение");
    let bribe = policy(&state, "Даю Ларсу пять золотых, пусть расскажет, кто переправлялся").expect("подкуп");
    assert_eq!(bribe["skill"], "persuasion");
    assert_eq!(bribe["bribe"]["amount_cp"], 500, "названная сумма, а не доля кошелька");
    // Опорная сумма — кошель 20 зм: ступени «монета» 1 зм, «кошель» 3 зм, «щедро» 8 зм.
    assert_eq!(bribe["bribe"]["tier_id"], "purse", "5 зм не меньше ступени «кошель»");
    assert_eq!(js_number(&plain["difficulty"]) - js_number(&bribe["difficulty"]), 2.0, "«кошель» снимает 2 СЛ");
    let digits = policy(&state, "Кладу перед Ларсом 5 зм").expect("подкуп цифрами");
    assert_eq!(digits["bribe"]["amount_cp"], 500);
    let coins = policy(&state, "Сую Ларсу десять монет").expect("монеты без металла");
    assert_eq!(coins["bribe"]["amount_cp"], 1_000, "«монеты» без металла — золотые");
    assert_eq!(coins["bribe"]["tier_id"], "generous");
}

#[test]
fn conditional_payment_is_neither_a_named_offer_nor_a_bribe_tier() {
    let state = mittlayd();
    for message in [
        "А если я дам тебе пять золотых, ты поможешь?",
        "Ты поможешь, если я предложу 5 зм?",
        "Что если я предлагаю монету?",
        "Заплачу пять золотых, если расскажешь всё.",
    ] {
        assert_eq!(named_coin_offer(message), None, "{message}");
        assert_eq!(policy(&state, message), None, "{message}");
    }
    for message in ["Даю пять золотых. А если этого мало?", "Даю тебе пять золотых, если мало — скажи."] {
        assert_eq!(policy(&state, message).expect("явный подкуп")["bribe"]["amount_cp"], 500, "{message}");
    }
}

#[test]
fn bribe_tier_is_measured_by_the_named_sum_not_by_words() {
    let state = mittlayd();
    let plain = js_number(&policy(&state, "Убеждаю Ларса").expect("убеждение")["difficulty"]);
    let tier = |message: &str| {
        let policy = policy(&state, message).unwrap_or_else(|| panic!("{message}"));
        (js::s(policy["bribe"].get("tier_id")), plain - js_number(&policy["difficulty"]), policy["bribe"]["amount_cp"].clone())
    };
    // Медяк — мелочь: монета отдана, СЛ не сдвинута, и «щедро» на словах этого не меняет.
    assert_eq!(tier("Даю Ларсу медяк"), ("token".into(), 0.0, json!(1)));
    assert_eq!(tier("Щедро даю Ларсу одну медную монету"), ("token".into(), 0.0, json!(1)));
    // Ровно порог ступени «монета» (5 % от 20 зм = 1 зм).
    assert_eq!(tier("Даю Ларсу 1 зм"), ("coin".into(), 1.0, json!(100)));
    assert_eq!(tier("Даю Ларсу 99 мм"), ("token".into(), 0.0, json!(99)), "на медяк меньше порога");
    // Выше верхней ступени — «щедро», не больше.
    assert_eq!(tier("Даю Ларсу 15 зм"), ("generous".into(), 3.0, json!(1_500)));
    // Мелочь — не подкуп и для отношения.
    let token = policy(&state, "Даю Ларсу медяк").expect("мелочь")["bribe"].clone();
    assert_eq!(social_check_relationship_delta(&outcome("persuasion", true), Some(&token)), relationship_shift::PERSUASION_SUCCESS);
}

#[test]
fn deeds_roll_the_same_card_and_dc_as_the_dialogue_variant() {
    let state = mittlayd();
    for (deed, word, skill) in [
        ("Хватаю Ларса за ворот и обещаю утопить, если не скажет правду", "Угрожаю Ларсу", "intimidation"),
        ("Слежу за Ларсом, не врёт ли он", "Проницательно изучаю Ларса", "insight"),
        ("Притворяюсь гонцом маршала перед Ларсом", "Обманываю Ларса", "deception"),
    ] {
        let by_deed = policy(&state, deed).unwrap_or_else(|| panic!("{deed}"));
        let by_word = policy(&state, word).unwrap_or_else(|| panic!("{word}"));
        assert_eq!(by_deed["skill"], skill, "{deed}");
        assert_eq!(by_deed["skill"], by_word["skill"], "{deed}");
        assert_eq!(by_deed["difficulty"], by_word["difficulty"], "та же СЛ карточки: {deed}");
        assert!(by_deed.get("bribe").is_none(), "без монет подкупа нет: {deed}");
    }
}

#[test]
fn assault_is_not_intimidation() {
    // Удар — нападение (задача 3.5), его социальная проверка не перехватывает.
    assert_eq!(free_reply_social_skill("Бью Ларса кулаком"), None);
    assert_eq!(free_reply_social_skill("Атакую Ларса"), None);
    assert_eq!(free_reply_social_skill("Хватаю Ларса за ворот, пусть скажет имя, иначе пожалеешь"), Some("intimidation"));
}

#[test]
fn scenario_secret_stays_locked_until_a_check_opens_it() {
    let state = mittlayd();
    assert!(locked_scenario_secret_fact_ids(&state, LARS, None, "").contains(SECRET), "без проверки заперта");
    assert!(locked_scenario_secret_fact_ids(&state, LARS, Some(&outcome("insight", false)), "").contains(SECRET), "провал не открывает");
    assert!(locked_scenario_secret_fact_ids(&state, LARS, Some(&outcome("insight", true)), "").is_empty(), "навык тайны открывает");
    assert!(locked_scenario_secret_fact_ids(&state, LARS, Some(&outcome("intimidation", true)), "").is_empty(), "нажим открывает");
    let mut elsewhere = outcome("intimidation", true);
    elsewhere["npc_id"] = json!("astohan-toban");
    assert!(locked_scenario_secret_fact_ids(&state, LARS, Some(&elsewhere), "").contains(SECRET), "чужая проверка не в счёт");
    assert!(locked_scenario_secret_fact_ids(&state, "astohan-toban", None, "").iter().all(|id| !id.ends_with("mittlayd-informant")), "Тобан тайну Ларса не хранит");

    let mut found = mittlayd();
    found["worldMemory"]["knowledge_revealed"] = json!([{ "fact_id": SECRET, "hero_id": "hero" }]);
    assert!(locked_scenario_secret_fact_ids(&found, LARS, None, "").is_empty(), "узнанное уже не тайна");
    let mut authored = mittlayd();
    authored["dialogues"] = json!({ "lars": { "granted": [SECRET] } });
    assert!(locked_scenario_secret_fact_ids(&authored, LARS, None, "").is_empty(), "авторское условие уже выполнено");

    let mut plain_world = mittlayd();
    plain_world.as_object_mut().expect("объект").remove("campaignConcept");
    assert!(locked_scenario_secret_fact_ids(&plain_world, LARS, None, "").is_empty(), "без сценария граница не действует");
}

#[test]
fn record_social_turn_withholds_the_secret_without_a_check_and_reveals_it_after_one() {
    let state = mittlayd();
    let context = json!({ "isSocialController": true });
    let validated = validate_npc_social_command(&turn(json!([SECRET]), None), &state, &context).expect("реплика принята");
    assert_eq!(validated["conversation"]["disclosed_fact_ids"], json!([]), "модель назвала тайну — сервер вычеркнул");
    let events = npc_social_events(&validated, &state);
    assert!(events.iter().all(|event| event["event_type"] != "KnowledgeRevealed"), "без проверки знание не рождается");

    let failure = outcome("deception", false);
    let validated = validate_npc_social_command(&turn(json!([SECRET]), Some(&failure)), &state, &json!({ "isSocialController": true, "socialCheckOutcome": failure })).expect("провал записан");
    assert_eq!(validated["conversation"]["disclosed_fact_ids"], json!([]), "раскрытый обман тайну не открывает");

    let success = outcome("intimidation", true);
    let validated = validate_npc_social_command(&turn(json!([SECRET]), Some(&success)), &state, &json!({ "isSocialController": true, "socialCheckOutcome": success })).expect("успех записан");
    assert_eq!(validated["conversation"]["disclosed_fact_ids"], json!([SECRET]));
    let events = npc_social_events(&validated, &state);
    let revealed: Vec<&Value> = events.iter().filter(|event| event["event_type"] == "KnowledgeRevealed").collect();
    assert_eq!(revealed.len(), 1, "после успеха хранитель говорит");
    assert_eq!(revealed[0]["payload"]["fact_id"], SECRET);

    // Ведущий (не контроллер разговора) пишет реплику сам — граница его не касается.
    let admin = validate_npc_social_command(&turn(json!([SECRET]), None), &state, &json!({ "isAdmin": true })).expect("ведущему можно");
    assert_eq!(admin["conversation"]["disclosed_fact_ids"], json!([SECRET]));
}

#[test]
fn outcome_moves_the_relationship() {
    use relationship_shift::*;
    let bribe = json!({ "amount_cp": 500, "dc_shift": -2, "insulted": false });
    assert_eq!(social_check_relationship_delta(&outcome("persuasion", true), Some(&bribe)), BRIBE_ACCEPTED);
    assert_eq!(social_check_relationship_delta(&outcome("persuasion", true), None), PERSUASION_SUCCESS);
    assert_eq!(social_check_relationship_delta(&outcome("intimidation", false), None), INTIMIDATION_FAILURE);
    assert_eq!(social_check_relationship_delta(&outcome("deception", false), None), DECEPTION_EXPOSED);
    assert_eq!(social_check_relationship_delta(&outcome("insight", true), None), 0);
    let state = mittlayd();
    let failure = outcome("deception", false);
    let mut command = turn(json!([]), Some(&failure));
    command["conversation"]["relationship_delta"] = json!(2);
    // Дельту модели по-прежнему зажимает нормализация (±2, провал не теплеет)…
    let model_only = validate_npc_social_command(&command, &state, &json!({ "isSocialController": true, "socialCheckOutcome": failure })).expect("провал записан");
    assert_eq!(model_only["relationship_delta"], 0);
    // …а исход проверки сервер проводит мимо зажима тем же событием отношения.
    let context = json!({ "isSocialController": true, "socialCheckOutcome": failure, "socialOutcomeRelationshipDelta": DECEPTION_EXPOSED });
    let validated = validate_npc_social_command(&command, &state, &context).expect("провал записан");
    assert_eq!(validated["relationship_delta"], DECEPTION_EXPOSED);
    let events = npc_social_events(&validated, &state);
    let shift = events.iter().find(|event| event["event_type"] == "NpcRelationshipAdjusted").expect("отношение сдвинуто");
    assert_eq!(shift["payload"]["delta"], DECEPTION_EXPOSED);
    // Без проверки серверная дельта не действует: её нельзя подсунуть контекстом голой реплики.
    let bare = validate_npc_social_command(&turn(json!([]), None), &state, &json!({ "isSocialController": true, "socialOutcomeRelationshipDelta": -25 })).expect("реплика");
    assert_eq!(bare["relationship_delta"], 0);
}

/// Ломар хранит две тайны: записи о барьере и оберег от огня.
fn lomar_tower() -> Value {
    let mut state = mittlayd();
    state["scene"] = json!({ "title": "Башня", "location": "Башня Ломара", "location_id": "astohan-lomar-tower" });
    state["social"]["npcs"] = json!([{ "id": "astohan-lomar", "name": "Ломар", "role": "маг", "location": "Башня Ломара", "visibility": "party", "available": true }]);
    let social = ensure_npc_social_state(&state["social"], &state, &NULL);
    state["social"] = social;
    state
}

#[test]
fn one_check_opens_one_secret_the_one_asked_about() {
    let state = lomar_tower();
    let lomar = "astohan-lomar";
    let mut arcana = outcome("arcana", true);
    arcana["npc_id"] = json!(lomar);
    let mut pressure = outcome("persuasion", true);
    pressure["npc_id"] = json!(lomar);
    let held = unfound_held_secrets(&state, lomar);
    assert_eq!(held.len(), 2, "у Ломара две тайны");
    // Навык вне социальных проверок разговора тайну не открывает.
    assert!(opened_scenario_secret(&state, lomar, Some(&arcana), "").is_none());
    let first = opened_scenario_secret(&state, lomar, Some(&pressure), "Расскажи, что знаешь").expect("первая");
    assert_eq!(first.clue_id, "tower-barrier-notes", "без темы — первая по сценарию");
    let asked = opened_scenario_secret(&state, lomar, Some(&pressure), "Что за защита от огня лежит у тебя в лаборатории?").expect("по теме");
    assert_eq!(asked.clue_id, "tower-fire-ward", "тема реплики выбирает тайну");
    let locked = locked_scenario_secret_fact_ids(&state, lomar, Some(&pressure), "Что за защита от огня лежит у тебя в лаборатории?");
    assert_eq!(locked.len(), 1, "вторая остаётся запертой");
    assert!(locked.contains(&first.fact_id));
}

#[test]
fn successful_insight_hears_the_topic_never_the_clue() {
    let state = lomar_tower();
    let lomar = "astohan-lomar";
    let mut insight = outcome("insight", true);
    insight["npc_id"] = json!(lomar);
    // Навыка Проницательности у тайн Ломара нет: тайна не открыта, но слышно, о чём он молчит.
    let turn_result = scenario_secret_turn(&state, lomar, Some(&insight), "Слежу, не врёт ли он", false).expect("исход");
    let SecretTurn::Withholds { topic } = &turn_result else { panic!("ждали недоговорённое: {turn_result:?}") };
    assert_eq!(topic, "записи мага о барьере Древа");
    let mut conversation = json!({ "npc_id": lomar, "npc_reply": "Ломар отвечает ровно.", "disclosed_fact_ids": [] });
    apply_secret_turn(&mut conversation, &turn_result, "Ломар", "insight", true);
    let reply = js::s(conversation.get("npc_reply"));
    assert!(reply.contains("записи мага о барьере Древа"), "{reply}");
    for secret in unfound_held_secrets(&state, lomar) {
        assert!(!reply.contains(&secret.clue), "текста улики нет: {reply}");
    }
    assert_eq!(conversation["disclosed_fact_ids"], json!([]));
    // Провал — ничего.
    let mut failure = insight.clone();
    failure["success"] = json!(false);
    assert!(scenario_secret_turn(&state, lomar, Some(&failure), "", false).is_none());
    // Скрывать нечего — честное «не похоже»; иной секрет ведущего — молчание.
    let mut plain = mittlayd();
    plain.as_object_mut().expect("объект").remove("campaignConcept");
    let mut lars_insight = outcome("insight", true);
    lars_insight["npc_id"] = json!(LARS);
    assert_eq!(scenario_secret_turn(&plain, LARS, Some(&lars_insight), "", false), Some(SecretTurn::NothingHidden));
    assert_eq!(scenario_secret_turn(&plain, LARS, Some(&lars_insight), "", true), None);
}

#[test]
fn opened_secret_is_told_by_the_server_and_passes_the_rules_boundary() {
    let state = mittlayd();
    let success = outcome("intimidation", true);
    let message = "Кто смотрит с неба?";
    let told = scenario_secret_turn(&state, LARS, Some(&success), message, false).expect("хранитель говорит");
    let SecretTurn::Tells(secret) = &told else { panic!("ждали рассказ: {told:?}") };
    assert_eq!(secret.fact_id, SECRET);
    let mut command = turn(json!([]), Some(&success));
    apply_secret_turn(&mut command["conversation"], &told, "Ларс", "intimidation", false);
    assert_eq!(command["conversation"]["disclosed_fact_ids"], json!([SECRET]));
    assert!(js::s(command["conversation"].get("npc_reply")).contains(&secret.clue), "улика звучит текстом");
    let validated = validate_npc_social_command(&command, &state, &json!({ "isSocialController": true, "socialCheckOutcome": success })).expect("принято");
    let events = npc_social_events(&validated, &state);
    assert_eq!(events.iter().filter(|event| event["event_type"] == "KnowledgeRevealed" && event["payload"]["fact_id"] == SECRET).count(), 1);
    // Авторская правда короля проверкой разговора не открывается.
    let mut ares = outcome("deception", true);
    ares["npc_id"] = json!("astohan-ares");
    assert!(opened_scenario_secret(&state, "astohan-ares", Some(&ares), "").is_none());
    assert!(locked_scenario_secret_fact_ids(&state, "astohan-ares", Some(&ares), "").iter().all(|id| AUTHORED_SCENARIO_TRUTH_FACT_IDS.contains(&id.as_str())));
}

const ASH_GATE: &str = "fact:secret:scenario:astohan-dragon-hunt:ash-gate";

/// Штормберг: маршал Ивара — второй путь к улике `ash-gate` Пепельной
/// заставы (решение владельца Р14). `known` — её знание из создания кампании,
/// `fact` — есть ли уже факт тайны (его пишет переход сцены на заставу).
fn stormberg(known: bool, fact: bool) -> Value {
    let mut state = mittlayd();
    state["scene"] = json!({ "title": "Штормберг", "location": "Штормберг", "location_id": "astohan-stormberg" });
    state["worldMemory"]["facts"] = if fact {
        json!([{ "id": ASH_GATE, "subject": "astohan-ash-watch", "predicate": "gm_secret", "object": "Засов снят изнутри", "status": "active", "visibility": "gm" }])
    } else {
        json!([])
    };
    let known_ids = if known { json!([ASH_GATE]) } else { json!([]) };
    state["social"]["npcs"] = json!([{ "id": "astohan-ivara", "name": "Ивара", "role": "маршал", "location": "Штормберг", "known_fact_ids": known_ids, "visibility": "party", "available": true }]);
    let social = ensure_npc_social_state(&state["social"], &state, &NULL);
    state["social"] = social;
    state
}

#[test]
fn neighbour_holder_tells_a_clue_of_another_place_only_once_its_fact_exists() {
    let ivara = "astohan-ivara";
    let message = "Что не так было с воротами заставы?";
    let mut persuasion = outcome("persuasion", true);
    persuasion["npc_id"] = json!(ivara);
    // До заставы факта нет: рассказать нечего, но тайна заперта — модель её не назовёт.
    let before = stormberg(true, false);
    assert_eq!(unfound_held_secrets(&before, ivara).iter().map(|secret| secret.clue_id.as_str()).collect::<Vec<_>>(), ["ash-gate"]);
    assert!(opened_scenario_secret(&before, ivara, Some(&persuasion), message).is_none());
    assert!(locked_scenario_secret_fact_ids(&before, ivara, Some(&persuasion), message).contains(ASH_GATE));
    // Отряд побывал на заставе и провалил поиск: факт есть — Ивара называет улику.
    let after = stormberg(true, true);
    let told = scenario_secret_turn(&after, ivara, Some(&persuasion), message, false).expect("исход");
    let SecretTurn::Tells(secret) = &told else { panic!("ждали рассказ: {told:?}") };
    assert_eq!(secret.fact_id, ASH_GATE);
    assert_eq!(secret.location_id, "astohan-ash-watch");
    let mut command = turn(json!([]), Some(&persuasion));
    command["conversation"]["npc_id"] = json!(ivara);
    command["conversation"]["id"] = json!("conversation:ivara");
    command["conversation"]["player_message"] = json!(message);
    apply_secret_turn(&mut command["conversation"], &told, "Ивара", "persuasion", false);
    let validated = validate_npc_social_command(&command, &after, &json!({ "isSocialController": true, "socialCheckOutcome": persuasion })).expect("граница правил принимает");
    let events = npc_social_events(&validated, &after);
    assert_eq!(events.iter().filter(|event| event["event_type"] == "KnowledgeRevealed" && event["payload"]["fact_id"] == ASH_GATE).count(), 1);
    // Кампания, созданная до хранителей: Ивара этого не знает — и не говорит.
    let old = stormberg(false, true);
    assert!(opened_scenario_secret(&old, ivara, Some(&persuasion), message).is_none());
    // Провал проверки — ничего.
    let mut failure = persuasion.clone();
    failure["success"] = json!(false);
    assert!(opened_scenario_secret(&after, ivara, Some(&failure), message).is_none());
}

fn js_number(value: &Value) -> f64 {
    value.as_f64().unwrap_or(f64::NAN)
}
