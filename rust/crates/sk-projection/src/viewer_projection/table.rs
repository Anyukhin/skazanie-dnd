//! Приватные данные стола не отправляются даже владельцу кампании.
//! Участник определяется по сессии и членству, независимо от actor_id.
use serde_json::{json, Value};

use super::arr;

pub(super) fn member<'a>(state: &Value, user: Option<&'a Value>) -> Option<&'a Value> {
    arr(user?.get("campaignMemberships")).iter().find(|m| m["campaignId"] == state["sessionCode"] && m["status"] != "revoked")
}

pub(super) fn project(room: &mut Value, state: &Value, user: Option<&Value>) {
    let own = arr(member(state, user).and_then(|m| m.get("heroIds")));
    let table = &state["party_table"];
    let met = table["met"] == true;
    let members = arr(table.get("members"));
    let me = members.iter().position(|m| Some(&m["user"]) == user.and_then(|u| u.get("id")) && own.contains(&m["hero"]));
    let seats = members.iter().map(|m| {
        let mut seat = json!({ "name": m["name"], "owner": m["owner"], "ready": m["ready"], "arrived": m["arrived"] });
        if met { seat["hero"] = m["hero"].clone(); }
        seat
    }).collect::<Vec<_>>();
    let links = arr(table.get("links")).iter().filter(|link| {
        met && me.is_some_and(|n| link["viewer"] == n || link["holder"] == n)
    }).collect::<Vec<_>>();
    if let Some(fields) = room.as_object_mut() {
        fields.shift_remove("party_table");
        if !met {
            fields.retain(|key, _| matches!(key.as_str(),
                "sessionCode" | "campaign" | "partyName" | "campaignConcept" | "character_start_level" |
                "ruleset_id" | "ruleset_version" | "enabled_rule_packs" | "catalog_policy_id" |
                "state_version" | "engine_mode" | "players" | "scene" | "scene_npcs" | "scene_dialogues"));
        }
    }
    room["partyTable"] = json!({
        "me": me, "members": seats, "messages": table["messages"], "links": links,
        "capacity": arr(state.get("partyMemberIds")).len(), "started": table["started"], "met": met,
    });
    if let Some(me) = me.filter(|_| met) {
        let purses = table["purses"].as_object().into_iter().flat_map(|map| map.values())
            .filter(|link| link["viewer"] == me || link["holder"] == me)
            .map(|link| json!({ "viewer": link["viewer"], "holder": link["holder"],
                "revision": link["revision"], "status": link["status"] })).collect::<Vec<_>>();
        if !purses.is_empty() { room["partyTable"]["purses"] = json!(purses); }
    }
    if !met {
        room["activePlayerId"] = own.first().cloned().unwrap_or(Value::Null);
        room["partyMemberIds"] = json!(own);
        room["messages"] = json!([]);
        room["isNarrating"] = json!(false);
        // Для пролога нужен только признак предложенного поручения короля.
        let quests = arr(state["worldMemory"].get("quests")).iter().filter(|q| q["id"] == "quest:astohan-crown-report")
            .map(|q| json!({"id": q["id"], "status": q["status"]})).collect::<Vec<_>>();
        room["worldMemory"] = json!({ "quests": quests });
    }
    if let Some(players) = room["players"].as_array_mut() {
        players.retain(|hero| met || own.contains(&hero["id"]));
        for hero in players.iter_mut().filter(|h| !own.contains(&h["id"])) {
            let species = hero.pointer("/abilityGeneration/speciesOptionId").and_then(Value::as_str).map(str::to_owned);
            if let Some(public) = hero.as_object_mut() {
                public.retain(|key, _| matches!(key.as_str(),
                    "id" | "name" | "character" | "role" | "characterClass" | "level" | "species" |
                    "color" | "initials" | "portrait" | "portraitPosition" | "portraitCustom" | "appearanceV1" |
                    "x" | "y" | "hp" | "maxHp" | "ac" | "speed" | "online" | "abilities" | "proficiency"));
            }
            if let Some(species) = species {
                hero["abilityGeneration"] = json!({ "speciesOptionId": species });
            }
            hero["inventory"] = json!([]);
        }
    }
}
