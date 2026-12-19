//! Бой: оружие, умения классов, предметы NPC, монстры, ход, встреча
//! (`rules-engine.mjs`). Задача Р3.

pub mod class_features;
pub mod divine_sense;
pub mod encounter;
pub mod monster_grapple;
pub mod monsters;
pub mod npc_items;
pub mod observations;
pub mod place_encounter;
pub(crate) mod polearm;
pub(crate) mod power_attack;
pub mod turn;
pub mod weapons;
