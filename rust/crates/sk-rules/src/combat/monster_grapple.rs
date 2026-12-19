//! Захват с ограничением числа целей и условное завершение мультиатаки.
//! В конце хода и при лечении связываем состояния по источнику эффекта.

use serde_json::{json, Value};
use sk_combat_content::combat_lab_monsters::{pincer_grapple, tentacle_poison};
use sk_core::{game, js};

use crate::checks::skills::server_owned_2014_stat_block_for;
use crate::command::rules::rule_ids;
use crate::core::{command_with_rules, event_from, incapacitating_condition_for, monster_action_for, monster_trait_for};
use crate::executable::Executable;
use crate::pause::{rule, Halt};
use crate::tactical_geometry::Scene;
use crate::targets::distance_between_actors;

pub const SPENT: &str = "monster-action-used:tentacles";
const GRIP: &str = "monster-grapple:v1:";
const POISON: &str = "monster-poison:v1:tentacles:";

pub fn poison_id(source: &str) -> String {
    format!("{POISON}{source}")
}

pub fn is_tentacle_poison(condition: &Value) -> bool {
    condition["id"] == "poisoned" && condition["effect_id"].as_str().is_some_and(|id| id.starts_with(POISON))
}

pub fn is_grip(condition: &Value) -> bool {
    condition["id"] == "grappled" && condition["effect_id"].as_str().is_some_and(|id| id.starts_with(GRIP))
}

pub fn is_linked_effect(effect: Option<&Value>) -> bool {
    effect.and_then(Value::as_str).is_some_and(|id| id.starts_with(GRIP) || id.starts_with(POISON))
}

fn held(state: &Value, target: &str, source: &str) -> bool {
    game::conditions(state, target).iter().any(|c| c["id"] == "grappled" && c["source_actor"] == source)
}

fn pincer<'a>(state: &'a Value, source: &str) -> Option<&'a Value> {
    let actor = server_owned_2014_stat_block_for(game::find_actor(state, source), Some(state))?;
    let profile = monster_action_for(Some(actor), Some(&json!("pincer")))?;
    (profile["kind"] == "melee" && pincer_grapple(&profile["on_hit"])).then_some(profile)
}

/// Занятая клешня может атаковать только ту цель, которую удерживает.
pub fn attack_allowed(state: &Value, source: &str, target: &str, profile: &Value) -> bool {
    if !pincer_grapple(&profile["on_hit"]) || held(state, target, source) {
        return true;
    }
    let count = game::mechanics(state)["conditions"].as_object().into_iter().flat_map(|map| map.keys())
        .filter(|id| held(state, id, source)).count();
    count < js::safe_int(profile["on_hit"].get("max_grappled_targets"), 0) as usize
}

/// Повторное попадание наносит урон, но не занимает ещё одно место.
pub fn new_grip(state: &Value, source: &str, target: &str) -> Option<String> {
    let profile = pincer(state, source)?;
    (!held(state, target, source) && attack_allowed(state, source, target, profile)).then(|| format!("{GRIP}{source}"))
}

fn in_reach(state: &Value, source: &str, target: &str) -> bool {
    let Some(profile) = pincer(state, source) else { return false };
    let reach = js::number(profile.get("range_feet"));
    distance_between_actors(state, source, target).is_some_and(|distance| distance <= reach)
        && super::monsters::legendary_trajectory(&Scene::new(state), source, target).is_some()
}

/// История атак берётся из экономики хода. Поля присланной команды не
/// определяют ни разрешение на третий приём, ни его стоимость.
pub fn after_pincers(state: &Value, source: &str) -> bool {
    let economy = &game::combat(state)["action_economy"][source];
    economy["attacks_used"] == 2 && economy["multiattack_action_ids"] == json!(["pincer","pincer"])
        && monster_trait_for(game::find_actor(state, source), "multiattack").is_some_and(|multi| {
            multi["sequence_conditions"][1] == "when_grappling_target" && multi["sequences"][1] == json!(["pincer","pincer","tentacles"])
        })
}

pub fn tentacles(state: &Value, command: &Value) -> Result<Executable, Halt> {
    let source = js::s(command.get("actor_id"));
    let target = js::s(command.get("target_id"));
    let actor = game::find_actor(state, &source);
    let Some(action) = actor.filter(|a| game::is_living_actor(a) && a["stat_block_id"] == "dnd_5e_2014:monster:chuul")
        .and_then(|a| a["special_actions"].as_array()).and_then(|actions| actions.iter().find(|a| tentacle_poison(a)))
        .filter(|_| pincer(state, &source).is_some()) else {
        return Err(rule("Для этого приёма нет исполняемого профиля", "MONSTER_ACTION_UNSUPPORTED"));
    };
    if game::conditions(state, &source).iter().any(|c| game::condition_id(c) == SPENT) {
        return Err(rule("Щупальца уже применены на этом ходу", "MONSTER_ACTION_SPENT"));
    }
    if !game::find_actor(state, &target).is_some_and(game::is_living_actor) || game::is_enemy_actor(state, &target)
        || !held(state, &target, &source) || !in_reach(state, &source, &target) {
        return Err(rule("Нужна живая цель в собственном захвате", "MONSTER_ACTION_TARGET_CONDITION"));
    }
    let mut card = action.clone();
    // В исходном каталоге requires_handler определяет формат, а допуск
    // задаёт проверенный выше обработчик с ограничением на цель.
    if card.get("mechanicsSupport").is_none() {
        card["mechanicsSupport"] = json!("partial");
    }
    Ok(Executable::admit(Some(card), "щупалец")?)
}

pub fn has_linked_conditions(state: &Value) -> bool {
    game::mechanics(state)["conditions"].as_object().is_some_and(|map| map.values().filter_map(Value::as_array).flatten()
        .any(|c| is_grip(c) || is_tentacle_poison(c)))
}

/// Снятие яда не снимает чужой паралич. Потеря захвата не лечит яд.
pub fn release_events(state: &Value, command: &Value) -> Vec<Value> {
    let mut events = Vec::new();
    let Some(map) = game::mechanics(state)["conditions"].as_object() else { return events };
    for (target, list) in map {
        for c in list.as_array().into_iter().flatten() {
            let Some(source) = c["source_actor"].as_str() else { continue };
            let trigger = if is_grip(c) {
                if game::combat_active(state) && game::find_actor(state, source).is_some_and(game::is_living_actor)
                    && incapacitating_condition_for(state, source).is_none() && in_reach(state, source, target) {
                    continue;
                }
                "grapple-ended"
            } else if c["id"] == "paralyzed" && c["effect_id"] == poison_id(source)
                && !game::conditions(state, target).iter().any(|other| other["id"] == "poisoned" && other["effect_id"] == c["effect_id"]) {
                "poison-ended"
            } else {
                continue;
            };
            let payload = json!({"condition":c["id"], "effect_id":c["effect_id"], "trigger":trigger});
            events.push(event_from(&command_with_rules(command, &[rule_ids::CONDITIONS]), "ConditionRemoved", Some(payload), Some(&json!([target]))));
        }
    }
    events
}
