//! Персональные условия торговли. И витрина, и исполнение команды вызывают
//! одну и ту же функцию после штатного торга и региональной репутации.
use super::*;

pub const CUSTOMER_TRADE_VERSION: i64 = 1;

pub fn customer_for(state: &Value, merchant: Option<&Value>, actor_id: Option<&Value>) -> Value {
    let actor = js::s(actor_id);
    let shop = js::s(get(merchant, "id"));
    let player = find_player(state, actor_id);
    let score = safe_int(get(get(player, "abilities"), "cha"), 10).clamp(1, 30);
    let modifier = (score - 10).div_euclid(2);
    let purchases = safe_int(
        state["mechanics"]["merchant_customers"][&actor].get(&shop),
        0,
    )
    .max(0);
    let initial = safe_int(state["social"]["relationships"][&shop].get(&actor), 0).clamp(-100, 100);
    let relationship = (initial + 2 * purchases.min(100)).min(100);
    let charisma = modifier.clamp(0, 5) * 100;
    let attitude = (relationship / 20) * 100;
    let loyalty = (purchases / 3).min(5) * 100;
    json!({
        "charisma_modifier": modifier, "charisma_discount_bps": charisma,
        "relationship": relationship, "relationship_discount_bps": attitude,
        "purchases": purchases, "loyalty_discount_bps": loyalty,
        "discount_bps": charisma+attitude+loyalty
    })
}

fn adjusted(
    state: &Value,
    merchant: Option<&Value>,
    actor: Option<&Value>,
    mut quote: Value,
    selling: bool,
    service: bool,
) -> Value {
    let discount = int_of(&customer_for(state, merchant, actor), "discount_bps");
    let before = int_of(&quote, "multiplier_bps");
    let pricing = normalize_merchant_pricing(get(merchant, "pricing"));
    // Драгоценности уже выкупают по полной стоимости. Персональный
    // бонус не повышает её сверх номинала и не отменяет состоявшийся торг.
    let change = if selling && quote["value_class"] == "valuable" {
        discount.min((10_000 - before).max(0))
    } else if selling {
        discount
    } else {
        -discount
    };
    let after = (before + change).clamp(
        int_of(&pricing, "min_multiplier_bps"),
        int_of(&pricing, "max_multiplier_bps"),
    );
    let (base, price) = if service {
        ("base_price_cp", "price_cp")
    } else {
        ("base_unit_price_cp", "unit_price_cp")
    };
    let scaled = int_of(&quote, base) * after;
    let amount = if selling {
        scaled / 10_000
    } else {
        (scaled + 9_999) / 10_000
    };
    quote[price] = json!(amount.max(if service { 0 } else { 1 }));
    quote["multiplier_bps"] = json!(after);
    quote["customer_adjustment_bps"] = json!(after - before);
    quote
}

pub fn quote_merchant_buy_unit_for(
    state: &Value,
    merchant: Option<&Value>,
    actor: Option<&Value>,
    stock: Option<&Value>,
    reputation: Option<&Value>,
) -> Option<Value> {
    let quote = quote_merchant_buy_unit(merchant, actor, stock, reputation)?;
    Some(adjusted(state, merchant, actor, quote, false, false))
}

pub fn quote_merchant_service_for(
    state: &Value,
    merchant: Option<&Value>,
    actor: Option<&Value>,
    service: Option<&Value>,
    reputation: Option<&Value>,
) -> Option<Value> {
    let quote = quote_merchant_service(merchant, actor, service, reputation)?;
    Some(adjusted(state, merchant, actor, quote, false, true))
}

pub fn quote_merchant_sell_unit_for(
    state: &Value,
    merchant: Option<&Value>,
    actor: Option<&Value>,
    item: Option<&Value>,
    appraisal: Option<&Value>,
    reputation: Option<&Value>,
    stolen: Option<&Value>,
) -> Option<Value> {
    let quote = quote_merchant_sell_unit(merchant, actor, item, appraisal, reputation, stolen)?;
    let mut quote = adjusted(state, merchant, actor, quote, true, false);
    // Даже при смене лавки и более выгодном торге выкуп не окупает покупку.
    // Цена из инвентаря может только снизить выплату, но не повысить её.
    if let Some(paid) = get(item, "purchase_unit_cp")
        .and_then(Value::as_i64)
        .filter(|n| *n > 0)
    {
        let limit = (paid - 1).max(1);
        if int_of(&quote, "unit_price_cp") > limit {
            quote["unit_price_cp"] = json!(limit);
            quote["resale_limit_cp"] = json!(limit);
        }
    }
    Some(quote)
}
