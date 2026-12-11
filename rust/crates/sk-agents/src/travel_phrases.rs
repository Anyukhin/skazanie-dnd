//! Фразы об уходе, которых разбор ухода не знает (план Асстохана, задача 3.1).
//!
//! Модуля JS у этого файла нет. Разбор ухода
//! (`sk_scenario::party_exit_intent::detect_party_exit_request`) перенесён с JS
//! и заморожен эталоном: он знает «идём в …», «уходим из …», но не «отряд
//! выезжает к …» и не «сразу идём дальше в …». Здесь такая фраза
//! пересказывается знакомыми ему словами, и только тогда, когда прежний разбор
//! промолчал. Вторая часть — прямой ответ на «идём дальше» без названного
//! места: знакомые отряду дороги вместо вопроса «чего герой хочет добиться».

use serde_json::Value;
use sk_core::{js, re, text};

use crate::free_action_adjudication::clean;
use crate::scene_architect::known_destinations_from;

/// Убираем уточнение о составе отряда только у прямой заявки. И голосование,
/// и отказ для неизвестного места должны разбирать одну и ту же дорогу.
pub(crate) fn group_travel(value: &str) -> Option<String> {
    let group = re!(
        r"^(?:мы\s+)?(ид[её]м|едем|пойд[её]м|поедем|отправляемся|направляемся|двигаемся|выдвигаемся|уходим)\s+(?:всей\s+группой|всем\s+отрядом)\s+(?=(?:в|во|на|к|ко|до|из)\s)",
        "iu"
    );
    (!value.contains('?') && text::test(group, value)).then(|| text::replace_first(group, value, "$1 "))
}

/// Пересказ заявки об уходе словами, которые знает разбор ухода. `None` —
/// пересказывать нечего.
pub fn rephrased_travel(value_text: &str) -> Option<String> {
    let value = clean(value_text, 2_000);
    if value.is_empty() {
        return None;
    }
    if let Some(travel) = group_travel(&value) {
        return Some(travel);
    }
    // «Отряд выезжает из Штормберга» — о себе в третьем лице.
    let party_leaves = re!(r"(?<![\p{L}\p{M}])(?:(?:наш\s+)?отряд|группа|партия)\s+покидает(?![\p{L}\p{M}])", "giu");
    let party_goes_away = re!(r"(?<![\p{L}\p{M}])(?:(?:наш\s+)?отряд|группа|партия)\s+уходит(?![\p{L}\p{M}])", "giu");
    let party_heads = re!(
        r"(?<![\p{L}\p{M}])(?:(?:наш\s+)?отряд|группа|партия|мы(?:\s+все)?|все\s+вместе)\s+(?:выезжа(?:ет|ем)|уезжа(?:ет|ем)|выступа(?:ет|ем)|отправля(?:ется|емся)|направля(?:ется|емся)|трогае(?:тся|мся)|ид[её]т|едет|скач(?:ет|ем)|движется|двигается|выдвигается)(?![\p{L}\p{M}])",
        "giu"
    );
    // Глаголы дороги, которых нет в словаре разбора.
    let unknown_verbs = re!(r"(?<![\p{L}\p{M}])(?:выезжа(?:ем|ю)|уезжа(?:ем|ю)|выступаем|трогаемся|скачем|отбываем)(?![\p{L}\p{M}])", "giu");
    // «Сразу идём дальше в Митглайд»: наречие между глаголом и предлогом.
    let fillers = re!(
        r"(?<![\p{L}\p{M}])(ид[её]м|иду|едем|еду|пойд[её]м|поедем|отправляемся|направляемся|двигаемся|выдвигаемся|уходим)\s+(?:(?:сразу|прямо|дальше|скорее|теперь|немедленно|тут\s+же|сейчас\s+же|наконец)\s+)+(?=(?:в|во|на|к|ко|до|из|отсюда)\s)",
        "giu"
    );
    let mut rephrased = text::replace_all(party_leaves, &value, "покидаем");
    rephrased = text::replace_all(party_goes_away, &rephrased, "уходим");
    rephrased = text::replace_all(party_heads, &rephrased, "едем");
    rephrased = text::replace_all(unknown_verbs, &rephrased, "едем");
    rephrased = text::replace_all(fillers, &rephrased, "${1} ");
    (rephrased != value).then_some(rephrased)
}

/// «Идём дальше», «можем ли мы двигаться дальше», «куда теперь» — без места.
fn asks_onward(value: &str) -> bool {
    text::test(
        re!(
            r"(?<![\p{L}\p{M}])(?:(?:можем|можно)\s+ли\s+(?:мы\s+|нам\s+)?(?:идти|двигаться|ехать|пройти|продолжать)\s+дальше|(?:действу\p{L}*|ид[её]м|иду|двигаемся|двигаюсь|едем|продолжаем|продолжим)\s+дальше|что\s+(?:теперь|дальше)|куда\s+(?:нам\s+|мы\s+|мне\s+)?(?:теперь|дальше|идти|ехать|можно\s+(?:идти|пойти|поехать)))(?![\p{L}\p{M}])",
            "iu"
        ),
        value,
    )
}

/// Прямой ответ на «идём дальше» без названного места: знакомые отряду дороги
/// с карты мира. Следующее место сюжета не подсказывается — только то, что
/// отряд уже знает. В бою и на фразу с названным местом — `None`.
pub fn onward_answer(value_text: &str, state: &Value) -> Option<String> {
    if js::truthy(state.get("mechanics").and_then(|mechanics| mechanics.get("combat")).and_then(|combat| combat.get("active"))) {
        return None;
    }
    let value = clean(value_text, 400);
    if !asks_onward(&value) || text::test(re!(r#"[«"“„]"#, "u"), &value) {
        return None;
    }
    let names: Vec<String> = known_destinations_from(state).iter().map(|entry| clean(&js::s(entry.get("name")), 80)).filter(|name| !name.is_empty()).take(6).collect();
    Some(if names.is_empty() {
        "Знакомых дорог отсюда на карте мира пока нет. Осмотритесь или расспросите здешних — путь появится на карте. Попытка ничего не расходует.".to_string()
    } else {
        format!("Отряд может идти дальше. Знакомые дороги отсюда: {}. Назовите место — «идём в …», — и отряд решит голосованием. Попытка ничего не расходует.", names.join(", "))
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn unknown_travel_wording_is_retold() {
        assert_eq!(rephrased_travel("Отряд выезжает из Штормберга к Пепельной заставе.").as_deref(), Some("едем из Штормберга к Пепельной заставе."));
        assert_eq!(rephrased_travel("Не задерживаемся в столице, сразу идём дальше в Митглайд.").as_deref(), Some("Не задерживаемся в столице, сразу идём в Митглайд."));
        assert_eq!(rephrased_travel("Забираем лошадей и уезжаем из Иволги").as_deref(), Some("Забираем лошадей и едем из Иволги"));
        assert_eq!(rephrased_travel("Отряд покидает заставу и уходит на юг").as_deref(), Some("покидаем заставу и уходит на юг"));
        assert_eq!(rephrased_travel("Отряд уходит на юг").as_deref(), Some("уходим на юг"));
        assert_eq!(rephrased_travel("Идём всей группой на Пепельную заставу.").as_deref(), Some("Идём на Пепельную заставу."));
        assert_eq!(rephrased_travel("Идём всем отрядом в Митглайд?"), None);
        assert_eq!(rephrased_travel("Обсуждаем, как идём всей группой на заставу"), None);
        assert_eq!(rephrased_travel("Не идём всей группой на заставу"), None);
        // Знакомые разбору слова не трогаются.
        assert_eq!(rephrased_travel("Идём в Митглайд."), None);
        assert_eq!(rephrased_travel("Осматриваю засов ворот"), None);
    }

    #[test]
    fn onward_question_lists_known_roads() {
        let state = json!({
            "scene": { "location": "Штормберг" },
            "worldMap": {
                "currentLocationId": "a",
                "locations": [{ "id": "a", "name": "Штормберг", "known": true, "visited": true }, { "id": "b", "name": "Пепельная застава", "known": true }],
                "routes": [{ "from": "a", "to": "b", "discovered": true }],
            },
        });
        let answer = onward_answer("Можем ли мы двигаться дальше", &state).expect("ответ");
        assert!(answer.contains("Пепельная застава"), "{answer}");
        assert!(onward_answer("Действую дальше", &state).is_some());
        assert_eq!(onward_answer("Осматриваю зал дальше по коридору", &state), None);
        let fight = json!({ "mechanics": { "combat": { "active": true } } });
        assert_eq!(onward_answer("Идём дальше", &fight), None);
        let lost = json!({ "scene": { "location": "Нигде" } });
        assert!(onward_answer("Куда теперь?", &lost).is_some_and(|text| text.starts_with("Знакомых дорог")));
    }
}
