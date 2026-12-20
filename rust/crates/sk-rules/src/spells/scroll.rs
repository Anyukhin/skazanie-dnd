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

/// PHB 2014, стр. 114, DMG 2014, стр. 200. Цена и время подтверждаются
/// вместе с конкретным экземпляром. Значения из команды не задают расход.
pub(crate) struct ScribePlan {
    scroll: Scroll,
    hours: i64,
    balance: i64,
    modifier: i64,
}

pub(crate) fn scribe_plan(state: &Value, command: &Value) -> Result<ScribePlan, Halt> {
    use sk_economy::merchant_economy::currency_to_copper;
    let actor = js::s(command.get("actor_id"));
    let Some(hero) = game::player_actor(state, &actor).filter(|hero| (hero["characterClass"] == "wizard" || hero["classLevels"]["wizard"].is_number()) && game::uses_2014(state)) else {
        return Err(rule("Переписывать свитки может только волшебник 2014 года", "WIZARD_REQUIRED"));
    };
    if game::combat_active(state) || js::truthy(state["mechanics"]["resting"].get(&actor))
        || crate::core::incapacitating_condition_for(state, &actor).is_some() || js::number(hero.get("hp")) <= 0.0 {
        return Err(rule("Для переписывания нужно закончить бой или отдых и быть в сознании", "SCRIBE_UNAVAILABLE"));
    }
    let profile = hero["inventory"].as_array().into_iter().flatten()
        .find(|item| item["id"] == command["item_id"]).and_then(sk_items::item_catalog::spell_scroll)
        .ok_or_else(|| rule::<Halt>("Свиток не найден в инвентаре героя", "SCROLL_NOT_FOUND"))?;
    let spell = &profile["use"]["spell_id"];
    let mut request = command.clone();
    request["spell_id"] = spell.clone();
    let mut wizard = combat_spells::class_spell_actor(hero, "wizard");
    if let Some(view) = &mut wizard { view["inventory"] = hero["inventory"].clone(); }
    let book = wizard.as_ref().unwrap_or(hero);
    let scroll = source(state, Some(book), &request)?.ok_or_else(|| rule::<Halt>("Свиток недоступен", "INVALID_SPELL_SCROLL"))?;
    let level = super::slots::spell_level(&scroll.card);
    let id = js::s(Some(spell));
    if level < 1 || level > scroll.maximum || (sk_ruleset::catalog_policy::active(state) && !combat_spells::core_policy::spell_allowed(book, &id)) {
        return Err(rule("Волшебнику недоступно это заклинание или его круг", "SCRIBE_LEVEL_REQUIRED"));
    }
    if !book["knownSpellIds"].is_array() || !book["preparedSpellIds"].is_array() {
        return Err(rule("Сначала завершите выбор заклинаний волшебника", "SCRIBE_BOOK_REQUIRED"));
    }
    if book["knownSpellIds"].as_array().is_some_and(|ids| ids.contains(spell))
        || hero["scribedSpellIds"].as_array().is_some_and(|ids| ids.contains(spell)) {
        return Err(rule("Это заклинание уже есть в книге", "SCRIBE_ALREADY_KNOWN"));
    }
    let specialist = js::safe_int(book.get("level"), 1) >= 2 && matches!((book["subclass"].as_str(), scroll.card["school"].as_str()),
        (Some("Школа Воплощения"), Some("Воплощение")) | (Some("Школа Вызова"), Some("Вызов")));
    let hours = level * if specialist { 1 } else { 2 };
    let price = hours * 25;
    if command["confirmed"] != true || command["gold_cost"] != price || command["hours"] != hours {
        return Err(rule("Подтвердите время, стоимость и уничтожение свитка даже при провале", "SCRIBE_CONFIRMATION_REQUIRED"));
    }
    let balance = currency_to_copper(hero.get("currency")) - price * 100;
    if balance < 0 {
        return Err(rule("Не хватает денег на чернила и материалы", "SCRIBE_INSUFFICIENT_FUNDS"));
    }
    let modifier = ability_modifier(hero["abilities"].get("int")) + crate::checks::skills::skill_proficiency_bonus(Some(hero), "arcana", Some(state));
    Ok(ScribePlan { scroll, hours, balance, modifier })
}

pub(crate) fn scribe(r: &mut Resolve<'_>) -> crate::pause::Flow {
    use crate::resolve::world_time::TimeAdvanceOptions;
    use sk_economy::merchant_economy::copper_to_currency;
    let ScribePlan { scroll, hours, balance, modifier } = scribe_plan(&r.state, &r.command)?;
    let command = &r.command;
    let actor = js::s(command.get("actor_id"));
    let target = json!([actor]);
    let dc = 10 + super::slots::spell_level(&scroll.card);
    let options = json!({"modifier":modifier,"difficulty":dc,"purpose":format!("scribe:{}",js::s(scroll.card.get("id"))),
        "actorId":actor,"visibility":"party","skill":"arcana"});
    let check = roll_ability_check_with_conditions(&r.state, &mut r.dice, &actor, Some(&json!("int")), &options, D20Method::RollCheck)?;
    r.rolls.push(check.clone());
    let payload = js::spread(&check, json!({"ability":"int","skill":"arcana"}));
    r.events.push(event_from(command,"AbilityCheckResolved",Some(payload),Some(&target)));
    let spent = json!({"item_id":scroll.item["id"],"item_name":scroll.item["name"],"quantity":1});
    r.events.push(event_from(command,"ItemConsumed",Some(spent),Some(&target)));
    let result = json!({"schema_version":1,"item_id":scroll.item["id"],"spell_id":scroll.card["id"],
        "currency_after":copper_to_currency(Some(&json!(balance))),"gold_cost":hours*25,"hours":hours,
        "success":check["success"],"total":check["total"],"dc":dc,"request_fingerprint":command["request_fingerprint"]});
    r.events.push(event_from(command,"SpellScrollScribed",Some(result),Some(&target)));
    r.append_world_time_consequences(&command.clone(), Some(&json!(hours * 60)), Some(&json!("minute")), TimeAdvanceOptions::default())
}
