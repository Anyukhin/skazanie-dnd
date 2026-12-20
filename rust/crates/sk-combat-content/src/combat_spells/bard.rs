//! «Тайны магии» барда (PHB 2014). Выбор идёт тем же списком известных
//! заклинаний. Сервер запоминает, какие два места заняты на каждой ступени.
//! Потраченное место не превращается в право заново выбирать из всех классов.

use serde_json::{json, Value};
use sk_core::js;

use super::{bounded_level, cantrips_table, spell_index, spells_known_table, table_at, SPELLS};
use crate::jsv::{array, prop};

const LORE: &str = "6";
const BASE: &str = "10";

fn tiers(actor: &Value) -> impl Iterator<Item = (&'static str, i64)> {
    let level = bounded_level(Some(actor));
    let lore = actor["subclass"] == "Коллегия знаний";
    [(LORE, 3), (BASE, 5)].into_iter().filter(move |(tier, _)| {
        if *tier == LORE { lore && level >= 6.0 } else { level >= 10.0 }
    })
}

fn card(id: &str) -> Option<&'static Value> {
    spell_index(id).map(|index| &SPELLS[index])
}

fn phb(spell: &Value) -> bool {
    array(spell.get("sourceBooks")).iter().filter_map(Value::as_str).any(|book| book.eq_ignore_ascii_case("Player's Handbook"))
}

fn bard_list(spell: &Value) -> bool {
    array(spell.get("sourceClasses")).iter().any(|class| class == "бард")
}

fn circle(spell: &Value) -> i64 {
    js::safe_int(spell.get("level"), 99)
}

fn chosen(actor: &Value) -> impl Iterator<Item = &str> {
    tiers(actor).flat_map(move |(tier, _)| array(actor["bardSecrets"].get(tier)).iter().filter_map(Value::as_str))
}

/// Дополнительные тайны Коллегии знаний не входят в лимит барда.
/// Обычные тайны на 10-м уже включены в таблицу. Заговор, выбранный
/// вместо заклинания, переносит одно место между двумя счётчиками.
pub(super) fn limits(actor: Option<&Value>, cantrips: f64, known: f64) -> (f64, f64) {
    let Some(actor) = actor.filter(|hero| hero["bardSecrets"].is_object()) else { return (cantrips, known) };
    let bonus = if tiers(actor).any(|(tier, _)| tier == LORE) { 2.0 } else { 0.0 };
    let extra_cantrips = chosen(actor).filter_map(card).filter(|spell| circle(spell) == 0).count() as f64;
    (cantrips + extra_cantrips, known + bonus - extra_cantrips)
}

/// До фиксации выбора доступны кандидаты соответствующей ступени.
/// В бою использовать можно только известное заклинание.
pub(super) fn available(actor: Option<&Value>, spell: &Value, ordinary: bool) -> bool {
    let Some(actor) = actor.filter(|hero| hero["bardSecrets"].is_object()) else { return ordinary };
    if !phb(spell) || bard_list(spell) {
        return ordinary;
    }
    let id = &spell["id"];
    if ordinary && array(actor.get("knownSpellIds")).contains(id) {
        return true;
    }
    tiers(actor).any(|(tier, max)| circle(spell) <= max && actor["bardSecrets"].get(tier).is_none_or(|ids| array(Some(ids)).contains(id)))
}

/// Вход команды недоверенный. Ни ступень, ни принадлежность отдельных
/// заклинаний к тайнам игрок передать не может. При отложенном выборе
/// сначала заполняем младшую ступень, сохраняя предел её исходного круга.
pub(crate) fn selection(actor: &Value, known: &[String]) -> Result<Option<Value>, &'static str> {
    if actor["characterClass"] != "bard" || !actor["bardSecrets"].is_object() || tiers(actor).next().is_none() {
        return Ok(None);
    }
    let level = bounded_level(Some(actor));
    let mut records = actor.get("bardSecrets").filter(|value| value.is_object()).cloned().unwrap_or_else(|| json!({}));
    let mut held = Vec::new();
    let mut unfilled = Vec::new();
    let mut retired = false;
    for (tier, cap) in tiers(actor) {
        let acquired_at = if tier == LORE { 6.0 } else { 10.0 };
        if let Some(slots) = records.get_mut(tier).and_then(Value::as_array_mut) {
            for slot in slots {
                let Some(id) = slot.as_str() else { continue };
                if known.iter().any(|selected| selected == id) {
                    held.push(id.to_owned());
                } else {
                    if retired || level <= acquired_at
                        || js::number(prop(actor.get("bardSecrets"), "replacedAt")) == level
                        || card(id).is_some_and(|spell| circle(spell) == 0)
                    {
                        return Err("Одну тайну можно заменить заклинанием барда только на следующем уровне. Изученные заговоры сохраняются");
                    }
                    *slot = Value::Null;
                    retired = true;
                }
            }
        } else {
            unfilled.push((tier, cap));
        }
    }
    if retired {
        records["replacedAt"] = json!(level as i64);
    }
    let base_cantrips = table_at(&cantrips_table("bard").unwrap(), level).unwrap_or(0) as usize;
    let base_known = table_at(&spells_known_table("bard").unwrap(), level).unwrap_or(0) as usize;
    let lore = tiers(actor).any(|(tier, _)| tier == LORE);
    if known.len() != base_cantrips + base_known + if lore { 2 } else { 0 } {
        return Err("Выберите все известные заклинания барда, включая Тайны магии");
    }
    let previous = array(actor.get("knownSpellIds"));
    let mut ordinary_cantrips = 0;
    let mut must = Vec::new();
    let mut optional = Vec::new();
    for id in known {
        if held.contains(id) {
            continue;
        }
        let spell = card(id).ok_or("Неизвестное заклинание барда")?;
        let old = previous.iter().any(|entry| entry.as_str() == Some(id));
        let foreign = !bard_list(spell) && phb(spell) && !old;
        if !foreign && circle(spell) == 0 && ordinary_cantrips < base_cantrips {
            ordinary_cantrips += 1;
            continue;
        }
        if foreign || circle(spell) == 0 {
            if !phb(spell) {
                return Err("Тайны магии доступны только из Книги игрока");
            }
            must.push((id, circle(spell)));
        } else if phb(spell) {
            optional.push((id, circle(spell), old));
        }
    }
    if ordinary_cantrips != base_cantrips {
        return Err("Выберите положенные барду заговоры отдельно от Тайн магии");
    }
    // У обычных заклинаний барда предпочтение только что выбранным.
    // Одно и то же заклинание не занимает два места.
    optional.reverse();
    optional.sort_by_key(|(_, _, old)| *old);
    for (tier, cap) in unfilled {
        let mut ids = Vec::new();
        for _ in 0..2 {
            if let Some(index) = must.iter().position(|(_, circle)| *circle <= cap) {
                ids.push(must.remove(index).0);
            } else if let Some(index) = optional.iter().position(|(_, circle, _)| *circle <= cap) {
                ids.push(optional.remove(index).0);
            } else {
                return Err("Для каждой ступени Тайн магии нужны два заклинания допустимого круга");
            }
        }
        records[tier] = json!(ids);
    }
    if !must.is_empty() {
        return Err("Тайны магии дают два выбора до 5-го круга. Коллегия знаний дополнительно даёт два выбора до 3-го круга");
    }
    Ok(Some(records))
}
