//! Ветка `SetCustomImage` — своя картинка героя или предмета (этап В5 плана,
//! модуль правила — [`crate::custom_images`]). Ветки JS у неё нет. Бросков
//! нет, событие одно — replay сходится.

use serde_json::json;
use sk_core::js;

use super::society::with_visibility;
use super::Resolve;
use crate::core::event_from;
use crate::custom_images::{event_payload, EVENT_TYPE};
use crate::pause::Flow;

/// `CustomImageSet` по проверенной команде: картинку видит весь отряд, как
/// и самого героя.
pub fn set_custom_image(r: &mut Resolve<'_>) -> Flow {
    let hero_id = js::s(r.command.get("hero_id"));
    let party = with_visibility(&r.command, "party");
    let event = event_from(&party, EVENT_TYPE, Some(event_payload(&r.command)), Some(&json!([hero_id])));
    r.events.push(event);
    Ok(())
}
