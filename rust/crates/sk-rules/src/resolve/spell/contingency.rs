//! «Предосторожность» PHB 2014. Обе ячейки оплачиваются при подготовке.
//! При наступлении условия появляется один обычный защитный эффект без нового хода.
use super::{super::Resolve, common::Cast};
use crate::command::rules::rule_ids;
use crate::core::{command_with, command_with_rules, event_from};
use crate::pause::{rule, Flow, Halt};
use crate::spells::{components, defense, slots};
use crate::world_clock::world_time_seconds;
use serde_json::{json, Value};
use sk_core::{game, js};

pub(crate) const SPELL: &str = "contingency";
use sk_items::item_catalog::PORTRAIT_STATUETTE as STATUETTE;

pub(crate) fn figurine(
    state: &Value,
    actor: Option<&Value>,
    required: Option<&str>,
) -> Option<String> {
    let id = game::actor_id(actor?);
    components::spell_inventory_for(state, actor)
        .into_iter()
        .find(|item| {
            item["catalog_id"] == STATUETTE
                && item["portrait_actor_id"] == id
                && js::safe_int(item.get("quantity"), 1) > 0
                && item["id"]
                    .as_str()
                    .is_some_and(|key| !key.is_empty() && required.is_none_or(|old| old == key))
        })
        .and_then(|item| item["id"].as_str().map(str::to_owned))
}

struct Plan<'a> {
    trigger: &'a str,
    spell: &'static str,
    level: i64,
    condition: &'static str,
    seconds: i64,
}

fn plan(option: &Value) -> Option<Plan<'_>> {
    let (trigger, choice) = option.as_str()?.split_once('-')?;
    if !matches!(trigger, "combat" | "damage" | "half") {
        return None;
    }
    let (spell, level, condition, seconds) = match choice {
        "mirror" => ("mirror-image", 2, "mirror-image:3", 60),
        "warm" => ("fire-shield", 4, "fire-shield-warm", 600),
        "cold" => ("fire-shield", 4, "fire-shield-chill", 600),
        _ => return None,
    };
    Some(Plan {
        trigger,
        spell,
        level,
        condition,
        seconds,
    })
}

pub(crate) fn check(
    state: &Value,
    command: &Value,
    context: &crate::context::Context,
) -> Result<(String, String), Halt> {
    let id = js::s(command.get("actor_id"));
    let actor = game::player_actor(state, &id);
    if actor.is_none()
        || game::combat_active(state)
        || command["target_ids"]
            .as_array()
            .is_some_and(|ids| ids.iter().any(|target| target != &id))
        || command["target_id"]
            .as_str()
            .is_some_and(|target| target != id)
    {
        return Err(rule(
            "Подготовить защиту можно только на себя вне боя",
            "INVALID_SPELL_TARGET",
        ));
    }
    let Some(choice) = plan(&command["spell_option"]) else {
        return Err(rule(
            "Выберите условие и защитное заклинание",
            "INVALID_SPELL_OPTION",
        ));
    };
    let Some(item) = figurine(state, actor, None) else {
        return Err(rule(
            "Нужна ваша личная статуэтка стоимостью от 1500 зм.",
            "SPELL_MATERIAL_COMPONENT_REQUIRED",
        ));
    };
    let options = json!({"rulesetId":state["ruleset_id"]});
    let card = sk_combat_content::combat_spells::combat_spell_for(
        actor,
        Some(&json!(choice.spell)),
        Some(&options),
    );
    let Some(card) = card.filter(|s| {
        s["target"] == "self" && s["actionType"] == "action" && s["level"] == choice.level
    }) else {
        return Err(rule(
            "Выбранное защитное заклинание должно быть подготовлено",
            "CONTINGENCY_SPELL_REQUIRED",
        ));
    };
    let card = crate::executable::Executable::admit(Some(card), "защитного заклинания")?;
    components::assert_spell_components_allowed(state, actor, Some(&card), context)?;
    let Some(slot) =
        slots::choose_spell_slot(state, &id, Some(&card), Some(&json!(choice.level)), None)?
    else {
        return Err(rule(
            "Нет ячейки для выбранной защиты",
            "INSUFFICIENT_RESOURCE",
        ));
    };
    Ok((item, slot.resource))
}

pub(super) fn prepare(r: &mut Resolve<'_>, cast: &Cast) -> Flow {
    let (item, resource) = check(&r.state, &cast.command, &r.context)?;
    let id = &cast.actor_id;
    let pool = crate::core::resource_pool(&r.state, id, &resource, 0);
    r.push_ruled(&[rule_ids::RESOURCE],"ResourceSpent",json!({"resource":resource,"amount":1,"before":pool.current,"after":pool.current-1,"max":pool.max}),json!([id]));
    let after = r.project_events()?;
    if let Some(old) = armed(&after, id) {
        r.events.push(removal(&cast.command, id, old, "recast"));
    }
    let started = world_time_seconds(&after);
    r.push_ruled(&[rule_ids::CONDITIONS],"ConditionAdded",json!({
        "condition":SPELL,"spell_id":SPELL,"source_actor":id,"effect_id":cast.effect_id,
        "duration":"seconds:864000","timing_version":2,"started_at_seconds":js::num(started),
        "expires_at_seconds":js::num(started+864000.0),"source_item_id":item,"spell_option":cast.command["spell_option"]
    }),json!([id]));
    Ok(())
}

fn armed<'a>(state: &'a Value, id: &str) -> Option<&'a Value> {
    game::conditions(state, id).iter().find(|c| {
        c["id"] == SPELL
            && c["spell_id"] == SPELL
            && c["source_actor"] == id
            && c["timing_version"] == 2
            && c["effect_id"].is_string()
            && c["source_item_id"].is_string()
    })
}

pub(crate) fn present(state: &Value) -> bool {
    game::uses_2014(state)
        && game::mechanics(state)["conditions"]
            .as_object()
            .is_some_and(|entries| entries.keys().any(|id| armed(state, id).is_some()))
}

fn removal(command: &Value, id: &str, c: &Value, reason: &str) -> Value {
    event_from(
        &command_with_rules(command, &[rule_ids::CONDITIONS]),
        "ConditionRemoved",
        Some(
            json!({"condition":SPELL,"spell_id":SPELL,"effect_id":c["effect_id"],"trigger":reason}),
        ),
        Some(&json!([id])),
    )
}

pub(crate) fn consequences(
    before: &Value,
    after: &Value,
    command: &Value,
    events: &[Value],
) -> Vec<Value> {
    let mut result = Vec::new();
    for actor in before["players"].as_array().into_iter().flatten() {
        let id = game::actor_id(actor);
        let Some(old) = armed(before, &id) else {
            continue;
        };
        let Some(c) = armed(after, &id).filter(|c| c["effect_id"] == old["effect_id"]) else {
            continue;
        };
        let source = command_with(command, "actor_id", json!(id));
        let now = world_time_seconds(after);
        if js::number(c.get("expires_at_seconds")) <= now
            || figurine(
                after,
                game::player_actor(after, &id),
                c["source_item_id"].as_str(),
            )
            .is_none()
        {
            result.push(removal(&source, &id, c, "expired-or-lost"));
            continue;
        }
        let Some(choice) = plan(&c["spell_option"]) else {
            continue;
        };
        let max = js::safe_int(actor.get("maxHp"), 1);
        let triggered = events.iter().any(|event| {
            if !event["target_ids"]
                .as_array()
                .is_some_and(|ids| ids.iter().any(|target| target == &id))
            {
                return false;
            }
            let p = &event["payload"];
            match (choice.trigger, event["event_type"].as_str()) {
                ("combat", Some("CombatStarted")) => true,
                ("damage", Some("DamageApplied")) => {
                    js::safe_int(p.get("applied_amount"), 0)
                        + js::safe_int(p.get("temporary_hp_absorbed"), 0)
                        > 0
                }
                ("half", Some("DamageApplied")) => {
                    js::safe_int(p.get("hp_before"), 0) * 2 > max
                        && js::safe_int(p.get("hp_after"), max) * 2 <= max
                }
                _ => false,
            }
        });
        if !triggered {
            continue;
        }
        result.push(removal(&source, &id, c, choice.trigger));
        result.extend(defense::recast(after, &source, &id, choice.spell));
        result.push(event_from(&command_with_rules(&source,&[rule_ids::CONDITIONS]),"ConditionAdded",Some(json!({
            "condition":choice.condition,"spell_id":choice.spell,"source_actor":id,
            "effect_id":format!("{}:{}",choice.spell,js::s(c.get("effect_id"))),
            "timing_version":2,"started_at_seconds":js::num(now),"expires_at_seconds":js::num(now+choice.seconds as f64),
            "duration":format!("seconds:{}",choice.seconds),"trigger":SPELL
        })),Some(&json!([id]))));
    }
    result
}
