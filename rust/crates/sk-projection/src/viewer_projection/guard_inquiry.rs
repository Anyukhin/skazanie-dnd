//! Личная карточка дознания. В неё не попадают источники поступка,
//! имена соседей, текст заявки и сведения из закрытых участков карты.
use serde_json::{json, Value};
use sk_geometry::Point;
use sk_npc_world::npc_positioning::guard_response::{inquiry, GuardInquiry, INQUIRY_RADIUS};
use sk_rules::tactical_geometry::{actor_point, shortest_tactical_path, PathOptions, Scene};
use sk_tactical::tactical_map::cell_at;

/// Та же точка для кнопки и свободного действия. Команда перемещения
/// заново проверяет путь и наличие дела на актуальном состоянии.
pub fn guard_escape_to(state: &Value, actor_id: &str) -> Option<Value> {
    exit_cell(state, &inquiry(state, actor_id)?)
}

fn exit_cell(state: &Value, case: &GuardInquiry) -> Option<Value> {
    if sk_rules::core::speed_zero_condition_for(state, &case.hero_id).is_some() {
        return None;
    }
    let scene = Scene::new(state);
    let map = scene.map()?;
    let from = actor_point(state, &case.hero_id)?;
    let (gx, gy) = case.guard_at;
    let radius = INQUIRY_RADIUS as i64 + 1;
    let burning = sk_rules::burning_surface::burning_cells(state);
    let safe = |p: Point| {
        let (x, y) = (p.x as i64, p.y as i64);
        cell_at(map, x, y).is_some_and(|c| c.revealed && c.passable && c.hazard_id.is_none())
            && scene.cell(p).is_some_and(|c| c["revealed"] == true)
            && !burning.contains(&(x, y))
            && sk_rules::areas::shape::active_area_effects_at_in(&scene, Some(p), None).is_empty()
    };
    let mut exits = Vec::new();
    for dx in -radius..=radius {
        for dy in -radius..=radius {
            if dx.abs().max(dy.abs()) == radius {
                let (x, y) = (gx + dx, gy + dy);
                let steps = x.abs_diff(from.x as i64) + y.abs_diff(from.y as i64);
                if steps <= 6 && safe(Point::new(x as f64, y as f64)) {
                    exits.push((steps, x, y));
                }
            }
        }
    }
    exits.sort_unstable();
    let options = PathOptions { tactical_map: Some(Some(map)), ..Default::default() };
    for (_, x, y) in exits {
        let to = Point::new(x as f64, y as f64);
        let Some(path) = shortest_tactical_path(state, &case.hero_id, to, options) else { continue };
        if path.len() <= 6 && path.iter().copied().all(safe)
            && sk_rules::geometry::movement::assert_voluntary_movement_path(state, &case.hero_id, from, to, &path).is_ok()
        {
            return Some(json!({"x":x,"y":y}));
        }
    }
    None
}

pub(super) fn project(room: &mut Value, state: &Value, actor: &Value) {
    if let Some(fields) = room.as_object_mut() {
        fields.shift_remove("guard_inquiry");
    }
    let Some(hero) = actor.as_str().filter(|s| !s.is_empty()) else { return };
    let npcs = super::arr(room.get("scene_npcs"));
    if !npcs.iter().any(|npc| npc["guard_call"]["arrived"] == true) {
        return;
    }
    let Some(case) = inquiry(state, hero) else { return };
    let visible = |id: &str, role: &str| npcs.iter().any(|npc| {
        npc["id"] == id && npc["alive"] == true && npc["guard_call"]["role"] == role && npc["guard_call"]["key"] == case.key
    });
    if !visible(&case.guard_id, "guard") || !visible(&case.witness_id, "witness") {
        return;
    }
    let (question, testimony) = match case.kind.as_str() {
        "theft" => ("Вы узнали вора? Можете показать?", "Да. Вот кто пытался меня обокрасть."),
        "violence" => ("Кто на вас напал? Можете показать?", "Да. Нападавший стоит перед нами."),
        _ => return,
    };
    let mut card = json!({
        "actor_id":hero, "key":case.key, "guard_id":case.guard_id, "witness_id":case.witness_id,
        "kind":case.kind, "question":question, "testimony":testimony, "escape_to":exit_cell(state, &case)
    });
    if let Some(id) = case.additional_witness_id.filter(|id| npcs.iter().any(|npc| npc["id"] == *id && npc["alive"] == true)) {
        card["additional_witness_id"] = json!(id);
        card["additional_testimony"] = json!(match case.kind.as_str() {
            "theft" => "Это было у меня на глазах. Рука уже тянулась к чужому карману.",
            _ => "Всё верно. Нападение было у меня на глазах.",
        });
    }
    room["guard_inquiry"] = card;
}

#[cfg(test)]
mod tests {
    use super::*;
    use sk_tactical::tactical_map::{create_tactical_map, legacy_cells_from_tactical_map, serialize_tactical_map, CellPatch, TacticalMapOptions};

    fn street() -> Value {
        let fill = CellPatch { passable:Some(true), revealed:Some(true), ..Default::default() };
        let map = create_tactical_map(&TacticalMapOptions { width:11, height:5, location_id:"street", fill:Some(fill), ..Default::default() }).unwrap();
        json!({
            "scene":{"location_id":"street","map":serialize_tactical_map(&map).unwrap(),"cells":legacy_cells_from_tactical_map(&map)},
            "partyMemberIds":["hero","other"],
            "players":[{"id":"hero","x":7,"y":2,"hp":8},{"id":"other","x":6,"y":2,"hp":8}],
            "mechanics":{"world_time":{"elapsed_minutes":15}},
            "social":{"npcs":[
                {"id":"victim","name":"Павел","location_id":"street","visibility":"party","available":true},
                {"id":"guard","name":"Ада","location_id":"street","role":"дозорная","tags":["station:1,2"],"visibility":"party","available":true}
            ]},
            "npc_world":{"placements":[
                {"npc_id":"guard","location_id":"street","x":5,"y":2},
                {"npc_id":"victim","location_id":"street","x":5,"y":1}
            ]},
            "world_deeds":{"deeds":[{"id":"private-deed","location_id":"street","subject":"Павел","kind":"theft","actor_ids":["hero"],
                "secret":false,"witness_ids":["victim","unseen"],"at_minutes":15,"source_event_ids":["private-event"]}]}
        })
    }

    #[test]
    fn only_the_accused_gets_the_question_and_a_known_exit() {
        let state = street();
        let key = inquiry(&state, "hero").unwrap().key;
        let mut room = json!({"scene_npcs":[
            {"id":"guard","alive":true,"guard_call":{"role":"guard","arrived":true,"key":key}},
            {"id":"victim","alive":true,"guard_call":{"role":"witness","key":key}}
        ]});
        project(&mut room, &state, &json!("hero"));
        let shown = &room["guard_inquiry"];
        assert_eq!(shown["key"], key);
        assert_eq!(shown["escape_to"], json!({"x":9,"y":2}));
        assert!(shown["question"].is_string() && shown["testimony"].is_string());
        assert!(!shown.to_string().contains("private-") && !shown.to_string().contains("unseen"));
        project(&mut room, &state, &json!("other"));
        assert!(room.get("guard_inquiry").is_none());
        assert!(guard_escape_to(&state, "other").is_none());
        room["scene_npcs"].as_array_mut().unwrap().pop();
        project(&mut room, &state, &json!("hero"));
        assert!(room.get("guard_inquiry").is_none());
    }

    #[test]
    fn hidden_witness_leaves_no_name_count_or_line_in_the_card() {
        let mut state = street();
        state["social"]["npcs"].as_array_mut().unwrap().push(json!({
            "id":"neighbour","name":"Дана","location_id":"street","visibility":"party","available":true
        }));
        state["npc_world"]["placements"].as_array_mut().unwrap().push(json!({
            "npc_id":"neighbour","location_id":"street","x":6,"y":1
        }));
        let key = inquiry(&state, "hero").unwrap().key;
        let mut room = json!({"scene_npcs":[
            {"id":"guard","alive":true,"guard_call":{"role":"guard","arrived":true,"key":key}},
            {"id":"victim","alive":true,"guard_call":{"role":"witness","key":key}}
        ]});
        project(&mut room, &state, &json!("hero"));
        let original = room["guard_inquiry"].clone();
        state["world_deeds"]["deeds"][0]["direct_witness_ids"] = json!(["neighbour"]);
        project(&mut room, &state, &json!("hero"));
        assert_eq!(room["guard_inquiry"], original);
        room["scene_npcs"].as_array_mut().unwrap().push(json!({"id":"neighbour","alive":true}));
        project(&mut room, &state, &json!("hero"));
        assert_eq!(room["guard_inquiry"]["additional_witness_id"], "neighbour");
        assert!(room["guard_inquiry"]["additional_testimony"].is_string());
        assert!(room["guard_inquiry"].get("witness_count").is_none());
        project(&mut room, &state, &json!("other"));
        assert!(room.get("guard_inquiry").is_none());
    }

    #[test]
    fn outcome_does_not_repeat_explanation_or_internal_evidence() {
        let event = json!({"event_type":"GuardInquiryResolved","actor_id":"hero","visibility":"party","payload":{
            "case_key":"0123456789abcdef01234567","verdict":"warning","kind":"theft","resolution":"explain",
            "explanation":"Личное объяснение","source_event_ids":["private-event"],"witness_id":"unseen","witness_count":2
        }});
        let projected = super::super::mechanics_for_viewer(Some(&json!([event])), Some(&json!({"role":"player"})),
            Some(&json!("other")), Some(&street())).unwrap().unwrap();
        assert_eq!(projected[0]["payload"], json!({
            "case_key":"0123456789abcdef01234567","verdict":"warning","kind":"theft","resolution":"explain"
        }));
    }
}
