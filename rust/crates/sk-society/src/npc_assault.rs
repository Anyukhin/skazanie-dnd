//! Нападение на мирного NPC словами (план Асстохана, задача 3.5).
//!
//! Модуля JS у этого файла нет: правило появилось уже на Rust. Игрок пишет
//! «бью Ларса» или «начинаю драку с королём», а у собеседника нет боевого
//! листа — драки не выходит, но и тупика нет: команда `AssaultNpc` пишет
//! событие [`ASSAULT_EVENT_TYPE`] и портит отношение NPC к герою. Летопись
//! поступков (`sk-world-time` `world_deeds`) читает событие как «насилие» со
//! свидетелями сцены, закон (`law_and_order`) — как преступление края.
//! Урона и смерти здесь нет: живучесть NPC без листа словами не меняется.
//!
//! Здесь — только словарь правила, общий для движка и летописи; проверка и
//! разбор — в `sk-rules`.

/// Тип команды.
pub const ASSAULT_COMMAND_TYPE: &str = "AssaultNpc";
/// Тип события нападения.
pub const ASSAULT_EVENT_TYPE: &str = "NpcAssaulted";
/// Версия правила в `payload.policy_id`.
pub const ASSAULT_POLICY_ID: &str = "skazanie:npc-assault-v1";
/// Сдвиг отношения пострадавшего к герою: из нейтрального — в недружелюбное.
pub const ASSAULT_RELATIONSHIP_DELTA: i64 = -25;
/// Причина в `NpcRelationshipAdjusted.payload.reason`.
pub const ASSAULT_RELATIONSHIP_REASON: &str = "assaulted";
