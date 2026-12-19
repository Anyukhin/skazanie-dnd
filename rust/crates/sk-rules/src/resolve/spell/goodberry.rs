//! «Чудо-ягоды» PHB 2014. Срок магии партии и насыщения владельца независимы.
use serde_json::{json, Value};
use sk_core::{game, js};
use sk_economy::merchant_economy::{normalize_inventory_item, InventoryItemOptions};
use sk_items_life::item_lifecycle::HERO_INVENTORY_LIMIT;

use super::common::Cast;
use crate::command::rules::rule_ids;
use crate::core::{actor_max_hp, command_with_rules, event_from, item_granted_event_from, player_actor};
use crate::pause::{rule, Flow};
use crate::resolve::Resolve;
use crate::world_clock::{normalized_clock_seconds, world_time_seconds};

const DAY: f64 = 86_400.0;

pub(super) fn cast_spell(r: &mut Resolve<'_>, cast: &Cast) -> Flow {
    let Some(hero) = player_actor(&r.state, cast.command.get("actor_id")) else {
        return Err(rule("Создавать чудо-ягоды могут только герои", "GOODBERRY_HERO_REQUIRED"));
    };
    if hero["inventory"].as_array().is_some_and(|items| items.len() >= HERO_INVENTORY_LIMIT) {
        return Err(rule("Освободите место для ягод", "INVENTORY_CAPACITY_EXCEEDED"));
    }
    let Some(count) = cast.command["spell_option"]
        .as_str()
        .and_then(|s| s.parse::<u8>().ok())
        .filter(|n| (1..=10).contains(n))
    else {
        return Err(rule("Выберите от одной до десяти ягод", "SPELL_OPTION_REQUIRED"));
    };
    let end = normalized_clock_seconds(world_time_seconds(&r.state) + DAY);
    let item = json!({
        "id": (r.uuid)(), "name":"Чудо-ягода", "type":"consumable", "weight":0,
        "quantity":count, "sellable":false, "equipped":false,
        "description":"Съешьте одну ягоду действием, чтобы восстановить 1 хит и насытиться на сутки. Магия пропадает через 24 часа после создания.",
        "source_spell_id":"goodberry", "conjured_item_version":1, "expires_at_seconds":js::num(end)
    });
    let item = normalize_inventory_item(
        Some(&item),
        InventoryItemOptions {
            preserve_unknown: true,
            ..Default::default()
        },
    );
    r.events.push(item_granted_event_from(
        &cast.command,
        Some(json!({"item": item})),
        Some(&json!([cast.actor_id])),
    ));
    Ok(())
}

pub(in crate::resolve) fn eat(r: &mut Resolve<'_>, item: &Value) -> Flow {
    let start = world_time_seconds(&r.state);
    if !item["expires_at_seconds"].as_f64().is_some_and(|end| end > start) || js::safe_int(item.get("quantity"), 0) <= 0 {
        return Err(rule("Ягода уже утратила силу", "ITEM_EXPIRED"));
    }
    let actor = &r.command["actor_id"];
    let hero = player_actor(&r.state, Some(actor));
    let before = hero.map_or(0, game::actor_hp);
    if before <= 0 {
        return Err(rule("Герой без сознания не может съесть ягоду", "ACTOR_INCAPACITATED"));
    }
    let after = actor_max_hp(hero).min(before + 1);
    let targets = json!([actor]);
    let healing = json!({"requested_amount":1, "applied_amount":after-before, "hp_before":before,
        "hp_after":after, "item_id":item["id"], "item_name":item["name"]});
    r.events.push(event_from(
        &command_with_rules(&r.command, &[rule_ids::HEALING]),
        "HealingApplied",
        Some(healing),
        Some(&targets),
    ));
    // Сытость переживает продолжительный отдых. Её снимают мировые часы.
    let fed = json!({"condition":"well-fed", "duration":"until-removed", "source_actor":actor,
        "source_item_id":item["id"], "timing_version":2, "started_at_seconds":js::num(start),
        "expires_at_seconds":js::num(normalized_clock_seconds(start + DAY))});
    r.events.push(event_from(
        &command_with_rules(&r.command, &[rule_ids::CONDITIONS]),
        "ConditionAdded",
        Some(fed),
        Some(&targets),
    ));
    Ok(())
}
