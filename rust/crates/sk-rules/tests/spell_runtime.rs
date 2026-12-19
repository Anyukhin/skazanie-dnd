//! Запуск из корня: node eval/spell-rust-report.mjs
//! Одно намерение на карточку, до первого окна решения. Не оценка полноты правил.
use serde_json::{json, Value};
use sk_combat_content::combat_spells::{canonical_combat_spell_for, spell_catalog_info};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::{
    context::{sequence_uuids, Context},
    dice_record::ServiceDice,
    normalize::normalize_campaign_state,
    outcome::Outcome,
    replay::replay_events,
    resolve::api,
};
use std::{
    collections::HashSet,
    fs::File,
    io::{BufRead, BufReader, Write},
    path::PathBuf,
};

struct Extreme(bool);

impl Rng for Extreme {
    fn randint(&mut self, min: i64, max: i64) -> Result<i64, DiceError> {
        Ok(if self.0 { max } else { min })
    }
}

fn probe(case: &Value, initial: &Value, actor: &str, high: bool) -> Value {
    let id = case["id"].as_str().unwrap();
    let context =
        Context::from_json(&json!({"serverAuthoritativeCombat":true,"allowedActorIds":[actor]}));
    let mut random = ServiceDice::new(DiceService::deterministic(Extreme(high), "audit"));
    let outcome = match api::resolve_command(
        &case["command"],
        initial,
        &mut random,
        &context,
        &mut sequence_uuids("audit"),
    ) {
        Err(error) => return json!({"code":error.code(),"reason":format!("{error:?}")}),
        Ok(outcome) => outcome,
    };
    let events = &outcome.resolved().events;
    let wire: Vec<Value> = serde_json::from_slice(&serde_json::to_vec(events).unwrap()).unwrap();
    let after = replay_events(initial, &wire).unwrap();
    assert!(
        after == replay_events(initial, events).unwrap(),
        "{id}: после сериализации изменился replay"
    );
    if matches!(outcome, Outcome::Pending { .. }) {
        assert!(
            after["mechanics"]["combat"]["reaction_window"].is_object(),
            "{id}: нет окна реакции"
        );
        return json!({"code":"pending"});
    }
    assert!(
        events
            .iter()
            .any(|e| e["event_type"] == "SpellCast" || e["event_type"] == "CombatActionUsed"),
        "{id}: нет события применения"
    );
    match id {
        "goodberry" => {
            let items = after["players"][0]["inventory"].as_array().unwrap();
            let batches: Vec<_> = items
                .iter()
                .filter(|item| item["source_spell_id"] == id)
                .collect();
            assert_eq!(batches.len(), 1);
            assert_eq!(batches[0]["quantity"], 10);
        }
        "warding-bond" => {
            let effects = after["mechanics"]["conditions"]["ally"].as_array().unwrap();
            assert!(
                effects.iter().any(|c| c["id"] == id && c["spell_id"] == id),
                "Нет связи на союзнике"
            );
        }
        _ => {}
    }
    json!({"code":"committed","events":events.iter().map(|e| &e["event_type"]).collect::<Vec<_>>()})
}

#[test]
#[ignore = "Сценарии готовит node eval/spell-rust-report.mjs"]
fn catalog_commands_2014() {
    let dir = PathBuf::from(
        std::env::var("SK_SPELL_RUN").expect("Запустите node eval/spell-rust-report.mjs"),
    );
    let input = BufReader::new(File::open(dir.join("cases.jsonl")).unwrap());
    let mut output = File::create_new(dir.join("report.jsonl")).unwrap();
    let edition = json!({"rulesetId":"dnd_5e_2014"});
    let mut seen = HashSet::new();
    let mut failed = Vec::new();
    for line in input.lines() {
        let case: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let id = case["id"].as_str().unwrap();
        assert!(seen.insert(id.to_owned()), "Повтор {id}");
        assert_eq!(case["command"]["spell_id"], id);
        assert_eq!(case["state"]["ruleset_id"], edition["rulesetId"]);
        let card = canonical_combat_spell_for(Some(&case["id"]), Some(&edition)).unwrap();
        let initial = normalize_campaign_state(&case["state"]).unwrap();
        let foreign = probe(&case, &initial, "ally", false);
        let low = probe(&case, &initial, "caster", false);
        let high = probe(&case, &initial, "caster", true);
        let status = &card["mechanicsSupport"];
        let expected = match status.as_str().unwrap() {
            "heuristic" => "MECHANICS_NOT_VERIFIED",
            "ruling-only" => "RULING_REQUIRED",
            "verified" | "partial" => "committed",
            other => panic!("{id}: неизвестный статус {other}"),
        };
        let row = json!({"id":id, "status":status, "profile":case["status"], "grant":case["grant"],
            "foreign":foreign["code"], "low":low, "high":high});
        writeln!(output, "{row}").unwrap();
        if foreign["code"] != "ACTOR_FORBIDDEN"
            || *status != case["status"]
            || high["code"] != expected
            || !(low["code"] == expected || (expected == "committed" && low["code"] == "pending"))
        {
            failed.push(row);
        }
    }
    assert_eq!(seen.len(), 439);
    assert_eq!(spell_catalog_info(Some(&edition))["count"], seen.len());
    assert!(failed.is_empty(), "Расхождения: {failed:#?}");
}
