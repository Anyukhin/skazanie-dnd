//! Защитные заклинания 2014. Для снятия эффекта выбирается конкретное
//! наложение, в том числе если маг защитил доспехами несколько союзников.
use crate::command::rules::rule_ids;
use crate::core::{ability_modifier, command_with_rules, event_from};
use crate::dice_record::RulesDice;
use crate::pause::Interrupt;
use crate::resolve::Resolve;
use serde_json::{json, Value};
use sk_core::{game, js};

pub(crate) fn armored(state: &Value, actor: &Value) -> bool {
    super::components::spell_inventory_for(state, Some(actor))
        .iter()
        .any(|item| {
            if item["equipped"] != true {
                return false;
            }
            let catalog = sk_items::item_catalog::catalog_item(&js::s(
                item.get("catalog_id").or_else(|| item.get("catalogId")),
            ));
            let profile = catalog
                .and_then(|c| c.pointer("/equip/armor"))
                .or_else(|| item.get("armor_profile"));
            profile.is_some_and(|p| {
                p["kind"] == "armor"
                    || matches!(p["category"].as_str(), Some("light" | "medium" | "heavy"))
            })
        })
}

fn effects(state: &Value) -> impl Iterator<Item = (&str, &Value)> {
    game::mechanics(state)
        .get("conditions")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .flat_map(|(id, conditions)| {
            conditions
                .as_array()
                .into_iter()
                .flatten()
                .map(move |c| (id.as_str(), c))
        })
        .filter(|(_, c)| {
            c["timing_version"] == 2
                && c["effect_id"].is_string()
                && matches!(
                    c["spell_id"].as_str(),
                    Some("mage-armor" | "mirror-image" | "fire-shield")
                )
        })
}

pub(crate) fn mage_armor_active(state: &Value) -> bool {
    game::uses_2014(state) && effects(state).any(|(_, c)| c["spell_id"] == "mage-armor")
}

fn removal(command: &Value, target: &str, c: &Value, reason: &str) -> Value {
    event_from(
        &command_with_rules(command, &[rule_ids::CONDITIONS]),
        "ConditionRemoved",
        Some(json!({
            "condition":c["id"], "spell_id":c["spell_id"],"effect_id":c["effect_id"],"trigger":reason
        })),
        Some(&json!([target])),
    )
}

pub(crate) fn end_on_armor(state: &Value, command: &Value) -> Vec<Value> {
    effects(state)
        .filter(|(id, c)| {
            c["spell_id"] == "mage-armor"
                && game::find_actor(state, id).is_some_and(|a| armored(state, a))
        })
        .map(|(id, c)| removal(command, id, c, "armor-equipped"))
        .collect()
}

pub(crate) fn recast(state: &Value, command: &Value, target: &str, spell: &str) -> Vec<Value> {
    effects(state)
        .filter(|(id, c)| *id == target && c["spell_id"] == spell)
        .map(|(id, c)| removal(command, id, c, "recast"))
        .collect()
}

pub(crate) fn cards(state: &Value, caster: Option<&Value>) -> Vec<Value> {
    let Some(caster) = caster
        .and_then(Value::as_str)
        .filter(|_| game::uses_2014(state))
    else {
        return vec![];
    };
    effects(state).filter(|(_,c)|c["source_actor"]==caster).map(|(id,c)|{
        let name=match c["spell_id"].as_str(){
            Some("mage-armor")=>{
                let name=game::find_actor(state,id).and_then(|a|a["character"].as_str().or_else(||a["name"].as_str())).unwrap_or(id);
                format!("Снять доспехи мага — {name}")
            },
            Some("mirror-image")=>"Развеять двойников".into(),
            _=>"Погасить огненный щит".into()
        };
        let action_id=format!("dismiss-defense:{}", &sk_core::hash::sha256_hex(js::s(c.get("effect_id")).as_bytes())[..24]);
        json!({
            "id":action_id,"name":name,"description":"Действием окончить заклинание.",
            "category":"class","iconId":c["spell_id"],"actionType":"action","target":"self",
            "range":0,"exploration":"allowed","mechanicsSupport":"verified",
            "effect":{"kind":"dismiss-defense","spell_id":c["spell_id"],"effect_id":c["effect_id"]}
        })
    }).collect()
}

pub(crate) fn dismiss(state: &Value, command: &Value, effect: Option<&Value>) -> Vec<Value> {
    effects(state)
        .filter(|(_, c)| c["source_actor"] == command["actor_id"] && c.get("effect_id") == effect)
        .map(|(id, c)| removal(command, id, c, "dismissed"))
        .collect()
}

pub(crate) fn ignores_illusions(
    state: &Value,
    attacker: &str,
    target: &str,
    distance: Option<f64>,
) -> bool {
    if crate::validate::spell::check_sight(state, &json!({"requiresSight":true}), attacker, target)
        .is_err()
    {
        return true;
    }
    let Some(actor) = game::find_actor(state, attacker) else {
        return false;
    };
    let senses = &actor["senses"];
    ["blindsight_ft", "truesight_ft"].iter().any(|key| {
        senses[*key]
            .as_f64()
            .is_some_and(|range| range > 0. && distance.is_some_and(|d| d <= range))
    })
}

/// Копия перехватывает и промах. Только попадание по её собственному КД
/// уменьшает число копий. Срок и источник переходят к оставшимся копиям.
pub(crate) fn intercept(
    r: &mut Resolve<'_>,
    state: &Value,
    command: &Value,
    target: &str,
    attack: &Value,
    distance: Option<f64>,
) -> Result<Option<i64>, Interrupt> {
    let Some((count, c)) = game::conditions(state, target).iter().find_map(|c| {
        let count = match c["id"].as_str()? {
            "mirror-image:3" => 3,
            "mirror-image:2" => 2,
            "mirror-image:1" => 1,
            _ => return None,
        };
        Some((count, c))
    }) else {
        return Ok(None);
    };
    let attacker = js::s(command.get("actor_id"));
    if ignores_illusions(state, &attacker, target, distance) {
        return Ok(None);
    }
    let threshold = match count {
        3 => 6,
        2 => 8,
        _ => 11,
    };
    let pick=r.dice.roll_d20(&json!({"modifier":0,"actorId":target,"visibility":command["visibility"],"purpose":"spell:mirror-image:intercept"}))?;
    r.rolls.push(pick.clone());
    let mut payload = pick.clone();
    payload["spell_id"] = json!("mirror-image");
    payload["images"] = json!(count);
    payload["threshold"] = json!(threshold);
    r.events.push(event_from(
        command,
        "DieRolled",
        Some(payload),
        Some(&json!([])),
    ));
    if js::safe_int(pick.get("kept"), 0) < threshold {
        return Ok(None);
    }
    let ac = 10
        + ability_modifier(
            game::find_actor(state, target).and_then(|actor| actor.pointer("/abilities/dex")),
        );
    let natural = js::safe_int(attack.get("kept"), 0);
    if natural == 20 || (natural != 1 && js::safe_int(attack.get("total"), 0) >= ac) {
        r.events
            .push(removal(command, target, c, "image-destroyed"));
        if count > 1 {
            let mut next = json!({"condition":format!("mirror-image:{}",count-1),"source_actor":target,"spell_id":"mirror-image"});
            for key in [
                "effect_id",
                "duration",
                "timing_version",
                "started_at_seconds",
                "expires_at_seconds",
                "expiry_policy",
            ] {
                if let Some(value) = c.get(key) {
                    next[key] = value.clone();
                }
            }
            r.events.push(event_from(
                &command_with_rules(command, &[rule_ids::CONDITIONS]),
                "ConditionAdded",
                Some(next),
                Some(&json!([target])),
            ));
        }
    }
    Ok(Some(count))
}
pub(crate) fn can_rebuke(state: &Value, defender: &str, source: &str) -> bool {
    !game::uses_2014(state)
        || (crate::targets::distance_between_actors(state, defender, source)
            .is_some_and(|d| d <= 60.)
            && crate::validate::spell::check_sight(
                state,
                &json!({"requiresSight":true}),
                defender,
                source,
            )
            .is_ok())
}

pub(crate) fn retaliate(
    r: &mut Resolve<'_>,
    state: &Value,
    command: &Value,
    target: &str,
    attacker: &str,
    distance: Option<f64>,
    melee: bool,
) -> Result<(), Interrupt> {
    for c in game::conditions(state, target) {
        let id = game::condition_id(c);
        if !melee && id != "shadow-of-moil" {
            continue;
        }
        let (amount, kind, spell) = if let Some(strength) = id.strip_prefix("armor-of-agathys:") {
            if js::safe_int(game::mechanics(state)["temporary_hp"].get(target), 0) <= 0 {
                continue;
            }
            (
                json!(strength.parse::<i64>().unwrap_or_default()),
                "cold",
                "armor-of-agathys",
            )
        } else if (matches!(id.as_str(), "fire-shield-warm" | "fire-shield-chill")
            && distance.is_some_and(|d| d <= 5.))
            || (id == "shadow-of-moil" && distance.is_some_and(|d| d <= 10.))
        {
            let roll = r.roll_dice(
                json!("2d8"),
                &format!("condition_retaliation:{id}"),
                json!(target),
                r.visibility(),
            )?;
            r.rolls.push(roll.clone());
            r.events.push(event_from(
                command,
                "DieRolled",
                Some(roll.clone()),
                Some(&json!([])),
            ));
            (
                roll["total"].clone(),
                match id.as_str() {
                    "shadow-of-moil" => "necrotic",
                    "fire-shield-warm" => "fire",
                    _ => "cold",
                },
                if id == "shadow-of-moil" { "shadow-of-moil" } else { "fire-shield" },
            )
        } else {
            continue;
        };
        let before = r.project_events()?;
        let source = command_with_rules(
            &crate::core::command_with(command, "actor_id", json!(target)),
            &[rule_ids::DAMAGE],
        );
        let mut payload =
            r.resolve_damage_payload(&before, attacker, amount, &json!(kind), None, None)?;
        payload["spell_id"] = json!(spell);
        payload["retaliation"] = json!(true);
        r.events.push(event_from(
            &source,
            "DamageApplied",
            Some(payload.clone()),
            Some(&json!([attacker])),
        ));
        r.events
            .extend(crate::death::zero_hit_point_damage_consequences(
                &before, &source, attacker, &payload, false,
            ));
    }
    Ok(())
}

/// «Щит» можно наложить даже против критического попадания. КД пересчитывается
/// с теми же порогами, что при обычной атаке, в том числе с «Дубовой корой».
pub(crate) fn hit_through_shield(
    state: &Value,
    target: &str,
    total: f64,
    ac: f64,
    automatic: bool,
) -> Result<bool, Interrupt> {
    if !game::uses_2014(state) {
        return Ok(false);
    }
    if automatic || game::has_condition(state, target, "shielded") {
        return Ok(true);
    }
    if !game::has_condition(state, target, "barkskin") {
        return Ok(total >= ac + 5.);
    }
    let mut protected = state.clone();
    game::conditions_mut(&mut protected, target).push(json!({"id":"shielded"}));
    let actor = game::find_actor(state, target);
    let delta = crate::damage::effective_armor_class(&protected, actor, target)?
        - crate::damage::effective_armor_class(state, actor, target)?;
    Ok(total >= ac + delta)
}
