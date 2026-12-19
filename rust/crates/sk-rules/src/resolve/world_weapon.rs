//! Удар по видимому жителю до начала инициативы. Сервер определяет обе
//! позиции и оружие заново, включая повторную проверку после голосования.
use super::Resolve;
use crate::checks::saves::{roll_d20_with_species_luck, D20Method};
use crate::combat::weapons::{
    critical_damage_expression, great_weapon_fighting_reroll, hero_ammunition_expenditure,
    item_attack_profile, weapon_critical_threshold, AttackOptions,
};
use crate::conditions::{bless_bonus_enabled, condition_numeric_bonus};
use crate::constants::AMMUNITION_SPENT_EVENT_SCHEMA_VERSION;
use crate::core::{event_from, incapacitating_condition_for};
use crate::geometry::stormberg::{magic, residents};
use crate::pause::{rule, Flow, Halt};
use crate::preview_attack::{attack_swing_shape, SwingOptions};
use crate::world_impact;
use serde_json::{json, Value};
use sk_core::{game, js};

struct Strike {
    profile: Value,
    person: Value,
    from: Value,
    distance: f64,
}

fn prepare(state: &Value, command: &Value) -> Result<Strike, Halt> {
    let actor = command["actor_id"].as_str().unwrap_or_default();
    let id = command["resident_id"].as_str().unwrap_or_default();
    if game::combat_active(state)
        || !game::uses_2014(state)
        || [
            "target_id",
            "npc_id",
            "action_id",
            "to",
            "combat_point",
            "world_to",
            "world_from",
            "world_walk",
            "world_aim",
        ]
        .iter()
        .any(|k| !command[*k].is_null())
        || command["target_ids"]
            .as_array()
            .is_some_and(|ids| !ids.is_empty())
        || ["knock_out", "sneak_attack", "reaction_attack"]
            .iter()
            .any(|k| command[*k] == true)
        || state["mechanics"]["shapes"][actor]["form"]["wild_shape"] == true
    {
        return Err(rule(
            "Для удара по жителю выберите только жителя и оружие вне боя.",
            "INVALID_WORLD_ATTACK",
        ));
    }
    let hero = game::player_actor(state, actor)
        .filter(|h| {
            game::is_living_actor(h) && incapacitating_condition_for(state, actor).is_none()
        })
        .ok_or_else(|| rule::<Halt>("Герой сейчас не может атаковать.", "ACTOR_INCAPACITATED"))?;
    let profile = if command["item_id"].is_null() {
        let armed = hero["inventory"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|item| {
                item["type"] == "weapon"
                    && item["equipped"] == true
                    && js::safe_int(item.get("quantity"), 1) > 0
            });
        if armed || !command["attack_mode"].is_null() || !command["attack_ability"].is_null() {
            return Err(rule(
                "Для безоружного удара уберите оружие.",
                "INVALID_WEAPON_PROFILE",
            ));
        }
        if crate::tables::character_class_key(hero).as_deref() == Some("monk") {
            crate::combat::class_features::monk_martial_arts_attack_profile(Some(hero))?
        } else {
            // Не подмешиваем attackProfile запасного оружия к удару кулаком.
            let unarmed =
                json!({"id":actor,"abilities":hero["abilities"],"proficiency":hero["proficiency"]});
            crate::combat::weapons::trusted_attack_profile(state, Some(&unarmed), None)?
        }
    } else {
        item_attack_profile(
            state,
            Some(hero),
            command.get("item_id"),
            AttackOptions {
                attack_mode: command.get("attack_mode"),
                attack_ability: command.get("attack_ability"),
                off_hand: false,
            },
        )
        .filter(|p| {
            p["thrown"] != true && p["item"]["type"] == "weapon" && p["item"]["equipped"] == true
        })
        .ok_or_else(|| {
            rule::<Halt>(
                "Выберите оружие ближнего боя или стрелковое оружие.",
                "INVALID_WEAPON_PROFILE",
            )
        })?
    };
    let from = magic::origin(state, actor)
        .ok_or_else(|| rule::<Halt>("Не найдена позиция героя.", "WORLD_POSITION_REQUIRED"))?;
    let missing = || rule::<Halt>("Выберите видимого живого жителя.", "TARGET_NOT_FOUND");
    let resident = residents::target(state, actor, id, 600. * 0.3048).ok_or_else(missing)?;
    let to = residents::active_position(state, id).ok_or_else(missing)?;
    let distance = magic::distance_feet(&from, &to).ok_or_else(missing)?;
    if crate::spells::field::blind(state, actor) || !magic::hits(&from, &to, 600., false) {
        return Err(missing());
    }
    if distance > js::number(profile.get("range_feet")) + 1e-6 {
        return Err(rule(
            "Житель за пределами дальности оружия.",
            "ATTACK_OUT_OF_RANGE",
        ));
    }
    let mut person = residents::vitals::profile(state, resident);
    if js::number(person.get("hp")) <= 0. {
        return Err(missing());
    }
    person["world"] = to;
    world_impact::validate(state, std::slice::from_ref(&person))?;
    crate::geometry::stormberg::road::validate_assault(&from, std::iter::once(&person["world"]))?;
    Ok(Strike {
        profile,
        person,
        from,
        distance,
    })
}

pub(crate) fn validate(state: &Value, command: &Value) -> Result<Value, Halt> {
    Ok(prepare(state, command)?.profile)
}

pub(super) fn resolve(r: &mut Resolve<'_>) -> Flow {
    let state = r.state.clone();
    let mut command = r.command.clone();
    let Strike {
        profile,
        mut person,
        from,
        distance,
    } = prepare(&state, &command)?;
    if super::world_vote::request(r, std::slice::from_ref(&person), &[])? {
        return Ok(());
    }
    command["world_aim"] = person["world"].clone();
    let actor = js::s(command.get("actor_id"));
    let id = js::s(person.get("id"));
    let hero = game::player_actor(&state, &actor);
    let swing = attack_swing_shape(
        &state,
        &actor,
        &id,
        Some(&profile),
        SwingOptions {
            distance_feet: Some(distance),
            command_disadvantage: profile["kind"] == "ranged" && distance <= 5.,
            ..Default::default()
        },
    );
    let mut modifier = js::safe_int(profile.get("modifier"), 0)
        + condition_numeric_bonus(&state, &actor, "attackBonus") as i64;
    if game::uses_2014(&state) && game::has_condition(&state, &actor, "synaptic-static") {
        let penalty = r.attack_roll(json!("1d6"), "spell:synaptic-static:attack", &command["actor_id"])?;
        modifier -= js::safe_int(penalty.get("total"), 0);
        r.events.push(event_from(&command, "DieRolled", Some(penalty), Some(&json!([]))));
    }
    for (enabled, purpose, sign) in [
        (bless_bonus_enabled(&state, &actor), "spell:bless:attack", 1),
        (
            game::has_condition(&state, &actor, "bane-d4"),
            "spell:bane:attack",
            -1,
        ),
    ] {
        if enabled {
            let die = r.attack_roll(json!("1d4"), purpose, &command["actor_id"])?;
            modifier += sign * js::safe_int(die.get("total"), 0);
            r.events.push(event_from(
                &command,
                "DieRolled",
                Some(die),
                Some(&json!([])),
            ));
        }
    }
    let attack = roll_d20_with_species_luck(
        &state,
        &mut r.dice,
        &actor,
        &json!({
            "modifier":modifier,"purpose":"attack","actorId":actor,"visibility":command["visibility"],
            "advantage":swing.advantage,"disadvantage":swing.disadvantage
        }),
        D20Method::RollD20,
    )?;
    r.rolls.push(attack.clone());
    let kept = js::safe_int(attack.get("kept"), 0);
    let natural = kept >= weapon_critical_threshold(&state, hero);
    let hit =
        kept != 1 && (natural || js::number(attack.get("total")) >= js::number(person.get("ac")));
    let critical = hit && (natural || swing.automatic_critical);
    let item = &profile["item"];
    let visual = sk_scene_base::actor_appearance::attack_visual_for(Some(
        &json!({"item":item,"items":hero.and_then(|h|h.get("inventory")),"attackKind":profile["kind"],"unarmed":item.is_null()}),
    ));
    let payload = js::spread(
        &attack,
        json!({
            "world_weapon":true,"world_from":from,"world_to":person["world"],"distance_feet":distance,
            "weapon_item_id":item["id"],"weapon_name":item["name"],"attack_kind":profile["kind"],
            "item_id":item["id"],"item_name":item["name"],"attack_mode":profile["mode"],"attack_ability":profile["ability"],
            "attack_visual":visual,"range_feet":profile["range_feet"],"damage_type":profile["damage_type"],"damage_expression":profile["damage_expression"],
            "attack_roll_id":attack["roll_id"],"attack_total":attack["total"],"armor_class":person["ac"],
            "target_id":id,"hit":hit,"critical":critical,"request_fingerprint":command["request_fingerprint"],
            "advantage_sources":swing.advantage_sources,"disadvantage_sources":swing.disadvantage_sources
        }),
    );
    r.events.push(event_from(
        &command,
        "AttackResolved",
        Some(payload),
        Some(&json!([id])),
    ));
    if let Some(spent) = hero_ammunition_expenditure(hero, Some(&profile)) {
        let payload = js::spread(
            &spent,
            json!({"schema_version":AMMUNITION_SPENT_EVENT_SCHEMA_VERSION,"owner_id":actor,
            "weapon_item_id":item["id"],"weapon_name":item["name"]}),
        );
        r.events.push(event_from(
            &command,
            "AmmunitionSpent",
            Some(payload),
            Some(&json!([actor])),
        ));
    }
    let mut damage = 0;
    if hit {
        if let Some(amount) = profile["damage_amount"].as_i64() {
            damage = amount.max(0);
        } else {
            let mut expression = js::s(profile.get("damage_expression"));
            if critical {
                expression = critical_damage_expression(&expression)?;
            }
            let mut roll = r.roll_dice(
                json!(expression),
                "damage",
                command["actor_id"].clone(),
                r.visibility(),
            )?;
            let mut rerolls = Vec::new();
            if profile["great_weapon_fighting"] == true {
                let result = great_weapon_fighting_reroll(&roll, &mut r.dice, &command)?;
                roll = result.roll;
                rerolls = result.rerolls;
            }
            damage = js::safe_int(roll.get("total"), 0).max(0);
            for die in std::iter::once(roll).chain(rerolls) {
                r.rolls.push(die.clone());
                r.events.push(event_from(
                    &command,
                    "DieRolled",
                    Some(die),
                    Some(&json!([])),
                ));
            }
        }
        if damage > 0 {
            r.events.push(residents::vitals::damage(
                &command,
                &person,
                damage,
                &js::s(profile.get("damage_type")),
                true,
            ));
        }
    }
    person["hit"] = json!(hit);
    person["damage"] = json!(damage);
    person["dead"] = json!(damage >= js::safe_int(person.get("hp"), 0));
    let projected = r.project_events()?;
    let people = [person];
    r.events
        .extend(world_impact::react(&projected, &command, &people));
    for condition in [
        "hidden",
        "helped",
        "steady-aim",
        "disadvantage-next-attack",
        "disadvantage-next-weapon-attack",
        "silvery-fortune",
    ] {
        if game::has_condition(&state, &actor, condition) {
            r.events.push(event_from(
                &command,
                "ConditionRemoved",
                Some(json!({"condition":condition,"trigger":"attack"})),
                Some(&json!([actor])),
            ));
        }
    }
    super::world_assault::start(r, &people)?;
    Ok(())
}
