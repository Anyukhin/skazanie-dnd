use serde_json::{json, Value};
use sk_dice::{DiceService, SequenceRng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

fn step(state: &Value, id: &str, action: &str) -> Result<Vec<Value>, String> {
    let c = json!({"command_type":"CampAction", "command_id":format!("camp-{id}-{action}"),
        "camp_action":action, "camp_id":"camp-a-short","camp_members":["a","b"],"actor_id":id,
        "server_authoritative":true, "house_rule_id":"skazanie:party-camp-v1"});
    let mut dice = ServiceDice::new(DiceService::deterministic(SequenceRng::new(vec![]), "camp"));
    let mut uuid = sequence_uuids("camp");
    let context = Context::from_json(&json!({"allowedActorIds":[id]}));
    match api::resolve_command(&c, state, &mut dice, &context, &mut uuid) {
        Ok(Outcome::Committed(result)) => Ok(result.events),
        Ok(Outcome::Pending { .. }) => Err("Непредвиденное ожидание".into()),
        Err(error) => Err(error.to_string()),
    }
}

#[test]
fn camp_replay_and_distance() {
    let state = json!({"sessionCode":"CAMP","partyMemberIds":["a","b"],"activePlayerId":"a",
        "players":[{"id":"a","character":"Ада","hp":5,"maxHp":10},{"id":"b","character":"Бран","hp":5,"maxHp":10}],
        "scene":{"location":"Переправа","turn":1}, "mechanics":{"positions":{"a":{"x":1,"y":1},"b":{"x":2,"y":2}}}});
    let mut far = state.clone();
    far["mechanics"]["positions"]["b"]["x"] = json!(30);
    assert!(step(&far, "a", "short").is_err());
    let mut events = step(&state, "a", "short").expect("Сбор у костра");
    let camp = replay_events(&state, &events).expect("Лагерь");
    assert_eq!(camp["mechanics"]["party_camp"]["active"], true);
    events.extend(step(&camp, "a", "ready").expect("Согласие"));
    let half = replay_events(&state, &events).expect("Первый голос");
    assert!(step(&half, "a", "depart").is_err());
    events.extend(step(&half, "b", "ready").expect("Второй голос"));
    let both = replay_events(&state, &events).expect("Согласие обоих");
    let end = step(&both, "b", "depart").expect("Общий отдых");
    events.extend(end.clone());
    let done = replay_events(&state, &events).expect("Общий журнал");
    assert_eq!(done["mechanics"]["party_camp"]["active"], false);
    assert_eq!(
        done["mechanics"]["party_camp"],
        replay_events(&both, &end).unwrap()["mechanics"]["party_camp"]
    );
}
