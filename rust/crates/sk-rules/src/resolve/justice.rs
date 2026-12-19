//! Персональное дело. Клиент выбирает исход и ссылается на дело,
//! а цену, свидетеля, стража и срок проверяем заново до броска или списания.

use super::{society::{balance_cp, elapsed_minutes, insert_wallet, with_visibility}, Resolve};
use crate::checks::saves::check_roll_from_verified;
use crate::core::{command_with, event_from};
use crate::dice_record::RulesDice;
use crate::pause::{rule, Flow, Halt, Step};
use crate::preview_checks::preview_d20_check;
use serde_json::{json, Value};
use sk_core::game;
use sk_npc_world::npc_positioning::guard_response::{incorruptible_guard, inquiry, nearby_guard, search_evidence};
use sk_society::law_and_order::{
    custody_for, personal_case, JUSTICE_EVENT, JUSTICE_POLICY_ID, LAW_POLICY_ID, WANTED_ESCAPE_FAILURE_POINTS,
};

pub(crate) fn personal(command: &Value) -> bool {
    match command["resolution"].as_str() {
        Some("hearing" | "search" | "serve" | "escape" | "bribe") => true,
        Some("fine" | "surrender") => command.get("case_key").is_some(),
        _ => false,
    }
}

/// Не мешаем другим героям и не оставляем отряд на заблокированном ходе.
pub(crate) fn check_custody(state: &Value, command: &Value) -> Step {
    let Some(actor) = command["actor_id"].as_str() else { return Ok(()) };
    if matches!(command["command_type"].as_str(),Some("MoveActor" | "UseLevelTransition")) && super::city_justice::held_at(state,actor)==Some("court") {
        return Err(rule("Сначала завершите слушание в городском суде", "HERO_IN_COURT"));
    }
    if custody_for(state, actor).is_none() {
        return Ok(());
    }
    let allowed = match command["command_type"].as_str() {
        Some("ResolveGuardEncounter") => matches!(command["resolution"].as_str(), Some("serve" | "escape")),
        Some("EndTurn" | "ResolveHeroDeath" | "EndCombat") => true,
        Some("UseCombatAction") => command["action_id"] == "decline-reaction",
        _ => false,
    };
    if !allowed {
        return Err(rule("Герой под стражей. Можно отбыть срок или попытаться бежать", "HERO_IN_CUSTODY"));
    }
    Ok(())
}

fn unavailable() -> Halt {
    rule("Это дело сейчас недоступно герою", "GUARD_INQUIRY_NOT_ACTIVE")
}

fn case_for(state: &Value, command: &Value) -> Result<Value, Halt> {
    let actor = command["actor_id"].as_str().ok_or_else(unavailable)?;
    let jailed = matches!(command["resolution"].as_str(), Some("serve" | "escape"));
    let case = if jailed { custody_for(state, actor) } else { personal_case(state, actor) };
    case.filter(|case| case["case_key"].is_string() && case["case_key"] == command["case_key"] && case["actor_id"] == actor)
        .ok_or_else(unavailable)
}

pub(crate) fn validate(state: &Value, command: &Value) -> Step {
    let id = command["actor_id"].as_str().ok_or_else(unavailable)?;
    let hero = game::player_actor(state, id).ok_or_else(unavailable)?;
    if !state["partyMemberIds"].as_array().is_some_and(|ids| ids.contains(&command["actor_id"])) {
        return Err(rule("Ответить может только участник отряда", "ACTOR_FORBIDDEN"));
    }
    if !game::is_living_actor(hero) {
        return Err(rule("Герой без сознания не может действовать", "ACTOR_DEFEATED"));
    }
    let case = case_for(state,command)?;
    let action = command["resolution"].as_str().unwrap_or_default();
    if command.get("explanation").is_some() || (action != "escape" && command.get("verified_roll").is_some_and(|roll| !roll.is_null())) {
        return Err(rule("Этот ответ не требует дополнительных данных", "GUARD_RESOLUTION_FORBIDDEN"));
    }
    if action == "serve" {
        return Ok(());
    }
    if game::combat_active(state) || !state["mechanics"]["combat"]["reaction_window"].is_null() || !state["agentInteraction"].is_null() {
        return Err(rule("Сначала завершите текущее действие", "GUARD_ENCOUNTER_DURING_COMBAT"));
    }
    if action == "escape" {
        if case["escape_attempted"] == true {
            return Err(rule("Побег уже сорвался. Можно отбыть остаток срока", "GUARD_ESCAPE_ALREADY_ATTEMPTED"));
        }
        return Ok(());
    }
    let contact = inquiry(state,id).filter(|i| i.key == case["case_key"]);
    match action {
        "hearing" if contact.is_none() || !super::city_justice::arrived(state,id) || super::city_justice::held_at(state,id).is_some() => return Err(unavailable()),
        "search" | "bribe" if contact.is_none() || super::city_justice::held_at(state,id)==Some("court") => return Err(unavailable()),
        "search" if case["searched"] == true => return Err(rule("Обыск уже проведён", "GUARD_SEARCH_ALREADY_DONE")),
        "bribe" if case["bribe_attempted"] == true => return Err(rule("Повторно предложить деньги нельзя", "GUARD_BRIBE_ALREADY_ATTEMPTED")),
        "fine" | "surrender" if contact.is_none() && nearby_guard(state,id).is_none() && crate::geometry::stormberg::residents::nearby_watch(state,id).is_none() => return Err(unavailable()),
        _ => {}
    }
    if matches!(action, "fine" | "bribe") {
        let amount = case[if action == "fine" { "fine_cp" } else { "bribe_cp" }].as_i64().filter(|n| *n>0).ok_or_else(unavailable)?;
        if balance_cp(Some(hero)) < amount {
            return Err(rule("У героя не хватает монет", "INSUFFICIENT_FUNDS"));
        }
    }
    Ok(())
}

fn escape_check(r: &mut Resolve<'_>, case: &Value) -> Result<Value,Halt> {
    let preview = preview_d20_check(&r.state, &json!({
        "actorId":case["actor_id"], "kind":"check", "skill":"athletics", "difficulty":case["escape_dc"]
    }))?;
    let options = json!({
        "actorId":case["actor_id"], "purpose":"custody-escape:athletics", "visibility":"specific_player",
        "difficulty":case["escape_dc"], "modifier":preview["modifier"],
        "advantage":preview["advantage"], "disadvantage":preview["disadvantage"]
    });
    let mut roll = if let Some(verified) = r.command.get("verified_roll").filter(|v| !v.is_null()) {
        check_roll_from_verified(Some(verified),&options)
            .ok_or_else(|| rule::<Halt>("Бросок не подходит для побега", "ROLL_CONTEXT_MISMATCH"))?
    } else {
        r.dice.roll_check(&options)?
    };
    // Общий разбор ручного броска понимает только прежние варианты
    // видимости. У обеих веток результат принадлежит одному заключённому.
    roll["visibility"] = json!("specific_player");
    r.rolls.push(roll.clone());
    Ok(roll)
}

pub(super) fn resolve(r: &mut Resolve<'_>) -> Flow {
    let case = case_for(&r.state,&r.command)?;
    let actor = case["actor_id"].as_str().ok_or_else(unavailable)?;
    let key = case["case_key"].as_str().ok_or_else(unavailable)?;
    let action = r.command["resolution"].as_str().unwrap_or_default().to_owned();
    let now = elapsed_minutes(&r.state);
    let mut payload = json!({
        "schema_version":1, "policy_id":JUSTICE_POLICY_ID, "actor_id":actor,
        "region_id":case["region_id"], "case_key":key, "crime_ids":case["crime_ids"],
        "resolution":action, "at_minutes":now, "success":true
    });
    let mut defiance = None;
    match action.as_str() {
        "hearing" => {},
        "search" => {
            let evidence = search_evidence(&r.state,actor,key).ok_or_else(unavailable)?;
            payload["evidence_count"] = json!(evidence.item_ids.len());
            payload["evidence_names"] = json!(evidence.item_names);
        }
        "bribe" | "fine" => {
            let refused = action == "bribe" && incorruptible_guard(&r.state, &inquiry(&r.state,actor).ok_or_else(unavailable)?.guard_id);
            if refused {
                payload["success"] = json!(false);
                payload["paid_cp"] = json!(0);
                defiance = Some(("guard_bribe_refused","Стража отвергла попытку подкупа."));
            } else {
                let paid = case[if action == "fine" { "fine_cp" } else { "bribe_cp" }].as_i64().ok_or_else(unavailable)?;
                let hero = game::player_actor(&r.state,actor).ok_or_else(unavailable)?;
                let before = balance_cp(Some(hero));
                payload["paid_cp"] = json!(paid);
                insert_wallet(payload.as_object_mut().unwrap(),Some(hero),before,before-paid);
            }
        }
        "surrender" => {
            let minutes = case["custody_minutes"].as_i64().ok_or_else(unavailable)?;
            payload["custody_minutes"] = json!(minutes);
            payload["until_minutes"] = json!(now.as_i64().and_then(|at| at.checked_add(minutes)).ok_or_else(unavailable)?);
            payload["escape_dc"] = case["escape_dc"].clone();
        }
        "serve" => {
            // Отбывает срок один герой. Общие часы кампании не переводим.
            payload["served_minutes"] = case["remaining_minutes"].clone();
        }
        "escape" => {
            let roll = escape_check(r,&case)?;
            payload["skill"] = json!("athletics");
            payload["difficulty"] = case["escape_dc"].clone();
            for field in ["roll_id","total","success"] {
                payload[field] = roll[field].clone();
            }
            if roll["success"] == true {
                defiance = Some(("custody_escape","Побег из-под стражи."));
            }
        }
        _ => return Err(unavailable().into()),
    }
    super::city_justice::personal(&r.state,actor,&mut payload);
    let source = command_with(&with_visibility(&r.command,"specific_player"),"house_rule_id",json!(JUSTICE_POLICY_ID));
    r.events.push(event_from(&source,JUSTICE_EVENT,Some(payload),Some(&json!([actor]))));
    if let Some((reason, summary)) = defiance {
        // После новой сдачи исходное дело может сохраниться. Повтор одного
        // события не удваивает цену, новый побег — отдельный поступок.
        let incident = sk_core::hash::sha256_hex(json!([reason, key, case["crime_ids"], r.command["command_id"]]).to_string());
        let crime = json!({
            "id":format!("crime:{reason}:{}", &incident[..24]),"kind":"defiance","actor_id":actor,"case_key":key,
            "region_id":case["region_id"],"points":WANTED_ESCAPE_FAILURE_POINTS,
            "at_minutes":now,"witnesses":1,"summary":summary
        });
        let extra = json!({"reason":reason,"crime":crime,"policy_id":LAW_POLICY_ID});
        r.events.push(event_from(&with_visibility(&source,"gm_only"),"WantedLevelRaised",Some(extra),Some(&json!([]))));
    }
    Ok(())
}

// Маркер появляется при создании события, не при replay. Не присваиваем
// действия противников, окружения и группы активному игроку по умолчанию.
pub(super) fn attribute_crimes(state: &Value, events: &mut [Value]) {
    for event in events {
        let p = &event["payload"];
        let source = match event["event_type"].as_str() {
            Some("NpcDied" | "NpcHarmed") => &p["source_actor_id"],
            Some("TruceBroken") if p["broken_by"] == "party" => &p["actor_id"],
            Some("NpcPickpocketNoticed" | "MerchantDenouncedThief" | "CaptiveNeglected" | "NpcAssaulted") => &p["hero_id"],
            Some("FreeActionCostPaid") if p["activity"] == "theft" => &p["hero_id"],
            Some("SceneObjectOperated") if matches!(p["intent"].as_str(), Some("take" | "topple" | "ignite")) => &event["actor_id"],
            Some("DoorForced") if p["success"] == true => &event["actor_id"],
            _ => continue,
        };
        let actor = if source.is_null() { &event["actor_id"] } else { source };
        let Some(id) = actor.as_str().filter(|id| !id.is_empty() && game::player_actor(state,id).is_some()) else { continue };
        event["payload"]["law_actor_id"] = json!(id);
    }
}
