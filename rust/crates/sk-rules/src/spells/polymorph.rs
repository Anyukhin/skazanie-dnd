//! Превращение PHB 2014. В событие попадает форма из бестиария, а не поля клиента.
use crate::pause::{rule, Step};
use serde_json::{json, Value};
use sk_core::{game, js};

pub(crate) const SPELL: &str = "polymorph";

pub(crate) fn active(state: &Value, id: &str) -> bool {
    game::mechanics(state)["shapes"][id]["form"]["polymorph_version"] == 1
}

fn challenge(actor: &Value) -> Option<f64> {
    let raw = actor
        .get("challenge_rating")
        .or_else(|| actor.get("cr"))
        .filter(|v| !v.is_null())
        .or_else(|| actor.get("level"))?;
    let text = js::s(Some(raw));
    let (a, b) = text.split_once('/').unwrap_or((&text, "1"));
    let value = a.trim().parse::<f64>().ok()? / b.trim().parse::<f64>().ok()?;
    value.is_finite().then_some(value)
}

pub(crate) fn shapechanger(actor: &Value) -> bool {
    actor["shapechanger"] == true || actor["is_shapechanger"] == true
        || ["creature_type", "subtypes", "traits"].iter().any(|key| {
            let text = actor[*key].to_string().to_lowercase();
            text.contains("shapechanger") || text.contains("перевёртыш") || text.contains("перевертыш")
        })
}

pub(crate) fn check(state: &Value, actor: &Value, command: &Value) -> Step {
    let id = game::actor_id(actor);
    if !game::is_living_actor(actor)
        || !game::mechanics(state)["shapes"][&id].is_null()
        || shapechanger(actor) || game::has_condition(state,&id,"moonbeam-lock")
        || game::is_enemy_actor(state, &id) && !super::dominate::visible_enemy(state, &id)
    {
        return Err(rule(
            "Нужна живая цель без другого облика. Перевёртыши невосприимчивы.",
            "INVALID_SPELL_TARGET",
        ));
    }
    let Some(form) = sk_combat_content::wild_shape::WILD_SHAPE_FORMS
        .iter()
        .find(|f| command["spell_option"] == f.id)
    else {
        return Err(rule(
            "Выберите зверя из списка превращения",
            "INVALID_SPELL_OPTION",
        ));
    };
    if !challenge(actor).is_some_and(|limit| form.challenge_rating <= limit) {
        return Err(rule("Опасность зверя не должна превышать опасность или уровень цели. Для этой цели значение недостаточно или неизвестно.", "POLYMORPH_CHALLENGE"));
    }
    Ok(())
}

pub(crate) fn check_command(state: &Value, command: &Value) -> Step {
    let Some(id) = command["actor_id"].as_str().filter(|id| active(state, id)) else {
        return Ok(());
    };
    let blocked = match command["command_type"].as_str() {
        Some(
            "CastSpell"
            | "UseItem"
            | "EquipItem"
            | "UnequipItem"
            | "ChangeWeapon"
            | "UseMonsterAction"
            | "MakeAreaAttack"
            | "ReadCarriedThing"
            | "IdentifyItem"
            | "BuyItem"
            | "SellItem"
            | "TransferItem"
            | "ActivateItem"
            | "AttuneItem"
            | "BarterItems"
            | "PurchaseMerchantService"
            | "OperateSceneObject",
        ) => true,
        Some("UseCombatAction") => !matches!(
            command["action_id"].as_str(),
            Some("dodge" | "disengage" | "dash" | "hide" | "help" | "search" | "stand-up")
        ),
        Some("MakeAttack") => {
            js::truthy(command.get("item_id"))
                || js::truthy(command.get("sneak_attack"))
                || js::truthy(command.get("action_id"))
                    && command["action_id"]
                        != game::mechanics(state)["shapes"][id]["form"]["attack_profile"]["id"]
        }
        _ => false,
    };
    if blocked {
        return Err(rule(
            "В облике зверя нельзя колдовать, пользоваться снаряжением или умениями прежнего тела.",
            "POLYMORPH_RESTRICTED",
        ));
    }
    Ok(())
}

// Снимок хранит только заменяемые поля. Расходы, положение и полученные
// состояния за время превращения остаются в текущей партии.
const STATS: &[&str] = &[
    "abilities",
    "proficiency",
    "size",
    "creature_type",
    "subtypes",
    "saving_throws",
    "skills",
    "languages",
    "senses",
    "speed_ft",
    "movement_mode",
    "damage_resistances",
    "damage_immunities",
    "damage_vulnerabilities",
    "condition_immunities",
    "traits",
    "attack_modes",
    "action_profiles",
    "special_actions",
    "spellcasting",
    "challenge_rating",
    "attackBonus",
    "attackRange",
    "damageDice",
    "damageBonus",
    "damageType",
    "stat_block_id",
];

pub(crate) fn form(id: &str) -> Option<Value> {
    let mut form = sk_combat_content::wild_shape::WILD_SHAPE_FORMS
        .iter()
        .find(|f| f.id == id)?
        .to_value();
    let beast = sk_combat_content::wild_shape::beast_for_polymorph(id)?;
    form["polymorph_version"] = json!(1);
    form["footprint"] = beast["footprint"].clone();
    form["stats"] = snapshot(&beast);
    form["stats"]["action_profiles"] = json!([form["attack_profile"]]);
    form["stats"]["special_actions"] = json!([]);
    form["stats"]["traits"] = json!([]);
    Some(form)
}

pub(crate) fn snapshot(actor: &Value) -> Value {
    Value::Object(
        STATS
            .iter()
            .filter_map(|&key| actor.get(key).map(|v| (key.to_owned(), v.clone())))
            .collect(),
    )
}

pub(crate) fn replace(current: &mut Value, stats: &Value) {
    if let (Some(map), Some(values)) = (current.as_object_mut(), stats.as_object()) {
        for &key in STATS {
            if let Some(value) = values.get(key) {
                map.insert(key.to_owned(), value.clone());
            } else {
                map.shift_remove(key);
            }
        }
    }
}
