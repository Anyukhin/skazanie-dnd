//! Блок проверки `AssaultNpc` — нападения героя на мирного NPC без боевого
//! листа (план Асстохана, 3.5; словарь — `sk_society::npc_assault`). Блока JS
//! у него нет: правило появилось уже на Rust.
//!
//! Нападение возможно только вне боя, на того, кто стоит в сцене и виден
//! отряду. У кого боевой лист есть — с тем дерутся (`AttackNpc` через удар),
//! и эта команда ему отказывает: исход по правилам боя не подменяется
//! последствием «по месту». Исключение — мирное сюжетное лицо сценария
//! (решение владельца Р11): с ним не дерутся, нападение на него — эта команда.

use serde_json::{json, Value};
use sk_core::js;
use sk_society::npc_assault::ASSAULT_COMMAND_TYPE;

use super::Validation;
use crate::core::{player_actor, same_campaign_party, slice_utf16};
use crate::pause::{rule, Step};
use crate::society_helpers::npc_fights_by_rules;

/// Нападение на мирного NPC: проверка и дописанный в команду `assault`.
pub fn check_assault_npc(v: &mut Validation<'_>) -> Step {
    if js::s(v.command.get("command_type")) != ASSAULT_COMMAND_TYPE {
        return Ok(());
    }
    let state = v.state;
    let actor_id = js::string(v.command.get("actor_id"));
    if !player_actor(state, v.command.get("actor_id")).is_some_and(sk_core::game::is_living_actor) {
        return Err(rule("Напасть может только живой герой отряда", "ACTOR_DEFEATED"));
    }
    if !same_campaign_party(state, &actor_id) {
        return Err(rule("Напасть может только герой отряда", "ACTOR_FORBIDDEN"));
    }
    if sk_core::game::combat_active(state) {
        return Err(rule("Идёт бой: нападение — это атака по цели на карте", "COMBAT_ACTIVE"));
    }
    let npc_id = sk_core::text::trim(&js::s(v.command.get("npc_id"))).to_string();
    let present = sk_npc_world::npc_positioning::present_scene_npcs(state);
    let npc = present.iter().find(|candidate| js::string(candidate.get("id")) == npc_id).filter(|npc| {
        let hidden = npc.get("visibility").and_then(Value::as_str) == Some("gm_only") && !js::is_true(npc.get("reveal_on_presence"));
        !npc_id.is_empty() && !hidden && !js::is_false(npc.get("available"))
    });
    let Some(npc) = npc else {
        return Err(rule("Этого человека нет рядом", "NPC_NOT_PRESENT"));
    };
    // Мирное сюжетное лицо с листом (Р11) — тоже нападение, а не бой.
    if npc_fights_by_rules(state, &npc_id) {
        return Err(rule("С этим NPC можно сразиться: нападение на него начинает бой", "AUTHORED_NPC_HAS_COMBAT_SHEET"));
    }
    let vital = sk_npc_world::npc_positioning::npc_vital_for(state, &Value::String(npc_id.clone()));
    if vital.get("alive").is_some_and(|alive| js::is_false(Some(alive))) {
        return Err(rule("NPC уже выбыл из истории", "AUTHORED_NPC_NOT_ALIVE"));
    }
    let name = match npc.get("name").filter(|name| js::truthy(Some(name))) {
        Some(name) => js::s(Some(name)),
        None => npc_id.clone(),
    };
    if let Some(map) = v.command.as_object_mut() {
        map.insert("npc_id".into(), Value::String(npc_id.clone()));
        map.insert("assault".into(), json!({ "npc_id": npc_id, "npc_name": slice_utf16(&name, 160) }));
    }
    Ok(())
}
