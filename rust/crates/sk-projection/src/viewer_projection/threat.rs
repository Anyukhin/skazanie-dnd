//! Оценка по открытым характеристикам. Ни цели, ни путь, ни оставшиеся
//! ресурсы противника для неё не нужны.
use super::{arr, campaign_state_for_viewer, masked_actor_identity, Map, ProjectionResult, Value};

pub(super) fn known_ranges(enemy: &Value, out: &mut Map<String, Value>) {
    if masked_actor_identity(Some(enemy)) {
        return;
    }
    let primary = enemy.get("attack_profile").or_else(|| enemy.get("attackProfile"));
    for profile in arr(enemy.get("action_profiles")).iter().chain(primary) {
        let field = match profile["kind"].as_str() {
            Some("melee") => "melee_reach_ft",
            Some("ranged") => "ranged_range_ft",
            _ => continue,
        };
        let Some(range) = profile
            .get("range_feet")
            .or_else(|| profile.get("rangeFeet"))
            .or_else(|| profile.get("range"))
            .and_then(Value::as_u64)
            .filter(|n| (5..=600).contains(n))
        else {
            continue;
        };
        if out.get(field).and_then(Value::as_u64).unwrap_or_default() < range {
            out.insert(field.into(), range.into());
        }
    }
}

/// На стенде игрок сам выбирает противников из открытого каталога.
/// Дополняем только видимые карточки после общей фильтрации, вне кэша.
/// Берём базовую скорость, чтобы не раскрыть скрытые эффекты.
pub fn combat_lab_state_for_player(state: &Value, user: &Value, actor: &Value) -> ProjectionResult<Option<Value>> {
    let mut view = campaign_state_for_viewer(Some(state), Some(user), Some(actor))?;
    if user["role"] != "player" || !arr(user.get("heroIds")).contains(actor) || !arr(state.get("partyMemberIds")).contains(actor) {
        return Ok(view);
    }
    let cards = view.as_mut().and_then(|v| v.get_mut("enemies")).and_then(Value::as_array_mut);
    for card in cards.into_iter().flatten() {
        // У слышимого существа нет визуальной оценки ран.
        if card["alive"] != true || card.get("healthKnown").is_none() {
            continue;
        }
        let Some(id) = card["id"].as_str().filter(|id| !id.is_empty()) else {
            continue;
        };
        let Some(enemy) = arr(state.get("enemies")).iter().find(|e| e["id"] == id) else {
            continue;
        };
        if masked_actor_identity(Some(enemy)) {
            continue;
        }
        if let Some(out) = card.as_object_mut() {
            if let Some(speed) = enemy["speed"].as_u64() {
                out.insert("speed".into(), speed.into());
            }
            known_ranges(enemy, out);
        }
    }
    Ok(view)
}

#[cfg(test)]
mod tests {
    use super::super::public_enemy_for;
    use super::*;
    use serde_json::json;

    fn state() -> Value {
        json!({
            "partyMemberIds":["hero"], "players":[{"id":"hero","hp":12,"maxHp":12}],
            "enemies":[{"id":"e","name":"Великан","speed":40,"hp":42,"x":1,"y":0,
                "attack_profile":{"kind":"melee","range_feet":5},
                "action_profiles":[{"kind":"melee","range_feet":10,"damage_bonus":88},
                    {"kind":"ranged","range_feet":120,"normal_range_feet":30},
                    {"kind":"area","range_feet":300},{"kind":"melee","range_feet":-1}]}
            ],
            "scene":{"cells":[{"x":1,"y":0,"type":"floor","revealed":true}]}
        })
    }

    fn unknown(card: &Value) {
        for key in ["speed", "melee_reach_ft", "ranged_range_ft", "action_profiles", "attack_profile"] {
            assert!(card.get(key).is_none(), "{key}: {card}");
        }
    }

    #[test]
    fn only_known_stat_block_grants_ranges_and_only_to_its_reader() {
        let mut state = state();
        let card = |s: &Value, id: &str| public_enemy_for(Some(&s["enemies"][0]), Some(s), Some(&json!(id))).unwrap();
        state["mechanics"]["enemy_knowledge"]["party"]["e"] = json!({"health":"exact","armor_class":"exact"});
        unknown(&card(&state, "hero"));
        state["mechanics"]["enemy_knowledge"]["party"]["e"] = json!({"stat_block":"exact","known_by":["hero"]});
        unknown(&card(&state, "other"));
        unknown(&card(&state, ""));
        let known = card(&state, "hero");
        assert_eq!(known["melee_reach_ft"], 10);
        assert_eq!(known["ranged_range_ft"], 120);
        assert!(known.get("speed").is_none());
        assert!(known.get("action_profiles").is_none());
        state["enemies"][0]["masked"] = json!(true);
        unknown(&card(&state, "hero"));
    }

    #[test]
    fn lab_enriches_only_visible_cards_without_changing_cached_campaign() {
        let mut state = state();
        let user = json!({"id":"u","role":"player","heroIds":["hero"]});
        let hero = json!("hero");
        let view = |s: &Value, actor: &Value| combat_lab_state_for_player(s, &user, actor).unwrap().unwrap();
        let lab = view(&state, &hero);
        let card = &lab["enemies"][0];
        assert_eq!(card["speed"], 40);
        assert_eq!(card["melee_reach_ft"], 10);
        assert_eq!(card["ranged_range_ft"], 120);
        for key in ["attack_profile", "action_profiles", "hp", "armor", "stat_block_id"] {
            assert!(card.get(key).is_none());
        }
        let campaign = campaign_state_for_viewer(Some(&state), Some(&user), Some(&hero)).unwrap().unwrap();
        unknown(&campaign["enemies"][0]);
        unknown(&view(&state, &json!("spectator"))["enemies"][0]);
        state["enemies"][0]["masked"] = json!(true);
        unknown(&view(&state, &hero)["enemies"][0]);
        state["scene"]["cells"][0]["revealed"] = json!(false);
        assert_eq!(view(&state, &hero)["enemies"], json!([]));
    }
}
