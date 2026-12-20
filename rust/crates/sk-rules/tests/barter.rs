//! Один обмен проверяет всю корзину, а денежный расчёт делает по разнице.
use serde_json::{json, Value};
use sk_dice::{DiceService, FixedRng};
use sk_economy::merchant_economy::{currency_to_copper, merchant_view_for};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api::{resolve_commands, ResolvedPlan};

fn game() -> Value {
    normalize_campaign_state(&json!({
        "sessionCode":"BARTER","partyMemberIds":["hero"],"activePlayerId":"hero","state_version":0,
        "scene":{"turn":1,"location":"Рынок"},
        "players":[{"id":"hero","name":"Руна","hp":20,"maxHp":20,"currency":{"gold":3},"inventory":[
          {"id":"food","catalog_id":"srd_5_2_1:rations-one-day","name":"Паёк","quantity":20},
          {"id":"torch","catalog_id":"srd_5_2_1:torch","name":"Факел","quantity":4}
        ]}],
        "merchants":[{"id":"stall","name":"Купец","location":"Рынок","available":true,"purse_cp":1000,
        "pricing":{"buy_markup_bps":10000,"sell_rate_bps":5000},
        "stock":[{"stock_id":"rope","catalog_id":"srd_5_2_1:rope-hempen-50-feet","name":"Верёвка","quantity":4},
          {"stock_id":"quiver","catalog_id":"srd_5_2_1:arrows-20","name":"Колчан","quantity":3}]}]
    })).unwrap()
}
fn basket() -> Value {
    json!({"command_type":"BarterItems","actor_id":"hero","merchant_id":"stall","expected_state_version":0,
        "offer":[{"item_id":"food","quantity":1},{"item_id":"torch","quantity":1}],
        "request":[{"stock_id":"rope","quantity":1},{"stock_id":"quiver","quantity":1}],"gold_cp":0})
}
fn run(state: &Value, order: &Value) -> Result<ResolvedPlan, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(FixedRng(12), "barter"));
    let context = Context::from_json(&json!({"allowedActorIds":["hero"]}));
    resolve_commands(
        std::slice::from_ref(order),
        state,
        &mut dice,
        &context,
        false,
        &mut sequence_uuids("barter"),
    )
    .map_err(|e| e.code().unwrap_or("UNKNOWN").to_owned())
}
fn difference(state: &Value, qty: i64) -> i64 {
    let view = merchant_view_for(state, Some(&json!("stall")), Some(&json!("hero"))).unwrap();
    let unit = |key: &str, i: usize| {
        view[key][i]["unit_price_cp"]
            .as_i64()
            .unwrap_or_else(|| panic!("{key} {i} {}", view[key]))
    };
    unit("buy_quotes", 0) + unit("buy_quotes", 1)
        - qty * unit("sell_quotes", 0)
        - unit("sell_quotes", 1)
}
#[test]
fn settlement_uses_net_price_and_preserves_coins() {
    for qty in [1, 10] {
        let mut state = game();
        let delta = difference(&state, qty);
        assert_eq!(delta > 0, qty == 1);
        state["players"][0]["currency"] = json!({"copper":delta.max(0)});
        state["merchants"][0]["purse_cp"] = json!((-delta).max(0));
        let mut order = basket();
        order["offer"][0]["quantity"] = json!(qty);
        order["gold_cp"] = json!(delta.max(0));
        let plan = run(&state, &order).unwrap();
        assert_eq!(plan.events.len(), 4);
        assert_eq!(
            plan.events
                .iter()
                .filter(|e| e["payload"]["customer_trade_version"] == 1)
                .count(),
            1
        );
        assert_eq!(
            currency_to_copper(plan.state["players"][0].get("currency")),
            (-delta).max(0)
        );
        assert_eq!(plan.state["merchants"][0]["purse_cp"], delta.max(0));
        assert_eq!(
            plan.state["players"][0]["inventory"][0]["quantity"],
            20 - qty
        );
        assert_eq!(plan.state["merchants"][0]["stock"][0]["quantity"], 3);
        assert_eq!(plan.state, replay_events(&state, &plan.events).unwrap());
    }
}
#[test]
fn rejects_partial_or_invalid_baskets() {
    let mut state = game();
    let mut order = basket();
    assert_eq!(run(&state, &order).err().unwrap(), "BARTER_PRICE_MISMATCH");
    order["offer"][0]["quantity"] = json!(10);
    state["merchants"][0]["purse_cp"] = json!(0);
    assert_eq!(
        run(&state, &order).err().unwrap(),
        "INSUFFICIENT_MERCHANT_FUNDS"
    );
    order["request"][1]["quantity"] = json!(100);
    assert_eq!(run(&state, &order).err().unwrap(), "INSUFFICIENT_STOCK");
    order["offer"][1]["item_id"] = json!("food");
    assert_eq!(run(&state, &order).err().unwrap(), "DUPLICATE_BARTER_ITEM");
    order["offer"] = json!([]);
    assert_eq!(run(&state, &order).err().unwrap(), "INVALID_BARTER_ITEMS");
    let mut late = basket();
    late["offer"][1]["quantity"] = json!(5);
    assert_eq!(run(&state, &late).err().unwrap(), "INSUFFICIENT_ITEMS");
}

#[test]
fn empty_wallets_are_enough_for_an_even_swap() {
    let mut state = game();
    state["players"][0]["currency"] = json!({});
    state["merchants"][0]["purse_cp"] = json!(0);
    let mut order = basket();
    order["offer"] = json!([{"item_id":"food","quantity":4}]);
    order["request"] = json!([{"stock_id":"rope","quantity":1}]);
    let plan = run(&state, &order).unwrap();
    assert_eq!(plan.events[1]["payload"]["barter_payment_cp"], 0);
    assert_eq!(plan.state["merchants"][0]["purse_cp"], 0);
    assert_eq!(
        currency_to_copper(plan.state["players"][0].get("currency")),
        0
    );
}

#[test]
fn accepts_barter_at_every_city_counter() {
    let shops: Value =
        serde_json::from_str(include_str!("../../../../data/stormberg-shops.json")).unwrap();
    for shop in shops["vendors"].as_array().unwrap() {
        let mut state = game();
        state["scene"] = json!({"turn":1,"location":"Штормберг","location_id":"astohan-stormberg"});
        state["players"][0]["currency"] = json!({"gold":5000});
        state["mechanics"]["positions"]["hero"] = json!({"x":2,"y":3,"world":{"x":shop["x"],"z":shop["z"],"location_id":"astohan-stormberg"}});
        let view = merchant_view_for(&state, shop.get("id"), Some(&json!("hero"))).unwrap();
        let wanted = &view["buy_quotes"][0];
        let payment = wanted["unit_price_cp"].as_i64().unwrap()
            - view["sell_quotes"][0]["unit_price_cp"].as_i64().unwrap();
        let mut order = basket();
        order["merchant_id"] = shop["id"].clone();
        order["offer"] = json!([{"item_id":"food","quantity":1}]);
        order["request"] = json!([{"stock_id":wanted["stock_id"],"quantity":1}]);
        order["gold_cp"] = json!(payment.max(0));
        let plan = run(&state, &order).unwrap_or_else(|e| panic!("{} {e}", shop["id"]));
        assert_eq!(
            currency_to_copper(plan.state["players"][0].get("currency")),
            500000 - payment
        );
        assert_eq!(plan.state, replay_events(&state, &plan.events).unwrap());
    }
}

#[test]
fn barter_cannot_sell_an_equipped_item_or_bypass_ownership() {
    let mut state = game();
    let mut order = basket();
    state["players"][0]["inventory"][1]["equipped"] = json!(true);
    assert_eq!(run(&state, &order).err().unwrap(), "ITEM_EQUIPPED");
    order["actor_id"] = json!("another");
    assert!(run(&state, &order).is_err());
    order = basket();
    order["expected_state_version"] = json!(9);
    assert_eq!(run(&state, &order).err().unwrap(), "STATE_VERSION_CONFLICT");
}

fn sale(state: &Value) -> Value {
    let view = merchant_view_for(state, Some(&json!("stall")), Some(&json!("hero"))).unwrap();
    let mut order = basket();
    order["request"] = json!([]);
    order["offer"][0]["quantity"] = json!(2);
    order["expected_payout_cp"] = json!(
        2 * view["sell_quotes"][0]["unit_price_cp"].as_i64().unwrap()
            + view["sell_quotes"][1]["unit_price_cp"].as_i64().unwrap()
    );
    order
}

#[test]
fn sale_pays_once_at_confirmed_prices_and_replays() {
    let mut state = game();
    let order = sale(&state);
    let payout = order["expected_payout_cp"].as_i64().unwrap();
    state["merchants"][0]["purse_cp"] = json!(payout);
    let plan = run(&state, &order).unwrap();
    assert_eq!(plan.events.len(), 2);
    assert_eq!(plan.events[0]["payload"]["balance_after_cp"], 300);
    assert_eq!(plan.events[1]["payload"]["barter_payment_cp"], -payout);
    assert_eq!(plan.state["merchants"][0]["purse_cp"], 0);
    let hero = &plan.state["players"][0];
    assert_eq!(currency_to_copper(hero.get("currency")), 300 + payout);
    assert_eq!(hero["inventory"][0]["quantity"], 18);
    assert_eq!(hero["inventory"][1]["quantity"], 3);
    assert_eq!(plan.state, replay_events(&state, &plan.events).unwrap());
    state["merchants"][0]["purse_cp"] = json!(payout - 1);
    assert_eq!(
        run(&state, &order).err().unwrap(),
        "INSUFFICIENT_MERCHANT_FUNDS"
    );
}

#[test]
fn sale_rejects_bad_confirmation_or_invalid_second_line() {
    let state = game();
    let order = sale(&state);
    for (field, value, code) in [
        ("equipped", json!(true), "ITEM_EQUIPPED"),
        ("attuned_to", json!("hero"), "ITEM_ATTUNED"),
        ("quest_item", json!(true), "ITEM_NOT_SELLABLE"),
        ("id", json!("gone"), "ITEM_NOT_FOUND"),
    ] {
        let mut changed = state.clone();
        changed["players"][0]["inventory"][1][field] = value;
        assert_eq!(run(&changed, &order).err().unwrap(), code);
    }
    for (field, value, code) in [
        ("expected_payout_cp", json!(1), "BARTER_PRICE_MISMATCH"),
        ("expected_payout_cp", json!(0), "INVALID_BARTER_PAYMENT"),
        ("expected_payout_cp", json!("1"), "INVALID_BARTER_PAYMENT"),
        ("gold_cp", json!(1), "INVALID_BARTER_PAYMENT"),
        (
            "request",
            basket()["request"].clone(),
            "INVALID_BARTER_PAYMENT",
        ),
        ("offer", json!([]), "INVALID_BARTER_ITEMS"),
        ("merchant_id", json!("missing"), "MERCHANT_NOT_FOUND"),
    ] {
        let mut changed = order.clone();
        changed[field] = value;
        assert_eq!(run(&state, &changed).err().unwrap(), code);
    }
    for (field, value, code) in [
        ("quantity", json!(0), "INVALID_QUANTITY"),
        ("quantity", json!(5), "INSUFFICIENT_ITEMS"),
        ("item_id", json!("food"), "DUPLICATE_BARTER_ITEM"),
    ] {
        let mut changed = order.clone();
        changed["offer"][1][field] = value;
        assert_eq!(run(&state, &changed).err().unwrap(), code);
    }
    let mut missing = basket();
    missing["request"] = json!([]);
    assert_eq!(
        run(&state, &missing).err().unwrap(),
        "INVALID_BARTER_PAYMENT"
    );
}
