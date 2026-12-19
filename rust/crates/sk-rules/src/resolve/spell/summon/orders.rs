//! Ход фишки оружия непосредственно после хозяина продолжает его бонусное действие.
use super::{rule_ids, Resolve};
use crate::core::{command_with, command_with_rules, event_from, incapacitating_condition_for};
use crate::pause::{rule, Step};
use serde_json::{json, Value};
use sk_core::game::{combat, find_actor, is_living_actor, is_party_summon, uses_2014};

fn weapon_owner<'a>(state: &'a Value, id: &str) -> Option<&'a str> {
    let actor = find_actor(state, id)?;
    if !is_party_summon(actor) || actor["sourceSpellId"] != "spiritual-weapon" {
        return None;
    }
    actor["ownerId"].as_str()
}

pub(crate) fn slaad_regeneration(state: &Value, command: &Value, id: &str) -> Option<Value> {
    let actor = find_actor(state, id)?;
    if actor["spirit_form"] != "slaad"
        || actor["sourceSpellId"] != "summon-aberration"
        || !is_party_summon(actor)
        || !is_living_actor(actor)
        || sk_core::game::has_condition(state, id, "healing-blocked")
    {
        return None;
    }
    let hp = actor["hp"].as_i64()?;
    let healed = (crate::core::actor_max_hp(Some(actor)) - hp).min(5);
    if hp <= 0 || healed <= 0 {
        return None;
    }
    let source = command_with(command, "actor_id", json!(id));
    let payload = json!({"spell_id":"summon-aberration","requested_amount":5,"applied_amount":healed,
        "hp_before":hp,"hp_after":hp+healed,"trigger":"turn-start"});
    Some(event_from(
        &command_with_rules(&source, &[rule_ids::HEALING]),
        "HealingApplied",
        Some(payload),
        Some(&json!([id])),
    ))
}

pub(crate) fn check_order(state: &Value, id: &str, action: &str) -> Step {
    if action == "EndTurn" {
        return Ok(());
    }
    let Some(actor) = find_actor(state, id).filter(|a| is_party_summon(a)) else {
        return Ok(());
    };
    let Some(owner) = actor["ownerId"].as_str() else {
        return Ok(());
    };
    if actor["spirit_form"].is_string()
        || matches!(
            actor["sourceSpellId"].as_str(),
            Some("conjure-animals" | "conjure-woodland-beings")
        )
    {
        let silent = ["silenced", "gagged", "unconscious"]
            .iter()
            .any(|c| sk_core::game::has_condition(state, owner, c));
        if silent
            || sk_core::game::has_condition(state, id, "deafened")
            || crate::spells::senses::wholly_in_silence(state, owner)
            || crate::spells::senses::wholly_in_silence(state, id)
        {
            return Err(rule(
                "Призванное существо не слышит приказ заклинателя",
                "SUMMON_ORDER_INAUDIBLE",
            ));
        }
    }
    if actor["sourceSpellId"] != "spiritual-weapon" {
        return Ok(());
    }
    if !matches!(action, "MoveActor" | "MakeAttack") {
        return Err(rule(
            "Оружию доступны только перемещение и удар",
            "WEAPON_ACTION_FORBIDDEN",
        ));
    }
    let economy = &combat(state)["action_economy"][owner];
    if economy["spiritual_weapon"] == id {
        if action == "MoveActor" && economy["spiritual_weapon_created"] == true {
            return Err(rule(
                "При создании оружие может только ударить",
                "WEAPON_CREATION_MOVE",
            ));
        }
        if action == "MoveActor" && combat(state)["action_economy"][id]["action"] == false {
            return Err(rule(
                "После удара движение оружия завершено",
                "WEAPON_ATTACK_FINISHED",
            ));
        }
    } else if economy["bonus_action"] == false
        || (economy["action"] == false && sk_core::game::has_condition(state, owner, "slowed"))
    {
        return Err(rule(
            "Бонусное действие заклинателя уже использовано",
            "BONUS_ACTION_SPENT",
        ));
    }
    if !find_actor(state, owner).is_some_and(is_living_actor)
        || incapacitating_condition_for(state, owner).is_some()
    {
        return Err(rule(
            "Заклинатель не может управлять оружием",
            "WEAPON_OWNER_INCAPACITATED",
        ));
    }
    Ok(())
}

pub(super) fn record_weapon(r: &mut Resolve<'_>, owner: &str, id: &str, created: bool) {
    let source = command_with(&r.command, "actor_id", json!(owner));
    let payload = json!({
        "action_id":"spiritual-weapon","name":"Божественное оружие",
        "action_type":if created {"free"} else {"bonus_action"},
        "weapon_activation_version":1,"weapon_id":id,"created":created
    });
    r.events.push(event_from(
        &command_with_rules(&source, &[rule_ids::TURNS]),
        "CombatActionUsed",
        Some(payload),
        Some(&json!([id])),
    ));
}

pub(crate) fn activate_weapon(r: &mut Resolve<'_>) {
    if !matches!(
        r.command["command_type"].as_str(),
        Some("MakeAttack" | "MoveActor")
    ) || combat(&r.state)["active"] != true
        || !uses_2014(&r.state)
    {
        return;
    }
    let id = sk_core::js::s(r.command.get("actor_id"));
    if let Some(owner) = weapon_owner(&r.state, &id) {
        if combat(&r.state)["action_economy"][owner]["spiritual_weapon"] != id {
            record_weapon(r, &owner.to_owned(), &id, false);
        }
    }
}

pub(crate) fn idle_spirit_dodge(r: &mut Resolve<'_>, id: &str) {
    let Some(actor) = find_actor(&r.state, id) else {
        return;
    };
    if !is_party_summon(actor)
        || !actor["spirit_form"].is_string()
        || !uses_2014(&r.state)
        || !is_living_actor(actor)
        || incapacitating_condition_for(&r.state, id).is_some()
    {
        return;
    }
    let economy = &combat(&r.state)["action_economy"][id];
    if economy["action"] == false || economy["attacks_used"].as_i64().unwrap_or(0) > 0 {
        return;
    }
    r.push_ruled(
        &[rule_ids::CONDITIONS],
        "ConditionAdded",
        json!({"condition":"dodging","duration":"until-next-turn"}),
        json!([id]),
    );
    r.push_ruled(
        &[rule_ids::TURNS],
        "CombatActionUsed",
        json!({"action_id":"dodge","name":"Уклонение","action_type":"action"}),
        json!([id]),
    );
}
