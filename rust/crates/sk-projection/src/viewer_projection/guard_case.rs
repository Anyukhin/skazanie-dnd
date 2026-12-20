//! Персональное дело видно только тому герою, для которого строится комната.
//! Ссылки на записи закона и журнал получения предметов остаются на сервере.
use serde_json::{json, Map, Value};
use sk_economy::merchant_economy::currency_to_copper;
use sk_npc_world::npc_positioning::guard_response::nearby_guard;
use sk_society::law_and_order::{custody_for, personal_case};
use super::arr;

pub(super) fn owns_event(event: &Value, actor: &Value) -> bool {
    actor.as_str().is_some_and(|id| !id.is_empty())
        && event["visibility"] == "specific_player" && event["actor_id"] == *actor
        && matches!(arr(event.get("target_ids")), [target] if target == actor)
}

pub(super) fn filter_result(payload: &mut Map<String, Value>) {
    payload.retain(|key, value| match key.as_str() {
        "resolution" | "verdict" | "case_key" | "policy_id" | "skill" => value.is_string(),
        "schema_version" | "evidence_count" | "cost_cp" | "paid_cp" | "remaining_minutes" | "difficulty"
        | "total" | "served_minutes" | "custody_minutes" | "until_minutes" | "escape_dc" => value.is_number(),
        "success" => value.is_boolean(),
        _ => false,
    });
}

fn option(id: &str, summary: &str, reason: Option<&str>, cost: Option<i64>) -> Value {
    let mut row = json!({"id": id, "summary": summary, "enabled": reason.is_none()});
    if let Some(reason) = reason { row["reason"] = json!(reason); }
    if let Some(amount) = cost { row["cost_cp"] = json!(amount); }
    row
}

fn evidence(case: &Value, inquiry: &Value) -> Vec<String> {
    let mut lines = Vec::new();
    if inquiry["kind"] == "theft" {
        lines.push("Попытка кражи сорвалась. У потерпевшего ничего не взяли.".into());
    }
    if case["searched"] == true {
        lines.push(match case["evidence_count"].as_u64() {
            Some(0) => "При обыске краденых вещей не нашли.".into(),
            Some(n) => {
                let names: Vec<_> = arr(case.get("evidence_names")).iter().filter_map(Value::as_str).take(50).collect();
                if names.len() as u64 == n {
                    format!("Найдено краденых вещей — {n} ({}). Ничего не изъяли.", names.join(", "))
                } else {
                    format!("При обыске нашли краденые вещи ({n}). Ничего не изъяли.")
                }
            }
            None => "Обыск завершён.".into(),
        });
    }
    lines
}

pub(super) fn project(room: &mut Value, state: &Value, actor: &Value) {
    if let Some(fields) = room.as_object_mut() {
        fields.shift_remove("guard_case");
    }
    let Some(hero) = actor.as_str().filter(|id| !id.is_empty()) else { return };
    if !arr(state.get("partyMemberIds")).iter().any(|id| id == hero) { return; }
    let Some(player) = arr(state.get("players")).iter().find(|p| p["id"] == hero) else { return };
    let custody = custody_for(state, hero);
    let personal = personal_case(state, hero);
    let Some(active) = custody.as_ref().or(personal.as_ref()) else { return };
    if active["actor_id"] != hero { return; }
    let Some(key) = active["case_key"].as_str().filter(|key| !key.is_empty()) else { return };
    let case = personal.as_ref().filter(|case| case["case_key"] == key).unwrap_or(&Value::Null);
    let held = custody.is_some();
    if held {
        if let Some(fields) = room.as_object_mut() { fields.shift_remove("guard_inquiry"); }
    }
    let inquiry = &room["guard_inquiry"];
    if !inquiry.is_null() && inquiry["key"] != key { return; }
    let questioning = inquiry["actor_id"] == hero;
    let balance = currency_to_copper(player.get("currency"));
    let fine = case["fine_cp"].as_i64().unwrap_or(0);
    let bribe = case["bribe_cp"].as_i64().unwrap_or(0);
    let mut card = json!({
        "actor_id":hero, "key":key, "phase":if held {"custody"} else if questioning {"inquiry"} else {"wanted"},
        "level":case["level"].as_u64().unwrap_or_default(), "balance_cp":balance, "fine_cp":fine, "bribe_cp":bribe,
        "custody_minutes":case["custody_minutes"].as_u64().unwrap_or_default(), "searched":case["searched"] == true,
        "evidence":evidence(case, inquiry)
    });
    let venue = sk_rules::resolve::city_justice::venue(state,hero,key);
    if let Some(place) = venue {
        card["venue"] = json!(place);
    }
    let mut options = Vec::new();
    if held {
        card["remaining_minutes"] = active["remaining_minutes"].clone();
        let unconscious = (!sk_core::game::is_living_actor(player)).then_some("Герой без сознания");
        let busy = (sk_core::game::combat_active(state) || !state["mechanics"]["combat"]["reaction_window"].is_null()
            || !state["agentInteraction"].is_null()).then_some("Сначала завершите текущее действие");
        options.push(option("serve", "Отбыть срок", unconscious, None));
        let failed = (active["escape_attempted"] == true).then_some("Побег уже сорвался");
        options.push(option("escape", "Бежать из камеры", unconscious.or(failed).or(busy), None));
    } else {
        let guard = if questioning { inquiry["guard_id"].as_str().map(str::to_owned) } else { nearby_guard(state, hero) };
        let visible = arr(room.get("scene_npcs")).iter().find(|npc| {
            npc["alive"] == true && guard.as_deref().is_some_and(|id| npc["id"] == id)
        });
        if let Some(npc) = visible {
            card["guard_id"] = npc["id"].clone();
            card["guard_name"] = npc["name"].clone();
        }
        let watch = sk_rules::geometry::stormberg::residents::nearby_watch(state,hero);
        if let Some(person) = watch.filter(|_| visible.is_none()) {
            card["guard_id"] = json!(person.id);
            card["guard_name"] = json!(person.name);
        }
        let absent = (visible.is_none() && watch.is_none()).then_some("Подойдите к страже");
        let price = |cost: i64| (cost <= 0 || balance < cost).then_some("Не хватает монет");
        if questioning {
            options.push(option("explain", "Объясниться", None, None));
            if venue.is_none() && sk_rules::resolve::city_justice::arrived(state,hero) {
                options.push(option("hearing","Объясниться в суде",None,None));
            }
        }
        if questioning && venue != Some("court") {
            options.push(option("search", "Согласиться на обыск", (case["searched"] == true).then_some("Обыск уже проведён"), None));
            let refused = (case["bribe_attempted"] == true).then_some("Страж уже отказался от денег");
            options.push(option("bribe", "Предложить взятку", refused.or_else(|| price(bribe)), Some(bribe)));
        }
        options.push(option("fine", "Оплатить штраф", absent.or_else(|| price(fine)), Some(fine)));
        options.push(option("surrender", "Сдаться", absent, None));
    }
    if venue == Some("court") && questioning { room["guard_inquiry"]["escape_to"] = Value::Null; }
    card["options"] = Value::Array(options);
    room["guard_case"] = card;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wanted() -> Value {
        json!({
            "players":[{"id":"hero","hp":12,"currency":{"gold":20}},{"id":"other","hp":10}],
            "partyMemberIds":["hero","other"],
            "worldMap":{"currentLocationId":"town","locations":[{"id":"town","regionId":"area"}]},
            "mechanics":{"world_time":{"elapsed_minutes":20}},
            "law":{"crimes":[{
                "id":"crime:private","actor_id":"hero","kind":"theft","case_key":"0123456789abcdef01234567",
                "region_id":"area","points":2,"at_minutes":20,"searched":true,"evidence_count":0
            }]}
        })
    }

    #[test]
    fn personal_docket_cannot_be_read_by_another_hero() {
        let mut state = wanted();
        let mut room = json!({"guard_case":{"key":"forged"}});
        project(&mut room, &state, &json!("other"));
        assert!(room.get("guard_case").is_none());
        project(&mut room, &state, &json!("hero"));
        let card = &room["guard_case"];
        assert_eq!(card["phase"], "wanted");
        assert_eq!(card["balance_cp"], 2000);
        assert!(!card.to_string().contains("crime:private"));
        assert!(card["evidence"].to_string().contains("не нашли"));
        state["law"]["custody_v1"] = json!([{
            "actor_id":"hero","case_key":card["key"],"region_id":"area","started_at_minutes":20,
            "until_minutes":140,"crime_ids":["crime:private"],"escape_attempted":true
        }]);
        project(&mut room, &state, &json!("hero"));
        assert_eq!(room["guard_case"]["phase"], "custody");
        assert_eq!(room["guard_case"]["remaining_minutes"], 120);
        assert_eq!(room["guard_case"]["options"][0]["id"], "serve");
        assert_eq!(room["guard_case"]["options"][1]["enabled"], false);
        project(&mut room, &state, &json!("other"));
        assert!(room.get("guard_case").is_none());
    }

    #[test]
    fn finding_names_are_bound_to_the_completed_search_even_after_transfer() {
        let mut state = wanted();
        let crime = &mut state["law"]["crimes"][0];
        crime["evidence_count"] = json!(1);
        crime["evidence_names"] = json!(["Факел"]);
        state["players"][1]["inventory"] = json!([{"id":"stolen:torch","name":"Факел"}]);
        let mut room = json!({});
        project(&mut room, &state, &json!("hero"));
        assert!(room["guard_case"]["evidence"].to_string().contains("Факел"));
        project(&mut room, &state, &json!("other"));
        assert!(!room.to_string().contains("Факел"));
        state["law"]["crimes"].as_array_mut().unwrap().push(json!({
            "id":"crime:another","actor_id":"hero","kind":"theft","case_key":"0123456789abcdef01234568",
            "region_id":"area","points":2,"at_minutes":20
        }));
        project(&mut room, &state, &json!("hero"));
        assert_eq!(room["guard_case"]["searched"], false);
        assert!(!room.to_string().contains("Факел"));
    }

    #[test]
    fn private_verdict_omits_raw_inventory_and_balances() {
        let event = json!({"event_type":"PersonalJusticeResolved","actor_id":"hero","visibility":"specific_player",
            "target_ids":["hero"],"payload":{"resolution":"search","evidence_count":1,"balance_before_cp":999,
                "crime_ids":["crime:private"],"item_ids":["secret"],"guard_id":"secret","success":true}});
        let see = |id: &str| super::super::mechanics_for_viewer(
            Some(&json!([event])), Some(&json!({"role":"player"})), Some(&json!(id)), Some(&wanted())
        ).unwrap().unwrap();
        assert_eq!(see("hero")[0]["payload"], json!({"resolution":"search","evidence_count":1,"success":true}));
        assert_eq!(see("other"), json!([]));
    }
}
