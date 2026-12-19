//! Накладная, груз и квитанция принадлежат отряду. На каждом причале
//! работу может продолжить спутник, даже если первый игрок вышел.
use super::{
    cargo::WHARF,
    milling::{meeting, FEMA, GERD, ID, JOST},
    Meeting, Resolve, EVENT, KEY,
};
use crate::core::{command_with, event_from, replace_actor};
use serde_json::{json, Value};
use sk_economy::merchant_economy::{copper_to_currency, currency_to_copper, MAX_CURRENCY_CP};
use std::sync::LazyLock;

pub(crate) const RULE: &str = "skazanie:willow-ford-v1";
const RECEIVER: &str = "willow-receiver";
const SCALES: &str = "willow-scales";

static OUT: LazyLock<[Meeting; 5]> = LazyLock::new(|| {
    [
    meeting("", "От грузовых сходней западнее парома Ларса довезти рожь до Низовой пристани.", "", &[]),
    meeting(WHARF, "Сверить вес и забрать накладную на Низовой пристани.",
        "За низким мостом ждёт вторая лодка. В журнале Герда двенадцать мер ржи. Посмотри на печать рядом с весом.",
        &[("willow-waybill","Взять накладную и сверить клеймо.", "На печати три зарубки. За мостом свои гири, и у каждой своё клеймо. Сохрани накладную до обратного рейса.")]),
    meeting("", "Перенести рожь по тропе в обход низкого моста к лодке на волоке и плыть в Ивовый Брод.", "", &[]),
    meeting(RECEIVER, "Показать Ренате у Хлебного амбара накладную на двенадцать мер.",
        "В накладной двенадцать мер, а моя гиря показала десять. Две я отложила детям перевозчика. Разлив унёс их запасы. Оставишь им муку? Фема за десять мер даст десять серебряных. Можешь потребовать перевеса, за полный груз она платит пятнадцать.",
        &[("willow-share","Оставить две меры семье. В Митглайд повезём десять.", "Отнесу детям ещё тёплой. Распишись за оставшиеся десять мер, и грузчики отнесут их в лодку."),
        ("willow-contest","Проверить вес по накладной. Сколько стоит перевес?", "Первая проверка за мой счёт. Выбери в Весовой гирю с клеймом Герда. Перепутаешь — грузчикам придётся снова высыпать и перемерять весь мешок. За вторую работу они берут меру муки.")]),
    meeting(SCALES, "Сверить гирю в Весовой с печатью в накладной. Рядом с числом 12 вырезаны три зарубки.",
        "Какой гирей проверить рожь? Нужна такая же метка, как в журнале Герда. За ошибку придётся отдать одну меру грузчикам. Тогда Фема заплатит двенадцать серебряных вместо пятнадцати.",
        &[("willow-two","Положить гирю с двумя зарубками.", "Это гиря солеваров. Второй раз взвесили по клейму Герда, вышло двенадцать мер. Одну забрали грузчики."),
        ("willow-three","Положить гирю с тремя зарубками.", "Вес сошёлся с накладной. Все двенадцать мер ваши."),
        ("willow-four","Положить гирю с четырьмя зарубками.", "Это гиря маслобойни. Пришлось взвесить заново. Из двенадцати мер одну забрали грузчики.")]),
]
});

struct Load {
    outcome: &'static str,
    measures: u64,
    reward: i64,
    steps: [Meeting; 6],
}

fn load(
    outcome: &'static str,
    measures: u64,
    silver: i64,
    renata: &str,
    jost: &str,
    fema: &str,
) -> Load {
    Load { outcome, measures, reward: silver * 10, steps: [
        meeting(RECEIVER, &format!("Принять у Ренаты муку и сверить вес в накладной. К отправке {measures} мер."),
            renata, &[("willow-load","Расписаться за муку и погрузить её в лодку.", &format!("В лодке {measures} мер. На Низовой пристани предъяви накладную, иначе мешок на борт не возьмут."))]),
        meeting("", "Вернуться на лодке из Ивового Брода к волоку.", "", &[]),
        meeting(WHARF, "Перенести муку за мост к Низовой пристани. Передать накладную и перегрузить мешок.",
            &format!("На печати три зарубки, из Ивового Брода идёт {measures} мер. Всё верно?"),
            &[("willow-transfer","Передать накладную и погрузить муку.", "Мешок на борту. Можно возвращаться к Митглайду.")]),
        meeting("", "Доставить муку с Низовой пристани на грузовую пристань Митглайда.", "", &[]),
        meeting(JOST, "Получить у Йоста в таверне Митглайда квитанцию за рейс в Ивовый Брод.", jost,
            &[("willow-receipt","Передать груз Йосту и забрать квитанцию.", &format!("В книге записал {measures} мер. Покажи Феме квитанцию на {silver} серебряных."))]),
        meeting(FEMA, &format!("Сдать Феме квитанцию за {measures} мер и получить {silver} серебряных."), fema,
            &[("willow-redeem","Передать квитанцию и получить плату.", &format!("За рейс в Ивовый Брод и {measures} мер муки тебе {silver} серебряных. Спасибо за дорогу!"))]),
    ]}
}

static LOADS: LazyLock<[Load; 3]> = LazyLock::new(|| {
    [
    load("shared",10,10,"Дети перевозчика сегодня с хлебом. Эти десять мер для Фемы, проверь пломбу.",
        "Десять мер. Вижу приписку про детей перевозчика. Отмечу её в квитанции.",
        "Значит, две меры оставили семье? Я испеку буханки поменьше, хватит всем. За десяток плачу десять серебряных."),
    load("reweighed",11,12,"Грузчики получили меру за второй перевес. Осталось одиннадцать, всё записано.",
        "Одиннадцать мер. Квиток за повторную работу на месте, спишу одну меру на перевес.",
        "За второй перевес отдали меру? Сделаю на один каравай меньше. За одиннадцать мер тебе двенадцать серебряных."),
    load("full",12,15,"Гиря Герда показала двенадцать. Забирайте весь мешок, а семье я пока одолжу из своих.",
        "Вот это точность! Двенадцать мер под печатью Герда. Выпишу квитанцию на полную плату.",
        "Все двенадцать! Будет и хлеб для перевозчиков, и пироги. Держи пятнадцать серебряных."),
]
});

fn result(record: &Value) -> Option<&'static Load> {
    LOADS
        .iter()
        .find(|l| record["outcome"] == l.outcome && record["measures"] == l.measures)
}

pub(super) fn step(index: usize, record: &Value) -> Option<&'static Meeting> {
    match index {
        2..=6 => OUT.get(index - 2),
        7..=12 if index != 12 || record["receipt"] == "willow" => {
            result(record)?.steps.get(index - 7)
        }
        _ => None,
    }
}

pub(crate) fn booked(state: &Value, min: u64) -> bool {
    let record = &state[KEY][ID];
    record["route"] == "willow"
        && record["stage"]
            .as_u64()
            .is_some_and(|s| (min..=13).contains(&s))
}

pub(super) fn remote(id: &str) -> bool {
    matches!(id, RECEIVER | SCALES)
}

pub(super) fn nearby(state: &Value, actor: &str, cmd: &Value) -> bool {
    let (x, z) = match cmd["resident_id"].as_str() {
        Some(RECEIVER) => (618., 985.),
        Some(SCALES) => (605., 990.),
        _ => return false,
    };
    cmd["errand_id"] == ID && crate::geometry::stormberg::at_willow_counter(state, actor, x, z)
}

pub(super) fn balance(state: &Value, actor: &str) -> Option<i64> {
    let hero = sk_core::game::player_actor(state, actor)?;
    let total =
        currency_to_copper(hero.get("currency")).checked_add(result(&state[KEY][ID])?.reward)?;
    (total <= MAX_CURRENCY_CP).then_some(total)
}

pub(super) fn describe(state: &Value, p: &mut Value) {
    p["policy_id"] = json!(RULE);
    if p["choice_id"] == "willow-share" {
        p["stage"] = json!(7);
    }
    if p["choice_id"] == "willow-redeem" {
        if let Some(load) = result(&state[KEY][ID]) {
            p["reward_cp"] = json!(load.reward);
        }
    }
}

pub(crate) fn arrive(r: &mut Resolve<'_>, bank: &Value) {
    let (stage, id, reply) = match (r.state[KEY][ID]["stage"].as_u64(), bank.as_str()) {
        (Some(2), Some("upstream")) => (
            3,
            "willow-first",
            "На Низовой пристани ждёт накладная Герда.",
        ),
        (Some(4), Some("portage")) => (
            5,
            "willow-out",
            "В Ивовом Броде сдайте рожь Ренате у Хлебного амбара.",
        ),
        (Some(8), Some("willow")) => (
            9,
            "willow-back",
            "Лодка у волока. Перенесите муку на Низовую пристань за мостом.",
        ),
        (Some(10), Some("downstream")) => (
            11,
            "willow-home",
            "Мука доставлена в Митглайд. Йост ждёт в таверне.",
        ),
        _ => return,
    };
    let source = command_with(&r.command, "visibility", json!("party"));
    let payload = json!({"schema_version":1,"policy_id":RULE,"errand_id":ID,
        "stage":stage,"choice_id":id,"last_reply":reply});
    let mut event = event_from(&source, EVENT, Some(payload), r.state.get("partyMemberIds"));
    event["event_schema_version"] = json!(1);
    r.events.push(event);
}

pub(super) fn apply(state: &mut Value, actor: &str, p: &Value, next: u64) {
    let old = &state[KEY][ID];
    if next > 2 && old["route"] != "willow" {
        return;
    }
    let mut record = json!({"stage":next,"route":"willow","actor_id":actor,
        "choice_id":p["choice_id"],"last_reply":p["last_reply"]});
    for field in ["waybill", "outcome", "measures"] {
        if let Some(value) = old.get(field) {
            record[field] = value.clone();
        }
    }
    match (old["stage"].as_u64(), next, p["choice_id"].as_str()) {
        (Some(1), 2, Some("willow")) if p["resident_id"] == GERD => (),
        (Some(2), 3, Some("willow-first")) => (),
        (Some(3), 4, Some("willow-waybill")) => {
            record["waybill"] = json!({"measures":12,"marks":3})
        }
        (Some(4), 5, Some("willow-out")) if old["waybill"]["marks"] == 3 => (),
        (Some(5), 6, Some("willow-contest")) => (),
        (Some(5), 7, Some("willow-share"))
        | (Some(6), 7, Some("willow-two" | "willow-three" | "willow-four")) => {
            let cargo = match p["choice_id"].as_str() {
                Some("willow-share") => &LOADS[0],
                Some("willow-three") => &LOADS[2],
                _ => &LOADS[1],
            };
            record["outcome"] = json!(cargo.outcome);
            record["measures"] = json!(cargo.measures);
        }
        (Some(7), 8, Some("willow-load")) if result(old).is_some() => (),
        (Some(8), 9, Some("willow-back")) => (),
        (Some(9), 10, Some("willow-transfer")) => (),
        (Some(10), 11, Some("willow-home")) => (),
        (Some(11), 12, Some("willow-receipt")) => record["receipt"] = json!("willow"),
        (Some(12), 13, Some("willow-redeem")) if old["receipt"] == "willow" => {
            let Some(total) = balance(state, actor) else {
                return;
            };
            if !result(old).is_some_and(|load| p["reward_cp"] == load.reward) {
                return;
            }
            record["reward_cp"] = p["reward_cp"].clone();
            replace_actor(state, actor, |hero| {
                hero["currency"] = copper_to_currency(Some(&json!(total)))
            });
        }
        _ => return,
    }
    state[KEY][ID] = record;
}
