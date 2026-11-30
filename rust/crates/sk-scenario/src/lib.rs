//! Сценарий авторской кампании, намерение отряда уйти из сцены и откат ведущего.
//!
//! Перенос трёх листовых модулей `server/`: `campaign-scenario.mjs`,
//! `party-exit-intent.mjs` и `campaign-controls.mjs`. Правила переноса —
//! `rust/PORTING.md`.

pub mod campaign_controls;
pub mod campaign_scenario;
pub mod director_requests;
// План Асстохана, 5.1 и 5.2: исходы развилок линий и их данные.
pub mod line_outcomes;
pub mod party_exit_intent;
// Решение владельца Р11: мирные сюжетные лица — нападение, а не бой.
pub mod protected_npcs;
pub mod scenario_epilogue;
pub mod scenario_lines;
mod util;
