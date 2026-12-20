//! Фаза маршрута определяется моментом приёма команды. В журнале остаются
//! фактические координаты её последствий.
use super::{Point, Resident, RuleError, Value};
use std::cell::Cell;

thread_local! {
    static TIME: Cell<Option<u64>> = const { Cell::new(None) };
}

// Синхронный разбор правил не переходит через await. После выхода из
// вложенной команды (включая ошибку) возвращаем прежнюю метку.
struct Clock(Option<u64>);
impl Drop for Clock {
    fn drop(&mut self) {
        TIME.set(self.0);
    }
}

pub(crate) fn command_clock(context: &crate::context::Context) -> impl Drop {
    let stamp = context
        .get("residentTimeMs")
        .or_else(|| context.get("scenarioTreatyNow"))
        .and_then(Value::as_u64);
    Clock(TIME.replace(stamp.or(TIME.get())))
}

pub(super) fn at<T>(now: u64, read: impl FnOnce() -> T) -> T {
    let _clock = Clock(TIME.replace(Some(now)));
    read()
}

pub fn nearby_at(
    state: &Value,
    actor: &str,
    id: &str,
    now: i64,
) -> Result<&'static Resident, RuleError> {
    let _clock = Clock(TIME.replace(Some(now.max(0) as u64)));
    super::nearby(state, actor, id)
}

fn legs(r: &Resident) -> impl Iterator<Item = (Point, Point, u64, u64)> + '_ {
    r.route
        .iter()
        .zip(r.route.iter().cycle().skip(1))
        .zip(&r.pause_ms)
        .map(|((&a, &b), &pause)| {
            let walk = ((b.x - a.x).hypot(b.z - a.z) * 1000. / 1.24).round() as u64;
            (a, b, u64::from(pause), walk)
        })
}

pub(super) fn valid(r: &Resident) -> bool {
    if super::has_fixed_post(r) {
        return r.pause_ms.is_empty();
    }
    r.pause_ms.len() == r.route.len()
        && r.pause_ms.iter().all(|&p| p <= 60_000)
        && legs(r).any(|(_, _, _, walk)| walk > 0)
}

pub(super) fn point(state: &Value, r: &Resident) -> Option<Point> {
    let saved = &state["mechanics"]["resident_vitals"][&r.id];
    let actor = &state["mechanics"]["positions"][&r.id]["world"];
    let wounded =
        matches!((saved["hp"].as_i64(),saved["max_hp"].as_i64()),(Some(h),Some(max)) if h<max);
    let world = if actor.is_object() {
        actor
    } else if wounded {
        &saved["world"]
    } else {
        &Value::Null
    };
    if world.is_object() {
        if world["location_id"] != state["scene"]["location_id"]
            || !(world["floor"].is_null() || world["floor"] == 0)
        {
            return None;
        }
        return Some(Point {
            x: world["x"].as_f64()?,
            z: world["z"].as_f64()?,
        });
    }
    let start = Point { x: r.x, z: r.z };
    let Some(ms) = TIME.get().filter(|_| !super::has_fixed_post(r)) else {
        return Some(start);
    };
    patrol_pose(state,r,ms).map(|(p,_)|p)
}

pub(super) fn facing(state:&Value,r:&Resident)->Option<(f64,f64)> {
    if super::has_fixed_post(r) { return None }
    patrol_pose(state,r,TIME.get().unwrap_or_default()).map(|(_,direction)|direction)
}

fn patrol_pose(state:&Value,r:&Resident,ms:u64)->Option<(Point,(f64,f64))> {
    let ms = super::conversation::held_at(state, &r.id, ms).unwrap_or(ms);
    // Совпадает с resident-patrol.ts вплоть до округления каждого отрезка.
    let offset =
        r.id.encode_utf16()
            .fold(0u32, |h, c| h.wrapping_mul(31).wrapping_add(u32::from(c)));
    let period = legs(r).map(|(_, _, rest, walk)| rest + walk).sum::<u64>();
    let mut t = (ms % period + u64::from(offset)) % period;
    for (a, b, rest, walk) in legs(r) {
        if t < rest {
            return Some((a,(b.x-a.x,b.z-a.z)));
        }
        t -= rest;
        if t < walk {
            let f = t as f64 / walk as f64;
            return Some((Point {
                x: a.x + (b.x - a.x) * f,
                z: a.z + (b.z - a.z) * f,
            },(b.x-a.x,b.z-a.z)));
        }
        t -= walk;
    }
    None
}

#[test]
fn patrol_is_one_visible_point_that_stops_on_injury_and_disappears_on_death() {
    use super::{active_position, target};
    use serde_json::json;
    let id = "astohan-stormberg-house-54-resident-0";
    let mut state = json!({
        "scene":{"location_id":"astohan-stormberg"},
        "players":[{"id":"hero","hp":20,"maxHp":20}],
        "partyMemberIds":["hero"], "activePlayerId":"hero",
        "mechanics":{"positions":{"hero":{"x":1,"y":1,"world":{"x":1002.5,"z":174,"location_id":"astohan-stormberg"}}}}
    });
    let _clock = Clock(TIME.replace(Some(1_800_000_003_000)));
    let mark = active_position(&state, id).unwrap();
    assert!((mark["z"].as_f64().unwrap() - 167.4165547173711).abs() < 1e-8);
    assert!(target(&state, "hero", id, 1.5).is_none());
    state["mechanics"]["positions"]["hero"]["world"]["z"] = mark["z"].clone();
    assert!(target(&state, "hero", id, 1.5).is_some());
    state["mechanics"]["resident_vitals"][id] = json!({"hp":2,"max_hp":4,"world":mark});
    let _later = Clock(TIME.replace(Some(1_800_000_009_000)));
    assert_eq!(active_position(&state, id), Some(mark));
    state["mechanics"]["resident_vitals"][id]["hp"] = json!(0);
    assert!(active_position(&state, id).is_none());
    assert!(target(&state, "hero", id, 20.).is_none());
    state["mechanics"]["resident_vitals"][id]["hp"] = json!(4);
    state["mechanics"]["world_time"] = json!({"elapsed_minutes":720});
    assert!(active_position(&state, id).is_none());
}

// Для одной команды сохраняем момент выбора целей и до согласия соратника,
// и после броска. Событие голосования отряда не открывает окно реакции.
pub(crate) fn retain_time(payload: &mut Value) {
    let Some(ms) = TIME.get() else { return };
    let pending = payload
        .get("pending_command")
        .filter(|c| c.is_object())
        .or_else(|| payload.get("pending_spell_command"));
    if !pending.is_some_and(|c| c["world_to"].is_object() || c["resident_id"].is_string()) {
        return;
    }
    let execution = &mut payload["pending_execution"];
    if execution.is_null() {
        *execution = serde_json::json!({"schema_version":1});
    }
    // Вложенное продолжение могло открыть ещё одно окно с исходной меткой.
    if execution["schema_version"] == 1 && execution["resident_time_ms"].is_null() {
        execution["resident_time_ms"] = Value::from(ms);
    }
}

pub(crate) fn resume_time(
    state: &Value,
    window: Option<&Value>,
    context: &mut crate::context::Context,
) {
    let Some(saved) = sk_core::game::combat(state).get("reaction_window") else {
        return;
    };
    if window != Some(saved) || saved["pending_execution"]["schema_version"] != 1 {
        return;
    }
    if let Some(ms) = saved["pending_execution"]["resident_time_ms"].as_u64() {
        context.set("residentTimeMs", Value::from(ms));
    }
}

#[test]
fn pending_cast_preserves_only_the_saved_clock() {
    use crate::context::Context;
    use serde_json::json;
    let mut saved = json!({"id":"window","pending_spell_command":{"world_to":{"x":1,"z":2}},"pending_execution":{"schema_version":1}});
    {
        let _clock = Clock(TIME.replace(Some(1000)));
        retain_time(&mut saved);
    }
    {
        let _clock = Clock(TIME.replace(Some(5000)));
        retain_time(&mut saved);
    }
    assert_eq!(saved["pending_execution"]["resident_time_ms"], 1000);
    let state = json!({"mechanics":{"combat":{"reaction_window":saved}}});
    for (window, expected) in [
        (saved.clone(), 1000),
        (
            json!({"id":"window","pending_execution":{"schema_version":1,"resident_time_ms":5}}),
            5000,
        ),
    ] {
        let mut context = Context::from_json(&json!({"scenarioTreatyNow":5000}));
        resume_time(&state, Some(&window), &mut context);
        let _clock = command_clock(&context);
        assert_eq!(TIME.get(), Some(expected));
    }
    let old = json!({"id":"window","pending_execution":{"schema_version":1}});
    let mut context = Context::from_json(&json!({"scenarioTreatyNow":5000}));
    resume_time(
        &json!({"mechanics":{"combat":{"reaction_window":old}}}),
        Some(&old),
        &mut context,
    );
    let _clock = command_clock(&context);
    assert_eq!(TIME.get(), Some(5000));
}

#[test]
fn every_resident_is_targetable_at_the_model_and_only_on_the_right_floor_and_shift() {
    use super::{active_position, nearby, target, CATALOG, FORD};
    use crate::geometry::stormberg::magic;
    use crate::merchants::at_counter;
    use serde_json::json;

    let _clock = Clock(TIME.replace(Some(1_800_000_003_000)));
    let catalog = CATALOG.as_ref().unwrap();
    for (id, r) in &catalog.records {
        // Ивовый Брод расположен на общей карте Митглайда.
        let location = if r.location_id == FORD {
            "astohan-mittlayd"
        } else {
            r.location_id.as_str()
        };
        let elapsed = |minute: u16| (minute + 1440 - 480) % 1440;
        let mut state = json!({
            "scene":{"location_id":location}, "citadel_access":["hero"],
            "players":[{"id":"hero","hp":20,"maxHp":20}],
            "partyMemberIds":["hero"], "activePlayerId":"hero",
            "mechanics":{"positions":{"hero":{"x":1,"y":1}},
                "world_time":{"elapsed_minutes":elapsed(r.open_minute.unwrap_or(480))}}
        });
        // Чужая гибель не закрывает соседнюю лавку и не убирает остальных.
        let other = catalog
            .merchants
            .values()
            .filter(|seller| *seller != id)
            .min()
            .unwrap();
        state["mechanics"]["resident_vitals"][other] = json!({"hp":0,"max_hp":4});
        let mark =
            active_position(&state, id).unwrap_or_else(|| panic!("Нет жителя на смене: {id}"));
        let (x, z) = (mark["x"].as_f64().unwrap(), mark["z"].as_f64().unwrap());
        let aim = json!({"x":x,"z":z});
        // Ищем рядом доступное для героя место. Стена, лестница, мебель и
        // верхний этаж не должны давать ложное подтверждение попадания.
        let visible = [0.8, 1.3, 1.9, 2.6].into_iter().any(|d| {
            (0..24).any(|i| {
                let (s, c) = (std::f64::consts::TAU * i as f64 / 24.).sin_cos();
                state["mechanics"]["positions"]["hero"]["world"] =
                    json!({"x":x+c*d,"z":z+s*d,"location_id":location});
                target(&state, "hero", id, 3.).is_some()
                    && magic::validate(&state, "hero", &aim, 30.).is_ok()
            })
        });
        assert!(visible, "Нет видимого подхода: {id} {mark}");
        let center = magic::validate(&state, "hero", &aim, 30.).unwrap();
        assert!(magic::hits(&center, &mark, 1., false), "{id}");
        let mut upper = center.clone();
        upper["floor"] = json!(1);
        assert!(!magic::hits(&upper, &mark, 60., true), "{id}");
        state["mechanics"]["positions"]["hero"]["world"]["floor"] = json!(1);
        assert!(target(&state, "hero", id, 30.).is_none(), "{id}");
        state["mechanics"]["positions"]["hero"]["world"]
            .as_object_mut()
            .unwrap()
            .remove("floor");
        assert!(nearby(&state, "hero", id).is_ok(), "{id}");
        if let Some(shop) = &r.merchant_id {
            assert!(at_counter(&state, "hero", shop), "{id}");
        }
        let mut dead = state.clone();
        dead["mechanics"]["resident_vitals"][id] = json!({"hp":0,"max_hp":4,"world":mark});
        assert!(
            active_position(&dead, id).is_none() && nearby(&dead, "hero", id).is_err(),
            "{id}"
        );
        assert!(target(&dead, "hero", id, 30.).is_none(), "{id}");
        if let Some(shop) = &r.merchant_id {
            assert!(!at_counter(&dead, "hero", shop), "{id}");
        }
        if let Some(end) = r.close_minute {
            state["mechanics"]["world_time"]["elapsed_minutes"] = json!(elapsed(end));
            assert!(
                active_position(&state, id).is_none() && target(&state, "hero", id, 3.).is_none(),
                "{id}"
            );
        }
    }
}
