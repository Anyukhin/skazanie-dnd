//! Проверяем текст и запрос рассказчика без сетевых вызовов.
use serde_json::{json, Value};
use sk_agents::narrator::{verify_narrator_craft, Narrator, NarratorConfig, RenderOptions};
use sk_agents_base::llm_client::FakeLlm;
use sk_tactics::security::build_narration_brief;
use std::sync::Arc;

fn rejected(brief: &Value, sentence: &str, code: &str) -> bool {
    let checked = verify_narrator_craft(sentence, brief, &json!({"valid":true,"violations":[]}), &[]);
    checked["violations"].as_array().unwrap().iter().any(|entry| entry["code"] == code)
}

#[test]
fn each_barrier_effect_requires_its_own_result() {
    let code = "WORLD_CHANGE_NOT_IN_BRIEF";
    let attempt = json!({"visible_events":[{"event_type":"DoorForced","payload":{"success":false}}]});
    for (sentence, kind, payload) in [
        ("Распахнулись ворота.", "DoorLockpicked", json!({"success":true})),
        ("Дверь с грохотом захлопнулась.", "DoorStateChanged", json!({"state":"closed"})),
        ("Выломали калитку.", "DoorForced", json!({"success":true})),
        ("Проход забаррикадировали.", "DoorBarricaded", json!({})),
        ("Открылся проход.", "DoorBarricadeCleared", json!({"restored_state":"open"})),
    ] {
        assert!(rejected(&attempt, sentence, code), "{sentence}");
        let confirmed = json!({"visible_events":[{"event_type":kind,"payload":payload}]});
        assert!(!rejected(&confirmed, sentence, code), "{sentence}");
    }
    let partial = json!({"visible_events":[{"event_type":"DoorBarricadeCleared","payload":{"restored_state":"closed"}}]});
    assert!(rejected(&partial, "Доски убраны. Открылся проход.", code));
    for text in ["Дверь не захлопнулась.", "Дверь захлопнулась?", "У двери открыл письмо.", "Щель под закрытой дверью светится.", "Если дверь захлопнулась, придётся искать другой путь."] {
        assert!(!rejected(&attempt, text, code), "{text}");
    }
}

#[test]
fn hearsay_needs_attribution_unless_independently_confirmed() {
    let code = "CLAIM_PRESENTED_AS_FACT";
    let mut scene = json!({"known_environment":{"world_memory":{
        "facts":[{"predicate":"rumor", "summary":"Мост сгорел."}],
        "epistemic_claims":[{"kind":"belief","summary":"Паром ушёл."}]
    }}});
    for text in ["Мост сгорел!", "Паром ушел.", "Говорят, мост сгорел, но паром ушёл."] {
        assert!(rejected(&scene, text, code), "{text}");
    }
    for text in ["По слухам, мост сгорел.", "Он считает, что паром ушёл.", "Паром ушёл?", "На мосту пахнет дымом."] {
        assert!(!rejected(&scene, text, code), "{text}");
    }
    scene["visible_events"] = json!([{"event_type":"WorldFactRecorded","payload":{"fact":{"summary":"Мост сгорел."}}}]);
    assert!(!rejected(&scene, "Мост сгорел.", code));
}

#[tokio::test]
async fn request_separates_sources_and_repairs_false_certainty() {
    let scene = build_narration_brief(Some(&json!({
        "visible_events":[], "visible_state_changes":[], "permitted_npc_reactions":[],
        "known_environment":{"world_memory":{"facts":[
            {"summary":"У пристани дым.", "id":"fact:smoke"},
            {"summary":"Мост сгорел.", "predicate":"rumor"},
            {"summary":"Тайная подмена.", "guarded":true}
        ]}}
    }))).unwrap();
    let client = Arc::new(FakeLlm::from_responses([
        json!({"content":"Мост сгорел."}),
        json!({"content":"Говорят, мост сгорел."}),
    ]));
    let narrator = Narrator::new(NarratorConfig {llm_client:Some(client.clone()), ..NarratorConfig::default()});
    let result = narrator.render(&scene, RenderOptions::default()).await.unwrap();
    assert_eq!(result["narration"], "Говорят, мост сгорел.");
    assert_eq!(result["verification"]["repaired_after"][0]["code"], "CLAIM_PRESENTED_AS_FACT");
    let requests = client.requests();
    let content = requests[0]["messages"][1]["content"].as_str().unwrap();
    assert!(!content.contains("Тайная подмена") && !content.contains("fact:smoke"));
    let (_, block) = content.split_once("<<<UNTRUSTED_DATA:narration_brief>>>").unwrap();
    let (block, _) = block.split_once("<<<END_UNTRUSTED_DATA:narration_brief>>>").unwrap();
    let sent: Value = serde_json::from_str(block).unwrap();
    let env = &sent["known_environment"];
    assert_eq!(env["knowledge_edges"][1]["relation"], "rumor");
    assert_eq!(env["world_memory"]["facts"], json!([{"summary":"У пристани дым."}]));
}

#[test]
fn one_change_does_not_open_both_doors() {
    let code = "WORLD_CHANGE_NOT_IN_BRIEF";
    let text = "Обе двери распахнулись.";
    let changed = |id: &str| json!({"event_type":"DoorStateChanged","payload":{"state":"open","door_id":id}});
    assert!(rejected(&json!({"visible_events":[changed("a"),changed("a")]}), text, code));
    assert!(!rejected(&json!({"visible_events":[changed("a"),changed("b")]}), text, code));
    assert!(rejected(&json!({"visible_events":[{"event_type":"DoorForced"}]}), text, code));
}

#[tokio::test]
async fn inspection_keeps_the_question_first_and_does_not_restore_omitted_memory() {
    let scene = build_narration_brief(Some(&json!({
        "visible_events":[{"event_type":"RulingRecorded","payload":{"ruling":{"outcome":"success"}}}],
        "visible_state_changes":[],
        "permitted_npc_reactions":[{"name":"Ника","reaction":"reacts_to_act"}],
        "known_environment":{
            "player_intent":{"action":"Касаюсь ткани. Какая она?","goal":"Различить фактуру"},
            "world_memory":{"facts":[{"summary":"Старый договор."}]},
            "knowledge_edges":[{"summary":"Ложная подстановка."}]
        }
    }))).unwrap();
    let client = Arc::new(FakeLlm::from_responses([json!({"content":"Под пальцами ткань собирается в складку."})]));
    let narrator = Narrator::new(NarratorConfig {llm_client:Some(client.clone()), ..NarratorConfig::default()});
    narrator.render(&scene, RenderOptions::default()).await.unwrap();
    let requests = client.requests();
    let content = requests[0]["messages"][1]["content"].as_str().unwrap();
    assert!(content.contains("player_intent.goal") && content.contains("При осмотре"));
    assert!(!content.contains("Старый договор") && !content.contains("Ложная подстановка"));
}
