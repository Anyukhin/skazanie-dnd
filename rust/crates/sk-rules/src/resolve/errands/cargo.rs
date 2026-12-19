//! Дальний рейс «Последнего помола». Груз выдаётся отряду в порту,
//! поэтому спутник может завершить перевозку после отключения игрока.
use super::{
    milling::{meeting, FEMA, GERD, ID, JOST},
    Meeting, Resolve, EVENT, KEY,
};
use crate::core::{command_with, event_from, replace_actor};
use serde_json::{json, Value};
use sk_economy::merchant_economy::{copper_to_currency, currency_to_copper, MAX_CURRENCY_CP};
use std::sync::LazyLock;

pub(crate) const RULE: &str = "skazanie:mittlayd-grain-haul-v1";
pub(super) const WHARF: &str = "mittlayd-lower-wharf";
const REWARD: i64 = 80;

static STEPS: LazyLock<[Meeting; 5]> = LazyLock::new(|| {
    [
    meeting("", "Отвезти рожь на Низовую пристань. Грузовая лодка ждёт к западу от южного причала Ларса.", "", &[]),
    meeting(WHARF, "На Низовой пристани передать мешок ржи и принять муку для Фемы.",
        "Мешок из Митглайда? Печать Герда цела. Проверь муку, пока не развязали лодку.",
        &[("exchange-cargo","Передать рожь и принять мешок муки.", "Вес сошёлся. Мука в лодке под рогожей, в Митглайде отдашь Йосту.")]),
    meeting("", "Доставить муку с Низовой пристани обратно в Митглайд на грузовой лодке.", "", &[]),
    meeting(JOST, "Сдать муку Йосту в таверне «Жернова и весла» и забрать квитанцию.",
        "С Низовой пристани уже вернулись? Дай посмотрю на помол.",
        &[("collect-cargo","Передать муку Йосту и забрать квитанцию.", "Мука сухая, мешок полный. Вот квитанция, я отметил и сам рейс.")]),
    meeting(FEMA, "Передать Феме квитанцию Йоста и получить восемь серебряных за дальний рейс.",
        "Йост принял муку? Давай квитанцию, я уже отсчитала плату.",
        &[("redeem-cargo","Отдать Феме квитанцию за дальний рейс.", "Пять за помощь и ещё три за рейс, как договорились. К рассвету будет хлеб!")]),
]
});

pub(super) fn step(index: usize, record: &Value) -> Option<&'static Meeting> {
    if index == 6 && record["receipt"] != "cargo" {
        return None;
    }
    STEPS.get(index.checked_sub(2)?)
}

pub(crate) fn booked(state: &Value) -> bool {
    let record = &state[KEY][ID];
    record["route"] == "cargo" && matches!(record["stage"].as_u64(), Some(2..=7))
}

pub(super) fn choice(id: &Value) -> bool {
    matches!(
        id.as_str(),
        Some("cargo" | "exchange-cargo" | "collect-cargo" | "redeem-cargo")
    )
}

pub(super) fn at_exchange(state: &Value, actor: &str, cmd: &Value) -> bool {
    cmd["errand_id"] == ID
        && cmd["resident_id"] == WHARF
        && crate::geometry::stormberg::at_lower_wharf(state, actor)
}

pub(super) fn balance(state: &Value, actor: &str) -> Option<i64> {
    let hero = sk_core::game::player_actor(state, actor)?;
    let total = currency_to_copper(hero.get("currency")).checked_add(REWARD)?;
    (total <= MAX_CURRENCY_CP).then_some(total)
}

pub(super) fn describe(p: &mut Value) {
    p["policy_id"] = json!(RULE);
    if p["choice_id"] == "redeem-cargo" {
        p["reward_cp"] = json!(REWARD);
    }
}

// Только подтверждённое перемещение лодки доставляет груз. Порожний рейс
// не меняет этап, в том числе при возвращении до обмена.
pub(crate) fn arrive(r: &mut Resolve<'_>, bank: &Value) {
    if !booked(&r.state) {
        return;
    }
    let (stage, id, reply) = match (r.state[KEY][ID]["stage"].as_u64(), bank.as_str()) {
        (Some(2), Some("upstream")) => (
            3,
            "deliver-grain",
            "Рожь доставлена на Низовую пристань. Осталось принять муку.",
        ),
        (Some(4), Some("downstream")) => {
            (5, "deliver-flour", "Мука в Митглайде. Йост ждёт в таверне.")
        }
        _ => return,
    };
    let source = command_with(&r.command, "visibility", json!("party"));
    let payload = json!({"schema_version":1,"policy_id":RULE,"errand_id":ID,"resident_id":WHARF,
        "stage":stage,"choice_id":id,"last_reply":reply});
    let mut event = event_from(&source, EVENT, Some(payload), r.state.get("partyMemberIds"));
    event["event_schema_version"] = json!(1);
    r.events.push(event);
}

pub(super) fn apply(state: &mut Value, actor: &str, p: &Value, next: u64) {
    let old = &state[KEY][ID];
    if old["stage"].as_u64().and_then(|n| n.checked_add(1)) != Some(next)
        || (next > 2 && old["route"] != "cargo")
    {
        return;
    }
    let mut record = json!({"stage":next,"route":"cargo","actor_id":actor,
        "choice_id":p["choice_id"],"last_reply":p["last_reply"]});
    match (next, p["choice_id"].as_str()) {
        (2, Some("cargo")) if p["resident_id"] == GERD => (),
        (3, Some("deliver-grain")) | (4, Some("exchange-cargo")) | (5, Some("deliver-flour")) => (),
        (6, Some("collect-cargo")) => record["receipt"] = json!("cargo"),
        (7, Some("redeem-cargo")) if old["receipt"] == "cargo" && p["reward_cp"] == REWARD => {
            let Some(total) = balance(state, actor) else {
                return;
            };
            replace_actor(state, actor, |hero| {
                hero["currency"] = copper_to_currency(Some(&json!(total)))
            });
        }
        _ => return,
    }
    state[KEY][ID] = record;
}
