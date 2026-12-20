//! Поражение в тронном зале. Суд и побег — авторские последствия
//! нападения, а не новые варианты исхода спасбросков от смерти.
use serde_json::{json, Value};
use sk_core::{game, js};
use sk_memory::party_decision::{party_decision_opened_event, unanimous_decision_policy, unanimously_approved};
use sk_scenario::protected_npcs::{ares_unavailable, astohan_adventure, investigation_objective, ARES_ID};

use super::Resolve;
use crate::checks::skills::skill_proficiency_bonus;
use crate::command::rules::rule_ids;
use crate::core::{ability_modifier, command_with, command_with_rules, event_from};
use crate::dice_record::RulesDice;
use crate::pause::{rule, Flow, Interrupt, Step};
use crate::targets::{death_save_tracker, is_dead_hero};
use crate::validate::Validation;

pub const PROPOSE: &str = "ProposeCrownTrial";
pub const DECIDE: &str = "ResolveCrownTrialDecision";
const RULE: &str = "skazanie:stormberg-custody-v1";

fn defeat(state: &Value) -> bool {
    let encounter = &state["mechanics"]["encounter"];
    encounter["outcome"] == "party_incapacitated" && encounter["status"] == "ended"
        && encounter["id"].is_string() && !game::combat_active(state)
        && state["scene"]["location_id"] == "astohan-stormberg"
        && encounter["enemy_ids"].as_array().is_some_and(|ids| ids.iter().any(|id| id == ARES_ID))
        && astohan_adventure(state) && !ares_unavailable(state)
        // При штатном восстановлении после старого поражения победитель
        // получает fled и alive=false на боевой фишке, сохраняя свои ОЗ.
        && game::find_actor(state, ARES_ID).is_some_and(|king| game::is_living_actor(king)
            || (game::actor_hp(king) > 0 && crate::core::condition_ids_for(state, ARES_ID).contains("fled")))
}

fn survivors(state: &Value) -> Vec<&str> {
    state["partyMemberIds"].as_array().into_iter().flatten().filter_map(Value::as_str)
        .filter(|id| !is_dead_hero(state, id) && game::player_actor(state, id).is_some_and(|hero| {
            game::actor_hp(hero) > 0 || death_save_tracker(state, id).stable
        })).collect()
}

fn current(state: &Value) -> &Value {
    let trial = &state["mechanics"]["crown_trial"];
    if trial["encounter_id"] == state["mechanics"]["encounter"]["id"] { trial } else { &Value::Null }
}

pub fn held(state: &Value) -> bool {
    matches!(current(state)["status"].as_str(), Some("held" | "caught"))
}

fn custody(state: &Value) -> Value {
    json!({
        "schema_version": 1, "encounter_id": state["mechanics"]["encounter"]["id"],
        "status": "held", "survivors": survivors(state),
        "summary": "Стражники отнесли выживших в караульную под галереей. Лекарь перевязал раны. У решётки ждёт судья. «Свидетели видели, как вы напали на короля. Что скажете в свою защиту?»"
    })
}

/// В прежнем журнале нет события пленения. Продолжение только по инициативе
/// игроков и только пока последняя встреча — поражение в этом же зале.
pub fn legacy_offer(state: &Value) -> Option<Value> {
    if !current(state).is_null() || !defeat(state) || survivors(state).is_empty() {
        return None;
    }
    let last = state["battleLog"].as_array()?.iter().rev().find(|entry| matches!(entry["type"].as_str(), Some("combat-start" | "combat-end" | "encounter-ended")))?;
    if last["type"] != "encounter-ended" || last["encounterId"] != state["mechanics"]["encounter"]["id"] || last["reason"] != "party_incapacitated" {
        return None;
    }
    let mut offer = custody(state);
    offer["status"] = json!("offered");
    Some(offer)
}

fn changed(r: &mut Resolve<'_>, command: &Value, mut payload: Value) {
    super::city_justice::crown(&r.state, &mut payload);
    if payload["venue"] == "prison" && payload["status"] == "held" {
        payload["summary"] = json!("Стража отвела выживших в городскую тюрьму Штормберга. Лекарь перевязал раны. Можно выступить перед городским судом, отбыть срок или попытаться бежать.");
    }
    let mut source = command_with(command, "visibility", json!("party"));
    source["house_rule_id"] = json!(RULE);
    let mut event = event_from(&source, "CrownCustodyChanged", Some(payload), r.state.get("partyMemberIds"));
    event["event_schema_version"] = json!(1);
    r.events.push(event);
}

pub(super) fn capture(r: &mut Resolve<'_>) -> Flow {
    let after = r.project_events()?;
    if !defeat(&after) || crate::core::condition_ids_for(&after, ARES_ID).contains("fled") {
        return Ok(());
    }
    let living = survivors(&after);
    if !living.is_empty() && living.iter().all(|id| death_save_tracker(&after, id).stable
        && game::player_actor(&after, id).is_some_and(|hero| game::actor_hp(hero) == 0)) {
        changed(r, &r.command.clone(), custody(&after));
    }
    Ok(())
}

pub(crate) fn validate(v: &mut Validation<'_>) -> Step {
    let kind = v.command["command_type"].as_str().unwrap_or_default();
    if kind == DECIDE {
        let decision = &v.state["agentInteraction"];
        if !v.context.is_director() || decision["crownTrial"]["schemaVersion"] != 1
            || decision["status"] != "resolved" || !decision["id"].is_string() || decision["id"] != v.command["interaction_id"] {
            return Err(rule("Нужно решение отряда о судьбе пленников", "PARTY_DECISION_REQUIRED"));
        }
    } else if kind == PROPOSE {
        let actor = js::s(v.command.get("actor_id"));
        if (!held(v.state) && legacy_offer(v.state).is_none()) || !survivors(v.state).contains(&actor.as_str()) {
            return Err(rule("Сейчас этот герой не может выступить от имени пленников", "CROWN_TRIAL_UNAVAILABLE"));
        }
        let statement = v.command["statement"].as_str().unwrap_or_default().trim();
        match v.command["choice"].as_str() {
            Some("defend") if !statement.is_empty() && statement.encode_utf16().count() <= 240 => (),
            Some("escape") if statement.is_empty() && current(v.state)["status"] != "caught" => (),
            Some("serve") if statement.is_empty() => (),
            _ => return Err(rule("Выберите доступный путь. Для защиты нужна реплика длиной до 240 знаков.", "INVALID_CROWN_PLEA")),
        }
    } else {
        // Штатные стадии завершения встречи проводят стабилизацию, отдых
        // под надзором лекаря и уход победителя. Игроку они недоступны.
        let recovery = v.context.is_director() && matches!(kind, "RecordWorldFact" | "UpdateObjective" | "AddCondition" | "AdvanceTime" | "StartRest" | "CompleteRest");
        if held(v.state) && !recovery {
            return Err(rule("Отряд под стражей. Сначала решите, как ответить суду или выбраться.", "CROWN_CUSTODY"));
        }
        return Ok(());
    }
    v.command["house_rule_id"] = json!(RULE);
    Ok(())
}

pub(super) fn propose(r: &mut Resolve<'_>) -> Flow {
    if js::truthy(r.state.get("agentInteraction")) {
        return Err(rule("Сначала завершите текущее голосование", "PARTY_DECISION_CONFLICT"));
    }
    let actor = &r.command["actor_id"];
    let mut roster = r.context.get("crownTrialVoters").filter(|v| v.is_object()).cloned()
        .unwrap_or_else(|| json!({ "eligibleHeroIds": r.state["partyMemberIds"] }));
    if !roster["eligibleHeroIds"].as_array().is_some_and(|ids| ids.contains(actor)) {
        return Err(rule("Инициатор не входит в отряд", "ACTOR_FORBIDDEN"));
    }
    roster["policy"] = unanimous_decision_policy(r.state.get("partyDecisionPolicy"));
    let statement = js::s(r.command.get("statement")).trim().to_owned();
    let (title, label, detail) = match r.command["choice"].as_str() {
        Some("escape") => ("Ускользнуть при смене караула?", "Попытаться бежать", "Скрытность, СЛ 15. За час можно выбраться через служебный ход. Если вас поймают, останется суд.".to_string()),
        Some("serve") => ("Принять приговор?", "Отбыть срок", "Сутки под стражей, затем освобождение без проверки.".to_string()),
        _ => ("Выступить перед судом?", "Поддержать защиту", format!("«{statement}» Убеждение, СЛ 13. Суд может освободить отряд сразу или через сутки.")),
    };
    let digest = sk_core::hash::sha256_hex(js::s(r.command.get("command_id")).as_bytes());
    let card = json!({
        "id": format!("crown-trial-{}", &digest[..24]), "type": "vote", "createdAt": r.context.get("crownTrialNow"),
        "title": title, "description": detail,
        "options": [{"id":"decline","label":"Снять предложение"}, {"id":"accept","label":label}],
        "crownTrial": {"schemaVersion":1, "actorId":actor, "choice":r.command["choice"], "statement":statement,
            "encounterId":r.state["mechanics"]["encounter"]["id"]}
    });
    let event = party_decision_opened_event(&card, Some(actor), &roster).map_err(|error| Interrupt::Rule(error.into()))?;
    r.events.push(event);
    Ok(())
}

pub(super) fn decide(r: &mut Resolve<'_>) -> Flow {
    let decision = r.state["agentInteraction"].clone();
    let marker = &decision["crownTrial"];
    let actor_id = js::s(marker.get("actorId"));
    let mut command = command_with(&r.command, "visibility", json!("party"));
    r.events.push(event_from(&command, "PartyDecisionConsumed", Some(json!({
        "interaction_id": decision["id"], "resolved_option_id": decision["resolvedOptionId"]
    })), decision.get("eligibleActorIds")));
    if !unanimously_approved(&decision, "accept") || marker["encounterId"] != r.state["mechanics"]["encounter"]["id"]
        || (!held(&r.state) && legacy_offer(&r.state).is_none()) || !survivors(&r.state).contains(&actor_id.as_str()) {
        return Ok(());
    }
    command["actor_id"] = json!(actor_id);
    // В старом сохранении или после остановки между коммитами встречи
    // нулевые хиты восстанавливаются штатным правилом 1к4 часов.
    if survivors(&r.state).iter().any(|id| game::player_actor(&r.state, id).is_some_and(|hero| game::actor_hp(hero) == 0)) {
        r.append_world_time_consequences(&command, Some(&json!(240)), Some(&json!("minute")), Default::default())?;
    }
    let ready = r.project_events()?;
    let Some(hero) = game::player_actor(&ready, &actor_id).filter(|hero| game::actor_hp(hero) > 0 && !is_dead_hero(&ready, &actor_id)) else { return Ok(()) };
    let mut payload = custody(&ready);
    let city = survivors(&ready).iter().all(|hero|super::city_justice::arrived(&ready,hero));
    if city && marker["choice"] == "defend" {
        // Только после согласия отряда. Слушание и приговор входят в один коммит.
        let mut hearing = payload.clone();
        hearing["venue"] = json!("court");
        hearing["summary"] = json!("Стража проводила выживших из городской тюрьмы в зал суда Штормберга. Судья предоставил слово защите.");
        changed(r, &command, hearing);
    }
    payload["actor_id"] = json!(actor_id);
    payload["statement"] = marker["statement"].clone();
    let (status, minutes, summary) = if marker["choice"] == "serve" {
        ("served", 1440, "Суд зачёл время в караульной и назначил ещё сутки. Поутру следующего дня стража вернула вещи и открыла двери.")
    } else {
        let escape = marker["choice"] == "escape";
        if (escape && current(&ready)["status"] == "caught") || (!escape && marker["choice"] != "defend") { return Ok(()); }
        let (skill, ability, dc) = if escape { ("stealth", "dex", 15) } else { ("persuasion", "cha", 13) };
        let modifier = ability_modifier(hero["abilities"].get(ability)) as i64 + skill_proficiency_bonus(Some(hero), skill, Some(&ready));
        let roll = r.dice.roll_check(&json!({
            "actorId":actor_id, "visibility":"party", "purpose":format!("crown_trial:{skill}"), "difficulty":dc, "modifier":modifier
        }))?;
        command = command_with_rules(&command, &[rule_ids::ABILITY_CHECK]);
        r.rolls.push(roll.clone());
        payload["skill"] = json!(skill);
        payload["roll"] = roll.clone();
        match (escape, roll["success"] == true) {
            (true, true) => ("escaped", 60, "Когда зазвонил колокол, вы проскользнули за сменой караула и забрали вещи у выхода. Ход вывел в галерею. Корона по-прежнему считает вас врагами."),
            (true, false) => ("caught", 60, "Часовой заметил вас у служебного хода. Теперь у решётки двойной караул. Судья по-прежнему готов выслушать защиту."),
            (false, true) => ("released", 0, "«Я дам вам шанс доказать это делом». Судья велит открыть решётку и вернуть вещи. Вы свободны, но говорить от имени короны не вправе."),
            (false, false) => ("sentenced", 1440, "«Свидетели говорят другое». Судья оставил отряд под стражей ещё на сутки. Срок прошёл. Вещи вернули, дверь в галерею открыта."),
        }
    };
    let summary = if city {
        match status {
            "escaped" => "Смена караула прошла мимо. Вы выбрались через служебный ход за городской тюрьмой. Корона по-прежнему считает вас врагами.",
            "caught" => "Часовой заметил вас у служебного хода. Вас вернули в камеру городской тюрьмы. В суде ещё можно выступить в свою защиту.",
            "released" => "«Я дам вам шанс доказать это делом». Вам вернули вещи. Вы свободны и стоите на ступенях суда, но говорить от имени короны не вправе.",
            "sentenced" => "Суд назначил ещё сутки под стражей. Срок прошёл. Вещи вернули, ворота городской тюрьмы открыты.",
            "served" => "Суд зачёл время в камере и назначил ещё сутки. Поутру следующего дня вас выпустили за ворота городской тюрьмы.",
            _ => summary,
        }
    } else { summary };
    if minutes > 0 {
        r.append_world_time_consequences(&command, Some(&json!(minutes)), Some(&json!("minute")), Default::default())?;
    }
    payload["status"] = json!(status);
    payload["summary"] = json!(summary);
    payload["elapsed_minutes"] = json!(minutes);
    if status != "caught" {
        payload["next"] = json!(investigation_objective(&ready));
    }
    // Краткое публичное последствие остаётся в летописи после смены сцены.
    // Слова подсудимого остаются репликой, а не фактом о мире.
    let digest = sk_core::hash::sha256_hex(js::s(command.get("command_id")).as_bytes());
    let fact = json!({
        "id": format!("fact:crown-trial-{}", &digest[..24]), "subject_id": ARES_ID,
        "predicate": "lore", "object": status, "summary": format!("Королевский суд. {summary}"),
        "visibility": "party", "status": "active", "source_command_id": command["command_id"],
        "recorded_at_minutes": sk_social::npc_social::campaign_elapsed_minutes(&ready) + f64::from(minutes),
    });
    r.events.push(event_from(&command, "WorldFactRecorded", Some(json!({"fact":fact})), Some(&json!([]))));
    changed(r, &command, payload);
    Ok(())
}
