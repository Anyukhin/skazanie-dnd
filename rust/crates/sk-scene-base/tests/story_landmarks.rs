//! Сюжетная деталь должна дойти от русской фразы до точного предмета карты.

use serde_json::json;
use sk_scene_base::scene_requirements::{requirement_assets, scene_map_requirements_for};

#[test]
fn story_words_resolve_to_their_own_map_props() {
    for (phrase, asset) in [
        ("У сломанного путевого обелиска лежит бурдюк.", "broken_obelisk"),
        ("Служитель подошёл к реликварию.", "reliquary"),
        ("Мельник вырубил два жернова.", "millstone"),
        ("Ребёнок спит в колыбели.", "cradle"),
        ("На саркофаге высечена птица.", "sarcophagus"),
        ("На террасе установлен телескоп.", "telescope"),
        ("У учебного манекена валяется солома.", "training_dummy"),
        ("На торговых весах застряла монета.", "scales_table"),
        ("В купели замёрзла вода.", "font_basin"),
        ("У вагонетки снято колесо.", "mine_cart"),
        ("На цепи портового крана осталась синяя краска.", "dock_crane"),
        ("На болотном тотеме зарубка.", "swamp_totem"),
        ("Рядом с шатром кочевников сохнет сбруя.", "nomad_tent"),
        ("Из курильницы поднимается дым.", "incense_burner"),
        ("Воду из фонтана черпают ковшом.", "fountain"),
    ] {
        let plan = scene_map_requirements_for(&json!(phrase), None, None).expect(phrase);
        assert_eq!(plan.items.len(), 1, "{phrase}");
        assert_eq!(requirement_assets(&plan.items[0].id), [asset], "{phrase}");
    }
}

#[test]
fn counts_negation_and_unrelated_words_do_not_invent_scenery() {
    let plan = scene_map_requirements_for(&json!("У входа стоят два реликвария."), None, None).unwrap();
    assert_eq!(plan.items[0].count, 2.0);
    for phrase in [
        "Торговец уехал без торговых весов.",
        "В зале нет реликвария.",
        "Здесь поют колыбельную.",
        "По двору идут в фонтанирующей пыли.",
    ] {
        assert!(scene_map_requirements_for(&json!(phrase), None, None).is_none(), "{phrase}");
    }
}
