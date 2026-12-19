//! Окно боя остаётся в той же локации. В журнал пишем рассчитанную
//! геометрию, точки входа и выхода, чтобы replay не зависел от нового атласа.
use super::{api, combat_lifecycle, road_events, world_time::DiceBridge, Resolve};
use crate::combat::encounter::{
    assemble_failure, encounter_assembly_input, is_empty_hero_seat, validate_encounter_placements,
};
use crate::context::Context;
use crate::core::{command_with, condition_ids_for, event_from};
use crate::geometry::stormberg::road;
use crate::pause::{rule, Flow, Interrupt};
use crate::scene::placement::scene_advance_party_ids;
use serde_json::{json, Value};
use sk_core::{game, js, Event};
use sk_encounters::encounter_assembler::place_table::{self, PlaceTable};
use sk_tactical::tactical_map::{tactical_map_from_legacy_cells, LegacyMapOptions};

pub(crate) const START: &str = "RoadFightStarted";
pub(crate) const FINISH: &str = "RoadFightFinished";
const RULE: &str = "skazanie:road-fight-v1";

fn change(command: &Value, kind: &str, mut payload: Value) -> Value {
    payload["schema_version"] = json!(1);
    payload["policy_id"] = json!(RULE);
    let src = command_with(command, "visibility", json!("gm_only"));
    let mut e = event_from(&src, kind, Some(payload), Some(&json!([])));
    e["event_schema_version"] = json!(1);
    e
}

fn roster(state: &Value, site: &Value) -> Result<Value, Interrupt> {
    let mut positions = json!({});
    let far = || {
        rule::<Interrupt>(
            "Соберите отряд в восьми метрах от засады.",
            "ROAD_PARTY_TOO_FAR",
        )
    };
    for id in scene_advance_party_ids(state) {
        let player = game::player_actor(state, &id);
        if is_empty_hero_seat(player) || crate::targets::is_dead_hero(state, &id) {
            continue;
        }
        let w = &state["mechanics"]["positions"][&id]["world"];
        if w["location_id"] != state["scene"]["location_id"] || w.get("floor").is_some() {
            return Err(far());
        }
        let pos = road::local(site, w).ok_or_else(far)?;
        if positions.as_object().unwrap().values().any(|other| {
            crate::geometry::walk::combat::overlap(
                &pos["combat_point"],
                1,
                &other["combat_point"],
                1,
            )
        }) {
            return Err(rule(
                "Разойдитесь немного, чтобы не мешать друг другу в бою.",
                "ROAD_PARTY_OVERLAP",
            ));
        }
        positions[&id] = pos;
    }
    Ok(positions)
}

fn free_cell(cells: &[Value], positions: &Value, x: i64, y: i64) -> Result<Value, Interrupt> {
    cells
        .iter()
        .filter(|c| {
            c["type"] == "floor"
                && !positions
                    .as_object()
                    .unwrap()
                    .values()
                    .any(|p| p["x"] == c["x"] && p["y"] == c["y"])
        })
        .min_by_key(|c| {
            (c["x"].as_i64().unwrap() - x).pow(2) + (c["y"].as_i64().unwrap() - y).pow(2)
        })
        .map(|c| json!({"x":c["x"],"y":c["y"]}))
        .ok_or_else(|| rule("Нет места для участников боя.", "ROAD_FIGHT_BLOCKED"))
}

pub(super) fn start(r: &mut Resolve<'_>) -> Flow {
    crate::validate::assert_scene_change_available(&r.state)?;
    let state = &r.state;
    let id = r.command["road_id"].as_str().unwrap_or_default().to_owned();
    let site = road_events::site(&id)
        .ok_or_else(|| rule::<Interrupt>("Встреча не найдена.", "ROAD_EVENT_UNAVAILABLE"))?;
    if state["road_fight"].is_object()
        || matches!(
            state["mechanics"]["encounter"]["status"].as_str(),
            Some("active" | "staged")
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
    let mut positions = roster(state, &site)?;
    let cells = road::cells(&site, &positions);
    for a in state["actors"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|a| game::is_party_summon(a) && game::is_living_actor(a))
    {
        let owner = a["ownerId"]
            .as_str()
            .or_else(|| a["owner_id"].as_str())
            .unwrap_or_default();
        let p = &positions[owner];
        let near = free_cell(
            &cells,
            &positions,
            p["x"].as_i64().unwrap_or(13),
            p["y"].as_i64().unwrap_or(13),
        )?;
        positions[game::actor_id(a)] = near;
    }
    let loc = state["scene"]["location_id"].as_str().unwrap_or_default();
    let map = tactical_map_from_legacy_cells(
        &cells,
        &LegacyMapOptions {
            location_id: loc,
            seed: &id,
            ..Default::default()
        },
    )
    .map_err(|_| rule::<Interrupt>("Не удалось подготовить место боя.", "ROAD_FIGHT_BLOCKED"))?;
    let scene =
        super::scene::entrance_transition(&map, &super::scene::serialize(&map)?)["scene"].clone();
    r.events.push(change(&r.command,START,json!({"road_id":id,"site":site,"origin":road::origin(&site),"geometry":scene,"positions":positions})));
    let field = r.project_events()?;
    let mut input = encounter_assembly_input(&field, &Default::default())?;
    // Сборщик рассчитывает численность по целочисленным опорам. Два
    // непересекающихся героя могут проецироваться на одну опору. Запасная
    // опора нужна только для оценки бюджета и не попадает в состояние.
    let mut anchors = positions.clone();
    let mut used = std::collections::HashSet::new();
    for hero in &mut input.party {
        let x = hero["x"].as_i64().unwrap_or_default();
        let y = hero["y"].as_i64().unwrap_or_default();
        if !used.insert((x, y)) {
            let at = free_cell(&cells, &anchors, x, y)?;
            hero["x"] = at["x"].clone();
            hero["y"] = at["y"].clone();
            anchors[format!("budget-{}", hero["id"])] = at;
        }
    }
    let mut proposal = if let Some(saved) = field["road_survivors"].get(&id) {
        // Ключи начисления привязаны к встрече. Сохраняем ID и ранения
        // противников, но результат отступления не должен стать результатом
        // следующего боя с той же группой.
        let mut next = saved.clone();
        let seed = sk_core::hash::sha256_hex(format!(
            "{}:{}:{}",
            saved["proposal_id"],
            r.command["command_id"],
            game::state_version(&field)
        ));
        next["proposal_id"] = json!(format!("encounter-proposal-{}", &seed[..24]));
        next
    } else {
        let ruleset = place_table::place_table_ruleset(field.get("ruleset_id"));
        let bandit = if ruleset == "dnd_5e_2014" {
            "dnd_5e_2014:monster:bandit"
        } else {
            "srd_5_2_1:bandit"
        };
        let variant = json!({"id":format!("road-{id}"),"weight":1,"creatures":[{"id":bandit,"min":1,"max":2}]});
        let forbidden = sk_scenario::campaign_scenario::scenario_forbidden_creature_types(&field);
        let table = PlaceTable {
            variants: std::slice::from_ref(&variant),
            forbidden: &forbidden,
            arrival: false,
        };
        let request = json!({"ruleset_id":ruleset,"theme":"raiders","difficulty":"hard","scene":{"cells":input.cells},"party":input.party,"seed":format!("road-{}-{id}",field["sessionCode"])});
        let mut dice = DiceBridge {
            inner: &mut r.dice,
            halt: None,
        };
        let assembled = place_table::assemble_place_encounter(Some(&request), &table, &mut dice);
        if let Some(halt) = dice.halt.take() {
            return Err(halt.into());
        }
        assembled.map_err(assemble_failure)?.ok_or_else(|| {
            rule::<Interrupt>("Засада слишком опасна для отряда.", "ROAD_FIGHT_TOO_STRONG")
        })?
    };
    proposal["road_id"] = json!(id);
    for (i, enemy) in proposal["enemies"]
        .as_array_mut()
        .into_iter()
        .flatten()
        .enumerate()
    {
        let prior = enemy["road_position"].take();
        js::delete(enemy, "road_position");
        let (x, y) = if prior.is_object() {
            (
                prior["x"].as_i64().unwrap_or(13),
                prior["y"].as_i64().unwrap_or(13),
            )
        } else {
            if i == 0 {
                (10, 15)
            } else {
                (16, 11)
            }
        };
        let p = free_cell(&cells, &positions, x, y)?;
        enemy["x"] = p["x"].clone();
        enemy["y"] = p["y"].clone();
        positions[game::actor_id(enemy)] = p;
    }
    let proposal = validate_encounter_placements(&field, proposal)?;
    combat_lifecycle::record_encounter(r, proposal, &js::s(field["scene"].get("location")))?;
    let staged = r.project_events()?;
    let command = json!({"command_type":"StartCombat","command_id":format!("road:{}",r.command["command_id"]),"actor_id":r.command["actor_id"],"server_authoritative":true,"expected_state_version":staged["state_version"]});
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
    let field = &state["road_fight"];
    let Some(id @ ("snare" | "ford")) = field["road_id"].as_str() else {
        return;
    };
    let encounter = &state["mechanics"]["encounter"];
    if encounter["status"] != "active" || encounter["road_id"] != id {
        return;
    }
    let mut worlds = json!({});
    let mut living = false;
    for hero in scene_advance_party_ids(state) {
        let pos = &state["mechanics"]["positions"][&hero];
        if let Some(w) = road::world(&field["site"], pos, &state["scene"]["location_id"]) {
            worlds[&hero] = w
        }
        living |= game::player_actor(state, &hero).is_some_and(game::is_living_actor);
    }
    let mut survivors = Vec::new();
    let mut victory = reason == "enemies_defeated" && living;
    let ids = encounter["enemy_ids"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    for enemy_id in ids {
        let actor = enemy_id.as_str().unwrap_or_default();
        let Some(enemy) = state["enemies"]
            .as_array()
            .and_then(|v| v.iter().find(|e| e["id"] == actor))
        else {
            victory = false;
            continue;
        };
        if r.events.iter().any(|e| {
            e["event_type"] == "CaptiveTaken" && e["payload"]["captive"]["actor_id"] == actor
        }) {
            continue;
        }
        if game::actor_hp(enemy) > 0
            || enemy["alive"] != false
            || condition_ids_for(state, actor).contains("fled")
        {
            victory = false;
            let mut survivor = enemy.clone();
            survivor["road_position"] = state["mechanics"]["positions"][actor].clone();
            survivors.push(survivor);
        }
    }
    victory &= !ids.is_empty();
    r.events.push(change(&r.command,FINISH,json!({"road_id":id,"encounter_id":encounter["id"],"worlds":worlds,"victory":victory,"survivors":survivors})));
    if victory {
        r.events.push(road_events::victory_event(&r.command, id))
    }
}

// EncounterCreated устанавливает только целые опоры. При повторном вступлении
// возвращаем точный остаток шага, если место не занял подошедший герой.
pub(crate) fn restore_enemy_points(state: &mut Value) {
    let Some(id) = state["road_fight"]["road_id"].as_str() else {
        return;
    };
    let saved = state["road_survivors"][id]["enemies"].clone();
    for enemy in saved.as_array().into_iter().flatten() {
        let actor = game::actor_id(enemy);
        let last = &enemy["road_position"];
        let pos = &mut state["mechanics"]["positions"][&actor];
        if pos["x"] == last["x"] && pos["y"] == last["y"] && last["combat_point"].is_object() {
            pos["combat_point"] = last["combat_point"].clone();
        }
    }
}

pub(crate) fn apply(state: &mut Value, event: &Event) -> crate::reduce::Reduced {
    let p = &event.payload;
    let Some(id) = p["road_id"].as_str() else {
        return Ok(());
    };
    if p["schema_version"] != 1 || p["policy_id"] != RULE {
        return Ok(());
    }
    if event.event_type == START && !state["road_fight"].is_object() {
        let mut saved = json!({"road_id":id,"site":p["site"],"origin":p["origin"]});
        for k in ["map", "cells"] {
            if let Some(old) = state["scene"].get_mut(k) {
                saved[k] = old.take()
            }
            state["scene"][k] = p["geometry"][k].clone();
        }
        for k in ["entities", "mapFeedback"] {
            if let Some(old) = state.get_mut(k) {
                saved[k] = old.take()
            }
            state[k] = json!([]);
        }
        saved["positions"] = state["mechanics"]["positions"].take();
        state["road_fight"] = saved;
        state["mechanics"]["positions"] = p["positions"].clone();
    } else if event.event_type == FINISH
        && state["road_fight"]["road_id"] == id
        && state["mechanics"]["encounter"]["id"] == p["encounter_id"]
    {
        let mut saved = state
            .as_object_mut()
            .unwrap()
            .shift_remove("road_fight")
            .unwrap();
        for k in ["map", "cells", "entities", "mapFeedback"] {
            let target = if matches!(k, "map" | "cells") {
                &mut state["scene"]
            } else {
                &mut *state
            };
            if let Some(old) = saved.get_mut(k) {
                target[k] = old.take()
            } else {
                js::delete(target, k)
            }
        }
        state["mechanics"]["positions"] = saved["positions"].take();
        for (actor, world) in p["worlds"].as_object().into_iter().flatten() {
            state["mechanics"]["positions"][actor]["world"] = world.clone()
        }
        if p["victory"] == true {
            js::delete(&mut state["road_survivors"], id);
            for enemy in state["enemies"].as_array_mut().into_iter().flatten() {
                js::delete(enemy, "x");
                js::delete(enemy, "y");
            }
        } else {
            let proposal = state["mechanics"]["encounter"]["proposal_id"].clone();
            state["road_survivors"][id] = json!({"proposal_id":proposal,"theme":"raiders","difficulty":"hard","enemies":p["survivors"]});
            state["enemies"] = json!([]);
        }
    } else {
        return Ok(());
    }
    let positions = state["mechanics"]["positions"].clone();
    for (actor, pos) in positions.as_object().into_iter().flatten() {
        if let Some(a) = game::find_actor_mut(state, actor) {
            a["x"] = pos["x"].clone();
            a["y"] = pos["y"].clone()
        }
    }
    Ok(())
}
