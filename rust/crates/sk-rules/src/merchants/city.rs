//! До первой сделки лавка доступна по каталогу. Дальше только журнал
//! определяет остатки, кошелёк и условия торга в конкретной кампании.
use super::stormberg_vendor;
use serde_json::{json, Map, Value};

pub fn at_counter(state: &Value, actor: &str, id: &str) -> bool {
    check_counter(state, actor, id).is_ok()
}

pub fn check_counter(state: &Value, actor: &str, id: &str) -> Result<(), sk_core::RuleError> {
    if stormberg_vendor(id).is_none() {
        return Ok(());
    }
    if sk_story::campaign_dialogues::awaits_departure(state, actor)
        || !crate::geometry::stormberg::vendor_nearby(state, actor, id)
    {
        return Err(sk_core::RuleError::new(
            "MERCHANT_NOT_PRESENT",
            "Для торговли подойдите к прилавку в Штормберге",
        ));
    }
    crate::geometry::stormberg::residents::check_merchant_hours(state, id)
}

pub(crate) fn opening_stock(state: &Value, merchant: &Value, payload: &mut Map<String, Value>) {
    let Some(id) = merchant["id"].as_str() else {
        return;
    };
    if stormberg_vendor(id).is_some()
        && !state["merchants"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|m| m["id"] == id)
    {
        payload.insert(
            "merchant_opening".into(),
            json!({"version":1,"merchant":merchant}),
        );
    }
}
