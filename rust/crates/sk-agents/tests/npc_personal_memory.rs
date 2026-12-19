//! Живая речь без сети. Сверяем и вход модели, и запись для сервера.

use std::sync::Arc;
use serde_json::{json, Value};
use sk_agents::npc_social_controller::NpcSocialController;
use sk_agents_base::llm_client::FakeLlm;
use sk_tactics::security::{UNTRUSTED_DATA_END, UNTRUSTED_DATA_START};

fn scene() -> Value {
    json!({
        "players":[{"id":"hero","character":"Ада"},{"id":"other","character":"Глеб"}],
        "social":{"npcs":[{"id":"inn","name":"Мира","role":"хозяйка","available":true},{"id":"port","name":"Орин","available":true}]},
        "scene":{"title":"Берег","location":"Трактир"}
    })
}

async fn ask(state: Value, message: &str, reply: &str, facts: Value, claims: Value) -> (Value, Value) {
    ask_checked(state, message, reply, facts, claims, Value::Null).await
}

async fn ask_checked(state: Value, message: &str, reply: &str, facts: Value, claims: Value, check: Value) -> (Value, Value) {
    let client = Arc::new(FakeLlm::from_responses([json!({
        "npc_id":"inn","stance":"neutral","reply":reply,"disclosed_fact_ids":facts,"disclosed_claim_ids":claims,
        "relationship_delta":0,"promise":null,"confidence":0.9
    })]));
    let controller = NpcSocialController::new(Some(client.clone())).with_living_voice();
    let result = controller.respond(&json!({"state":state,"message":message,"playerId":"hero","npcId":"inn","turnId":"today","checkOutcome":check})).await.unwrap().unwrap();
    let calls = client.requests();
    let text = calls[0]["messages"][1]["content"].as_str().unwrap();
    let (_, body) = text.split_once(&format!("{UNTRUSTED_DATA_START}:npc_social_brief>>>")).unwrap();
    let (body, _) = body.split_once(&format!("{UNTRUSTED_DATA_END}:npc_social_brief>>>")).unwrap();
    (serde_json::from_str(body).unwrap(), result)
}

#[tokio::test]
async fn holder_only_receives_the_secret_unlocked_for_this_hero_and_topic() {
    let mut state = scene();
    state["social"]["npcs"][0]["known_fact_ids"] = json!(["seal", "oath", "personal"]);
    state["worldMemory"] = json!({"facts":[
        {"id":"seal","predicate":"gm_secret","status":"active","visibility":"gm_only","summary":"Печать спрятана в колодце."},
        {"id":"oath","predicate":"gm_secret","status":"active","visibility":"gm_only","summary":"Клятву принял ткач."},
        {"id":"personal","predicate":"testimony","status":"active","visibility":"gm_only","summary":"Рыбак видел телегу."}
    ], "knowledge_ledger":[{"fact_id":"oath","hero_id":"other"}]});
    let success = json!({"skill":"persuasion","success":true,"npc_id":"inn"});
    for (message, check, allowed) in [
        ("Где печать?", Value::Null, false),
        ("Где печать?", json!({"skill":"persuasion","success":false,"npc_id":"inn"}), false),
        ("Где печать?", json!({"skill":"insight","success":true,"npc_id":"inn"}), false),
        ("Где печать?", json!({"skill":"persuasion","success":true,"npc_id":"port"}), false),
        ("Покажите дорогу.", success.clone(), false),
        ("Где печать?", success, true),
    ] {
        let (brief, _) = ask_checked(state.clone(), message, "Сейчас посмотрю.", json!([]), json!([]), check).await;
        let body = brief.to_string();
        assert_eq!(body.contains("Печать спрятана"), allowed, "{body}");
        assert_eq!(body.contains("\"seal\""), allowed);
        assert!(!body.contains("Клятву") && !body.contains("\"oath\""));
    }
    // Подбор по теме не обязан включать показание о телеге в ответ о печати.
    let (brief, result) = ask(state.clone(), "Что видел рыбак?", "Рыбак видел телегу.", json!(["personal"]), json!([])).await;
    assert!(brief["speakable_facts"].as_array().unwrap().iter().any(|row| row["id"] == "personal" && row["summary"] == "Рыбак видел телегу." && row["guarded"] == true));
    assert_eq!(result["reply_source"], "model");
    assert_eq!(result["conversation"]["disclosed_fact_ids"], json!(["personal"]));
    assert_eq!(result["visibility"], "specific_player");
    let (brief, _) = ask(state.clone(), "Кто дал клятву?", "Помню.", json!([]), json!([])).await;
    assert!(!brief.to_string().contains("Клятву принял ткач."));
    state["worldMemory"]["knowledge_ledger"][0]["hero_id"] = json!("hero");
    let (brief, _) = ask(state,"Кто дал клятву?","Помню.",json!([]),json!([])).await;
    assert!(brief.to_string().contains("Клятву принял ткач."));
}

#[tokio::test]
async fn short_question_preserves_terms_and_resolved_obligations_of_this_pair() {
    let mut state = scene();
    let turn = |i, words: &str| json!({"id":format!("c{i}"),"npc_id":"inn","hero_id":"hero","visibility":"party",
        "player_message":words,"npc_reply":"Принеси к утру."});
    let mut history = vec![turn(0,"Синяя печать нужна для расписки?")];
    history.extend((1..18).map(|i| turn(i, "Что на ужин?")));
    history.push(turn(18, "Напомни про расписку."));
    history.push(json!({"id":"other","npc_id":"inn","hero_id":"other","visibility":"specific_player",
        "player_message":"Где кошель?","npc_reply":"Ищи на крыше."}));
    state["social"]["conversations"] = json!(history);
    state["social"]["promises"] = json!([
        {"id":"a","hero_id":"hero","npc_id":"inn","direction":"party_to_npc","text":"отдать расписку","status":"fulfilled","resolved_at_minutes":3},
        {"id":"b","hero_id":"hero","npc_id":"inn","direction":"npc_to_party","text":"вернуть серебряную застёжку","status":"broken","resolution_reason":"deadline","resolved_at_minutes":5},
        {"id":"c","hero_id":"hero","npc_id":"inn","direction":"party_to_npc","text":"поставить чайник","status":"open"},
        {"id":"d","hero_id":"other","npc_id":"inn","direction":"party_to_npc","text":"чужой залог","status":"broken"},
        {"id":"e","hero_id":"hero","npc_id":"port","direction":"party_to_npc","text":"тайный груз","status":"fulfilled"}
    ]);
    let (brief, result) = ask(state,"А потом?","С тебя хватит, теперь мой черёд.",json!([]),json!([])).await;
    assert_eq!(result["reply_source"], "model");
    assert_eq!(brief["player_message"], "А потом?");
    assert!(brief["relevant_memory"].to_string().contains("Синяя печать"));
    assert_eq!(brief["open_promises"].as_array().unwrap().len(), 1);
    assert_eq!(brief["resolved_promises"][0]["status"], "fulfilled");
    assert_eq!(brief["resolved_promises"][1]["direction"], "npc_to_party");
    assert_eq!(brief["resolved_promises"][1]["resolution_reason"], "deadline");
    for hidden in ["чужой залог","тайный груз","на крыше"] {
        assert!(!brief.to_string().contains(hidden));
    }
}

#[tokio::test]
async fn stale_and_foreign_claims_cannot_reenter_through_dialogue_or_dossier() {
    let mut state = scene();
    state["worldMemory"] = json!({"epistemic_claims":[
        {"id":"false","holder_entity_id":"inn","kind":"rumor","truth_status":"refuted","summary":"Подвал пуст."},
        {"id":"theirs","holder_entity_id":"port","kind":"belief","visibility":"gm_only","claim":"Золото в ратуше."}
    ]});
    state["social"]["conversations"] = json!([{"id":"c","hero_id":"hero","npc_id":"inn","visibility":"party",
        "player_message":"А подвал?","npc_reply":"Всё вынесли.","disclosed_claim_ids":["false"]}]);
    state["social"]["npcs"][0]["dossier"] = json!([{"id":"d","hero_id":"hero","visibility":"party","summary":"Там пусто.",
        "disclosed_claims":[{"id":"false"}],"provenance":{"source_conversation_id":"older"}}]);
    let (brief, result) = ask(state,"Что нового?","Золото в ратуше.",json!([]),json!([])).await;
    for hidden in ["Подвал пуст","Всё вынесли","Там пусто","Золото в ратуше"] {
        assert!(!brief.to_string().contains(hidden));
    }
    assert_eq!(result["reply_source"], "fallback");
    assert!(!result["reply"].to_string().contains("Золото в ратуше"));
}

#[tokio::test]
async fn citations_follow_the_final_reply_without_blocking_free_paraphrase() {
    let mut state = scene();
    state["worldMemory"] = json!({"facts":[
        {"id":"gate","status":"active","visibility":"public","predicate":"location","summary":"Ворота заперты."},
        {"id":"ferry","status":"active","visibility":"public","predicate":"rumor","summary":"Паром затонул."}
    ]});
    let (brief, result) = ask(state.clone(),"Ворота заперты? Паром затонул?","Про паром только слухи.",json!(["gate","ferry"]),json!([])).await;
    let edges = brief["knowledge_edges"].as_array().unwrap();
    assert!(edges.iter().any(|e| e["relation"] == "rumor" && e.get("summary").is_none()));
    assert!(edges.iter().any(|e| e["relation"] == "fact"));
    assert_eq!(result["conversation"]["disclosed_fact_ids"], json!(["ferry"]));
    let (_, result) = ask(state,"Ворота заперты?","Проход закрыт.",json!(["gate"]),json!([])).await;
    assert_eq!(result["reply_source"], "model");
    assert_eq!(result["reply"], "Проход закрыт.");
}
