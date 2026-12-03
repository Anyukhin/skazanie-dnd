//! Голоса собеседников без модели (`data/npc-voices-v1.json`).
//!
//! Когда модели нет или она не ответила, собеседник отвечает запасной
//! репликой. Раньше она была одна на всех («Больше мне сказать нечего»), и
//! король, архивист и стражник звучали одинаково. Каталог даёт каждому голос:
//! отказ, согласие, уклонение, «не знаю» и житейскую болтовню — словами
//! характера, с ремаркой манеры перед репликой.
//!
//! Голос подбирается по собеседнику: именной (по `id` или имени), иначе
//! типаж по роли («стражник у ворот» — служивый), иначе общий. Реплики
//! каталога **не сообщают фактов мира**: сведения по-прежнему идут только из
//! памяти и знаний NPC (`npc_social`), каталог отвечает лишь за то, *как*
//! собеседник говорит, когда сказать по существу нечего.
//!
//! Модуль Rust-only: в JS-сервере такого каталога не было. Запасной ответ
//! зовёт его, только когда сервер включил живую речь
//! (`NpcSocialController::with_living_voice`), поэтому замороженные эталоны
//! JS остаются прежними.

use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use serde_json::{Map, Value};
use sk_core::content::{self, ContentError, ContentResult};
use sk_core::{fancy_regex, hash, text};

/// Путь каталога голосов от корня репозитория.
pub const NPC_VOICES_FILE: &str = "data/npc-voices-v1.json";

const NPC_VOICES_SOURCE: &str = include_str!("../../../../data/npc-voices-v1.json");

/// Реплика без сведений: что собеседник говорит сам от себя.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Line {
    /// Проверка убедила, но назвать нечего.
    Accept,
    /// Проверка провалена.
    Refuse,
    /// По вопросу сказать нечего.
    Nothing,
    /// Спросили о его собственной тайне без рычага.
    Evasive,
    /// Просят помощи или обещания, не назвав дела.
    AskHelp,
    /// Житейский вопрос: как дела, как служба, как торговля.
    Smalltalk,
}

impl Line {
    pub const ALL: [Line; 6] = [Line::Accept, Line::Refuse, Line::Nothing, Line::Evasive, Line::AskHelp, Line::Smalltalk];

    pub fn key(self) -> &'static str {
        match self {
            Line::Accept => "accept",
            Line::Refuse => "refuse",
            Line::Nothing => "nothing",
            Line::Evasive => "evasive",
            Line::AskHelp => "ask_help",
            Line::Smalltalk => "smalltalk",
        }
    }
}

/// Ремарка перед репликой: «Орен Фаль поджимает губы: «…»».
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Manner {
    Says,
    Agrees,
    Refuses,
    Declines,
    Evades,
    Confides,
    Yields,
}

impl Manner {
    pub const ALL: [Manner; 7] = [Manner::Says, Manner::Agrees, Manner::Refuses, Manner::Declines, Manner::Evades, Manner::Confides, Manner::Yields];

    pub fn key(self) -> &'static str {
        match self {
            Manner::Says => "says",
            Manner::Agrees => "agrees",
            Manner::Refuses => "refuses",
            Manner::Declines => "declines",
            Manner::Evades => "evades",
            Manner::Confides => "confides",
            Manner::Yields => "yields",
        }
    }
}

/// Как собеседник держится под изучающим взглядом (проверка Проницательности).
/// Вердикт — скрывает или нет — дописывает сервер (`social_words`), поэтому
/// ремарка сама ничего не утверждает.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Insight {
    /// Проверка удалась.
    Tell,
    /// Проверка не удалась.
    Blank,
}

impl Insight {
    pub const ALL: [Insight; 2] = [Insight::Tell, Insight::Blank];

    pub fn key(self) -> &'static str {
        match self {
            Insight::Tell => "tell",
            Insight::Blank => "blank",
        }
    }
}

/// Лист одного голоса: чего в нём нет, берётся у типажа и общего голоса.
#[derive(Debug, Default)]
struct Sheet {
    manner: HashMap<&'static str, Vec<String>>,
    lines: HashMap<&'static str, Vec<String>>,
    insight: HashMap<&'static str, Vec<String>>,
}

#[derive(Debug)]
struct Archetype {
    id: String,
    stems: Vec<String>,
    words: Vec<String>,
    sheet: Sheet,
}

#[derive(Debug)]
struct Character {
    id: String,
    npc_ids: Vec<String>,
    names: Vec<String>,
    archetype: Option<usize>,
    sheet: Sheet,
}

/// Разобранный каталог голосов.
#[derive(Debug)]
pub struct VoiceCatalog {
    default: Sheet,
    archetypes: Vec<Archetype>,
    characters: Vec<Character>,
}

/// Голос одного собеседника: его лист, затем типаж, затем общий.
#[derive(Debug)]
pub struct Voice<'a> {
    /// Чей голос: id именного голоса, типажа или `default`.
    pub id: &'a str,
    layers: Vec<&'a Sheet>,
}

fn fail(entry: &str, message: impl Into<String>) -> ContentError {
    ContentError::at(NPC_VOICES_FILE, entry, message)
}

fn known_keys(entry: &str, object: &Map<String, Value>, allowed: &[&str]) -> ContentResult<()> {
    match object.keys().find(|key| !allowed.contains(&key.as_str())) {
        Some(key) => Err(fail(entry, format!("неизвестное поле «{key}»"))),
        None => Ok(()),
    }
}

fn string_list(entry: &str, value: Option<&Value>, minimum: usize) -> ContentResult<Vec<String>> {
    let Some(Value::Array(items)) = value else {
        return Err(fail(entry, "нужен список строк"));
    };
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let line = item.as_str().map(text::trim).unwrap_or("");
        if line.is_empty() {
            return Err(fail(entry, "пустая строка в списке"));
        }
        out.push(line.to_string());
    }
    if out.len() < minimum {
        return Err(fail(entry, format!("нужно не меньше {minimum} вариантов, а их {}", out.len())));
    }
    Ok(out)
}

fn ends_as_sentence(line: &str) -> bool {
    line.ends_with(['.', '!', '?', '…'])
}

/// `named` — голос типажа или общий: имя подставляется, значит `{name}` обязателен.
fn parse_sheet(entry: &str, value: &Value, named: bool, complete_lines: bool, complete_all: bool) -> ContentResult<Sheet> {
    let empty = Map::new();
    let section = |key: &str| -> ContentResult<&Map<String, Value>> {
        match value.get(key) {
            None => Ok(&empty),
            Some(Value::Object(map)) => Ok(map),
            Some(_) => Err(fail(entry, format!("«{key}» — объект"))),
        }
    };
    let mut sheet = Sheet::default();

    let manner = section("manner")?;
    known_keys(&format!("{entry}.manner"), manner, &Manner::ALL.map(Manner::key))?;
    for key in Manner::ALL.map(Manner::key) {
        let at = format!("{entry}.manner.{key}");
        if !manner.contains_key(key) {
            if complete_all {
                return Err(fail(&at, "в общем голосе нужна каждая ремарка"));
            }
            continue;
        }
        let variants = string_list(&at, manner.get(key), 1)?;
        for variant in &variants {
            if named && variant.matches("{name}").count() != 1 {
                return Err(fail(&at, format!("ремарка типажа называет собеседника один раз через {{name}}: «{variant}»")));
            }
            if variant.contains(['«', '»']) || ends_as_sentence(variant) || variant.ends_with(':') {
                return Err(fail(&at, format!("ремарка — начало фразы без кавычек и знака в конце: «{variant}»")));
            }
        }
        sheet.manner.insert(key, variants);
    }

    let lines = section("lines")?;
    known_keys(&format!("{entry}.lines"), lines, &Line::ALL.map(Line::key))?;
    for key in Line::ALL.map(Line::key) {
        let at = format!("{entry}.lines.{key}");
        if !lines.contains_key(key) {
            if complete_lines {
                return Err(fail(&at, "у голоса должна быть своя реплика на каждый случай"));
            }
            continue;
        }
        let variants = string_list(&at, lines.get(key), 2)?;
        for variant in &variants {
            if variant.contains(['«', '»', '{', '}']) {
                return Err(fail(&at, format!("реплика идёт внутрь кавычек: без «», {{ и }}: «{variant}»")));
            }
            if !ends_as_sentence(variant) {
                return Err(fail(&at, format!("реплика кончается точкой, вопросом или многоточием: «{variant}»")));
            }
            if variant.chars().count() > 240 {
                return Err(fail(&at, format!("реплика длиннее 240 знаков: «{variant}»")));
            }
        }
        sheet.lines.insert(key, variants);
    }

    let insight = section("insight")?;
    known_keys(&format!("{entry}.insight"), insight, &Insight::ALL.map(Insight::key))?;
    for key in Insight::ALL.map(Insight::key) {
        let at = format!("{entry}.insight.{key}");
        if !insight.contains_key(key) {
            if complete_all {
                return Err(fail(&at, "в общем голосе нужна каждая ремарка проницательности"));
            }
            continue;
        }
        let variants = string_list(&at, insight.get(key), 1)?;
        for variant in &variants {
            if named && variant.matches("{name}").count() != 1 {
                return Err(fail(&at, format!("ремарка типажа называет собеседника один раз через {{name}}: «{variant}»")));
            }
            if variant.contains(['«', '»']) || !ends_as_sentence(variant) {
                return Err(fail(&at, format!("ремарка проницательности — законченное предложение без кавычек: «{variant}»")));
            }
        }
        sheet.insight.insert(key, variants);
    }
    Ok(sheet)
}

fn lowered_list(entry: &str, value: Option<&Value>) -> ContentResult<Vec<String>> {
    match value {
        None => Ok(Vec::new()),
        Some(Value::Array(items)) if items.is_empty() => Ok(Vec::new()),
        Some(value) => {
            let list = string_list(entry, Some(value), 0)?;
            match list.iter().find(|item| text::lower(item) != **item) {
                Some(item) => Err(fail(entry, format!("пишется строчными: «{item}»"))),
                None => Ok(list),
            }
        }
    }
}

/// Разбор и проверка каталога голосов из текста (для тестов — сломанные копии).
pub fn parse_npc_voices(source: &str) -> ContentResult<VoiceCatalog> {
    let root = content::parse_json(NPC_VOICES_FILE, source)?;
    content::schema_version(NPC_VOICES_FILE, &root, "schema_version", 1.0)?;
    let object = content::root_object(NPC_VOICES_FILE, &root)?;
    known_keys("корень", object, &["schema_version", "description", "default", "archetypes", "characters"])?;

    let default = match root.get("default") {
        Some(value @ Value::Object(map)) => {
            known_keys("default", map, &["manner", "lines", "insight"])?;
            parse_sheet("default", value, true, true, true)?
        }
        _ => return Err(fail("default", "нужен общий голос")),
    };

    let mut ids: HashSet<String> = HashSet::new();
    let mut archetypes = Vec::new();
    for (index, value) in content::array_field(NPC_VOICES_FILE, &root, "archetypes")?.iter().enumerate() {
        let id = value.get("id").and_then(Value::as_str).unwrap_or("").to_string();
        let entry = if id.is_empty() { format!("archetypes[{index}]") } else { format!("archetypes.{id}") };
        let Some(map) = value.as_object() else { return Err(fail(&entry, "типаж — объект")) };
        known_keys(&entry, map, &["id", "label", "role_stems", "role_words", "manner", "lines", "insight"])?;
        if id.is_empty() || !ids.insert(id.clone()) {
            return Err(fail(&entry, "нужен свой непустой id"));
        }
        let stems = lowered_list(&format!("{entry}.role_stems"), value.get("role_stems"))?;
        let words = lowered_list(&format!("{entry}.role_words"), value.get("role_words"))?;
        if stems.is_empty() && words.is_empty() {
            return Err(fail(&entry, "типаж без слов роли никому не достанется"));
        }
        if let Some(short) = stems.iter().find(|stem| stem.chars().count() < 4) {
            return Err(fail(&entry, format!("основа «{short}» короче четырёх букв цепляет чужие слова — ей место в role_words")));
        }
        archetypes.push(Archetype { id, stems, words, sheet: parse_sheet(&entry, value, true, true, false)? });
    }

    let mut characters = Vec::new();
    for (index, value) in content::array_field(NPC_VOICES_FILE, &root, "characters")?.iter().enumerate() {
        let id = value.get("id").and_then(Value::as_str).unwrap_or("").to_string();
        let entry = if id.is_empty() { format!("characters[{index}]") } else { format!("characters.{id}") };
        let Some(map) = value.as_object() else { return Err(fail(&entry, "именной голос — объект")) };
        known_keys(&entry, map, &["id", "npc_ids", "names", "archetype", "manner", "lines", "insight"])?;
        if id.is_empty() || !ids.insert(id.clone()) {
            return Err(fail(&entry, "нужен свой непустой id"));
        }
        let npc_ids = string_list(&format!("{entry}.npc_ids"), value.get("npc_ids"), 1)?;
        let names = lowered_list(&format!("{entry}.names"), value.get("names"))?;
        let archetype = match value.get("archetype") {
            None => None,
            Some(Value::String(name)) => match archetypes.iter().position(|archetype| archetype.id == *name) {
                Some(at) => Some(at),
                None => return Err(fail(&entry, format!("типажа «{name}» нет в каталоге"))),
            },
            Some(_) => return Err(fail(&entry, "archetype — id типажа")),
        };
        characters.push(Character { id, npc_ids, names, archetype, sheet: parse_sheet(&entry, value, false, true, false)? });
    }

    // Реплика принадлежит одному голосу: иначе два собеседника заговорят одинаково.
    let mut owners: HashMap<&str, &str> = HashMap::new();
    let sheets = std::iter::once(("default", &default)).chain(archetypes.iter().map(|entry| (entry.id.as_str(), &entry.sheet))).chain(characters.iter().map(|entry| (entry.id.as_str(), &entry.sheet)));
    for (id, sheet) in sheets {
        for line in sheet.lines.values().flatten() {
            if let Some(other) = owners.insert(line.as_str(), id) {
                return Err(fail(id, format!("реплика уже есть у голоса «{other}»: «{line}»")));
            }
        }
    }
    Ok(VoiceCatalog { default, archetypes, characters })
}

static PARSED: LazyLock<ContentResult<VoiceCatalog>> = LazyLock::new(|| parse_npc_voices(NPC_VOICES_SOURCE));

/// Проверка встроенного каталога голосов (сервер зовёт её до приёма запросов).
pub fn check_npc_voices() -> ContentResult<()> {
    PARSED.as_ref().map(|_| ()).map_err(Clone::clone)
}

/// Каталог голосов. Сломанный каталог ловит проверка при старте сервера
/// ([`check_npc_voices`]), а не первый разговор.
pub fn npc_voices() -> &'static VoiceCatalog {
    match &*PARSED {
        Ok(catalog) => catalog,
        Err(error) => panic!("{error}"),
    }
}

fn words_of(value: &str) -> Vec<String> {
    text::lower(value).split(|ch: char| !ch.is_alphabetic()).filter(|word| !word.is_empty()).map(str::to_string).collect()
}

impl VoiceCatalog {
    /// Голос собеседника по профилю (`id`, `name`, `role`).
    pub fn voice_for(&self, profile: &Value) -> Voice<'_> {
        let field = |key: &str| profile.get(key).and_then(Value::as_str).unwrap_or("");
        let id = field("id");
        let name = text::lower(text::trim(field("name")));
        if let Some(character) = self.characters.iter().find(|entry| entry.npc_ids.iter().any(|own| own == id) || (!name.is_empty() && entry.names.contains(&name))) {
            let mut layers = vec![&character.sheet];
            layers.extend(character.archetype.map(|at| &self.archetypes[at].sheet));
            layers.push(&self.default);
            return Voice { id: &character.id, layers };
        }
        let role = words_of(field("role"));
        let archetype = self.archetypes.iter().find(|entry| role.iter().any(|word| entry.words.contains(word) || entry.stems.iter().any(|stem| word.starts_with(stem.as_str()))));
        match archetype {
            Some(archetype) => Voice { id: &archetype.id, layers: vec![&archetype.sheet, &self.default] },
            None => Voice { id: "default", layers: vec![&self.default] },
        }
    }

    /// Все реплики без сведений — для стендов, которые считают отписки.
    pub fn lines(&self, slot: Line) -> Vec<&str> {
        std::iter::once(&self.default)
            .chain(self.archetypes.iter().map(|entry| &entry.sheet))
            .chain(self.characters.iter().map(|entry| &entry.sheet))
            .flat_map(|sheet| sheet.lines.get(slot.key()).into_iter().flatten())
            .map(String::as_str)
            .collect()
    }
}

/// Номер варианта по зерну: один и тот же разговор даёт одну и ту же реплику.
fn pick(seed: &str, count: usize) -> usize {
    if count < 2 {
        return 0;
    }
    let digest = hash::sha256_hex(seed.as_bytes());
    usize::from_str_radix(&digest[..8], 16).unwrap_or(0) % count
}

impl Voice<'_> {
    /// Реплика собеседника: первый несказанный вариант его голоса, начиная с
    /// выбранного зерном; если всё сказано — типажа, затем общего голоса.
    pub fn line(&self, slot: Line, seed: &str, said: &dyn Fn(&str) -> bool) -> &str {
        let mut first: Option<&str> = None;
        for sheet in &self.layers {
            let Some(variants) = sheet.lines.get(slot.key()) else { continue };
            let start = pick(&format!("{seed}\u{0}{}", slot.key()), variants.len());
            for offset in 0..variants.len() {
                let variant = variants[(start + offset) % variants.len()].as_str();
                first.get_or_insert(variant);
                if !said(variant) {
                    return variant;
                }
            }
        }
        first.unwrap_or("")
    }

    fn stage(&self, variants: Option<&Vec<String>>, name: &str, seed: &str) -> Option<String> {
        let variants = variants?;
        Some(variants[pick(seed, variants.len())].replace("{name}", name))
    }

    /// Ремарка перед репликой, уже с именем: «Орен Фаль поджимает губы».
    pub fn manner(&self, manner: Manner, name: &str, seed: &str) -> String {
        let seed = format!("{seed}\u{0}{}", manner.key());
        self.layers.iter().find_map(|sheet| self.stage(sheet.manner.get(manner.key()), name, &seed)).unwrap_or_else(|| format!("{name} отвечает"))
    }

    /// Ремарка проницательности — законченное предложение.
    pub fn insight(&self, insight: Insight, name: &str, seed: &str) -> String {
        let seed = format!("{seed}\u{0}{}", insight.key());
        self.layers.iter().find_map(|sheet| self.stage(sheet.insight.get(insight.key()), name, &seed)).unwrap_or_default()
    }

    /// Реплика с ремаркой: `{ремарка}: «{реплика}»`.
    pub fn spoken(&self, manner: Manner, name: &str, seed: &str, line: &str) -> String {
        format!("{}: «{line}»", self.manner(manner, name, seed))
    }
}

/// Житейский вопрос к собеседнику: как дела, как служба, как прошло утро.
/// Ответ на него — настроение, а не сведения.
pub fn is_smalltalk(message: &str) -> bool {
    // «Как» или «чем», затем — через «он», «у вас», «его», «сегодня» — слово
    // о житье: дела, служба, смена, торговля, утро. «Как работает барьер» и
    // «как пройти к архиву» сюда не попадают.
    static SMALLTALK: LazyLock<fancy_regex::Regex> = LazyLock::new(|| {
        fancy_regex::Regex::new(concat!(
            "(?i)",
            r"(?:(?<![а-яё])(?:как|чем)\s+(?:(?:он|она|они|ты|вы|у\s+(?:него|не[её]|них|тебя|вас)|его|е[её]|их|ваш[аеи]?|тво[йяёи]|там|тут|здесь|сегодня|нынче)\s+){0,3}(?:(?:дел[аи](?![а-яё])|жизнь|пожива|здоровь|настроени|служб|служится|смен[аы](?![а-яё])|торговл|спал|спится|день(?![а-яё])|утро|вечер(?![а-яё])|ночь|работа(?![а-яё])|работается|дорога(?![а-яё])|добрал|сам[аи]?(?![а-яё])|жив[её]т|занят|занима)|(?:прош[её]?л[аои]?|пров[её]л[аи]?|ид[её]т|идут)\s+(?:(?:он|она|они|ты|вы|у\s+(?:него|не[её]|них|тебя|вас)|его|е[её]|их|ваш[аеи]?|тво[йяёи]|там|тут|здесь|сегодня|нынче)\s+){0,3}(?:смен|день|утро|ночь|ночн|дорог|служб|вечер|торговл|путь|дежурств|дел|работа|жизнь|врем))|что\s+нов(?:ого|енького))",
        ))
        .expect("выражение житейского вопроса")
    });
    SMALLTALK.is_match(message).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn never(_: &str) -> bool {
        false
    }

    #[test]
    fn real_catalog_is_valid_and_every_voice_is_complete() {
        let catalog = parse_npc_voices(NPC_VOICES_SOURCE).expect("каталог голосов");
        assert!(catalog.archetypes.len() >= 8);
        assert_eq!(catalog.characters.len(), 8, "восемь собеседников Асстохана");
        for slot in Line::ALL {
            assert!(catalog.lines(slot).len() >= 2 * (1 + catalog.archetypes.len() + catalog.characters.len()), "{}", slot.key());
        }
        check_npc_voices().expect("встроенный каталог");
    }

    #[test]
    fn voice_follows_the_character_then_the_role_then_the_default() {
        let catalog = npc_voices();
        assert_eq!(catalog.voice_for(&json!({ "id": "astohan-ares", "name": "Король Арес", "role": "король Валедора" })).id, "astohan-ares");
        // Тот же человек под другим id (кампания собрана вручную) — по имени.
        assert_eq!(catalog.voice_for(&json!({ "id": "npc:7", "name": "Орен Фаль", "role": "хранитель архива" })).id, "astohan-oren");
        for (role, voice) in [
            ("стражник у дверей зала", "soldier"),
            ("командующая гарнизоном", "soldier"),
            ("торговка пряностями", "merchant"),
            ("представитель купеческого дома", "merchant"),
            ("хранитель архива", "scholar"),
            ("городская астрологиня", "scholar"),
            ("жрица Круга", "priest"),
            ("посредник пиратов", "rogue"),
            ("мельник", "commoner"),
            ("перевозчик", "commoner"),
            ("председатель Совета Лимнары", "ruler"),
            ("маг-отшельник", "mage"),
        ] {
            assert_eq!(catalog.voice_for(&json!({ "id": "x", "name": "Некто", "role": role })).id, voice, "{role}");
        }
        // «Воротный страж» — служивый, а не вор; «магистрат» — не маг.
        assert_eq!(catalog.voice_for(&json!({ "role": "воротный страж" })).id, "soldier");
        assert_ne!(catalog.voice_for(&json!({ "role": "чиновник магистрата" })).id, "mage");
        assert_eq!(catalog.voice_for(&json!({ "role": "прохожий" })).id, "default");
        assert_eq!(catalog.voice_for(&json!({ "role": "" })).id, "default");
    }

    #[test]
    fn two_people_do_not_say_the_same_thing() {
        let catalog = npc_voices();
        let ares = catalog.voice_for(&json!({ "id": "astohan-ares" }));
        let oren = catalog.voice_for(&json!({ "id": "astohan-oren" }));
        let guard = catalog.voice_for(&json!({ "role": "стражник" }));
        for slot in Line::ALL {
            let said: HashSet<&str> = [ares.line(slot, "вопрос", &never), oren.line(slot, "вопрос", &never), guard.line(slot, "вопрос", &never)].into_iter().collect();
            assert_eq!(said.len(), 3, "{}", slot.key());
        }
        assert!(ares.manner(Manner::Says, "Король Арес", "вопрос").starts_with("Король Арес"));
        assert!(guard.manner(Manner::Refuses, "Хальв", "вопрос").starts_with("Хальв"));
        assert_eq!(guard.spoken(Manner::Declines, "Хальв", "вопрос", "Не знаю."), format!("{}: «Не знаю.»", guard.manner(Manner::Declines, "Хальв", "вопрос")));
    }

    #[test]
    fn the_same_question_gets_the_same_line_and_a_repeat_moves_on() {
        let catalog = npc_voices();
        let oren = catalog.voice_for(&json!({ "id": "astohan-oren" }));
        let first = oren.line(Line::Nothing, "утро", &never);
        assert_eq!(first, oren.line(Line::Nothing, "утро", &never));
        let second = oren.line(Line::Nothing, "утро", &|line| line == first);
        assert_ne!(first, second);
        // Всё своё сказано — берётся реплика типажа, а не повтор.
        let own: Vec<&str> = catalog.characters.iter().find(|entry| entry.id == "astohan-oren").unwrap().sheet.lines["nothing"].iter().map(String::as_str).collect();
        let beyond = oren.line(Line::Nothing, "утро", &|line| own.contains(&line));
        assert!(!own.contains(&beyond) && !beyond.is_empty());
    }

    #[test]
    fn smalltalk_is_recognised_and_business_is_not() {
        for phrase in [
            "Спрашиваю короля, как он провёл утро",
            "Спрашиваю Ильсу, как идёт торговля",
            "Спрашиваю стражника Хальва, как прошла его смена",
            "Как прошла смена?",
            "Что нового в городе",
            "Как дела, Хальв?",
            "Как у вас дела",
            "Чем ты занят?",
            "как она поживает",
            "Как ваша служба?",
            "Как спалось?",
        ] {
            assert!(is_smalltalk(phrase), "{phrase}");
        }
        for phrase in [
            "Спрашиваю короля о драконе",
            "Где искать архив?",
            "Кто платит за лодки?",
            "Покажи журнал",
            "Как работает барьер?",
            "Как пройти к архиву?",
            "Как прошёл дракон через перевал?",
            "Как убить дракона",
            "Чем кормят стрижей",
            "Какие дела у короля с драконом",
        ] {
            assert!(!is_smalltalk(phrase), "{phrase}");
        }
    }

    #[test]
    fn broken_copies_are_refused_with_the_entry_named() {
        let mut raw: Value = serde_json::from_str(NPC_VOICES_SOURCE).unwrap();
        let refused = |raw: &Value| parse_npc_voices(&raw.to_string()).expect_err("отказ").to_string();

        raw["characters"][0]["lines"]["refuse"] = json!(["Нет."]);
        assert!(refused(&raw).contains("characters.astohan-ares.lines.refuse"), "{}", refused(&raw));

        let mut raw: Value = serde_json::from_str(NPC_VOICES_SOURCE).unwrap();
        let stolen = raw["default"]["lines"]["nothing"][0].clone();
        raw["archetypes"][0]["lines"]["nothing"][0] = stolen;
        assert!(refused(&raw).contains("уже есть у голоса"), "{}", refused(&raw));

        let mut raw: Value = serde_json::from_str(NPC_VOICES_SOURCE).unwrap();
        raw["archetypes"][1]["manner"]["says"] = json!(["Некто отвечает"]);
        assert!(refused(&raw).contains("{name}"), "{}", refused(&raw));

        let mut raw: Value = serde_json::from_str(NPC_VOICES_SOURCE).unwrap();
        raw["characters"][2]["archetype"] = json!("нет-такого");
        assert!(refused(&raw).contains("типажа «нет-такого» нет"), "{}", refused(&raw));

        let mut raw: Value = serde_json::from_str(NPC_VOICES_SOURCE).unwrap();
        raw["archetypes"][0]["lines"]["accept"][0] = json!("Он сказал: «да».");
        assert!(refused(&raw).contains("внутрь кавычек"), "{}", refused(&raw));

        let mut raw: Value = serde_json::from_str(NPC_VOICES_SOURCE).unwrap();
        raw["archetypes"][0]["role_stems"] = json!(["вор"]);
        assert!(refused(&raw).contains("короче четырёх букв"), "{}", refused(&raw));
    }
}
