//! Блоки Rust без операторов JS: развилки линий сценария (план Асстохана,
//! 5.1 и 5.2). Данные — `sk_scenario::scenario_lines`, записанный исход —
//! `sk_scenario::line_outcomes`.
//!
//! - [`check_scenario_line`] — `ResolveScenarioLine`: действие отряда на
//!   развилке, которое сервер признаёт по состоянию (барьер Древа рвут только у
//!   Сердца леса, только по просьбе Ломара и только пока судьба линии не
//!   решена);
//! - [`check_scenario_treaty_terms`] — условия договора с Саргатом: судьба
//!   Гедрика (выдать или защитить) и вира. Сервер сам ставит на команду
//!   `treaty_terms` — выбор, сумму и кто сколько платит; клиентское поле
//!   перезаписывается. О нехватке денег отряд узнаёт здесь, до броска и до
//!   коммита, вместе с тем, что можно сделать вместо.

use serde_json::{json, Map, Value};
use sk_core::js;
use sk_scenario::line_outcomes::lomar_outcome;
use sk_scenario::scenario_lines::{
    gedrik_presence, lomar_line, treaty_terms_rules, GedrikPresence, GEDRIK_CHOICES, LINE_CHOICE_BREAK_BARRIER, LINE_COMMAND_TYPE, LINE_DECISION_COMMAND_TYPE, LINE_DECISION_RULE_ID,
    LINE_PROPOSAL_COMMAND_TYPE,
};

use super::Validation;
use crate::core::{player_actor, same_campaign_party};
use crate::pause::{rule, Step};

fn set_field(command: &mut Value, key: &str, value: Value) {
    if let Some(map) = command.as_object_mut() {
        map.insert(key.into(), value);
    }
}

/// Условия слома барьера героем `actor`: судьба линии не решена, герой
/// отряда в сознании, вне боя, у Сердца леса, маг жив и сам просил. Общие у
/// команды, предложения отряду и признака «действие доступно» в проекции.
fn barrier_conditions(state: &Value, line: &Value, actor: Option<&Value>) -> Step {
    if lomar_outcome(state).is_some() {
        return Err(rule("Судьба Ломара уже решена", "SCENARIO_LINE_RESOLVED"));
    }
    let actor_id = js::string(actor);
    let Some(hero) = player_actor(state, actor).filter(|_| same_campaign_party(state, &actor_id)) else {
        return Err(rule("Решает только герой отряда", "ACTOR_FORBIDDEN"));
    };
    if !sk_core::game::is_living_actor(hero) {
        return Err(rule("Герой без сознания ничего не рвёт", "ACTOR_DEFEATED"));
    }
    if sk_core::game::combat_active(state) {
        return Err(rule("Посреди боя до барьера не дотянуться", "SCENARIO_LINE_IN_COMBAT"));
    }
    let barrier = line.get("barrier");
    let place = barrier.and_then(|barrier| barrier.get("location_id")).and_then(Value::as_str).unwrap_or_default();
    if sk_scenario::campaign_scenario::scenario_location_id(state) != place {
        return Err(rule("Связь барьера с лесом рвут только у Сердца леса", "SCENARIO_LINE_WRONG_PLACE"));
    }
    let npc_id = line.get("npc_id").and_then(Value::as_str).unwrap_or_default();
    if sk_scenario::campaign_scenario::scenario_npc_defeated(state, npc_id) {
        return Err(rule("Ломара больше нет — просить за него некому", "SCENARIO_LINE_NPC_GONE"));
    }
    let flag = barrier.and_then(|barrier| barrier.get("flag")).and_then(Value::as_str).unwrap_or_default();
    if !sk_story::campaign_dialogues::dialogue_flags(state).contains(flag) {
        return Err(rule("Ломар не просил отряд рвать барьер: сначала договоритесь с ним в башне", "SCENARIO_LINE_NOT_ASKED"));
    }
    Ok(())
}

/// Открытое или ещё не исполненное решение отряда.
fn decision_pending(state: &Value) -> bool {
    state.get("agentInteraction").is_some_and(|card| !card.is_null())
}

/// Сценарные решения, доступные герою `actor_id` сейчас (решение владельца
/// Р17): кнопка «Сломать барьер» в клиенте. Признак, а не реестр: в проекцию
/// уходит только то, что действие можно предложить отряду, — условия и исход
/// линии игроку по-прежнему не видны. `None` — доступного решения нет.
pub fn scenario_choices_for_viewer(state: &Value, actor_id: &str) -> Option<Value> {
    let line = lomar_line(state)?;
    if actor_id.is_empty() || decision_pending(state) {
        return None;
    }
    barrier_conditions(state, line, Some(&json!(actor_id))).ok()?;
    Some(json!([{
        "id": "lomar:break_barrier",
        "line_id": "lomar",
        "choice": LINE_CHOICE_BREAK_BARRIER,
        "label": "Сломать барьер Древа",
        "description": "Ломар просил разорвать связь барьера с лесом. Барьер не восстановить — решает весь отряд.",
    }]))
}

/// `ResolveScenarioLine`: барьер Древа ради Ломара. `ProposeScenarioLine` —
/// то же действие, предложенное отряду решением (те же условия и ещё одно:
/// другого решения отряда сейчас нет). `ResolveScenarioLineDecision` —
/// исполнение решённого голосования, только сервер.
pub fn check_scenario_line(v: &mut Validation<'_>) -> Step {
    let kind = v.command.get("command_type").and_then(Value::as_str);
    if kind == Some(LINE_DECISION_COMMAND_TYPE) {
        if !v.context.is_director() {
            return Err(rule("Решение исполняет только сервер", "PARTY_DECISION_FORBIDDEN"));
        }
        let decision = v.state.get("agentInteraction").filter(|card| !card.is_null());
        if !decision.is_some_and(|card| card.get("scenarioLine").is_some() && card["status"] == "resolved" && card.get("id") == v.command.get("interaction_id")) {
            return Err(rule("Нет завершённого решения о развилке", "PARTY_DECISION_REQUIRED"));
        }
        set_field(&mut v.command, "house_rule_id", json!(LINE_DECISION_RULE_ID));
        return Ok(());
    }
    let proposal = kind == Some(LINE_PROPOSAL_COMMAND_TYPE);
    if kind != Some(LINE_COMMAND_TYPE) && !proposal {
        return Ok(());
    }
    let Some(line) = lomar_line(v.state) else {
        return Err(rule("В этой кампании такой развилки нет", "SCENARIO_LINE_ABSENT"));
    };
    let line_id = js::s(v.command.get("line_id"));
    let choice = js::s(v.command.get("choice"));
    if line_id != "lomar" || choice != LINE_CHOICE_BREAK_BARRIER {
        return Err(rule("Такого шага на развилке нет", "SCENARIO_LINE_CHOICE_UNKNOWN"));
    }
    barrier_conditions(v.state, line, v.command.get("actor_id"))?;
    if proposal && decision_pending(v.state) {
        return Err(rule("Сначала завершите текущее решение отряда", "PARTY_DECISION_CONFLICT"));
    }
    set_field(&mut v.command, "line_id", json!(line_id));
    set_field(&mut v.command, "choice", json!(choice));
    set_field(&mut v.command, "house_rule_id", json!("skazanie:scenario-line:v1"));
    set_field(&mut v.command, "visibility", json!("party"));
    Ok(())
}

/// Деньги словами: целые золотые — «N зм», иначе медь.
pub(crate) fn coins(cp: i64) -> String {
    if cp % 100 == 0 {
        format!("{} зм", cp / 100)
    } else {
        format!("{cp} мм")
    }
}

/// Кошелёк героя в меди.
fn purse_cp(state: &Value, hero_id: &str) -> i64 {
    sk_economy::merchant_economy::currency_to_copper(sk_core::game::find_actor(state, hero_id).and_then(|hero| hero.get("currency")))
}

/// Герои, чьи кошельки идут на виру: переговорщик, затем остальные герои
/// отряда в порядке `partyMemberIds`.
fn payer_order(state: &Value, actor_id: &str) -> Vec<String> {
    let mut order = vec![actor_id.to_string()];
    for id in state.get("partyMemberIds").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
        if !order.iter().any(|known| known == id) {
            order.push(id.to_string());
        }
    }
    order.retain(|id| sk_core::game::find_actor(state, id).is_some());
    order
}

/// Кто сколько вносит виры `amount_cp`: сначала переговорщик, затем
/// остальные по порядку отряда, каждый — сколько есть, пока сумма не
/// собрана. `None` — у отряда столько нет.
pub(crate) fn wergild_payments(state: &Value, actor_id: &str, amount_cp: i64) -> Option<Vec<(String, i64)>> {
    let mut left = amount_cp.max(0);
    let mut payments = Vec::new();
    for hero_id in payer_order(state, actor_id) {
        if left == 0 {
            break;
        }
        let paid = purse_cp(state, &hero_id).max(0).min(left);
        if paid > 0 {
            payments.push((hero_id, paid));
            left -= paid;
        }
    }
    (left == 0).then_some(payments)
}

/// Сколько всего денег у отряда.
pub(crate) fn party_purse_cp(state: &Value, actor_id: &str) -> i64 {
    payer_order(state, actor_id).iter().map(|id| purse_cp(state, id).max(0)).sum()
}

fn remove_field(command: &mut Value, key: &str) {
    if let Some(map) = command.as_object_mut() {
        map.remove(key);
    }
}

/// `NegotiateScenarioTreaty`: условия договора о Гедрике. Без раздела
/// `treaty.terms` и пока отряд Гедрика не встречал — договор прежний.
pub fn check_scenario_treaty_terms(v: &mut Validation<'_>) -> Step {
    if v.command.get("command_type").and_then(Value::as_str) != Some("NegotiateScenarioTreaty") {
        return Ok(());
    }
    remove_field(&mut v.command, "treaty_terms");
    let Some(terms) = treaty_terms_rules(v.state) else {
        remove_field(&mut v.command, "gedrik_choice");
        return Ok(());
    };
    let wergild = terms.get("wergild");
    let protect = js::safe_int(wergild.and_then(|wergild| wergild.get("protect_cp")), 0);
    let oath = js::safe_int(wergild.and_then(|wergild| wergild.get("oath_cp")), 0);
    let actor_id = js::string(v.command.get("actor_id"));
    let choice = js::s(v.command.get("gedrik_choice"));
    let mut record = Map::new();
    record.insert("npc_id".into(), json!(js::s(terms.get("gedrik").and_then(|gedrik| gedrik.get("npc_id")))));
    match gedrik_presence(v.state) {
        GedrikPresence::Unknown => {
            if !choice.is_empty() {
                return Err(rule("Отряд не встречал Гедрика — о нём в договоре речи нет", "SCENARIO_TREATY_GEDRIK_UNKNOWN"));
            }
            return Ok(());
        }
        GedrikPresence::Gone => {
            // Выбора нет: Гедрика нет в живых или он ушёл — договор так и скажет.
            remove_field(&mut v.command, "gedrik_choice");
            record.insert("gedrik".into(), json!("gone"));
            record.insert("choice".into(), Value::Null);
            record.insert("wergild_cp".into(), json!(0));
            record.insert("payments".into(), json!([]));
        }
        GedrikPresence::Present if choice.is_empty() => {
            // Выбор ещё не сделан: решение отряда откроет `negotiate_scenario_treaty`.
            let purse = party_purse_cp(v.state, &actor_id);
            record.insert("gedrik".into(), json!("present"));
            record.insert("choice".into(), Value::Null);
            record.insert("can_protect".into(), json!(purse >= protect));
            record.insert("can_swear".into(), json!(purse >= oath));
        }
        GedrikPresence::Present => {
            if !GEDRIK_CHOICES.contains(&choice.as_str()) {
                return Err(rule("Такого решения о Гедрике в договоре нет", "SCENARIO_TREATY_GEDRIK_CHOICE_UNKNOWN"));
            }
            let amount = match choice.as_str() {
                "protect" => protect,
                "protect_oath" => oath,
                _ => 0,
            };
            let payments = if amount > 0 {
                let Some(payments) = wergild_payments(v.state, &actor_id, amount) else {
                    let purse = party_purse_cp(v.state, &actor_id);
                    let short = js::s(wergild.and_then(|wergild| wergild.get("short_text")));
                    let mut ways = Vec::new();
                    if choice == "protect" && purse >= oath {
                        ways.push(format!("внести {} сейчас и поклясться Саргату довнести остальное", coins(oath)));
                    }
                    ways.push("выдать Гедрика".to_string());
                    ways.push("отказаться от договора".to_string());
                    let message = format!("{short} Нужно {}, у отряда {}. Можно {}.", coins(amount), coins(purse), ways.join(", "));
                    return Err(rule(message, "SCENARIO_TREATY_WERGILD_SHORT"));
                };
                payments
            } else {
                Vec::new()
            };
            record.insert("gedrik".into(), json!(if choice == "surrender" { "surrendered" } else { "protected" }));
            record.insert("choice".into(), json!(choice));
            record.insert("wergild_cp".into(), json!(amount));
            if choice == "protect_oath" {
                record.insert("promised_cp".into(), json!((protect - oath).max(0)));
            }
            record.insert("payments".into(), Value::Array(payments.into_iter().map(|(hero_id, paid_cp)| json!({ "hero_id": hero_id, "paid_cp": paid_cp })).collect()));
        }
    }
    set_field(&mut v.command, "treaty_terms", Value::Object(record));
    Ok(())
}
