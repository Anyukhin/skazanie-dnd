//! Временные изменения максимума хитов по PHB 2014. Для каждой группы
//! действует самый сильный источник. Перекрытые эффекты сохраняют свои сроки.
use serde_json::{json, Value};
use sk_core::{game, js};

use crate::command::rules::rule_ids;
use crate::core::{command_with_rules, event_from};

pub(crate) fn amount(condition: &Value, spell: &str) -> i64 {
    if condition["maximum_version"] == 1 && condition["spell_id"] == spell {
        js::safe_int(condition.get("maximum_amount"), 0).max(0)
    } else {
        0
    }
}

pub(crate) fn strongest(state: &Value, id: &str, spell: &str) -> i64 {
    game::conditions(state, id)
        .iter()
        .map(|c| amount(c, spell))
        .max()
        .unwrap_or(0)
}

/// Снятие состояния или ход мировых часов. Старая запись без версии
/// не меняет хиты. Возвращение максимума после болезни не лечит цель.
pub(crate) fn ended(state: &mut Value, target: &str, removed: &[Value]) {
    let lost = |spell| {
        let prior = removed.iter().map(|c| amount(c, spell)).max().unwrap_or(0);
        (prior - strongest(state, target, spell)).max(0)
    };
    let aid = lost("aid");
    let harm = lost("harm");
    if aid == 0 && harm == 0 {
        return;
    }
    let Some(actor) = game::find_actor(state, target) else {
        return;
    };
    let max = (game::actor_max_hp(actor) + harm - aid).max(1);
    let hp = (game::actor_hp(actor) - aid).clamp(0, max);
    let enemy = game::is_enemy_actor(state, target);
    let fell = hp == 0 && game::actor_hp(actor) > 0;
    game::replace_actor(state, target, |actor| {
        actor["maxHp"] = json!(max);
        if actor.get("max_hp").is_some() {
            actor["max_hp"] = json!(max);
        }
        actor["hp"] = json!(hp);
        if enemy && fell {
            actor["alive"] = json!(false);
        }
    });
    crate::combat::monsters::sync_authored_npc_vital(
        state,
        target,
        Some(&json!(hp)),
        Some(&json!(max)),
    );
    if fell && !game::has_condition(state, target, "unconscious") {
        game::conditions_mut(state, target).push(json!({"id":"unconscious","duration":null}));
    }
}

pub(crate) fn harm(
    state: &Value,
    command: &Value,
    target: &str,
    effect: &str,
    damage: &Value,
) -> Vec<Value> {
    let Some(actor) = game::find_actor(state, target) else {
        return vec![];
    };
    let before = game::actor_max_hp(actor);
    let hp = js::safe_int(damage.get("hp_after"), 0);
    let taken = js::safe_int(damage.get("applied_amount"), 0)
        + js::safe_int(damage.get("temporary_hp_absorbed"), 0);
    if taken <= 0
        || hp <= 0
        || crate::checks::saves::within_aura_of_purity(state, target)
        || crate::damage::stat_block_condition_immunities(state, target).contains("diseased")
    {
        return vec![];
    }
    let targets = json!([target]);
    if let Some(aura) = crate::checks::saves::active_aura_of_life_source(state, target) {
        return vec![event_from(
            &command_with_rules(command, &[rule_ids::CONDITIONS]),
            "HitPointMaximumReductionPrevented",
            Some(json!({
                "attempted_amount":taken,"maximum_hp_before":before,"maximum_hp_after":before,"aura_of_life_source":aura.source_id
            })),
            Some(&targets),
        )];
    }
    let existing = strongest(state, target, "harm");
    let amount = taken.min(before + existing - 1);
    if amount <= 0 {
        return vec![];
    }
    let change = (amount - existing).max(0);
    let mut events = vec![];
    if change > 0 {
        events.push(event_from(&command_with_rules(command,&[rule_ids::DAMAGE]),"HitPointMaximumReduced",Some(json!({
            "spell_id":"harm","requested_amount":taken,"applied_amount":change,
            "maximum_hp_before":before,"maximum_hp_after":before-change,"hp_before":hp,"hp_after":hp.min(before-change)
        })),Some(&targets)));
    }
    let now = crate::world_clock::world_time_seconds(state);
    events.push(event_from(&command_with_rules(command,&[rule_ids::CONDITIONS]),"ConditionAdded",Some(json!({
        "condition":"diseased","spell_id":"harm","duration":"seconds:3600","effect_id":effect,
        "maximum_version":1,"maximum_amount":amount,"timing_version":2,"started_at_seconds":now,"expires_at_seconds":now+3600.0
    })),Some(&targets)));
    events
}
