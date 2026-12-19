//! Переход на границе локации. Назначение определяет проверенная геометрия,
//! маршрут и цену пути — открытые дороги текущей партии.
use super::{api, Resolve};
use crate::context::Context;
use crate::pause::{rule, Interrupt};
use serde_json::{json, Value};
use sk_story::campaign_loop_policy::checked_world_route_minutes;
use std::collections::{HashSet, VecDeque};

fn route(state: &Value, target: &str) -> Option<(Vec<Value>, i64)> {
    let map = &state["worldMap"];
    let origin = map["currentLocationId"].as_str()?;
    let edges = map["routes"].as_array()?;
    let mut seen = HashSet::from([origin]);
    let mut queue = VecDeque::from([(origin, vec![json!(origin)])]);
    while let Some((here, path)) = queue.pop_front() {
        for edge in edges {
            let (Some(a), Some(b)) = (edge["from"].as_str(), edge["to"].as_str()) else {
                continue;
            };
            let next = if a == here {
                b
            } else if b == here {
                a
            } else {
                continue;
            };
            if seen.contains(next) {
                continue;
            }
            let mut ids = path.clone();
            ids.push(json!(next));
            let Some(minutes) = checked_world_route_minutes(state, &ids, next) else {
                continue;
            };
            if next == target {
                return Some((ids, minutes));
            }
            seen.insert(next);
            queue.push_back((next, ids));
        }
    }
    None
}

pub(super) fn enter(r: &mut Resolve<'_>, world: &Value, actor_id: &str) -> Result<bool, Interrupt> {
    let unavailable = || {
        rule::<Interrupt>(
            "Путь к выбранной точке сейчас закрыт",
            "PARTY_TRAVEL_UNAVAILABLE",
        )
    };
    let target = world["location_id"].as_str().ok_or_else(unavailable)?;
    if target == crate::scene_maps::scene_location_id(&r.state) {
        return Ok(true);
    }
    crate::validate::assert_scene_change_available(&r.state).map_err(Interrupt::Rule)?;
    let party = crate::scene::placement::scene_advance_party_ids(&r.state);
    if !party.iter().any(|id| id == actor_id) {
        return Err(rule("Инициатор не входит в отряд", "ACTOR_FORBIDDEN"));
    }
    if r.state["agentInteraction"].is_object() {
        return Err(rule(
            "Сначала завершите текущее решение отряда.",
            "PARTY_DECISION_CONFLICT",
        ));
    }
    let (path, minutes) = route(&r.state, target).ok_or_else(unavailable)?;
    let location = sk_geometry::world_map::world_location_by_id(r.state.get("worldMap"), target)
        .and_then(|node| node["name"].as_str())
        .ok_or_else(unavailable)?;
    // Для единственного героя сам шаг выражает согласие. Голос проходит
    // обычную проверку кворума и потребляется тем же событием перехода.
    let id = format!(
        "walk-{}",
        &sk_core::hash::sha256_hex(r.command["command_id"].to_string())[..24]
    );
    if party.len() > 1 {
        let mut roster = r.context.get("worldTravelVoters").filter(|v| v.is_object()).cloned()
            .unwrap_or_else(|| json!({"eligibleHeroIds":party}));
        if !roster["eligibleHeroIds"].as_array().is_some_and(|ids| ids.contains(&json!(actor_id))) {
            return Err(rule("Инициатор не входит в отряд", "ACTOR_FORBIDDEN"));
        }
        roster["policy"] = sk_memory::party_decision::unanimous_decision_policy(r.state.get("partyDecisionPolicy"));
        let card = json!({
            "id":id, "type":"vote", "title":format!("Продолжить путь? — {location}"),
            "description":"Весь отряд перейдёт вместе, если каждый согласится.",
            "destinationLocationId":target,
            "worldTravel":{"schemaVersion":1,"actorId":actor_id,"point":world},
            "options":[{"id":"accept","label":format!("Идём в {location}")},{"id":"decline","label":"Остаёмся здесь"}]
        });
        let mut event = sk_memory::party_decision::party_decision_opened_event(
            &card, Some(&json!(actor_id)), &roster,
        ).map_err(|error| Interrupt::Rule(error.into()))?;
        event["payload"]["request_command_type"] = r.command["command_type"].clone();
        event["payload"]["request_fingerprint"] = r.command["request_fingerprint"].clone();
        r.events.push(event);
        return Ok(false);
    }
    let card = json!({
        "id":id, "type":"vote", "title":"Продолжить путь", "destinationLocationId":target,
        "options":[{"id":"continue","label":format!("Перейти в {location}")}]
    });
    let roster = json!({"eligibleHeroIds":party,"policy":r.state["partyDecisionPolicy"]});
    let opened = sk_memory::party_decision::party_decision_opened_event(
        &card,
        Some(&json!(actor_id)),
        &roster,
    )
    .map_err(|error| Interrupt::Rule(error.into()))?;
    let location = location.to_owned();
    r.events.push(opened);
    let vote =
        json!({"interactionId":id,"heroId":actor_id,"optionId":"continue","eligibleHeroIds":party});
    let result = sk_memory::party_decision::resolve_party_vote(&r.project_events()?, &vote)
        .map_err(|error| Interrupt::Rule(error.into()))?;
    if result["resolvedOptionId"] != "continue" {
        return Err(rule(
            "Нужно подтверждение перехода отрядом.",
            "PARTY_DECISION_REQUIRED",
        ));
    }
    r.events
        .extend(result["events"].as_array().into_iter().flatten().cloned());
    // В системные команды не копируем ни аргументы сцены, ни контекст клиента.
    let context = Context::from_json(&json!({"isDirector":true, "__resolve_depth":r.depth+1}));
    let commands = [
        json!({"command_type":"AdvanceTime","amount":minutes,"unit":"minute","server_authoritative":true}),
        json!({"command_type":"AdvanceScene","party_decision":{"interaction_id":id,"resolved_option_id":"continue"},"scene_args":{"location":location,"location_id":target,"travel_route":path}}),
    ];
    for mut command in commands {
        command["command_id"] = r.command["command_id"].clone();
        let state = r.project_events()?;
        let result =
            api::resolve_command_inner(&command, &state, &mut r.dice, &context, &mut *r.uuid)?;
        r.events.extend(result.events);
        r.rolls.extend(result.rolls);
    }
    r.nested_consequences_resolved = true;
    Ok(true)
}
