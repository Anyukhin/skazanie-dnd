use super::*;

fn sword() -> Value {
    json!({"command_type":"UseItem","actor_id":"hero","item_id":"sword","use_mode":"dip_fire"})
}

#[test]
fn weapon_dip_checks_source_and_spends_only_bonus_action() {
    let mut walled = meadow(&[]);
    tmap::set_edge_json(&mut walled, 2, 3, 3, 3, &json!({"kind":"wall"})).unwrap();
    assert!(sk_rules::weapon_dip::available(&field(&walled, &[(3, 3)]), "hero", |_, _| true).is_empty());
    let mut state = field(&meadow(&[]), &[(3, 3)]);
    state["enemies"][0]["x"] = json!(3);
    let blade = sk_items::item_catalog::materialize_catalog_item("srd_5_2_1:longsword", Some(&json!({"id":"sword","equipped":true,"quantity":1})));
    state["players"][0]["inventory"] = json!([blade]);
    assert!(sk_rules::weapon_dip::available(&state, "hero", |_, _| false).is_empty());
    let (_, after) = run(&state, sword(), 1);
    let economy = &after["mechanics"]["combat"]["action_economy"]["hero"];
    assert_eq!(economy["bonus_action"], false);
    assert_eq!(economy["action"], true);
    assert_eq!(after["players"][0]["inventory"][0]["quantity"], 1);
    let coating = &after["mechanics"]["conditions"]["hero"][0];
    assert_eq!(coating["id"], "weapon-coated:sword");
    assert_eq!(coating["rider_damage_type"], "fire");
    assert_eq!(coating["rider_damage"], "1d4");
    assert!(resolve(&after, sword(), 1).is_err());
    let attack = json!({"command_type":"MakeAttack","actor_id":"hero","target_id":"foe","item_id":"sword","command_id":"attack","server_authoritative":true});
    let (_, miss) = run(&after, attack.clone(), 1);
    assert_eq!(miss["mechanics"]["conditions"]["hero"][0]["id"], "weapon-coated:sword");
    let (events, hit) = run(&after, attack, 15);
    assert!(events.iter().any(|e| e["event_type"] == "DieRolled" && e["payload"]["expression"] == "1d4"));
    assert!(!sk_core::game::conditions(&hit, "hero").iter().any(|entry| entry["id"] == "weapon-coated:sword"));
    let mut serial = 0;
    let (_, second) = round_back_to(&after, "hero", &mut serial);
    let (_, third) = round_back_to(&second, "hero", &mut serial);
    assert_eq!(third["mechanics"]["conditions"]["hero"][0]["id"], "weapon-coated:sword");
    let (_, fourth) = round_back_to(&third, "hero", &mut serial);
    assert!(!sk_core::game::conditions(&fourth, "hero").iter().any(|entry| entry["id"] == "weapon-coated:sword"));
    state["mechanics"]["terrain_marks"] = json!([fire_mark(&[(4,3)], 99)]);
    assert!(resolve(&state, sword(), 1).is_err());
    state["mechanics"]["active_effects"] = json!([{"damage_type":"poison","cells":[{"x":3,"y":2}]}]);
    let mut dip = sword();
    dip["use_mode"] = json!("dip_poison");
    let (_, after) = run(&state, dip, 1);
    assert_eq!(after["mechanics"]["conditions"]["hero"][0]["rider_damage_type"], "poison");
}
