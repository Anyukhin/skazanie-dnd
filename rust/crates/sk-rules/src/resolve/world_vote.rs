//! Единогласие на первое нападение в мирной сцене. Карточка не сообщает
//! имён, координат, числа жителей или сведений о скрытых противниках.
use super::Resolve;
use crate::context::Context;
use crate::core::{command_with, event_from};
use crate::pause::{rule, Flow, Interrupt};
use serde_json::{json, Value};
use sk_core::{game, js};
use sk_memory::party_decision::{
    resolve_party_vote, scenario_hostility_approved, scenario_hostility_opened_event,
};

pub(super) const MARKER: &str = "world-assault";

/// Только намерение игрока. Состав целей, профиль, урон и координаты
/// оружейного удара при исполнении снова определяет движок.
fn intent(c: &Value) -> Option<Value> {
    let mut result = json!({"actor_id":c["actor_id"],"command_type":c["command_type"]});
    let keys: &[&str] = match c["command_type"].as_str()? {
        "PickpocketNpc" if c["npc_id"].is_string() => &["npc_id"],
        "MakeAttack" if c["resident_id"].is_string() => {
            &["resident_id", "item_id", "attack_ability", "attack_mode"]
        }
        "CastSpell"
            if c["world_to"].is_object()
                && crate::geometry::stormberg::magic::valid_world_point(&c["world_to"]) =>
        {
            &[
                "world_to",
                "spell_id",
                "slot_level",
                "casting_resource",
                "spell_option",
            ]
        }
        "CastSpell"
            if c["to"]["x"].is_number()
                && c["to"]["y"].is_number()
                && c["world_to"].is_null()
                && matches!(
                    c["spell_id"].as_str(),
                    Some("fireball" | "shatter" | "circle-of-death")
                ) =>
        {
            if c.get("combat_point").is_some() && crate::areas::aim::point(c).is_none() {
                return None;
            }
            &[
                "to",
                "combat_point",
                "spell_id",
                "slot_level",
                "casting_resource",
                "spell_option",
            ]
        }
        _ => return None,
    };
    for key in keys {
        if !c[*key].is_null() {
            result[*key] = c[*key].clone();
        }
    }
    Some(result)
}

fn targets(r: &Resolve<'_>, people: &[Value], actors: &[Value]) -> Value {
    let ids = |list: &[Value]| {
        let mut ids: Vec<_> = list.iter().map(game::actor_id).collect();
        ids.sort();
        ids
    };
    // Подтверждение не разрешает незаметно заменить источник ячейки или метамагию.
    let mut snapshot = json!({"residents":ids(people),"actors":ids(actors)});
    if r.command["command_type"] == "CastSpell" {
        snapshot["resource"] = r.command["spell_slot_resource"].clone();
        let caster = js::s(r.command.get("actor_id"));
        let mut metamagic: Vec<_> = game::conditions(&r.state, &caster)
            .iter()
            .map(game::condition_id)
            .filter(|id| id.starts_with("metamagic-"))
            .collect();
        metamagic.sort();
        snapshot["metamagic"] = json!(metamagic);
    }
    snapshot
}

fn battlefield(state: &Value) -> Value {
    if !game::combat_active(state) {
        return Value::Null;
    }
    json!({"assault":state["world_assault"]["site"],"road":state["road_fight"]["site"],
        "round":game::combat(state)["round"],"index":game::combat(state)["active_index"]})
}

pub(super) fn request(
    r: &mut Resolve<'_>,
    people: &[Value],
    actors: &[Value],
) -> Result<bool, Interrupt> {
    if let Some(approved) = r.context.get("worldAssaultApproval") {
        if approved != &targets(r, people, actors) || people.is_empty() {
            return Err(rule(
                "Состав целей изменился.",
                "WORLD_ASSAULT_TARGET_CHANGED",
            ));
        }
        return Ok(false);
    }
    if people.is_empty()
        || people
            .iter()
            .all(|p| game::is_enemy_actor(&r.state, &game::actor_id(p)))
    {
        return Ok(false);
    }
    // Снимок составляет сервер по привязкам к аккаунтам. Свободные места и
    // герои одного владельца не превращаются в дополнительные голоса.
    let Some(voters) = r
        .context
        .get("scenarioHostilityVoters")
        .filter(|v| v.is_object())
    else {
        if game::combat_active(&r.state)
            && crate::npc_item_events::party_member_ids(&r.state).len() > 1
        {
            return Err(rule(
                "Для удара по новым мирным целям нужен состав голосующих.",
                "WORLD_ASSAULT_VOTERS_REQUIRED",
            ));
        }
        return Ok(false);
    };
    // Ведущий может управлять героем в бою. Разрешение на вред новым
    // мирным целям и автоматический первый голос принадлежат владельцу.
    if let Some(allowed) = voters.get("initiatorHeroIds") {
        if !allowed.as_array().is_some_and(|ids| ids.contains(&r.command["actor_id"])) {
            return Err(rule("Напасть может только владелец героя.", "ACTOR_FORBIDDEN"));
        }
    }
    if !voters["eligibleHeroIds"]
        .as_array()
        .is_some_and(|ids| ids.contains(&r.command["actor_id"]))
    {
        return Err(rule("Инициатор не входит в отряд.", "ACTOR_FORBIDDEN"));
    }
    if voters["eligibleVoterIds"]
        .as_array()
        .is_some_and(|ids| ids.len() == 1)
    {
        return Ok(false);
    }
    if r.context.truthy("readiedRelease") || r.context.truthy("additionalBeam") {
        return Err(rule(
            "Подготовленное заклинание не может задеть новых мирных жителей без согласия отряда.",
            "WORLD_ASSAULT_REQUIRES_VOTE",
        ));
    }
    let command = intent(&r.command)
        .ok_or_else(|| rule::<Interrupt>("Нужна новая заявка.", "INVALID_WORLD_ATTACK"))?;
    let mut opened =
        scenario_hostility_opened_event(&r.state, &r.command, &r.context.json(), MARKER)
            .map_err(|e| Interrupt::Rule(e.into()))?;
    let payload = &mut opened["payload"];
    let id = payload["interaction"]["id"].clone();
    let friendly = actors
        .iter()
        .any(|a| game::player_actor(&r.state, &game::actor_id(a)).is_some());
    payload["interaction"]["title"] = json!(if command["command_type"] == "CastSpell" {
        "Задеть мирных жителей заклинанием?"
    } else {
        "Атаковать мирного жителя?"
    });
    payload["interaction"]["description"] = json!(if friendly {
        "В область заклинания попадают герои отряда. Соглашаясь, вы разрешаете урон и возможную гибель своего героя и мирных жителей. Решение требует согласия всех игроков."
    } else {
        "Нападение может привести к гибели мирных жителей и бою для всего отряда. Нужно согласие каждого игрока."
    });
    if command["command_type"] == "PickpocketNpc" {
        payload["interaction"]["title"] = json!("Обчистить карман жителя?");
        payload["interaction"]["description"] = json!("Если кражу заметят, пострадавший и очевидцы сообщат страже. Вора объявят в розыск. Нужно согласие каждого игрока.");
        for option in payload["interaction"]["options"].as_array_mut().into_iter().flatten() {
            option["label"] = json!(if option["id"] == "accept" { "Разрешить попытку" } else { "Отказаться" });
        }
    }
    payload["request_command_type"] = r.command["command_type"].clone();
    payload["request_fingerprint"] = r.command["request_fingerprint"].clone();
    payload["world_assault_request"] = json!({"schema_version":1,"interaction_id":id,"command":command,
        "resident_time_ms":r.context.get("residentTimeMs").or_else(||r.context.get("scenarioTreatyNow")),
        "location_id":r.state["scene"]["location_id"],"battlefield":battlefield(&r.state),"targets":targets(r,people,actors)});
    let vote = json!({"interactionId":id,"heroId":r.command["actor_id"],"optionId":"accept","eligibleHeroIds":voters["eligibleHeroIds"]});
    r.events.push(opened);
    let result =
        resolve_party_vote(&r.project_events()?, &vote).map_err(|e| Interrupt::Rule(e.into()))?;
    r.events
        .extend(result["events"].as_array().into_iter().flatten().cloned());
    Ok(true)
}

fn approved_input(r: &Resolve<'_>) -> Option<Value> {
    let state = &r.state;
    let decision = &state["agentInteraction"];
    let saved = &state["world_assault_request"];
    let voters = r.context.get("scenarioHostilityVoters")?;
    let command = intent(&saved["command"])?;
    if saved["schema_version"] != 1
        || saved["interaction_id"] != decision["id"]
        || saved["location_id"] != state["scene"]["location_id"]
        || saved["battlefield"] != battlefield(state)
        || command["actor_id"] != decision["scenarioHostility"]["actorId"]
        || command != saved["command"]
        || !voters["voterByHeroId"].is_object()
        || voters["voterByHeroId"] != decision["voterByActorId"]
        || !saved["targets"]["residents"]
            .as_array()
            .is_some_and(|ids| !ids.is_empty())
    {
        return None;
    }
    Some(command)
}

pub(super) fn finish(r: &mut Resolve<'_>) -> Flow {
    let decision = &r.state["agentInteraction"];
    let accepted = scenario_hostility_approved(decision);
    let source = command_with(&r.command, "visibility", json!("party"));
    let mut payload =
        json!({"interaction_id":decision["id"],"resolved_option_id":decision["resolvedOptionId"]});
    if r.state["world_assault_request"]["command"]["command_type"] == "PickpocketNpc" {
        payload["request_command_type"] = json!("PickpocketNpc");
    }
    r.events.push(event_from(
        &source,
        "PartyDecisionConsumed",
        Some(payload),
        decision.get("eligibleActorIds"),
    ));
    if !accepted {
        return Ok(());
    }
    if let Some(mut input) = approved_input(r) {
        // Голосование закрыто до новой проверки мирной сцены. Передаём
        // только серверное разрешение на конкретный набор целей.
        let state = r.project_events()?;
        input["command_id"] = json!(format!("{}:street", js::s(r.command.get("command_id"))));
        input["campaign_id"] = r.command["campaign_id"].clone();
        input["server_authoritative"] = json!(true);
        let context = Context::from_json(
            &json!({"__resolve_depth":r.depth+1,"allowedActorIds":[input["actor_id"]],
            "serverAuthoritativeCombat":true,"worldAssaultApproval":r.state["world_assault_request"]["targets"],
            "residentTimeMs":r.state["world_assault_request"]["resident_time_ms"]}),
        );
        // Как и у согласия на заклинание, анимация патруля не меняет момент заявки.
        let _clock = crate::geometry::stormberg::residents::command_clock(&context);
        match super::resume::resolve_pending(
            r,
            &input,
            &state,
            super::resume::PendingDice::Direct,
            &context,
        ) {
            Ok(result) => {
                r.absorb(&result);
                r.nested_consequences_resolved = true;
                return Ok(());
            }
            Err(Interrupt::Rule(_)) => {}
            Err(other) => return Err(other),
        }
    }
    r.events[0]["payload"]["unavailable"] =
        json!("Обстоятельства изменились. Подайте новую заявку.");
    Ok(())
}

/// Продолжение берём исключительно из окна редьюсера. Ответ клиента
/// не может подложить разрешение или изменить исходную точку удара.
pub(super) fn continuation(state: &Value, command: &Value, context: &Context) -> Option<Context> {
    let window = &game::combat(state)["reaction_window"];
    let pending = window
        .get("pending_command")
        .filter(|p| p.is_object())
        .or_else(|| window.get("pending_spell_command"))?;
    let saved = pending.get("world_assault_request")?;
    if saved["schema_version"] != 1
        || !command["command_id"].is_string()
        || pending["command_id"] != command["command_id"]
        || intent(command)? != intent(pending)?
    {
        return None;
    }
    Some(
        context
            .with("worldAssaultApproval", saved["targets"].clone())
            .with("residentTimeMs", saved["resident_time_ms"].clone()),
    )
}

pub(super) fn retain(event: &mut Value, command: &Value, context: &Context) {
    let Some(targets) = context.get("worldAssaultApproval") else {
        return;
    };
    if event["event_type"] != "ReactionWindowOpened" {
        return;
    }
    for key in ["pending_spell_command", "pending_command"] {
        let Some(pending) = event["payload"].get_mut(key).filter(|v| v.is_object()) else {
            continue;
        };
        if pending["command_id"] == command["command_id"]
            && pending["actor_id"] == command["actor_id"]
            && pending["command_type"] == "CastSpell"
        {
            pending["world_assault_request"] = json!({"schema_version":1,"targets":targets,"resident_time_ms":context.get("residentTimeMs")});
        }
    }
}
