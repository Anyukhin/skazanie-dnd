//! Каждая стопка участвует в обмене один раз. Покупаемое должно быть
//! в наличии до сделки, в том числе если игрок отдаёт такой же предмет.
use super::{trade::check_trade_line, Validation};
use crate::pause::{rule, Halt, Step};
use serde_json::{json, Value};
use sk_economy::merchant_economy::{find_merchant, MAX_CURRENCY_CP, MAX_TRANSACTION_QUANTITY};
use std::collections::HashSet;

pub(crate) fn check(v: &mut Validation<'_>) -> Step {
    let c = &v.command;
    if !c["gold_cp"]
        .as_i64()
        .is_some_and(|n| (0..=MAX_CURRENCY_CP).contains(&n))
    {
        return Err(rule(
            "Укажите доплату целым числом медных монет.",
            "INVALID_BARTER_PAYMENT",
        ));
    }
    let sale = c["request"].as_array().is_some_and(Vec::is_empty);
    if sale {
        if c["gold_cp"] != 0
            || !c["expected_payout_cp"]
                .as_i64()
                .is_some_and(|n| (1..=MAX_CURRENCY_CP).contains(&n))
        {
            return Err(rule(
                "Подтвердите сумму продажи без доплаты.",
                "INVALID_BARTER_PAYMENT",
            ));
        }
    } else if c.get("expected_payout_cp").is_some() {
        return Err(rule(
            "Выручку можно указать только при продаже.",
            "INVALID_BARTER_PAYMENT",
        ));
    }
    for (key, id) in [("offer", "item_id"), ("request", "stock_id")] {
        let min = if key == "request" { 0 } else { 1 };
        let Some(lines) = c[key].as_array().filter(|a| (min..=32).contains(&a.len())) else {
            return Err(rule(
                "Предложите от 1 до 32 позиций и запросите не более 32.",
                "INVALID_BARTER_ITEMS",
            ));
        };
        let mut seen = HashSet::new();
        for line in lines {
            let Some(name) = line[id]
                .as_str()
                .filter(|s| !s.trim().is_empty() && s.encode_utf16().count() <= 120)
            else {
                return Err(rule("Не указан предмет обмена.", "INVALID_BARTER_ITEMS"));
            };
            if !seen.insert(name) {
                return Err(rule(
                    "Укажите общее количество предмета в одной строке.",
                    "DUPLICATE_BARTER_ITEM",
                ));
            }
            if !line["quantity"]
                .as_i64()
                .is_some_and(|n| (1..=MAX_TRANSACTION_QUANTITY).contains(&n))
            {
                return Err(rule(
                    "Укажите целое количество предметов от 1 до 999.",
                    "INVALID_QUANTITY",
                ));
            }
        }
    }
    // До обращения к запасам проверяем доступность продавца и первой вещи.
    line_command(v.state, c, &c["offer"][0], true, v.context)?;
    let merchant = find_merchant(v.state, c.get("merchant_id"));
    for line in c["request"].as_array().into_iter().flatten() {
        let Some(stock) = crate::merchants::merchant_stock(merchant, line.get("stock_id")) else {
            return Err(rule(
                "Товар не найден на складе торговца.",
                "STOCK_NOT_FOUND",
            ));
        };
        if sk_core::js::safe_int(stock.get("quantity"), 0)
            < sk_core::js::safe_int(line.get("quantity"), 0)
        {
            return Err(rule(
                "У торговца недостаточно товара.",
                "INSUFFICIENT_STOCK",
            ));
        }
    }
    Ok(())
}

pub(crate) fn line_command(
    state: &Value,
    order: &Value,
    line: &Value,
    selling: bool,
    context: &crate::context::Context,
) -> Result<Value, Halt> {
    let mut command = json!({
        "command_type":if selling {"SellItem"}else{"BuyItem"},
        "quantity":line["quantity"],
    });
    let key = if selling { "item_id" } else { "stock_id" };
    command[key] = line[key].clone();
    for field in [
        "actor_id",
        "merchant_id",
        "command_id",
        "source_rule_ids",
        "house_rule_id",
        "request_fingerprint",
        "visibility",
    ] {
        if let Some(value) = order.get(field) {
            command[field] = value.clone();
        }
    }
    let mut check = Validation {
        state,
        command,
        context,
        actor_fate: None,
    };
    check_trade_line(&mut check, true)?;
    if check.command["merchant_refuses_stolen"] == true {
        return Err(rule(
            "Торговец не принимает краденое в обмен.",
            "ITEM_NOT_SELLABLE",
        ));
    }
    Ok(check.command)
}
