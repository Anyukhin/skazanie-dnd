//! Снаряды PHB 2014. Для «Завесы стрел» важен остаток отдельных выстрелов,
//! а не число пачек. Урон залпа или заграждения определяется реальным предметом.

use serde_json::{json, Value};
use sk_core::{game, js};
use sk_items::item_catalog::{ammunition_bundle_amount, ammunition_shots_left, catalog_item};

use super::components::spell_inventory_for;
use crate::command::rules::rule_ids;
use crate::constants::AMMUNITION_SPENT_EVENT_SCHEMA_VERSION;
use crate::core::{command_with_rules, event_from};
use crate::pause::{rule, Halt, Step};

pub(crate) const ARROWS: &str = "srd_5_2_1:arrows-20";
const BOLTS: &str = "srd_5_2_1:bolts-20";

fn catalog_id(item: &Value) -> &str {
    item.get("catalog_id").or_else(|| item.get("catalogId")).and_then(Value::as_str).unwrap_or("")
}

fn ordinary(item: &Value) -> bool {
    !js::is_true(item.get("magical")) && !js::is_true(item["combat"].get("magical"))
        && js::safe_int(item.get("quantity"), 1) > 0
}

fn ammunition(inventory: &[Value]) -> impl Iterator<Item = (&Value, i64)> {
    inventory.iter().filter(|item| ordinary(item) && matches!(catalog_id(item), ARROWS | BOLTS))
        .map(|item| (item, ammunition_shots_left(Some(item)))).filter(|(_, left)| *left > 0)
}

/// Одна пачка стрел — один колчан. Возвращаем именно id экземпляра.
pub(crate) fn quiver(state: &Value, owner: &str) -> Option<String> {
    let actor = game::find_actor(state, owner)?;
    let inventory = actor.get("inventory")?.as_array()?;
    ammunition(inventory).find(|(item, _)| catalog_id(item) == ARROWS)
        .and_then(|(item, _)| item.get("id")?.as_str().map(str::to_owned))
        .filter(|id| !id.is_empty())
}

pub(crate) fn flame_quiver(state: &Value, owner: &str) -> Option<String> {
    let inventory = game::find_actor(state, owner)?.get("inventory")?.as_array()?;
    ammunition(inventory).find_map(|(item, _)| item["id"].as_str().filter(|id| !id.is_empty()).map(str::to_owned))
}

/// Выстрел списывается даже при промахе. Повторно кладём состояние с тем
/// же сроком и идентификатором, без повторного расхода ячейки.
pub(crate) fn flame_shot(command: &Value, condition: &Value) -> Vec<Value> {
    let after = js::safe_int(condition.get("shots_remaining"), 1) - 1;
    let targets = json!([command["actor_id"]]);
    if after <= 0 {
        return vec![event_from(&command_with_rules(command, &[rule_ids::CONCENTRATION]), "ConcentrationEnded",
            Some(json!({"effect_id":condition["effect_id"],"reason":"flame-arrows-spent"})), Some(&targets))];
    }
    let mut payload = json!({
        "condition":condition["id"], "spell_id":"flame-arrows", "source_actor":condition["source_actor"],
        "effect_id":condition["effect_id"], "duration":"concentration", "slot_level":condition["slot_level"],
        "source_item_id":condition["source_item_id"], "shots_remaining":after, "save_dc":condition["save_dc"]
    });
    super::control_wave::carry_deadline(condition, &mut payload);
    vec![event_from(&command_with_rules(command, &[rule_ids::CONDITIONS]), "ConditionAdded", Some(payload), Some(&targets))]
}

fn projectile_damage(item: &Value) -> Option<&'static str> {
    if !ordinary(item) {
        return None;
    }
    let id = catalog_id(item);
    let entry = catalog_item(id)?;
    if entry["ammunition"].is_object() && ammunition_shots_left(Some(item)) > 0 {
        return Some(if id.contains("bullets") { "bludgeoning" } else { "piercing" });
    }
    let combat = &entry["combat"];
    if combat["properties"].as_array().is_some_and(|properties| properties.iter().any(|key| key == "thrown"))
        && combat["magical"] != true
    {
        return combat["damageType"].as_str();
    }
    None
}

pub(crate) fn requirement(id: &str, inventory: &[Value], kind: Option<&str>) -> Option<&'static str> {
    match id {
        "cordon-of-arrows" if ammunition(inventory).map(|(_, n)| n).sum::<i64>() < 4 =>
            Some("Для завесы нужны как минимум четыре немагические стрелы или арбалетных болта."),
        "swift-quiver" if !ammunition(inventory).any(|(item, _)| catalog_id(item) == ARROWS) =>
            Some("Нужен колчан хотя бы с одной стрелой."),
        "conjure-barrage" | "conjure-volley" if !inventory.iter().filter_map(projectile_damage).any(|damage| kind.is_none_or(|kind| kind == damage)) =>
            Some("Нужен немагический боеприпас или метательное оружие выбранного типа урона."),
        _ => None,
    }
}

pub(crate) fn validate_choice(state: &Value, command: &Value, actor: Option<&Value>, id: &str) -> Step {
    if id == "flame-arrows" && flame_quiver(state, &js::s(command.get("actor_id"))).is_none() {
        return Err(rule("Нужен колчан со стрелами или арбалетными болтами", "SPELL_MATERIAL_COMPONENT_REQUIRED"));
    }
    if matches!(id, "conjure-barrage" | "conjure-volley") {
        let inventory = spell_inventory_for(state, actor);
        if let Some(reason) = requirement(id, &inventory, command.get("spell_option").and_then(Value::as_str)) {
            return Err(rule(reason, "SPELL_MATERIAL_COMPONENT_REQUIRED"));
        }
    }
    Ok(())
}

/// Четыре снаряда обязательны, усиленная ячейка позволяет заложить больше.
/// Неизрасходованные стрелы до конца срока остаются в месте установки.
pub(crate) fn cordon_stock(inventory: &[Value], command: &Value) -> i64 {
    let slot = js::safe_int(command.get("slot_level"), 2).max(2);
    ammunition(inventory).map(|(_, n)| n).sum::<i64>().min(4 + (slot - 2) * 2)
}

pub(crate) fn plant_cordon(state: &Value, command: &Value) -> Result<Vec<Value>, Halt> {
    let owner = js::s(command.get("actor_id"));
    let inventory = spell_inventory_for(state, game::find_actor(state, &owner));
    let mut remaining = cordon_stock(&inventory, command);
    if remaining < 4 || game::is_enemy_actor(state, &owner) {
        return Err(rule("Для завесы нужны четыре стрелы или арбалетных болта из личного инвентаря", "SPELL_MATERIAL_COMPONENT_REQUIRED"));
    }
    let mut events = Vec::new();
    for (item, shots) in ammunition(&inventory) {
        if remaining == 0 { break; }
        let count = shots.min(remaining);
        let after = shots - count;
        let bundle = ammunition_bundle_amount(catalog_id(item)).max(1);
        let quantity_after = (after + bundle - 1) / bundle;
        let payload = json!({
            "schema_version":AMMUNITION_SPENT_EVENT_SCHEMA_VERSION, "owner_id":owner,
            "item_id":item["id"], "item_name":item["name"], "catalog_id":catalog_id(item),
            "quantity_before":item["quantity"], "quantity_after":quantity_after, "shots_before":shots,
            "shots_after":after, "capacity_after":quantity_after * bundle, "spell_id":"cordon-of-arrows",
            "reason":"cordon-planted", "planted":count
        });
        events.push(event_from(&command_with_rules(command, &[rule_ids::RESOURCE]), "AmmunitionSpent", Some(payload), Some(&json!([owner]))));
        remaining -= count;
    }
    Ok(events)
}
