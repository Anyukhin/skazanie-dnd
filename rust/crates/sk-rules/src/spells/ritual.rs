//! Ритуальное сотворение (план Асстохана, решение владельца Р13).
//!
//! Модуля JS у этого файла нет: ритуалы появились уже на Rust. Заклинание с
//! меткой ритуала (`ritual` карточки dnd.su) можно сотворить вне боя
//! ритуалом: на 10 минут мирового времени дольше обычного и без траты ячейки.
//! Команда — `CastSpell` с признаком `as_ritual: true`; без признака
//! сотворение прежнее, поэтому записанные журналы и эталоны не меняются.
//!
//! Кто вправе творить ритуалы, решает закреплённая редакция кампании:
//!
//! - D&D 2014 (PHB): умение «Ритуальное колдовство» есть у волшебника (любой
//!   ритуал из книги заклинаний, подготовка не нужна), жреца и друида
//!   (ритуал должен быть подготовлен) и барда (ритуал должен быть известен);
//!   у чародея, колдуна, паладина и следопыта его нет. Черта «Ритуальный
//!   заклинатель» даёт книгу ритуалов (`creationBenefits.ritual_book`): из
//!   неё творятся только ритуалом.
//! - SRD 5.2.1: ритуалом творится любое подготовленное заклинание с меткой
//!   ритуала; волшебник («Знаток ритуалов») — и неподготовленное из книги.
//!
//! Врождённые заклинания вида и черт ритуалом не творятся. Воззвание колдуна
//! «Книга древних секретов» пока не поддержано — честный отказ.

use serde_json::{json, Value};
use sk_core::js;

use crate::pause::{rule, Step};

/// Сколько минут добавляет ритуал к времени сотворения.
pub const RITUAL_EXTRA_MINUTES: f64 = 10.0;

/// Классы с умением «Ритуальное колдовство» в D&D 2014.
const RITUAL_CLASSES_2014: [&str; 4] = ["wizard", "cleric", "druid", "bard"];

fn at<'a>(value: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    value.and_then(Value::as_object).and_then(|map| map.get(key))
}

/// Команда просит ритуал.
pub fn requested(command: &Value) -> bool {
    js::is_true(command.get("as_ritual"))
}

/// Книга ритуалов черты «Ритуальный заклинатель» или `None`.
fn ritual_book(actor: Option<&Value>) -> Option<&Value> {
    let creation = at(actor, "creationBenefits");
    [at(creation, "ritual_book"), at(at(creation, "static"), "ritual_book")]
        .into_iter()
        .flatten()
        .find(|book| at(Some(book), "source").and_then(Value::as_str) == Some("ritual-caster"))
}

fn book_has(book: &Value, spell_id: &str) -> bool {
    at(Some(book), "rituals").and_then(Value::as_array).is_some_and(|ids| ids.iter().any(|id| id.as_str() == Some(spell_id)))
}

/// Заклинание есть в книге волшебника: выбор известных (книга) содержит его.
/// Без выбора (`knownSpellIds` нет) книга — все доступные заклинания класса.
fn in_spellbook(actor: Option<&Value>, spell_id: &str) -> bool {
    let wizard = actor.and_then(|hero| sk_combat_content::combat_spells::class_spell_actor(hero, "wizard"));
    let actor = wizard.as_ref().or(actor);
    let selection = sk_combat_content::combat_spells::normalized_spell_selections_for(actor);
    match selection.get("knownSpellIds").and_then(Value::as_array) {
        Some(ids) => ids.iter().any(|id| id.as_str() == Some(spell_id)),
        None => true,
    }
}

/// Карточка заклинания для ритуала: подготовленная карточка героя, иначе
/// заклинание из книги волшебника, иначе запись книги ритуалов (без ячейки).
/// `None` — такого ритуала у героя нет.
pub fn ritual_spell_for(actor: Option<&Value>, spell_id: Option<&Value>, options: Option<&Value>) -> Option<Value> {
    let id = js::s(spell_id);
    if let Some(card) = sk_combat_content::combat_spells::combat_spells_for(actor, options).into_iter().find(|card| card.get("id").and_then(Value::as_str) == Some(id.as_str())) {
        let prepared = !js::is_false(card.get("prepared"));
        let wizard_book = card.get("spellcastingClass").and_then(Value::as_str) == Some("wizard") && !js::truthy(card.get("innateSpell")) && in_spellbook(actor, &id);
        if prepared || wizard_book {
            return Some(card);
        }
    }
    let book = ritual_book(actor).filter(|book| book_has(book, &id))?;
    let mut card = sk_combat_content::combat_spells::canonical_combat_spell_for(Some(&Value::String(id)), options)?;
    let map = card.as_object_mut()?;
    map.insert("slotResource".into(), Value::Null);
    map.insert("spellcastingAbility".into(), at(Some(book), "ability").cloned().filter(|value| js::truthy(Some(value))).unwrap_or_else(|| json!("int")));
    if let Some(class_key) = at(Some(book), "class_key").filter(|value| js::truthy(Some(value))) {
        map.insert("spellcastingClass".into(), class_key.clone());
    }
    map.insert("prepared".into(), Value::Bool(true));
    map.insert("ritualBook".into(), Value::Bool(true));
    Some(card)
}

/// Ритуал идёт десять минут: в бою и пока отряд голосует, он недоступен.
/// Открытую проверку героя держит реестр бросков сервера — её отказ дают
/// слой заявки словами и маршрут, не правила.
pub fn assert_ritual_moment(state: &Value) -> Step {
    if sk_core::game::combat_active(state) {
        return Err(rule("Ритуал идёт десять минут и в бою недоступен", "RITUAL_IN_COMBAT"));
    }
    let interaction = state.get("agentInteraction").filter(|value| js::truthy(Some(value)));
    if let Some(interaction) = interaction {
        let status = interaction.get("status").filter(|status| !status.is_null()).map_or_else(|| "open".to_string(), |status| js::s(Some(status)));
        if ["open", "pending", "voting"].contains(&status.as_str()) {
            return Err(rule("Ритуал идёт десять минут: сначала завершите решение отряда", "RITUAL_DECISION_OPEN"));
        }
    }
    Ok(())
}

/// Вправе ли герой сотворить эту карточку ритуалом.
pub fn assert_ritual_allowed(state: &Value, actor: Option<&Value>, spell: &Value) -> Step {
    if !js::is_true(spell.get("ritual")) {
        return Err(rule("Это заклинание нельзя сотворить ритуалом", "SPELL_NOT_RITUAL"));
    }
    if actor.is_none_or(|actor| sk_core::game::is_enemy_actor(state, &sk_core::game::actor_id(actor))) {
        return Err(rule("Ритуал творит только герой отряда", "RITUAL_CASTING_NOT_ALLOWED"));
    }
    if js::is_true(spell.get("ritualBook")) {
        return Ok(());
    }
    if js::truthy(spell.get("innateSpell")) {
        return Err(rule("Врождённое заклинание ритуалом не творится", "RITUAL_CASTING_NOT_ALLOWED"));
    }
    let class_key = js::s(spell.get("spellcastingClass"));
    let prepared = !js::is_false(spell.get("prepared"));
    if sk_core::game::uses_2014(state) {
        if !RITUAL_CLASSES_2014.contains(&class_key.as_str()) {
            return Err(rule("У этого класса нет умения «Ритуальное колдовство»", "RITUAL_CASTING_NOT_ALLOWED"));
        }
        if class_key != "wizard" && !prepared {
            return Err(rule("Ритуал творится только из подготовленных заклинаний", "RITUAL_CASTING_NOT_ALLOWED"));
        }
        return Ok(());
    }
    if class_key.is_empty() || (class_key != "wizard" && !prepared) {
        return Err(rule("Ритуалом творится только подготовленное заклинание", "RITUAL_CASTING_NOT_ALLOWED"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options() -> Value {
        json!({ "rulesetId": "dnd_5e_2014" })
    }

    fn hero(class: &str, known: &[&str], prepared: &[&str]) -> Value {
        json!({ "id": "mira", "characterClass": class, "level": 3, "abilities": { "int": 16, "wis": 14, "cha": 14 }, "knownSpellIds": known, "preparedSpellIds": prepared })
    }

    fn code(step: Step) -> Option<String> {
        step.err().and_then(|error| error.code().map(str::to_string))
    }

    fn state() -> Value {
        json!({ "ruleset_id": "dnd_5e_2014", "players": [], "mechanics": {} })
    }

    #[test]
    fn wizard_casts_an_unprepared_ritual_from_the_spellbook() {
        let wizard = hero("wizard", &["detect-magic", "identify", "magic-missile"], &["magic-missile"]);
        let card = ritual_spell_for(Some(&wizard), Some(&json!("detect-magic")), Some(&options())).expect("ритуал из книги");
        assert_eq!(card["prepared"], Value::Bool(false));
        assert_eq!(code(assert_ritual_allowed(&state(), Some(&wizard), &card)), None);
        assert!(ritual_spell_for(Some(&wizard), Some(&json!("comprehend-languages")), Some(&options())).is_none(), "не в книге");
        let missile = ritual_spell_for(Some(&wizard), Some(&json!("magic-missile")), Some(&options())).expect("подготовлено");
        assert_eq!(code(assert_ritual_allowed(&state(), Some(&wizard), &missile)).as_deref(), Some("SPELL_NOT_RITUAL"));
    }

    #[test]
    fn sorcerer_has_no_ritual_casting_in_2014_but_does_in_srd() {
        let sorcerer = hero("sorcerer", &["comprehend-languages"], &[]);
        let card = ritual_spell_for(Some(&sorcerer), Some(&json!("comprehend-languages")), Some(&options())).expect("известно");
        assert_eq!(code(assert_ritual_allowed(&state(), Some(&sorcerer), &card)).as_deref(), Some("RITUAL_CASTING_NOT_ALLOWED"));
        let srd = json!({ "ruleset_id": "srd_5_2_1", "players": [], "mechanics": {} });
        let card = ritual_spell_for(Some(&sorcerer), Some(&json!("comprehend-languages")), Some(&json!({ "rulesetId": "srd_5_2_1" }))).expect("известно");
        assert_eq!(code(assert_ritual_allowed(&srd, Some(&sorcerer), &card)), None);
    }

    #[test]
    fn core_catalog_keeps_the_ritual_book_distinct_from_class_spells() {
        let mut fighter = hero("fighter", &[], &[]);
        fighter["creationBenefits"] = json!({"ritual_book": {"source": "ritual-caster", "class_key": "wizard", "ability": "int", "rituals": ["detect-magic"]}});
        fighter["hp"] = json!(20);
        fighter["maxHp"] = json!(20);
        fighter["x"] = json!(0);
        fighter["y"] = json!(0);
        let mut state = state();
        state["catalog_policy_id"] = json!(sk_ruleset::catalog_policy::PHB_2014_CORE);
        state["players"] = json!([fighter]);
        state["partyMemberIds"] = json!(["mira"]);
        state["scene"] = json!({"turn":1,"cells":[{"x":0,"y":0,"type":"floor","revealed":true}]});
        let context = crate::context::Context::from_json(&json!({"allowedActorIds":["mira"],"serverAuthoritativeCombat":true}));
        let mut ids = crate::context::sequence_uuids("ritual");
        let mut command = json!({"command_type":"CastSpell","actor_id":"mira","spell_id":"detect-magic","as_ritual":true,"server_authoritative":true});
        crate::validate::validate_command(&command, &state, &context, &mut ids).expect("запись в книге даёт право на ритуал");
        command["as_ritual"] = json!(false);
        assert_eq!(crate::validate::validate_command(&command, &state, &context, &mut ids).unwrap_err().code(), Some("SPELL_NOT_AVAILABLE"));
    }

    #[test]
    fn ritual_caster_feat_casts_only_from_its_book() {
        let mut fighter = hero("fighter", &[], &[]);
        fighter["creationBenefits"] = json!({ "ritual_book": { "source": "ritual-caster", "class_key": "wizard", "ability": "int", "rituals": ["detect-magic", "find-familiar"] } });
        let card = ritual_spell_for(Some(&fighter), Some(&json!("detect-magic")), Some(&options())).expect("книга ритуалов");
        assert_eq!(card["slotResource"], Value::Null);
        assert_eq!(code(assert_ritual_allowed(&state(), Some(&fighter), &card)), None);
        assert!(ritual_spell_for(Some(&fighter), Some(&json!("identify")), Some(&options())).is_none());
    }

    #[test]
    fn ritual_is_refused_in_combat_and_during_a_vote() {
        let mut fight = state();
        fight["mechanics"]["combat"] = json!({ "active": true });
        assert_eq!(code(assert_ritual_moment(&fight)).as_deref(), Some("RITUAL_IN_COMBAT"));
        let mut vote = state();
        vote["agentInteraction"] = json!({ "status": "voting" });
        assert_eq!(code(assert_ritual_moment(&vote)).as_deref(), Some("RITUAL_DECISION_OPEN"));
        vote["agentInteraction"] = json!({ "status": "resolved" });
        assert_eq!(code(assert_ritual_moment(&vote)), None);
        assert_eq!(code(assert_ritual_moment(&state())), None);
    }
}
