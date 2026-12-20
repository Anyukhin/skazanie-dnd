//! Расписание берём из часов кампании, положение на маршруте — на момент команды.
use super::{position, visible_from_floor, Point, MAP};
use serde::Deserialize;
use serde_json::Value;
use sk_core::content::{self, ContentError, ContentResult};
use sk_core::RuleError;
use sk_world_time::weather;
use std::collections::HashMap;
use std::sync::LazyLock;

mod patrol;
pub mod conversation;
pub mod rumors;
pub use patrol::nearby_at;
pub(crate) use patrol::{command_clock, resume_time, retain_time};
pub mod vitals;

// Брод — квартал на общей поверхности, без отдельной сюжетной сцены.
// Адрес действует только на участке четырёх домов, включая уличные стойки.
const FORD: &str = "astohan-willow-ford";
fn in_ford(p: Point) -> bool {
    (594.0..=625.0).contains(&p.x) && (970.0..=1014.0).contains(&p.z)
}

pub const FILE: &str = "data/open-world-residents.json";
const SOURCE: &str = include_str!("../../../../../../data/open-world-residents.json");
struct Catalog {
    records: HashMap<String, Resident>,
    merchants: HashMap<String, String>,
}
static CATALOG: LazyLock<ContentResult<Catalog>> = LazyLock::new(|| parse(SOURCE));

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Resident {
    pub id: String,
    pub name: String,
    pub role: String,
    pub location_id: String,
    building_id: String,
    pub building_name: String,
    pub greeting: String,
    pub outside: bool,
    x: f64,
    z: f64,
    route: Vec<Point>,
    #[serde(default)]
    pause_ms: Vec<u32>,
    merchant_id: Option<String>,
    open_minute: Option<u16>,
    close_minute: Option<u16>,
}

/// У неподвижного поста есть постоянное место для надписи.
/// Привязка предмета к патрулю заставила бы его следовать за жителем.
pub(crate) fn has_fixed_post(person: &Resident) -> bool {
    person.route.len() <= 1
}

fn active_world(state: &Value, r: &Resident) -> Option<Value> {
    r.available(state).ok()?;
    post_world(state, r)
}

/// Точка, в которой клиент нарисовал бы жителя по расписанию маршрута.
/// Используется для скрытия модели. Право действия проверяет active_position.
pub fn post_position(state: &Value, id: &str) -> Option<Value> {
    post_world(state, CATALOG.as_ref().ok()?.records.get(id)?)
}

fn post_world(state: &Value, r: &Resident) -> Option<Value> {
    if r.location_id != FORD && state["scene"]["location_id"] != r.location_id {
        return None;
    }
    let p = patrol::point(state, r)?;
    Some(serde_json::json!({"x":p.x,"z":p.z,"floor":0,"location_id":state["scene"]["location_id"]}))
}

pub fn active_position(state: &Value, id: &str) -> Option<Value> {
    active_world(state, CATALOG.as_ref().ok()?.records.get(id)?)
}

pub(crate) fn patrol_facing(state:&Value, id:&str)->Option<(f64,f64)> {
    patrol::facing(state,CATALOG.as_ref().ok()?.records.get(id)?)
}

pub(crate) fn active_posts(state: &Value) -> impl Iterator<Item = (&'static Resident, Value)> + '_ {
    CATALOG
        .iter()
        .flat_map(|catalog| catalog.records.values())
        .filter_map(move |r| Some((r, active_world(state, r)?)))
}

fn house(p: Point) -> Option<usize> {
    if super::in_keep(p) {
        return Some(MAP.buildings.len());
    }
    if let Some(i) = MAP.warehouses.iter().position(|b| {
        let (x, z) = b.local(p);
        x < b.width / 2. && z.abs() < b.depth / 2.
    }) {
        return Some(MAP.buildings.len() + 1 + i);
    }
    MAP.buildings.iter().position(|b| {
        let (x, z) = b.local(p);
        x < b.width / 2. && z.abs() < b.depth / 2.
    })
}

fn parse(text: &str) -> ContentResult<Catalog> {
    let raw = content::parse_json(FILE, text)?;
    let mut records = HashMap::new();
    let mut merchants = HashMap::new();
    for (id, row) in content::keyed_records(FILE, &raw, "residents", "id")? {
        let r: Resident = serde_json::from_value(row.clone())
            .map_err(|e| ContentError::at(FILE, id, e.to_string()))?;
        let start = Point { x: r.x, z: r.z };
        let building = house(start);
        if (r.location_id != FORD && !MAP.places.iter().any(|p| p.id == r.location_id))
            || !r.building_id.starts_with(&format!("{}-", r.location_id))
            || !id.starts_with(&format!("{}-resident-", r.building_id))
            || id.len() > 120
            || !patrol::valid(&r)
            || r.outside != building.is_none()
            || r.route.len() > 32
            || [&r.name, &r.role, &r.building_name, &r.greeting]
                .iter()
                .any(|s| s.trim().is_empty() || s.chars().count() > 500)
            || r.route.iter().chain([&start]).any(|p| {
                !(3.0..1597.0).contains(&p.x)
                    || !(3.0..1021.0).contains(&p.z)
                    || (r.location_id == FORD && !in_ford(*p))
                    || house(*p) != building
            })
        {
            return Err(ContentError::at(
                FILE,
                id,
                "проверьте адрес, помещение и маршрут жителя",
            ));
        }
        match (r.open_minute, r.close_minute) {
            (None, None)
                if row.get("open_minute").is_none() && row.get("close_minute").is_none() =>
            {
                ()
            }
            (Some(start), Some(end)) if start < 1440 && end < 1440 && start != end => (),
            _ => {
                return Err(ContentError::at(
                    FILE,
                    id,
                    "нужны разные минуты начала и окончания смены от 0 до 1439",
                ))
            }
        }
        if let Some(shop) = r.merchant_id.as_deref() {
            let at_counter = crate::merchants::stormberg_vendor(shop)
                .is_some_and(|v| v["x"].as_f64() == Some(r.x) && v["z"].as_f64() == Some(r.z));
            if !at_counter
                || r.building_id != shop
                || r.outside
                || merchants.insert(shop.to_owned(), id.to_owned()).is_some()
            {
                return Err(ContentError::at(
                    FILE,
                    id,
                    "нужен один продавец за прилавком своей лавки",
                ));
            }
        }
        records.insert(id.to_owned(), r);
    }
    if records.is_empty() {
        return Err(ContentError::new(FILE, "нет жителей"));
    }
    for shop in sk_economy::merchant_economy::stormberg::stormberg_vendor_ids()? {
        if !merchants.contains_key(shop) {
            return Err(ContentError::at(FILE, shop, "у лавки нет продавца"));
        }
    }
    Ok(Catalog { records, merchants })
}

pub(crate) fn always_in_location(id: &str, location: &str) -> bool {
    CATALOG.as_ref().is_ok_and(|rows| {
        rows.records
            .get(id)
            .is_some_and(|r| r.location_id == location && r.open_minute.is_none())
    })
}

// Полуоткрытая смена может начаться вечером и закончиться на следующие сутки.
fn on_shift(minute: u16, start: u16, end: u16) -> bool {
    if start < end {
        (start..end).contains(&minute)
    } else {
        minute >= start || minute < end
    }
}

impl Resident {
    fn available(&self, state: &Value) -> Result<(), RuleError> {
        if state["mechanics"]["resting"][&self.id]["reason"] == "knockout" {
            return Err(RuleError::new(
                "NPC_UNAVAILABLE",
                "Житель ещё не пришёл в сознание.",
            ));
        }
        if matches!(
            vitals::captive_status(state, &self.id),
            Some("held" | "handed_over")
        ) {
            return Err(RuleError::new(
                "NPC_UNAVAILABLE",
                "Этого жителя сейчас нет на месте.",
            ));
        }
        if !vitals::alive(state, &self.id) {
            return Err(RuleError::new(
                "NPC_UNAVAILABLE",
                "Этого жителя больше нет в живых.",
            ));
        }
        let (Some(start), Some(end)) = (self.open_minute, self.close_minute) else {
            return Ok(());
        };
        let minute = weather::clock_minute_of(weather::elapsed_minutes_of(state)) as u16;
        if on_shift(minute, start, end) {
            return Ok(());
        }
        if self.merchant_id.is_some() {
            return Err(RuleError::new(
                "MERCHANT_CLOSED",
                format!(
                    "Лавка закрыта. Приходите с {:02}:{:02} до {:02}:{:02}.",
                    start / 60,
                    start % 60,
                    end / 60,
                    end % 60
                ),
            ));
        }
        Err(RuleError::new(
            "NPC_OFF_DUTY",
            "Собеседника сейчас здесь нет.",
        ))
    }
}

pub(crate) fn check_merchant_hours(state: &Value, shop: &str) -> Result<(), RuleError> {
    let seller = CATALOG
        .as_ref()
        .ok()
        .and_then(|catalog| catalog.records.get(catalog.merchants.get(shop)?));
    seller
        .ok_or_else(|| RuleError::new("MERCHANT_NOT_PRESENT", "За прилавком никого нет."))?
        .available(state)
}

pub fn check_residents() -> ContentResult<()> {
    CATALOG.as_ref().map(|_| ()).map_err(Clone::clone)
}

/// Дозор на расстоянии разговора, на том же этаже и без преграды.
pub fn nearby_watch(state: &Value, actor: &str) -> Option<&'static Resident> {
    state["mechanics"]["positions"][actor]["world"].as_object()?;
    active_posts(state).map(|(r, _)| r).filter(|r| vitals::is_guard(r)
        && target(state, actor, &r.id, 3.).is_some()
        && !["unconscious", "incapacitated", "invisible"].iter().any(|c| sk_core::game::has_condition(state, &r.id, c)))
        .min_by_key(|r| &r.id)
}

pub(crate) fn sees_hand(state: &Value, actor: &str, npc: &str) -> bool {
    crate::stealth::observed_by(state, actor, npc)
        && (!sk_core::game::has_condition(state, actor, "hidden")
            || crate::checks::saves::hidden_stealth_total(state, actor)
                <= sk_items::pickpocket::npc_passive_insight_for(state, &serde_json::json!({"id":npc})))
}

/// Очевидец должен видеть обе стороны происшествия.
pub(crate) fn pocket_observers(state: &Value, actor: &str, victim: &Resident) -> Vec<String> {
    let Some(q) = patrol::point(state, victim) else { return vec![] };
    let mut ids: Vec<_> = active_posts(state).filter_map(|(r, _)| {
        if r.id == victim.id || target(state, actor, &r.id, 9.144).is_none()
            || !sees_hand(state, actor, &r.id) { return None; }
        let p = patrol::point(state, r)?;
        let span = (q.x - p.x).hypot(q.z - p.z);
        (MAP.space.chord(p, q) <= 9.144 && visible_from_floor(p, q, span)).then(|| r.id.clone())
    }).collect();
    ids.sort_unstable();
    ids
}

pub fn nearby(state: &Value, actor: &str, id: &str) -> Result<&'static Resident, RuleError> {
    let r = in_reach(state, actor, id)
        .ok_or_else(|| RuleError::new("NPC_TOO_FAR", "Подойдите к собеседнику."))?;
    r.available(state)?;
    Ok(r)
}

fn in_reach(state: &Value, actor: &str, id: &str) -> Option<&'static Resident> {
    within(state, actor, id, 3.)
}

/// Для заклинания сохраняем проверку адреса, стен, этажа и графика работы.
pub(crate) fn spell_target(
    state: &Value,
    actor: &str,
    id: &str,
    feet: f64,
) -> Option<&'static Resident> {
    target(state, actor, id, feet * 0.3048)
}

pub fn target(state: &Value, actor: &str, id: &str, metres: f64) -> Option<&'static Resident> {
    let resident = within(state, actor, id, metres)?;
    resident.available(state).ok()?;
    Some(resident)
}

fn within(state: &Value, actor: &str, id: &str, metres: f64) -> Option<&'static Resident> {
    let r = CATALOG.as_ref().ok()?.records.get(id)?;
    let p = position(state, actor)?;
    let q = patrol::point(state, r)?;
    if (super::in_keep(p) && !crate::resolve::errands::admitted(state, actor))
        || (r.location_id != FORD && state["scene"]["location_id"] != r.location_id)
        || (r.location_id == FORD
            && (!in_ford(p) || !state["mechanics"]["positions"][actor]["world"].is_object()))
        || sk_story::campaign_dialogues::awaits_departure(state, actor)
        || house(p) != house(q)
    {
        return None;
    }
    let span = (q.x - p.x).hypot(q.z - p.z);
    (metres.is_finite() && MAP.space.chord(p, q) <= metres + 1e-6 && visible_from_floor(p, q, span))
        .then_some(r)
}

#[test]
fn rejects_broken_resident() {
    check_residents().unwrap();
    let mut data: Value = serde_json::from_str(SOURCE).unwrap();
    data["residents"][0]["outside"] = Value::Bool(true);
    assert!(parse(&data.to_string()).is_err());
}

#[test]
fn every_counter_has_one_seller_and_obeys_the_campaign_clock() {
    use serde_json::json;
    let catalog = CATALOG.as_ref().unwrap();
    let mut inns = 0;
    for id in sk_economy::merchant_economy::stormberg::stormberg_vendor_ids().unwrap() {
        let resident = &catalog.records[&catalog.merchants[id]];
        let inn = id.starts_with("astohan-stormberg-tavern-");
        inns += usize::from(inn);
        if inn {
            assert_eq!(
                (resident.open_minute, resident.close_minute),
                (None, None),
                "{id}"
            );
        } else {
            assert_eq!(
                (resident.open_minute, resident.close_minute),
                (Some(480), Some(1200)),
                "{id}"
            );
        }
        let empty = json!({});
        assert_eq!(
            weather::clock_minute_of(weather::elapsed_minutes_of(&empty)),
            480
        );
        assert!(check_merchant_hours(&empty, id).is_ok(), "{id}");
        for (elapsed, open) in [
            (0, true),
            (719, true),
            (720, false),
            (959, false),
            (960, false),
            (1439, false),
            (1440, true),
            (2159, true),
            (2160, false),
        ] {
            let state = json!({"mechanics":{"world_time":{"elapsed_minutes":elapsed}}});
            let result = check_merchant_hours(&state, id);
            assert_eq!(result.is_ok(), inn || open, "{id} {elapsed}");
            assert_eq!(result, resident.available(&state));
        }
    }
    assert_eq!(catalog.merchants.len(), 19);
    assert_eq!(inns, 4);
}

#[test]
fn a_night_shift_spans_midnight_and_catalog_rejects_bad_hours_or_missing_sellers() {
    use serde_json::json;
    assert!(!on_shift(1079, 1080, 120));
    for minute in [1080, 1439, 0, 119] {
        assert!(on_shift(minute, 1080, 120));
    }
    assert!(!on_shift(120, 1080, 120));
    let mut data: Value = serde_json::from_str(SOURCE).unwrap();
    let first = &mut data["residents"][0];
    first["open_minute"] = json!(1440);
    first["close_minute"] = json!(960);
    assert!(parse(&data.to_string()).is_err());
    data["residents"][0]["open_minute"] = json!(960);
    assert!(parse(&data.to_string()).is_err());
    let mut data: Value = serde_json::from_str(SOURCE).unwrap();
    let rows = data["residents"].as_array_mut().unwrap();
    let mut seller = rows
        .iter()
        .find(|r| r["merchant_id"].is_string())
        .unwrap()
        .clone();
    seller["id"] = json!(format!(
        "{}-resident-999",
        seller["building_id"].as_str().unwrap()
    ));
    rows.push(seller);
    assert!(parse(&data.to_string()).is_err());
    data["residents"]
        .as_array_mut()
        .unwrap()
        .retain(|r| !r["merchant_id"].is_string());
    assert!(parse(&data.to_string()).is_err());
}
