//! Набор воды у ратуши. Вес бурдюка в каталоге и стартовых наборах
//! уже включает воду. Запас не лечит героя и не создаёт ещё одну вещь.
use super::Resolve;
use crate::core::{command_with, event_from, replace_actor};
use crate::geometry::stormberg;
use crate::pause::{rule, Flow, Halt, Step};
use crate::validate::Validation;
use serde_json::{json, Value};
use sk_core::Event;

pub const COMMAND: &str = "FillWaterskin";
pub const EVENT: &str = "WaterskinFilled";
const POLICY: &str = "skazanie:stormberg-fountain-v1";

struct Vessel<'a> {
    item: &'a Value,
    part: Option<usize>,
    before: u64,
}

fn waterskin(item: &Value) -> bool {
    item["catalog_id"] == "srd_5_2_1:waterskin"
        || (item["catalog_id"].is_null() && item["name"] == "Бурдюк")
}

// У частей стартового набора нет собственных идентификаторов.
// Поэтому в событии фиксируем предмет и индекс внутри него.
fn select<'a>(state: &'a Value, actor: &str) -> Result<Vessel<'a>, Halt> {
    let inventory = sk_core::game::player_actor(state, actor)
        .and_then(|p| p["inventory"].as_array())
        .map_or(&[][..], Vec::as_slice);
    let mut found = false;
    let mut no_room = false;
    for item in inventory {
        let contents = item["contents"].as_array();
        let parts = contents
            .into_iter()
            .flatten()
            .enumerate()
            .map(|(i, part)| (Some(i), part));
        for (index, part) in std::iter::once((None, item)).chain(parts) {
            // Старые комплекты путешественника иногда записаны без раскрытого состава.
            if !(waterskin(part)
                || (index.is_none()
                    && contents.is_none()
                    && item["catalog_id"] == "srd_5_2_1:explorers-pack"))
            {
                continue;
            }
            let capacity = if index.is_none() {
                1
            } else {
                part["quantity"].as_u64().unwrap_or(1)
            };
            if capacity == 0 {
                continue;
            }
            found = true;
            let before = part["water_filled"].as_u64().unwrap_or(0);
            if before >= capacity {
                continue;
            }
            if item["quantity"].as_u64().unwrap_or(1) > 1 && inventory.len() >= 200 {
                no_room = true;
                continue;
            }
            return Ok(Vessel {
                item,
                part: index,
                before,
            });
        }
    }
    if no_room {
        Err(rule(
            "Освободите одно место для наполненного бурдюка.",
            "INVENTORY_FULL",
        ))
    } else if found {
        Err(rule(
            "Все бурдюки уже наполнены питьевой водой.",
            "WATERSKIN_FULL",
        ))
    } else {
        Err(rule(
            "Нужен пустой бурдюк. Его можно купить в Соляной лавке или у кожевника.",
            "NO_WATERSKIN",
        ))
    }
}

pub(crate) fn validate(v: &mut Validation<'_>) -> Step {
    if v.command["command_type"] != COMMAND {
        return Ok(());
    }
    let actor = v.command["actor_id"].as_str().unwrap_or_default();
    if !sk_scenario::protected_npcs::astohan_adventure(v.state)
        || !stormberg::at_fountain(v.state, actor)
    {
        return Err(rule(
            "Подойдите к фонтану у ратуши Штормберга.",
            "FOUNTAIN_OUT_OF_REACH",
        ));
    }
    select(v.state, actor)?;
    v.command["house_rule_id"] = json!(POLICY);
    Ok(())
}

pub(super) fn fill(r: &mut Resolve<'_>) -> Flow {
    let actor = r.command["actor_id"].as_str().unwrap_or_default();
    let vessel = select(&r.state, actor)?;
    let quantity = vessel.item["quantity"].as_u64().unwrap_or(1);
    let split = (quantity > 1).then(|| format!("waterskin:{}", (r.uuid)()));
    let payload = json!({
        "schema_version":1, "policy_id":POLICY, "item_id":vessel.item["id"],
        "content_index":vessel.part, "water_before":vessel.before,
        "quantity_before":quantity, "split_id":split
    });
    let source = command_with(&r.command, "visibility", json!("specific_player"));
    let mut event = event_from(&source, EVENT, Some(payload), Some(&json!([actor])));
    event["event_schema_version"] = json!(1);
    r.events.push(event);
    Ok(())
}

pub(crate) fn apply(state: &mut Value, event: &Event) {
    let p = &event.payload;
    let Some(actor) = event.actor_id.as_deref() else {
        return;
    };
    if p["schema_version"] != 1 || p["policy_id"] != POLICY {
        return;
    }
    replace_actor(state, actor, |hero| {
        let Some(items) = hero["inventory"].as_array_mut() else {
            return;
        };
        let Some(i) = items.iter().position(|item| item["id"] == p["item_id"]) else {
            return;
        };
        let quantity = items[i]["quantity"].as_u64().unwrap_or(1);
        if quantity == 0 || p["quantity_before"] != quantity {
            return;
        }
        let mut filled = items[i].clone();
        let part = if let Some(index) = p["content_index"].as_u64() {
            let Some(part) = filled["contents"].get_mut(index as usize) else {
                return;
            };
            part
        } else {
            &mut filled
        };
        let before = part["water_filled"].as_u64().unwrap_or(0);
        if p["water_before"] != before {
            return;
        }
        part["water_filled"] = json!(before + 1);
        if quantity > 1 {
            let Some(id) = p["split_id"].as_str() else {
                return;
            };
            if items.len() >= 200 || items.iter().any(|a| a["id"] == id) {
                return;
            }
            filled["id"] = json!(id);
            filled["quantity"] = json!(1);
            items[i]["quantity"] = json!(quantity - 1);
            items.push(filled);
        } else {
            items[i] = filled;
        }
    });
}
