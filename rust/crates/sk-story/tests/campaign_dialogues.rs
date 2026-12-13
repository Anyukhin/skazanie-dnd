//! Сверка `campaign_dialogues` с эталоном JS (`fixtures/campaign-dialogues.json.gz`,
//! генератор `fixtures/gen-campaign-dialogues.mjs`): вызовы из тестов JS,
//! состояния корпуса Асстохана и случайный мусор.

mod common;

use common::{run, set_value, Args, Fixture, Outcome};
use serde_json::{json, Value};
use sk_story::campaign_dialogues::*;

fn call(name: &str, args: &Args) -> Option<Outcome> {
    let ok = |value: Value| Some(Ok(Some(value)));
    match name {
        "dialogueActionChecks" => {
            let action = args.value(0);
            let built = DialogueAction {
                command_type: sk_core::js::s(action.get("command_type")),
                catalog_id: None,
                informant_id: None,
                choice: action.get("choice").and_then(Value::as_str).map(str::to_string),
                proof: action.get("proof").and_then(Value::as_str).map(str::to_string),
            };
            ok(json!(dialogue_action_checks(&built)))
        }
        "normalizeDialogues" => Some(match normalize_dialogues(args.value(0)) {
            Ok(list) => Ok(Some(Value::Array(list.iter().map(Dialogue::to_json).collect()))),
            Err(message) => Err(message),
        }),
        "dialogueFor" => ok(dialogue_for(args.value(0), args.get(1)).map_or(Value::Null, Dialogue::to_json)),
        "dialogueProgress" => ok(dialogue_progress(args.value(0), args.str(1)).to_json()),
        "dialogueFlags" => ok(set_value(&dialogue_flags(args.value(0)))),
        "dialogueRevealFactId" => ok(json!(dialogue_reveal_fact_id(args.value(0), args.get(1)))),
        "dialogueGrantedFactIds" => ok(set_value(&dialogue_granted_fact_ids(args.value(0)))),
        "dialogueOptionUnlocked" => {
            let dialogue = DIALOGUES.iter().find(|entry| entry.id == args.str(1))?;
            let option = dialogue.options.iter().find(|entry| entry.id == args.str(2))?;
            ok(json!(dialogue_option_unlocked(args.value(0), dialogue, option)))
        }
        "dialogueOptionsFor" => ok(dialogue_options_for(args.value(0), args.get(1), args.get(2)).unwrap_or(Value::Null)),
        "normalizeDialogueState" => ok(normalize_dialogue_state(args.get(0))),
        "applyDialogueEvent" => ok(apply_dialogue_event(args.get(0), args.get(1))),
        "sceneDialoguesForViewer" => ok(scene_dialogues_for_viewer(args.value(0), args.get(1).and_then(|viewer| viewer.get("playerId")))),
        "dialogueCheckLine" => ok(json!(dialogue_check_line(args.get(0)))),
        _ => None,
    }
}

#[test]
fn campaign_dialogues_match_js() {
    let fixture = Fixture::load_gz(include_bytes!("../fixtures/campaign-dialogues.json.gz"));
    assert!(fixture.cases.len() > 5_000, "эталон полон: {}", fixture.cases.len());
    run(&fixture, call);
}

#[test]
fn catalog_round_trips_like_js() {
    // Каталог после проверки — та же форма, что у `DIALOGUES` в JS: эталон
    // хранит его хешем в случае `normalizeDialogues` на настоящих данных.
    let first = &DIALOGUES[0];
    assert_eq!(first.id, "astohan-ares");
    assert!(first.options.iter().any(|option| option.id == "task"));
}

#[test]
fn gedrik_does_not_contradict_the_death_of_vulkanis() {
    let gedrik = DIALOGUES.iter().find(|npc| npc.id == "astohan-gedrik").expect("Гедрик в Лагере Тихой Стражи");
    for id in ["confess-guilt", "confess-press", "sealed-deposition"] {
        let option = gedrik.options.iter().find(|item| item.id == id).expect("вариант показаний");
        let reply = &option.success.reply;
        assert_eq!(option.success.reveal, "camp-gedrik", "{id}");
        assert!(!reply.contains("дракон ушёл") && !reply.contains("ухода Вулканиса"), "{id}: {reply}");
    }
}

#[test]
fn follow_up_questions_obey_the_scene_and_the_evidence() {
    let mut state = json!({
        "campaignConcept": { "arc": {
            "version": "skazanie:scenario-arc-v1", "scenario_id": "astohan-dragon-hunt", "scenario_version": 1
        }},
        "scene": { "location": "Штормберг" },
        "social": { "npcs": [
            { "id": "astohan-ares", "location": "Штормберг" },
            { "id": "astohan-cliffs-maid", "location": "Замок Забытых Скал" },
            { "id": "astohan-sargat", "location": "Жаровня Вулканиса" }
        ] }
    });
    let ask = |state: &Value, npc, words| dialogue_option_for_utterance(state, npc, "hero", words);
    assert_eq!(ask(&state, "astohan-ares", "Почему на карте нет хуторов?"), Some(Some("map-gaps")));

    // Даже точная фраза не открывает ответ служанки в другой сцене
    // или с одной из двух улик. Проверяем и меню, и свободный ввод.
    let maid = "astohan-cliffs-maid";
    let question = "Что стало с тем камнем после казни?";
    assert_eq!(ask(&state, maid, question), Some(None));
    state["scene"]["location"] = json!("Замок Забытых Скал");
    let clue = |id: &str| json!({
        "predicate": "discovery", "visibility": "party",
        "supersedes_fact_id": format!("fact:secret:scenario:astohan-dragon-hunt:{id}")
    });
    let found = |state: &Value, npc: &str, id: &str| {
        let view = scene_dialogues_for_viewer(state, Some(&json!("hero")));
        view[npc]["options"].as_array().expect("меню собеседника").iter().any(|option| option["id"] == id)
    };
    for only in ["cliffs-maid", "cliffs-chapel"] {
        state["worldMemory"] = json!({ "facts": [clue(only)] });
        assert!(!found(&state, maid, "altar"));
        assert_eq!(ask(&state, maid, question), Some(None));
    }
    state["worldMemory"]["facts"] = json!([clue("cliffs-maid"), clue("cliffs-chapel")]);
    assert!(found(&state, maid, "altar"));
    assert_eq!(ask(&state, maid, question), Some(Some("altar")));

    // Одна улика позволяет спросить о доказательствах, но не заключить договор.
    let dragon = "astohan-sargat";
    state["scene"]["location"] = json!("Жаровня Вулканиса");
    assert!(!found(&state, dragon, "proof"));
    assert!(!found(&state, dragon, "reports"));
    state["worldMemory"]["facts"] = json!([clue("camp-gedrik"), clue("redstone-mill")]);
    assert!(found(&state, dragon, "proof"));
    assert!(found(&state, dragon, "reports"));
    assert!(!found(&state, dragon, "signature"));
    assert!(!found(&state, dragon, "treaty"));
    state["dialogues"] = json!({ "astohan-ares": { "flags": ["ares-signed-confession"] } });
    assert!(found(&state, dragon, "signature"));
    assert!(!found(&state, dragon, "proof"));
    assert!(!found(&state, dragon, "signed-treaty"));
}

#[test]
fn private_clue_cannot_select_an_informant_or_treaty_reply_by_name() {
    let mut state = json!({
        "campaignConcept": { "arc": {
            "version": "skazanie:scenario-arc-v1", "scenario_id": "astohan-dragon-hunt", "scenario_version": 1
        }},
        "scene": { "location": "Редстоуновка", "location_id": "astohan-redstone" },
        "social": { "npcs": [
            { "id": "astohan-toban", "location": "Редстоуновка" },
            { "id": "astohan-sargat", "location": "Жаровня Вулканиса" }
        ] },
        "worldMemory": {
            "knowledge_revealed": [
                { "hero_id": "first", "fact_id": "fact:secret:scenario:astohan-dragon-hunt:redstone-mill" },
                { "hero_id": "first", "fact_id": "fact:secret:scenario:astohan-dragon-hunt:camp-gedrik" }
            ],
            "facts": [{
                "predicate": "discovery", "visibility": "party",
                "supersedes_fact_id": "fact:secret:scenario:astohan-dragon-hunt:stormberg-journal-page"
            }]
        }
    });
    let check = |state: &Value, npc: &str, id: &str| {
        let dialogue = DIALOGUES.iter().find(|dialogue| dialogue.npc_id == npc).unwrap();
        let label = &dialogue.options.iter().find(|option| option.id == id).unwrap().label;
        assert_eq!(dialogue_option_for_utterance(state, npc, "first", label), Some(Some(id)));
        assert_eq!(dialogue_option_for_utterance(state, npc, "second", label), Some(None));
    };
    check(&state, "astohan-toban", "correspondence");
    check(&state, "astohan-toban", "expose");
    state["scene"] = json!({ "location": "Жаровня Вулканиса", "location_id": "astohan-vulkanis-brazier" });
    check(&state, "astohan-sargat", "reports");
    check(&state, "astohan-sargat", "treaty");
    let question = "Чьему слову ты поверишь?";
    assert_eq!(dialogue_option_for_utterance(&state, "astohan-sargat", "second", question), Some(Some("proof")));
}
