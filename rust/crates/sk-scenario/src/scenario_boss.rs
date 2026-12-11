//! Боевой лист главного противника сценария, собранного по сиду (этап В1):
//! запись бестиария выбранной редакции (MM14 или SRD 5.2.1) → лист
//! авторского NPC в той форме, которую принимает
//! `sk_heroes::authored_npc::normalize_authored_npc_mechanics` (тот же лист,
//! что у Саргата в шаблоне Асстохана).
//!
//! Переносится только исполнимое: атаки оружием (`weapon_attack`) — в
//! `action_profiles` (второй урон — `on_hit`), мультиатака — черта
//! `multiattack`, области (`save_area`), которые исполняет обработчик
//! областей существ, — в `special_actions`. Прочие особенности записи идут
//! справкой (`features`, статус `ruling-only`): бой их не исполняет. Хиты
//! растут, когда отряд заметно сильнее книжного противника: главный враг не
//! должен падать с одного удара.

use serde_json::{json, Map, Value};
use sk_combat_base::dndsu_2014_content::default_dndsu_2014_content;
use sk_combat_base::monster_actions::monster_area_action;
use sk_core::{re, text};

const ABILITIES: [&str; 6] = ["str", "dex", "con", "int", "wis", "cha"];
const SKILLS: [&str; 18] = [
    "acrobatics",
    "animal_handling",
    "arcana",
    "athletics",
    "deception",
    "history",
    "insight",
    "intimidation",
    "investigation",
    "medicine",
    "nature",
    "perception",
    "performance",
    "persuasion",
    "religion",
    "sleight_of_hand",
    "stealth",
    "survival",
];
const DAMAGE_TYPES: [&str; 13] =
    ["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"];
const CONDITIONS: [&str; 15] = [
    "blinded",
    "charmed",
    "deafened",
    "exhaustion",
    "frightened",
    "grappled",
    "incapacitated",
    "invisible",
    "paralyzed",
    "petrified",
    "poisoned",
    "prone",
    "restrained",
    "stunned",
    "unconscious",
];
/// Предел хитов авторского листа.
const MAX_HP: f64 = 500.0;
/// Во сколько раз самое большее растут хиты книжного противника.
const MAX_HP_SCALE: f64 = 3.0;

/// Бестиарий закреплённой при создании редакции. Слой встреч уже
/// зависит от сценариев через экономику, поэтому поиск SRD передаётся сюда.
#[derive(Clone, Copy, Debug)]
pub enum Bestiary {
    Mm14,
    Srd521(fn(&str) -> Option<(&'static Value, &'static str)>),
}

impl Bestiary {
    pub fn monster(self, short_id: &str) -> Option<&'static Value> {
        match self {
            Self::Mm14 => bestiary_monster(short_id),
            Self::Srd521(lookup) => lookup(short_id).map(|(record, _)| record),
        }
    }

    pub fn mechanics(self, short_id: &str, level: i64, difficulty: &str, tactics: &[String]) -> Result<Value, String> {
        match self {
            Self::Mm14 => boss_mechanics(short_id, level, difficulty, tactics),
            Self::Srd521(lookup) => {
                let (record, size) = lookup(short_id).ok_or_else(|| format!("в SRD 5.2.1 нет «{short_id}»"))?;
                srd_boss_mechanics(record, size, short_id, level, difficulty, tactics)
            }
        }
    }
}

/// В SRD боевые действия уже представлены профилями движка. Лист NPC
/// допускает в on_hit только дополнительный урон, остальные эффекты и
/// черты вне поддержанного набора не выдаём за исполнимые.
fn srd_boss_mechanics(record: &Value, size: &str, id: &str, level: i64, difficulty: &str, tactics: &[String]) -> Result<Value, String> {
    let challenge = monster_challenge(record);
    let book_hp = int(record.get("hp")).ok_or_else(|| format!("у «{id}» нет хитов"))?;
    let hp = boss_hit_points(book_hp as f64, challenge, level);
    let mut profiles = record["action_profiles"].as_array().cloned().filter(|list| !list.is_empty()).ok_or_else(|| format!("у «{id}» нет атак"))?;
    for profile in &mut profiles {
        if profile["on_hit"]["damage_expression"].is_null() {
            if let Some(fields) = profile.as_object_mut() {
                fields.remove("on_hit");
            }
        }
    }
    let traits: Vec<_> = record["traits"].as_array().into_iter().flatten()
        .filter(|entry| matches!(entry["id"].as_str(), Some("multiattack" | "keep-distance" | "pack-tactics")))
        .collect();
    let mut sheet = json!({
        "profile_id": format!("scenario-boss-srd-5-2-1-{id}"), "status": "partial",
        "level": (challenge.ceil() as i64).clamp(1, 20),
        "challenge_rating": record["challenge_rating"], "xp": record["xp"], "encounter_difficulty": difficulty,
        "hp": hp, "armor": record["armor"], "speed": record["speed"],
        "initiative_bonus": record["initiative_bonus"], "proficiency_bonus": 2 + ((challenge as i64 - 1).max(0) / 4),
        "size": size, "creature_type": record["creature_type"], "abilities": record["abilities"],
        "skills": {}, "saving_throws": {},
        "action_profiles": profiles, "traits": traits, "tactics": tactics,
        "features": [{
            "id": format!("bestiary-srd-{id}"), "name": record["name"], "status": "partial",
            "description": format!("Лист по SRD 5.2.1. Хиты по книге — {book_hp}, здесь — {hp}. Сервер исполняет атаки и черты листа. Дополнительные состояния при попадании не применяются.")
        }]
    });
    for key in ["damage_vulnerabilities", "damage_resistances", "damage_immunities", "condition_immunities", "skills", "saving_throws"] {
        if let Some(value) = record.get(key) {
            sheet[key] = value.clone();
        }
    }
    Ok(sheet)
}

/// Запись бестиария MM14 по короткому id (`owlbear`).
pub fn bestiary_monster(short_id: &str) -> Option<&'static Value> {
    let content = default_dndsu_2014_content().ok()?;
    let wanted = format!("dnd_5e_2014:monster:{short_id}");
    content.get("monsters")?.as_array()?.iter().find(|monster| monster.get("id").and_then(Value::as_str) == Some(wanted.as_str()))
}

/// Показатель опасности строкой книги (`1/2`, `3`) → число.
pub fn challenge_value(rating: &str) -> f64 {
    match rating.split_once('/') {
        Some((top, bottom)) => {
            let (top, bottom) = (top.trim().parse::<f64>().unwrap_or(0.0), bottom.trim().parse::<f64>().unwrap_or(1.0));
            if bottom > 0.0 {
                top / bottom
            } else {
                0.0
            }
        }
        None => rating.trim().parse::<f64>().unwrap_or(0.0),
    }
}

/// Показатель опасности записи бестиария.
pub fn monster_challenge(monster: &Value) -> f64 {
    challenge_value(monster.get("challenge_rating").and_then(Value::as_str).unwrap_or("0"))
}

fn int(value: Option<&Value>) -> Option<i64> {
    value.and_then(|value| value.as_i64().or_else(|| value.as_f64().map(|number| number.round() as i64)))
}

fn identifier_ok(id: &str) -> bool {
    text::test(re!(r"^[a-z0-9][a-z0-9._:-]{0,119}$", "u"), id)
}

fn dice_ok(expression: &str) -> bool {
    text::test(re!(r"^\d{1,2}d\d{1,3}(?:[+-]\d{1,3})?$", "u"), expression)
}

/// Урон записи: выражение и вид, если оба исполнимы.
fn damage_part(part: Option<&Value>) -> Option<(String, String)> {
    let part = part?;
    let expression = part.get("expression").and_then(Value::as_str)?.replace(' ', "");
    let kind = part.get("type").and_then(Value::as_str)?;
    (dice_ok(&expression) && DAMAGE_TYPES.contains(&kind)).then(|| (expression, kind.to_string()))
}

/// Атака оружием → профиль действия листа. Метательное оружие
/// (`melee` и `ranged`) идёт ближней атакой: второй профиль с тем же id
/// лист не примет.
fn action_profile(action: &Value, priority: i64) -> Option<Value> {
    let id = action.get("id").and_then(Value::as_str).filter(|id| identifier_ok(id))?;
    let parts = action.get("damage").and_then(Value::as_array)?;
    let (expression, damage_type) = damage_part(parts.first())?;
    let modes: Vec<&str> = action.get("modes").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect();
    let mut profile = Map::new();
    profile.insert("id".into(), json!(id));
    let name = action.get("name_ru").and_then(Value::as_str).filter(|name| !name.trim().is_empty()).unwrap_or(id);
    profile.insert("name".into(), json!(name));
    let attack = int(action.get("attack_modifier"))?.clamp(-10, 20);
    if modes.contains(&"melee") {
        profile.insert("kind".into(), json!("melee"));
        profile.insert("attack_modifier".into(), json!(attack));
        profile.insert("damage_expression".into(), json!(expression));
        profile.insert("damage_type".into(), json!(damage_type));
        profile.insert("range_feet".into(), json!(int(action.get("reach_ft")).unwrap_or(5).clamp(5, 600)));
    } else if modes.contains(&"ranged") {
        let range = action.get("range_ft");
        let (normal, long) = match range {
            Some(Value::Object(map)) => (int(map.get("normal")), int(map.get("long"))),
            other => (int(other), None),
        };
        let normal = normal.unwrap_or(30).clamp(5, 600);
        let long = long.unwrap_or(normal).clamp(normal, 600);
        profile.insert("kind".into(), json!("ranged"));
        profile.insert("attack_modifier".into(), json!(attack));
        profile.insert("damage_expression".into(), json!(expression));
        profile.insert("damage_type".into(), json!(damage_type));
        profile.insert("range_feet".into(), json!(long));
        if long > normal {
            profile.insert("normal_range_feet".into(), json!(normal));
        }
    } else {
        return None;
    }
    profile.insert("tactical_priority".into(), json!(priority.clamp(0, 20)));
    if let Some((expression, damage_type)) = damage_part(parts.get(1)) {
        profile.insert("on_hit".into(), json!({ "damage_expression": expression, "damage_type": damage_type }));
    }
    Some(Value::Object(profile))
}

fn bonus_map(value: Option<&Value>, allowed: &[&str]) -> Value {
    let mut result = Map::new();
    if let Some(Value::Object(map)) = value {
        for (key, bonus) in map {
            if allowed.contains(&key.as_str()) {
                if let Some(bonus) = int(Some(bonus)) {
                    result.insert(key.clone(), json!(bonus.clamp(-20, 20)));
                }
            }
        }
    }
    Value::Object(result)
}

/// Сопротивления и иммунитеты к урону: виды урона и записи с условием
/// («кроме магического / серебряного / адамантинового оружия») — в той форме,
/// которую исполняет урон и принимает лист авторского NPC. Чужой вид урона
/// не переносится; словарь условий проверяет лист авторского NPC
/// (`sk_heroes::authored_npc`), а сторож — `boss_sheets_pass_authored_npc_validation`.
fn damage_defenses(value: Option<&Value>) -> Value {
    let mut result: Vec<Value> = Vec::new();
    for entry in value.and_then(Value::as_array).into_iter().flatten() {
        let kept = match entry {
            Value::String(kind) => DAMAGE_TYPES.contains(&kind.as_str()).then(|| json!(kind)),
            Value::Object(map) => {
                let condition = map.get("condition").and_then(Value::as_str).filter(|condition| !condition.trim().is_empty());
                let types: Vec<&str> = map.get("types").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).filter(|kind| DAMAGE_TYPES.contains(kind)).collect();
                condition.filter(|_| !types.is_empty()).map(|condition| json!({ "types": types, "condition": condition }))
            }
            _ => None,
        };
        if let Some(kept) = kept.filter(|kept| !result.contains(kept)) {
            result.push(kept);
        }
    }
    Value::Array(result)
}

fn enum_list(value: Option<&Value>, allowed: &[&str]) -> Value {
    let mut result: Vec<Value> = Vec::new();
    for entry in value.and_then(Value::as_array).into_iter().flatten() {
        if let Some(kind) = entry.as_str().filter(|kind| allowed.contains(kind)) {
            if !result.iter().any(|seen| seen.as_str() == Some(kind)) {
                result.push(json!(kind));
            }
        }
    }
    Value::Array(result)
}

/// Хиты главного противника: книжные, а против отряда заметно выше его
/// опасности — больше, не выше `MAX_HP_SCALE` раз и `MAX_HP`.
pub fn boss_hit_points(book_hp: f64, challenge: f64, party_level: i64) -> i64 {
    let scale = ((party_level as f64 + 2.0) / (challenge + 2.0)).clamp(1.0, MAX_HP_SCALE);
    (book_hp * scale).round().clamp(1.0, MAX_HP) as i64
}

/// Боевой лист главного противника из записи бестиария `short_id` для отряда
/// уровня `party_level`. Ошибка — запись без исполнимой атаки.
pub fn boss_mechanics(short_id: &str, party_level: i64, difficulty: &str, tactics: &[String]) -> Result<Value, String> {
    let monster = bestiary_monster(short_id).ok_or_else(|| format!("в бестиарии MM14 нет «{short_id}»"))?;
    let name = monster.get("name_ru").and_then(Value::as_str).unwrap_or(short_id);
    let challenge = monster_challenge(monster);
    let book_hp = int(monster.get("hit_points").and_then(|hp| hp.get("average"))).unwrap_or(1) as f64;
    let hp = boss_hit_points(book_hp, challenge, party_level);
    let speed_ft = monster.get("speed_ft");
    let walk = int(speed_ft.and_then(|speed| speed.get("walk"))).unwrap_or(0);
    let speed = if walk > 0 { walk } else { int(speed_ft.and_then(|speed| speed.get("fly"))).unwrap_or(30) };
    let modifiers = monster.get("ability_modifiers");
    let initiative = int(monster.get("initiative_bonus")).or_else(|| int(modifiers.and_then(|mods| mods.get("dex")))).unwrap_or(0);
    let actions = monster.get("actions").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    let weapon: Vec<&Value> = actions.iter().filter(|action| action.get("kind").and_then(Value::as_str) == Some("weapon_attack")).collect();
    let profiles: Vec<Value> = weapon.iter().enumerate().filter_map(|(index, action)| action_profile(action, 10 - index as i64)).take(12).collect();
    if profiles.is_empty() {
        return Err(format!("у «{short_id}» нет исполнимой атаки оружием"));
    }
    let profile_ids: Vec<&str> = profiles.iter().filter_map(|profile| profile.get("id").and_then(Value::as_str)).collect();
    let mut traits: Vec<Value> = Vec::new();
    if let Some(multiattack) = actions.iter().find(|action| action.get("kind").and_then(Value::as_str) == Some("multiattack")) {
        let first = multiattack.get("sequences").and_then(Value::as_array).and_then(|sequences| sequences.first()).and_then(Value::as_array);
        let mut counts = Map::new();
        for step in first.into_iter().flatten() {
            let Some(action_id) = step.get("action_id").and_then(Value::as_str).filter(|id| profile_ids.contains(id)) else { continue };
            let count = int(step.get("count")).unwrap_or(1).clamp(1, 6);
            counts.insert(action_id.to_string(), json!(count));
        }
        if !counts.is_empty() {
            traits.push(json!({ "id": "multiattack", "name": "Мультиатака", "action_counts": Value::Object(counts) }));
        }
    }
    traits.push(json!({ "id": "aggressive", "name": "Натиск хозяина логова" }));
    let special: Vec<Value> = actions
        .iter()
        .filter(|action| action.get("kind").and_then(Value::as_str) == Some("save_area"))
        .filter(|action| monster_area_action(Some(action)).is_some())
        .take(4)
        .cloned()
        .collect();
    let special_names: Vec<&str> = special.iter().filter_map(|action| action.get("name_ru").and_then(Value::as_str)).collect();
    let extra = if special_names.is_empty() { String::new() } else { format!(", а также {}", special_names.join(", ")) };
    let mut features = vec![json!({
        "id": format!("bestiary-{short_id}"),
        "name": name,
        "status": "partial",
        "description": format!("Лист собран из бестиария MM14: КД, хиты ({book_hp} по книге, здесь {hp}), атаки оружием и мультиатака{extra} исполняются сервером. Особенности ниже — справка ведущему: бой их не исполняет."),
    })];
    for entry in monster.get("traits").and_then(Value::as_array).into_iter().flatten().take(11) {
        let id = entry.get("id").and_then(Value::as_str).unwrap_or_default();
        let description = entry.get("summary_ru").and_then(Value::as_str).unwrap_or_default().trim();
        if !identifier_ok(id) || description.is_empty() || features.iter().any(|feature| feature.get("id").and_then(Value::as_str) == Some(id)) {
            continue;
        }
        let trait_name = entry.get("name_ru").and_then(Value::as_str).unwrap_or(id);
        features.push(json!({ "id": id, "name": trait_name, "status": "ruling-only", "description": text::head(description, 600) }));
    }
    let tactics: Vec<Value> = tactics.iter().map(|line| line.trim()).filter(|line| !line.is_empty()).take(8).map(|line| json!(line)).collect();
    if tactics.is_empty() {
        return Err(format!("у «{short_id}» нет тактики"));
    }
    let mut sheet = Map::new();
    sheet.insert("profile_id".into(), json!(format!("scenario-boss-{short_id}")));
    sheet.insert("status".into(), json!("partial"));
    sheet.insert("level".into(), json!((challenge.ceil() as i64).clamp(1, 20)));
    sheet.insert("challenge_rating".into(), json!(monster.get("challenge_rating").and_then(Value::as_str).unwrap_or("1")));
    sheet.insert("xp".into(), json!(int(monster.get("xp")).unwrap_or(0).clamp(0, 100_000)));
    sheet.insert("encounter_difficulty".into(), json!(difficulty));
    sheet.insert("hp".into(), json!(hp));
    sheet.insert("armor".into(), json!(int(monster.get("armor_class").and_then(|armor| armor.get("value"))).unwrap_or(10).clamp(5, 30)));
    sheet.insert("speed".into(), json!(speed.clamp(0, 120)));
    sheet.insert("initiative_bonus".into(), json!(initiative.clamp(-10, 20)));
    sheet.insert("proficiency_bonus".into(), json!(int(monster.get("proficiency_bonus")).unwrap_or(2).clamp(2, 9)));
    sheet.insert("size".into(), monster.get("size").cloned().unwrap_or(json!("medium")));
    sheet.insert("creature_type".into(), monster.get("creature_type").cloned().unwrap_or(json!("monstrosity")));
    let mut abilities = Map::new();
    for ability in ABILITIES {
        abilities.insert(ability.into(), json!(int(monster.get("abilities").and_then(|scores| scores.get(ability))).unwrap_or(10).clamp(1, 30)));
    }
    sheet.insert("abilities".into(), Value::Object(abilities));
    sheet.insert("skills".into(), bonus_map(monster.get("skills"), &SKILLS));
    sheet.insert("saving_throws".into(), bonus_map(monster.get("saving_throws"), &ABILITIES));
    sheet.insert("damage_vulnerabilities".into(), enum_list(monster.get("damage_vulnerabilities"), &DAMAGE_TYPES));
    for key in ["damage_resistances", "damage_immunities"] {
        sheet.insert(key.into(), damage_defenses(monster.get(key)));
    }
    sheet.insert("condition_immunities".into(), enum_list(monster.get("condition_immunities"), &CONDITIONS));
    sheet.insert("traits".into(), Value::Array(traits));
    sheet.insert("action_profiles".into(), Value::Array(profiles));
    if !special.is_empty() {
        sheet.insert("special_actions".into(), Value::Array(special));
    }
    sheet.insert("features".into(), Value::Array(features.into_iter().take(12).collect()));
    sheet.insert("tactics".into(), Value::Array(tactics));
    Ok(Value::Object(sheet))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn challenge_reads_fractions() {
        assert_eq!(challenge_value("1/2"), 0.5);
        assert_eq!(challenge_value("6"), 6.0);
    }

    #[test]
    fn hit_points_grow_only_against_a_stronger_party() {
        assert_eq!(boss_hit_points(59.0, 3.0, 1), 59);
        assert_eq!(boss_hit_points(59.0, 3.0, 8), 118);
        assert_eq!(boss_hit_points(300.0, 1.0, 20), 500);
    }
}
