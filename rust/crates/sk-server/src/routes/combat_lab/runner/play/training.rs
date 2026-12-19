//! Учебные герои личного стенда. Собираем их до расчёта ресурсов и экипировки.
use super::*;

pub(super) fn unknown_scenario() -> ApiError {
    ApiError::coded(StatusCode::BAD_REQUEST, "Неизвестный сценарий боевого стенда", "INVALID_COMBAT_LAB_SCENARIO")
}

fn item(id: &str, equipped: bool) -> Value {
    sk_items::item_catalog::materialize_catalog_item(
        &format!("srd_5_2_1:{id}"), Some(&json!({"id":id,"quantity":1,"equipped":equipped})),
    )
}

pub(super) fn arena(id: &str) -> ApiResult<Value> {
    let inventory = match id {
        "great-weapon-master" => json!([item("greatsword", true)]),
        "polearm-master" => json!([item("glaive", true)]),
        "sharpshooter" => json!([item("longbow", true), item("arrows-20", false)]),
        "dual-wielder" => {
            let mut off_hand = item("rapier", true);
            off_hand["equipped_slot"] = json!("off_hand");
            json!([item("longsword", true), off_hand])
        }
        "twinned-spell" => json!([item("arcane-focus-crystal", true), item("diamond-50gp", false)]),
        _ => return Err(unknown_scenario()),
    };
    let ranged = matches!(id, "sharpshooter" | "twinned-spell");
    let mut state = fixture_state(if ranged { "approach" } else { "duel" }).map_err(rule)?;
    let hero = &mut state["players"][0];
    hero["inventory"] = inventory;
    if id == "twinned-spell" {
        hero["character"] = json!("Чародей");
        hero["characterClass"] = json!("sorcerer");
        hero["level"] = json!(3);
        hero["abilities"]["cha"] = json!(16);
        hero["selectedFeatureIds"] = json!(["twinned-spell","quickened-spell"]);
        hero["knownSpellIds"] = json!(["ray-of-frost","light","mage-hand","prestidigitation","shield","sleep","chromatic-orb","hold-person"]);
    } else {
        hero["character"] = json!("Воин");
        hero["level"] = json!(4);
        hero["levelFeats"] = json!({"4":{"id":id}});
        hero["creationBenefits"] = json!({"weapon_proficiencies":["simple","martial"]});
    }
    let first = &mut state["enemies"][0];
    first["name"] = json!("Страж");
    first["creatureType"] = json!("humanoid");
    if matches!(id, "twinned-spell" | "great-weapon-master") {
        let mut second = first.clone();
        second["id"] = json!("enemy-2");
        second["name"] = json!("Дозорный");
        second["y"] = json!(3);
        if id == "great-weapon-master" {
            first["hp"] = json!(4);
            second["x"] = json!(1);
        }
        state["enemies"] = json!([first, second]);
    }
    sk_rules::normalize::normalize_campaign_state(&state).map_err(|halt| rule(Thrown::halt(&halt)))
}
