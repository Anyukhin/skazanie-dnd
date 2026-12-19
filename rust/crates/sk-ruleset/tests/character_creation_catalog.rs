//! Сверка `character_creation_catalog` с эталоном JS.

mod common;

use common::{check, ok, Outcome};
use serde_json::{json, Value};
use sk_ruleset::character_creation_catalog as m;
use sk_ruleset::ruleset_config::RulesetSelectionError;

fn selection(error: RulesetSelectionError) -> common::JsError {
    common::error("RulesetSelectionError", Some(&error.code), &error.message)
}

fn nullable(result: Result<Option<Value>, RulesetSelectionError>) -> Outcome {
    result.map(|value| Some(value.unwrap_or(Value::Null))).map_err(selection)
}

#[test]
fn catalog_matches_js() {
    let count = check(include_str!("../fixtures/character-creation-catalog.json"), |name, args| -> Outcome {
        match name {
            "characterCreationOriginCatalogInfo" => ok(m::character_creation_origin_catalog_info()),
            "characterCreationPolicyFor" => m::character_creation_policy_for(&args.s(0)).map(Some).map_err(selection),
            "speciesOptionFor" => nullable(m::species_option_for(&args.s(0), &args.s(1))),
            "defaultSpeciesChoices" => nullable(m::default_species_choices(&args.s(0), &args.s(1))),
            "speciesBenefitsFor" => nullable(m::species_benefits_for(&args.s(0), &args.s(1), args.get(2))),
            "originBonusProfileFor" => nullable(m::origin_bonus_profile_for(&args.s(0), &args.s(1))),
            "resolveSpeciesChoices" => m::resolve_species_choices(&args.s(0), args.get(1), &args.s(2)).map(Some).map_err(selection),
            "validateSpeciesOriginBonuses" => {
                m::validate_species_origin_bonuses(&args.s(0), args.get(1), args.get(2), &args.s(3)).map(Some).map_err(selection)
            }
            other => panic!("нет сверки для {other}"),
        }
    });
    assert!(count > 3000);
}

#[test]
fn each_official_species_resolves_its_own_choices_and_bonuses() {
    for edition in ["dnd_5e_2014", "srd_5_2_1"] {
        let policy = m::character_creation_policy_for(edition).unwrap();
        for option in policy["species_options"].as_array().unwrap().iter().filter(|row| row.get("source_book").is_some()) {
            let id = option["id"].as_str().unwrap();
            let choices = m::default_species_choices(id, edition).unwrap().unwrap();
            let benefits = m::species_benefits_for(id, edition, Some(&choices)).unwrap().unwrap();
            assert_eq!(benefits["source_book"], option["source_book"], "{edition}/{id}");
            assert_eq!(benefits["base_speed"], option["base_speed"]);
            assert_eq!(benefits["traits_supported"], false);
            assert!(matches!(benefits["traits_mechanics_status"].as_str(), Some("partial" | "ruling-only")));
            assert!(m::species_benefits_for(id, edition, Some(&json!({"intruder": ["dex"]}))).unwrap().is_none());
            if edition == "srd_5_2_1" {
                assert!(option.get("bonus_profile_id").is_none());
                continue;
            }
            let profile_id = option["bonus_profile_id"].as_str().unwrap();
            let profile = m::origin_bonus_profile_for(profile_id, edition).unwrap().unwrap();
            let mut bonuses = profile["fixed_bonuses"].clone();
            if profile_id == "flexible" {
                bonuses = json!({"str": 2, "cha": 1});
            } else if profile["choice_count"] == 1 {
                bonuses["dex"] = json!(1);
            }
            assert_eq!(m::validate_species_origin_bonuses(id, Some(&profile["id"]), Some(&bonuses), edition).unwrap()["ok"], true, "{id}");
        }
    }
}

#[test]
fn flexible_choices_do_not_change_fixed_species_or_grant_legacy_dragon_breath() {
    let edition = "dnd_5e_2014";
    let check = |id, profile: &str, bonuses: Value| {
        m::validate_species_origin_bonuses(id, Some(&json!(profile)), Some(&bonuses), edition).unwrap()["ok"] == true
    };
    assert!(check("goblin", "flexible", json!({"str": 1, "dex": 1, "wis": 1})));
    assert!(!check("goblin", "flexible", json!({"str": 3})));
    assert!(!check("goblin-volo", "flexible", json!({"str": 2, "cha": 1})));
    assert!(!check("goblin-volo", "goblin-volo", json!({"str": 2, "cha": 1})));
    assert!(check("goblin-volo", "goblin-volo", json!({"dex": 2, "con": 1})));
    let choices = json!({"size":["small"], "resistance":["chthonic"]});
    let tiefling = m::species_benefits_for("tiefling-2024", "srd_5_2_1", Some(&choices)).unwrap().unwrap();
    assert_eq!(tiefling["size"], "small");
    assert_eq!(tiefling["mechanics"]["damage_resistances"], json!(["necrotic"]));
    let dragon = m::species_benefits_for("dragonborn-2024", "srd_5_2_1", Some(&json!({"resistance":["green"]}))).unwrap().unwrap();
    assert_eq!(dragon["mechanics"]["damage_resistances"], json!(["poison"]));
    assert!(dragon["mechanics"].get("breath_weapon").is_none());
}

#[test]
fn official_tool_and_kobold_legacy_choices() {
    let rules = "dnd_5e_2014";
    for (id, count) in [("satyr", 1), ("warforged", 1), ("autognome", 2)] {
        let mut choices = m::default_species_choices(id, rules).unwrap().unwrap();
        let benefits = m::species_benefits_for(id, rules, Some(&choices)).unwrap().unwrap();
        assert_eq!(benefits["tool_proficiencies"].as_array().unwrap().len(), count);
        choices[if id == "satyr" { "instrument" } else { "tools" }] = json!(["arcana"]);
        assert!(m::species_benefits_for(id, rules, Some(&choices)).unwrap().is_none());
    }
    let kobold = |id: &str| {
        let choices = json!({ "language": ["orc"], "kobold-legacy": [id] });
        m::species_benefits_for("kobold", rules, Some(&choices)).unwrap()
    };
    assert_eq!(kobold("defiance").unwrap()["mechanics"]["save_advantage_conditions"], json!(["frightened"]));
    assert_eq!(kobold("medicine").unwrap()["skill_proficiencies"], json!(["medicine"]));
    for ability in ["int", "wis", "cha"] {
        let benefits = kobold(&format!("fire-bolt-{ability}")).unwrap();
        assert_eq!(benefits["innate_spells"][0]["id"], "fire-bolt");
        assert_eq!(benefits["innate_spells"][0]["ability"], ability);
    }
    assert!(kobold("fire-bolt-str").is_none());
    assert!(kobold("athletics").is_none());
}

#[test]
fn old_events_keep_only_their_recorded_species_choices() {
    let rules = "dnd_5e_2014";
    for id in ["autognome", "warforged", "satyr", "kobold"] {
        let old = m::default_species_choices_import(id, rules, true).unwrap().unwrap();
        assert!(m::species_benefits_for(id, rules, Some(&old)).unwrap().is_none());
        let replay = m::species_benefits_for_import(id, rules, Some(&old), true).unwrap().unwrap();
        assert_eq!(replay["choices"], old);
        assert_eq!(replay["tool_proficiencies"], json!([]));
        assert_eq!(replay["innate_spells"], json!([]));
        let current = m::default_species_choices(id, rules).unwrap().unwrap();
        assert_eq!(m::species_benefits_for_import(id, rules, Some(&current), true).unwrap(), m::species_benefits_for(id, rules, Some(&current)).unwrap());
    }
}
