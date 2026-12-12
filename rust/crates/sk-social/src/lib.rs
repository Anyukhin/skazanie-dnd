//! Социальная жизнь NPC «Сказания»: профили, разговоры, обещания, отношения,
//! речевой профиль, граница знания и навыковые проверки в разговоре.
//!
//! Перенос `server/npc-social.mjs` и `server/npc-social-check.mjs` строка в
//! строку по смыслу (`rust/PORTING.md`): данные на границе — `serde_json::Value`
//! той же формы, что в JS, поведение сверяется с эталонами из прогона JS
//! (`fixtures/`).

mod common;

pub mod court;
pub mod npc_social;
pub mod npc_social_check;
// Голоса собеседников без модели: каталог `data/npc-voices-v1.json`.
pub mod npc_voices;
pub mod promise_words;
// Решение владельца Р21: тайна хранителя — только по теме реплики.
pub mod secret_topics;
pub mod social_memory;
pub mod social_words;
