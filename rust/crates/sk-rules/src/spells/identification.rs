//! «Опознание» (PHB 2014). Через панель герой касается себя, через
//! заявку с именем вещи — конкретной вещи из своего снаряжения.

use serde_json::{json, Value};
use sk_core::{game, js, text};

use crate::pause::{rule, Step};

fn owned_item<'a>(state: &'a Value, actor_id: &str, item_id: &str) -> Option<&'a Value> {
    let items = game::find_actor(state, actor_id)?.get("inventory")?.as_array()?;
    items.iter().find(|item| {
        let id = item.get("id").filter(|id| js::truthy(Some(id))).or_else(|| item.get("instance_id"));
        !item_id.is_empty() && id.and_then(Value::as_str) == Some(item_id) && js::safe_int(item.get("quantity"), 1) > 0
    })
}

pub(crate) fn check_target(state: &Value, actor_id: &str, command: &Value) -> Step {
    if command.get("target_id").and_then(Value::as_str).is_some_and(|id| !id.is_empty() && id != actor_id)
        || command.get("target_ids").and_then(Value::as_array).is_some_and(|targets| targets.iter().any(|id| id != actor_id))
    {
        return Err(rule("Можно опознать свою вещь или узнать, какие заклинания действуют на вас", "IDENTIFY_TARGET_UNSUPPORTED"));
    }
    if let Some(item) = command.get("item_id").filter(|item| !item.is_null()) {
        if owned_item(state, actor_id, item.as_str().unwrap_or_default()).is_none() {
            return Err(rule("Для опознания выберите вещь из своего снаряжения", "IDENTIFY_ITEM_REQUIRED"));
        }
    }
    Ok(())
}

/// В журнал попадают только доступные свойства. Посторонних полей вещи,
/// скрытых идентификаторов источников, СЛ и длительности чар здесь нет.
pub(crate) fn report(state: &Value, actor_id: &str, command: &Value) -> Result<Value, crate::pause::Interrupt> {
    if let Some(id) = command.get("item_id").and_then(Value::as_str) {
        let Some(item) = owned_item(state, actor_id, id) else {
            return Err(rule("Вещи больше нет в снаряжении заклинателя", "IDENTIFY_ITEM_REQUIRED"));
        };
        let catalog = sk_items::item_catalog::catalog_item(&js::s(item.get("catalog_id")));
        let name = item.get("display_name").filter(|name| js::truthy(Some(name))).or_else(|| item.get("name"));
        let charges = match item.get("charges") {
            Some(count @ Value::Number(_)) => count.clone(),
            Some(count @ Value::Object(_)) if count["current"].is_number() => json!({
                "current": count["current"], "max": count.get("max").or_else(|| count.get("maximum")).filter(|v| v.is_number())
            }),
            _ => Value::Null,
        };
        let property = |key: &str| item.get(key).filter(|v| js::truthy(Some(v))).or_else(|| catalog.and_then(|entry| entry.get(key)));
        let magic = super::senses::is_magic_item(item);
        let summary = json!({
            "id":id, "catalog_id": item["catalog_id"], "name":text::head(&js::s(name), 120),
            "magical":magic, "rarity":text::head(&js::s(property("rarity")), 80),
            "charges":charges, "description":text::head(&js::s(property("description")), 300)
        });
        return Ok(json!({"version":1, "subject":"item", "item":summary}));
    }
    let mut spells = Vec::<String>::new();
    for condition in game::conditions(state, actor_id) {
        if !condition["spell_id"].is_string() {
            continue;
        }
        let Some(card) = sk_combat_content::combat_spells::canonical_combat_spell_for(condition.get("spell_id"), state.get("ruleset_id")) else { continue };
        if let Some(name) = card.get("name").and_then(Value::as_str) {
            if !spells.iter().any(|known| known == name) {
                spells.push(name.to_string());
            }
        }
    }
    Ok(json!({"version":1, "subject":"caster", "spells":spells}))
}
