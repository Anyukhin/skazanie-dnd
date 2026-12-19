//! Перемещение в рамках одного города. Точки в метрах независимы от клеток
//! тактической сцены. Только новая запись поручает редьюсеру сменить место.
use serde_json::{json, Value};
use sk_core::js;
use sk_npc_world::npc_positioning::guard_response::inquiry;
use sk_society::law_and_order::{
    custody_for, INQUIRY_EVENT, INQUIRY_POLICY_ID, JUSTICE_EVENT, JUSTICE_POLICY_ID,
};

const CITY: &str = "astohan-stormberg";
const COURT: (f64, f64) = (1084., 194.);
const CELL: (f64, f64) = (1124., 192.65);
const COURT_STEPS: (f64, f64) = (1084., 201.65);
const GATE: (f64, f64) = (1124., 201.65);
const BACK: (f64, f64) = (1124., 187.);

fn in_town(state: &Value) -> bool {
    state["scene"]["location_id"] == CITY
        && sk_director::adventure_director::scene_level_index(state) == 0
}

/// Столичная аудиенция использует прежний адрес тактической карты. Переезд
/// в Штормберг должен подтверждаться самим героем либо его прогулкой.
pub fn arrived(state: &Value, id: &str) -> bool {
    in_town(state)
        && (state["dialogues"]["astohan-ares"]["chosen"]["depart"]
            .as_array()
            .is_some_and(|ids| ids.iter().any(|a| a == id))
            || state["mechanics"]["positions"][id]["world"]["location_id"] == CITY
            || !sk_scenario::protected_npcs::astohan_adventure(state))
}

fn record<'a>(state: &'a Value, actor: &str) -> &'a Value {
    &state["mechanics"]["city_justice"][actor]
}
pub fn venue(state: &Value, actor: &str, key: &str) -> Option<&'static str> {
    let row = record(state, actor);
    if !in_town(state) || row["case_key"] != key {
        return None;
    }
    match row["venue"].as_str() {
        Some("court") if inquiry(state, actor).is_some_and(|i| i.key == key) => Some("court"),
        Some("prison") if custody_for(state, actor).is_some_and(|c| c["case_key"] == key) => {
            Some("prison")
        }
        _ => None,
    }
}

pub(crate) fn held_at(state: &Value, actor: &str) -> Option<&'static str> {
    venue(state, actor, record(state, actor)["case_key"].as_str()?)
}

fn point((x, z): (f64, f64), index: usize) -> Value {
    let dx = [0., -1.05, 1.05][index % 3];
    let dz = (index / 3) as f64;
    json!({"location_id":CITY,"x":x+dx,"z":z+dz})
}

fn transfer(place: (f64, f64), venue: &str) -> Value {
    json!({"version":1,"venue":venue,"world":point(place,0)})
}

pub(super) fn personal(state: &Value, actor: &str, payload: &mut Value) {
    let under_guard = held_at(state, actor);
    let place = match payload["resolution"].as_str() {
        Some("hearing") if arrived(state, actor) => transfer(COURT, "court"),
        Some("surrender") if arrived(state, actor) => {
            let mut cell = transfer(CELL, "prison");
            cell["release"] = point(GATE, 0);
            cell
        }
        Some("serve") if under_guard == Some("prison") => transfer(GATE, "street"),
        Some("escape") if under_guard == Some("prison") && payload["success"] == true => {
            transfer(BACK, "street")
        }
        Some("escape") if under_guard == Some("prison") => {
            let mut cell = transfer(CELL, "prison");
            cell["release"] = point(GATE, 0);
            cell
        }
        Some("explain" | "fine" | "withdraw") if under_guard == Some("court") => {
            transfer(COURT_STEPS, "street")
        }
        _ => return,
    };
    payload["city_transfer"] = place;
}

/// Отдельная встреча на дороге сама отсчитывает весь срок в одном ходе.
pub(super) fn roadside(state: &Value, actor: &str, payload: &mut serde_json::Map<String, Value>) {
    if arrived(state, actor) {
        payload.insert("city_transfer".into(), transfer(GATE, "street"));
    }
}

pub(super) fn crown(state: &Value, payload: &mut Value) {
    let Some(ids) = payload["survivors"].as_array() else {
        return;
    };
    if ids.is_empty()
        || !ids
            .iter()
            .all(|v| v.as_str().is_some_and(|id| arrived(state, id)))
    {
        return;
    }
    let (to, venue) = match payload["status"].as_str() {
        Some("held") if payload["venue"] == "court" => (COURT, "court"),
        Some("held" | "caught") => (CELL, "prison"),
        Some("released") => (COURT_STEPS, "street"),
        Some("escaped") => (BACK, "street"),
        Some("sentenced" | "served") => (GATE, "street"),
        _ => return,
    };
    let positions: Vec<_> = ids
        .iter()
        .enumerate()
        .map(|(index, id)| json!({"hero":id,"world":point(to,index)}))
        .collect();
    payload["city_transfer"] = json!({"version":1,"party":positions});
    if venue != "street" {
        payload["venue"] = json!(venue);
    }
}

fn move_to(state: &mut Value, hero: &str, world: &Value) {
    if world["location_id"] != CITY || !world["x"].is_number() || !world["z"].is_number() {
        return;
    }
    if let Some(position) = state["mechanics"]["positions"]
        .get_mut(hero)
        .and_then(Value::as_object_mut)
    {
        position.insert("world".into(), world.clone());
    }
}

fn release(state: &mut Value, hero: &str) {
    if let Some(rows) = state["mechanics"]
        .get_mut("city_justice")
        .and_then(Value::as_object_mut)
    {
        rows.shift_remove(hero);
        if rows.is_empty() {
            state["mechanics"]
                .as_object_mut()
                .unwrap()
                .shift_remove("city_justice");
        }
    }
}

/// После применения закона доступны фактические сроки и исход побега.
/// Старые события без city_transfer не меняют координаты.
pub(crate) fn apply(state: &mut Value, event: &Value) {
    if !in_town(state) {
        return;
    }
    let kind = event["event_type"].as_str();
    if kind == Some("TimeAdvanced") {
        let Some(rows) = state["mechanics"]["city_justice"].as_object() else {
            return;
        };
        let expired: Vec<_> = rows
            .iter()
            .filter(|(id, r)| r["venue"] == "prison" && custody_for(state, id).is_none())
            .map(|(id, r)| (id.clone(), r["release"].clone()))
            .collect();
        for (actor, exit) in expired {
            move_to(state, &actor, &exit);
            release(state, &actor);
        }
        return;
    }
    let p = &event["payload"];
    let transit = &p["city_transfer"];
    if transit["version"] != 1 {
        return;
    }
    if kind == Some("CrownCustodyChanged") {
        for row in transit["party"].as_array().into_iter().flatten() {
            if let Some(hero) = row["hero"].as_str().filter(|_| {
                p["survivors"]
                    .as_array()
                    .is_some_and(|ids| ids.contains(&row["hero"]))
            }) {
                move_to(state, hero, &row["world"]);
            }
        }
        return;
    }
    let Some(actor) = event["actor_id"].as_str() else {
        return;
    };
    match kind {
        Some(JUSTICE_EVENT) if p["policy_id"] == JUSTICE_POLICY_ID && p["actor_id"] == actor => {}
        Some(INQUIRY_EVENT) if p["policy_id"] == INQUIRY_POLICY_ID => {}
        Some("GuardEncounterResolved")
            if p["hero_id"] == actor && p["resolution"] == "surrender" => {}
        _ => return,
    }
    let venue = &transit["venue"];
    if venue == "prison"
        && !custody_for(state, actor).is_some_and(|row| row["case_key"] == p["case_key"])
    {
        return;
    }
    move_to(state, actor, &transit["world"]);
    if venue == "court" || venue == "prison" {
        let rows = js::object_mut(&mut state["mechanics"], "city_justice");
        rows.insert(
            actor.to_owned(),
            json!({"case_key":p["case_key"],"venue":venue,"release":transit["release"]}),
        );
    } else {
        release(state, actor);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sk_scenario::campaign_scenario::{build_scenario_arc_plan, scenario_for_world_template};

    fn city() -> Value {
        let arc = build_scenario_arc_plan(scenario_for_world_template("astohan-plains").unwrap());
        json!({
            "scene":{"location_id":CITY},"campaignConcept":{"arc":arc},
            "partyMemberIds":["first","second"],
            "players":[{"id":"first","hp":12},{"id":"second","hp":12}],
            "mechanics":{"positions":{"first":{"x":2,"y":3},"second":{"x":4,"y":2}}}
        })
    }

    #[test]
    fn audience_is_not_stormberg_before_departure_and_old_events_stay_put() {
        let mut state = city();
        let mut payload = json!({"status":"held","survivors":["first","second"]});
        let old = payload.clone();
        crown(&state, &mut payload);
        assert_eq!(old, payload);
        state["dialogues"] = json!({"astohan-ares":{"chosen":{"depart":["first"]}}});
        crown(&state, &mut payload);
        assert_eq!(old, payload, "первый выбор не уводит другого героя");
        state["dialogues"]["astohan-ares"]["chosen"]["depart"] = json!(["first", "second"]);
        let previous = state.clone();
        apply(
            &mut state,
            &json!({"event_type":"CrownCustodyChanged","payload":old}),
        );
        apply(
            &mut state,
            &json!({"event_type":JUSTICE_EVENT,"actor_id":"first","payload":{"policy_id":JUSTICE_POLICY_ID,"resolution":"surrender","actor_id":"first"}}),
        );
        assert_eq!(
            state, previous,
            "старые события не перемещают героев при replay"
        );
        for (status, place) in [
            ("held", CELL),
            ("caught", CELL),
            ("escaped", BACK),
            ("released", COURT_STEPS),
            ("served", GATE),
            ("sentenced", GATE),
        ] {
            let mut result = json!({"status":status,"survivors":["first"]});
            crown(&state, &mut result);
            apply(
                &mut state,
                &json!({"event_type":"CrownCustodyChanged","payload":result}),
            );
            assert_eq!(
                state["mechanics"]["positions"]["first"]["world"],
                point(place, 0)
            );
            assert_eq!(
                state["mechanics"]["positions"]["second"],
                previous["mechanics"]["positions"]["second"]
            );
        }
    }

    #[test]
    fn only_a_local_ground_floor_case_can_move_a_hero() {
        let mut state = city();
        let mut order = json!({"resolution":"surrender"});
        personal(&state, "first", &mut order);
        assert!(order["city_transfer"].is_null());
        state["mechanics"]["positions"]["first"]["world"] = point(COURT, 0);
        state["scene"]["level"] = json!({"index":1});
        personal(&state, "first", &mut order);
        assert!(order["city_transfer"].is_null());
        state["scene"]["level"]["index"] = json!(0);
        state["scene"]["location_id"] = json!("astohan-mittlayd");
        personal(&state, "first", &mut order);
        assert!(order["city_transfer"].is_null());
        state["scene"]["location_id"] = json!(CITY);
        personal(&state, "first", &mut order);
        assert_eq!(order["city_transfer"]["world"], point(CELL, 0));
    }
}
