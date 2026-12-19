//! Короткая встреча двух уже отобранных видимых NPC. Это реплики для
//! показа, а не команды, обещания, перемещения или новые сведения мира.

use super::{arr, history, personality, ties, visible_pair, Impression, EMOTION_MINUTES};
use serde_json::{json, Value};
use sk_core::hash::sha256_hex;

type Exchange = [&'static str; 2];

fn response(effect: Impression, from: &str, to: &str, alternate: bool) -> (&'static str, Exchange) {
    use Impression::*;
    let kind = match effect {
        Respect | Reliable => "respect",
        Unreliable => "dispute",
        _ => "support",
    };
    let lines = match (effect, from, to, alternate) {
        (Theft, "resident-fema", "resident-jost", false) => ["Йост, у тебя пытались стащить добро! Всё на месте?", "Погоди, Фема, дай проверю. И за меня ты волнуешься!"],
        (Theft, "resident-fema", "resident-jost", true) => ["Йост, опять к тебе в карман лезут! Дай-ка я постою рядом.", "Постой, Фема. Вдвоём-то мы углядим."],
        (Theft, "resident-jost", "resident-fema", false) => ["Фема, у тебя пытались украсть. Я здесь, проверь пока всё.", "Спасибо, Йост. Аж руки задрожали."],
        (Theft, "resident-jost", "resident-fema", true) => ["Фема, опять кража чуть не вышла. Не отойду, пока не проверишь.", "Ох, Йост. Хорошо, что ты рядом."],
        (Respect, "astohan-ivara", "astohan-ares", false) => ["Ваше величество, ваш отказ от взятки стоит десятка приказов.", "Хочу, чтобы и без приказа у нас не брали."],
        (Respect, "astohan-ivara", "astohan-ares", true) => ["Вы снова отвергли взятку. Вот пример для караула.", "И для тех, кто им командует, Ивара."],
        (Respect, "astohan-ares", "astohan-ivara", false) => ["Ивара, за отказ от взятки благодарю. На вас можно положиться.", "Служу короне, ваше величество. Не кошельку."],
        (Respect, "astohan-ares", "astohan-ivara", true) => ["Снова отказались от денег, маршал. Ценю вашу стойкость.", "Пусть отвыкают предлагать, государь."],
        (Reliable, "resident-fema", "resident-jost", false) => ["Йост, ты и перед отрядом слово сдержал. Ну как тебя не ценить?", "А что мне потом людям в глаза не смотреть, Фема?"],
        (Unreliable, "resident-fema", "resident-jost", false) => ["Эх, Йост, как же так? Отряду обещал, а слова не сдержал.", "Знаю, Фема. И от твоих слов ещё совестнее."],
        (Assault, _, _, false) => ["Тебе после нападения помочь?", "Побудь рядом, ладно?"],
        (Assault, _, _, true) => ["После нападения не спеши. Дать руку?", "Постой тут. Мне бы дух перевести."],
        (Theft, _, _, false) => ["Тебя пытались обокрасть! Всё на месте?", "Дай проверю. Спасибо, что рядом."],
        (Theft, _, _, true) => ["У тебя что-то пытались стащить. Помочь проверить?", "Я проверю. Ты пока пригляди по сторонам."],
        (Cheating, _, _, false) => ["С тобой играли нечестно. Обидно, да?", "Ещё бы. Хорошо, что это заметили."],
        (Cheating, _, _, true) => ["Вот ведь, с тобой и за игрой плутуют!", "Спасибо, хоть ты на моей стороне."],
        (LetDown, _, _, false) => ["Обещали тебе и подвели. Чем помочь?", "Спасибо. Дай мне минуту подумать."],
        (LetDown, _, _, true) => ["Жаль, что отряд не сдержал слово перед тобой.", "Да уж. А ведь была надежда."],
        (Relief, _, _, false) => ["Всё-таки сдержали данное тебе слово!", "Да. Теперь на душе полегче."],
        (Relief, _, _, true) => ["Хорошо, что отряд тебя не подвёл. Всё как обещали?", "Да, тут уж не придерёшься."],
        (Respect, _, _, false) => ["За отказ от взятки тебя уважаю.", "Пусть свои монеты оставят себе."],
        (Respect, _, _, true) => ["Так им и надо. Сразу ясно, что тебя не подкупить.", "Знать бы, когда до них дойдёт."],
        (Reliable, _, _, false) => ["Слово перед отрядом сдержано. На тебя можно положиться.", "А как иначе? Договор есть договор."],
        (Reliable, _, _, true) => ["Отряду обещано и сделано. Вот это я ценю.", "Больше всего не люблю подводить людей."],
        (Unreliable, _, _, false) => ["А как же твоё слово отряду? Как теперь тебе верить?", "Знаю. Сейчас оправдания не помогут."],
        (Unreliable, _, _, true) => ["Ты опять нарушаешь слово перед отрядом. С меня хватит.", "Что ж, по делам и суди."],
    };
    (kind, lines)
}

// Направление задаёт тот, кому принадлежит первая реплика, а не порядок
// обхода клеток. Общие темы берём из уже установленных занятий и связей.
fn greeting(a: &str, b: &str, hour: u64) -> Option<Exchange> {
    Some(match (a, b) {
        ("astohan-ares", "astohan-ivara") if hour % 2 == 0 => ["Ивара, всегда ли стоит спешить?", "Когда ждут приказа, ваше величество."],
        ("astohan-ares", "astohan-ivara") => ["Сколько времени вам дать на доклад?", "Одну минуту. Остальное лучше потратить на дело."],
        ("astohan-ares", "astohan-oren") => ["Орен, какой записи вы верите?", "Той, что можно сверить с другой."],
        ("astohan-ivara", "astohan-oren") => ["Орен, можно покороче?", "Можно. Только за точность тогда не ручаюсь."],
        ("astohan-ares", "astohan-mira") => ["Мира, говорите прямо. Чего вы ждёте от меня?", "Чтобы за словом последовало дело, государь."],
        ("astohan-ivara", "astohan-mira") => ["Мне довольно места. Имена можете не называть.", "Тогда давайте над картой, маршал."],
        ("astohan-oren", "astohan-mira") => ["Могу записать с ваших слов?", "С моих, пожалуйста. Только без чужих имён."],
        ("astohan-ivara", "astohan-halvar") => ["За какую смену вы можете поручиться?", "За свою, маршал. Про другую врать не стану."],
        ("astohan-ares", "astohan-gedrik") => ["Гедрик, поберегите устав. Мне нужно ваше суждение.", "А вот тут я с уставом согласен, государь."],
        ("astohan-gedrik", "resident-sven") => ["По чему узнаешь своего в сумерках?", "Походку узнаю. А всё равно окликну."],
        ("astohan-gedrik", "resident-lina") => ["Лина, не ворчи. Караул по часам меняют.", "Хорошо бы ещё по часам и кормили."],
        ("resident-lina", "resident-sven") => ["Свен, хоть поесть успеваешь?", "А ты и на смене меня об этом спросишь?"],
        ("resident-vigo", "resident-lina") => ["Спорим, я на глаз столько же отмерю?", "Мерь, только последнему тоже оставь."],
        ("resident-fema", "resident-jost") if hour % 2 == 0 => ["Йост, а про свой ужин ты помнишь?", "Помню, Фема. Ты за двоих помнишь."],
        ("resident-fema", "resident-jost") => ["Опять про сменщика думаешь?", "А кому ещё о нём думать? Ты вот обо мне."],
        ("resident-dina", "resident-ster") => ["Сколько начинок ты ещё выдумаешь?", "А сколько гостей заглянет?"],
        ("resident-inna", "resident-nert") => ["Нерт, ты снасти дважды проверяешь?", "При тебе, Инна, и третий раз проверю."],
        ("resident-rask", "resident-sima") => ["Сима, а если чуть побыстрее?", "Тогда дважды чинить придётся. Быстрее выйдет?"],
        ("resident-dirk", "resident-auda") => ["А метка на тропе за крепкий грунт не поручится.", "Потому и спрашиваю, где лучше свернуть."],
        ("astohan-lomar", "astohan-eldrin") => ["Одно только слово, Элдрин. Разве это много?", "Порой одного слова и бывает слишком много."],
        ("astohan-trent", "astohan-eldrin") => ["Тебе не мешают эти расспросы?", "Пусть спрашивают. Я не тороплюсь с ответом."],
        ("astohan-trent", "astohan-lomar") => ["А кто потом за лес ответит, маг?", "Дай мне хоть договорить, страж."],
        ("astohan-kaelan", "astohan-cliffs-maid") => ["Прошу вас, говорите. Я слушаю.", "Спасибо, господин. Я лучше потише."],
        ("resident-port-tora", "resident-port-lut") => ["Лут, дай кобыле передохнуть.", "Я-то за. Только где встать, чтоб другим не мешать?"],
        ("resident-port-kaja", "resident-port-nes") => ["Нес, по сколько тюков считать?", "По два. Я на ходу, а ты вслух."],
        ("resident-knots-elsa", "resident-knots-tim") => ["Тим, а кто позже всех придёт?", "Тому и отложим первым! Я помню."],
        ("resident-knots-bor", "resident-knots-lea") => ["Лея, да я по скрипу любую лодку узнаю!", "Ну-ка, какой скрип у пустой?"],
        ("resident-knots-fin", "resident-knots-lea") => ["По ряби мель вернее видать.", "Тогда ты мне по ряби и покажешь, где пройти."],
        ("resident-knots-fin", "resident-knots-ina") => ["А если твою нитку рыбацким узлом?", "Ты леску тяни как хочешь, а мне парусину беречь."],
        ("resident-knots-gerd", "resident-knots-roy") => ["Рой, так мне объяснять или ты сам доскажешь?", "Ты объясняй, а я уж как-нибудь потерплю."],
        ("resident-ring-venta", "resident-ring-olm") => ["Ольм, когда можно разложить карты?", "Дай проверить, сухо ли. Потом хоть все сразу."],
        ("resident-dome-astri", "resident-dome-ten") => ["Тенн, как отличить блик от звезды?", "Сдвинься на волосок. Блик за тобой пойдёт."],
        _ => return None,
    })
}
/// Сервер передаёт ровно одну доступную для подхода пару. Порядок идентификаторов
/// не влияет на направление реакции. Показ одного события не повторяется при
/// смене ближайшего свидетеля, перемещении и переподключении с тем же ключом.
pub fn social_scene(state: &Value, visible_ids: &[&str]) -> Option<Value> {
    let &[first, second] = visible_ids else { return None };
    let (a, b) = if first < second { (first, second) } else { (second, first) };
    let (left, right) = visible_pair(state, a, b)?;
    let now = state["mechanics"]["world_time"]["elapsed_minutes"].as_u64()?;
    let forward = history(state, a, b, right, now);
    let backward = history(state, b, a, left, now);
    let latest = [(a, b, forward.recent(now)), (b, a, backward.recent(now))]
        .into_iter()
        .filter_map(|(from, to, event)| event.map(|(at, index, effect)| (at, index, from, to, effect)))
        .max_by_key(|(at, index, ..)| (*at, *index));
    let (from, to, kind, lines, token) = if let Some((_, index, from, to, effect)) = latest {
        let deed = arr(state["world_deeds"].get("deeds")).get(index)?;
        let bond = if from == a { &forward } else { &backward };
        let (kind, lines) = response(effect, from, to, bond.occurrences[effect as usize] % 2 == 0);
        (from, to, kind, lines, json!(["reaction", deed["id"]]))
    } else {
        if !personality::astohan(state) || ties::authored(a, b).is_none() {
            return None;
        }
        let hour = now / EMOTION_MINUTES;
        let (from, to, lines) = if forward.trust < 0 || backward.trust < 0 {
            let (ask, reply) = if forward.trust < 0 { (b, a) } else { (a, b) };
            (ask, reply, ["Есть минутка для разговора?", "Только давай без обещаний."])
        } else if let Some(lines) = greeting(a, b, hour) {
            (a, b, lines)
        } else {
            (b, a, greeting(b, a, hour).unwrap_or(["Найдётся минутка?", "Для тебя найдётся. Слушаю."]))
        };
        (from, to, "greeting", lines, json!(["greeting", a, b, hour]))
    };
    let digest = sha256_hex(token.to_string());
    Some(json!({"key":&digest[..24], "from":from, "to":to, "kind":kind, "lines":lines}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn every_authored_pair_has_its_own_short_exchange_in_the_right_order() {
        let mut spoken = HashSet::new();
        for &(a, b, _, _) in ties::PAIRS {
            let state = json!({
                "campaignConcept":{"world_template_id":"astohan-plains"},
                "mechanics":{"world_time":{"elapsed_minutes":0}},
                "social":{"npcs":[{"id":a,"name":"Первый","visibility":"party"},{"id":b,"name":"Второй","visibility":"public"}]}
            });
            let event = social_scene(&state, &[a,b]).expect("Встреча авторской пары");
            assert_eq!(event, social_scene(&state, &[b,a]).unwrap());
            assert_eq!(event["kind"], "greeting");
            let lines = greeting(event["from"].as_str().unwrap(), event["to"].as_str().unwrap(), 0)
                .unwrap_or_else(|| panic!("У пары {a} и {b} нет своего разговора"));
            assert_eq!(event["lines"], json!(lines));
            assert!(spoken.insert(lines));
            assert!(lines.iter().all(|text| (1..=100).contains(&text.chars().count())));
        }
    }

    #[test]
    fn each_repeated_deed_has_a_second_exchange_without_changing_the_kind() {
        use Impression::*;
        for effect in [Assault, Theft, Cheating, LetDown, Relief, Respect, Reliable, Unreliable] {
            for (a, b) in [("a","b"), ("resident-fema","resident-jost"), ("astohan-ares","astohan-ivara")] {
                let (kind, first) = response(effect, a, b, false);
                let (next_kind, second) = response(effect, a, b, true);
                assert_eq!(kind, next_kind);
                assert_ne!(first, second);
                assert!(first.into_iter().chain(second).all(|text| (1..=100).contains(&text.chars().count())));
            }
        }
    }
}
