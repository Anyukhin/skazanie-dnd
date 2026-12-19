//! Ветки заклинания `CastSpell` (`rules-engine.mjs`, 16836–18832). Задача Р9.
//!
//! `common` — общая часть и концентрация (точки входа диспетчера); виды
//! заклинаний — соседние файлы. При нужде Р9 делится по 17718.

pub mod attack;
pub mod common;
pub mod minds;
pub(crate) mod continued;
pub(crate) mod confusion;
pub(crate) mod control;
pub(crate) mod dominate;
pub(crate) mod suggestion;
pub(crate) mod contingency;
pub(crate) mod doors;
pub(crate) mod duel;
pub(crate) mod goodberry;
pub mod witnesses;
pub(crate) mod flight;
pub(crate) mod illusions;
pub mod heal_buff;
pub(crate) mod heat_metal;
pub(crate) mod objects;
pub mod save;
pub mod scout;
pub mod summon;
mod thunderwave;
pub(crate) mod world;
pub mod utility;
