//! Сфера задевает только подтверждённые сервером позиции текущей сцены.
use crate::core::{command_with, event_from};
use crate::geometry::stormberg::{magic, residents};
use crate::pause::Step;
use serde_json::{json, Value};
use sk_core::game;
use sk_society::npc_assault::{ASSAULT_EVENT_TYPE, ASSAULT_POLICY_ID};

pub(crate) fn targets(state: &Value, center: &Value, radius: f64, corners: bool) -> Vec<Value> {
    let mut people: Vec<_> = residents::active_posts(state)
        .filter(|(_, post)| magic::hits(center, post, radius, corners))
        .map(|(r, post)| {
            let mut profile = residents::vitals::profile(state, r);
            profile["world"] = post;
            profile
        })
        .collect();
    // Каталог индексирован HashMap. Порядок событий не должен зависеть от процесса.
    people.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    people
}

pub(crate) fn validate(state: &Value, people: &[Value]) -> Step {
    if people.iter().any(|p| !p["id"].is_string()) {
        return Err(crate::pause::rule(
            "Не найден боевой профиль жителя.",
            "WORLD_RESIDENT_PROFILE_MISSING",
        ));
    }
    let ids: Vec<_> = people
        .iter()
        .filter_map(|p| p["id"].as_str().map(str::to_owned))
        .collect();
    match crate::society_helpers::protected_npc_harm_refusal(state, &ids) {
        Some(error) => Err(error),
        None => Ok(()),
    }
}

/// Дорожная стоянка не задаёт координаты существ. Учитываем только
/// живых открытых противников с собственной позицией в текущей сцене.
pub(crate) fn hostiles(
    state: &Value,
    center: &Value,
    radius: f64,
    corners: bool,
    actor: &str,
) -> Vec<Value> {
    state["enemies"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|enemy| {
            let id = game::actor_id(enemy);
            let post = &state["mechanics"]["positions"][&id]["world"];
            !id.is_empty()
                && post["location_id"] == state["scene"]["location_id"]
                && magic::hits(center, post, radius, corners)
                && ["visibility", "visibility_level", "visibilityLevel"]
                    .iter()
                    .all(|key| {
                        enemy
                            .get(*key)
                            .is_none_or(|v| v == "public" || v == "party")
                    })
                && ["party_id", "party_ids", "partyId", "partyIds"]
                    .iter()
                    .all(|key| enemy.get(*key).is_none())
                // Защищённое лицо требует отказа всей заявке до списания.
                // Фильтр подчинения здесь молча исключил бы такую цель.
                && game::player_actor(state, &id).is_none()
                && game::is_living_actor(enemy)
                && enemy["hidden"] != true
                && !game::has_condition(state, &id, "hidden")
                && crate::geometry::footprint::actor_footprint_visible(state, &id, None)
                && !crate::spells::visibility::unseen(state, actor, &id)
        })
        .cloned()
        .collect()
}

fn combat_position(state: &Value, id: &str) -> Option<Value> {
    use crate::geometry::stormberg::road;
    let pos = &state["mechanics"]["positions"][id];
    let loc = &state["scene"]["location_id"];
    if let Some(site) = state["world_assault"].get("site") {
        road::assault_world(site, pos, loc)
    } else {
        road::world(state["road_fight"].get("site")?, pos, loc)
    }
}

/// В инициативе житель получает обычный DamageApplied. Объединяем основной
/// урон и добавочные кости в одно показание на цель. Первое нападение
/// происходит до начала боя и уже имеет собственное событие.
pub(crate) fn initiative_assaults(state: &Value, command: &Value, events: &[Value]) -> Vec<Value> {
    let actor = command["actor_id"].as_str().unwrap_or_default();
    if !state["world_assault"].is_object()
        || !game::combat_active(state)
        || game::player_actor(state, actor).is_none()
        || !matches!(command["command_type"].as_str(), Some("MakeAttack" | "CastSpell"))
    {
        return vec![];
    }
    let mut reports = vec![];
    for enemy in state["enemies"].as_array().into_iter().flatten() {
        let id = game::actor_id(enemy);
        if enemy["world_resident"] != true
            || enemy["origin"]["npc_id"].is_string()
            || !game::is_living_actor(enemy)
            || events.iter().any(|e| {
                matches!(e["event_type"].as_str(), Some("NpcAssaulted" | "NpcHarmed" | "NpcDied"))
                    && e["payload"]["npc_id"] == id
            })
        {
            continue;
        }
        let mut damage = 0;
        let mut dead = false;
        for e in events.iter().filter(|e| {
            e["event_type"] == "DamageApplied" && e["actor_id"] == actor
                && e["target_ids"][0] == id && e["payload"]["retaliation"] != true
        }) {
            let p = &e["payload"];
            let (Some(before), Some(after)) = (p["hp_before"].as_i64(), p["hp_after"].as_i64()) else { continue };
            if before > after {
                damage += before - after;
                dead = after == 0;
            }
        }
        if damage == 0 {
            continue;
        }
        let Some(world) = combat_position(state, &id) else { continue };
        let person = json!({"id":id,"name":enemy["name"],"world":world,"hit":true,"damage":damage,"dead":dead});
        let source = command_with(command, "world_aim", world);
        let Some(mut report) = react(state, &source, &[person]).pop() else { continue };
        // Погибшие и оглушённые той же атакой не дают показаний.
        let payload = &mut report["payload"];
        if let Some(ids) = payload["witness_ids"].as_array_mut() {
            ids.retain(|witness| !events.iter().any(|e| {
                (e["event_type"] == "DamageApplied" && e["target_ids"][0] == *witness
                    && (e["payload"]["hp_after"] == 0 || e["payload"]["knocked_out"] == true))
                || (e["event_type"] == "ResidentDamaged" && e["payload"]["npc_id"] == *witness
                    && e["payload"]["dead"] == true)
            }));
            payload["identified"] = json!(ids.iter().any(|w| w == &id));
        }
        reports.push(report);
    }
    reports
}

pub(crate) fn react(state: &Value, command: &Value, people: &[Value]) -> Vec<Value> {
    if people.is_empty() {
        return vec![];
    }
    let actor = command["actor_id"].as_str().unwrap_or_default();

    let visible =
        |p: &Value| magic::sees_world_cast(state, actor, &p["world"], &command["world_aim"]);
    let in_combat = game::combat_active(state);
    let origin = if in_combat {
        combat_position(state, actor)
    } else {
        magic::position(state, actor)
    };
    let actors = game::list_actors(state);
    let mut witnesses: Vec<_> = residents::active_posts(state)
        .filter_map(|(r, post)| {
            if r.id == actor {
                return None;
            }
            if in_combat {
                if let Some(a) = actors
                    .iter()
                    .find(|a| game::actor_id(a) == r.id || a["origin"]["npc_id"] == r.id)
                {
                    if !game::is_living_actor(a) || game::actor_id(a) == actor || game::has_condition(state, &r.id, "unconscious") {
                        return None;
                    }
                    return Some((r, combat_position(state, &game::actor_id(a))?));
                }
            }
            Some((r, post))
        })
        .filter(|(r, post)| {
            // Свидетель видит и нападавшего, и место происшествия.
            origin
                .as_ref()
                .is_some_and(|from| magic::hits(post, from, 200., false))
                && magic::hits(post, &command["world_aim"], 60., false)
                && !people.iter().any(|p| p["id"] == r.id && p["dead"] == true)
                && !game::has_condition(state, actor, "hidden")
                && !crate::spells::visibility::unseen(state, &r.id, actor)
        })
        .collect();
    witnesses.sort_by_key(|(r, _)| &r.id);
    let weapon = command["command_type"] == "MakeAttack";
    let private = command_with(command, "visibility", json!("specific_player"));
    let hidden = command_with(command, "visibility", json!("gm_only"));
    people
        .iter()
        .map(|p| {
            let seen = visible(p) && (!in_combat || !crate::spells::visibility::unseen(state, actor, p["id"].as_str().unwrap_or_default()));
            let witnesses: Vec<_> = witnesses
                .iter()
                .filter(|(_, post)| magic::hits(post, &p["world"], 60., false))
                .map(|(r, _)| r.id.as_str())
                .collect();
            let name = if seen {
                p["name"].clone()
            } else {
                json!("мирный житель")
            };
            let payload = json!({
                "schema_version":2, "cause":if weapon {"world_weapon"}else{"world_spell"}, "policy_id":ASSAULT_POLICY_ID,
                "hero_id":actor, "npc_id":p["id"], "npc_name":name,
                "witness_ids":witnesses, "identified":witnesses.contains(&p["id"].as_str().unwrap_or_default()),
                "hit":p["hit"].as_bool().unwrap_or(true),"damage":p["damage"].as_i64().unwrap_or_default(),"dead":p["dead"]==true,
                "at_minutes":sk_social::npc_social::campaign_elapsed_minutes(state),
            });
            event_from(
                if seen { &private } else { &hidden },
                ASSAULT_EVENT_TYPE,
                Some(payload),
                Some(&json!([actor])),
            )
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    const CITY: &str = "astohan-stormberg";
    fn setup() -> (Value, Value) {
        let post = json!({"x":1099.5,"z":212.86,"floor":0,"location_id":CITY});
        let state = json!({
            "scene":{"location_id":CITY,"location":"Штормберг"},
            "players":[{"id":"hero","hp":30},{"id":"friend","hp":25}],
            "mechanics":{"positions":{"hero":{"world":{"location_id":CITY,"x":1099.5,"z":215.}}}},
            "worldMap":{"currentLocationId":CITY,"locations":[{"id":CITY,"regionId":"shore"}]}
        });
        (state, post)
    }
    #[test]
    fn only_on_shift_posts_on_current_floor() {
        let (mut state, mut center) = setup();
        let hits = targets(&state, &center, 20., true);
        assert!(hits.iter().any(|r| r["name"] == "Водонос Нильс"));
        assert!(hits.iter().any(|r| r["name"] == "Водоноска Фрида"));
        assert_eq!(hits, targets(&state, &center, 20., true));
        center["floor"] = json!(1);
        assert!(targets(&state, &center, 20., true).is_empty());
        center["floor"] = json!(0);
        state["mechanics"]["world_time"] = json!({"elapsed_minutes":720});
        assert!(!targets(&state, &center, 20., true)
            .iter()
            .any(|r| r["name"] == "Водонос Нильс"));
    }
    #[test]
    fn no_implicit_enemy_position_or_hidden_targets() {
        let (mut state, center) = setup();
        state["enemies"] = json!([{"id":"known","hp":8},{"id":"dead","hp":0},{"id":"other","hp":9},{"id":"missing","hp":9},{"id":"secret","hp":9,"visibility":"gm_only"}]);
        for id in ["known", "dead", "other", "secret"] {
            state["mechanics"]["positions"][id] = json!({"world":center});
        }
        state["mechanics"]["positions"]["other"]["world"]["floor"] = json!(1);
        let hit = hostiles(&state, &center, 20., true, "hero");
        assert_eq!(hit, vec![state["enemies"][0].clone()]);
    }

    #[test]
    fn surviving_bystander_witnesses_but_dead_victim_does_not() {
        let (mut state, center) = setup();
        let people = targets(&state, &center, 20., true);
        let mut victim = people
            .iter()
            .find(|p| p["name"] == "Водонос Нильс")
            .unwrap()
            .clone();
        let neighbor = people
            .iter()
            .find(|p| p["name"] == "Водоноска Фрида")
            .unwrap();
        let command = json!({"command_type":"CastSpell","actor_id":"hero","world_aim":center});
        let injury = |person: &Value, amount| {
            serde_json::from_value(residents::vitals::damage(
                &command, person, amount, "fire", true,
            ))
            .unwrap()
        };
        let id = victim["id"].as_str().unwrap().to_owned();
        let wound = injury(&victim, 1);
        residents::vitals::apply(&mut state, &wound);
        residents::vitals::apply(&mut state, &wound);
        victim = residents::vitals::by_id(&state, &id).unwrap();
        assert_eq!(victim["hp"], 3);
        victim["world"] = center.clone();
        let fatal = injury(&victim, 3);
        residents::vitals::apply(&mut state, &fatal);
        assert!(!targets(&state, &center, 20., true)
            .iter()
            .any(|p| p["id"] == id));
        victim["dead"] = json!(true);
        let assault = react(&state, &command, &[victim]).remove(0);
        let witnesses = assault["payload"]["witness_ids"].as_array().unwrap();
        assert!(witnesses.contains(&neighbor["id"]));
        assert!(!witnesses.contains(&json!(id)));
        assert_eq!(assault["payload"]["identified"], false);
    }

    #[test]
    fn unidentified_caster_does_not_create_false_testimony() {
        let (state, center) = setup();
        let mut people = targets(&state, &center, 20., true);
        people.truncate(1);
        people[0]["world"]["floor"] = json!(1);
        let event = react(
            &state,
            &json!({"actor_id":"hero","world_aim":center}),
            &people,
        )
        .remove(0);
        assert_eq!(event["visibility"], "gm_only");
        assert_eq!(event["payload"]["witness_ids"], json!([]));
        assert_ne!(event["payload"]["npc_name"], people[0]["name"]);
        let deed = sk_world_time::world_deeds::deed_from_event(&state, &event).unwrap();
        assert_eq!(deed["secret"], true);
    }
    #[test]
    fn replay_keeps_witnesses_and_blames_only_the_caster() {
        let (state, center) = setup();
        let people = targets(&state, &center, 20., true);
        let command = json!({"command_id":"cast1","actor_id":"hero","world_aim":center});
        let mut events = react(&state, &command, &people);
        assert!(events.len() >= 2);
        for (i, event) in events.iter_mut().enumerate() {
            assert_eq!(event["event_type"], "NpcAssaulted");
            event["event_id"] = json!(format!("e{i}"));
            event["payload"]["law_actor_id"] = json!("hero");
        }
        let replay = |mut state: Value| {
            for event in &events {
                crate::reduce::apply_event(
                    &mut state,
                    &serde_json::from_value(event.clone()).unwrap(),
                );
            }
            state
        };
        let after = replay(state.clone());
        assert_eq!(after, replay(state));
        let crime = &after["law"]["crimes"][0];
        assert_eq!(crime["actor_id"], "hero", "{crime}");
        assert_eq!(crime["points"], 2);
        assert!(crime["summary"].as_str().unwrap().contains("заклинанием"));
        let (resident, _) = residents::active_posts(&after)
            .find(|(r, _)| r.name == "Водонос Нильс")
            .unwrap();
        assert!(residents::rumors::reply(&after, "hero", resident)
            .unwrap()
            .0
            .contains("напали"));
        assert!(
            !residents::rumors::reply(&after, "friend", resident)
                .unwrap()
                .1
        );
    }

    #[test]
    fn street_law_only_direct_hero_damage_with_living_witnesses_is_reported() {
        use crate::geometry::stormberg::road;
        let (mut state, center) = setup();
        let mut victim = targets(&state, &center, 20., true).remove(0);
        let id = game::actor_id(&victim);
        victim["world_resident"] = json!(true);
        let hero = state["mechanics"]["positions"]["hero"]["world"].clone();
        let site = road::assault_site(&hero, std::slice::from_ref(&victim));
        state["mechanics"]["positions"]["hero"] = road::assault_local(&site, &hero).unwrap();
        state["mechanics"]["positions"][&id] = road::assault_local(&site, &victim["world"]).unwrap();
        state["mechanics"]["combat"]["active"] = json!(true);
        state["enemies"] = json!([victim]);
        state["world_assault"] = json!({"site":site});
        let mut command = json!({"actor_id":"hero","command_type":"CastSpell"});
        let hit = |actor: &str, before: i64, after: i64| json!({"event_type":"DamageApplied","actor_id":actor,
            "target_ids":[id],"payload":{"hp_before":before,"hp_after":after}});
        let wound = hit("hero", 4, 3);
        let death = hit("hero", 3, 0);
        let result = initiative_assaults(&state, &command, std::slice::from_ref(&wound));
        assert_eq!(result[0]["payload"]["damage"], 1);
        assert_eq!(result[0]["payload"]["dead"], false);
        assert_eq!(result[0]["payload"]["cause"], "world_spell");
        assert!(initiative_assaults(&state, &command, &[hit("hero", 4, 4)]).is_empty());
        assert!(initiative_assaults(&state, &command, &[hit("enemy", 4, 0)]).is_empty());
        command["actor_id"] = json!("enemy");
        assert!(initiative_assaults(&state, &command, &[hit("enemy", 4, 0)]).is_empty());
        command["actor_id"] = json!("hero");
        state["mechanics"]["conditions"]["hero"] = json!(["invisible"]);
        let reports = initiative_assaults(&state, &command, &[wound, death.clone()]);
        assert_eq!(reports.len(), 1);
        assert_eq!(reports[0]["payload"]["damage"], 4);
        assert_eq!(reports[0]["payload"]["witness_ids"], json!([]));
        state["mechanics"]["conditions"]["hero"] = json!([]);
        let others: Vec<_> = residents::active_posts(&state).map(|(r, _)| r.id.clone()).filter(|r| r != &id).collect();
        for other in others {
            state["mechanics"]["resident_vitals"][other] = json!({"hp":0,"max_hp":11,"dead":true});
        }
        let reports = initiative_assaults(&state, &command, &[death]);
        assert_eq!(reports[0]["payload"]["witness_ids"], json!([]));
        assert_eq!(sk_world_time::world_deeds::deed_from_event(&state, &reports[0]).unwrap()["secret"], true);
    }
}
