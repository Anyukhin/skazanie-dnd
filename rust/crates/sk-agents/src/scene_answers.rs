//! Ответ ведущего на заявку, у которой нет ни цели, ни препятствия.
//!
//! Раньше такая заявка возвращалась встречным вопросом: «Чего герой хочет
//! добиться: «…»? Можно, например, …». Живой ведущий так не делает. На «что
//! здесь есть?» он описывает место, а жест для атмосферы («сажусь у огня»)
//! просто случается — и сцена идёт дальше. Здесь — оба ответа, без модели и
//! только из подтверждённого состояния: название места, настроение сцены,
//! подписанные предметы на открытой части карты, присутствующие и известная
//! отряду дорога.
//!
//! Правила текста те же, что у [`crate::living_narration`]: имя героя в
//! именительном падеже, глаголы в настоящем времени, ничего сверх состояния.
//! Слова игрока ведущий не пересказывает своими глаголами (род и лицо серверу
//! неизвестны), а приводит как сказанные.
//!
//! Модуль Rust-only. Включает его сервер
//! (`AutonomousCampaignOrchestrator::with_living_scene`); без включения ответ
//! прежний — на нём стоят замороженные эталоны JS.

use sk_core::{re, text};

use crate::living_narration::{people_line, recently_said};

/// Что известно о сцене в момент заявки.
#[derive(Debug, Clone, Default)]
pub struct SceneAnswerContext {
    pub hero_name: String,
    /// Название места (`scene.location`).
    pub location: String,
    /// Часть места, где стоит герой (подпись зоны карты), если она есть.
    pub area: String,
    /// Настроение сцены (`scene.mood`): перечень деталей одной строкой.
    pub mood: String,
    /// Подписанные предметы на открытой части карты, без повторов.
    pub sights: Vec<String>,
    /// Те, с кем здесь можно говорить.
    pub people: Vec<String>,
    /// Ближайшее известное отряду место, куда ведёт дорога.
    pub onward: String,
    /// Последние ответы рассказчика — чтобы не повторяться дословно.
    pub recent: Vec<String>,
    /// Номер варианта фразы (от версии состояния).
    pub variant: usize,
}

fn clean(value: &str, maximum: usize) -> String {
    text::head(text::trim(&text::replace_all(re!(r"\s+", "gu"), value, " ")), maximum)
}

fn sentence(value: &str) -> String {
    let value = text::replace_first(re!(r"[.!?…\s]+$", "u"), text::trim(value), "");
    if value.is_empty() {
        String::new()
    } else {
        format!("{value}.")
    }
}

fn lower_first(value: &str) -> String {
    let mut chars = value.chars();
    match chars.next() {
        Some(first) => first.to_lowercase().chain(chars).collect(),
        None => String::new(),
    }
}

/// Заявка — вопрос о месте целиком: «что здесь есть?», «осматриваюсь»,
/// «где мы?», «опиши зал». Осмотр конкретной вещи («осматриваю стол») сюда не
/// входит: у него есть цель, и его решает проверка.
pub fn asks_about_the_place(value: &str) -> bool {
    let value = clean(value, 1_000);
    text::test(
        re!(
            r"(?<![\p{L}\p{M}])(?:что\s+(?:(?:я|мы|герой)\s+)?(?:здесь|тут|вокруг|рядом|в\s+\p{L}+)?\s*(?:вижу|видим|видно|видит|есть|находится|интересного|примечательного)|что\s+(?:здесь|тут|вокруг)|где\s+(?:я|мы)(?:\s+(?:оказал\p{L}*|находи\p{L}*))?|как\s+(?:здесь|тут)\s+(?:всё\s+)?выглядит|как\s+выглядит\s+(?:это\s+)?(?:место|зал|комната|галерея|двор|улица|пещера|лагерь)|опиш\p{L}*\s+(?:мне\s+)?(?:это\s+)?(?:место|зал|комнату|сцену|обстановку|окружение|галерею|двор|улицу|пещеру|лагерь)|(?:осматриваюсь|осматриваемся|оглядываюсь|оглядываемся|осмотрюсь|огляжусь|озираюсь|озираемся)(?![\p{L}\p{M}]))",
            "iu"
        ),
        &value,
    )
}

/// Описание места словами ведущего: где отряд, что на виду, кто рядом, куда
/// ведёт дорога. Пустая строка — описывать нечем (нет ни места, ни деталей).
pub fn place_description(context: &SceneAnswerContext) -> String {
    let location = clean(&context.location, 80);
    let area = clean(&context.area, 80);
    let mood = clean(&context.mood, 240);
    let mut parts: Vec<String> = Vec::new();
    let place = match (location.is_empty(), area.is_empty() || text::lower(&area) == text::lower(&location)) {
        (false, false) => format!("{location}, {}", lower_first(&area)),
        (false, true) => location.clone(),
        (true, false) => area.clone(),
        (true, true) => String::new(),
    };
    if !place.is_empty() && !mood.is_empty() {
        parts.push(sentence(&format!("{place}: {}", lower_first(&mood))));
    } else if !place.is_empty() {
        parts.push(sentence(&place));
    } else if !mood.is_empty() {
        parts.push(sentence(&mood));
    }
    let sights: Vec<String> = context.sights.iter().map(|sight| lower_first(&clean(sight, 60))).filter(|sight| !sight.is_empty()).take(5).collect();
    match sights.as_slice() {
        [] => {}
        [one] => parts.push(format!("На виду — {one}.")),
        [head @ .., last] => parts.push(format!("На виду — {} и {last}.", head.join(", "))),
    }
    let people: Vec<String> = context.people.iter().map(|name| clean(name, 60)).filter(|name| !name.is_empty()).collect();
    match people.as_slice() {
        [] => {}
        [_] | [_, _] => parts.push(people_line(&people, context.variant)),
        [head @ .., last] => parts.push(format!("Здесь {} и {last}.", head[..head.len().min(4)].join(", "))),
    }
    let onward = clean(&context.onward, 80);
    if !onward.is_empty() {
        parts.push(format!("Дорога отсюда ведёт в «{onward}»."));
    }
    parts.join(" ")
}

/// Ответ на вопрос о месте. `None` — заявка не об этом или описывать нечем.
pub fn look_around_answer(value: &str, context: &SceneAnswerContext) -> Option<String> {
    if !asks_about_the_place(value) {
        return None;
    }
    let description = place_description(context);
    if description.is_empty() {
        return None;
    }
    let tail = if context.sights.is_empty() {
        "Присмотреться к чему-то одному — назовите, к чему: ведущий скажет, что видно, или попросит бросок."
    } else {
        "Присмотреться к чему-то одному — назовите вещь: ведущий скажет, что видно, или попросит бросок."
    };
    Some(format!("{description} {tail}"))
}

/// Жест без цели и препятствия случается сам: ведущий принимает слова игрока,
/// напоминает, что вокруг, и передаёт ход обратно — без встречного вопроса.
/// Заявка называет вещь или цель словами («проверяю донесение на подделку»,
/// «достаю верёвку и проверяю её»): после глаголов осмотра и служебных слов
/// остаётся содержательное слово. Такую заявку нельзя молча переносить на
/// случайный предмет обстановки рядом с героем.
pub fn names_its_own_object(value: &str) -> bool {
    let lowered = text::lower(&clean(value, 1_000));
    let filler = re!(
        r"(?<![\p{L}\p{M}])(?:осмотр\p{L}*|осматр\p{L}*|изуч\p{L}*|прочит\p{L}*|чита\p{L}*|провер\p{L}*|обыск\p{L}*|ищ\p{L}*|найт\p{L}*|отыск\p{L}*|внимательн\p{L}*|тщательн\p{L}*|осторожн\p{L}*|быстр\p{L}*|ещё|еще|раз|снова|опять|это|этот|эту|его|её|ее|их|тут|здесь|рядом|вокруг|всё|все|предмет\p{L}*|объект\p{L}*|вещ\p{L}*|штук\p{L}*|что|там|то|я|мы|и|а|на|в|у|с|к|по|за|под|над)(?![\p{L}\p{M}])",
        "giu"
    );
    let rest = text::replace_all(filler, &lowered, " ");
    text::test(re!(r"\p{L}{4,}", "u"), &rest)
}

/// Вопрос о своих вещах: «что у меня с собой?», «сколько у меня золота?».
pub fn asks_about_belongings(value: &str) -> bool {
    text::test(
        re!(
            r"(?<![\p{L}\p{M}])(?:что\s+у\s+(?:меня|нас|героя)\s+(?:с\s+собой|есть|в\s+\p{L}+)|сколько\s+у\s+(?:меня|нас)\s+\p{L}+|(?:мо[йяеёи]|сво[йяеёи])\p{L}*\s+(?:инвентар|рюкзак|сумк|кошел|вещ|снаряжени)\p{L}*|(?:открываю|проверяю|смотрю|заглядываю\s+в)\s+(?:сво[йюеи]\p{L}*\s+)?(?:инвентар|рюкзак|сумк|кошел)\p{L}*)",
            "iu"
        ),
        &clean(value, 1_000),
    )
}

/// Ответ на вопрос о своих вещах из листа героя: монеты и предметы с числом.
/// `coins` — платина, золото, серебро, медь.
pub fn belongings_answer(value: &str, hero_name: &str, items: &[(String, i64)], coins: [i64; 4]) -> Option<String> {
    if !asks_about_belongings(value) {
        return None;
    }
    let hero = clean(hero_name, 80);
    let hero = if hero.is_empty() { "Герой".to_string() } else { hero };
    let purse: Vec<String> = coins.iter().zip(["пм", "зм", "см", "мм"]).filter(|(amount, _)| **amount > 0).map(|(amount, unit)| format!("{amount} {unit}")).collect();
    let purse = if purse.is_empty() { "В кошеле пусто.".to_string() } else { format!("В кошеле: {}.", purse.join(", ")) };
    let listed: Vec<String> = items
        .iter()
        .filter(|(name, _)| !name.is_empty())
        .take(12)
        .map(|(name, quantity)| if *quantity > 1 { format!("{} ×{quantity}", lower_first(name)) } else { lower_first(name) })
        .collect();
    let carried = if listed.is_empty() {
        "С собой ничего нет.".to_string()
    } else if items.len() > listed.len() {
        format!("С собой: {} и ещё {} — полный список во вкладке «Вещи».", listed.join(", "), items.len() - listed.len())
    } else {
        format!("С собой: {}.", listed.join(", "))
    };
    Some(format!("{hero} проверяет поклажу. {purse} {carried}"))
}

/// Вопрос ведущему или враждебное действие — не жест для атмосферы: первое
/// ждёт ответа, второе — правил, а не «никто не мешает».
fn is_not_a_gesture(value: &str) -> bool {
    crate::hostile_words::mentions_attack(value)
        || text::test(re!(r"\?|(?<![\p{L}\p{M}])(?:могу\s+ли|можно\s+ли|узна[её]т\s+ли|есть\s+ли|поговорить|отказываюсь|отказываемся|обвиняю|обвиняем|требую|требуем)(?![\p{L}\p{M}])", "iu"), value)
        || text::test(
            re!(
                r"(?<![\p{L}\p{M}])(?:выхватыва|приставля|замахива|бью|удар[яи]|атаку|нападаю|убива|режу|колю|рублю|стреля|душу|хватаю\s+за|угрожа|краду|ворую|вытаскиваю\s+у|поджига|ломаю|швыря|толка)\p{L}*|(?:к\s+горлу|или\s+пожалеешь|или\s+умр)",
                "iu"
            ),
            value,
        )
}

/// Осмотр, поиск, проверка, вскрытие — попытка что-то узнать или добыть: её
/// исход решают правила, а не «никто не мешает».
fn seeks_an_outcome(value: &str) -> bool {
    text::test(
        re!(
            r"(?<![\p{L}\p{M}])(?:провер|осматр|осмотр|изуча|изучи|обыск|ищу|ищем|разыск|простук|прощуп|подслуш|выслеж|вскрыв|взлам|открыва|отпира|расшифр|перевож|читаю|вчитыва|сверя|допраш|расспраш|выясня|убежда|уговар|обманыва|подкупа|торгу)\p{L}*",
            "iu"
        ),
        value,
    )
}

/// «Делаю что-нибудь», «делаю нечто невнятное с воздухом» — действие не
/// названо: принимать нечего, ведущий переспрашивает.
fn names_no_action(value: &str) -> bool {
    text::test(
        re!(
            r"(?<![\p{L}\p{M}])(?:дела|сдела|соверша|предпринима)\p{L}*\s+(?:хоть\s+)?(?:что-нибудь|что-то|что-либо|кое-что|нечто|что\s+угодно)(?![\p{L}\p{M}])",
            "iu"
        ),
        value,
    )
}

pub fn gesture_answer(value: &str, context: &SceneAnswerContext) -> Option<String> {
    if is_not_a_gesture(value) || seeks_an_outcome(value) || names_no_action(value) {
        return None;
    }
    let quote = text::replace_first(re!(r"[.!?…\s]+$", "u"), &clean(value, 300), "");
    if quote.is_empty() {
        return None;
    }
    let hero = clean(&context.hero_name, 80);
    let hero = if hero.is_empty() { "Герой".to_string() } else { hero };
    let accepted = [
        format!("{hero}: «{quote}». Так и происходит — броска это не требует."),
        format!("«{quote}», — и никто не мешает: {hero} делает задуманное без броска."),
        format!("{hero}: «{quote}». Ничто этому не препятствует, и кости остаются в стороне."),
    ];
    let mut parts = vec![accepted[context.variant % accepted.len()].clone()];
    // Одна деталь места, если она ещё не звучала: настроение сцены или кто
    // рядом — по очереди, а каждый третий раз жест остаётся без детали. Ответ
    // без коммита в хронику состояния не попадает, поэтому одной проверки
    // «уже звучало» мало.
    let mood = clean(&context.mood, 240);
    let people: Vec<String> = context.people.iter().map(|name| clean(name, 60)).filter(|name| !name.is_empty()).collect();
    let mood_fresh = !mood.is_empty() && !recently_said(&context.recent, &mood);
    let people_text = if people.is_empty() { String::new() } else { people_line(&people[..people.len().min(2)], context.variant) };
    let people_fresh = !people_text.is_empty() && !recently_said(&context.recent, &people_text);
    match (context.variant / accepted.len()) % 3 {
        0 if mood_fresh => parts.push(sentence(&format!("Вокруг — {}", lower_first(&mood)))),
        0 | 1 if people_fresh => parts.push(people_text),
        1 if mood_fresh => parts.push(sentence(&format!("Вокруг — {}", lower_first(&mood)))),
        _ => {}
    }
    // Куда сцена может пойти дальше — утверждением, а не вопросом к игроку.
    let onward = clean(&context.onward, 80);
    // Формулировка меняется от жеста к жесту: одна и та же концовка три раза
    // подряд читалась как шаблон.
    let turn = (context.variant / 2) % 3;
    let next = match (people.first(), onward.is_empty()) {
        (Some(name), false) => [
            format!("Сцена ждёт следующего шага: рядом {name} — можно заговорить, а дорога ведёт в «{onward}»."),
            format!("{name} по-прежнему здесь, и путь в «{onward}» открыт."),
            format!("Дальше — разговор с тем, кто рядом, или дорога в «{onward}»."),
        ][turn].clone(),
        (Some(name), true) => [
            format!("Сцена ждёт следующего шага: рядом {name} — можно заговорить."),
            format!("{name} по-прежнему здесь."),
            "Дальше — разговор с тем, кто рядом, или осмотр места.".to_string(),
        ][turn].clone(),
        (None, false) => [
            format!("Сцена ждёт следующего шага: дорога ведёт в «{onward}»."),
            format!("Путь в «{onward}» открыт."),
            format!("Дальше — осмотр места или дорога в «{onward}»."),
        ][turn].clone(),
        (None, true) => [
            "Сцена ждёт следующего шага: можно осмотреться или двинуться дальше.",
            "Место в распоряжении отряда.",
            "Дальше — осмотр места или путь прочь.",
        ][turn].to_string(),
    };
    parts.push(next);
    Some(parts.join(" "))
}

/// Ответ на заявку, которую судья не смог прочитать (маршрут `clarify`):
/// вместо «не совсем понял» ведущий называет, кто и что есть в сцене, — у
/// игрока появляется, за что взяться. `None` — назвать нечего.
pub fn unclear_answer(value: &str, context: &SceneAnswerContext) -> Option<String> {
    let quote = text::replace_first(re!(r"[.!?…\s]+$", "u"), &clean(value, 200), "");
    let people: Vec<String> = context.people.iter().map(|name| clean(name, 60)).filter(|name| !name.is_empty()).take(5).collect();
    let sights: Vec<String> = context.sights.iter().map(|sight| lower_first(&clean(sight, 60))).filter(|sight| !sight.is_empty()).take(4).collect();
    if quote.is_empty() || (people.is_empty() && sights.is_empty()) {
        return None;
    }
    let hero = clean(&context.hero_name, 80);
    let hero = if hero.is_empty() { "герой".to_string() } else { hero };
    let mut parts = vec![format!("«{quote}» — в сцене нет того, к кому или к чему это обращено.")];
    if !people.is_empty() {
        parts.push(sentence(&format!("Рядом: {}", people.join(", "))));
    }
    if !sights.is_empty() {
        parts.push(sentence(&format!("На виду: {}", sights.join(", "))));
    }
    parts.push(format!("Назовите, с кем или с чем из этого действует {hero}, — и заявка пойдёт в дело."));
    Some(parts.join(" "))
}

/// Ответ на заявку без цели: описание места на вопрос о нём, иначе — принятый жест.
pub fn scene_answer(value: &str, context: &SceneAnswerContext) -> Option<String> {
    if text::test(re!(r"^(?:я\s+|мы\s+)?требу(?:ю|ем)\s+отречения(?!\p{L})", "iu"), value) {
        return Some("Одного требования недостаточно для смены власти. Можно обратиться к правителю лично или предъявить доказательства при дворе.".into());
    }
    if text::test(re!(r"(?<!\p{L})(?:солгал[аи]?|обманул[аи]?|лжет|лжёт|лгут)(?!\p{L})", "iu"), value) {
        return Some("Пока это лишь слова. Чтобы проверить их, расспросите свидетеля или найдите подтверждение в записях.".into());
    }
    look_around_answer(value, context).or_else(|| gesture_answer(value, context))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn questions_and_hostile_acts_are_not_gestures_and_belongings_are_listed() {
        assert!(gesture_answer("Выхватываю меч и приставляю его к горлу архивариуса: «Говори, или пожалеешь».", &gallery()).is_none());
        assert!(gesture_answer("Узнаёт ли он кого-нибудь из тех, кто в зале?", &gallery()).is_none());
        assert!(gesture_answer("Сажусь в кресло и жду", &gallery()).is_some());
        // Действие не названо — принимать нечего; названный жест с «что-нибудь» остаётся жестом.
        assert!(gesture_answer("Делаю что-нибудь", &gallery()).is_none());
        assert!(gesture_answer("Делаю нечто невнятное с воздухом вокруг", &gallery()).is_none());
        assert!(gesture_answer("Наливаю себе что-нибудь выпить и сажусь к огню", &gallery()).is_some());
        assert!(gesture_answer("Проверяю донесение на подделку: печать, почерк, чернила.", &gallery()).is_none());
        let answer = belongings_answer("Что у меня с собой? Сколько у меня золота и зелий?", "Торвальд", &[("Длинный меч".into(), 1), ("Зелье лечения".into(), 2)], [0, 15, 3, 0]).expect("ответ");
        assert_eq!(answer, "Торвальд проверяет поклажу. В кошеле: 15 зм, 3 см. С собой: длинный меч, зелье лечения ×2.");
        assert!(belongings_answer("Осматриваю рюкзак убитого", "Торвальд", &[], [0; 4]).is_none());
    }

    #[test]
    fn a_request_with_its_own_object_is_told_apart_from_a_bare_look() {
        assert!(names_its_own_object("Проверяю донесение на подделку: печать, почерк, чернила."));
        assert!(names_its_own_object("Достаю верёвку и крюк из рюкзака и проверяю, выдержат ли они мой вес."));
        assert!(!names_its_own_object("Осматриваю это внимательно"));
        assert!(!names_its_own_object("Изучаю предмет рядом ещё раз"));
    }

    #[test]
    fn an_unreadable_request_names_who_and_what_is_here() {
        let answer = unclear_answer("Кладу пять золотых перед слугой.", &gallery()).expect("ответ");
        assert!(answer.contains("Король Арес") && answer.contains("колонна") && !answer.contains("Не совсем понял"), "{answer}");
        assert!(unclear_answer("Хм", &SceneAnswerContext { people: Vec::new(), sights: Vec::new(), ..gallery() }).is_none());
    }

    fn gallery() -> SceneAnswerContext {
        SceneAnswerContext {
            hero_name: "Виден Кром".into(),
            location: "Штормберг".into(),
            area: "Королевская галерея".into(),
            mood: "ветер с моря, военные карты и невысказанная вина".into(),
            sights: vec!["Стол с картой".into(), "Колонна".into(), "Ковёр".into()],
            people: vec!["Король Арес".into(), "Маршал Ивара Тейн".into(), "Орен Фаль".into()],
            onward: "Пепельная застава".into(),
            recent: Vec::new(),
            variant: 0,
        }
    }

    #[test]
    fn questions_about_the_place_are_recognised_and_object_inspection_is_not() {
        for phrase in [
            "Оглядываю галерею: что здесь есть интересного?",
            "Что я вижу?",
            "что тут есть",
            "Где мы?",
            "Осматриваюсь.",
            "Оглядываюсь по сторонам",
            "Опиши зал",
            "Как здесь всё выглядит?",
            "Что вокруг?",
        ] {
            assert!(asks_about_the_place(phrase), "{phrase}");
        }
        for phrase in ["Осматриваю донесения на столе", "Обыскиваю сундук", "Спрашиваю короля о драконе", "Сажусь в кресло и жду", "Иду к воротам"] {
            assert!(!asks_about_the_place(phrase), "{phrase}");
        }
    }

    #[test]
    fn place_is_described_from_confirmed_scene_details() {
        let answer = look_around_answer("Что здесь есть интересного?", &gallery()).expect("описание");
        assert!(answer.starts_with("Штормберг, королевская галерея: ветер с моря, военные карты и невысказанная вина."), "{answer}");
        assert!(answer.contains("На виду — стол с картой, колонна и ковёр."), "{answer}");
        assert!(answer.contains("Здесь Король Арес, Маршал Ивара Тейн и Орен Фаль."), "{answer}");
        assert!(answer.contains("Дорога отсюда ведёт в «Пепельная застава»."), "{answer}");
        assert!(!answer.contains("хочет добиться") && !answer.contains("Можно, например"), "{answer}");
        // Нечем описывать — ответа нет, и заявка идёт прежним путём.
        assert_eq!(look_around_answer("Что здесь есть?", &SceneAnswerContext::default()), None);
        // Место без деталей — одно название, без пустых «На виду».
        let bare = SceneAnswerContext { location: "Старая мельница".into(), ..SceneAnswerContext::default() };
        let answer = look_around_answer("Где мы?", &bare).expect("описание");
        assert!(answer.starts_with("Старая мельница. Присмотреться"), "{answer}");
    }

    #[test]
    fn a_gesture_happens_without_a_counter_question() {
        let answer = scene_answer("Сажусь в кресло и жду, что будет дальше.", &gallery()).expect("ответ");
        assert!(answer.starts_with("Виден Кром: «Сажусь в кресло и жду, что будет дальше». Так и происходит"), "{answer}");
        assert!(answer.contains("Вокруг — ветер с моря"), "{answer}");
        assert!(answer.contains("рядом Король Арес — можно заговорить, а дорога ведёт в «Пепельная застава»"), "{answer}");
        assert!(!answer.contains('?'), "встречного вопроса нет: {answer}");
        // Тупиковых шаблонов стенда прохождения (`DEAD_END`) в тексте нет.
        let lowered = text::lower(&answer);
        for pattern in ["хочет добиться", "действие недоступно", "зацепки нет", "пока ничего не меняется", "не понял", "ничего не происходит", "сначала уточн"] {
            assert!(!lowered.contains(pattern), "«{pattern}» в ответе: {answer}");
        }
    }

    #[test]
    fn a_detail_already_said_is_not_repeated_and_variants_differ() {
        let mut context = gallery();
        context.recent = vec!["Вокруг — ветер с моря, военные карты и невысказанная вина.".into()];
        let answer = gesture_answer("Грею руки у жаровни", &context).expect("ответ");
        assert!(!answer.contains("ветер с моря"), "{answer}");
        let first = gesture_answer("Грею руки у жаровни", &gallery()).expect("ответ");
        let second = gesture_answer("Грею руки у жаровни", &SceneAnswerContext { variant: 1, ..gallery() }).expect("ответ");
        assert_ne!(first, second);
        // Деталь места чередуется: настроение, кто рядом, без детали.
        let with_people = gesture_answer("Грею руки у жаровни", &SceneAnswerContext { variant: 3, ..gallery() }).expect("ответ");
        assert!(with_people.contains("Король Арес") && with_people.contains("Маршал Ивара Тейн") && !with_people.contains("ветер с моря"), "{with_people}");
        let bare = gesture_answer("Грею руки у жаровни", &SceneAnswerContext { variant: 6, ..gallery() }).expect("ответ");
        assert!(!bare.contains("ветер с моря") && !bare.contains("Маршал"), "{bare}");
        // Пустая сцена — всё равно ответ без вопроса.
        let alone = gesture_answer("Жду", &SceneAnswerContext::default()).expect("ответ");
        assert!(alone.starts_with("Герой: «Жду»."), "{alone}");
        assert!(alone.ends_with("можно осмотреться или двинуться дальше."), "{alone}");
        assert_eq!(gesture_answer("  ", &gallery()), None);
    }
}
