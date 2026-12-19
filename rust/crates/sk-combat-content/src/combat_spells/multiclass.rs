//! PHB 2014, гл. 6. Для изучения, подготовки и характеристики каждый
//! класс рассматривается отдельно. Складываются только обычные ячейки.
use super::*;

pub fn class_spell_actor(hero: &Value, key: &str) -> Option<Value> {
    let level = hero["classLevels"]
        .get(key)?
        .as_u64()
        .filter(|n| (1..=12).contains(n))?;
    let first = hero["characterClass"] == key;
    let choices = hero["classSpells"]
        .get(key)
        .or_else(|| first.then_some(hero));
    let ids = |name: &str| {
        choices
            .and_then(|c| c.get(name))
            .filter(|v| v.is_array())
            .cloned()
            .unwrap_or_else(|| json!([]))
    };
    let mut view = json!({
        "characterClass": key, "level":level, "abilities":hero["abilities"], "proficiency":hero["proficiency"],
        "subclass":if first && hero["subclass"].is_string() {Some(&hero["subclass"])} else {hero["classSubclasses"].get(key)},
        "subclassProgressionVersion":1, "knownSpellIds":ids("knownSpellIds"), "preparedSpellIds":ids("preparedSpellIds"),
        "creationBenefits": if first {hero["creationBenefits"].clone()} else {json!({})},
        "selectedFeatureIds":if first {&hero["selectedFeatureIds"]} else {&hero["classFeatures"][key]}
    });
    if key == "wizard" {
        view["scribedSpellIds"] = hero["scribedSpellIds"].clone();
    }
    if key == "bard" {
        view["bardSecrets"] = choices
            .and_then(|c| c.get("bardSecrets"))
            .filter(|v| v.is_object())
            .cloned()
            .unwrap_or_else(|| json!({}));
    }
    Some(view)
}

pub(super) fn primary(hero: &Value) -> Option<Value> {
    class_spell_actor(hero, hero["characterClass"].as_str()?)
}

fn casters(hero: &Value) -> impl Iterator<Item = (CasterProfile, Value)> + '_ {
    hero["classLevels"]
        .as_object()
        .into_iter()
        .flat_map(|m| m.keys())
        .filter_map(move |key| {
            let view = class_spell_actor(hero, key)?;
            let profile = caster_profile(Some(&view))?;
            (maximum_spell_level(profile, bounded_level(Some(&view))) > 0)
                .then_some((profile, view))
        })
}

pub(super) fn slots(hero: &Value) -> Value {
    let mut result = Map::new();
    let mut normal = Vec::new();
    let mut full = 0;
    let mut half = 0;
    let mut third = 0;
    for (profile, view) in casters(hero) {
        let level = bounded_level(Some(&view)) as usize;
        match profile.progression {
            Progression::Pact => {
                if let Value::Object(pact) = spell_slot_maximums_for(Some(&view)) {
                    result.extend(pact);
                }
                continue;
            }
            Progression::Full => full += level,
            Progression::Half => half += level,
            Progression::Third => third += level,
        }
        normal.push(view);
    }
    if normal.len() == 1 {
        if let Value::Object(single) = spell_slot_maximums_for(normal.first()) {
            result.extend(single);
        }
    } else {
        for (i, slots) in FULL_CASTER_SLOTS[(full + half / 2 + third / 3).min(12)]
            .iter()
            .enumerate()
        {
            result.insert(format!("spell_slots_{}", i + 1), Value::from(*slots));
        }
    }
    Value::Object(result)
}

pub(super) fn summary(hero: &Value) -> Option<Value> {
    let classes: Map<_, _> = casters(hero)
        .filter_map(|(profile, view)| {
            Some((
                profile.key.to_owned(),
                hero_spellcasting_summary_for(Some(&view))?,
            ))
        })
        .collect();
    let mut result = classes.values().next()?.clone();
    result["classes"] = Value::Object(classes);
    Some(result)
}

pub(super) fn cards(hero: &Value, options: Option<&Value>) -> Vec<Value> {
    let mut cards = IndexMap::<String, Value>::new();
    let pools = slots(hero);
    let pact = hero["classLevels"]["warlock"]
        .as_u64()
        .and_then(|n| WARLOCK_PACT.get(n as usize))
        .copied()
        .flatten();
    for (_, view) in casters(hero) {
        for mut card in combat_spells_for(Some(&view), options) {
            let id = js::s(card.get("id"));
            if !core_policy::spell_allowed(&view, &id) {
                continue;
            }
            let level = card["level"].as_i64().unwrap_or(0);
            let slot = format!("spell_slots_{level}");
            if level > 0 && card["slotResource"] == "pact_slots" && pools.get(&slot).is_some() {
                card["fallbackSlotResource"] = Value::from(slot);
            } else if card["slotResource"] == slot
                && pact.is_some_and(|(_, circle)| circle >= level)
            {
                card["fallbackSlotResource"] = Value::from("pact_slots");
            }
            if let Some((_, circle)) = pact.filter(|_| card["fallbackSlotResource"].is_string()) {
                card["pactSlotLevel"] = Value::from(circle);
            }
            // Одна команда по id. Подготовленная версия имеет приоритет.
            if cards.get(&id).is_none_or(|old| {
                old["prepared"] != true
                    && (card["prepared"] == true || card["spellcastingClass"] == "wizard")
            }) {
                cards.insert(id, card);
            }
        }
    }
    // Дар вида или черты зависит от общего уровня героя и даётся один раз.
    let innate = json!({"level":hero["level"],"speciesBenefits":hero["speciesBenefits"],"creationSpellGrants":hero["creationSpellGrants"]});
    for mut card in combat_spells_for(Some(&innate), options) {
        let id = js::s(card.get("id"));
        if let Some(old) = cards
            .get(&id)
            .filter(|old| old["prepared"] == true && old["slotResource"].is_string())
        {
            card["fallbackSlotResource"] = old["slotResource"].clone();
            card["fallbackSpellcastingClass"] = old["spellcastingClass"].clone();
        }
        cards.insert(id, card);
    }
    cards.into_values().collect()
}

/// В событие передаётся только проверенное поле classSpells.
pub fn advance_class_magic(hero: &mut Value, key: &str, choices: &Value) -> Result<(), String> {
    let mut view = class_spell_actor(hero, key).ok_or("Недоступный класс заклинателя")?;
    let mut all = hero["classSpells"].as_object().cloned().unwrap_or_default();
    for (profile, actor) in casters(hero) {
        all.entry(profile.key).or_insert_with(|| selection(&actor));
    }
    if !choices.is_null() && !choices.is_object() {
        return Err("Нужен список выбранных заклинаний класса".into());
    }
    if choices.get("knownSpellIds").is_some() || choices.get("preparedSpellIds").is_some() {
        let ids = |name: &str| -> Result<Vec<String>, String> {
            choices
                .get(name)
                .unwrap_or(&view[name])
                .as_array()
                .ok_or("Нужен список заклинаний")?
                .iter()
                .map(|id| {
                    id.as_str()
                        .map(String::from)
                        .ok_or_else(|| "Неверный код заклинания".into())
                })
                .collect()
        };
        let known = ids("knownSpellIds")?;
        let mut prepared = ids("preparedSpellIds")?;
        if key == "warlock" && known.iter().filter_map(|id| spell_index(id))
            .filter(|&index| SPELLS[index]["level"] == 6).count() > 1 {
            return Err("Мистический арканум даёт одно заклинание шестого круга".into());
        }
        if key == "cleric" {
            exclude_domain_grants(&view["creationBenefits"], &known, &mut prepared)?;
        }
        if let Some(reason) = third_caster_choice_error(&view, &known) {
            return Err(reason.into());
        }
        if let Some(secrets) = bard::selection(&view, &known)? {
            view["bardSecrets"] = secrets;
        }
        if array(view.get("scribedSpellIds"))
            .iter()
            .any(|id| !known.iter().any(|key| id == key))
        {
            return Err("Переписанные заклинания остаются в книге".into());
        }
        view["knownSpellIds"] = json!(known);
        view["preparedSpellIds"] = json!(prepared);
        let canonical = normalized_spell_selections_for(Some(&view));
        for field in ["knownSpellIds", "preparedSpellIds"] {
            let valid = array(canonical.get(field));
            let input = array(view.get(field));
            if valid.len() != input.len()
                || valid.iter().any(|id| {
                    !input.contains(id)
                        || !core_policy::spell_allowed(&view, id.as_str().unwrap_or_default())
                })
            {
                return Err(
                    "Заклинание недоступно этому классу и уровню или превышен лимит выбора".into(),
                );
            }
        }
        if caster_profile(Some(&view)).is_some() {
            all.insert(key.to_owned(), selection(&view));
        }
    }
    hero["classSpells"] = Value::Object(all);
    Ok(())
}

fn selection(view: &Value) -> Value {
    let mut value =
        json!({"knownSpellIds":view["knownSpellIds"], "preparedSpellIds":view["preparedSpellIds"]});
    if view["bardSecrets"].is_object() {
        value["bardSecrets"] = view["bardSecrets"].clone();
    }
    value
}
