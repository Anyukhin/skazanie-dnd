//! Общий хвост сборки карты сцены (нового файла JS у модуля нет).
//!
//! Карта сцены приходит одним из трёх путей `generate_scene_geometry_for`:
//! библиотека готовых построек, тематический генератор или прежний
//! процедурный. Всё, что делается с картой «после планировки», живёт здесь —
//! один раз для всех трёх путей: [`finish_place`] прогоняет карту через
//! стадии отделки ([`STAGES`]).
//!
//! Стадия работает над копией карты и принимается, только если не ухудшила
//! её: замечаний программы сцены (`program_report`) не прибавилось и
//! обязательное не пропало, аудит карты (`audit_tactical_map`) не нашёл
//! новых проблем, а `validate_tactical_map` чист. Иначе копия выбрасывается,
//! причина отката пишется в отчёт стадий ([`StageOutcome`]).
//!
//! Стадии:
//!
//! - `states` — состояние места по словам сцены (`sk_props::place_states`):
//!   «сгоревшая таверна» сгорела, «затопленный склеп» залит водой. Авторские
//!   карты и места сценария (Асстохан) стадия не трогает — их вид задан
//!   автором.

use serde_json::{json, Value};
use sk_map_core::map_quality::{audit_tactical_map, program_report, MapProblem, ProgramOptions, ProgramReport};
use sk_props::place_states::{apply_place_states, place_state_intensity_named_by, place_states_of_scene, PlaceStateOptions, PlaceStateReport};
use sk_tactical::tactical_map::{legacy_cells_from_tactical_map, validate_tactical_map, TacticalMap};

use super::geometry::SceneGeometry;

/// Что знает о месте хвост конвейера.
#[derive(Clone, Debug)]
pub struct PlaceContext<'a> {
    /// Имя места (`location`).
    pub location: &'a str,
    /// Тема словами заявки (`theme`).
    pub theme: &'a str,
    /// Описание сцены.
    pub description: &'a str,
    /// Сид сцены.
    pub seed: &'a str,
    /// Программа сцены (`scene.map_requirements`) или `null`.
    pub program: &'a Value,
    /// Мерка проверки программы — та же, что выбирала карту.
    pub check: ProgramOptions,
    /// Вид места задан автором (авторская тема или карта, место сценария):
    /// стадии, меняющие вид места, его не трогают.
    pub authored: bool,
}

/// Стадия отделки: имя и функция над картой. `None` — стадии здесь нечего
/// делать (карта не тронута); `Some(changes)` — что стадия изменила.
#[derive(Clone, Copy)]
pub struct PlaceStage {
    pub name: &'static str,
    pub run: fn(&mut TacticalMap, &PlaceContext<'_>) -> Option<Value>,
}

/// Итог стадии в отчёте сборки.
#[derive(Clone, Debug, PartialEq)]
pub struct StageOutcome {
    pub name: &'static str,
    pub accepted: bool,
    /// Что стадия сделала с копией карты (и при откате тоже).
    pub changes: Value,
    /// Почему стадия откачена; `None` — принята.
    pub reason: Option<String>,
}

impl StageOutcome {
    pub fn to_json(&self) -> Value {
        let mut object = json!({ "name": self.name, "accepted": self.accepted, "changes": self.changes });
        if let Some(reason) = &self.reason {
            object["reason"] = Value::String(reason.clone());
        }
        object
    }
}

/// Стадии хвоста в порядке применения.
pub const STAGES: [PlaceStage; 1] = [PlaceStage { name: "states", run: states_stage }];

/// Прогнать карту сцены через стадии отделки. Без стадий, которым есть что
/// делать, геометрия возвращается как есть (те же клетки, та же карта, отчёт
/// стадий пуст). Принятая стадия пересобирает `cells` из итоговой карты.
pub fn finish_place(geometry: SceneGeometry, context: &PlaceContext<'_>) -> SceneGeometry {
    finish_place_with(geometry, context, &STAGES)
}

/// [`finish_place`] с явным списком стадий (для тестов ворот приёмки).
pub fn finish_place_with(mut geometry: SceneGeometry, context: &PlaceContext<'_>, stages: &[PlaceStage]) -> SceneGeometry {
    let mut baseline: Option<Baseline> = None;
    let mut changed = false;
    for stage in stages {
        let mut candidate = geometry.map.clone();
        let Some(changes) = (stage.run)(&mut candidate, context) else { continue };
        // Стадия ничего не изменила (например, запустение открытой поляны без
        // стен и света) — в отчёт не идёт.
        if candidate == geometry.map {
            continue;
        }
        let base = baseline.get_or_insert_with(|| Baseline::of(&geometry.map, context));
        match base.regression(&candidate, context) {
            None => {
                geometry.map = candidate;
                *base = Baseline::of(&geometry.map, context);
                changed = true;
                geometry.stages.push(StageOutcome { name: stage.name, accepted: true, changes, reason: None });
            }
            Some(reason) => geometry.stages.push(StageOutcome { name: stage.name, accepted: false, changes, reason: Some(reason) }),
        }
    }
    if changed {
        geometry.cells = legacy_cells_from_tactical_map(&geometry.map);
    }
    geometry
}

// --- ворота приёмки -----------------------------------------------------------------

/// Отчёты карты до стадии.
struct Baseline {
    program: ProgramReport,
    audit: Vec<MapProblem>,
}

impl Baseline {
    fn of(map: &TacticalMap, context: &PlaceContext<'_>) -> Self {
        Self { program: program_report(map, context.program, &context.check), audit: audit_tactical_map(map).problems }
    }

    /// Чем карта стадии хуже исходной; `None` — не хуже.
    fn regression(&self, candidate: &TacticalMap, context: &PlaceContext<'_>) -> Option<String> {
        let validation = validate_tactical_map(candidate);
        if !validation.ok {
            let codes: Vec<&str> = validation.errors.iter().map(|issue| issue.code.as_str()).collect();
            return Some(format!("карта не прошла проверку: {}", codes.join(", ")));
        }
        let program = program_report(candidate, context.program, &context.check);
        if program.problems.len() > self.program.problems.len() {
            let fresh = new_problems(&self.program.problems, &program.problems);
            return Some(format!("замечаний программы {} → {}: {}", self.program.problems.len(), program.problems.len(), fresh.join(", ")));
        }
        let lost: Vec<&String> = program.missing.iter().filter(|kind| !self.program.missing.contains(kind)).collect();
        if !lost.is_empty() {
            return Some(format!("программа потеряла обязательное: {}", lost.iter().map(|kind| kind.as_str()).collect::<Vec<_>>().join(", ")));
        }
        let audit = audit_tactical_map(candidate).problems;
        let fresh = new_problems(&self.audit, &audit);
        if !fresh.is_empty() {
            return Some(format!("аудит карты: {}", fresh.join(", ")));
        }
        None
    }
}

/// Проблемы `after`, которых не было в `before` (с повторами: две одинаковые
/// проблемы вместо одной — новая).
fn new_problems(before: &[MapProblem], after: &[MapProblem]) -> Vec<String> {
    let mut known: Vec<&MapProblem> = before.iter().collect();
    let mut fresh = Vec::new();
    for problem in after {
        match known.iter().position(|old| *old == problem) {
            Some(index) => {
                known.swap_remove(index);
            }
            None => fresh.push(match &problem.detail {
                Some(detail) => format!("{} ({detail})", problem.code),
                None => problem.code.to_string(),
            }),
        }
    }
    fresh
}

// --- стадия `states` ----------------------------------------------------------------

/// Текст, по которому стадия ищет состояние: место, тема и описание сцены.
fn state_text(context: &PlaceContext<'_>) -> String {
    [context.location, context.theme, context.description].iter().filter(|part| !part.trim().is_empty()).copied().collect::<Vec<_>>().join(" ")
}

/// Состояние места по словам сцены: пожар, затопление, запустение, захват.
fn states_stage(map: &mut TacticalMap, context: &PlaceContext<'_>) -> Option<Value> {
    if context.authored {
        return None;
    }
    let text = state_text(context);
    // Имя и тема называют состояние места; описание — только когда говорит о
    // месте целиком, а не о его части (`place_states_of_scene`).
    let states = place_states_of_scene(&format!("{} {}", context.location, context.theme), context.description);
    if states.is_empty() {
        return None;
    }
    let intensity = place_state_intensity_named_by(&text);
    let reports = apply_place_states(map, &states, &PlaceStateOptions { seed: context.seed, intensity, origin: None });
    Some(json!({
        "states": states.iter().map(|state| state.id()).collect::<Vec<_>>(),
        "intensity": intensity,
        "reports": reports.iter().map(PlaceStateReport::to_json).collect::<Vec<_>>(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use sk_tactical::tactical_map::{create_tactical_map, TacticalMapOptions};

    fn context<'a>(location: &'a str, program: &'a Value, authored: bool) -> PlaceContext<'a> {
        PlaceContext { location, theme: "", description: "", seed: "s1", program, check: ProgramOptions::default(), authored }
    }

    fn geometry() -> SceneGeometry {
        let map = create_tactical_map(&TacticalMapOptions { width: 16, height: 16, seed: "pipeline", ..TacticalMapOptions::default() }).expect("карта");
        SceneGeometry { cells: vec![json!({ "x": 0, "y": 0 })], map, levels: None, missing: None, library: None, stages: Vec::new() }
    }

    /// Без слов состояния хвост ничего не трогает: те же клетки, пустой отчёт.
    #[test]
    fn plain_place_passes_untouched() {
        let program = Value::Null;
        let before = geometry();
        let after = finish_place(before.clone(), &context("Таверна у тракта", &program, false));
        assert_eq!(after, before);
    }

    /// Авторскую карту стадия состояний не трогает, даже если имя места
    /// называет пожар.
    #[test]
    fn authored_place_keeps_its_look() {
        let program = Value::Null;
        let before = geometry();
        let after = finish_place(before.clone(), &context("Сгоревшая таверна", &program, true));
        assert_eq!(after, before);
    }

    fn touch_nothing(_: &mut TacticalMap, _: &PlaceContext<'_>) -> Option<Value> {
        Some(json!({ "states": ["abandoned"] }))
    }

    /// Стадия, которой нечего менять (запустение поляны без стен и огней),
    /// в отчёт не идёт: геометрия та же, ключа `stages` нет.
    #[test]
    fn noop_stage_leaves_no_report() {
        let program = Value::Null;
        let before = geometry();
        let after = finish_place_with(before.clone(), &context("Поляна", &program, false), &[PlaceStage { name: "noop", run: touch_nothing }]);
        assert_eq!(after, before);
        assert!(after.to_json().expect("JSON").get("stages").is_none());
    }

    fn break_map(map: &mut TacticalMap, _: &PlaceContext<'_>) -> Option<Value> {
        map.layers.present.clear();
        Some(json!({ "broken": true }))
    }

    /// Стадия, сломавшая карту, откатывается: карта и клетки прежние, в
    /// отчёте — причина.
    #[test]
    fn harmful_stage_is_rolled_back() {
        let program = Value::Null;
        let before = geometry();
        let after = finish_place_with(before.clone(), &context("Таверна", &program, false), &[PlaceStage { name: "break", run: break_map }]);
        assert_eq!(after.map, before.map);
        assert_eq!(after.cells, before.cells);
        assert_eq!(after.stages.len(), 1);
        assert!(!after.stages[0].accepted);
        assert!(after.stages[0].reason.as_deref().is_some_and(|reason| reason.contains("проверку")), "{:?}", after.stages[0]);
    }
}
