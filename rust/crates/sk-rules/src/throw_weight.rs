//! Домашнее правило броска существа. Параметры и примеры в docs/throw-weight.md.
//! Проверку видимости и права действовать выполняет вызывающая сторона.
use crate::{geometry::movement::size_rank_by_name, tactical_geometry::creature_size_rank};
use serde_json::Value;
use sk_core::{game, RuleError};
use sk_items_life::item_lifecycle::inventory_weight;

const KG_PER_LB: f64 = 0.453_592_37;
const M_PER_FOOT: f64 = 0.3048;

fn size(actor: &Value) -> i64 {
    if ["size", "creature_size", "creatureSize"]
        .iter()
        .any(|key| actor[*key].is_string())
        || actor["footprint"]["size"].as_i64().is_some_and(|s| s > 1)
    {
        return creature_size_rank(Some(actor));
    }
    let species = &actor["speciesBenefits"];
    if species["size"].is_string() {
        return size_rank_by_name(species.get("size"));
    }
    match species["race_id"].as_str() {
        Some("halfling" | "gnome") => 1,
        _ => 2,
    }
}

fn body_lb(actor: &Value, rank: i64) -> f64 {
    for key in ["weight_lb", "weightLb"] {
        if let Some(lb) = actor[key].as_f64().filter(|v| *v > 0.) {
            return lb;
        }
    }
    let race = actor["speciesBenefits"]["race_id"].as_str();
    let base = match (rank, race) {
        (0, _) => 6.,
        (1, Some("halfling")) => 40.,
        (1, Some("gnome")) => 45.,
        (1, _) => 55.,
        (2, Some("elf")) => 125.,
        (2, Some("dwarf")) => 150.,
        (2, Some("half-orc" | "orc")) => 210.,
        (2, Some("dragonborn" | "goliath")) => 250.,
        (2, _) => 155.,
        (3, _) => 1000.,
        (4, _) => 8000.,
        _ => 64000.,
    };
    base * match actor["abilities"]["con"].as_i64() {
        Some(1..=8) => 0.9,
        Some(16..) => 1.1,
        _ => 1.,
    }
}

fn target_mass(state: &Value, id: &str) -> Option<(i64, f64)> {
    let actor = game::find_actor(state, id)?;
    let form = &game::mechanics(state)["shapes"][id]["form"];
    // В облике снаряжение слито с телом, исходные вес и раса к зверю не относятся.
    let (rank, lb) = if form.is_object() {
        let rank = creature_size_rank(Some(form));
        let stats = form.get("stats").filter(|v| v.is_object()).unwrap_or(form);
        (rank, body_lb(stats, rank))
    } else {
        let rank = size(actor);

        // Снаряжение противника хранится в снимках выдачи отдельно от сумки героя.
        let loadout: f64 = actor["loadout"]["items"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|item| {
                let weight = item["snapshot"]["weight"].as_f64().unwrap_or(0.).max(0.);
                weight * sk_core::js::safe_int(item.get("quantity"), 1).max(0) as f64
            })
            .sum();
        let gear = inventory_weight(Some(actor)).ok()?.as_f64()? + loadout;
        (rank, body_lb(actor, rank) + gear)
    };
    let mass = if game::has_condition(state, id, "petrified") {
        lb * 10.
    } else {
        lb
    };
    (mass.is_finite() && mass > 0.).then_some((rank, mass))
}

/// Приблизительный диапазон для уже видимой цели, без разбивки на тело и вещи.
pub fn mass_band_kg(state: &Value, target_id: &str) -> Option<(u64, u64)> {
    let kg = target_mass(state, target_id)?.1 * KG_PER_LB;
    let width = if kg < 50. {
        10
    } else if kg < 250. {
        25
    } else {
        250
    };
    let lower = (kg as u64 / width) * width;
    Some((lower, lower.saturating_add(width)))
}

/// Дальность от позиции цели. Футы нужны геометрии движка.
pub fn throw_range_feet(state: &Value, actor_id: &str, target_id: &str) -> Result<f64, RuleError> {
    let (rank, capacity) = throw_capacity(state, actor_id)?;
    let (target_rank, lb) = target_mass(state, target_id)
        .ok_or_else(|| RuleError::new("THROW_MASS_UNKNOWN", "Не удалось определить массу цели"))?;
    if target_rank > rank + 1 {
        return Err(RuleError::new(
            "THROW_TOO_LARGE",
            "Цель больше бросающего более чем на один размер",
        ));
    }
    range_for_mass(capacity, lb)
}

/// Массу предмета берёт из серверной записи вызывающая сторона.
pub fn item_throw_range_feet(
    state: &Value,
    actor_id: &str,
    weight_lb: f64,
) -> Result<f64, RuleError> {
    let (_, capacity) = throw_capacity(state, actor_id)?;
    if !weight_lb.is_finite() || weight_lb <= 0. {
        return Err(RuleError::new(
            "THROW_MASS_UNKNOWN",
            "Не удалось определить массу предмета",
        ));
    }
    range_for_mass(capacity, weight_lb)
}

fn throw_capacity(state: &Value, actor_id: &str) -> Result<(i64, f64), RuleError> {
    let actor = game::find_actor(state, actor_id)
        .ok_or_else(|| RuleError::new("ACTOR_NOT_FOUND", "Бросающий не найден"))?;
    if game::mechanics(state)["shapes"][actor_id]["form"].is_object() {
        return Err(RuleError::new(
            "THROW_FORM_RESTRICTED",
            "В облике зверя бросок недоступен",
        ));
    }
    let strength = actor["abilities"]["str"]
        .as_i64()
        .filter(|s| *s > 0)
        .ok_or_else(|| RuleError::new("THROW_NO_STRENGTH", "Для броска нужна известная Сила"))?;
    let rank = size(actor);
    let factor = match rank {
        0 => 0.5,
        1 | 2 => 1.,
        3 => 2.,
        4 => 4.,
        _ => 8.,
    };
    Ok((rank, strength as f64 * 15. * factor))
}

fn range_for_mass(capacity: f64, lb: f64) -> Result<f64, RuleError> {
    if lb > capacity {
        return Err(RuleError::new(
            "WEIGHT_TOO_HIGH",
            "Цель слишком тяжела для броска",
        ));
    }
    // Не выдаём точное отношение масс через дальность. Сохраняем обе границы.
    let feet = 10. * capacity / lb;
    if feet >= 30. {
        return Ok(30.);
    }
    Ok(((feet * M_PER_FOOT * 10.).floor() / (10. * M_PER_FOOT)).max(10.))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn scene() -> Value {
        json!({
            "players":[{"id":"a", "abilities":{"str":18}}],
            "enemies":[{"id":"b", "weight_lb":180, "abilities":{"con":16}}],
        })
    }

    fn range(state: &Value) -> Result<f64, String> {
        throw_range_feet(state, "a", "b").map_err(|error| error.code)
    }

    #[test]
    fn exact_weight_and_stack_quantity_decide_the_boundary() {
        let mut state = scene();
        assert_eq!(mass_band_kg(&state, "b"), Some((75, 100)));
        assert!((range(&state).unwrap() * M_PER_FOOT - 4.5).abs() < 1e-8);
        state["enemies"][0]["inventory"] = json!([{"weight":45,"quantity":2,"equipped":true}]);
        assert_eq!(range(&state), Ok(10.));
        state["enemies"][0]["inventory"][0]["weight"] = json!(45.01);
        assert_eq!(range(&state).unwrap_err(), "WEIGHT_TOO_HIGH");
        state["players"][0]["abilities"]["str"] = json!(19);
        assert!(range(&state).unwrap() > 10.);
    }

    #[test]
    fn remaining_npc_equipment_and_item_throws_use_the_same_limit() {
        let mut state = scene();
        state["enemies"][0]["loadout"] = json!({"items":[{"snapshot":{"weight":50},"quantity":2}]});
        assert_eq!(range(&state).unwrap_err(), "WEIGHT_TOO_HIGH");
        state["enemies"][0]["loadout"]["items"][0]["quantity"] = json!(0);
        assert_eq!(
            range(&state).unwrap(),
            item_throw_range_feet(&state, "a", 180.).unwrap()
        );
        for lb in [0., -1., f64::NAN, f64::INFINITY] {
            assert_eq!(
                item_throw_range_feet(&state, "a", lb).unwrap_err().code,
                "THROW_MASS_UNKNOWN"
            );
        }
    }

    #[test]
    fn profiles_use_size_species_and_constitution_without_reading_names() {
        let mut state = scene();
        state["enemies"][0] =
            json!({"id":"b","name":"Великан","speciesBenefits":{"race_id":"halfling"}});
        assert_eq!(target_mass(&state, "b"), Some((1, 40.)));
        assert_eq!(range(&state), Ok(30.));
        state["enemies"][0]["abilities"] = json!({"con":16});
        assert_eq!(target_mass(&state, "b"), Some((1, 44.)));
        state["enemies"][0]["size"] = json!("Большой");
        assert_eq!(range(&state).unwrap_err(), "WEIGHT_TOO_HIGH");
        state["enemies"][0]["size"] = json!("huge");
        state["enemies"][0]["weightLb"] = json!(300);
        assert_eq!(range(&state).unwrap_err(), "THROW_TOO_LARGE");
        state["players"][0]["size"] = json!("large");
        assert!(range(&state).is_ok());
    }

    #[test]
    fn shapes_use_current_body_and_cannot_throw() {
        let mut state = scene();
        state["enemies"][0]["inventory"] = json!([{"weight":150}]);
        assert_eq!(range(&state).unwrap_err(), "WEIGHT_TOO_HIGH");
        for form in [
            json!({"size":"tiny","polymorph_version":1,"stats":{"abilities":{"con":8}}}),
            json!({"size":"small","wild_shape":true}),
        ] {
            state["mechanics"] = json!({"shapes":{"b":{"form":form}}});
            assert_eq!(range(&state), Ok(30.));
            assert_eq!(
                throw_range_feet(&state, "b", "a").unwrap_err().code,
                "THROW_FORM_RESTRICTED"
            );
        }
        state["mechanics"] = json!({"conditions":{"b":[{"id":"petrified"}]}});
        state["enemies"][0]["inventory"] = json!([]);
        assert_eq!(range(&state).unwrap_err(), "WEIGHT_TOO_HIGH");
    }

    #[test]
    fn public_band_and_range_do_not_reveal_fractional_loads() {
        let mut state = scene();
        let initial = (mass_band_kg(&state, "b"), range(&state));
        state["enemies"][0]["inventory"] = json!([{"weight":0.1}]);
        assert_eq!((mass_band_kg(&state, "b"), range(&state)), initial);
        assert_eq!(mass_band_kg(&state, "missing"), None);
        state["players"][0]["abilities"] = json!({});
        assert_eq!(range(&state).unwrap_err(), "THROW_NO_STRENGTH");
    }
}
