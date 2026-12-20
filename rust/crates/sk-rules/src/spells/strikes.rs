//! PHB 2014. Заготовленный эффект и его продолжение используют один срок
//! и один effect_id. Перенос метки не создаёт вторую концентрацию.
use crate::command::rules::rule_ids;
use crate::core::{command_with_rules, event_from};
use crate::pause::{rule, Halt};
use serde_json::{json, Map, Value};
use sk_core::{game, js};

pub(crate) fn copy_deadline(payload: &mut Map<String, Value>, source: &Value) {
    for key in [
        "timing_version",
        "started_at_seconds",
        "expires_at_seconds",
        "expiry_policy",
    ] {
        if let Some(value) = source.get(key).filter(|v| !v.is_null()) {
            payload.insert(key.into(), value.clone());
        }
    }
}

fn concentrating(state: &Value, caster: &str, c: &Value) -> bool {
    c["timing_version"] == 2
        && c["effect_id"].is_string()
        && game::mechanics(state)["concentration"][caster]["effect_id"] == c["effect_id"]
        && js::number(c.get("expires_at_seconds")) > crate::world_clock::world_time_seconds(state)
}

fn mark_id(spell: &str, caster: &str) -> String {
    let key = if spell == "hex" {
        "hexed"
    } else {
        "hunters-mark"
    };
    format!("{key}:{caster}")
}

pub(crate) fn fallen_target(state: &Value, command: &Value, target: &str) -> Vec<Value> {
    if !game::uses_2014(state) {
        return vec![];
    }
    let mut changes = Vec::new();
    for c in game::conditions(state, target) {
        let Some(spell @ ("hunter-s-mark" | "hex")) = c["spell_id"].as_str() else {
            continue;
        };
        let Some(caster) = c["source_actor"].as_str() else {
            continue;
        };
        if c["id"] != mark_id(spell, caster)
            || !concentrating(state, caster, c)
            || game::has_condition(state, caster, "transfer-mark")
        {
            continue;
        }
        let mut payload = json!({
            "condition":"transfer-mark","mark_version":1,"spell_id":spell,"spell_option":c["spell_option"],
            "target_actor_id":target,"effect_id":c["effect_id"],"source_actor":caster,"duration":"concentration"
        });
        copy_deadline(payload.as_object_mut().unwrap(), c);
        let source = command_with_rules(command, &[rule_ids::CONDITIONS]);
        changes.push(event_from(
            &source,
            "ConditionAdded",
            Some(payload),
            Some(&json!([caster])),
        ));
    }
    changes
}

fn pending<'a>(state: &'a Value, caster: &str) -> Option<&'a Value> {
    game::conditions(state, caster).iter().find(|c| {
        c["id"] == "transfer-mark"
            && c["mark_version"] == 1
            && c["mark_ready"] == true
            && c["source_actor"] == caster
            && concentrating(state, caster, c)
    })
}

pub(crate) fn transfer_card(state: &Value, caster: Option<&Value>) -> Option<Value> {
    let c = pending(state, caster?.as_str()?)?;
    let id = c["spell_id"].as_str()?;
    Some(json!({
        "id":format!("transfer-{id}"),"iconId":id,"category":"class","target":"enemy","range":90,
        "actionType":"bonus_action","mechanicsSupport":"partial",
        "name":if id=="hex"{"Перенести сглаз"}else{"Перенести метку охотника"},
        "description":"Выберите нового видимого противника. Срок заклинания и концентрация сохраняются.",
        "effect":{"kind":"transfer-mark","spell_id":id}
    }))
}

pub(crate) fn transfer(
    state: &Value,
    command: &Value,
    caster: &str,
    target: &str,
) -> Result<Vec<Value>, Halt> {
    let Some(c) = pending(state, caster) else {
        return Err(rule(
            "Метку ещё нельзя перенести",
            "COMBAT_ACTION_NOT_AVAILABLE",
        ));
    };
    let previous = js::s(c.get("target_actor_id"));
    if previous == target {
        return Err(rule(
            "Для переноса выберите другое существо",
            "INVALID_COMBAT_ACTION_TARGET",
        ));
    }
    crate::validate::spell::check_sight(state, &json!({"requiresSight":true}), caster, target)?;
    let id = mark_id(c["spell_id"].as_str().unwrap_or_default(), caster);
    let source = command_with_rules(command, &[rule_ids::CONDITIONS]);
    let remove = |actor: &str, key: &str| {
        event_from(
            &source,
            "ConditionRemoved",
            Some(json!({
                "condition":key,"effect_id":c["effect_id"],"spell_id":c["spell_id"],"trigger":"mark-transferred"
            })),
            Some(&json!([actor])),
        )
    };
    let mut changes = vec![remove(caster, "transfer-mark")];
    if game::has_condition(state, &previous, &id) {
        changes.push(remove(&previous, &id));
    }
    let mut payload = json!({"condition":id,"duration":"concentration","spell_id":c["spell_id"],"source_actor":caster,
        "effect_id":c["effect_id"],"spell_option":c["spell_option"]});
    copy_deadline(payload.as_object_mut().unwrap(), c);
    changes.push(event_from(
        &source,
        "ConditionAdded",
        Some(payload),
        Some(&json!([target])),
    ));
    Ok(changes)
}

/// Для касания нужен один недвусмысленно выбранный экземпляр. Нельзя
/// зачаровать второй предмет через id из чужого инвентаря.
pub(crate) fn weapon(state: &Value, target: &Value, command: &Value) -> Result<String, Halt> {
    let attacks = crate::combat::weapons::equipped_weapon_attacks(state, Some(target));
    let requested = command
        .get("item_id")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty());
    let mut candidates = attacks.iter().filter(|a| {
        requested.is_none_or(|id| {
            a.item_id == id
                || crate::combat::weapons::item_instance_key(a.profile.get("item")) == id
        })
    });
    let Some(attack) = candidates.next() else {
        return Err(rule("Нужно выбрать оружие в руке цели", "WEAPON_REQUIRED"));
    };
    if candidates.next().is_some() {
        return Err(rule("Уточните, какое оружие зачаровать", "WEAPON_REQUIRED"));
    }
    if attack.profile["magical"] == true {
        return Err(rule(
            "Это оружие уже магическое",
            "SPELL_WEAPON_ALREADY_MAGICAL",
        ));
    }
    Ok(crate::combat::weapons::item_instance_key(
        attack.profile.get("item"),
    ))
}

pub(crate) fn enchantment<'a>(
    state: &'a Value,
    owner: &str,
    item: Option<&Value>,
) -> Option<&'a Value> {
    let id = crate::combat::weapons::item_instance_key(item);
    if id.is_empty() || !game::uses_2014(state) {
        return None;
    }
    game::conditions(state, owner).iter().find(|c| {
        matches!(
            c["id"].as_str(),
            Some("enchanted-weapon" | "enchanted-elemental-weapon")
        ) && c["source_item_id"] == id
            && c["source_actor"]
                .as_str()
                .is_some_and(|caster| concentrating(state, caster, c))
    })
}

pub(crate) fn enhancement(c: &Value) -> i64 {
    let slot = js::safe_int(c.get("slot_level"), 1);
    if c["id"] == "enchanted-weapon" {
        (slot / 2).clamp(1, 3)
    } else {
        if slot >= 5 {
            2
        } else {
            1
        }
    }
}

pub(crate) fn elemental_damage(profile: Option<&Value>) -> Option<(String, String)> {
    let enchantment = profile?.get("elemental_enchantment")?;
    Some((
        format!("{}d4", enchantment["dice"].as_i64()?),
        enchantment["damage_type"].as_str()?.to_owned(),
    ))
}
pub(crate) fn blade_held(state: &Value, owner: &str) -> bool {
    game::has_condition(state, owner, "spell-effect:flame-blade")
        && !game::has_condition(state, owner, "released-flame-blade")
}

pub(crate) fn extra_actions(state: &Value, owner: Option<&Value>) -> Vec<Value> {
    let Some(owner) = owner
        .and_then(Value::as_str)
        .filter(|_| game::uses_2014(state))
    else {
        return vec![];
    };
    let mut actions = vec![];
    if let Some(blade) = game::conditions(state, owner)
        .iter()
        .find(|c| c["id"] == "spell-effect:flame-blade" && concentrating(state, owner, c))
    {
        let held = blade_held(state, owner);
        actions.push(json!({
            "id":if held{"release-flame-blade"}else{"recall-flame-blade"},
            "name":if held{"Выпустить горящий клинок"}else{"Вернуть горящий клинок"},
            "iconId":"flame-blade","category":"class","range":0,"target":"self","exploration":"allowed",
            "actionType":if held{"free"}else{"bonus_action"},"mechanicsSupport":"partial",
            "description":"Концентрация и срок действия сохраняются. Чтобы вернуть клинок, нужна свободная рука.",
            "effect":{"kind":"blade-grip","spell_id":"flame-blade","effect_id":blade["effect_id"]}
        }));
    }
    if game::list_actors(state).iter().any(|target| {
        let id = game::actor_id(target);
        id != owner
            && game::has_condition(state, &id, "ensnaring-strike")
            && crate::targets::distance_between_actors(state, owner, &id).is_some_and(|d| d <= 5.)
            && crate::validate::spell::check_sight(
                state,
                &json!({"requiresSight":true}),
                owner,
                &id,
            )
            .is_ok()
            && crate::geometry::forced::has_clear_actor_trajectory(
                state,
                owner,
                &id,
                crate::tactical_geometry::actor_point(state, owner),
                crate::tactical_geometry::actor_point(state, &id),
                false,
            )
    }) {
        actions.push(json!({"id":"free-ensnared","name":"Разорвать путы","iconId":"ensnaring-strike","category":"class",
            "target":"creature","range":5,"actionType":"action","mechanicsSupport":"partial","description":"Действием освободите соседнее существо от опутывающего удара проверкой Силы.",
            "effect":{"kind":"free-ensnared","spell_id":"ensnaring-strike"}}));
    }
    actions
}

pub(crate) fn blade_grip(state: &Value, command: &Value, caster: &str) -> Result<Value, Halt> {
    let blade = game::conditions(state, caster)
        .iter()
        .find(|c| c["id"] == "spell-effect:flame-blade" && concentrating(state, caster, c))
        .ok_or_else(|| rule::<Halt>("Горящий клинок угас", "COMBAT_ACTION_NOT_AVAILABLE"))?;
    let release = blade_held(state, caster);
    if !release {
        super::components::assert_free_hand_for_blade(state, caster)?;
    }
    let mut payload = json!({"condition":"released-flame-blade","effect_id":blade["effect_id"],"source_actor":caster,
        "duration":"concentration","spell_id":"flame-blade"});
    copy_deadline(payload.as_object_mut().unwrap(), blade);
    Ok(event_from(
        &command_with_rules(command, &[rule_ids::CONDITIONS]),
        if release {
            "ConditionAdded"
        } else {
            "ConditionRemoved"
        },
        Some(payload),
        Some(&json!([caster])),
    ))
}
pub(crate) fn end_true_strike(state: &Value, command: &Value, caster: &str) -> Option<Value> {
    let c = game::conditions(state, caster).iter().find(|c| {
        c["id"] == "true-strike" && c["true_strike_version"] == 1 && c["true_strike_armed"] == true
    })?;
    if !game::uses_2014(state)
        || !c["effect_id"].is_string()
        || game::mechanics(state)["concentration"][caster]["effect_id"] != c["effect_id"]
    {
        return None;
    }
    Some(event_from(
        &command_with_rules(command, &[rule_ids::CONCENTRATION]),
        "ConcentrationEnded",
        Some(json!({"effect_id":c["effect_id"],"reason":"true-strike-ended"})),
        Some(&json!([caster])),
    ))
}
