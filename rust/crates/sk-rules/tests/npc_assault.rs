//! Нападение на мирного NPC (`AssaultNpc`, план Асстохана 3.5): штатный путь,
//! отказы, права и replay. Эталона JS у правила нет — оно появилось на Rust.
//! Идемпотентность по ключу — контракт `test/hostile-words-api.test.mjs`.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct NoRolls;

impl Rng for NoRolls {
    fn randint(&mut self, _minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        panic!("нападение на мирного NPC не бросает кости")
    }
}

fn ferry() -> Value {
    json!({
        "sessionCode": "ASSAULT", "campaign": "Переправа", "partyMemberIds": ["hero"], "activePlayerId": "hero",
        "ruleset_id": "dnd_5e_2014", "ruleset_version": "2014.1.0",
        "players": [{ "id": "hero", "name": "Борен", "character": "Борен", "hp": 20, "maxHp": 20, "armor": 14, "x": 1, "y": 1 }],
        "enemies": [],
        "scene": { "turn": 1, "title": "Переправа", "location": "Переправа", "location_id": "ferry" },
        "social": { "npcs": [
            { "id": "lars", "name": "Ларс", "role": "перевозчик", "location": "Переправа", "location_id": "ferry", "available": true },
            { "id": "away", "name": "Бранн", "location": "Митглайд", "location_id": "mittlayd", "available": true },
        ] },
        "engine_mode": "enforce",
    })
}

fn assault(npc_id: &str) -> Value {
    json!({ "command_type": "AssaultNpc", "command_id": format!("assault-{npc_id}"), "actor_id": "hero", "npc_id": npc_id })
}

fn resolve(command: &Value, state: &Value, context: Value) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRolls, "assault"));
    let mut uuid = sequence_uuids("assault");
    match api::resolve_command(command, state, &mut dice, &Context::from_json(&context), &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => Err("нападение не ждёт решения".into()),
        Err(error) => Err(error.to_string()),
    }
}

fn events_of<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|event| event["event_type"] == kind).collect()
}

#[test]
fn assault_records_violence_and_relationship_without_damage_and_replays() {
    let state = ferry();
    let events = resolve(&assault("lars"), &state, json!({ "allowedActorIds": ["hero"] })).expect("нападение проходит");
    let assaulted = events_of(&events, "NpcAssaulted");
    assert_eq!(assaulted.len(), 1);
    assert_eq!(assaulted[0]["payload"]["npc_id"], "lars");
    assert_eq!(assaulted[0]["payload"]["npc_name"], "Ларс");
    assert_eq!(assaulted[0]["payload"]["hero_id"], "hero");
    let relationship = events_of(&events, "NpcRelationshipAdjusted");
    assert_eq!(relationship.len(), 1, "{events:#?}");
    assert_eq!(relationship[0]["payload"]["tier_after"], "unfriendly");
    for kind in ["DamageApplied", "AttackResolved", "CombatStarted", "NpcHarmed"] {
        assert!(events_of(&events, kind).is_empty(), "без урона и боя: {kind}");
    }

    let after = replay_events(&state, &events).expect("replay");
    let again = replay_events(&state, &events).expect("replay повтором");
    assert_eq!(after, again, "replay детерминирован");
    let deeds = after["world_deeds"]["deeds"].as_array().cloned().unwrap_or_default();
    let deed = deeds.iter().find(|deed| deed["kind"] == "violence").unwrap_or_else(|| panic!("насилие в книге деяний: {deeds:#?}"));
    assert_eq!(deed["subject"], "Ларс");
    assert_eq!(deed["actor_ids"], json!(["hero"]));
    assert_eq!(deed["witness_ids"], json!(["lars"]), "сам Ларс — свидетель");
    assert!(after["mechanics"]["combat"]["active"] != true, "бой не начат");
}

#[test]
fn assault_refuses_absent_armed_and_foreign_targets() {
    let state = ferry();
    let refuse = |command: &Value, state: &Value, context: Value| resolve(command, state, context).expect_err("отказ");
    assert!(refuse(&assault("away"), &state, json!({ "allowedActorIds": ["hero"] })).contains("NPC_NOT_PRESENT"));
    assert!(refuse(&assault("nobody"), &state, json!({ "allowedActorIds": ["hero"] })).contains("NPC_NOT_PRESENT"));
    // Чужой герой — отказ правами до нападения.
    let forbidden = refuse(&assault("lars"), &state, json!({ "allowedActorIds": ["someone-else"] }));
    assert!(!forbidden.is_empty());
    // В бою слова идут атакой по карте, а не этой командой.
    let mut fighting = state.clone();
    fighting["mechanics"] = json!({ "combat": { "active": true, "round": 1, "active_index": 0, "initiative": [{ "actor_id": "hero", "total": 10 }] } });
    assert!(refuse(&assault("lars"), &fighting, json!({ "allowedActorIds": ["hero"] })).contains("COMBAT_ACTIVE"));
}
