//! Городские лавки. При первой сделке событие запоминает начальный склад и кошелёк.
use serde_json::{json, Value};
use sk_core::content::{self, ContentError, ContentResult};
use sk_items::item_catalog::catalog_item;
use std::collections::HashMap;
use std::sync::LazyLock;

pub const SHOPS_FILE: &str = "data/stormberg-shops.json";
const SOURCE: &str = include_str!("../../../../../data/stormberg-shops.json");
type Shops = HashMap<String, Value>;
static SHOPS: LazyLock<ContentResult<Shops>> = LazyLock::new(|| parse_shops(SOURCE));

fn parse_shops(text: &str) -> ContentResult<Shops> {
    let root = content::parse_json(SHOPS_FILE, text)?;
    let mut shops = Shops::new();
    for (id, vendor) in content::keyed_records(SHOPS_FILE, &root, "vendors", "id")? {
        let name = content::required_str(SHOPS_FILE, vendor, "name", id)?;
        if !id.starts_with("astohan-stormberg-")
            || !vendor["x"]
                .as_f64()
                .is_some_and(|x| (1024.0..=1184.0).contains(&x))
            || !vendor["z"]
                .as_f64()
                .is_some_and(|z| (136.0..=296.0).contains(&z))
        {
            return Err(ContentError::at(
                SHOPS_FILE,
                id,
                "проверьте код и координаты лавки",
            ));
        }
        let mut stock = Vec::new();
        for (key, entry) in content::keyed_records(SHOPS_FILE, vendor, "stock", "stock_id")? {
            let item = entry["catalog_id"]
                .as_str()
                .and_then(catalog_item)
                .ok_or_else(|| {
                    ContentError::at(SHOPS_FILE, id, format!("неизвестный товар {key}"))
                })?;
            if entry["price_cp"] != item["base_price_cp"]
                || entry["name"] != item["name"]
                || !entry["price_cp"].as_u64().is_some_and(|cp| cp > 0)
            {
                return Err(ContentError::at(
                    SHOPS_FILE,
                    id,
                    format!("название или цена {key} не совпадают с каталогом"),
                ));
            }
            let quantity = if entry["price_cp"].as_u64().unwrap_or_default() >= 1000 {
                3
            } else {
                12
            };
            let mut product = sk_items::item_catalog::materialize_catalog_item(
                item["catalog_id"].as_str().unwrap_or_default(),
                Some(&json!({"stock_id":key, "quantity":quantity})),
            );
            product["stock_id"] = json!(key);
            product["quantity"] = json!(quantity);
            stock.push(product);
        }
        if stock.is_empty() {
            return Err(ContentError::at(SHOPS_FILE, id, "нет товаров"));
        }
        shops.insert(id.to_owned(), json!({
            "id":id, "name":name, "location_id":"astohan-stormberg", "x":vendor["x"], "z":vendor["z"],
            "stock":stock, "location":"Штормберг", "purse_cp":100000, "pricing":{"mode":"catalog", "buy_markup_bps":10000,"sell_rate_bps":5000}
        }));
    }
    if shops.is_empty() {
        return Err(ContentError::new(SHOPS_FILE, "нет лавок"));
    }
    Ok(shops)
}

pub fn check_stormberg_shops() -> ContentResult<()> {
    SHOPS.as_ref().map(|_| ()).map_err(Clone::clone)
}

/// Сверка продавцов с жителями до открытия HTTP-сервера.
pub fn stormberg_vendor_ids() -> ContentResult<impl Iterator<Item = &'static str>> {
    Ok(SHOPS.as_ref().map_err(Clone::clone)?.keys().map(String::as_str))
}

pub fn stormberg_vendor(id: &str) -> Option<&'static Value> {
    static READY: LazyLock<Shops> = LazyLock::new(|| {
        SHOPS
            .as_ref()
            .map(|shops| {
                shops
                    .iter()
                    .map(|(key, value)| (key.clone(), super::normalize_merchant(Some(value), 0)))
                    .collect()
            })
            .unwrap_or_default()
    });
    if !id.starts_with("astohan-stormberg-") {
        return None;
    }
    READY.get(id)
}

/// Расширенный ассортимент задают только городские витрины. В прочих
/// лавках по-прежнему действует их собственный набор каталожных вещей.
pub(super) fn city_item(merchant: &str, id: &str) -> Option<&'static Value> {
    if !merchant.starts_with("astohan-stormberg-") {
        return None;
    }
    let vendors = SHOPS.as_ref().ok()?;
    if !vendors.contains_key(merchant) {
        return None;
    }
    if vendors.values().any(|shop| {
        super::array(shop.get("stock"))
            .iter()
            .any(|item| item["catalog_id"] == id)
    }) {
        catalog_item(id)
    } else {
        None
    }
}

#[test]
fn rejects_broken_shops() {
    check_stormberg_shops().unwrap();
    let mut root: Value = serde_json::from_str(SOURCE).unwrap();
    for (path, value) in [
        ("/x", json!(1)),
        ("/stock/0/price_cp", json!(0)),
        ("/stock/0/catalog_id", json!("unknown")),
        ("/stock", json!([])),
    ] {
        let field = root["vendors"][0].pointer_mut(path).unwrap();
        let old = std::mem::replace(field, value);
        assert!(parse_shops(&root.to_string()).is_err(), "{path}");
        *root["vendors"][0].pointer_mut(path).unwrap() = old;
    }
}
