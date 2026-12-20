//! Все строки переходят в одно решение Rules Engine. Обычные события
//! продажи и покупки меняют остатки по порядку, деньги — только в конце.
use super::{trade, Resolve};
use crate::pause::{rule, Flow, Interrupt};
use crate::validate::barter::line_command;
use serde_json::json;
use sk_economy::merchant_economy::{copper_to_currency, MAX_CURRENCY_CP};

pub(super) fn exchange(r: &mut Resolve<'_>) -> Flow {
    let order = r.command.clone();
    let sale = order["request"].as_array().is_some_and(Vec::is_empty);
    let mut state = r.state.clone();
    let mut difference = 0i64;
    let first = r.events.len();
    for (key, selling) in [("offer", true), ("request", false)] {
        let lines = order[key].as_array().ok_or_else(invalid_order)?;
        for (index, line) in lines.iter().enumerate() {
            let command = line_command(&state, &order, line, selling, &r.context)?;
            // Подменяем только вход строки. Внешняя команда и исходное
            // состояние остаются у общего обработчика последствий.
            std::mem::swap(&mut r.state, &mut state);
            let original = std::mem::replace(&mut r.command, command);
            let result = if selling {
                trade::sell_item(r)
            } else {
                trade::buy_item(r)
            };
            r.command = original;
            std::mem::swap(&mut r.state, &mut state);
            result?;
            let event = r.events.last_mut().ok_or_else(invalid_order)?;
            if sale {
                event["visibility"] = json!("specific_player");
            }
            let payload = &mut event["payload"];
            let total = payload["total_price_cp"]
                .as_i64()
                .ok_or_else(invalid_order)?;
            difference += if selling { -total } else { total };
            payload["barter_version"] = json!(1);
            payload["currency_after"] = payload["currency_before"].clone();
            payload["balance_after_cp"] = payload["balance_before_cp"].clone();
            payload["merchant_purse_after_cp"] = payload["merchant_purse_before_cp"].clone();
            // Лояльность начисляется один раз за корзину. На цены
            // остальных строк этой же сделки скидка ещё не влияет.
            if (selling && !sale) || index + 1 < lines.len() {
                if let Some(fields) = payload.as_object_mut() {
                    fields.shift_remove("customer_trade_version");
                }
                state = crate::replay::apply_game_event(&state, event)?;
            }
        }
    }
    if sale && order["expected_payout_cp"] != -difference {
        return Err(rule(
            "Сумма продажи изменилась. Проверьте цены и подтвердите продажу заново.",
            "BARTER_PRICE_MISMATCH",
        ));
    }
    if order["gold_cp"] != difference.max(0) {
        return Err(rule(
            "Доплата не совпадает с разницей цен. Обновите условия обмена.",
            "BARTER_PRICE_MISMATCH",
        ));
    }
    let payload = &mut r.events[first..].last_mut().ok_or_else(invalid_order)?["payload"];
    let balance = payload["balance_before_cp"]
        .as_i64()
        .ok_or_else(invalid_order)?
        - difference;
    let purse = payload["merchant_purse_before_cp"]
        .as_i64()
        .ok_or_else(invalid_order)?
        + difference;
    if balance < 0 {
        return Err(rule(
            "У героя недостаточно монет для доплаты.",
            "INSUFFICIENT_FUNDS",
        ));
    }
    if purse < 0 {
        return Err(rule(
            "У торговца недостаточно монет для доплаты.",
            "INSUFFICIENT_MERCHANT_FUNDS",
        ));
    }
    if balance > MAX_CURRENCY_CP {
        return Err(rule("Кошелёк героя переполнен.", "CURRENCY_LIMIT_EXCEEDED"));
    }
    if purse > MAX_CURRENCY_CP {
        return Err(rule(
            "Кошелёк торговца переполнен.",
            "MERCHANT_PURSE_LIMIT_EXCEEDED",
        ));
    }
    payload["currency_after"] = copper_to_currency(Some(&json!(balance)));
    payload["balance_after_cp"] = json!(balance);
    payload["merchant_purse_after_cp"] = json!(purse);
    payload["barter_payment_cp"] = json!(difference);
    Ok(())
}

fn invalid_order() -> Interrupt {
    rule(
        "Не удалось рассчитать стоимость обмена.",
        "INVALID_TRANSACTION_TOTAL",
    )
}
