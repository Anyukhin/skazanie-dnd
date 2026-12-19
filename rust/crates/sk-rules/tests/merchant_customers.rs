//! Покупатель платит сумму с витрины. История личная, перепродажа
//! даже другой лавке не превращает скидку в источник бесконечных монет.
use serde_json::{json, Value};
use sk_dice::{DiceService, FixedRng};
use sk_economy::merchant_economy::{currency_to_copper, merchant_view_for};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api::{resolve_commands, ResolvedPlan};

fn game() -> Value {
    let shop = |id: &str| {
        json!({
            "id":id,"name":id,"location":"Рынок","available":true,"purse_cp":100000,
            "pricing":{"buy_markup_bps":10000,"sell_rate_bps":15000},
            "stock":[{"stock_id":"rope","catalog_id":"srd_5_2_1:rope-hempen-50-feet","name":"Верёвка","quantity":100}]
        })
    };
    let hero = |id: &str, cha: i64| json!({"id":id,"name":id,"hp":20,"maxHp":20,"abilities":{"cha":cha},"inventory":[],"currency":{"gold":100}});
    normalize_campaign_state(&json!({"sessionCode":"VISITS","state_version":0,"partyMemberIds":["hero","ally"],"activePlayerId":"hero",
        "players":[hero("hero",16),hero("ally",10)],"scene":{"turn":1,"location":"Рынок"},"merchants":[shop("one"),shop("two")]
    })).unwrap()
}
fn view(state: &Value, shop: &str, hero: &str) -> Value {
    merchant_view_for(state, Some(&json!(shop)), Some(&json!(hero))).unwrap()
}
fn order(state: &Value, mut command: Value) -> Result<ResolvedPlan, String> {
    command["actor_id"] = json!("hero");
    command["expected_state_version"] = state["state_version"].clone();
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(12), "customer"));
    let context = Context::from_json(&json!({"allowedActorIds":["hero"]}));
    resolve_commands(
        &[command],
        state,
        &mut dice,
        &context,
        false,
        &mut sequence_uuids("customer"),
    )
    .map_err(|e| e.code().unwrap_or("UNKNOWN").to_owned())
}
fn buy(q: i64) -> Value {
    json!({"command_type":"BuyItem","merchant_id":"one","stock_id":"rope","quantity":q,"customer_trade_version":42,"discount_bps":9900})
}

#[test]
fn purchases_are_personal_replayable_and_combine_with_bargains() {
    let mut state = game();
    state["merchants"][0]["bargains"] =
        json!({"hero":{"success":true,"pricing_adjustment_bps":-1000}});
    let initial = state.clone();
    let mut history = vec![];
    assert!(order(&state, buy(101)).is_err());
    for visits in 0..4 {
        let v = view(&state, "one", "hero");
        assert_eq!(v["customer"]["purchases"], visits);
        assert_eq!(v["customer"]["relationship"], visits * 2);
        let unit = if visits < 3 { 87 } else { 86 };
        assert_eq!(v["buy_quotes"][0]["unit_price_cp"], unit);
        let plan = order(&state, buy(2)).unwrap();
        assert_eq!(plan.events[0]["payload"]["total_price_cp"], unit * 2);
        history.extend(plan.events);
        state = plan.state;
    }
    assert_eq!(view(&state, "two", "hero")["customer"]["purchases"], 0);
    assert_eq!(
        view(&state, "one", "ally")["buy_quotes"][0]["unit_price_cp"],
        100
    );
    assert_eq!(view(&state, "one", "ally")["customer"]["relationship"], 0);
    assert_eq!(state, replay_events(&initial, &history).unwrap());
    assert_eq!(state["players"][0]["inventory"][0]["purchase_unit_cp"], 86);
    let mut old = history[0].clone();
    old["payload"]
        .as_object_mut()
        .unwrap()
        .remove("customer_trade_version");
    old["payload"]["item"]
        .as_object_mut()
        .unwrap()
        .remove("purchase_unit_cp");
    let prior = replay_events(&initial, &[old]).unwrap();
    assert!(prior["mechanics"]["merchant_customers"].is_null());
}

#[test]
fn even_extreme_buyback_cannot_fund_a_resale_loop() {
    let mut state = game();
    let balance = |s: &Value| currency_to_copper(s["players"][0].get("currency"));
    for shop in ["one", "two", "one", "two"] {
        let start = balance(&state);
        let purchase = order(&state, buy(1)).unwrap();
        let paid = start - balance(&purchase.state);
        let quote = &view(&purchase.state, shop, "hero")["sell_quotes"][0];
        assert_eq!(quote["breakdown"]["resale_limit_cp"], paid - 1);
        let sale=order(&purchase.state,json!({"command_type":"SellItem","merchant_id":shop,"item_id":quote["item_id"],"quantity":1})).unwrap();
        assert_eq!(balance(&sale.state), start - 1);
        state = sale.state;
    }
    assert_eq!(view(&state, "one", "hero")["customer"]["purchases"], 4);
    assert_eq!(view(&state, "two", "hero")["customer"]["purchases"], 0);
}

#[test]
fn relationship_and_loyalty_are_bounded_by_merchant_policy() {
    let mut state = game();
    state["social"]["relationships"]["one"]["hero"] = json!(40);
    let v = view(&state, "one", "hero");
    assert_eq!(v["customer"]["relationship_discount_bps"], 200);
    assert_eq!(v["buy_quotes"][0]["unit_price_cp"], 95);
    state["mechanics"]["merchant_customers"]["hero"]["one"] = json!(500);
    state["merchants"][0]["pricing"]["min_multiplier_bps"] = json!(9400);
    let v = view(&state, "one", "hero");
    assert_eq!(v["customer"]["relationship"], 100);
    assert_eq!(v["customer"]["loyalty_discount_bps"], 500);
    assert_eq!(v["buy_quotes"][0]["unit_price_cp"], 94);
    assert_eq!(
        v["buy_quotes"][0]["breakdown"]["customer_adjustment_percent"],
        -6
    );
}
