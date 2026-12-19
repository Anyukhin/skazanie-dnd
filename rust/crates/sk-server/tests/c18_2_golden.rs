//! Эталон «Г» С18.2 (торговля игрока `POST merchants/:id/commands`):
//! `fixtures/c18-2.json` снят с JS-сервера генератором
//! `fixtures/gen-c18-2.mjs`; здесь те же запросы идут в Rust.
//!
//! Прогон свой, а не `kit::golden::replay`, ради правил генератора (как в
//! С14): тела подготовительных обменов — `<skip>`, токен приглашения —
//! ссылка `<invite:N>`, у `authoritative_state` снята летопись, большие
//! ветви — по частям или хешем канонического текста. Кости сервера — те же
//! правила, что `DICE` генератора.

mod kit;

use std::collections::BTreeMap;

use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use sk_core::js;

use kit::golden::{fixtures_dir, normalize, parse};
use kit::{Client, Options, Req};

/// `BIG_BODY` генератора: длина канонического текста в единицах UTF-16.
const BIG_BODY: usize = 4_000;

/// `canonical` генератора: `JSON.stringify` с ключами по алфавиту.
fn canonical(value: &Value) -> String {
    match value {
        Value::Array(list) => format!("[{}]", list.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort_by(|left, right| left.encode_utf16().cmp(right.encode_utf16()));
            let parts: Vec<String> = keys.iter().map(|key| format!("{}:{}", js::stringify(&Value::String((*key).clone())), canonical(&map[*key]))).collect();
            format!("{{{}}}", parts.join(","))
        }
        other => js::stringify(other),
    }
}

fn units(text: &str) -> usize {
    text.encode_utf16().count()
}

/// `shrink` генератора.
fn shrink(value: &Value) -> Value {
    if !(value.is_object() || value.is_array()) {
        return value.clone();
    }
    let text = canonical(value);
    if units(&text) <= BIG_BODY {
        return value.clone();
    }
    let parts = match value {
        Value::Array(list) => Value::Array(list.iter().map(shrink).collect()),
        Value::Object(map) => Value::Object(map.iter().map(|(key, item)| (key.clone(), shrink(item))).collect()),
        other => other.clone(),
    };
    if units(&canonical(&parts)) <= BIG_BODY {
        return parts;
    }
    let hex: String = Sha256::digest(text.as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect();
    Value::String(format!("<sha256:{hex}:{}>", units(&text)))
}

/// `reduce` генератора: `authoritative_state` без летописи, большие ветви — хешем.
fn reduce(body: Value) -> Value {
    let Value::Object(map) = body else { return body };
    let reduced: Map<String, Value> = map
        .into_iter()
        .map(|(key, item)| match (key.as_str(), &item) {
            ("authoritative_state", Value::Object(state)) => {
                let state: Map<String, Value> = state.iter().filter(|(field, _)| field.as_str() != "messages").map(|(field, value)| (field.clone(), shrink(value))).collect();
                (key, Value::Object(state))
            }
            _ => {
                let shrunk = shrink(&item);
                (key, shrunk)
            }
        })
        .collect();
    Value::Object(reduced)
}

/// Подставить токены приглашений вместо ссылок `<invite:N>`.
fn with_tokens(body: &Value, tokens: &BTreeMap<usize, String>) -> Value {
    match body {
        Value::Object(map) => Value::Object(map.iter().map(|(key, item)| (key.clone(), with_tokens(item, tokens))).collect()),
        Value::String(text) => {
            let index = text.strip_prefix("<invite:").and_then(|rest| rest.strip_suffix('>')).and_then(|index| index.parse::<usize>().ok());
            match index {
                Some(index) => Value::String(tokens.get(&index).cloned().unwrap_or_else(|| panic!("нет токена обмена {index}"))),
                None => body.clone(),
            }
        }
        other => other.clone(),
    }
}

#[tokio::test]
async fn merchant_trade_matches_js_golden() {
    let path = fixtures_dir().join("c18-2.json");
    let raw: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))).unwrap_or_else(|error| panic!("{error}"));
    let exchanges = parse(&raw);
    assert!(!exchanges.is_empty(), "эталон c18-2 пуст");
    let dice = json!({ "rules": [{ "sides": 20, "value": 15 }, { "value": "min" }] });
    let server = kit::TestServer::start_with(Options { dice: Some(kit::dice::rules(dice)), ..Options::default() }).await;
    let mut clients: BTreeMap<String, Client> = BTreeMap::new();
    let mut tokens: BTreeMap<usize, String> = BTreeMap::new();
    let mut mismatches = Vec::new();
    for (index, exchange) in exchanges.iter().enumerate() {
        let client = clients.entry(exchange.role.clone()).or_insert_with(|| server.client());
        let mut request = Req::new(&exchange.method, &exchange.path);
        for (name, value) in &exchange.headers {
            request = request.header(name, value.clone());
        }
        if let Some(body) = &exchange.body {
            request = request.json(&with_tokens(body, &tokens));
        }
        let response = client.send(request).await;
        let label = format!("#{index} {} {} {}", exchange.role, exchange.method, exchange.path);
        if response.status != exchange.status {
            mismatches.push(format!("{label}: статус {} вместо {}: {}", response.status, exchange.status, sk_core::text::head(&response.text(), 300)));
        }
        let body: Value = serde_json::from_slice(&response.body).unwrap_or(Value::Null);
        if let Some(token) = body.get("token").and_then(Value::as_str) {
            tokens.insert(index, token.to_string());
        }
        if exchange.body_norm == json!("<skip>") {
            continue;
        }
        // Первая цена в лавке до торга. Наценка 10%, скидка за Харизму 3%.
        if index == 15 {
            let quote = &body["merchant_view"]["buy_quotes"][0];
            assert_eq!(quote["breakdown"]["customer_adjustment_percent"], -3);
            assert_eq!(quote["unit_price_cp"], 5_000 * (100 + 10 - 3) / 100);
        }
        if index == 30 || index == 31 {
            let sale = &body["mechanics"][0]["payload"];
            assert_eq!(sale["total_price_cp"], 5_350);
            assert_eq!(sale["balance_after_cp"], 10_100 - 5_350);
            assert_eq!(sale["merchant_purse_after_cp"], 20_000 + 5_350);
        }
        let actual = reduce(roll_ids(&normalize(&body)));
        if actual != exchange.body_norm {
            mismatches.push(format!("{label}: тело\n  Rust: {}\n  JS:   {}", sk_core::text::head(&actual.to_string(), 3_000), sk_core::text::head(&exchange.body_norm.to_string(), 3_000)));
        }
    }
    assert!(mismatches.is_empty(), "эталон c18-2: {} расхождений\n{}", mismatches.len(), mismatches.join("\n"));
}

/// Кости набора дают броскам id `roll-N`, кости JS — uuid: оба — `<uuid>`
/// (как в `c18_1_golden`).
fn roll_ids(value: &Value) -> Value {
    match value {
        Value::Array(list) => Value::Array(list.iter().map(roll_ids).collect()),
        Value::Object(map) => Value::Object(map.iter().map(|(key, item)| (key.clone(), roll_ids(item))).collect()),
        Value::String(text) if text.strip_prefix("roll-").is_some_and(|rest| !rest.is_empty() && rest.bytes().all(|byte| byte.is_ascii_digit())) => Value::from("<uuid>"),
        other => other.clone(),
    }
}
