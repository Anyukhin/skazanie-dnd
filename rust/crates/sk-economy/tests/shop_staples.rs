//! Постоянный товар лавки места (решение владельца Р13): жемчужина для
//! «Опознания» выставляется первой и оплачивается из бюджета лавки; без
//! постоянного товара сборка прежняя (эталон — `tests/shop_assembler.rs`).

use serde_json::{json, Value};
use sk_economy::shop_assembler::{assemble_shop, assemble_shop_with_staples};

const PEARL: &str = "srd_5_2_1:material-pearl-100gp";

fn input(budget: i64) -> Value {
    json!({ "location": "Штормберг", "location_id": "astohan-stormberg", "settlement_type": "city", "theme": "arms", "seed": "staples", "budget_cp": budget })
}

fn stock(proposal: &Value) -> Vec<(String, i64)> {
    proposal["merchant"]["stock"].as_array().into_iter().flatten().map(|entry| (entry["catalog_id"].as_str().unwrap_or_default().to_string(), entry["quantity"].as_i64().unwrap_or(0))).collect()
}

#[test]
fn staples_come_first_and_rest_of_the_shop_keeps_its_order() {
    let staples = vec![(PEARL.to_string(), 2)];
    let plain = assemble_shop(Some(&input(50_000))).expect("лавка");
    let with = assemble_shop_with_staples(Some(&input(50_000)), &staples).expect("лавка с жемчужиной");
    let items = stock(&with);
    assert_eq!(items[0], (PEARL.to_string(), 2), "{items:?}");
    let pearl = &with["merchant"]["stock"][0];
    assert_eq!(pearl["base_price_cp"], json!(10_000));
    assert_eq!(pearl["material_component"]["spell_ids"], json!(["identify"]));
    assert!(with["merchant"]["restock_policy"]["targets"].as_array().is_some_and(|targets| targets.iter().any(|target| target["stock_id"] == pearl["stock_id"] && target["target_quantity"] == 2)), "пополнение держит жемчужину");
    assert_eq!(with["merchant"]["id"], plain["merchant"]["id"], "сид лавки от постоянного товара не зависит");
    assert!(with["constraints"]["allocated_base_value_cp"].as_i64().unwrap_or(0) <= 50_000);
    assert!(stock(&plain).iter().all(|(id, _)| id != PEARL), "тема «arms» жемчужину сама не берёт");
}

#[test]
fn general_shops_without_staples_never_pick_the_pearl() {
    for (settlement, budget) in [("village", 1_000_000), ("town", 50_000), ("city", 1_000_000)] {
        for seed in 0..20 {
            let input = json!({ "location": "Рынок", "settlement_type": settlement, "theme": "general", "seed": format!("general-{seed}"), "budget_cp": budget });
            let shop = assemble_shop(Some(&input)).expect("лавка");
            assert!(stock(&shop).iter().all(|(id, _)| id != PEARL), "{settlement} {seed}");
        }
    }
}

#[test]
fn staples_fit_the_budget_and_unknown_ids_are_skipped() {
    let poor = assemble_shop_with_staples(Some(&input(15_000)), &[(PEARL.to_string(), 2)]).expect("лавка");
    assert_eq!(stock(&poor)[0], (PEARL.to_string(), 1), "на вторую жемчужину бюджета нет");
    let unknown = assemble_shop_with_staples(Some(&input(50_000)), &[("srd_5_2_1:no-such-item".into(), 1)]).expect("лавка");
    assert_eq!(stock(&unknown), stock(&assemble_shop(Some(&input(50_000))).expect("лавка")));
}
