//! Звук в пределах текущей сцены. Список слушателей остаётся у ведущего.
//! Открывать карту по звуку или считать услышанное увиденным нельзя.

use crate::core::{command_with, event_from};
use crate::tactical_geometry::{actor_point, combat_ray, footprint_cells, line_cells, Scene};
use serde_json::{json, Value};
use sk_core::game;
use sk_geometry::Point;
use sk_npc_world::npc_positioning::{npc_combat_actor_for, present_scene_npcs};

fn quiet(scene: &Scene<'_>, point: Point) -> bool {
    game::mechanics(scene.state)["active_effects"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|e| {
            e["spell_id"] == "silence"
                && crate::areas::shape::position_in_effect_in(scene, Some(point), e, None)
        })
}

pub(super) fn hears(scene: &Scene<'_>, origins: &[Point], listener: &Value, feet: f64) -> bool {
    let state = scene.state;
    let id = game::actor_id(listener);
    let conditions = game::condition_ids(state, &id);
    if listener["deafened"] == true
        || conditions.contains("deafened")
        || conditions.contains("unconscious")
        || conditions.contains("banished")
        || listener["alive"] == false
        || listener["location_id"]
            .as_str()
            .is_some_and(|s| !s.is_empty() && s != crate::scene_maps::scene_location_id(state))
        || listener["level_index"]
            .as_i64()
            .is_some_and(|i| i != crate::scene_maps::scene_level_index(state))
    {
        return false;
    }
    let cells = footprint_cells(Some(listener), actor_point(state, &id));
    // «Защитный ветер» лишает слуха, но не мешает звуку
    // возникать внутри вихря и распространяться за его пределы.
    if game::mechanics(state)["active_effects"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|effect| {
            effect["spell_id"] == "warding-wind"
                && cells.iter().any(|&p| {
                    crate::areas::shape::position_in_effect_in(scene, Some(p), effect, None)
                })
        })
    {
        return false;
    }
    origins.iter().any(|&a| {
        !quiet(scene, a)
            && cells.iter().any(|&b| {
                let distance = (a.x - b.x).abs().max((a.y - b.y).abs()) * 5.0;
                if distance > feet || (scene.cells().is_empty() && distance > 6000.0) {
                    return false;
                }
                let ray = combat_ray(scene, a, b);
                if ray.blocked {
                    return false;
                }
                let path = if scene.cells().is_empty() {
                    line_cells(a, b)
                } else {
                    ray.trajectory
                };
                !path.into_iter().any(|point| quiet(scene, point))
            })
    })
}

pub(crate) fn hears_speech(state: &Value, speaker: &str, listener: &Value) -> bool {
    let origins = footprint_cells(
        game::find_actor(state, speaker),
        actor_point(state, speaker),
    );
    // Дальность речи проверена самим заклинанием, включая метамагию.
    hears(&Scene::new(state), &origins, listener, f64::INFINITY)
}

pub(crate) fn thunder(
    state: &Value,
    command: &Value,
    source: &str,
    spell: &str,
    events: &mut Vec<Value>,
) {
    let feet = match spell {
        "thunderclap" => 100,
        "thunder-step" | "thunderous-smite" | "thunderwave" => 300,
        _ => return,
    };
    if !game::uses_2014(state) {
        return;
    }
    let scene = Scene::new(state);
    let origins = footprint_cells(game::find_actor(state, source), actor_point(state, source));
    if origins.iter().all(|&p| quiet(&scene, p)) {
        return;
    }
    let mut listeners = Vec::new();
    let mut hostile = false;
    let enemy = game::is_enemy_actor(state, source);
    for actor in game::list_actors(state) {
        let id = game::actor_id(actor);
        if id != source
            && game::is_living_actor(actor)
            && hears(&scene, &origins, actor, feet as f64)
        {
            hostile |= game::is_enemy_actor(state, &id) != enemy;
            listeners.push(id);
        }
    }
    for npc in present_scene_npcs(state) {
        let id = game::actor_id(&npc);
        if id == source || game::find_actor(state, &id).is_some() {
            continue;
        }
        if let Some(actor) = npc_combat_actor_for(state, &npc["id"]) {
            if game::is_living_actor(&actor) && hears(&scene, &origins, &actor, feet as f64) {
                listeners.push(id);
            }
        }
    }
    let private = command_with(command, "visibility", json!("gm_only"));
    events.push(event_from(
        &private,
        "SpellThunderHeard",
        Some(json!({
            "schema_version":1,"spell_id":spell,"radius_feet":feet,"witness_ids":listeners
        })),
        Some(&json!([])),
    ));
    // Удар оружием сам снимает скрытность, даже при промахе.
    if hostile && spell != "thunderous-smite" && game::has_condition(state, source, "hidden") {
        events.push(event_from(
            &private,
            "ConditionRemoved",
            Some(json!({"condition":"hidden","trigger":"thunder","spell_id":spell})),
            Some(&json!([source])),
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn hall() -> Value {
        let cells: Vec<_> = (0..256)
            .map(|i| json!({"x":i%64,"y":i/64,"type":"floor"}))
            .collect();
        let foe = |id: &str, x: i64| json!({"id":id,"x":x,"y":1,"hp":8,"alive":true});
        json!({"ruleset_id":"dnd_5e_2014","scene":{"location_id":"hall","cells":cells},
            "players":[foe("bard",1)],"enemies":[foe("near",2),foe("edge",21),foe("far",61),foe("out",62)],
            "mechanics":{"conditions":{"bard":[{"id":"hidden"}]}}})
    }
    fn boom(state: &Value, spell: &str) -> Vec<Value> {
        let mut events = vec![];
        thunder(
            state,
            &json!({"actor_id":"bard"}),
            "bard",
            spell,
            &mut events,
        );
        events
    }

    #[test]
    fn exact_radii_private_witnesses_and_stealth() {
        let mut state = hall();
        let events = boom(&state, "thunderclap");
        assert_eq!(events[0]["payload"]["witness_ids"], json!(["near", "edge"]));
        assert_eq!(events[1]["event_type"], "ConditionRemoved");
        assert_eq!(events[1]["target_ids"], json!(["bard"]));
        assert!(events.iter().all(|e| e["visibility"] == "gm_only"));
        for spell in ["thunderwave", "thunder-step", "thunderous-smite"] {
            assert_eq!(
                boom(&state, spell)[0]["payload"]["witness_ids"],
                json!(["near", "edge", "far"])
            );
        }
        state["mechanics"]["conditions"]["near"] = json!([{"id":"unconscious"}]);
        state["enemies"][1]["location_id"] = json!("other");
        state["enemies"][2]["deafened"] = json!(true);
        let events = boom(&state, "thunderwave");
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["payload"]["witness_ids"], json!([]));
        state["enemies"][1]["location_id"] = json!("hall");
        state["scene"]["cells"][70]["type"] = json!("wall");
        assert_eq!(
            boom(&state, "thunderwave")[0]["payload"]["witness_ids"],
            json!([])
        );
    }

    #[test]
    fn wind_deafens_listeners_but_permits_sound_to_pass() {
        let mut state = hall();
        state["mechanics"]["active_effects"] = json!([{"spell_id":"warding-wind",
            "source_actor":"near","follows_source":true,"radius_feet":10,"area_shape":"sphere"}]);
        assert!(!hears_speech(&state, "bard", &state["enemies"][0]));
        assert!(hears_speech(&state, "bard", &state["enemies"][1]));
        assert_eq!(
            boom(&state, "thunderwave")[0]["payload"]["witness_ids"],
            json!(["edge", "far"])
        );
        state["mechanics"]["positions"]["near"] = json!({"x":20,"y":1});
        assert!(!hears_speech(&state, "bard", &state["enemies"][1]));
        assert!(hears_speech(&state, "bard", &state["enemies"][2]));
    }

    #[test]
    fn silence_stops_a_ray_but_not_an_exposed_part_of_the_body() {
        let mut state = hall();
        let words = |s: &Value| hears_speech(s, "bard", &s["enemies"][1]);
        assert!(words(&state));
        state["mechanics"]["active_effects"] =
            json!([{"spell_id":"silence","cells":[{"x":8,"y":1}]}]);
        assert!(!words(&state));
        assert_eq!(
            boom(&state, "thunderwave")[0]["payload"]["witness_ids"],
            json!(["near"])
        );
        state["mechanics"]["active_effects"][0]["cells"] = json!([{"x":21,"y":1}]);
        assert!(!words(&state));
        state["enemies"][1]["footprint"] = json!({"version":1,"size":2});
        state["enemies"][1]["size"] = json!("large");
        assert!(words(&state));
        state["mechanics"]["active_effects"][0]["cells"] = json!([{"x":1,"y":1}]);
        assert!(!words(&state));
        assert!(boom(&state, "thunderclap").is_empty());
    }
}

/// Шум бури мешает различить звуки, но не делает существ глухими.
pub(crate) fn storm_penalty(state: &Value, id: &str, skill: &str, sense: Option<&Value>) -> bool {
    if !game::uses_2014(state) || skill != "perception" || sense.and_then(Value::as_str) != Some("hearing") {
        return false;
    }
    let Some(at) = actor_point(state,id) else { return false };
    game::mechanics(state)["active_effects"].as_array().into_iter().flatten().any(|zone| {
        if zone["spell_id"] != "storm-sphere" {return false;}
        let center = crate::areas::aim::Area::effect(zone).map(|a| a.center).unwrap_or_else(||Point::from_value(zone.get("center")));
        crate::areas::aim::distance(state,id,at,center) <= zone["radius_feet"].as_f64().unwrap_or(20.) + 30.
    })
}
