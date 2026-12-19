//! Защитная магия PHB 2014. Для защиты от зла и добра важен тип
//! существа, наложившего эффект, а не его сторона в сражении.

use serde_json::Value;
use sk_core::{game, js};

pub(crate) const EVIL_AND_GOOD: &str = "protection-from-evil-and-good";

pub(crate) fn protected_from(state: &Value, target: &str, source: &str) -> bool {
    if !game::uses_2014(state) || !game::conditions(state, target).iter().any(|entry| game::condition_id(entry) == EVIL_AND_GOOD) {
        return false;
    }
    let kind = super::slots::creature_type_for(game::find_actor(state, source));
    matches!(
        kind.split([' ', '(']).next().unwrap_or_default(),
        "aberration" | "celestial" | "elemental" | "fey" | "fiend" | "undead"
        | "аберрация" | "небожитель" | "элементаль" | "фея" | "исчадие" | "нежить"
    )
}

pub(crate) fn blocks_condition(state: &Value, target: &str, source: &str, condition: &str) -> bool {
    matches!(condition, "charmed" | "frightened" | "possessed") && protected_from(state, target, source)
}

pub(crate) fn repeat_advantage(state: &Value, target: &str, condition: &Value) -> bool {
    blocks_condition(state, target, &js::s(condition.get("source_actor")), &game::condition_id(condition))
}
