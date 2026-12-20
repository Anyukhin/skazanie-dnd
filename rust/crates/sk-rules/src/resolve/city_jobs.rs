//! Доска Штормберга. До принятия заказ выводится из сида. После принятия
//! обе точки, цена и текст закреплены в журнале отряда.
use super::Resolve;
use crate::core::{command_with, event_from, replace_actor};
use crate::geometry::stormberg;
use crate::pause::{rule, Flow, Halt, Step};
use crate::validate::Validation;
use serde_json::{json, Value};
use sk_core::Event;
use sk_economy::merchant_economy::{copper_to_currency, currency_to_copper, MAX_CURRENCY_CP};

pub const COMMAND: &str = "AdvanceCityJob";
pub const EVENT: &str = "CityJobAdvanced";
const KEY: &str = "city_jobs";
const POLICY: &str = "skazanie:stormberg-city-jobs-v1";
const CITY: &str = "astohan-stormberg";
const CLERK: &str = "astohan-stormberg-palace-0-resident-1";

// Чем дальше от города, тем больше платит управа. Внутри каждой группы
// переставляем участки без повторов, поэтому лагеря и следы не совмещаются.
const TASKS: [(&str, u8, &str, i64); 15] = [
    ("bandits", 1, "Засада на возчиков", 900),
    ("cargo", 1, "Пропавший ящик свечей", 500),
    ("rescue", 1, "Ученик лоцмана не вернулся", 700),
    ("samples", 1, "Горькая полынь для лекаря", 400),
    ("cargo", 2, "Куда делась корабельная смола", 1300),
    ("samples", 3, "Серебристый мох для красильни", 1850),
    ("bandits", 4, "Грабители соляного обоза", 3200),
    ("rescue", 5, "Разыскать пропавшего землемера", 3850),
    ("cargo", 6, "Сундук с печатями таможни", 4600),
    ("samples", 7, "Найти лечебный корень на пустоши", 5600),
    ("bandits", 8, "Шайка с чёрными парусами", 8200),
    ("rescue", 9, "Вывести разведчика из засады", 9300),
    ("samples", 10, "Редкий лишайник для алхимика", 11100),
    ("cargo", 11, "Пропавшее жалованье гарнизона", 13500),
    ("bandits", 12, "Лагерь налётчиков Чёрного Мыса", 16800),
];

const SITES: [(&str, i32, i32, i32, i32); 15] = [
    ("Луг у южной дороги", 1106, 321, 1118, 321),
    ("Южное предместье", 1092, 306, 1104, 306),
    ("Старое пастбище", 1040, 303, 1030, 313),
    ("Заросшая межа", 1060, 317, 1072, 317),
    ("Восточный выгон", 1190, 299, 1200, 309),
    ("Западный тракт", 990, 203, 1002, 203),
    ("Поля у западной дороги", 986, 241, 974, 241),
    ("Дальняя опушка", 990, 265, 978, 265),
    ("Урочище старой мельницы", 1013, 304, 1001, 304),
    ("Пустырь за портом", 1194, 278, 1204, 288),
    ("Дальний сенокос", 985, 300, 985, 288),
    ("Забытая тропа", 970, 334, 970, 346),
    ("Поляна обозников", 1009, 334, 1021, 334),
    ("Старый привал", 1048, 325, 1036, 325),
    ("Дальнее урочище", 1177, 361, 1177, 349),
];

fn seed(state: &Value) -> String {
    let source = json!([
        state["sessionCode"],
        state["campaignConcept"]["arc"]["seed"],
        state["worldMap"]["seed"]
    ]);
    sk_core::hash::sha256_hex(source.to_string().as_bytes())
}

fn offers(state: &Value) -> impl Iterator<Item = Value> {
    let hash = seed(state);
    TASKS.iter().enumerate().map(move |(i,&(kind,level,title,reward))| {
        let (start,len)=if i<4 {(0,4)} else if i<10 {(4,6)} else {(10,5)};
        let shift=usize::from_str_radix(&hash[start..start+4],16).unwrap_or_default();
        let (name,x,z,u,v)=SITES[start+(i-start+shift)%len];
        let id=format!("city-{kind}-{level}");
        let mut job=json!({"id":id,"kind":kind,"level":level,"title":title,"reward_cp":reward,
            "stage":"offered","site":{"x":x,"z":z,"name":name},"proof_id":format!("{}-{}",&hash[..12],id)});
        if kind!="bandits" {
            job["next_site"]=json!({"x":u,"z":v,"name":name});
        }
        job
    })
}

fn step(job: &Value) -> (Option<&'static str>, &'static str, &'static str) {
    let kind = job["kind"].as_str().unwrap_or_default();
    match job["stage"].as_str() {
        Some("offered") => (
            Some("accept"),
            "Взять заказ",
            "Возьмите заказ у доски перед ратушей.",
        ),
        Some("active" | "investigating") if kind == "bandits" => (
            Some("inspect"),
            "Вступить в бой",
            "Соберите отряд у лагеря и остановите налётчиков.",
        ),
        Some("active") => match kind {
            "cargo" => (
                Some("inspect"),
                "Осмотреть обломки",
                "Найдите сломанную телегу и определите, куда утащили груз.",
            ),
            "rescue" => (
                Some("inspect"),
                "Осмотреть ранец",
                "Осмотрите брошенный ранец и найдите следы пропавшего.",
            ),
            _ => (
                Some("inspect"),
                "Сверить растение",
                "Осмотрите заросли и найдите зрелые побеги.",
            ),
        },
        Some("investigating") => match kind {
            "cargo" => (
                Some("complete"),
                "Забрать груз",
                "Следы полозьев ведут к ящику. Проверьте клеймо и заберите груз.",
            ),
            "rescue" => (
                Some("complete"),
                "Помочь путнику",
                "За ранцем видны следы. Найдите путника и покажите ему безопасную дорогу домой.",
            ),
            _ => (
                Some("complete"),
                "Собрать образец",
                "Здесь одни всходы. Соберите зрелый образец на отмеченном участке.",
            ),
        },
        Some("return") => (
            Some("claim"),
            "Сдать заказ",
            "Покажите доказательство портовому писарю внутри ратуши Штормберга.",
        ),
        _ => (
            None,
            "",
            "Портовый писарь принял доказательство и выдал награду.",
        ),
    }
}

pub fn private_event(event: &Value) -> bool {
    matches!(
        event["event_type"].as_str(),
        Some(EVENT | super::bandit_camp::ENTER | super::bandit_camp::LEAVE)
    )
}

pub fn project(room: &mut Value, state: &Value, own: &[Value]) {
    if let Some(fields) = room.as_object_mut() {
        fields.shift_remove(KEY);
        fields.shift_remove("bandit_camp_return");
    }
    if own.is_empty()
        || room.get("awaiting_departure").is_some()
        || !sk_scenario::protected_npcs::astohan_adventure(state)
    {
        return;
    }
    let here = state["scene"]["location_id"] == CITY;
    if !here && !state[KEY].is_object() {
        return;
    }
    let camp_job = super::bandit_camp::active_job(state);
    let mut list = Vec::new();
    for offer in offers(state) {
        let saved = &state[KEY][offer["id"].as_str().unwrap()];
        if !here && !saved.is_object() {
            continue;
        }
        let mut job = if saved.is_object() {
            saved.clone()
        } else {
            offer
        };
        let (action, label, hint) = step(&job);
        let visible = (here && matches!(job["stage"].as_str(), Some("active" | "investigating")))
            || camp_job.is_some_and(|id| job["id"] == id);
        let fields = job.as_object_mut().unwrap();
        fields.shift_remove("proof_id");
        fields.shift_remove("next_site");
        if !visible {
            fields.shift_remove("site");
        }
        job["action"] = json!(action);
        job["action_label"] = json!(label);
        job["hint"] = json!(hint);
        list.push(job);
    }
    room[KEY] = Value::Array(list);
}

pub fn near_site(state: &Value, actor: &str, job: &Value, radius: f64) -> bool {
    let site = &job["site"];
    let (Some(x), Some(z)) = (site["x"].as_f64(), site["z"].as_f64()) else {
        return false;
    };
    stormberg::near_city_job(state, actor, x, z, radius)
}

fn current(state: &Value, command: &Value) -> Result<Value, Halt> {
    let actor = command["actor_id"].as_str().unwrap_or_default();
    let id = command["job_id"].as_str().unwrap_or_default();
    let unavailable = || {
        rule::<Halt>(
            "Этот этап заказа недоступен. Сверьтесь с журналом.",
            "CITY_JOB_UNAVAILABLE",
        )
    };
    if !sk_scenario::protected_npcs::astohan_adventure(state)
        || state["scene"]["location_id"] != CITY
    {
        return Err(unavailable());
    }
    let hero = sk_core::game::player_actor(state, actor).ok_or_else(unavailable)?;
    let saved = &state[KEY][id];
    let job = if saved.is_object() {
        saved.clone()
    } else {
        offers(state)
            .find(|j| j["id"] == id)
            .ok_or_else(unavailable)?
    };
    let action = step(&job).0.ok_or_else(unavailable)?;
    if command["job_action"] != action {
        return Err(unavailable());
    }
    if hero["level"].as_u64().unwrap_or(1) < job["level"].as_u64().unwrap_or(u64::MAX) {
        return Err(rule(
            "Для этого заказа нужен герой более высокого уровня.",
            "CITY_JOB_LEVEL",
        ));
    }
    let near = match action {
        "accept" => stormberg::near_city_job(state, actor, 1111.24, 204.30, 2.6),
        "claim" => {
            stormberg::near_city_job(state, actor, 1109.9, 190.6, 2.6)
                && stormberg::residents::nearby(state, actor, CLERK).is_ok()
        }
        _ => near_site(state, actor, &job, 2.6),
    };
    if !near {
        return Err(rule(
            "Подойдите к месту текущего этапа заказа.",
            "CITY_JOB_OUT_OF_REACH",
        ));
    }
    if action == "claim"
        && currency_to_copper(hero.get("currency")) + job["reward_cp"].as_i64().unwrap_or_default()
            > MAX_CURRENCY_CP
    {
        return Err(rule(
            "В кошеле нет места для награды.",
            "CITY_JOB_PURSE_FULL",
        ));
    }
    Ok(job)
}

pub(crate) fn validate(v: &mut Validation<'_>) -> Step {
    if v.command["command_type"] == COMMAND {
        current(v.state, &v.command)?;
        v.command["house_rule_id"] = json!(POLICY);
    }
    Ok(())
}

fn event(command: &Value, job: Value, previous: &str) -> Value {
    let source = command_with(command, "visibility", json!("gm_only"));
    let payload = json!({"schema_version":1,"policy_id":POLICY,"previous":previous,"job":job});
    let mut e = event_from(&source, EVENT, Some(payload), Some(&json!([])));
    e["event_schema_version"] = json!(1);
    e
}

fn evidence(job: &mut Value, name: &str) {
    job["proof"] = json!({"id":job["proof_id"],"name":name});
    job["stage"] = json!("return");
    job.as_object_mut().unwrap().shift_remove("site");
}

pub fn victory_event(command: &Value, job: &Value, actor: &str, outcome: &str) -> Value {
    let mut finished = job.clone();
    finished["actor_id"] = json!(actor);
    evidence(
        &mut finished,
        if outcome == "captured" {
            "Роспись караула о приёме пленных"
        } else {
            "Знамя разбитой шайки"
        },
    );
    event(
        &command_with(command, "actor_id", json!(actor)),
        finished,
        "investigating",
    )
}

pub(super) fn advance(r: &mut Resolve<'_>) -> Flow {
    let mut job = current(&r.state, &r.command)?;
    let previous = job["stage"].as_str().unwrap_or_default().to_owned();
    let actor = r.command["actor_id"].as_str().unwrap_or_default();
    job["actor_id"] = json!(actor);
    match step(&job).0 {
        Some("accept") => job["stage"] = json!("active"),
        Some("inspect") if job["kind"] == "bandits" => {
            if previous == "active" {
                job["stage"] = json!("investigating");
                r.events.push(event(&r.command, job.clone(), &previous));
            }
            return super::bandit_camp::start(r, &job);
        }
        Some("inspect") => {
            job["stage"] = json!("investigating");
            job["site"] = job
                .as_object_mut()
                .unwrap()
                .shift_remove("next_site")
                .unwrap();
        }
        Some("complete") => {
            let name = match job["kind"].as_str() {
                Some("cargo") => "Ящик с клеймом управы",
                Some("rescue") => "Записка спасённого путника",
                _ => "Опечатанный образец растения",
            };
            evidence(&mut job, name);
        }
        Some("claim") => job["stage"] = json!("done"),
        _ => return Err(rule("Этап заказа изменился.", "CITY_JOB_UNAVAILABLE")),
    }
    r.events.push(event(&r.command, job, &previous));
    Ok(())
}

pub(crate) fn apply(state: &mut Value, event: &Event) {
    let p = &event.payload;
    let job = &p["job"];
    let (Some(id), Some(actor)) = (job["id"].as_str(), event.actor_id.as_deref()) else {
        return;
    };
    if p["schema_version"] != 1 || p["policy_id"] != POLICY || job["actor_id"] != actor {
        return;
    }
    let old = &state[KEY][id];
    let stage = old["stage"].as_str().unwrap_or("offered");
    if p["previous"] != stage
        || !matches!(
            (stage, job["stage"].as_str()),
            ("offered", Some("active"))
                | ("active", Some("investigating"))
                | ("investigating", Some("return"))
                | ("return", Some("done"))
        )
    {
        return;
    }
    if stage == "return" {
        if old["proof"] != job["proof"] || !job["proof"]["id"].is_string() {
            return;
        }
        let Some(reward) = old["reward_cp"]
            .as_i64()
            .filter(|v| *v > 0 && *v <= MAX_CURRENCY_CP)
        else {
            return;
        };
        let Some(hero) = sk_core::game::player_actor(state, actor) else {
            return;
        };
        let total = currency_to_copper(hero.get("currency")) + reward;
        if total > MAX_CURRENCY_CP {
            return;
        }
        replace_actor(state, actor, |hero| {
            hero["currency"] = copper_to_currency(Some(&json!(total)))
        });
    }
    state[KEY][id] = job.clone();
}
