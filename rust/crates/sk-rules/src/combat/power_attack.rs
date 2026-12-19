//! Черты PHB 2014. Для броска кинжала действуют только первые два пункта «Меткого стрелка».
use super::{turn::is_own_combat_turn, weapons::weapon_catalog_key};
use crate::pause::{rule, Halt, Step};
use serde_json::{json, Value};
use sk_core::game;

const GREAT: &str = "great-weapon-master";
const SHARP: &str = "sharpshooter";

pub(crate) fn sharpshooter(state: &Value, actor: Option<&Value>, profile: Option<&Value>) -> bool {
    profile.is_some_and(|p| p["kind"] == "ranged" && p["item"].is_object())
        && game::has_feat_2014(state, actor, SHARP)
}

pub(crate) fn cover_bonus(
    state: &Value,
    actor: Option<&Value>,
    profile: Option<&Value>,
    cover: &Value,
) -> f64 {
    let bonus = sk_core::js::number(cover.get("armorClassBonus"));
    if matches!(bonus, 2.0 | 5.0) && sharpshooter(state, actor, profile) {
        0.0
    } else {
        bonus
    }
}

fn proficient(actor: &Value, profile: &Value) -> bool {
    let key = weapon_catalog_key(profile.get("item")).replace('-', "_");
    let group = profile["weapon_group"].as_str().unwrap_or_default();
    let category = group.split('-').next().unwrap_or_default();
    let matches = |list: &Value| {
        list.as_array().is_some_and(|ids| {
            ids.iter().filter_map(Value::as_str).any(|id| {
                !id.is_empty() && (id == category || id == group || id.replace('-', "_") == key)
            })
        })
    };
    let weapons = &actor["creationBenefits"]["weapon_proficiencies"];
    if weapons.is_array() {
        return matches(weapons);
    }
    // Старые герои могут не хранить выгоды создания.
    let class = crate::tables::character_class_key(actor).map(Value::String);
    sk_ruleset::character_creation_class_options::class_option_for(class.as_ref())
        .is_some_and(|definition| matches(&definition["weapon_proficiencies"]))
}

pub(crate) fn feat(state: &Value, actor: &Value, profile: &Value) -> Option<&'static str> {
    let group = profile["weapon_group"].as_str()?;
    let feat = if profile["kind"] == "ranged" && group.ends_with("-ranged") {
        SHARP
    } else if profile["kind"] == "melee"
        && group.ends_with("-melee")
        && profile["properties"]
            .as_array()
            .is_some_and(|items| items.iter().any(|id| id == "heavy"))
    {
        GREAT
    } else {
        return None;
    };
    (game::has_feat_2014(state, Some(actor), feat) && proficient(actor, profile)).then_some(feat)
}

pub(crate) fn melee_turn(state: &Value, actor: &Value, profile: &Value) -> bool {
    profile["kind"] == "melee"
        && profile["item"].is_object()
        && game::has_feat_2014(state, Some(actor), GREAT)
        && is_own_combat_turn(state, actor.get("id"))
}

pub(crate) fn ready(state: &Value, actor: &Value, profile: &Value) -> bool {
    if !melee_turn(state, actor, profile) {
        return false;
    }
    let economy = &game::combat(state)["action_economy"][game::actor_id(actor)];
    economy["great_weapon_ready"] == true && economy["bonus_action"] != false
}

pub(crate) fn validate(
    state: &Value,
    actor: &Value,
    command: &Value,
    profile: Option<&Value>,
) -> Step {
    if command["power_attack"] != true && command["great_weapon_bonus"] != true {
        return Ok(());
    }
    let Some(profile) = profile.filter(|_| {
        game::combat_active(state)
            && game::mechanics(state)["shapes"][game::actor_id(actor)]["form"]["wild_shape"] != true
    }) else {
        return Err(rule(
            "Для черты выберите оружие в бою",
            "INVALID_WEAPON_FEAT",
        ));
    };
    if command["power_attack"] == true && feat(state, actor, profile).is_none() {
        return Err(rule("Для −5/+10 нужны черта 2014 года и владение подходящим тяжёлым рукопашным или дальнобойным оружием", "POWER_ATTACK_UNAVAILABLE"));
    }
    if command["great_weapon_bonus"] == true && !ready(state, actor, profile) {
        return Err(rule("Бонусный удар доступен в свой ход после критического попадания или снижения хитов до нуля рукопашным оружием", "GREAT_WEAPON_BONUS_UNAVAILABLE"));
    }
    Ok(())
}

pub(crate) fn apply(profile: &mut Value) -> Result<(), Halt> {
    profile["modifier"] = json!(sk_core::js::safe_int(profile.get("modifier"), 0) - 5);
    profile["damage_expression"] = Value::String(crate::core::dice_expression(
        profile.get("damage_expression"),
        Some(&json!(10)),
        8,
    )?);
    Ok(())
}
