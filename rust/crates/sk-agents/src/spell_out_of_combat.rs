//! Заклинание, названное в свободной заявке вне боя (план Асстохана, 3.3).
//!
//! Модуля JS у этого файла нет: он появился уже на Rust. В бою названное
//! заклинание узнаёт разбор намерения (`sk_story::intent_parser`); вне боя та же
//! фраза уходила в свободное действие и получала проверку навыка по глаголу
//! («зажигаю» — Ловкость рук). Здесь — слой перед свободным действием: фраза,
//! где герой творит заклинание и называет своё заклинание, становится командой
//! `CastSpell`, которую проверяют и исполняют правила. Таблицы свободного
//! действия и их эталоны он не меняет.
//!
//! Заклинание узнаёт [`named_known_spell`] — та же функция, что в бою. Слово
//! действия обязательно: «при свете лампы читаю письмо» не творит «Свет», даже
//! если герой его знает. Прямая речь героя («…говорю: „Я знаю Свет“») не
//! считается.

use serde_json::{json, Value};
use sk_core::{js, re, text};
use sk_rules::spells::senses::is_magic_item;
use sk_story::intent_parser::{named_known_spell, same_name_token};

/// Названное заклинание вне боя: карточка и цель.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NamedCast {
    pub spell_id: String,
    pub name: String,
    /// Явная цель из отряда. При отсутствии цели учитываем `target_detail_required`.
    pub target_id: Option<String>,
    /// Цель нужна до исполнения. Не подставлять самого героя при неясном
    /// адресате, даже если обычное усиление допускает применение на себя.
    pub target_detail_required: bool,
    /// Вещь из снаряжения заклинателя для «Опознания» или «Дубинки».
    pub item_id: Option<String>,
    /// Единственная дверь на границе клетки заклинателя.
    pub door_id: Option<String>,
    /// Игрок просит ритуал («ритуалом», «как ритуал», «ритуально»): команда
    /// получает `as_ritual`, право и метку проверяют правила (Р13).
    pub ritual: bool,
}

/// Текст без прямой речи: «…» и "…" — слова героя, а не его действие.
fn without_speech(message: &str) -> String {
    let unquoted = text::replace_all(re!(r"«[^«»]*»", "gu"), message, " ");
    text::replace_all(re!(r#""[^"]*"|„[^„“]*“"#, "gu"), &unquoted, " ")
}

/// В начале заявки «Творю заклинание „Название“» кавычки выделяют
/// название. Сохраняем только целиком совпавшее имя своего заклинания.
/// Остальные цитаты, в том числе рассказы о колдовстве, остаются речью.
fn casting_action(message: &str, state: &Value, id: &str) -> String {
    let plain = without_speech(message);
    if !sk_core::game::uses_2014(state) {
        return plain;
    }
    let title = re!(
        r#"^\s*(?:я\s+)?(?:ритуалом\s+)?(?:(?:творю|колдую|сотворяю|накладываю|налагаю|кастую)\s+(?:ритуалом\s+)?(?:заклинание\s+)?|(?:лечу|исцеляю)\s+(?:\p{L}+\s+){0,3}заклинанием\s+)(«[^«»\n]{1,120}»|"[^"\n]{1,120}"|„[^„“\n]{1,120}“)"#,
        "iu"
    );
    let Ok(Some(captures)) = title.captures(message) else { return plain };
    let Some(quoted) = captures.get(1) else { return plain };
    let name = quoted.as_str().trim_matches(['«', '»', '"', '„', '“']).trim();
    let known = inflected_known_spell(name, state, id).or_else(|| {
        if text::test(ritual_cue(), &plain) { inflected_spell_among(name, state, &ritual_book_ids(state, id)) } else { None }
    });
    if !known.is_some_and(|(_, canonical)| text::lower(&canonical).replace('ё', "е") == text::lower(name).replace('ё', "е")) {
        return plain;
    }
    without_speech(&format!("{}{}{}", &message[..quoted.start()], name, &message[quoted.end()..]))
}

/// Слово сотворения: «колдую», «накладываю», «заклинанием», «зажигаю».
fn casting_cue() -> &'static sk_core::fancy_regex::Regex {
    re!(
        r"(?<![\p{L}\p{M}])(?:заклинани\p{L}*|заклята\p{L}*|колду\p{L}*|наколд\p{L}*|сотвор\p{L}*|творю|твори\p{L}*|кастую|кастану|накладыва\p{L}*|наложу|налагаю|призыва\p{L}*|призову|произнош\p{L}*|произнесу|зажига\p{L}*|зажгу|засвеч\p{L}*|ритуал\p{L}*)(?![\p{L}\p{M}])",
        "iu"
    )
}

/// Герой отряда (не сам заклинатель), названный в тексте по имени.
fn named_party_target(message: &str, state: &Value, player_id: &str) -> Option<String> {
    let folded = text::lower(message).replace('ё', "е");
    let words = text::find_all(re!(r"\p{L}{3,}", "gu"), &folded);
    state.get("players").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default().iter().filter(|hero| js::s(hero.get("id")) != player_id).find_map(|hero| {
        let name = text::lower(&js::s(hero.get("character").filter(|value| js::truthy(Some(value))).or(hero.get("name")))).replace('ё', "е");
        let parts = text::find_all(re!(r"\p{L}{3,}", "gu"), &name);
        let first = parts.first()?;
        words.iter().any(|word| same_name_token(word, first)).then(|| js::s(hero.get("id")))
    })
}

/// В 2014 лечение и направленное вредное заклинание требуют явной цели.
/// Для усиления без адресата сохраняется обычное применение на себя.
fn personal_target_2014(action: &str, state: &Value, caster: &str, spell_id: &str, spell_name: &str) -> Option<(Option<String>, bool)> {
    let card = sk_combat_content::combat_spells::canonical_combat_spell_for(Some(&json!(spell_id)), state.get("ruleset_id"))?;
    let target = card["target"].as_str()?;
    if !matches!(target, "ally" | "enemy" | "creature") || !sk_core::MechanicsSupport::executable(card.get("mechanicsSupport")) {
        return None;
    }
    let kind = card["kind"].as_str().unwrap_or_default();
    let needs_name = kind == "healing" || target == "enemy" || sk_rules::resolve::opening_strike::HARMFUL_SPELL_KINDS.contains(&kind);
    let tokens = |s: &str| text::find_all(re!(r"\p{L}+", "gu"), &text::lower(s).replace('ё', "е"));
    let mut words = tokens(action);
    let title = tokens(spell_name);
    if !title.is_empty() {
        if let Some(start) = words.windows(title.len()).position(|part| part == title) {
            words.drain(start..start + title.len());
        }
    }
    let own = |word: &str| matches!(word, "себя" | "себе" | "меня" | "мне");
    let names: Vec<_> = state["players"].as_array()?.iter().filter_map(|hero| {
        let id = hero["id"].as_str()?;
        let name = hero["character"].as_str().filter(|s| !s.trim().is_empty()).or_else(|| hero["name"].as_str())?;
        Some((id, tokens(name).into_iter().next()?))
    }).collect();
    let mut matches: Vec<String> = names.iter().filter(|(id, name)| {
        words.iter().any(|word| same_name_token(word, name) || (*id == caster && own(word)))
    }).map(|(id,_)| id.to_string()).collect();
    // У «Света» допустима заявка про навершие своего посоха. Выражения
    // длительности не являются обращением к другому персонажу.
    let unknown = words.windows(2).any(|pair| {
        if !matches!(pair[0].as_str(), "на" | "для" | "по") {
            return false;
        }
        let word = pair[1].as_str();
        if own(word) || names.iter().any(|(_, name)| same_name_token(word, name)) {
            return false;
        }
        if spell_id == "light" && matches!(word, "навершии" | "навершие" | "посох" | "посохе" | "кончике" | "кончик" | "щит" | "щите") {
            return false;
        }
        !matches!(word, "минуту" | "час" | "время" | "раунд" | "минут" | "часов")
    });
    if unknown || matches.len() > 1 || (needs_name && matches.is_empty()) {
        return Some((None, true));
    }
    Some((matches.pop(), false))
}

/// Заклинание героя, названное вне боя вместе со словом сотворения; `None` —
/// фраза не о сотворении своего заклинания.
pub fn named_cast_out_of_combat(message: &str, state: &Value, player_id: &str) -> Option<NamedCast> {
    if js::truthy(state.get("mechanics").and_then(|mechanics| mechanics.get("combat")).and_then(|combat| combat.get("active"))) {
        return None;
    }
    let action = casting_action(message, state, player_id);
    if sk_core::game::uses_2014(state) && action.contains('?') {
        return None;
    }
    if !text::test(casting_cue(), &action) {
        return None;
    }
    let ritual = text::test(ritual_cue(), &action);
    let (spell_id, name) = match named_known_spell(Some(&Value::String(action.clone())), Some(state), Some(&Value::String(player_id.into()))) {
        Some(spell) => (spell.id, spell.name),
        None => match inflected_known_spell(&action, state, player_id) {
            Some(found) => found,
            // Книга ритуалов черты «Ритуальный заклинатель»: её заклинаний нет
            // среди известных, и творятся они только ритуалом.
            None if ritual => inflected_spell_among(&action, state, &ritual_book_ids(state, player_id))?,
            None => return None,
        },
    };

    let item_id = match spell_id.as_str() {
        "identify" => named_inventory_item(&action, state, player_id),
        "shillelagh" if sk_core::game::uses_2014(state) => named_shillelagh_item(&action, state, player_id),
        _ => None,
    };
    let self_target = match spell_id.as_str() {
        "identify" => text::test(re!(r"(?<!\p{L})на\s+себ[ея](?!\p{L})", "iu"), &action),
        "silence" | "daylight" | "dancing-lights" => text::test(re!(r"(?<!\p{L})(?:здесь|на\s+себ[ея]|вокруг\s+себя|у\s+своих\s+ног)(?!\p{L})", "iu"), &action),
        _ => false,
    };
    let personal = if sk_core::game::uses_2014(state) { personal_target_2014(&action, state, player_id, &spell_id, &name) } else { None };
    let (target_id, target_detail_required) = if let Some(personal) = personal {
        personal
    } else if self_target && sk_core::game::uses_2014(state) {
        (Some(player_id.to_string()), false)
    } else {
        (named_party_target(&action, state, player_id), false)
    };
    let door_id = if sk_core::game::uses_2014(state) && matches!(spell_id.as_str(), "thaumaturgy" | "knock") {
        adjacent_spell_door(&action, state, player_id)
    } else { None };
    Some(NamedCast { spell_id, name, target_id, target_detail_required, item_id, door_id, ritual })
}

/// Слова «на дверь рядом со мной» указывают на дверь в своей клетке.
/// При нескольких створках или ином описании оставляем выбор за игроком.
fn adjacent_spell_door(action: &str, state: &Value, id: &str) -> Option<String> {
    if !text::test(re!(r"^\s*(?:я\s+)?(?:колдую|творю|накладываю|сотворяю|кастую)\s+(?:заклинание\s+)?(?:чудотворство|открывание)\s+на\s+дверь\s+(?:рядом\s+со\s+мной|здесь)\s*[.!]?\s*$", "iu"), action) {
        return None;
    }
    let at = sk_core::game::actor_position(state, id)?;
    let map = sk_rules::tactical_geometry::scene_tactical_map(state)?;
    let doors = sk_tactical::tactical_map::doors_reachable_from(&map, at.x, at.y);
    if doors.len() != 1 { return None; }
    Some(doors[0].id.clone())
}

/// Просьба о ритуале: «ритуалом», «как ритуал», «ритуал …», «ритуально».
/// Прилагательное («ритуальный нож») ритуала не просит.
fn ritual_cue() -> &'static sk_core::fancy_regex::Regex {
    re!(r"(?<![\p{L}\p{M}])(?:ритуал|ритуала|ритуалом|ритуально)(?![\p{L}\p{M}])", "iu")
}

/// Заклинания книги ритуалов героя (`creationBenefits.ritual_book.rituals`).
fn ritual_book_ids(state: &Value, player_id: &str) -> Vec<String> {
    let Some(hero) = state.get("players").and_then(Value::as_array).and_then(|players| players.iter().find(|hero| js::s(hero.get("id")) == player_id)) else { return Vec::new() };
    let creation = hero.get("creationBenefits");
    [creation.and_then(|value| value.get("ritual_book")), creation.and_then(|value| value.get("static")).and_then(|value| value.get("ritual_book"))]
        .into_iter()
        .flatten()
        .filter(|book| js::s(book.get("source")) == "ritual-caster")
        .flat_map(|book| book.get("rituals").and_then(Value::as_array).cloned().unwrap_or_default())
        .map(|id| js::s(Some(&id)))
        .filter(|id| !id.is_empty())
        .collect()
}

/// Герой без магии творит «заклинанием» от первого лица («Зажигаю
/// заклинанием Свет»): честный ответ вместо проверки навыка по глаголу. Формы
/// «читаю заклинание», «колдую» уже отвечает `mundane_action_outcome`.
pub fn no_magic_answer(message: &str, state: &Value, player_id: &str) -> Option<String> {
    if js::truthy(state.get("mechanics").and_then(|mechanics| mechanics.get("combat")).and_then(|combat| combat.get("active"))) {
        return None;
    }
    let action = text::trim(&without_speech(message)).to_string();
    let first_person = text::test(re!(r"^(?:я\s+)?\p{L}+[юу](?:сь)?(?![\p{L}\p{M}])", "iu"), &action);
    if !first_person || !text::test(re!(r"(?<![\p{L}\p{M}])заклинани(?:ем|ями)(?![\p{L}\p{M}])", "iu"), &action) {
        return None;
    }
    let hero = state.get("players").and_then(Value::as_array)?.iter().find(|hero| js::s(hero.get("id")) == player_id)?;
    let options = json!({ "rulesetId": state.get("ruleset_id").cloned().unwrap_or(Value::Null) });
    if !sk_combat_content::combat_spells::combat_spells_for(Some(hero), Some(&options)).is_empty() {
        return None;
    }
    let name = hero_name(state, player_id);
    Some(format!("{name} не владеет магией: заклинаний у героя нет. Опишите, как добиться своего руками, словом или снаряжением. Попытка ничего не расходует."))
}

/// Слово текста — форма слова имени: у длинного слова совпадает основа без
/// двух последних букв («волшебная» — «волшебную»), у короткого меняется
/// только последняя буква («рука» — «руку», но не «свет» — «свеча»).
fn same_word_form(word: &str, part: &str) -> bool {
    let part: Vec<char> = part.chars().collect();
    let word: Vec<char> = word.chars().collect();
    if part.len() > 5 {
        return word.len() >= part.len() - 2 && word[..part.len() - 2] == part[..part.len() - 2];
    }
    word.len() == part.len() && word[..part.len() - 1] == part[..part.len() - 1]
}

/// Своё заклинание, названное в косвенном падеже: «Волшебную руку»,
/// «Маскировкой». [`named_known_spell`] сравнивает пять первых букв, и
/// короткое слово имени («рука» — «руку») ей не видно; здесь каждое слово
/// имени ищется по основе. При нескольких — самое длинное имя.
fn inflected_known_spell(action: &str, state: &Value, player_id: &str) -> Option<(String, String)> {
    let players = state.get("players").and_then(Value::as_array)?;
    let hero = players.iter().find(|hero| js::s(hero.get("id")) == player_id)?;
    let mut ids: Vec<String> = Vec::new();
    for key in ["knownSpellIds", "preparedSpellIds"] {
        for id in hero.get(key).and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default() {
            let id = js::s(Some(id));
            if !id.is_empty() && !ids.contains(&id) {
                ids.push(id);
            }
        }
    }
    inflected_spell_among(action, state, &ids)
}

/// Заклинание из списка `ids`, названное в тексте по основам слов имени.
fn inflected_spell_among(action: &str, state: &Value, ids: &[String]) -> Option<(String, String)> {
    let folded = text::lower(action).replace('ё', "е");
    let words = text::find_all(re!(r"\p{L}+", "gu"), &folded);
    let options = json!({ "rulesetId": state.get("ruleset_id").cloned().unwrap_or(Value::Null) });
    let ids = ids.to_vec();
    let mut best: Option<(String, String, usize)> = None;
    for id in ids {
        let card = sk_combat_content::combat_spells::canonical_combat_spell_for(Some(&Value::String(id.clone())), Some(&options));
        let name = js::s(card.as_ref().and_then(|card| card.get("name")));
        let parts: Vec<String> = text::find_all(re!(r"\p{L}{3,}", "gu"), &text::lower(&name).replace('ё', "е"));
        if parts.is_empty() || !parts.iter().all(|part| words.iter().any(|word| same_word_form(word, part))) {
            continue;
        }
        if best.as_ref().is_none_or(|(_, _, length)| parts.len() > *length) {
            best = Some((id, name, parts.len()));
        }
    }
    best.map(|(id, name, _)| (id, name))
}

/// Команда `CastSpell` для названного заклинания. Подставляем заклинателя
/// только там, где допустима цель по умолчанию.
pub fn cast_command(cast: &NamedCast, card: Option<&Value>, actor_id: &str) -> Value {
    let mut command = json!({ "command_type": "CastSpell", "actor_id": actor_id, "spell_id": cast.spell_id, "server_authoritative": true });
    if cast.ritual {
        command["as_ritual"] = Value::Bool(true);
    }
    let target_kind = js::s(card.and_then(|card| card.get("target")));
    let target = match (&cast.target_id, target_kind.as_str()) {
        (Some(target), _) => Some(target.clone()),
        (None, "ally" | "creature") if !cast.target_detail_required => Some(actor_id.to_string()),
        _ => None,
    };
    if let Some(target) = target {
        command["target_id"] = Value::String(target);
    }
    command
}

/// Для «здесь» берём клетку на момент команды. Выбор зоны в произвольной
/// точке по-прежнему делается через карту. Предмет проверят правила.
pub fn cast_command_in_state(cast: &NamedCast, card: Option<&Value>, actor_id: &str, state: &Value) -> Value {
    let mut command = cast_command(cast, card, actor_id);
    if sk_core::game::uses_2014(state) {
        if let Some(item_id) = &cast.item_id {
            command["item_id"] = json!(item_id);
        }
        if let Some(door) = &cast.door_id {
            command["door_id"] = json!(door);
        }
        if cast.door_id.is_some() || (matches!(cast.spell_id.as_str(), "silence" | "daylight" | "dancing-lights") && cast.target_id.as_deref() == Some(actor_id)) {
            if let Some(point) = sk_core::game::actor_position(state, actor_id) {
                command["to"] = json!({"x":point.x, "y":point.y});
                if let Some(fields) = command.as_object_mut() {
                    fields.remove("target_id");
                }
            }
        }
    }
    command
}

/// Своё заклинание и нападение словами в одной заявке: ни одно не
/// перехватывает другое молча, ведущий спрашивает, что сначала. Возвращает
/// текст и id заклинания.
pub fn spell_with_assault_question(cast: &NamedCast) -> (String, String) {
    let name = &cast.name;
    (
        format!("В одной заявке и «{name}», и нападение — что сначала? Напишите одно: сотворить «{name}» или ударить. Броска нет, ячейка не потрачена."),
        cast.spell_id.clone(),
    )
}

/// Отказ правил сотворению вне боя — словами ведущего. Ничего не потрачено:
/// проверка шла до коммита.
pub fn refusal_text(spell_name: &str, code: &str, message: &str) -> String {
    let name = if spell_name.is_empty() { "заклинание".to_string() } else { format!("«{spell_name}»") };
    let reason = match code {
        "MECHANICS_NOT_VERIFIED" | "RULING_REQUIRED" => format!("У заклинания {name} пока нет механики вне боя: сервер не умеет исполнить его эффект."),
        _ => {
            let message = text::replace_first(re!(r"[.!]*$", "u"), text::trim(message), "");
            if message.is_empty() { format!("{name} сейчас не сотворить.") } else { format!("{name} сейчас не сотворить: {}.", lower_first(&message)) }
        }
    };
    format!("{reason} Броска нет, ячейка не потрачена — опишите, чего герой хочет добиться без этого заклинания.")
}

/// Ритуал при открытой проверке героя: сначала бросок, потом десять минут.
pub fn ritual_check_open_text(spell_name: &str) -> String {
    let name = if spell_name.is_empty() { "заклинание".to_string() } else { format!("«{spell_name}»") };
    format!("Ритуал {name} идёт десять минут, а у отряда открыта проверка: сначала бросьте кубик или откажитесь от неё. Броска нет, ячейка не потрачена.")
}

/// Имя героя в именительном падеже; служебный id игроку не показывается.
fn hero_name(state: &Value, id: &str) -> String {
    let hero = state.get("players").and_then(Value::as_array).and_then(|players| players.iter().find(|hero| js::s(hero.get("id")) == id));
    let name = text::trim(&js::s(hero.and_then(|hero| hero.get("character").filter(|value| js::truthy(Some(value))).or(hero.get("name"))))).to_string();
    if name.is_empty() { "Герой".into() } else { name }
}

fn event_type(event: &Value) -> String {
    js::s(event.get("event_type"))
}

/// Снаряжение героя.
fn inventory_of<'a>(state: &'a Value, actor_id: &str) -> &'a [Value] {
    state
        .get("players")
        .and_then(Value::as_array)
        .and_then(|players| players.iter().find(|hero| js::s(hero.get("id")) == actor_id))
        .and_then(|hero| hero.get("inventory"))
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
}

fn item_key(item: &Value) -> String {
    let id = js::s(item.get("id"));
    if id.is_empty() { js::s(item.get("instance_id")) } else { id }
}

fn item_name(item: &Value) -> String {
    let name = text::trim(&js::s(item.get("display_name").filter(|value| js::truthy(Some(value))).or(item.get("name")))).to_string();
    if name.is_empty() { "вещь".into() } else { name }
}

/// В запросе на «Дубинку» первое упоминание — название самого заговора.
/// Без однозначного выбора предмета в руках оставляем вопрос игроку.
fn named_shillelagh_item(action: &str, state: &Value, actor_id: &str) -> Option<String> {
    use sk_rules::combat::weapons::{shillelagh_weapon_for, weapon_catalog_key};
    let target = text::replace_first(re!(r"(?<!\p{L})дубинк\p{L}*(?!\p{L})", "iu"),action," ");
    let staff = text::test(re!(r"(?<!\p{L})посох(?:а|ом|е|у)?(?!\p{L})","iu"),&target);
    let club = text::test(re!(r"(?<!\p{L})дубинк(?:а|у|ой|е|и)(?!\p{L})","iu"),&target);
    let wanted = match (staff,club) {
        (true,false) => "quarterstaff",
        (false,true) => "club",
        _ => return None,
    };
    let mut choices = inventory_of(state,actor_id).iter().filter(|item| {
        js::is_true(item.get("equipped")) && js::safe_int(item.get("quantity"),1) > 0
            && shillelagh_weapon_for(Some(item)).is_some() && weapon_catalog_key(Some(item)) == wanted
    });
    let key = item_key(choices.next()?);
    (!key.is_empty() && choices.next().is_none()).then_some(key)
}

/// Вещь снаряжения, названная в заявке: все слова имени по форме; при
/// нескольких — самое длинное имя.
fn named_inventory_item(action: &str, state: &Value, actor_id: &str) -> Option<String> {
    let folded = text::lower(action).replace('ё', "е");
    let words = text::find_all(re!(r"\p{L}+", "gu"), &folded);
    let mut best: Option<(String, usize)> = None;
    let mut ambiguous = false;
    for item in inventory_of(state, actor_id) {
        let parts: Vec<String> = text::find_all(re!(r"\p{L}{3,}", "gu"), &text::lower(&item_name(item)).replace('ё', "е"));
        if parts.is_empty() || !parts.iter().all(|part| words.iter().any(|word| same_word_form(word, part))) {
            continue;
        }
        if best.as_ref().is_none_or(|(_, length)| parts.len() > *length) {
            best = Some((item_key(item), parts.len()));
            ambiguous = false;
        } else if best.as_ref().is_some_and(|(_,length)| parts.len() == *length) {
            ambiguous = true;
        }
    }
    if ambiguous && sk_core::game::uses_2014(state) {
        return None;
    }
    best.map(|(id, _)| id)
}

/// Ответ до правил, когда заявке не хватает предмета заклинания; `None` —
/// можно творить.
pub fn precheck(cast: &NamedCast, state: &Value, actor_id: &str) -> Option<String> {
    if sk_core::game::uses_2014(state) && matches!(cast.spell_id.as_str(), "thaumaturgy" | "knock") && cast.door_id.is_none() {
        let target = if cast.spell_id == "knock" { "запертую дверь или замок контейнера" } else { "незапертую дверь" };
        return Some(format!("Для «{}» выберите на карте {target}. Если стоите у одной двери, скажите «Творю {} на дверь рядом со мной». Действие и ячейка не потрачены.", cast.name, cast.name));
    }
    if cast.target_detail_required {
        return Some(format!("Кому предназначено заклинание «{}»? Назовите одного героя, укажите «на себя» или выберите цель на карте. Броска нет, ячейка не потрачена.",cast.name));
    }
    if sk_core::game::uses_2014(state) && cast.spell_id == "shillelagh" && cast.item_id.is_none() {
        return Some("На что наложить «Дубинку»? Назовите один боевой посох или дубинку в руке героя. Действие не потрачено.".into());
    }
    if sk_core::game::uses_2014(state) && matches!(cast.spell_id.as_str(), "silence" | "daylight" | "dancing-lights") && cast.target_id.as_deref() != Some(actor_id) {
        return Some(format!("Где создать область «{}»? Выберите клетку на карте или добавьте к заявке «здесь». Ячейка не потрачена.", cast.name));
    }
    if cast.spell_id != "identify" || cast.item_id.is_some() || (sk_core::game::uses_2014(state) && cast.target_id.as_deref() == Some(actor_id)) {
        return None;
    }
    let caster = hero_name(state, actor_id);
    let names: Vec<String> = inventory_of(state, actor_id).iter().map(item_name).take(6).collect();
    Some(if names.is_empty() {
        format!("Для «{}» нужна вещь в руках, а у героя по имени {caster} снаряжение пусто. Броска нет, ячейка не потрачена.", cast.name)
    } else {
        format!("Какую вещь опознаёт {caster}? Назовите её: {}. Броска нет, ячейка не потрачена.", names.join(", "))
    })
}

fn catalog_of(item: &Value) -> Option<&'static Value> {
    sk_items::item_catalog::catalog_item(&js::s(item.get("catalog_id")))
}

fn feet_between(left: (f64, f64), right: (f64, f64)) -> f64 {
    (left.0 - right.0).abs().max((left.1 - right.1).abs()) * 5.0
}

fn hero_point(state: &Value, id: &str) -> Option<(f64, f64)> {
    sk_core::game::actor_position(state, id).map(|point| (point.x as f64, point.y as f64))
}

/// Что чувствует «Обнаружение магии» в 30 футах: магические вещи героев и
/// останки, в которых лежит магия. Только из состояния и каталога.
pub fn magic_nearby(state: &Value, actor_id: &str) -> Vec<String> {
    let Some(origin) = hero_point(state, actor_id) else { return Vec::new() };
    // В 2014 само ощущение магии приходит только заклинателю вместе с
    // комнатой. В общей реплике нельзя перечислять чужие вещи и добычу.
    let personal = sk_core::game::uses_2014(state);
    let mut found = Vec::new();
    for hero in state.get("players").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default() {
        let id = js::s(hero.get("id"));
        if personal && id != actor_id {
            continue;
        }
        if hero_point(state, &id).is_none_or(|point| feet_between(origin, point) > 30.0) {
            continue;
        }
        let items: Vec<String> = inventory_of(state, &id).iter().filter(|item| is_magic_item(item)).map(item_name).collect();
        if !items.is_empty() {
            found.push(format!("{}: {}", hero_name(state, &id), items.join(", ")));
        }
    }
    if personal {
        return found;
    }
    for container in sk_director::loot_containers::loot_containers_in_scene(state, false).unwrap_or_default() {
        let point = (js::number(container.get("x")), js::number(container.get("y")));
        if !point.0.is_finite() || !point.1.is_finite() || feet_between(origin, point) > 30.0 {
            continue;
        }
        if container.get("items").and_then(Value::as_array).is_some_and(|items| items.iter().any(is_magic_item)) {
            let name = text::trim(&js::s(container.get("name"))).to_string();
            found.push(if name.is_empty() { "в останках поблизости — что-то магическое".into() } else { format!("в «{name}» — что-то магическое") });
        }
    }
    found
}

/// Свойства вещи для «Опознания»: имя, редкость, настройка, заряды, описание.
fn identified_properties(item: &Value) -> String {
    let catalog = catalog_of(item);
    let name = item_name(item);
    if !is_magic_item(item) {
        return format!("«{name}» — обычная вещь: магии в ней нет.");
    }
    let mut facts: Vec<String> = Vec::new();
    let rarity = text::trim(&js::s(item.get("rarity").filter(|value| js::truthy(Some(value))).or_else(|| catalog.and_then(|entry| entry.get("rarity"))))).to_string();
    if !rarity.is_empty() {
        facts.push(format!("редкость — {rarity}"));
    }
    let attunement = catalog.and_then(|entry| entry.get("attunement")).and_then(|attunement| attunement.get("required"));
    if js::is_true(attunement) {
        facts.push("нужна настройка".into());
    } else if attunement.is_some() {
        facts.push("настройка не нужна".into());
    }
    match item.get("charges") {
        Some(Value::Object(charges)) if charges.get("current").is_some() => {
            facts.push(format!("зарядов {} из {}", js::s(charges.get("current")), js::s(charges.get("max").or(charges.get("maximum")))));
        }
        Some(number @ Value::Number(_)) => facts.push(format!("зарядов {}", js::s(Some(number)))),
        _ => {}
    }
    let description = text::trim(&js::s(item.get("description").filter(|value| js::truthy(Some(value))).or_else(|| catalog.and_then(|entry| entry.get("description"))))).to_string();
    let mut line = format!("«{name}» — магическая вещь");
    if !facts.is_empty() {
        line.push_str(&format!(": {}", facts.join(", ")));
    }
    line.push('.');
    if !description.is_empty() {
        line.push(' ');
        line.push_str(&text::head(&description, 300));
    }
    line
}

/// Личный ответ одинаков для панели и свободной заявки. При повторе
/// берём свойства из события, даже если герой уже передал вещь другому.
pub fn private_divination(events: &[Value], caster: &str) -> Option<(&'static str, String)> {
    if let Some(notice) = sk_rules::spells::senses::trap_notice(events, caster) {
        return Some(("Поиск ловушек", notice.to_string()));
    }
    let event = events.iter().find(|event|
        event["event_type"] == "SpellCast" && event["actor_id"] == caster && event["visibility"] == "specific_player"
            && event["payload"]["spell_id"] == "identify" && event["payload"]["identification"]["version"] == 1
    )?;
    let report = &event["payload"]["identification"];
    let mut text = match report["subject"].as_str()? {
        "item" => identified_properties(&report["item"]),
        "caster" => {
            let names: Vec<_> = report["spells"].as_array()?.iter().filter_map(Value::as_str).map(|name| format!("«{name}»")).collect();
            if names.is_empty() {
                "Сейчас на вас не действует ни одно распознанное заклинание.".to_string()
            } else {
                format!("На вас действуют следующие чары — {}.", names.join(", "))
            }
        }
        _ => return None,
    };
    if event["payload"]["ritual"] == true {
        text.push_str(" Сотворено ритуалом за 11 минут без расхода ячейки.");
    }
    Some(("Опознание", text))
}

/// Текст ведущего о сотворённом вне боя заклинании — только из
/// зафиксированных событий и состояния после коммита.
pub fn cast_narration(cast: &NamedCast, events: &[Value], state: &Value, actor_id: &str) -> String {
    let caster = hero_name(state, actor_id);
    let cast_event = events.iter().find(|event| event_type(event) == "SpellCast");
    let Some(cast_event) = cast_event else { return String::new() };
    let spell_id = js::s(cast_event.get("payload").and_then(|payload| payload.get("spell_id")));
    let spell_id = if spell_id.is_empty() { cast.spell_id.clone() } else { spell_id };
    let added = |condition: &str| events.iter().find(|event| event_type(event) == "ConditionAdded" && js::s(event.get("payload").and_then(|payload| payload.get("condition"))) == condition);
    let target_of = |event: Option<&Value>| {
        let id = js::s(event.and_then(|event| event.get("target_ids")).and_then(Value::as_array).and_then(|ids| ids.first()));
        if id.is_empty() { caster.clone() } else { hero_name(state, &id) }
    };
    let mut parts = vec![format!("{caster} творит «{}».", cast.name)];
    let active_area = || events.iter().find(|event| event["event_type"] == "SpellAreaCreated" && event["payload"]["effect"]["spell_id"] == spell_id)
        .and_then(|event| event["payload"]["effect"]["effect_id"].as_str())
        .is_some_and(|id| state["mechanics"]["active_effects"].as_array().is_some_and(|effects| effects.iter().any(|effect| effect["effect_id"] == id)));
    let effect = match spell_id.as_str() {
        "silence" if sk_core::game::uses_2014(state) && active_area() => Some("В радиусе 20 футов воцаряется тишина. Здесь нельзя произнести слова заклинания. Сфера держится до 10 минут концентрации.".into()),
        "daylight" if sk_core::game::uses_2014(state) && active_area() => Some("Яркий свет разливается на 60 футов, тусклый — ещё на 60. Он продержится час.".into()),
        "dancing-lights" if sk_core::game::uses_2014(state) && active_area() => Some("Огонёк освещает тусклым светом всё в пределах 10 футов. Он держится до минуты концентрации.".into()),
        "darkvision" if sk_core::game::uses_2014(state) => added("darkvision").map(|event| format!("{} получает тёмное зрение на 60 футов на ближайшие 8 часов.", target_of(Some(event)))),
        "tongues" if sk_core::game::uses_2014(state) => added("tongues").map(|event| format!("В течение часа {} понимает любую слышимую речь и может говорить со всеми, кто знает хотя бы один язык.", target_of(Some(event)))),
        "light" => added("light").map(|event| format!("{} светится ярким светом на 20 футов и тусклым ещё на 20; огонёк держится час по мировым часам.", target_of(Some(event)))),
        "guidance" => added("guidance-d4").map(|event| format!("{} может добавить 1к4 к ближайшей проверке характеристики — пока {caster} держит концентрацию, до минуты.", target_of(Some(event)))),
        "mage-hand" if sk_core::game::uses_2014(state) => added("mage-hand").map(|_| "На минуту появляется призрачная рука. Нажмите на видимую незапертую дверь в пределах 30 футов, чтобы открыть или закрыть её отдельным действием. Перенос вещей пока недоступен.".to_string()),
        "mage-hand" => added("mage-hand").map(|_| format!("Рядом появляется призрачная рука и держится минуту: поднять, открыть или перенести вещь до 10 фунтов в 30 футах. Что сделать рукой, {caster} решает следующей заявкой.")),
        "knock" | "thaumaturgy" if sk_core::game::uses_2014(state) => events.iter()
            .find(|event| event["event_type"] == "DoorStateChanged" && event["payload"]["spell_id"] == spell_id)
            .map(|event| if spell_id == "knock" {
                "Раздаётся громкий стук. Замок отперся, дверь осталась закрыта."
            } else if event["payload"]["state"] == "open" {
                "Дверь распахнулась."
            } else {
                "Дверь захлопнулась."
            }.to_string()),
        "prestidigitation" => Some("Случается мелкое чудо — искры, запах, чистка или подогрев; следа в правилах оно не оставляет.".to_string()),
        "comprehend-languages" => added("comprehend-languages").map(|_| format!("Час по мировым часам {caster} понимает буквальный смысл любой речи и письма.")),
        "see-invisibility" if sk_core::game::uses_2014(state) => added("see-invisibility").map(|_| "В течение часа невидимость существа не мешает видеть его на открытом месте.".to_string()),
        "detect-evil-and-good" | "detect-poison-and-disease" if sk_core::game::uses_2014(state) => added(&spell_id).map(|_| {
            "До 10 минут концентрации заклинатель ощущает присутствие в пределах 30 футов. Подробности видны только ему.".to_string()
        }),
        "detect-magic" => added("detect-magic").map(|_| {
            let found = magic_nearby(state, actor_id);
            if found.is_empty() && sk_core::game::uses_2014(state) {
                "До 10 минут концентрации заклинатель чувствует магию в пределах 30 футов. Личный отчёт меняется при движении.".to_string()
            } else if found.is_empty() {
                "В 30 футах магии нет — ни в вещах отряда, ни в том, что лежит рядом. Чутьё держится до 10 минут, пока не прервётся концентрация.".to_string()
            } else {
                format!("В 30 футах чувствуется магия: {}. Чутьё держится до 10 минут, пока не прервётся концентрация.", found.join("; "))
            }
        }),
        "identify" => cast.item_id.as_ref().and_then(|id| inventory_of(state, actor_id).iter().find(|item| item_key(item) == *id)).map(identified_properties),
        _ => None,
    };
    parts.extend(effect);
    if js::is_true(cast_event.get("payload").and_then(|payload| payload.get("ritual"))) {
        parts.push("Сотворено ритуалом: на 10 минут мирового времени дольше, ячейка не потрачена.".into());
    }
    if events.iter().any(|event| event_type(event) == "ResourceSpent" && js::s(event.get("payload").and_then(|payload| payload.get("resource"))).contains("slot")) {
        parts.push("Потрачена ячейка заклинаний.".into());
    }
    parts.join(" ")
}

fn lower_first(value: &str) -> String {
    let mut chars = value.chars();
    match chars.next() {
        Some(first) => first.to_lowercase().chain(chars).collect(),
        None => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(known: &[&str]) -> Value {
        json!({
            "ruleset_id": "dnd_5e_2014",
            "players": [
                { "id": "mira", "character": "Мира", "characterClass": "wizard", "knownSpellIds": known },
                { "id": "boren", "character": "Борен", "characterClass": "fighter" },
            ],
            "mechanics": { "combat": { "active": false } },
        })
    }

    #[test]
    fn named_spell_with_casting_word_becomes_a_cast() {
        let state = state(&["light", "guidance"]);
        let cast = named_cast_out_of_combat("Зажигаю заклинанием Свет на навершии посоха", &state, "mira").expect("свет");
        assert_eq!(cast.spell_id, "light");
        assert_eq!(cast.target_id, None);
        assert!(named_cast_out_of_combat("зажигаю свет на посохе", &state, "mira").is_some());
    }

    #[test]
    fn without_casting_word_or_in_speech_it_is_not_a_cast() {
        let state = state(&["light"]);
        assert!(named_cast_out_of_combat("При свете лампы читаю письмо", &state, "mira").is_none());
        assert!(named_cast_out_of_combat("Говорю Борену: «Я могу колдовать Свет»", &state, "mira").is_none());
        assert!(named_cast_out_of_combat("Зажигаю заклинанием Свет", &state, "boren").is_none(), "у воина заклинания нет");
        let mut combat = state.clone();
        combat["mechanics"]["combat"]["active"] = Value::Bool(true);
        assert!(named_cast_out_of_combat("Зажигаю заклинанием Свет", &combat, "mira").is_none(), "бой разбирает разбор намерения");
    }

    #[test]
    fn named_hero_is_the_target() {
        let state = state(&["light"]);
        let cast = named_cast_out_of_combat("Накладываю Свет на щит Борена", &state, "mira").expect("свет");
        assert_eq!(cast.target_id.as_deref(), Some("boren"));
        let command = cast_command(&cast, Some(&json!({ "target": "ally" })), "mira");
        assert_eq!(command["target_id"], "boren");
        let own = cast_command(&NamedCast { target_id: None, ..cast.clone() }, Some(&json!({ "target": "ally" })), "mira");
        assert_eq!(own["target_id"], "mira");
        let personal = cast_command(&NamedCast { target_id: None, ..cast }, Some(&json!({ "target": "self" })), "mira");
        assert!(personal.get("target_id").is_none());
    }

    #[test]
    fn refusal_names_the_missing_mechanics() {
        let text = refusal_text("Маскировка", "MECHANICS_NOT_VERIFIED", "Механика заклинания ещё не проверена для авторитетного боя");
        assert!(text.starts_with("У заклинания «Маскировка» пока нет механики вне боя"), "{text}");
        assert!(text.contains("ячейка не потрачена"));
        let slot = refusal_text("Опознание", "INSUFFICIENT_RESOURCE", "Нет доступной ячейки подходящего уровня");
        assert!(slot.starts_with("«Опознание» сейчас не сотворить: нет доступной ячейки подходящего уровня."), "{slot}");
    }

    #[test]
    fn inflected_names_are_recognised_but_not_lookalikes() {
        let state = state(&["mage-hand", "light", "disguise-self"]);
        assert_eq!(named_cast_out_of_combat("Колдую Волшебную руку", &state, "mira").map(|cast| cast.spell_id).as_deref(), Some("mage-hand"));
        assert_eq!(named_cast_out_of_combat("Накладываю Маскировку", &state, "mira").map(|cast| cast.spell_id).as_deref(), Some("disguise-self"));
        assert!(named_cast_out_of_combat("Зажигаю свечу на столе", &state, "mira").is_none(), "«свеча» — не «Свет»");
    }

    #[test]
    fn identify_needs_a_named_item_from_the_inventory() {
        let mut state = state(&["identify"]);
        state["players"][0]["inventory"] = json!([
            { "id": "ring", "catalog_id": "srd_5_2_1:ring-of-protection", "name": "Кольцо защиты", "rarity": "редкий" },
            { "id": "staff", "catalog_id": "srd_5_2_1:quarterstaff", "name": "Боевой посох" },
        ]);
        let unnamed = named_cast_out_of_combat("Творю Опознание", &state, "mira").expect("опознание");
        assert_eq!(unnamed.item_id, None);
        let question = precheck(&unnamed, &state, "mira").expect("вопрос о вещи");
        assert!(question.contains("Кольцо защиты, Боевой посох"), "{question}");
        let personal = named_cast_out_of_combat("Творю Опознание на себе", &state, "mira").expect("опознание на себе");
        assert_eq!(personal.target_id.as_deref(), Some("mira"));
        assert_eq!(precheck(&personal, &state, "mira"), None);
        let ring = named_cast_out_of_combat("Творю Опознание над кольцом защиты", &state, "mira").expect("опознание");
        assert_eq!(ring.item_id.as_deref(), Some("ring"));
        assert_eq!(precheck(&ring, &state, "mira"), None);
        let events = [json!({ "event_type": "SpellCast", "payload": { "spell_id": "identify" } }), json!({ "event_type": "ResourceSpent", "payload": { "resource": "spell_slots_1" } })];
        let text = cast_narration(&ring, &events, &state, "mira");
        assert!(text.contains("«Кольцо защиты» — магическая вещь: редкость — редкий, нужна настройка."), "{text}");
        assert!(text.ends_with("Потрачена ячейка заклинаний."), "{text}");
        let staff = named_cast_out_of_combat("Опознаю заклинанием Опознание боевой посох", &state, "mira").expect("опознание");
        assert!(cast_narration(&staff, &events, &state, "mira").contains("«Боевой посох» — обычная вещь"));
    }

    #[test]
    fn quoted_spell_title_is_not_dialogue_and_only_one_equipped_item_can_be_chosen() {
        let mut state = state(&["shillelagh", "cure-wounds", "identify"]);
        let staff = json!({"id":"staff","catalog_id":"srd_5_2_1:quarterstaff","type":"weapon","name":"Боевой посох","equipped":true});
        state["players"][0]["inventory"] = json!([staff, {"id":"club","catalog_id":"srd_5_2_1:club","type":"weapon","name":"Дубинка","equipped":true}]);
        for phrase in ["Творю Дубинка на боевой посох","Творю заклинание «Дубинка» на свой боевой посох","Колдую „Дубинка“ на посох"] {
            let cast = named_cast_out_of_combat(phrase,&state,"mira").unwrap();
            assert_eq!(cast.spell_id,"shillelagh");
            assert_eq!(cast_command_in_state(&cast,None,"mira",&state)["item_id"],"staff");
        }
        assert!(named_cast_out_of_combat("Говорю: «Творю Дубинку на посох»",&state,"mira").is_none());
        assert!(named_cast_out_of_combat("Творю заклинание «я знаю Дубинку»",&state,"mira").is_none());
        let heal = named_cast_out_of_combat("Лечу Борена заклинанием «Лечение ран»",&state,"mira").unwrap();
        assert_eq!(heal.target_id.as_deref(),Some("boren"));
        let mut duplicate=staff.clone();
        duplicate["id"]=json!("second");
        state["players"][0]["inventory"]=json!([staff,duplicate]);
        let ambiguous = named_cast_out_of_combat("Творю Дубинку на посох",&state,"mira").unwrap();
        assert!(ambiguous.item_id.is_none());
        assert!(precheck(&ambiguous,&state,"mira").is_some());
    }

    #[test]
    fn an_unknown_or_ambiguous_addressee_never_turns_into_the_caster_by_default() {
        let mut state = state(&["cure-wounds","sacred-flame","ray-of-frost","guidance","light","identify"]);
        let missing = [
            "Творю Лечение ран", "Творю заклинание Лечение ран на Boren", "Творю Лечение ран на Вальтера",
            "Творю заклинание «Священное пламя»", "Творю Священное пламя на Вальтера", "Творю «Луч холода»",
            "Накладываю Указание на Вальтера", "Накладываю Указание на себя и Борена",
        ];
        for action in missing {
            let cast = named_cast_out_of_combat(action,&state,"mira").expect("заклинание известно");
            let card = sk_combat_content::combat_spells::canonical_combat_spell_for(Some(&json!(cast.spell_id)),state.get("ruleset_id"));
            assert!(precheck(&cast,&state,"mira").is_some(),"{action}");
            assert!(cast_command_in_state(&cast,card.as_ref(),"mira",&state).get("target_id").is_none(),"{action}");
        }
        for question in ["Творю Лечение ран на Борена?","Творю заклинание Лечение ран на Борена?","Говорю: «Лечу Борена заклинанием Лечение ран»"] {
            assert!(named_cast_out_of_combat(question,&state,"mira").is_none(),"{question}");
        }
        for (action,id) in [("Творю Лечение ран на себя","mira"),("Творю Лечение ран на Борена","boren"),("Творю Священное пламя на себя","mira")] {
            let cast = named_cast_out_of_combat(action,&state,"mira").unwrap();
            assert_eq!(cast.target_id.as_deref(),Some(id),"{action}");
            assert!(precheck(&cast,&state,"mira").is_none(),"{action}");
        }
        let light = named_cast_out_of_combat("Зажигаю заклинанием Свет на навершии посоха",&state,"mira").unwrap();
        assert!(precheck(&light,&state,"mira").is_none());
        state["players"][0]["inventory"] = json!([{"id":"a","name":"Кольцо защиты"},{"id":"b","name":"Кольцо защиты"}]);
        let ring = named_cast_out_of_combat("Творю Опознание над кольцом защиты",&state,"mira").unwrap();
        assert!(precheck(&ring,&state,"mira").is_some());
        state["players"].as_array_mut().unwrap().push(json!({"id":"other","character":"Борен"}));
        let duplicate = named_cast_out_of_combat("Творю Лечение ран на Борена",&state,"mira").unwrap();
        assert!(precheck(&duplicate,&state,"mira").is_some());
    }

    #[test]
    fn detect_magic_does_not_publish_another_heros_items_in_2014() {
        let mut state = state(&["detect-magic"]);
        state["players"][0]["inventory"] = json!([{ "id": "ring", "catalog_id": "srd_5_2_1:ring-of-protection", "name": "Кольцо защиты" }]);
        state["players"][1]["inventory"] = json!([{ "id": "wand", "catalog_id": "srd_5_2_1:wand-of-magic-missiles", "name": "Палочка магических снарядов" }]);
        state["mechanics"]["positions"] = json!({ "mira": { "x": 1, "y": 1 }, "boren": { "x": 4, "y": 1 } });
        assert_eq!(magic_nearby(&state, "mira"), vec!["Мира: Кольцо защиты".to_string()]);
        state["ruleset_id"] = json!("srd_5_2_1");
        assert_eq!(magic_nearby(&state, "mira"), vec!["Мира: Кольцо защиты".to_string(), "Борен: Палочка магических снарядов".to_string()]);
        state["mechanics"]["positions"]["boren"] = json!({ "x": 9, "y": 1 });
        assert_eq!(magic_nearby(&state, "mira"), vec!["Мира: Кольцо защиты".to_string()], "Борен в 40 футах");
    }

    #[test]
    fn ritual_word_with_own_spell_asks_for_a_ritual_cast() {
        let state = state(&["detect-magic", "light"]);
        for phrase in ["Творю ритуалом Обнаружение магии", "Колдую Обнаружение магии как ритуал", "Ритуально творю Обнаружение магии"] {
            let cast = named_cast_out_of_combat(phrase, &state, "mira").unwrap_or_else(|| panic!("{phrase}"));
            assert_eq!(cast.spell_id, "detect-magic", "{phrase}");
            assert!(cast.ritual, "{phrase}");
            assert_eq!(cast_command(&cast, None, "mira")["as_ritual"], json!(true), "{phrase}");
        }
        let plain = named_cast_out_of_combat("Творю Обнаружение магии", &state, "mira").expect("обычное сотворение");
        assert!(!plain.ritual);
        assert!(cast_command(&plain, None, "mira").get("as_ritual").is_none());
        assert!(!named_cast_out_of_combat("Ритуальным ножом зажигаю заклинанием Свет", &state, "mira").expect("свет").ritual, "прилагательное ритуала не просит");
        assert!(named_cast_out_of_combat("Расскажи о ритуале Древа", &state, "mira").is_none());
        assert!(named_cast_out_of_combat("Провожу ритуал у алтаря", &state, "mira").is_none());
        let events = [json!({ "event_type": "SpellCast", "payload": { "spell_id": "detect-magic", "ritual": true } })];
        let cast = named_cast_out_of_combat("Творю ритуалом Обнаружение магии", &state, "mira").expect("ритуал");
        assert!(cast_narration(&cast, &events, &state, "mira").contains("Сотворено ритуалом: на 10 минут мирового времени дольше, ячейка не потрачена."));
    }

    #[test]
    fn ritual_book_spells_are_cast_only_as_rituals() {
        let mut state = state(&[]);
        state["players"][1]["creationBenefits"] = json!({ "ritual_book": { "source": "ritual-caster", "rituals": ["detect-magic"] } });
        assert!(named_cast_out_of_combat("Творю Обнаружение магии", &state, "boren").is_none(), "без ритуала книги нет");
        assert_eq!(named_cast_out_of_combat("Творю ритуалом Обнаружение магии", &state, "boren").map(|cast| cast.spell_id).as_deref(), Some("detect-magic"));
    }
}
