//! Развилки линий сценария (план Асстохана, 5.1). Ветки JS у этого файла нет:
//! правило появилось уже на Rust. Данные — `sk_scenario::scenario_lines`,
//! записанный исход — `sk_scenario::line_outcomes`.
//!
//! Исход линии Ломара решает сервер по состоянию, а не по словам:
//!
//! - «отговорён» — удачная проверка Убеждения в разговоре с Ломаром, которая
//!   ставит флаг `dissuade.flag`, когда история Древа (`dissuade.clue`) уже
//!   найдена;
//! - «барьер сломан» — команда отряда `ResolveScenarioLine` у Сердца леса по
//!   просьбе мага (проверка — `validate::scenario_lines`);
//! - «побеждён» — бой, в котором Ломар выбыл так, как это читают условия узлов
//!   (`scenario_npc_defeated`).
//!
//! Исход — событие `ScenarioLineResolved`, факты Дикого леса и башни
//! (`WorldFactRecorded`, видно отряду), награда исхода из каталога и уход
//! мага. Записывается один раз: реестр не переписывает исход, а правило не
//! пишет второй. Бросков нет — replay сходится.

use serde_json::{json, Map, Value};
use sk_core::js;
use sk_economy::merchant_economy::{normalize_inventory_item, InventoryItemOptions};
use sk_scenario::line_outcomes::{lomar_outcome, SCENARIO_LINE_RESOLVED_EVENT, SCENARIO_TREATY_TERMS_EVENT, SCENARIO_WERGILD_PAID_EVENT};
use sk_scenario::scenario_lines::{lomar_line, LINE_CHOICE_BREAK_BARRIER};

use super::Resolve;
use crate::core::{command_with, event_from, item_granted_event_from, slice_utf16, unique_strings};
use crate::pause::{Flow, Interrupt};
use crate::society_helpers::npc_departure_events;

fn text<'a>(value: Option<&'a Value>) -> &'a str {
    value.and_then(Value::as_str).unwrap_or_default()
}

/// `ResolveScenarioLine`: барьер Древа сломан ради Ломара.
pub fn resolve_scenario_line(r: &mut Resolve<'_>) -> Flow {
    // Копия: сценарий кампании может лежать в самом состоянии (сборщик по
    // сиду), а разбор дальше меняет `r`.
    let Some(line) = lomar_line(&r.state).cloned() else { return Ok(()) };
    append_lomar_outcome(r, &line, "barrier_broken")
}

/// `ProposeScenarioLine`: необратимый шаг развилки решает весь отряд
/// (решение владельца Р17). Открывается решение отряда с меткой
/// `scenarioLine`; один герой отвечает на него сам — это и есть вопрос
/// «Барьер не восстановить. Ломаете?». Голосующих снимает маршрут
/// (`scenarioLineVoters`: назначенные героям игроки, и отключённые тоже),
/// без него голосует весь отряд по героям. Кворум и голоса фиксируются при
/// открытии (`unanimous_decision_policy`), исход исполняет сервер командой
/// `ResolveScenarioLineDecision`.
pub fn propose_scenario_line(r: &mut Resolve<'_>) -> Flow {
    let actor = js::string(r.command.get("actor_id"));
    let digest = sk_core::hash::sha256_hex(js::s(r.command.get("command_id")).as_bytes());
    let interaction = json!({
        "id": format!("scenario-line-{}", &digest[..24]),
        "type": "vote",
        "createdAt": r.context.get("scenarioTreatyNow").and_then(Value::as_i64).unwrap_or(0),
        "title": "Сломать барьер Древа?",
        "description": "Ломар просит разорвать связь барьера Древа с лесом. Барьер не восстановить. Ломаете?",
        "options": [{ "id": "decline", "label": "Не ломать барьер" }, { "id": LINE_CHOICE_BREAK_BARRIER, "label": "Сломать барьер" }],
        "scenarioLine": { "schemaVersion": 1, "actorId": actor, "lineId": js::s(r.command.get("line_id")), "choice": js::s(r.command.get("choice")) },
    });
    let snapshot = r.context.get("scenarioLineVoters").and_then(Value::as_object).filter(|voters| voters.get("eligibleVoterIds").and_then(Value::as_array).is_some_and(|ids| !ids.is_empty()));
    let mut options = match snapshot {
        Some(voters) => voters.clone(),
        None => {
            let party = unique_strings(Some(r.state.get("partyMemberIds").filter(|ids| !ids.is_null()).unwrap_or(&json!([]))));
            let heroes = if party.is_empty() { vec![actor.clone()] } else { party };
            let mut fallback = Map::new();
            fallback.insert("eligibleHeroIds".into(), json!(heroes));
            fallback
        }
    };
    options.insert("policy".into(), sk_memory::party_decision::unanimous_decision_policy(r.state.get("partyDecisionPolicy")));
    let event = sk_memory::party_decision::party_decision_opened_event(&interaction, r.command.get("actor_id"), &Value::Object(options)).map_err(|error| Interrupt::Rule(error.into()))?;
    r.events.push(event);
    Ok(())
}

/// Решение отряда принято за шаг `choice`: вариант набрал кворум явных
/// голосов (как договор, `scenario_treaty_decision_approved`).
fn line_decision_approved(decision: &Value, choice: &str) -> bool {
    if decision["policy"]["policyVersion"] == sk_memory::party_decision::UNANIMOUS_DECISION_POLICY_VERSION {
        return sk_memory::party_decision::unanimously_approved(decision, choice);
    }
    let required = decision.get("requiredVotes").and_then(Value::as_u64).unwrap_or(0) as usize;
    let votes = decision.get("votes").and_then(Value::as_object).map_or(0, |votes| votes.values().filter(|vote| vote.as_str() == Some(choice)).count());
    text(decision.get("resolvedOptionId")) == choice && required > 0 && votes >= required
}

/// `ResolveScenarioLineDecision`: исполнение решённого голосования о
/// развилке. Согласие — тот же `ResolveScenarioLine` от имени предложившего
/// (а если он больше не может — первого, кто голосовал «за»), с прежними
/// условиями; отказ или ставшее невозможным действие — только
/// `PartyDecisionConsumed` с причиной. Бросков нет.
pub fn resolve_scenario_line_decision(r: &mut Resolve<'_>) -> Flow {
    let decision = r.state["agentInteraction"].clone();
    let reference = decision.get("scenarioLine").cloned().unwrap_or(Value::Null);
    let choice = text(reference.get("choice")).to_string();
    let mut unavailable = None;
    let mut broken = None;
    if line_decision_approved(&decision, &choice) {
        let proposer = text(reference.get("actorId")).to_string();
        let supporters = decision.get("votes").and_then(Value::as_object).map(|votes| votes.iter().filter(|(_, vote)| vote.as_str() == Some(choice.as_str())).map(|(hero, _)| hero.clone()).collect::<Vec<_>>()).unwrap_or_default();
        let able = |hero: &str| sk_core::game::find_actor(&r.state, hero).is_some_and(sk_core::game::is_living_actor);
        let actor = if able(&proposer) { proposer } else { supporters.iter().find(|hero| able(hero)).cloned().unwrap_or(proposer) };
        let input = json!({
            "command_type": sk_scenario::scenario_lines::LINE_COMMAND_TYPE,
            "campaign_id": r.command["campaign_id"],
            "command_id": format!("{}:line", js::s(r.command.get("command_id"))),
            "actor_id": actor,
            "line_id": text(reference.get("lineId")),
            "choice": choice,
        });
        let context = crate::context::Context::default().with("__resolve_depth", json!(r.context.resolve_depth()));
        match super::resolve_command_internal(&input, &r.state, &mut r.dice, &context, &mut *r.uuid) {
            Ok(resolved) => broken = Some(resolved),
            Err(Interrupt::Rule(error)) => unavailable = Some(error.message),
            Err(error) => return Err(error),
        }
    }
    let mut payload = json!({ "interaction_id": decision["id"], "resolved_option_id": decision["resolvedOptionId"] });
    if let Some(message) = unavailable {
        payload["unavailable"] = json!(message);
    }
    let command = command_with(&r.command, "visibility", json!("party"));
    r.events.push(event_from(&command, "PartyDecisionConsumed", Some(payload), decision.get("eligibleActorIds")));
    if let Some(mut broken) = broken {
        for event in &mut broken.events {
            if event["event_type"] == SCENARIO_LINE_RESOLVED_EVENT {
                event["payload"]["party_decision_id"] = decision["id"].clone();
            }
        }
        r.absorb(&broken);
        r.nested_consequences_resolved = true;
    }
    Ok(())
}

/// После ветки команды верхнего уровня: исход линии, к которому привели её
/// события. Вложенный разбор идёт от имени внешней команды.
pub fn notice_line_outcomes(r: &mut Resolve<'_>) {
    if r.depth != 0 {
        return;
    }
    let Some(line) = lomar_line(&r.state).cloned() else { return };
    let line = &line;
    if lomar_outcome(&r.state).is_some() || r.events.iter().any(|event| text(event.get("event_type")) == SCENARIO_LINE_RESOLVED_EVENT) {
        return;
    }
    let npc_id = text(line.get("npc_id")).to_string();
    let dissuade = line.get("dissuade");
    let flag = text(dissuade.and_then(|rule| rule.get("flag")));
    let clue = text(dissuade.and_then(|rule| rule.get("clue")));
    let talked_down = r.events.iter().any(|event| {
        let payload = event.get("payload");
        text(event.get("event_type")) == sk_story::campaign_dialogues::DIALOGUE_EVENT
            && text(payload.and_then(|payload| payload.get("npc_id"))) == npc_id
            && payload.and_then(|payload| payload.get("sets")).and_then(Value::as_array).is_some_and(|sets| sets.iter().any(|set| set.as_str() == Some(flag)))
    });
    if talked_down && sk_scenario::campaign_scenario::scenario_found_clue_ids(&r.state).contains(clue) {
        let _ = append_lomar_outcome(r, line, "dissuaded");
        return;
    }
    // Бой с Ломаром: состояние после событий считается, только пока маг стоит
    // против отряда, — горячий путь других команд не платит за проекцию.
    let fighting = r.state.get("enemies").and_then(Value::as_array).is_some_and(|enemies| {
        enemies.iter().any(|enemy| sk_core::game::actor_id(enemy) == npc_id && sk_core::game::is_living_actor(enemy))
    });
    if !fighting {
        return;
    }
    // Побеждён — смерть и нокаут (сил нет: хиты 0 или `alive: false`) и плен
    // (сдался — `surrendered`, дальше его ведут `captives`). Бегство (`fled`)
    // линию не решает: маг ушёл и ещё вернётся, даже если встреча кончилась.
    let Ok(after) = r.project_events() else { return };
    let conditions = crate::core::condition_ids_for(&after, &npc_id);
    if conditions.contains("fled") {
        return;
    }
    let fallen = conditions.contains("surrendered")
        || sk_scenario::campaign_scenario::scenario_npc_defeated(&after, &npc_id)
        || sk_core::game::find_actor(&after, &npc_id).is_some_and(|actor| !sk_core::game::is_living_actor(actor));
    if fallen {
        let _ = append_lomar_outcome(r, line, "defeated");
    }
}

/// Получатель награды: действующий герой отряда, иначе первый живой.
fn reward_recipient(r: &Resolve<'_>) -> Option<String> {
    let party = unique_strings(Some(r.state.get("partyMemberIds").filter(|ids| !ids.is_null()).unwrap_or(&json!([]))));
    let actor = js::s(r.command.get("actor_id"));
    if party.contains(&actor) {
        return Some(actor);
    }
    party.iter().find(|hero| sk_core::game::find_actor(&r.state, hero).is_some_and(sk_core::game::is_living_actor)).or_else(|| party.first()).cloned()
}

/// События исхода линии Ломара.
fn append_lomar_outcome(r: &mut Resolve<'_>, line: &Value, outcome: &str) -> Flow {
    let Some(rules) = line.get("outcomes").and_then(|outcomes| outcomes.get(outcome)) else { return Ok(()) };
    let npc_id = text(line.get("npc_id")).to_string();
    let command_id = js::string(r.command.get("command_id"));
    let resolved_id = format!("scenario-line:lomar:{}", slice_utf16(&command_id, 100));
    let party = command_with(&r.command, "visibility", json!("party"));
    let reward = rules.get("reward").and_then(|reward| reward.get("catalog_id")).and_then(Value::as_str).filter(|id| !id.is_empty());
    let mut payload = Map::new();
    payload.insert("schema_version".into(), json!(1));
    payload.insert("line_id".into(), json!("lomar"));
    payload.insert("outcome".into(), json!(outcome));
    payload.insert("npc_id".into(), json!(npc_id));
    payload.insert("location_id".into(), json!(sk_scenario::campaign_scenario::scenario_location_id(&r.state)));
    payload.insert("hidden_route".into(), rules.get("hidden_route").cloned().unwrap_or(Value::Null));
    payload.insert("ward_rounds".into(), rules.get("ward_rounds").cloned().unwrap_or(Value::Null));
    payload.insert("reward_catalog_id".into(), reward.map_or(Value::Null, |id| json!(id)));
    payload.insert("text".into(), rules.get("text").cloned().unwrap_or(Value::Null));
    let mut resolved = event_from(&party, SCENARIO_LINE_RESOLVED_EVENT, Some(Value::Object(payload)), Some(&json!([npc_id])));
    resolved["event_id"] = json!(resolved_id);
    r.events.push(resolved);
    let minutes = js::num(sk_social::npc_social::campaign_elapsed_minutes(&r.state));
    for entry in rules.get("facts").and_then(Value::as_array).into_iter().flatten() {
        let location_id = text(entry.get("location_id"));
        let fact = json!({
            "id": format!("fact:scenario-line:lomar:{outcome}:{location_id}"),
            "subject_id": location_id,
            "predicate": "lore",
            "object": outcome,
            "summary": entry.get("summary").cloned().unwrap_or(Value::Null),
            "visibility": "party",
            "source_event_ids": [resolved_id],
            "status": "active",
            "recorded_at_minutes": minutes,
        });
        r.events.push(event_from(&party, "WorldFactRecorded", Some(json!({ "fact": fact })), Some(&json!([]))));
    }
    if let (Some(catalog_id), Some(recipient)) = (reward, reward_recipient(r)) {
        let item = sk_items::item_catalog::materialize_catalog_item(catalog_id, Some(&json!({ "quantity": 1, "origin": "found" })));
        let fallback = format!("scenario-line:lomar:{catalog_id}");
        let item = normalize_inventory_item(Some(&item), InventoryItemOptions { id_fallback: &fallback, preserve_unknown: true, hydrate_catalog: false });
        let source = command_with(&party, "actor_id", json!(recipient));
        r.events.push(item_granted_event_from(&source, Some(json!({ "item": item })), Some(&json!([recipient]))));
    }
    if js::is_true(rules.get("departs")) {
        let departure = npc_departure_events(&r.command, &r.state, &npc_id)?;
        r.events.extend(departure);
    }
    Ok(())
}

// --- договор с Саргатом: Гедрик и вира (план Асстохана, 5.2) ----------------------

/// Кнопки решения отряда о договоре и судьбе Гедрика.
const TREATY_TERMS_OPTIONS: [(&str, &str); 3] = [("surrender", "surrender"), ("protect", "protect"), ("oath", "protect_oath")];

/// Нужен ли договору выбор о Гедрике: отряд его знает, а выбора на команде
/// нет (`validate::scenario_lines::check_scenario_treaty_terms`).
pub fn treaty_needs_gedrik_choice(command: &Value) -> bool {
    text(command.get("treaty_terms").and_then(|terms| terms.get("gedrik"))) == "present"
}

/// Варианты карточки договора, когда выбор о Гедрике нужен: отказаться,
/// выдать, защитить полной вирой (если у отряда она есть), иначе — меньшей
/// суммой с клятвой (если есть она). Вторая строка — что сказать в описании.
pub fn treaty_card_terms(state: &Value, command: &Value) -> Option<(Value, String)> {
    if !treaty_needs_gedrik_choice(command) {
        return None;
    }
    let terms = sk_scenario::scenario_lines::treaty_terms_rules(state)?;
    let wergild = terms.get("wergild");
    let cp = |key: &str| js::safe_int(wergild.and_then(|wergild| wergild.get(key)), 0);
    let record = command.get("treaty_terms");
    let can_protect = js::is_true(record.and_then(|record| record.get("can_protect")));
    let can_swear = js::is_true(record.and_then(|record| record.get("can_swear")));
    let mut options = vec![json!({ "id": "decline", "label": "Не заключать договор" }), json!({ "id": "surrender", "label": "Договор: выдать Гедрика Саргату" })];
    let full = crate::validate::scenario_lines::coins(cp("protect_cp"));
    let mut description = format!("Гедрика можно выдать без платы. Вира за защиту — {full} из кошельков отряда.");
    if can_protect {
        options.push(json!({ "id": "protect", "label": format!("Защитить Гедрика. Отряд заплатит {full} из своих кошельков.") }));
    } else {
        description.push(' ');
        description.push_str(&js::s(wergild.and_then(|wergild| wergild.get("short_text"))));
        if can_swear {
            let deposit = crate::validate::scenario_lines::coins(cp("oath_cp"));
            let debt = crate::validate::scenario_lines::coins(cp("protect_cp") - cp("oath_cp"));
            let minutes = js::safe_int(wergild.and_then(|rules| rules.get("oath_deadline_minutes")), 0);
            let term = sk_social::promise_words::remaining_label(minutes);
            options.push(json!({ "id": "oath", "label": format!("Защитить Гедрика. Задаток {deposit} из кошельков отряда, ещё {debt} по клятве за {term}.") }));
        }
    }
    if can_protect || can_swear {
        description.push_str(" Сначала платит переговорщик, при нехватке — остальные по порядку.");
    }
    Some((Value::Array(options), description))
}

/// Выбор о Гедрике по завершённому решению отряда: вариант набрал кворум
/// явных голосов (как `accept` в `scenario_treaty_decision_approved`).
pub fn treaty_decision_choice(decision: &Value) -> Option<&'static str> {
    let resolved = text(decision.get("resolvedOptionId"));
    let (_, choice) = TREATY_TERMS_OPTIONS.iter().find(|(option, _)| *option == resolved)?;
    if decision["policy"]["policyVersion"] == sk_memory::party_decision::UNANIMOUS_DECISION_POLICY_VERSION {
        return sk_memory::party_decision::unanimously_approved(decision, resolved).then_some(*choice);
    }
    let required = decision.get("requiredVotes").and_then(Value::as_u64).unwrap_or(0) as usize;
    let votes = decision.get("votes").and_then(Value::as_object).map_or(0, |votes| votes.values().filter(|vote| vote.as_str() == Some(resolved)).count());
    (text(decision.get("resolutionReason")) == "quorum" && required > 0 && votes >= required).then_some(*choice)
}

/// События условий договора после `ScenarioTreatyConcluded`: запись условий,
/// вира с кошельков, факт о Гедрике, клятва Саргату или уход Гедрика.
pub fn append_treaty_terms(r: &mut Resolve<'_>) -> Flow {
    let Some(record) = r.command.get("treaty_terms").cloned() else { return Ok(()) };
    let outcome = text(record.get("gedrik")).to_string();
    if !["surrendered", "protected", "gone"].contains(&outcome.as_str()) {
        return Ok(());
    }
    let Some(terms) = sk_scenario::scenario_lines::treaty_terms_rules(&r.state) else { return Ok(()) };
    let gedrik = terms.get("gedrik");
    let wergild = terms.get("wergild");
    let npc_id = text(gedrik.and_then(|gedrik| gedrik.get("npc_id"))).to_string();
    let choice = text(record.get("choice")).to_string();
    let oath = choice == "protect_oath";
    let story = match (outcome.as_str(), oath) {
        ("surrendered", _) => "surrender_text",
        ("protected", true) => "oath_text",
        ("protected", false) => "protect_text",
        _ => "gone_text",
    };
    let command_id = js::string(r.command.get("command_id"));
    let settled_id = format!("scenario-treaty-terms:{}", slice_utf16(&command_id, 100));
    let party = command_with(&r.command, "visibility", json!("party"));
    let wergild_cp = js::safe_int(record.get("wergild_cp"), 0).max(0);
    let mut payload = Map::new();
    payload.insert("schema_version".into(), json!(1));
    payload.insert("npc_id".into(), json!(npc_id));
    payload.insert("gedrik".into(), json!(outcome));
    payload.insert("choice".into(), if choice.is_empty() { Value::Null } else { json!(choice) });
    payload.insert("wergild_cp".into(), json!(wergild_cp));
    payload.insert("oath".into(), json!(oath));
    payload.insert("promised_cp".into(), json!(js::safe_int(record.get("promised_cp"), 0).max(0)));
    payload.insert("text".into(), gedrik.and_then(|gedrik| gedrik.get(story)).cloned().unwrap_or(Value::Null));
    let mut settled = event_from(&party, SCENARIO_TREATY_TERMS_EVENT, Some(Value::Object(payload)), Some(&json!([npc_id])));
    settled["event_id"] = json!(settled_id);
    r.events.push(settled);
    for payment in record.get("payments").and_then(Value::as_array).into_iter().flatten() {
        let hero_id = text(payment.get("hero_id")).to_string();
        let paid = js::safe_int(payment.get("paid_cp"), 0).max(0);
        let hero = sk_core::game::find_actor(&r.state, &hero_id).cloned();
        let before = sk_economy::merchant_economy::currency_to_copper(hero.as_ref().and_then(|hero| hero.get("currency")));
        let mut paid_payload = Map::new();
        paid_payload.insert("schema_version".into(), json!(1));
        paid_payload.insert("hero_id".into(), json!(hero_id));
        paid_payload.insert("npc_id".into(), json!(text(sk_scenario::campaign_scenario::scenario_treaty_rules(&r.state).as_ref().and_then(|rules| rules.get("boss_npc_id")))));
        paid_payload.insert("paid_cp".into(), json!(paid));
        super::society::insert_wallet(&mut paid_payload, hero.as_ref(), before, before - paid);
        let source = command_with(&party, "actor_id", json!(hero_id));
        r.events.push(event_from(&source, SCENARIO_WERGILD_PAID_EVENT, Some(Value::Object(paid_payload)), Some(&json!([hero_id]))));
    }
    let fact_key = if outcome == "surrendered" { "surrender_fact" } else { "protect_fact" };
    let summary = if oath {
        Some(json!(sk_scenario::scenario_epilogue::wergild_oath_summary(&r.state, wergild_cp, js::safe_int(record.get("promised_cp"), 0))))
    } else {
        gedrik.and_then(|gedrik| gedrik.get(fact_key)).filter(|_| outcome != "gone").cloned()
    };
    if let Some(summary) = summary {
        let fact = json!({
            "id": format!("fact:scenario-treaty:gedrik:{outcome}"),
            "subject_id": npc_id,
            "predicate": "lore",
            "object": outcome,
            "summary": summary,
            "visibility": "party",
            "source_event_ids": [settled_id],
            "status": "active",
            "recorded_at_minutes": js::num(sk_social::npc_social::campaign_elapsed_minutes(&r.state)),
        });
        r.events.push(event_from(&party, "WorldFactRecorded", Some(json!({ "fact": fact })), Some(&json!([]))));
    }
    if oath {
        let now = (sk_social::npc_social::campaign_elapsed_minutes(&r.state).max(0.0)) as i64;
        let deadline = now + js::safe_int(wergild.and_then(|wergild| wergild.get("oath_deadline_minutes")), 0).max(0);
        let boss = sk_scenario::campaign_scenario::scenario_treaty_rules(&r.state).map(|rules| text(rules.get("boss_npc_id")).to_string()).unwrap_or_default();
        let actor = js::string(r.command.get("actor_id"));
        let promise = json!({
            "id": format!("promise:scenario-treaty:{}", slice_utf16(&command_id, 90)),
            "npc_id": boss,
            "hero_id": actor,
            "direction": "party_to_npc",
            "text": js::s(wergild.and_then(|wergild| wergild.get("promise_text"))),
            "due_hint": sk_social::promise_words::remaining_label(deadline - now),
            "status": "open",
            "visibility": "party",
            "source_conversation_id": "",
            "created_at_minutes": now,
            "deadline_minutes": deadline,
        });
        let mut event = event_from(&party, "NpcPromiseRecorded", Some(json!({ "promise": promise })), Some(&json!([actor])));
        event["visibility"] = json!("party");
        r.events.push(event);
    }
    if outcome == "surrendered" {
        let departure = npc_departure_events(&r.command, &r.state, &npc_id)?;
        r.events.extend(departure);
    }
    Ok(())
}
