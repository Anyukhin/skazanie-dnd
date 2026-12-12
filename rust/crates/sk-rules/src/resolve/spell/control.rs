//! Эффекты контроля PHB 2014, существующие только на поражённых целях.

use serde_json::{json, Value};
use sk_core::{game, js};

use super::super::Resolve;
use crate::checks::saves::saving_throw_succeeded;
use crate::command::rules::rule_ids;
use crate::constants::ACTION_ECONOMY_EVENT_VERSION;
use crate::core::{ability_modifier, command_with, command_with_rules, event_from};
use crate::pause::Flow;
use crate::spells::enervation::{remove_silvery_fortune_event, silvery_fortune_for};

/// Состояние на цели обязательно. Длительные области и заклинания с
/// повторным применением продолжают работать, даже если никто не поражён.
pub(crate) fn requires_target(id: &str) -> bool {
    matches!(id, "hold-person" | "hold-monster" | "slow" | "hypnotic-pattern" | "fear" | "tasha-s-hideous-laughter" | "bane" | "bestow-curse" | "confusion" | "dominate-person" | "dominate-beast" | "eyebite")
}

/// При групповой инициативе сервер открывает одну фазу сразу нескольким
/// участникам. Проклятие проверяется у каждого из них ровно один раз.
pub(crate) fn start_turn(r: &mut Resolve<'_>, state: &mut Value, next: &str) -> Flow {
    let mut group = crate::combat::turn::initiative_group_ids(state);
    if group.is_empty() {
        group.push(next.into());
    }
    for id in group {
        let curse = game::conditions(state, &id).iter().find(|condition| {
            condition["spell_id"] == "bestow-curse" && condition["id"] == "bestow-curse:waste-action"
        });
        let Some(curse) = curse else { continue };
        let Some(actor) = game::find_actor(state, &id).filter(|actor| game::is_living_actor(actor)) else { continue };
        let dc = js::safe_int(curse.get("save_dc"), 10);
        let target = json!(id);
        let command = command_with(&r.command, "actor_id", target.clone());
        let modifier = ability_modifier(actor.get("abilities").and_then(|abilities| abilities.get("wis")));
        let bonus = r.area_save_modifier_for(state, Some(&target))?;
        r.events.extend(bonus.events);
        let silvery = silvery_fortune_for(state, &id).is_some();
        let options = json!({
            "ability": "wis", "modifier": modifier + bonus.modifier, "difficulty": dc,
            "purpose": "spell_start_turn_save:bestow-curse:wis", "advantage": silvery,
            "resistanceEligible": true, "visibility": r.visibility(),
        });
        let mut save = r.roll_saving_throw(state, Some(&target), &options)?;
        let saved = saving_throw_succeeded(Some(&save), dc as f64);
        r.rolls.push(save.clone());
        save["spell_id"] = json!("bestow-curse");
        save["ability"] = json!("wis");
        save["difficulty"] = json!(dc);
        save["saved"] = json!(saved);
        save["trigger"] = json!("turn-start");
        let targets = json!([id]);
        r.events.push(event_from(&command_with_rules(&command, &[rule_ids::SAVING_THROW]), "SpellSavingThrowResolved", Some(save), Some(&targets)));
        if silvery {
            r.events.push(remove_silvery_fortune_event(&command, state, &id, Some("turn-start")));
        }
        // Успех сохраняет действие на этот ход. Само проклятие остаётся.
        if !saved {
            let spent = json!({
                "action_id": "bestow-curse:waste-action", "name": "Проклятие", "action_type": "action",
                "action_economy_version": ACTION_ECONOMY_EVENT_VERSION, "spell_id": "bestow-curse",
            });
            r.events.push(event_from(&command_with_rules(&command, &[rule_ids::TURNS]), "CombatActionUsed", Some(spent), Some(&targets)));
        }
        *state = r.project_events()?;
    }
    Ok(())
}
