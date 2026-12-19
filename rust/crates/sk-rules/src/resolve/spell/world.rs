//! Мгновенная сфера на карте мира и в локальном окне уличного или дорожного боя.
use crate::areas::shape::{spreads_around_corners, AreaSpell};
use crate::geometry::stormberg::magic;
use crate::pause::{rule, Halt, Step};
use crate::validate::Validation;
use crate::world_impact;
use serde_json::{json, Map, Value};
use sk_core::game;

pub(crate) fn validate(v: &mut Validation<'_>, spell: &Value, range_ft: f64) -> Step {
    let actor = v.command["actor_id"].as_str().unwrap_or_default();
    if game::combat_active(v.state) {
        return Err(rule(
            "В бою выберите точку на боевой карте.",
            "WORLD_CAST_IN_COMBAT",
        ));
    }
    if !game::uses_2014(v.state)
        || !matches!(
            spell["id"].as_str(),
            Some("fireball" | "shatter" | "circle-of-death")
        )
        || spell["kind"] != "area-save"
        || spell["target"] != "point"
        || !spell["radius"].as_f64().is_some_and(|r| r > 0.)
        || v.context.truthy("additionalBeam")
        || v.context.truthy("readiedRelease")
    {
        return Err(rule(
            "Это заклинание пока нельзя направить в точку на карте мира.",
            "WORLD_CAST_UNAVAILABLE",
        ));
    }
    if [
        "to",
        "combat_point",
        "target_id",
        "item_id",
        "world_from",
        "world_walk",
    ]
    .iter()
    .any(|key| !v.command[*key].is_null())
        || v.command["target_ids"]
            .as_array()
            .is_some_and(|ids| !ids.is_empty())
    {
        return Err(rule(
            "Выберите только одну точку в мире.",
            "INVALID_WORLD_POINT",
        ));
    }
    if crate::core::incapacitating_condition_for(v.state, actor).is_some() {
        return Err(rule(
            "Герой сейчас не может произносить заклинания.",
            "ACTOR_INCAPACITATED",
        ));
    }
    // При возобновлении согласия проверяем исходную заявку заново.
    v.command["world_aim"] = magic::validate(v.state, actor, &v.command["world_to"], range_ft)?;
    Ok(())
}

/// Уличный и дорожный бой сохраняют своё окно атласа. Переводим точку
/// до выхода из боя и записываем результат в событие для точного повтора.
pub(super) fn combat_center(state: &Value, command: &Value) -> Option<Value> {
    use crate::geometry::stormberg::road;
    if !game::combat_active(state) {
        return None;
    }
    let loc = &state["scene"]["location_id"];
    let mut pos = json!({"x": command["to"]["x"], "y": command["to"]["y"]});
    if crate::areas::aim::point(command).is_some() {
        pos["combat_point"] = command["combat_point"].clone();
    }
    let mut world = if let Some(site) = state["world_assault"].get("site") {
        road::assault_world(site, &pos, loc)?
    } else {
        road::world(state["road_fight"].get("site")?, &pos, loc)?
    };
    if world["floor"].is_null() {
        world["floor"] = json!(0);
    }
    Some(world)
}

pub(super) fn local_battle(state: &Value) -> bool {
    game::combat_active(state)
        && ["world_assault", "road_fight"].iter().any(|field| {
            let site = &state[*field]["site"];
            site["x"].is_number() && site["z"].is_number()
        })
}

pub(super) struct BattleArea {
    pub actors: Vec<Value>,
    pub residents: Vec<Value>,
    pub center: Value,
}

/// Старые посты npc_world заданы в клетках исходной сцены. В локальном
/// бою сверяем мирных жителей с атласом, а участников — с боевым полем.
pub(super) fn battle_area(
    state: &Value,
    command: &Value,
    spell: &Value,
) -> Result<Option<BattleArea>, Halt> {
    if !local_battle(state)
        || !game::uses_2014(state)
        || !matches!(
            spell["id"].as_str(),
            Some("fireball" | "shatter" | "circle-of-death")
        )
        || spell["kind"] != "area-save"
        || spell["target"] != "point"
    {
        return Ok(None);
    }
    let Some(center) = combat_center(state, command) else {
        return Ok(None);
    };
    let caster = command["actor_id"].as_str().unwrap_or_default();
    let radius = spell["radius"].as_f64().unwrap_or_default();
    let mut residents = world_impact::targets(
        state,
        &center,
        radius,
        spreads_around_corners(&AreaSpell::from_spell(spell)),
    );
    let scene = crate::tactical_geometry::Scene::new(state);
    let barriers = crate::spells::globe::barriers(&scene, caster, spell);
    let on_field = |actor: &Value| {
        let id = game::actor_id(actor);
        let pos = &state["mechanics"]["positions"][&id];
        // При нормализации x/y могут восстановиться из старой карточки.
        // Подтверждение участия даёт боевой порядок либо точка на этом поле.
        pos["x"].is_number()
            && pos["y"].is_number()
            && (pos["combat_point"].is_object()
                || pos["world"].is_object()
                || game::is_party_summon(actor)
                || game::combat(state)["initiative"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|turn| turn["actor_id"] == id))
    };
    let listed: Vec<_> = game::list_actors(state)
        .into_iter()
        .filter(|a| on_field(a))
        .collect();
    residents.retain(|person| {
        let id = &person["id"];
        if listed
            .iter()
            .any(|a| a["id"] == *id || a["origin"]["npc_id"] == *id || a["actor_id"] == *id)
        {
            return false;
        }
        if !barriers.is_empty() {
            use crate::geometry::stormberg::road;
            let position = if let Some(site) = state["world_assault"].get("site") {
                road::assault_local(site, &person["world"])
            } else {
                road::local(&state["road_fight"]["site"], &person["world"])
            };
            let at = position.as_ref().and_then(|pos| {
                Some(sk_geometry::Point::new(
                    pos["combat_point"]["x"].as_f64()? / 1.524,
                    pos["combat_point"]["z"].as_f64()? / 1.524,
                ))
            });
            if crate::spells::globe::excludes(&scene, &barriers, at, None) {
                return false;
            }
        }
        true
    });
    if game::player_actor(state, caster).is_some() {
        world_impact::validate(state, &residents)?;
    } else {
        residents.retain(|p| {
            !sk_scenario::protected_npcs::protected_from_incidental_harm(
                state,
                p["id"].as_str().unwrap_or_default(),
            )
        });
    }
    // Из прежней сцены в листах могут остаться x/y. В локальное окно
    // переносится только участник с собственной позицией на этом поле.
    let mut actors = crate::areas::shape::spell_targets_at(state, command, spell);
    actors.retain(on_field);
    Ok(Some(BattleArea {
        actors,
        residents,
        center,
    }))
}

pub(super) struct Impact {
    pub actors: Vec<Value>,
    pub residents: Vec<Value>,
    from: Value,
    to: Value,
    radius: Value,
}

impl Impact {
    pub fn add_geometry(&self, payload: &mut Map<String, Value>) {
        payload.insert("world_cast".into(), json!(true));
        payload.insert("world_cast_version".into(), json!(1));
        payload.insert("world_from".into(), self.from.clone());
        payload.insert("world_to".into(), self.to.clone());
        payload.insert("radius_feet".into(), self.radius.clone());
    }
}

pub(super) fn impact(
    state: &Value,
    command: &Value,
    spell: &Value,
) -> Result<Option<Impact>, Halt> {
    if command.get("world_to").is_none() {
        return Ok(None);
    }
    let actor = command["actor_id"].as_str().unwrap_or_default();
    let from = magic::origin(state, actor)
        .ok_or_else(|| rule::<Halt>("Не найдена позиция героя.", "WORLD_POSITION_REQUIRED"))?;
    let to = &command["world_aim"];
    let radius = spell["radius"].as_f64().unwrap_or_default();
    let corners = spreads_around_corners(&AreaSpell::from_spell(spell));
    let residents = world_impact::targets(state, to, radius, corners);
    world_impact::validate(state, &residents)?;
    let mut actors: Vec<_> = state["players"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|hero| game::is_living_actor(hero))
        .filter(|hero| {
            magic::position(state, &game::actor_id(hero))
                .is_some_and(|p| magic::hits(to, &p, radius, corners))
        })
        .cloned()
        .collect();
    let enemies = world_impact::hostiles(state, to, radius, corners, actor);
    world_impact::validate(state, &enemies)?;
    let posts = residents.iter().map(|person| &person["world"]);
    let positions = enemies
        .iter()
        .map(|enemy| &state["mechanics"]["positions"][game::actor_id(enemy)]["world"]);
    crate::geometry::stormberg::road::validate_assault(&from, posts.chain(positions))?;
    actors.extend(
        enemies
            .into_iter()
            .filter(|enemy| !residents.iter().any(|p| p["id"] == game::actor_id(enemy))),
    );
    Ok(Some(Impact {
        actors,
        residents,
        from,
        to: to.clone(),
        radius: spell["radius"].clone(),
    }))
}

/// Один бросок урона на всю область, отдельный спасбросок каждого жителя.
pub(super) fn damage(
    r: &mut crate::resolve::Resolve<'_>,
    cast: &super::common::Cast,
    people: &mut [Value],
    state: &Value,
    roll: Option<&Value>,
    ability: &str,
) -> crate::pause::Flow {
    use crate::checks::saves::{saving_throw_succeeded, spell_damage_after_save};
    use crate::command::rules::rule_ids;
    use crate::core::{ability_modifier, command_with, command_with_rules, event_from};
    use crate::geometry::stormberg::residents::vitals;
    let Some(roll) = roll else {
        return Err(rule(
            "Для области не определён урон.",
            "INVALID_SPELL_DAMAGE",
        ));
    };
    let spell = cast.spell_id();
    for person in people {
        let id = person["id"].as_str().unwrap_or_default();
        let visible = magic::sees_world_cast(
            state,
            &cast.actor_id,
            &person["world"],
            &cast.command["world_aim"],
        );
        let visibility = if visible {
            "specific_player"
        } else {
            "gm_only"
        };
        let save = r.spell_save(state, id, json!({
            "ability":ability,"modifier":ability_modifier(person["abilities"].get(ability)),
            "purpose":format!("npc_spell_save:{spell}:{ability}"),"actorId":id,
            "disadvantage":cast.metamagic.contains("metamagic-heightened"),"visibility":visibility
        }))?;
        let saved = saving_throw_succeeded(Some(&save), cast.spell_save_dc as f64);
        let source = command_with_rules(&cast.command, &[rule_ids::SAVING_THROW]);
        let source = command_with(&source, "visibility", json!(visibility));
        let payload = sk_core::js::spread(
            &save,
            json!({"npc_id":id,"spell_id":spell,"ability":ability,"difficulty":cast.spell_save_dc,
            "saved":saved,"source_event_id":cast.spell_cast_event_id}),
        );
        r.rolls.push(save);
        r.events.push(event_from(
            &source,
            "NpcSavingThrowResolved",
            Some(payload),
            Some(&json!([cast.actor_id])),
        ));
        let amount = spell_damage_after_save(
            state,
            id,
            Some(&json!(ability)),
            saved,
            cast.spell["halfOnSave"] == true,
            roll.get("total"),
        );
        let mut injury = vitals::damage(
            &cast.command,
            person,
            amount,
            cast.damage_type.as_str().unwrap_or("untyped"),
            visible,
        );
        let p = &mut injury["payload"];
        p["spell_id"] = json!(spell);
        p["source_event_id"] = json!(cast.spell_cast_event_id);
        person["dead"] = p["dead"].clone();
        person["damage"] = json!(amount);
        r.events.push(injury);
    }
    Ok(())
}
