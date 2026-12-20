//! В общей сцене рассказчик различает личную версию и подлинную хронику.
use serde_json::json;
use sk_orchestrator::game_orchestrator::narration_story_context;

#[test]
fn narrator_keeps_witnesses_separate_and_excludes_private_sources() {
    let mut state = json!({
        "players":[{"id":"hero","character":"Ада"}],
        "scene":{"title":"Берег","location":"Трактир"},
        "social":{
            "npcs":[{"id":"inn","name":"Мира","available":true,"visibility":"party","location":"Трактир"},
                    {"id":"port","name":"Орин","available":true,"visibility":"party","location":"Трактир"}],
            "conversations":[{"id":"a","npc_id":"inn","hero_id":"hero","visibility":"party","recorded_at_minutes":12.5,
                 "player_message":"Где бочка?","npc_reply":"Красная бочка на пристани."}]
        },
        "modifiedMemories":[{"target_id":"inn","actor_id":"hero","source_kind":"NpcConversationRecorded",
        "event_id":"a","source_minutes":12.5,"mode":"replace","text":"Синяя бочка у мельницы."}]
    });
    let viewer = json!({"playerId":"hero","isPartyMember":true});
    let scene = narration_story_context(&state, &viewer, &[]).unwrap();
    assert_eq!(
        scene["present_npcs"][0]["subjective_memories"][0]["text"],
        "Синяя бочка у мельницы."
    );
    assert!(scene["present_npcs"][1]
        .get("subjective_memories")
        .is_none());
    assert_eq!(
        scene["recent_interactions"][0]["npc_reply"],
        "Красная бочка на пристани."
    );
    let other = narration_story_context(
        &state,
        &json!({"playerId":"other","isPartyMember":true}),
        &[],
    )
    .unwrap();
    assert!(!other.to_string().contains("Синяя бочка"));
    state["social"]["conversations"][0]["visibility"] = json!("specific_player");
    let private = narration_story_context(&state, &viewer, &[]).unwrap();
    assert!(
        !private.to_string().contains("Синяя бочка")
            && !private.to_string().contains("Красная бочка")
    );
}
