//! Связь «Раскалённого металла» с конкретной вещью. КД, описание противника
//! и наличие запасного оружия в рюкзаке не говорят о контакте с металлом.

use serde_json::{json, Value};
use sk_core::{game, js};

use crate::areas::consequences::area_trigger_turn_key;
use crate::pause::{rule, Halt};
use crate::world_clock::world_time_seconds;

pub(crate) const SPELL: &str = "heat-metal";
pub(crate) const ACTION: &str = "heat-metal-repeat";
pub(crate) const PENALTY: &str = "heat-metal-disadvantage";

pub(crate) struct Contact<'a> {
    pub item: &'a Value,
    pub catalog: &'a str,
    pub worn: bool,
    pub loadout: bool,
    pub key: String,
}

fn metal(catalog: &str) -> Option<bool> {
    // Щит может быть деревянным, а древко копья не является металлической
    // рукоятью. Такие вещи без явного материала не считаем подходящими.
    match catalog.strip_prefix("srd_5_2_1:")? {
        "chain-shirt" | "scale-mail" | "breastplate" | "half-plate-armor" | "ring-mail" | "chain-mail" | "adamantine-chain-mail" | "splint-armor" | "plate-armor" => Some(true),
        "dagger" | "handaxe" | "light-hammer" | "mace" | "sickle" | "battleaxe" | "flail" | "greataxe" | "greatsword" | "longsword" | "morningstar"
        | "rapier" | "scimitar" | "shortsword" | "warhammer" | "war-pick" => Some(false),
        _ => None,
    }
}

fn contact<'a>(state: &'a Value, owner: &str, required: Option<&str>) -> Option<Contact<'a>> {
    let actor = game::find_actor(state, owner).filter(|a| game::is_living_actor(a))?;
    let enemy = game::is_enemy_actor(state, owner);
    let loadout = actor.get("loadout").and_then(|l| l.get("items"));
    let candidates = [(true, loadout), (false, actor.get("inventory"))];
    candidates.into_iter().flat_map(|(loadout, items)| {
        items.and_then(Value::as_array).into_iter().flatten().map(move |item| (loadout, item))
    }).filter_map(|(loadout, item)| {
        if !js::is_true(item.get("equipped")) || js::safe_int(item.get("quantity"), 1) <= 0 {
            return None;
        }
        let catalog = item.get("catalog_id")?.as_str()?;
        let worn = metal(catalog)?;
        if loadout {
            if !enemy || item["owner"]["kind"] != "enemy" || item["owner"]["actor_id"] != owner || item["snapshot"]["catalog_id"] != catalog {
                return None;
            }
        } else if !worn && game::player_actor(state, owner).is_none() {
            return None;
        }
        let id = item.get(if loadout { "item_instance_id" } else { "id" })?.as_str()?.trim();
        if id.is_empty() {
            return None;
        }
        let key = sk_core::hash::sha256_hex(js::stringify(&json!([owner, loadout, id, catalog])));
        required.is_none_or(|matched| matched == key).then_some(Contact { item, catalog, worn, loadout, key })
    }).min_by_key(|contact| !contact.worn)
}

pub(crate) fn require_contact<'a>(state: &'a Value, target: &str) -> Result<Contact<'a>, Halt> {
    contact(state, target, None).ok_or_else(|| rule("Выберите противника в металлическом доспехе или с металлическим оружием в руке", "HEAT_METAL_TARGET_REQUIRED"))
}

pub(crate) struct Link<'a> {
    pub target: &'a str,
    pub condition: &'a Value,
    pub contact: Contact<'a>,
}

pub(crate) fn link<'a>(state: &'a Value, caster: &str) -> Option<Link<'a>> {
    let mechanics = game::mechanics(state);
    let effect = mechanics.get("concentration")?.get(caster)?.get("effect_id")?.as_str()?;
    if !effect.starts_with("heat-metal:") || !game::uses_2014(state) {
        return None;
    }
    for (target, conditions) in mechanics.get("conditions")?.as_object()? {
        for condition in conditions.as_array().into_iter().flatten() {
            if condition["id"] == SPELL && condition["spell_id"] == SPELL && condition["effect_id"] == effect
                && condition["source_actor"] == caster && condition["continuation_version"] == 1
                && condition["expires_at_seconds"].as_f64()? > world_time_seconds(state)
            {
                let contact = contact(state, target, Some(condition["source_item_id"].as_str()?))?;
                return Some(Link { target, condition, contact });
            }
        }
    }
    None
}

pub(crate) fn action_for(state: &Value, caster: Option<&Value>, requested: Option<&str>) -> Option<Value> {
    if requested != Some(ACTION) || !game::combat_active(state) {
        return None;
    }
    let link = link(state, caster?.as_str()?)?;
    if link.condition["recurring_skip_turn_key"].as_str() == area_trigger_turn_key(state).as_deref() {
        return None;
    }
    Some(json!({
        "id": ACTION, "name": "Раскалить снова", "category": "class", "iconId": SPELL,
        "actionType": "bonus_action", "target": "self", "range": 0,
        "description": "Снова раскалить тот же предмет без расхода ячейки.",
        "mechanicsSupport": "partial", "supportNote": "Пока владелец носит или держит предмет и сохраняется концентрация.",
        "effect": { "kind": ACTION, "spell_id": SPELL }
    }))
}
