//! Один отбор для мастера, развития персонажа и доступных в бою карточек.
//! Редакция и политика принадлежат кампании. Выбор игрока не меняет книгу.

use serde_json::{json, Map, Value};
use sk_ruleset::catalog_policy::{class_spell, in_book, FEATURES, PHB_2014_CORE, SPELL_CLASSES, SUBCLASSES};
use std::sync::LazyLock;

use super::{caster_profile, domain_spell_ids_for, spell_index, Progression, SPELLS};

/// Сериализуем ровно те пары, по которым принимаются серверные команды.
pub fn descriptor() -> &'static Value {
    static POLICY: LazyLock<Value> = LazyLock::new(|| {
        let ids = |class: Option<&str>| -> Vec<Value> {
            SPELLS.iter().filter(|spell| class.map_or_else(|| in_book(spell), |key| class_spell(spell, key)))
                .filter_map(|spell| spell.get("id").cloned()).collect()
        };
        let lists: Map<String, Value> = SPELL_CLASSES.iter().map(|(key, _)| ((*key).into(), Value::Array(ids(Some(key))))).collect();
        json!({
            "id": PHB_2014_CORE,
            "spell_ids": ids(None),
            "class_action_ids": crate::combat_actions::core_action_ids(),
            "class_spell_ids": lists,
            "subclass_ids": SUBCLASSES.as_slice(),
            "feature_ids": FEATURES.as_slice(),
        })
    });
    &POLICY
}

fn contains(ids: Option<&Value>, id: &str) -> bool {
    ids.and_then(Value::as_array).is_some_and(|ids| ids.iter().any(|entry| entry.as_str() == Some(id)))
}

/// Отбор по **источнику**. Требования круга, школы, подготовки и доступности
/// способа получения остаются в обычных проверках героя и заклинания.
pub fn spell_allowed(actor: &Value, id: &str) -> bool {
    let Some(index) = spell_index(id) else { return false };
    let spell = &SPELLS[index];
    if !in_book(spell) {
        return false;
    }
    if let Some(levels) = actor["classLevels"].as_object() {
        for key in levels.keys() {
            let list = if matches!(key.as_str(), "rogue" | "fighter") { "wizard" } else { key };
            if class_spell(spell, list) && super::class_spell_actor(actor, key).is_some_and(|view| caster_profile(Some(&view)).is_some()) {
                return true;
            }
        }
        if ["6", "10"].iter().any(|tier| contains(actor["classSpells"]["bard"]["bardSecrets"].get(*tier), id)) {
            return true;
        }
    }
    if let Some(profile) = caster_profile(Some(actor)) {
        let key = if profile.progression == Progression::Third { "wizard" } else { profile.key };
        if class_spell(spell, key) {
            return true;
        }
        if key == "bard" && actor.get("bardSecrets").and_then(Value::as_object).is_some_and(|secrets| {
            ["6", "10"].iter().any(|level| contains(secrets.get(*level), id))
        }) {
            return true;
        }
    }
    if contains(actor.pointer("/creationBenefits/expanded_spells"), id) || domain_spell_ids_for(Some(actor)).contains(id) {
        return true;
    }
    [actor.get("creationSpellGrants"), actor.pointer("/speciesBenefits/innate_spells")].into_iter().any(|grants| {
        grants.and_then(Value::as_array).is_some_and(|entries| entries.iter().any(|grant| grant.get("id").and_then(Value::as_str) == Some(id)))
    })
}

pub fn subclass_allowed(actor: &Value) -> bool {
    let Some(name) = crate::combat_actions::normalized_combat_subclass_for(Some(actor)) else { return true };
    let Some(class) = sk_ruleset::character_progression::character_class_key(Some(actor)) else { return false };
    crate::combat_actions::combat_subclass_options_for(Some(actor)).iter().any(|entry| {
        entry.get("name").and_then(Value::as_str) == Some(name.as_str())
            && entry.get("id").and_then(Value::as_str).is_some_and(|id| {
                id.split_once('-').is_some_and(|(key, _)| key == class) && SUBCLASSES.contains(&id)
            })
    })
}

/// Счётчики недоступных особенностей не должны появляться в листе или
/// панели ресурсов. В журнале состав ранее начисленных запасов не меняем.
pub fn resource_allowed(key: &str) -> bool {
    if key == "favored_foe" {
        return false;
    }
    if let Some(id) = key.strip_prefix("feature_") {
        return sk_ruleset::catalog_policy::class_action(id);
    }
    if let Some(id) = key.strip_prefix("species_spell_") {
        return spell_index(id).is_some_and(|index| in_book(&SPELLS[index]));
    }
    true
}

/// Фильтруем только готовые варианты выбора. Не изменяем исходный каталог
/// и не прогоняем через этот путь ранее записанные листы при загрузке.
pub fn restrict_catalog(catalog: &mut Value) {
    let policy = descriptor();
    catalog["catalog_policy"] = policy.clone();
    for class in catalog.get_mut("classes").and_then(Value::as_array_mut).into_iter().flatten() {
        let id = class["id"].as_str().unwrap_or_default().to_owned();
        // На первом уровне жрец, чародей и колдун получают варианты из
        // PHB-каталога создания со своими идентификаторами.
        if !matches!(id.as_str(), "cleric" | "sorcerer" | "warlock") {
            if let Some(options) = class.get_mut("subclasses").and_then(Value::as_array_mut) {
                options.retain(|entry| entry["id"].as_str().is_some_and(|key| SUBCLASSES.contains(&key)));
            }
        }
        for group in class.get_mut("feature_choice_groups").and_then(Value::as_array_mut).into_iter().flatten() {
            if let Some(options) = group.get_mut("options").and_then(Value::as_array_mut) {
                options.retain(|entry| entry["id"].as_str().is_some_and(|key| FEATURES.contains(&key)));
            }
        }
        if let Some(spells) = class.pointer_mut("/spell_selection/spells").and_then(Value::as_array_mut) {
            spells.retain(|entry| entry["id"].as_str().is_some_and(|key| contains(policy["class_spell_ids"].get(&id), key)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn source_book_class_and_special_grants_are_separate_checks() {
        let policy = descriptor();
        assert_eq!(policy["spell_ids"].as_array().unwrap().len(), 307);
        assert!(!contains(policy.get("spell_ids"), "silvery-barbs"));
        let mut druid = json!({"characterClass":"druid","level":12});
        assert!(!spell_allowed(&druid, "revivify"));
        druid["creationBenefits"] = json!({"expanded_spells":["revivify", "silvery-barbs"]});
        assert!(spell_allowed(&druid, "revivify"));
        assert!(!spell_allowed(&druid, "silvery-barbs"));
        assert!(spell_allowed(&json!({"characterClass":"cleric","level":12}), "revivify"));
        let mut bard = json!({"characterClass":"bard","level":10});
        assert!(!spell_allowed(&bard, "counterspell"));
        bard["bardSecrets"] = json!({"10":["counterspell"]});
        assert!(spell_allowed(&bard, "counterspell"));
    }
}
