//! Одну партию ведёт весь отряд. Стадия определяет груз однозначно,
//! поэтому зерно и муку нельзя одновременно потратить и продать.
use super::{
    milling::{meeting, FEMA, GERD, LOCATION},
    Errand, KEY,
};
use crate::{
    core::replace_actor,
    geometry::stormberg::near_world_job,
    society_helpers::{add_inventory_item, inventory_stack_index},
};
use serde_json::{json, Value};
use sk_core::RuleError;
use sk_economy::merchant_economy::{
    copper_to_currency, currency_to_copper, MAX_CURRENCY_CP, MAX_STOCK_QUANTITY,
};
use sk_items_life::item_lifecycle::inventory_load_for;
use std::sync::LazyLock;

pub(super) const ID: &str = "mill-bread";
pub(super) const RULE: &str = "skazanie:mittlayd-bread-v1";
const REWARD: i64 = 50;
const PRICE: i64 = 10;
const RATION: &str = "srd_5_2_1:rations-one-day";
const ITEM: &str = "mittlayd-fema-bread";

pub(super) static QUEST: LazyLock<Errand> = LazyLock::new(|| {
    Errand {
    id: ID.into(), title:"Хлеб для переправы".into(), citadel:false,
    steps: vec![
        meeting(GERD, "На Мельнице перевозчиков в Митглайде спросить Герда о заказе для переправы.",
            "На переправе ждут хлеба. Поможешь с помолом, пока ветер крутит крылья? За работу дадут пять серебряных, а захочешь забрать хлеб в дорогу — доплатишь одну.",
            &[("take-grain","Взять у Герда мерку зерна.", "Держи пшеницу. Зерно в воронку подсыпай понемногу. Ветер нынче порывистый.")]),
        meeting(GERD, "Смолоть зерно у жернова или попросить Герда помочь.",
            "Крылья поймали ветер. Слышишь, как жернов загудел?",
            &[("grind","Смолоть зерно в муку.", "Вот и мука. Завяжи мешочек потуже и отнеси Феме в «Жернова и весла».")]),
        meeting(FEMA, "Принести муку Феме в таверну «Жернова и весла» в Митглайде.",
            "Пшеница от Герда? Закваска подошла, печь горячая. Подсобишь замесить?",
            &[("bake","Передать муку и испечь хлеб вместе с Фемой.", "Корка зарумянилась! Оставим буханку для перевозчиков или завернуть тебе с сыром и яблоком?")]),
        meeting(FEMA, "У Фемы сдать хлеб за пять серебряных или выкупить дорожный паёк за одну.",
            "За хлеб для переправы плачу пять серебряных. Если берёшь паёк себе, с тебя одна серебряная за припасы.",
            &[("deliver","Сдать хлеб для переправы и получить 5 серебряных.", "На переправу отнесу сама. Вот твои пять серебряных."),
              ("buy-bread","Купить паёк с хлебом на день за 1 серебряную.", "Сыр нарезала, хлеб завернула в холст. На день хватит. Счастливого пути!")]),
    ]
}
});

pub(super) fn at_millstone(state: &Value, actor: &str, command: &Value) -> bool {
    command["errand_id"] == ID
        && command["choice_id"] == "grind"
        && command["resident_id"] == GERD
        // Центр detail_millstone из stormberg.json, радиус осмотра из interiors.ts.
        && near_world_job(state, actor, LOCATION, 1041.137578, 744.062791, 2.6)
}

pub(super) fn goods(stage: usize) -> Value {
    json!({"grain":u8::from(stage==1),"flour":u8::from(stage==2),"bread":u8::from(stage==3)})
}

fn ration() -> Value {
    sk_items::item_catalog::materialize_catalog_item(
        RATION,
        Some(&json!({
            "id":ITEM, "quantity":1, "name":"Дорожный паёк с хлебом Фемы",
            "description":"Пшеничный хлеб из Митглайда, сыр и яблоко. Провизия на один день."
        })),
    )
}

pub(super) fn describe(p: &mut Value) {
    p["policy_id"] = json!(RULE);
    match p["choice_id"].as_str() {
        Some("deliver") => p["reward_cp"] = json!(REWARD),
        Some("buy-bread") => {
            p["price_cp"] = json!(PRICE);
            p["item"] = ration();
        }
        _ => (),
    }
}

pub(super) fn validate(state: &Value, actor: &str, choice: &Value) -> Result<(), RuleError> {
    settlement(state, actor, choice)?;
    if choice != "buy-bread" {
        return Ok(());
    }
    let hero = sk_core::game::player_actor(state, actor);
    let item = ration();
    let load = inventory_load_for(hero)
        .map_err(|_| RuleError::new("INVALID_INVENTORY", "Не удалось проверить вес снаряжения."))?;
    if sk_core::js::number(load.get("remaining")) < sk_core::js::number(item.get("weight")) {
        return Err(RuleError::new(
            "CARRYING_CAPACITY_EXCEEDED",
            "Покупка превысит грузоподъёмность героя.",
        ));
    }
    let items = hero
        .and_then(|h| h["inventory"].as_array())
        .map(Vec::as_slice)
        .unwrap_or_default();
    let full = match inventory_stack_index(items, &item) {
        Some(i) => sk_core::js::safe_int(items[i].get("quantity"), 1) >= MAX_STOCK_QUANTITY,
        None => items.len() >= 200,
    };
    if full || items.iter().any(|i| i["id"] == ITEM) {
        return Err(RuleError::new(
            "ERRAND_INVENTORY_FULL",
            "Освободите место для пайка.",
        ));
    }
    Ok(())
}

fn settlement(state: &Value, actor: &str, choice: &Value) -> Result<Option<i64>, RuleError> {
    let hero = sk_core::game::player_actor(state, actor)
        .ok_or_else(|| RuleError::new("ERRAND_ACTOR_REQUIRED", "Выберите своего героя."))?;
    let cp = currency_to_copper(hero.get("currency"));
    match choice.as_str() {
        Some("deliver") if cp > MAX_CURRENCY_CP - REWARD => Err(RuleError::new(
            "ERRAND_PURSE_FULL",
            "В кошеле нет места для награды.",
        )),
        Some("deliver") => Ok(Some(cp + REWARD)),
        Some("buy-bread") => {
            if cp < PRICE {
                return Err(RuleError::new(
                    "ERRAND_FUNDS_REQUIRED",
                    "За паёк нужна одна серебряная монета.",
                ));
            }
            Ok(Some(cp - PRICE))
        }
        _ => Ok(None),
    }
}

pub(super) fn apply(state: &mut Value, actor: &str, p: &Value, next: u64) {
    let stage = state[KEY][ID]["stage"].as_u64().unwrap_or_default();
    let Some(step) = QUEST.steps.get(stage as usize) else {
        return;
    };
    if stage + 1 != next
        || p["resident_id"] != step.resident_id
        || !step.choices.iter().any(|c| p["choice_id"] == c.id)
    {
        return;
    }
    let buy = p["choice_id"] == "buy-bread";
    let item = &p["item"];
    if (buy
        && (p["price_cp"] != PRICE
            || item["id"] != ITEM
            || item["catalog_id"] != RATION
            || item["quantity"] != 1))
        || (p["choice_id"] == "deliver" && p["reward_cp"] != REWARD)
    {
        return;
    }
    let Ok(total) = settlement(state, actor, &p["choice_id"]) else {
        return;
    };
    if let Some(total) = total {
        replace_actor(state, actor, |hero| {
            hero["currency"] = copper_to_currency(Some(&json!(total)));
            if buy {
                hero["inventory"] = add_inventory_item(hero.get("inventory"), item);
            }
        });
    }
    state[KEY][ID] = json!({"stage":next,"actor_id":actor,"choice_id":p["choice_id"],"last_reply":p["last_reply"]});
}

#[cfg(test)]
mod tests {
    use super::*;
    fn state(cp: i64) -> Value {
        json!({"players":[{"id":"runa","hp":10,"currency":copper_to_currency(Some(&json!(cp))),"inventory":[]}],
            "stormberg_errands":{"mill-bread":{"stage":3}}})
    }

    #[test]
    fn one_batch_cannot_pay_twice_or_exceed_the_purse() {
        let mut pay = json!({"resident_id":FEMA,"choice_id":"deliver"});
        describe(&mut pay);
        let mut buy = json!({"resident_id":FEMA,"choice_id":"buy-bread"});
        describe(&mut buy);
        for (mut room, action) in [
            (state(MAX_CURRENCY_CP - REWARD + 1), &pay),
            (state(PRICE - 1), &buy),
        ] {
            let original = room.clone();
            apply(&mut room, "runa", action, 4);
            assert_eq!(room, original);
        }
        let mut room = state(PRICE);
        apply(&mut room, "runa", &buy, 4);
        assert_eq!(room["players"][0]["inventory"][0]["catalog_id"], RATION);
        assert_eq!(currency_to_copper(room["players"][0].get("currency")), 0);
        let original = room.clone();
        apply(&mut room, "runa", &buy, 4);
        apply(&mut room, "runa", &pay, 4);
        assert_eq!(room, original);
        let mut room = state(MAX_CURRENCY_CP - REWARD);
        apply(&mut room, "runa", &pay, 4);
        assert_eq!(
            currency_to_copper(room["players"][0].get("currency")),
            MAX_CURRENCY_CP
        );
    }

    #[test]
    fn ration_obeys_merchant_load_limits() {
        let mut room = state(PRICE);
        let choice = json!("buy-bread");
        assert!(validate(&room, "runa", &choice).is_ok());
        room["players"][0]["inventory"] = json!([{"id":"heavy","weight":150,"quantity":1}]);
        assert!(validate(&room, "runa", &choice).is_err());
        assert!(validate(&room, "runa", &json!("deliver")).is_ok());
        room["players"][0]["inventory"] = Value::Array(vec![json!({"weight":0}); 200]);
        assert!(validate(&room, "runa", &choice).is_err());
    }

    #[test]
    fn millstone_requires_a_visible_ground_floor_position() {
        let mut room = state(0);
        room["scene"] = json!({"location_id":LOCATION});
        room["mechanics"] = json!({"positions":{"runa":{"world":{"location_id":LOCATION,"x":1042.732,"z":744.379}}}});
        let cmd = json!({"errand_id":ID,"choice_id":"grind","resident_id":GERD});
        assert!(at_millstone(&room, "runa", &cmd));
        assert!(super::super::residents::nearby(&room, "runa", GERD).is_err());
        room["mechanics"]["positions"]["runa"]["world"]["floor"] = json!("upstairs");
        assert!(!at_millstone(&room, "runa", &cmd));
    }
}
