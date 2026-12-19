//! Перенос `server/campaign-scenario.mjs`: сценарий авторской кампании —
//! сюжет, который движок исполняет без модели.
//!
//! Данные — `data/campaign-scenarios-v1.json`, сюжет для людей —
//! `docs/astohan-scenario.md`. Сценарий состоит из двух частей:
//!
//! - **карточки мест** — заголовок, настроение, цель, приход и тайны сцены.
//!   Переход сцены (`AdvanceScene`) накладывает карточку на аргументы перехода,
//!   какой бы путь его ни породил. Тайны получают стабильные id, поэтому
//!   находку можно узнать по факту;
//! - **узлы сюжета** — пролог, глава, линии и финал. Их состояние не хранится
//!   отдельно, а выводится из состояния кампании: посещённых мест, находок,
//!   павших NPC и исхода боя с главным противником. Поэтому replay сходится
//!   без новых типов событий, а сохранённые кампании без сценария не меняются.
//!
//! Модуль — лист графа: он читает состояние, но не зависит ни от движка
//! правил, ни от политики Режиссёра. Поля каталога, которые JS копирует как
//! есть (`id`, `title`, `kind`), в каталоге — строки и читаются как строки.

use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use serde::Serialize;
use serde_json::{json, Map, Value};
use sk_core::content::{self, ContentError, ContentResult};
use sk_core::indexmap::IndexSet;
use sk_core::{js, re, text};

use crate::util::{array, head, is_str, js_len, spread_copy, squash, strict_eq, string_of, utf16_cmp};

pub const SCENARIO_ARC_VERSION: &str = "skazanie:scenario-arc-v1";
pub const SCENARIO_ARC_PRESET: &str = "scenario";
const SCENARIO_SCHEMA_VERSION: f64 = 1.0;
/// Путь каталога сценариев от корня репозитория.
pub const SCENARIO_CATALOG_FILE: &str = "data/campaign-scenarios-v1.json";
const SCENARIO_CATALOG: &str = include_str!("../../../../data/campaign-scenarios-v1.json");

const BEAT_KINDS: [&str; 4] = ["prologue", "chapter", "line", "finale"];
const SECRET_SKILLS: [&str; 9] = ["investigation", "perception", "survival", "insight", "history", "arcana", "religion", "nature", "medicine"];
const ENCOUNTER_THEMES: [&str; 13] = [
    "goblinoids", "undead", "beasts", "raiders", "warband", "law", "vermin", "ambush", "crypt", "cave", "wilderness", "cult", "generic",
];
const ENCOUNTER_DIFFICULTIES: [&str; 4] = ["easy", "medium", "hard", "deadly"];
const SAVE_ABILITIES: [&str; 6] = ["str", "dex", "con", "int", "wis", "cha"];
const SOCIAL_SKILLS: [&str; 4] = ["persuasion", "intimidation", "deception", "insight"];
const DAMAGE_TYPES: [&str; 10] = ["fire", "cold", "acid", "lightning", "poison", "thunder", "necrotic", "radiant", "force", "psychic"];
const RELEASE_SKILLS: [&str; 6] = ["persuasion", "religion", "insight", "intimidation", "deception", "history"];

fn id_pattern(text: &str) -> bool {
    text::test(re!(r"^[a-z0-9][a-z0-9-]{1,79}$", "u"), text)
}

/// Id предмета каталога сценария (`SCENARIO_ITEM_CATALOG`, `server/item-catalog.mjs`).
fn scenario_item_id(text: &str) -> bool {
    text::test(re!(r"^scenario_[a-z0-9_]+:[a-z0-9]+(?:-[a-z0-9]+)*$", "u"), text)
}

/// `String(value ?? '').replace(/\s+/gu, ' ').trim().slice(0, maximum)`.
fn clean(value: Option<&Value>, maximum: usize) -> String {
    head(&squash(&js::s(value)), maximum)
}

/// Длина очищенной строки в единицах UTF-16, как `.length` в JS.
fn clean_len(value: Option<&Value>, maximum: usize) -> usize {
    js_len(&clean(value, maximum))
}

fn invalid<T>(message: impl AsRef<str>) -> Result<T, String> {
    Err(format!("Сценарий кампании: {}", message.as_ref()))
}

/// `Set.has(value)` для набора строк: строгое равенство, только строки.
fn in_list(value: Option<&Value>, list: &[&str]) -> bool {
    value.and_then(Value::as_str).is_some_and(|text| list.contains(&text))
}

fn in_set(value: Option<&Value>, set: &HashSet<String>) -> bool {
    value.and_then(Value::as_str).is_some_and(|text| set.contains(text))
}

/// `Number.isSafeInteger(value)` без приведения.
fn safe_int(value: Option<&Value>) -> bool {
    js::is_safe_integer(value)
}

fn num(value: Option<&Value>) -> f64 {
    js::number(value)
}

/// `Number.isSafeInteger(v) && lo <= v && v <= hi`.
fn safe_int_in(value: Option<&Value>, low: f64, high: f64) -> bool {
    safe_int(value) && num(value) >= low && num(value) <= high
}

/// Поле `x?.key` для любого значения JSON.
fn field<'a>(value: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    value.and_then(|value| value.get(key))
}

/// `a ?? b`.
fn nullish<'a>(first: Option<&'a Value>, second: Option<&'a Value>) -> Option<&'a Value> {
    match first {
        None | Some(Value::Null) => second,
        some => some,
    }
}

/// Строка-значение строчная: `stem === stem.toLocaleLowerCase('ru')`.
fn lowercase_stem(stem: &Value, minimum: usize) -> bool {
    match stem {
        Value::String(text) => js_len(text) >= minimum && *text == text::lower(text),
        _ => false,
    }
}

/// Условие завершения узла. Листья: `clue` — найдена тайна сценария, `left` —
/// отряд побывал в месте и ушёл из него, `visited` — побывал, `npc_defeated` —
/// NPC выбыл. Составные: `any`, `all`, `count` + `of`.
fn validate_condition(condition: Option<&Value>, location: &str, clue_ids: &HashSet<String>) -> Result<(), String> {
    let Some(Value::Object(map)) = condition else {
        return invalid(format!("{location}: условие должно быть объектом"));
    };
    let keys = js::keys(map);
    let has = |key: &str| keys.iter().any(|entry| entry.as_str() == key);
    if has("any") || has("all") {
        let list = nullish(map.get("any"), map.get("all"));
        let entries = match list {
            Some(Value::Array(items)) if !items.is_empty() => items,
            _ => return invalid(format!("{location}: пустой список условий")),
        };
        for (index, entry) in entries.iter().enumerate() {
            validate_condition(Some(entry), &format!("{location}[{index}]"), clue_ids)?;
        }
        return Ok(());
    }
    if has("count") {
        let count = map.get("count");
        let of = map.get("of").and_then(Value::as_array);
        if !safe_int(count) || num(count) < 1.0 || of.is_none_or(|of| (of.len() as f64) < num(count)) {
            return invalid(format!("{location}: count должен быть не больше длины of"));
        }
        for (index, entry) in of.into_iter().flatten().enumerate() {
            validate_condition(Some(entry), &format!("{location}.of[{index}]"), clue_ids)?;
        }
        return Ok(());
    }
    if keys.len() != 1 {
        return invalid(format!("{location}: лист условия — ровно одно поле"));
    }
    let key = keys[0].as_str();
    if key == "clue" {
        if !in_set(map.get("clue"), clue_ids) {
            return invalid(format!("{location}: неизвестная тайна {}", string_of(map.get("clue"))));
        }
        return Ok(());
    }
    if ["left", "visited", "npc_defeated"].contains(&key) {
        if !id_pattern(&js::s(map.get(key))) {
            return invalid(format!("{location}: {key} — идентификатор"));
        }
        return Ok(());
    }
    invalid(format!("{location}: неизвестное условие {key}"))
}

/// Проклятый рыцарь (`server/scenario-knight.mjs`): кто, где и окно ночи, в
/// которое он появляется, — минуты суток по часам мира, окно может переходить
/// через полночь.
fn validate_knight(knight: &Value, scenario_id: &str, location_ids: &HashSet<String>) -> Result<(), String> {
    let place = format!("{scenario_id}/knight");
    let knight = Some(knight);
    if !id_pattern(&js::s(field(knight, "npc_id"))) || !in_set(field(knight, "location_id"), location_ids) {
        return invalid(format!("{place}: рыцарю нужны id и место-карточка"));
    }
    let night = nullish(field(knight, "night"), None);
    let (from, to) = (field(night, "from_minute"), field(night, "to_minute"));
    if ![from, to].iter().all(|value| safe_int(*value) && num(*value) >= 0.0 && num(*value) < 1_440.0) || strict_eq(from, to) {
        return invalid(format!("{place}: окно ночи — две разные минуты суток 0–1439"));
    }
    for name in ["arrival_text", "departure_text", "ward_laugh_text", "head_text"] {
        if clean_len(field(knight, name), 1_000) < 40 {
            return invalid(format!("{place}: текст {name}"));
        }
    }
    if !id_pattern(&js::s(field(knight, "riddle_clue"))) {
        return invalid(format!("{place}: загадке нужна тайна-разгадка"));
    }
    if !safe_int_in(field(knight, "head_reach_feet"), 5.0, 60.0) {
        return invalid(format!("{place}: досягаемость головы 5–60 футов"));
    }
    match field(knight, "ward_resist_except") {
        Some(Value::Array(types)) if types.iter().all(|kind| in_list(Some(kind), &DAMAGE_TYPES)) => {}
        _ => return invalid(format!("{place}: исключения сопротивления — виды урона")),
    }
    let dread = field(knight, "dread");
    if !in_list(field(dread, "ability"), &SAVE_ABILITIES)
        || !safe_int_in(field(dread, "dc"), 5.0, 30.0)
        || !safe_int_in(field(dread, "radius_feet"), 5.0, 120.0)
    {
        return invalid(format!("{place}: аура страха — спасбросок, СЛ 5–30 и радиус 5–120 футов"));
    }
    let release = field(knight, "release");
    let skills_ok = match field(release, "skills") {
        Some(Value::Array(skills)) => !skills.is_empty() && skills.iter().all(|skill| in_list(Some(skill), &RELEASE_SKILLS)),
        _ => false,
    };
    if !safe_int_in(field(release, "dc"), 5.0, 30.0)
        || !skills_ok
        || !scenario_item_id(&js::s(field(field(release, "reward"), "catalog_id")))
        || clean_len(field(release, "success_text"), 1_000) < 40
        || clean_len(field(release, "failure_text"), 1_000) < 20
    {
        return invalid(format!("{place}: мирному пути нужны СЛ, навыки, награда и тексты"));
    }
    Ok(())
}

/// Счётчик внимания главного противника (`server/scenario-attention.mjs`):
/// пороги, места, где за отрядом следят, основы слов темы и незнакомец, который
/// приходит на пороге `stranger_at`.
fn validate_attention(attention: &Value, scenario_id: &str, location_ids: &HashSet<String>) -> Result<(), String> {
    let place = format!("{scenario_id}/attention");
    let attention = Some(attention);
    let (maximum, stranger_at, ready_at) = (field(attention, "maximum"), field(attention, "stranger_at"), field(attention, "ready_at"));
    if ![maximum, stranger_at, ready_at].iter().all(|value| safe_int(*value) && num(*value) > 0.0)
        || num(stranger_at) >= num(ready_at)
        || num(ready_at) > num(maximum)
    {
        return invalid(format!("{place}: пороги 0 < stranger_at < ready_at ≤ maximum"));
    }
    let watched = array(field(attention, "watched_location_ids"));
    if watched.is_empty() || watched.iter().any(|id| !in_set(Some(id), location_ids)) {
        return invalid(format!("{place}: места наблюдения должны быть карточками"));
    }
    let stems = array(field(attention, "topic_stems"));
    if stems.is_empty() || stems.iter().any(|stem| !lowercase_stem(stem, 4)) {
        return invalid(format!("{place}: основы темы — строчные, не короче четырёх букв"));
    }
    let finale = field(attention, "finale");
    let unaware = field(finale, "unaware_below");
    if !js::truthy(finale) || !safe_int(unaware) || num(unaware) < 1.0 || num(unaware) > num(ready_at) {
        return invalid(format!("{place}: финалу нужен порог неведения не выше ready_at"));
    }
    match field(finale, "hidden_route") {
        Some(Value::Array(route)) if route.len() == 2 && route.iter().all(|id| in_set(Some(id), location_ids)) => {}
        _ => return invalid(format!("{place}: тайная дорога финала — пара мест сценария")),
    }
    let ambush = field(finale, "ready_ambush");
    if !in_list(field(ambush, "theme"), &ENCOUNTER_THEMES) || !in_list(field(ambush, "difficulty"), &ENCOUNTER_DIFFICULTIES) {
        return invalid(format!("{place}: засада готового дракона — тема и сложность сборщика"));
    }
    let stranger = field(attention, "stranger");
    if !js::truthy(stranger)
        || !id_pattern(&js::s(field(stranger, "npc_id")))
        || clean(field(stranger, "name"), 120).is_empty()
        || clean(field(stranger, "role"), 80).is_empty()
        || clean(field(stranger, "summary"), 400).is_empty()
        || clean(field(stranger, "voice"), 240).is_empty()
    {
        return invalid(format!("{place}: незнакомцу нужны id, имя, роль, облик и голос"));
    }
    let places = array(field(stranger, "location_ids"));
    if places.is_empty() || places.iter().any(|id| !in_set(Some(id), location_ids)) {
        return invalid(format!("{place}: места незнакомца должны быть карточками"));
    }
    if array(field(stranger, "goals")).is_empty() {
        return invalid(format!("{place}: цели незнакомца"));
    }
    for name in ["arrival_text", "reveal_text", "departure_text"] {
        if clean_len(field(stranger, name), 1_000) < 40 {
            return invalid(format!("{place}: текст незнакомца {name}"));
        }
    }
    // `for (const informant of attention.informants ?? [])`: строка перебирается
    // по символам, иное не-перечислимое — TypeError в JS.
    let informants: Vec<Value> = match field(attention, "informants") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(items)) => items.clone(),
        Some(Value::String(text)) => text.chars().map(|ch| Value::String(ch.to_string())).collect(),
        Some(_) => return Err("TypeError: attention.informants is not iterable".into()),
    };
    for informant in &informants {
        let informant = Some(informant);
        let id = format!("{place}/informants/{}", string_of(field(informant, "id")));
        if !id_pattern(&js::s(field(informant, "id")))
            || clean(field(informant, "name"), 120).is_empty()
            || !id_pattern(&js::s(field(informant, "clue")))
            || !in_set(field(informant, "location_id"), location_ids)
        {
            return invalid(format!("{id}: id, имя, тайна и место"));
        }
        match field(informant, "name_stems") {
            Some(Value::Array(stems)) if !stems.is_empty() && stems.iter().all(|stem| lowercase_stem(stem, 3)) => {}
            _ => return invalid(format!("{id}: основы имени — строчные, от трёх букв")),
        }
        let turn = field(informant, "turn");
        if !safe_int_in(field(informant, "expose_delta"), 0.0, 6.0)
            || !safe_int_in(field(turn, "delta"), -6.0, 0.0)
            || !in_list(field(turn, "skill"), &SOCIAL_SKILLS)
            || !safe_int_in(field(turn, "dc"), 5.0, 30.0)
        {
            return invalid(format!("{id}: шаги внимания и проверка перевербовки"));
        }
        for name in ["expose_text", "release_text", "turn_text", "turn_failure_text"] {
            if clean_len(field(informant, name), 1_000) < 40 {
                return invalid(format!("{id}: текст {name}"));
            }
        }
    }
    let breath = field(stranger, "breath");
    if !text::test(re!(r"^\d{1,2}d(4|6|8|10|12)$", "u"), &js::s(field(breath, "expression")))
        || !in_list(field(breath, "ability"), &SAVE_ABILITIES)
        || !safe_int_in(field(breath, "dc"), 5.0, 30.0)
        || !in_list(field(breath, "damage_type"), &DAMAGE_TYPES)
    {
        return invalid(format!("{place}: выдох — кости, спасбросок, СЛ 5–30 и вид урона"));
    }
    validate_attention_omens(attention, &place, location_ids)
}

/// Виды знака мира на пороге внимания (`sk_attention::attention_heard`).
const OMEN_KINDS: [&str; 3] = ["rumor", "watcher", "informant"];

/// Знаки мира на порогах внимания (план Асстохана, 4.3): необязательный
/// список `omens`. Порог — целое от 1 до `maximum`; у каждого знака — текст
/// места, у слуха — места и слова слуха, у чужака — места и профиль, у
/// осведомителя — его id (знак приходит, только если он есть в `informants`).
fn validate_attention_omens(attention: Option<&Value>, place: &str, location_ids: &HashSet<String>) -> Result<(), String> {
    let omens = match field(attention, "omens") {
        None | Some(Value::Null) => return Ok(()),
        Some(Value::Array(omens)) => omens,
        Some(_) => return invalid(format!("{place}/omens: список знаков")),
    };
    let maximum = num(field(attention, "maximum"));
    let mut seen = HashSet::new();
    for omen in omens {
        let omen = Some(omen);
        let id = js::s(field(omen, "id"));
        let at = format!("{place}/omens/{id}");
        if !id_pattern(&id) || !seen.insert(id.clone()) {
            return invalid(format!("{at}: id знака"));
        }
        let threshold = field(omen, "at");
        if !safe_int(threshold) || num(threshold) < 1.0 || num(threshold) > maximum {
            return invalid(format!("{at}: порог знака — целое от 1 до maximum"));
        }
        if !in_list(field(omen, "kind"), &OMEN_KINDS) || clean_len(field(omen, "text"), 1_000) < 40 {
            return invalid(format!("{at}: вид знака и текст места"));
        }
        let places = array(field(omen, "location_ids"));
        match js::s(field(omen, "kind")).as_str() {
            "informant" => {
                // Знак осведомителя, которого нет в `informants`, просто не
                // приходит: эталон JS допускает пустой список осведомителей.
                if !id_pattern(&js::s(field(omen, "informant_id"))) {
                    return invalid(format!("{at}: id осведомителя знака"));
                }
            }
            kind => {
                if places.is_empty() || places.iter().any(|id| !in_set(Some(id), location_ids)) {
                    return invalid(format!("{at}: места знака должны быть карточками"));
                }
                if kind == "rumor" && clean_len(field(omen, "rumor"), 1_000) < 20 {
                    return invalid(format!("{at}: слова слуха"));
                }
                let npc = field(omen, "npc");
                if kind == "watcher"
                    && (!id_pattern(&js::s(field(npc, "npc_id")))
                        || clean(field(npc, "name"), 120).is_empty()
                        || clean(field(npc, "role"), 80).is_empty()
                        || clean(field(npc, "summary"), 400).is_empty()
                        || clean(field(npc, "voice"), 240).is_empty()
                        || array(field(npc, "goals")).is_empty())
                {
                    return invalid(format!("{at}: чужаку нужны id, имя, роль, облик, голос и цели"));
                }
            }
        }
    }
    Ok(())
}

/// Редакции бестиария, для которых место может держать таблицу встреч
/// (`encounter.table.<редакция>`). Совпадает с `sk_encounters`
/// `PLACE_TABLE_RULESETS`; существование записей и их типы проверяет
/// `check-content` (`sk_rules` `place_encounter`), здесь — только форма.
pub const ENCOUNTER_TABLE_RULESETS: [&str; 2] = ["srd_5_2_1", "dnd_5e_2014"];

/// Форма таблицы встреч места: редакции из словаря, у каждой — от 1 до 12
/// вариантов с уникальным id, весом 1–100 и существами `{id, min, max, name?}`
/// (id с префиксом редакции, 0 ≤ min ≤ max ≤ 12, хотя бы одно существо с
/// min ≥ 1 на вариант, имя в сцене — до 60 символов) и ровно один вариант
/// встречи прихода (`arrival: true`) — то, что обещает текст прихода.
fn validate_encounter_table(table: &Value, at: &str) -> Result<(), String> {
    let Value::Object(by_ruleset) = table else {
        return invalid(format!("{at}: таблица встреч — объект по редакциям"));
    };
    if by_ruleset.is_empty() {
        return invalid(format!("{at}: таблица встреч пуста"));
    }
    for (ruleset, variants) in by_ruleset {
        if !ENCOUNTER_TABLE_RULESETS.contains(&ruleset.as_str()) {
            return invalid(format!("{at}: таблица встреч для неизвестной редакции {ruleset}"));
        }
        let Value::Array(variants) = variants else {
            return invalid(format!("{at}/{ruleset}: варианты — список"));
        };
        if variants.is_empty() || variants.len() > 12 {
            return invalid(format!("{at}/{ruleset}: от 1 до 12 вариантов"));
        }
        let prefix = format!("{ruleset}:");
        let mut variant_ids = HashSet::new();
        let mut arrivals = 0;
        for variant in variants {
            let variant = Some(variant);
            let variant_id = js::s(field(variant, "id"));
            if !id_pattern(&variant_id) || !variant_ids.insert(variant_id.clone()) {
                return invalid(format!("{at}/{ruleset}: вариант {variant_id} — id без повторов"));
            }
            match field(variant, "arrival") {
                None | Some(Value::Bool(false)) => {}
                Some(Value::Bool(true)) => arrivals += 1,
                Some(_) => return invalid(format!("{at}/{ruleset}/{variant_id}: arrival — true или false")),
            }
            if !safe_int_in(field(variant, "weight"), 1.0, 100.0) {
                return invalid(format!("{at}/{ruleset}/{variant_id}: вес — целое 1–100"));
            }
            let Some(Value::Array(creatures)) = field(variant, "creatures") else {
                return invalid(format!("{at}/{ruleset}/{variant_id}: существа — список"));
            };
            if creatures.is_empty() || creatures.len() > 6 {
                return invalid(format!("{at}/{ruleset}/{variant_id}: от 1 до 6 существ"));
            }
            let mut creature_ids = HashSet::new();
            let mut min_total = 0.0;
            for creature in creatures {
                let creature = Some(creature);
                let creature_id = js::s(field(creature, "id"));
                let slug = creature_id.strip_prefix(&prefix).map(|rest| rest.rsplit(':').next().unwrap_or(""));
                if !slug.is_some_and(id_pattern) || !creature_ids.insert(creature_id.clone()) {
                    return invalid(format!("{at}/{ruleset}/{variant_id}: существо {creature_id} — id редакции без повторов"));
                }
                let (min, max) = (field(creature, "min"), field(creature, "max"));
                if !safe_int_in(min, 0.0, 12.0) || !safe_int_in(max, 1.0, 12.0) || num(min) > num(max) {
                    return invalid(format!("{at}/{ruleset}/{variant_id}/{creature_id}: число — целые 0 ≤ min ≤ max ≤ 12"));
                }
                if let Some(name) = field(creature, "name") {
                    if clean(Some(name), 60).is_empty() || js::s(Some(name)).chars().count() > 60 {
                        return invalid(format!("{at}/{ruleset}/{variant_id}/{creature_id}: имя в сцене — непустая строка до 60 символов"));
                    }
                }
                min_total += num(min);
            }
            if min_total < 1.0 {
                return invalid(format!("{at}/{ruleset}/{variant_id}: вариант без обязательного существа"));
            }
        }
        if arrivals != 1 {
            return invalid(format!("{at}/{ruleset}: ровно один вариант встречи прихода (arrival: true)"));
        }
    }
    Ok(())
}

/// Структура сценария. Ссылки на места и NPC мира проверяет тест каталога —
/// здесь только форма, чтобы модуль не зависел от каталога миров.
/// Постоянный товар лавки места (`shop_staples`, решение владельца Р13):
/// непустой список `{ catalog_id, quantity }`, id — запись каталога
/// предметов, открытая лавкам, количество 1–20, без повторов.
fn validate_shop_staples(staples: &Value, at: &str) -> Result<(), String> {
    let Value::Array(entries) = staples else {
        return invalid(format!("{at}: shop_staples — список"));
    };
    if entries.is_empty() {
        return invalid(format!("{at}: shop_staples — пустой список"));
    }
    let mut seen = HashSet::new();
    for entry in entries {
        let catalog_id = js::s(field(Some(entry), "catalog_id"));
        let in_shop = sk_items::item_catalog::ITEM_SHOP_CATALOG_IDS.contains(&catalog_id.as_str());
        if !in_shop || !seen.insert(catalog_id.clone()) {
            return invalid(format!("{at}: shop_staples — {catalog_id} не товар каталога лавок или повтор"));
        }
        let quantity = field(Some(entry), "quantity");
        if !safe_int(quantity) || !(1.0..=20.0).contains(&num(quantity)) {
            return invalid(format!("{at}: shop_staples — количество {catalog_id} от 1 до 20"));
        }
    }
    Ok(())
}

fn validate_scenario(scenario: &Value) -> Result<(), String> {
    if !matches!(scenario, Value::Object(_) | Value::Array(_)) {
        return invalid("запись должна быть объектом");
    }
    let entry = Some(scenario);
    if !id_pattern(&js::s(field(entry, "id"))) {
        return invalid("id сценария");
    }
    let sid = string_of(field(entry, "id"));
    let version = field(entry, "version");
    if !safe_int(version) || num(version) < 1.0 {
        return invalid(format!("{sid}: версия"));
    }
    if !id_pattern(&js::s(field(entry, "world_template_id"))) {
        return invalid(format!("{sid}: world_template_id"));
    }
    let Some(Value::Array(locations)) = field(entry, "locations") else {
        return invalid(format!("{sid}: locations"));
    };
    let mut location_ids = HashSet::new();
    let mut clue_ids = HashSet::new();
    let mut inspect_prop_ids = HashSet::new();
    for location in locations {
        let location = Some(location);
        let id = js::s(field(location, "location_id"));
        if !id_pattern(&id) || location_ids.contains(&id) {
            return invalid(format!("{sid}: место {id}"));
        }
        location_ids.insert(id.clone());
        for name in ["title", "mood", "arrival", "objective"] {
            if clean(field(location, name), 600).is_empty() {
                return invalid(format!("{sid}/{id}: пустое поле {name}"));
            }
        }
        let encounter = field(location, "encounter");
        if js::truthy(encounter)
            && (!in_list(field(encounter, "theme"), &ENCOUNTER_THEMES) || !in_list(field(encounter, "difficulty"), &ENCOUNTER_DIFFICULTIES))
        {
            return invalid(format!("{sid}/{id}: встреча вне словаря сборщика"));
        }
        if let Some(table) = field(encounter, "table").filter(|value| !value.is_null()) {
            validate_encounter_table(table, &format!("{sid}/{id}"))?;
        }
        if let Some(staples) = field(location, "shop_staples") {
            validate_shop_staples(staples, &format!("{sid}/{id}"))?;
        }
        for npc in array(field(location, "npcs")) {
            let npc = Some(npc);
            if !id_pattern(&js::s(field(npc, "id")))
                || clean(field(npc, "name"), 120).is_empty()
                || clean(field(npc, "role"), 120).is_empty()
                || clean_len(field(npc, "summary"), 600) < 40
                || clean(field(npc, "voice"), 300).is_empty()
                || array(field(npc, "goals")).is_empty()
            {
                return invalid(format!("{sid}/{id}: NPC сценария {} — id, имя, роль, облик, голос и цели", string_of(field(npc, "id"))));
            }
        }
        for secret in array(field(location, "secrets")) {
            let secret = Some(secret);
            let secret_id = js::s(field(secret, "id"));
            if !id_pattern(&secret_id) || clue_ids.contains(&secret_id) {
                return invalid(format!("{sid}/{id}: тайна {secret_id}"));
            }
            clue_ids.insert(secret_id.clone());
            if clean_len(field(secret, "clue"), 600) < 12 || clean(field(secret, "topic"), 160).is_empty() {
                return invalid(format!("{sid}/{secret_id}: текст тайны"));
            }
            match field(secret, "skills") {
                Some(Value::Array(skills)) if !skills.is_empty() && skills.iter().all(|skill| in_list(Some(skill), &SECRET_SKILLS)) => {}
                _ => return invalid(format!("{sid}/{secret_id}: навыки тайны")),
            }
            let holders = field(secret, "holders");
            if js::present(holders) {
                let ok = matches!(holders, Some(Value::Array(ids)) if ids.iter().all(|id| id_pattern(&js::s(Some(id)))));
                if !ok {
                    return invalid(format!("{sid}/{secret_id}: хранители тайны — id NPC мира"));
                }
            }
            let grants = field(secret, "grants_catalog_id");
            if js::present(grants) && !scenario_item_id(&js::s(grants)) {
                return invalid(format!("{sid}/{secret_id}: находка выдаёт предмет каталога сценария"));
            }
            let objective = field(secret, "next_objective");
            if js::present(objective) && (!matches!(objective, Some(Value::String(_))) || !(1..=120).contains(&clean_len(objective, 121))) {
                return invalid(format!("{sid}/{secret_id}: следующая цель — текст до 120 символов"));
            }
            if let Some(raw_inspect_prop_ids) = field(secret, "inspect_prop_ids") {
                match raw_inspect_prop_ids {
                    Value::Array(ids) if !ids.is_empty() && ids.iter().all(|prop_id| {
                        let prop_id = clean(Some(prop_id), 200);
                        !prop_id.is_empty() && prop_id.starts_with(&format!("{id}:"))
                    }) => {
                        if clean(field(secret, "inspect_label"), 120).is_empty() {
                            return invalid(format!("{sid}/{secret_id}: inspect_label — подпись предмета"));
                        }
                        // Переносная вещь сцены: её можно тайком взять (план 3.2).
                        if js::present(field(secret, "inspect_portable")) && !matches!(field(secret, "inspect_portable"), Some(Value::Bool(_))) {
                            return invalid(format!("{sid}/{secret_id}: inspect_portable — да или нет"));
                        }
                        for prop_id in ids {
                            let prop_id = clean(Some(prop_id), 200);
                            if !inspect_prop_ids.insert(prop_id.clone()) {
                                return invalid(format!("{sid}/{secret_id}: предмет {prop_id} уже привязан к другой тайне"));
                            }
                        }
                    }
                    _ => return invalid(format!("{sid}/{secret_id}: inspect_prop_ids — непустой список предметов этого места")),
                }
            }
        }
    }
    let Some(Value::Array(beats)) = field(entry, "beats") else {
        return invalid(format!("{sid}: beats"));
    };
    let mut beat_ids = HashSet::new();
    for beat in beats {
        let beat = Some(beat);
        let id = js::s(field(beat, "id"));
        if !id_pattern(&id) || beat_ids.contains(&id) {
            return invalid(format!("{sid}: узел {id}"));
        }
        beat_ids.insert(id.clone());
        if !in_list(field(beat, "kind"), &BEAT_KINDS) {
            return invalid(format!("{sid}/{id}: вид узла"));
        }
        if clean(field(beat, "title"), 160).is_empty() {
            return invalid(format!("{sid}/{id}: название"));
        }
        match field(beat, "location_ids") {
            Some(Value::Array(ids)) if !ids.is_empty() && ids.iter().all(|place| in_set(Some(place), &location_ids)) => {}
            _ => return invalid(format!("{sid}/{id}: места узла должны быть карточками сценария")),
        }
        if is_str(field(beat, "kind"), "finale") {
            let boss = field(beat, "boss");
            if !id_pattern(&js::s(field(boss, "npc_id")))
                || !in_set(field(boss, "location_id"), &location_ids)
                || !in_list(field(boss, "difficulty"), &ENCOUNTER_DIFFICULTIES)
            {
                return invalid(format!("{sid}/{id}: финалу нужен главный противник с местом и сложностью"));
            }
            let morale = field(boss, "morale");
            let threshold = field(morale, "threshold");
            let threshold_ok = matches!(threshold, Some(Value::Number(n)) if n.as_f64().is_some_and(|t| t > 0.0 && t < 1.0));
            if js::present(morale) && !threshold_ok {
                return invalid(format!("{sid}/{id}: порог морали главного противника — доля хитов 0–1"));
            }
            let treaty = field(beat, "treaty");
            if js::present(treaty) {
                validate_condition(field(treaty, "truth"), &format!("{sid}/{id}.treaty.truth"), &clue_ids)?;
                let ratio_ok = matches!(field(treaty, "wounded_ratio"), Some(Value::Number(n)) if n.as_f64().is_some_and(|r| r > 0.0 && r <= 1.0));
                if !in_list(field(treaty, "skill"), &SOCIAL_SKILLS)
                    || !safe_int_in(field(treaty, "dc"), 5.0, 30.0)
                    || !ratio_ok
                    || clean_len(field(treaty, "success_text"), 1_000) < 40
                    || (js::present(field(treaty, "council_success_text")) && clean_len(field(treaty, "council_success_text"), 1_000) < 40)
                    || clean_len(field(treaty, "failure_text"), 1_000) < 20
                {
                    return invalid(format!("{sid}/{id}: договору нужны правда, навык, СЛ, порог ранения и тексты"));
                }
            }
        } else {
            validate_condition(field(beat, "complete_when"), &format!("{sid}/{id}"), &clue_ids)?;
        }
    }
    for reveal in array(field(entry, "map_reveals")) {
        let reveal = Some(reveal);
        let reveal_id = string_of(field(reveal, "id"));
        if !id_pattern(&js::s(field(reveal, "id"))) {
            return invalid(format!("{sid}: открытие карты {reveal_id}"));
        }
        validate_condition(field(reveal, "when"), &format!("{sid}/{reveal_id}"), &clue_ids)?;
        let places = array(field(reveal, "locations"));
        let routes = array(field(reveal, "routes"));
        if places.is_empty() && routes.is_empty() {
            return invalid(format!("{sid}/{reveal_id}: открывать нечего"));
        }
        // `[...places, ...routes.flat()]`: массивы раскрываются на один уровень.
        let flat = places.iter().chain(routes.iter().flat_map(|route| match route {
            Value::Array(pair) => pair.iter().collect::<Vec<_>>(),
            other => vec![other],
        }));
        for place in flat {
            if !in_set(Some(place), &location_ids) {
                return invalid(format!("{sid}/{reveal_id}: место {} без карточки", string_of(Some(place))));
            }
        }
        if routes.iter().any(|route| !matches!(route, Value::Array(pair) if pair.len() == 2)) {
            return invalid(format!("{sid}/{reveal_id}: дорога — пара мест"));
        }
    }
    if let Some(forbidden) = field(entry, "forbidden_creature_types").filter(|value| !value.is_null()) {
        let ok = match forbidden {
            Value::Array(types) => {
                types.len() <= 16 && types.iter().all(|kind| text::test(re!(r"^[a-z][a-z_-]{1,31}$", "u"), &js::s(Some(kind))))
            }
            _ => false,
        };
        if !ok {
            return invalid(format!("{sid}/forbidden_creature_types: список типов существ латиницей, не больше 16"));
        }
    }
    if let Some(attention) = field(entry, "attention").filter(|value| !value.is_null()) {
        validate_attention(attention, &sid, &location_ids)?;
    }
    if let Some(knight) = field(entry, "knight").filter(|value| !value.is_null()) {
        validate_knight(knight, &sid, &location_ids)?;
    }
    // План Асстохана, 5.1 и 5.2: развилки линий и условия договора.
    crate::scenario_lines::validate_lines(scenario, &sid, &location_ids, &clue_ids)?;
    // Решение владельца Р11: мирные сюжетные лица.
    crate::protected_npcs::validate_protected_npcs(scenario, &sid)?;
    if let Some(progression) = field(entry, "progression").filter(|value| !value.is_null()) {
        let progression = Some(progression);
        let (start, per_line, max) = (field(progression, "start_level"), field(progression, "levels_per_line"), field(progression, "max_level"));
        if ![start, per_line, max].iter().all(|value| safe_int_in(*value, 1.0, 20.0)) || num(start) > num(max) {
            return invalid(format!("{sid}/progression: уровни — целые 1–20, старт не выше потолка"));
        }
        let purse = field(progression, "purse");
        if js::present(purse)
            && (!in_set(field(purse, "location_id"), &location_ids)
                || !text::test(re!(r"^\d{1,2}d(4|6|8|10|12|20)$", "u"), &js::s(field(purse, "dice")))
                || !safe_int_in(field(purse, "gold_per_point"), 1.0, 1_000.0))
        {
            return invalid(format!("{sid}/progression.purse: место, кости и золото за очко"));
        }
        let armory = field(progression, "armory");
        if js::present(armory) {
            let ids_ok = match field(armory, "catalog_ids") {
                Some(Value::Array(ids)) => {
                    (2..=12).contains(&ids.len())
                        && ids.iter().all(|id| id_pattern(&text::replace_first(re!(r"^[a-z0-9_]+:", "u"), &js::s(Some(id)), "")))
                }
                _ => false,
            };
            if !in_set(field(armory, "location_id"), &location_ids) || !ids_ok {
                return invalid(format!("{sid}/progression.armory: место и от 2 до 12 вещей каталога"));
            }
        }
    }
    if beats.iter().filter(|beat| is_str(beat.get("kind"), "finale")).count() != 1 {
        return invalid(format!("{sid}: финал должен быть ровно один"));
    }
    if !is_str(beats.first().and_then(|beat| beat.get("kind")), "prologue") {
        return invalid(format!("{sid}: первый узел — пролог"));
    }
    let Some(Value::Array(endings)) = field(entry, "endings") else {
        return invalid(format!("{sid}: endings"));
    };
    let mut outcomes: Vec<&Value> = Vec::new();
    for ending in endings {
        let ending = Some(ending);
        if !id_pattern(&js::s(field(ending, "id")))
            || clean(field(ending, "title"), 160).is_empty()
            || clean_len(field(ending, "epilogue"), 4_000) < 40
        {
            return invalid(format!("{sid}: развязка {}", string_of(field(ending, "id"))));
        }
        let Some(Value::Array(list)) = field(ending, "outcomes") else {
            return invalid(format!("{sid}/{}: outcomes", string_of(field(ending, "id"))));
        };
        for outcome in list {
            if outcomes.iter().any(|seen| strict_eq(Some(seen), Some(outcome))) {
                return invalid(format!("{sid}: исход {} у двух развязок", string_of(Some(outcome))));
            }
            outcomes.push(outcome);
        }
    }
    crate::scenario_epilogue::validate_epilogue_parts(endings, &sid)?;
    // Решения владельца Р21 и Р22: темы тайн хранителей и наблюдения.
    crate::clue_topics::validate_clue_topics(scenario, &sid)?;
    Ok(())
}

/// Проверка одной записи сценария — та же, что у каталога: сценарий,
/// собранный по сиду ([`crate::scenario_builder`]), проходит её без
/// послаблений.
pub fn validate_campaign_scenario(scenario: &Value) -> Result<(), String> {
    validate_scenario(scenario)
}

/// Тема встречи из словаря сборщика встреч.
pub(crate) fn encounter_theme_known(theme: &str) -> bool {
    ENCOUNTER_THEMES.contains(&theme)
}

/// Разбор каталога сценариев: версия схемы, проверка каждой записи, по одному
/// сценарию на мир.
fn load_scenarios(raw: &Value) -> Result<Vec<Value>, String> {
    let version_ok = matches!(raw.get("schema_version"), Some(Value::Number(n)) if n.as_f64() == Some(SCENARIO_SCHEMA_VERSION));
    let Some(Value::Array(entries)) = raw.get("scenarios").filter(|_| version_ok) else {
        return invalid("неизвестная версия каталога");
    };
    let mut ids: Vec<&Value> = Vec::new();
    let mut worlds: Vec<&Value> = Vec::new();
    for entry in entries {
        validate_scenario(entry)?;
        let id = entry.get("id");
        if ids.iter().any(|seen| strict_eq(Some(seen), id)) {
            return invalid(format!("повтор id {}", string_of(id)));
        }
        let world = entry.get("world_template_id");
        if worlds.iter().any(|seen| strict_eq(Some(seen), world)) {
            return invalid(format!("второй сценарий мира {}", string_of(world)));
        }
        if let Some(id) = id {
            ids.push(id);
        }
        if let Some(world) = world {
            worlds.push(world);
        }
    }
    Ok(entries.clone())
}

/// Разбор и проверка каталога сценариев из текста: та же проверка, что у
/// встроенного каталога, — для тестов на сломанных копиях.
///
/// Сценарий остаётся `Value`, а не типом `serde` (урок 7, п. 4): части
/// карточек и узлов уходят в состояние и рассказ как есть (`spread_copy`,
/// `insert_raw`) — с неизвестными полями и порядком ключей файла, а проверка
/// формы — построчный перенос `validateScenario` JS с его текстами отказов,
/// которые сверяет эталон `validation_matches_js`. Тип со своим разбором
/// дал бы другие тексты на тех же сломанных данных.
pub fn parse_scenario_catalog(text: &str) -> ContentResult<Vec<Value>> {
    let raw = content::parse_json(SCENARIO_CATALOG_FILE, text)?;
    load_scenarios(&raw).map_err(|message| ContentError::new(SCENARIO_CATALOG_FILE, message))
}

/// Каталог встроен в сборку: неверный каталог — ошибка сборки данных, а не
/// данных игрока. JS в этом случае не загружал модуль вовсе; здесь отказ
/// ловит проверка при старте сервера ([`check_scenario_catalog`]).
static SCENARIOS: LazyLock<ContentResult<Vec<Value>>> = LazyLock::new(|| parse_scenario_catalog(SCENARIO_CATALOG));

/// Индекс авторских предметов, которые открывают тайну. Ключи заимствованы из
/// встроенного каталога, поэтому промах по обычному пропу не создаёт строк и
/// не клонирует JSON. Клон результата появляется только для четырёх известных
/// предметов Асстохана на границе правил.
static SCENARIO_INSPECTION_INDEX: LazyLock<HashMap<&'static str, HashMap<&'static str, (&'static Value, &'static Value)>>> = LazyLock::new(|| {
    let mut index = HashMap::new();
    for scenario in scenarios() {
        for location in array(scenario.get("locations")) {
            let Some(location_id) = location.get("location_id").and_then(Value::as_str) else { continue };
            let entries = index.entry(location_id).or_insert_with(HashMap::new);
            for secret in array(location.get("secrets")) {
                for prop_id in array(secret.get("inspect_prop_ids")).iter().filter_map(Value::as_str) {
                    entries.insert(prop_id, (scenario, secret));
                }
            }
        }
    }
    index
});

fn scenarios() -> &'static [Value] {
    match &*SCENARIOS {
        Ok(list) => list,
        Err(error) => panic!("{error}"),
    }
}

/// Проверка встроенного каталога (сервер зовёт её до приёма запросов).
pub fn check_scenario_catalog() -> ContentResult<()> {
    SCENARIOS.as_ref().map(|_| ()).map_err(Clone::clone)
}

/// Все сценарии каталога — для тестов и аудита.
pub fn list_campaign_scenarios() -> &'static [Value] {
    scenarios()
}

/// Сценарий мира по id шаблона мира.
pub fn scenario_for_world_template(world_template_id: &str) -> Option<&'static Value> {
    let wanted = head(&squash(world_template_id), 80);
    scenarios().iter().find(|scenario| is_str(scenario.get("world_template_id"), &wanted))
}

/// План арки по сценарию. Числа темпа те же, что у вечерней арки: Режиссёр
/// получает те же ограничения шагов, а длину истории задают узлы, а не хеш.
pub fn build_scenario_arc_plan(scenario: &Value) -> Value {
    let mut plan = Map::new();
    plan.insert("version".into(), json!(SCENARIO_ARC_VERSION));
    plan.insert("preset".into(), json!(SCENARIO_ARC_PRESET));
    insert_raw(&mut plan, "scenario_id", scenario.get("id"));
    insert_raw(&mut plan, "scenario_version", scenario.get("version"));
    insert_raw(&mut plan, "seed", scenario.get("id"));
    plan.insert("arc_number".into(), json!(1));
    match scenario.get("beats") {
        Some(Value::Array(beats)) => {
            plan.insert("target_scenes".into(), json!(beats.len()));
        }
        Some(Value::String(text)) => {
            plan.insert("target_scenes".into(), json!(js_len(text)));
        }
        _ => {}
    }
    plan.insert("chapter_clock_max".into(), json!(2));
    plan.insert("force_after_beats".into(), json!(2));
    plan.insert("max_director_beats".into(), json!(5));
    plan.insert("climax".into(), json!("resolution"));
    Value::Object(plan)
}

/// Поле, которое JS копирует как есть: `undefined` в JSON не попадает.
fn insert_raw(map: &mut Map<String, Value>, key: &str, value: Option<&Value>) {
    if let Some(value) = value {
        map.insert(key.into(), value.clone());
    }
}

/// Ключ состояния со сценарием, который сборщик собрал при создании кампании
/// (этап В1, [`crate::scenario_builder`]). Сценарий лежит в начальном снимке
/// кампании целиком: replay и перезапуск читают его оттуда, а не собирают
/// заново, поэтому правка сборщика старые кампании не меняет. Ключа нет в
/// белом списке проекции игрока — сценарий видит только ведущий.
pub const GENERATED_SCENARIO_STATE_KEY: &str = "campaign_scenario";

/// Сценарий кампании или `None`. Версия сценария записана в арке при создании
/// кампании; другая версия каталога не подменяет историю, начатую по старой.
///
/// Сначала — авторский каталог (Асстохан читается как раньше); id, которого
/// в каталоге нет, ищется в состоянии кампании: сценарий, собранный по сиду
/// (`campaign_scenario`), с тем же id и версией, что в арке.
pub fn campaign_scenario(state: &Value) -> Option<&Value> {
    let concept = state.get("campaignConcept");
    let arc = field(concept, "arc");
    if !js::truthy(arc) || !is_str(field(arc, "version"), SCENARIO_ARC_VERSION) {
        return None;
    }
    if is_str(field(concept, "campaign_mode"), "persistent") {
        return None;
    }
    if let Some(scenario) = scenarios().iter().find(|entry| strict_eq(entry.get("id"), field(arc, "scenario_id"))) {
        return strict_eq(scenario.get("version"), field(arc, "scenario_version")).then_some(scenario);
    }
    let generated = state.get(GENERATED_SCENARIO_STATE_KEY)?;
    if !generated["id"].as_str()?.starts_with(crate::scenario_builder::GENERATED_SCENARIO_ID_PREFIX)
        || !generated["generated"].is_object()
        || !generated["version"].is_number()
    {
        return None;
    }
    (strict_eq(generated.get("id"), field(arc, "scenario_id")) && strict_eq(generated.get("version"), field(arc, "scenario_version"))).then_some(generated)
}

/// Id факта тайны сценария: `fact:secret:scenario:<сценарий>:<тайна>`.
pub fn scenario_clue_fact_id(scenario: &Value, clue_id: &str) -> String {
    format!("fact:secret:scenario:{}:{clue_id}", string_of(scenario.get("id")))
}

fn clue_fact_id_of(scenario: &Value, clue: Option<&Value>) -> String {
    scenario_clue_fact_id(scenario, &string_of(clue))
}

fn location_card<'a>(scenario: &'a Value, location_id: &str) -> Option<&'a Value> {
    array(scenario.get("locations")).iter().find(|entry| is_str(entry.get("location_id"), location_id))
}

fn world_locations(state: &Value) -> &[Value] {
    array(field(state.get("worldMap"), "locations"))
}

fn name_key(value: Option<&Value>) -> String {
    text::lower(&clean(value, 180)).replace('ё', "е")
}

/// Точка карты мира по id или имени — так же, как переход находит место.
fn world_location_for<'a>(state: &'a Value, location_id: Option<&Value>, name: Option<&Value>) -> Option<&'a Value> {
    let id = clean(location_id, 120);
    let locations = world_locations(state);
    let by_id = (!id.is_empty()).then(|| locations.iter().find(|entry| clean(entry.get("id"), 120) == id)).flatten();
    by_id.or_else(|| {
        let key = name_key(name);
        (!key.is_empty()).then(|| locations.iter().find(|entry| name_key(entry.get("name")) == key)).flatten()
    })
}

/// Карточка места для аргументов перехода. Место определяется так же, как в
/// переходе: по id, а без него — по имени точки карты мира.
pub fn scenario_scene_args(state: &Value, scene_args: &Value) -> Value {
    let args = if scene_args.is_object() { scene_args.clone() } else { json!({}) };
    let Some(scenario) = campaign_scenario(state) else {
        return args;
    };
    let location = world_location_for(
        state,
        nullish(args.get("location_id"), args.get("locationId")),
        args.get("location"),
    );
    let Some(location) = location else {
        return args;
    };
    let Some(card) = location_card(scenario, &clean(location.get("id"), 120)) else {
        return args;
    };
    let mut result = spread_copy(Some(&args));
    let name = clean(location.get("name"), 120);
    if !name.is_empty() {
        result.insert("location".into(), Value::String(name));
    }
    insert_raw(&mut result, "location_id", card.get("location_id"));
    insert_raw(&mut result, "title", card.get("title"));
    insert_raw(&mut result, "mood", card.get("mood"));
    insert_raw(&mut result, "arrival", card.get("arrival"));
    // План Асстохана, 5.1 и 5.2: место после развилки линии описано по её исходу.
    if let Some(arrival) = crate::scenario_lines::line_arrival_text(state, &clean(card.get("location_id"), 120)) {
        result.insert("arrival".into(), Value::String(arrival));
    }
    let independent = crate::protected_npcs::crown_independent(state);
    let at_court = card["location_id"] == "astohan-stormberg";
    if independent && at_court {
        result.insert("arrival".into(), json!("В гавани Штормберга скрипят снасти. В Архиве Сломанного Клыка ещё горит свет."));
    }
    let objective = if independent && (at_court || card["location_id"] == "astohan-quiet-watch-camp") {
        json!(crate::protected_npcs::investigation_objective(state))
    } else {
        card["objective"].clone()
    };
    // На транзитной остановке цель хранит выбранный отрядом конец маршрута.
    let scene = json!({ "location": result.get("location"), "objective": args.get("objective") });
    if crate::party_exit_intent::pending_onward_target(Some(&scene)).is_empty() {
        result.insert("objective".into(), objective.clone());
    }
    result.insert("hook".into(), objective);
    Value::Object(result)
}

/// Постоянный товар лавки места сценария (`shop_staples`, Р13):
/// `(catalog_id, штук)`; у места без поля и у кампании без сценария — пусто.
pub fn scenario_shop_staples(state: &Value, location_id: &str) -> Vec<(String, i64)> {
    let Some(card) = campaign_scenario(state).and_then(|scenario| location_card(scenario, &head(&squash(location_id), 120))) else {
        return Vec::new();
    };
    array(card.get("shop_staples")).iter().map(|entry| (string_of(entry.get("catalog_id")), num(entry.get("quantity")) as i64)).collect()
}

/// NPC сценария в карточке места — собеседники, которых нет в каталоге мира
/// (комендант Гедрик, осведомители): переход сцены ставит их в сцену, а свои
/// тайны они знают по `holders`.
pub fn scenario_location_npcs(state: &Value, location_id: &str) -> Vec<Value> {
    let Some(scenario) = campaign_scenario(state) else {
        return Vec::new();
    };
    let Some(card) = location_card(scenario, &head(&squash(location_id), 120)) else {
        return Vec::new();
    };
    let cleaned = |list: Option<&Value>, maximum: usize| -> Value {
        Value::Array(array(list).iter().map(|entry| Value::String(clean(Some(entry), maximum))).collect())
    };
    array(card.get("npcs"))
        .iter()
        .map(|npc| {
            let id = string_of(npc.get("id"));
            let mut profile = Map::new();
            profile.insert("id".into(), Value::String(id.clone()));
            profile.insert("name".into(), Value::String(clean(npc.get("name"), 120)));
            profile.insert("role".into(), Value::String(clean(npc.get("role"), 120)));
            insert_raw(&mut profile, "location_id", card.get("location_id"));
            profile.insert("public_summary".into(), Value::String(clean(npc.get("summary"), 600)));
            profile.insert("voice".into(), Value::String(clean(npc.get("voice"), 300)));
            for key in ["speech_profile", "social_dcs"] {
                if js::truthy(npc.get(key)) {
                    profile.insert(key.into(), Value::Object(spread_copy(npc.get(key))));
                }
            }
            profile.insert("goals".into(), cleaned(npc.get("goals"), 200));
            profile.insert("beliefs".into(), cleaned(npc.get("beliefs"), 200));
            profile.insert("known_fact_ids".into(), js::strings_value(scenario_clue_fact_ids_known_by(Some(scenario), &id)));
            profile.insert("visibility".into(), json!("party"));
            profile.insert("available".into(), Value::Bool(!js::is_false(npc.get("available"))));
            // Якоря authored-реквизита несут полный `location_id:prop_id`,
            // поэтому предел совпадает с лимитом тега в `npc-social`.
            profile.insert("tags".into(), cleaned(npc.get("tags"), 60));
            profile.insert("schedule".into(), Value::Array(array(npc.get("schedule")).to_vec()));
            profile.insert("inventory".into(), json!([]));
            Value::Object(profile)
        })
        .collect()
}

/// Тайны карточки места со стабильными id. Их пишет переход сцены (`gm_only`);
/// находка заменяет тайну фактом `discovery`, и по нему узел узнаёт улику.
pub fn scenario_secrets_for(state: &Value, location_id: &str) -> Vec<Value> {
    let Some(scenario) = campaign_scenario(state) else {
        return Vec::new();
    };
    let Some(card) = location_card(scenario, &head(&squash(location_id), 120)) else {
        return Vec::new();
    };
    array(card.get("secrets"))
        .iter()
        // Р19: переносную улику унесли — на месте её больше не найти поиском.
        .filter(|secret| !portable_secret_taken(state, secret))
        .map(|secret| {
            let mut entry = Map::new();
            entry.insert("fact_id".into(), Value::String(clue_fact_id_of(scenario, secret.get("id"))));
            insert_raw(&mut entry, "clue_id", secret.get("id"));
            insert_raw(&mut entry, "clue", secret.get("clue"));
            insert_raw(&mut entry, "topic", secret.get("topic"));
            entry.insert("skills".into(), Value::Array(array(secret.get("skills")).to_vec()));
            Value::Object(entry)
        })
        .collect()
}

/// Сценарная тайна, к которой привязан осматриваемый предмет карты.
///
/// Полный id предмета хранится в `inspect_prop_ids` карточки тайны. Возвращаем
/// только серверные данные тайны, которые нужны обработчику осмотра и событию
/// `KnowledgeRevealed`. Само поле привязки в проекцию не попадает.
pub fn scenario_inspection_for_prop(state: &Value, location_id: &str, prop_id: &str) -> Option<Value> {
    let scenario = campaign_scenario(state)?;
    let (indexed_scenario, secret) = SCENARIO_INSPECTION_INDEX.get(location_id)?.get(prop_id).copied()?;
    if indexed_scenario.get("id") != scenario.get("id") || indexed_scenario.get("version") != scenario.get("version") {
        return None;
    }
    // Переносную вещь унесли (решение владельца Р19): предмет карты, на
    // котором она лежала, к улике больше не ведёт — её читают из сумки.
    if scene_prop_pocketed(state, prop_id) || (secret.get("inspect_portable").and_then(Value::as_bool) == Some(true) && portable_clue_carried(state, &js::s(secret.get("id")))) {
        return None;
    }
    inspection_value(&scenario, secret, prop_id)
}

/// Состояние записи взаимодействия предмета карты, с которого переносную вещь
/// улики унесли кражей (`SceneThingPocketed`, решение владельца Р19).
pub const POCKETED_PROP_STATE: &str = "pocketed";

/// Id украденной переносной вещи улики: один на улику, а не на попытку.
pub fn stolen_clue_item_id(clue_id: &str) -> String {
    format!("stolen:{clue_id}")
}

/// Переносная улика сценария (`inspect_portable`) унесена со сцены: её предмет
/// отмечен кражей или вещь лежит в сумке героя (решение владельца Р19).
fn portable_secret_taken(state: &Value, secret: &Value) -> bool {
    secret.get("inspect_portable").and_then(Value::as_bool) == Some(true)
        && (portable_clue_carried(state, &js::s(secret.get("id"))) || array(secret.get("inspect_prop_ids")).iter().filter_map(Value::as_str).any(|prop_id| scene_prop_pocketed(state, prop_id)))
}

/// Факты-заготовки переносных улик активного сценария, которые унесли со
/// сцены: поиск на месте их не открывает (решение владельца Р19).
pub fn taken_portable_clue_fact_ids(state: &Value) -> Vec<String> {
    let Some(scenario) = campaign_scenario(state) else { return Vec::new() };
    array(scenario.get("locations"))
        .iter()
        .flat_map(|location| array(location.get("secrets")).iter())
        .filter(|secret| portable_secret_taken(state, secret))
        .map(|secret| clue_fact_id_of(scenario, secret.get("id")))
        .collect()
}

/// С предмета карты унесли переносную вещь улики.
pub fn scene_prop_pocketed(state: &Value, prop_id: &str) -> bool {
    js::path(state, &["mechanics", "scene_interactions", prop_id, "state"]).and_then(Value::as_str) == Some(POCKETED_PROP_STATE)
}

/// Переносная вещь улики `clue_id` у кого-то из героев.
pub fn portable_clue_carried(state: &Value, clue_id: &str) -> bool {
    let item_id = stolen_clue_item_id(clue_id);
    array(state.get("players")).iter().any(|player| array(player.get("inventory")).iter().any(|item| js::s(item.get("id")) == item_id))
}

/// Переносная улика активного сценария по id её вещи в сумке
/// (`stolen:<clue_id>`): данные для чтения улики из сумки (Р19) — те же,
/// что дал бы осмотр её предмета на месте.
pub fn scenario_portable_clue_for_item(state: &Value, item_id: &str) -> Option<Value> {
    let scenario = campaign_scenario(state)?;
    let clue_id = item_id.strip_prefix("stolen:")?;
    array(scenario.get("locations")).iter().flat_map(|location| array(location.get("secrets")).iter()).find_map(|secret| {
        if js::s(secret.get("id")) != clue_id || secret.get("inspect_portable").and_then(Value::as_bool) != Some(true) {
            return None;
        }
        let prop_id = array(secret.get("inspect_prop_ids")).iter().filter_map(Value::as_str).next().unwrap_or(clue_id);
        inspection_value(scenario, secret, prop_id)
    })
}

/// То же сопоставление для построения affordance карты до появления состояния
/// кампании у клиента. Используется только для заранее известных авторских
/// карт, поэтому не расширяет общий каталог ассетов сцены.
pub fn scenario_inspection_for_location_prop(location_id: &str, prop_id: &str) -> Option<Value> {
    let (scenario, secret) = SCENARIO_INSPECTION_INDEX.get(location_id)?.get(prop_id).copied()?;
    inspection_value(scenario, secret, prop_id)
}

/// То же сопоставление с явной проверкой активной сюжетной арки. Проекция
/// получает только этот вариант, чтобы произвольная карта с похожим id не
/// получила кнопку, которую Rules Engine затем отвергнет.
pub fn scenario_inspection_for_scenario_location_prop(scenario_id: &str, location_id: &str, prop_id: &str) -> Option<Value> {
    let (scenario, secret) = SCENARIO_INSPECTION_INDEX
        .get(location_id)
        .and_then(|props| props.get(prop_id))
        .copied()?;
    if js::s(scenario.get("id")) != scenario_id.trim() {
        return None;
    }
    inspection_value(scenario, secret, prop_id)
}

fn inspection_value(scenario: &Value, secret: &Value, prop_id: &str) -> Option<Value> {
    let prop_id = head(prop_id, 200);
    if prop_id.is_empty() {
        return None;
    }
    let mut result = Map::new();
    result.insert("fact_id".into(), Value::String(clue_fact_id_of(scenario, secret.get("id"))));
    insert_raw(&mut result, "clue_id", secret.get("id"));
    insert_raw(&mut result, "clue", secret.get("clue"));
    insert_raw(&mut result, "topic", secret.get("topic"));
    insert_raw(&mut result, "label", secret.get("inspect_label"));
    let alias = clean(secret.get("inspect_alias"), 120);
    if !alias.is_empty() { result.insert("alias".into(), Value::String(alias)); }
    if secret.get("inspect_portable").and_then(Value::as_bool) == Some(true) {
        result.insert("portable".into(), Value::Bool(true));
    }
    result.insert("prop_id".into(), Value::String(prop_id));
    Some(Value::Object(result))
}

/// Найденные тайны сценария по их id в данных (`ash-gate`, `camp-gedrik`):
/// условие варианта диалога ссылается на тайну, а не на факт памяти.
pub fn scenario_found_clue_ids(state: &Value) -> IndexSet<String> {
    let Some(scenario) = campaign_scenario(state) else {
        return IndexSet::new();
    };
    let prefix = scenario_clue_fact_id(scenario, "");
    found_clue_fact_ids(state)
        .into_iter()
        .filter_map(|fact_id| fact_id.strip_prefix(&prefix).map(str::to_string))
        .collect()
}

/// Найденные тайны: удачный поиск (`discovery`) или рассказ хранителя тайны в
/// разговоре (`KnowledgeRevealed` → `worldMemory.knowledge_revealed`).
fn found_clue_fact_ids(state: &Value) -> IndexSet<String> {
    let memory = state.get("worldMemory");
    let mut ids = IndexSet::new();
    for fact in array(field(memory, "facts")) {
        if !is_str(fact.get("predicate"), "discovery") {
            continue;
        }
        let superseded = clean(fact.get("supersedes_fact_id"), 200);
        if !superseded.is_empty() {
            ids.insert(superseded);
        }
    }
    for entry in array(field(memory, "knowledge_revealed")) {
        let fact_id = clean(entry.get("fact_id"), 200);
        if !fact_id.is_empty() {
            ids.insert(fact_id);
        }
    }
    ids
}

/// Предмет, который отряд получает вместе с находкой тайны (`grants_catalog_id`):
/// оберег Ломара лежит на его столе. `None` — находка предмета не даёт.
pub fn scenario_clue_reward_catalog_id(state: &Value, clue_fact_id: &str) -> Option<String> {
    let scenario = campaign_scenario(state)?;
    for location in array(scenario.get("locations")) {
        for secret in array(location.get("secrets")) {
            if js::truthy(secret.get("grants_catalog_id")) && clue_fact_id_of(scenario, secret.get("id")) == clue_fact_id {
                return Some(string_of(secret.get("grants_catalog_id")));
            }
        }
    }
    None
}

pub struct ScenarioClueQuestProgress<'a> {
    pub objective: String,
    pub chapter_quest: Option<&'a Value>,
    pub quest_ids: Vec<&'a str>,
}

/// Продвижение, заданное автором для находки в её собственной сцене.
pub fn scenario_clue_quest_progress<'a>(state: &'a Value, fact: &Value) -> Option<ScenarioClueQuestProgress<'a>> {
    let sources = array(fact.get("source_event_ids"));
    if !is_str(fact.get("predicate"), "discovery") || !is_str(fact.get("visibility"), "party") || sources.is_empty() {
        return None;
    }
    let scenario = campaign_scenario(state)?;
    let card = location_card(scenario, &scenario_location_id(state))?;
    let superseded = fact.get("supersedes_fact_id")?.as_str()?;
    let clue = array(card.get("secrets")).iter().find(|clue| {
        js::truthy(clue.get("next_objective")) && clue_fact_id_of(scenario, clue.get("id")) == superseded
    })?;
    if found_clue_fact_ids(state).contains(superseded) {
        return None;
    }
    let memory = state.get("worldMemory");
    let subject = fact.get("subject_id")?;
    if !array(field(memory, "facts")).iter().any(|secret| is_str(secret.get("id"), superseded) && secret.get("subject_id") == Some(subject)) {
        return None;
    }
    let chapter_id = format!("quest:chapter:{}", js::string(field(state.get("adventure"), "chapter")));
    let active = || array(field(memory, "quests")).iter().filter(|quest| is_str(quest.get("status"), "active") && is_str(quest.get("visibility"), "party"));
    let chapter_quest = active().find(|quest| is_str(quest.get("id"), &chapter_id) && array(quest.get("entity_ids")).contains(subject));
    let investigation = active().find(|quest| quest["id"] == crate::protected_npcs::INDEPENDENT_QUEST_ID && crate::protected_npcs::astohan_adventure(state))
        .or_else(|| active().find(|quest| text::test(re!(r"^quest-[0-9a-f]{12}$", "u"), &js::s(quest.get("id")))));
    let quest_ids = [chapter_quest, investigation].into_iter().flatten().filter(|quest| {
        let clock = quest.get("clock");
        num(field(clock, "current")) < num(field(clock, "max"))
            && !sources.iter().any(|id| array(quest.get("progress_source_event_ids")).contains(id))
    }).filter_map(|quest| quest.get("id").and_then(Value::as_str)).collect();
    Some(ScenarioClueQuestProgress { objective: clean(clue.get("next_objective"), 120), chapter_quest, quest_ids })
}

/// Тайны сценария, которые знает NPC (`holders` в карточке места): их id
/// уходят в `known_fact_ids` профиля при создании кампании, и хранитель может
/// рассказать о них в разговоре — тем же защищённым путём, что и любой
/// закрытый факт. Сам факт появится, когда отряд придёт в его место.
pub fn scenario_clue_fact_ids_known_by(scenario: Option<&Value>, npc_id: &str) -> Vec<String> {
    let Some(scenario) = scenario else {
        return Vec::new();
    };
    array(scenario.get("locations"))
        .iter()
        .flat_map(|location| array(location.get("secrets")))
        .filter(|secret| array(secret.get("holders")).iter().any(|holder| holder.as_str() == Some(npc_id)))
        .map(|secret| clue_fact_id_of(scenario, secret.get("id")))
        .collect()
}

fn visited_location_ids(state: &Value) -> HashSet<String> {
    let mut ids: HashSet<String> =
        array(field(state.get("adventure"), "visitedLocationIds")).iter().map(|id| clean(Some(id), 120)).collect();
    for location in world_locations(state) {
        if js::is_true(location.get("visited")) {
            ids.insert(clean(location.get("id"), 120));
        }
    }
    let current = current_location_id(state);
    if !current.is_empty() {
        ids.insert(current);
    }
    ids.remove("");
    ids
}

fn left_location_ids(state: &Value) -> HashSet<String> {
    let mut ids = HashSet::new();
    for entry in array(field(state.get("adventure"), "history")) {
        let by_id = clean(entry.get("location_id"), 120);
        if !by_id.is_empty() {
            ids.insert(by_id);
        } else if let Some(by_name) = world_location_for(state, None, entry.get("location")) {
            ids.insert(clean(by_name.get("id"), 120));
        }
    }
    ids
}

/// Место текущей сцены — id узла карты мира, даже если сцена знает его только
/// по имени.
pub fn scenario_location_id(state: &Value) -> String {
    current_location_id(state)
}

fn current_location_id(state: &Value) -> String {
    let scene = nullish(state.get("scene"), None);
    let direct = clean(nullish(field(scene, "location_id"), field(scene, "locationId")), 120);
    if !direct.is_empty() {
        return direct;
    }
    clean(world_location_for(state, None, field(scene, "location")).and_then(|location| location.get("id")), 120)
}

/// `array.map(String).includes(value)`: значение — строка из списка.
fn ids_include(list: Option<&Value>, value: Option<&Value>) -> bool {
    let Some(Value::String(wanted)) = value else {
        return false;
    };
    array(list).iter().any(|entry| string_of(Some(entry)) == *wanted)
}

/// Выбыл ли NPC так, как это читают условия узлов (`npc_defeated`).
pub fn scenario_npc_defeated(state: &Value, npc_id: &str) -> bool {
    npc_defeated(state, Some(&Value::String(npc_id.to_string())))
}

pub(crate) fn npc_defeated(state: &Value, npc_id: Option<&Value>) -> bool {
    let vitals = field(state.get("npc_world"), "vitals");
    if js::is_false(field(field(vitals, &string_of(npc_id)), "alive")) {
        return true;
    }
    let encounter = field(state.get("mechanics"), "encounter");
    is_str(field(encounter, "status"), "ended")
        && is_str(field(encounter, "outcome"), "enemies_defeated")
        && matches!(field(encounter, "enemy_ids"), Some(Value::Array(_)))
        && ids_include(field(encounter, "enemy_ids"), npc_id)
}

/// Что известно о кампании для проверки условий узлов.
struct ConditionFacts<'a> {
    scenario: &'a Value,
    state: &'a Value,
    found: IndexSet<String>,
    visited: HashSet<String>,
    left: HashSet<String>,
}

fn condition_facts<'a>(state: &'a Value, scenario: &'a Value) -> ConditionFacts<'a> {
    ConditionFacts {
        scenario,
        state,
        found: found_clue_fact_ids(state),
        visited: visited_location_ids(state),
        left: left_location_ids(state),
    }
}

fn condition_met(condition: Option<&Value>, facts: &ConditionFacts) -> bool {
    if let Some(Value::Array(any)) = field(condition, "any") {
        return any.iter().any(|entry| condition_met(Some(entry), facts));
    }
    if let Some(Value::Array(all)) = field(condition, "all") {
        return all.iter().all(|entry| condition_met(Some(entry), facts));
    }
    let count = field(condition, "count");
    if safe_int(count) {
        let met = array(field(condition, "of")).iter().filter(|entry| condition_met(Some(entry), facts)).count();
        return met as f64 >= num(count);
    }
    let clue = field(condition, "clue");
    if js::truthy(clue) {
        return facts.found.contains(&clue_fact_id_of(facts.scenario, clue));
    }
    let left = field(condition, "left");
    if js::truthy(left) {
        return in_set(left, &facts.left);
    }
    let visited = field(condition, "visited");
    if js::truthy(visited) {
        return in_set(visited, &facts.visited);
    }
    let defeated = field(condition, "npc_defeated");
    if js::truthy(defeated) {
        return npc_defeated(facts.state, defeated);
    }
    false
}

/// Уровень героев по сюжету: старт плюс по уровню за каждую пройденную линию,
/// не выше потолка (Асстохан: 7 → 10). `None` — у сценария нет вех уровня.
pub fn scenario_milestone_level(state: &Value) -> Option<i64> {
    let progression = campaign_scenario(state).and_then(|scenario| scenario.get("progression"));
    let progress = scenario_progress(state);
    if !js::truthy(progression) {
        return None;
    }
    let progress = progress?;
    let level = num(field(progression, "max_level"))
        .min(num(field(progression, "start_level")) + num(field(progression, "levels_per_line")) * progress.lines_completed as f64);
    Some(level as i64)
}

fn progression_part<'a>(state: &'a Value, key: &str) -> Option<&'a Value> {
    let part = campaign_scenario(state).and_then(|scenario| scenario.get("progression")).and_then(|progression| progression.get(key));
    js::truthy(part).then_some(part).flatten()
}

/// Кошель короля сценария: где выдают и сколько.
pub fn scenario_purse_rules(state: &Value) -> Option<Value> {
    let purse = progression_part(state, "purse")?;
    Some(json!({
        "location_id": string_of(purse.get("location_id")),
        "dice": string_of(purse.get("dice")),
        "gold_per_point": js::num(num(purse.get("gold_per_point"))),
    }))
}

/// Осведомители пепельной сети: кто, где и раскрыт ли он уже находкой своей
/// тайны. Решение по каждому принимается один раз (`ResolveScenarioInformant`).
pub fn scenario_informant_rules(state: &Value) -> Vec<Value> {
    let Some(scenario) = campaign_scenario(state) else {
        return Vec::new();
    };
    let informants = array(field(scenario.get("attention"), "informants"));
    if informants.is_empty() {
        return Vec::new();
    }
    let found = found_clue_fact_ids(state);
    let strings = |list: Option<&Value>| Value::Array(array(list).iter().map(|entry| Value::String(string_of(Some(entry)))).collect());
    informants
        .iter()
        .map(|informant| {
            let turn = informant.get("turn");
            json!({
                "id": string_of(informant.get("id")),
                "name": clean(informant.get("name"), 120),
                "location_id": string_of(informant.get("location_id")),
                "name_stems": strings(informant.get("name_stems")),
                "npc_id": clean(informant.get("npc_id"), 120),
                "departs_on": strings(informant.get("departs_on")),
                "revealed": found.contains(&clue_fact_id_of(scenario, informant.get("clue"))),
                "expose_delta": js::num(num(informant.get("expose_delta"))),
                "turn": {
                    "skill": string_of(field(turn, "skill")),
                    "dc": js::num(num(field(turn, "dc"))),
                    "delta": js::num(num(field(turn, "delta"))),
                },
                "expose_text": clean(informant.get("expose_text"), 1_000),
                "release_text": clean(informant.get("release_text"), 1_000),
                "turn_text": clean(informant.get("turn_text"), 1_000),
                "turn_failure_text": clean(informant.get("turn_failure_text"), 1_000),
            })
        })
        .collect()
}

/// Королевская оружейная сценария: где выбирают и из чего.
pub fn scenario_armory_rules(state: &Value) -> Option<Value> {
    let armory = progression_part(state, "armory")?;
    let ids: Vec<Value> = array(armory.get("catalog_ids")).iter().map(|id| Value::String(string_of(Some(id)))).collect();
    Some(json!({ "location_id": string_of(armory.get("location_id")), "catalog_ids": ids }))
}

/// Узел финала сценария.
fn finale_beat(scenario: Option<&Value>) -> Option<&Value> {
    array(field(scenario, "beats")).iter().find(|beat| is_str(beat.get("kind"), "finale"))
}

/// Договор с главным противником уже заключён (реестр сценария).
fn treaty_concluded(state: &Value) -> bool {
    js::is_true(field(field(state.get("scenario_attention"), "treaty"), "concluded"))
}

/// Мораль главного противника сценария: порог доли хитов, на котором он
/// проверяет мораль, и то, что сломленный он улетает, а не сдаётся. `None` —
/// это не главный противник или у него нет особой морали.
pub fn scenario_boss_morale(state: &Value, actor_id: &str) -> Option<Value> {
    let boss = field(finale_beat(campaign_scenario(state)), "boss");
    let morale = field(boss, "morale");
    if !js::truthy(morale) || !is_str(field(boss, "npc_id"), actor_id) {
        return None;
    }
    // В исходном авторском сценарии дракон всегда улетал. У собранного
    // сценария отступление без пути разрешено только для летающих существ.
    let flies = !js::is_false(field(morale, "flies"));
    Some(json!({ "threshold": js::num(num(field(morale, "threshold"))), "flies": flies }))
}

/// Для предложения договора в разговоре учитываются только доступные
/// говорящему улики. Условие остаётся тем же, что для решения отряда.
pub fn treaty_truth_for_speaker(state: &Value, clues: &IndexSet<String>) -> bool {
    let Some(scenario) = campaign_scenario(state) else { return false };
    let treaty = field(finale_beat(Some(scenario)), "treaty");
    let mut facts = condition_facts(state, scenario);
    facts.found = clues.iter().map(|clue| scenario_clue_fact_id(scenario, clue)).collect();
    condition_met(field(treaty, "truth"), &facts)
}

/// Договор с главным противником: правда раскрыта (условие `truth`), навык и
/// СЛ, порог ранения для переговоров посреди боя, тексты. `None` — у сценария
/// договора нет.
pub fn scenario_treaty_rules(state: &Value) -> Option<Value> {
    let scenario = campaign_scenario(state)?;
    let finale = finale_beat(Some(scenario));
    let treaty = field(finale, "treaty");
    if !js::truthy(treaty) {
        return None;
    }
    let boss = field(finale, "boss");
    let success = if crate::protected_npcs::crown_independent(state) { "council_success_text" } else { "success_text" };
    Some(json!({
        "boss_npc_id": string_of(field(boss, "npc_id")),
        "boss_location_id": string_of(field(boss, "location_id")),
        "truth_revealed": condition_met(field(treaty, "truth"), &condition_facts(state, scenario)),
        "skill": string_of(field(treaty, "skill")),
        "dc": js::num(num(field(treaty, "dc"))),
        "wounded_ratio": js::num(num(field(treaty, "wounded_ratio"))),
        "concluded": treaty_concluded(state),
        "success_text": clean(field(treaty, success).or_else(|| field(treaty, "success_text")), 1_000),
        "failure_text": clean(field(treaty, "failure_text"), 1_000),
    }))
}

/// Чем закончился бой с главным противником, если не победой: договор —
/// `parley`, улетевший сломленным — `fled`. `None` — обычная причина.
pub fn scenario_encounter_end_reason(state: &Value) -> Option<&'static str> {
    let boss = field(finale_beat(campaign_scenario(state)), "boss");
    let encounter = field(state.get("mechanics"), "encounter");
    if !js::truthy(boss)
        || !matches!(field(encounter, "enemy_ids"), Some(Value::Array(_)))
        || !ids_include(field(encounter, "enemy_ids"), field(boss, "npc_id"))
    {
        return None;
    }
    if treaty_concluded(state) {
        return Some("parley");
    }
    let conditions = field(field(state.get("mechanics"), "conditions"), &string_of(field(boss, "npc_id")));
    let fled = array(conditions).iter().any(|entry| {
        let id = nullish(entry.get("id"), Some(entry));
        string_of(id) == "fled"
    });
    fled.then_some("fled")
}

/// `EncounterEnded` уже определил исход боя. Распределение наград и
/// `EncounterOutcomeRecorded` могут прийти позже, в том числе после рестарта.
fn ended_boss_encounter<'a>(state: &'a Value, scenario: &Value) -> Option<&'a Value> {
    let encounter = state.get("mechanics")?.get("encounter")?;
    let boss = finale_beat(Some(scenario))?.get("boss")?;
    if !js::truthy(encounter.get("id")) || encounter["status"] != "ended" || !ids_include(encounter.get("enemy_ids"), boss.get("npc_id")) {
        return None;
    }
    // Развязку решает только бой в логове: стычка с ним в другом месте —
    // эпизод, а не финал кампании.
    let mut location_id = clean(world_location_for(state, None, encounter.get("location")).and_then(|place| place.get("id")), 120);
    if location_id.is_empty() {
        location_id = current_location_id(state);
    }
    is_str(boss.get("location_id"), &location_id).then_some(encounter)
}

/// Только исход из списка развязок в Жаровне. Обычная стычка или прерванный
/// бой не закрывают переговоры.
pub fn astohan_finale_ended(state: &Value) -> bool {
    let Some(scenario) = campaign_scenario(state).filter(|scenario| scenario["id"] == "astohan-dragon-hunt") else { return false };
    let Some(encounter) = ended_boss_encounter(state, scenario) else { return false };
    array(scenario.get("endings")).iter().any(|ending| ids_include(ending.get("outcomes"), encounter.get("outcome")))
}

/// В том числе для старой партии, остановившейся после бегства дракона:
/// профиль Саргата в журнале остаётся живым, но говорить с ним уже нельзя.
pub fn sargat_dialogue_closed(state: &Value, npc_id: &str) -> bool {
    npc_id == "astohan-sargat" && (astohan_finale_ended(state) || (treaty_concluded(state) && crate::protected_npcs::astohan_adventure(state)))
}

/// Для эпилога ждём записи исхода и наград. Мир до боя обходится без встречи.
fn boss_encounter_outcome(state: &Value, scenario: &Value) -> String {
    if treaty_concluded(state) {
        return "parley".into();
    }
    let Some(encounter) = ended_boss_encounter(state, scenario) else { return String::new() };
    let encounter_id = string_of(encounter.get("id"));
    let recorded = array(field(state.get("autonomy"), "encounter_outcomes"))
        .iter()
        .any(|entry| string_of(entry.get("encounter_id")) == encounter_id);
    if recorded {
        clean(encounter.get("outcome"), 60)
    } else {
        String::new()
    }
}

fn road_key(from: Option<&Value>, to: Option<&Value>) -> String {
    let mut pair = [js::s(from), js::s(to)];
    pair.sort_by(|left, right| utf16_cmp(left, right));
    pair.join("\u{0000}")
}

/// Карта мира с открытыми сюжетом местами и дорогами. Скрытое логово, тропа к
/// Древу и пещера контрабандистов становятся известны, когда отряд дошёл до
/// перевала, вошёл в лес или вышел на осведомителей. Открытие выводится из
/// состояния при нормализации, поэтому replay его повторяет. Закрыть открытое
/// условие не может: оно считается только в сторону «известно». Единственное
/// исключение — завал тайного хода, когда дракон готов к отряду.
pub fn apply_scenario_map_reveals(state: &Value, world_map: &Value) -> Value {
    let Some(scenario) = campaign_scenario(state) else {
        return world_map.clone();
    };
    let Some(Value::Array(reveals)) = scenario.get("map_reveals") else {
        return world_map.clone();
    };
    if !matches!(world_map, Value::Object(_) | Value::Array(_)) {
        return world_map.clone();
    }
    let composite = js::spread(state, json!({ "worldMap": world_map.clone() }));
    map_reveals_for(&composite, scenario, reveals, world_map).unwrap_or_else(|| world_map.clone())
}

/// [`apply_scenario_map_reveals`] для состояния, в котором `worldMap` уже
/// стоит на месте (нормализация): без копии состояния ради одной карты.
/// `None` — карта не меняется.
pub fn scenario_map_reveals_in_state(state: &Value) -> Option<Value> {
    let scenario = campaign_scenario(state)?;
    let Some(Value::Array(reveals)) = scenario.get("map_reveals") else {
        return None;
    };
    let world_map = state.get("worldMap")?;
    if !matches!(world_map, Value::Object(_) | Value::Array(_)) {
        return None;
    }
    map_reveals_for(state, scenario, reveals, world_map)
}

/// Тело открытия карты: `state` — состояние с картой `world_map` на месте
/// (сценарий и счёт внимания карту не читают). `None` — без изменений.
fn map_reveals_for(state: &Value, scenario: &Value, reveals: &[Value], world_map: &Value) -> Option<Value> {
    let facts = condition_facts(state, scenario);
    let mut places: Vec<&Value> = Vec::new();
    let mut roads: IndexSet<String> = IndexSet::new();
    for reveal in reveals {
        if !condition_met(reveal.get("when"), &facts) {
            continue;
        }
        places.extend(array(reveal.get("locations")));
        for route in array(reveal.get("routes")) {
            roads.insert(road_key(route.get(0), route.get(1)));
        }
    }
    // Готовый к отряду дракон заваливает тайный ход в логово: дорога закрыта,
    // даже если отряд её уже нашёл. Это тоже вывод из состояния — счёт внимания
    // назад не идёт, поэтому завал не исчезает.
    let hidden = field(field(scenario.get("attention"), "finale"), "hidden_route");
    // План Асстохана, 5.1: исход линии Ломара открывает лавовый ход (Древо
    // показало дорогу) или заваливает его (барьер сломан). Без исхода ход
    // открывает улика, как раньше.
    // Открытый ход открывает и дорогу к нему: те открытия карты, что ведут по
    // тайному ходу (улика о лавовом ходе), — без самой улики.
    let line_route = crate::scenario_lines::lomar_hidden_route_open(state);
    if let (Some(true), Some(Value::Array(route))) = (line_route, hidden) {
        let key = road_key(route.first(), route.get(1));
        places.extend(route.iter());
        roads.insert(key.clone());
        for reveal in reveals.iter().filter(|reveal| array(reveal.get("routes")).iter().any(|road| road_key(road.get(0), road.get(1)) == key)) {
            places.extend(array(reveal.get("locations")));
            for road in array(reveal.get("routes")) {
                roads.insert(road_key(road.get(0), road.get(1)));
            }
        }
    }
    let collapsed = match hidden {
        Some(Value::Array(route)) if scenario_attention_ready_for(state, Some(scenario)) || line_route == Some(false) => road_key(route.first(), route.get(1)),
        _ => String::new(),
    };
    if !collapsed.is_empty() {
        roads.shift_remove(&collapsed);
    }
    if places.is_empty() && roads.is_empty() && collapsed.is_empty() {
        return None;
    }
    let is_place = |location: &Value| places.iter().any(|place| strict_eq(Some(place), location.get("id")));
    let locations = array(world_map.get("locations"));
    let routes = array(world_map.get("routes"));
    let key_of = |route: &Value| road_key(route.get("from"), route.get("to"));
    let needs_change = locations.iter().any(|location| is_place(location) && js::is_false(location.get("known")))
        || routes.iter().any(|route| roads.contains(&key_of(route)) && js::is_false(route.get("discovered")))
        || routes.iter().any(|route| !collapsed.is_empty() && key_of(route) == collapsed && !js::is_false(route.get("discovered")));
    if !needs_change {
        return None;
    }
    let new_locations: Vec<Value> = locations
        .iter()
        .map(|location| {
            if is_place(location) && js::is_false(location.get("known")) {
                js::spread(location, json!({ "known": true }))
            } else {
                location.clone()
            }
        })
        .collect();
    let new_routes: Vec<Value> = routes
        .iter()
        .map(|route| {
            let key = key_of(route);
            if !collapsed.is_empty() && key == collapsed {
                return if js::is_false(route.get("discovered")) { route.clone() } else { js::spread(route, json!({ "discovered": false })) };
            }
            if roads.contains(&key) && js::is_false(route.get("discovered")) {
                js::spread(route, json!({ "discovered": true }))
            } else {
                route.clone()
            }
        })
        .collect();
    let mut result = spread_copy(Some(world_map));
    result.insert("locations".into(), Value::Array(new_locations));
    result.insert("routes".into(), Value::Array(new_routes));
    Some(Value::Object(result))
}

/// Готов ли главный противник к отряду: счёт внимания дошёл до `ready_at`.
/// Сценарий — сценарий кампании (`scenarioAttentionReady(state)`).
pub fn scenario_attention_ready(state: &Value) -> bool {
    scenario_attention_ready_for(state, campaign_scenario(state))
}

/// `scenarioAttentionReady(state, scenario)` с явным сценарием.
pub fn scenario_attention_ready_for(state: &Value, scenario: Option<&Value>) -> bool {
    let attention = field(scenario, "attention");
    js::truthy(attention) && num(field(state.get("scenario_attention"), "value")) >= num(field(attention, "ready_at"))
}

/// Откуда отряд пришёл в текущее место: последнее покинутое место летописи.
pub fn scenario_previous_location_id(state: &Value) -> String {
    let last = array(field(state.get("adventure"), "history")).last();
    let direct = clean(field(last, "location_id"), 120);
    if !direct.is_empty() {
        return direct;
    }
    clean(world_location_for(state, None, field(last, "location")).and_then(|place| place.get("id")), 120)
}

/// Узел сюжета и его завершённость.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ScenarioBeatProgress {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub summary: String,
    pub location_ids: Vec<String>,
    pub completed: bool,
}

/// Тайна сценария и её находка.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ScenarioClueProgress {
    pub id: String,
    pub location_id: String,
    pub found: bool,
}

/// Главный противник финала.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ScenarioBoss {
    pub npc_id: String,
    pub location_id: String,
    pub difficulty: String,
}

/// Развязка, которую выбрал исход боя.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ScenarioEndingRef {
    pub id: String,
    pub title: String,
    pub outcome: String,
}

/// Где отряд в сюжете (`scenarioProgress`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ScenarioProgress {
    pub scenario_id: String,
    pub scenario_version: i64,
    pub current_location_id: String,
    pub at_finale_approach: bool,
    pub at_boss_location: bool,
    pub boss: ScenarioBoss,
    pub boss_outcome: String,
    pub ending: Option<ScenarioEndingRef>,
    pub beats: Vec<ScenarioBeatProgress>,
    pub clues: Vec<ScenarioClueProgress>,
    pub lines_completed: usize,
    pub lines_total: usize,
}

fn strings(list: Option<&Value>) -> Vec<String> {
    array(list).iter().map(|entry| js::s(Some(entry))).collect()
}

/// Где отряд в сюжете. Всё выводится из состояния — отдельного счётчика нет.
pub fn scenario_progress(state: &Value) -> Option<ScenarioProgress> {
    let scenario = campaign_scenario(state)?;
    let facts = condition_facts(state, scenario);
    let finale = finale_beat(Some(scenario));
    let boss_outcome = boss_encounter_outcome(state, scenario);
    let ending = if boss_outcome.is_empty() {
        None
    } else {
        array(scenario.get("endings"))
            .iter()
            .find(|entry| array(entry.get("outcomes")).iter().any(|outcome| outcome.as_str() == Some(boss_outcome.as_str())))
    };
    let mut beats: Vec<ScenarioBeatProgress> = array(scenario.get("beats"))
        .iter()
        .map(|beat| ScenarioBeatProgress {
            id: js::s(beat.get("id")),
            kind: js::s(beat.get("kind")),
            title: js::s(beat.get("title")),
            summary: js::s(beat.get("summary")),
            location_ids: strings(beat.get("location_ids")),
            completed: if is_str(beat.get("kind"), "finale") { ending.is_some() } else { condition_met(beat.get("complete_when"), &facts) },
        })
        .collect();
    if crate::protected_npcs::crown_independent(state) {
        if let Some(prologue) = beats.iter_mut().find(|beat| beat.id == "prologue") {
            prologue.title = "Собственное расследование".into();
            prologue.summary = "Отряд ищет следы давнего похода на Вулканиса без поручения Ареса.".into();
        }
    }
    let clues: Vec<ScenarioClueProgress> = array(scenario.get("locations"))
        .iter()
        .flat_map(|location| {
            array(location.get("secrets")).iter().map(|secret| ScenarioClueProgress {
                id: js::s(secret.get("id")),
                location_id: js::s(location.get("location_id")),
                found: facts.found.contains(&clue_fact_id_of(scenario, secret.get("id"))),
            })
        })
        .collect();
    let here = current_location_id(state);
    let boss = field(finale, "boss");
    let boss_location = js::s(field(boss, "location_id"));
    Some(ScenarioProgress {
        scenario_id: js::s(scenario.get("id")),
        scenario_version: num(scenario.get("version")) as i64,
        at_finale_approach: strings(field(finale, "location_ids")).contains(&here) && here != boss_location,
        at_boss_location: here == boss_location,
        current_location_id: here,
        boss: ScenarioBoss {
            npc_id: js::s(field(boss, "npc_id")),
            location_id: boss_location,
            difficulty: js::s(field(boss, "difficulty")),
        },
        ending: ending.map(|ending| ScenarioEndingRef {
            id: js::s(ending.get("id")),
            title: js::s(ending.get("title")),
            outcome: boss_outcome.clone(),
        }),
        boss_outcome,
        lines_completed: beats.iter().filter(|beat| beat.kind == "line" && beat.completed).count(),
        lines_total: beats.iter().filter(|beat| beat.kind == "line").count(),
        beats,
        clues,
    })
}

/// Фаза темпа по сюжету: пролог и первая глава — передышка, линии — развитие,
/// подход к логову — нарастание, логово — кульминация.
pub fn scenario_phase(state: &Value) -> Option<&'static str> {
    let progress = scenario_progress(state)?;
    if progress.at_boss_location {
        return Some("climax");
    }
    if progress.at_finale_approach {
        return Some("escalation");
    }
    let opening_done = progress.beats.iter().filter(|beat| beat.kind == "prologue" || beat.kind == "chapter").all(|beat| beat.completed);
    Some(if opening_done { "development" } else { "breather" })
}

/// `[...new Set(list)]`.
fn unique(list: impl IntoIterator<Item = String>) -> Vec<String> {
    list.into_iter().collect::<IndexSet<String>>().into_iter().collect()
}

/// Места, куда сюжет зовёт дальше, в порядке предпочтения. Сначала — места
/// незавершённых узлов, где отряд ещё не был; затем — места, где остались
/// ненайденные улики незавершённых узлов; финал — когда закрыто не меньше двух
/// линий или открытых линий не осталось. Выбор ближайшего по дорогам — за
/// политикой Режиссёра, у которой есть граф карты мира.
pub fn scenario_destination_ids(state: &Value) -> Vec<String> {
    let Some(scenario) = campaign_scenario(state) else {
        return Vec::new();
    };
    let Some(progress) = scenario_progress(state) else {
        return Vec::new();
    };
    if progress.ending.is_some() {
        return Vec::new();
    }
    let here = progress.current_location_id.clone();
    let visited = visited_location_ids(state);
    let pending: Vec<&ScenarioBeatProgress> = progress.beats.iter().filter(|beat| !beat.completed && beat.kind != "finale").collect();
    let finale = finale_beat(Some(scenario));
    let mut unvisited: Vec<String> = Vec::new();
    let mut revisit: Vec<String> = Vec::new();
    for beat in &pending {
        for location_id in &beat.location_ids {
            if *location_id == here {
                continue;
            }
            let has_open_clue = progress.clues.iter().any(|clue| clue.location_id == *location_id && !clue.found);
            if !visited.contains(location_id) {
                unvisited.push(location_id.clone());
            } else if has_open_clue {
                revisit.push(location_id.clone());
            }
        }
    }
    let opening: Vec<String> = pending.iter().filter(|beat| beat.kind != "line").flat_map(|beat| beat.location_ids.clone()).collect();
    // Финал зовёт, когда закрыты две линии или когда в открытых линиях не
    // осталось мест, где отряд ещё не был: возвращаться за пропущенной уликой —
    // выбор стола, а не Режиссёра.
    let line_unvisited = pending
        .iter()
        .filter(|beat| beat.kind == "line")
        .flat_map(|beat| beat.location_ids.iter())
        .any(|id| *id != here && !visited.contains(id));
    let finale_ready = progress.lines_completed >= progress.lines_total.min(2) || !line_unvisited;
    // Финал зовёт в логово и на подступ к нему: дорогу в логово открывает сам
    // подступ (перевал, `map_reveals`). В логове звать некуда.
    let boss_location = js::s(field(field(finale, "boss"), "location_id"));
    let finale_ids: Vec<String> = if here != boss_location {
        unique(std::iter::once(boss_location).chain(strings(field(finale, "location_ids"))))
            .into_iter()
            .filter(|id| *id != here)
            .collect()
    } else {
        Vec::new()
    };
    // Пролог и первая глава не открыты — сначала они: финал до заставы — это
    // не свобода, а пропущенная завязка.
    if opening.iter().any(|id| *id != here) {
        let first = unvisited.iter().filter(|id| opening.contains(id)).cloned();
        return unique(first.chain(unvisited.iter().cloned()));
    }
    if finale_ready {
        return unique(finale_ids.into_iter().chain(unvisited));
    }
    if !unvisited.is_empty() {
        unique(unvisited)
    } else {
        unique(revisit.into_iter().chain(finale_ids))
    }
}

/// Встреча, которую Режиссёр собирает в текущем месте: главный противник в
/// логове, пока он жив и бой с ним не завершён, иначе — встреча карточки места.
/// `None` — у места нет своей встречи.
pub fn scenario_encounter_for(state: &Value) -> Option<Value> {
    let scenario = campaign_scenario(state)?;
    let progress = scenario_progress(state)?;
    let vitals = field(state.get("npc_world"), "vitals");
    if progress.at_boss_location && progress.boss_outcome.is_empty() && !astohan_finale_ended(state)
        && !js::is_false(field(field(vitals, &progress.boss.npc_id), "alive")) {
        return Some(json!({ "npc_id": progress.boss.npc_id, "difficulty": progress.boss.difficulty }));
    }
    let encounter = location_card(scenario, &progress.current_location_id).and_then(|card| card.get("encounter"));
    if !js::truthy(encounter) {
        return None;
    }
    let mut result = Map::new();
    insert_raw(&mut result, "theme", field(encounter, "theme"));
    insert_raw(&mut result, "difficulty", field(encounter, "difficulty"));
    Some(Value::Object(result))
}

/// Встреча, которая выходит сама, когда отряд пришёл в место (план Асстохана,
/// 4.2): у карточки места есть своя встреча (`encounter`), место не входит в
/// узлы завязки (пролог и главы: там встреча — по просьбе, сцена начинается
/// расследованием), это не логово главного противника (финал решают внимание
/// и договор) и у места нет своих авторских NPC (хозяин места встречает
/// разговором). Ответ — `{ location_id, theme, difficulty }`; была ли встреча
/// уже и можно ли её ставить сейчас, решает политика Режиссёра
/// (`sk_story::campaign_loop_policy::scenario_arrival_encounter_intent`).
pub fn scenario_arrival_encounter(state: &Value) -> Option<Value> {
    let scenario = campaign_scenario(state)?;
    let here = current_location_id(state);
    if here.is_empty() {
        return None;
    }
    let card = location_card(scenario, &here)?;
    let encounter = card.get("encounter").filter(|encounter| js::truthy(Some(encounter)))?;
    if !array(card.get("npcs")).is_empty() {
        return None;
    }
    let beats = array(scenario.get("beats"));
    let opening = beats
        .iter()
        .filter(|beat| matches!(beat.get("kind").and_then(Value::as_str), Some("prologue" | "chapter")))
        .any(|beat| array(beat.get("location_ids")).iter().any(|id| id.as_str() == Some(here.as_str())));
    let lair = is_str(field(field(finale_beat(Some(scenario)), "boss"), "location_id"), &here);
    if opening || lair {
        return None;
    }
    let mut result = Map::new();
    result.insert("location_id".into(), Value::String(here));
    insert_raw(&mut result, "theme", field(Some(encounter), "theme"));
    insert_raw(&mut result, "difficulty", field(Some(encounter), "difficulty"));
    insert_raw(&mut result, "arrival", card.get("arrival"));
    Some(Value::Object(result))
}

/// Место сценария без своей встречи (план 4.2): бой по просьбе здесь не
/// собирается — драться не с кем. Логово главного противника — не такое
/// место: там финал.
pub fn scenario_place_without_trouble(state: &Value) -> bool {
    let Some(scenario) = campaign_scenario(state) else { return false };
    let here = current_location_id(state);
    let Some(card) = location_card(scenario, &here) else { return false };
    let lair = is_str(field(field(finale_beat(Some(scenario)), "boss"), "location_id"), &here);
    !lair && !js::truthy(card.get("encounter"))
}

/// Таблица встреч текущего места сценария для редакции бестиария (план
/// Асстохана, 5.4): варианты состава с весами и пределами числа.
pub struct PlaceEncounterTable<'a> {
    pub location_id: String,
    /// Тема карточки места: таблица заменяет только встречу этой темы.
    pub theme: String,
    pub variants: &'a [Value],
}

/// Таблица встреч места, где сейчас отряд, для редакции `ruleset`. `None` —
/// кампания без сценария, место без карточки, без встречи или без таблицы
/// этой редакции, логово главного противника (финал собирается по главному
/// противнику, а не по таблице).
pub fn scenario_place_encounter_table<'a>(state: &'a Value, ruleset: &str) -> Option<PlaceEncounterTable<'a>> {
    let scenario = campaign_scenario(state)?;
    let here = current_location_id(state);
    if here.is_empty() || is_str(field(field(finale_beat(Some(scenario)), "boss"), "location_id"), &here) {
        return None;
    }
    let encounter = location_card(scenario, &here)?.get("encounter").filter(|encounter| js::truthy(Some(encounter)))?;
    let Some(Value::Array(variants)) = field(field(Some(encounter), "table"), ruleset) else { return None };
    if variants.is_empty() {
        return None;
    }
    Some(PlaceEncounterTable { location_id: here, theme: string_of(encounter.get("theme")), variants: variants.as_slice() })
}

/// Типы существ, которых не бывает во встречах кампании со сценарием
/// (`forbidden_creature_types`, план 5.4: Саргат — последний в роду). Пусто
/// без сценария и в логове главного противника: там финал.
pub fn scenario_forbidden_creature_types(state: &Value) -> Vec<String> {
    let Some(scenario) = campaign_scenario(state) else { return Vec::new() };
    let here = current_location_id(state);
    if !here.is_empty() && is_str(field(field(finale_beat(Some(scenario)), "boss"), "location_id"), &here) {
        return Vec::new();
    }
    scenario_forbidden_creature_types_of(scenario)
}

/// `forbidden_creature_types` записи сценария как есть (для проверки
/// каталога: таблицы мест не должны их содержать).
pub fn scenario_forbidden_creature_types_of(scenario: &Value) -> Vec<String> {
    array(scenario.get("forbidden_creature_types")).iter().filter_map(Value::as_str).map(str::to_string).collect()
}

/// Соседние по открытым дорогам места сценария со своей встречей — их имена
/// с карты мира (план 4.2: «ближайшие неприятности — …»).
pub fn scenario_trouble_nearby(state: &Value) -> Vec<String> {
    let Some(scenario) = campaign_scenario(state) else { return Vec::new() };
    let here = current_location_id(state);
    let map = state.get("worldMap");
    let mut names: Vec<String> = Vec::new();
    for route in array(field(map, "routes")) {
        if js::is_false(route.get("discovered")) {
            continue;
        }
        let other = if is_str(route.get("from"), &here) { route.get("to") } else if is_str(route.get("to"), &here) { route.get("from") } else { continue };
        let other = string_of(other);
        let Some(card) = location_card(scenario, &other).filter(|card| js::truthy(card.get("encounter"))) else { continue };
        let listed = array(field(map, "locations")).iter().find(|location| is_str(location.get("id"), &other)).map(|location| string_of(location.get("name")));
        let name = listed.filter(|name| !name.is_empty()).unwrap_or_else(|| string_of(card.get("title")));
        if !name.is_empty() && !names.contains(&name) {
            names.push(name);
        }
    }
    names
}

/// Развязка кампании по сценарию: исход боя с главным противником. Текст
/// эпилога — авторский; модель может его переписать, но не выбрать другой исход.
pub fn scenario_ending(state: &Value) -> Option<Value> {
    let scenario = campaign_scenario(state)?;
    let progress = scenario_progress(state)?;
    let wanted = progress.ending.as_ref()?;
    let ending = array(scenario.get("endings")).iter().find(|entry| is_str(entry.get("id"), &wanted.id))?;
    let mut result = Map::new();
    insert_raw(&mut result, "id", ending.get("id"));
    insert_raw(&mut result, "title", ending.get("title"));
    result.insert("outcome".into(), Value::String(progress.boss_outcome.clone()));
    insert_raw(&mut result, "epilogue", ending.get("epilogue"));
    Some(Value::Object(result))
}

/// Имена точек карты мира по id: при повторе id побеждает последнее имя.
fn location_names(state: &Value) -> std::collections::HashMap<String, String> {
    world_locations(state).iter().map(|entry| (clean(entry.get("id"), 120), clean(entry.get("name"), 120))).collect()
}

fn named(names: &std::collections::HashMap<String, String>, id: String) -> String {
    match names.get(&id) {
        Some(name) if !name.is_empty() => name.clone(),
        _ => id,
    }
}

/// Сюжет для Рассказчика: о чём кампания, где отряд в истории и что уже
/// найдено — чтобы голос ведущего знал историю, а не только сцену. Состояние
/// приходит уже спроецированным для отряда; тексты ненайденных тайн сюда не
/// входят по построению — только названия узлов и найденные улики.
pub fn scenario_narrator_brief(state: &Value) -> Option<Value> {
    let scenario = campaign_scenario(state)?;
    let progress = scenario_progress(state)?;
    let card = location_card(scenario, &progress.current_location_id);
    let current = progress
        .beats
        .iter()
        .find(|beat| !beat.completed && beat.location_ids.contains(&progress.current_location_id))
        .or_else(|| progress.beats.iter().find(|beat| !beat.completed));
    let clue_fact_ids: HashSet<String> = array(scenario.get("locations"))
        .iter()
        .flat_map(|location| array(location.get("secrets")))
        .map(|secret| clue_fact_id_of(scenario, secret.get("id")))
        .collect();
    let found: Vec<String> = array(field(state.get("worldMemory"), "facts"))
        .iter()
        .filter(|fact| {
            let visibility = match fact.get("visibility") {
                None | Some(Value::Null) => "party".to_string(),
                other => js::s(other),
            };
            is_str(fact.get("predicate"), "discovery")
                && clue_fact_ids.contains(&clean(fact.get("supersedes_fact_id"), 200))
                && (visibility == "party" || visibility == "public")
        })
        .map(|fact| clean(fact.get("summary"), 240))
        .filter(|summary| !summary.is_empty())
        .collect();
    let names = location_names(state);
    let mut brief = Map::new();
    brief.insert("campaign".into(), Value::String(clean(scenario.get("title"), 120)));
    let independent = crate::protected_npcs::crown_independent(state);
    let premise = if independent {
        "Отряд самостоятельно расследует прошлое похода на Вулканиса и ищет способ остановить Саргата.".to_string()
    } else {
        clean(scenario.get("summary"), 600)
    };
    brief.insert("premise".into(), Value::String(premise));
    brief.insert("phase".into(), scenario_phase(state).map_or(Value::Null, |phase| Value::String(phase.into())));
    if let Some(card) = card {
        brief.insert(
            "place".into(),
            json!({
                "title": clean(card.get("title"), 120),
                "mood": clean(card.get("mood"), 240),
                "objective": clean(if independent { state["scene"].get("objective") } else { card.get("objective") }, 240),
            }),
        );
    }
    if let Some(current) = current {
        brief.insert(
            "current_beat".into(),
            json!({
                "title": head(&squash(&current.title), 160),
                "summary": head(&squash(&current.summary), 240),
            }),
        );
    }
    let completed: Vec<String> = progress.beats.iter().filter(|beat| beat.completed).map(|beat| head(&squash(&beat.title), 160)).collect();
    brief.insert("completed_beats".into(), js::strings_value(completed));
    let tail = found.len().saturating_sub(5);
    brief.insert("found_clues".into(), js::strings_value(found[tail..].iter().cloned()));
    let ahead: Vec<String> = scenario_destination_ids(state).into_iter().map(|id| named(&names, id)).take(2).collect();
    brief.insert("ahead".into(), js::strings_value(ahead));
    Some(Value::Object(brief))
}

/// Что Режиссёр-модель знает о сюжете: узлы, найденные улики и куда звать.
/// Тексты тайн сюда не входят — их видит только хранитель находки.
pub fn scenario_director_brief(state: &Value) -> Option<Value> {
    let scenario = campaign_scenario(state)?;
    let progress = scenario_progress(state)?;
    let names = location_names(state);
    let mut brief = Map::new();
    insert_raw(&mut brief, "scenario", scenario.get("title"));
    let beats: Vec<Value> = progress
        .beats
        .iter()
        .map(|beat| json!({ "title": beat.title, "kind": beat.kind, "completed": beat.completed }))
        .collect();
    brief.insert("beats".into(), Value::Array(beats));
    brief.insert("clues_found".into(), json!(progress.clues.iter().filter(|clue| clue.found).count()));
    brief.insert("clues_total".into(), json!(progress.clues.len()));
    let next: Vec<String> = scenario_destination_ids(state).into_iter().map(|id| named(&names, id)).take(4).collect();
    brief.insert("next_destinations".into(), js::strings_value(next));
    brief.insert("at_boss_location".into(), Value::Bool(progress.at_boss_location));
    Some(Value::Object(brief))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_loads_and_has_one_astohan_scenario() {
        let scenarios = list_campaign_scenarios();
        assert_eq!(scenarios.len(), 1);
        assert_eq!(scenarios[0]["id"], "astohan-dragon-hunt");
        assert_eq!(scenario_for_world_template(" astohan-plains ").map(|s| &s["id"]), Some(&json!("astohan-dragon-hunt")));
        assert!(scenario_for_world_template("league-nine-tides").is_none());
        let mut ending_ids: Vec<&str> = array(scenarios[0].get("endings")).iter().filter_map(|e| e["id"].as_str()).collect();
        ending_ids.sort_unstable();
        assert_eq!(ending_ids, ["banished", "defeat", "slain", "treaty"]);
    }

    #[test]
    fn authored_inspection_props_open_their_clues() {
        let journal = scenario_inspection_for_location_prop("astohan-ash-watch", "astohan-ash-watch:burnt-journal").expect("журнал");
        assert_eq!(journal["clue_id"], "ash-journal");
        assert_eq!(journal["prop_id"], "astohan-ash-watch:burnt-journal");
        let diary = scenario_inspection_for_location_prop("astohan-forgotten-cliffs", "astohan-forgotten-cliffs:executioner-diary").expect("дневник");
        assert_eq!(diary["clue_id"], "cliffs-diary");
        let desk = scenario_inspection_for_location_prop("astohan-forgotten-cliffs", "astohan-forgotten-cliffs:executioner-desk").expect("стол палача");
        assert_eq!(desk["clue_id"], "cliffs-diary");
        for prop_id in [
            "astohan-forgotten-cliffs:fresco-1",
            "astohan-forgotten-cliffs:fresco-2",
            "astohan-forgotten-cliffs:fresco-3",
        ] {
            assert_eq!(scenario_inspection_for_location_prop("astohan-forgotten-cliffs", prop_id).as_ref().map(|value| &value["clue_id"]), Some(&json!("cliffs-frescoes")));
        }
        let maid = scenario_location_npcs(&json!({
            "campaignConcept": {"arc": {"version": SCENARIO_ARC_VERSION, "scenario_id": "astohan-dragon-hunt", "scenario_version": 1}},
        }), "astohan-forgotten-cliffs");
        // Служанка — второй путь к часовне (решение владельца Р14).
        assert_eq!(
            maid.iter().find(|npc| npc["id"] == "astohan-cliffs-maid").map(|npc| npc["known_fact_ids"].clone()),
            Some(json!(["fact:secret:scenario:astohan-dragon-hunt:cliffs-maid", "fact:secret:scenario:astohan-dragon-hunt:cliffs-chapel"]))
        );
        assert!(scenario_inspection_for_location_prop("astohan-ash-watch", "astohan-forgotten-cliffs:fresco-1").is_none());
    }

    #[test]
    fn validation_rejects_broken_catalog() {
        let scenario = list_campaign_scenarios()[0].clone();
        assert_eq!(validate_scenario(&scenario), Ok(()));
        let mut no_finale = scenario.clone();
        if let Some(beats) = no_finale.get_mut("beats").and_then(Value::as_array_mut) {
            beats.retain(|beat| beat["kind"] != "finale");
        }
        assert_eq!(validate_scenario(&no_finale), Err("Сценарий кампании: astohan-dragon-hunt: финал должен быть ровно один".into()));
        assert_eq!(load_scenarios(&json!({ "schema_version": 2, "scenarios": [] })), Err("Сценарий кампании: неизвестная версия каталога".into()));
        let twice = json!({ "schema_version": 1, "scenarios": [scenario.clone(), scenario] });
        assert_eq!(load_scenarios(&twice), Err("Сценарий кампании: повтор id astohan-dragon-hunt".into()));
    }

    /// Урок 7: опечатка в ключевом поле копии каталога — отказ разбора,
    /// который называет файл и сценарий.
    #[test]
    fn broken_copy_names_file_and_scenario() {
        assert_eq!(check_scenario_catalog(), Ok(()));
        let mut raw: Value = serde_json::from_str(SCENARIO_CATALOG).expect("каталог");
        let scenario = raw["scenarios"][0].as_object_mut().expect("сценарий");
        let world = scenario.shift_remove("world_template_id").expect("поле");
        scenario.insert("world_templat_id".into(), world);
        let error = parse_scenario_catalog(&raw.to_string()).err().map(|error| error.to_string());
        assert_eq!(error.as_deref(), Some("data/campaign-scenarios-v1.json: Сценарий кампании: astohan-dragon-hunt: world_template_id"));
        assert!(parse_scenario_catalog("{").err().is_some_and(|error| error.to_string().starts_with("data/campaign-scenarios-v1.json: не JSON")));
    }

    /// Постоянный товар лавки (Р13): жемчужина в Штормберге и Митглайде;
    /// чужой id, повтор, нулевое количество — отказ разбора с местом.
    #[test]
    fn shop_staples_name_shop_catalog_items_only() {
        let scenario = scenario_for_world_template("astohan-plains").expect("Асстохан");
        let state = json!({ "campaignConcept": { "arc": { "version": SCENARIO_ARC_VERSION, "scenario_id": scenario["id"], "scenario_version": scenario["version"] } } });
        let pearl = "srd_5_2_1:material-pearl-100gp".to_string();
        let staples_of = |location: &str| scenario_shop_staples(&state, location);
        assert_eq!(staples_of("astohan-stormberg"), vec![(pearl.clone(), 2)]);
        assert_eq!(staples_of("astohan-mittlayd"), vec![(pearl, 1)]);
        assert!(staples_of("astohan-ash-watch").is_empty());
        let raw: Value = serde_json::from_str(SCENARIO_CATALOG).expect("каталог");
        for (staples, needle) in [
            (json!([{ "catalog_id": "srd_5_2_1:pearl", "quantity": 1 }]), "srd_5_2_1:pearl не товар каталога лавок"),
            (json!([{ "catalog_id": "scenario_astohan:kaelan-tear", "quantity": 1 }]), "не товар каталога лавок"),
            (json!([{ "catalog_id": "srd_5_2_1:torch", "quantity": 1 }, { "catalog_id": "srd_5_2_1:torch", "quantity": 2 }]), "повтор"),
            (json!([{ "catalog_id": "srd_5_2_1:torch", "quantity": 0 }]), "количество srd_5_2_1:torch от 1 до 20"),
            (json!([]), "пустой список"),
        ] {
            let mut broken = raw.clone();
            broken["scenarios"][0]["locations"][0]["shop_staples"] = staples;
            let error = parse_scenario_catalog(&broken.to_string()).err().map(|error| error.to_string()).unwrap_or_default();
            assert!(error.contains("astohan-dragon-hunt/astohan-stormberg: shop_staples") && error.contains(needle), "{error}");
        }
    }

    /// Правка сценария по пути из эталона: замена значения или удаление.
    fn mutate(original: &Value, path: &[Value], replacement: &Value) -> Value {
        if path.is_empty() {
            return replacement.clone();
        }
        let mut copy = original.clone();
        let mut target = &mut copy;
        for key in &path[..path.len() - 1] {
            target = match key {
                Value::Number(index) => &mut target[index.as_u64().unwrap_or(0) as usize],
                other => &mut target[other.as_str().unwrap_or("")],
            };
        }
        let last = &path[path.len() - 1];
        let delete = replacement.as_str() == Some("__delete__");
        match (target, last) {
            (Value::Array(items), Value::Number(index)) => {
                let index = index.as_u64().unwrap_or(0) as usize;
                if delete {
                    items.remove(index);
                } else {
                    items[index] = replacement.clone();
                }
            }
            (Value::Object(map), key) => {
                let key = key.as_str().unwrap_or("");
                if delete {
                    map.shift_remove(key);
                } else {
                    map.insert(key.into(), replacement.clone());
                }
            }
            _ => panic!("путь эталона не ведёт к полю"),
        }
        copy
    }

    #[test]
    fn validation_matches_js() {
        let data: Value = serde_json::from_str(include_str!("../fixtures/campaign-scenario.json")).expect("эталон");
        let original = &list_campaign_scenarios()[0];
        let mut failures = Vec::new();
        let mut checked = 0;
        for entry in data["validation"].as_array().expect("проверки формы") {
            let path = entry["path"].as_array().expect("путь");
            let scenario = mutate(original, path, &entry["replacement"]);
            let actual = validate_scenario(&scenario).err().unwrap_or_else(|| "ok".into());
            let expected = entry["message"].as_str().unwrap_or("");
            // TypeError JS (не-перечислимое значение) — отказ и в Rust, текст свой.
            if expected.starts_with("TypeError") {
                assert_ne!(actual, "ok", "{entry}");
                continue;
            }
            checked += 1;
            if actual != expected {
                failures.push(format!("{entry}\n    rust: {actual}"));
            }
        }
        for entry in data["loads"].as_array().expect("каталоги") {
            let mut raw = entry["raw"].clone();
            if let Some(list) = raw.get_mut("scenarios").and_then(Value::as_array_mut) {
                for item in list.iter_mut() {
                    *item = js::spread(original, item["$scenario"].clone());
                }
            }
            let actual = match load_scenarios(&raw) {
                Ok(list) => format!("ok:{}", list.len()),
                Err(error) => error,
            };
            checked += 1;
            if actual != entry["message"].as_str().unwrap_or("") {
                failures.push(format!("{entry}\n    rust: {actual}"));
            }
        }
        let shown: Vec<&String> = failures.iter().take(30).collect();
        assert!(failures.is_empty(), "расхождений {} из {checked}:\n{}", failures.len(), shown.iter().map(|s| s.as_str()).collect::<Vec<_>>().join("\n"));
    }

    #[test]
    fn free_world_has_no_scenario() {
        assert!(campaign_scenario(&json!({})).is_none());
        assert!(campaign_scenario(&Value::Null).is_none());
        let persistent = json!({ "campaignConcept": { "campaign_mode": "persistent", "arc": {
            "version": SCENARIO_ARC_VERSION, "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } } });
        assert!(campaign_scenario(&persistent).is_none());
        let mut arc = persistent.clone();
        arc["campaignConcept"]["campaign_mode"] = json!("arc");
        assert!(campaign_scenario(&arc).is_some());
        arc["campaignConcept"]["arc"]["scenario_version"] = json!(2);
        assert!(campaign_scenario(&arc).is_none(), "другая версия каталога не подменяет историю");
    }

    #[test]
    fn arc_plan_follows_scenario() {
        let plan = build_scenario_arc_plan(&list_campaign_scenarios()[0]);
        assert_eq!(plan["version"], SCENARIO_ARC_VERSION);
        assert_eq!(plan["seed"], "astohan-dragon-hunt");
        assert_eq!(plan["target_scenes"], json!(array(list_campaign_scenarios()[0].get("beats")).len()));
    }
}
