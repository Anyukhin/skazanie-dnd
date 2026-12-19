//! Редьюсер событий — перенос `applyGameEventCurrent` (`rules-engine.mjs`,
//! 24200–27105). Задача Р0 (диспетчер и общие шаги).
//!
//! Событие применяется к состоянию той же JSON-формы, что в JS. Порядок, как в
//! JS: замена состояния (`LegacyStateImported`, `CampaignRewound`) до
//! `switch`; ветка события по общей таблице меток (`table.rs`) либо
//! отдельному обработчику Rust (например, `free_action.rs`); общие
//! шаги — память карты сцены, реестры-выводы из журнала (`registries.rs`),
//! версия состояния и тактический ход.
//!
//! Нормализацию состояния перед веткой (`normalizeCampaignState`) делает
//! `replay::apply_game_event` (Р4); здесь состояние уже нормализовано.
//!
//! Владельцы файлов: перенесённые ранее ветки (`vitals`, `conditions`,
//! `combat`, `turns`, `spells`, `effects`, `memory`) — Р0; `scene`, `items`,
//! `world`, `social`, `character`, `registries` — Р4; `merchants` — Р6.
//! Неперенесённая ветка возвращает `UNPORTED` и состояние не меняет.

mod character;
mod combat;
mod conditions;
mod effects;
mod free_action;
mod items;
mod memory;
mod merchants;
mod registries;
mod scene;
mod social;
mod spells;
mod table;
mod turns;
mod vitals;
mod world;

use std::collections::HashMap;
use std::sync::LazyLock;

use serde_json::Value;
use sk_core::js::safe_int;
use sk_core::{Event, RuleError};

/// Итог ветки: `UNPORTED`, если ветка ещё не перенесена.
pub type Reduced = Result<(), RuleError>;

/// Ветка события.
pub(crate) type Handler = fn(&mut Value, &Event) -> Reduced;

static HANDLERS: LazyLock<HashMap<&'static str, Handler>> = LazyLock::new(|| table::BRANCHES.iter().copied().collect());

fn handler(event_type: &str) -> Option<Handler> {
    HANDLERS.get(event_type).copied()
}

/// Метки `switch` JS в порядке `case` (190).
pub fn js_reducer_labels() -> impl Iterator<Item = &'static str> {
    table::BRANCHES.iter().map(|(label, _)| *label).filter(|label| !table::RUST_ONLY_LABELS.contains(label))
}

/// Типы событий, чьи ветки ещё не перенесены (метки `switch` и замена
/// состояния до него).
pub fn unported_event_types() -> impl Iterator<Item = &'static str> {
    [scene::UNPORTED, items::UNPORTED, world::UNPORTED, social::UNPORTED, character::UNPORTED, merchants::UNPORTED].into_iter().flatten().copied()
}

/// Шаги реестров после `switch`, которые ещё не перенесены.
pub fn unported_registries() -> &'static [&'static str] {
    registries::UNPORTED
}

/// Перенесено ли событие этого типа. Тип без своей ветки JS применяет только
/// общими шагами — он перенесён по построению.
pub fn is_ported(event_type: &str) -> bool {
    !unported_event_types().any(|kind| kind == event_type)
}

/// Применить событие: ветка типа и общие шаги после неё. Неперенесённая ветка
/// пропускается (как раньше), общие шаги идут всегда.
pub fn apply_event(state: &mut Value, event: &Event) {
    let _ = apply_event_checked(state, event);
}

/// То же, но сообщает, что ветка события ещё не перенесена (`UNPORTED`).
/// Ошибки неперенесённых реестров не сообщаются: шаги реестров идут на
/// каждом событии. Отказ перенесённого реестра (где JS бросает) сообщается и
/// обрывает общие шаги после него.
pub fn apply_event_checked(state: &mut Value, event: &Event) -> Reduced {
    crate::witnesses::reduce(state, event);
    if let Some(replaced) = world::replace_state(state, event) {
        return replaced;
    }
    if matches!(event.event_type.as_str(), "MerchantPurchaseCompleted" | "MerchantSaleCompleted" | "MerchantBargainResolved") {
        let opening = &event.payload["merchant_opening"];
        let shop = &opening["merchant"];
        if opening["version"] == 1 && shop["id"].is_string() && shop["id"] == event.payload["merchant_id"] {
            let merchants = sk_core::js::array_mut(state, "merchants");
            if !merchants.iter().any(|entry| entry["id"] == shop["id"]) {
                merchants.push(shop.clone());
            }
        }
    }
    crate::bestiary::observe(state, event);
    let burning = scene::burning_objects(state,event);
    let branch = match handler(&event.event_type) {
        Some(apply) => apply(state, event),
        None if matches!(event.event_type.as_str(), crate::spells::illusions::CREATED | crate::spells::illusions::CHANGED | crate::spells::illusions::EXAMINED) => {
            crate::spells::illusions::apply(state, event);
            Ok(())
        }
        // События Rust без метки JS: своя ветка, если она есть.
        None if matches!(event.event_type.as_str(), "WorldConversationRecorded" | "MemoryDescriptionStarted" | "MemoryDescriptionEnded" | "MemoryModified" | "MemoryRestored") => {
            crate::spells::modify_memory::apply(state, event);
            Ok(())
        }
        None if event.event_type == "ResidentDamaged" => { crate::geometry::stormberg::residents::vitals::apply(state,event); Ok(()) }
        None if matches!(event.event_type.as_str(), crate::resolve::world_assault::START | crate::resolve::world_assault::FINISH) => {
            crate::resolve::world_assault::apply(state, event);
            Ok(())
        }
        None if matches!(event.event_type.as_str(), crate::resolve::road_fight::START | crate::resolve::road_fight::FINISH) => crate::resolve::road_fight::apply(state, event),
        None if event.event_type == crate::resolve::road_events::EVENT => {
            crate::resolve::road_events::apply(state, event);
            Ok(())
        }
        None if event.event_type == crate::resolve::city_jobs::EVENT => {
            crate::resolve::city_jobs::apply(state, event);
            Ok(())
        }
        None if event.event_type == crate::resolve::alarm::EVENT => crate::resolve::alarm::apply(state, event),
        None if matches!(event.event_type.as_str(), crate::resolve::bandit_camp::ENTER | crate::resolve::bandit_camp::LEAVE) => crate::resolve::bandit_camp::apply(state, event),
        None if event.event_type == crate::resolve::spell::minds::EVENT => { crate::resolve::spell::minds::apply(state,event); Ok(()) }
        None if event.event_type == crate::resolve::fountain::EVENT => {
            crate::resolve::fountain::apply(state, event);
            Ok(())
        }
        None if matches!(event.event_type.as_str(), crate::resolve::errands::EVENT | crate::resolve::errands::ENTRY_EVENT) => {
            crate::resolve::errands::apply(state, event);
            Ok(())
        }
        None if event.event_type == "CrownCustodyChanged" => turns::crown_custody_changed(state, event),
        None if event.event_type == sk_society::law_and_order::JUSTICE_EVENT => {
            if event.payload["schema_version"] == 1
                && event.payload["policy_id"] == sk_society::law_and_order::JUSTICE_POLICY_ID
                && event.payload["actor_id"].as_str() == event.actor_id.as_deref()
                && event.payload["success"] == true
                && matches!(event.payload["resolution"].as_str(), Some("fine" | "bribe"))
            {
                social::set_hero_currency(state, event);
            }
            Ok(())
        }
        None if event.event_type == "ActorWalkAdjusted" => scene::actor_walk_adjusted(state, event),
        None if event.event_type == crate::terrain_marks::EVENT_TYPE => {
            crate::terrain_marks::apply_marked(state, event);
            Ok(())
        }
        None if crate::bestiary::private_event(&event.event_type) => crate::bestiary::apply(state, event),
        None if event.event_type == crate::custom_images::EVENT_TYPE => {
            crate::custom_images::apply_set(state, event);
            Ok(())
        }
        None if event.event_type == crate::scenario_map::EVENT_TYPE => {
            crate::scenario_map::apply_revealed(state, event);
            Ok(())
        }
        None => free_action::handler(&event.event_type).map_or(Ok(()), |apply| apply(state, event)),
    };
    match event.event_type.as_str() {
        "TurnStarted" if state["world_assault"].is_object() => crate::resolve::world_assault::spend_opening(state, event),
        "EncounterCreated" if state["road_fight"].is_object() => crate::resolve::road_fight::restore_enemy_points(state),
        "ActorMoved" | "NpcMoved" => crate::geometry::walk::center_obstructed(state, false),
        "DoorStateChanged" | "DoorBarricaded" => crate::geometry::walk::center_obstructed(state, true),
        _ => {}
    }
    if !burning.is_empty() { scene::finish_object_fires(state,&burning)?; }
    crate::resolve::seating::apply(state, event);
    crate::resolve::world_turns::apply(state, event);
    crate::scene_maps::remember_current_scene_map(state);
    let event_json = serde_json::to_value(event).unwrap_or(Value::Null);
    if let Err(error) = registries::apply_registries(state, &event_json) {
        // Отказ перенесённого реестра — там, где JS бросает: событие дальше
        // не идёт (версия состояния и ход не трогаются).
        if error.code != crate::pause::UNPORTED && branch.is_ok() {
            return Err(error);
        }
    }
    let next_version = event
        .extra
        .get("state_version_after")
        .filter(|value| sk_core::js::is_safe_integer(Some(value)))
        .map(|value| safe_int(Some(value), 0))
        .unwrap_or_else(|| sk_core::game::state_version(state) + 1);
    state["state_version"] = Value::from(next_version);
    crate::turn_economy::synchronize_tactical_turn(state);
    crate::geometry::stormberg::residents::conversation::apply(state, event);
    branch
}

/// Выбросить производные поля героя — как делает запись корпуса.
pub fn strip_derived(state: &mut Value) {
    if let Some(players) = state.get_mut("players").and_then(Value::as_array_mut) {
        for player in players {
            if let Some(map) = player.as_object_mut() {
                for field in ["combatSpells", "combatActions", "characterSheet", "inventoryLoad"] {
                    map.shift_remove(field);
                }
            }
        }
    }
}

/// Общие поля записи боевого журнала: ход сцены
/// (`safeInteger(state.scene?.turn, combat.round)`) и раунд.
pub(crate) fn scene_turn_and_round(state: &Value) -> (Value, Value) {
    let round = sk_core::game::combat(state).get("round").cloned();
    let scene_turn = crate::core::safe_integer_or(state.get("scene").and_then(|scene| scene.get("turn")), round.as_ref());
    (scene_turn, round.unwrap_or(Value::Null))
}

/// Цель события: первая из `target_ids`, иначе действующее лицо
/// (`uniqueStrings(event.target_ids)[0] ?? event.actor_id`).
pub(crate) fn target_of(event: &Event) -> String {
    let unique = crate::core::unique_string_list(&event.target_ids);
    unique.into_iter().next().unwrap_or_else(|| event.actor_id.clone().unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn table_has_every_js_label_once() {
        let labels: Vec<&str> = js_reducer_labels().collect();
        assert_eq!(labels.len(), 190);
        let all: std::collections::HashSet<&str> = table::BRANCHES.iter().map(|(label, _)| *label).collect();
        assert_eq!(all.len(), table::BRANCHES.len(), "метки общей таблицы не повторяются");
        assert_eq!(all.len(), labels.len() + table::RUST_ONLY_LABELS.len());
        for &label in table::RUST_ONLY_LABELS {
            assert!(handler(label).is_some(), "нет обработчика Rust для {label}");
            assert!(!labels.contains(&label), "{label} попал в контракт JS");
        }
        assert!(labels.contains(&"MerchantEconomyClockAdvanced"));
        for kind in unported_event_types() {
            assert!(labels.contains(&kind) || matches!(kind, "LegacyStateImported" | "CampaignRewound"), "{kind} — метка JS");
        }
    }

    #[test]
    fn stubs_answer_unported_and_ported_branches_do_not() {
        let state: Value = serde_json::json!({
            "players": [], "actors": [], "enemies": [], "state_version": 0, "battleLog": [], "mapFeedback": [], "economyLog": [],
            "scene": { "turn": 0 }, "mechanics": { "combat": { "active": false, "round": 0, "initiative": [], "active_index": -1, "action_economy": {} },
                "conditions": {}, "resources": {}, "death": { "heroes": {}, "saving_throws": {} }, "concentration": {}, "positions": {} },
        });
        let unported: Vec<&str> = unported_event_types().collect();
        for (label, apply) in table::BRANCHES {
            let mut copy = state.clone();
            let event = Event { event_type: label.to_string(), payload: serde_json::json!({}), ..Event::default() };
            let result = apply(&mut copy, &event);
            let stub = matches!(&result, Err(error) if error.code == crate::pause::UNPORTED);
            assert_eq!(stub, unported.contains(label), "{label}: заглушка ⇔ метка в UNPORTED");
            assert_eq!(is_ported(label), !stub, "{label}");
        }
    }
}
