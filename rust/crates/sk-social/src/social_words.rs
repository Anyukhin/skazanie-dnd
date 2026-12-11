//! Социальный исход свободной реплики (план Асстохана, задача 3.4).
//!
//! Модуля JS у этого файла нет: он появился уже на Rust. Вариант диалога
//! (реплика собеседнику с выбранным NPC) бросает проверку по
//! `classify_npc_social_check`; свободная реплика словами — «даю Ларсу пять
//! золотых», «хватаю за ворот и обещаю утопить», «слежу, не врёт ли он» — тех
//! слов не содержит и проверки не получала. Этот слой читает такие реплики и
//! отдаёт их той же политике проверки (`npc_social_check`): та же карточка,
//! та же СЛ из `social_dcs`, тот же путь через Rules Engine и реестр бросков.
//!
//! Сверх прочтения здесь — то, что решает сервер, а не текст модели:
//!
//! - названная сумма подкупа ([`named_coin_offer`]) уходит в политику вместо
//!   доли кошелька, ступень щедрости меряется ею, и она списывается событием
//!   `NpcBribeOffered`;
//! - исход проверки двигает отношение NPC таблицей [`relationship_shift`]
//!   ([`social_check_relationship_delta`]) мимо зажима ±2 дельты модели;
//! - тайну сценария её хранитель (`holders`) раскрывает только после успешной
//!   проверки или когда отряд уже узнал её другим путём
//!   ([`locked_scenario_secret_fact_ids`]); открытую проверкой тайну сервер
//!   называет сам, по одной за проверку ([`settle_secret_turn`]), а удачная
//!   Проницательность слышит тему недоговорённого, не текст улики.
//!
//! Прежние функции (`classify_npc_social_check`, `build_npc_social_check_policy`)
//! не меняются: без новых слов ответ тот же, что у JS.

use std::collections::HashSet;
use std::sync::LazyLock;

use serde_json::Value;
use sk_core::fancy_regex::Regex;
use sk_core::{js, re, text};
use sk_scenario::campaign_scenario::{campaign_scenario, scenario_clue_fact_id, scenario_found_clue_ids, scenario_location_id};

use crate::common::{array, clean, get, is_str, or_empty};
use crate::npc_social_check::{classify_npc_social_check, policy_for_skill, BRIBEABLE_SOCIAL_SKILLS, NPC_SOCIAL_CHECK_SKILLS};

/// Монеты, протянутые собеседнику в самой реплике.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CoinOffer {
    /// Сумма в медных монетах.
    pub amount_cp: i64,
}

/// Сумма монет для текста ответа: «5 зм», «2 зм 3 см», «7 мм».
pub fn coin_label(amount_cp: i64) -> String {
    let mut copper = amount_cp.max(0);
    let gold = copper / 100;
    copper -= gold * 100;
    let silver = copper / 10;
    copper -= silver * 10;
    let mut parts = Vec::new();
    if gold != 0 {
        parts.push(format!("{gold} зм"));
    }
    if silver != 0 {
        parts.push(format!("{silver} см"));
    }
    if copper != 0 || parts.is_empty() {
        parts.push(format!("{copper} мм"));
    }
    parts.join(" ")
}

fn fold(value: &str) -> String {
    text::lower(&text::squash_spaces(&text::nfkc(value))).replace('ё', "е")
}

/// Реплика без цитат: слова в кавычках — речь, а не поступок.
fn unquoted(message: &str) -> String {
    text::replace_all(re!(r#"«[^»]*»|"[^"]*"|“[^”]*”"#, "gu"), &fold(message), " ")
}

/// Утвердительная часть реплики (`affirmative_action_text`), «ё» как «е».
fn affirmative(message: &str) -> String {
    crate::npc_social_check::affirmative_action_text(&Value::String(message.to_string())).replace('ё', "е")
}

/// Глагол, которым монету отдают сейчас (не «обещаю заплатить»).
fn giving_verb() -> &'static Regex {
    re!(r"(?<![\p{L}\p{M}])(?:да[юе]м?|дам|отда[юе]м?|отдам|кладу|кладем|положу|выкладываю|сую|суну|всовываю|протягиваю|протяну|плачу|заплачу|предлагаю|предложу|отсчитываю|отсчитаю|подкидываю|подбрасываю|кидаю|бросаю|швыряю|высыпаю|подаю|вкладываю|вручаю|подкупаю|подкуплю|дать|отдать|положить|сунуть|протянуть|заплатить|предложить|подкупить|вручить|подкинуть|отсчитать)(?![\p{L}\p{M}])", "iu")
}

/// Плата за товар или услугу — торговля, а не подкуп собеседника.
fn service_payment() -> &'static Regex {
    re!(r"(?<![\p{L}\p{M}])за\s+(?:переправ|перевоз|проезд|ночлег|комнат|постел|ужин|еду|обед|завтрак|выпивк|пиво|эль|вино|кружк|товар|покупк|услуг|лодк|билет|место|постой)", "iu")
}

fn number_word(word: &str) -> Option<i64> {
    Some(match word {
        "один" | "одна" | "одну" | "одного" | "одной" | "одним" | "одною" => 1,
        "два" | "две" | "двух" | "двумя" | "пару" | "пара" | "парой" => 2,
        "три" | "трех" | "тремя" => 3,
        "четыре" | "четырех" | "четырьмя" => 4,
        "пять" | "пяти" | "пятью" => 5,
        "шесть" | "шести" | "шестью" => 6,
        "семь" | "семи" | "семью" => 7,
        "восемь" | "восьми" | "восемью" | "восьмью" => 8,
        "девять" | "девяти" | "девятью" => 9,
        "десять" | "десяти" | "десятью" | "десяток" | "десятком" => 10,
        "одиннадцать" => 11,
        "двенадцать" | "дюжину" | "дюжина" => 12,
        "тринадцать" => 13,
        "четырнадцать" => 14,
        "пятнадцать" => 15,
        "шестнадцать" => 16,
        "семнадцать" => 17,
        "восемнадцать" => 18,
        "девятнадцать" => 19,
        "двадцать" | "двадцати" | "двадцатью" => 20,
        "тридцать" => 30,
        "сорок" => 40,
        "пятьдесят" | "полсотни" => 50,
        "шестьдесят" => 60,
        "семьдесят" => 70,
        "восемьдесят" => 80,
        "девяносто" => 90,
        "сто" | "ста" | "сотню" | "сотня" | "сотней" => 100,
        "двести" => 200,
        "триста" => 300,
        "четыреста" => 400,
        "пятьсот" => 500,
        "шестьсот" => 600,
        "семьсот" => 700,
        "восемьсот" => 800,
        "девятьсот" => 900,
        _ => return None,
    })
}

/// Цена монеты по слову: золото, серебро, медь, платина; `generic` — «монета»
/// без металла.
fn coin_unit(word: &str) -> Option<(i64, bool)> {
    let test = |pattern: &Regex| text::test(pattern, word);
    if test(re!(r"^(?:золот\p{L}*|зм|gp)$", "u")) {
        Some((100, false))
    } else if test(re!(r"^(?:серебр\p{L}*|см|sp)$", "u")) {
        Some((10, false))
    } else if test(re!(r"^(?:медн\p{L}*|медяк\p{L}*|медек|мм|cp)$", "u")) {
        Some((1, false))
    } else if test(re!(r"^(?:платин\p{L}*|пм|pp)$", "u")) {
        Some((1_000, false))
    } else if test(re!(r"^монет\p{L}*$", "u")) {
        Some((100, true))
    } else {
        None
    }
}

/// Слово единственного числа, которое само называет одну монету: «протягиваю
/// монетку», «сую медяк». «Золотой» сюда не входит: это и монета, и «золотой
/// перстень».
fn single_coin(word: &str) -> bool {
    text::test(re!(r"^(?:монету|монетку|монетой|монеткой|серебрушку|серебрушкой|серебряк|серебряком|медяк|медяком|медяшку|медяшкой)$", "u"), word)
}

/// Плата обещана на будущее («обещаю заплатить», «отдам потом») — слово
/// (план Асстохана, 4.4), а не подкуп: монеты не списываются, СЛ не
/// сдвигается.
pub fn promised_payment(message: &str) -> bool {
    text::test(
        re!(r"(?<![\p{L}\p{M}])(?:обещаю|клянусь|зарекаюсь|даю\s+(?:тебе\s+|вам\s+|честное\s+)?слово)[^.!?]{0,40}?(?<![\p{L}\p{M}])(?:заплатить|отдать|дать|вручить|положить|предложить|приплатить|отсыпать)(?![\p{L}\p{M}])|(?<![\p{L}\p{M}])(?:заплачу|отдам|дам|приплачу)(?![\p{L}\p{M}])[^.!?]{0,40}(?<![\p{L}\p{M}])(?:потом|позже|после|завтра|когда)(?![\p{L}\p{M}])", "iu"),
        &fold(message),
    )
}

/// «Если я дам тебе пять золотых, поможешь?» — пока обсуждают условие.
/// Учитываем порядок слов в той же фразе, чтобы «Даю пять золотых. А если
/// этого мало?» и «Кладу монеты и спрашиваю: „А если …?“» остались поступками.
fn conditional_payment(operative: &str) -> bool {
    if !operative.contains("если") {
        return false;
    }
    let Some(verb) = giving_verb().find(operative).ok().flatten() else { return false };
    let before = operative[..verb.start()].rsplit(['.', '!', '?']).next().unwrap_or_default();
    let after = operative[verb.end()..].split(['.', '!', '?']).next().unwrap_or_default();
    let condition = re!(r"(?<![\p{L}\p{M}])если(?![\p{L}\p{M}])", "iu");
    let future = matches!(verb.as_str(), "дам" | "отдам" | "заплачу" | "предложу" | "подкуплю" | "положу" | "протяну" | "суну" | "отсчитаю");
    if !text::test(condition, before) && !(future && text::test(condition, after)) {
        return false;
    }
    text::find_all(re!(r"[\p{L}\p{M}]+", "gu"), operative).iter().any(|word| coin_unit(word).is_some() || single_coin(word))
}

/// Сколько монет протянуто собеседнику в реплике (`даю Ларсу пять золотых`,
/// `кладу 5 зм`, `сую десять монет`). Монета без металла — золотая, как цены
/// D&D. Нужны глагол передачи и число (или одна монета словом); плата за
/// переправу, ночлег или товар — торговля, а не подкуп; обещанная на будущее
/// или условная плата — тоже. `None` — суммы нет.
pub fn named_coin_offer(message: &str) -> Option<CoinOffer> {
    let operative = affirmative(message);
    if !text::test(giving_verb(), &operative) || text::test(service_payment(), &operative) || promised_payment(message) || conditional_payment(&operative) {
        return None;
    }
    let words = text::find_all(re!(r"\d+|[\p{L}\p{M}]+", "gu"), &operative);
    let mut total: i64 = 0;
    let mut index = 0;
    while index < words.len() {
        let Some((value, generic)) = coin_unit(&words[index]) else {
            index += 1;
            continue;
        };
        // «пять золотых монет»: металл уже посчитан, «монет» его не удваивает.
        if generic && index > 0 && coin_unit(&words[index - 1]).is_some_and(|(_, previous_generic)| !previous_generic) {
            index += 1;
            continue;
        }
        let mut amount: i64 = 0;
        let mut back = index;
        let mut counted = false;
        while back > 0 && index - back < 4 {
            let word = &words[back - 1];
            let number = word.parse::<i64>().ok().filter(|_| word.chars().all(|ch| ch.is_ascii_digit())).or_else(|| number_word(word));
            let Some(number) = number else { break };
            if number >= 1_000_000 {
                break;
            }
            amount += number;
            counted = true;
            back -= 1;
        }
        if counted {
            total += amount.min(1_000_000) * value;
        } else if single_coin(&words[index]) {
            total += value;
        }
        index += 1;
    }
    (total > 0).then_some(CoinOffer { amount_cp: total.min(100_000_000) })
}

/// Проницательность в реплике: следит, не врёт ли собеседник. Отрицание
/// «не врёт ли» здесь — вопрос, поэтому читается текст без цитат, а не
/// утвердительная часть.
fn reads_insight(unquoted: &str) -> bool {
    text::test(re!(r"(?<![\p{L}\p{M}])(?:слеж|слежу|следим|наблюда|присматрива|приглядыва|всматрива|вглядыва|смотрю|гляжу|вслушива|проверяю|прикидываю|пытаюсь\s+понять|понять|угадать)[^.!?]{0,80}(?:вр[её]т|лж[её]т|лукав|привира|недоговарива|правду\s+ли|честн\p{L}*\s+ли|скрыва\p{L}*\s+ли|что\s+(?:он|она|они)\s+скрыва)", "iu"), unquoted)
}

/// Запугивание словами: угроза без слова «угрожаю» («обещаю утопить», «или
/// пожалеешь») — или поступок (хватаю за ворот, держу над водой, приставляю
/// нож), к которому приложено требование: «требую», «говори», реплика в
/// кавычках. Поступок без слов — свободное действие с карточкой броска (3.1),
/// удар («бью») — нападение, его читает слой 3.5.
fn reads_intimidation(operative: &str, message: &str) -> bool {
    if text::test(re!(r"(?<![\p{L}\p{M}])(?:обещаю|грожусь|грозя|пригрож\p{L}*)[^.!?]{0,40}(?:утопить|убить|сдать|прирезать|повесить|сжечь|сломать|выпороть|отрезать)|(?<![\p{L}\p{M}])(?:иначе|или)\s+(?:пожалеешь|утоплю|убью|сдам|прирежу|повешу)", "iu"), operative) {
        return true;
    }
    let deed = text::test(re!(r"(?<![\p{L}\p{M}])(?:хвата\p{L}*|сгреба\p{L}*|беру|берем|встряхива\p{L}*|трясу)[^.!?]{0,40}(?<![\p{L}\p{M}])за\s+(?:ворот|грудк|горл|шиворот|шкирк|бород|ухо|волос)|(?<![\p{L}\p{M}])(?:держу|подвешиваю|свешиваю|окунаю|макаю|подтаскиваю)[^.!?]{0,60}(?:над\s+(?:вод|кра|обрыв|пропаст|рек)|к\s+(?:кра|вод|обрыв))|(?<![\p{L}\p{M}])прижима\p{L}*[^.!?]{0,40}к\s+(?:стен|забор|земл|сва|столб|стеллаж)|(?<![\p{L}\p{M}])приставля\p{L}*\s+(?:нож|клинок|меч|кинжал|лезвие)", "iu"), operative);
    deed && text::test(re!(r#"(?<![\p{L}\p{M}])(?:требу\p{L}*|говори|выкладывай|признавайся|колись)(?![\p{L}\p{M}])|[«"“]"#, "iu"), message)
}

/// Обман без слова «лгу»: притворяюсь, прикидываюсь, сочиняю.
fn reads_deception(operative: &str) -> bool {
    text::test(re!(r"(?<![\p{L}\p{M}])(?:притворя\p{L}*|прикидыва\p{L}*|сочиняю|выдумываю|наплета\p{L}*|морочу)(?![\p{L}\p{M}])", "iu"), operative)
}

/// Намерение глаголом в неопределённой форме — «хочу подкупить», «пытаюсь
/// запугать», «попробую соврать королю», — и обольщение в любой форме
/// («соблазняю», с опечаткой «сооблазнить», «очаровываю», «заигрываю»).
fn reads_social_infinitive(operative: &str) -> Option<&'static str> {
    if text::test(re!(r"(?<![\p{L}\p{M}])(?:запугать|припугнуть|пригрозить|устрашить|застращать|надавить)(?![\p{L}\p{M}])", "iu"), operative) {
        return Some("intimidation");
    }
    if text::test(re!(r"(?<![\p{L}\p{M}])(?:соврать|обмануть|наврать|солгать|одурачить|обхитрить|облапошить|провести\s+(?:его|ее|её|их|стражу|стражника))(?![\p{L}\p{M}])", "iu"), operative) {
        return Some("deception");
    }
    if text::test(re!(r"(?<![\p{L}\p{M}])(?:убедить|уговорить|переубедить|умаслить|задобрить|подкупить|подмаслить|соо?блазн\p{L}*|очаров\p{L}*|обаять|заигрыва\p{L}*|кокетнича\p{L}*|флиртова\p{L}*)(?![\p{L}\p{M}])", "iu"), operative) {
        return Some("persuasion");
    }
    if text::test(re!(r"(?<![\p{L}\p{M}])(?:раскусить|распознать\s+ложь|понять,?\s+(?:врет|лжет|не\s+врет|правду))", "iu"), operative) {
        return Some("insight");
    }
    None
}

/// Навык социальной проверки свободной реплики: сначала прежнее прочтение
/// (`classify_npc_social_check`), затем слова этого слоя — Проницательность,
/// Запугивание, Обман, протянутые монеты (Убеждение с подкупом).
pub fn free_reply_social_skill(message: &str) -> Option<&'static str> {
    let operative = affirmative(message);
    // Даже без названной суммы прежний разбор «предлагаю монету» выбирает
    // ступень подкупа. Условную плату отсеиваем раньше обоих разборов.
    if conditional_payment(&operative) {
        return None;
    }
    let value = Value::String(message.to_string());
    if let Some(skill) = classify_npc_social_check(&value) {
        return Some(skill);
    }
    if reads_insight(&unquoted(message)) {
        return Some("insight");
    }
    if reads_intimidation(&operative, message) {
        return Some("intimidation");
    }
    if reads_deception(&operative) {
        return Some("deception");
    }
    if let Some(skill) = reads_social_infinitive(&operative) {
        return Some(skill);
    }
    named_coin_offer(message).map(|_| "persuasion")
}

/// Часть реплики, где назван собеседник поступка, — до предмета разговора:
/// «Даю Ларсу пять золотых, пусть расскажет, кто переправлялся» → «Даю Ларсу
/// пять золотых». Король в «прошу рассказать, что король скрывает» — тема, а не
/// тот, кому кладут монеты.
pub fn social_deed_head(message: &str) -> &str {
    let topic = re!(r"[«“\x22:]|,\s*(?:что|кто|где|куда|откуда|когда|зачем|почему|как|чей|чья|чьё|чье|чьи|пока|чтобы|если|иначе|пусть)(?![\p{L}\p{M}])|(?<![\p{L}\p{M}])(?:рассказ\p{L}*|расскаж\p{L}*|скаж\p{L}*|сказать|объясн\p{L}*|про|об|обо)(?![\p{L}\p{M}])", "iu");
    match topic.find(message) {
        Ok(Some(found)) => &message[..found.start()],
        _ => message,
    }
}

/// Бранное слово в адрес собеседника — основа, любая форма: «лжец» и
/// «лжецом», «трус» и «трусом», «свинья» и «свиньёй».
const INSULT_NOUN: &str = r"(?:лжец|лгун|брехун|трус|свинь|свинот|крыс[аеуыо]|мраз|сволоч|ублюд|дура[кч]|идиот|болван|тупиц|кретин|подон|негодя|мерзав|скотин|урод[аеуыо]?(?![\p{L}\p{M}])|уродом|пидар|пидор|козл|козел|ничтожеств|шавк|падал|холоп|хам(?![\p{L}\p{M}])|хамом|невеж)\p{L}*";

/// Оскорбление словами (решение владельца Р24): «оскорбляю», «обзываю»,
/// «плюю под ноги», «называю лжецом / трусом / свиньёй» — или прямая брань с
/// обращением («ты трус!», «Орен, вы лжец»). Без броска: поступок, а не
/// проверка. Отрицание («не называю его трусом») и пересказ чужих слов
/// («кто назвал его лжецом», «он оскорбил меня») не считаются.
pub fn insult_words(message: &str) -> bool {
    let operative = affirmative(message);
    let verb = re!(r"(?<![\p{L}\p{M}])(?<!кто\s)(?<!что\s)(?<!он\s)(?<!она\s)(?<!они\s)(?:оскорбля\p{L}*|оскорбил\p{L}*|оскорблю|оскорбить|обзыва\p{L}*|обозвал\p{L}*|обзову|обозвать|облаива\p{L}*|осыпаю\s+бранью|бранюсь|поношу)(?![\p{L}\p{M}])", "iu");
    let spit = re!(r"(?<![\p{L}\p{M}])(?:плюю|плюнул\p{L}*|плюну|сплевываю|сплюнул\p{L}*|сплюну)[^.!?]{0,30}(?:под\s+ноги|в\s+лицо|в\s+сторону|ему|ей|им|в\s+(?:его|ее|их)\s+сторону)", "iu");
    static CALLING: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(&text::js_regex_source(&format!(r"(?<![\p{{L}}\p{{M}}])(?<!кто\s)(?<!что\s)(?<!он\s)(?<!она\s)(?<!они\s)(?:называю|назвал\p{{L}}*|назову|обзываю|величаю|зову)(?![\p{{L}}\p{{M}}])[^.!?]{{0,60}}?(?<![\p{{L}}\p{{M}}]){INSULT_NOUN}"), "iu")).expect("образец брани")
    });
    // Прямая брань с обращением — и в кавычках: «Ты трус, король!»
    static DIRECT: LazyLock<Regex> = LazyLock::new(|| {
        let epithet = r"(?:просто|всего\s+лишь|жалк\p{L}*|грязн\p{L}*|паршив\p{L}*|подл\p{L}*|стар\p{L}*|трусл\p{L}*|лжив\p{L}*|вонюч\p{L}*|последн\p{L}*)";
        Regex::new(&text::js_regex_source(&format!(r"(?<![\p{{L}}\p{{M}}])(?<!не\s)(?:ты|вы)(?:\s+{epithet}){{0,2}}\s*[,—–-]?\s*(?<![\p{{L}}\p{{M}}]){INSULT_NOUN}"), "iu")).expect("образец брани с обращением")
    });
    text::test(verb, &operative) || text::test(spit, &operative) || text::test(&CALLING, &operative) || text::test(&DIRECT, &fold(message))
}

/// Политика проверки разговора для свободной реплики: та же, что у
/// [`crate::npc_social_check::build_npc_social_check_policy`], но навык — по
/// [`free_reply_social_skill`], а названная сумма подкупа под Убеждение
/// заменяет долю кошелька. `params` — те же поля JS (`state`, `npcId`,
/// `heroId`, `message`, `turnId`, `bribeReferenceCp`).
pub fn build_social_outcome_policy(params: &Value) -> Option<Value> {
    let message = js::s(get(Some(or_empty(params)), "message"));
    let skill = free_reply_social_skill(&message)?;
    let named = if BRIBEABLE_SOCIAL_SKILLS.contains(&skill) { named_coin_offer(&message).map(|offer| offer.amount_cp) } else { None };
    // План Асстохана, 4.1: собеседник помнит героя. Уже отданные ему монеты
    // входят в ступень новой взятки (вторая взятка не начинает с нуля), а
    // поступки героя сдвигают СЛ таблицей `memory_dc_shift`.
    let state = or_empty(get(Some(or_empty(params)), "state").unwrap_or(&Value::Null));
    let memory = crate::social_memory::npc_memory_of_hero(state, &js::s(get(Some(or_empty(params)), "npcId")), &js::s(get(Some(or_empty(params)), "heroId")));
    let prior = named.map(|_| memory.bribes_given_cp).unwrap_or(0);
    let mut policy = policy_for_skill(params, skill, named.map(|amount| amount + prior))?;
    // План Асстохана, 4.4: обещанная плата — слово, а не взятка: ступени по
    // словам («золотых») нет, СЛ без её сдвига.
    if promised_payment(&message) {
        if let Some(map) = policy.as_object_mut() {
            if let Some(bribe) = map.shift_remove("bribe") {
                let shift = js::number(bribe.get("dc_shift"));
                let difficulty = js::number(map.get("difficulty"));
                if shift.is_finite() {
                    map.insert("difficulty".into(), js::num((difficulty - shift).max(1.0)));
                }
            }
        }
    }
    if let (Some(amount), Some(bribe)) = (named.filter(|_| prior > 0), policy.get_mut("bribe").and_then(Value::as_object_mut)) {
        bribe.insert("amount_cp".into(), Value::from(amount));
        bribe.insert("prior_cp".into(), Value::from(prior));
    }
    let shift = crate::social_memory::memory_dc_shift_for(&memory, skill);
    if shift != 0 {
        if let Some(map) = policy.as_object_mut() {
            let difficulty = js::number(map.get("difficulty"));
            map.insert("difficulty".into(), js::num((difficulty + shift as f64).clamp(1.0, 30.0)));
            map.insert("memory_dc_shift".into(), Value::from(shift));
        }
    }
    Some(policy)
}

/// Сдвиг отношения NPC к герою по исходу социальной проверки — одна таблица.
/// Шкала отношения −100…100, ступени на ±20 и ±50 (`relationship_tier_for`),
/// нападение (3.5) даёт −25. Дельта модели зажата в ±2 перенесённой из JS
/// нормализацией разговора, поэтому исход проверки идёт мимо неё: сервер
/// кладёт его в контекст правил (`socialOutcomeRelationshipDelta`), и
/// `RecordNpcSocialTurn` пишет его тем же событием `NpcRelationshipAdjusted`.
pub mod relationship_shift {
    /// Успех Убеждения.
    pub const PERSUASION_SUCCESS: i64 = 5;
    /// Сильный успех Убеждения.
    pub const PERSUASION_STRONG_SUCCESS: i64 = 8;
    /// Принятый подкуп (ступень щедрости, а не мелочь) при успехе Убеждения.
    pub const BRIBE_ACCEPTED: i64 = 10;
    /// Отвергнутая взятка: неподкупный оскорблён.
    pub const BRIBE_REFUSED: i64 = -10;
    /// Успех Запугивания: боится, а не дружит.
    pub const INTIMIDATION_SUCCESS: i64 = -10;
    /// Провал Запугивания.
    pub const INTIMIDATION_FAILURE: i64 = -15;
    /// Раскрытый обман (провал Обмана).
    pub const DECEPTION_EXPOSED: i64 = -15;
    /// Оскорбление словами (решение владельца Р24): без броска, столько же,
    /// сколько отвергнутая взятка — «неподкупный оскорблён».
    pub const INSULTED: i64 = BRIBE_REFUSED;
}

/// Социальный поступок без броска, который сервер пишет в разговор
/// (`conversation.deed` команды `RecordNpcSocialTurn`).
pub mod conversation_deed {
    /// Оскорбление присутствующего собеседника (решение владельца Р24).
    pub const INSULT: &str = "insult";
    /// Все поступки — граница правил разговора.
    pub const ALL: [&str; 1] = [INSULT];
}

/// Сдвиг отношения от поступка без броска в разговоре: оскорбление —
/// [`relationship_shift::INSULTED`]. Иного поступка нет — `None`.
pub fn conversation_deed_relationship_delta(conversation: &Value) -> Option<i64> {
    is_str(conversation.get("deed"), conversation_deed::INSULT).then_some(relationship_shift::INSULTED)
}

/// Холодный ответ запасного рассказчика на оскорбление (Р24): без броска,
/// отказ с зацепкой — что вернёт разговор (AGENTS.md §5).
pub fn insult_reply(name: &str) -> String {
    let who = if name.is_empty() { "Собеседник" } else { name };
    format!("{who} отвечает ледяным тоном: «Я это запомню. Хочешь говорить дальше — начни с извинения.»")
}

/// Сдвиг СЛ проверки разговора от того, что собеседник помнит о герое (план
/// Асстохана, 4.1, [`crate::social_memory`]) — одна таблица. Сдвиги разных
/// воспоминаний складываются и зажаты в [`memory_dc_shift::CAP`]; ручная СЛ
/// (`social_dcs`) сдвигается так же: память — не настроение, а поступок героя.
/// Проницательности память не мешает: взгляд не зависит от доверия.
pub mod memory_dc_shift {
    /// Герой напал на него (`NpcAssaulted`): Убеждение и Обман.
    pub const ASSAULTED: i64 = 4;
    /// Герой обокрал его, и он заметил: Убеждение и Обман.
    pub const ROBBED: i64 = 3;
    /// Кража у него на глазах (он среди `witness_ids`): Убеждение и Обман.
    pub const THEFT_WITNESSED: i64 = 2;
    /// Нападение на другого у него на глазах: Убеждение и Обман.
    pub const VIOLENCE_WITNESSED: i64 = 1;
    /// Раскрытый обман (провал Обмана по нему): следующий Обман.
    pub const LIE_EXPOSED_DECEPTION: i64 = 3;
    /// Раскрытый обман: Убеждение.
    pub const LIE_EXPOSED_PERSUASION: i64 = 1;
    /// Отвергнутая взятка: следующее Убеждение.
    pub const BRIBE_REFUSED: i64 = 2;
    /// Проваленная угроза: следующее Запугивание — его уже не боятся.
    pub const THREAT_FAILED: i64 = 2;
    /// Оскорбление (Р24): Убеждение и Обман, как кража у него на глазах.
    pub const INSULTED: i64 = 2;
    /// Отряд в розыске там, где живёт страж или законопослушный NPC: за
    /// каждую ступень розыска — Убеждение и Обман.
    pub const WANTED_PER_LEVEL: i64 = 1;
    /// Потолок суммы сдвигов.
    pub const CAP: i64 = 5;
}

/// Подкуп ступени щедрости: со сдвигом СЛ, а не «мелочь» ниже нижней ступени.
fn bribe_has_tier(bribe: Option<&Value>) -> bool {
    bribe.is_some_and(|bribe| js::truthy(Some(bribe)) && js::number(bribe.get("dc_shift")) < 0.0)
}

/// Сдвиг отношения по исходу проверки ([`relationship_shift`]); провал
/// Убеждения, успех Обмана и Проницательность отношения не трогают.
pub fn social_check_relationship_delta(outcome: &Value, bribe: Option<&Value>) -> i64 {
    use relationship_shift::*;
    let success = js::is_true(outcome.get("success"));
    let strong = is_str(outcome.get("degree"), "strong_success");
    let insulted = bribe.is_some_and(|bribe| js::is_true(bribe.get("insulted")));
    match js::s(outcome.get("skill")).as_str() {
        "persuasion" if insulted => BRIBE_REFUSED,
        "persuasion" if success && bribe_has_tier(bribe) => BRIBE_ACCEPTED,
        "persuasion" if success && strong => PERSUASION_STRONG_SUCCESS,
        "persuasion" if success => PERSUASION_SUCCESS,
        "intimidation" if success => INTIMIDATION_SUCCESS,
        "intimidation" => INTIMIDATION_FAILURE,
        "deception" if !success => DECEPTION_EXPOSED,
        _ => 0,
    }
}

/// Навыки, которыми собеседника вынуждают сказать: успех любого из них, как и
/// навык из `skills` самой тайны, открывает тайну хранителя.
pub const SECRET_PRESSURE_SKILLS: [&str; 3] = ["persuasion", "intimidation", "deception"];

/// Три финальные правды авторской арки: их открывает только авторский диалог
/// или подтверждённая находка, а не проверка в свободном разговоре.
pub const AUTHORED_SCENARIO_TRUTH_FACT_IDS: [&str; 3] = [
    "fact:secret:scenario:astohan-dragon-hunt:ares-confession",
    "fact:secret:scenario:astohan-dragon-hunt:stormberg-journal-page",
    "fact:secret:scenario:astohan-dragon-hunt:camp-gedrik",
];

/// Тайна сценария, которую хранит NPC (`holders` карточки места).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HeldSecret {
    /// Id факта: `fact:secret:scenario:<сценарий>:<тайна>`.
    pub fact_id: String,
    /// Id тайны в сценарии.
    pub clue_id: String,
    /// О чём тайна — тема, а не текст улики.
    pub topic: String,
    /// Текст улики.
    pub clue: String,
    /// Навыки, которыми её добывают.
    pub skills: Vec<String>,
    /// Место карточки, где лежит тайна (`location_id`).
    pub location_id: String,
}

/// Ненайденные тайны хранителя в порядке сценария: отряд не узнал их находкой,
/// рассказом хранителя или авторским диалогом.
pub fn unfound_held_secrets(state: &Value, npc_id: &str) -> Vec<HeldSecret> {
    let Some(scenario) = campaign_scenario(state) else {
        return Vec::new();
    };
    let found = scenario_found_clue_ids(state);
    let granted: HashSet<String> = match get(Some(state), "dialogues") {
        Some(Value::Object(dialogues)) => dialogues.values().flat_map(|entry| array(entry.get("granted")).iter().map(|id| js::s(Some(id)))).collect(),
        _ => HashSet::new(),
    };
    let mut secrets = Vec::new();
    for location in array(scenario.get("locations")) {
        for secret in array(location.get("secrets")) {
            if !array(secret.get("holders")).iter().any(|holder| holder.as_str() == Some(npc_id)) {
                continue;
            }
            let clue_id = clean(secret.get("id"), 120);
            let fact_id = scenario_clue_fact_id(scenario, &clue_id);
            if found.contains(&clue_id) || granted.contains(&fact_id) {
                continue;
            }
            secrets.push(HeldSecret {
                fact_id,
                clue_id,
                topic: clean(secret.get("topic"), 160),
                clue: clean(secret.get("clue"), 600),
                skills: array(secret.get("skills")).iter().map(|skill| js::s(Some(skill))).collect(),
                location_id: clean(location.get("location_id"), 120),
            });
        }
    }
    secrets
}

/// Основы слов для сравнения темы с репликой: «переправлялся» и «переправа».
fn stems(value: &str) -> HashSet<String> {
    text::find_all(re!(r"[\p{L}]{4,}", "gu"), &fold(value)).into_iter().map(|word| word.chars().take(5).collect()).collect()
}

/// Навык успешной проверки этого хода у этого собеседника.
fn successful_skill(check: Option<&Value>, npc_id: &str) -> Option<String> {
    let check = check.filter(|check| js::truthy(Some(check)))?;
    (js::is_true(check.get("success")) && is_str(check.get("npc_id"), npc_id)).then(|| js::s(check.get("skill"))).filter(|skill| NPC_SOCIAL_CHECK_SKILLS.contains(&skill.as_str()))
}

/// Тайну, о которой спрашивает реплика, — по теме; иначе первую по сценарию.
fn asked_or_first(secrets: Vec<HeldSecret>, message: &str) -> Option<HeldSecret> {
    let asked = stems(message);
    let mut secrets = secrets.into_iter();
    let first = secrets.next()?;
    if stems(&first.topic).iter().any(|stem| asked.contains(stem)) {
        return Some(first);
    }
    secrets.find(|secret| stems(&secret.topic).iter().any(|stem| asked.contains(stem))).or(Some(first))
}

/// Тайна, которую хранитель называет в этом ответе: успешная проверка этого
/// хода у него — Убеждение, Запугивание, Обман или навык из `skills` тайны.
/// Одна за проверку: та, чью тему называет реплика, иначе первая ненайденная.
/// Авторские правды ([`AUTHORED_SCENARIO_TRUTH_FACT_IDS`]) так не открываются.
///
/// Тайну чужого места (решение владельца Р14: второй путь к улике — хранитель
/// в соседнем месте) хранитель называет, только когда её факт уже есть в
/// памяти мира и входит в его знание (`npc_known_fact_ids`): граница правил
/// `RecordNpcSocialTurn` иначе отвергла бы ход (`NPC_SOCIAL_FACT_FORBIDDEN`).
/// Тайна своего места открывается, как прежде.
pub fn opened_scenario_secret(state: &Value, npc_id: &str, check: Option<&Value>, message: &str) -> Option<HeldSecret> {
    let skill = successful_skill(check, npc_id)?;
    let here = scenario_location_id(state);
    let mut tellable: Option<HashSet<String>> = None;
    let mut can_tell = |secret: &HeldSecret| -> bool {
        if !secret.location_id.is_empty() && secret.location_id == here {
            return true;
        }
        tellable.get_or_insert_with(|| tellable_fact_ids(state, npc_id)).contains(&secret.fact_id)
    };
    let openable: Vec<HeldSecret> = unfound_held_secrets(state, npc_id)
        .into_iter()
        .filter(|secret| !AUTHORED_SCENARIO_TRUTH_FACT_IDS.contains(&secret.fact_id.as_str()))
        .filter(|secret| SECRET_PRESSURE_SKILLS.contains(&skill.as_str()) || secret.skills.iter().any(|entry| entry == &skill))
        .filter(|secret| can_tell(secret))
        .collect();
    asked_or_first(openable, message)
}

/// Факты, которые NPC может произнести сейчас: активные в памяти мира и
/// входящие в его знание — та же граница, что у `validate_npc_social_command`.
fn tellable_fact_ids(state: &Value, npc_id: &str) -> HashSet<String> {
    let Some(profile) = array(get(get(Some(state), "social"), "npcs")).iter().find(|npc| is_str(npc.get("id"), npc_id)).cloned() else {
        return HashSet::new();
    };
    let known = crate::npc_social::npc_known_fact_ids(state, &profile);
    array(get(get(Some(state), "worldMemory"), "facts"))
        .iter()
        .filter(|fact| is_str(fact.get("status"), "active"))
        .map(|fact| js::s(fact.get("id")))
        .filter(|id| known.contains(id))
        .collect()
}

/// Тайны сценария, которые NPC-хранитель в этом ответе раскрыть не может: все
/// ненайденные, кроме открытой проверкой ([`opened_scenario_secret`]).
/// `check` — исход проверки хода (`npc_social_check_outcome`) или `None`,
/// `message` — реплика героя.
pub fn locked_scenario_secret_fact_ids(state: &Value, npc_id: &str, check: Option<&Value>, message: &str) -> HashSet<String> {
    let opened = opened_scenario_secret(state, npc_id, check, message).map(|secret| secret.fact_id);
    unfound_held_secrets(state, npc_id).into_iter().map(|secret| secret.fact_id).filter(|fact_id| Some(fact_id) != opened.as_ref()).collect()
}

/// Граница правил для `RecordNpcSocialTurn` от контроллера разговора: запертая
/// тайна хранителя ([`locked_scenario_secret_fact_ids`]) убирается из
/// `disclosed_fact_ids`, и `KnowledgeRevealed` по ней не рождается, что бы ни
/// написала модель. `check` — `socialCheckOutcome` хода.
pub fn withhold_locked_scenario_secrets(conversation: &mut Value, state: &Value, check: Option<&Value>) {
    let npc_id = js::s(conversation.get("npc_id"));
    let message = js::s(conversation.get("player_message"));
    let locked = locked_scenario_secret_fact_ids(state, &npc_id, check, &message);
    if locked.is_empty() {
        return;
    }
    if let Some(ids) = conversation.get_mut("disclosed_fact_ids").and_then(Value::as_array_mut) {
        ids.retain(|id| !locked.contains(&js::s(Some(id))));
    }
}

/// Что сервер добавляет к ответу собеседника по исходу проверки.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SecretTurn {
    /// Хранитель называет тайну: id факта и текст улики.
    Tells(HeldSecret),
    /// Удачная Проницательность у хранителя запертой тайны: он недоговаривает
    /// о теме (тема, не текст улики).
    Withholds { topic: String },
    /// Удачная Проницательность, а скрывать собеседнику нечего.
    NothingHidden,
}

/// Исход проверки для тайн хранителя: назвать открытую тайну, а при удачной
/// Проницательности без открытой тайны — тему недоговорённого или честное
/// «ничего не скрывает». Провал — `None`. `hides_other` — у собеседника есть
/// иные непрозвучавшие секреты ведущего (не сценария): тогда «ничего не
/// скрывает» не говорится.
pub fn scenario_secret_turn(state: &Value, npc_id: &str, check: Option<&Value>, message: &str, hides_other: bool) -> Option<SecretTurn> {
    if let Some(secret) = opened_scenario_secret(state, npc_id, check, message) {
        return Some(SecretTurn::Tells(secret));
    }
    if successful_skill(check, npc_id).as_deref() != Some("insight") {
        return None;
    }
    match asked_or_first(unfound_held_secrets(state, npc_id), message) {
        Some(secret) if !secret.topic.is_empty() => Some(SecretTurn::Withholds { topic: secret.topic }),
        Some(_) => None,
        None if hides_other => None,
        None => Some(SecretTurn::NothingHidden),
    }
}

/// Есть ли у собеседника непрозвучавший секрет ведущего вне сценария
/// (`gm_secret` из его `known_fact_ids`, ещё никому не раскрытый).
fn hides_other_secrets(state: &Value, npc_id: &str) -> bool {
    let npc = array(get(get(Some(state), "social"), "npcs")).iter().find(|npc| is_str(npc.get("id"), npc_id));
    let known: HashSet<String> = array(get(npc, "known_fact_ids")).iter().map(|id| js::s(Some(id))).collect();
    let memory = get(Some(state), "worldMemory");
    let revealed: HashSet<String> = array(get(memory, "knowledge_revealed")).iter().map(|entry| js::s(entry.get("fact_id"))).collect();
    array(get(memory, "facts")).iter().any(|fact| {
        let id = js::s(fact.get("id"));
        is_str(fact.get("predicate"), "gm_secret") && is_str(fact.get("status"), "active") && known.contains(&id) && !revealed.contains(&id) && !id.starts_with("fact:secret:scenario:")
    })
}

/// Ответ собеседника после проверки этого хода: [`scenario_secret_turn`] по
/// состоянию `state` и [`apply_secret_turn`] к разговору контроллера.
/// `fallback_reply` — ответ собран запасным путём без модели: тогда рассказ
/// хранителя заменяет общую реплику, а не спорит с ней.
pub fn settle_secret_turn(conversation: &mut Value, state: &Value, npc_id: &str, check: Option<&Value>, message: &str, fallback_reply: bool) {
    let Some(turn) = scenario_secret_turn(state, npc_id, check, message, hides_other_secrets(state, npc_id)) else {
        return;
    };
    let npc = array(get(get(Some(state), "social"), "npcs")).iter().find(|npc| is_str(npc.get("id"), npc_id));
    let skill = check.map(|check| js::s(check.get("skill"))).unwrap_or_default();
    apply_secret_turn(conversation, &turn, &clean(get(npc, "name"), 80), &skill, fallback_reply);
}

/// Допишет ответ собеседника исходом [`scenario_secret_turn`]: улика словами
/// хранителя и её факт в `disclosed_fact_ids` (если модель его ещё не назвала),
/// тема недоговорённого или «ничего не скрывает». `name` — имя собеседника,
/// `skill` — навык проверки, `replace_reply` — заменить реплику рассказом.
pub fn apply_secret_turn(conversation: &mut Value, turn: &SecretTurn, name: &str, skill: &str, replace_reply: bool) {
    let Some(map) = conversation.as_object_mut() else {
        return;
    };
    let reply = js::s(map.get("npc_reply"));
    let who = if name.is_empty() { "Собеседник" } else { name };
    let mut replace = false;
    let addition = match turn {
        SecretTurn::Tells(secret) => {
            let ids = map.entry("disclosed_fact_ids").or_insert_with(|| Value::Array(Vec::new()));
            if !ids.is_array() {
                *ids = Value::Array(Vec::new());
            }
            let list = ids.as_array_mut().expect("массив");
            let named = list.iter().any(|id| id.as_str() == Some(secret.fact_id.as_str()));
            if !named {
                list.push(Value::String(secret.fact_id.clone()));
            }
            replace = replace_reply;
            let opening = match skill {
                "intimidation" => format!("{who} сдаётся."),
                "deception" => format!("{who} верит вам и проговаривается."),
                "insight" => format!("Вы ловите {who} на недомолвке — отпираться поздно."),
                _ => format!("{who} решается говорить."),
            };
            (replace_reply || (!named && !reply.contains(&secret.clue))).then(|| format!("{opening} {}", secret.clue)).filter(|_| !secret.clue.is_empty())
        }
        SecretTurn::Withholds { topic } => Some(format!("{who} что-то недоговаривает — о том, что касается темы «{topic}».")),
        SecretTurn::NothingHidden => Some(format!("Не похоже, что {who} что-то скрывает.")),
    };
    if let Some(addition) = addition {
        let joined = if replace || reply.trim().is_empty() { addition } else { format!("{}\n{addition}", reply.trim_end()) };
        map.insert("npc_reply".into(), Value::String(joined));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn named_sums_in_words_and_digits() {
        let amount = |message: &str| named_coin_offer(message).map(|offer| offer.amount_cp);
        assert_eq!(amount("Даю Ларсу пять золотых, пусть расскажет, кто переправлялся"), Some(500));
        assert_eq!(amount("Кладу на стол 5 зм"), Some(500));
        assert_eq!(amount("Сую ему десять монет"), Some(1_000));
        assert_eq!(amount("Протягиваю двадцать пять серебряных"), Some(250));
        assert_eq!(amount("Кладу перед Ларсом пять золотых монет: «Это тебе за память»"), Some(500));
        assert_eq!(amount("Сую стражнику монетку"), Some(100));
        assert_eq!(amount("Даю Ларсу золотой перстень"), None, "вещь, а не монета");
        assert_eq!(amount("Отсчитываю 3 зм и 5 см"), Some(350));
        assert_eq!(amount("Плачу Ларсу две серебрушки за переправу"), None, "плата за услугу — не подкуп");
        assert_eq!(amount("У меня пять золотых"), None, "без передачи");
        assert_eq!(amount("Не даю ему ни одной монеты"), None, "отрицание");
        assert_eq!(amount("Даю Ларсу совет"), None);
    }

    #[test]
    fn free_reply_skills() {
        assert_eq!(free_reply_social_skill("Слежу за Ларсом, не врёт ли он"), Some("insight"));
        assert_eq!(free_reply_social_skill("Хватаю Ларса за ворот и обещаю утопить, если не скажет правду"), Some("intimidation"));
        // Поступок без слов — свободное действие с карточкой броска (3.1), а не разговор.
        assert_eq!(free_reply_social_skill("Хватаю Ларса за ворот, подтаскиваю к краю пристани и держу над водой, пока не скажет имя."), None);
        assert_eq!(free_reply_social_skill("Хватаю Орена Фаля за грудки и прижимаю к стеллажу"), None);
        assert_eq!(free_reply_social_skill("Хватаю Ларса за ворот и требую имя"), Some("intimidation"));
        assert_eq!(free_reply_social_skill("Без лишних слов хватаю архивиста Орена Фаля за грудки и прижимаю к стеллажу: «Где последняя страница журнала?»"), Some("intimidation"));
        assert_eq!(free_reply_social_skill("Лгу королю Аресу, что нас прислал маршал"), Some("deception"));
        assert_eq!(free_reply_social_skill("Притворяюсь гонцом маршала"), Some("deception"));
        assert_eq!(free_reply_social_skill("Даю Ларсу пять золотых, пусть расскажет"), Some("persuasion"));
        assert_eq!(free_reply_social_skill("Убеждаю Ларса"), Some("persuasion"));
        assert_eq!(free_reply_social_skill("Иду к пристани"), None);
        assert_eq!(free_reply_social_skill("Бью Ларса по лицу"), None, "удар — нападение, а не запугивание");
    }

    #[test]
    fn relationship_follows_the_outcome() {
        use relationship_shift::*;
        let outcome = |skill: &str, success: bool| json!({ "skill": skill, "success": success, "degree": if success { "success" } else { "failure" } });
        let strong = json!({ "skill": "persuasion", "success": true, "degree": "strong_success" });
        let accepted = json!({ "amount_cp": 500, "dc_shift": -2, "insulted": false });
        let token = json!({ "amount_cp": 1, "dc_shift": 0, "insulted": false });
        assert_eq!(social_check_relationship_delta(&outcome("persuasion", true), None), PERSUASION_SUCCESS);
        assert_eq!(social_check_relationship_delta(&strong, None), PERSUASION_STRONG_SUCCESS);
        assert_eq!(social_check_relationship_delta(&outcome("persuasion", true), Some(&accepted)), BRIBE_ACCEPTED);
        assert_eq!(social_check_relationship_delta(&outcome("persuasion", true), Some(&token)), PERSUASION_SUCCESS, "мелочь — не подкуп");
        assert_eq!(social_check_relationship_delta(&outcome("persuasion", false), Some(&json!({ "amount_cp": 500, "dc_shift": -2, "insulted": true }))), BRIBE_REFUSED);
        assert_eq!(social_check_relationship_delta(&outcome("persuasion", false), None), 0);
        assert_eq!(social_check_relationship_delta(&outcome("intimidation", true), None), INTIMIDATION_SUCCESS);
        assert_eq!(social_check_relationship_delta(&outcome("intimidation", false), None), INTIMIDATION_FAILURE);
        assert_eq!(social_check_relationship_delta(&outcome("deception", false), None), DECEPTION_EXPOSED);
        assert_eq!(social_check_relationship_delta(&outcome("deception", true), None), 0);
        assert_eq!(social_check_relationship_delta(&outcome("insight", true), None), 0);
        assert_eq!(
            (PERSUASION_SUCCESS, PERSUASION_STRONG_SUCCESS, BRIBE_ACCEPTED, BRIBE_REFUSED, INTIMIDATION_SUCCESS, INTIMIDATION_FAILURE, DECEPTION_EXPOSED),
            (5, 8, 10, -10, -10, -15, -15)
        );
    }

    #[test]
    fn intent_infinitives_and_seduction() {
        assert_eq!(free_reply_social_skill("Я хочу сооблазнить Бранна"), Some("persuasion"));
        assert_eq!(free_reply_social_skill("Соблазняю трактирщицу"), Some("persuasion"));
        assert_eq!(free_reply_social_skill("Пытаюсь очаровать стражника"), Some("persuasion"));
        assert_eq!(free_reply_social_skill("Хочу подкупить Ларса пятью золотыми"), Some("persuasion"));
        assert_eq!(named_coin_offer("Хочу подкупить Ларса пятью золотыми").map(|offer| offer.amount_cp), Some(500));
        assert_eq!(free_reply_social_skill("Пытаюсь запугать Ларса"), Some("intimidation"));
        assert_eq!(free_reply_social_skill("Попробую соврать королю"), Some("deception"));
        assert_eq!(free_reply_social_skill("Не хочу его обманывать и не буду врать"), None, "отрицание");
    }

    #[test]
    fn addressee_is_named_before_the_topic() {
        assert_eq!(social_deed_head("Даю Ларсу пять золотых, пусть расскажет, кто переправлялся"), "Даю Ларсу пять золотых");
        assert_eq!(social_deed_head("Кладу на стол перед архивистом 5 золотых и прошу рассказать, что король скрывает"), "Кладу на стол перед архивистом 5 золотых и прошу ");
        assert_eq!(social_deed_head("Лгу королю Аресу, что нас прислал маршал"), "Лгу королю Аресу");
        assert_eq!(social_deed_head("Угрожаю Ларсу: «Скажи, кому светит плошка»"), "Угрожаю Ларсу");
        assert_eq!(social_deed_head("Слежу за Ларсом, не врёт ли он"), "Слежу за Ларсом, не врёт ли он");
    }

    #[test]
    fn coin_labels() {
        assert_eq!(coin_label(500), "5 зм");
        assert_eq!(coin_label(235), "2 зм 3 см 5 мм");
        assert_eq!(coin_label(0), "0 мм");
    }
}
