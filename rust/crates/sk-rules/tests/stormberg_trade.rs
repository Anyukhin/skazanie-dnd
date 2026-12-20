use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_economy::merchant_economy::{currency_to_copper, merchant_view_for};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::dice_record::ServiceDice;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

const SHOPS: &str = include_str!("../../../../data/stormberg-shops.json");
struct NoRolls;
impl Rng for NoRolls {
    fn randint(&mut self, _: i64, _: i64) -> Result<i64, DiceError> {
        panic!("при покупке бросок не нужен")
    }
}

fn execute(state: &Value, command: &Value, owner: &str) -> Result<Vec<Value>, String> {
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRolls, "stormberg-trade"));
    let mut uuid = sequence_uuids("stormberg-trade");
    let context = Context::from_json(&json!({"allowedActorIds":[owner]}));
    match api::resolve_command(command, state, &mut dice, &context, &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => panic!("покупка ждёт реакции"),
        Err(error) => Err(error.code().unwrap_or("UNKNOWN").to_owned()),
    }
}

fn scene(shop: &Value) -> Value {
    json!({
        "sessionCode":"SHOP", "state_version":0, "partyMemberIds":["hero"], "activePlayerId":"hero",
        "players":[{"id":"hero","name":"Руна","hp":20,"maxHp":20,"x":2,"y":3,"currency":{"gold":80},"inventory":[]}],
        "scene":{"turn":1,"location":"Штормберг","location_id":"astohan-stormberg"},
        "mechanics":{"positions":{"hero":{"x":2,"y":3,"world":{"x":shop["x"],"z":shop["z"],"location_id":"astohan-stormberg"}}},"combat":{"active":false}},
        "engine_mode":"enforce"
    })
}

fn order(shop: &Value, item: &Value) -> Value {
    json!({"command_type":"BuyItem","actor_id":"hero","merchant_id":shop["id"],"stock_id":item["stock_id"],
        "quantity":1,"expected_state_version":0,"price_cp":1})
}

#[test]
fn every_counter_sells_its_catalogue_at_the_displayed_price() {
    let data: Value = serde_json::from_str(SHOPS).unwrap();
    let shops = data["vendors"].as_array().unwrap();
    assert_eq!(shops.len(), 19);
    for shop in shops {
        for item in shop["stock"].as_array().unwrap() {
            let mut state = scene(shop);
            let cmd = order(shop, item);
            let price = item["price_cp"].as_i64().unwrap();
            if price > 8000 {
                assert_eq!(
                    execute(&state, &cmd, "hero").unwrap_err(),
                    "INSUFFICIENT_FUNDS"
                );
            }
            let gold = 80.max((price + 99) / 100);
            state["players"][0]["currency"] = json!({"gold":gold});
            let events = execute(&state, &cmd, "hero").unwrap_or_else(|e| panic!("{cmd}: {e}"));
            let after = replay_events(&state, &events).unwrap();
            let hero = &after["players"][0];
            assert_eq!(
                currency_to_copper(hero.get("currency")),
                gold * 100 - price,
                "{cmd}"
            );
            assert!(
                hero["inventory"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(
                        |entry| entry["catalog_id"] == item["catalog_id"] && entry["quantity"] == 1
                    ),
                "{cmd}"
            );
            assert_eq!(after, replay_events(&state, &events).unwrap());
            let view = merchant_view_for(&after, shop.get("id"), Some(&json!("hero"))).unwrap();
            let quote = view["sell_quotes"]
                .as_array()
                .unwrap()
                .iter()
                .find(|q| q["catalog_id"] == item["catalog_id"])
                .unwrap();
            assert_eq!(quote["can_sell"], true, "{cmd}: {quote}");
            assert_eq!(quote["appraisal_required"], false, "{cmd}");
            let sale = json!({"command_type":"SellItem","actor_id":"hero","merchant_id":shop["id"],
                "item_id":quote["item_id"],"quantity":1,"expected_state_version":after["state_version"]});
            let sold = execute(&after, &sale, "hero").unwrap_or_else(|e| panic!("{sale}: {e}"));
            let after_sale = replay_events(&after, &sold).unwrap();
            let view_after =
                merchant_view_for(&after_sale, shop.get("id"), Some(&json!("hero"))).unwrap();
            let payment = quote["unit_price_cp"].as_i64().unwrap();
            assert_eq!(
                view_after["balance_cp"],
                view["balance_cp"].as_i64().unwrap() + payment
            );
            assert_eq!(
                view_after["merchant_purse_cp"],
                view["merchant_purse_cp"].as_i64().unwrap() - payment
            );
            assert!(view_after["sell_quotes"]
                .as_array()
                .unwrap()
                .iter()
                .all(|q| q["item_id"] != quote["item_id"]));
            let all = [events, sold].concat();
            assert_eq!(after_sale, replay_events(&state, &all).unwrap());
        }
    }
}

#[test]
fn rejects_remote_foreign_stale_and_unaffordable_orders() {
    let data: Value = serde_json::from_str(SHOPS).unwrap();
    let shop = &data["vendors"][0];
    let mut state = scene(shop);
    let mut cmd = order(shop, &shop["stock"][0]);
    assert!(execute(&state, &cmd, "other").is_err());
    cmd["expected_state_version"] = json!(2);
    assert_eq!(
        execute(&state, &cmd, "hero").unwrap_err(),
        "STATE_VERSION_CONFLICT"
    );
    cmd["expected_state_version"] = json!(0);
    cmd["stock_id"] = json!("potion-of-healing");
    assert_eq!(
        execute(&state, &cmd, "hero").unwrap_err(),
        "STOCK_NOT_FOUND"
    );
    cmd["stock_id"] = shop["stock"][0]["stock_id"].clone();
    state["players"][0]["currency"] = json!({"copper":1});
    assert_eq!(
        execute(&state, &cmd, "hero").unwrap_err(),
        "INSUFFICIENT_FUNDS"
    );
    state["mechanics"]["positions"]["hero"]["world"]["x"] = json!(1104);
    assert_eq!(
        execute(&state, &cmd, "hero").unwrap_err(),
        "MERCHANT_NOT_PRESENT"
    );
}

#[test]
fn alchemist_scrolls_require_2014_and_keep_their_stock_after_replay() {
    let data: Value = serde_json::from_str(SHOPS).unwrap();
    let shop = data["vendors"]
        .as_array()
        .unwrap()
        .iter()
        .find(|shop| shop["id"] == "astohan-stormberg-shop-38")
        .unwrap();
    for (spell, price) in [("magic-missile", 2500), ("misty-step", 7500)] {
        let mut state = scene(shop);
        let id = format!("spell-scroll-{spell}");
        let cmd = order(shop, &json!({"stock_id":id}));
        assert_eq!(
            execute(&state, &cmd, "hero").unwrap_err(),
            "STOCK_NOT_FOUND"
        );
        state["ruleset_id"] = json!("dnd_5e_2014");
        state["ruleset_version"] = json!("2014.1.0");
        state["enabled_house_rules"] = json!(["skazanie:2014-preview-legacy-catalogs-v1"]);
        let view = merchant_view_for(&state, shop.get("id"), Some(&json!("hero"))).unwrap();
        let quote = view["buy_quotes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|q| q["stock_id"] == id)
            .unwrap();
        assert_eq!(quote["unit_price_cp"], price);
        assert_eq!(quote["available_quantity"], 3);
        let events = execute(&state, &cmd, "hero").unwrap();
        let after = replay_events(&state, &events).unwrap();
        let hero = &after["players"][0];
        assert_eq!(currency_to_copper(hero.get("currency")), 8000 - price);
        let item = &hero["inventory"][0];
        assert_eq!(item["catalog_id"], format!("dnd_5e_2014:{id}"));
        let capabilities =
            sk_items::item_catalog::item_viewer_capabilities(Some(item), "dnd_5e_2014").unwrap();
        assert_eq!(capabilities["use"]["spell_id"], spell);
        let view = merchant_view_for(&after, shop.get("id"), Some(&json!("hero"))).unwrap();
        let quote = view["buy_quotes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|q| q["stock_id"] == id)
            .unwrap();
        assert_eq!(quote["available_quantity"], 2);
    }
}
