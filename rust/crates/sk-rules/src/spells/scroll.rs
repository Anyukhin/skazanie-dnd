//! Чтение свитка (DMG 2014, стр. 200). Сервер берёт заклинание из каталога
//! по экземпляру у действующего героя, не из присланных свойств предмета.
use crate::checks::saves::{roll_ability_check_with_conditions, D20Method};
use crate::core::{ability_modifier, event_from};
use crate::pause::{rule, Halt, Interrupt};
use crate::resolve::Resolve;
use serde_json::{json, Value};
use sk_combat_content::combat_spells;
use sk_core::{game, js};

pub(crate) struct Scroll {
    pub card: Value,
    pub item: Value,
    ability: &'static str,
    maximum: i64,
}

pub(crate) fn source(state: &Value, actor: Option<&Value>, command: &Value) -> Result<Option<Scroll>, Halt> {
    let Some(id) = command["item_id"].as_str().filter(|id| !id.is_empty()) else { return Ok(None) };
    let spell = js::s(command.get("spell_id"));
    let mut items = actor.and_then(|a| a["inventory"].as_array()).into_iter().flatten().filter(|item| item["id"] == id);
    let item = items.next();
    let profile = item.and_then(sk_items::item_catalog::spell_scroll);
    // В других заклинаниях item_id бывает целью (оружие, дверь, предмет сцены).
    if profile.is_none() && !matches!(spell.as_str(), "magic-missile" | "misty-step") { return Ok(None); }
    let (Some(item), Some(profile), Some(actor)) = (item, profile, actor) else {
        return Err(rule("Свиток не найден в инвентаре героя", "SCROLL_NOT_FOUND"));
    };
    if !game::uses_2014(state) || items.next().is_some() || js::safe_int(item.get("quantity"), 1) < 1
        || profile["use"]["spell_id"] != spell || game::player_actor(state, &js::s(command.get("actor_id"))).is_none() {
        return Err(rule("Этот экземпляр нельзя использовать для выбранного заклинания", "INVALID_SPELL_SCROLL"));
    }
    if crate::core::condition_ids_for(state, &js::s(command.get("actor_id"))).contains("blinded") {
        return Err(rule("Чтобы прочитать свиток, его нужно видеть", "SCROLL_NOT_VISIBLE"));
    }
    let Some((ability, maximum)) = combat_spells::scroll_caster(actor, &spell) else {
        return Err(rule("Заклинания свитка нет в списке вашего класса", "SCROLL_CLASS_REQUIRED"));
    };
    let options = json!({"rulesetId":state["ruleset_id"]});
    let Some(mut card) = combat_spells::canonical_combat_spell_for(command.get("spell_id"), Some(&options)) else {
        return Err(rule("Заклинание свитка недоступно", "SPELL_NOT_AVAILABLE"));
    };
    if super::ritual::requested(command) || command.get("casting_resource").is_some_and(|v| !v.is_null())
        || command.get("slot_level").is_some_and(|level| !level.is_null() && level != &card["level"]) {
        return Err(rule("Свиток читают на записанном круге без ячейки или ритуала", "INVALID_SCROLL_CAST"));
    }
    card["spellcastingAbility"] = json!(ability);
    card["slotResource"] = Value::Null;
    Ok(Some(Scroll { card, item:item.clone(), ability, maximum }))
}

impl Scroll {
    /// При неудаче чтения магия исчезает без эффекта. Отказ в проверке
    /// самой команды (например, недоступная цель) сюда не попадает.
    pub fn read(&self, r: &mut Resolve<'_>) -> Result<bool, Interrupt> {
        let actor = js::s(r.command.get("actor_id"));
        let target = json!([actor]);
        let level = super::slots::spell_level(&self.card);
        let mut success = true;
        if level > self.maximum {
            let modifier = ability_modifier(game::find_actor(&r.state, &actor).and_then(|hero| hero["abilities"].get(self.ability)));
            let options = json!({"modifier":modifier,"difficulty":10+level,"purpose":format!("scroll:{}",js::s(self.card.get("id"))),
                "actorId":actor,"visibility":"party"});
            let check = roll_ability_check_with_conditions(&r.state, &mut r.dice, &actor, Some(&json!(self.ability)), &options, D20Method::RollCheck)?;
            success = check["success"] == true;
            r.rolls.push(check.clone());
            let payload = js::spread(&check, json!({"ability":self.ability}));
            r.events.push(event_from(&r.command,"AbilityCheckResolved",Some(payload),Some(&target)));
        }
        let mut payload = json!({"item_id":self.item["id"],"item_name":self.item["name"],"quantity":1});
        r.events.push(event_from(&r.command,"ItemConsumed",Some(payload.clone()),Some(&target)));
        if !success {
            payload["kind"] = json!("spell_scroll");
            payload["combat_action"] = self.card["actionType"].clone();
            payload["success"] = json!(false);
            r.events.push(event_from(&r.command,"ItemUsed",Some(payload),Some(&target)));
        }
        Ok(success)
    }
}
