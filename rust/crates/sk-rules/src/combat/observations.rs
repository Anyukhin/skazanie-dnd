//! Что участник сам узнал о действии своей атаки. Запись живёт внутри
//! текущего боя, отдельно от стат-блока и от усечённой до 50 строк хроники.

use serde_json::{json, Value};
use sk_core::{game, js, Event};
use sk_dice::Visibility;

use crate::geometry::forced::has_clear_actor_trajectory;
use crate::tactical_geometry::actor_point;

pub const OBSERVED_IMMUNITIES: &str = "observed_immunities";
pub const OBSERVED_DEFENSES: &str = "observed_defenses";
const OBSERVATION_VERSION: i64 = 1;

/// Наблюдаемая тяжесть ран в тех же четырёх ступенях, что у фишек стола.
/// Два боеспособных противника одной ступени не различаются по точным ОЗ.
pub fn wound_band(actor: &Value) -> u8 {
    let hp = game::actor_hp(actor);
    let maximum = game::actor_max_hp(actor);
    if hp >= maximum { 0 } else if hp > maximum / 2 { 1 } else if hp > maximum / 4 { 2 } else { 3 }
}

/// Старые DamageApplied должны по-прежнему давать прежнее состояние.
/// Ловушка, длительный эффект и передача урона не доказывают, что источник
/// видел цель. Нулевой исход спасброска тоже ничего не сообщает о защите.
pub(crate) fn mark_observable_hit(command: &Value, payload: &mut Value) {
    if game::uses_2014(command)
        && matches!(command.get("command_type").and_then(Value::as_str), Some("MakeAttack" | "CastSpell" | "UseMonsterAction" | "UseLegendaryAction" | "UseCombatAction" | "UseItem"))
        && (js::is_true(payload.get("immune")) || (js::is_true(payload.get("resistant")) != js::is_true(payload.get("vulnerable"))
            && js::safe_int(payload.get("applied_amount"), 0) > 0))
        && js::safe_int(payload.get("raw_amount"), 0) > 0
        && !js::is_true(payload.get("blocked_by_shield"))
        && !js::is_true(payload.get("retaliation"))
    {
        payload["damage_observation_version"] = Value::from(if payload["immune"] == true { OBSERVATION_VERSION } else { 2 });
    }
}

/// Укрытие и траекторию проверяют отдельно. Эта проверка исключает сами
/// координаты скрытой фигуры из выбора прицельного действия и центра области.
pub fn concealed(state: &Value, id: &str) -> bool {
    game::conditions(state, id).iter().any(|entry| matches!(game::condition_id(entry).as_str(), "hidden" | "invisible"))
        || game::find_actor(state, id).is_some_and(|actor| {
            js::is_true(actor.get("hidden")) || matches!(actor.get("visibility").and_then(Value::as_str), Some("gm_only" | "npc_private" | "specific_player"))
        })
}

fn damage_type(value: &Value) -> Option<&str> {
    value.get("damage_type")?.as_str().filter(|kind| {
        matches!(*kind, "acid" | "bludgeoning" | "cold" | "fire" | "force" | "lightning" | "necrotic" | "piercing" | "poison" | "psychic" | "radiant" | "slashing" | "thunder")
    })
}

pub(crate) fn observed_response(event: &Event) -> Option<&'static str> {
    if event.payload_int("damage_observation_version", 0) != 2 || event.payload_bool("immune")
        || event.payload_int("raw_amount", 0) <= 0 || event.payload_int("applied_amount", 0) <= 0
        || damage_type(&event.payload).is_none() { return None; }
    match (event.payload_bool("resistant"), event.payload_bool("vulnerable")) {
        (true, false) => Some("resistant"),
        (false, true) => Some("vulnerable"),
        _ => None,
    }
}

pub(crate) fn record_hit(state: &mut Value, event: &Event) {
    let response = observed_response(event);
    if response.is_none() && (event.payload_int("damage_observation_version", 0) != OBSERVATION_VERSION
        || !event.payload_bool("immune")
        || event.payload_int("applied_amount", 0) != 0)
        || event.payload_int("raw_amount", 0) <= 0
        || !matches!(event.visibility, Visibility::Public | Visibility::Party)
        || !game::combat_active(state)
        || !game::uses_2014(state)
    {
        return;
    }
    let (Some(actor), Some(target), Some(kind)) = (event.actor_id.as_deref(), event.target_ids.first(), damage_type(&event.payload)) else { return };
    if actor == target || game::has_condition(state, actor, "blinded") || concealed(state, target) {
        return;
    }
    let (Some(from), Some(to)) = (actor_point(state, actor), actor_point(state, target)) else { return };
    if !has_clear_actor_trajectory(state, actor, target, Some(from), Some(to), game::is_enemy_actor(state, actor)) {
        return;
    }
    let mut observation = json!({ "actor_id": actor, "target_id": target, "damage_type": kind });
    if let Some(response) = response {
        if game::player_actor(state, actor).is_none() || !game::is_enemy_actor(state, target)
            || crate::spells::visibility::unseen(state, actor, target)
            || !crate::geometry::footprint::actor_footprint_visible(state, target, Some(to)) { return; }
        observation["response"] = json!(response);
        let records = js::array_mut(game::combat_mut(state), OBSERVED_DEFENSES);
        if !records.contains(&observation) { records.push(observation); }
        return;
    }
    // Условная защита не доказывает постоянную невосприимчивость. Движок
    // определяет срок уже после попадания. Источник зрителю не передаётся.
    if !crate::damage::defense_for(state, target).immunities.iter().any(|value| value == kind) {
        let effect = game::conditions(state, target).iter().map(game::condition_id).find(|id| {
            crate::tables::condition_effect(id).is_some_and(|effect| {
                js::is_true(effect.get("immuneToAllDamage")) || crate::conditions::includes_str(effect.get("immuneToDamageTypes"), kind)
            })
        });
        if let Some(effect) = effect {
            observation["while_condition"] = Value::String(effect);
        } else {
            observation["through_round"] = Value::from(game::combat_round(state).saturating_add(1));
        }
    }
    let records = js::array_mut(game::combat_mut(state), OBSERVED_IMMUNITIES);
    records.retain(|entry| entry["actor_id"] != actor || entry["target_id"] != *target || entry["damage_type"] != kind);
    records.push(observation);
}

/// Только подтверждённые собственные наблюдения. При показе комнаты также
/// проверяется право видеть цель. Скрытые поля события и источник не выходят.
pub fn observed_immunities<'a>(state: &'a Value, actor: &'a str) -> impl Iterator<Item = (&'a str, &'a str)> {
    let combat = game::combat(state);
    combat.get(OBSERVED_IMMUNITIES).and_then(Value::as_array).into_iter().flatten().filter_map(move |entry| {
        if !game::uses_2014(state) || !game::combat_active(state) || entry.get("actor_id")?.as_str()? != actor {
            return None;
        }
        let target = entry.get("target_id")?.as_str()?;
        if entry.get("through_round").and_then(Value::as_i64).is_some_and(|last| game::combat_round(state) > last)
            || entry.get("while_condition").and_then(Value::as_str).is_some_and(|id| !game::has_condition(state, target, id))
        {
            return None;
        }
        Some((target, damage_type(entry)?))
    })
}

pub fn observed_immunity(state: &Value, actor: &str, target: &str, kind: Option<&Value>) -> bool {
    kind.and_then(Value::as_str).is_some_and(|kind| observed_immunities(state, actor).any(|pair| pair == (target, kind)))
}

/// Что остаётся от заклинания по личным наблюдениям заклинателя.
/// Вариант стихии указывают до проверки команды, в том числе при первом броске.
#[derive(Debug, PartialEq)]
pub enum SpellEffect<'a> {
    Usual,
    Element(&'a Value),
    ControlOnly,
    Ineffective,
}

pub fn spell_effect<'a>(state: &Value, actor: &str, target: &str, spell: &'a Value) -> SpellEffect<'a> {
    use SpellEffect::*;
    if !game::uses_2014(state) || !game::combat_active(state) {
        return Usual;
    }
    if js::truthy(spell.get("damage")) || js::truthy(spell.get("damageType")) {
        let types = spell.get("damageTypes").and_then(Value::as_array);
        // У «Цветного шарика» выбирают сам тип урона. У смешанных заклинаний
        // выбор может менять лишь добавку от ячейки старшего круга.
        if !js::truthy(spell.get("bonusDamage")) {
            if let Some(options) = spell.get("spellOptions").and_then(Value::as_array)
                .filter(|options| !options.is_empty() && options.iter().all(|option| types.is_some_and(|types| types.contains(option))))
            {
                return options.iter().find(|kind| !observed_immunity(state, actor, target, Some(kind))).map_or(Ineffective, Element);
            }
        }
        let primary = spell.get("damageType").filter(|kind| kind.is_string()).or_else(|| types?.first());
        if !observed_immunity(state, actor, target, primary)
            || (js::truthy(spell.get("bonusDamage")) && !observed_immunity(state, actor, target, spell.get("bonusDamageType"))) {
            return Usual;
        }
        // Луч холода замедляет и при нуле урона. Повторный урон того же
        // типа сам по себе не даёт причины снова расходовать действие.
        let fresh = ["conditions", "onHitConditions"].into_iter()
            .flat_map(|key| spell.get(key).and_then(Value::as_array).into_iter().flatten())
            .filter_map(Value::as_str)
            .any(|id| !matches!(id, "burning" | "acid-covered") && !game::has_condition(state, target, id));
        if !fresh && !["pushFeet", "pullFeet"].iter().any(|key| js::safe_int(spell.get(*key), 0) > 0) {
            return Ineffective;
        }
    }
    // У контроля свой явный результат в хронике. Обычный успешный
    // спасбросок, в том числе легендарное сопротивление, сюда не попадает.
    let immune = state.get("battleLog").and_then(Value::as_array).into_iter().flatten().rev()
        .take_while(|entry| !matches!(entry.get("type").and_then(Value::as_str), Some("combat-start" | "combat-end")))
        .any(|entry| {
            entry["type"] == "spell-save" && entry["actorId"] == actor && entry["targetId"] == target
                && entry["spellId"] == spell["id"] && entry["automaticSuccess"] == true
                && entry["immunity"].as_str().is_some_and(|immunity| !immunity.is_empty() && (immunity != "deafened" || game::has_condition(state, target, "deafened")))
        });
    if immune { Ineffective } else if js::truthy(spell.get("damage")) { ControlOnly } else { Usual }
}

pub fn spell_ineffective(state: &Value, actor: &str, target: &str, spell: &Value) -> bool {
    spell_effect(state, actor, target, spell) == SpellEffect::Ineffective
}
