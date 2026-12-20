//! С16: санитайзеры команд игрока `POST /campaigns/:id/commands` — перенос
//! `server/index.mjs`:
//!
//! - 510–526: `canUseHero` и его помощники над [`Caller`] (членство — трейт
//!   [`Memberships`]: ядро не зовёт `Accounts` синхронно, маршрут С18.1
//!   узнаёт ответ заранее в `core::blocking` и передаёт `bool`);
//! - 528–636: наборы команд, `LOOT_STALE_ERROR_CODES`, `lootTakenRecordFor`,
//!   `commandPolicyError`, `commandType`;
//! - 702–746, 797–826: база боевой команды, `normalizeMakeAttackCommand`,
//!   права и санитайзер входа в бой с NPC;
//! - 1247–2069: `combatActorFor`, права боевого актёра, все `sanitizePlayer*`,
//!   `expandPlayerRestCommand`, `withCourierReplyDraft` (модель — трейт
//!   [`CourierReplyModel`]) и `sanitizeMerchantCommand`.
//!
//! Санитайзер берёт из запроса только названные поля: путь, дальность,
//! СЛ, исход броска и прочие числа клиента сюда не проходят (инвариант
//! AGENTS.md §5 «клиентские поля недоверенные»). Отказ — [`Failure`] с
//! кодом и текстом JS байт в байт; `TypeError` JS на `null` в списках
//! состояния — [`Failure`] без кода с текстом V8.
//!
//! Длины и срезы строк — в единицах UTF-16, как `length`/`slice` JS
//! (предел тела запроса считается так же, решение ведущего №4).

use std::future::Future;
use std::pin::Pin;

use serde_json::{json, Map, Value};
use sk_core::{js, text};
use sk_rules::command::types as sets;

use crate::access::{campaign_membership, string_or_empty};
use crate::command_fingerprints::{character_build_fingerprint, item_command_fingerprint, loot_command_fingerprint, make_attack_command_fingerprint, merchant_command_fingerprint, rest_command_fingerprint};
use crate::error::Failure;

/// Итог санитайзера: команда для движка или отказ политики маршрута.
pub type GuardResult<T> = Result<T, Failure>;

// --- наборы команд (529–637) ---------------------------------------------------------

/// Грани общего кубика (`PUBLIC_DIE_SIDES`, 528; читает и С10).
pub const PUBLIC_DIE_SIDES: &[i64] = &[4, 6, 8, 10, 12, 20, 100];
/// Безопасные команды на тактической доске (`PLAYER_COMBAT_COMMANDS`).
pub const PLAYER_COMBAT_COMMANDS: &[&str] = &[
    sk_rules::resolve::world_turns::START, sk_rules::resolve::world_turns::END, sk_rules::resolve::world_turns::STOP,
    "StartCombat", "AttackNpc", "MoveActor", "MakeAttack", "MakeAreaAttack", "ChangeWeapon", "CastSpell", "UseCombatAction", "SetSpellBonusPreference", "SetReactionPreference", "IdentifyEnemy",
    "ProposeParley", "SettleParley", "OperateDoor", "OperateSceneObject", "UseLevelTransition", "EndTurn", "ResolveHeroDeath", sk_rules::resolve::crown_trial::PROPOSE, sk_rules::resolve::road_events::COMMAND, sk_rules::resolve::city_jobs::COMMAND, sk_rules::resolve::errands::COMMAND, sk_rules::resolve::errands::ENTRY, sk_rules::resolve::spell::minds::COMMAND, sk_rules::resolve::fountain::COMMAND,
];
/// Вход в бой с NPC (`PLAYER_NPC_COMBAT_COMMANDS`).
pub const PLAYER_NPC_COMBAT_COMMANDS: &[&str] = &["AttackNpc"];
/// Отдых (`PLAYER_REST_COMMANDS`).
pub const PLAYER_REST_COMMANDS: &[&str] = &["CampAction", "StartRest", "SpendHitPointDie", "CompleteRest"];
/// Развитие героя (`PLAYER_CHARACTER_COMMANDS`).
pub const PLAYER_CHARACTER_COMMANDS: &[&str] = &["SetCharacterChoices", "SetSpellSelections"];
/// Жизненный цикл листа героя (`PLAYER_CHARACTER_LIFECYCLE_COMMANDS`).
pub const PLAYER_CHARACTER_LIFECYCLE_COMMANDS: &[&str] = &["LevelUp", "ImportCharacter", "RollCharacterAbilities", "RollCharacterWealth"];
/// Действия с предметом (`PLAYER_ITEM_COMMANDS`).
pub const PLAYER_ITEM_COMMANDS: &[&str] = &["EquipItem", "UseItem", "TransferItem", "AttuneItem", "ActivateItem", "ScribeSpellScroll"];
/// Торговля игрока (`PLAYER_MERCHANT_COMMANDS`).
pub const PLAYER_MERCHANT_COMMANDS: &[&str] = &["BargainWithMerchant", "AppraiseItem", "BuyItem", "SellItem", "BarterItems", "PurchaseMerchantService"];
/// Карманная кража (`PLAYER_PICKPOCKET_COMMANDS`).
pub const PLAYER_PICKPOCKET_COMMANDS: &[&str] = &["PickpocketNpc"];
/// Действия с пленным (`CAPTIVE_PLAYER_COMMAND_TYPES`).
pub const PLAYER_CAPTIVE_COMMANDS: &[&str] = &sets::CAPTIVE_PLAYER_COMMAND_TYPES;
/// Приручение зверя (`BEAST_PLAYER_COMMAND_TYPES`).
pub const PLAYER_BEAST_COMMANDS: &[&str] = &sets::BEAST_COMMAND_TYPES;
/// Ответ страже (`PLAYER_LAW_COMMANDS`).
pub const PLAYER_LAW_COMMANDS: &[&str] = &["ResolveGuardEncounter"];
/// Обыск контейнера (`PLAYER_LOOT_COMMANDS`).
pub const PLAYER_LOOT_COMMANDS: &[&str] = &["LootContainer", sk_rules::world_chests::COMMAND];
/// Отказы обыска, после которых карточка добычи обязана перерисоваться
/// (`LOOT_STALE_ERROR_CODES`).
pub const LOOT_STALE_ERROR_CODES: &[&str] = &["LOOT_ITEM_GONE", "LOOT_QUANTITY_INVALID", "LOOT_CONTAINER_EMPTY", "LOOT_CONTAINER_NOT_FOUND", "LOOT_CONTAINER_NOT_IN_SCENE"];
/// Досуг таверны (`TAVERN_COMMAND_TYPES`).
pub const PLAYER_TAVERN_COMMANDS: &[&str] = &sets::TAVERN_COMMAND_TYPES;
/// Письма (`COURIER_LETTER_COMMAND_TYPES`).
pub const PLAYER_LETTER_COMMANDS: &[&str] = &sets::COURIER_LETTER_COMMAND_TYPES;
/// Благословения (`BLESSING_COMMAND_TYPES`).
pub const PLAYER_BLESSING_COMMANDS: &[&str] = &sets::BLESSING_COMMAND_TYPES;
/// Вариант авторского разговора (`DIALOGUE_COMMAND_TYPE`).
pub const PLAYER_DIALOGUE_COMMANDS: &[&str] = &[sets::DIALOGUE_COMMAND_TYPE];
/// Развилка линии сценария (план Асстохана, 5.1; Rust, у JS набора нет).
/// Игрок только предлагает шаг отряду (решение владельца Р17): исход пишет
/// сервер, исполняя решённое голосование. Прямой `ResolveScenarioLine` —
/// ведущему.
pub const PLAYER_SCENARIO_LINE_COMMANDS: &[&str] = &[sk_scenario::scenario_lines::LINE_PROPOSAL_COMMAND_TYPE];
/// Жизненный цикл торговца — только отдельный маршрут администратора.
pub const ADMIN_MERCHANT_LIFECYCLE_COMMANDS: &[&str] = &["CreateMerchant", "ConfigureMerchant", "RestockMerchant", "MoveMerchant", "SetMerchantAvailability"];
/// Переход сцены — только серверный контур Директора.
pub const SERVER_WORLD_COMMANDS: &[&str] = &["AdvanceScene"];
/// Создание столкновения — только `/encounters/assemble`.
pub const SERVER_ENCOUNTER_COMMANDS: &[&str] = &["CreateEncounter"];

// --- приведения JS -------------------------------------------------------------------

/// `value?.[key]` для словаря; у прочих значений собственных полей нет.
pub(crate) fn get<'a>(value: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    match value {
        Some(Value::Object(map)) => map.get(key),
        _ => None,
    }
}

/// `object?.[key]` для словаря или массива (индекс): так JS читает
/// `resting[actor]` и `relationships[id]`. Унаследованных ключей нет.
fn lookup<'a>(value: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    match value {
        Some(Value::Object(map)) => map.get(key),
        Some(Value::Array(items)) if js::is_array_index_key(key) => key.parse::<usize>().ok().and_then(|index| items.get(index)),
        _ => None,
    }
}

/// `a ?? b`.
pub(crate) fn nn<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> Option<&'a Value> {
    if js::present(a) {
        a
    } else {
        b
    }
}

/// Список из массива (`x ?? []`); не массив — пусто.
pub(crate) fn list(value: Option<&Value>) -> &[Value] {
    match value {
        Some(Value::Array(items)) => items,
        _ => &[],
    }
}

/// `text.length` в единицах UTF-16.
fn len16(text: &str) -> usize {
    text.encode_utf16().count()
}

/// `text.slice(0, limit)` в единицах UTF-16. Суррогатную пару на границе JS
/// режет пополам (одинокий суррогат); в Rust её половины не бывает — пара
/// отбрасывается целиком.
fn head16(text: &str, limit: usize) -> String {
    let mut used = 0;
    let mut result = String::new();
    for ch in text.chars() {
        used += ch.len_utf16();
        if used > limit {
            break;
        }
        result.push(ch);
    }
    result
}

/// `String(x ?? '').trim().slice(0, limit)`.
fn trimmed(value: Option<&Value>, limit: usize) -> String {
    head16(text::trim(&js::s(value)), limit)
}

/// `String(x ?? '').slice(0, limit)`.
fn sliced(value: Option<&Value>, limit: usize) -> String {
    head16(&js::s(value), limit)
}

/// `String(x ?? fallback)`.
fn s_or(value: Option<&Value>, fallback: &str) -> String {
    if js::present(value) {
        js::s(value)
    } else {
        fallback.to_string()
    }
}

/// `commandPolicyError(message, code)`: ошибка с кодом политики маршрута.
pub fn policy_error(message: impl Into<String>, code: &str) -> Failure {
    Failure::new(message, Some(code))
}


/// `(state.players ?? []).some((candidate) => candidate != null && String(candidate.id) === actor)`:
/// `null` в списке героев пропускается.
fn party_has(state: &Value, actor: &str) -> GuardResult<bool> {
    Ok(list(get(Some(state), "players")).iter().any(|candidate| !candidate.is_null() && js::string(get(Some(candidate), "id")) == actor))
}

/// `commandType(command)` (643–645).
pub fn command_type(command: &Value) -> String {
    let source = Some(command);
    js::s(nn(nn(get(source, "command_type"), get(source, "commandType")), get(source, "type")))
}

/// `input?.actor_id ?? input?.actorId` строкой.
fn actor_of(input: &Value) -> String {
    js::s(nn(get(Some(input), "actor_id"), get(Some(input), "actorId")))
}

/// `input?.expected_state_version ?? input?.expectedStateVersion`, если не `null`.
fn expected_version(input: &Value) -> Option<Value> {
    let value = nn(get(Some(input), "expected_state_version"), get(Some(input), "expectedStateVersion"));
    js::present(value).then(|| value.cloned()).flatten()
}

/// Поля `input`, которых нет в белом списке, в порядке `Object.keys`.
fn unexpected_fields(input: &Value, allowed: &[&str]) -> Vec<String> {
    match input {
        Value::Object(map) => js::keys(map).into_iter().filter(|key| !allowed.contains(&key.as_str())).cloned().collect(),
        _ => Vec::new(),
    }
}

/// Отказ за поля вне белого списка: `${prefix}: a, b`.
fn reject_unexpected(input: &Value, allowed: &[&str], prefix: &str, code: &str) -> GuardResult<()> {
    let unexpected = unexpected_fields(input, allowed);
    if unexpected.is_empty() {
        return Ok(());
    }
    Err(policy_error(format!("{prefix}: {}", unexpected.join(", ")), code))
}

/// `{ ...map, request_fingerprint }`.
fn with_fingerprint(mut command: Map<String, Value>, fingerprint: impl FnOnce(&Value) -> String) -> Value {
    let value = Value::Object(command.clone());
    command.insert("request_fingerprint".into(), Value::String(fingerprint(&value)));
    Value::Object(command)
}

fn put(map: &mut Map<String, Value>, key: &str, value: impl Into<Value>) {
    map.insert(key.into(), value.into());
}

fn put_expected(map: &mut Map<String, Value>, input: &Value) {
    if let Some(expected) = expected_version(input) {
        map.insert("expected_state_version".into(), expected);
    }
}

fn put_raw(map: &mut Map<String, Value>, key: &str, value: Option<&Value>) {
    if let Some(value) = value {
        map.insert(key.into(), value.clone());
    }
}

// --- кто действует (511–527) ---------------------------------------------------------

/// Есть ли у кампании записи о членстве (`campaignHasMemberships`).
pub trait Memberships {
    fn campaign_has_memberships(&self, campaign_id: &str) -> GuardResult<bool>;
}

/// Ответ, узнанный заранее (`core::blocking` в маршруте): санитайзеры
/// спрашивают только о кампании своего состояния.
impl Memberships for bool {
    fn campaign_has_memberships(&self, _campaign_id: &str) -> GuardResult<bool> {
        Ok(*self)
    }
}

/// Прямой вопрос хранилищу — только там, где `Accounts` можно звать
/// синхронно (`core::blocking`, тесты).
impl Memberships for sk_store::accounts::Accounts {
    fn campaign_has_memberships(&self, campaign_id: &str) -> GuardResult<bool> {
        Ok(sk_store::accounts::Accounts::campaign_has_memberships(self, campaign_id)?)
    }
}

/// Пользователь запроса и его членство в кампании.
#[derive(Clone, Copy)]
pub struct Caller<'a> {
    pub user: &'a Value,
    pub memberships: &'a dyn Memberships,
}

impl<'a> Caller<'a> {
    pub fn new(user: &'a Value, memberships: &'a dyn Memberships) -> Self {
        Self { user, memberships }
    }

    /// `user.role === 'admin'`.
    pub fn is_admin(&self) -> bool {
        self.user.get("role").and_then(Value::as_str) == Some("admin")
    }

    /// `campaignHeroIds(user, campaignId)` (515–523).
    fn campaign_hero_values(&self, campaign_id: Option<&Value>) -> GuardResult<Vec<Value>> {
        let own = || list(self.user.get("heroIds")).to_vec();
        let code = string_or_empty(campaign_id);
        if text::trim(&code).is_empty() {
            return Ok(own());
        }
        if let Some(membership) = campaign_membership(self.user, &code) {
            return Ok(list(membership.get("heroIds")).to_vec());
        }
        if self.is_admin() {
            return Ok(own());
        }
        Ok(if self.memberships.campaign_has_memberships(&code)? { Vec::new() } else { own() })
    }

    /// `canUseHero(user, heroId, campaignId)` (525–527): `includes` строгий.
    pub fn can_use_hero(&self, hero_id: Option<&Value>, campaign_id: Option<&Value>) -> GuardResult<bool> {
        if self.is_admin() {
            return Ok(true);
        }
        let wanted = Value::String(string_or_empty(hero_id));
        Ok(self.campaign_hero_values(campaign_id)?.contains(&wanted))
    }

    /// `canUseHero(user, actor, state.sessionCode)` для строки героя.
    fn owns(&self, actor: &str, state: &Value) -> GuardResult<bool> {
        self.can_use_hero(Some(&Value::String(actor.to_string())), get(Some(state), "sessionCode"))
    }

    /// `!actor || !canUseHero(...)` — отказ `ACTOR_FORBIDDEN` с текстом маршрута.
    fn require_own(&self, actor: &str, state: &Value, message: &str) -> GuardResult<()> {
        if actor.is_empty() || !self.owns(actor, state)? {
            return Err(policy_error(message, "ACTOR_FORBIDDEN"));
        }
        Ok(())
    }
}

// --- добыча (590–615) ----------------------------------------------------------------

/// `Math.max(0, Number(x) || 0)`.
fn non_negative(value: Option<&Value>) -> Value {
    let number = js::number(value);
    let number = if number.is_nan() || number == 0.0 { 0.0 } else { number };
    js::num(number.max(0.0))
}

/// `lootTakenRecordFor(state, containerId)` (590–609): последняя запись
/// летописи об обыске контейнера — только названные поля.
pub fn loot_taken_record_for(state: &Value, container_id: Option<&Value>) -> Option<Value> {
    let expected = js::s(container_id);
    if expected.is_empty() {
        return None;
    }
    list(get(Some(state), "battleLog")).iter().rev().find_map(|entry| {
        let source = Some(entry);
        if get(source, "type").and_then(Value::as_str) != Some("loot-taken") || js::s(get(source, "containerId")) != expected {
            return None;
        }
        Some(json!({
            "id": js::s(get(source, "id")),
            "type": "loot-taken",
            "actorId": js::s(get(source, "actorId")),
            "recipientId": js::s(get(source, "recipientId")),
            "containerId": expected,
            "containerName": js::s(get(source, "containerName")),
            "itemCount": non_negative(get(source, "itemCount")),
            "remainingCount": non_negative(get(source, "remainingCount")),
            "statusAfter": js::s(get(source, "statusAfter")),
        }))
    })
}

// --- бой (703–827) -------------------------------------------------------------------

/// `authoritativeCombatCommandBase(input)` (703–712).
pub fn authoritative_combat_command_base(input: &Value) -> Value {
    let mut base = Map::new();
    put(&mut base, "command_type", command_type(input));
    put(&mut base, "actor_id", actor_of(input));
    put(&mut base, "server_authoritative", true);
    put_expected(&mut base, input);
    Value::Object(base)
}

/// `String(a ?? b).trim()` при `a == null && b == null` — пусто.
fn either_trimmed(input: &Value, snake: &str, camel: &str) -> Option<String> {
    let source = Some(input);
    let value = nn(get(source, snake), get(source, camel));
    js::present(value).then(|| text::trim(&js::s(value)).to_string())
}

/// `normalizeMakeAttackCommand(input, base)` (714–746). `base` — `None`:
/// база из самого запроса (вызов администратора).
pub fn normalize_make_attack_command(input: &Value, base: Option<Value>) -> GuardResult<Value> {
    let base = base.unwrap_or_else(|| authoritative_combat_command_base(input));
    let source = Some(input);
    let target = js::s(nn(get(source, "target_id"), get(source, "targetId")));
    let item_id = either_trimmed(input, "item_id", "itemId").map(|item| head16(&item, 120)).unwrap_or_default();
    let attack_mode = either_trimmed(input, "attack_mode", "attackMode").map(|mode| text::lower(&mode)).unwrap_or_default();
    let attack_ability = either_trimmed(input, "attack_ability", "attackAbility").map(|ability| text::lower(&ability)).unwrap_or_default();
    let sneak_attack = js::is_true(get(source, "sneak_attack")) || js::is_true(get(source, "sneakAttack"));
    if !attack_mode.is_empty() && !["melee", "ranged", "thrown", "two-handed"].contains(&attack_mode.as_str()) {
        return Err(policy_error("Неизвестный режим атаки оружием", "INVALID_WEAPON_PROFILE"));
    }
    if !attack_ability.is_empty() && !["str", "dex"].contains(&attack_ability.as_str()) {
        return Err(policy_error("Для атаки оружием доступны только Сила или Ловкость", "INVALID_WEAPON_PROFILE"));
    }
    if (!attack_mode.is_empty() || !attack_ability.is_empty() || sneak_attack) && item_id.is_empty() {
        return Err(policy_error("Режим и характеристика выбираются только для конкретного оружия", "INVALID_WEAPON_PROFILE"));
    }
    let mut command = match base {
        Value::Object(map) => map,
        _ => Map::new(),
    };
    put(&mut command, "command_type", "MakeAttack");
    for key in ["power_attack", "great_weapon_bonus"] {
        if let Some(flag) = input.get(key) {
            if !flag.is_boolean() || (flag == true && (item_id.is_empty() || input.get("resident_id").is_some())) {
                return Err(policy_error("Для черты выберите оружие и цель в бою", "INVALID_WEAPON_FEAT"));
            }
            if flag == true {
                put(&mut command, key, true);
            }
        }
    }
    if let Some(resident) = input.get("resident_id") {
        let Some(id) = resident.as_str().filter(|id| !id.trim().is_empty() && len16(id) <= 120) else {
            return Err(policy_error("Цель атаки не найдена", "INVALID_ATTACK_TARGET"));
        };
        if ["target_id", "targetId", "target_ids", "targetIds", "to", "world_from", "world_to", "combat_point"]
            .iter().any(|key| input.get(*key).is_some())
        {
            return Err(policy_error("Выберите одну цель атаки", "INVALID_ATTACK_TARGET"));
        }
        put(&mut command, "resident_id", id);
    } else {
        put(&mut command, "target_id", target);
    }
    if !item_id.is_empty() {
        put(&mut command, "item_id", item_id);
    }
    if !attack_mode.is_empty() {
        put(&mut command, "attack_mode", attack_mode);
    }
    if !attack_ability.is_empty() {
        put(&mut command, "attack_ability", attack_ability);
    }
    if js::is_true(get(source, "zephyr_strike")) {
        put(&mut command, "zephyr_strike", true);
    }
    if sneak_attack {
        put(&mut command, "sneak_attack", true);
    }
    if js::is_true(get(source, "knock_out")) {
        put(&mut command, "knock_out", true);
    }
    Ok(with_fingerprint(command, make_attack_command_fingerprint))
}

/// `assertNpcCombatActorPermission(user, state, input)` (798–807).
pub fn assert_npc_combat_actor_permission(caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<String> {
    let actor = actor_of(input);
    caller.require_own(&actor, state, "Напасть можно только своим героем")?;
    let in_party = list(get(Some(state), "players")).iter().any(|candidate| js::string(get(Some(candidate), "id")) == actor);
    if !in_party {
        return Err(policy_error("Напасть может только герой отряда", "ACTOR_FORBIDDEN"));
    }
    Ok(actor)
}

/// `/^[A-Za-z0-9._:-]+$/u`.
fn is_npc_id(text: &str) -> bool {
    !text.is_empty() && text.chars().all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | ':' | '-'))
}

/// `sanitizePlayerNpcCombatCommand(user, state, input)` (809–825).
pub fn sanitize_player_npc_combat_command(caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<Value> {
    if !PLAYER_NPC_COMBAT_COMMANDS.contains(&command_type(input).as_str()) {
        return Err(policy_error("Игроку доступен только безопасный вход в бой с NPC", "PLAYER_COMMAND_FORBIDDEN"));
    }
    let actor_id = assert_npc_combat_actor_permission(caller, state, input)?;
    let npc_id = trimmed(nn(get(Some(input), "npc_id"), get(Some(input), "npcId")), 120);
    if !is_npc_id(&npc_id) {
        return Err(policy_error("Некорректный npc_id", "NPC_ID_INVALID"));
    }
    let mut command = Map::new();
    put(&mut command, "command_type", "AttackNpc");
    put(&mut command, "actor_id", actor_id.clone());
    put(&mut command, "npc_id", npc_id.clone());
    put(&mut command, "server_authoritative", true);
    put_expected(&mut command, input);
    let fingerprint = sk_rules::combat::encounter::npc_combat_request_fingerprint(&json!({ "actor_id": actor_id, "npc_id": npc_id }));
    put(&mut command, "request_fingerprint", fingerprint);
    Ok(Value::Object(command))
}

/// `combatActorFor(state, actorIdValue)` (1248–1251): герой или актёр
/// кампании; `null` в списке пропускается.
pub fn combat_actor_for<'s>(state: &'s Value, actor_id: Option<&Value>) -> GuardResult<Option<&'s Value>> {
    let wanted = js::s(actor_id);
    let source = Some(state);
    for candidate in list(get(source, "players")).iter().chain(list(get(source, "actors"))) {
        if candidate.is_null() {
            continue;
        }
        if js::string(nn(get(Some(candidate), "id"), get(Some(candidate), "actor_id"))) == wanted {
            return Ok(Some(candidate));
        }
    }
    Ok(None)
}

/// `assertPlayerCombatActorPermission(user, state, input)` (1253–1260):
/// свой герой или призванное существо своего героя.
pub fn assert_player_combat_actor_permission<'s>(caller: &Caller<'_>, state: &'s Value, input: &Value) -> GuardResult<&'s Value> {
    let actor = actor_of(input);
    let actor_value = Value::String(actor.clone());
    let combat_actor = combat_actor_for(state, Some(&actor_value))?;
    let summoned = combat_actor;
    let controller = js::s(nn(nn(nn(get(summoned, "controllerId"), get(summoned, "controller_id")), get(summoned, "ownerId")), get(summoned, "owner_id")));
    let session = get(Some(state), "sessionCode");
    let controls = caller.can_use_hero(Some(&actor_value), session)?
        || (combat_actor.is_some_and(sk_core::game::is_party_summon) && caller.can_use_hero(Some(&Value::String(controller)), session)?);
    if actor.is_empty() || !controls {
        return Err(policy_error("Команда доступна только владельцу героя или его призванного существа", "ACTOR_FORBIDDEN"));
    }
    combat_actor.ok_or_else(|| policy_error("Боевой актёр не найден в кампании", "ACTOR_FORBIDDEN"))
}

/// Взаимодействие доступно только с показанным игроку объектом.
/// Проверка идёт после очистки команды, с тем же исключением для уже
/// принятого ключа, что и у явных целей боевых команд.
pub fn player_target_error(state: &Value, command: &Value) -> Option<Failure> {
    use sk_rules::tactical_geometry::{actor_footprint_cells_at, assert_clear_trajectory_in, sight_edge_blocked, Scene};

    if command["command_type"] != "OperateSceneObject" {
        return private_enemy_target_error(state, command);
    }
    if command["intent"] == "use" && command["prop_id"] == state["mechanics"]["combat"]["alarm"]["prop_id"]
        && sk_rules::resolve::alarm::visible_rope(state) {
        return None;
    }
    let public = sk_projection::viewer_projection::public_tactical_map_for(state["scene"].get("map")).ok().flatten();
    let target = public.as_ref().and_then(|map| list(map.get("props")).iter().find(|prop| prop["id"] == command["prop_id"]));
    let Some(prop) = target else {
        return Some(policy_error("Такого объекта нет на карте", "SCENE_OBJECT_NOT_FOUND"));
    };
    if !matches!(command["intent"].as_str(), Some("topple" | "ignite")) {
        return None;
    }
    if prop["interactive"] != true || !list(prop["interaction"].get("verbs")).contains(&command["intent"]) {
        return Some(policy_error("Для этого объекта такое действие недоступно", "SCENE_OBJECT_INTENT_NOT_ALLOWED"));
    }
    let scene = Scene::new(state);
    let origins = actor_footprint_cells_at(state, &js::s(command.get("actor_id")), None);
    let within_reach = |item: &Value| {
        let footprint = list(item.get("footprint"));
        let cells = if footprint.is_empty() { std::slice::from_ref(item) } else { footprint };
        cells.iter().any(|cell| {
            let (Some(x), Some(y)) = (cell["x"].as_f64(), cell["y"].as_f64()) else { return false };
            let to = sk_geometry::Point::new(x.floor(), y.floor());
            origins.iter().any(|from| {
                (from.x - to.x).abs().max((from.y - to.y).abs()) <= 1.0
                    && assert_clear_trajectory_in(&scene, *from, to).is_ok()
                    && !sight_edge_blocked(scene.map(), to, *from)
            })
        })
    };
    if !within_reach(prop) {
        return Some(policy_error("До объекта нужно дотянуться: встаньте вплотную", "SCENE_OBJECT_OUT_OF_REACH"));
    }
    if command["intent"] == "ignite" {
        use sk_combat_content::scene_hazards::{fire_source_near, scene_hazard_tags_for};
        let actor = sk_core::game::find_actor(state, &js::s(command.get("actor_id")));
        let flame = list(public.as_ref()?.get("props")).iter().any(|item| {
            scene_hazard_tags_for(item.get("assetId")).fire_source
                && !matches!(item["state"].as_str(), Some("broken" | "burned" | "toppled"))
                && within_reach(item)
        });
        if !flame && fire_source_near(None, None, actor).is_none() {
            return Some(policy_error("Нечем поджечь: рядом нет открытого огня и нет подходящего предмета", "SCENE_OBJECT_NO_FIRE_SOURCE"));
        }
    }
    None
}

/// Проверяем только явные цели уже очищенной команды игрока. Цели
/// площадного действия по-прежнему выбирают правила.
pub fn private_enemy_target_error(state: &Value, command: &Value) -> Option<Failure> {
    if !matches!(command["command_type"].as_str(), Some("MakeAttack" | "IdentifyEnemy" | "CastSpell" | "UseCombatAction" | "UseItem")) {
        return None;
    }
    let singles = [&command["target_id"], &command["beneficiary_id"]];
    let groups = ["target_ids", "missile_target_ids", "beam_target_ids"].into_iter().flat_map(|key| list(command.get(key)));
    let targets: sk_core::indexmap::IndexSet<&str> = singles.into_iter().chain(groups).filter_map(Value::as_str).map(text::trim).collect();
    if targets.is_empty() || !list(state.get("enemies")).iter().any(|enemy| targets.contains(sk_core::game::actor_id(enemy).as_str())) {
        return None;
    }
    let actor = &command["actor_id"];
    let controller = list(state.get("actors")).iter().find(|a| a["id"] == *actor && sk_core::game::is_party_summon(a))
        .and_then(|a| ["controllerId", "controller_id", "ownerId", "owner_id"].iter().find_map(|key| a.get(*key).filter(|id| id.is_string())));
    let hidden = sk_projection::viewer_projection::hidden_enemy_ids_for_player(state, controller.unwrap_or(actor));
    let target = targets.into_iter().find(|id| hidden.contains(*id))?;
    if command["command_type"] == "MakeAttack" {
        return Some(policy_error("Цель атаки не найдена", "INVALID_ATTACK_TARGET"));
    }
    // У разных действий разные проверки до поиска цели (например, наличие
    // предмета). Возвращаем штатный отказ для отсутствующей цели, без вызова
    // resolve, бросков и изменения отпечатка исходного запроса.
    let mut visible = state.clone();
    if let Some(enemies) = visible["enemies"].as_array_mut() {
        enemies.retain(|enemy| !hidden.contains(&sk_core::game::actor_id(enemy)));
    }
    let context = sk_rules::context::Context::from_json(&json!({"serverAuthoritativeCombat":true,"allowedActorIds":[actor]}));
    let checked = sk_rules::validate::validate_normalized(command, &visible, &context, &mut sk_rules::context::random_uuid);
    Some(match checked {
        Err(sk_rules::pause::Halt::Rule(error)) => Failure::from(error),
        Err(fault) => Failure::from(fault),
        Ok(_) => policy_error(format!("Цель {target} не найдена"), "TARGET_NOT_FOUND"),
    })
}

/// `{ x: input?.to?.x, y: input?.to?.y }` — поля как есть, `undefined` выпадает.
fn raw_point(to: Option<&Value>) -> Value {
    let mut point = Map::new();
    put_raw(&mut point, "x", get(to, "x"));
    put_raw(&mut point, "y", get(to, "y"));
    Value::Object(point)
}

fn combat_aim(command: &mut Map<String, Value>, input: &Value) -> GuardResult<()> {
    let Some(point) = input.get("combat_point") else { return Ok(()) };
    if !point.as_object().is_some_and(|p| p.len() == 2 && point["x"].is_number() && point["z"].is_number()) || !input["to"].is_object() {
        return Err(policy_error("Нужна точка на поле боя", "INVALID_COMBAT_POINT"));
    }
    put(command, "combat_point", point.clone());
    Ok(())
}

/// `/^[a-z0-9_:-]{1,120}$/u`.
fn is_casting_resource(text: &str) -> bool {
    (1..=120).contains(&text.chars().count()) && text.chars().all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || matches!(ch, '_' | ':' | '-'))
}

/// `/^[a-z-]{1,40}$/u`.
fn is_form_id(text: &str) -> bool {
    (1..=40).contains(&text.chars().count()) && text.chars().all(|ch| ch.is_ascii_lowercase() || ch == '-')
}

/// `Number.isSafeInteger(x) && x >= low && x <= high` (строго число).
fn safe_int_in(value: Option<&Value>, low: f64, high: f64) -> bool {
    js::is_safe_integer(value) && value.and_then(Value::as_f64).is_some_and(|number| number >= low && number <= high)
}

/// `sanitizePlayerCombatCommand(user, state, input, { skipAttackTargetPolicy })`
/// (1262–1431): из запроса берутся только поля своей команды.
pub fn sanitize_player_combat_command(caller: &Caller<'_>, state: &Value, input: &Value, skip_attack_target_policy: bool) -> GuardResult<Value> {
    let kind = command_type(input);
    if !PLAYER_COMBAT_COMMANDS.contains(&kind.as_str()) {
        return Err(policy_error("Игроку доступен только безопасный набор боевых команд", "PLAYER_COMMAND_FORBIDDEN"));
    }
    assert_player_combat_actor_permission(caller, state, input)?;
    let base = authoritative_combat_command_base(input);
    let mut command = match &base {
        Value::Object(map) => map.clone(),
        _ => Map::new(),
    };
    let source = Some(input);
    match kind.as_str() {
        "EndTurn" if sk_core::game::uses_2014(state) && js::is_true(input.get("skip_enfeeblement_save")) => {
            put(&mut command, "skip_enfeeblement_save", true);
        }
        "SetSpellBonusPreference" => {
            put(&mut command, "spell_id", js::s(get(source, "spell_id")));
            put_raw(&mut command, "enabled", get(source, "enabled"));
        }
        "SetReactionPreference" => {
            put(&mut command, "reaction_id", sliced(get(source, "reaction_id"), 80));
            put(&mut command, "mode", sliced(get(source, "mode"), 16));
        }
        "MoveActor" if input.get("world_walk").is_some() => {
            let walk = &input["world_walk"];
            if ["walk", "to", "guard_case_key", "movement_mode", "reaction_movement", "combat_point", "jump"].iter().any(|key| input.get(*key).is_some())
                || !sk_rules::geometry::stormberg::valid_request(walk)
            {
                return Err(policy_error("Нужен один маршрут по Асстохану", "INVALID_WORLD_WALK"));
            }
            put(&mut command, "world_walk", walk.clone());
        }
        "MoveActor" => {
            put(&mut command, "to", raw_point(get(source, "to")));
            if let Some(point) = input.get("combat_point") {
                if !point.as_object().is_some_and(|p| p.len() == 2 && point["x"].is_number() && point["z"].is_number())
                    || ["walk", "guard_case_key", "movement_mode", "reaction_movement"].iter().any(|key| input.get(*key).is_some())
                {
                    return Err(policy_error("Нужна одна точка движения в бою", "INVALID_COMBAT_POINT"));
                }
                put(&mut command, "combat_point", point.clone());
            }
            if let Some(jump) = input.get("jump") {
                if jump != true || !input["combat_point"].is_object() || !input["to"].is_object() {
                    return Err(policy_error("Для прыжка укажите точку приземления", "INVALID_COMBAT_POINT"));
                }
                put(&mut command, "jump", true);
            }
            if let Some(key) = input.get("guard_case_key") {
                if input.get("walk").is_some() {
                    return Err(policy_error("Для побега укажите одну клетку назначения", "INVALID_WALK"));
                }
                put(&mut command, "guard_case_key", inquiry_key(Some(key))?);
            }
            if let Some(walk) = input.get("walk") {
                if !sk_rules::geometry::walk::valid_request(walk) {
                    return Err(policy_error("Нужны координаты маршрута", "INVALID_WALK"));
                }
                put(&mut command, "walk", walk.clone());
            }
        }
        "MakeAttack" => {
            let target = js::s(nn(get(source, "target_id"), get(source, "targetId")));
            // `candidate?.id != null && String(candidate.id) === target`: ни
            // `null` в списке, ни враг без `id` целью «undefined» не станут.
            let enemy = list(get(Some(state), "enemies")).iter().any(|candidate| js::present(get(Some(candidate), "id")) && js::string(get(Some(candidate), "id")) == target);
            let scene_npc = !enemy && list(get(get(Some(state), "social"), "npcs")).iter().any(|candidate| js::s(get(Some(candidate), "id")) == target);
            if !skip_attack_target_policy && !enemy && !scene_npc && input.get("resident_id").is_none() {
                return Err(policy_error("Цель атаки не найдена", "INVALID_ATTACK_TARGET"));
            }
            return normalize_make_attack_command(input, Some(base));
        }
        "IdentifyEnemy" => put(&mut command, "target_id", sliced(nn(get(source, "target_id"), get(source, "targetId")), 120)),
        "ProposeParley" => {
            let skill = if get(source, "skill").and_then(Value::as_str) == Some("intimidation") { "intimidation" } else { "persuasion" };
            put(&mut command, "skill", skill);
        }
        "SettleParley" => put(&mut command, "outcome", sliced(get(source, "outcome"), 40)),
        "OperateDoor" => {
            let intent = s_or(get(source, "intent"), "open");
            if input["approach"] == "mage-hand" {
                if !matches!(intent.as_str(), "open" | "close") {
                    return Err(policy_error("Волшебная рука может только открыть или закрыть дверь", "INVALID_DOOR_INTENT"));
                }
                put(&mut command, "approach", "mage-hand");
            }
            put(&mut command, "door_id", sliced(nn(get(source, "door_id"), get(source, "doorId")), 120));
            put(&mut command, "intent", if ["open", "close", "force", "lockpick"].contains(&intent.as_str()) { intent } else { "open".into() });
        }
        "OperateSceneObject" => {
            let intent = s_or(get(source, "intent"), "inspect");
            put(&mut command, "prop_id", sliced(nn(get(source, "prop_id"), get(source, "propId")), 120));
            put(&mut command, "intent", if ["strike", "inspect", "open", "lockpick", "take", "use", "topple", "ignite", "pray", "sit", "stand"].contains(&intent.as_str()) { intent } else { "inspect".into() });
            put(&mut command, "approach", "hand");
        }
        sk_rules::resolve::road_events::COMMAND => {
            for field in ["road_id", "road_action"] {
                let Some(id) = input[field].as_str().filter(|id| is_casting_resource(id)) else {
                    return Err(policy_error("Укажите встречу и действие.", "INVALID_ROAD_EVENT"));
                };
                put(&mut command, field, id.to_owned());
            }
        }
        sk_rules::resolve::city_jobs::COMMAND => {
            for field in ["job_id", "job_action"] {
                let Some(id) = input[field].as_str().filter(|id| is_casting_resource(id)) else {
                    return Err(policy_error("Укажите заказ и действие.", "INVALID_CITY_JOB"));
                };
                put(&mut command, field, id.to_owned());
            }
        }
        sk_rules::resolve::errands::COMMAND | sk_rules::resolve::errands::ENTRY | sk_rules::resolve::spell::minds::COMMAND => {
            let keys: &[&str] = if kind == sk_rules::resolve::spell::minds::COMMAND { &["resident_id", "choice_id"] } else if kind == sk_rules::resolve::errands::ENTRY { &["resident_id", "reason"] } else { &["errand_id", "resident_id", "choice_id"] };
            for &field in keys {
                let Some(id) = input[field].as_str().filter(|id| is_casting_resource(id)) else {
                    return Err(policy_error("Укажите поручение, жителя и ответ.", "INVALID_ERRAND"));
                };
                put(&mut command, field, id.to_owned());
            }
        }
        sk_rules::resolve::crown_trial::PROPOSE => {
            put(&mut command, "choice", string_or_empty(get(source, "choice")));
            put(&mut command, "statement", string_or_empty(get(source, "statement")));
        }
        "UseLevelTransition" => put(&mut command, "prop_id", sliced(nn(get(source, "prop_id"), get(source, "propId")), 120)),
        "MakeAreaAttack" => {
            put(&mut command, "item_id", string_or_empty(get(source, "item_id")));
            put(&mut command, "to", raw_point(get(source, "to")));
            combat_aim(&mut command, input)?;
        }
        "ChangeWeapon" => put(&mut command, "item_id", string_or_empty(get(source, "item_id"))),
        "CastSpell" => return cast_spell(command, input, state),
        "UseCombatAction" => return combat_action(command, input, sk_core::game::uses_2014(state)),
        "ResolveHeroDeath" => {
            let resolution = sliced(get(source, "resolution"), 20);
            let replace = resolution == "replace";
            put(&mut command, "resolution", resolution);
            if replace {
                put(&mut command, "replacement_name", trimmed(nn(get(source, "replacement_name"), get(source, "replacementName")), 120));
            }
        }
        _ => {}
    }
    Ok(Value::Object(command))
}

/// Ветка `CastSpell` санитайзера боя (1337–1375).
fn cast_spell(mut command: Map<String, Value>, input: &Value, state: &Value) -> GuardResult<Value> {
    let source = Some(input);
    let spell_id = sliced(nn(get(source, "spell_id"), get(source, "spellId")), 120);
    if spell_id.is_empty() {
        return Err(policy_error("Не выбрано заклинание", "SPELL_NOT_AVAILABLE"));
    }
    if let Some(point) = input.get("world_to") {
        if [
            "resident_id", "to", "combat_point", "world_from", "world_walk", "world_aim", "target_id", "targetId", "target_ids", "targetIds",
            "beam_target_ids", "beamTargetIds", "missile_target_ids", "missileTargetIds",
        ]
            .iter().any(|key| input.get(*key).is_some())
            || !sk_rules::geometry::stormberg::magic::valid_world_point(point)
        {
            return Err(policy_error("Выберите одну точку на карте мира", "INVALID_WORLD_POINT"));
        }
        put(&mut command, "world_to", point.clone());
    }
    let target = js::s(nn(get(source, "target_id"), get(source, "targetId")));
    let supplied = nn(get(source, "target_ids"), get(source, "targetIds"));
    let mut targets: Option<Vec<String>> = None;
    if js::present(supplied) {
        let valid = match supplied {
            Some(Value::Array(items)) => {
                !items.is_empty() && items.len() <= 64 && items.iter().all(|id| matches!(id, Value::String(text) if !text::trim(text).is_empty() && len16(text) <= 120))
            }
            _ => false,
        };
        if !valid {
            return Err(policy_error("Нужен непустой список идентификаторов целей заклинания", "INVALID_SPELL_TARGETS"));
        }
        let mut unique: Vec<String> = Vec::new();
        for id in list(supplied) {
            let id = text::trim(id.as_str().unwrap_or_default()).to_string();
            if !unique.contains(&id) {
                unique.push(id);
            }
        }
        let reject_duplicates = || if sk_core::game::uses_2014(state) {
            sk_rules::command::normalize::rejects_duplicate_spell_targets(state, &spell_id)
        } else {
            matches!(spell_id.as_str(), "longstrider" | "chain-lightning")
        };
        if unique.len() != list(supplied).len() && (input["twinned"] == true || reject_duplicates()) {
            return Err(policy_error("Выберите каждую цель только один раз", "INVALID_SPELL_TARGETS"));
        }
        targets = Some(unique);
    }
    if let Some(flag) = input.get("twinned") {
        if !flag.is_boolean() {
            return Err(policy_error("Неверный выбор метамагии", "INVALID_METAMAGIC"));
        }
        if flag == true {
            if !targets.as_ref().is_some_and(|ids| ids.len() == 2 && (target.is_empty() || target == ids[0])) {
                return Err(policy_error("Для удвоения выберите ровно двух разных существ", "INVALID_SPELL_TARGETS"));
            }
            put(&mut command, "twinned", true);
        }
    }
    let missile_targets = nn(get(source, "missile_target_ids"), get(source, "missileTargetIds"));
    if js::present(missile_targets) && spell_id != "magic-missile" {
        return Err(policy_error("Распределение дротиков разрешено только для «Волшебной стрелы»", "INVALID_MISSILE_TARGETS"));
    }
    if let Some(Value::Array(items)) = missile_targets.as_ref() {
        if items.is_empty() || items.len() > 64 || items.iter().any(|id| !matches!(id, Value::String(text) if !text::trim(text).is_empty() && len16(text) <= 120)) {
            return Err(policy_error("Нужен непустой список целей дротиков", "INVALID_MISSILE_TARGETS"));
        }
    } else if js::present(missile_targets) {
        return Err(policy_error("Нужен список целей дротиков", "INVALID_MISSILE_TARGETS"));
    }
    let beams = nn(get(source, "beam_target_ids"), get(source, "beamTargetIds"));
    if js::present(beams) {
        let valid = matches!(spell_id.as_str(), "eldritch-blast" | "scorching-ray")
            && beams.and_then(Value::as_array).is_some_and(|ids| {
                !ids.is_empty() && ids.len() <= 10
                    && ids.iter().all(|id| id.as_str().is_some_and(|id| !text::trim(id).is_empty() && len16(id) <= 120))
            });
        if !valid {
            return Err(policy_error("Нужен список целей лучей подходящего заклинания", "INVALID_BEAM_TARGETS"));
        }
        // Список целей команды уникален, а порядок и повторы лучей значимы.
        put_raw(&mut command, "beam_target_ids", beams);
    }
    let casting_resource = get(source, "casting_resource");
    if js::present(casting_resource) && !casting_resource.and_then(Value::as_str).is_some_and(is_casting_resource) {
        return Err(policy_error("Неверный источник применения заклинания", "INVALID_CASTING_RESOURCE"));
    }
    let spell_option = nn(get(source, "spell_option"), get(source, "spellOption"));
    if js::present(spell_option) && !spell_option.and_then(Value::as_str).is_some_and(|option| len16(option) <= 120) {
        return Err(policy_error("Неверный вариант заклинания", "INVALID_SPELL_OPTION"));
    }
    let slot_level = nn(get(source, "slot_level"), get(source, "slotLevel"));
    if js::present(slot_level) && !safe_int_in(slot_level, 1.0, 9.0) {
        return Err(policy_error("Неверный уровень ячейки", "INVALID_SPELL_SLOT_LEVEL"));
    }
    if matches!(spell_id.as_str(), "thaumaturgy" | "knock") {
        if let Some(door) = input.get("door_id") {
            if !door.as_str().is_some_and(|id| !text::trim(id).is_empty() && len16(id) <= 120) {
                return Err(policy_error("Неверная дверь для заклинания", "INVALID_SPELL_DOOR"));
            }
            put_raw(&mut command, "door_id", Some(door));
        }
    }
    if spell_id == "modify-memory" {
        for (field, limit) in [("memory_event_id", 120), ("memory_mode", 12), ("memory_text", 500)] {
            if let Some(value) = input.get(field) {
                if !value.as_str().is_some_and(|text| text.chars().count() <= limit && !text.chars().any(char::is_control)) {
                    return Err(policy_error("Проверьте описание воспоминания", "INVALID_SPELL_MEMORY"));
                }
                put_raw(&mut command, field, Some(value));
            }
        }
    }
    put(&mut command, "spell_id", spell_id);
    if let Some(targets) = targets {
        put(&mut command, "target_ids", js::strings_value(targets));
    } else if !target.is_empty() {
        put(&mut command, "target_id", target);
    }
    if let Some(Value::Array(_items)) = missile_targets.as_ref() {
        // В отличие от обычного target_ids, порядок и повторы здесь значимы.
        put_raw(&mut command, "missile_target_ids", missile_targets);
    }
    if js::truthy(spell_option) {
        put_raw(&mut command, "spell_option", spell_option);
    }
    if js::present(slot_level) {
        put_raw(&mut command, "slot_level", slot_level);
    }
    if js::present(casting_resource) {
        put_raw(&mut command, "casting_resource", casting_resource);
    }
    if js::present(get(source, "item_id")) || js::present(get(source, "itemId")) {
        put(&mut command, "item_id", trimmed(nn(get(source, "item_id"), get(source, "itemId")), 120));
    }
    combat_aim(&mut command, input)?;
    let to = get(source, "to");
    if js::truthy(to) {
        put(&mut command, "to", raw_point(to));
    }
    if js::is_true(get(source, "knock_out")) {
        put(&mut command, "knock_out", true);
    }
    if js::is_true(get(source, "zephyr_strike")) && sk_core::game::uses_2014(state) {
        put(&mut command, "zephyr_strike", true);
    }
    // Ритуал (Р13): только признак, право и метку проверяют правила.
    if js::is_true(get(source, "as_ritual")) {
        put(&mut command, "as_ritual", true);
    }
    Ok(Value::Object(command))
}

/// Ветка `UseCombatAction` санитайзера боя (1376–1403).
fn combat_action(mut command: Map<String, Value>, input: &Value, uses_2014: bool) -> GuardResult<Value> {
    let source = Some(input);
    let action_id = sliced(nn(get(source, "action_id"), get(source, "actionId")), 120);
    if action_id.is_empty() {
        return Err(policy_error("Не выбрано боевое действие", "COMBAT_ACTION_NOT_AVAILABLE"));
    }
    let target = sliced(nn(get(source, "target_id"), get(source, "targetId")), 120);
    let beneficiary = nn(get(source, "beneficiary_id"), get(source, "beneficiaryId"));
    if js::present(beneficiary) && !beneficiary.and_then(Value::as_str).is_some_and(|text| !text::trim(text).is_empty() && len16(text) <= 120) {
        return Err(policy_error("Неверный получатель бонуса реакции", "INVALID_REACTION_BENEFICIARY"));
    }
    let wake_spell = nn(get(source, "wake_spell_id"), get(source, "wakeSpellId"));
    if js::present(wake_spell) && action_id != "awaken" {
        return Err(policy_error("Выбор пробуждаемого эффекта разрешён только для действия «Разбудить»", "INVALID_WAKE_SPELL"));
    }
    if js::present(wake_spell) && !wake_spell.as_ref().and_then(|value| value.as_str()).is_some_and(|spell| matches!(spell, "sleep" | "hypnotic-pattern")) {
        return Err(policy_error("Неверный эффект для действия «Разбудить»", "INVALID_WAKE_SPELL"));
    }
    let action = action_id.as_str();
    if matches!(action, "accept-throw" | "withdraw-throw" | "decline-reaction")
        || uses_2014 && matches!(action, "accept-spell" | "withdraw-spell") {
        if let Some(window) = input.get("reaction_window_id").and_then(Value::as_str) {
            put(&mut command, "reaction_window_id", sliced(Some(&Value::from(window)), 160));
        }
    }
    if uses_2014 && matches!(action, "move-arcane-eye" | "move-familiar" | "recall-familiar") {
        put(&mut command, "to", raw_point(get(source, "to")));
    }
    if action == "throw-item" {
        if !input["item_id"].as_str().is_some_and(|id| !text::trim(id).is_empty() && len16(id) <= 120)
            || ["target_id", "targetId", "target_ids", "targetIds", "world_to"].iter().any(|key| input.get(*key).is_some())
        {
            return Err(policy_error("Выберите предмет и место приземления", "INVALID_THROW_ITEM"));
        }
        if !input["to"]["x"].is_i64() || !input["to"]["y"].is_i64() {
            return Err(policy_error("Неверная клетка приземления", "INVALID_COMBAT_POINT"));
        }
    }
    if matches!(action, "throw-creature" | "throw-item") {
        let point = &input["combat_point"];
        if !point.as_object().is_some_and(|p| p.len() == 2 && point["x"].is_number() && point["z"].is_number()) {
            return Err(policy_error("Укажите место приземления на поле боя", "INVALID_COMBAT_POINT"));
        }
        put(&mut command, "combat_point", point.clone());
        if let Some(to) = input.get("to") {
            if !to["x"].is_number() || !to["y"].is_number() {
                return Err(policy_error("Неверная клетка приземления", "INVALID_COMBAT_POINT"));
            }
            put(&mut command, "to", raw_point(Some(to)));
        }
    } else if uses_2014 && (matches!(action, "far-step-repeat" | "telekinesis-move" | "move-earth-repeat") || action.starts_with("observe-move-")) {
        put(&mut command, "to", raw_point(get(source, "to")));
        combat_aim(&mut command, input)?;
    } else if input.get("combat_point").is_some() {
        return Err(policy_error("Для этого приёма нельзя выбрать точку", "INVALID_COMBAT_POINT"));
    }
    put(&mut command, "action_id", action_id.clone());
    if !target.is_empty() {
        put(&mut command, "target_id", target);
    }
    if js::present(wake_spell) {
        put_raw(&mut command, "wake_spell_id", wake_spell);
    }
    if action == "cast:silvery-barbs" {
        if let Some(Value::String(beneficiary)) = beneficiary {
            put(&mut command, "beneficiary_id", text::trim(beneficiary));
        }
    }
    let item_id = get(source, "item_id");
    if js::truthy(item_id) {
        put(&mut command, "item_id", sliced(item_id, 120));
    }
    let shove_mode = get(source, "shove_mode");
    if action == "shove" && js::present(shove_mode) {
        put(&mut command, "shove_mode", sliced(shove_mode, 20));
    }
    let slot_level = get(source, "slot_level");
    if uses_2014 && (matches!(action, "ready-action" | "ready") || sk_rules::constants::READY_WEAPON_ACTIONS_2014.iter().any(|(id, _, _)| *id == action)) {
        let trigger = nn(get(source, "readied_trigger"), get(source, "readiedTrigger"));
        let spell = nn(get(source, "readied_spell_id"), get(source, "readiedSpellId"));
        if js::present(trigger) {
            put(&mut command, "readied_trigger", sliced(trigger, 40));
        }
        if js::present(spell) {
            let Some(id) = spell.and_then(Value::as_str).filter(|id| !text::trim(id).is_empty() && len16(id) <= 120) else {
                return Err(policy_error("Выберите заклинание для заготовки", "INVALID_READIED_SPELL"));
            };
            if js::present(item_id) {
                return Err(policy_error("Выберите что-то одно — удар или заклинание", "READIED_ACTION_AMBIGUOUS"));
            }
            put(&mut command, "readied_spell_id", text::trim(id));
        }
        if js::present(slot_level) {
            if !js::present(spell) || !safe_int_in(slot_level, 1.0, 9.0) {
                return Err(policy_error("Укажите круг ячейки для заготовленного заклинания", "INVALID_SLOT_LEVEL"));
            }
            put_raw(&mut command, "slot_level", slot_level);
        }
    }
    if (action == "divine-smite" || action == "font-of-magic") && safe_int_in(slot_level, 1.0, 5.0) {
        put_raw(&mut command, "slot_level", slot_level);
    }
    let font_mode = get(source, "font_mode").and_then(Value::as_str);
    if action == "font-of-magic" && matches!(font_mode, Some("create" | "convert")) {
        put_raw(&mut command, "font_mode", get(source, "font_mode"));
    }
    let amount = get(source, "amount");
    if action == "lay-on-hands" && safe_int_in(amount, 1.0, 200.0) {
        put_raw(&mut command, "amount", amount);
    }
    let form_id = get(source, "form_id");
    if action == "wild-shape" && form_id.and_then(Value::as_str).is_some_and(is_form_id) {
        put_raw(&mut command, "form_id", form_id);
    }
    Ok(Value::Object(command))
}

// --- отдых и развитие (1433–1547) ----------------------------------------------------

const BASE_FIELDS: &[&str] = &["command_type", "commandType", "type", "actor_id", "actorId", "expected_state_version", "expectedStateVersion"];

/// Белый список: общие поля и поля команды.
fn allowed_with(extra: &[&'static str]) -> Vec<&'static str> {
    BASE_FIELDS.iter().copied().chain(extra.iter().copied()).collect()
}

/// `sanitizePlayerRestCommand(user, state, input)` (1433–1470).
pub fn sanitize_player_rest_command(caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<Value> {
    let kind = command_type(input);
    if !PLAYER_REST_COMMANDS.contains(&kind.as_str()) {
        return Err(policy_error("Команда не относится к отдыху", "PLAYER_COMMAND_FORBIDDEN"));
    }
    let start = kind == "StartRest";
    let allowed = allowed_with(if kind == "CampAction" { &["camp_action", "camp_id", "speech", "companion"] } else if start { &["kind"] } else { &[] });
    reject_unexpected(input, &allowed, "Команда отдыха содержит запрещённые поля", "REST_COMMAND_UNKNOWN_FIELD")?;
    let rest_kind = get(Some(input), "kind");
    if start && rest_kind.is_some() && !matches!(rest_kind.and_then(Value::as_str), Some("short" | "long")) {
        return Err(policy_error("Вид отдыха должен быть short или long", "REST_KIND_INVALID"));
    }
    let actor = actor_of(input);
    caller.require_own(&actor, state, "Отдыхать можно только от имени своего героя")?;
    if !party_has(state, &actor)? {
        return Err(policy_error("Герой не найден в кампании", "ACTOR_FORBIDDEN"));
    }
    let mut command = Map::new();
    put(&mut command, "command_type", kind.clone());
    put(&mut command, "actor_id", actor.clone());
    if kind == "CampAction" {
        for key in ["camp_action", "camp_id", "speech", "companion"] {
            if let Some(value) = input.get(key) {
                if !value.is_string() || js::s(Some(value)).chars().count() > 320 {
                    return Err(policy_error("Проверьте поля привала и длину реплики", "CAMP_INVALID"));
                }
                put_raw(&mut command, key, Some(value));
            }
        }
        put(&mut command, "house_rule_id", "skazanie:party-camp-v1");
    } else if start {
        put(&mut command, "kind", if rest_kind.and_then(Value::as_str) == Some("long") { "long" } else { "short" });
    } else {
        let rest_id = get(lookup(get(get(Some(state), "mechanics"), "resting"), &actor), "rest_id");
        if js::truthy(rest_id) {
            put(&mut command, "rest_id", js::string(rest_id));
        }
    }
    put_expected(&mut command, input);
    put(&mut command, "server_authoritative", true);
    Ok(with_fingerprint(command, rest_command_fingerprint))
}

/// `expandPlayerRestCommand(command)` (1472–1493): короткий отдых — час
/// мирового времени, долгий — восемь часов и завершение.
pub fn expand_player_rest_command(command: &Value) -> Vec<Value> {
    if command_type(command) != "StartRest" {
        return vec![command.clone()];
    }
    let long = get(Some(command), "kind").and_then(Value::as_str) == Some("long");
    let fingerprint = get(Some(command), "request_fingerprint");
    let mut advance = Map::new();
    put(&mut advance, "command_type", "AdvanceTime");
    put(&mut advance, "amount", if long { 480 } else { 60 });
    put(&mut advance, "unit", "minute");
    put(&mut advance, "server_authoritative", true);
    put_raw(&mut advance, "request_fingerprint", fingerprint);
    let mut commands = vec![command.clone(), Value::Object(advance)];
    if long {
        let mut complete = Map::new();
        put(&mut complete, "command_type", "CompleteRest");
        put_raw(&mut complete, "actor_id", get(Some(command), "actor_id"));
        put(&mut complete, "kind", "long");
        put(&mut complete, "server_authoritative", true);
        put_raw(&mut complete, "request_fingerprint", fingerprint);
        commands.push(Value::Object(complete));
    }
    commands
}

/// `Array.isArray(a ?? b) ? (a ?? b).map(String) : []`.
fn string_list(input: &Value, snake: &str, camel: &str) -> Value {
    match nn(get(Some(input), snake), get(Some(input), camel)) {
        Some(Value::Array(items)) => js::strings_value(items.iter().map(|item| js::string(Some(item)))),
        _ => Value::Array(Vec::new()),
    }
}

/// `sanitizePlayerCharacterCommand(user, state, input)` (1495–1564).
pub fn sanitize_player_character_command(caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<Value> {
    let kind = command_type(input);
    if !PLAYER_CHARACTER_COMMANDS.contains(&kind.as_str()) && !PLAYER_CHARACTER_LIFECYCLE_COMMANDS.contains(&kind.as_str()) {
        return Err(policy_error("Команда не относится к развитию персонажа", "PLAYER_COMMAND_FORBIDDEN"));
    }
    let actor = actor_of(input);
    caller.require_own(&actor, state, "Изменять развитие можно только у своего героя")?;
    if !party_has(state, &actor)? {
        return Err(policy_error("Герой не найден в кампании", "ACTOR_FORBIDDEN"));
    }
    let source = Some(input);
    let mut command = Map::new();
    put(&mut command, "command_type", kind.clone());
    put(&mut command, "actor_id", actor);
    put_expected(&mut command, input);
    match kind.as_str() {
        "LevelUp" => {
            for field in ["class_id", "multiclass_skill", "multiclass_instrument", "multiclass_subclass", "multiclass_features", "multiclass_magic"] {
                put_raw(&mut command, field, get(source, field));
            }
            let level = nn(get(source, "expected_level"), get(source, "expectedLevel"));
            if js::present(level) {
                put_raw(&mut command, "expected_level", level);
            }
            return Ok(Value::Object(command));
        }
        "ImportCharacter" => {
            put_raw(&mut command, "document", get(source, "document"));
            return Ok(Value::Object(command));
        }
        "RollCharacterAbilities" => {
            put_raw(&mut command, "roll_index", get(source, "roll_index"));
            return Ok(Value::Object(command));
        }
        "RollCharacterWealth" => {
            put(&mut command, "character_class", js::s(get(source, "character_class")));
            return Ok(Value::Object(command));
        }
        _ => {}
    }
    if kind == "SetCharacterChoices" {
        put(&mut command, "subclass", trimmed(get(source, "subclass"), 160));
        put(&mut command, "class_skill_proficiencies", string_list(input, "class_skill_proficiencies", "classSkillProficiencies"));
        put(&mut command, "selected_feature_ids", string_list(input, "selected_feature_ids", "selectedFeatureIds"));
        let level = nn(get(source, "ability_score_level"), get(source, "abilityScoreLevel"));
        if js::present(level) {
            put_raw(&mut command, "ability_score_level", level);
        }
        if js::present(nn(get(source, "ability_score_increases"), get(source, "abilityScoreIncreases"))) {
            put(&mut command, "ability_score_increases", string_list(input, "ability_score_increases", "abilityScoreIncreases"));
        }
        let feat = nn(get(source, "ability_score_feat"), get(source, "abilityScoreFeat"));
        if js::present(feat) {
            let mut chosen = Map::new();
            put(&mut chosen, "id", js::s(get(feat, "id")));
            put_raw(&mut chosen, "choices", get(feat, "choices"));
            put(&mut command, "ability_score_feat", Value::Object(chosen));
        }
    } else {
        put(&mut command, "known_spell_ids", string_list(input, "known_spell_ids", "knownSpellIds"));
        if let Some(class) = nn(get(source, "spell_class"), get(source, "spellClass")) {
            put_raw(&mut command, "spell_class", Some(class));
        }
        put(&mut command, "prepared_spell_ids", string_list(input, "prepared_spell_ids", "preparedSpellIds"));
    }
    Ok(with_fingerprint(command, character_build_fingerprint))
}

// --- общество: кража, пленный, обыск, зверь, стража, таверна, благословение,
// разговор, письмо (1566–1958) -------------------------------------------------------

/// Общая форма простого санитайзера: тип, белый список, свой герой.
struct Simple<'a> {
    set: &'a [&'a str],
    forbidden: &'a str,
    fields: &'a [&'static str],
    unknown_prefix: &'a str,
    unknown_code: &'a str,
    actor_message: &'a str,
}

/// Проверки простого санитайзера; итог — тип команды и герой.
fn simple_checks(spec: &Simple<'_>, caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<(String, String)> {
    let kind = command_type(input);
    if !spec.set.contains(&kind.as_str()) {
        return Err(policy_error(spec.forbidden, "PLAYER_COMMAND_FORBIDDEN"));
    }
    reject_unexpected(input, &allowed_with(spec.fields), spec.unknown_prefix, spec.unknown_code)?;
    let actor = actor_of(input);
    caller.require_own(&actor, state, spec.actor_message)?;
    Ok((kind, actor))
}

/// `{ command_type, actor_id }`.
fn head_of(kind: String, actor: String) -> Map<String, Value> {
    let mut command = Map::new();
    put(&mut command, "command_type", kind);
    put(&mut command, "actor_id", actor);
    command
}

/// `sanitizePlayerPickpocketCommand(user, state, input)` (1574–1598).
pub fn sanitize_player_pickpocket_command(caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<Value> {
    let spec = Simple {
        set: PLAYER_PICKPOCKET_COMMANDS,
        forbidden: "Команда не относится к карманной краже",
        fields: &["npc_id", "npcId"],
        unknown_prefix: "Команда кражи содержит запрещённые поля",
        unknown_code: "PICKPOCKET_COMMAND_UNKNOWN_FIELD",
        actor_message: "Обчистить карман можно только своим героем",
    };
    let (kind, actor) = simple_checks(&spec, caller, state, input)?;
    let npc_id = trimmed(nn(get(Some(input), "npc_id"), get(Some(input), "npcId")), 120);
    if npc_id.is_empty() {
        return Err(policy_error("Не выбран человек", "NPC_NOT_FOUND"));
    }
    let mut command = head_of(kind, actor);
    put(&mut command, "npc_id", npc_id);
    put(&mut command, "server_authoritative", true);
    put_expected(&mut command, input);
    Ok(Value::Object(command))
}

/// `sanitizePlayerCaptiveCommand(user, state, input)` (1581–1612).
pub fn sanitize_player_captive_command(caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<Value> {
    let spec = Simple {
        set: PLAYER_CAPTIVE_COMMANDS,
        forbidden: "Команда не относится к действиям с пленным",
        fields: &["captive_id", "captiveId", "skill"],
        unknown_prefix: "Команда пленного содержит запрещённые поля",
        unknown_code: "CAPTIVE_COMMAND_UNKNOWN_FIELD",
        actor_message: "Распорядиться пленным можно только от имени своего героя",
    };
    let (kind, actor) = simple_checks(&spec, caller, state, input)?;
    let captive_id = trimmed(nn(get(Some(input), "captive_id"), get(Some(input), "captiveId")), 120);
    if captive_id.is_empty() {
        return Err(policy_error("Не выбран пленный", "CAPTIVE_NOT_FOUND"));
    }
    let interrogate = kind == "InterrogateCaptive";
    let mut command = head_of(kind, actor);
    put(&mut command, "captive_id", captive_id);
    put(&mut command, "server_authoritative", true);
    if interrogate {
        put(&mut command, "skill", s_or(get(Some(input), "skill"), "intimidation"));
    }
    put_expected(&mut command, input);
    Ok(Value::Object(command))
}

/// `sanitizePlayerLootCommand(user, state, input)` (1623–1676): из запроса —
/// только контейнер, экземпляры и количества.
pub fn sanitize_player_loot_command(caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<Value> {
    let spec = Simple {
        set: PLAYER_LOOT_COMMANDS,
        forbidden: "Команда не относится к обыску добычи",
        fields: &["container_id", "containerId", "recipient_id", "recipientId", "lines"],
        unknown_prefix: "Команда обыска содержит запрещённые поля",
        unknown_code: "LOOT_COMMAND_UNKNOWN_FIELD",
        actor_message: "Обыскивать можно только своим героем",
    };
    let (kind, actor) = simple_checks(&spec, caller, state, input)?;
    let source = Some(input);
    let container_id = trimmed(nn(get(source, "container_id"), get(source, "containerId")), 120);
    if container_id.is_empty() {
        return Err(policy_error("Не выбран контейнер добычи", "LOOT_CONTAINER_NOT_FOUND"));
    }
    if kind == sk_rules::world_chests::COMMAND || container_id.starts_with("world-chest-") {
        let exact_id = nn(get(source, "container_id"), get(source, "containerId")).and_then(Value::as_str);
        if exact_id != Some(&container_id) || !container_id.starts_with("world-chest-") {
            return Err(policy_error("Не выбран сундук", "LOOT_CONTAINER_NOT_FOUND"));
        }
    }
    if kind == sk_rules::world_chests::COMMAND {
        if input.get("lines").is_some() || input.get("recipient_id").is_some() || input.get("recipientId").is_some() {
            return Err(policy_error("Для открытия укажите только героя и сундук", "LOOT_COMMAND_UNKNOWN_FIELD"));
        }
        let mut command = head_of(kind, actor);
        put(&mut command, "container_id", container_id);
        put(&mut command, "server_authoritative", true);
        put_expected(&mut command, input);
        return Ok(with_fingerprint(command, loot_command_fingerprint));
    }
    let requested = match get(source, "lines") {
        Some(Value::Array(items)) if !items.is_empty() => items,
        _ => return Err(policy_error("Не выбрано ни одного предмета", "LOOT_LINES_REQUIRED")),
    };
    if container_id.starts_with("world-chest-") {
        if requested.len() > sets::MAX_LOOT_LINES || requested.iter().any(|line| {
            !line["item_instance_id"].is_string() || line.get("itemInstanceId").is_some() || !line["quantity"].is_u64()
        }) {
            return Err(policy_error("Укажите предметы сундука и их количество", "LOOT_LINES_INVALID"));
        }
        if ["recipient_id", "recipientId"].iter().any(|key| input.get(*key).is_some_and(|id| id.as_str() != Some(&actor))) {
            return Err(policy_error("Забрать добычу можно только своим героем", "ACTOR_FORBIDDEN"));
        }
    }
    let mut lines = Vec::new();
    for line in requested.iter().take(sets::MAX_LOOT_LINES) {
        let Value::Object(fields) = line else {
            return Err(policy_error("Строка обыска содержит запрещённые поля", "LOOT_COMMAND_UNKNOWN_FIELD"));
        };
        if fields.keys().any(|key| !["item_instance_id", "itemInstanceId", "quantity"].contains(&key.as_str())) {
            return Err(policy_error("Строка обыска содержит запрещённые поля", "LOOT_COMMAND_UNKNOWN_FIELD"));
        }
        let item_instance_id = trimmed(nn(fields.get("item_instance_id"), fields.get("itemInstanceId")), 160);
        if item_instance_id.is_empty() {
            return Err(policy_error("В строке обыска нет предмета", "LOOT_LINES_REQUIRED"));
        }
        let quantity_field = fields.get("quantity");
        let quantity = if js::present(quantity_field) { js::number(quantity_field) } else { 1.0 };
        if !(quantity.is_finite() && quantity.fract() == 0.0 && quantity.abs() <= 9_007_199_254_740_991.0) || quantity < 1.0 {
            return Err(policy_error("Недопустимое количество предметов", "LOOT_QUANTITY_INVALID"));
        }
        lines.push(json!({ "item_instance_id": item_instance_id, "quantity": js::num(quantity) }));
    }
    let recipient_id = trimmed(nn(get(source, "recipient_id"), get(source, "recipientId")), 120);
    let recipient = if recipient_id.is_empty() { actor.clone() } else { recipient_id };
    let mut command = head_of(kind, actor);
    put(&mut command, "container_id", container_id);
    put(&mut command, "recipient_id", recipient);
    put(&mut command, "lines", Value::Array(lines));
    put(&mut command, "server_authoritative", true);
    put_expected(&mut command, input);
    Ok(with_fingerprint(command, loot_command_fingerprint))
}

/// `sanitizePlayerBeastCommand(user, state, input)` (1684–1712).
pub fn sanitize_player_beast_command(caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<Value> {
    let spec = Simple {
        set: PLAYER_BEAST_COMMANDS,
        forbidden: "Команда не относится к действиям со зверем",
        fields: &["beast_id", "beastId"],
        unknown_prefix: "Команда зверя содержит запрещённые поля",
        unknown_code: "BEAST_COMMAND_UNKNOWN_FIELD",
        actor_message: "Подойти к зверю можно только от имени своего героя",
    };
    let (kind, actor) = simple_checks(&spec, caller, state, input)?;
    let beast_id = trimmed(nn(get(Some(input), "beast_id"), get(Some(input), "beastId")), 120);
    if beast_id.is_empty() {
        return Err(policy_error("Не выбран зверь", "BEAST_NOT_FOUND"));
    }
    let mut command = head_of(kind, actor);
    put(&mut command, "beast_id", beast_id);
    put(&mut command, "server_authoritative", true);
    put_expected(&mut command, input);
    Ok(Value::Object(command))
}

fn inquiry_key(value: Option<&Value>) -> GuardResult<String> {
    value.and_then(Value::as_str)
        .filter(|s| s.len() == 24 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(str::to_owned)
        .ok_or_else(|| policy_error("Нужен номер текущего дознания", "GUARD_INQUIRY_NOT_ACTIVE"))
}

/// `sanitizePlayerLawCommand(user, state, input)` (1719–1746).
pub fn sanitize_player_law_command(caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<Value> {
    let explain = input["resolution"] == "explain";
    let personal = matches!(input["resolution"].as_str(), Some("hearing" | "search" | "serve" | "escape" | "bribe"))
        || (matches!(input["resolution"].as_str(), Some("fine" | "surrender")) && input.get("case_key").is_some());
    let spec = Simple {
        set: PLAYER_LAW_COMMANDS,
        forbidden: "Команда не относится к встрече со стражей",
        fields: if explain { &["resolution", "case_key", "explanation"] }
            else if personal { &["resolution", "case_key"] }
            else { &["resolution", "skill"] },
        unknown_prefix: "Ответ страже содержит запрещённые поля",
        unknown_code: "LAW_COMMAND_UNKNOWN_FIELD",
        actor_message: "Отвечать страже можно только от имени своего героя",
    };
    let (kind, actor) = simple_checks(&spec, caller, state, input)?;
    let source = Some(input);
    let mut command = head_of(kind, actor);
    put(&mut command, "resolution", sliced(get(source, "resolution"), 30));
    if explain {
        put(&mut command, "case_key", inquiry_key(input.get("case_key"))?);
        let explanation = input["explanation"].as_str().filter(|s| s.chars().nth(500).is_none())
            .ok_or_else(|| policy_error("Объясните случившееся своими словами, до 500 знаков", "GUARD_EXPLANATION_REQUIRED"))?;
        put(&mut command, "explanation", explanation);
    } else if personal {
        put(&mut command, "case_key", inquiry_key(input.get("case_key"))?);
        if input["resolution"] == "escape" {
            put(&mut command, "skill", "athletics");
        }
    } else {
        put(&mut command, "skill", if get(source, "skill").and_then(Value::as_str) == Some("athletics") { "athletics" } else { "stealth" });
    }
    put(&mut command, "server_authoritative", true);
    put_expected(&mut command, input);
    Ok(Value::Object(command))
}

/// `sanitizePlayerTavernCommand(user, state, input)` (1754–1791).
pub fn sanitize_player_tavern_command(caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<Value> {
    let spec = Simple {
        set: PLAYER_TAVERN_COMMANDS,
        forbidden: "Команда не относится к досугу таверны",
        fields: &["npc_id", "npcId", "stake_cp", "stakeCp", "approach"],
        unknown_prefix: "Команда таверны содержит запрещённые поля",
        unknown_code: "TAVERN_COMMAND_UNKNOWN_FIELD",
        actor_message: "Сесть за стол можно только своим героем",
    };
    let (kind, actor) = simple_checks(&spec, caller, state, input)?;
    let source = Some(input);
    let stake = js::number(nn(get(source, "stake_cp"), get(source, "stakeCp")));
    let open = kind == "OpenTavernDiceRound";
    let answer = kind == "AnswerTavernDiceRound";
    let mut command = head_of(kind, actor);
    if open {
        put(&mut command, "npc_id", trimmed(nn(get(source, "npc_id"), get(source, "npcId")), 120));
        let known = sets::TAVERN_STAKES_CP.iter().any(|known| *known as f64 == stake);
        put(&mut command, "stake_cp", if known { js::num(stake) } else { Value::from(0) });
    }
    if answer {
        let approach = js::string(get(source, "approach"));
        put(&mut command, "approach", if sets::TAVERN_DICE_APPROACHES.contains(&approach.as_str()) { approach } else { "fair".into() });
    }
    put(&mut command, "server_authoritative", true);
    put_expected(&mut command, input);
    Ok(Value::Object(command))
}

/// `sanitizePlayerBlessingCommand(user, state, input)` (1798–1823).
pub fn sanitize_player_blessing_command(caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<Value> {
    let spec = Simple {
        set: PLAYER_BLESSING_COMMANDS,
        forbidden: "Команда не относится к благословениям",
        fields: &["npc_id", "npcId"],
        unknown_prefix: "Просьба о благословении содержит запрещённые поля",
        unknown_code: "BLESSING_COMMAND_UNKNOWN_FIELD",
        actor_message: "Благословение принимают только своим героем",
    };
    let (kind, actor) = simple_checks(&spec, caller, state, input)?;
    let mut command = head_of(kind, actor);
    put(&mut command, "npc_id", trimmed(nn(get(Some(input), "npc_id"), get(Some(input), "npcId")), 120));
    put(&mut command, "server_authoritative", true);
    put_expected(&mut command, input);
    Ok(Value::Object(command))
}

/// `sanitizePlayerDialogueCommand(user, state, input)` (1825–1852).
pub fn sanitize_player_dialogue_command(caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<Value> {
    let spec = Simple {
        set: PLAYER_DIALOGUE_COMMANDS,
        forbidden: "Команда не относится к разговору",
        fields: &["npc_id", "npcId", "option_id", "optionId"],
        unknown_prefix: "Выбор в разговоре содержит запрещённые поля",
        unknown_code: "DIALOGUE_COMMAND_UNKNOWN_FIELD",
        actor_message: "Говорят только своим героем",
    };
    let (kind, actor) = simple_checks(&spec, caller, state, input)?;
    let source = Some(input);
    let mut command = head_of(kind, actor);
    put(&mut command, "npc_id", trimmed(nn(get(source, "npc_id"), get(source, "npcId")), 120));
    put(&mut command, "option_id", trimmed(nn(get(source, "option_id"), get(source, "optionId")), 80));
    put(&mut command, "server_authoritative", true);
    put_expected(&mut command, input);
    Ok(Value::Object(command))
}

/// Предложение отряду на развилке линии сценария (план Асстохана, 5.1;
/// решение владельца Р17): из запроса — только линия и выбор; место, просьбу
/// мага и исход проверяет Rules Engine.
pub fn sanitize_player_scenario_line_command(caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<Value> {
    let spec = Simple {
        set: PLAYER_SCENARIO_LINE_COMMANDS,
        forbidden: "Команда не относится к развилке сюжета",
        fields: &["line_id", "lineId", "choice"],
        unknown_prefix: "Команда развилки содержит запрещённые поля",
        unknown_code: "SCENARIO_LINE_COMMAND_UNKNOWN_FIELD",
        actor_message: "Решать на развилке можно только своим героем",
    };
    let (kind, actor) = simple_checks(&spec, caller, state, input)?;
    let source = Some(input);
    let mut command = head_of(kind, actor);
    put(&mut command, "line_id", trimmed(nn(get(source, "line_id"), get(source, "lineId")), 40));
    put(&mut command, "choice", trimmed(get(source, "choice"), 40));
    put(&mut command, "server_authoritative", true);
    put_expected(&mut command, input);
    Ok(Value::Object(command))
}

/// `sanitizePlayerLetterCommand(user, state, input)` (1866–1899).
/// `reply_draft` в белый список не входит: черновик ответа ставит только
/// сервер ([`with_courier_reply_draft`]).
pub fn sanitize_player_letter_command(caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<Value> {
    let spec = Simple {
        set: PLAYER_LETTER_COMMANDS,
        forbidden: "Команда не относится к почте отряда",
        fields: &["addressee_kind", "addresseeKind", "addressee_id", "addresseeId", "body"],
        unknown_prefix: "Команда письма содержит запрещённые поля",
        unknown_code: "COURIER_COMMAND_UNKNOWN_FIELD",
        actor_message: "Письмо можно написать только своим героем",
    };
    let (kind, actor) = simple_checks(&spec, caller, state, input)?;
    let source = Some(input);
    let addressee_kind = s_or(nn(get(source, "addressee_kind"), get(source, "addresseeKind")), "npc");
    let mut command = head_of(kind, actor);
    let known = sets::COURIER_LETTER_ADDRESSEE_KINDS.contains(&addressee_kind.as_str());
    put(&mut command, "addressee_kind", if known { addressee_kind } else { "npc".into() });
    put(&mut command, "addressee_id", trimmed(nn(get(source, "addressee_id"), get(source, "addresseeId")), 120));
    put(&mut command, "body", sliced(get(source, "body"), sets::COURIER_LETTER_BODY_LIMIT));
    put(&mut command, "server_authoritative", true);
    put_expected(&mut command, input);
    Ok(Value::Object(command))
}

// --- черновик ответа на письмо (1901–1956) -------------------------------------------

/// Будущее ответа модели (ядро однопоточное, `Send` не нужен).
pub type ReplyFuture<'a> = Pin<Box<dyn Future<Output = Result<Option<Value>, String>> + 'a>>;

/// Социальный движок для полировки ответа на письмо (`npcSocialController`).
pub trait CourierReplyModel {
    /// `npcSocialController.llmClient`: есть ли модель вообще.
    fn has_model(&self) -> bool;
    /// `npcSocialController.respond({ state, playerId, npcId, message, turnId })`:
    /// реплика (`{ reply, provider, … }`), `None` — NPC недоступен, `Err` —
    /// исключение (письмо уходит с детерминированной основой).
    fn respond<'a>(&'a self, input: Value) -> ReplyFuture<'a>;
}

/// [`CourierReplyModel`] поверх `NpcSocialController`; есть ли у него
/// клиент модели, знает тот, кто его собирал.
pub struct SocialCourierModel<'a> {
    pub controller: &'a sk_agents::npc_social_controller::NpcSocialController,
    pub has_model: bool,
}

impl CourierReplyModel for SocialCourierModel<'_> {
    fn has_model(&self) -> bool {
        self.has_model
    }

    fn respond<'a>(&'a self, input: Value) -> ReplyFuture<'a> {
        Box::pin(async move { self.controller.respond(&input).await.map_err(|error| format!("{error:?}")) })
    }
}

/// `withCourierReplyDraft(state, command)` (1919–1956): ответ NPC пишется
/// при отправке и запечатывается в письмо вместе с тоном. Модели нет, она
/// ошиблась или ответила своим фолбэком — команда уходит как была.
pub async fn with_courier_reply_draft(model: &dyn CourierReplyModel, state: &Value, command: Value) -> Value {
    let source = Some(&command);
    let addressee = sets::courier_addressee_for(state, get(source, "addressee_kind"), get(source, "addressee_id"), None);
    let Some(addressee) = addressee else { return command };
    if get(Some(&addressee), "kind").and_then(Value::as_str) != Some("npc") || !model.has_model() {
        return command;
    }
    let addressee_id = get(Some(&addressee), "id");
    let relationships = get(get(Some(state), "social"), "relationships");
    let score = lookup(lookup(relationships, &js::string(addressee_id)), &js::string(get(source, "actor_id")));
    let score = if js::present(score) { score.cloned() } else { Some(Value::from(0)) };
    let tone = sets::courier_tone_for(score.as_ref());
    if tone == "silent" {
        return command;
    }
    let promise = sets::courier_letter_promise_from(get(source, "body"));
    let promise_text = promise.as_ref().map(|promise| format!(" [в письме дано слово: {}]", js::string(get(Some(promise), "text")))).unwrap_or_default();
    let mut input = Map::new();
    put(&mut input, "state", state.clone());
    put_raw(&mut input, "playerId", get(source, "actor_id"));
    put_raw(&mut input, "npcId", addressee_id);
    put(&mut input, "message", format!("[письмо, доставлено курьером] {}{promise_text}", js::string(get(source, "body"))));
    put(&mut input, "turnId", format!("letter:{}", js::s(get(source, "command_id"))));
    let Ok(result) = model.respond(Value::Object(input)).await else { return command };
    let result = result.as_ref();
    let provider = sliced(get(result, "provider"), 80);
    let reply = head16(&text::squash_spaces(&js::s(get(result, "reply"))), 1_000);
    if reply.is_empty() || provider == "deterministic-social-fallback" {
        return command;
    }
    let mut drafted = match command {
        Value::Object(map) => map,
        _ => Map::new(),
    };
    put(&mut drafted, "reply_draft", reply);
    put(&mut drafted, "reply_draft_tone", tone);
    put(&mut drafted, "reply_provider", if provider.is_empty() { "llm".to_string() } else { provider });
    Value::Object(drafted)
}

// --- предметы и торговля (1958–2070) -------------------------------------------------

/// `sanitizePlayerItemCommand(user, state, input)` (1958–2035).
pub fn sanitize_player_item_command(caller: &Caller<'_>, state: &Value, input: &Value) -> GuardResult<Value> {
    let kind = command_type(input);
    if !PLAYER_ITEM_COMMANDS.contains(&kind.as_str()) {
        return Err(policy_error("Команда не относится к действиям с предметами", "PLAYER_COMMAND_FORBIDDEN"));
    }
    let allowed = if kind == "ScribeSpellScroll" {
        allowed_with(&["item_id", "confirmed", "gold_cost", "hours"])
    } else {
        allowed_with(&[
            "item_id", "itemId", "target_id", "targetId", "recipient_id", "recipientId", "quantity", "equipped", "attuned", "activated", "charges_to_spend", "chargesToSpend", "to", "use_mode", "useMode", "weapon_id",
            "weaponId", "equip_slot",
        ])
    };
    reject_unexpected(input, &allowed, "Команда предмета содержит запрещённые поля", "ITEM_COMMAND_UNKNOWN_FIELD")?;
    let actor = actor_of(input);
    caller.require_own(&actor, state, "Действовать с предметами можно только от имени своего героя")?;
    if !party_has(state, &actor)? {
        return Err(policy_error("Герой не найден в кампании", "ACTOR_FORBIDDEN"));
    }
    let source = Some(input);
    let item_id = trimmed(nn(get(source, "item_id"), get(source, "itemId")), 120);
    if item_id.is_empty() {
        return Err(policy_error("Предмет не найден у героя", "ITEM_NOT_FOUND"));
    }
    let mut command = Map::new();
    put(&mut command, "command_type", kind.clone());
    put(&mut command, "actor_id", actor.clone());
    put(&mut command, "item_id", item_id);
    put_expected(&mut command, input);
    match kind.as_str() {
        "EquipItem" => {
            put(&mut command, "equipped", !js::is_false(get(source, "equipped")));
            if get(source, "equip_slot").and_then(Value::as_str) == Some("off_hand") {
                put(&mut command, "equip_slot", "off_hand");
            }
        }
        "AttuneItem" => put(&mut command, "attuned", !js::is_false(get(source, "attuned"))),
        "ActivateItem" => {
            let Some(Value::Bool(activated)) = get(source, "activated") else {
                return Err(policy_error("Нужно явно выбрать включение или выключение предмета", "INVALID_ITEM_ACTIVATION"));
            };
            put(&mut command, "activated", *activated);
            put(&mut command, "server_authoritative", true);
        }
        "ScribeSpellScroll" => {
            for key in ["confirmed", "gold_cost", "hours"] {
                put(&mut command, key, input[key].clone());
            }
        }
        "UseItem" => use_item(&mut command, input, &actor)?,
        _ => {
            let recipient = nn(nn(nn(get(source, "recipient_id"), get(source, "recipientId")), get(source, "target_id")), get(source, "targetId"));
            put(&mut command, "recipient_id", trimmed(recipient, 120));
            let quantity = get(source, "quantity");
            put(&mut command, "quantity", if js::present(quantity) { js::num(js::number(quantity)) } else { Value::from(1) });
        }
    }
    Ok(with_fingerprint(command, item_command_fingerprint))
}

/// Ветка `UseItem` санитайзера предмета (2000–2026).
fn use_item(command: &mut Map<String, Value>, input: &Value, actor: &str) -> GuardResult<()> {
    let source = Some(input);
    let actor_value = Value::String(actor.to_string());
    let target_id = trimmed(nn(nn(get(source, "target_id"), get(source, "targetId")), Some(&actor_value)), 120);
    let charges = nn(get(source, "charges_to_spend"), get(source, "chargesToSpend"));
    let requested_point = get(source, "to");
    let mut point = None;
    if js::present(requested_point) {
        let valid = match requested_point {
            Some(Value::Object(fields)) => fields.keys().all(|key| key == "x" || key == "y") && js::is_safe_integer_number(fields.get("x")) && js::is_safe_integer_number(fields.get("y")),
            _ => false,
        };
        if !valid {
            return Err(policy_error("Клетка применения предмета должна содержать только целые координаты x и y", "INVALID_ITEM_POINT"));
        }
        point = Some(json!({ "x": js::num(js::number(get(requested_point, "x"))), "y": js::num(js::number(get(requested_point, "y"))) }));
    }
    let mode = text::trim(&js::s(nn(get(source, "use_mode"), get(source, "useMode")))).to_string();
    if !mode.is_empty() && !matches!(mode.as_str(), "spill" | "dip_fire" | "dip_poison") {
        return Err(policy_error("Неизвестный режим применения предмета", "INVALID_ITEM_USE_MODE"));
    }
    let weapon_id = trimmed(nn(get(source, "weapon_id"), get(source, "weaponId")), 120);
    put(command, "target_id", if target_id.is_empty() { actor.to_string() } else { target_id });
    if js::present(charges) {
        put(command, "charges_to_spend", js::num(js::number(charges)));
    }
    if let Some(point) = point {
        put(command, "to", point);
    }
    if !mode.is_empty() {
        put(command, "use_mode", mode);
    }
    if !weapon_id.is_empty() {
        put(command, "weapon_id", weapon_id);
    }
    put(command, "server_authoritative", true);
    Ok(())
}

/// `sanitizeMerchantCommand(user, state, input, routeMerchantId)` (2037–2070):
/// торговля игрока; `route_merchant_id` — id из пути `merchants/:id/commands`.
pub fn sanitize_merchant_command(caller: &Caller<'_>, state: &Value, input: &Value, route_merchant_id: Option<&Value>) -> GuardResult<Value> {
    let kind = command_type(input);
    if !PLAYER_MERCHANT_COMMANDS.contains(&kind.as_str()) {
        return Err(policy_error("Для торговца доступна только оценка, покупка, продажа или попытка договориться о цене", "PLAYER_COMMAND_FORBIDDEN"));
    }
    let actor = actor_of(input);
    caller.require_own(&actor, state, "Торговать можно только от имени своего героя")?;
    if !party_has(state, &actor)? {
        return Err(policy_error("Герой не найден в кампании", "ACTOR_FORBIDDEN"));
    }
    let source = Some(input);
    let merchant_id = sliced(nn(nn(route_merchant_id, get(source, "merchant_id")), get(source, "merchantId")), 120);
    if merchant_id.is_empty() {
        return Err(policy_error("Не указан торговец", "MERCHANT_NOT_FOUND"));
    }
    // Явный `null` — «котировок нет», а не версия 0 (`Number(null)`).
    let expected_input = nn(get(source, "expected_state_version"), get(source, "expectedStateVersion"));
    let expected = if matches!(expected_input, Some(Value::Null)) { f64::NAN } else { js::number(expected_input) };
    if !(expected.is_finite() && expected.fract() == 0.0 && expected.abs() <= 9_007_199_254_740_991.0) || expected < 0.0 {
        return Err(policy_error("Перед сделкой нужно получить актуальные котировки", "EXPECTED_STATE_VERSION_REQUIRED"));
    }
    let mut command = Map::new();
    put(&mut command, "command_type", kind.clone());
    put(&mut command, "actor_id", actor);
    put(&mut command, "merchant_id", merchant_id);
    put(&mut command, "expected_state_version", js::num(expected));
    match kind.as_str() {
        "BuyItem" => {
            put(&mut command, "stock_id", sliced(nn(get(source, "stock_id"), get(source, "stockId")), 120));
            put_raw(&mut command, "quantity", get(source, "quantity"));
        }
        "BarterItems" => {
            for key in ["offer", "request", "gold_cp", "expected_payout_cp"] {
                put_raw(&mut command, key, get(source, key));
            }
            // Повтор продажи сверяется и по отпечатку торговца, и по всему
            // пакету requestCommands. Оба должны видеть один порядок стопок.
            if command.get("request").and_then(Value::as_array).is_some_and(Vec::is_empty) {
                if let Some(lines) = command.get_mut("offer").and_then(Value::as_array_mut) {
                    lines.sort_by(|a, b| a["item_id"].as_str().cmp(&b["item_id"].as_str()));
                }
            }
        }
        "SellItem" => {
            put(&mut command, "item_id", sliced(nn(get(source, "item_id"), get(source, "itemId")), 120));
            put_raw(&mut command, "quantity", get(source, "quantity"));
        }
        "AppraiseItem" => put(&mut command, "item_id", sliced(nn(get(source, "item_id"), get(source, "itemId")), 120)),
        "PurchaseMerchantService" => put(&mut command, "service_id", sliced(nn(get(source, "service_id"), get(source, "serviceId")), 120)),
        _ => {}
    }
    Ok(with_fingerprint(command, merchant_command_fingerprint))
}
