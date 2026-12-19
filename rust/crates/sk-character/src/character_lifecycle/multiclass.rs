//! PHB 2014, глава 6. Событие фиксирует проверенные изменения, включая
//! историю классов для Костей Хитов и уровни улучшения характеристик.
use super::*;
use sk_ruleset::character_progression::class_view;

fn qualifies(actor: &Value, class: &str) -> bool {
    let meets = |key: &str| actor["abilities"][key].as_i64().unwrap_or(0) >= 13;
    match class {
        "barbarian" => meets("str"),
        "bard" | "sorcerer" | "warlock" => meets("cha"),
        "cleric" | "druid" => meets("wis"),
        "fighter" => meets("str") || meets("dex"),
        "monk" | "ranger" => meets("dex") && meets("wis"),
        "paladin" => meets("str") && meets("cha"),
        "rogue" => meets("dex"),
        "wizard" => meets("int"),
        _ => false,
    }
}

fn grant(field: &mut Value, values: &[&str]) {
    if values.is_empty() {
        return;
    }
    let mut list = array_of(Some(field)).to_vec();
    for value in values {
        push_unique(&mut list, json!(value));
    }
    *field = Value::Array(list);
}

fn proficiencies(hero: &mut Value, class: &str, command: &Value) -> LifecycleResult<()> {
    let armor: &[&str] = match class {
        "barbarian" => &["shields"],
        "bard" | "rogue" | "warlock" => &["light"],
        "cleric" | "druid" | "fighter" | "ranger" | "paladin" => &["light", "medium", "shields"],
        _ => &[],
    };
    let weapons: &[&str] = match class {
        "barbarian" | "fighter" | "ranger" | "paladin" => &["simple", "martial"],
        "monk" => &["simple", "shortsword"],
        "warlock" => &["simple"],
        _ => &[],
    };
    let benefits = &mut hero["creationBenefits"];
    if !armor.is_empty() {
        grant(&mut benefits["armor_proficiencies"], armor);
    }
    if !weapons.is_empty() {
        grant(&mut benefits["weapon_proficiencies"], weapons);
    }
    if class == "rogue" {
        grant(&mut benefits["tool_proficiencies"], &["thieves_tools"]);
    }
    if class == "bard" {
        let id = command["multiclass_instrument"]
            .as_str()
            .unwrap_or_default();
        if !sk_ruleset::character_creation_class_options::PHB_2014_MUSICAL_INSTRUMENTS.contains(&id)
            || array_of(benefits.get("tool_proficiencies")).contains(&json!(id))
        {
            return invalid(
                "Выберите новый музыкальный инструмент барда",
                "MULTICLASS_INSTRUMENT_REQUIRED",
            );
        }
        grant(&mut benefits["tool_proficiencies"], &[id]);
    }
    if matches!(class, "rogue" | "ranger" | "bard") {
        let skill = catalog_skill_id(command.get("multiclass_skill"));
        let rule =
            class_skill_rule_for(Some(&json!({"characterClass": class}))).unwrap_or_default();
        if !SKILL_IDS.contains(&skill.as_str())
            || (class != "bard" && !catalog_skill_ids(rule.get("skills")).contains(&skill))
            || [
                "classSkillProficiencies",
                "creationSkillProficiencies",
                "backgroundSkillProficiencies",
                "speciesSkillProficiencies",
            ]
            .iter()
            .any(|field| catalog_skill_ids(hero.get(field)).contains(&skill))
        {
            return invalid(
                "Выберите новый навык из списка класса",
                "MULTICLASS_SKILL_REQUIRED",
            );
        }
        grant(&mut hero["creationSkillProficiencies"], &[&skill]);
    }
    Ok(())
}

pub(super) fn die(class: &str) -> Option<i64> {
    HIT_DICE
        .iter()
        .find(|(key, _)| *key == class)
        .map(|(_, die)| *die)
}

pub(super) fn advance(
    actor: &Value,
    command: &Value,
    state: Option<&Value>,
    creation: bool,
    level: i64,
) -> LifecycleResult<Option<Value>> {
    if command.get("class_id").is_none() && !actor["classLevels"].is_object() {
        return Ok(None);
    }
    let first = class_key(Some(actor)).unwrap_or_default();
    let class = command
        .get("class_id")
        .map_or(first.as_str(), |v| v.as_str().unwrap_or_default());
    if die(class).is_none() || die(&first).is_none() {
        return invalid(
            "Выберите поддерживаемый класс героя",
            "MULTICLASS_CLASS_INVALID",
        );
    }
    if class == first && !actor["classLevels"].is_object() {
        return Ok(None);
    }
    if creation || !is_str(prop(state, "ruleset_id"), DND_2014_RULESET_ID) {
        return invalid(
            "Мультиклассирование доступно после создания героя в D&D 2014",
            "MULTICLASS_UNAVAILABLE",
        );
    }
    let mut history = actor["classHistory"]
        .as_array()
        .cloned()
        .unwrap_or_else(|| vec![json!(first); level as usize]);
    let mut levels = json!({});
    if history.len() != level as usize || history.first() != Some(&json!(first)) {
        return invalid(
            "Нарушена история развития героя",
            "MULTICLASS_HISTORY_INVALID",
        );
    }
    for key in history.iter().filter_map(Value::as_str) {
        levels[key] = int(levels[key].as_i64().unwrap_or(0) + 1);
    }
    if history
        .iter()
        .any(|entry| entry.as_str().and_then(die).is_none())
        || (actor["classLevels"].is_object() && actor["classLevels"] != levels)
    {
        return invalid(
            "Уровни классов расходятся с историей героя",
            "MULTICLASS_HISTORY_INVALID",
        );
    }
    let new_class = levels.get(class).is_none();
    if new_class {
        for key in levels
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .chain([class])
        {
            if !qualifies(actor, key) {
                let label = class_option_for(Some(&json!(key)))
                    .and_then(|v| v["label"].as_str().map(str::to_owned))
                    .unwrap_or_else(|| key.to_owned());
                return invalid(format!("Недостаточно характеристик для мультиклассирования в классе «{label}» (требуется 13)"), "MULTICLASS_PREREQUISITE");
            }
        }
    }
    let rank = levels[class].as_i64().unwrap_or(0) + 1;
    levels[class] = int(rank);
    history.push(json!(class));
    let mut hero = actor.clone();
    hero["level"] = int(level + 1);
    hero["classLevels"] = levels;
    hero["classHistory"] = Value::Array(history);
    if actor["subclass"].is_string() {
        hero["classSubclasses"][&first] = actor["subclass"].clone();
    }
    if new_class {
        proficiencies(&mut hero, class, command)?;
    }
    if class != first {
        let unlock = match class {
            "cleric" | "sorcerer" | "warlock" => 1,
            "wizard" | "druid" => 2,
            _ => 3,
        };
        if rank == unlock {
            hero["classSubclasses"][class] = command["multiclass_subclass"].clone();
            let view = class_view(&hero, class);
            let name = normalized_character_subclass_for(Some(&view));
            if name.is_none() || name.as_deref() != command["multiclass_subclass"].as_str() {
                return invalid(
                    "Выберите доступный подкласс нового класса",
                    "MULTICLASS_SUBCLASS_REQUIRED",
                );
            }
            hero["subclassProgressionVersion"] = int(1);
        } else if command["multiclass_subclass"].is_string()
            && hero["classSubclasses"][class] != command["multiclass_subclass"]
        {
            return invalid(
                "Подкласс нельзя менять на этом уровне",
                "MULTICLASS_SUBCLASS_INVALID",
            );
        }
        let old = array_of(actor["classFeatures"].get(class));
        let choices = command
            .get("multiclass_features")
            .cloned()
            .unwrap_or_else(|| Value::Array(old.to_vec()));
        hero["classFeatures"][class] = choices.clone();
        let view = class_view(&hero, class);
        let allowed = normalized_selected_feature_ids(Some(&view));
        let required: usize = feature_choice_groups_for(Some(&view))
            .iter()
            .map(|g| g["choiceCount"].as_u64().unwrap_or(0) as usize)
            .sum();
        let selected = array_of(Some(&choices));
        if state.is_some_and(sk_ruleset::catalog_policy::active)
            && (!sk_combat_content::combat_spells::core_policy::subclass_allowed(&view)
                || allowed
                    .iter()
                    .any(|id| !sk_ruleset::catalog_policy::FEATURES.contains(&id.as_str())))
        {
            return invalid(
                "Подкласс или умение недоступны в каталоге кампании",
                "CHARACTER_CHOICE_NOT_ALLOWED",
            );
        }
        if !choices.is_array()
            || selected.len() != required
            || allowed.len() != required
            || old.iter().any(|id| !selected.contains(id))
            || allowed.iter().any(|id| !selected.contains(&json!(id)))
            || selected.iter().any(|id| {
                array_of(actor.get("selectedFeatureIds")).contains(id)
                    || actor["classFeatures"].as_object().is_some_and(|map| {
                        map.iter()
                            .any(|(key, ids)| key != class && array_of(Some(ids)).contains(id))
                    })
            })
        {
            return invalid(
                "Заполните выборы класса без повторов и сохраните уже изученные умения",
                "MULTICLASS_FEATURES_REQUIRED",
            );
        }
    }
    sk_combat_content::combat_spells::advance_class_magic(
        &mut hero,
        class,
        &command["multiclass_magic"],
    )
    .map_err(|message| CharacterLifecycleError::invalid(message, "MULTICLASS_MAGIC_INVALID"))?;
    let mut patch = json!({});
    for field in FIELDS {
        if actor.get(field) != hero.get(field) {
            patch[field] = hero[field].clone();
        }
    }
    Ok(Some(json!({"version":1,"class_id":class,"patch":patch})))
}

const FIELDS: [&str; 8] = [
    "classHistory",
    "classLevels",
    "classFeatures",
    "classSubclasses",
    "classSpells",
    "creationBenefits",
    "creationSkillProficiencies",
    "subclassProgressionVersion",
];

pub(super) fn apply(updated: &mut Map<String, Value>, data: Option<&Value>) {
    if let Some(data) = data {
        for field in FIELDS {
            if let Some(value) = data["patch"].get(field) {
                updated.insert(field.to_owned(), value.clone());
            }
        }
    }
}
