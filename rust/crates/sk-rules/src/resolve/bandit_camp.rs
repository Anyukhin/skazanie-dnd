//! Заказ на лагерь. Состав и карта выбираются до начала боя, в журнал
//! попадает их готовая версия. При возврате меняется только место отряда.
use super::{api, city_jobs, combat_lifecycle, world_time::DiceBridge, Resolve};
use crate::combat::encounter::{
    assemble_failure, encounter_assembly_input, is_empty_hero_seat, validate_encounter_placements,
};
use crate::context::Context;
use crate::core::{command_with, condition_ids_for, event_from};
use crate::pause::{rule, Flow, Interrupt};
use crate::scene::placement::{scene_advance_party_ids, scene_advance_party_positions};
use serde_json::{json, Value};
use sk_core::{game, js, Event};
use sk_encounters::encounter_assembler::place_table::{self, PlaceTable};

pub const ENTER: &str = "BanditCampEntered";
pub const LEAVE: &str = "BanditCampLeft";
const RETURN: &str = "bandit_camp_return";
const RULE: &str = "skazanie:bandit-camp-v1";

fn change(command: &Value, kind: &str, mut payload: Value) -> Value {
    payload["schema_version"] = json!(1);
    payload["policy_id"] = json!(RULE);
    let source = command_with(command, "visibility", json!("gm_only"));
    let mut event = event_from(&source, kind, Some(payload), Some(&json!([])));
    event["event_schema_version"] = json!(1);
    event
}

// Сначала выбираем специализацию банды для всей кампании. Листы и стоимость
// берёт общий сборщик для закреплённой редакции, численность решают кости.
fn gang(ruleset: &str, level: u64, seed: &str) -> Value {
    let classic = ruleset == "dnd_5e_2014";
    let veteran = if classic {
        "veteran"
    } else {
        "warrior-veteran"
    };
    let tough = if classic { "orc" } else { "tough" };
    let scout = if classic { "hobgoblin" } else { "scout" };
    let heavy = seed.as_bytes()[0] % 2 == 0;
    let (leader, role, second) = match level {
        0..=2 if heavy => ("guard", "Дозорный шайки", "bandit"),
        0..=2 => ("bandit", "Засадник", "guard"),
        3..=5 if heavy => (tough, "Вышибала", "bandit"),
        3..=5 => (scout, "Дозорный налётчиков", "bandit"),
        6..=9 if heavy => ("berserker", "Громила", tough),
        6..=9 => ("bandit-captain", "Атаман", scout),
        _ if heavy => (veteran, "Предводитель дружины", "berserker"),
        _ => ("bandit-captain", "Главарь разбойников", veteran),
    };
    let prefix = if classic {
        "dnd_5e_2014:monster:"
    } else {
        "srd_5_2_1:"
    };
    json!({"id":format!("camp-{leader}"),"weight":1,"creatures":[
        {"id":format!("{prefix}{leader}"),"name":role,"min":1,"max":3},
        {"id":format!("{prefix}{second}"),"min":0,"max":5}
    ]})
}

fn camp_identity(state: &Value, job: &Value) -> (String, String) {
    let seed = sk_core::hash::sha256_hex(format!(
        "{}:{}:{}",
        state["sessionCode"], state["worldMap"]["seed"], job["id"]
    ));
    let location = format!("bandit-camp-{}", &seed[..16]);
    (seed, location)
}

pub(crate) fn active_job(state: &Value) -> Option<&str> {
    let id = state[RETURN]["job_id"].as_str()?;
    let encounter = &state["mechanics"]["encounter"];
    let job = &state["city_jobs"][id];
    (state["mechanics"]["combat"]["active"] == true
        && encounter["status"] == "active"
        && encounter["city_job_id"] == id
        && job["id"] == id
        && job["kind"] == "bandits"
        && job["stage"] == "investigating"
        && state["scene"]["location_id"] == camp_identity(state, job).1)
        .then_some(id)
}

pub(super) fn start(r: &mut Resolve<'_>, job: &Value) -> Flow {
    crate::validate::assert_scene_change_available(&r.state)?;
    let state = &r.state;
    let members = scene_advance_party_ids(state);
    if state[RETURN].is_object()
        || state["agentInteraction"]["status"] == "pending"
        || matches!(
            state["mechanics"]["encounter"]["status"].as_str(),
            Some("staged" | "active")
        )
        || state["enemies"]
            .as_array()
            .into_iter()
            .flatten()
            .any(game::is_living_actor)
    {
        return Err(rule(
            "Сначала завершите текущую встречу.",
            "ENCOUNTER_ALREADY_PRESENT",
        ));
    }
    for id in &members {
        if game::player_actor(state, id)
            .is_some_and(|p| game::is_living_actor(p) && !is_empty_hero_seat(Some(p)))
            && !city_jobs::near_site(state, id, job, 8.)
        {
            return Err(rule(
                "Соберите отряд в восьми метрах от лагеря.",
                "BANDIT_PARTY_TOO_FAR",
            ));
        }
    }
    let (seed, location) = camp_identity(state, job);
    let generated=sk_director::adventure_director::generate_scene_geometry_with(&json!({
        "locationId":location,"theme":"лесная поляна","sceneKind":"road","location":"Лагерь бандитов",
        "description":"Вдоль дороги разбит лагерь разбойников. У палаток горит костёр.",
        "useLibrary":false,"seed":seed
    }),None).map_err(super::scene::director_halt)?;
    let mut map = generated.map;
    map.location_id = location.clone();
    let mut passage = super::scene::entrance_transition(&map, &super::scene::serialize(&map)?);
    let scene = &mut passage["scene"];
    scene["title"] = job["title"].clone();
    scene["location"] = json!("Лагерь бандитов");
    scene["location_id"] = json!(location);
    scene["turn"] = state["scene"]["turn"].clone();
    scene["theme"] = json!(map.theme);
    // В бою призванные союзники участвуют наравне с героями. Находим
    // свободную клетку для каждого, не перенося их городские координаты.
    let mut roster: Vec<_> = members
        .iter()
        .filter_map(|id| game::player_actor(state, id))
        .collect();
    roster.extend(
        state["actors"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|a| game::is_party_summon(a) && game::is_living_actor(a)),
    );
    let positions = scene_advance_party_positions(&json!({"players":roster}), &passage)?;
    r.events.push(change(&r.command,ENTER,json!({"job_id":job["id"],"actor_id":r.command["actor_id"],"scene":passage["scene"],"positions":positions})));
    let camp = r.project_events()?;
    let input = encounter_assembly_input(&camp, &Default::default())?;
    let level = job["level"].as_u64().unwrap_or(1);
    let ruleset = place_table::place_table_ruleset(camp.get("ruleset_id"));
    let variant = gang(ruleset, level, &seed);
    let forbidden = sk_scenario::campaign_scenario::scenario_forbidden_creature_types(&camp);
    let table = PlaceTable {
        variants: std::slice::from_ref(&variant),
        forbidden: &forbidden,
        arrival: false,
    };
    let request = json!({"ruleset_id":ruleset,"theme":"raiders","difficulty":if level<4{"medium"}else{"hard"},
        "scene":{"cells":input.cells},"party":input.party,"seed":format!("{seed}-{}",game::state_version(&camp))});
    let mut dice = DiceBridge {
        inner: &mut r.dice,
        halt: None,
    };
    let assembled = place_table::assemble_place_encounter(Some(&request), &table, &mut dice);
    if let Some(halt) = dice.halt.take() {
        return Err(halt.into());
    }
    let proposal = assembled.map_err(assemble_failure)?.ok_or_else(|| {
        rule::<Interrupt>(
            "Этот лагерь слишком опасен для отряда.",
            "BANDIT_CAMP_TOO_STRONG",
        )
    })?;
    let mut proposal = validate_encounter_placements(&camp, proposal)?;
    proposal["city_job_id"] = job["id"].clone();
    combat_lifecycle::record_encounter(r, proposal, &js::s(camp["scene"].get("location")))?;
    let staged = r.project_events()?;
    let command = json!({"command_type":"StartCombat","command_id":format!("camp:{}",r.command["command_id"]),
        "actor_id":r.command["actor_id"],"server_authoritative":true,"expected_state_version":staged["state_version"]});
    let context = Context::from_json(
        &json!({"isDirector":true,"serverAuthoritativeCombat":true,"__resolve_depth":r.depth+1}),
    );
    let started =
        api::resolve_command_inner(&command, &staged, &mut r.dice, &context, &mut *r.uuid)?;
    r.events.extend(started.events);
    r.rolls.extend(started.rolls);
    Ok(())
}

pub(super) fn finish(r: &mut Resolve<'_>, reason: &str) {
    let state = &r.state;
    let back = &state[RETURN];
    let Some(id) = back["job_id"].as_str() else {
        return;
    };
    let encounter = &state["mechanics"]["encounter"];
    let job = &state["city_jobs"][id];
    let mut captured = false;
    let victory = reason == "enemies_defeated"
        && encounter["city_job_id"] == id
        && encounter["status"] == "active"
        && job["stage"] == "investigating"
        && job["kind"] == "bandits"
        && scene_advance_party_ids(state)
            .iter()
            .any(|id| game::player_actor(state, id).is_some_and(game::is_living_actor))
        && encounter["enemy_ids"].as_array().is_some_and(|ids| {
            !ids.is_empty()
                && ids.iter().all(|enemy| {
                    let Some(actor) = enemy.as_str() else {
                        return false;
                    };
                    if condition_ids_for(state, actor).contains("fled") {
                        return false;
                    }
                    let Some(target) = state["enemies"]
                        .as_array()
                        .and_then(|list| list.iter().find(|e| e["id"] == actor))
                    else {
                        return false;
                    };
                    if r.events.iter().any(|e| {
                        e["event_type"] == "CaptiveTaken"
                            && e["payload"]["captive"]["actor_id"] == actor
                    }) {
                        captured = true;
                        return true;
                    }
                    game::actor_hp(target) == 0 && target["alive"] == false
                })
        });
    r.events.push(change(
        &r.command,
        LEAVE,
        json!({"job_id":id,"encounter_id":encounter["id"],"cleared":victory}),
    ));
    if victory {
        if let Some(actor) = back["actor_id"].as_str() {
            r.events.push(city_jobs::victory_event(
                &r.command,
                job,
                actor,
                if captured { "captured" } else { "defeated" },
            ));
        }
    }
}

pub(crate) fn apply(state: &mut Value, event: &Event) -> crate::reduce::Reduced {
    let p = &event.payload;
    if p["schema_version"] != 1 || p["policy_id"] != RULE {
        return Ok(());
    }
    if event.event_type == ENTER && !state[RETURN].is_object() {
        let mut saved = json!({"job_id":p["job_id"],"actor_id":p["actor_id"]});
        for key in ["scene", "entities", "mapFeedback"] {
            if let Some(value) = state.get_mut(key) {
                saved[key] = value.take()
            }
        }
        saved["positions"] = state["mechanics"]["positions"].take();
        state[RETURN] = saved;
        state["scene"] = p["scene"].clone();
        state["entities"] = json!([]);
        state["mapFeedback"] = json!([]);
        state["mechanics"]["positions"] = json!({});
        for pos in p["positions"].as_array().into_iter().flatten() {
            if let Some(id) = pos["actor_id"].as_str() {
                state["mechanics"]["positions"][id] = json!({"x":pos["x"],"y":pos["y"]});
                game::replace_actor(state, id, |actor| {
                    actor["x"] = pos["x"].clone();
                    actor["y"] = pos["y"].clone()
                });
            }
        }
        crate::scene::placement::reveal_scene_cells(
            state,
            p["positions"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default(),
        )?;
    } else if event.event_type == LEAVE
        && state[RETURN].is_object()
        && state[RETURN]["job_id"] == p["job_id"]
        && state["mechanics"]["encounter"]["id"] == p["encounter_id"]
    {
        let mut saved = state.as_object_mut().unwrap().shift_remove(RETURN).unwrap();
        let camp = crate::scene_maps::scene_location_id(state);
        if let Some(maps) = state["locationMaps"].as_object_mut() {
            maps.shift_remove(&camp);
        }
        for key in ["scene", "entities", "mapFeedback"] {
            if let Some(value) = saved.get_mut(key) {
                state[key] = value.take()
            } else {
                js::delete(state, key)
            }
        }
        // Не откатываем состояния и снаряжение участников. Выжившие враги
        // оставшегося лагеря не должны появиться на улицах города.
        if p["cleared"] != true {
            state["enemies"] = json!([])
        } else {
            // Для расчёта опыта остаются листы поверженных противников,
            // но на карте города у них нет ни фишек, ни доступной добычи.
            for enemy in state["enemies"].as_array_mut().into_iter().flatten() {
                js::delete(enemy, "x");
                js::delete(enemy, "y");
            }
        }
        let positions = saved["positions"].take();
        for (id, pos) in positions.as_object().into_iter().flatten() {
            if let Some(actor) = game::find_actor_mut(state, id) {
                actor["x"] = pos["x"].clone();
                actor["y"] = pos["y"].clone();
            }
        }
        state["mechanics"]["positions"] = positions;
    }
    Ok(())
}
