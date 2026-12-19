//! Расчёт реплики до выбора и снимок подтверждённого броска для истории.
use serde_json::{json, Value};
use sk_core::js;

use super::preview_d20_check;
use crate::checks::skills::skill_proficiency_for_actor;
use crate::combat::class_features::bardic_inspiration_for;
use crate::core::{ability_modifier, condition_ids_for};

pub fn for_viewer(state: &Value, actor: &Value) -> Value {
    let mut dialogues =
        sk_story::campaign_dialogues::scene_dialogues_for_viewer(state, Some(actor));
    for view in dialogues
        .as_object_mut()
        .into_iter()
        .flat_map(|map| map.values_mut())
    {
        for option in view["options"].as_array_mut().into_iter().flatten() {
            let Some(check) = option.get_mut("check").filter(|c| c.is_object()) else {
                continue;
            };
            if let Some(preview) = estimate(state, actor, &check["skill"], check["dc"].as_i64()) {
                check["preview"] = preview;
            }
        }
    }
    dialogues
}

fn estimate(state: &Value, actor: &Value, skill: &Value, dc: Option<i64>) -> Option<Value> {
    let id = actor.as_str()?;
    let hero = sk_core::game::find_actor(state, id)?;
    let preview = preview_d20_check(state, &json!({"actorId":actor,"skill":skill})).ok()?;
    let ability = preview["ability"].as_str()?;
    let base = ability_modifier(hero["abilities"].get(ability));
    let proficiency = skill_proficiency_for_actor(Some(hero), Some(skill), Some(state));
    let bonus = js::safe_int(proficiency.get("bonus"), 0);
    let modifier = js::safe_int(preview.get("modifier"), 0);
    let mut result = json!({
        "schema_version":1, "skill":skill, "ability":ability, "modifier":modifier,
        "ability_modifier":base, "proficiency_bonus":bonus, "expertise":proficiency["expertise"] == true,
        "tavern_bonus":modifier - base - bonus,
        "advantage":preview["advantage"], "disadvantage":preview["disadvantage"],
        "guidance":condition_ids_for(state,id).contains("guidance-d4"),
    });
    if let Some(bard) = bardic_inspiration_for(state, id) {
        result["bardic_die"] = json!(format!("1d{}", bard.sides));
    }
    for key in ["borrowed_knowledge", "skill_empowerment"] {
        if proficiency[key] == true {
            result[key] = json!(true);
        }
    }
    if let Some(dc) = dc {
        result["dc"] = json!(dc);
        result["required_roll"] = json!(dc - modifier);
    }
    Some(result)
}

/// Вызывается до применения событий. СЛ передаётся только для открытой реплики.
pub(crate) fn confirmed(
    state: &Value,
    actor: &Value,
    roll: &Value,
    events: &[Value],
    dc: Option<i64>,
) -> Option<Value> {
    let mut detail = estimate(state, actor, roll.get("skill")?, dc)?;
    let guidance = events
        .iter()
        .find(|e| e["event_type"] == "DieRolled" && e["payload"]["purpose"] == "spell:guidance");
    let guidance_roll = guidance
        .and_then(|e| e["payload"]["total"].as_i64())
        .unwrap_or(0);
    if guidance_roll != 0 {
        detail["guidance"] = json!(true);
        detail["guidance_roll"] = json!(guidance_roll);
    }
    // Не подменяем фактически применённый модификатор при особом правиле.
    if roll["modifier"].as_i64()? != detail["modifier"].as_i64()? + guidance_roll {
        return None;
    }
    detail["advantage"] = json!(roll["mode"] == "advantage");
    detail["disadvantage"] = json!(roll["mode"] == "disadvantage");
    for key in [
        "dice",
        "kept",
        "total",
        "success",
        "bardic_inspiration",
        "halfling_luck_original_natural",
        "halfling_luck_reroll_natural",
    ] {
        if let Some(value) = roll.get(key) {
            detail[key] = value.clone();
        }
    }
    Some(detail)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thresholds_do_not_treat_one_or_twenty_as_automatic_outcomes() {
        let hero = json!("hero");
        let mut state = json!({"players":[{"id":"hero","abilities":{"cha":16},"proficiency":3,"skillExpertiseIds":["persuasion"]}]});
        let skill = json!("persuasion");
        let easy = estimate(&state, &hero, &skill, Some(9)).unwrap();
        assert_eq!(easy["proficiency_bonus"], 6);
        assert_eq!(easy["required_roll"], 0);
        assert_eq!(
            estimate(&state, &hero, &skill, Some(30)).unwrap()["required_roll"],
            21
        );
        let roll =
            json!({"skill":skill,"dice":[1],"kept":1,"total":13,"modifier":12,"success":true});
        let guidance =
            json!({"event_type":"DieRolled","payload":{"purpose":"spell:guidance","total":3}});
        let recorded = confirmed(&state, &hero, &roll, &[guidance], None).unwrap();
        state["players"][0]["abilities"]["cha"] = json!(8);
        assert_ne!(
            estimate(&state, &hero, &skill, None).unwrap()["modifier"],
            recorded["modifier"]
        );
        assert_eq!(recorded["ability_modifier"], 3);
        assert_eq!(recorded["guidance_roll"], 3);
        assert_eq!(recorded["kept"], 1);
        assert_eq!(recorded["success"], true);
        assert!(recorded.get("dc").is_none() && recorded.get("required_roll").is_none());
    }
}
