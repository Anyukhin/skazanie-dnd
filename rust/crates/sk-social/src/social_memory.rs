//! Что собеседник помнит о герое (план Асстохана, задача 4.1).
//!
//! Модуля JS у этого файла нет: он появился уже на Rust. Слова получили
//! последствия в этапе 3 (проверка разговора, подкуп, нападение, кража), но
//! при второй встрече собеседник вёл себя так же, как при первой. Здесь —
//! вывод «что этот NPC помнит об этом герое» **из состояния**, без нового
//! хранилища и без чтения журнала:
//!
//! - разговоры `social.conversations` с исходом проверки (`check`): проваленный
//!   Обман по нему — раскрытая ложь, Запугивание по нему — угроза; разговор с
//!   поступком `deed: insult` — оскорбление (решение владельца Р24);
//! - экономический журнал `economyLog` (запись `bribe` события
//!   `NpcBribeOffered`): отвергнутая взятка и сумма уже отданных ему монет;
//! - летопись поступков `world_deeds.deeds`: нападение на него (он — `subject`
//!   записи `violence`), кража у него или при нём, побои у него на глазах (он
//!   среди `witness_ids`), замеченные шулерство и щедрый дар;
//! - розыск героя и прежние общие дела в крае (`law_and_order::wanted_level_for_actor`),
//!   — только у стража и законопослушного NPC.
//!
//! Граница знания (AGENTS.md §5): NPC помнит только то, что случилось с ним
//! или при нём, и публичное (розыск). Кражу без свидетелей летопись записывает
//! тайной (`secret`, пустые `witness_ids`), и её не помнит никто. Слухов этот
//! слой не читает.
//!
//! Последствия — сдвиг СЛ проверки разговора (`social_words::memory_dc_shift`,
//! [`memory_dc_shift_for`]), запись в бриф собеседника ([`memory_brief_entries`])
//! и строка запасной реплики без модели ([`fallback_memory_line`]): холодный
//! тон, отказ после нападения, встречное требование после кражи.

use std::collections::HashSet;

use serde_json::{json, Value};
use sk_core::{js, re, text};

use crate::common::{array, clean, get, is_str};
use crate::social_words::{coin_label, memory_dc_shift};

/// Вид воспоминания — от сильного к слабому: запасная реплика называет первое.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum RememberedKind {
    /// Герой напал на него.
    Assaulted,
    /// Герой лез к нему в карман, и он заметил.
    Robbed,
    /// Кража у него на глазах.
    TheftWitnessed,
    /// Раскрытая ложь: проваленный Обман по нему.
    LieExposed,
    /// Он отверг взятку героя.
    BribeRefused,
    /// Герой оскорбил его (решение владельца Р24): разговор с `deed: insult`.
    Insulted,
    /// Проваленная угроза.
    ThreatFailed,
    /// Угроза, перед которой он отступил.
    Threatened,
    /// Побои другого у него на глазах.
    ViolenceWitnessed,
    /// Отряд в розыске там, где он живёт (страж и законопослушный NPC).
    Wanted,
    /// Шулерство за игрой, замеченное при этом NPC.
    CheatingWitnessed,
    /// Щедрый дар при этом NPC. Получатель в летописи не указан.
    GenerosityWitnessed,
}

impl RememberedKind {
    /// Ключ для брифа и тестов.
    pub fn id(self) -> &'static str {
        match self {
            Self::Assaulted => "assaulted",
            Self::Robbed => "robbed",
            Self::TheftWitnessed => "theft_witnessed",
            Self::LieExposed => "lie_exposed",
            Self::BribeRefused => "bribe_refused",
            Self::Insulted => "insulted",
            Self::ThreatFailed => "threat_failed",
            Self::Threatened => "threatened",
            Self::ViolenceWitnessed => "violence_witnessed",
            Self::Wanted => "wanted",
            Self::CheatingWitnessed => "cheating_witnessed",
            Self::GenerosityWitnessed => "generosity_witnessed",
        }
    }
}

/// Одно воспоминание: вид и о чём оно (вещь, место).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Remembered {
    pub kind: RememberedKind,
    /// Что взяли — для кражи; место — для поступка из летописи.
    pub subject: String,
    pub place: String,
}

/// Что NPC помнит о герое.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NpcMemoryOfHero {
    /// По одному на вид, от сильного к слабому; у вида — последний случай.
    pub remembered: Vec<Remembered>,
    /// Сколько медных монет герой уже отдал ему взятками, которые он принял.
    pub bribes_given_cp: i64,
    /// Ступень розыска отряда здесь — только если NPC страж или законопослушен.
    pub wanted_level: i64,
    /// NPC — страж (а не просто законопослушный).
    pub guard: bool,
}

impl NpcMemoryOfHero {
    /// Помнит ли что-нибудь.
    pub fn is_empty(&self) -> bool {
        self.remembered.is_empty() && self.bribes_given_cp == 0
    }

    /// Есть ли воспоминание этого вида.
    pub fn has(&self, kind: RememberedKind) -> bool {
        self.remembered.iter().any(|entry| entry.kind == kind)
    }
}

fn npc_profile<'a>(state: &'a Value, npc_id: &str) -> Option<&'a Value> {
    array(get(get(Some(state), "social"), "npcs")).iter().find(|npc| is_str(npc.get("id"), npc_id))
}

fn fold(value: &str) -> String {
    text::lower(&text::squash_spaces(&text::nfkc(value))).replace('ё', "е")
}

/// Страж: роль или метка называют стражу.
fn is_guard(profile: &Value) -> bool {
    let role = fold(&format!("{} {}", js::s(profile.get("role")), array(profile.get("tags")).iter().map(|tag| js::s(Some(tag))).collect::<Vec<_>>().join(" ")));
    text::test(re!(r"(?<![\p{L}\p{M}])(?:страж\p{L}*|стражник\p{L}*|гарнизон\p{L}*|караул\p{L}*|дозор\p{L}*|десятник\p{L}*|сотник\p{L}*|сержант\p{L}*|констебл\p{L}*|guard\p{L}*|watch)(?![\p{L}\p{M}])", "iu"), &role)
}

/// Законопослушный: страж, власть и суд (король, маршал, судья, комендант) или
/// явная метка `lawful` / `incorruptible` профиля. Случайной неподкупности по
/// сиду (`npc_is_incorruptible`) здесь нет: законопослушность — роль, а не бросок.
fn is_law_abiding(profile: &Value) -> bool {
    if is_guard(profile) {
        return true;
    }
    let tags: Vec<String> = array(profile.get("tags")).iter().map(|tag| fold(&js::s(Some(tag)))).collect();
    if tags.iter().any(|tag| ["lawful", "incorruptible", "king", "law"].contains(&tag.as_str())) {
        return true;
    }
    text::test(re!(r"(?<![\p{L}\p{M}])(?:корол\p{L}*|королев\p{L}*|маршал\p{L}*|судья|судь\p{L}*|комендант\p{L}*|бургомистр\p{L}*|староста|наместник\p{L}*)(?![\p{L}\p{M}])", "iu"), &fold(&js::s(profile.get("role"))))
}

fn push(found: &mut Vec<Remembered>, kind: RememberedKind, subject: String, place: String) {
    found.retain(|entry| entry.kind != kind);
    found.push(Remembered { kind, subject, place });
}

/// Что NPC `npc_id` помнит о герое `hero_id` — чистая функция состояния.
pub fn npc_memory_of_hero(state: &Value, npc_id: &str, hero_id: &str) -> NpcMemoryOfHero {
    let mut memory = NpcMemoryOfHero::default();
    if npc_id.is_empty() || hero_id.is_empty() {
        return memory;
    }
    let profile = npc_profile(state, npc_id);
    let npc_name = fold(&clean(get(profile, "name"), 160));
    let mut found: Vec<Remembered> = Vec::new();

    // Поступки из летописи — в порядке записи, последний случай вида остаётся.
    for deed in array(get(get(Some(state), "world_deeds"), "deeds")) {
        if !array(deed.get("actor_ids")).iter().any(|id| id.as_str() == Some(hero_id)) {
            continue;
        }
        let witnessed = array(deed.get("witness_ids")).iter().any(|id| id.as_str() == Some(npc_id));
        let subject = clean(deed.get("subject"), 160);
        let victim = !npc_name.is_empty() && fold(&subject) == npc_name;
        let place = clean(deed.get("location_name"), 160);
        let kind = match js::s(deed.get("kind")).as_str() {
            "violence" | "murder" | "cruelty" if victim => RememberedKind::Assaulted,
            "violence" | "murder" | "cruelty" if witnessed => RememberedKind::ViolenceWitnessed,
            "theft" if victim && witnessed => RememberedKind::Robbed,
            "theft" if witnessed => RememberedKind::TheftWitnessed,
            "cheating" if witnessed => RememberedKind::CheatingWitnessed,
            "generosity" if witnessed => RememberedKind::GenerosityWitnessed,
            _ => continue,
        };
        push(&mut found, kind, subject, place);
    }

    // Исход проверки разговора по нему.
    for conversation in array(get(get(Some(state), "social"), "conversations")) {
        if !is_str(conversation.get("npc_id"), npc_id) || !is_str(conversation.get("hero_id"), hero_id) {
            continue;
        }
        // Оскорбление без броска (Р24): поступок, записанный сервером в разговор.
        if is_str(conversation.get("deed"), crate::social_words::conversation_deed::INSULT) {
            push(&mut found, RememberedKind::Insulted, String::new(), String::new());
            continue;
        }
        let Some(check) = conversation.get("check").filter(|check| check.is_object()) else { continue };
        let success = js::is_true(check.get("success"));
        let kind = match js::s(check.get("skill")).as_str() {
            "deception" if !success => RememberedKind::LieExposed,
            "intimidation" if success => RememberedKind::Threatened,
            "intimidation" => RememberedKind::ThreatFailed,
            _ => continue,
        };
        // Новая угроза заменяет память о прежней: боится или уже нет.
        if matches!(kind, RememberedKind::Threatened | RememberedKind::ThreatFailed) {
            found.retain(|entry| !matches!(entry.kind, RememberedKind::Threatened | RememberedKind::ThreatFailed));
        }
        push(&mut found, kind, String::new(), String::new());
    }

    // Взятки: отвергнутая помнится обидой, принятая — суммой.
    for entry in array(get(Some(state), "economyLog")) {
        if !is_str(entry.get("type"), "bribe") || !is_str(entry.get("npcId"), npc_id) || !is_str(entry.get("actorId"), hero_id) {
            continue;
        }
        if js::is_true(entry.get("insulted")) {
            push(&mut found, RememberedKind::BribeRefused, String::new(), String::new());
        } else {
            memory.bribes_given_cp += js::safe_int(entry.get("amountCp"), 0).max(0);
        }
    }

    // Розыск — публичное: его знает страж и законопослушный житель края.
    if let Some(profile) = profile.filter(|profile| is_law_abiding(profile)) {
        let level = sk_society::law_and_order::wanted_level_for_actor(state, hero_id);
        if level > 0 {
            memory.wanted_level = level;
            memory.guard = is_guard(profile);
            push(&mut found, RememberedKind::Wanted, String::new(), String::new());
        }
    }

    // История насилия, свидетели и розыск остаются. Принятое извинение
    // снимает только личную обиду Ареса и только до следующего поступка.
    if npc_id == sk_scenario::protected_npcs::ARES_ID && crate::court::reconciled(state, hero_id) {
        found.retain(|entry| !matches!(entry.kind, RememberedKind::Assaulted | RememberedKind::Insulted));
    }
    found.sort_by_key(|entry| entry.kind);
    memory.remembered = found;
    memory
}

/// Сдвиг СЛ проверки навыком `skill` от памяти собеседника
/// (`social_words::memory_dc_shift`): сумма по видам, не больше потолка.
pub fn memory_dc_shift_for(memory: &NpcMemoryOfHero, skill: &str) -> i64 {
    use memory_dc_shift::*;
    let talk = matches!(skill, "persuasion" | "deception");
    let mut seen: HashSet<RememberedKind> = HashSet::new();
    let mut total = 0;
    for entry in &memory.remembered {
        if !seen.insert(entry.kind) {
            continue;
        }
        total += match entry.kind {
            RememberedKind::Assaulted if talk => ASSAULTED,
            RememberedKind::Robbed if talk => ROBBED,
            RememberedKind::TheftWitnessed if talk => THEFT_WITNESSED,
            RememberedKind::ViolenceWitnessed if talk => VIOLENCE_WITNESSED,
            RememberedKind::LieExposed if skill == "deception" => LIE_EXPOSED_DECEPTION,
            RememberedKind::LieExposed if skill == "persuasion" => LIE_EXPOSED_PERSUASION,
            RememberedKind::BribeRefused if skill == "persuasion" => BRIBE_REFUSED,
            RememberedKind::Insulted if talk => INSULTED,
            RememberedKind::ThreatFailed if skill == "intimidation" => THREAT_FAILED,
            RememberedKind::Wanted if talk => WANTED_PER_LEVEL * memory.wanted_level,
            _ => 0,
        };
    }
    total.clamp(0, CAP)
}

fn hero_name(state: &Value, hero_id: &str) -> String {
    let hero = array(get(Some(state), "players")).iter().find(|hero| is_str(hero.get("id"), hero_id));
    let name = clean(get(hero, "character"), 80);
    if name.is_empty() {
        let fallback = clean(get(hero, "name"), 80);
        if fallback.is_empty() { "Герой".into() } else { fallback }
    } else {
        name
    }
}

fn with_place(line: String, place: &str) -> String {
    if place.is_empty() { line } else { format!("{line} ({place})") }
}

/// Записи для брифа собеседника (`relevant_memory`, вид `hero_deed`): что он
/// помнит о говорящем герое — словами, без внутренних ключей правил.
pub fn memory_brief_entries(state: &Value, npc_id: &str, hero_id: &str) -> Vec<Value> {
    let memory = npc_memory_of_hero(state, npc_id, hero_id);
    let hero = hero_name(state, hero_id);
    let mut entries: Vec<Value> = memory
        .remembered
        .iter()
        .map(|entry| {
            let (summary, attitude) = match entry.kind {
                RememberedKind::Assaulted => (with_place(format!("{hero} напал(а) на тебя"), &entry.place), "боится и злится; разговаривать не хочет"),
                RememberedKind::Robbed => (with_place(format!("{hero} лез(ла) к тебе в карман, ты заметил"), &entry.place), "не доверяет, следит за руками"),
                RememberedKind::TheftWitnessed => {
                    let what = if entry.subject.is_empty() { String::new() } else { format!(": {}", entry.subject) };
                    (with_place(format!("Ты видел, как {hero} тянул(а) руки к чужому{what}"), &entry.place), "не доверяет, требует объясниться")
                }
                RememberedKind::ViolenceWitnessed => (with_place(format!("Ты видел, как {hero} поднял(а) руку на человека"), &entry.place), "держится настороже"),
                RememberedKind::CheatingWitnessed => (with_place(format!("При тебе за игрой попался на шулерстве герой по имени {hero}"), &entry.place), "сомневается в честности игры"),
                RememberedKind::GenerosityWitnessed => (with_place(format!("Ты помнишь щедрый дар от героя по имени {hero}"), &entry.place), "расположен выслушать"),
                RememberedKind::LieExposed => (format!("{hero} тебе солгал(а), и ты это понял"), "не верит на слово"),
                RememberedKind::BribeRefused => (format!("{hero} пытался(лась) тебя подкупить, ты отказал"), "оскорблён"),
                RememberedKind::Insulted => (format!("{hero} оскорбил(а) тебя в лицо"), "оскорблён, держится холодно, ждёт извинения"),
                RememberedKind::ThreatFailed => (format!("{hero} тебе угрожал(а), но ты не испугался"), "враждебен, угроз больше не боится"),
                RememberedKind::Threatened => (format!("{hero} тебе угрожал(а), и ты уступил"), "боится, но затаил обиду"),
                RememberedKind::Wanted => {
                    let who = if memory.guard { "Ты страж" } else { "Ты чтишь закон" };
                    (format!("{who}, а отряд, с которым {hero}, здесь ищет стража"), "насторожен")
                }
            };
            json!({ "kind": "hero_deed", "deed": entry.kind.id(), "hero_id": hero_id, "summary": summary, "attitude": attitude })
        })
        .collect();
    if memory.bribes_given_cp > 0 {
        entries.push(json!({
            "kind": "hero_deed",
            "deed": "bribe_given",
            "hero_id": hero_id,
            "summary": format!("{hero} уже дал(а) тебе {}", coin_label(memory.bribes_given_cp)),
            "attitude": "помнит деньги: новая плата считается вместе с прежней",
        }));
    }
    entries
}

/// Строка запасной реплики без модели о самом сильном воспоминании: отказ
/// после нападения, встречное требование после кражи, холодный тон после лжи
/// и угрозы. `None` — помнить нечего или собеседник уже сказал это герою
/// (`earlier_replies` — его прежние ответы этому герою): поступок называется
/// один раз, сдвиг СЛ остаётся.
pub fn fallback_memory_line(state: &Value, npc_id: &str, hero_id: &str, earlier_replies: &[String]) -> Option<String> {
    let memory = npc_memory_of_hero(state, npc_id, hero_id);
    let entry = memory.remembered.first()?;
    let name = {
        let name = clean(get(npc_profile(state, npc_id), "name"), 80);
        if name.is_empty() { "Собеседник".to_string() } else { name }
    };
    // Реплики без рода: ни пол собеседника, ни пол героя здесь не известны
    // («видел я» у пекаря Милы — ошибка).
    let line = match entry.kind {
        // Отказ ведёт к зацепке (AGENTS.md §5): собеседник называет, что вернёт разговор.
        RememberedKind::Assaulted => format!("{name} отшатывается: «Не подходи. Твой удар я помню. Хочешь говорить — сперва извинись как следует.»"),
        RememberedKind::Robbed => format!("{name} прижимает руку к поясу: «Твою руку у себя в кармане я помню. Верни взятое или заплати — тогда поговорим.»"),
        RememberedKind::TheftWitnessed => {
            let what = if entry.subject.is_empty() { "чужому добру".to_string() } else { format!("чужому добру — {}", entry.subject) };
            format!("{name} смотрит холодно: «Твои руки тянулись к {what}, и это было при мне. Верни взятое или объяснись — тогда поговорим.»")
        }
        RememberedKind::LieExposed => format!("{name} щурится: «Твою ложь я помню. Второй раз на слово не поверю — покажи, что говоришь правду.»"),
        RememberedKind::BribeRefused => format!("{name} хмурится: «Купить меня не вышло в прошлый раз — не выйдет и теперь. Говори прямо, чего хочешь.»"),
        RememberedKind::Insulted => format!("{name} держится холодно: «Твои слова в мой адрес я помню. Сперва извинись — тогда поговорим.»"),
        RememberedKind::ThreatFailed => format!("{name} не отводит взгляда: «Твои угрозы я помню. Я не боюсь — хочешь договориться, говори по-хорошему.»"),
        RememberedKind::Threatened => format!("{name} держится настороже: твою угрозу здесь помнят."),
        RememberedKind::ViolenceWitnessed => format!("{name} держится поодаль: «Помню, как ты распускаешь руки.»"),
        RememberedKind::CheatingWitnessed => format!("{name} прищуривается: «Ещё сыграть хочешь? После той твоей уловки кости выбираю я.»"),
        RememberedKind::GenerosityWitnessed => format!("{name} улыбается: «Помню твой щедрый подарок. Что у тебя за дело?»"),
        RememberedKind::Wanted if memory.guard => format!("{name} кладёт руку на оружие: «Вас ищет стража. Говорить будем коротко, а с повинной ступайте к капитану.»"),
        RememberedKind::Wanted => format!("{name} косится настороженно: о вас уже говорят как о тех, кого ищет стража."),
    };
    (!earlier_replies.iter().any(|reply| reply.contains(&line))).then_some(line)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_kinds_are_ordered_from_strong_to_weak() {
        assert!(RememberedKind::Assaulted < RememberedKind::TheftWitnessed);
        assert!(RememberedKind::LieExposed < RememberedKind::Wanted);
    }
}
