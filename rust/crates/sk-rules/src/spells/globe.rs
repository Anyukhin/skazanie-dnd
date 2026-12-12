//! Неподвижная «Сфера неуязвимости» PHB 2014.
//! Сравниваем базовый круг заклинания с порогом сферы. Важно, откуда
//! сотворили заклинание, а не где оказался его источник к следующему ходу.

use serde_json::Value;
use sk_core::{game, js};
use sk_geometry::Point;

use crate::areas::shape::position_in_effect_in;
use crate::tactical_geometry::{actor_point, Scene};

pub(crate) const SPELL: &str = "globe-of-invulnerability";

fn globes(state: &Value) -> impl Iterator<Item = &Value> {
    let mechanics = game::mechanics(state);
    mechanics.get("active_effects").and_then(Value::as_array).into_iter().flatten().filter(move |effect| {
        if effect.get("spell_id").and_then(Value::as_str) != Some(SPELL) || !game::uses_2014(state) {
            return false;
        }
        let Some(owner) = effect.get("source_actor").and_then(Value::as_str) else { return false };
        let Some(id) = effect.get("effect_id").and_then(Value::as_str).filter(|id| !id.is_empty()) else { return false };
        let current = mechanics.get("concentration").and_then(|all| all.get(owner)).and_then(|c| c.get("effect_id"));
        current.and_then(Value::as_str) == Some(id)
    })
}

/// Сферы, которые исключают часть заклинания в момент сотворения.
pub(crate) fn barriers<'a>(scene: &Scene<'a>, caster: &str, spell: &Value) -> Vec<&'a Value> {
    let Some(level) = spell.get("level").and_then(Value::as_i64) else { return Vec::new() };
    globes(scene.state).filter(|globe| {
        // Начало новой концентрации прекращает прежнюю сферу самого заклинателя.
        if js::is_true(spell.get("concentration")) && globe.get("source_actor").and_then(Value::as_str) == Some(caster) {
            return false;
        }
        if level >= js::safe_int(globe.get("slot_level"), 6).max(6) {
            return false;
        }
        let Some(origin) = actor_point(scene.state, caster) else { return false };
        !position_in_effect_in(scene, Some(origin), globe, game::find_actor(scene.state, caster))
    }).collect()
}

pub(crate) fn excludes(scene: &Scene<'_>, barriers: &[&Value], position: Option<Point>, actor: Option<&Value>) -> bool {
    barriers.iter().any(|globe| position_in_effect_in(scene, position, globe, actor))
}

/// Сохраняем только ID сфер, уже существовавших при сотворении. Новая
/// сфера не отменяет ранее созданное облако. Истёкшая не режет его радиус.
pub(crate) fn excluded_from_area(scene: &Scene<'_>, effect: &Value, position: Option<Point>, actor: Option<&Value>) -> bool {
    if effect.get("spell_id").and_then(Value::as_str) == Some(SPELL) {
        return false;
    }
    let Some(ids) = effect.get("excluded_globe_ids").and_then(Value::as_array) else { return false };
    globes(scene.state).any(|globe| {
        globe.get("effect_id").is_some_and(|id| ids.contains(id)) && position_in_effect_in(scene, position, globe, actor)
    })
}

/// Прямое нацеливание проходит обычную проверку до оплаты. Сфера гасит
/// только попавшие в неё чары. Идентификаторы защищённых существ не
/// записываются ни в список целей, ни в распределение дротиков события.
pub(crate) fn filter_direct_targets(state: &Value, caster: &str, spell: &Value, command: &mut Value, targets: &mut Vec<Value>) -> bool {
    if targets.is_empty() || !matches!(spell.get("target").and_then(Value::as_str), Some("enemy" | "ally" | "creature")) {
        return false;
    }
    let scene = Scene::new(state);
    let barriers = barriers(&scene, caster, spell);
    if barriers.is_empty() {
        return false;
    }
    // Каждый дополнительный луч разрешается своим вложенным CastSpell.
    // Блокировка первого не делает следующую цель получателем двух лучей.
    if super::slots::has_multiple_beams(Some(spell)) && spell.get("kind").and_then(Value::as_str) == Some("attack") {
        targets.truncate(1);
    }
    let before: Vec<_> = targets.iter().map(game::actor_id).collect();
    targets.retain(|target| {
        let id = game::actor_id(target);
        let point = actor_point(state, &id).or_else(|| {
            let x = target.get("x")?.as_f64()?;
            let y = target.get("y")?.as_f64()?;
            Some(Point::new(x, y))
        });
        !excludes(&scene, &barriers, point, Some(target))
    });
    if targets.len() == before.len() {
        return false;
    }
    if spell.get("id").and_then(Value::as_str) == Some("magic-missile") {
        // Без явного списка дротики распределяются поровну, остаток получают
        // первые цели. Сначала назначаем по исходному списку и только потом
        // отбрасываем погашенные, чтобы не усиливать попадания по соседу.
        let mut assigned = command.get("missile_target_ids").and_then(Value::as_array).cloned().unwrap_or_else(|| {
            let count = super::slots::spell_projectile_count(spell, command.get("slot_level")) as usize;
            before.iter().cycle().take(count).cloned().map(Value::String).collect()
        });
        assigned.retain(|id| targets.iter().any(|target| id.as_str() == Some(game::actor_id(target).as_str())));
        targets.retain(|target| assigned.contains(&Value::String(game::actor_id(target))));
        command["missile_target_ids"] = Value::Array(assigned);
    }
    true
}
