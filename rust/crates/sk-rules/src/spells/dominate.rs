//! PHB 2014. Связь даёт простой приказ врагу только на время концентрации.
//! Состояния из старых журналов без приказа сохраняют прежнее поведение.

use crate::pause::{rule, Step};
use serde_json::Value;
use sk_core::{game, js};

pub(crate) fn applies(spell: &str) -> bool {
    matches!(spell, "dominate-person" | "dominate-beast")
}

pub(crate) fn enemy(state: &Value, id: &str) -> bool {
    game::is_enemy_actor(state, id)
        && game::player_actor(state, id).is_none()
        && !sk_scenario::protected_npcs::protected_from_incidental_harm(state, id)
        && game::find_actor(state, id).is_some_and(|actor| game::is_living_actor(actor))
}

pub(crate) fn visible_enemy(state: &Value, id: &str) -> bool {
    enemy(state, id)
        && !game::has_condition(state, id, "hidden")
        && game::find_actor(state, id).is_some_and(|actor| {
            !js::is_true(actor.get("hidden"))
                && !matches!(actor["visibility"].as_str(), Some("gm_only" | "hidden"))
        })
}

pub(crate) fn check(state: &Value, caster: &str, id: &str, spell: &str) -> Step {
    let kind = super::slots::creature_type_for(game::find_actor(state, id));
    if !game::combat_active(state)
        || game::is_enemy_actor(state, caster)
        || !visible_enemy(state, id)
        || !matches!(
            (spell, kind.as_str()),
            ("dominate-person", "humanoid") | ("dominate-beast", "beast" | "зверь")
        )
    {
        return Err(rule(
            "Подчинение доступно только против живого противника нужного типа в бою",
            "INVALID_SPELL_TARGET",
        ));
    }
    Ok(())
}

pub(crate) fn order<'a>(state: &'a Value, id: &str) -> Option<&'a Value> {
    if !game::uses_2014(state)
        || !game::combat_active(state)
        || js::is_true(game::combat(state).get("group_initiative"))
        || !enemy(state, id)
    {
        return None;
    }
    game::conditions(state, id).iter().find(|c| {
        let Some(caster) = c["source_actor"].as_str() else {
            return false;
        };
        c["id"] == "charmed"
            && c["spell_id"].as_str().is_some_and(applies)
            && matches!(c["spell_option"].as_str(), Some("attack" | "dodge"))
            && !game::is_enemy_actor(state, caster)
            && game::find_actor(state, caster).is_some_and(|a| game::is_living_actor(a))
            && c["effect_id"].is_string()
            && game::mechanics(state)["concentration"][caster]["effect_id"] == c["effect_id"]
            && js::number(c.get("expires_at_seconds"))
                > crate::world_clock::world_time_seconds(state)
    })
}
