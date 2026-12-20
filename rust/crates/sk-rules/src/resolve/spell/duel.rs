//! «Вызов на дуэль» PHB 2014. Разрешение покинуть радиус не прекращает
//! поединок. Оно связано с его эффектом и исчезает в конце хода цели.

use serde_json::{json, Value};
use sk_core::{game, js};
use sk_geometry::Point;

use super::common::payload_with;
use crate::checks::saves::saving_throw_succeeded;
use crate::command::rules::rule_ids;
use crate::geometry::footprint::distance_between_actor_positions;
use crate::pause::Interrupt;
use crate::resolve::Resolve;
use crate::tactical_geometry::actor_point;

pub(crate) const SPELL: &str = "compelled-duel";
const FREE: &str = "duel-free-movement";

pub(crate) fn permits_path(r: &mut Resolve<'_>, state: &Value, id: &str, path: &[Point]) -> Result<bool, Interrupt> {
    if !game::uses_2014(state) {
        return Ok(true);
    }
    for duel in game::conditions(state, id).iter().filter(|c| c["id"] == SPELL && c["spell_id"] == SPELL) {
        let caster = js::s(duel.get("source_actor"));
        let Some(origin) = actor_point(state, &caster) else { continue };
        let effect = &duel["effect_id"];
        if game::conditions(state, id).iter().any(|c| c["id"] == FREE && c["effect_id"] == *effect)
            || !path
                .iter()
                .any(|point| distance_between_actor_positions(state, id, Some(*point), &caster, Some(origin)).is_some_and(|distance| distance > 30.0))
        {
            continue;
        }
        let dc = js::safe_int(duel.get("save_dc"), 10);
        let bonus = r.area_save_modifier_for(state, Some(&json!(id)))?;
        r.events.extend(bonus.events);
        let modifier = game::find_actor(state, id).map_or(0, |actor| game::ability_modifier(actor, "wis")) + bonus.modifier;
        let fortune = game::has_condition(state, id, "silvery-fortune");
        let roll = r.spell_save(
            state,
            id,
            json!({
                "ability": "wis", "modifier": modifier, "difficulty": dc, "purpose": "spell_save:compelled-duel:movement",
                "visibility": r.visibility(), "advantage": fortune, "resistanceEligible": true
            }),
        )?;
        if fortune {
            r.events
                .push(crate::spells::enervation::remove_silvery_fortune_event(&r.command, state, id, None));
        }
        let saved = saving_throw_succeeded(Some(&roll), dc as f64);
        let payload = payload_with(
            &roll,
            json!({"spell_id":SPELL, "ability":"wis","difficulty":dc,"saved":saved,"trigger":"duel-movement"}),
        );
        r.rolls.push(roll);
        r.push_ruled(&[rule_ids::SAVING_THROW], "SpellSavingThrowResolved", payload, json!([id]));
        if !saved {
            return Ok(false);
        }
        r.push_ruled(
            &[rule_ids::CONDITIONS],
            "ConditionAdded",
            json!({
                "condition":FREE,"duration":"until-own-turn-end","effect_id":effect,"source_actor":caster,"spell_id":SPELL
            }),
            json!([id]),
        );
    }
    Ok(true)
}

/// Вредоносное заклинание союзника нарушает дуэль даже при успешном спасброске.
pub(crate) fn allied_harm(state: &Value, event: &Value, target: &str, source: &str) -> bool {
    let actor = js::s(event.get("actor_id"));
    game::uses_2014(state)
        && event["event_type"] == "SpellCast"
        && actor != source
        && game::is_enemy_actor(state, &actor) == game::is_enemy_actor(state, source)
        && event["target_ids"].as_array().is_some_and(|ids| ids.iter().any(|id| id == target))
        && event["payload"]["kind"]
            .as_str()
            .is_some_and(|kind| crate::resolve::opening_strike::HARMFUL_SPELL_KINDS.contains(&kind))
}
