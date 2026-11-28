//! Ветка `AssaultNpc` — нападение героя на мирного NPC без боевого листа
//! (план Асстохана, 3.5; словарь — `sk_society::npc_assault`). Ветки JS у неё
//! нет: правило появилось уже на Rust.
//!
//! Событий два: само нападение (`NpcAssaulted`, его читают летопись
//! поступков и закон — насилие при свидетелях сцены) и сдвиг отношения
//! пострадавшего к герою (`NpcRelationshipAdjusted`, при смене ступени ещё
//! `NpcRelationshipTierChanged`). Урона нет: живучесть NPC без листа словами
//! не меняется. Бросков нет — исход один и тот же при любом replay.

use serde_json::{json, Value};
use sk_core::js;
use sk_society::npc_assault::{ASSAULT_EVENT_TYPE, ASSAULT_POLICY_ID, ASSAULT_RELATIONSHIP_DELTA, ASSAULT_RELATIONSHIP_REASON};

use super::super::Resolve;
use super::{elapsed_minutes, with_visibility};
use crate::core::{command_with, event_from};
use crate::pause::{Fault, Flow, Interrupt};

/// `AssaultNpc`: нападение и испорченное отношение.
pub fn assault_npc(r: &mut Resolve<'_>) -> Flow {
    let Some(declared) = r.command.get("assault").filter(|value| value.is_object()).cloned() else {
        return Err(Interrupt::from(Fault::type_error("Cannot read properties of undefined (reading 'npc_id')")));
    };
    let npc_id = declared.get("npc_id").cloned().unwrap_or(Value::Null);
    let hero_id = r.command.get("actor_id").cloned().unwrap_or(Value::Null);
    let payload = json!({
        "schema_version": 1,
        "npc_id": npc_id,
        "npc_name": declared.get("npc_name").cloned().unwrap_or(Value::Null),
        "hero_id": hero_id,
        "at_minutes": elapsed_minutes(&r.state),
        "policy_id": ASSAULT_POLICY_ID,
    });
    r.events.push(event_from(&with_visibility(&r.command, "party"), ASSAULT_EVENT_TYPE, Some(payload), Some(&json!([npc_id]))));
    let options = json!({ "npcId": npc_id, "heroId": hero_id, "delta": ASSAULT_RELATIONSHIP_DELTA, "reason": ASSAULT_RELATIONSHIP_REASON });
    for draft in sk_social::npc_social::npc_relationship_event_drafts(&r.state, &options) {
        let source = command_with(&r.command, "visibility", draft.get("visibility").cloned().unwrap_or(Value::Null));
        r.events.push(event_from(&source, &js::s(draft.get("event_type")), draft.get("payload").cloned(), draft.get("target_ids")));
    }
    Ok(())
}
