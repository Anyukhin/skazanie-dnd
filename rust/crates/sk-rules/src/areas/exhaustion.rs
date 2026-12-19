//! Истощение от сияния прекращается вместе с породившей его областью.
//! Храним происхождение каждой из шести ступеней, чтобы потеря концентрации
//! одного заклинателя не лечила обычное истощение или эффект другого.
use serde_json::{json, Map, Value};
use sk_core::game;

fn origin(entry: &Value) -> Value {
    json!({"effect_id":entry["effect_id"],"source_actor":entry["source_actor"],"spell_id":entry["spell_id"]})
}
fn level_record<'a>(state: &'a Value, target: &str, level: i64) -> Option<&'a Value> {
    let id = format!("exhaustion:{level}");
    game::conditions(state, target)
        .iter()
        .find(|condition| condition["id"] == id)
}

fn stamp(fields: &mut Map<String, Value>, levels: Vec<Value>) {
    let Some(last) = levels.last() else { return };
    for key in ["effect_id", "source_actor", "spell_id"] {
        fields.insert(key.into(), last[key].clone());
    }
    fields.insert("exhaustion_sources_version".into(), json!(1));
    fields.insert("exhaustion_sources".into(), Value::Array(levels));
}

pub(crate) fn increase(state: &Value, target: &str, level: i64, added: &mut Map<String, Value>) {
    if !game::uses_2014(state)
        || added.get("spell_id").and_then(Value::as_str) != Some("sickening-radiance")
    {
        return;
    }
    let current = level_record(state, target, level);
    let mut levels = current
        .and_then(|entry| entry.get("exhaustion_sources"))
        .and_then(Value::as_array)
        .filter(|levels| levels.len() == level as usize)
        .cloned()
        .unwrap_or_else(|| vec![origin(current.unwrap_or(&Value::Null)); level as usize]);
    levels.push(origin(&Value::Object(added.clone())));
    stamp(added, levels);
}

pub(crate) fn decrease(state: &Value, target: &str, level: i64, added: &mut Map<String, Value>) {
    if let Some(levels) = level_record(state, target, level)
        .filter(|entry| entry["exhaustion_sources_version"] == 1)
        .and_then(|entry| entry["exhaustion_sources"].as_array())
        .filter(|levels| levels.len() == level as usize)
    {
        stamp(added, levels[..levels.len() - 1].to_vec());
    }
}

/// Ранее записанные события без версии сохраняют прежнюю семантику.
pub(crate) fn after_concentration(mut entry: Value, effect: &str) -> Option<Value> {
    if entry["exhaustion_sources_version"] == 1 {
        if let Some(all) = entry["exhaustion_sources"].as_array() {
            let kept: Vec<_> = all
                .iter()
                .filter(|source| source["effect_id"] != effect)
                .cloned()
                .collect();
            if kept.is_empty() {
                return None;
            }
            if kept.len() != all.len() {
                entry["id"] = Value::from(format!("exhaustion:{}", kept.len()));
                stamp(entry.as_object_mut()?, kept);
            }
        }
    }
    (entry["effect_id"] != effect).then_some(entry)
}
