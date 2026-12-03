//! Внимание главного противника слышно (план Асстохана, 4.3; словарь и чистые
//! функции — `sk_attention::attention_heard`). Ветки JS у этого файла нет:
//! правило появилось уже на Rust.
//!
//! - [`stage_scenario_omen`] — ветка `StageScenarioOmen`: знак мира на пороге
//!   внимания (`ScenarioOmenStaged`, видно отряду); у чужака знака — ещё
//!   профиль и пост, как у незнакомца сценария.
//! - [`notice_loud_deeds`] — после ветки любой команды верхнего уровня:
//!   громкий поступок под наблюдением в её событиях становится записью
//!   ведущего `ScenarioLoudDeedNoticed` (`gm_only`); счёт по ней поднимает
//!   редьюсер. Бросков нет — replay сходится.

use serde_json::{json, Value};
use sk_attention::attention_heard::{scenario_loud_deeds, scenario_omen, scenario_omen_payload, SCENARIO_LOUD_DEED_EVENT, SCENARIO_OMEN_EVENT};
use sk_core::js;

use super::Resolve;
use crate::core::{command_with, event_from, npc_world_events_from};
use crate::pause::{Fault, Flow};

/// `StageScenarioOmen`: знак, который проверка признала уместным.
pub fn stage_scenario_omen(r: &mut Resolve<'_>) -> Flow {
    let omen_id = js::s(r.command.get("omen_id"));
    let Some(omen) = scenario_omen(&r.state, &omen_id) else {
        return Err(Fault::type_error("Cannot read properties of undefined (reading 'kind')").into());
    };
    let command = r.command.clone();
    let payload = scenario_omen_payload(&r.state, omen);
    let targets = match payload.get("npc_id") {
        Some(npc_id) => json!([npc_id]),
        None => json!([]),
    };
    if omen.get("kind").and_then(Value::as_str) == Some("watcher") {
        let profile_command = command_with(&command, "command_type", json!("UpsertNpcSocialProfile"));
        let profile_events: Vec<Value> = sk_social::npc_social::npc_social_events(&profile_command, &r.state)
            .iter()
            .map(|social| {
                let source = match social.get("visibility") {
                    Some(visibility) => command_with(&command, "visibility", visibility.clone()),
                    None => command.clone(),
                };
                event_from(&source, &js::s(social.get("event_type")), social.get("payload").cloned(), social.get("target_ids"))
            })
            .collect();
        r.events.extend(profile_events.iter().cloned());
        let projected = r.projector.project(&profile_events)?;
        let placements = sk_npc_world::npc_positioning::plan_scene_npc_placement_events(&projected);
        r.events.extend(npc_world_events_from(&command, &Value::Array(placements)));
    }
    r.events.push(event_from(&command, SCENARIO_OMEN_EVENT, Some(payload), Some(&targets)));
    Ok(())
}

/// Громкий поступок под наблюдением среди событий команды — запись ведущего.
/// Только для команды верхнего уровня: вложенный разбор идёт от её имени.
pub fn notice_loud_deeds(r: &mut Resolve<'_>) {
    if r.depth != 0 {
        return;
    }
    let found = scenario_loud_deeds(&r.state, &r.events);
    if found.is_empty() {
        return;
    }
    // Запись ведущего: внимание главного противника игроку не видно, а по
    // видимой записи он узнал бы, где за отрядом следят (AGENTS.md §5).
    let source = command_with(&r.command, "visibility", json!("gm_only"));
    for payload in found {
        let targets = json!([payload.get("hero_id").cloned().unwrap_or(Value::Null)]);
        r.events.push(event_from(&source, SCENARIO_LOUD_DEED_EVENT, Some(payload), Some(&targets)));
    }
}
