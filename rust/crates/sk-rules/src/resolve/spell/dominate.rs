//! Приказ исполняется обычным действием цели. Оно может открыть окно реакции.
use super::super::Resolve;
use crate::pause::Flow;
use crate::spells::dominate::order;
use serde_json::json;

pub(crate) fn resolve_turn(r: &mut Resolve<'_>, id: &str) -> Flow {
    // Урон в начале хода может прервать связь до исполнения приказа.
    r.nested_consequences_since(r.state.clone(), 0)?;
    r.nested_consequences_resolved = true;
    let state = r.project_events()?;
    let Some(command) = order(&state, id) else {
        return Ok(());
    };
    if crate::core::incapacitating_condition_for(&state, id).is_some() {
        return Ok(());
    }
    let spell = command["spell_id"].as_str().unwrap();
    if command["spell_option"] == "attack" {
        if let Some(attack) = super::confusion::melee(r, &state, id, true)? {
            if super::control::execute(r, &state, id, spell, attack)? {
                return Ok(());
            }
        }
    }
    let dodge = json!({"command_type":"UseCombatAction", "action_id":"dodge", "target_id":id, "target_ids":[id]});
    super::control::execute(r, &state, id, spell, dodge)?;
    Ok(())
}
