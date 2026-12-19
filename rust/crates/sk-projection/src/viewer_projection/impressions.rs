//! Только впечатления выбранного героя. Координаты дополнительно сверяются
//! с уже отфильтрованной картой зрителя, включая отдельные сцены разговора.
use super::{public_point, public_spell_aim, scene_revealed_keys, R};
use serde_json::{json, Value};
use sk_rules::spells::illusions as images;

pub(super) fn project(room: &mut Value, state: &Value, actor: &Value) -> R<()> {
    if let Some(fields) = room.as_object_mut() {
        fields.shift_remove(images::KEY);
    }
    if !state[images::KEY].is_array() {
        return Ok(());
    }
    // Чужая концентрация отмечена, но служебное имя эффекта выдаёт природу образа.
    if let Some(focus) = room
        .pointer_mut("/mechanics/concentration")
        .and_then(Value::as_object_mut)
    {
        for (owner, entry) in focus {
            if actor.as_str() != Some(owner.as_str())
                && entry["effect_id"]
                    .as_str()
                    .and_then(|id| id.split_once(':'))
                    .is_some_and(|(id, _)| images::applies(id))
            {
                *entry = json!({});
            }
        }
    }
    let Some(actor) = actor.as_str().filter(|a| !a.is_empty()) else {
        return Ok(());
    };
    let cells = scene_revealed_keys(room.get("scene"))?;
    let mut impressions = vec![];
    for e in images::observed(state, actor) {
        let Some(p) = public_point(e.get("to")).filter(|p| cells.contains(&p.key())) else {
            continue;
        };
        let (label, detail) = match e["form"].as_str() {
            Some("knight") => ("Рыцарь", "Звенит кольчуга, пахнет смазанной кожей."),
            Some("chest") => ("Сундук", "Пахнет кедром, тихо скрипит крышка."),
            Some("barrel") => ("Бочка", "Слышен плеск, пахнет терпким вином."),
            Some("footsteps") => ("Звук шагов", ""),
            Some("bell") => ("Звон колокола", ""),
            _ => continue,
        };
        let mut v = json!({"id":e["id"],"form":e["form"],"label":label,"point":p.to_value(),
            "recognized":images::recognized(e,actor),"actions":images::actions(state,actor,e)});
        if let Some(aim) = public_spell_aim(e.get("combat_point"), p) {
            v["combat_point"] = aim;
        }
        if e["spell_id"] == "major-image" {
            v["detail"] = json!(detail);
        }
        let check = &e["checks"][actor];
        if check["total"].is_number() {
            v["check"] = json!({"total":check["total"],"success":check["success"]});
        }
        impressions.push(v);
    }
    if !impressions.is_empty() {
        room["scene"]["impressions"] = json!(impressions);
    }
    Ok(())
}

pub(super) fn private_event(event: &Value, actor: &Value) -> bool {
    let payload = &event["payload"];
    if matches!(
        event["event_type"].as_str(),
        Some(images::CREATED | images::CHANGED | images::EXAMINED)
    ) {
        return true;
    }
    &event["actor_id"] != actor
        && (payload["spell_id"].as_str().is_some_and(images::applies)
            || payload["action_id"]
                .as_str()
                .is_some_and(|id| id.starts_with("observe-"))
            || payload["effect_id"]
                .as_str()
                .and_then(|id| id.split_once(':'))
                .is_some_and(|(id, _)| images::applies(id)))
}
