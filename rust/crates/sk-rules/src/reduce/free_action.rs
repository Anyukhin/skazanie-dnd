//! Ветки событий Rust без метки JS, порождённых исходом свободного действия
//! (`resolve::society::free_action`). В таблицу меток JS (`table.rs`) они не
//! входят: `js_reducer_labels` остаётся списком `switch` JS.
//!
//! - `SceneThingPocketed` (решение владельца Р19): украденная со сцены вещь
//!   уходит с карты у всех. Предметы `removed_prop_ids` снимаются с тактической
//!   карты, у `marked_prop_ids` взаимодействие получает отметку `pocketed`
//!   (её читает `sk_scenario::campaign_scenario::scene_prop_pocketed`: улику
//!   больше не найти осмотром на месте). Старые журналы этого события не
//!   содержат и применяются как раньше.

use serde_json::Value;
use sk_core::{js, Event};
use sk_society::free_action_outcome::POCKETED_EVENT_TYPE;
use sk_tactical::combat_bounds::{ensure_scene_tactical_map, write_scene_tactical_map};

use super::{Handler, Reduced};
use crate::scene::objects::update_scene_object_interaction;
use crate::scene::placement::map_error;

/// Ветка Rust-события этого модуля, если тип — его.
pub(super) fn handler(event_type: &str) -> Option<Handler> {
    (event_type == POCKETED_EVENT_TYPE).then_some(scene_thing_pocketed as Handler)
}

fn ids(payload: &Value, key: &str) -> Vec<String> {
    payload.get(key).and_then(Value::as_array).into_iter().flatten().map(|id| js::s(Some(id))).filter(|id| !id.is_empty()).collect()
}

fn scene_thing_pocketed(state: &mut Value, event: &Event) -> Reduced {
    let marked = ids(&event.payload, "marked_prop_ids");
    let removed = ids(&event.payload, "removed_prop_ids");
    for prop_id in &marked {
        update_scene_object_interaction(state, prop_id, |mut record| {
            record.insert("state".into(), Value::String(sk_scenario::campaign_scenario::POCKETED_PROP_STATE.into()));
            record.insert("taken".into(), Value::Bool(true));
            record
        });
    }
    if removed.is_empty() {
        return Ok(());
    }
    let Some(mut map) = ensure_scene_tactical_map(state).map_err(map_error)? else { return Ok(()) };
    let before = map.props.len();
    map.props.retain(|prop| !removed.contains(&prop.id));
    if map.props.len() != before {
        write_scene_tactical_map(state, &map).map_err(map_error)?;
    }
    Ok(())
}
