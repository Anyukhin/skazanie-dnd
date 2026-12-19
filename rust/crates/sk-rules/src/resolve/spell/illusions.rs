//! Наложение и взаимодействия с образами PHB 2014.
use super::common::Cast;
use crate::{
    checks::{
        saves::{roll_ability_check_with_conditions, D20Method},
        skills::skill_proficiency_bonus,
    },
    command::rules::rule_ids,
    core::{ability_modifier, command_with_rules, event_from},
    pause::{rule, Flow},
    resolve::Resolve,
    spells::illusions::{self, MINOR},
    world_clock::world_time_seconds,
};
use serde_json::{json, Value};
use sk_core::{game, js};

fn record(r: &mut Resolve<'_>, event: &str, mut payload: Value) {
    payload["version"] = json!(1);
    let mut source = command_with_rules(
        &r.command,
        &[if event == illusions::EXAMINED {
            rule_ids::ABILITY_CHECK
        } else {
            rule_ids::ACTIONS
        }],
    );
    source["visibility"] = json!("gm_only");
    r.events
        .push(event_from(&source, event, Some(payload), Some(&json!([]))));
}

pub(super) fn cast(r: &mut Resolve<'_>, cast: &Cast) -> Flow {
    let spell = cast.spell_id();
    let started = world_time_seconds(&r.state);
    let duration = if spell == MINOR { 60. } else { 600. };
    let expires = started
        + duration
            * if cast.metamagic.contains("metamagic-extended") {
                2.
            } else {
                1.
            };
    if spell != MINOR {
        // Штатный таймер завершает концентрацию при истечении времени.
        r.push_ruled(&[rule_ids::CONCENTRATION],"ConditionAdded",json!({
            "condition":"spell-effect:scene-image","source_actor":cast.actor_id,
            "effect_id":cast.effect_id,"spell_id":spell,"duration":"concentration",
            "timing_version":2,"started_at_seconds":js::num(started),"expires_at_seconds":js::num(expires),
            "expiry_policy":sk_combat_content::combat_spells::DND_2014_TIMED_BUFF_EXPIRY_POLICY
        }),json!([cast.actor_id]));
    }
    let id = format!(
        "{}-{}",
        js::safe_int(r.state.get("state_version"), 0),
        (r.uuid)()
    );
    let payload = json!({"id":id,"spell_id":spell,"effect_id":cast.effect_id,
        "location":illusions::location(&r.state),"form":cast.command["spell_option"],"to":cast.command["to"],
        "combat_point":cast.command["combat_point"],"range":cast.effective_range,
        "dc":cast.spell_save_dc,"expires":js::num(expires)});
    record(r, illusions::CREATED, payload);
    Ok(())
}

pub(crate) fn interact(r: &mut Resolve<'_>) -> Flow {
    let actor = js::s(r.command.get("actor_id"));
    let action = js::s(r.command.get("action_id"));
    let Some(entry) = illusions::observed(&r.state, &actor)
        .into_iter()
        .find(|entry| {
            illusions::actions(&r.state, &actor, entry)
                .iter()
                .any(|a| a["id"] == action)
        })
    else {
        return Err(rule(
            "Эта цель больше недоступна",
            "COMBAT_ACTION_NOT_AVAILABLE",
        ));
    };
    let mut data = json!({"id":entry["id"]});
    let event = if action.starts_with("observe-move-") {
        data["to"] = r.command["to"].clone();
        data["combat_point"] = r.command["combat_point"].clone();
        illusions::CHANGED
    } else if action.starts_with("observe-dismiss-") {
        data["dismiss"] = json!(true);
        illusions::CHANGED
    } else {
        if action.starts_with("observe-study-") {
            let hero = game::find_actor(&r.state, &actor);
            let modifier = ability_modifier(hero.and_then(|h| h["abilities"].get("int")))
                + skill_proficiency_bonus(hero, "investigation", Some(&r.state));
            let options = json!({"modifier":modifier,"difficulty":entry["dc"],"actorId":actor,
                "purpose":"ability_check:investigation","visibility":"gm_only"});
            let check = roll_ability_check_with_conditions(
                &r.state,
                &mut r.dice,
                &actor,
                Some(&json!("int")),
                &options,
                D20Method::RollCheck,
            )?;
            data["result"] = json!({"success":js::number(check.get("total"))>=js::number(entry.get("dc")),"total":check["total"]});
            data["roll"] = check.clone();
            r.rolls.push(check);
        } else {
            data["result"] = json!({"success":true,"contact":true});
        }
        illusions::EXAMINED
    };
    record(r, event, data);
    if !game::combat_active(&r.state) {
        r.append_world_time_consequences(
            &r.command.clone(),
            Some(&json!(6)),
            Some(&json!("second")),
            Default::default(),
        )?;
    }
    Ok(())
}
