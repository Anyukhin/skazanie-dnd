//! Нападение словами (план Асстохана, задача 3.5).
//!
//! Модуля JS у этого файла нет: он появился уже на Rust. Игрок пишет удар
//! своими словами — «рублю льва по шее», «обрушиваю меч на Льва 1», «бью
//! Ларса», «начинаю драку с королём Аресом» — и получает игровой исход, а не
//! вопрос «чего герой хочет добиться»:
//!
//! - цель на доске (враг сцены или NPC с боевым листом) — обычная атака
//!   оружием героя, тем же путём, что «атакую X» ([`HostileReading::Attack`];
//!   вне боя удар открывает бой правилом удара-открытия);
//! - мирный собеседник без листа или мирное сюжетное лицо сценария с листом
//!   (например, маршал Ивара) — нападение по месту
//!   командой `AssaultNpc` ([`HostileReading::Assault`]): насилие при
//!   свидетелях и испорченное отношение, без урона;
//! - названного рядом нет — прямой ответ ([`HostileReading::Absent`]);
//! - имя подходит нескольким — вопрос «кого именно» ([`HostileReading::Ambiguous`]).
//!
//! Прочтение детерминированное, без модели. Прежние прочтения
//! (`intent_parser`, `free_action_adjudication`) не меняются: этот слой
//! спрашивают раньше них и только для фраз с глаголом нападения.

use serde_json::Value;
use sk_core::fancy_regex::Regex;
use sk_core::{js, re, text};
use sk_rules::scene_view::{self, absence_text, Absence, PersonKind, PersonRef};

use crate::free_action_adjudication::clean;

/// `free_action_kind` заявки, которая идёт командой `AssaultNpc`.
pub const HOSTILE_ASSAULT_KIND: &str = "hostile_assault";

/// `free_action_kind` заявки, которая открывает бой командой `AttackNpc`.
pub const HOSTILE_FIGHT_KIND: &str = "hostile_fight";

pub const HOSTILE_CAPTIVE_KIND: &str = "hostile_captive";

pub fn hostility_vote_text(events: &[Value]) -> &'static str {
    if events.iter().any(|event| event.pointer("/payload/interaction/scenarioHostility/captiveId").is_some_and(Value::is_string)) {
        "Судьба пленного Ареса вынесена на голосование. До единогласного решения отряда он остаётся под стражей."
    } else {
        "Нападение вынесено на голосование. Бой начнётся только при единогласном решении отряда."
    }
}

/// Текст ведущего после `AttackNpc` из слов: бой начат, до цели надо дойти.
pub fn fight_narration(hero_name: &str, npc_name: &str) -> String {
    let hero = clean(hero_name, 80);
    let hero = if hero.is_empty() { "Герой".to_string() } else { hero };
    let npc = clean(npc_name, 80);
    let npc = if npc.is_empty() { "противник".to_string() } else { npc };
    format!("{hero} бросается в драку, и {npc} хватается за оружие — начинается бой. До удара ещё нужно дойти: цель не вплотную, подойдите на своём ходу и атакуйте.")
}

/// Кто стоит за именем в сцене.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HostileTargetKind {
    /// Живой враг на доске.
    Enemy,
    /// NPC сцены с боевым листом и постом на карте: с ним дерутся.
    Fighter,
    /// NPC сцены без боевого листа: мирный человек.
    Peaceful,
    /// Известный отряду NPC, которого в сцене нет.
    Absent,
}

/// Возможная цель нападения.
#[derive(Debug, Clone)]
pub struct HostileCandidate {
    pub id: String,
    pub name: String,
    pub kind: HostileTargetKind,
    /// Где NPC, если он не здесь.
    pub location: String,
    /// Стоит вплотную к герою (клетка рядом): удар-открытие достаёт.
    pub adjacent: bool,
}

/// Обстановка заявки ([`hostile_context`]).
#[derive(Debug, Clone, Default)]
pub struct HostileContext {
    pub in_combat: bool,
    pub candidates: Vec<HostileCandidate>,
}

/// Исход прочтения.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HostileReading {
    /// Обычная атака по цели на доске.
    Attack { target_id: String },
    /// Нападение на мирного NPC сцены (`AssaultNpc`).
    Assault { npc_id: String },
    /// Вне боя NPC с боевым листом стоит не вплотную: бой начинается
    /// (`AttackNpc`), удар — уже в свой ход.
    Fight { npc_id: String },
    /// Предложение отряду о судьбе пленного. До решения нет исполнения.
    Captive,
    /// Имя подходит нескольким: вопрос.
    Ambiguous { text: String },
    /// Названного рядом нет: прямой ответ без последствий.
    Absent { text: String },
}

/// Принимаем только целую заявку с именем. Упоминание плена, обсуждение
/// или условие не разрешают решить судьбу пленного.
fn captive_order(words: &str) -> Option<&'static str> {
    let order = re!(r"^(?:(?:я|мы)\s+)?(?:хочу\s+|хотим\s+)?(\p{L}+)\s+(?:пленного\s+)?(?:короля\s+)?ареса(?:\s+(страже|стражникам|под стражу))?[.!…]*$", "u");
    let folded = fold(words.trim());
    let found = order.captures(&folded).ok().flatten()?;
    match (found.get(1)?.as_str(), found.get(2).is_some()) {
        ("передаю" | "передаем" | "передать" | "сдаю" | "сдаем" | "сдать", true) => Some("HandCaptiveToGuards"),
        ("отпускаю" | "отпускаем" | "отпустить" | "освобождаю" | "освободить", false) => Some("ReleaseCaptive"),
        ("казню" | "казним" | "казнить", false) => Some("ExecuteCaptive"),
        _ => None,
    }
}

pub fn captive_reading(words: &str, state: &Value) -> Option<HostileReading> {
    use sk_scenario::protected_npcs::{ares_held, astohan_adventure};
    if !text::test(re!(r"(?<!\p{L})ареса(?!\p{L})", "iu"), words) || !astohan_adventure(state) {
        return None;
    }
    if captive_order(words).is_some() {
        return Some(if ares_held(state) {
            HostileReading::Captive
        } else {
            HostileReading::Absent { text: "Отряд не держит Ареса в плену. Распорядиться его судьбой сейчас нельзя.".into() }
        });
    }
    let mention = re!(r"(?<!\p{L})(?:казн(?:ить|ю|им)|отпуст(?:ить|им)|отпуска(?:ю|ем)|освобожд(?:аю|аем)|освободить|(?:переда|сда)\p{L}*[^.!?]{0,60}страж\p{L}*)(?!\p{L})", "iu");
    text::test(mention, words).then(|| HostileReading::Absent {
        text: "Судьба Ареса не изменилась. Для голосования назовите одно действие с пленным и его имя.".into(),
    })
}

/// Номер пленного получает только сервер по текущему состоянию.
pub fn captive_command(words: &str, state: &Value, actor_id: &str) -> Option<Value> {
    use serde_json::json;
    use sk_scenario::protected_npcs::{ares_held, ARES_ID};
    let command = captive_order(words)?;
    if !ares_held(state) {
        return None;
    }
    let captive = sk_world_life::captives::held_captive_for_npc(state, Some(&json!(ARES_ID)))?;
    let id = captive["id"].as_str()?;
    Some(json!({ "command_type": command, "actor_id": actor_id, "captive_id": id }))
}

/// Глаголы открытого нападения на человека: если цель не найдена, отвечают,
/// что нападать не на кого.
fn open_attack() -> &'static Regex {
    re!(r"(?<![\p{L}\p{M}])(?:напада(?:ю|ем)|нападу|нападем|нападём|атаку(?:ю|ем)|набрасыва(?:юсь|емся)|наброшусь|набросимся|бросаюсь\s+на|бросаемся\s+на|кидаюсь\s+на|(?:(?:начина|затева|завязыва)(?:ю|ем)|начну|начнем|начнём|затею|лезу|полезу)\s+(?:в\s+)?(?:драк\p{L}*|бой|схватк\p{L}*|потасовк\p{L}*)|убиваю|убью|убиваем|зарежу|задушу)(?![\p{L}\p{M}])", "iu")
}

/// Глаголы удара: нападением они становятся, только если названа цель.
fn strike() -> &'static Regex {
    re!(r"(?<![\p{L}\p{M}])(?:бью|бьем|бьём|ударяю|ударю|ударим|рублю|рубаю|рубану|рубанем|рубаним|рубаем|колю|пыряю|заколю|обрушиваю|обрушиваем|обрушу|замахиваюсь|стреляю|стреляем|выстрелю|пускаю\s+стрел\p{L}*|всаживаю|вонзаю|протыкаю|луплю|кромсаю|полосую)(?![\p{L}\p{M}])", "iu")
}

/// Инфинитив в начале заявки или сразу после намерения самого героя.
/// «Обсуждаем, как напасть», «Ивара хочет убить» не являются командами.
fn declared_attack() -> &'static Regex {
    re!(r"^(?:(?:(?:я|мы)\s+)?(?:хочу|хотим|пытаюсь|пытаемся|решаю|решаем|собираюсь|собираемся|намерен[аы]?)\s+)?(?:убить|атаковать|(?:напасть|нападать)\s+на)(?![\p{L}\p{M}])", "iu")
}

pub fn mentions_attack(value: &str) -> bool {
    text::test(open_attack(), value) || text::test(re!(r"(?<![\p{L}\p{M}])(?:убить|напасть|нападать|атаковать)(?![\p{L}\p{M}])", "iu"), value)
}

/// Вопросы, условия, косвенная речь и отказ от удара нельзя отдавать и
/// запасному разбору «атака» после того, как этот слой пропустил их.
pub fn discusses_attack(value: &str) -> bool {
    if text::test(re!(r"(?<!\p{L})(?:атаку(?:ет|ют)|напада(?:ет|ют))(?!\p{L})", "iu"), value) {
        return true;
    }
    // Вложенный инфинитив («Арес приказывает атаковать Ивару») ещё
    // не означает, что герой подчинился. Обычный разбор видит в нём атаку.
    if mentions_attack(value) && !text::test(declared_attack(), value) && !text::test(open_attack(), value) && !text::test(strike(), value) {
        return true;
    }
    (mentions_attack(value) || text::test(strike(), value)) && text::test(
        re!(r"\?|(?<![\p{L}\p{M}])(?:если|бы|ли|вдруг|предположим|допустим|думаю|представляю|обсуди\p{L}*|обсужда\p{L}*|говорю|скажу|сказал[аи]?|спрашиваю|угрожаю|не\s+(?:хочу|хотим|буду|стану|собираюсь|убить|напасть|атаковать|атакую|бью)|(?:убить|атаковать|напасть\s+на)\s+не)(?![\p{L}\p{M}])", "iu"),
        value,
    )
}

/// Глагол найден и не отрицается («не бью его»).
fn affirmed_start(pattern: &Regex, value: &str) -> Option<(usize, usize)> {
    let negation = re!(r"(?<![\p{L}\p{M}])(?:не|ни)\s+(?:(?:буду|будем|стану|станем|хочу|хотим|собираюсь|собираемся|намерен\p{L}*)\s+)?$", "iu");
    pattern.find_iter(value).filter_map(Result::ok).find(|found| !text::test(negation, &value[..found.start()])).map(|found| (found.start(), found.end()))
}

#[derive(Debug, Clone)]
struct Token {
    /// Строчными, «ё» как «е».
    word: String,
    start: usize,
    upper: bool,
    number: bool,
}

fn fold(value: &str) -> String {
    text::lower(value).replace('ё', "е")
}

fn tokens(value: &str) -> Vec<Token> {
    re!(r"[\p{L}\p{M}]+|\d+", "gu")
        .find_iter(value)
        .filter_map(Result::ok)
        .map(|found| {
            let raw = found.as_str();
            Token { word: fold(raw), start: found.start(), upper: raw.chars().next().is_some_and(char::is_uppercase), number: raw.chars().all(|ch| ch.is_ascii_digit()) }
        })
        .collect()
}

const VOWELS: &str = "аеёиоуыэюяьй";

/// Основы имени для склонений: «Ивара» → «ивар», «Лев» → «льв»/«лв»,
/// «Орёл» → «орл». Основа короче трёх букв не берётся.
fn name_forms(word: &str) -> Vec<String> {
    let chars: Vec<char> = word.chars().collect();
    let count = chars.len();
    let mut forms = vec![word.to_string()];
    if count >= 4 && VOWELS.contains(chars[count - 1]) {
        forms.push(chars[..count - 1].iter().collect());
    }
    if count >= 3 && "ео".contains(chars[count - 2]) && !VOWELS.contains(chars[count - 1]) {
        let head: String = chars[..count - 2].iter().collect();
        forms.push(format!("{head}ь{}", chars[count - 1]));
        forms.push(format!("{head}{}", chars[count - 1]));
    }
    forms.retain(|form| form.chars().count() >= 3);
    forms.dedup();
    forms
}

fn token_matches(token: &str, word: &str) -> bool {
    name_forms(word).iter().any(|form| sk_story::intent_parser::same_name_token(token, form))
}

/// Слова имени и его номер: «Лев 1» → (["лев"], ["1"]).
fn name_parts(name: &str) -> (Vec<String>, Vec<String>) {
    let parts = tokens(name);
    let words = parts.iter().filter(|part| !part.number && part.word.chars().count() >= 3).map(|part| part.word.clone()).collect();
    let numbers = parts.iter().filter(|part| part.number).map(|part| part.word.clone()).collect();
    (words, numbers)
}

/// Позиции слов фразы, где названа цель (номер после слова — уточняет).
fn mentions(candidate: &HostileCandidate, words: &[Token]) -> Vec<usize> {
    let (name_words, numbers) = name_parts(&candidate.name);
    if name_words.is_empty() {
        return Vec::new();
    }
    (0..words.len())
        .filter(|&index| !words[index].number && name_words.iter().any(|word| token_matches(&words[index].word, word)))
        .filter(|&index| match words.get(index + 1).filter(|next| next.number) {
            Some(next) => numbers.is_empty() || numbers.contains(&next.word),
            None => true,
        })
        .collect()
}

const PRONOUNS: [&str; 14] = ["него", "нее", "неё", "них", "нему", "ней", "ним", "тебя", "вас", "всех", "это", "этого", "эту", "того"];
const PREPOSITIONS: [&str; 5] = ["на", "с", "со", "в", "во"];

fn names_line(names: &[String]) -> String {
    match names {
        [] => String::new(),
        [only] => only.clone(),
        [head @ .., last] => format!("{} или {last}", head.join(", ")),
    }
}

fn nearby_line(context: &HostileContext) -> String {
    let names: Vec<String> = context
        .candidates
        .iter()
        .filter(|candidate| matches!(candidate.kind, HostileTargetKind::Peaceful | HostileTargetKind::Fighter))
        .take(6)
        .map(|candidate| clean(&candidate.name, 60))
        .filter(|name| !name.is_empty())
        .collect();
    let enemies: Vec<String> = context.candidates.iter().filter(|candidate| candidate.kind == HostileTargetKind::Enemy).take(6).map(|candidate| clean(&candidate.name, 60)).filter(|name| !name.is_empty()).collect();
    scene_view::nearby_line(&names, &enemies)
}

/// Прочтение заявки о нападении; `None` — глагола нападения нет или фраза
/// остаётся прежним путям (удар без цели, цель вне доски в бою).
pub fn hostile_words_reading(value_text: &str, context: &HostileContext) -> Option<HostileReading> {
    let (target, ranged) = hostile_target(value_text, context)?;
    let candidate = |id: &str| context.candidates.iter().find(|candidate| candidate.id == id);
    Some(match target {
        PersonRef::Several(ids) => {
            let names: Vec<String> = ids.iter().filter_map(|id| candidate(id)).take(6).map(|candidate| clean(&candidate.name, 60)).collect();
            let question = if names.len() < 2 { "Кого именно?".to_string() } else { format!("Кого именно — {}?", names_line(&names)) };
            HostileReading::Ambiguous { text: format!("{question} Назовите цель точнее или выберите её на карте. Попытка ничего не расходует.") }
        }
        PersonRef::One(id) => {
            let target = candidate(&id)?;
            match target.kind {
                HostileTargetKind::Fighter if !context.in_combat && !target.adjacent && !ranged => HostileReading::Fight { npc_id: target.id.clone() },
                HostileTargetKind::Enemy | HostileTargetKind::Fighter => HostileReading::Attack { target_id: target.id.clone() },
                HostileTargetKind::Peaceful => HostileReading::Assault { npc_id: target.id.clone() },
                HostileTargetKind::Absent => return None,
            }
        }
        PersonRef::Absent { id: Some(_), name, location } => HostileReading::Absent { text: absence_text(&Absence::HostileElsewhere { name: clean(&name, 80), place: clean(&location, 120), nearby: nearby_line(context) }) },
        PersonRef::Absent { id: None, name, .. } => HostileReading::Absent { text: absence_text(&Absence::HostileUnknown { quote: name, nearby: nearby_line(context) }) },
        PersonRef::Unnamed => HostileReading::Absent { text: absence_text(&Absence::HostileNobody { nearby: nearby_line(context) }) },
        PersonRef::Implied { .. } => return None,
    })
}

/// Ответ одним именем на «Ареса или Ивару» уточняет ровно одну ранее
/// предложенную цель. Новое намерение, вопрос и отрицание сюда не попадут.
pub fn clarified_attack(action: &str, answer: &str, context: &HostileContext) -> Option<String> {
    let (PersonRef::Several(ids), _) = hostile_target(action, context)? else { return None };
    let name = answer.trim().trim_end_matches(['.', '!']);
    if !text::test(re!(r"^[\p{L}\d-]+(?:\s+[\p{L}\d-]+){0,4}$", "u"), name) {
        return None;
    }
    let words = tokens(name);
    let mut matched = context.candidates.iter().filter(|candidate| {
        let (parts, numbers) = name_parts(&candidate.name);
        ids.contains(&candidate.id) && !words.is_empty() && words.iter().all(|word| {
            if word.number { numbers.contains(&word.word) } else { parts.iter().any(|part| token_matches(&word.word, part)) }
        })
    });
    let target = matched.next()?;
    if matched.next().is_some() {
        return None;
    }
    let end = affirmed_start(declared_attack(), action).or_else(|| affirmed_start(open_attack(), action)).or_else(|| affirmed_start(strike(), action))?.1;
    let subject = if words.iter().all(|word| word.number) { target.name.as_str() } else { name };
    Some(format!("{} {subject}", &action[..end]))
}

/// Цель нападения в общей форме ссылки на человека (`sk_rules::scene_view`)
/// и признак выстрела; `None` — глагола нападения нет или фраза остаётся
/// прежним путям. Названный, но отсутствующий в сцене — `Absent` с id; имя,
/// которого никто не носит, — `Absent` без id (как названо); открытое
/// нападение без цели — `Unnamed`.
fn hostile_target(value_text: &str, context: &HostileContext) -> Option<(PersonRef, bool)> {
    let value = clean(value_text, 1_000);
    // Слова в кавычках — речь героя, а не его действие.
    let narrated = text::replace_all(re!(r#"«[^»]*»|"[^"]*"|“[^”]*”|„[^“”]*[“”]"#, "gu"), &value, " ");
    if discusses_attack(&narrated) {
        return None;
    }
    let declared = affirmed_start(declared_attack(), &narrated);
    let (open, (verb_start, verb_end)) = match declared.or_else(|| affirmed_start(open_attack(), &narrated)) {
        Some(found) => (true, found),
        None => (false, affirmed_start(strike(), &narrated)?),
    };
    // Выстрел достаёт издалека; удар рукой и клинком — только вплотную.
    let ranged = text::test(re!(r"^(?:стрел|выстрел|пуска)", "iu"), &narrated[verb_start..verb_end]);
    // Предложение, в котором стоит глагол.
    let sentence_start = narrated[..verb_start].rmatch_indices(['.', '!', '?', '…']).next().map_or(0, |(index, end)| index + end.len());
    let sentence_end = narrated[verb_end..].find(['.', '!', '?', '…']).map_or(narrated.len(), |index| verb_end + index);
    let words: Vec<Token> = tokens(&narrated[sentence_start..sentence_end]).into_iter().map(|token| Token { start: token.start + sentence_start, ..token }).collect();
    let verb_index = words.iter().position(|token| token.start >= verb_end).unwrap_or(words.len());
    if words[verb_index..].iter().any(|token| token.word == "или") {
        let ids = context.candidates.iter().filter(|candidate| !mentions(candidate, &words[verb_index..]).is_empty()).map(|candidate| candidate.id.clone()).collect();
        return Some((PersonRef::Several(ids), ranged));
    }
    let distance = |index: usize| if index >= verb_index { index - verb_index } else { verb_index - index + 100 };
    let eligible = |candidate: &&HostileCandidate| !context.in_combat || candidate.kind == HostileTargetKind::Enemy;
    let mut best: Option<(usize, usize)> = None;
    let mut matched: Vec<(&HostileCandidate, usize, usize)> = Vec::new();
    let named_after_title = words.get(verb_index).is_some_and(|word| matches!(word.word.as_str(), "короля" | "маршала" | "капитана"))
        && words.get(verb_index + 1).is_some_and(|name| name.upper);
    for candidate in context.candidates.iter().filter(eligible) {
        let hits = mentions(candidate, &words);
        let Some(index) = hits.iter().copied().min_by_key(|&index| distance(index)) else { continue };
        let score = distance(index);
        // «Убить убийцу короля Ареса» не означает «убить короля Ареса».
        if named_after_title && !hits.contains(&(verb_index + 1)) {
            continue;
        }
        if declared.is_some() && score != 0 && !(named_after_title && score == 1) {
            continue;
        }
        matched.push((candidate, score, index));
        if best.is_none_or(|(top, _)| score < top) {
            best = Some((score, index));
        }
    }
    if let Some((score, _)) = best {
        let mut chosen: Vec<&HostileCandidate> = Vec::new();
        for (candidate, candidate_score, _) in &matched {
            if *candidate_score == score && !chosen.iter().any(|seen| seen.id == candidate.id) {
                chosen.push(candidate);
            }
        }
        if chosen.len() > 1 {
            return Some((PersonRef::Several(chosen.iter().map(|candidate| candidate.id.clone()).collect()), ranged));
        }
        let target = chosen[0];
        let reference = match target.kind {
            HostileTargetKind::Absent => PersonRef::Absent { id: Some(target.id.clone()), name: target.name.clone(), location: target.location.clone() },
            _ => PersonRef::One(target.id.clone()),
        };
        return Some((reference, ranged));
    }
    if context.in_combat {
        return None;
    }
    // Цели нет. Открытое нападение получает ответ всегда; удар — только если
    // назван кто-то по имени (слово с заглавной буквы или с номером).
    let after: Vec<&Token> = words.iter().skip(verb_index).collect();
    let object = if open {
        let mut rest = after.iter().skip_while(|token| PREPOSITIONS.contains(&token.word.as_str()));
        match rest.next() {
            Some(first) if !PRONOUNS.contains(&first.word.as_str()) => {
                let end = after.iter().position(|token| token.start == first.start).map_or(0, |index| index + 1);
                let mut phrase: Vec<&Token> = vec![first];
                if let Some(next) = after.get(end).filter(|next| next.number || next.upper) {
                    phrase.push(next);
                }
                Some(phrase)
            }
            _ => None,
        }
    } else {
        let named = after.iter().position(|token| (token.upper && !token.number) || after.get(after.iter().position(|seen| seen.start == token.start).unwrap_or(0) + 1).is_some_and(|next| next.number && !token.number))?;
        let mut phrase: Vec<&Token> = vec![after[named]];
        if let Some(next) = after.get(named + 1).filter(|next| next.number) {
            phrase.push(next);
        }
        Some(phrase)
    };
    // «Ближайшего врага», «кого-нибудь», «неё» — цель не названа по имени.
    let generic = |phrase: &Vec<&Token>| text::test(re!(r"^(?:ближайш|враг|противник|недруг|неприят|цел[ьиюя]|кого|всех|любо|перв|тварь|твар|чудовищ|монстр)", "iu"), &phrase[0].word);
    let object = object.filter(|phrase| !generic(phrase));
    // Враги на виду есть, а цель не названа — это дело прежнего пути атаки.
    if object.is_none() && context.candidates.iter().any(|candidate| candidate.kind == HostileTargetKind::Enemy) {
        return None;
    }
    let quote = object.map(|phrase| {
        let first = phrase[0].start;
        let last = phrase[phrase.len() - 1];
        let end = last.start + narrated[last.start..].find(|ch: char| !ch.is_alphanumeric() && ch != '\u{301}').unwrap_or(narrated.len() - last.start);
        clean(&narrated[first..end], 80)
    });
    Some((
        match quote.filter(|quote| !quote.is_empty()) {
            Some(quote) => PersonRef::Absent { id: None, name: quote, location: String::new() },
            None => PersonRef::Unnamed,
        },
        ranged,
    ))
}

/// Цели нападения в сцене по описи сцены (`sk_rules::scene_view::board_people`):
/// живые враги, NPC сцены (с листом и без) и известные отряду NPC в других
/// местах. `actor_id` — нападающий герой. Мирное сюжетное лицо с листом
/// (решение владельца Р11) — мирный, а не боец: удар по нему — нападение.
pub fn hostile_context(state: &Value, actor_id: &str) -> HostileContext {
    let candidates = scene_view::board_people(state, actor_id)
        .into_iter()
        .map(|person| {
            let kind = match person.kind {
                PersonKind::Enemy => HostileTargetKind::Enemy,
                _ if !person.here => HostileTargetKind::Absent,
                PersonKind::Fighter => HostileTargetKind::Fighter,
                PersonKind::Peaceful | PersonKind::Protected => HostileTargetKind::Peaceful,
            };
            HostileCandidate { id: person.id, name: person.name, kind, location: person.location, adjacent: kind == HostileTargetKind::Fighter && person.adjacent }
        })
        .collect();
    HostileContext { in_combat: scene_view::combat_active(state), candidates }
}

/// Ступень отношения словами.
fn tier_label(tier: &str) -> &'static str {
    match tier {
        "hostile" => "враждебно",
        "unfriendly" => "недружелюбно",
        "friendly" => "дружелюбно",
        "trusted" => "с доверием",
        _ => "настороженно",
    }
}

/// Текст ведущего после `AssaultNpc`: что случилось и какие последствия
/// записаны — только по подтверждённым событиям и состоянию после них.
pub fn assault_narration(hero_name: &str, before: &Value, after: &Value, events: &[Value]) -> String {
    let hero = clean(hero_name, 80);
    let hero = if hero.is_empty() { "Герой".to_string() } else { hero };
    let kind_is = |event: &&Value, kind: &str| event.get("event_type").and_then(Value::as_str) == Some(kind);
    let assault = events.iter().find(|event| kind_is(event, sk_society::npc_assault::ASSAULT_EVENT_TYPE));
    let name = clean(&js::s(assault.and_then(|event| event.get("payload")).and_then(|payload| payload.get("npc_name"))), 80);
    let name = if name.is_empty() { "мирный человек".to_string() } else { name };
    let mut parts = vec![format!("{hero} набрасывается с кулаками — цель: {name}. Это не противник с оружием наготове, а мирный человек: боя не выходит, его оттаскивают и разнимают — но бесследно такое не проходит.")];
    if let Some(relationship) = events.iter().find(|event| kind_is(event, "NpcRelationshipAdjusted")) {
        let tier = js::s(relationship.get("payload").and_then(|payload| payload.get("tier_after")));
        parts.push(format!("{name} отныне держится с героем {}.", tier_label(&tier)));
    }
    let crimes = |state: &Value| -> Vec<Value> { state.get("law").and_then(|law| law.get("crimes")).and_then(Value::as_array).cloned().unwrap_or_default() };
    let known: Vec<String> = crimes(before).iter().map(|crime| js::s(crime.get("id"))).collect();
    if let Some(crime) = crimes(after).into_iter().find(|crime| !known.contains(&js::s(crime.get("id")))) {
        let region = clean(&js::s(crime.get("region_name")), 120);
        let witnesses = js::safe_int(crime.get("witnesses"), 0);
        let seen = if witnesses > 0 { "Свидетели запомнили побои" } else { "Побои не остались незамеченными" };
        let actor = crime["actor_id"].as_str().unwrap_or_default();
        if actor.is_empty() {
            parts.push(if region.is_empty() { format!("{seen}: за отрядом числится насилие.") } else { format!("{seen}: в крае «{region}» за отрядом теперь числится насилие, и стража об этом узнает.") });
        } else {
            parts.push(if region.is_empty() { format!("{seen}.") } else { format!("{seen}. Об этом узнает стража края «{region}».") });
        }
        // Решение владельца Р12: розыск объявлен сразу — по состоянию после
        // события, а не по словам.

        let level = |state: &Value| sk_society::law_and_order::wanted_level_for_actor(state, actor);
        if level(after) >= 1 && level(before) < 1 && !actor.is_empty() {
            parts.push(format!("{hero} теперь в розыске. Стража запомнила, кто напал."));
        } else if level(after) >= 1 && level(before) < 1 {
            parts.push("Отряд в розыске: стража его приметила, торговцы поднимут цену, а патруль остановит при следующей встрече.".to_string());
        }
    } else {
        // Деяние этого нападения — новое в книге деяний (id событий в ней
        // появляются только при коммите).
        let deeds = |state: &Value| -> Vec<Value> { state.get("world_deeds").and_then(|ledger| ledger.get("deeds")).and_then(Value::as_array).cloned().unwrap_or_default() };
        let known: Vec<String> = deeds(before).iter().map(|deed| js::s(deed.get("id"))).collect();
        let public = deeds(after).into_iter().any(|deed| !known.contains(&js::s(deed.get("id"))) && js::s(deed.get("kind")) == "violence" && !js::is_true(deed.get("secret")));
        if public {
            parts.push("Свидетели это запомнили: молва о побоях разойдётся.".to_string());
        }
    }
    parts.join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn candidate(id: &str, name: &str, kind: HostileTargetKind) -> HostileCandidate {
        HostileCandidate { id: id.into(), name: name.into(), kind, location: if kind == HostileTargetKind::Absent { "Переправа".into() } else { String::new() }, adjacent: id == "guard" }
    }

    fn court() -> HostileContext {
        HostileContext {
            in_combat: false,
            candidates: vec![
                candidate("ares", "Король Арес", HostileTargetKind::Peaceful),
                candidate("ivara", "Маршал Ивара Тейн", HostileTargetKind::Peaceful),
                candidate("oren", "Орен Фаль", HostileTargetKind::Peaceful),
                candidate("guard", "Капитан стражи Брон", HostileTargetKind::Fighter),
                candidate("lars", "Ларс", HostileTargetKind::Absent),
            ],
        }
    }

    fn lions() -> HostileContext {
        HostileContext {
            in_combat: true,
            candidates: vec![
                candidate("lion-1", "Лев 1", HostileTargetKind::Enemy),
                candidate("lion-2", "Лев 2", HostileTargetKind::Enemy),
                candidate("ares", "Король Арес", HostileTargetKind::Peaceful),
            ],
        }
    }

    fn attack(id: &str) -> Option<HostileReading> {
        Some(HostileReading::Attack { target_id: id.into() })
    }

    #[test]
    fn strikes_in_combat_become_attacks() {
        let fight = lions();
        assert_eq!(hostile_words_reading("С рёвом обрушиваю длинный меч на Льва 1, целясь в шею.", &fight), attack("lion-1"));
        assert_eq!(hostile_words_reading("Рублю второго — Льва 2 — по шее", &fight), attack("lion-2"));
        let single = HostileContext { in_combat: true, candidates: vec![candidate("lion-1", "Лев 1", HostileTargetKind::Enemy)] };
        assert_eq!(hostile_words_reading("С рёвом рублю льва по шее!", &single), attack("lion-1"));
        assert_eq!(hostile_words_reading("Стреляю в льва из лука", &single), attack("lion-1"));
        // Два льва, номер не назван — вопрос, а не проверка Атлетики.
        let Some(HostileReading::Ambiguous { text }) = hostile_words_reading("С рёвом рублю льва по шее!", &fight) else { panic!("нужен вопрос") };
        assert!(text.contains("Лев 1") && text.contains("Лев 2"), "{text}");
        // В бою мирный NPC — не цель атаки словами: фраза идёт прежним путём.
        assert_eq!(hostile_words_reading("Бью короля Ареса", &fight), None);
        assert_eq!(hostile_words_reading("Бью в щит мечом", &fight), None);
    }

    #[test]
    fn peaceful_npcs_get_an_assault_and_fighters_a_fight() {
        let scene = court();
        let assault = |id: &str| Some(HostileReading::Assault { npc_id: id.into() });
        assert_eq!(hostile_words_reading("Я начинаю драку с королём Аресом", &scene), assault("ares"));
        assert_eq!(hostile_words_reading("Нападаю на маршала Ивару с секирой", &scene), assault("ivara"));
        assert_eq!(hostile_words_reading("Ищу глазами маршала Ивару и нападаю на неё", &scene), assault("ivara"));
        assert_eq!(hostile_words_reading("Хватаю Орена и бью его по лицу", &scene), assault("oren"));
        assert_eq!(hostile_words_reading("Бью Брона в челюсть", &scene), attack("guard"));
        // Боец не вплотную: бой начинается, удар — в свой ход; выстрел достаёт сразу.
        let mut far = scene.clone();
        far.candidates.iter_mut().for_each(|candidate| candidate.adjacent = false);
        assert_eq!(hostile_words_reading("Бью Брона в челюсть", &far), Some(HostileReading::Fight { npc_id: "guard".into() }));
        assert_eq!(hostile_words_reading("Стреляю в Брона", &far), attack("guard"));
    }

    #[test]
    fn absent_targets_get_a_plain_answer() {
        let scene = court();
        let absent = |value: &str| match hostile_words_reading(value, &scene) {
            Some(HostileReading::Absent { text }) => text,
            other => panic!("{value}: {other:?}"),
        };
        let lars = absent("Выхватываю меч и бью Ларса — раз не хочет говорить по-хорошему.");
        assert!(lars.starts_with("Ларс не здесь, а в другом месте: Переправа") && lars.contains("Король Арес"), "{lars}");
        let lion = absent("С рёвом обрушиваю длинный меч на Льва 1, целясь в шею.");
        assert!(lion.starts_with("«Льва 1» здесь нет"), "{lion}");
        let creature = absent("Бьём мечом по воде, выманиваем тварь из озера и нападаем на неё!");
        assert!(creature.starts_with("Здесь не на кого нападать"), "{creature}");
        assert!(absent("Я нападаю на Бранна").starts_with("«Бранна» здесь нет"));
        assert!(absent("Атакую ближайшего врага мечом").starts_with("Здесь не на кого нападать"));
        // Враг на виду, но не назван — прежний путь атаки.
        let mut staged = scene.clone();
        staged.candidates.push(candidate("ogre", "Огр", HostileTargetKind::Enemy));
        assert_eq!(hostile_words_reading("Атакую ближайшего врага мечом", &staged), None);
        assert_eq!(hostile_words_reading("Выманиваем тварь и нападаем на неё!", &staged), None);
    }

    #[test]
    fn captive_orders_require_a_single_explicit_choice() {
        for (words, expected) in [
            ("Отпускаю пленного Ареса", "ReleaseCaptive"),
            ("Казнить пленного Ареса", "ExecuteCaptive"),
            ("Передаю пленного короля Ареса страже.", "HandCaptiveToGuards"),
        ] {
            assert_eq!(captive_order(words), Some(expected));
        }
        for words in ["Казнить Ареса?", "Не отпускаю Ареса", "«Казнить Ареса»", "Если казнить Ареса", "Отпустить Ареса или казнить", "Передаю Ареса", "Отпускаю Ивару", "Когда-нибудь мы отпустим Ареса"] {
            assert_eq!(captive_order(words), None, "{words}");
        }
    }

    #[test]
    fn attack_in_the_infinitive_requires_a_direct_declaration() {
        let scene = court();
        let choice = "Напасть на Ареса или Ивару";
        assert_eq!(clarified_attack(choice, "Ареса", &scene).as_deref(), Some("Напасть на Ареса"));
        for answer in ["Не Ареса", "Ареса?", "Ареса или Ивару", "Ларса", "Передумал"] {
            assert_eq!(clarified_attack(choice, answer, &scene), None);
        }
        for action in ["Хочу убить короля Ареса", "Я хочу напасть на короля Ареса", "Напасть на Ареса!", "Пытаюсь атаковать Ареса"] {
            assert_eq!(hostile_words_reading(action, &scene), Some(HostileReading::Assault { npc_id: "ares".into() }), "{action}");
        }
        for words in [
            "Я не хочу убить короля Ареса", "Хочу не убить Ареса, а поговорить", "Можно напасть на Ареса?",
            "Я хочу убить короля Ареса?", "Если я нападу на Ареса, что будет?", "Если он солжёт, убью Ареса",
            "Я убью Ареса, если он солжёт", "Я говорю Иваре, что хочу убить короля Ареса", "Ивара хочет убить Ареса",
            "Обсуждаем, как напасть на короля Ареса", "Хочу убить не Ареса, а дракона", "Говорю: «Хочу напасть на Ареса»",
            "Если нападаю на Ареса, Ивара помогает", "Я хочу убить убийцу короля Ареса", "Убить время у короля Ареса",
            "Напасть на Ареса или Ивару", "Напасть на короля Ларса", "Маршал нападает на Ареса",
            "Арес приказывает атаковать Ивару", "Думаю о том, что нападу на Ареса",
        ] {
            assert!(!matches!(hostile_words_reading(words, &scene), Some(HostileReading::Assault { .. } | HostileReading::Fight { .. } | HostileReading::Attack { .. })), "{words}");
        }
    }

    #[test]
    fn other_phrases_stay_with_the_old_paths() {
        let scene = court();
        for value in [
            "Бью в колокол, чтобы поднять тревогу",
            "Рублю дрова у костра",
            "С рёвом рублю льва по шее!",
            "Не бью Орена, а говорю с ним",
            "Говорю Орену: «Я убью тебя, если соврёшь»",
            "Осматриваю зал",
        ] {
            assert_eq!(hostile_words_reading(value, &scene), None, "{value}");
        }
    }

    #[test]
    fn name_forms_cover_russian_cases() {
        assert!(token_matches("льва", "лев"));
        assert!(token_matches("ларса", "ларс"));
        assert!(token_matches("ивару", "ивара"));
        assert!(token_matches("аресом", "арес"));
        assert!(!token_matches("аресова", "арес"));
        assert!(!token_matches("королеву", "король"));
        assert!(token_matches("орла", "орел"));
        assert!(!token_matches("ворота", "орен"));
    }
}
