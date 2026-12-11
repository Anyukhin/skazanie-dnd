//! Сценарий по сиду для кампании по шаблону мира без авторского сценария
//! (этап В1 плана `docs/vision-plan.md`). Модуля JS нет: сборщик появился уже
//! на Rust.
//!
//! [`build_generated_scenario`] — чистая функция шаблона мира и сида: тот же
//! вход даёт тот же сценарий, другой сид — другой сюжет. Сценарий — та же
//! схема, что у авторского (`data/campaign-scenarios-v1.json`), и проходит ту
//! же проверку каталога ([`validate_campaign_scenario`]) без послаблений.
//!
//! Скелеты сюжетов, главные противники и хранители — данные каталога
//! `data/scenario-skeletons-v1.json`; сборщик берёт из мира места и дороги,
//! раскладывает по ним роли (старт, глава, две линии по одному-два места,
//! подступ, логово) и подставляет имена в готовые падежные формы. Улики
//! ведут от места к месту (`leads_to`), у каждой — поиск и хранитель, финал
//! достижим по обеим линиям.
//!
//! Чего сборщик не умеет (оставлено авторским сценариям): развилки линий
//! (`lines`), проклятого рыцаря (`knight`), внимание противника
//! (`attention`), договор финала (`treaty`), кошель и оружейную
//! (`progression`), таблицы встреч мест (`encounter.table`), предметы карты с
//! уликами (`inspect_prop_ids`) и авторские диалоги. Этих полей в собранном
//! сценарии нет — код, который их читает, видит сценарий без них.

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::sync::LazyLock;

use serde_json::{json, Map, Value};
use sk_core::content::{self, ContentError, ContentResult};
use sk_core::hash::sha256;
use sk_core::{re, text};

use crate::scenario_boss::{bestiary_monster, boss_mechanics, monster_challenge, Bestiary};
use crate::util::upper_first;

pub const SKELETON_CATALOG_FILE: &str = "data/scenario-skeletons-v1.json";
const SKELETON_CATALOG: &str = include_str!("../../../../data/scenario-skeletons-v1.json");
const SKELETON_SCHEMA_VERSION: f64 = 1.0;
/// Префикс id собранного сценария: авторские id так не начинаются.
pub const GENERATED_SCENARIO_ID_PREFIX: &str = "gen-";

/// Роли мест сюжета.
pub const PLACE_ROLES: [&str; 8] = ["start", "chapter", "a1", "a2", "b1", "b2", "approach", "lair"];
/// Места, у которых бывает хранитель (`{X_k}`).
const KEEPER_SLOTS: [&str; 6] = ["start", "chapter", "a1", "a2", "b1", "b2"];
/// Падежи готовых форм: именительный, родительный, дательный, винительный,
/// творительный, предложный.
const CASE_SUFFIXES: [&str; 6] = ["", "_gen", "_dat", "_acc", "_ins", "_pre"];
/// Подстановки места: имя и вид места в падеже с предлогом.
const PLACE_SUFFIXES: [&str; 6] = ["", "_gen", "_acc", "_to", "_in", "_from"];
/// Гнёзда тайн скелета и сколько в каждом тайн.
const SECRET_SLOTS: [(&str, usize); 7] =
    [("start", 2), ("chapter", 2), ("line_a_first", 1), ("line_a_last", 2), ("line_b_first", 1), ("line_b_last", 2), ("approach", 1)];
const BEAT_SLOTS: [&str; 5] = ["prologue", "chapter", "line_a", "line_b", "finale"];
/// Развязки и исходы боя с главным противником, которые к ним ведут.
const ENDINGS: [(&str, [&str; 2]); 3] =
    [("slain", ["enemies_defeated", "victory"]), ("banished", ["fled", "surrendered"]), ("defeat", ["party_defeated", "party_incapacitated"])];
/// Типы существ, которых в кампании, кроме главного противника, не бывает:
/// он — единственный такой в истории.
const UNIQUE_BOSS_TYPES: [&str; 6] = ["dragon", "fiend", "elemental", "construct", "aberration", "celestial"];
const RELIC_FORMS: [&str; 6] = ["реликвия", "реликвии", "реликвии", "реликвию", "реликвией", "реликвии"];
const MIN_PLACES: usize = 8;

static CATALOG: LazyLock<ContentResult<Value>> = LazyLock::new(|| parse_skeleton_catalog(SKELETON_CATALOG));

fn catalog() -> &'static Value {
    match &*CATALOG {
        Ok(value) => value,
        Err(error) => panic!("{error}"),
    }
}

/// Проверка встроенного каталога скелетов (сервер зовёт её до приёма запросов).
pub fn check_skeleton_catalog() -> ContentResult<()> {
    CATALOG.as_ref().map(|_| ()).map_err(Clone::clone)
}

/// Версия сборщика из каталога: входит в id и сид сюжета.
pub fn builder_version() -> i64 {
    catalog().get("builder_version").and_then(Value::as_i64).unwrap_or(1)
}

/// Id скелетов каталога.
pub fn skeleton_ids() -> Vec<String> {
    list(catalog().get("skeletons")).iter().filter_map(|skeleton| skeleton.get("id").and_then(Value::as_str)).map(str::to_string).collect()
}

/// Главные противники скелета (короткие id бестиария).
pub fn skeleton_boss_monsters(skeleton_id: &str) -> Vec<String> {
    skeleton(skeleton_id).map(|skeleton| strings(skeleton.get("bosses"))).unwrap_or_default()
}

fn skeleton(id: &str) -> Option<&'static Value> {
    list(catalog().get("skeletons")).iter().find(|skeleton| skeleton.get("id").and_then(Value::as_str) == Some(id))
}

fn boss_entry(monster: &str) -> Option<&'static Value> {
    list(catalog().get("bosses")).iter().find(|boss| boss.get("monster").and_then(Value::as_str) == Some(monster))
}

fn list(value: Option<&Value>) -> &[Value] {
    value.and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn strings(value: Option<&Value>) -> Vec<String> {
    list(value).iter().filter_map(Value::as_str).map(str::to_string).collect()
}

fn str_of<'a>(value: Option<&'a Value>) -> &'a str {
    value.and_then(Value::as_str).unwrap_or_default()
}

fn topic_word_ok(word: &str) -> bool {
    text::test(re!(r"^[а-яa-z][а-яa-z-]{2,23}$", "u"), word)
}

// ---------------------------------------------------------------------------
// Проверка каталога
// ---------------------------------------------------------------------------

fn invalid<T>(message: impl Into<String>) -> Result<T, String> {
    Err(message.into())
}

fn forms_ok(value: Option<&Value>) -> bool {
    matches!(value, Some(Value::Array(forms)) if forms.len() == 6 && forms.iter().all(|form| form.as_str().is_some_and(|form| !form.trim().is_empty())))
}

fn text_field<'a>(record: &'a Value, key: &str, at: &str) -> Result<&'a str, String> {
    match record.get(key).and_then(Value::as_str) {
        Some(text) if !text.trim().is_empty() => Ok(text),
        _ => invalid(format!("{at}.{key}: пустой текст")),
    }
}

/// Все подстановки, которые знает сборщик.
fn known_tokens() -> HashSet<String> {
    let mut tokens = HashSet::new();
    for role in PLACE_ROLES {
        for suffix in PLACE_SUFFIXES {
            tokens.insert(format!("{role}{suffix}"));
        }
    }
    for slot in KEEPER_SLOTS {
        for suffix in CASE_SUFFIXES {
            tokens.insert(format!("{slot}_k{suffix}"));
        }
    }
    for name in ["boss", "kind"] {
        for suffix in CASE_SUFFIXES {
            tokens.insert(format!("{name}{suffix}"));
        }
    }
    tokens.insert("relic".into());
    for suffix in ["_nom", "_gen", "_dat", "_acc", "_ins", "_pre"] {
        tokens.insert(format!("relic{suffix}"));
    }
    tokens
}

/// Подстановки строки шаблона (`{a1_to}` → `a1_to`).
fn template_tokens(template: &str) -> Vec<String> {
    text::find_all(re!(r"\{([A-Za-z0-9_]+)\}", "gu"), template).into_iter().map(|token| token.trim_matches(['{', '}']).to_string()).collect()
}

fn token_known(token: &str, known: &HashSet<String>) -> bool {
    known.contains(token) || known.contains(&lower_first(token))
}

fn lower_first(token: &str) -> String {
    let mut chars = token.chars();
    match chars.next() {
        Some(first) => first.to_lowercase().chain(chars).collect(),
        None => String::new(),
    }
}

fn check_template(template: &str, at: &str, known: &HashSet<String>) -> Result<(), String> {
    if let Some(unknown) = template_tokens(template).into_iter().find(|token| !token_known(token, known)) {
        return invalid(format!("{at}: неизвестная подстановка {{{unknown}}}"));
    }
    Ok(())
}

fn check_topic_words(words: Option<&Value>, at: &str) -> Result<(), String> {
    let Some(Value::Array(words)) = words.filter(|words| words.as_array().is_some_and(|list| !list.is_empty())) else {
        return invalid(format!("{at}.topic_words: непустой список"));
    };
    for word in words {
        let word = word.as_str().unwrap_or_default();
        let ok = match word.strip_prefix('@') {
            Some("boss" | "kind") => true,
            Some(place) => place.strip_prefix("place:").is_some_and(|role| PLACE_ROLES.contains(&role)),
            None => topic_word_ok(word),
        };
        if !ok {
            return invalid(format!("{at}.topic_words: «{word}» — основа строчными буквами без «ё» или @boss, @kind, @place:роль"));
        }
    }
    Ok(())
}

fn validate_catalog(raw: &Value) -> Result<(), String> {
    if raw.get("schema_version").and_then(Value::as_f64) != Some(SKELETON_SCHEMA_VERSION) {
        return invalid("неизвестная версия каталога");
    }
    if !raw.get("builder_version").and_then(Value::as_i64).is_some_and(|version| version >= 1) {
        return invalid("builder_version — целое от 1");
    }
    let known = known_tokens();
    let Some(Value::Object(kinds)) = raw.get("place_kinds") else { return invalid("place_kinds") };
    if !kinds.contains_key("landmark") {
        return invalid("place_kinds: нужен вид landmark — запасной для неизвестных видов мест");
    }
    for (kind, entry) in kinds {
        let at = format!("place_kinds.{kind}");
        for key in ["nom", "gen", "acc", "to", "in", "from", "keeper_summary", "keeper_voice", "keeper_goal"] {
            text_field(entry, key, &at)?;
        }
        if entry.get("keeper_summary").and_then(Value::as_str).is_some_and(|summary| summary.chars().count() < 40) {
            return invalid(format!("{at}.keeper_summary: облик хранителя — от 40 знаков"));
        }
        if !crate::campaign_scenario::encounter_theme_known(str_of(entry.get("theme"))) {
            return invalid(format!("{at}.theme: тема встречи вне словаря сборщика"));
        }
        for gender in ["m", "f"] {
            text_field(entry.get("keeper_role").unwrap_or(&Value::Null), gender, &format!("{at}.keeper_role"))?;
        }
    }
    let names = list(raw.get("keeper_names"));
    if names.len() < 8 {
        return invalid("keeper_names: не меньше восьми имён");
    }
    for (index, name) in names.iter().enumerate() {
        if !matches!(name.get("gender").and_then(Value::as_str), Some("m" | "f")) || !forms_ok(name.get("forms")) {
            return invalid(format!("keeper_names[{index}]: пол m|f и шесть падежных форм"));
        }
    }
    if list(raw.get("relics")).is_empty() || list(raw.get("relics")).iter().any(|relic| relic.as_str().is_none_or(|relic| relic.trim().is_empty())) {
        return invalid("relics: непустой список названий");
    }
    let mut monsters = HashSet::new();
    for (index, boss) in list(raw.get("bosses")).iter().enumerate() {
        let monster = str_of(boss.get("monster"));
        let at = format!("bosses[{index}] {monster}");
        if !monsters.insert(monster.to_string()) {
            return invalid(format!("{at}: повтор"));
        }
        let Some(record) = bestiary_monster(monster) else { return invalid(format!("{at}: нет в бестиарии MM14")) };
        if monster_challenge(record) <= 0.0 {
            return invalid(format!("{at}: показатель опасности"));
        }
        if !forms_ok(boss.get("kind")) {
            return invalid(format!("{at}.kind: шесть падежных форм вида"));
        }
        check_topic_words(boss.get("stems"), &at)?;
        if list(boss.get("names")).is_empty() {
            return invalid(format!("{at}.names: хотя бы одно имя"));
        }
        for (name_index, name) in list(boss.get("names")).iter().enumerate() {
            if !forms_ok(name.get("forms")) {
                return invalid(format!("{at}.names[{name_index}]: шесть падежных форм"));
            }
            check_topic_words(name.get("stems"), &format!("{at}.names[{name_index}]"))?;
        }
        for key in ["role", "summary", "voice"] {
            text_field(boss, key, &at)?;
        }
        for key in ["goals", "tactics"] {
            if strings(boss.get(key)).is_empty() {
                return invalid(format!("{at}.{key}: непустой список"));
            }
        }
        boss_mechanics(monster, 1, "deadly", &strings(boss.get("tactics"))).map_err(|message| format!("{at}: {message}"))?;
    }
    let skeletons = list(raw.get("skeletons"));
    if skeletons.len() < 4 {
        return invalid("skeletons: не меньше четырёх скелетов");
    }
    let mut skeleton_ids = HashSet::new();
    for skeleton in skeletons {
        let id = str_of(skeleton.get("id"));
        if !text::test(re!(r"^[a-z][a-z0-9-]{1,40}$", "u"), id) || !skeleton_ids.insert(id.to_string()) {
            return invalid(format!("скелет {id}: id"));
        }
        for key in ["title", "summary", "keeper_goal"] {
            check_template(text_field(skeleton, key, id)?, &format!("{id}.{key}"), &known)?;
        }
        if !crate::campaign_scenario::encounter_theme_known(str_of(skeleton.get("approach_theme"))) {
            return invalid(format!("{id}.approach_theme: тема встречи вне словаря сборщика"));
        }
        if strings(skeleton.get("lair_kinds")).is_empty() {
            return invalid(format!("{id}.lair_kinds: непустой список"));
        }
        let bosses = strings(skeleton.get("bosses"));
        if bosses.is_empty() || bosses.iter().any(|boss| !monsters.contains(boss)) {
            return invalid(format!("{id}.bosses: противники из списка bosses"));
        }
        for role in PLACE_ROLES {
            let card = skeleton.get("cards").and_then(|cards| cards.get(role)).unwrap_or(&Value::Null);
            for key in ["title", "mood", "arrival", "objective"] {
                check_template(text_field(card, key, &format!("{id}.cards.{role}"))?, &format!("{id}.cards.{role}.{key}"), &known)?;
            }
        }
        for (slot, count) in SECRET_SLOTS {
            let secrets = list(skeleton.get("secrets").and_then(|secrets| secrets.get(slot)));
            if secrets.len() != count {
                return invalid(format!("{id}.secrets.{slot}: ровно {count}"));
            }
            for (index, secret) in secrets.iter().enumerate() {
                let at = format!("{id}.secrets.{slot}[{index}]");
                for key in ["topic", "clue", "lead", "next_objective"] {
                    check_template(text_field(secret, key, &at)?, &format!("{at}.{key}"), &known)?;
                }
                let skills = strings(secret.get("skills"));
                if skills.is_empty() || !skills.iter().any(|skill| ["perception", "investigation", "survival", "medicine", "history", "arcana", "religion", "nature"].contains(&skill.as_str())) {
                    return invalid(format!("{at}.skills: нужен навык поиска на месте"));
                }
                check_topic_words(secret.get("topic_words"), &at)?;
                if let Some(observation) = secret.get("observation") {
                    let skill = str_of(observation.get("skill"));
                    if !crate::clue_topics::OBSERVATION_SKILLS.contains(&skill) || skills.iter().any(|own| own == skill) {
                        return invalid(format!("{at}.observation: косвенный навык не из skills"));
                    }
                    for key in ["text", "lead"] {
                        check_template(text_field(observation, key, &at)?, &format!("{at}.observation.{key}"), &known)?;
                    }
                }
            }
        }
        for slot in BEAT_SLOTS {
            let beat = skeleton.get("beats").and_then(|beats| beats.get(slot)).unwrap_or(&Value::Null);
            for key in ["title", "summary"] {
                check_template(text_field(beat, key, &format!("{id}.beats.{slot}"))?, &format!("{id}.beats.{slot}.{key}"), &known)?;
            }
        }
        for (ending, _) in ENDINGS {
            let entry = skeleton.get("endings").and_then(|endings| endings.get(ending)).unwrap_or(&Value::Null);
            for key in ["title", "epilogue"] {
                check_template(text_field(entry, key, &format!("{id}.endings.{ending}"))?, &format!("{id}.endings.{ending}.{key}"), &known)?;
            }
        }
    }
    Ok(())
}

/// Разбор и проверка каталога скелетов из текста — для тестов на сломанных
/// копиях и для проверки при старте.
pub fn parse_skeleton_catalog(text: &str) -> ContentResult<Value> {
    let raw = content::parse_json(SKELETON_CATALOG_FILE, text)?;
    validate_catalog(&raw).map_err(|message| ContentError::new(SKELETON_CATALOG_FILE, message))?;
    Ok(raw)
}

// ---------------------------------------------------------------------------
// Жребий
// ---------------------------------------------------------------------------

/// Детерминированный жребий сборщика (splitmix64 от SHA-256 входа): кости
/// игры (`sk-dice`) сюда не годятся — сюжет не должен зависеть от бросков.
struct Lot(u64);

impl Lot {
    fn new(material: &str) -> Self {
        let digest = sha256(material.as_bytes());
        let mut seed = [0u8; 8];
        seed.copy_from_slice(&digest[..8]);
        Self(u64::from_le_bytes(seed))
    }

    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn below(&mut self, bound: usize) -> usize {
        if bound <= 1 {
            0
        } else {
            (self.next() % bound as u64) as usize
        }
    }

    fn pick<'a, T>(&mut self, items: &'a [T]) -> Option<&'a T> {
        (!items.is_empty()).then(|| &items[self.below(items.len())])
    }

    fn shuffle<T>(&mut self, items: &mut [T]) {
        for index in (1..items.len()).rev() {
            let other = self.below(index + 1);
            items.swap(index, other);
        }
    }
}

// ---------------------------------------------------------------------------
// Вход и выход
// ---------------------------------------------------------------------------

/// NPC мира из исходной ситуации шаблона: id и место (пустое — стартовое).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorldNpc {
    pub id: String,
    pub location_id: String,
}

/// Вход сборщика.
#[derive(Debug, Clone)]
pub struct ScenarioBuildInput<'a> {
    /// Шаблон мира (`data/campaign-worlds-v1.json`, запись `templates[]`).
    pub template: &'a Value,
    /// Встречи и главный противник берутся из бестиария одной редакции.
    pub bestiary: Bestiary,
    /// Сид кампании.
    pub seed: &'a str,
    /// Стартовое место (id карты мира).
    pub start_location_id: &'a str,
    /// Уровень героев на старте.
    pub party_level: i64,
    /// NPC исходной ситуации с id, которые им выдаст создание кампании.
    pub world_npcs: &'a [WorldNpc],
}

/// Принудительный выбор скелета и противника — для проверки каталога и
/// тестов; в игре сборщик выбирает сам.
#[derive(Debug, Clone, Copy, Default)]
pub struct BuildChoice<'a> {
    pub skeleton: Option<&'a str>,
    pub boss: Option<&'a str>,
}

/// Собранный сценарий и главный противник — NPC исходной ситуации с боевым
/// листом (в форме записи `opening.npcs` шаблона мира).
#[derive(Debug, Clone, PartialEq)]
pub struct GeneratedScenario {
    pub scenario: Value,
    pub boss_npc: Value,
}

/// Сценарий по сиду, проверенный той же проверкой, что авторский каталог.
pub fn build_generated_scenario(input: &ScenarioBuildInput) -> Result<GeneratedScenario, String> {
    build_generated_scenario_with(input, BuildChoice::default())
}

// ---------------------------------------------------------------------------
// Места
// ---------------------------------------------------------------------------

struct Place {
    id: String,
    name: String,
    kind: String,
}

struct WorldGraph {
    places: Vec<Place>,
    roads: HashMap<String, Vec<String>>,
}

impl WorldGraph {
    fn of(template: &Value) -> Self {
        let map = template.get("world_map");
        let places: Vec<Place> = list(map.and_then(|map| map.get("locations")))
            .iter()
            .filter_map(|location| {
                let id = str_of(location.get("id")).trim();
                let name = text::squash_spaces(str_of(location.get("name")));
                (!id.is_empty() && !name.is_empty()).then(|| Place { id: id.to_string(), name, kind: str_of(location.get("kind")).to_string() })
            })
            .collect();
        let known: HashSet<&str> = places.iter().map(|place| place.id.as_str()).collect();
        let mut roads: HashMap<String, Vec<String>> = HashMap::new();
        for route in list(map.and_then(|map| map.get("routes"))) {
            let (from, to) = (str_of(route.get("from")), str_of(route.get("to")));
            if from == to || !known.contains(from) || !known.contains(to) {
                continue;
            }
            for (a, b) in [(from, to), (to, from)] {
                let next = roads.entry(a.to_string()).or_default();
                if !next.iter().any(|id| id == b) {
                    next.push(b.to_string());
                }
            }
        }
        Self { places, roads }
    }

    fn place(&self, id: &str) -> Option<&Place> {
        self.places.iter().find(|place| place.id == id)
    }

    fn neighbours(&self, id: &str) -> &[String] {
        self.roads.get(id).map(Vec::as_slice).unwrap_or(&[])
    }

    fn distances(&self, from: &str) -> BTreeMap<String, usize> {
        let mut distance = BTreeMap::new();
        let mut queue = VecDeque::new();
        distance.insert(from.to_string(), 0);
        queue.push_back(from.to_string());
        while let Some(here) = queue.pop_front() {
            let step = distance[&here] + 1;
            for next in self.neighbours(&here) {
                if !distance.contains_key(next) {
                    distance.insert(next.clone(), step);
                    queue.push_back(next.clone());
                }
            }
        }
        distance
    }

    /// Места в порядке карты (жребий от сида не должен зависеть от порядка
    /// хеш-таблицы).
    fn ordered(&self, keep: impl Fn(&str) -> bool) -> Vec<&str> {
        self.places.iter().map(|place| place.id.as_str()).filter(|id| keep(id)).collect()
    }
}

/// Роли мест сюжета (`a1 == a2`, если в линии одно место).
#[derive(Debug, Clone)]
struct Roles {
    by_role: BTreeMap<&'static str, String>,
}

impl Roles {
    fn get(&self, role: &str) -> &str {
        self.by_role.get(role).map(String::as_str).unwrap_or_default()
    }
}

fn assign_roles(graph: &WorldGraph, start: &str, lair_kinds: &[String], lot: &mut Lot) -> Result<Roles, String> {
    if graph.place(start).is_none() {
        return Err(format!("стартового места {start} нет на карте мира"));
    }
    let from_start = graph.distances(start);
    if from_start.len() < MIN_PLACES {
        return Err(format!("от старта достижимо {} мест, сюжету нужно не меньше {MIN_PLACES}", from_start.len()));
    }
    let kind_of = |id: &str| graph.place(id).map(|place| place.kind.as_str()).unwrap_or_default();
    let distance = |id: &str| from_start.get(id).copied().unwrap_or(usize::MAX);
    // Логово — далеко от старта, по виду скелета.
    let far = graph.ordered(|id| from_start.contains_key(id) && distance(id) >= 2);
    let max_distance = far.iter().map(|id| distance(id)).max().ok_or("на карте нет места дальше соседнего")?;
    let fitting = |id: &&str| lair_kinds.iter().any(|kind| kind == kind_of(id));
    let mut pool: Vec<&str> = far.iter().copied().filter(|id| fitting(id) && distance(id) + 1 >= max_distance).collect();
    if pool.is_empty() {
        pool = far.iter().copied().filter(fitting).collect();
    }
    if pool.is_empty() {
        pool = far.iter().copied().filter(|id| distance(id) + 1 >= max_distance).collect();
    }
    let lair = lot.pick(&pool).copied().ok_or("нет места для логова")?.to_string();
    // Подступ — сосед логова на кратчайшем пути от старта.
    let approaches: Vec<&str> = graph.neighbours(&lair).iter().map(String::as_str).filter(|id| *id != start && distance(id) + 1 == distance(&lair)).collect();
    let approach = lot.pick(&approaches).copied().ok_or("у логова нет подступа")?.to_string();
    // Первая глава — сосед старта.
    let chapters: Vec<&str> = graph.neighbours(start).iter().map(String::as_str).filter(|id| *id != lair && *id != approach).collect();
    let chapter = lot.pick(&chapters).copied().ok_or("у старта нет соседа для первой главы")?.to_string();
    let mut used: HashSet<String> = [start.to_string(), chapter.clone(), approach.clone(), lair.clone()].into_iter().collect();
    let rest = graph.ordered(|id| from_start.contains_key(id) && !used.contains(id));
    let mut lengths = [1 + lot.below(2), 1 + lot.below(2)];
    while lengths[0] + lengths[1] > rest.len() && lengths.iter().any(|length| *length > 1) {
        let longest = if lengths[0] >= lengths[1] { 0 } else { 1 };
        lengths[longest] -= 1;
    }
    if rest.len() < 2 {
        return Err("на карте мало мест для двух линий".into());
    }
    let from_approach = graph.distances(&approach);
    let pick_near = |used: &mut HashSet<String>, measure: &BTreeMap<String, usize>, lot: &mut Lot| -> Option<String> {
        let mut candidates: Vec<(usize, u64, &str)> =
            rest.iter().copied().filter(|id| !used.contains(*id)).map(|id| (measure.get(id).copied().unwrap_or(usize::MAX), lot.next(), id)).collect();
        candidates.sort();
        let near: Vec<&str> = candidates.iter().take(3).map(|(_, _, id)| *id).collect();
        let chosen = lot.pick(&near)?.to_string();
        used.insert(chosen.clone());
        Some(chosen)
    };
    let a1 = pick_near(&mut used, &from_start, lot).ok_or("нет места для линии A")?;
    let b1 = pick_near(&mut used, &from_start, lot).ok_or("нет места для линии B")?;
    let a2 = if lengths[0] > 1 { pick_near(&mut used, &from_approach, lot).unwrap_or_else(|| a1.clone()) } else { a1.clone() };
    let b2 = if lengths[1] > 1 { pick_near(&mut used, &from_approach, lot).unwrap_or_else(|| b1.clone()) } else { b1.clone() };
    let mut by_role = BTreeMap::new();
    for (role, id) in [("start", start.to_string()), ("chapter", chapter), ("a1", a1), ("a2", a2), ("b1", b1), ("b2", b2), ("approach", approach), ("lair", lair)] {
        by_role.insert(role, id);
    }
    Ok(Roles { by_role })
}

// ---------------------------------------------------------------------------
// Подстановки
// ---------------------------------------------------------------------------

struct Context {
    values: HashMap<String, String>,
    stems: HashMap<String, Vec<String>>,
}

impl Context {
    fn render(&self, template: &str) -> Result<String, String> {
        let mut result = String::with_capacity(template.len());
        let mut rest = template;
        while let Some(open) = rest.find('{') {
            result.push_str(&rest[..open]);
            let tail = &rest[open + 1..];
            let close = tail.find('}').ok_or_else(|| format!("незакрытая подстановка в «{template}»"))?;
            let token = &tail[..close];
            let value = match self.values.get(token) {
                Some(value) => value.clone(),
                None => {
                    let lower = lower_first(token);
                    let value = self.values.get(&lower).ok_or_else(|| format!("неизвестная подстановка {{{token}}}"))?;
                    upper_first(value)
                }
            };
            result.push_str(&value);
            rest = &tail[close + 1..];
        }
        result.push_str(rest);
        Ok(text::squash_spaces(&result))
    }

    fn topic_words(&self, words: &[String]) -> Vec<Value> {
        let mut result: Vec<String> = Vec::new();
        for word in words {
            let expanded: Vec<String> = match word.strip_prefix('@') {
                Some(key) => self.stems.get(key).cloned().unwrap_or_default(),
                None => vec![word.clone()],
            };
            for stem in expanded {
                if topic_word_ok(&stem) && !result.contains(&stem) {
                    result.push(stem);
                }
            }
        }
        result.into_iter().take(crate::clue_topics::MAX_TOPIC_WORDS).map(Value::String).collect()
    }
}

/// Основы имени места для темы тайны: слова от четырёх букв без двух
/// последних (не короче трёх), строчные, «ё» как «е».
fn name_stems(name: &str) -> Vec<String> {
    let folded = text::lower(name).replace('ё', "е");
    let mut stems = Vec::new();
    for word in text::find_all(re!(r"[\p{L}][\p{L}-]*", "gu"), &folded) {
        let letters: Vec<char> = word.chars().collect();
        if letters.len() < 4 {
            continue;
        }
        let keep = letters.len().saturating_sub(2).max(3);
        let stem: String = letters[..keep].iter().collect::<String>().trim_end_matches('-').to_string();
        if topic_word_ok(&stem) && !stems.contains(&stem) {
            stems.push(stem);
        }
    }
    stems
}

fn insert_forms(values: &mut HashMap<String, String>, name: &str, forms: &[String]) {
    for (suffix, form) in CASE_SUFFIXES.iter().zip(forms) {
        values.insert(format!("{name}{suffix}"), form.clone());
    }
}

// ---------------------------------------------------------------------------
// Сборка
// ---------------------------------------------------------------------------

struct Keeper {
    id: String,
    forms: Vec<String>,
    gender: String,
}

fn cr_distance(challenge: f64, low: f64, high: f64) -> f64 {
    if challenge < low {
        low - challenge
    } else if challenge > high {
        challenge - high
    } else {
        0.0
    }
}

/// Сценарий по сиду с принудительным выбором скелета и противника.
pub fn build_generated_scenario_with(input: &ScenarioBuildInput, choice: BuildChoice) -> Result<GeneratedScenario, String> {
    let template = input.template;
    let world_id = str_of(template.get("id")).trim();
    if world_id.is_empty() {
        return Err("у шаблона мира нет id".into());
    }
    let version = builder_version();
    let material = format!("{world_id}|{}|v{version}", input.seed);
    let scenario_id = format!("{GENERATED_SCENARIO_ID_PREFIX}{}", &sk_core::hash::sha256_hex(material.as_bytes())[..12]);
    let mut lot = Lot::new(&format!("{material}|lot"));
    let bestiary = input.bestiary;
    let skeleton = match choice.skeleton {
        Some(id) => skeleton(id).ok_or_else(|| format!("нет скелета {id}"))?,
        None => {
            let eligible: Vec<_> = list(catalog().get("skeletons")).iter()
                .filter(|skeleton| strings(skeleton.get("bosses")).iter().any(|id| bestiary.monster(id).is_some()))
                .collect();
            *lot.pick(&eligible).ok_or("у этой редакции нет скелетов с противником")?
        }
    };
    let skeleton_id = str_of(skeleton.get("id"));
    let graph = WorldGraph::of(template);
    let roles = assign_roles(&graph, input.start_location_id, &strings(skeleton.get("lair_kinds")), &mut lot)?;
    // Главный противник по уровню отряда.
    let level = input.party_level.clamp(1, 20);
    let (low, high) = ((level - 1).max(1) as f64, (level + 1) as f64);
    let candidates = strings(skeleton.get("bosses"));
    let monster = match choice.boss {
        Some(boss) => boss.to_string(),
        None => {
            let scored: Vec<(f64, &String)> = candidates.iter().filter_map(|id| bestiary.monster(id).map(|record| (cr_distance(monster_challenge(record), low, high), id))).collect();
            let best = scored.iter().map(|(distance, _)| *distance).fold(f64::INFINITY, f64::min);
            let closest: Vec<&String> = scored.iter().filter(|(distance, _)| *distance == best).map(|(_, id)| *id).collect();
            (*lot.pick(&closest).ok_or("у скелета нет противника из бестиария")?).clone()
        }
    };
    let boss = boss_entry(&monster).ok_or_else(|| format!("нет противника {monster} в каталоге скелетов"))?;
    let record = bestiary.monster(&monster).ok_or_else(|| format!("нет {monster} в бестиарии"))?;
    let boss_name = lot.pick(list(boss.get("names"))).ok_or("у противника нет имени")?;
    let relic = lot.pick(list(catalog().get("relics"))).and_then(Value::as_str).unwrap_or("Реликвия");
    let difficulty = if level <= 2 { "hard" } else { "deadly" };
    let boss_id = format!("{scenario_id}-boss");

    // Хранители мест: глава и линии (одно место линии — один хранитель).
    let start = roles.get("start").to_string();
    let world_holders: Vec<String> = input
        .world_npcs
        .iter()
        .filter(|npc| npc.location_id.is_empty() || npc.location_id == start)
        .map(|npc| npc.id.clone())
        .collect();
    let mut keeper_slots: Vec<&str> = Vec::new();
    if world_holders.is_empty() {
        keeper_slots.push("start");
    }
    keeper_slots.push("chapter");
    for slot in ["a1", "a2", "b1", "b2"] {
        let twin = match slot {
            "a2" => Some("a1"),
            "b2" => Some("b1"),
            _ => None,
        };
        if twin.is_some_and(|twin| roles.get(twin) == roles.get(slot)) {
            continue;
        }
        keeper_slots.push(slot);
    }
    let mut names: Vec<&Value> = list(catalog().get("keeper_names")).iter().collect();
    lot.shuffle(&mut names);
    let mut keepers: BTreeMap<&str, Keeper> = BTreeMap::new();
    for (slot, name) in keeper_slots.iter().zip(names.iter()) {
        keepers.insert(slot, Keeper { id: format!("{scenario_id}-keeper-{slot}"), forms: strings(name.get("forms")), gender: str_of(name.get("gender")).to_string() });
    }
    let keeper_of = |slot: &str| -> Option<&Keeper> {
        keepers.get(slot).or_else(|| match slot {
            "a1" => keepers.get("a2"),
            "a2" => keepers.get("a1"),
            "b1" => keepers.get("b2"),
            "b2" => keepers.get("b1"),
            _ => None,
        })
    };

    // Подстановки.
    let kinds = catalog().get("place_kinds");
    let kind_entry = |kind: &str| kinds.and_then(|kinds| kinds.get(kind).or_else(|| kinds.get("landmark"))).unwrap_or(&Value::Null);
    let mut values: HashMap<String, String> = HashMap::new();
    let mut stems: HashMap<String, Vec<String>> = HashMap::new();
    for role in PLACE_ROLES {
        let place = graph.place(roles.get(role)).ok_or_else(|| format!("роль {role} без места"))?;
        let entry = kind_entry(&place.kind);
        let quoted = format!("«{}»", place.name);
        values.insert(role.to_string(), quoted.clone());
        for (suffix, key) in [("_gen", "gen"), ("_acc", "acc"), ("_to", "to"), ("_in", "in"), ("_from", "from")] {
            values.insert(format!("{role}{suffix}"), format!("{} {quoted}", str_of(entry.get(key))));
        }
        stems.insert(format!("place:{role}"), name_stems(&place.name));
    }
    for slot in KEEPER_SLOTS {
        if let Some(keeper) = keeper_of(slot) {
            insert_forms(&mut values, &format!("{slot}_k"), &keeper.forms);
        }
    }
    insert_forms(&mut values, "boss", &strings(boss_name.get("forms")));
    insert_forms(&mut values, "kind", &strings(boss.get("kind")));
    values.insert("relic".into(), format!("«{relic}»"));
    for (suffix, form) in ["_nom", "_gen", "_dat", "_acc", "_ins", "_pre"].iter().zip(RELIC_FORMS) {
        values.insert(format!("relic{suffix}"), format!("{form} «{relic}»"));
    }
    stems.insert("boss".into(), strings(boss_name.get("stems")));
    stems.insert("kind".into(), strings(boss.get("stems")));
    let context = Context { values, stems };
    let render_field = |record: &Value, key: &str| -> Result<String, String> { context.render(str_of(record.get(key))) };

    // Тайны по гнёздам: место, хранители, id.
    let approach_holders: Vec<String> = ["a2", "b2"].iter().filter_map(|slot| keeper_of(slot)).map(|keeper| keeper.id.clone()).collect::<Vec<_>>();
    let slot_plan: [(&str, &str, &str); 7] = [
        ("start", "start", "start"),
        ("chapter", "chapter", "chapter"),
        ("line_a_first", "a1", "a1"),
        ("line_a_last", "a2", "a2"),
        ("line_b_first", "b1", "b1"),
        ("line_b_last", "b2", "b2"),
        ("approach", "approach", "approach"),
    ];
    let default_target = |slot: &str, index: usize| -> &str {
        match (slot, index) {
            ("start", _) => "chapter",
            ("chapter", 0) => "a1",
            ("chapter", _) => "b1",
            ("line_a_first", _) => "a2",
            ("line_b_first", _) => "b2",
            ("line_a_last" | "line_b_last", _) => "approach",
            _ => "lair",
        }
    };
    let mut secrets_by_role: BTreeMap<&str, Vec<Value>> = BTreeMap::new();
    let mut clue_ids_by_role: BTreeMap<&str, Vec<String>> = BTreeMap::new();
    for (slot, role, id_prefix) in slot_plan {
        // Одно место в линии: его тайны — «последние», «первых» нет.
        if (slot == "line_a_first" && roles.get("a1") == roles.get("a2")) || (slot == "line_b_first" && roles.get("b1") == roles.get("b2")) {
            continue;
        }
        let templates = list(skeleton.get("secrets").and_then(|secrets| secrets.get(slot)));
        for (index, secret) in templates.iter().enumerate() {
            let clue_id = format!("{id_prefix}-{}", index + 1);
            let holders: Vec<String> = match role {
                "start" if !world_holders.is_empty() => vec![world_holders[index % world_holders.len()].clone()],
                "approach" => approach_holders.clone(),
                _ => keeper_of(role).map(|keeper| vec![keeper.id.clone()]).unwrap_or_default(),
            };
            let objective_template = str_of(secret.get("next_objective"));
            let target_role = template_tokens(objective_template)
                .iter()
                .find_map(|token| PLACE_ROLES.iter().copied().find(|place_role| token == place_role || token.starts_with(&format!("{place_role}_"))))
                .unwrap_or_else(|| default_target(slot, index));
            let mut entry = Map::new();
            entry.insert("id".into(), json!(clue_id));
            entry.insert("holders".into(), json!(holders));
            entry.insert("topic".into(), json!(render_field(secret, "topic")?));
            entry.insert("skills".into(), json!(strings(secret.get("skills"))));
            entry.insert("topic_words".into(), Value::Array(context.topic_words(&strings(secret.get("topic_words")))));
            entry.insert("lead".into(), json!(render_field(secret, "lead")?));
            if let Some(observation) = secret.get("observation") {
                let mut observations = Map::new();
                observations.insert(
                    str_of(observation.get("skill")).to_string(),
                    json!({ "text": render_field(observation, "text")?, "lead": render_field(observation, "lead")? }),
                );
                entry.insert("observations".into(), Value::Object(observations));
            }
            entry.insert("clue".into(), json!(render_field(secret, "clue")?));
            entry.insert("next_objective".into(), json!(render_field(secret, "next_objective")?));
            entry.insert("leads_to".into(), json!(roles.get(target_role)));
            secrets_by_role.entry(role).or_default().push(Value::Object(entry));
            clue_ids_by_role.entry(role).or_default().push(clue_id);
        }
    }

    // Карточки мест. Место линии из одного места — карточка «последнего».
    let mut cards: Vec<Value> = Vec::new();
    let mut seen_places: HashSet<String> = HashSet::new();
    for role in ["start", "chapter", "a1", "a2", "b1", "b2", "approach", "lair"] {
        let place_id = roles.get(role).to_string();
        let card_role = match role {
            "a1" if roles.get("a1") == roles.get("a2") => "a2",
            "b1" if roles.get("b1") == roles.get("b2") => "b2",
            other => other,
        };
        if !seen_places.insert(place_id.clone()) {
            continue;
        }
        let place = graph.place(&place_id).ok_or("место без точки карты")?;
        let template_card = skeleton.get("cards").and_then(|cards| cards.get(card_role)).unwrap_or(&Value::Null);
        let mut card = Map::new();
        card.insert("location_id".into(), json!(place_id));
        for key in ["title", "mood", "arrival", "objective"] {
            card.insert(key.into(), json!(render_field(template_card, key)?));
        }
        let theme = match card_role {
            "approach" => Some((str_of(skeleton.get("approach_theme")).to_string(), "hard")),
            "chapter" => Some((str_of(kind_entry(&place.kind).get("theme")).to_string(), "easy")),
            "a1" | "a2" | "b1" | "b2" => Some((str_of(kind_entry(&place.kind).get("theme")).to_string(), "medium")),
            _ => None,
        };
        if let Some((theme, level)) = theme {
            card.insert("encounter".into(), json!({ "theme": theme, "difficulty": level }));
        }
        // Хранитель места; у линии из одного места он один на обе роли.
        let keeper = if matches!(card_role, "approach" | "lair") { None } else { keeper_of(card_role) };
        if let Some(keeper) = keeper {
            let entry = kind_entry(&place.kind);
            let role_text = str_of(entry.get("keeper_role").and_then(|roles| roles.get(keeper.gender.as_str())));
            card.insert(
                "npcs".into(),
                json!([{
                    "id": keeper.id,
                    "name": keeper.forms.first().cloned().unwrap_or_default(),
                    "role": role_text,
                    "summary": str_of(entry.get("keeper_summary")),
                    "voice": str_of(entry.get("keeper_voice")),
                    "goals": [render_field(skeleton, "keeper_goal")?, str_of(entry.get("keeper_goal"))],
                    "beliefs": [],
                    "tags": ["scenario-npc", "scenario-keeper"],
                }]),
            );
        }
        if let Some(secrets) = secrets_by_role.remove(card_role) {
            card.insert("secrets".into(), Value::Array(secrets));
        }
        cards.push(Value::Object(card));
    }

    // Узлы сюжета.
    let beat_text = |slot: &str, key: &str| -> Result<String, String> {
        context.render(str_of(skeleton.get("beats").and_then(|beats| beats.get(slot)).and_then(|beat| beat.get(key))))
    };
    let clue_any = |role: &str| -> Vec<Value> { clue_ids_by_role.get(role).into_iter().flatten().map(|id| json!({ "clue": id })).collect() };
    let line_places = |first: &str, last: &str| -> Vec<String> {
        let mut places = vec![roles.get(first).to_string()];
        if roles.get(last) != roles.get(first) {
            places.push(roles.get(last).to_string());
        }
        places
    };
    let mut chapter_any = clue_any("chapter");
    chapter_any.push(json!({ "left": roles.get("chapter") }));
    let flies = record["speed_ft"]["fly"].as_f64().is_some_and(|speed| speed > 0.0);
    let beats = json!([
        { "id": "prologue", "kind": "prologue", "title": beat_text("prologue", "title")?, "summary": beat_text("prologue", "summary")?, "location_ids": [roles.get("start")], "complete_when": { "left": roles.get("start") } },
        { "id": "chapter", "kind": "chapter", "title": beat_text("chapter", "title")?, "summary": beat_text("chapter", "summary")?, "location_ids": [roles.get("chapter")], "complete_when": { "any": chapter_any } },
        { "id": "line-a", "kind": "line", "title": beat_text("line_a", "title")?, "summary": beat_text("line_a", "summary")?, "location_ids": line_places("a1", "a2"), "complete_when": { "any": clue_any("a2") } },
        { "id": "line-b", "kind": "line", "title": beat_text("line_b", "title")?, "summary": beat_text("line_b", "summary")?, "location_ids": line_places("b1", "b2"), "complete_when": { "any": clue_any("b2") } },
        {
            "id": "finale", "kind": "finale", "title": beat_text("finale", "title")?, "summary": beat_text("finale", "summary")?,
            "location_ids": [roles.get("approach"), roles.get("lair")],
            "boss": { "npc_id": boss_id, "location_id": roles.get("lair"), "difficulty": difficulty, "morale": { "threshold": 0.25, "flies": flies } }
        }
    ]);
    let mut endings = Vec::new();
    for (ending, outcomes) in ENDINGS {
        let entry = skeleton.get("endings").and_then(|endings| endings.get(ending)).unwrap_or(&Value::Null);
        endings.push(json!({ "id": ending, "title": render_field(entry, "title")?, "outcomes": outcomes, "epilogue": render_field(entry, "epilogue")? }));
    }
    let creature_type = str_of(record.get("creature_type"));
    let forbidden: Vec<&str> = if UNIQUE_BOSS_TYPES.contains(&creature_type) { vec![creature_type] } else { Vec::new() };
    let mut protected: Vec<String> = input.world_npcs.iter().map(|npc| npc.id.clone()).collect();
    protected.extend(keepers.values().map(|keeper| keeper.id.clone()));
    protected.retain(|id| !id.is_empty());
    protected.dedup();
    protected.truncate(crate::protected_npcs::MAX_PROTECTED_NPCS);

    let mut scenario = Map::new();
    scenario.insert("id".into(), json!(scenario_id));
    scenario.insert("version".into(), json!(1));
    scenario.insert("world_template_id".into(), json!(world_id));
    scenario.insert("title".into(), json!(render_field(skeleton, "title")?));
    scenario.insert("source".into(), json!(format!("{SKELETON_CATALOG_FILE}#{skeleton_id}")));
    scenario.insert("summary".into(), json!(render_field(skeleton, "summary")?));
    scenario.insert("generated".into(), json!({ "builder_version": version, "skeleton": skeleton_id, "boss_monster": monster }));
    scenario.insert("forbidden_creature_types".into(), json!(forbidden));
    scenario.insert("protected_npc_ids".into(), json!(protected));
    scenario.insert("locations".into(), Value::Array(cards));
    scenario.insert("beats".into(), beats);
    scenario.insert("endings".into(), Value::Array(endings));
    let scenario = Value::Object(scenario);
    crate::campaign_scenario::validate_campaign_scenario(&scenario)?;

    let lair = graph.place(roles.get("lair")).ok_or("логово без точки карты")?;
    let mechanics = bestiary.mechanics(&monster, level, difficulty, &strings(boss.get("tactics")))?;
    let boss_npc = json!({
        "id": boss_id,
        "name": strings(boss_name.get("forms")).first().cloned().unwrap_or_default(),
        "role": context.render(str_of(boss.get("role")))?,
        "location": lair.name,
        "location_id": lair.id,
        "visibility": "gm_only",
        "reveal_on_presence": true,
        "summary": context.render(str_of(boss.get("summary")))?,
        "voice": context.render(str_of(boss.get("voice")))?,
        "goals": strings(boss.get("goals")),
        "beliefs": strings(boss.get("beliefs")),
        "inventory": [],
        "tags": ["boss", "scenario-boss", creature_type],
        "mechanics": mechanics,
    });
    Ok(GeneratedScenario { scenario, boss_npc })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_is_valid() {
        check_skeleton_catalog().expect("каталог скелетов");
        assert!(skeleton_ids().len() >= 4);
    }

    #[test]
    fn place_stems_cut_endings_and_fold_yo() {
        assert_eq!(name_stems("Солёные Ворота"), vec!["солен", "воро"]);
        assert_eq!(name_stems("Нур-Кеш"), vec!["нур-к"]);
        assert!(name_stems("Арк").is_empty());
    }

    #[test]
    fn unknown_tokens_are_rejected() {
        let known = known_tokens();
        assert!(check_template("К {a1_to} и {Boss}", "x", &known).is_ok());
        assert!(check_template("К {a3_to}", "x", &known).unwrap_err().contains("{a3_to}"));
    }
}
