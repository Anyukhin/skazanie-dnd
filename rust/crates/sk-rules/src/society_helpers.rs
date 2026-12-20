//! Общество в разборе команд: отношения NPC, стойка скупщика, карманная
//! кража, таверна при уходе из зала, уход NPC из сцены. Задача Р4б.
//!
//! JS: `server/rules-engine.mjs`, 667, 5477, 7933 (`npcRelationshipEventsFrom`),
//! 10768–10791 (`fenceStanceFor`, `pickpocketSpentCondition`,
//! `livingPartySize`), 11881–11920 (`tavernRoundCancelledEvent`,
//! `tavernRoundsClosedByDeparture`), 13013–13030 (`NPC_DEPARTURE_FIELDS`,
//! `npcDepartureEvents`), 23993 (`addInventoryItem` — ветка редьюсера держит
//! свою копию в `reduce/items.rs`).

use serde_json::{json, Map, Value};
use sk_core::game::{actor_id, is_living_actor};
use sk_core::indexmap::IndexMap;
use sk_core::js::{self, is_true, safe_int, truthy};

use crate::command::rules::rule_ids;
use crate::core::{command_with, command_with_rules, event_from, same_campaign_party, slice_utf16};
use crate::pause::{Fault, Halt};

pub use crate::constants::PICKPOCKET_CAUGHT_RELATIONSHIP_DELTA;

/// `inventoryStackIndex(inventory, incoming)` (5477): стопка того же вида
/// среди ненадетых вещей; надетая входящая вещь в стопку не идёт.
pub fn inventory_stack_index(inventory: &[Value], incoming: &Value) -> Option<usize> {
    if !truthy(Some(incoming)) || is_true(incoming.get("equipped")) {
        return None;
    }
    let key = sk_economy::merchant_economy::inventory_stack_key(Some(incoming));
    inventory.iter().position(|item| !is_true(item.get("equipped")) && sk_economy::merchant_economy::inventory_stack_key(Some(item)) == key)
}

/// `addInventoryItem(inventory, incoming)` (24015): вещь в стопку того же
/// вида (не больше `MAX_STOCK_QUANTITY`) или новой строкой.
pub fn add_inventory_item(inventory: Option<&Value>, incoming: &Value) -> Value {
    let current: Vec<Value> = match inventory {
        Some(Value::Array(items)) => items.clone(),
        _ => Vec::new(),
    };
    let Some(index) = inventory_stack_index(&current, incoming) else {
        let mut next = current;
        next.push(incoming.clone());
        return Value::Array(next);
    };
    let limit = sk_economy::merchant_economy::MAX_STOCK_QUANTITY;
    Value::Array(
        current
            .into_iter()
            .enumerate()
            .map(|(position, item)| {
                if position != index {
                    return item;
                }
                let quantity = (safe_int(item.get("quantity"), 1) + safe_int(incoming.get("quantity"), 1)).min(limit);
                let mut fields = crate::core::spread_value(Some(&item));
                fields.insert("quantity".into(), Value::from(quantity));
                Value::Object(fields)
            })
            .collect(),
    )
}

/// `npcRelationshipEventsFrom(command, state, { npcId, heroId, delta, reason })`
/// (7933): сдвиг отношения в границах социального движка и смена ступени.
pub fn npc_relationship_events_from(command: &Value, state: &Value, npc_id: Option<&Value>, hero_id: Option<&Value>, delta: Option<&Value>, reason: Option<&Value>) -> Vec<Value> {
    let npc = js::s(npc_id);
    let hero = js::s(hero_id);
    if npc.is_empty() || hero.is_empty() {
        return Vec::new();
    }
    let social = sk_social::npc_social::ensure_npc_social_state(state.get("social").unwrap_or(&Value::Null), state, &json!({}));
    let before = social.get("relationships").and_then(|all| all.get(&npc)).and_then(|row| row.get(&hero)).filter(|value| !value.is_null()).map(|value| js::number(Some(value))).unwrap_or(0.0);
    let bounded = safe_int(delta, 0).clamp(-25, 25);
    if bounded == 0 {
        return Vec::new();
    }
    let after = (before + bounded as f64).clamp(-100.0, 100.0);
    let tier_before = sk_social::npc_social::relationship_tier(&js::num(before));
    let tier_after = sk_social::npc_social::relationship_tier(&js::num(after));
    let payload = json!({
        "npc_id": npc,
        "hero_id": hero,
        "delta": js::num(after - before),
        "score_before": js::num(before),
        "score_after": js::num(after),
        "tier_before": tier_before,
        "tier_after": tier_after,
        "reason": slice_utf16(&js::s(reason), 80),
        "promise_id": "",
    });
    let private = command_with(command, "visibility", Value::String("specific_player".into()));
    let targets = json!([hero]);
    let mut events = vec![event_from(&private, "NpcRelationshipAdjusted", Some(payload.clone()), Some(&targets))];
    if tier_before != tier_after {
        events.push(event_from(&private, "NpcRelationshipTierChanged", Some(payload), Some(&targets)));
    }
    events
}

/// Можно ли с этим NPC сцены сразиться по правилам: у него есть проверенный
/// боевой лист и пост на карте — то, без чего `AttackNpc` откажет. Нет листа —
/// нападение на него идёт командой `AssaultNpc` (план Асстохана, 3.5).
pub fn npc_combat_sheet_ready(state: &Value, npc_id: &str) -> bool {
    let id = Value::String(npc_id.to_string());
    let Some(mechanics) = sk_npc_world::npc_positioning::npc_mechanics_for(state, &id) else { return false };
    !sk_core::MechanicsSupport::is(mechanics.get("status"), sk_core::MechanicsSupport::RulingOnly) && sk_npc_world::npc_positioning::npc_placement_for(state, &id, None).is_some()
}

/// Дерутся ли с этим NPC сцены по правилам боя: лист готов
/// ([`npc_combat_sheet_ready`]) и это не мирное сюжетное лицо сценария
/// (решение владельца Р11, `sk_scenario::protected_npcs`). Иначе нападение на
/// него — `AssaultNpc`.
pub fn npc_fights_by_rules(state: &Value, npc_id: &str) -> bool {
    npc_combat_sheet_ready(state, npc_id) && !sk_scenario::protected_npcs::scenario_npc_protected(state, npc_id)
}

/// Отказ правил, если вредное действие задело бы мирное сюжетное лицо (Р11):
/// огненный шар по тронному залу, брошенная склянка. `None` — среди
/// задетых таких нет.
pub fn protected_npc_harm_refusal<E: From<sk_core::RuleError>>(state: &Value, npc_ids: &[String]) -> Option<E> {
    if npc_ids.iter().any(|id| sk_scenario::protected_npcs::requires_hostility_decision(state, id)) {
        return Some(crate::pause::rule("Чтобы начать бой с Аресом, предложите отряду напасть на него. До единогласного решения короля нельзя задеть.", "SCENARIO_HOSTILITY_CONFIRMATION_REQUIRED"));
    }
    let id = npc_ids.iter().find(|id| sk_scenario::protected_npcs::scenario_npc_protected(state, id))?;
    let name = state.get("social").and_then(|social| social.get("npcs")).and_then(Value::as_array).and_then(|npcs| npcs.iter().find(|npc| js::s(npc.get("id")) == *id)).map(|npc| js::s(npc.get("name"))).unwrap_or_default();
    Some(crate::pause::rule(sk_scenario::protected_npcs::protected_npc_refusal(&name), sk_scenario::protected_npcs::PROTECTED_NPC_CODE))
}

/// Задетые областью NPC без мирных сюжетных лиц (Р11). Герой получает отказ
/// ([`protected_npc_harm_refusal`]) — он выбирает, куда целить; ход врага или
/// союзника под управлением сервера не срывается: мирное лицо из области
/// просто выпадает.
pub fn spare_protected_npcs<E: From<sk_core::RuleError>>(state: &Value, actor_id: &str, targets: Vec<sk_npc_world::npc_positioning::NpcTarget>) -> Result<Vec<sk_npc_world::npc_positioning::NpcTarget>, E> {
    let protected = |target: &sk_npc_world::npc_positioning::NpcTarget| sk_scenario::protected_npcs::protected_from_incidental_harm(state, &js::string(target.npc.get("id")));
    if !targets.iter().any(protected) {
        return Ok(targets);
    }
    if crate::core::player_actor(state, Some(&Value::String(actor_id.to_string()))).is_some() {
        let ids: Vec<String> = targets.iter().map(|target| js::string(target.npc.get("id"))).collect();
        if let Some(refusal) = protected_npc_harm_refusal(state, &ids) {
            return Err(refusal);
        }
    }
    Ok(targets.into_iter().filter(|target| !protected(target)).collect())
}

/// Кто может заметить героя вне боя (план Асстохана, 3.2): видимые отряду NPC
/// сцены и живые враги на виду — с их пассивным Восприятием. У NPC без листа
/// оно 10 (`sk_society::free_action_outcome::DEFAULT_PASSIVE_PERCEPTION`).
pub fn free_action_observers(state: &Value) -> Vec<(String, i64)> {
    use sk_society::free_action_outcome::DEFAULT_PASSIVE_PERCEPTION;
    let passive = |actor: Option<&Value>| -> i64 {
        match actor.filter(|actor| actor.get("abilities").is_some_and(Value::is_object)) {
            Some(actor) => {
                let value = crate::checks::saves::passive_perception(Some(actor), Some(state));
                if value.is_finite() { value.floor() as i64 } else { DEFAULT_PASSIVE_PERCEPTION }
            }
            None => DEFAULT_PASSIVE_PERCEPTION,
        }
    };
    let mut observers: Vec<(String, i64)> = Vec::new();
    // Опись сцены: NPC этого места, видимые отряду и доступные.
    for npc in crate::scene_view::npcs_here(state) {
        let id = js::s(npc.get("id"));
        let vital = sk_npc_world::npc_positioning::npc_vital_for(state, &Value::String(id.clone()));
        if vital.get("alive").is_some_and(|alive| js::is_false(Some(alive))) {
            continue;
        }
        let sheet = sk_npc_world::npc_positioning::npc_combat_actor_for(state, &Value::String(id.clone()));
        observers.push((id, passive(sheet.as_ref())));
    }
    for enemy in state.get("enemies").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]) {
        let hp = js::number(enemy.get("hp"));
        if !is_living_actor(enemy) || is_true(enemy.get("hidden")) || (hp.is_finite() && hp <= 0.0) {
            continue;
        }
        let id = actor_id(enemy);
        if !id.is_empty() {
            observers.push((id, passive(Some(enemy))));
        }
    }
    observers
}

/// СЛ, чтобы спрятаться вне боя: наибольшее пассивное Восприятие тех, кто
/// может заметить; никого нет — 10.
pub fn free_action_hide_difficulty(state: &Value) -> i64 {
    free_action_observers(state).iter().map(|(_, passive)| *passive).max().unwrap_or(sk_society::free_action_outcome::DEFAULT_PASSIVE_PERCEPTION)
}

/// Вещь сцены, которую можно тайком взять (план Асстохана 3.2, решение
/// владельца 30 ноября): предмет карты этого места, который авторская улика
/// объявила переносным (`inspect_portable`). Имя вещи — подпись из данных
/// сценария, а не слова заявки: игрок не создаёт вещь, назвав её.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SceneTake {
    pub prop_id: String,
    pub clue_id: String,
    /// Подпись предмета с заглавной буквы — имя вещи в сумке.
    pub label: String,
    /// Короткое имя, которым предмет называют в заявке.
    pub alias: String,
}

impl SceneTake {
    /// Id украденной вещи: один на предмет сцены, а не на попытку.
    pub fn item_id(&self) -> String {
        sk_scenario::campaign_scenario::stolen_clue_item_id(&self.clue_id)
    }
}

fn capitalized(value: &str) -> String {
    let mut chars = value.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

fn scene_props(state: &Value) -> &[Value] {
    state.get("scene").and_then(|scene| scene.get("map")).and_then(|map| map.get("props")).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

/// Переносные вещи сцены: по одной на улику, в порядке предметов карты.
pub fn free_action_scene_takes(state: &Value) -> Vec<SceneTake> {
    let location_id = sk_scenario::campaign_scenario::scenario_location_id(state);
    let mut takes: Vec<SceneTake> = Vec::new();
    for prop in scene_props(state) {
        let prop_id = js::s(prop.get("id"));
        let Some(clue) = sk_scenario::campaign_scenario::scenario_inspection_for_prop(state, &location_id, &prop_id) else { continue };
        let label = js::s(clue.get("label")).trim().to_string();
        let clue_id = js::s(clue.get("clue_id"));
        if !is_true(clue.get("portable")) || label.is_empty() || clue_id.is_empty() || takes.iter().any(|take| take.clue_id == clue_id) {
            continue;
        }
        takes.push(SceneTake { prop_id, clue_id, label: capitalized(&label), alias: js::s(clue.get("alias")).trim().to_string() });
    }
    takes
}

/// Переносная вещь сцены по id предмета карты (любого из предметов её улики).
pub fn free_action_scene_take(state: &Value, prop_id: &str) -> Option<SceneTake> {
    if !scene_props(state).iter().any(|prop| js::s(prop.get("id")) == prop_id) {
        return None;
    }
    let location_id = sk_scenario::campaign_scenario::scenario_location_id(state);
    let clue_id = js::s(sk_scenario::campaign_scenario::scenario_inspection_for_prop(state, &location_id, prop_id)?.get("clue_id"));
    free_action_scene_takes(state).into_iter().find(|take| take.clue_id == clue_id)
}

/// Предметы карты улики переносной вещи (решение владельца Р19): все, что к
/// ней ведут (`marked`, после кражи — уже нет), и те, что уходят с карты
/// вместе с вещью (`removed`): предметы без `blocksMove` — бумаги, свёрток, а
/// не стол, на котором они лежали. Если вся улика на обстановке — уходит
/// предмет самой кражи. Порядок карты.
pub fn free_action_scene_take_props(state: &Value, take: &SceneTake) -> (Vec<String>, Vec<String>) {
    let location_id = sk_scenario::campaign_scenario::scenario_location_id(state);
    let of_clue: Vec<&Value> = scene_props(state)
        .iter()
        .filter(|prop| {
            sk_scenario::campaign_scenario::scenario_inspection_for_prop(state, &location_id, &js::s(prop.get("id"))).is_some_and(|clue| js::s(clue.get("clue_id")) == take.clue_id)
        })
        .collect();
    let marked: Vec<String> = of_clue.iter().map(|prop| js::s(prop.get("id"))).collect();
    let mut removed: Vec<String> = of_clue.iter().filter(|prop| !is_true(prop.get("blocksMove"))).map(|prop| js::s(prop.get("id"))).collect();
    if removed.is_empty() {
        removed.push(take.prop_id.clone());
    }
    (marked, removed)
}

/// Вещь уже у кого-то из героев: второй раз её со сцены не взять.
pub fn free_action_scene_take_owned(state: &Value, take: &SceneTake) -> bool {
    let item_id = take.item_id();
    state.get("players").and_then(Value::as_array).is_some_and(|players| {
        players.iter().any(|player| player.get("inventory").and_then(Value::as_array).is_some_and(|items| items.iter().any(|item| js::s(item.get("id")) == item_id)))
    })
}

/// `fenceStanceFor(state, merchantId, item)` (10768): краденое, скупщик ли
/// торговец, скидка и отказ — одно чтение для проверки и для расчёта.
pub fn fence_stance_for(state: &Value, merchant_id: Option<&Value>, item: Option<&Value>) -> Value {
    let stolen = js::s(item.and_then(|item| item.get("origin"))) == "stolen";
    let id = js::s(merchant_id);
    let npc = state
        .get("social")
        .and_then(|social| social.get("npcs"))
        .and_then(Value::as_array)
        .and_then(|npcs| npcs.iter().find(|candidate| js::s(candidate.get("id")) == id))
        .cloned()
        .unwrap_or_else(|| json!({ "id": id }));
    let fence = sk_society::underworld::npc_is_fence(state, &npc);
    json!({
        "stolen": stolen,
        "fence": fence,
        "npc": npc,
        "discountBps": if stolen && fence { sk_society::underworld::STOLEN_DISCOUNT_BPS } else { 0 },
        "refuses": stolen && !fence,
    })
}

/// `pickpocketSpentCondition(npcId)`: маркер «карман уже обчищен».
pub fn pickpocket_spent_condition(npc_id: Option<&Value>) -> String {
    format!("pocket-picked:{}", js::s(npc_id))
}

/// `livingPartySize(state)`: живые герои отряда рядом.
pub fn living_party_size(state: &Value) -> usize {
    state.get("players").and_then(Value::as_array).map(|players| players.iter().filter(|player| is_living_actor(player) && same_campaign_party(state, &actor_id(player))).count()).unwrap_or(0)
}

/// `tavernRoundCancelledEvent(command, state, round, minutes, npcPurseBeforeCp)`
/// (11903): закрытый раунд — ставка уезжает сопернику. `purse_before` `None`
/// — касса из состояния (`null` в JS); `Some(None)` — `undefined`.
pub fn tavern_round_cancelled_event(command: &Value, state: &Value, round: &Value, minutes: &Value, purse_before: Option<Option<i64>>) -> Value {
    let purse_before = match purse_before {
        Some(before) => before,
        None => sk_npc_world::tavern_life::tavern_gambler_purse_for(state, round.get("npc_id").unwrap_or(&Value::Null)),
    };
    let before_value = purse_before.map(Value::from);
    let transfer = sk_npc_world::tavern_life::tavern_purse_transfer(before_value.as_ref(), round.get("stake_cp"));
    let mut acting = command_with(command, "actor_id", round.get("hero_id").cloned().unwrap_or(Value::Null));
    acting["visibility"] = Value::String("party".into());
    let field = |key: &str| round.get(key).cloned().unwrap_or(Value::Null);
    let mut payload = Map::new();
    payload.insert("round_id".into(), field("id"));
    payload.insert("hero_id".into(), field("hero_id"));
    payload.insert("npc_id".into(), field("npc_id"));
    payload.insert("npc_name".into(), field("npc_name"));
    payload.insert("stake_cp".into(), field("stake_cp"));
    payload.insert("npc_total".into(), field("npc_total"));
    payload.insert("forfeited_cp".into(), field("stake_cp"));
    payload.insert("reason".into(), Value::String("surrendered".into()));
    if let Value::Object(extra) = sk_npc_world::tavern_life::tavern_purse_transfer_payload(Some(&transfer.to_json())) {
        for (key, value) in extra {
            payload.insert(key, value);
        }
    }
    payload.insert("at_minutes".into(), minutes.clone());
    payload.insert("policy_id".into(), Value::String(sk_npc_world::tavern_life::TAVERN_POLICY_ID.into()));
    let targets = Value::Array(vec![field("hero_id"), field("npc_id")]);
    event_from(&command_with_rules(&acting, &[rule_ids::ECONOMY_COINS]), "TavernDiceRoundCancelled", Some(Value::Object(payload)), Some(&targets))
}

/// `tavernRoundsClosedByDeparture(command, state, minutes)` (11928): столы,
/// закрытые уходом из зала; касса соседа идёт бегущим числом.
pub fn tavern_rounds_closed_by_departure(command: &Value, state: &Value, minutes: &Value) -> Vec<Value> {
    let mut running: IndexMap<String, Option<i64>> = IndexMap::new();
    sk_npc_world::tavern_life::tavern_open_rounds(state)
        .into_iter()
        .map(|round| {
            let before = match running.get(&round.npc_id) {
                Some(before) => *before,
                None => sk_npc_world::tavern_life::tavern_gambler_purse_for(state, &Value::String(round.npc_id.clone())),
            };
            let event = tavern_round_cancelled_event(command, state, &round.to_json(), minutes, Some(before));
            let after = event.get("payload").and_then(|payload| payload.get("npc_purse_after_cp"));
            let next = if js::is_safe_integer_number(after) && js::present(after) { Some(js::number(after) as i64) } else { before };
            running.insert(round.npc_id.clone(), next);
            event
        })
        .collect()
}

/// `NPC_DEPARTURE_FIELDS` (13035).
pub const NPC_DEPARTURE_FIELDS: [&str; 17] = [
    "id", "name", "role", "location", "location_id", "public_summary", "voice", "speech_profile", "goals", "beliefs", "known_fact_ids", "social_dcs", "visibility",
    "reveal_on_presence", "tags", "schedule", "inventory",
];

/// `npcDepartureEvents(command, state, npcId)` (13045): собеседник уходит из
/// сцены — профиль остаётся, но недоступен. Отказ социальной проверки JS не
/// переводит в отказ правила: это `NpcSocialValidationError` с его кодом.
pub fn npc_departure_events(command: &Value, state: &Value, npc_id: &str) -> Result<Vec<Value>, Halt> {
    let stored = state.get("social").and_then(|social| social.get("npcs")).and_then(Value::as_array).and_then(|npcs| npcs.iter().find(|npc| npc.get("id").and_then(Value::as_str) == Some(npc_id)));
    let Some(stored) = stored else { return Ok(Vec::new()) };
    if js::is_false(stored.get("available")) {
        return Ok(Vec::new());
    }
    let mut profile = Map::new();
    for field in NPC_DEPARTURE_FIELDS {
        if let Some(value) = stored.get(field) {
            profile.insert(field.into(), value.clone());
        }
    }
    profile.insert("available".into(), Value::Bool(false));
    let system = command_with(command, "actor_id", Value::Null);
    let mut request = command_with(&system, "command_type", Value::String("UpsertNpcSocialProfile".into()));
    request["npc"] = Value::Object(profile);
    let hidden = sk_social::npc_social::validate_npc_social_command(&request, state, &json!({ "isDirector": true }))
        .map_err(|error| Halt::Fault(Fault::new("NpcSocialValidationError", error.message.clone()).with_code(error.code.clone())))?;
    Ok(sk_social::npc_social::npc_social_events(&hidden, state)
        .into_iter()
        .map(|social| {
            let acting = command_with(&system, "visibility", social.get("visibility").cloned().unwrap_or(Value::Null));
            event_from(&acting, &js::s(social.get("event_type")), social.get("payload").cloned(), social.get("target_ids"))
        })
        .collect())
}
