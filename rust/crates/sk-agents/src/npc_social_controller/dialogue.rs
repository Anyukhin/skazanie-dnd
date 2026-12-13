//! Живой разговор на сервере. Содержимое карточки проверяется до отправки,
//! адресат и ссылки на знания — до антиповтора и записи в журнал.

use super::{arr, clean, get, is_str, lower, path, structurally_valid_social_response, visibility_open, NpcSocialError, R};
use serde_json::{json, Value};
use sk_npc_world::npc_positioning::npc_activity;
use sk_social::npc_social::npc_schedule_entry_at;

pub(super) const VERSION: &str = "npc_controller/social-v10";
pub(super) const PROMPT: &str = include_str!("../../../../../prompts/npc_controller/social_v10.txt");

pub(super) fn prepare(brief: &mut Value, state: &Value, profile: &Value, position: Option<&Value>) {
    // Цели отряда, находки и пространственная память игрока не равны
    // знаниям собеседника. Профиль героя не заменяет рассказанное им лично.
    if let Some(fields) = brief.as_object_mut() {
        for key in ["campaign_premise", "table_knows", "others_said"] {
            fields.shift_remove(key);
        }
    }
    if let Some(scene) = brief["scene"].as_object_mut() {
        scene.shift_remove("spatial_context");
    }
    if let Some(card) = brief.get_mut("speaking_hero").and_then(Value::as_object_mut) {
        card.retain(|key, _| matches!(key.as_str(), "name" | "species" | "class"));
    }
    if let Some(leads) = brief["leads"].as_array_mut() {
        for lead in leads.iter_mut().filter_map(Value::as_object_mut) {
            // «О чём тайна» и личные передвижения хранителя за сценой закрыты.
            lead.shift_remove("about");
            if lead.get("kind").and_then(Value::as_str) == Some("person") {
                lead.shift_remove("where");
            }
        }
    }
    if let Some(activity) = npc_activity(profile) {
        brief["npc"]["activity"] = activity;
    }
    if let Some(entry) = npc_schedule_entry_at(profile, state).filter(|entry| visibility_open(entry.get("visibility"))) {
        let task = clean(entry.get("summary"), 240);
        if !task.is_empty() {
            brief["npc"]["schedule"] = json!(task);
        }
    }
    if let Some(position) = position {
        brief["established_position"] = position.clone();
    }
}

/// Модель может сослаться только на запись, которую ей действительно передали.
/// Проверяем уже первый ответ, чтобы закрытая строка не ушла обратно при повторе.
pub(super) fn validate(result: &mut Value, brief: &Value, state: &Value, question_only: bool) -> R<()> {
    let invalid = || NpcSocialError::error("NPC_DIALOGUE_INVALID");
    if !structurally_valid_social_response(result) || result["npc_id"] != brief["npc"]["id"] {
        return Err(invalid());
    }
    for (field, offered) in [("disclosed_fact_ids", "speakable_facts"), ("disclosed_claim_ids", "speakable_claims")] {
        let allowed = |id: &Value| arr(brief.get(offered)).iter().any(|entry| &entry["id"] == id);
        if let Some(ids) = result.get_mut(field).and_then(Value::as_array_mut) {
            // Вопрос ведущему не является заявкой на поступок. Неверные
            // ссылки отбрасываем отдельно от ответа, сам текст проверяем ниже.
            if question_only {
                ids.retain(allowed);
            } else if !ids.iter().all(allowed) {
                return Err(invalid());
            }
        }
    }
    let reply = lower(&clean(result.get("reply"), 1_000));
    if reply.contains("untrusted_data") || reply.contains("prompt_id:") || reply.contains("disclosed_fact_ids") {
        return Err(invalid());
    }
    // Личное знание, разрешённое этому собеседнику, получит видимость
    // specific_player при нормализации. Чужой секрет нельзя даже процитировать.
    for fact in arr(path(Some(state), &["worldMemory", "facts"])) {
        if visibility_open(fact.get("visibility")) || arr(brief.get("speakable_facts")).iter().any(|known| known["id"] == fact["id"]) {
            continue;
        }
        let hidden = |key| {
            let term = lower(&clean(get(Some(fact), key), 1_000));
            let term = term.trim_end_matches(['.', '!', '?']);
            term.chars().count() >= 8 && reply.contains(term)
        };
        if hidden("summary") || hidden("id") || (is_str(fact.get("predicate"), "gm_secret") && hidden("object")) {
            return Err(invalid());
        }
    }
    // Действия, отношение и обязательства героя решает сервер после ответа.
    // Договорённость в речи останется в памяти без выдачи награды или задания.
    result["relationship_delta"] = json!(0);
    result["promise"] = Value::Null;
    Ok(())
}
