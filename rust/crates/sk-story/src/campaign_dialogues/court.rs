//! Условия аудиенции читаются и для карточки героя, и заново перед
//! исполнением её варианта. Слова NPC зависят от того, что уже случилось.

use std::borrow::Cow;

use serde_json::Value;
use sk_scenario::protected_npcs::{ares_dead, ares_unavailable, crown_conflict, crown_holder, ARES_ID};
use sk_social::court::{
    crown_service_refusal, needs_apology, personal_conflict, public_hearing, refused_service,
    IVARA, OREN, PUBLIC_HEARING,
};

use super::{
    campaign_scenario, dialogue_for, dialogue_outcome_fact_id, fact_known_to_party,
    scenario_clue_fact_id, Dialogue, DialogueOption,
};

/// Показания на слушании представляет говорящий. Присутствия закрытого
/// факта в памяти ведущего или знаний другого героя для этого мало.
pub(super) fn knows(state: &Value, hero: &str, clue: &str) -> bool {
    let Some(scenario) = campaign_scenario(state) else { return false };
    let id = scenario_clue_fact_id(scenario, clue);
    let memory = &state["worldMemory"];
    memory["knowledge_revealed"].as_array().into_iter().flatten().any(|entry| {
        entry["fact_id"] == id && entry["hero_id"] == hero
    }) || memory["facts"].as_array().into_iter().flatten().any(|fact| {
        fact["predicate"] == "discovery" && fact["supersedes_fact_id"] == id
            && matches!(fact["visibility"].as_str(), Some("party" | "public"))
            && fact["status"] != "superseded"
    })
}

fn chose(state: &Value, hero: &str, option: &str) -> bool {
    state["dialogues"][ARES_ID]["chosen"][option].as_array()
        .is_some_and(|ids| ids.iter().any(|id| id == hero))
}

/// Метка ставится при создании новой партии. Старый журнал не требует
/// повторной аудиенции, а независимая ветка не зависит от доступности короля.
pub fn awaits_departure(state: &Value, hero: &str) -> bool {
    state["ares_departure_required"] == true
        && !hero.is_empty()
        && state["scene"]["location_id"] == "astohan-stormberg"
        && !chose(state, hero, "depart")
        && sk_scenario::protected_npcs::astohan_adventure(state)
        && sk_social::court::audience_refusal(state, hero).is_none()
}

fn attempted(state: &Value, option: &str, hero: &str) -> bool {
    state["dialogues"][ARES_ID]["attempted"][option].as_array()
        .is_some_and(|ids| ids.iter().any(|id| id == hero))
}

/// Материалы можно подать через маршала. Если говорит сам Арес, требование
/// признаться использует ту же проверку и попытку, что и разговор наедине.
/// Факт слушания не равен признанию вины или подписи под ним.
fn hearing(option: &mut DialogueOption, confession: Option<&DialogueOption>, signed: bool) {
    // Вариант без материалов остаётся простым обвинением. На слушании
    // эти же две записи можно предъявить через журнал разговора.
    option.requires.clues_all = vec!["camp-gedrik".into(), "stormberg-journal-page".into()];
    let flag = PUBLIC_HEARING.to_owned();
    if let Some(personal) = confession {
        option.check.clone_from(&personal.check);
        option.success.clone_from(&personal.success);
        option.failure.clone_from(&personal.failure);
        option.success.reply.insert_str(0, "При дворе зачитывают показания Гедрика и сверяют их с походным журналом. ");
        if let Some(failure) = &mut option.failure {
            failure.reply = "Арес отодвигает журнал. — Требуете, чтобы я признался перед всем двором? Сегодня вы этого от меня не услышите. — Писец заносит показания в протокол. Теперь их смогут проверить и без слов короля.".into();
            failure.sets.push(flag.clone());
        }
    } else {
        option.success.reply = if signed {
            "При дворе зачитывают подписанное Аресом признание. Писец приобщает к нему показания Гедрика и выписку из походного журнала. Теперь это дело будут разбирать открыто."
        } else {
            "Писец вносит в протокол показания Гедрика и сведения о вырванной странице журнала. Придворные слышали обвинение и смогут проверить обе записи. Решения по делу ещё нет."
        }.into();
    }
    option.success.sets.push(flag);
}

/// Для остальных сценариев возвращает исходный каталог без копирования.
pub fn dialogue_for_hero(state: &Value, npc_id: Option<&Value>, hero: &str) -> Option<Cow<'static, Dialogue>> {
    let source = dialogue_for(state, npc_id)?;
    let npc = source.npc_id.as_str();
    if !matches!(npc, ARES_ID | IVARA | OREN | "astohan-gedrik") {
        return Some(Cow::Borrowed(source));
    }
    let absent = ares_unavailable(state);
    if npc == ARES_ID && absent {
        return None;
    }
    let denied = crown_service_refusal(state, hero).is_some();
    let estranged = personal_conflict(state, hero);
    let heard = public_hearing(state);
    let journal = knows(state, hero, "stormberg-journal-page");
    let testimony = knows(state, hero, "camp-gedrik");
    let signed = state["dialogues"][ARES_ID]["flags"].as_array()
        .is_some_and(|flags| flags.iter().any(|id| id == "ares-signed-confession"));
    let mut dialogue = source.clone();
    let pending = npc == ARES_ID && awaits_departure(state, hero);
    let ready = pending && chose(state, hero, "task");
    let apology = npc == ARES_ID && needs_apology(state, hero);
    let conflict = crown_conflict(state);
    let greeting = match npc {
        ARES_ID if apology => Some("Арес останавливает вас жестом. — Я помню нашу ссору. Сначала выслушаю извинение. С остальным подождите."),
        ARES_ID if estranged || conflict => Some("Арес велит страже остаться у дверей. — Моего поручения у вас нет. Если принесли доказательства, предъявите их при дворе."),
        ARES_ID if refused_service(state, hero) => Some("Арес сворачивает грамоту. — Вы решили идти своим путём. Слушаю. Что удалось узнать?"),
        ARES_ID if denied => Some("Арес откладывает печать. — Ваш отряд действует самостоятельно. С чем пришли?"),
        ARES_ID if ready => Some("Арес ждёт у стола с картами. — Готовы ли вы отправляться?"),
        IVARA if crown_holder(state) == Some(IVARA) => Some("Ивара кладёт на стол печать Валедора. — Теперь донесения короне принимаю я. Говорите, что видели сами."),
        IVARA if ares_dead(state) => Some("На рукаве Ивары траурная повязка. — Арес погиб. Пока престол пуст, за гарнизон отвечаю я. Если у вас новости с равнин, я слушаю."),
        IVARA if absent => Some("Ивара отодвигает пустое кресло. — Арес не может вас принять. За дозоры отвечаю я. Что вы узнали?"),
        IVARA if conflict => Some("Ивара оставляет караул у двери. — После боя я не доверю вашему отряду людей. Но о том, что угрожает равнинам, говорить готова."),
        IVARA if denied => Some("Ивара откладывает перо. — Помочь людям на равнинах можно и без королевской грамоты. Какие донесения вам нужны?"),
        OREN if heard => Some("Орен перебирает листы. — Для слушания я приготовил выписку. Если хотите сверить её, журнал здесь."),
        OREN if denied => Some("Орен поправляет очки. — Для работы в архиве мне достаточно знать, что вы ищете и зачем. Грамоту Ареса я требовать не стану."),
        _ => None,
    };
    if let Some(line) = greeting {
        dialogue.greeting = line.into();
    }
    let confession = source.options.iter().find(|item| item.id == "confession").filter(|item| {
        !estranged && !conflict && !signed && !attempted(state, "confession", hero)
            && !fact_known_to_party(state, &dialogue_outcome_fact_id(state, &item.success))
    });
    dialogue.options.retain_mut(|item| {
        let id = item.id.as_str();
        if npc == ARES_ID {
            if id == "depart" {
                return ready;
            }
            if id == "task" && pending {
                item.success.reply.push_str(" — Арес протягивает вам карту. — Готовы ли вы отправляться?");
            }
            if id == "reconcile" {
                return apology;
            }
            if id == "refuse-service" {
                return !refused_service(state, hero) && !conflict;
            }
            if (estranged || conflict) && !matches!(id, "accuse" | "farewell") {
                return false;
            }
            if denied && (matches!(id, "task" | "reward" | "purse" | "armory") || id.starts_with("armory-")) {
                return false;
            }
            if id == "confession" && (attempted(state, "accuse", hero) || !(testimony || journal)) {
                return false;
            }
            if id == "signed-confession" && !(testimony && journal) {
                return false;
            }
        }
        match (npc, id) {
            (ARES_ID | IVARA, "accuse") => {
                if heard {
                    return false;
                }
                if journal && testimony {
                    hearing(item, confession, signed);
                } else if journal {
                    item.success.reply = "— В журнале действительно пробел. Но кто расскажет, что случилось в походе? Найдите участника, готового дать показания.".into();
                } else if testimony {
                    item.success.reply = "— Показания я выслушаю. Принесите ещё и запись, с которой их можно сверить. В Штормберге хранят походный журнал.".into();
                }
            }
            (ARES_ID, "farewell") if denied => item.success.reply = "— Ступайте. На равнинах и без нас хватает горя.".into(),
            (ARES_ID, "why-not-you") if denied => item.success.reply = "— Тарн давит на северную границу. Я нужен там, у своих полков.".into(),
            (IVARA, "king-campaign") if absent || heard => item.success.reply = "— Я не участвовала в том походе. Орен хранит походный журнал. Сверьте с ним показания тех, кто там был.".into(),
            (IVARA, "soldiers") if conflict => return false,
            (IVARA, "farewell") if denied => item.success.reply = "— Берегите себя. Если узнаете, где ждать следующего налёта, пришлите весточку.".into(),
            (OREN, "campaign-roster") if absent => item.success.reply = "— Шесть человек. Пять имён сохранились, шестое стёрто. В списке есть Гедрик Сол, комендант Лагеря Тихой Стражи. Он участвовал в походе и мог видеть то, чего в записях нет.".into(),
            (OREN, "journal") if denied => {
                if let Some(failure) = &mut item.failure {
                    failure.reply = "— В архиве нужны основания. Принесите свидетельство участника похода, и я смогу показать вам журнал.".into();
                }
            }
            ("astohan-gedrik", "sent") if denied => return false,
            ("astohan-gedrik", "why-ares") if ares_dead(state) => item.success.reply = "— Потому что легенде нужен был чистый герой. И потому что Арес был моим другом. Свою вину мне теперь придётся признать самому.".into(),
            _ => {}
        }
        true
    });
    Some(Cow::Owned(dialogue))
}
