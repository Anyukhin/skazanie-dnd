//! «Сотворение пламени» не требует концентрации. Храним у носителя
//! параметры исходного колдовства, чтобы бросок не требовал новых компонентов.
use super::{Cast, Resolve};
use crate::command::rules::rule_ids;
use serde_json::{json, Value};
use sk_core::{game, js};

pub(crate) const SPELL: &str = "produce-flame";
pub(crate) const THROW: &str = "hurl-produced-flame";
pub(crate) const DISMISS: &str = "dismiss-produced-flame";

pub(crate) fn held<'a>(state: &'a Value, owner: &str) -> Option<&'a Value> {
    if !game::uses_2014(state) {
        return None;
    }
    game::conditions(state, owner).iter().find(|condition| {
        condition["id"] == SPELL
            && condition["source_actor"] == owner
            && condition["continuation_version"] == 2
            && js::number(condition.get("expires_at_seconds"))
                > crate::world_clock::world_time_seconds(state)
    })
}

pub(crate) fn cards(state: &Value, owner: Option<&Value>) -> Vec<Value> {
    let Some(source) = owner.and_then(Value::as_str).and_then(|id| held(state, id)) else {
        return vec![];
    };
    let support = sk_combat_content::combat_spells::canonical_combat_spell_for(
        source.get("spell_id"),
        Some(&json!("dnd_5e_2014")),
    )
    .and_then(|card| sk_core::MechanicsSupport::of(card.get("mechanicsSupport")))
    .unwrap_or(sk_core::MechanicsSupport::Partial);
    [THROW, DISMISS].into_iter().map(|id| {
        let throw=id==THROW;
        json!({
            "id":id,"name":if throw {"Метнуть пламя"} else {"Погасить пламя"},
            "description":if throw {"Дальнобойная атака по существу в 30 футах. Пламя угаснет даже при промахе."} else {"Действием погасите пламя в ладони."},
            "target":if throw {"creature"} else {"self"},"range":if throw {30}else{0},
            "category":"class","iconId":SPELL,"actionType":"action",
            "exploration":if throw {"opens-combat"} else {"allowed"},
            "mechanicsSupport":support.as_str(),"effect":{"kind":"spell-continuation","spell_id":SPELL,"effect_id":source["effect_id"]}
        })
    }).collect()
}

pub(super) fn remove(r: &mut Resolve<'_>, owner: &str, effect: &Value, reason: &str) {
    r.push_ruled(
        &[rule_ids::CONDITIONS],
        "ConditionRemoved",
        json!({"condition":SPELL,"effect_id":effect,"reason":reason}),
        json!([owner]),
    );
}

pub(super) fn begin(r: &mut Resolve<'_>, cast: &Cast) -> bool {
    if let Some(old) = held(&r.state, &cast.actor_id).cloned() {
        remove(r, &cast.actor_id, &old["effect_id"], "recast");
    }
    if cast.command["spell_option"] != "flame-hold" {
        return false;
    }
    let timing = crate::conditions::spell_timed_condition_payload(
        &r.state,
        &cast.command,
        &cast.spell,
        cast.metamagic.contains("metamagic-extended"),
    );
    let payload = js::spread(
        &Value::Object(timing),
        json!({
            "condition":SPELL,"source_actor":cast.actor_id,"spell_id":SPELL,"effect_id":cast.effect_id,
            "continuation_version":2,"continuation_damage":cast.damage_expression,"continuation_damage_type":cast.damage_type,
            "spellcasting_ability":cast.spell_ability
        }),
    );
    r.push_ruled(
        &[rule_ids::CONDITIONS],
        "ConditionAdded",
        payload,
        json!([cast.actor_id]),
    );
    true
}
