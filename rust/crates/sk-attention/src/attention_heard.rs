//! Внимание главного противника слышно (план Асстохана, задача 4.3).
//!
//! Модуля JS у этого файла нет: слой появился уже на Rust. Прежний счёт
//! ([`crate::scenario_attention`]) рос от расспросов о драконе, боя и судьбы
//! осведомителей, но не слышал громких поступков и до прихода незнакомца
//! молчал. Здесь — две вещи, обе выводятся из журнала:
//!
//! - **Громкий поступок.** Запугивание собеседника или пленного, нападение,
//!   поджог, погром, взлом, кража на виду — там, где за
//!   отрядом следят (`watched_location_ids`). Сервер узнаёт его по уже
//!   записанным событиям команды ([`scenario_loud_deeds`]: исход социальной
//!   проверки в `NpcConversationRecorded`, `CaptiveInterrogated`, поступки
//!   летописи `sk_world_time::world_deeds`), а не по словам заявки, и пишет
//!   запись ведущего [`SCENARIO_LOUD_DEED_EVENT`] (`gm_only`) с местом и
//!   свидетелями. Редьюсер поднимает по ней счёт на [`SCENARIO_LOUD_DEED_DELTA`]
//!   — один раз на вид поступка, цель и визит и не больше
//!   [`SCENARIO_LOUD_DEED_VISIT_LIMIT`] шагов за визит. Прежние события журнала
//!   этой записи не несут, поэтому их replay даёт прежний счёт. Сорванная
//!   тайная попытка (`FreeActionCostPaid`) здесь не считается: её цену уже
//!   посчитал счёт (план 3.2).
//! - **Знак мира на пороге.** Раздел `attention.omens` сценария: на порогах
//!   (`at`) мир подаёт знак — слух, чужак в порту, испуганный осведомитель.
//!   Какой знак пора поставить, решает [`scenario_omen_due`]; ставит его
//!   Режиссёр командой [`SCENARIO_OMEN_COMMAND_TYPES`] (тот же путь, что у
//!   незнакомца), по одному на порог. Событие знака [`SCENARIO_OMEN_EVENT`]
//!   видно отряду: в нём авторский текст места, без числа и без слов «за вами
//!   следят». Что знак поставлен, редьюсер помнит ключом `omen:<id>` в
//!   `counted` — форма реестра не меняется.
//!
//! Счёт по-прежнему не пишется событием «счёт = N» и игроку не виден.

use std::collections::HashSet;

use serde_json::{json, Map, Value};
use sk_core::js;
use sk_npc_world::npc_positioning::present_scene_npcs;
use sk_scenario::campaign_scenario::scenario_location_id;
use sk_world_time::world_deeds::deed_from_event;

use crate::scenario_attention::{attention_config, raise, scenario_place_watched, scenario_stranger_npc_id, scenario_stranger_stage, Raise, ScenarioAttentionState};
use crate::support::{array, clean, insert_raw, is_str, prop};

/// Запись ведущего о громком поступке под наблюдением.
pub const SCENARIO_LOUD_DEED_EVENT: &str = "ScenarioLoudDeedNoticed";
pub const SCENARIO_LOUD_DEED_EVENT_SCHEMA_VERSION: i64 = 1;
/// Версия правила в `payload.policy_id`.
pub const SCENARIO_LOUD_DEED_POLICY_ID: &str = "skazanie:scenario-loud-deed-v1";
/// Шаг счёта за один громкий поступок.
pub const SCENARIO_LOUD_DEED_DELTA: i64 = 1;
/// Сколько шагов громкие поступки дают за один визит в место: драка с тремя
/// людьми за вечер не приводит незнакомца (`stranger_at` 3) одна. Запись
/// сверх предела остаётся в журнале, счёт она не двигает.
pub const SCENARIO_LOUD_DEED_VISIT_LIMIT: usize = 2;
/// Поступки летописи, которые слышно: насилие, поджог, погром, кража, взлом,
/// разрушение. Шулерство, подкуп и сдержанное слово шума не поднимают.
pub const SCENARIO_LOUD_DEED_KINDS: [&str; 8] = ["violence", "murder", "cruelty", "arson", "vandalism", "theft", "break_in", "destruction"];
/// Навыки социальной проверки, которые слышно: допрос с угрозами.
pub const SCENARIO_LOUD_SKILLS: [&str; 1] = ["intimidation"];
/// События, в которых громкий поступок вообще может найтись. Остальные
/// команды отсекаются до всякого разбора.
const LOUD_SOURCE_EVENT_TYPES: [&str; 12] = [
    "SpellThunderHeard",
    "NpcConversationRecorded",
    "CaptiveInterrogated",
    "NpcAssaulted",
    "NpcHarmed",
    "NpcDied",
    "SceneObjectOperated",
    "DoorForced",
    "LockpickNoticed",
    "NpcPickpocketNoticed",
    "MerchantDenouncedThief",
    "CaptiveNeglected",
];

/// Команда знака мира; ставит только Режиссёр.
pub const SCENARIO_OMEN_COMMAND_TYPES: [&str; 1] = ["StageScenarioOmen"];
/// Событие знака мира (видно отряду).
pub const SCENARIO_OMEN_EVENT: &str = "ScenarioOmenStaged";
pub const SCENARIO_OMEN_EVENT_SCHEMA_VERSION: i64 = 1;
/// Виды знака: слух у местного, чужак на виду, испуганный осведомитель.
pub const SCENARIO_OMEN_KINDS: [&str; 3] = ["rumor", "watcher", "informant"];
/// Метка профиля чужака, которого поставил знак.
pub const SCENARIO_OMEN_NPC_TAG: &str = "scenario-omen";

fn event_type(event: &Value) -> Option<&str> {
    event.get("event_type").and_then(Value::as_str)
}

/// Громкий поступок, узнанный в событии.
struct Loud {
    deed: String,
    target: String,
    hero: String,
    witnesses: Vec<String>,
}

/// Кто разнесёт весть: живые NPC сцены. Сама цель тоже рассказывает —
/// запуганный или избитый человек молчать не станет; убитый — уже нет. В
/// местах под наблюдением сценария Асстохана живёт по одному человеку сюжета,
/// так что без этого громкий поступок там не был бы слышен вовсе.
fn talkers(mut witnesses: Vec<String>, present: &[String], target: &str, deed: &str) -> Vec<String> {
    if deed == "murder" {
        witnesses.retain(|id| id != target);
    } else if present.iter().any(|id| id == target) && !witnesses.iter().any(|id| id == target) {
        witnesses.push(target.to_string());
    }
    witnesses
}

/// Первое непустое поле цели поступка в событии.
fn deed_target(payload: Option<&Value>, deed: &Value) -> String {
    for key in ["npc_id", "captive_id", "prop_id", "door_id", "target_id", "merchant_id", "ruling_id"] {
        let value = clean(prop(payload, key), 120);
        if !value.is_empty() {
            return value;
        }
    }
    clean(deed.get("id"), 120)
}

fn loud_deed(state: &Value, event: &Value, present: &[String], stranger_id: &str) -> Option<Loud> {
    let payload = event.get("payload");
    let actor = clean(event.get("actor_id"), 120);
    let social = |npc_id: String, skill: String, hero: String| {
        if !SCENARIO_LOUD_SKILLS.contains(&skill.as_str()) || npc_id.is_empty() || npc_id == stranger_id {
            return None;
        }
        let witnesses = talkers(present.to_vec(), present, &npc_id, &skill);
        Some(Loud { deed: skill, target: npc_id, hero: if hero.is_empty() { actor.clone() } else { hero }, witnesses })
    };
    let found = match event_type(event)? {
        "NpcConversationRecorded" => {
            let conversation = prop(payload, "conversation");
            social(clean(prop(conversation, "npc_id"), 120), clean(prop(prop(conversation, "check"), "skill"), 40), clean(prop(conversation, "hero_id"), 120))?
        }
        "CaptiveInterrogated" => social(clean(prop(payload, "npc_id"), 120), clean(prop(payload, "skill"), 40), clean(prop(payload, "hero_id"), 120))?,
        "SpellThunderHeard" => {
            if sk_core::game::player_actor(state, &actor).is_none() { return None; }
            let heard = array(prop(payload, "witness_ids"));
            let witnesses = present.iter().filter(|id| id.as_str() != stranger_id && heard.iter().any(|v| v.as_str() == Some(id.as_str()))).cloned().collect();
            Loud { deed: "thunder".into(), target: actor.clone(), hero: actor, witnesses }
        }
        kind if LOUD_SOURCE_EVENT_TYPES.contains(&kind) => {
            let deed = deed_from_event(state, event)?;
            let kind = clean(deed.get("kind"), 40);
            if !SCENARIO_LOUD_DEED_KINDS.contains(&kind.as_str()) {
                return None;
            }
            let target = deed_target(payload, &deed);
            let witnesses = talkers(array(deed.get("witness_ids")).iter().map(|id| clean(Some(id), 120)).filter(|id| !id.is_empty()).collect(), present, &target, &kind);
            let hero = array(deed.get("actor_ids")).iter().map(|id| clean(Some(id), 120)).find(|id| !id.is_empty()).unwrap_or(actor);
            Loud { deed: kind, target, hero, witnesses }
        }
        _ => return None,
    };
    (!found.witnesses.is_empty()).then_some(found)
}

/// Громкие поступки среди событий одной команды — полезные нагрузки записей
/// [`SCENARIO_LOUD_DEED_EVENT`]. Пусто, если за местом не следят, идёт бой
/// (бой считает своё правило), у кампании нет счёта или свидетелей нет.
/// `state` — состояние до команды: место и люди сцены в момент поступка.
pub fn scenario_loud_deeds(state: &Value, events: &[Value]) -> Vec<Value> {
    if !events.iter().any(|event| event_type(event).is_some_and(|kind| LOUD_SOURCE_EVENT_TYPES.contains(&kind))) {
        return Vec::new();
    }
    if events.iter().any(|event| event_type(event) == Some("CombatStarted")) || sk_core::game::combat_active(state) || !scenario_place_watched(state) {
        return Vec::new();
    }
    let location_id = scenario_location_id(state);
    let stranger_id = scenario_stranger_npc_id(state);
    let present: Vec<String> = present_scene_npcs(state).iter().map(|npc| clean(npc.get("id"), 120)).filter(|id| !id.is_empty()).collect();
    let mut seen: HashSet<(String, String)> = HashSet::new();
    let mut found = Vec::new();
    for event in events {
        let Some(loud) = loud_deed(state, event, &present, &stranger_id) else { continue };
        if !seen.insert((loud.deed.clone(), loud.target.clone())) {
            continue;
        }
        found.push(json!({
            "schema_version": SCENARIO_LOUD_DEED_EVENT_SCHEMA_VERSION,
            "deed": loud.deed,
            "target_id": loud.target,
            "hero_id": loud.hero,
            "location_id": location_id,
            "witness_ids": loud.witnesses,
            "source_event_type": event_type(event).unwrap_or_default(),
            "policy_id": SCENARIO_LOUD_DEED_POLICY_ID,
        }));
    }
    found
}

/// Свёртка записи о громком поступке: шаг один раз на вид поступка, цель и
/// визит в место, не больше [`SCENARIO_LOUD_DEED_VISIT_LIMIT`] шагов за визит.
pub(crate) fn apply_loud_deed(ledger: ScenarioAttentionState, config: &Value, event: Option<&Value>) -> ScenarioAttentionState {
    let payload = prop(event, "payload");
    let deed = clean(prop(payload, "deed"), 30);
    if deed.is_empty() {
        return ledger;
    }
    let key = format!("loud:{deed}:{}:{}", clean(prop(payload, "target_id"), 120), ledger.visit);
    let visit = format!(":{}", ledger.visit);
    if ledger.counted.iter().filter(|counted| counted.starts_with("loud:") && counted.ends_with(&visit)).count() >= SCENARIO_LOUD_DEED_VISIT_LIMIT {
        return ledger;
    }
    raise(ledger, config, Raise {
        delta: SCENARIO_LOUD_DEED_DELTA,
        reason: format!("loud-{deed}"),
        key,
        location_id: clean(prop(payload, "location_id"), 120),
        event_id: prop(event, "event_id"),
    })
}

// ---------------------------------------------------------------------------
// Знаки мира на порогах внимания

fn omen_key(omen_id: &str) -> String {
    format!("omen:{omen_id}")
}

/// Свёртка события знака: ключ `omen:<id>` в `counted`, без шага счёта.
pub(crate) fn apply_omen(mut ledger: ScenarioAttentionState, payload: Option<&Value>) -> ScenarioAttentionState {
    let omen_id = clean(prop(payload, "omen_id"), 80);
    if omen_id.is_empty() {
        return ledger;
    }
    let key = omen_key(&omen_id);
    if !ledger.counted.contains(&key) {
        ledger.counted.push(key);
        let start = ledger.counted.len().saturating_sub(200);
        ledger.counted.drain(..start);
    }
    ledger
}

/// Знаки мира сценария (`attention.omens`).
pub fn scenario_omens(state: &Value) -> &[Value] {
    attention_config(state).map(|config| array(config.get("omens"))).unwrap_or(&[])
}

/// Поставлен ли знак `omen_id` в этой кампании.
pub fn scenario_omen_staged(state: &Value, omen_id: &str) -> bool {
    ScenarioAttentionState::normalize(state.get("scenario_attention")).counted.contains(&omen_key(omen_id))
}

fn omen_id(omen: &Value) -> String {
    clean(omen.get("id"), 80)
}

/// id NPC, которых знаки ставят сами (чужаки): слух им не доверяют.
fn omen_npc_ids(omens: &[Value]) -> Vec<String> {
    omens.iter().map(|omen| clean(prop(omen.get("npc"), "npc_id"), 120)).filter(|id| !id.is_empty()).collect()
}

/// Местный, который пересказывает слух: первый живой NPC сцены по id, кроме
/// незнакомца сценария и чужаков знаков.
fn rumor_holder(state: &Value, omens: &[Value]) -> Option<Value> {
    let stranger_id = scenario_stranger_npc_id(state);
    let strangers = omen_npc_ids(omens);
    present_scene_npcs(state).into_iter().find(|npc| {
        let id = clean(npc.get("id"), 120);
        !id.is_empty() && id != stranger_id && !strangers.contains(&id)
    })
}

fn in_place(omen: &Value, location_id: &str) -> bool {
    array(omen.get("location_ids")).iter().any(|entry| is_str(Some(entry), location_id))
}

fn informant_of<'a>(config: &'a Value, omen: &Value) -> Option<&'a Value> {
    let wanted = clean(omen.get("informant_id"), 80);
    array(config.get("informants")).iter().find(|entry| is_str(entry.get("id"), &wanted))
}

fn omen_fits(state: &Value, config: &Value, omens: &[Value], omen: &Value, ledger: &ScenarioAttentionState) -> bool {
    let location_id = scenario_location_id(state);
    match js::s(omen.get("kind")).as_str() {
        "rumor" => in_place(omen, &location_id) && rumor_holder(state, omens).is_some(),
        "watcher" => {
            // Чужак в порту — не незнакомец порога `stranger_at`: два
            // человека в пепельном у одного причала не сидят.
            let npc_id = clean(prop(omen.get("npc"), "npc_id"), 120);
            let stranger_here = ledger.stranger.stage == "arrived" && ledger.stranger.location_id == location_id;
            in_place(omen, &location_id) && !stranger_here && !npc_id.is_empty() && !array(prop(state.get("social"), "npcs")).iter().any(|npc| is_str(npc.get("id"), &npc_id))
        }
        "informant" => {
            let Some(informant) = informant_of(config, omen) else { return false };
            let npc_id = clean(informant.get("npc_id"), 120);
            is_str(informant.get("location_id"), &location_id)
                && ledger.informant(&clean(informant.get("id"), 80)).is_none()
                && present_scene_npcs(state).iter().any(|npc| is_str(npc.get("id"), &npc_id))
        }
        _ => false,
    }
}

/// Какой знак мира пора поставить (`None` — никакой): первый в порядке данных
/// знак, чей порог счёт уже достиг, если на этом пороге знака ещё не было и
/// знак уместен здесь. Как и незнакомец — только вне боя, в идущей кампании;
/// когда пора прийти самому незнакомцу, знаки ждут: он и есть знак.
pub fn scenario_omen_due(state: &Value) -> Option<&Value> {
    let config = attention_config(state)?;
    let omens = array(config.get("omens"));
    if omens.is_empty() || sk_core::game::combat_active(state) || scenario_stranger_stage(state) == Some("arrive") {
        return None;
    }
    let status = prop(prop(state.get("mechanics"), "campaign_lifecycle"), "status");
    if js::truthy(status) && !is_str(status, "active") {
        return None;
    }
    let ledger = ScenarioAttentionState::normalize(state.get("scenario_attention"));
    let covered = |at: f64| omens.iter().any(|omen| js::number(omen.get("at")) == at && ledger.counted.contains(&omen_key(&omen_id(omen))));
    omens.iter().find(|omen| {
        let at = js::number(omen.get("at"));
        ledger.value >= at && !covered(at) && omen_fits(state, config, omens, omen, &ledger)
    })
}

/// Id слуха знака в памяти мира.
pub fn scenario_omen_rumor_id(omen_id: &str) -> String {
    format!("scenario-omen:{omen_id}")
}

/// Команды Режиссёра для знака, который пора поставить: сам знак, а у слуха —
/// ещё местный в памяти мира и слух у него (`RecordRumor`, тем же путём, что
/// молва летописи, с проверкой памяти мира). Пусто — знак не нужен.
pub fn scenario_omen_commands(state: &Value) -> Vec<Value> {
    let Some(omen) = scenario_omen_due(state) else { return Vec::new() };
    let id = omen_id(omen);
    let mut commands = vec![json!({ "command_type": SCENARIO_OMEN_COMMAND_TYPES[0], "omen_id": id })];
    if !is_str(omen.get("kind"), "rumor") {
        return commands;
    }
    let Some(holder) = rumor_holder(state, scenario_omens(state)) else { return Vec::new() };
    let holder_id = clean(holder.get("id"), 120);
    let known = array(prop(state.get("worldMemory"), "entities")).iter().any(|entity| is_str(entity.get("id"), &holder_id));
    if !known {
        commands.push(json!({ "command_type": "UpsertWorldEntity", "entity": {
            "id": holder_id,
            "kind": "npc",
            "name": clean(holder.get("name"), 160),
            "summary": clean(holder.get("public_summary"), 1_000),
            "aliases": [],
            "visibility": "gm_only",
            "tags": [],
        } }));
    }
    let rumor = clean(omen.get("rumor"), 1_000);
    commands.push(json!({ "command_type": "RecordRumor", "claim": {
        "id": scenario_omen_rumor_id(&id),
        "holder_entity_id": holder_id,
        "claim": rumor,
        "summary": rumor,
        "visibility": "gm_only",
        "source_event_ids": [],
    } }));
    commands
}

/// Знак по id из данных сценария.
pub fn scenario_omen<'a>(state: &'a Value, omen_id: &str) -> Option<&'a Value> {
    scenario_omens(state).iter().find(|omen| is_str(omen.get("id"), omen_id))
}

/// Профиль чужака знака `watcher` для `UpsertNpcSocialProfile` — как у
/// незнакомца: путник без имени дракона, без знаний сверх своих.
pub fn scenario_omen_watcher_profile(state: &Value, omen: &Value) -> Option<Value> {
    let npc = omen.get("npc").filter(|npc| js::truthy(Some(npc)))?;
    let mut profile = Map::new();
    insert_raw(&mut profile, "id", npc.get("npc_id"));
    insert_raw(&mut profile, "name", npc.get("name"));
    insert_raw(&mut profile, "role", npc.get("role"));
    profile.insert("location".into(), Value::String(clean(prop(state.get("scene"), "location"), 180)));
    profile.insert("location_id".into(), Value::String(scenario_location_id(state)));
    insert_raw(&mut profile, "public_summary", npc.get("summary"));
    insert_raw(&mut profile, "voice", npc.get("voice"));
    profile.insert("goals".into(), Value::Array(array(npc.get("goals")).to_vec()));
    profile.insert("beliefs".into(), Value::Array(array(npc.get("beliefs")).to_vec()));
    profile.insert("known_fact_ids".into(), json!([]));
    profile.insert("visibility".into(), json!("party"));
    profile.insert("available".into(), Value::Bool(true));
    profile.insert("tags".into(), json!([SCENARIO_OMEN_NPC_TAG]));
    profile.insert("schedule".into(), json!([]));
    profile.insert("inventory".into(), json!([]));
    Some(Value::Object(profile))
}

/// Полезная нагрузка события знака: что и где увидел отряд. Ни порога, ни
/// счёта, ни списка мест под наблюдением в ней нет.
pub fn scenario_omen_payload(state: &Value, omen: &Value) -> Value {
    let mut payload = Map::new();
    payload.insert("schema_version".into(), json!(SCENARIO_OMEN_EVENT_SCHEMA_VERSION));
    payload.insert("omen_id".into(), Value::String(omen_id(omen)));
    payload.insert("kind".into(), Value::String(clean(omen.get("kind"), 20)));
    payload.insert("location_id".into(), Value::String(scenario_location_id(state)));
    let npc_id = match js::s(omen.get("kind")).as_str() {
        "watcher" => clean(prop(omen.get("npc"), "npc_id"), 120),
        "informant" => attention_config(state).and_then(|config| informant_of(config, omen)).map(|informant| clean(informant.get("npc_id"), 120)).unwrap_or_default(),
        _ => String::new(),
    };
    if !npc_id.is_empty() {
        payload.insert("npc_id".into(), Value::String(npc_id));
    }
    payload.insert("text".into(), Value::String(clean(omen.get("text"), 1_000)));
    Value::Object(payload)
}

/// Текст знаков мира среди событий для ленты; пусто — знаков нет.
pub fn scenario_omen_narration(events: &[Value]) -> String {
    events
        .iter()
        .filter(|event| event_type(event) == Some(SCENARIO_OMEN_EVENT))
        .map(|event| clean(prop(event.get("payload"), "text"), 1_000))
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}
