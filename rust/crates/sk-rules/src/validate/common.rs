//! Общие блоки `validateCommand`: тип и версия, ожидающее окно реакции,
//! недособранный герой, статус кампании, погибший герой, провенанс,
//! количества. Задача Р0.
//!
//! JS: `server/rules-engine.mjs`, 6157–6173, 6799–6831, 7003–7006, 7841–7854.

use serde_json::Value;
use sk_core::js;

use super::Validation;
use crate::command::types::{
    is_allowed_command_type, CAPTIVE_COMMAND_TYPES, CHARACTER_BUILD_COMMAND_TYPES, CHARACTER_LIFECYCLE_COMMAND_TYPES, ITEM_LIFECYCLE_COMMAND_TYPES, NPC_SOCIAL_COMMAND_TYPES,
    NPC_WORLD_COMMAND_TYPES, WORLD_MEMORY_COMMAND_TYPES,
};
use crate::pause::{rule, Fault, Halt, Step};

fn command_type(v: &Validation<'_>) -> String {
    js::s(v.command.get("command_type"))
}

/// `a === b` для значений JSON (`None` — `undefined`). Объекты и массивы
/// равны только сами себе — у копий JSON ссылки разные.
pub fn strict_equal(left: Option<&Value>, right: Option<&Value>) -> bool {
    match (left, right) {
        (None, None) => true,
        (Some(Value::Null), Some(Value::Null)) => true,
        (Some(Value::Number(a)), Some(Value::Number(b))) => a.as_f64().zip(b.as_f64()).is_some_and(|(a, b)| a == b),
        (Some(Value::String(a)), Some(Value::String(b))) => a == b,
        (Some(Value::Bool(a)), Some(Value::Bool(b))) => a == b,
        _ => false,
    }
}

/// `container?.includes(item)`: массив — `SameValueZero`, строка — подстрока,
/// `null`/`undefined` — ложь (необязательная цепочка), прочее — `TypeError`.
pub fn js_includes(container: Option<&Value>, item: Option<&Value>, what: &str) -> Result<bool, Halt> {
    match container {
        None | Some(Value::Null) => Ok(false),
        Some(Value::Array(items)) => Ok(items.iter().any(|entry| match (entry, item) {
            (Value::Number(a), Some(Value::Number(b))) => a.as_f64() == b.as_f64(),
            (entry, Some(item)) => entry == item,
            (_, None) => false,
        })),
        Some(Value::String(text)) => Ok(text.contains(&js::string(item))),
        Some(_) => Err(Fault::type_error(format!("{what}.includes is not a function")).into()),
    }
}

/// Блок 2 (6157–6159): тип команды разрешён.
pub fn check_command_allowed(v: &mut Validation<'_>) -> Step {
    if !is_allowed_command_type(&command_type(v)) {
        return Err(rule("Тип команды не разрешён", "COMMAND_NOT_ALLOWED"));
    }
    crate::resolve::crown_trial::validate(v)?;
    crate::resolve::errands::validate(v)?;
    crate::resolve::spell::minds::validate(v)?;
    crate::resolve::city_jobs::validate(v)?;
    crate::resolve::road_events::validate(v)?;
    crate::resolve::fountain::validate(v)?;
    crate::resolve::justice::check_custody(v.state, &v.command)
}

/// Блок 3 (6160–6162): версия состояния совпадает.
pub fn check_state_version(v: &mut Validation<'_>) -> Step {
    if !strict_equal(v.command.get("expected_state_version"), v.state.get("state_version")) {
        return Err(rule("Состояние кампании изменилось; ход нужно повторить", "STATE_VERSION_CONFLICT"));
    }
    Ok(())
}

/// Команды, которые не могут перебить ожидающее продолжение (6170–6171).
const CONTINUATION_BLOCKED: [&str; 15] = [
    "ScribeSpellScroll",
    "CastSpell", "MakeAttack", "MakeAreaAttack", "UseMonsterAction", "UseLegendaryAction", "MoveActor", "ChangeWeapon", "EquipItem", "UseItem", "ActivateItem",
    "UseCombatAction", "EndTurn", "EndCombat", "StartRest",
];

/// Блок 7 (6141–6151, с объявлениями 4–6): новая команда не заменяет
/// остановленное действие; вложенное серверное продолжение само закрывает окно.
pub fn check_pending_reaction(v: &mut Validation<'_>) -> Step {
    let pending = sk_core::game::combat(v.state).get("reaction_window");
    let field = |key: &str| pending.and_then(|window| window.as_object()).and_then(|window| window.get(key));
    let awaiting = pending.is_some_and(|window| crate::reactions::waits_for_choice(v.state, window));
    let kind = command_type(v);
    let action_id = v.command.get("action_id");
    let throwing = field("trigger").and_then(Value::as_str) == Some("throw-consent");
    if throwing || field("trigger").and_then(Value::as_str) == Some("spell-consent") {
        if kind != "UseCombatAction" {
            return Err(rule(if throwing { "Сначала дождитесь согласия или отзовите бросок." } else { "Сначала дождитесь согласия или отзовите заклинание." }, "COMBAT_REACTION_PENDING"));
        }
        let actor = v.command.get("actor_id");
        let answer = match action_id.and_then(Value::as_str) {
            Some("decline-reaction") => actor == field("actor_id"),
            Some(id) if id == if throwing { "accept-throw" } else { "accept-spell" } => actor == field("actor_id"),
            Some(id) if id == if throwing { "withdraw-throw" } else { "withdraw-spell" } => actor == field("source_actor_id"),
            _ => false,
        };
        let timeout = v.context.is_admin() && v.context.server_authoritative_combat()
            && v.command["auto_skip_reason"] == "turn-timeout" && v.command["action_id"] == "decline-reaction";
        let owned = v.context.get("allowedActorIds").and_then(Value::as_array).is_some_and(|ids| ids.contains(&v.command["actor_id"]));
        if !answer || !timeout && (!owned || v.command.get("reaction_window_id") != field("id")) {
            return Err(rule("Ответить может только владелец героя по текущему запросу.", "REACTION_NOT_AVAILABLE"));
        }
        return Ok(());
    }
    let reaction_choice = kind == "UseCombatAction"
        && (action_id.and_then(Value::as_str) == Some("decline-reaction") || js_includes(field("action_ids"), action_id, "pendingReaction?.action_ids?")?);
    if awaiting && v.context.resolve_depth() <= 1 && !reaction_choice && CONTINUATION_BLOCKED.contains(&kind.as_str()) {
        return Err(rule("Сначала нужно завершить ожидающий выбор реакции.", "COMBAT_REACTION_PENDING"));
    }
    Ok(())
}

/// Блок 37 (6777–6802, с объявлениями 34–36): недособранный герой действует
/// только командами сборки. Во время боя повышение уровня приостановлено.
pub fn check_character_setup(v: &mut Validation<'_>) -> Step {
    let actor_id = js::s(v.command.get("actor_id"));
    let setup_actor = v.state.get("players").and_then(Value::as_array).into_iter().flatten().find(|actor| sk_core::game::actor_id(actor) == actor_id);
    let Some(setup_actor) = setup_actor else { return Ok(()) };
    if !js::truthy(setup_actor.get("characterSetupRequired")) {
        return Ok(());
    }
    let kind = command_type(v);
    let command_field = |key: &str| v.command.get(key);
    let ends_turn = matches!(kind.as_str(), "EndTurn" | "EndCombat");
    let server_timeout_may_skip = (ends_turn || kind == "UseCombatAction" && command_field("action_id").and_then(Value::as_str) == Some("decline-reaction"))
        && js::is_true(command_field("server_authoritative"))
        && v.context.is_admin()
        && v.context.server_authoritative_combat()
        && (command_field("auto_skip_reason").and_then(Value::as_str) == Some("turn-timeout") || ends_turn && v.context.is_npc_scheduler());
    let leveling = setup_actor.get("characterSetupStage").and_then(Value::as_str) == Some("leveling");
    // Уровень мог вырасти, пока действовали спутники. Сначала разрешаем
    // завершить собственный срок, затем герой продолжит выбор способностей.
    if leveling && kind == "ResolveGuardEncounter" && v.command["resolution"] == "serve"
        && sk_society::law_and_order::custody_for(v.state, &actor_id).is_some()
    {
        return Ok(());
    }
    let staged = leveling && matches!(kind.as_str(), "SetCharacterChoices" | "SetSpellSelections" | "LevelUp");
    // Обвинение нельзя отложить ради повышения. Доступность суда и
    // принадлежность к выжившим до этого проверил crown_trial::validate.
    // Лекарь завершает штатное восстановление отряда после боя.
    let court = leveling && (kind == crate::resolve::crown_trial::PROPOSE
        || (v.context.is_director() && matches!(kind.as_str(), "StartRest" | "CompleteRest")
            && (crate::resolve::crown_trial::held(v.state) || crate::resolve::crown_trial::legacy_offer(v.state).is_some())));
    // Повышение запрещено до конца боя, но герой уже может попасть в инициативу.
    // Владельца, очередь и адресата окна проверяют следующие блоки валидации.
    let pass = leveling && sk_core::game::combat_active(v.state)
        && (kind == "EndTurn" || kind == "UseCombatAction" && command_field("action_id").and_then(Value::as_str) == Some("decline-reaction"));
    if !matches!(kind.as_str(), "ImportCharacter" | "RollCharacterAbilities" | "RollCharacterWealth") && !staged && !server_timeout_may_skip && !pass && !court {
        return Err(rule("Сначала завершите создание этого героя", "CHARACTER_SETUP_REQUIRED"));
    }
    Ok(())
}

fn lifecycle_status<'a>(v: &Validation<'a>) -> Option<&'a Value> {
    sk_core::game::mechanics(v.state).get("campaign_lifecycle").and_then(|lifecycle| lifecycle.get("status"))
}

/// Блок 39 (6803–6806, с объявлением 38): кампания на паузе.
pub fn check_campaign_paused(v: &mut Validation<'_>) -> Step {
    if lifecycle_status(v).and_then(Value::as_str) == Some("paused") {
        return Err(rule("Кампания приостановлена владельцем", "CAMPAIGN_PAUSED"));
    }
    Ok(())
}

/// Блок 40 (6829–6831): завершённая кампания только для чтения.
pub fn check_campaign_read_only(v: &mut Validation<'_>) -> Step {
    if matches!(lifecycle_status(v).and_then(Value::as_str), Some("completed" | "failed" | "archived")) && command_type(v) != "EndCombat" {
        return Err(rule("Завершённая или архивная кампания доступна только для чтения", "CAMPAIGN_READ_ONLY"));
    }
    Ok(())
}

/// Блок 56 (6981–6984, с объявлением 55): погибший герой не действует, пока
/// его не заменят или не воскресят. Судьба героя остаётся в
/// [`Validation::actor_fate`] для блока 57.
pub fn check_dead_hero(v: &mut Validation<'_>) -> Step {
    v.actor_fate = if js::truthy(v.command.get("actor_id")) {
        let actor_id = js::string(v.command.get("actor_id"));
        sk_core::game::mechanics(v.state).get("death").and_then(|death| death.get("heroes")).and_then(|heroes| heroes.get(&actor_id)).cloned()
    } else {
        None
    };
    let dead = v.actor_fate.as_ref().and_then(|fate| fate.get("status")).and_then(Value::as_str) == Some("dead");
    if dead && !matches!(command_type(v).as_str(), "ResolveHeroDeath" | "EndCombat" | "EndTurn") {
        return Err(rule("Погибший герой не может действовать, пока его не заменят или не воскресят", "HERO_DEAD_UNRESOLVED"));
    }
    Ok(())
}

/// Команды без провенанса по природе (7841).
const PROVENANCE_FREE: [&str; 14] = [
    "DeclareAction", "RevealArea", "UpdateObjective", "SpawnEntity", "GrantItem", "RecordRuling", "AdvanceScene", "ImportLocationMap", "RebuildLocationMap",
    "UseLevelTransition", "CreateEncounter", "CompleteCampaign", "AdvanceCampaignArc", "ScareWithBeast",
];

fn provenance_free(kind: &str) -> bool {
    PROVENANCE_FREE.contains(&kind)
        || WORLD_MEMORY_COMMAND_TYPES.contains(&kind)
        || NPC_SOCIAL_COMMAND_TYPES.contains(&kind)
        || NPC_WORLD_COMMAND_TYPES.contains(&kind)
        || CAPTIVE_COMMAND_TYPES.contains(&kind)
        || CHARACTER_BUILD_COMMAND_TYPES.contains(&kind)
        || ITEM_LIFECYCLE_COMMAND_TYPES.contains(&kind)
        || CHARACTER_LIFECYCLE_COMMAND_TYPES.contains(&kind)
        // Rust-команда без эталона JS: нападение на мирного NPC — запись
        // общества (отношение и деяние), без броска и чисел правил, как
        // команды `NPC_SOCIAL_COMMAND_TYPES`.
        || kind == sk_society::npc_assault::ASSAULT_COMMAND_TYPE
        // Rust-команда без эталона JS: чтение украденной вещи (Р19) — факт
        // находки, как у записи памяти мира, без броска и чисел правил.
        || kind == sk_society::free_action_outcome::READ_COMMAND_TYPE
        // Rust-команда без эталона JS: знак мира на пороге внимания (план
        // Асстохана, 4.3) — запись сценария без броска, как незнакомец без выдоха.
        || sk_attention::attention_heard::SCENARIO_OMEN_COMMAND_TYPES.contains(&kind)
        // Rust-команда без эталона JS: действие на развилке линии (план
        // Асстохана, 5.1) — исход по состоянию сценария, без броска.
        || kind == sk_scenario::scenario_lines::LINE_COMMAND_TYPE
        // Предложение отряду и исполнение решения о развилке (Р17) — запись
        // решения отряда, без броска.
        || kind == sk_scenario::scenario_lines::LINE_PROPOSAL_COMMAND_TYPE
        || kind == sk_scenario::scenario_lines::LINE_DECISION_COMMAND_TYPE
        // Своя картинка героя или предмета (этап В5) — оформление, механики
        // и чисел правил у неё нет.
        || kind == crate::custom_images::COMMAND_TYPE
}

/// Блок 74 (7841–7843): у механического решения есть провенанс.
pub fn check_provenance(v: &mut Validation<'_>) -> Step {
    let rules = match v.command.get("source_rule_ids") {
        Some(Value::Array(items)) => items.len(),
        Some(Value::String(text)) => crate::core::len_utf16(text),
        Some(Value::Null) | None => return Err(Fault::type_error("Cannot read properties of undefined (reading 'length')").into()),
        Some(_) => 0,
    };
    if rules == 0 && !js::truthy(v.command.get("house_rule_id")) && !js::truthy(v.command.get("ruling_id")) && !provenance_free(&command_type(v)) {
        return Err(rule("Для механического решения нужен rule_id, house_rule_id или ruling_id", "PROVENANCE_REQUIRED"));
    }
    Ok(())
}

/// Блок 75 (7844–7847): неотрицательное количество или формула.
pub fn check_amount(v: &mut Validation<'_>) -> Step {
    if matches!(command_type(v).as_str(), "ApplyDamage" | "ApplyHealing" | "ReduceHitPointMaximum" | "GrantTemporaryHitPoints") {
        let amount = js::number(v.command.get("amount"));
        if (!amount.is_finite() || amount < 0.0) && !js::truthy(v.command.get("expression")) {
            return Err(rule("Нужно неотрицательное количество или формула костей", "INVALID_AMOUNT"));
        }
    }
    Ok(())
}

/// `String(value || '')`.
fn string_or_empty(value: Option<&Value>) -> String {
    if js::truthy(value) { js::string(value) } else { String::new() }
}

/// Блок 76 (7848–7851): ресурс назван, количество — положительное целое.
pub fn check_resource(v: &mut Validation<'_>) -> Step {
    if matches!(command_type(v).as_str(), "SpendResource" | "RestoreResource") {
        if sk_core::text::trim(&string_or_empty(v.command.get("resource"))).is_empty() {
            return Err(rule("Не указан ресурс", "RESOURCE_REQUIRED"));
        }
        let amount = js::number(v.command.get("amount"));
        if !crate::core::is_safe_integer_f64(amount) || amount <= 0.0 {
            return Err(rule("Количество ресурса должно быть положительным целым", "INVALID_AMOUNT"));
        }
    }
    Ok(())
}

/// Блок 77 (7852–7854): у `AddCondition` названо состояние.
pub fn check_condition_required(v: &mut Validation<'_>) -> Step {
    if command_type(v) == "AddCondition" && sk_core::text::trim(&string_or_empty(v.command.get("condition"))).is_empty() {
        return Err(rule("Не указано состояние", "CONDITION_REQUIRED"));
    }
    Ok(())
}
