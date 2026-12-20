use serde_json::{json, Value};
use sk_core::game::has_feat_2014;
use sk_items::item_catalog::paired_off_hand;
use sk_rules::{damage::effective_armor_class, derived::character_sheet, preview_attack::weapon_attack_summary};

fn hero() -> Value {
    json!({
        "id":"hero", "level":4, "characterClass":"fighter", "armor":11, "characterSheet":null,
        "abilities":{"str":16,"dex":12,"con":12,"wis":10,"int":10,"cha":10},
        "levelFeats":{"4":{"id":"dual-wielder"}},
        "inventory":[
            {"id":"a", "catalog_id":"srd_5_2_1:longsword", "type":"weapon", "equipped":true},
            {"id":"b", "catalog_id":"srd_5_2_1:longsword", "type":"weapon", "equipped":true,"equipped_slot":"off_hand"}
        ]
    })
}

#[test]
fn separate_weapons_required_and_feat_is_not_a_fighting_style() {
    let actor = hero();
    let state = json!({"ruleset_id":"dnd_5e_2014","players":[actor]});
    assert!(has_feat_2014(&state, Some(&actor), "dual-wielder"));
    assert_eq!(paired_off_hand(Some(&actor), true).unwrap()["id"], "b");
    assert!(paired_off_hand(Some(&actor), false).is_none());
    assert_eq!(character_sheet(Some(&state), &actor)["armor_class"]["value"], 12);
    assert_eq!(effective_armor_class(&state, Some(&actor), "hero").unwrap(), 12.0);
    let summary = weapon_attack_summary(&state, "hero", "b").unwrap();
    assert_eq!(summary["damage_expression"], "1d8");
    let legacy = json!({"ruleset_id":"srd_5_2_1"});
    assert!(!has_feat_2014(&legacy, Some(&actor), "dual-wielder"));
    assert_eq!(effective_armor_class(&legacy, Some(&actor), "hero").unwrap(), 11.0);
    let mut created = actor.clone();
    created["levelFeats"] = json!([]);
    created["feats"] = json!(["dual-wielder"]);
    assert!(!has_feat_2014(&state, Some(&created), "dual-wielder"));
    created["creationBenefits"] = json!({"feat":{"id":"dual-wielder"}});
    assert!(has_feat_2014(&state, Some(&created), "dual-wielder"));
}

#[test]
fn no_bonus_for_invalid_pairs() {
    let state = json!({"ruleset_id":"dnd_5e_2014"});
    for (field, value) in [
        ("catalog_id", json!("srd_5_2_1:longbow")),
        ("catalog_id", json!("srd_5_2_1:greatsword")),
        ("catalog_id", json!("srd_5_2_1:shield")),
        ("id", json!("a")),
        ("equipped", json!(false)),
    ] {
        let mut actor = hero();
        actor["inventory"][1][field] = value;
        assert!(paired_off_hand(Some(&actor), true).is_none());
        assert!(character_sheet(Some(&state), &actor)["armor_class"]["dual_wielder_bonus"].is_null());
    }
    let mut actor = hero();
    for item in actor["inventory"].as_array_mut().unwrap() {
        item["catalog_id"] = json!("srd_5_2_1:dagger");
    }
    assert!(paired_off_hand(Some(&actor), false).is_some());
}
