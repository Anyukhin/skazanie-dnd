//! Ответ на вопрос ведущему без модели (план Асстохана, задача 3.6).
//!
//! Модуля JS у этого файла нет: он появился уже на Rust. Вопрос в режиме
//! «Вопрос» (`request_kind: "question"`) раньше шёл только к Хранителю знаний
//! ([`crate::player_request_router::answer_known_lore`]) и к общему разбору
//! судьи; поиск там идёт по словам, а не по названной сущности, о правилах и о
//! листе героя он не знает. Здесь — слой перед прежним ответом:
//!
//! - посторонний вопрос («как запустить роблокс») — короткий ответ, что это
//!   вне игры;
//! - вопрос о своём герое — данные листа: вещи, монеты, хиты, ресурсы;
//! - вопрос о правиле — текст из свода сервера (rule-pack) и карточки действия
//!   героя; правила нет — так и сказано;
//! - вопрос о названной сущности — то, что о ней известно отряду: пролог,
//!   открытые факты, слова собеседников, сцена, публичные профили;
//! - обращение к присутствующему NPC ([`addressed_npc_id`]) — его ведёт
//!   оркестратор тем же социальным путём, что и реплику в режиме действия.
//!
//! Скрытое от игрока сюда не попадает: факты читаются только с видимостью
//! `party`/`public` и после [`sk_memory::world_memory::world_memory_for_viewer`],
//! профили NPC — без `gm_only`. Прежние функции и их эталоны слой не меняет:
//! `None` — вопрос не его, ответ остаётся прежним.

use serde_json::{json, Map, Value};
use sk_core::{js, re, text};

/// Поставщик ответа: тот же, что у Хранителя знаний — ответ личный, только
/// спрашивающему (`narrate.rs`, `private_narration`).
pub const QUESTION_PROVIDER: &str = "AgentWorldkeeper";

const SENTENCE_LIMIT: usize = 320;
const KNOWN_SENTENCES: usize = 3;

// ---------------------------------------------------------------------------
// Приведения
// ---------------------------------------------------------------------------

fn get<'a>(value: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    value?.as_object()?.get(key)
}

fn path<'a>(value: Option<&'a Value>, keys: &[&str]) -> Option<&'a Value> {
    keys.iter().try_fold(value?, |current, key| get(Some(current), key))
}

fn array(value: Option<&Value>) -> &[Value] {
    match value {
        Some(Value::Array(items)) => items,
        _ => &[],
    }
}

fn clean(value: &str, limit: usize) -> String {
    text::head(text::trim(&text::squash_spaces(&text::nfkc(value))), limit)
}

fn clean_v(value: Option<&Value>, limit: usize) -> String {
    clean(&js::s(value), limit)
}

/// Нижний регистр, `ё` → `е`.
fn fold(value: &str) -> String {
    text::lower(value).replace('ё', "е")
}

fn words(value: &str) -> Vec<String> {
    text::find_all(re!(r"\p{L}+", "gu"), value)
}

/// Основа слова для сравнения форм: «Вулканисе» и «Вулканиса» — «вулкани».
fn stem(word: &str) -> String {
    let folded = fold(word);
    let count = folded.chars().count();
    if count <= 4 {
        return folded;
    }
    folded.chars().take((count - 2).max(4)).collect()
}

/// Одно слово в разных формах: «дыханием» и «дыхание», «атаковать» и «атака».
fn same_word(left: &str, right: &str) -> bool {
    let (left, right) = (fold(left), fold(right));
    let (left_len, right_len) = (left.chars().count(), right.chars().count());
    if left_len < 4 || right_len < 4 {
        return left == right;
    }
    let common = left.chars().zip(right.chars()).take_while(|(a, b)| a == b).count();
    common >= 4 && common + 3 >= left_len.min(right_len)
}

/// Законченное предложение с заглавной буквы.
fn sentence(value: &str) -> String {
    let trimmed = text::replace_all(re!(r"[\s.!?…;,:]+$", "u"), &clean(value, SENTENCE_LIMIT), "");
    if trimmed.is_empty() {
        String::new()
    } else {
        format!("{}.", text::capitalize(&trimmed))
    }
}

fn sentences_of(value: &str) -> Vec<String> {
    text::find_all(re!(r"[^.!?…]+[.!?…]*", "gu"), &clean(value, 2_000)).into_iter().map(|part| text::trim(&part).to_string()).filter(|part| part.chars().filter(|ch| ch.is_alphabetic()).count() >= 8).collect()
}

fn reply(narration: String, model: &str) -> Value {
    json!({
        "narration": narration,
        "effects": { "roll": null, "reveal": [], "spawn": [], "objective": null, "grantItems": [], "scene": null, "interaction": null },
        "provider": QUESTION_PROVIDER,
        "model": model,
        "turn_consumed": false,
        "action_kind": "free",
    })
}

/// Запись видна отряду: `party`, `public` или видимость не указана (проекция
/// игрока уже сняла её с видимого).
fn visible_to_party(entry: &Value) -> bool {
    match entry.get("visibility").and_then(Value::as_str) {
        None | Some("") => true,
        Some(visibility) => ["party", "public"].contains(&visibility),
    }
}

fn hero<'a>(state: &'a Value, actor_id: &str) -> Option<&'a Value> {
    array(state.get("players")).iter().find(|player| js::string(player.get("id")) == actor_id)
}

fn hero_name(hero: &Value) -> String {
    let name = clean_v(hero.get("character"), 80);
    if name.is_empty() {
        let fallback = clean_v(hero.get("name"), 80);
        if fallback.is_empty() { "Герой".into() } else { fallback }
    } else {
        name
    }
}

/// Поле листа героя: записанное или вычисленное из героя (`derived::read`).
fn hero_field(state: &Value, hero: &Value, field: &str) -> Value {
    sk_rules::derived::read(Some(state), hero, field).map(|value| (*value).clone()).unwrap_or(Value::Null)
}

// ---------------------------------------------------------------------------
// Обращение к присутствующему
// ---------------------------------------------------------------------------

/// Вопрос начинается обращением к присутствующему собеседнику («Ваше
/// величество, …», «Орен, …»): `id` этого NPC. `visible_state` — проекция
/// игрока с социальным слоем.
pub fn addressed_npc_id(message: &str, visible_state: &Value) -> Option<String> {
    sk_rules::scene_view::addressed_partner_id(message, visible_state)
}

// ---------------------------------------------------------------------------
// Вне игры
// ---------------------------------------------------------------------------

fn off_game_answer(message: &str) -> Option<String> {
    let outside = re!(
        r"(?<![\p{L}\p{M}])(?:роблокс\p{L}*|roblox|майнкрафт\p{L}*|minecraft|фортнайт\p{L}*|fortnite|сквид\s*гейм\p{L}*|squid\s*game|ютуб\p{L}*|youtube|тик\s*ток\p{L}*|tiktok|телеграм\p{L}*|дискорд\p{L}*|discord|steam|виндовс\p{L}*|windows|айфон\p{L}*|iphone|андроид\p{L}*|android|компьютер\p{L}*|ноутбук\p{L}*|смартфон\p{L}*|python|javascript|chatgpt|чатгпт|нейросет\p{L}*|домашн\p{L}*\s+задани\p{L}*|аккаунт\p{L}*|логин\p{L}*|wi-?fi|вай-?фай)(?![\p{L}\p{M}])",
        "iu"
    );
    text::test(outside, message).then(|| "Это вопрос не об игре, и ведущий «Сказания» на него не ответит: здесь спрашивают о мире, о своём герое и о правилах. Вопрос ничего не расходует.".to_string())
}

// ---------------------------------------------------------------------------
// Лист героя
// ---------------------------------------------------------------------------

fn about_self(message: &str) -> bool {
    text::test(re!(r"(?<![\p{L}\p{M}])(?:у\s+меня|мо(?:й|я|[её]|и|его|ей|ему|ём|их)|мне|при\s+мне|я\s+несу|у\s+нас)(?![\p{L}\p{M}])", "iu"), message)
}

fn resource_label(key: &str, cards: &[Value]) -> Option<String> {
    if let Some(level) = key.strip_prefix("spell_slots_") {
        return Some(format!("ячейки {level}-го круга"));
    }
    if let Some(card) = cards.iter().find(|card| js::string(card.get("resource")) == key) {
        let name = clean_v(card.get("name"), 60);
        if !name.is_empty() {
            return Some(format!("«{name}»"));
        }
    }
    let known = [
        ("second_wind", "«Второе дыхание»"),
        ("action_surge", "«Всплеск действий»"),
        ("sorcery_points", "единицы чародейства"),
        ("ki", "ки"),
        ("rage", "ярость"),
        ("bardic_inspiration", "«Вдохновение барда»"),
        ("channel_divinity", "«Божественный канал»"),
        ("lay_on_hands", "«Наложение рук»"),
        ("wild_shape", "«Дикий облик»"),
    ];
    known.iter().find(|(id, _)| *id == key).map(|(_, label)| label.to_string())
}

fn resources_line(state: &Value, actor_id: &str, cards: &[Value]) -> Option<String> {
    let pools = path(Some(state), &["mechanics", "resources", actor_id])?.as_object()?;
    let parts: Vec<String> = pools
        .iter()
        .filter_map(|(key, pool)| {
            let label = resource_label(key, cards)?;
            let max = pool.get("max").and_then(Value::as_i64).unwrap_or(0);
            (max > 0).then(|| format!("{label} {} из {max}", pool.get("current").and_then(Value::as_i64).unwrap_or(0)))
        })
        .collect();
    (!parts.is_empty()).then(|| format!("Ресурсы: {}.", parts.join(", ")))
}

fn coins_line(hero: &Value) -> String {
    let currency = hero.get("currency");
    let parts: Vec<String> = [("platinum", "пм"), ("gold", "зм"), ("silver", "см"), ("copper", "мм")]
        .iter()
        .filter_map(|(key, label)| {
            let amount = get(currency, key).and_then(Value::as_i64).unwrap_or(0);
            (amount > 0).then(|| format!("{amount} {label}"))
        })
        .collect();
    if parts.is_empty() { "Монет нет.".into() } else { format!("Монеты: {}.", parts.join(", ")) }
}

fn hero_sheet_answer(message: &str, state: &Value, actor_id: &str) -> Option<String> {
    if !about_self(message) && !text::test(re!(r"(?<![\p{L}\p{M}])инвентар\p{L}*", "iu"), message) {
        return None;
    }
    let hero = hero(state, actor_id)?;
    let cards: Vec<Value> = array(Some(&hero_field(state, hero, "combatActions"))).to_vec();
    let asks_inventory = text::test(re!(r"(?<![\p{L}\p{M}])(?:инвентар\p{L}*|снаряжени\p{L}*|рюкзак\p{L}*|сумк\p{L}*|вещ(?:и|ей|ах)|несу|при\s+мне|с\s+собой)(?![\p{L}\p{M}])", "iu"), message);
    let asks_coins = text::test(re!(r"(?<![\p{L}\p{M}])(?:золот\p{L}*|монет\p{L}*|деньг\p{L}*|денег|серебр\p{L}*)(?![\p{L}\p{M}])", "iu"), message);
    let asks_health = text::test(re!(r"(?<![\p{L}\p{M}])(?:хит\p{L}*|здоровь\p{L}*|оз|жизн\p{L}*)(?![\p{L}\p{M}])", "iu"), message);
    let asks_resources = text::test(re!(r"(?<![\p{L}\p{M}])(?:яче(?:йк|ек)\p{L}*|ресурс\p{L}*|заряд\p{L}*)(?![\p{L}\p{M}])", "iu"), message);
    let asks_armor = text::test(re!(r"(?<![\p{L}\p{M}])(?:класс\p{L}*\s+доспех\p{L}*|кд)(?![\p{L}\p{M}])", "iu"), message);
    let asks_abilities = text::test(re!(r"(?<![\p{L}\p{M}])(?:умени\p{L}*|способност\p{L}*|при[её]м\p{L}*|заклинани\p{L}*|что\s+я\s+умею)(?![\p{L}\p{M}])", "iu"), message)
        && text::test(re!(r"(?<![\p{L}\p{M}])(?:какие|какой|что|список|перечисл\p{L}*)(?![\p{L}\p{M}])", "iu"), message);
    let mut parts: Vec<String> = Vec::new();
    if asks_inventory {
        let items: Vec<&Value> = array(hero.get("inventory")).iter().filter(|item| !clean_v(item.get("name"), 80).is_empty()).collect();
        // «Сколько детей у меня в инвентаре»: названного среди вещей нет — так и сказать.
        if let Some(asked) = text::capture(re!(r"(?<![\p{L}\p{M}])сколько\s+(\p{L}{3,})", "iu"), message, 1) {
            let skip = ["у", "меня", "всего", "там", "сейчас", "вещей", "предметов"];
            let present = items.iter().any(|item| words(&js::s(item.get("name"))).iter().any(|word| same_word(word, &asked)));
            if !skip.contains(&fold(&asked).as_str()) && !present {
                parts.push(format!("«{}» в инвентаре нет.", fold(&asked)));
            }
        }
        if items.is_empty() {
            parts.push("Инвентарь пуст.".into());
        } else {
            let listed: Vec<String> = items
                .iter()
                .take(20)
                .map(|item| {
                    let quantity = item.get("quantity").and_then(Value::as_i64).unwrap_or(1);
                    let equipped = if js::is_true(item.get("equipped")) { " (экипировано)" } else { "" };
                    let count = if quantity > 1 { format!(" ×{quantity}") } else { String::new() };
                    format!("{}{count}{equipped}", clean_v(item.get("name"), 80))
                })
                .collect();
            parts.push(format!("В инвентаре: {}.", listed.join("; ")));
        }
        parts.push(coins_line(hero));
        let load = hero_field(state, hero, "inventoryLoad");
        if let (Some(weight), Some(capacity)) = (load.get("weight").and_then(Value::as_f64), load.get("capacity").and_then(Value::as_f64)) {
            parts.push(format!("Груз: {} из {} фунтов.", js::f64_string(weight), js::f64_string(capacity)));
        }
    } else if asks_coins {
        parts.push(coins_line(hero));
    }
    let sheet = hero_field(state, hero, "characterSheet");
    if asks_health {
        let hp = hero.get("hp").and_then(Value::as_i64).unwrap_or(0);
        let max = hero.get("maxHp").and_then(Value::as_i64).unwrap_or(hp);
        let temporary = path(Some(state), &["mechanics", "temporary_hp", actor_id]).and_then(Value::as_i64).filter(|value| *value > 0);
        parts.push(format!("Хиты: {hp} из {max}{}.", temporary.map(|value| format!(", временных {value}")).unwrap_or_default()));
    }
    if asks_armor {
        let armor = path(Some(&sheet), &["armor_class", "value"]).and_then(Value::as_i64).or_else(|| hero.get("armor").and_then(Value::as_i64));
        if let Some(armor) = armor {
            parts.push(format!("Класс доспеха: {armor}."));
        }
    }
    if asks_resources {
        parts.push(resources_line(state, actor_id, &cards).unwrap_or_else(|| "Ресурсов, которые тратятся и восстанавливаются отдыхом, на листе нет.".into()));
        if text::test(re!(r"яче(?:йк|ек)", "iu"), message) && !path(Some(state), &["mechanics", "resources", actor_id]).and_then(Value::as_object).is_some_and(|pools| pools.keys().any(|key| key.starts_with("spell_slots_"))) {
            parts.push("Ячеек заклинаний на листе нет.".into());
        }
    }
    if asks_abilities && !asks_inventory {
        let own: Vec<String> = cards.iter().filter(|card| js::string(card.get("category")) == "class").map(|card| clean_v(card.get("name"), 60)).filter(|label| !label.is_empty()).collect();
        let spells: Vec<String> = array(Some(&hero_field(state, hero, "combatSpells"))).iter().map(|spell| clean_v(spell.get("name"), 60)).filter(|label| !label.is_empty()).take(16).collect();
        if !own.is_empty() {
            parts.push(format!("Умения класса: {}.", own.join(", ")));
        }
        parts.push(if spells.is_empty() { "Заклинаний нет.".into() } else { format!("Заклинания: {}.", spells.join(", ")) });
        parts.push("Как работает любое из них — спросите по названию.".into());
    }
    (!parts.is_empty()).then(|| parts.join(" "))
}

// ---------------------------------------------------------------------------
// Правила
// ---------------------------------------------------------------------------

/// Прямой вопрос о правиле: «как работает», «по правилам», «в этой игре».
fn explicit_rule_question(message: &str) -> bool {
    text::test(
        re!(r"(?<![\p{L}\p{M}])(?:как\s+(?:работа\p{L}*|действу\p{L}*|устроен\p{L}*|применя\p{L}*|счита\p{L}*|пользоваться|использовать)|правил\p{L}*|в\s+этой\s+игре|что\s+(?:умеет|делает|да[её]т)|сколько\s+раз)(?![\p{L}\p{M}])", "iu"),
        message,
    )
}

/// Вопрос «можно ли / могу ли» со словом из словаря механики.
fn mechanical_hypothetical(message: &str) -> bool {
    text::test(re!(r"(?<![\p{L}\p{M}])(?:можно\s+ли|могу\s+ли|может\s+ли|могут\s+ли|разреш\p{L}*\s+ли|получится\s+ли|что\s+такое)(?![\p{L}\p{M}])", "iu"), message)
        && text::test(
            re!(r"(?:атак|захват|схват|толч|толкн|бонусн|реакци|заклинан|яче(?:йк|ек)|спасброс|инициатив|преимуществ|помех|крит|урон|лечен|вылеч|исцел|хит|отдых|концентрац|состояни|внезапн|плаван|удушь|истощ|дважды|трижды|за\s+ход|класс\s+доспех|проверк|d20|к20)", "iu"),
            message,
        )
}

/// Сервер ищет правило в своде: вопрос о правиле или о механике.
pub fn wants_rule_search(message: &str) -> bool {
    explicit_rule_question(message) || mechanical_hypothetical(message)
}

/// Слова вопроса без служебных.
fn question_words(message: &str) -> Vec<String> {
    const STOP: [&str; 30] = [
        "можно", "могу", "может", "могут", "этой", "этом", "игре", "работает", "работают", "действует", "только", "меня", "своим", "своей", "своё", "свое", "если", "чтобы", "какой", "какая", "какие", "когда", "сколько", "почему", "зачем", "тогда", "через", "больного", "уровне", "правила",
    ];
    words(message).into_iter().filter(|word| word.chars().count() >= 4).filter(|word| !STOP.contains(&fold(word).as_str())).collect()
}

/// Карточки героя (действия класса, общие действия, заклинания), названные в
/// вопросе; сначала — карточки класса.
fn matched_cards(message: &str, state: &Value, actor_id: &str) -> Vec<Value> {
    let Some(hero) = hero(state, actor_id) else { return Vec::new() };
    let asked = question_words(message);
    let mut cards: Vec<Value> = array(Some(&hero_field(state, hero, "combatActions"))).to_vec();
    cards.extend(array(Some(&hero_field(state, hero, "combatSpells"))).iter().cloned());
    let mut scored: Vec<(i64, usize, Value)> = cards
        .into_iter()
        .enumerate()
        .filter_map(|(index, card)| {
            let name_words: Vec<String> = words(&js::s(card.get("name"))).into_iter().filter(|word| word.chars().count() >= 4).collect();
            if name_words.is_empty() {
                return None;
            }
            let name_hits = name_words.iter().filter(|word| asked.iter().any(|candidate| same_word(word, candidate))).count();
            if name_hits == 0 {
                return None;
            }
            let description_words = words(&js::s(card.get("description")));
            let description_hits = asked.iter().filter(|candidate| description_words.iter().any(|word| same_word(word, candidate))).count();
            let whole = name_hits == name_words.len();
            let score = (name_hits * 2 + description_hits) as i64;
            (whole || score >= 3).then(|| (score + if js::string(card.get("category")) == "class" { 1 } else { 0 }, index, card))
        })
        .collect();
    scored.sort_by(|left, right| right.0.cmp(&left.0).then(left.1.cmp(&right.1)));
    scored.into_iter().take(2).map(|(_, _, card)| card).collect()
}

fn action_type_label(value: &str) -> &'static str {
    match value {
        "action" => "действие",
        "bonus_action" => "бонусное действие",
        "reaction" => "реакция",
        "free" => "без затраты действия",
        _ => "",
    }
}

fn card_line(card: &Value, state: &Value, actor_id: &str) -> String {
    let name = clean_v(card.get("name"), 80);
    let mut tags: Vec<String> = Vec::new();
    let kind = action_type_label(&js::string(card.get("actionType")));
    if !kind.is_empty() {
        tags.push(kind.into());
    }
    match js::string(card.get("target")).as_str() {
        "self" => tags.push("только на себя".into()),
        "ally" => tags.push("на союзника".into()),
        "enemy" => tags.push("на противника".into()),
        _ => {}
    }
    let level = card.get("level").and_then(Value::as_i64);
    if let Some(level) = level.filter(|level| *level > 0) {
        tags.push(format!("заклинание {level}-го круга"));
    }
    let description = sentence(&js::s(card.get("description")));
    let resource = js::string(card.get("resource"));
    let pool = (!resource.is_empty()).then(|| path(Some(state), &["mechanics", "resources", actor_id, &resource])).flatten();
    let uses = pool.and_then(|pool| Some((pool.get("current")?.as_i64()?, pool.get("max")?.as_i64()?))).map(|(current, max)| format!(" Осталось {current} из {max}, восстанавливается отдыхом.")).unwrap_or_default();
    let support = match js::string(card.get("mechanicsSupport")).as_str() {
        "partial" => " Сервер исполняет его частично.",
        "heuristic" | "ruling-only" => " Механики у сервера для него пока нет.",
        _ => "",
    };
    let tags = if tags.is_empty() { String::new() } else { format!(" ({})", tags.join(", ")) };
    format!("«{name}»{tags}: {description}{uses}{support}")
}

/// Правила свода, которые подходят к вопросу: совпало название или синоним.
fn matched_rules(retrieved: Option<&Value>) -> Vec<&Value> {
    let results = array(get(retrieved, "results"));
    let mut picked: Vec<&Value> = results.iter().filter(|result| !array(result.get("matched_aliases")).is_empty()).take(2).collect();
    if picked.is_empty() {
        picked = results.iter().filter(|result| result.get("score").and_then(Value::as_f64).is_some_and(|score| score >= 0.3) && !array(result.get("matched_terms")).is_empty()).take(1).collect();
    }
    picked.into_iter().filter(|result| !clean_v(result.get("text_ru"), 40).is_empty()).collect()
}

fn rule_answer(message: &str, state: &Value, actor_id: &str, retrieved: Option<&Value>) -> Option<String> {
    let explicit = explicit_rule_question(message);
    if !explicit && !mechanical_hypothetical(message) {
        return None;
    }
    let cards = matched_cards(message, state, actor_id);
    let rules = matched_rules(retrieved);
    let mut parts: Vec<String> = Vec::new();
    // Названное умение героя отвечает первым: «Второе дыхание» — это его
    // карточка, а не общее правило лечения.
    let class_card = cards.first().is_some_and(|card| js::string(card.get("category")) == "class" || card.get("level").is_some());
    if class_card {
        parts.extend(cards.iter().map(|card| card_line(card, state, actor_id)));
    }
    // Рядом с умением героя правило свода — только то, что названо в вопросе.
    let asked = question_words(message);
    let named = |rule: &&&Value| words(&js::s(rule.get("title_ru"))).iter().any(|word| word.chars().count() >= 4 && asked.iter().any(|candidate| same_word(word, candidate)));
    for rule in rules.iter().filter(|rule| !class_card || named(rule)).take(if class_card { 1 } else { 2 }) {
        let title = clean_v(rule.get("title_ru"), 120);
        let body = text::replace_all(re!(r"[\s.!?…;,:]+$", "u"), &clean_v(rule.get("text_ru"), 1_200), "");
        parts.push(format!("Правило «{title}»: {body}."));
    }
    if !class_card && !cards.is_empty() {
        parts.push(format!("На листе героя: {}", cards.iter().map(|card| card_line(card, state, actor_id)).collect::<Vec<_>>().join(" ")));
    }
    if parts.is_empty() {
        if !explicit || text::test(re!(r"^(?:а\s+)?что\s+такое", "iu"), message) {
            return None;
        }
        return Some("В своде правил сервера этого правила нет, и ведущий не станет его придумывать. Если речь о действии героя, опишите его заявкой — сервер скажет, нужна ли проверка. Вопрос ничего не расходует.".into());
    }
    Some(parts.join(" "))
}

// ---------------------------------------------------------------------------
// Движение и мир
// ---------------------------------------------------------------------------

fn movement_answer(message: &str, state: &Value, actor_id: &str) -> Option<String> {
    if !text::test(re!(r"(?<![\p{L}\p{M}])почему\s+(?:я|мы|он|она|герой)?\s*(?:не\s+мо\p{L}+|нельзя)\s+(?:дальше\s+)?(?:пройти|идти|пойти|уйти|двигаться|подойти|переместиться|ходить)", "iu"), message) {
        return None;
    }
    let hero = hero(state, actor_id);
    let name = hero.map(hero_name).unwrap_or_else(|| "Герой".into());
    if js::is_true(path(Some(state), &["mechanics", "combat", "active"])) {
        let speed = hero.map(|hero| hero_field(state, hero, "characterSheet")).and_then(|sheet| path(Some(&sheet), &["speed", "value"]).and_then(Value::as_i64)).unwrap_or(30);
        return Some(format!("Идёт бой: за свой ход {name} проходит не больше своей скорости — {speed} футов, и только в свой ход. «Рывок» добавляет ещё столько же. Стены, мебель и занятые клетки путь не пропускают."));
    }
    let objective = sentence(&clean_v(path(Some(state), &["scene", "objective"]), 300));
    let place = clean_v(path(Some(state), &["scene", "location"]), 120);
    let mut parts = vec!["Сейчас не бой: по карте места можно ходить свободно. Если путь не прокладывается, клетку закрывает стена, предмет или запертая дверь — выберите свободную.".to_string()];
    parts.push(format!("Чтобы уйти дальше{}, назовите место, куда идёт отряд: уход решает отряд вместе.", if place.is_empty() { String::new() } else { format!(" из места «{place}»") }));
    if !objective.is_empty() {
        parts.push(format!("Текущая задача: {objective}"));
    }
    Some(parts.join(" "))
}

fn world_answer(message: &str, state: &Value) -> Option<String> {
    if !text::test(re!(r"(?<![\p{L}\p{M}])(?:что\s+(?:это\s+)?за\s+мир|(?:о|об|про)\s+(?:этом\s+)?мир\p{L}*|какой\s+(?:это\s+)?мир|что\s+за\s+(?:вселенн|сеттинг)\p{L}*)", "iu"), message) {
        return None;
    }
    let concept = state.get("campaignConcept");
    let premise = sentence(&clean_v(get(concept, "premise"), 600));
    if premise.is_empty() {
        return None;
    }
    let mut parts = vec![premise];
    let era = clean_v(get(concept, "era"), 200);
    if !era.is_empty() {
        parts.push(format!("Время: {}", sentence(&era).to_lowercase_first()));
    }
    let boundaries = sentence(&clean_v(get(concept, "boundaries"), 500));
    if !boundaries.is_empty() {
        parts.push(boundaries);
    }
    Some(parts.join(" "))
}

trait LowerFirst {
    fn to_lowercase_first(&self) -> String;
}

impl LowerFirst for String {
    fn to_lowercase_first(&self) -> String {
        let mut chars = self.chars();
        match chars.next() {
            Some(first) => first.to_lowercase().chain(chars).collect(),
            None => String::new(),
        }
    }
}

// ---------------------------------------------------------------------------
// Названная сущность
// ---------------------------------------------------------------------------

/// Тема вопроса о знании: «что мы знаем о Вулканисе» → «Вулканисе».
fn knowledge_topic(message: &str) -> Option<String> {
    // Устное свидетельство о пропуске в игре. Вопросы об аккаунтах и
    // устройствах уже отсеяны в off_game_answer.
    if let Some(topic) = text::capture(re!(r"^како(?:й|е)\s+(пароль|кодовое\s+слово)\s+(?:назвал|сказал|сообщил|передал|произн[её]с)\p{L}*(?!\p{L})", "iu"), text::trim(message), 1) {
        return Some(topic);
    }
    let knows = re!(r"(?<![\p{L}\p{M}])(?:зна\p{L}*|узнал[аи]?|известн\p{L}*|слышал\p{L}*|слыхал\p{L}*|помн\p{L}*|расскаж\p{L}*|поведа\p{L}*|напомн\p{L}*|говорят|говорили)(?![\p{L}\p{M}])", "iu");
    if text::test(knows, message) {
        if let Some(topic) = text::capture(re!(r"(?<![\p{L}\p{M}])(?:о|об|обо|про)\s+([^?!.;]+)", "iu"), message, 1) {
            return Some(topic);
        }
    }
    text::capture(re!(r"^(?:а\s+|и\s+|ну\s+)?(?:кто\s+(?:так(?:ой|ая|ие)|это)|что\s+(?:такое|это\s+за|за))\s+([^?!.;]+)", "iu"), text::trim(message), 1)
}

struct Topic {
    /// Основы, которые обязаны встретиться (имена собственные, иначе все слова).
    keys: Vec<String>,
    /// Прочие слова темы — только для порядка.
    extra: Vec<String>,
}

fn topic_of(raw: &str, hero: Option<&str>) -> Option<Topic> {
    const STOP: [&str; 24] = [
        "этом", "этой", "этого", "него", "нему", "ним", "них", "всем", "всём", "тех", "себе", "себя", "вообще", "сейчас", "здесь", "такое", "такой", "такая", "который", "которая", "нашем", "наших", "всех", "чего",
    ];
    let hero_stem = hero.map(stem);
    let significant: Vec<String> = words(raw).into_iter().filter(|word| word.chars().count() >= 4 && !STOP.contains(&fold(word).as_str())).filter(|word| Some(stem(word)) != hero_stem).collect();
    if significant.is_empty() {
        return None;
    }
    let proper: Vec<String> = significant.iter().filter(|word| word.chars().next().is_some_and(char::is_uppercase)).map(|word| stem(word)).collect();
    let all: Vec<String> = significant.iter().map(|word| stem(word)).collect();
    Some(if proper.is_empty() { Topic { keys: all, extra: Vec::new() } } else { Topic { extra: all.into_iter().filter(|word| !proper.contains(word)).collect(), keys: proper } })
}

fn score(line: &str, topic: &Topic) -> usize {
    let folded = fold(line);
    let keys = topic.keys.iter().filter(|key| folded.contains(key.as_str())).count();
    if keys == 0 {
        return 0;
    }
    keys * 3 + topic.extra.iter().filter(|word| folded.contains(word.as_str())).count()
}

/// Что известно отряду: строки из видимого — по порядку надёжности.
fn push(lines: &mut Vec<String>, value: &str) {
    lines.extend(sentences_of(value));
}

fn known_lines(state: &Value, viewer: Option<&Value>, actor_id: &str, message: &str) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    if let Some(hero) = hero(state, actor_id) {
        push(&mut lines, &js::s(hero.get("backstory")));
    }
    let memory = state.get("worldMemory").unwrap_or(&Value::Null);
    let visible = match viewer {
        Some(viewer) => sk_memory::world_memory::world_memory_for_viewer(memory, viewer),
        None => memory.clone(),
    };
    let facts: Vec<&Value> = array(visible.get("facts"))
        .iter()
        .filter(|fact| visible_to_party(fact) && js::string(fact.get("status")) != "superseded")
        .filter(|fact| !["gm_secret", "gm_only"].contains(&js::string(fact.get("predicate")).as_str()))
        .collect();
    // Пролог сцены и находки — первыми: это то, что отряд видел сам.
    for fact in facts.iter().filter(|fact| ["opening_narration", "discovery"].contains(&js::string(fact.get("predicate")).as_str())) {
        push(&mut lines, &js::s(fact.get("summary")));
    }
    for fact in facts.iter().filter(|fact| !["opening_narration", "discovery"].contains(&js::string(fact.get("predicate")).as_str())) {
        let summary = js::s(fact.get("summary"));
        let text_value = if summary.is_empty() { js::s(fact.get("object")) } else { summary };
        push(&mut lines, &text_value);
    }
    // Личное знание героя (книга знаний): то, что прежний Хранитель знаний
    // отдавал спросившему той же выборкой. Отряду такие факты не видны.
    if let Some(viewer) = viewer {
        let mut retrieve = Map::new();
        retrieve.insert("viewer".into(), viewer.clone());
        retrieve.insert("query".into(), json!(message));
        if let Some(minutes) = path(Some(state), &["mechanics", "world_time", "elapsed_minutes"]) {
            retrieve.insert("atMinutes".into(), minutes.clone());
        }
        for fact in sk_memory::world_memory::retrieve_known_world_memory(memory, &Value::Object(retrieve)) {
            if visible_to_party(&fact) || ["opening_narration", "discovery"].contains(&js::string(fact.get("predicate")).as_str()) {
                continue;
            }
            let summary = js::s(fact.get("summary"));
            let text_value = if summary.is_empty() { js::s(fact.get("object")) } else { summary };
            push(&mut lines, &text_value);
        }
    }
    let names: Map<String, Value> = array(path(Some(state), &["social", "npcs"])).iter().map(|npc| (js::string(npc.get("id")), json!(clean_v(npc.get("name"), 80)))).collect();
    for entry in array(path(Some(state), &["social", "conversations"])) {
        let mine = js::string(entry.get("visibility")) == "party" || js::string(entry.get("hero_id")) == actor_id;
        let who = js::s(names.get(&js::string(entry.get("npc_id"))));
        if !mine || who.is_empty() {
            continue;
        }
        for line in sentences_of(&js::s(entry.get("npc_reply"))) {
            lines.push(format!("{who} говорил: «{}».", text::replace_all(re!(r"[.!?…«»]+", "gu"), &line, "")));
        }
    }
    let scene = state.get("scene");
    // Название сцены — не сведение: «Что мы знаем о воротах?» в сцене «Старые
    // ворота» отвечало бы «Что об этом известно: Старые ворота.»
    push(&mut lines, &js::s(get(scene, "objective")));
    let adventure = state.get("adventure");
    push(&mut lines, &js::s(get(adventure, "currentHook")));
    for thread in array(get(adventure, "unresolvedThreads")) {
        push(&mut lines, &js::s(Some(thread)));
    }
    push(&mut lines, &js::s(path(Some(state), &["campaignConcept", "premise"])));
    for entity in array(visible.get("entities")).iter().filter(|entity| visible_to_party(entity)) {
        let name = clean_v(entity.get("name"), 80);
        let summary = clean_v(entity.get("summary"), 400);
        if !name.is_empty() && !summary.is_empty() {
            lines.push(format!("{name} — {}", sentence(&summary)));
        }
    }
    for npc in array(path(Some(state), &["social", "npcs"])).iter().filter(|npc| visible_to_party(npc)) {
        let name = clean_v(npc.get("name"), 80);
        let role = clean_v(npc.get("role"), 120);
        if name.is_empty() {
            continue;
        }
        let summary = sentence(&clean_v(npc.get("public_summary"), 400));
        lines.push(format!("{name}{}.{}", if role.is_empty() { String::new() } else { format!(" — {role}") }, if summary.is_empty() { String::new() } else { format!(" {summary}") }));
    }
    lines
}

/// Кого из присутствующих можно спросить: сначала тех, чей профиль касается темы.
fn present_leads(state: &Value, topic: &Topic) -> Vec<String> {
    let mut present: Vec<(usize, usize, String)> = sk_rules::scene_view::question_leads(state)
        .into_iter()
        .enumerate()
        .filter_map(|(index, npc)| {
            let name = clean_v(npc.get("name"), 80);
            let role = clean_v(npc.get("role"), 80);
            if name.is_empty() || role.is_empty() {
                return None;
            }
            let relevance = score(&format!("{name} {role} {}", js::s(npc.get("public_summary"))), topic);
            Some((relevance, index, format!("{name} ({role})")))
        })
        .collect();
    present.sort_by(|left, right| right.0.cmp(&left.0).then(left.1.cmp(&right.1)));
    let topical: Vec<String> = present.iter().filter(|entry| entry.0 > 0).map(|entry| entry.2.clone()).take(2).collect();
    if topical.is_empty() { present.into_iter().take(2).map(|entry| entry.2).collect() } else { topical }
}

/// Слова из видимого пролога. Содержание донесений можно вспомнить в пути,
/// а вопрос о стоящем у карты относится только к месту действия.
pub fn opening_detail(message: &str, visible_state: &Value) -> Option<String> {
    let question = fold(&clean(message, 400));
    let by_map = text::test(re!(r"^кто\s+стоит\s+(?:у карты|над картой|возле карты|рядом с картой)[?!.]*$", "u"), &question);
    let reports = re!(r"^(?:(?:напомни(?:те)?|вспоминаю|припоминаю)[,:]?\s+)?что (?:было |сказано |написано )?в (?:трех |3 )?донесениях[?!.]*$", "u");
    if !by_map && !text::test(reports, &question) {
        return None;
    }
    let memory = visible_state.get("worldMemory")?;
    let location = visible_state.get("scene")?.get("location")?.as_str()?;
    for fact in array(memory.get("facts")) {
        if fact["predicate"] != "opening_narration" || fact["status"] != "active" || !visible_to_party(fact) {
            continue;
        }
        if by_map && !array(memory.get("entities")).iter().any(|entity| {
            entity["kind"] == "location" && entity["name"] == location && entity["id"].is_string() && entity["id"] == fact["subject_id"] && visible_to_party(entity)
        }) {
            continue;
        }
        for line in sentences_of(&js::s(fact.get("summary"))) {
            let matched = if by_map {
                text::test(re!(r"(?<![\p{L}\p{M}])стоит (?:над картой|у карты|возле карты|рядом с картой)(?![\p{L}\p{M}])", "iu"), &line)
            } else {
                text::test(re!(r"(?<![\p{L}\p{M}\d])(?:три|3) донесения\s*:", "iu"), &line)
            };
            if matched {
                return Some(format!("Вы вспоминаете начало встречи. «{line}»"));
            }
        }
    }
    None
}

fn entity_answer(message: &str, state: &Value, viewer: Option<&Value>, actor_id: &str) -> Option<(String, &'static str)> {
    let raw = knowledge_topic(message)?;
    let hero = hero(state, actor_id).map(hero_name);
    let topic = topic_of(&raw, hero.as_deref())?;
    let mut ranked: Vec<(usize, usize, String)> = known_lines(state, viewer, actor_id, message).into_iter().enumerate().map(|(index, line)| (score(&line, &topic), index, line)).filter(|entry| entry.0 > 0).collect();
    ranked.sort_by(|left, right| right.0.cmp(&left.0).then(left.1.cmp(&right.1)));
    let mut picked: Vec<String> = Vec::new();
    for (_, _, line) in ranked {
        let folded = fold(&line);
        if picked.iter().any(|other| {
            let other = fold(other);
            other.contains(&folded) || folded.contains(&other)
        }) {
            continue;
        }
        picked.push(sentence(&line));
        if picked.len() >= KNOWN_SENTENCES {
            break;
        }
    }
    let leads = present_leads(state, &topic);
    if picked.is_empty() {
        let narration = if leads.is_empty() { "Об этом отряд пока ничего не знает, и спросить здесь некого.".to_string() } else { format!("Об этом отряд пока ничего не знает; спросить можно: {}.", leads.join(", ")) };
        return Some((narration, "unknown-entity"));
    }
    let lead = if leads.is_empty() { String::new() } else { format!(" Подробнее могут знать: {}.", leads.join(", ")) };
    Some((format!("Что об этом известно: {}{lead}", picked.join(" ")), "known-entity"))
}

// ---------------------------------------------------------------------------
// Вход
// ---------------------------------------------------------------------------

/// Ответ с замыслом кампании для агентов — как у прежнего Хранителя знаний
/// (`agent_context.campaign_premise`).
fn with_premise(mut answer: Value, state: &Value) -> Value {
    answer["agent_context"] = json!({ "campaign_premise": sk_encounters::agent_context::campaign_concept_for_agent(state, None) });
    answer
}

/// Личный список содержит обещания героя. На «мы» и «отряд» отвечаем
/// только по общим записям из проекции, с именем участника разговора.
pub fn promises_answer(message: &str, state: &Value, actor_id: &str) -> Option<String> {
    let asked = re!(r"(?:что|чего|кому)\s+(?:же\s+)?(?:я|мы)\s+(?:кому\s+|что\s+|им\s+|ему\s+|ей\s+)?(?:по|на)?обещал\p{L}*|(?:мои|наши)\s+(?:клятв\p{L}*|обещани\p{L}*)|(?:какие|список)\s+(?:у\s+(?:меня|нас)\s+)?обещани\p{L}*|(?:что|кто)\s+(?:мне|нам)\s+(?:по|на)?обещали(?![\p{L}\p{M}])\s*[?.!]*$|обещани\p{L}*\s+(?:героя|отряда)", "iu");
    // «Что нам обещала Мира?» — вопрос о сказанном собеседником: его ведёт
    // прежний слой воспоминаний (`narration_recollection`) с источником слов.
    if !text::test(asked, &fold(message)) {
        return None;
    }
    let npc_name = |id: &str| {
        array(path(Some(state), &["social", "npcs"]))
            .iter()
            .find(|npc| js::s(npc.get("id")) == id)
            .map(|npc| clean_v(npc.get("name"), 80))
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| "собеседник".to_string())
    };
    let party = words(&fold(message)).iter().any(|word| matches!(word.as_str(), "мы" | "нам" | "нас" | "наши" | "отряда"));
    let elapsed = sk_social::promise_words::elapsed_of(state);
    let line = |promise: &Value| {
        let status = match js::s(promise.get("status")).as_str() {
            "fulfilled" => "исполнено".to_string(),
            "broken" if js::s(promise.get("resolution_reason")) == "deadline" => "нарушено: срок вышел".to_string(),
            "broken" => "нарушено".to_string(),
            "cancelled" => "отменено".to_string(),
            _ => {
                let due = clean_v(promise.get("due_hint"), 160);
                match promise.get("deadline_minutes").and_then(Value::as_i64) {
                    Some(deadline) if deadline > elapsed => format!("в силе; срок — {due}, осталось {}", sk_social::promise_words::remaining_label(deadline - elapsed)),
                    Some(_) => "в силе, но срок уже вышел".to_string(),
                    None if due.is_empty() => "в силе, без срока".to_string(),
                    None => format!("в силе; срок — {due}"),
                }
            }
        };
        let npc = npc_name(&js::s(promise.get("npc_id")));
        let speakers = if party {
            let who = hero(state, &js::s(promise.get("hero_id"))).map(hero_name).unwrap_or_else(|| "Герой".into());
            if js::s(promise.get("direction")) == "party_to_npc" { format!("{who} → {npc}") } else { format!("{npc} → {who}") }
        } else {
            npc
        };
        format!("— {speakers}: «{}» — {status}.", clean_v(promise.get("text"), 300))
    };
    let promises = array(path(Some(state), &["social", "promises"]));
    if party {
        let lines: Vec<_> = promises.iter().filter(|promise| js::s(promise.get("visibility")) == "party").map(line).collect();
        return Some(if lines.is_empty() { "У отряда пока нет общих обещаний.".into() } else { format!("Обещания отряда:\n{}", lines.join("\n")) });
    }
    let own = promises.iter().filter(|promise| js::s(promise.get("hero_id")) == actor_id);
    let given: Vec<String> = own.clone().filter(|promise| js::s(promise.get("direction")) == "party_to_npc").map(line).collect();
    let received: Vec<String> = own.filter(|promise| js::s(promise.get("direction")) == "npc_to_party").map(line).collect();
    if given.is_empty() && received.is_empty() {
        return Some("Вы пока никому ничего не обещали, и вам никто ничего не обещал.".into());
    }
    let mut parts = Vec::new();
    parts.push(if given.is_empty() { "Вы пока никому ничего не обещали.".to_string() } else { format!("Ваше слово:\n{}", given.join("\n")) });
    if !received.is_empty() {
        parts.push(format!("Вам обещали:\n{}", received.join("\n")));
    }
    Some(parts.join("\n"))
}

/// Вход [`answer_question`].
#[derive(Debug, Clone, Copy)]
pub struct QuestionInput<'a> {
    pub message: &'a str,
    /// Проекция игрока (`campaign_state_for_viewer`).
    pub state: &'a Value,
    pub actor_id: &'a str,
    /// Зритель для памяти мира (`world_memory_for_viewer`).
    pub viewer: Option<&'a Value>,
    /// Найденное в своде (`ruleRetriever.search`), если сервер искал.
    pub retrieved_rules: Option<&'a Value>,
}

/// Ответ по существу на вопрос ведущему; `None` — вопрос не этого слоя.
pub fn answer_question(input: QuestionInput<'_>) -> Option<Value> {
    let message = clean(input.message, 1_000);
    if message.is_empty() {
        return None;
    }
    if let Some(answer) = off_game_answer(&message) {
        return Some(with_premise(reply(answer, "off-game"), input.state));
    }
    if let Some(answer) = promises_answer(&message, input.state, input.actor_id) {
        return Some(with_premise(reply(answer, "promises"), input.state));
    }
    if let Some(answer) = rule_answer(&message, input.state, input.actor_id, input.retrieved_rules) {
        return Some(with_premise(reply(answer, "rule-pack"), input.state));
    }
    if let Some(answer) = hero_sheet_answer(&message, input.state, input.actor_id) {
        return Some(with_premise(reply(answer, "hero-sheet"), input.state));
    }
    if let Some(answer) = movement_answer(&message, input.state, input.actor_id) {
        return Some(with_premise(reply(answer, "movement"), input.state));
    }
    // Вопрос без названного места. Проекция уже убрала закрытые дороги,
    // а во время боя ответ о путешествии недоступен.
    if text::test(re!(r"^куда (?:нам |мне |мы )?(?:теперь|дальше)[?!.]*$", "iu"), &message) {
        if let Some(answer) = crate::travel_phrases::onward_answer(&message, input.state) {
            return Some(with_premise(reply(answer, "known-roads"), input.state));
        }
    }
    if let Some(answer) = world_answer(&message, input.state) {
        return Some(with_premise(reply(answer, "world-premise"), input.state));
    }
    // Указание на место отряда разберёт Хранитель по текущей сцене.
    if crate::player_request_router::current_place_question(&message) {
        return None;
    }
    if let Some(answer) = opening_detail(&message, input.state) {
        return Some(with_premise(reply(answer, "known-entity"), input.state));
    }
    if let Some((answer, model)) = entity_answer(&message, input.state, input.viewer, input.actor_id) {
        return Some(with_premise(reply(answer, model), input.state));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scene() -> Value {
        json!({
            "scene": { "location": "Штормберг", "title": "Старая охота возвращается", "objective": "Получить поручение Ареса." },
            "adventure": { "currentHook": "Саргат разоряет равнины и собирает сведения о героях.", "unresolvedThreads": [] },
            "campaignConcept": { "premise": "Молодой красный дракон Саргат разоряет Асстоханские равнины.", "era": "Тридцать лет после последней охоты на дракона", "boundaries": "На севере — горы и море." },
            "worldMemory": { "facts": [
                { "id": "f1", "predicate": "opening_narration", "visibility": "party", "status": "active", "summary": "В порту появился человек, расспрашивающий о последней охоте на Вулканиса. Арес отводит взгляд, когда звучит имя Вулканиса." },
                { "id": "f2", "predicate": "gm_secret", "visibility": "gm_only", "status": "active", "summary": "Ворота Пепельной заставы открыли изнутри: Вулканиса предали." },
            ], "entities": [] },
            "social": { "npcs": [
                { "id": "ares", "name": "Король Арес", "role": "король Валедора", "location": "Штормберг", "public_summary": "Постаревший герой." },
                { "id": "oren", "name": "Орен Фаль", "role": "хранитель архива", "location": "Штормберг", "public_summary": "Заметил сходство знаков с печатями Вулканиса." },
                { "id": "sargat", "name": "Саргат", "role": "наследник Вулканиса", "visibility": "gm_only", "location": "Жаровня", "public_summary": "Скрывает страх." },
            ], "conversations": [] },
            "mechanics": { "resources": { "boren": { "second_wind": { "current": 1, "max": 1 } } }, "combat": { "active": false } },
            "players": [{
                "id": "boren", "character": "Борен", "hp": 30, "maxHp": 44, "currency": { "gold": 5 },
                "inventory": [{ "name": "Длинный меч", "quantity": 1, "equipped": true }, { "name": "Факел", "quantity": 3 }],
                "combatActions": [
                    { "id": "grapple", "name": "Захват", "category": "common", "actionType": "action", "target": "enemy", "description": "Состязание Атлетики; при успехе цель схвачена." },
                    { "id": "second-wind", "name": "Второе дыхание", "category": "class", "actionType": "bonus_action", "target": "self", "resource": "second_wind", "description": "Восстановить 1к10 + уровень хитов." },
                    { "id": "extra-attack", "name": "Дополнительная атака", "category": "class", "actionType": "action", "target": "enemy", "description": "Атаковать оружием дважды." },
                ],
                "combatSpells": [],
            }],
        })
    }

    fn ask(message: &str, rules: Option<&Value>) -> Option<(String, String)> {
        let state = scene();
        let viewer = json!({ "playerId": "boren", "isPartyMember": true });
        answer_question(QuestionInput { message, state: &state, actor_id: "boren", viewer: Some(&viewer), retrieved_rules: rules }).map(|answer| (js::s(answer.get("model")), js::s(answer.get("narration"))))
    }

    fn grapple_rules() -> Value {
        json!({ "results": [{ "rule_id": "dnd_5e_2014:combat:grapple-shove", "title_ru": "Захват и толчок", "text_ru": "Захват делает скорость цели 0.", "score": 0.6, "matched_aliases": ["захват"], "matched_terms": ["захват"] }] })
    }

    #[test]
    fn onward_question_lists_only_visible_roads_outside_combat() {
        let mut state = scene();
        state["worldMap"] = json!({
            "currentLocationId": "a",
            "locations": [
                {"id": "a", "name": "Штормберг"}, {"id": "b", "name": "Застава"},
                {"id": "c", "name": "Логово", "hidden": true}, {"id": "d", "name": "Переправа"}
            ],
            "routes": [{"from": "a", "to": "b"}, {"from": "a", "to": "c"}, {"from": "a", "to": "d", "discovered": false}]
        });
        let ask = |state: &Value, message: &str| answer_question(QuestionInput { message, state, actor_id: "boren", viewer: None, retrieved_rules: None });
        let answer = ask(&state, "Куда теперь?").expect("знакомые дороги");
        let line = js::s(answer.get("narration"));
        assert!(line.contains("Застава") && !line.contains("Логово") && !line.contains("Переправа"), "{line}");
        assert!(ask(&state, "Куда теперь исчез Арес?").is_none());
        state["mechanics"]["combat"]["active"] = json!(true);
        assert!(ask(&state, "Куда теперь?").is_none());
    }

    #[test]
    fn opening_quotes_require_a_visible_active_prologue() {
        let mut state = scene();
        let question = "Что было в трёх донесениях?";
        let fact = &mut state["worldMemory"]["facts"][0];
        fact["summary"] = json!("Вот три донесения: текст скрыт.");
        fact["visibility"] = json!("gm_only");
        assert_eq!(opening_detail(question, &state), None);
        state["worldMemory"]["facts"][0]["visibility"] = json!("party");
        state["worldMemory"]["facts"][0]["status"] = json!("superseded");
        assert_eq!(opening_detail(question, &state), None);
        state["worldMemory"]["facts"][0]["status"] = json!("active");
        assert!(opening_detail(question, &state).is_some());
        assert_eq!(opening_detail("Что было в трёх письмах?", &state), None);
    }

    #[test]
    fn named_entity_answers_with_what_the_party_knows() {
        let (model, text) = ask("Что мы знаем о Вулканисе?", None).expect("ответ");
        assert_eq!(model, "known-entity");
        assert!(text.contains("последней охоте на Вулканиса"), "{text}");
        assert!(text.contains("Орен Фаль"), "{text}");
        assert!(!text.contains("изнутри") && !text.contains("предали"), "скрытое не раскрывается: {text}");
        let (_, sargat) = ask("Что я знаю о драконе Саргате?", None).expect("ответ");
        assert!(sargat.contains("Саргат") && !sargat.contains("Вулканиса."), "{sargat}");
        assert!(!sargat.contains("наследник") && !sargat.contains("Скрывает страх"), "профиль gm_only не виден: {sargat}");
        let (model, unknown) = ask("Что мы знаем о Пепельной заставе?", None).expect("ответ");
        assert_eq!(model, "unknown-entity", "{unknown}");
        assert!(!unknown.contains("изнутри") && unknown.contains("Король Арес"), "{unknown}");
        let (_, boren) = ask("Что Борен знает о Вулканисе и о последней охоте на него?", None).expect("ответ");
        assert!(boren.starts_with("Что об этом известно: В порту появился человек"), "{boren}");
    }

    #[test]
    fn rule_questions_quote_the_rule_pack_and_the_hero_sheet() {
        let rules = grapple_rules();
        let (model, text) = ask("Как работает захват в этой игре? Могу ли я схватить дракона за крыло?", Some(&rules)).expect("ответ");
        assert_eq!(model, "rule-pack");
        assert!(text.starts_with("Правило «Захват и толчок»: Захват делает скорость цели 0."), "{text}");
        let (_, wind) = ask("Могу ли я вылечить больного своим «Вторым дыханием» или это работает только на меня?", None).expect("ответ");
        assert!(wind.starts_with("«Второе дыхание» (бонусное действие, только на себя): Восстановить 1к10"), "{wind}");
        assert!(wind.contains("Осталось 1 из 1"), "{wind}");
        let (_, twice) = ask("Можно ли в этой игре атаковать дважды за ход на 7 уровне?", None).expect("ответ");
        assert!(twice.starts_with("«Дополнительная атака»"), "{twice}");
        let (_, missing) = ask("Как работает полёт на грифоне?", None).expect("ответ");
        assert!(missing.starts_with("В своде правил сервера этого правила нет"), "{missing}");
        // Гипотеза о ходе без механики — дело судьи, а не свода.
        assert_eq!(ask("Могу ли я подойти к двери?", None), None);
    }

    #[test]
    fn own_hero_questions_read_the_sheet() {
        let (model, text) = ask("Я проверяю сколько детей у меня в инвентаре", None).expect("ответ");
        assert_eq!(model, "hero-sheet");
        assert!(text.starts_with("«детей» в инвентаре нет. В инвентаре: Длинный меч (экипировано); Факел ×3."), "{text}");
        assert!(text.contains("Факел ×3") && text.contains("5 зм"), "{text}");
        // «С собой» — тот же вопрос о вещах: без него короткий вопрос уходил к
        // Хранителю знаний («этого пока никто не сказал»).
        let (model, carried) = ask("Что у меня с собой?", None).expect("ответ");
        assert_eq!(model, "hero-sheet");
        assert!(carried.starts_with("В инвентаре: Длинный меч (экипировано); Факел ×3.") && carried.contains("5 зм"), "{carried}");
        let (_, health) = ask("Сколько у меня хитов?", None).expect("ответ");
        assert_eq!(health, "Хиты: 30 из 44.");
        let (_, slots) = ask("Сколько у меня хитов и ячеек?", None).expect("ответ");
        assert_eq!(slots, "Хиты: 30 из 44. Ресурсы: «Второе дыхание» 1 из 1. Ячеек заклинаний на листе нет.");
    }

    #[test]
    fn off_game_movement_and_world() {
        assert_eq!(ask("Как запустить роблокс сквидгейм?", None).map(|answer| answer.0), Some("off-game".into()));
        let (_, why) = ask("Почему я не могу дальше пройти", None).expect("ответ");
        assert!(why.starts_with("Сейчас не бой") && why.contains("Получить поручение Ареса"), "{why}");
        let (model, world) = ask("Поясни что это за мир", None).expect("ответ");
        assert_eq!(model, "world-premise");
        assert!(world.starts_with("Молодой красный дракон Саргат"), "{world}");
        // Прочее остаётся прежним путям.
        assert_eq!(ask("Который час?", None), None);
        assert_eq!(ask("Где мы?", None), None);
    }

    #[test]
    fn address_to_a_present_npc_is_found() {
        let state = json!({
            "scene": { "location": "Штормберг" },
            "scene_npcs": [{ "id": "ares", "name": "Король Арес", "role": "король Валедора" }],
            "social": { "npcs": [{ "id": "ares", "name": "Король Арес", "role": "король Валедора", "location": "Штормберг", "tags": ["king"] }] },
        });
        assert_eq!(addressed_npc_id("Ваше величество, кто мог открыть ворота заставы изнутри?", &state).as_deref(), Some("ares"));
        assert_eq!(addressed_npc_id("Что мы знаем о короле?", &state), None);
    }

    #[test]
    fn a_watchword_is_world_knowledge_but_account_questions_are_not() {
        let mut state = scene();
        let viewer = json!({ "playerId": "boren", "isPartyMember": true });
        state["worldMemory"]["facts"] = json!([
            { "id": "password", "visibility": "party", "status": "active", "predicate": "rumor", "summary": "Стражник назвал пароль «Незабудка»." },
            { "id": "secret", "visibility": "gm_only", "status": "active", "predicate": "gm_secret", "summary": "Запасной пароль «Кипарис»." }
        ]);
        let question = |message| answer_question(QuestionInput { message, state: &state, actor_id: "boren", viewer: Some(&viewer), retrieved_rules: None }).unwrap();
        let answer = question("Какой пароль назвал стражник?");
        let line = js::s(answer.get("narration"));
        assert!(line.contains("Незабудка") && !line.contains("Кипарис"), "{line}");
        assert_eq!(question("Какой пароль у моего аккаунта?")["model"], "off-game");
    }

    #[test]
    fn party_promises_show_the_speakers_and_exclude_private_conversations() {
        let mut state = scene();
        state["social"]["promises"] = json!([
            { "npc_id": "oren", "hero_id": "boren", "visibility": "party", "direction": "party_to_npc", "text": "вернуть книгу", "status": "open" },
            { "npc_id": "ares", "hero_id": "boren", "visibility": "party", "direction": "npc_to_party", "text": "собрать совет", "status": "fulfilled" },
            { "npc_id": "oren", "hero_id": "mirel", "visibility": "private", "direction": "party_to_npc", "text": "сохранить тайну", "status": "open" }
        ]);
        for question in ["Что мы обещали?", "Кому мы обещали?", "Наши обещания", "Обещания отряда", "Что нам обещали?"] {
            let text = promises_answer(question, &state, "mirel").expect("общий список");
            assert!(text.contains("Борен → Орен Фаль") && text.contains("Король Арес → Борен"), "{text}");
            assert!(!text.contains("тайну"));
        }
        let personal = promises_answer("Что я обещала?", &state, "mirel").expect("личный список");
        assert!(personal.contains("тайну") && !personal.contains("книгу"));
    }

    #[test]
    fn promises_are_listed_for_the_asking_hero_only() {
        let mut state = scene();
        state["mechanics"]["world_time"] = json!({ "elapsed_minutes": 60 });
        state["social"]["promises"] = json!([
            { "id": "p1", "npc_id": "oren", "hero_id": "boren", "direction": "party_to_npc", "text": "вернуть книгу архива", "due_hint": "до заката (через 13 часов)", "status": "open", "deadline_minutes": 840 },
            { "id": "p2", "npc_id": "ares", "hero_id": "boren", "direction": "party_to_npc", "text": "найти предателя", "due_hint": "", "status": "open", "deadline_minutes": null },
            { "id": "p3", "npc_id": "ares", "hero_id": "boren", "direction": "party_to_npc", "text": "прийти к утру", "due_hint": "к утру", "status": "broken", "resolution_reason": "deadline", "deadline_minutes": 30 },
            { "id": "p4", "npc_id": "oren", "hero_id": "boren", "direction": "npc_to_party", "text": "открыть архив", "due_hint": "завтра", "status": "fulfilled", "deadline_minutes": 1500 },
            { "id": "p5", "npc_id": "oren", "hero_id": "mirel", "direction": "party_to_npc", "text": "чужое обещание", "due_hint": "", "status": "open", "deadline_minutes": null },
        ]);
        let viewer = json!({ "playerId": "boren", "isPartyMember": true });
        for question in ["Что я обещал?", "Кому я что обещал?", "мои обещания", "Что мне обещали?"] {
            let answer = answer_question(QuestionInput { message: question, state: &state, actor_id: "boren", viewer: Some(&viewer), retrieved_rules: None }).expect(question);
            assert_eq!(answer["model"], "promises", "{question}");
            let text = js::s(answer.get("narration"));
            assert!(text.contains("Орен Фаль: «вернуть книгу архива» — в силе; срок — до заката (через 13 часов), осталось 13 ч"), "{text}");
            assert!(text.contains("Король Арес: «найти предателя» — в силе, без срока"), "{text}");
            assert!(text.contains("«прийти к утру» — нарушено: срок вышел"), "{text}");
            assert!(text.contains("Вам обещали:\n— Орен Фаль: «открыть архив» — исполнено"), "{text}");
            assert!(!text.contains("чужое обещание"), "только обещания спрашивающего: {text}");
        }
        let empty = answer_question(QuestionInput { message: "Что я обещал?", state: &scene(), actor_id: "boren", viewer: Some(&viewer), retrieved_rules: None }).expect("пустой список");
        assert_eq!(js::s(empty.get("narration")), "Вы пока никому ничего не обещали, и вам никто ничего не обещал.");
        assert_ne!(ask("Что он нам обещал за голову дракона?", None).map(|(model, _)| model).as_deref(), Some("promises"), "вопрос о чужом обещании — не список героя");
    }

    #[test]
    fn promise_words_clock_matches_world_time() {
        use sk_social::promise_words as words;
        use sk_world_time::weather;
        assert_eq!(words::CAMPAIGN_START_MINUTE_OF_DAY, weather::CAMPAIGN_START_MINUTE_OF_DAY);
        assert_eq!(words::MINUTES_PER_DAY, weather::MINUTES_PER_DAY);
        assert_eq!(words::MORNING_MINUTE, weather::DAY_PHASES[0].start_minute);
        assert_eq!(words::EVENING_MINUTE, weather::DAY_PHASES[2].start_minute);
        assert_eq!(words::NIGHT_MINUTE, weather::DAY_PHASES[3].start_minute);
    }
}
