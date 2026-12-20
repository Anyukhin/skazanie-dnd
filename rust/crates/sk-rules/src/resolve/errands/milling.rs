//! Квитанция принадлежит отряду. Награду получает тот, кто вернул её Феме.
use super::{Choice, Errand, Meeting, KEY};
use crate::core::replace_actor;
use serde_json::{json, Value};
use sk_economy::merchant_economy::{copper_to_currency, currency_to_copper, MAX_CURRENCY_CP};
use std::sync::LazyLock;

pub(super) const LOCATION: &str = "astohan-mittlayd";
pub(super) const ID: &str = "last-milling";
pub(super) const RULE: &str = "skazanie:mittlayd-last-milling-v1";
pub(super) const FEMA: &str = "astohan-mittlayd-tavern-0-resident-0";
pub(super) const GERD: &str = "astohan-mittlayd-shop-1-resident-0";
pub(super) const JOST: &str = "astohan-mittlayd-tavern-0-resident-1";
const REWARD: i64 = 50;

pub(super) fn meeting(resident: &str, hint: &str, line: &str, choices: &[(&str, &str, &str)]) -> Meeting {
    Meeting {
        resident_id: resident.into(),
        hint: hint.into(),
        line: line.into(),
        choices: choices
            .iter()
            .map(|&(id, label, reply)| Choice {
                id: id.into(),
                label: label.into(),
                reply: reply.into(),
            })
            .collect(),
    }
}

pub(super) static QUEST: LazyLock<Errand> = LazyLock::new(|| {
    Errand {
    id:ID.into(), title:"Последний помол".into(), citadel:false,
    steps:vec![
        meeting(FEMA, "Поговорить с Фемой в таверне «Жернова и весла».",
            "К рассвету мне печь хлеб для перевозчиков, а в ларе муки на две лепёшки. У Герда на мельнице остался мой мешок ржи. Возьмёшься?",
            &[("accept","Договорюсь с мельником. Как вам доставить муку?", "Пусть Герд смелет здесь или пошлёт за мукой вниз по реке. Йост у нас за столом, он выдаст квитанцию. Принесёшь её мне, получишь пять серебряных. За рейс до Низовой пристани и обратно дам ещё три.")]),
        meeting(GERD, "Найти Герда в Мельнице перевозчиков в Митглайде. Решить, где взять муку для Фемы.",
            "К вечеру ветер стихнет. Успеем смолоть ещё мешок, если возьмёмся сейчас. А вниз по реке за мешок ржи дадут мешок готовой муки.",
            &[("mill","Пускай жернов. Я подсыплю рожь в жернова.", "Готово! Смотри, ещё тёплая. Скажи Йосту, что мешок Фемы ждёт у двери. Квитанцию он выпишет за своим столом."),
              ("river","Поручим Йосту обмен ржи на муку.", "Тогда мешок отправлю на пристань. Йост в таверне, попроси его принять груз и дать квитанцию."),
              ("cargo","Отвезу рожь на Низовую пристань и вернусь с мукой. Восемь серебряных?", "Уговор. Лодка с рожью у грузовых сходней, чуть западнее парома Ларса. На Низовой пристани обменяй мешок и возвращайся. Муку сдашь Йосту в таверне."),
              ("willow","Дальний рейс в Ивовый Брод через волок. Сколько за него дадут?", "От десяти до пятнадцати серебряных, смотря сколько муки привезёшь. Иди к грузовой лодке западнее парома Ларса. На Низовой сверишь вес и возьмёшь накладную. За низким мостом смени лодку, дальше держи на Ивовый Брод.")]),
        meeting(JOST, "Вернуться в таверну «Жернова и весла» за квитанцией Йоста на свежий помол.",
            "Слышал, как жернов загудел. Чей мешок забирать у Герда?",
            &[("collect-mill","Фемин. Подпиши квитанцию за свежий помол.", "Вот квитанция на мешок ржаной муки. Занесу его на кухню, как только доем уху.")]),
        meeting(FEMA, "Отдать Феме на кухне таверны в Митглайде квитанцию Йоста и получить пять серебряных.",
            "Йост поставил свою закорючку? Покажи, что там у тебя.",
            &[("redeem","Передать Феме квитанцию Йоста.", "Свежий помол! Как раз успею поставить опару. Вот твои пять серебряных.")]),
    ],
}
});

static RIVER: LazyLock<[Meeting; 2]> = LazyLock::new(|| {
    [
    meeting(JOST, "В таверне «Жернова и весла» договориться с Йостом о доставке муки по реке.",
        "Герд уже катит бочку к пристани? Или сегодня повезём зерно?",
        &[("collect-river","Забери рожь и привези муку для Фемы. Дай квитанцию на доставку.", "Возьму рожь на борт. Вот квитанция на обратный груз, один мешок муки. К ночи обернусь.")]),
    meeting(FEMA, "Отдать Феме в таверне в Митглайде квитанцию Йоста на доставку и получить пять серебряных.",
        "Вижу, Йост за вёслами пошёл. Что пообещал?",
        &[("redeem","Передать квитанцию на доставку муки по реке.", "К ночи успеет, значит. Пока растоплю печь, а Герд успеет убрать парусину с крыльев. Держи пять серебряных.")]),
]
});

pub(super) fn step(index: usize, record: &Value) -> Option<&'static Meeting> {
    if record["route"] == "willow" {
        return super::willow::step(index, record);
    }
    if record["route"] == "cargo" {
        return super::cargo::step(index, record);
    }
    match index {
        0 | 1 => QUEST.steps.get(index),
        2 | 3 if index == 2 || record["receipt"] == record["route"] => {
            match record["route"].as_str()? {
                "mill" => QUEST.steps.get(index),
                "river" => RIVER.get(index - 2),
                _ => None,
            }
        }
        _ => None,
    }
}

pub(super) fn balance(state: &Value, actor: &str) -> Option<i64> {
    let hero = sk_core::game::player_actor(state, actor)?;
    let total = currency_to_copper(hero.get("currency")).checked_add(REWARD)?;
    (total <= MAX_CURRENCY_CP).then_some(total)
}

pub(super) fn apply(state: &mut Value, actor: &str, p: &Value, next: u64) {
    let old = &state[KEY][ID];
    if old["stage"].as_u64().unwrap_or_default().checked_add(1) != Some(next) {
        return;
    }
    let mut record = json!({"stage":next,"actor_id":actor,"choice_id":p["choice_id"],"last_reply":p["last_reply"]});
    match (next, p["choice_id"].as_str()) {
        (1, Some("accept")) => (),
        (2, Some("mill" | "river")) => record["route"] = p["choice_id"].clone(),
        (3, Some("collect-mill")) if old["route"] == "mill" => record["receipt"] = json!("mill"),
        (3, Some("collect-river")) if old["route"] == "river" => record["receipt"] = json!("river"),
        (4, Some("redeem"))
            if old["receipt"] == old["route"]
                && matches!(old["route"].as_str(), Some("mill" | "river"))
                && p["reward_cp"] == REWARD =>
        {
            let Some(total) = balance(state, actor) else {
                return;
            };
            replace_actor(state, actor, |hero| {
                hero["currency"] = copper_to_currency(Some(&json!(total)))
            });
        }
        _ => return,
    }
    if next >= 3 {
        record["route"] = state[KEY][ID]["route"].clone();
    }
    state[KEY][ID] = record;
}

pub(super) fn reward(payload: &mut Value) {
    if payload["stage"] == 4 {
        payload["reward_cp"] = json!(REWARD);
    }
}
