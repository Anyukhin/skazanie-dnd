//! «Принуждение» PHB 2014. Направление задаёт только сам заклинатель,
//! пока его концентрация связана хотя бы с одной живой целью.

use serde_json::{json, Value};
use sk_core::{game, js};

use crate::command::rules::rule_ids;
use crate::core::{command_with_rules, event_from};
use crate::pause::{rule, Halt};

const DIRECTIONS: [(&str, &str); 8] = [
    ("north", "на север"), ("north-east", "на северо-восток"), ("east", "на восток"), ("south-east", "на юго-восток"),
    ("south", "на юг"), ("south-west", "на юго-запад"), ("west", "на запад"), ("north-west", "на северо-запад"),
];

pub(crate) fn direction_index(name: &str) -> Option<usize> {
    DIRECTIONS.iter().position(|(id, _)| *id == name).map(|index| index + 1)
}

fn link<'a>(state: &'a Value, caster: &str) -> Option<&'a str> {
    if !game::uses_2014(state) || !game::combat_active(state) {
        return None;
    }
    game::mechanics(state).get("concentration")?.get(caster)?.get("effect_id")?.as_str().filter(|id| id.starts_with("compulsion:"))
}

fn affected(state: &Value, id: &str, caster: &str, effect: &str) -> bool {
    game::conditions(state, id).iter().any(|entry| {
        entry["id"] == "compelled" && entry["source_actor"] == caster && entry["effect_id"] == effect
            && js::number(entry.get("expires_at_seconds")) > crate::world_clock::world_time_seconds(state)
    })
}

pub(crate) fn active(state: &Value, caster: Option<&Value>) -> bool {
    let Some(caster) = caster.and_then(Value::as_str) else { return false };
    let Some(effect) = link(state, caster) else { return false };
    game::list_actors(state).into_iter().any(|target| game::is_living_actor(target) && affected(state, &game::actor_id(target), caster, effect))
}

fn card(direction: &str, label: &str) -> Value {
    json!({
        "id": format!("compulsion-{direction}"), "name": format!("Принуждение {label}"),
        "category": "class", "iconId": "compulsion", "actionType": "bonus_action", "target": "self", "range": 0,
        "description": format!("Все поражённые цели после своих действий пойдут {label}. Новая ячейка не нужна."),
        "sourceUrl": "https://5e14.dnd.su/spells/278-compulsion/",
        "mechanicsSupport": "partial", "supportNote": "Пока есть концентрация, преграды и опасные участки прерывают путь. После движения цель повторяет спасбросок Мудрости.",
        "effect": { "kind": "compulsion-direction", "direction": direction }
    })
}

pub(crate) fn cards() -> impl Iterator<Item = Value> {
    DIRECTIONS.into_iter().map(|(id, label)| card(id, label))
}

pub(crate) fn action_for(state: &Value, caster: Option<&Value>, requested: Option<&Value>) -> Option<Value> {
    let direction = requested?.as_str()?.strip_prefix("compulsion-")?;
    let (_, label) = DIRECTIONS.iter().find(|(id, _)| *id == direction)?;
    active(state, caster).then(|| card(direction, label))
}

/// Состав группы берётся из действующей связи. В команде нет списка
/// управляемых целей, номера эффекта или произвольного пути.
pub(crate) fn designate(state: &Value, command: &Value, caster: &str, direction: &str) -> Result<Vec<Value>, Halt> {
    let Some(effect) = link(state, caster) else { return Err(rule("Принуждение уже не действует", "COMBAT_ACTION_NOT_AVAILABLE")) };
    let source = command_with_rules(command, &[rule_ids::CONDITIONS]);
    let mut changes = Vec::new();
    for target in game::list_actors(state) {
        let id = game::actor_id(target);
        if game::is_living_actor(target) && affected(state, &id, caster, effect) {
            let payload = json!({
                "condition": "compulsion-direction", "spell_id": "compulsion", "spell_option": direction,
                "duration": "until-own-turn-end", "source_actor": caster, "effect_id": effect
            });
            changes.push(event_from(&source, "ConditionAdded", Some(payload), Some(&json!([id]))));
        }
    }
    if changes.is_empty() {
        return Err(rule("Не осталось целей Принуждения", "COMBAT_ACTION_NOT_AVAILABLE"));
    }
    Ok(changes)
}
