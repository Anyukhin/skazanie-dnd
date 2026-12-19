//! Связь «Обессиливания» и «Ведьминого снаряда» — `enervationLinkFor` и
//! `enervationContinuationActionFor` (`rules-engine.mjs`, 10831–10901).
//! Задача Р0.
//!
//! Связь принадлежит паре «концентрация заклинателя — состояние цели»;
//! `effect_id` и цель никогда не берутся из команды. Причины обрыва связи,
//! закрытие после действия и после триггеров — `spells/enervation.rs` (Р5).

use serde_json::{json, Map, Value};
use sk_core::{js, MechanicsSupport};

use crate::core::{safe_integer_or, spread_value, string_of};

/// Связь с исходной целью заклинания, поддерживаемая действием.
#[derive(Debug, Clone, PartialEq)]
pub struct EnervationLink {
    pub caster_id: String,
    pub target_id: String,
    pub effect_id: String,
    /// `Math.max(spell.level, safeInteger(condition.slot_level, spell.level))`.
    pub slot_level: Value,
    pub condition: Value,
    pub spell: Value,
    /// Снимок продолжения с полями состояния цели.
    pub continuation: Value,
}

impl EnervationLink {
    pub fn spell_id(&self) -> &str {
        self.spell["id"].as_str().expect("заклинание из каталога")
    }

    /// Объект связи JS (`{ caster_id, target_id, effect_id, slot_level, condition, spell, continuation }`).
    pub fn to_value(&self) -> Value {
        json!({
            "caster_id": self.caster_id, "target_id": self.target_id, "effect_id": self.effect_id, "slot_level": self.slot_level,
            "condition": self.condition, "spell": self.spell, "continuation": self.continuation,
        })
    }
}

/// `Math.max(a, b)` над значениями JSON (`NaN`, если одно не число).
fn js_max(left: Option<&Value>, right: Option<&Value>) -> Value {
    js::num(js::max_of([js::number(left), js::number(right)]))
}

/// `enervationLinkFor(state, casterId)`.
pub fn enervation_link_for(state: &Value, caster_id: Option<&Value>) -> Option<EnervationLink> {
    let caster_id = js::s(caster_id);
    let mechanics = sk_core::game::mechanics(state);
    let concentration = mechanics.get("concentration").and_then(|all| all.get(&caster_id));
    let effect_id = js::s(concentration.and_then(|entry| entry.get("effect_id")));
    if caster_id.is_empty() || effect_id.is_empty() {
        return None;
    }
    let all_conditions = mechanics.get("conditions").and_then(Value::as_object);
    let mut candidates: Vec<(&String, &Value)> = all_conditions
        .map(|map| js::entries(map))
        .unwrap_or_default()
        .into_iter()
        .flat_map(|(target_id, conditions)| conditions.as_array().into_iter().flatten().map(move |condition| (target_id, condition)))
        .filter(|(_, condition)| {
            let field = |key: &str| condition.as_object().and_then(|map| map.get(key));
            let id = match field("id").filter(|value| !value.is_null()) {
                Some(id) => string_of(id),
                None => string_of(condition),
            };
            let linked = match id.as_str() {
                "enervated" => !js::present(field("spell_id")) || js::string(field("spell_id")) == "enervation",
                "witch-bolt-link" => sk_core::game::uses_2014(state) && js::s(field("spell_id")) == "witch-bolt",
                _ => false,
            };
            linked
                && js::s(field("source_actor")) == caster_id
                && js::s(field("effect_id")) == effect_id
                && js::safe_int(field("continuation_version"), 0) == 1
        })
        .collect();
    candidates.sort_by(|left, right| sk_core::text::locale_compare(left.0, right.0));
    let (target_id, condition) = candidates.into_iter().next()?;
    let options = match state.get("ruleset_id") {
        Some(ruleset) => json!({ "rulesetId": ruleset }),
        None => json!({}),
    };
    let spell_id = if condition["id"] == "witch-bolt-link" { "witch-bolt" } else { "enervation" };
    let spell = sk_combat_content::combat_spells::canonical_combat_spell_for(Some(&json!(spell_id)), Some(&options))?;
    let continuation = spell.get("continuation").filter(|value| js::truthy(Some(value)))?;
    if js::s(continuation.get("actionId")).is_empty() {
        return None;
    }
    let field = |key: &str| condition.get(key);
    let mut snapshot = spread_value(Some(continuation));
    if js::truthy(field("continuation_damage")) {
        snapshot.insert("damage".into(), Value::String(js::string(field("continuation_damage"))));
    }
    if js::truthy(field("continuation_damage_type")) {
        snapshot.insert("damageType".into(), Value::String(js::string(field("continuation_damage_type"))));
    }
    if js::present(field("continuation_range")) {
        snapshot.insert("range".into(), safe_integer_or(field("continuation_range"), continuation.get("range")));
    }
    if js::present(field("continuation_upcast_dice_per_level")) {
        snapshot.insert("upcastDicePerLevel".into(), Value::from(js::safe_int(field("continuation_upcast_dice_per_level"), 0)));
    }
    if js::present(field("continuation_duration_seconds")) {
        snapshot.insert("durationSeconds".into(), Value::from(js::safe_int(field("continuation_duration_seconds"), 60)));
    }
    let slot_level = js_max(spell.get("level"), Some(&safe_integer_or(field("slot_level"), spell.get("level"))));
    Some(EnervationLink {
        caster_id,
        target_id: target_id.clone(),
        effect_id,
        slot_level,
        condition: condition.clone(),
        spell: spell.clone(),
        continuation: Value::Object(snapshot),
    })
}

/// `enervationContinuationActionFor(state, casterId, actionId)`: серверная
/// запись действия продолжения, пока связь жива.
pub fn enervation_continuation_action_for(state: &Value, caster_id: Option<&Value>, action_id: Option<&Value>) -> Option<Value> {
    if let Some(card) = action_id.and_then(Value::as_str).and_then(|id|crate::resolve::spell::scout::card(state,caster_id,id)) { return Some(card); }
    use crate::resolve::spell::continued::flame;
    if let Some(id @ (flame::THROW | flame::DISMISS)) = action_id.and_then(Value::as_str) {
        return flame::cards(state, caster_id).into_iter().find(|action| action["id"] == id);
    }
    if let Some(id) = action_id.and_then(Value::as_str).filter(|id| matches!(*id, "release-flame-blade" | "recall-flame-blade" | "free-ensnared")) {
        return crate::spells::strikes::extra_actions(state, caster_id).into_iter().find(|action| action["id"] == id);
    }
    if let Some(id) = action_id.and_then(Value::as_str).filter(|id| matches!(*id, "transfer-hex" | "transfer-hunter-s-mark")) {
        return crate::spells::strikes::transfer_card(state, caster_id).filter(|action| action["id"] == id);
    }
    if let Some(id) = action_id.and_then(Value::as_str).filter(|id| id.starts_with("dismiss-defense:")) {
        return crate::spells::defense::cards(state, caster_id).into_iter().find(|action| action["id"] == id);
    }
    if let Some(action) = crate::spells::warding_bond::action_for(state, caster_id, action_id) {
        return Some(action);
    }
    let Some(link) = enervation_link_for(state, caster_id) else {
        return crate::resolve::spell::continued::action_for(state, caster_id, action_id);
    };
    let continuation_action = js::string(link.continuation.get("actionId"));
    if js::present(action_id) && js::string(action_id) != continuation_action {
        return None;
    }
    let range = js::max_of([0.0, js::number(Some(&safe_integer_or(link.continuation.get("range"), link.spell.get("range"))))]);
    let mut action = Map::new();
    action.insert("id".into(), Value::String(continuation_action));
    let witch_bolt = link.spell_id() == "witch-bolt";
    let name = if witch_bolt { "Продолжить «Ведьмин снаряд»" } else { "Продолжить «Обессиливание»" };
    action.insert("name".into(), Value::String(name.into()));
    action.insert("category".into(), Value::String("class".into()));
    action.insert("target".into(), json!(if witch_bolt { "creature" } else { "enemy" }));
    action.insert("actionType".into(), Value::String("action".into()));
    action.insert("range".into(), js::num(range));
    let description = if witch_bolt {
        "Действием нанести той же цели 1к12 урона без броска атаки и расхода ячейки."
    } else {
        "Действием повторно нанести исходной цели 4к8 некротического урона и восстановить половину фактически нанесённого урона."
    };
    action.insert("description".into(), Value::String(description.into()));
    action.insert("iconId".into(), Value::String(link.spell_id().into()));
    if let Some(url) = link.spell.get("sourceUrl") {
        action.insert("sourceUrl".into(), url.clone());
    }
    let support = if witch_bolt { MechanicsSupport::of(link.spell.get("mechanicsSupport")) } else { None };
    action.insert("mechanicsSupport".into(), support.unwrap_or(MechanicsSupport::Partial).into());
    if let Some(note) = link.spell.get("supportNote") {
        action.insert("supportNote".into(), note.clone());
    }
    action.insert(
        "effect".into(),
        json!({ "kind": "enervation-continuation", "spell_id": link.spell_id(), "effect_id": link.effect_id, "target_id": link.target_id }),
    );
    action.insert("continuation".into(), link.continuation.clone());
    Some(Value::Object(action))
}
