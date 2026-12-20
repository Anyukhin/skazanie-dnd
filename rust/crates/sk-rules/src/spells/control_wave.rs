//! Невосприимчивость к заклинаниям контроля 2014 проверяется до костей.
//! Нельзя снимать одноразовые бонусы за спасбросок, который не состоялся.
use serde_json::Value;
use sk_core::game;

/// Срок считается от произнесения. Повторный спасбросок и переход в камень
/// переносят тот же срок, даже если исходный эффект уже заменён.
pub(crate) fn deadline(state: &Value, spell: &str, extended: bool, payload: &mut serde_json::Map<String, Value>) {
    let seconds = match spell {
        "flame-arrows" => 3600,
        "haste" | "slow" | "confusion" | "flesh-to-stone" | "immolation" | "eyebite" | "searing-smite" => 60,
        _ => return,
    };
    if !game::uses_2014(state) { return; }
    let now = crate::world_clock::world_time_seconds(state);
    payload.insert("ongoing_version".into(), Value::from(1));
    payload.insert("duration".into(), Value::from("concentration"));
    payload.insert("timing_version".into(), Value::from(2));
    payload.insert("started_at_seconds".into(), sk_core::js::num(now));
    payload.insert("expires_at_seconds".into(), sk_core::js::num(now + f64::from(seconds * if extended { 2 } else { 1 })));
    payload.insert("expiry_policy".into(), Value::from(sk_combat_content::combat_spells::DND_2014_TIMED_BUFF_EXPIRY_POLICY));
}

pub(crate) fn carry_deadline(condition: &Value, payload: &mut Value) {
    if condition["ongoing_version"] == 1 {
        if let Some(fields) = payload.as_object_mut() {
            fields.insert("ongoing_version".into(), Value::from(1));
            crate::spells::strikes::copy_deadline(fields, condition);
        }
    }
}

/// Одиночный вариант применяется ко всем целям. Список задаёт выбор для
/// каждой цели в порядке команды, независимо от иммунитетов и преград.
pub(crate) fn valid_senses(command: &Value, option: &str) -> bool {
    let count = command["target_ids"].as_array().map_or(0, Vec::len);
    count > 1 && option.split(',').count() == count && option.split(',').all(|effect| matches!(effect, "blinded" | "deafened"))
}

pub(crate) fn sense_for<'a>(command: &'a Value, target: &str) -> Option<&'a str> {
    let option = command["spell_option"].as_str()?;
    let index = command["target_ids"].as_array()?.iter().position(|id| id == target)?;
    option.split(',').nth(index)
}

pub(crate) fn immunity(state: &Value, target: &str, spell: &str, primary: &str, immune_by_type: bool, kind: &str) -> Option<String> {
    if !game::uses_2014(state) {
        return None;
    }
    match spell {
        "animal-friendship" if immune_by_type => return Some("intelligence".into()),
        "otto-s-irresistible-dance" | "mass-suggestion" | "dominate-person" | "dominate-beast" | "compulsion" | "charm-monster" | "charm-person" | "animal-friendship" | "modify-memory" => {
            let protected = game::has_condition(state, target, "charm-immune")
                || game::has_condition(state, target, "immune:charmed")
                || crate::damage::stat_block_condition_immunities(state, target).contains("charmed");
            return protected.then(|| "charmed".into());
        }
        "tasha-s-hideous-laughter" => return immune_by_type.then(|| "intelligence".into()),
        "eyebite" if matches!(primary, "frightened" | "unconscious") => {}
        "hold-monster" | "hold-person" | "cause-fear" | "blindness-deafness" | "flesh-to-stone" => {}
        _ => return None,
    }
    if immune_by_type {
        return Some(kind.into());
    }
    if crate::conditions::freedom_blocks_spell_condition(state, target, primary) {
        return Some("freedom-of-movement".into());
    }
    if primary == "frightened" && game::has_condition(state, target, "heroism") {
        return Some("heroism".into());
    }
    let immunities = crate::damage::stat_block_condition_immunities(state, target);
    let marker = format!("immune:{primary}");
    (immunities.contains(primary) || game::has_condition(state, target, &marker)).then(|| primary.to_owned())
}
