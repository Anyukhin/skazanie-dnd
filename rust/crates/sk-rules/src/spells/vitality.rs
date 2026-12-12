//! «Аура живучести» PHB 2014. Продолжение — бонусное действие,
//! а не повторное сотворение. Во время исследования каждый выбор занимает раунд.

use serde_json::{json, Value};
use sk_core::{game, js};

use crate::core::condition_ids_for;
use crate::pause::{rule, Step};

pub(crate) const SPELL: &str = "aura-of-vitality";
const SELF: &str = "aura-of-vitality-self";
const OTHER: &str = "aura-of-vitality-heal";

pub(crate) fn active(state: &Value, id: Option<&Value>) -> bool {
    let Some(caster) = id.and_then(Value::as_str) else { return false };
    let Some(effect) = game::mechanics(state).get("concentration")
        .and_then(|all| all.get(caster))
        .and_then(|entry| entry.get("effect_id"))
        .and_then(Value::as_str) else { return false };
    if !effect.starts_with("aura-of-vitality:") || !game::uses_2014(state) {
        return false;
    }
    game::conditions(state, caster).iter().any(|entry| {
        game::condition_id(entry) == SPELL
            && entry.get("source_actor").and_then(Value::as_str) == Some(caster)
            && entry.get("effect_id").and_then(Value::as_str) == Some(effect)
            && js::number(entry.get("expires_at_seconds")) > crate::world_clock::world_time_seconds(state)
    })
}

pub(crate) fn action_id(id: &str) -> bool {
    matches!(id, SELF | OTHER)
}

pub(crate) fn cards() -> [Value; 2] {
    [card(SELF), card(OTHER)]
}

pub(crate) fn action_for(state: &Value, caster: Option<&Value>, requested: Option<&Value>) -> Option<Value> {
    let id = requested?.as_str()?;
    (action_id(id) && active(state, caster)).then(|| card(id))
}

fn card(id: &str) -> Value {
    let own = id == SELF;
    json!({
        "id": id, "name": if own { "Аура живучести — себе" } else { "Аура живучести — существу" },
        "category": "class", "iconId": SPELL, "actionType": "bonus_action",
        "target": if own { "self" } else { "creature" }, "range": if own { 0 } else { 30 },
        "description": "Восстановить 2к6 хитов без расхода ячейки. Вне боя проходит 6 секунд.",
        "sourceUrl": "https://www.dnd.su/spells/3-aura-of-vitality/",
        "mechanicsSupport": "partial", "supportNote": "Пока действует концентрация. Доступны участники на карте.",
        "exploration": "allowed", "effect": { "kind": "heal", "dice": "2d6", "spell_id": SPELL }
    })
}

pub(crate) fn check_target(state: &Value, caster: &str, action: &str, command: &Value) -> Step {
    let target = js::s(Some(&crate::core::target_for(command)));
    if action == SELF && target != caster {
        return Err(rule("Для исцеления другого существа выберите действие с целью", "INVALID_COMBAT_ACTION_TARGET"));
    }
    if action == OTHER {
        let to = crate::tactical_geometry::actor_point(state, &target);
        if !crate::geometry::footprint::actor_footprint_visible(state, &target, to) {
            return Err(rule("Цель находится в нераскрытой части карты", "TARGET_NOT_VISIBLE"));
        }
        let from = crate::tactical_geometry::actor_point(state, caster);
        crate::geometry::forced::assert_clear_actor_trajectory(state, caster, &target, from, to, false)?;
    }
    if condition_ids_for(state, &target).contains("healing-blocked") {
        return Err(rule("Цель сейчас не может восстанавливать хиты", "HEALING_BLOCKED"));
    }
    Ok(())
}
