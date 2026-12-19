//! Живой разговор на сервере. Содержимое карточки проверяется до отправки,
//! адресат и ссылки на знания — до антиповтора и записи в журнал.

use super::{arr, clean, get, is_str, lower, path, structurally_valid_social_response, visibility_open, NpcSocialError, R};
use serde_json::{json, Value};
use sk_npc_world::npc_positioning::npc_activity;
use sk_social::npc_social::{dialogue_sources_current, npc_schedule_entry_at};
use std::collections::HashSet;

use super::{conversations, lead_stems, plain_words_str, same_npc, stem_overlap};

pub(super) const VERSION: &str = "npc_controller/social-v14";
pub(super) const PROMPT: &str = include_str!("../../../../../prompts/npc_controller/social_v14.txt");

/// Фильтруем до отбора по теме, включая already_said. Досье повторяет
/// стенограмму и полезно только после её вытеснения из истории.
pub(super) fn current_memory(state: &Value, social: &mut Value, profile: &Value) -> Value {
    let npc_id = profile["id"].as_str().unwrap_or_default();
    let mut profile = profile.clone();
    if let Some(dossier) = profile.get_mut("dossier").and_then(Value::as_array_mut) {
        let ids: HashSet<_> = conversations(social).iter().filter_map(|row| row["id"].as_str()).collect();
        dossier.retain(|row| {
            !row["provenance"]["source_conversation_id"].as_str().is_some_and(|id| ids.contains(id))
                && dialogue_sources_current(state, npc_id, row)
        });
    }
    if let Some(rows) = social.get_mut("conversations").and_then(Value::as_array_mut) {
        rows.retain(|row| !same_npc(row, &profile) || dialogue_sources_current(state, npc_id, row));
    }
    profile
}

/// Уточнение продолжает последнюю беседу этой пары. Ввод игрока остаётся
/// дословным, предыдущий обмен влияет лишь на поиск в доступной памяти.
pub(super) fn follow_up(message: Option<&Value>, previous: Option<&Value>) -> Option<Value> {
    let previous = previous?;
    let message = clean(message, 1_000);
    let words = plain_words_str(&message, 1_000);
    if words.is_empty() || words.len() > 5 || !(message.contains('?') || matches!(words[0].as_str(), "а" | "и" | "почему" | "зачем" | "подробнее" | "продолжай")) {
        return None;
    }
    Some(json!(format!("{} {} {}", message, clean(previous.get("player_message"), 420), clean(previous.get("npc_reply"), 420))))
}

pub(super) fn resolved_promises(social: &Value, profile: &Value, hero: &str, topic: Option<&Value>) -> Value {
    let terms = lead_stems(&clean(topic, 1_000), Some(profile));
    let mut rows: Vec<_> = arr(social.get("promises")).iter()
        .filter(|row| same_npc(row, profile) && row["hero_id"] == hero && matches!(row["status"].as_str(), Some("fulfilled" | "broken" | "cancelled")))
        .collect();
    rows.sort_by_cached_key(|row| {
        let score = stem_overlap(&terms, &lead_stems(&clean(row.get("text"), 500), Some(profile)));
        (score, row["resolved_at_minutes"].as_i64().unwrap_or_default())
    });
    let mut selected: Vec<_> = rows.into_iter().rev().take(4).collect();
    selected.sort_by_key(|row| row["resolved_at_minutes"].as_i64().unwrap_or_default());
    Value::Array(selected.into_iter().map(|row| json!({
        "direction": row["direction"], "text": row["text"], "due_hint": row["due_hint"],
        "status": row["status"], "resolution_reason": row["resolution_reason"]
    })).collect())
}

/// Знать тайну и иметь право рассказать её сейчас — разные условия.
/// Сценарий выбирает улику по авторским словам темы. Только для прочих тайн
/// используем подбор запасного ответа по тексту самой улики.
fn filter_secrets(brief: &mut Value, state: &Value, profile: &Value, check: Option<&Value>) {
    let memory = &state["worldMemory"];
    let hero = brief["context_metadata"]["actor_id"].as_str().unwrap_or_default();
    let known: HashSet<_> = ["knowledge_ledger", "knowledge_revealed"].into_iter()
        .flat_map(|key| arr(memory.get(key)))
        .filter(|entry| !hero.is_empty() && entry["hero_id"] == hero)
        .filter_map(|entry| entry["fact_id"].as_str())
        .collect();
    let mut closed: HashSet<_> = arr(memory.get("facts")).iter()
        .filter(|fact| fact["predicate"] == "gm_secret" && !visibility_open(fact.get("visibility")))
        .filter_map(|fact| fact["id"].as_str())
        .filter(|id| !known.contains(id))
        .collect();
    if closed.is_empty() {
        return;
    }
    let npc_id = profile["id"].as_str().unwrap_or_default();
    let message = brief["player_message"].as_str().unwrap_or_default();
    if let Some(secret) = sk_social::secret_topics::topic_opened_scenario_secret(state, npc_id, check, message) {
        closed.remove(secret.fact_id.as_str());
    } else if check.is_some_and(|check| check["success"] == true && check["npc_id"] == npc_id
        && check["skill"].as_str().is_some_and(|skill| sk_social::social_words::SECRET_PRESSURE_SKILLS.contains(&skill)))
        && arr(brief.get("leads")).iter().any(|lead| lead["kind"] == "self" && lead["match"] == "question")
    {
        let facts = arr(brief.get("speakable_facts"));
        if let Some((id, _)) = super::fallback_secret_answer(profile, brief.get("player_message"), facts, &|_| false) {
            closed.remove(id.as_str());
        }
    }
    if let Some(rows) = brief["speakable_facts"].as_array_mut() {
        rows.retain(|row| !row["id"].as_str().is_some_and(|id| closed.contains(id)));
    }
}

// Проверяем целое слово и падежное окончание. Совпадения начала имени
// недостаточно, чтобы привязать постороннее слово к конкретному жителю.
fn names_person(words: &[String], name: &str) -> bool {
    plain_words_str(name, 160).iter().filter(|part| part.chars().count() >= 3).any(|part| {
        let stem = sk_core::text::replace_first(super::name_ending_re(), part, "");
        words.iter().any(|word| {
            word == part || (stem.chars().count() >= 3 && word.strip_prefix(stem.as_str()).is_some_and(|suffix| {
                matches!(suffix, "а" | "я" | "у" | "ю" | "е" | "ы" | "и" | "ой" | "ей" | "ою" | "ею" | "ом" | "ем" | "ым" | "им" | "ью")
            }))
        })
    })
}

// Берём только знакомое игроку имя из его проекции. Вопрос о двух людях
// и совпадение имён не дают основания выбирать за игрока одного из них.
fn bond_for_question(brief: &Value, state: &Value, profile: &Value) -> Option<Value> {
    let speaker = profile["id"].as_str()?;
    let hero = brief["context_metadata"]["actor_id"].as_str().filter(|id| !id.is_empty())?;
    let question = brief["player_message"].as_str()?;
    let mut words = plain_words_str(question, 1_000);
    if words.is_empty() {
        return None;
    }
    if words.len() <= 5 && words.iter().any(|word| matches!(word.as_str(), "он" | "она" | "ее" | "ему" | "ей" | "его" | "ней" | "нем" | "ним" | "него" | "нее")) {
        if let Some(last) = arr(brief.get("recent_conversation")).last() {
            words.extend(plain_words_str(last["player_message"].as_str().unwrap_or_default(), 420));
            words.extend(plain_words_str(last["npc_reply"].as_str().unwrap_or_default(), 420));
        }
    }
    let viewer = json!({"playerId":hero, "isPartyMember":true});
    let visible = sk_social::npc_social::npc_social_for_viewer_in(&state["social"], &viewer, state);
    let mut matches = arr(visible.get("npcs")).iter()
        .filter(|npc| npc["available"] != false && npc["id"] != speaker)
        .filter(|npc| npc["name"].as_str().is_some_and(|name| names_person(&words, name)));
    let target = matches.next()?;
    if matches.next().is_some() {
        return None;
    }
    let bond = super::npc_bond(state, speaker, target["id"].as_str()?)?;
    let mut card = json!({"name":target["name"]});
    for field in ["baseline", "attitude", "emotion"] {
        if let Some(value) = bond[field].as_str().filter(|value| !value.is_empty()) {
            card[field] = json!(value);
        }
    }
    (card.as_object()?.len() > 1).then_some(card)
}

pub(super) fn prepare(brief: &mut Value, state: &Value, profile: &Value, position: Option<&Value>, check: Option<&Value>) {
    filter_secrets(brief, state, profile, check);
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
    let claims = arr(path(Some(state), &["worldMemory", "epistemic_claims"]));
    if let Some(rows) = brief["speakable_claims"].as_array_mut() {
        for row in rows {
            if claims.iter().any(|claim| claim["id"] == row["id"] && !visibility_open(claim.get("visibility"))) {
                row["guarded"] = json!(true);
            }
        }
    }
    let mut edges = crate::grounded_knowledge::project(arr(brief.get("speakable_facts")), arr(brief.get("speakable_claims")));
    for edge in edges.as_array_mut().into_iter().flatten().filter_map(Value::as_object_mut) {
        edge.shift_remove("summary");
    }
    brief["knowledge_edges"] = edges;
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
    brief["personality"] = super::personality::for_dialogue(brief, state);
    if let Some(bond) = bond_for_question(brief, state, profile) {
        brief["npc_bond"] = bond;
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
    for (records, offered) in [("facts", "speakable_facts"), ("epistemic_claims", "speakable_claims")] {
        for fact in arr(path(Some(state), &["worldMemory", records])) {
            if visibility_open(fact.get("visibility")) || arr(brief.get(offered)).iter().any(|known| known["id"] == fact["id"]) {
                continue;
            }
            let hidden = |key| {
                let term = lower(&clean(get(Some(fact), key), 1_000));
                let term = term.trim_end_matches(['.', '!', '?']);
                term.chars().count() >= 8 && reply.contains(term)
            };
            if hidden("summary") || hidden("id") || (records == "epistemic_claims" && hidden("claim")) || (is_str(fact.get("predicate"), "gm_secret") && hidden("object")) {
                return Err(invalid());
            }
        }
    }
    // Действия, отношение и обязательства героя решает сервер после ответа.
    // Договорённость в речи останется в памяти без выдачи награды или задания.
    result["relationship_delta"] = json!(0);
    result["promise"] = Value::Null;
    Ok(())
}

/// Ссылка даёт серверное событие раскрытия. Сверяем её с окончательной
/// репликой после вырезания повторов. Свободный пересказ без общих слов
/// остаётся в разговоре, но сам по себе не открывает запись в журнале.
pub(super) fn retain_supported(ids: &mut Vec<String>, rows: &[Value], reply: &str) {
    if ids.is_empty() {
        return;
    }
    let words = lead_stems(reply, None);
    ids.retain(|id| {
        let Some(row) = rows.iter().find(|row| row["id"].as_str() == Some(id.as_str())) else { return false };
        let summary = clean(row.get("summary").filter(|s| s.as_str().is_some_and(|s| !s.is_empty())).or_else(|| row.get("claim")).or_else(|| row.get("object")), 1_000);
        !summary.is_empty() && (lower(reply).contains(&lower(&summary)) || stem_overlap(&words, &lead_stems(&summary, None)) > 0)
    });
}
