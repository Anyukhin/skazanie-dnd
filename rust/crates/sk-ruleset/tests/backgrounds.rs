//! Сверка `backgrounds` с эталоном JS.

mod common;

use common::{check, ok, Outcome};
use serde_json::{json, Value};
use sk_ruleset::backgrounds::{self as m, BackgroundError};
use sk_ruleset::character_creation_class_options::{PHB_2014_ARTISAN_TOOLS, PHB_2014_GAMING_SETS, PHB_2014_MUSICAL_INSTRUMENTS};
use sk_ruleset::ruleset_config::RulesetSelectionError;

fn background_error(error: BackgroundError) -> common::JsError {
    match error {
        BackgroundError::Ruleset(error) => selection(error),
        BackgroundError::Type(message) => common::thrown_type_error(message),
        BackgroundError::Runtime(message) => common::type_error(message),
    }
}

fn selection(error: RulesetSelectionError) -> common::JsError {
    common::error("RulesetSelectionError", Some(&error.code), &error.message)
}

fn nullable(result: Result<Option<Value>, BackgroundError>) -> Outcome {
    result.map(|value| Some(value.unwrap_or(Value::Null))).map_err(background_error)
}

#[test]
fn backgrounds_match_js() {
    let count = check(include_str!("../fixtures/backgrounds.json"), |name, args| -> Outcome {
        match name {
            "const:PHB_BACKGROUND_VARIANTS" => ok(m::PHB_BACKGROUND_VARIANTS.clone()),
            "phbToolOptions" => ok(m::phb_tool_options()),
            "backgroundCatalogInfo" => ok(m::background_catalog_info()),
            "backgroundCatalogFor" => m::background_catalog_for(&args.s(0)).map(Some).map_err(selection),
            "resolveBackgroundCustomization" => nullable(m::resolve_background_customization(args.get(0))),
            "backgroundById" => nullable(m::background_by_id(&args.s(0), &args.s(1), args.get(2))),
            "defaultBackgroundAbilityChoice" => nullable(m::default_background_ability_choice(&args.s(0), &args.s(1))),
            "defaultBackgroundChoices" => nullable(m::default_background_choices(&args.s(0), &args.s(1))),
            "backgroundBenefits" => nullable(m::background_benefits(&args.s(0), args.get(1), args.get(2), &args.s(3))),
            "resolveBackgroundAbilityChoice" => {
                m::resolve_background_ability_choice(&args.s(0), args.get(1), &args.s(2)).map(Some).map_err(background_error)
            }
            "resolveBackgroundChoices" => m::resolve_background_choices(&args.s(0), args.get(1), &args.s(2)).map(Some).map_err(background_error),
            "withBackgroundBenefits" => m::with_background_benefits(args.get(0), &args.s(1)).map(Some).map_err(background_error),
            other => panic!("нет сверки для {other}"),
        }
    });
    assert!(count > 3000);
}

/// Из `test/character-creation-2014.test.mjs`: каталог 2014 отделён по
/// редакции, у предыстории 2014 нет прибавок характеристик.
#[test]
fn classic_catalog_is_separate() {
    let classic = m::background_catalog_for("dnd_5e_2014").unwrap_or(Value::Null);
    assert_eq!(classic["options"].as_array().map(Vec::len), Some(13));
    assert_eq!(classic["ability_modes"], json!([]));
    let guild = classic["options"].as_array().and_then(|options| options.iter().find(|entry| entry["id"] == json!("guild-artisan"))).cloned();
    assert!(guild.is_some_and(|entry| entry["toolChoice"]["options"].as_array().is_some_and(|options| !options.is_empty())));
    let current = m::background_catalog_for("srd_5_2_1").unwrap_or(Value::Null);
    assert_ne!(current["policy_id"], classic["policy_id"]);
}

/// Группы выбора инструментов предысторий 2014 — полные списки Книги игрока:
/// 4 игровых набора, 10 музыкальных и 17 ремесленных инструментов (решение
/// владельца 2026-11-29). Новые варианты проходят выбор и дают владение под
/// своим id с русским названием из таблицы инструментов PHB.
#[test]
fn classic_tool_groups_are_full_phb_lists() {
    let classic = m::background_catalog_for("dnd_5e_2014").expect("каталог 2014");
    let background = |id: &str| classic["options"].as_array().and_then(|options| options.iter().find(|entry| entry["id"] == json!(id))).cloned().expect("предыстория");
    let option_ids = |id: &str| -> Vec<String> {
        background(id)["toolChoice"]["options"].as_array().expect("варианты").iter().map(|option| option["id"].as_str().expect("id").to_string()).collect()
    };
    let sorted = |mut ids: Vec<String>| {
        ids.sort();
        ids
    };
    let phb = |ids: &[&str]| sorted(ids.iter().map(|id| id.to_string()).collect());
    for (background_id, expected) in [
        ("noble", phb(&PHB_2014_GAMING_SETS)),
        ("criminal", phb(&PHB_2014_GAMING_SETS)),
        ("soldier", phb(&PHB_2014_GAMING_SETS)),
        ("entertainer", phb(&PHB_2014_MUSICAL_INSTRUMENTS)),
        ("outlander", phb(&PHB_2014_MUSICAL_INSTRUMENTS)),
        ("guild-artisan", phb(&PHB_2014_ARTISAN_TOOLS)),
        ("folk-hero", phb(&PHB_2014_ARTISAN_TOOLS)),
    ] {
        assert_eq!(sorted(option_ids(background_id)), expected, "{background_id}");
    }
    assert_eq!(option_ids("noble").len(), 4);
    assert_eq!(option_ids("entertainer").len(), 10);
    assert_eq!(option_ids("guild-artisan").len(), 17);

    let phb_names = m::phb_tool_options();
    let phb_name = |id: &str| phb_names.as_array().and_then(|tools| tools.iter().find(|tool| tool["id"] == json!(id))).map(|tool| tool["name"].clone()).expect("инструмент PHB");
    for (background_id, tool, name) in [
        ("noble", "three_dragon_ante", "Ставка трёх драконов"),
        ("entertainer", "bagpipes", "Волынка"),
        ("entertainer", "dulcimer", "Цимбалы"),
        ("outlander", "pan_flute", "Свирель"),
        ("outlander", "shawm", "Шалмей"),
        ("guild-artisan", "cobblers_tools", "Инструменты сапожника"),
        ("guild-artisan", "glassblowers_tools", "Инструменты стеклодува"),
        ("folk-hero", "jewelers_tools", "Инструменты ювелира"),
        ("folk-hero", "painters_supplies", "Принадлежности художника"),
        ("guild-artisan", "potters_tools", "Инструменты гончара"),
        ("folk-hero", "weavers_tools", "Инструменты ткача"),
    ] {
        let entry = background(background_id)["toolChoice"]["options"].as_array().and_then(|options| options.iter().find(|option| option["id"] == json!(tool))).cloned().expect("вариант");
        assert_eq!((entry["name"].clone(), phb_name(tool)), (json!(name), json!(name)), "{tool}");
        if background_id == "guild-artisan" || background_id == "folk-hero" {
            assert_eq!(entry["catalogId"], json!(format!("srd_5_2_1:{}", tool.replace('_', "-"))), "{tool}");
        } else {
            assert!(entry.get("catalogId").is_none(), "{tool}");
        }
        let languages = if background_id == "guild-artisan" || background_id == "noble" || background_id == "outlander" { json!(["giant"]) } else { json!([]) };
        let choices = json!({ "tools": [tool], "languages": languages });
        let benefits = m::background_benefits(background_id, None, Some(&choices), "dnd_5e_2014").expect("редакция").expect("выбор принят");
        assert!(benefits["tool_proficiencies"].as_array().is_some_and(|tools| tools.contains(&json!(tool))), "{background_id}: {tool}");
    }
    // Чужой группе инструмент не принадлежит: волынка — не игровой набор.
    let refused = m::resolve_background_choices("noble", Some(&json!({ "tools": ["bagpipes"], "languages": ["giant"] })), "dnd_5e_2014").expect("редакция");
    assert_eq!(refused, json!({ "ok": false, "reason": "Предыстория не позволяет выбрать этот инструмент" }));
}
