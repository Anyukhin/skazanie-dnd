//! PHB 2014, «Изменение памяти». Затрагивает только личную версию одного
//! подтверждённого обмена репликами. События без времени не датируем задним числом.
use crate::command::rules::rule_ids;
use crate::core::{command_with, command_with_rules, event_from, target_for};
use crate::geometry::stormberg::residents;
use crate::pause::{rule, Halt};
use crate::world_clock::world_time_seconds;
use serde_json::{json, Value};
use sk_core::{game, js, Event};
use sk_social::npc_social::{dialogue_sources_current, npc_social_for_viewer_in};

const WORLD: &str = "WorldConversationRecorded";
const SOCIAL: &str = "NpcConversationRecorded";

fn rows(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

pub fn private_event(event: &Value) -> bool {
    matches!(
        event["event_type"].as_str(),
        Some(
            WORLD
                | "MemoryDescriptionStarted"
                | "MemoryDescriptionEnded"
                | "MemoryModified"
                | "MemoryRestored"
        )
    )
}

/// У городского жителя нет боевого листа. Для разговора вне боя используется
/// обычный обыватель PHB, без владения спасброском Мудрости.
pub(crate) fn resident(
    state: &Value,
    actor: &str,
    id: &str,
    spell: &Value,
    feet: f64,
) -> Option<Value> {
    if !matches!(
        spell["id"].as_str(),
        Some("modify-memory" | "greater-restoration" | "remove-curse")
    ) || !game::uses_2014(state)
        || game::combat_active(state)
        || game::find_actor(state, id).is_some()
    {
        return None;
    }
    let person = residents::spell_target(state, actor, id, feet)?;
    Some(
        json!({"id":id,"name":person.name,"abilities":{"wis":10},"hp":4,"maxHp":4,"alive":true,"creatureType":"humanoid"}),
    )
}

fn min_slot(now: f64, entry: &Value) -> Option<i64> {
    let minute = entry["recorded_at_minutes"].as_f64()?;
    // Одна реплика и ответ составляют один атомарный эпизод. Ни произвольного
    // диапазона, ни даты из команды игрока здесь нет.
    let seconds = entry
        .get("duration_seconds")
        .map_or(Some(0), Value::as_u64)?;
    let age = now - (minute * 60.).round();
    if minute < 0. || seconds > 600 || !(0. ..=604800.).contains(&age) {
        return None;
    }
    Some(if age <= 86400. { 5 } else { 6 })
}

/// Выбор и проверка заявки используют один и тот же набор разрешённых записей.
pub fn choices(state: &Value, actor: &str) -> Vec<Value> {
    if actor.is_empty() || !game::uses_2014(state) || game::player_actor(state, actor).is_none() {
        return vec![];
    }
    let mut result = vec![];
    let now = world_time_seconds(state);
    let social = if rows(&state["social"]["conversations"])
        .iter()
        .any(|entry| entry["hero_id"] == actor && entry.get("recorded_at_minutes").is_some())
    {
        npc_social_for_viewer_in(
            &state["social"],
            &json!({"playerId":actor,"isPartyMember":true,"isAdmin":false}),
            state,
        )
    } else {
        Value::Null
    };
    for (kind, entries) in [
        (SOCIAL, &social["conversations"]),
        (WORLD, &state["worldConversations"]),
    ] {
        for entry in rows(entries)
            .iter()
            .rev()
            .filter(|entry| entry["hero_id"] == actor)
        {
            let Some(slot) = min_slot(now, entry) else {
                continue;
            };
            let Some(id) = entry["npc_id"]
                .as_str()
                .filter(|s| !s.is_empty() && *s != actor)
            else {
                continue;
            };
            if entry["subjective_recollection"] == true
                || !entry["id"].as_str().is_some_and(|s| !s.is_empty())
                || game::player_actor(state, id).is_some()
                || !matches!(
                    entry["visibility"].as_str(),
                    Some("party" | "specific_player")
                )
                || !dialogue_sources_current(state, id, entry)
            {
                continue;
            }
            let name = if kind == WORLD {
                if game::combat_active(state) || entry["visibility"] != "specific_player" {
                    continue;
                }
                let feet = if game::has_condition(state, actor, "metamagic-distant") {
                    60.
                } else {
                    30.
                };
                let Some(person) = residents::spell_target(state, actor, id, feet) else {
                    continue;
                };
                person.name.as_str()
            } else {
                let Some(npc) = rows(&social["npcs"]).iter().find(|npc| npc["id"] == id) else {
                    continue;
                };
                npc["name"].as_str().unwrap_or(id)
            };
            let summary = entry["player_message"]
                .as_str()
                .unwrap_or_default()
                .chars()
                .take(120)
                .collect::<String>();
            result.push(
                json!({"target_id":id,"target_name":name,"event_id":entry["id"],"source_kind":kind,
            "source_minutes":entry["recorded_at_minutes"],"summary":summary,"min_slot_level":slot}),
            );
        }
    }
    result
}

pub(crate) fn description(state: &Value, command: &Value, slot: i64) -> Result<Value, Halt> {
    let invalid = || {
        rule(
            "Выберите одну доступную беседу за последние сутки или за неделю для ячейки 6-го круга",
            "INVALID_SPELL_MEMORY",
        )
    };
    let actor = js::s(command.get("actor_id"));
    let target = target_for(command);
    if !matches!(slot, 5 | 6) || rows(&command["target_ids"]).iter().any(|id| id != &target) {
        return Err(invalid());
    }
    let mut valid = choices(state, &actor)
        .into_iter()
        .filter(|row| row["target_id"] == target && row["event_id"] == command["memory_event_id"]);
    let entry = valid.next().ok_or_else(invalid)?;
    if valid.next().is_some()
        || entry["min_slot_level"]
            .as_i64()
            .is_none_or(|needed| needed > slot)
    {
        return Err(invalid());
    }
    let mode = &command["memory_mode"];
    let text = command["memory_text"].as_str().unwrap_or_default().trim();
    if !matches!(mode.as_str(),Some("erase"|"recall") if text.is_empty())
        && !matches!(mode.as_str(),Some("alter"|"replace") if !text.is_empty() && text.chars().count()<=500 && !text.chars().any(char::is_control))
    {
        return Err(rule(
            "Для замены или уточнения опишите одну сцену длиной до 500 знаков",
            "INVALID_MEMORY_DESCRIPTION",
        ));
    }
    Ok(
        json!({"target_id":target,"actor_id":actor,"source_kind":entry["source_kind"],"event_id":entry["event_id"],
        "source_minutes":entry["source_minutes"],"mode":mode,"text":text}),
    )
}

fn private(command: &Value, kind: &str, payload: Value, target: &Value) -> Value {
    let source = command_with(
        &command_with_rules(command, &[rule_ids::CONDITIONS]),
        "visibility",
        json!("gm_only"),
    );
    event_from(
        &source,
        kind,
        Some(js::spread(
            &payload,
            json!({"schema_version":1,"spell_id":"modify-memory"}),
        )),
        Some(&json!([target])),
    )
}

fn end(command: &Value, effect: &Value, actor: &Value, reason: &str) -> Value {
    let source = command_with(
        &command_with_rules(command, &[rule_ids::CONCENTRATION]),
        "actor_id",
        actor.clone(),
    );
    event_from(
        &source,
        "ConcentrationEnded",
        Some(json!({"effect_id":effect,"reason":reason})),
        Some(&json!([actor])),
    )
}

pub(crate) fn begin(
    state: &Value,
    command: &Value,
    effect: &str,
    target: &Value,
) -> Result<Vec<Value>, Halt> {
    let mut memory = description(state, command, js::safe_int(command.get("slot_level"), 5))?;
    let actor = &command["actor_id"];
    let id = &target["id"];
    let source = command_with_rules(command, &[rule_ids::CONDITIONS]);
    let mut events = vec![];
    for condition in ["charmed", "incapacitated"] {
        events.push(event_from(
            &source,
            "ConditionAdded",
            Some(json!({"condition":condition,"duration":"concentration",
            "source_actor":actor,"effect_id":effect,"spell_id":"modify-memory"})),
            Some(&json!([id])),
        ));
    }
    memory["effect_id"] = json!(effect);
    let speaker = actor.as_str().unwrap_or_default();
    // У уличного жителя нет отдельной клетки. Расстояние, этаж и стены уже
    // проверены в residents::spell_target. Эффекты на месте разговора проверяем
    // в клетке героя, не меняя положение цели для других заклинаний.
    let listener = (memory["source_kind"] == WORLD)
        .then(|| game::actor_position(state, speaker))
        .flatten()
        .map(|at| js::spread(target, json!({"x":at.x,"y":at.y})));
    let understood =
        super::languages::understands_speech(state, speaker, listener.as_ref().unwrap_or(target))
            && !game::has_condition(state, &game::actor_id(target), "unconscious");
    if !understood {
        events.push(end(command, &memory["effect_id"], actor, "language"));
    } else if game::combat_active(state) {
        // В бою отводим по одному раунду на каждые 50 знаков речи.
        let length = memory["text"].as_str().unwrap_or_default().chars().count();
        let rounds = length.div_ceil(50).clamp(1, 10) as i64;
        memory["finish_round"] = json!(game::combat_round(state) + rounds);
        memory["deadline_seconds"] = json!(world_time_seconds(state) + 60.);
        events.push(private(
            command,
            "MemoryDescriptionStarted",
            json!({"memory":memory}),
            id,
        ));
    } else {
        // Законченное описание произнесено, заклинатель отпускает концентрацию.
        events.push(end(
            command,
            &memory["effect_id"],
            actor,
            "description-complete",
        ));
        events.push(private(
            command,
            "MemoryModified",
            json!({"memory":memory}),
            id,
        ));
    }
    Ok(events)
}

pub(crate) fn interruptions(
    state: &Value,
    after: &Value,
    command: &Value,
    events: &[Value],
) -> Vec<Value> {
    let mut extra = vec![];
    for memory in rows(&state["memoryInProgress"]) {
        let actor = &memory["actor_id"];
        let target = &memory["target_id"];
        let effect = &memory["effect_id"];
        let caster = actor.as_str().unwrap_or_default();
        let id = target.as_str().unwrap_or_default();
        let focused = game::mechanics(after)["concentration"][caster]["effect_id"] == *effect;
        let charmed = game::conditions(after, id)
            .iter()
            .any(|row| row["id"] == "charmed" && row["effect_id"] == *effect);
        let hit = events.iter().any(|e| {
            let p = &e["payload"];
            let targets = rows(&e["target_ids"]).contains(target);
            match e["event_type"].as_str() {
                Some("SpellCast") => targets,
                Some("DamageApplied" | "NpcHarmed") => {
                    (targets || p["npc_id"] == *target)
                        && (js::safe_int(p.get("applied_amount"), 0) > 0
                            || js::safe_int(p.get("temporary_hp_absorbed"), 0) > 0)
                }
                _ => false,
            }
        });
        let finish = events
            .iter()
            .any(|e| e["event_type"] == "TurnStarted" && rows(&e["target_ids"]).contains(actor))
            && game::combat_round(after) >= js::safe_int(memory.get("finish_round"), i64::MAX);
        let context = crate::combat::monsters::npc_damage_context(after, id);
        let understood = game::find_actor(&context, id)
            .is_some_and(|person| super::languages::understands_speech(&context, caster, person))
            && !game::has_condition(after, id, "unconscious");
        let lost = hit
            || !focused
            || !charmed
            || !understood
            || !game::combat_active(after)
            || world_time_seconds(after) > js::number(memory.get("deadline_seconds"));
        if !lost && !finish {
            continue;
        }
        let reason = if lost {
            "description-interrupted"
        } else {
            "description-complete"
        };
        if focused {
            extra.push(end(command, effect, actor, reason));
        }
        extra.push(private(
            command,
            "MemoryDescriptionEnded",
            json!({"effect_id":effect,"reason":reason}),
            target,
        ));
        if !lost {
            extra.push(private(
                command,
                "MemoryModified",
                json!({"memory":memory}),
                target,
            ));
        }
    }
    extra
}

pub(crate) fn changed(state: &Value, target: &str) -> bool {
    rows(&state["modifiedMemories"])
        .iter()
        .any(|row| row["target_id"] == target)
}

pub(crate) fn restored(command: &Value, target: &str) -> Value {
    private(
        command,
        "MemoryRestored",
        json!({"target_id":target,"restored_by":command["spell_id"]}),
        &json!(target),
    )
}

pub(crate) fn apply(state: &mut Value, event: &Event) {
    let p = &event.payload;
    if p["schema_version"] != 1 {
        return;
    }
    let memory = &p["memory"];
    match event.event_type.as_str() {
        WORLD => {
            let row = &p["conversation"];
            if !row["id"].is_string() || row["visibility"] != "specific_player" {
                return;
            }
            let old = rows(&state["worldConversations"]);
            if old.iter().any(|entry| entry["id"] == row["id"]) {
                return;
            }
            // Сохраняем источники действующих чар независимо от давности.
            // Остальные старые разговоры по-прежнему доступны в журнале.
            let overflow = (old.len() + 1).saturating_sub(500);
            let mut retained = 0;
            let pinned: std::collections::HashSet<_> = rows(&state["modifiedMemories"])
                .iter()
                .filter(|change| overflow > 0 && change["source_kind"] == WORLD)
                .filter_map(|change| change["event_id"].as_str().map(str::to_owned))
                .collect();
            let list = js::array_mut(state, "worldConversations");
            if overflow > 0 {
                list.retain(|entry| {
                    retained += 1;
                    retained > overflow
                        || entry["id"].as_str().is_some_and(|id| pinned.contains(id))
                });
            }
            list.push(row.clone());
        }
        "MemoryDescriptionStarted" => {
            let list = js::array_mut(state, "memoryInProgress");
            list.retain(|row| row["effect_id"] != memory["effect_id"]);
            list.push(memory.clone());
        }
        "MemoryDescriptionEnded" => js::array_mut(state, "memoryInProgress")
            .retain(|row| row["effect_id"] != p["effect_id"]),
        "MemoryModified" => {
            let list = js::array_mut(state, "modifiedMemories");
            list.retain(|row| {
                row["target_id"] != memory["target_id"]
                    || row["source_kind"] != memory["source_kind"]
                    || row["event_id"] != memory["event_id"]
            });
            list.push(memory.clone());
        }
        "MemoryRestored" => js::array_mut(state, "modifiedMemories")
            .retain(|row| row["target_id"] != p["target_id"]),
        _ => {}
    }
}

/// Не даём прямому пересказу внушённой версии стать самостоятельным источником
/// знаний. Любые другие факты и беседы того же собеседника остаются на месте.
pub fn is_recollection(state: &Value, conversation: &Value) -> bool {
    let changes = rows(&state["modifiedMemories"]);
    if changes.is_empty() {
        return false;
    }
    let message = js::s(conversation.get("player_message")).to_lowercase();
    let reply = js::s(conversation.get("npc_reply")).to_lowercase();
    changes.iter().any(|change| {
        if change["target_id"] != conversation["npc_id"]
            || change["actor_id"] != conversation["hero_id"]
            || change["source_kind"] != SOCIAL
        {
            return false;
        }
        let text = js::s(change.get("text")).to_lowercase();
        asks_to_recall(&message) || (!text.is_empty() && reply.contains(&text))
    })
}

pub fn asks_to_recall(message: &str) -> bool {
    let query = message.to_lowercase();
    [
        "помни",
        "помню",
        "помнят",
        "напомн",
        "вспомн",
        "памят",
        "забыл",
        "что было",
        "о чём говорили",
    ]
    .iter()
    .any(|term| query.contains(term))
}
