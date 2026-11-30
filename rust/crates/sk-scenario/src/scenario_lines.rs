//! Развилки линий сценария — данные (план Асстохана, 5.1 и 5.2).
//!
//! Два необязательных раздела каталога сценариев:
//!
//! - `lines.lomar` — линия Древа: кто такой Ломар, как отряд приходит к
//!   каждому исходу (улика и флаг разговора для «отговорён», место и просьба
//!   мага для «барьер сломан») и что меняет исход — тайный ход финала, срок
//!   оберега, награду, уход мага, факты мира и описание прихода мест;
//! - `treaty.terms` узла финала — условия договора: Гедрик (выдать или
//!   защитить, тексты и описание лагеря) и вира (сумма за защиту, меньшая
//!   сумма с клятвой).
//!
//! Модуль читает каталог и состояние, но не решает исход: исход пишет
//! редьюсер по событиям Rules Engine, а здесь — только то, что из него
//! следует (`line_outcomes`).

use std::collections::HashSet;

use serde_json::Value;
use sk_core::{js, re, text};

use crate::campaign_scenario::campaign_scenario;
use crate::line_outcomes::{gedrik_outcome, lomar_outcome, LOMAR_OUTCOMES};
use crate::util::{array, head, is_str, js_len, squash};

/// Команда отряда на развилке линии (Rust, плана Асстохана 5.1).
pub const LINE_COMMAND_TYPE: &str = "ResolveScenarioLine";
/// Действие отряда у Сердца леса по просьбе Ломара.
pub const LINE_CHOICE_BREAK_BARRIER: &str = "break_barrier";
/// Предложение отряду решить развилку голосованием (решение владельца Р17):
/// фраза и кнопка игрока открывают решение отряда, а не рвут барьер сразу.
pub const LINE_PROPOSAL_COMMAND_TYPE: &str = "ProposeScenarioLine";
/// Исполнение решённого голосования о развилке — только сервер.
pub const LINE_DECISION_COMMAND_TYPE: &str = "ResolveScenarioLineDecision";
/// Правило дома решения отряда о развилке.
pub const LINE_DECISION_RULE_ID: &str = "skazanie:scenario-line-decision:v1";
/// Выбор отряда о Гедрике в договоре.
pub const GEDRIK_CHOICES: [&str; 3] = ["surrender", "protect", "protect_oath"];

const HIDDEN_ROUTE_STATES: [&str; 2] = ["open", "closed"];

fn invalid<T>(message: impl AsRef<str>) -> Result<T, String> {
    Err(format!("Сценарий кампании: {}", message.as_ref()))
}

fn id_pattern(value: Option<&Value>) -> bool {
    value.and_then(Value::as_str).is_some_and(|value| text::test(re!(r"^[a-z0-9][a-z0-9-]{1,79}$", "u"), value))
}

fn catalog_id(value: Option<&Value>) -> bool {
    value.and_then(Value::as_str).is_some_and(|value| text::test(re!(r"^[a-z0-9_]+:[a-z0-9]+(?:-[a-z0-9]+)*$", "u"), value))
}

/// Длина очищенного текста в единицах UTF-16.
fn text_len(value: Option<&Value>) -> usize {
    value.and_then(Value::as_str).map_or(0, |value| js_len(&head(&squash(value), 1_000)))
}

fn int_in(value: Option<&Value>, low: i64, high: i64) -> bool {
    js::is_safe_integer(value) && value.and_then(Value::as_f64).is_some_and(|number| number >= low as f64 && number <= high as f64)
}

fn field<'a>(value: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    value.and_then(|value| value.get(key))
}

/// Тексты мест: непустой список `{ location_id, <key> }` с разными местами.
fn validate_places(list: Option<&Value>, key: &str, place: &str, location_ids: &HashSet<String>, minimum: usize) -> Result<(), String> {
    let Some(Value::Array(entries)) = list else {
        return invalid(format!("{place}: список мест"));
    };
    let mut seen = HashSet::new();
    for entry in entries {
        let location_id = js::s(entry.get("location_id"));
        if !location_ids.contains(&location_id) || !seen.insert(location_id.clone()) {
            return invalid(format!("{place}: место {location_id} — карточка сценария, один раз"));
        }
        if text_len(entry.get(key)) < minimum {
            return invalid(format!("{place}/{location_id}: текст {key}"));
        }
    }
    if entries.is_empty() {
        return invalid(format!("{place}: список мест пуст"));
    }
    Ok(())
}

/// Раздел `lines` и условия договора финала. Вызывается из проверки сценария
/// после мест, тайн и узлов.
pub(crate) fn validate_lines(entry: &Value, sid: &str, location_ids: &HashSet<String>, clue_ids: &HashSet<String>) -> Result<(), String> {
    if let Some(lines) = entry.get("lines").filter(|value| !value.is_null()) {
        if !lines.is_object() {
            return invalid(format!("{sid}/lines: раздел развилок — объект"));
        }
        if let Some(lomar) = lines.get("lomar").filter(|value| !value.is_null()) {
            validate_lomar(lomar, &format!("{sid}/lines/lomar"), location_ids, clue_ids)?;
        }
    }
    let finale = array(entry.get("beats")).iter().find(|beat| is_str(beat.get("kind"), "finale"));
    if let Some(terms) = field(field(finale, "treaty"), "terms").filter(|value| !value.is_null()) {
        validate_treaty_terms(terms, &format!("{sid}/finale/treaty/terms"), location_ids)?;
    }
    Ok(())
}

fn validate_lomar(lomar: &Value, place: &str, location_ids: &HashSet<String>, clue_ids: &HashSet<String>) -> Result<(), String> {
    let lomar = Some(lomar);
    if !id_pattern(field(lomar, "npc_id")) {
        return invalid(format!("{place}: id мага"));
    }
    let dissuade = field(lomar, "dissuade");
    if !field(dissuade, "clue").and_then(Value::as_str).is_some_and(|clue| clue_ids.contains(clue)) || !id_pattern(field(dissuade, "flag")) {
        return invalid(format!("{place}/dissuade: тайна сценария и флаг разговора"));
    }
    let barrier = field(lomar, "barrier");
    if !field(barrier, "location_id").and_then(Value::as_str).is_some_and(|id| location_ids.contains(id)) || !id_pattern(field(barrier, "flag")) {
        return invalid(format!("{place}/barrier: место-карточка и флаг просьбы мага"));
    }
    let Some(Value::Object(outcomes)) = field(lomar, "outcomes") else {
        return invalid(format!("{place}: исходы"));
    };
    let mut keys: Vec<&str> = outcomes.keys().map(String::as_str).collect();
    keys.sort_unstable();
    let mut expected = LOMAR_OUTCOMES.to_vec();
    expected.sort_unstable();
    if keys != expected {
        return invalid(format!("{place}: исходы — ровно {}", LOMAR_OUTCOMES.join(", ")));
    }
    for (id, outcome) in outcomes {
        let at = format!("{place}/outcomes/{id}");
        let outcome = Some(outcome);
        if !field(outcome, "hidden_route").and_then(Value::as_str).is_some_and(|state| HIDDEN_ROUTE_STATES.contains(&state)) {
            return invalid(format!("{at}: тайный ход — open или closed"));
        }
        if field(outcome, "ward_rounds").is_some_and(|value| !value.is_null()) && !int_in(field(outcome, "ward_rounds"), 1, 600) {
            return invalid(format!("{at}: срок оберега — 1–600 раундов"));
        }
        if field(outcome, "reward").is_some_and(|value| !value.is_null()) && !catalog_id(field(field(outcome, "reward"), "catalog_id")) {
            return invalid(format!("{at}: награда — запись каталога предметов"));
        }
        if field(outcome, "departs").is_some_and(|value| !value.is_boolean()) {
            return invalid(format!("{at}: уход мага — да или нет"));
        }
        if text_len(field(outcome, "text")) < 40 {
            return invalid(format!("{at}: текст исхода"));
        }
        validate_places(field(outcome, "facts"), "summary", &format!("{at}/facts"), location_ids, 20)?;
        validate_places(field(outcome, "arrivals"), "text", &format!("{at}/arrivals"), location_ids, 40)?;
    }
    Ok(())
}

fn validate_treaty_terms(terms: &Value, place: &str, location_ids: &HashSet<String>) -> Result<(), String> {
    let terms = Some(terms);
    let gedrik = field(terms, "gedrik");
    if !id_pattern(field(gedrik, "npc_id")) {
        return invalid(format!("{place}/gedrik: id NPC"));
    }
    for key in ["surrender_text", "protect_text", "oath_text", "gone_text"] {
        if text_len(field(gedrik, key)) < 40 {
            return invalid(format!("{place}/gedrik: текст {key}"));
        }
    }
    for key in ["surrender_fact", "protect_fact"] {
        if text_len(field(gedrik, key)) < 20 {
            return invalid(format!("{place}/gedrik: факт {key}"));
        }
    }
    let camp = field(gedrik, "camp");
    if !field(camp, "location_id").and_then(Value::as_str).is_some_and(|id| location_ids.contains(id)) || text_len(field(camp, "arrival")) < 40 {
        return invalid(format!("{place}/gedrik/camp: место-карточка и описание прихода"));
    }
    let wergild = field(terms, "wergild");
    let protect = field(wergild, "protect_cp");
    if !int_in(protect, 100, 10_000_000) {
        return invalid(format!("{place}/wergild: вира за защиту — 100–10 000 000 мм"));
    }
    let full = protect.and_then(Value::as_i64).unwrap_or(0);
    if !int_in(field(wergild, "oath_cp"), 1, full - 1) {
        return invalid(format!("{place}/wergild: сумма с клятвой — меньше полной виры"));
    }
    if text_len(field(wergild, "short_text")) < 20 {
        return invalid(format!("{place}/wergild: ответ при нехватке денег"));
    }
    if !int_in(field(wergild, "oath_deadline_minutes"), 60, 525_600) || text_len(field(wergild, "promise_text")) < 20 {
        return invalid(format!("{place}/wergild: срок клятвы (60–525 600 минут) и её слова"));
    }
    Ok(())
}

/// Раздел линии Ломара в сценарии кампании.
pub fn lomar_line(state: &Value) -> Option<&'static Value> {
    campaign_scenario(state)?.get("lines")?.get("lomar").filter(|value| value.is_object())
}

/// Данные одного исхода линии Ломара.
pub fn lomar_outcome_rules(state: &Value, outcome: &str) -> Option<&'static Value> {
    lomar_line(state)?.get("outcomes")?.get(outcome).filter(|value| value.is_object())
}

/// Открыт ли тайный ход финала исходом линии: `Some(true)` — открыт,
/// `Some(false)` — закрыт, `None` — исхода нет, ход идёт по прежним правилам
/// (улика Древа о лавовом ходе).
pub fn lomar_hidden_route_open(state: &Value) -> Option<bool> {
    let rules = lomar_outcome_rules(state, lomar_outcome(state)?)?;
    Some(is_str(rules.get("hidden_route"), "open"))
}

/// Срок оберега Ломара по исходу линии; `None` — срок каталога.
pub fn lomar_ward_rounds(state: &Value) -> Option<i64> {
    let rules = lomar_outcome_rules(state, lomar_outcome(state)?)?;
    rules.get("ward_rounds").and_then(Value::as_i64).filter(|rounds| *rounds > 0)
}

/// Условия договора финала (`treaty.terms`).
pub fn treaty_terms_rules(state: &Value) -> Option<&'static Value> {
    let scenario = campaign_scenario(state)?;
    let finale = array(scenario.get("beats")).iter().find(|beat| is_str(beat.get("kind"), "finale"))?;
    finale.get("treaty")?.get("terms").filter(|value| value.is_object())
}

/// Где Гедрик для договора.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GedrikPresence {
    /// Отряд его не встречал: о нём в договоре речи нет, как раньше.
    Unknown,
    /// Погиб или ушёл со сцены: выбора нет, и договор это говорит.
    Gone,
    /// Жив и на месте: отряд выбирает, выдать его или защитить.
    Present,
}

/// Судьба Гедрика к договору — по профилю собеседника и живучести NPC.
pub fn gedrik_presence(state: &Value) -> GedrikPresence {
    let Some(npc_id) = treaty_terms_rules(state).and_then(|terms| terms.get("gedrik")).and_then(|gedrik| gedrik.get("npc_id")).and_then(Value::as_str) else {
        return GedrikPresence::Unknown;
    };
    let dead = js::is_false(state.get("npc_world").and_then(|world| world.get("vitals")).and_then(|vitals| vitals.get(npc_id)).and_then(|vital| vital.get("alive")));
    let profile = array(state.get("social").and_then(|social| social.get("npcs"))).iter().find(|npc| is_str(npc.get("id"), npc_id));
    match profile {
        _ if dead => GedrikPresence::Gone,
        Some(profile) if js::is_false(profile.get("available")) => GedrikPresence::Gone,
        Some(_) => GedrikPresence::Present,
        None => GedrikPresence::Unknown,
    }
}

/// Описание прихода места после развилки: судьба линии Ломара или выданный
/// Гедрик. `None` — карточка места как в сценарии.
pub fn line_arrival_text(state: &Value, location_id: &str) -> Option<String> {
    if gedrik_outcome(state) == Some("surrendered") {
        let camp = treaty_terms_rules(state).and_then(|terms| terms.get("gedrik")).and_then(|gedrik| gedrik.get("camp"));
        if camp.is_some_and(|camp| is_str(camp.get("location_id"), location_id)) {
            return camp.and_then(|camp| camp.get("arrival")).and_then(Value::as_str).map(str::to_string);
        }
    }
    let rules = lomar_outcome_rules(state, lomar_outcome(state)?)?;
    array(rules.get("arrivals"))
        .iter()
        .find(|arrival| is_str(arrival.get("location_id"), location_id))
        .and_then(|arrival| arrival.get("text"))
        .and_then(Value::as_str)
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const CATALOG: &str = include_str!("../../../../data/campaign-scenarios-v1.json");

    fn astohan(registry: Value) -> Value {
        json!({
            "campaignConcept": { "arc": { "version": "skazanie:scenario-arc-v1", "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 } },
            "scenario_lines": registry,
        })
    }

    /// Копия каталога с правкой раздела сценария и её ошибка разбора.
    fn broken(edit: impl FnOnce(&mut Value)) -> String {
        let mut raw: Value = serde_json::from_str(CATALOG).expect("каталог");
        edit(&mut raw["scenarios"][0]);
        crate::campaign_scenario::parse_scenario_catalog(&raw.to_string()).err().map(|error| error.to_string()).unwrap_or_default()
    }

    fn treaty_terms(scenario: &mut Value) -> &mut Value {
        let beats = scenario["beats"].as_array_mut().expect("узлы");
        let finale = beats.iter_mut().find(|beat| beat["kind"] == "finale").expect("финал");
        &mut finale["treaty"]["terms"]
    }

    #[test]
    fn broken_lines_and_terms_are_refused_with_their_path() {
        assert_eq!(broken(|_| {}), "");
        assert!(broken(|s| s["lines"]["lomar"]["dissuade"]["clue"] = json!("no-such-clue")).ends_with("lines/lomar/dissuade: тайна сценария и флаг разговора"));
        assert!(broken(|s| s["lines"]["lomar"]["barrier"]["location_id"] = json!("astohan-nowhere")).contains("lines/lomar/barrier"));
        assert!(broken(|s| {
            s["lines"]["lomar"]["outcomes"].as_object_mut().expect("исходы").shift_remove("defeated");
        })
        .contains("исходы — ровно"));
        assert!(broken(|s| s["lines"]["lomar"]["outcomes"]["dissuaded"]["hidden_route"] = json!("ajar")).contains("тайный ход — open или closed"));
        assert!(broken(|s| s["lines"]["lomar"]["outcomes"]["barrier_broken"]["ward_rounds"] = json!(0)).contains("срок оберега"));
        assert!(broken(|s| s["lines"]["lomar"]["outcomes"]["defeated"]["reward"]["catalog_id"] = json!("Кольцо")).contains("награда — запись каталога"));
        assert!(broken(|s| s["lines"]["lomar"]["outcomes"]["defeated"]["facts"] = json!([])).contains("список мест пуст"));
        assert!(broken(|s| treaty_terms(s)["wergild"]["oath_cp"] = json!(100_000)).contains("сумма с клятвой — меньше полной виры"));
        assert!(broken(|s| treaty_terms(s)["gedrik"]["camp"]["location_id"] = json!("astohan-nowhere")).contains("gedrik/camp"));
        assert!(broken(|s| treaty_terms(s)["gedrik"]["gone_text"] = json!("кратко")).contains("gone_text"));
        // Разделы необязательны: сценарий без них — прежний.
        assert_eq!(
            broken(|s| {
                s.as_object_mut().expect("сценарий").shift_remove("lines");
                treaty_terms(s).take();
            }),
            ""
        );
    }

    #[test]
    fn the_outcome_reads_the_route_ward_and_arrival() {
        let none = astohan(Value::Null);
        assert_eq!((lomar_hidden_route_open(&none), lomar_ward_rounds(&none), line_arrival_text(&none, "astohan-wild-forest")), (None, None, None));
        let broken = astohan(json!({ "schema_version": 1, "lomar": { "outcome": "barrier_broken" } }));
        assert_eq!(lomar_hidden_route_open(&broken), Some(false));
        assert_eq!(lomar_ward_rounds(&broken), Some(100));
        assert!(line_arrival_text(&broken, "astohan-wild-forest").is_some_and(|text| text.chars().count() >= 40), "лес встречает отряд по исходу");
        let defeated = astohan(json!({ "schema_version": 1, "lomar": { "outcome": "defeated" } }));
        assert_eq!((lomar_hidden_route_open(&defeated), lomar_ward_rounds(&defeated)), (Some(true), None));
        assert!(line_arrival_text(&defeated, "astohan-lomar-tower").is_some(), "пустая башня");
    }
}
