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
/// Версия правила в `payload.policy_id` новых событий. С `v2` (решение
/// владельца Р12) нападение при свидетелях сверх самого пострадавшего стоит
/// закону [`ASSAULT_WITNESSED_WANTED_POINTS`] очков — сразу первая ступень
/// розыска («приметили»).
pub const ASSAULT_POLICY_ID: &str = "skazanie:npc-assault-v2";
/// Прежняя версия: такое событие журнала закон читает как обычное насилие
/// (`violence`, 1 очко) — replay старых кампаний даёт прежний розыск.
pub const ASSAULT_POLICY_ID_V1: &str = "skazanie:npc-assault-v1";
/// Очки розыска за нападение `v2` при свидетелях: порог первой ступени
/// (`law_and_order::WANTED_LEVEL_THRESHOLDS[1]`). Общие пороги и очки прочих
/// преступлений не меняются.
pub const ASSAULT_WITNESSED_WANTED_POINTS: i64 = 2;
/// Сдвиг отношения пострадавшего к герою: из нейтрального — в недружелюбное.
pub const ASSAULT_RELATIONSHIP_DELTA: i64 = -25;
/// Причина в `NpcRelationshipAdjusted.payload.reason`.
pub const ASSAULT_RELATIONSHIP_REASON: &str = "assaulted";
