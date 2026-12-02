//! Тайна хранителя — только по теме реплики (решение владельца Р21,
//! доделка 3.4 плана Асстохана).
//!
//! Модуля JS у этого файла нет: правило появилось уже на Rust. Прежний замок
//! тайны (`social_words::opened_scenario_secret`) открывал хранителю тайну
//! на любую удачную проверку — ту, чью тему назвала реплика, а иначе первую
//! по сценарию: «убеждаю Орена пустить в архив» выдавало улику о печати.
//! Здесь тот же замок с одним условием сверху: тайна открывается, только если
//! реплика касается её темы — основы слов `topic_words` тайны в данных
//! сценария (`sk_scenario::clue_topics`), а не слова модели. Иначе удачная
//! проверка даёт то, о чём просили (ответ собеседника, отношение, подкуп — по
//! прежним правилам), и зацепку одной фразой: «X явно знает больше, чем
//! говорит, — о …» (`lead` тайны). Зацепка называет тему, а не улику: факт
//! тайны в ответ не попадает и `KnowledgeRevealed` не рождается.
//!
//! Граница прежняя: тайна своего места или уже известная миру и входящая в
//! знание собеседника (`npc_known_fact_ids`); авторские правды
//! (`AUTHORED_SCENARIO_TRUTH_FACT_IDS`) свободной проверкой не открываются.
//! Функции `social_words` не меняются: их зовёт этот слой и тесты.

use std::collections::HashSet;

use serde_json::Value;
use sk_core::js;
use sk_scenario::campaign_scenario::scenario_location_id;
use sk_scenario::clue_topics::{scenario_clue_topic, touches_topic};

use crate::common::{array, clean, get, is_str};
use crate::npc_social_check::NPC_SOCIAL_CHECK_SKILLS;
use crate::social_words::{apply_secret_turn, unfound_held_secrets, HeldSecret, SecretTurn, AUTHORED_SCENARIO_TRUTH_FACT_IDS, SECRET_PRESSURE_SKILLS};

/// Навык успешной проверки этого хода у этого собеседника.
fn successful_skill(check: Option<&Value>, npc_id: &str) -> Option<String> {
    let check = check.filter(|check| js::truthy(Some(check)))?;
    (js::is_true(check.get("success")) && is_str(check.get("npc_id"), npc_id)).then(|| js::s(check.get("skill"))).filter(|skill| NPC_SOCIAL_CHECK_SKILLS.contains(&skill.as_str()))
}

/// Факты, которые NPC может произнести сейчас: активные в памяти мира и
/// входящие в его знание — граница `validate_npc_social_command`.
fn tellable_fact_ids(state: &Value, npc_id: &str) -> HashSet<String> {
    let Some(profile) = array(get(get(Some(state), "social"), "npcs")).iter().find(|npc| is_str(npc.get("id"), npc_id)).cloned() else {
        return HashSet::new();
    };
    let known = crate::npc_social::npc_known_fact_ids(state, &profile);
    array(get(get(Some(state), "worldMemory"), "facts"))
        .iter()
        .filter(|fact| is_str(fact.get("status"), "active"))
        .map(|fact| js::s(fact.get("id")))
        .filter(|id| known.contains(id))
        .collect()
}

/// Ненайденная тайна хранителя с её темой из данных сценария.
struct TopicalSecret {
    held: HeldSecret,
    words: Vec<String>,
    lead: String,
    /// Хранитель может её произнести: тайна своего места или уже в его знании.
    tellable: bool,
}

impl TopicalSecret {
    fn authored(&self) -> bool {
        AUTHORED_SCENARIO_TRUTH_FACT_IDS.contains(&self.held.fact_id.as_str())
    }

    fn asked(&self, message: &str) -> bool {
        touches_topic(message, &self.words)
    }
}

fn topical_secrets(state: &Value, npc_id: &str) -> Vec<TopicalSecret> {
    let here = scenario_location_id(state);
    let mut tellable: Option<HashSet<String>> = None;
    unfound_held_secrets(state, npc_id)
        .into_iter()
        .map(|held| {
            let topic = scenario_clue_topic(state, &held.clue_id);
            let own_place = !held.location_id.is_empty() && held.location_id == here;
            let tellable = own_place || tellable.get_or_insert_with(|| tellable_fact_ids(state, npc_id)).contains(&held.fact_id);
            let (words, lead) = topic.map(|topic| (topic.words, topic.lead)).unwrap_or_default();
            TopicalSecret { held, words, lead, tellable }
        })
        .collect()
}

/// Тайна, которую хранитель называет в этом ответе: удачная проверка этого
/// хода у него (Убеждение, Запугивание, Обман или навык из `skills` тайны) и
/// реплика о теме этой тайны. Одна за проверку — первая по сценарию из тех,
/// чью тему называет реплика.
pub fn topic_opened_scenario_secret(state: &Value, npc_id: &str, check: Option<&Value>, message: &str) -> Option<HeldSecret> {
    let skill = successful_skill(check, npc_id)?;
    topical_secrets(state, npc_id)
        .into_iter()
        .filter(|secret| !secret.authored() && secret.tellable)
        .filter(|secret| SECRET_PRESSURE_SKILLS.contains(&skill.as_str()) || secret.held.skills.iter().any(|entry| entry == &skill))
        .find(|secret| secret.asked(message))
        .map(|secret| secret.held)
}

/// Тайны сценария, которые хранитель в этом ответе раскрыть не может: все
/// ненайденные, кроме открытой проверкой по теме ([`topic_opened_scenario_secret`]).
pub fn topic_locked_scenario_secret_fact_ids(state: &Value, npc_id: &str, check: Option<&Value>, message: &str) -> HashSet<String> {
    let opened = topic_opened_scenario_secret(state, npc_id, check, message).map(|secret| secret.fact_id);
    unfound_held_secrets(state, npc_id).into_iter().map(|secret| secret.fact_id).filter(|fact_id| Some(fact_id) != opened.as_ref()).collect()
}

/// Граница правил для `RecordNpcSocialTurn` от контроллера разговора:
/// запертая тайна ([`topic_locked_scenario_secret_fact_ids`]) убирается из
/// `disclosed_fact_ids`, что бы ни написала модель.
pub fn withhold_off_topic_scenario_secrets(conversation: &mut Value, state: &Value, check: Option<&Value>) {
    let npc_id = js::s(conversation.get("npc_id"));
    let message = js::s(conversation.get("player_message"));
    let locked = topic_locked_scenario_secret_fact_ids(state, &npc_id, check, &message);
    if locked.is_empty() {
        return;
    }
    if let Some(ids) = conversation.get_mut("disclosed_fact_ids").and_then(Value::as_array_mut) {
        ids.retain(|id| !locked.contains(&js::s(Some(id))));
    }
}

/// Что сервер добавляет к ответу собеседника по исходу проверки.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TopicTurn {
    /// Прежний исход: тайна по теме, недоговорённое или «ничего не скрывает».
    Secret(SecretTurn),
    /// Удачная проверка не о теме тайны: зацепка «знает больше …».
    Lead { clue_id: String, lead: String },
}

/// Исход удачной проверки для тайн хранителя (Р21):
///
/// - реплика о теме тайны, которую он может назвать, — тайна;
/// - реплика о теме запертой авторской правды или тайны, которой не открывает
///   этот навык, — прежний ответ: удачная Проницательность слышит
///   недоговорённое, нажим ничего не добавляет;
/// - реплика не о тайне — зацепка о первой тайне, которую он может назвать
///   (сперва те, что открывает проверка, затем авторские правды);
/// - тайн нет — удачная Проницательность слышит, что скрывать нечего.
///
/// Провал — `None`. `hides_other` — у собеседника есть иные непрозвучавшие
/// секреты ведущего (не сценария): тогда «ничего не скрывает» не говорится.
pub fn topic_secret_turn(state: &Value, npc_id: &str, check: Option<&Value>, message: &str, hides_other: bool) -> Option<TopicTurn> {
    if let Some(secret) = topic_opened_scenario_secret(state, npc_id, check, message) {
        return Some(TopicTurn::Secret(SecretTurn::Tells(secret)));
    }
    let skill = successful_skill(check, npc_id)?;
    let secrets = topical_secrets(state, npc_id);
    let insight = skill == "insight";
    if let Some(asked) = secrets.iter().find(|secret| secret.asked(message)) {
        return (insight && !asked.held.topic.is_empty()).then(|| TopicTurn::Secret(SecretTurn::Withholds { topic: asked.held.topic.clone() }));
    }
    let lead = secrets
        .iter()
        .filter(|secret| secret.tellable && !secret.lead.is_empty())
        .min_by_key(|secret| secret.authored())
        .map(|secret| TopicTurn::Lead { clue_id: secret.held.clue_id.clone(), lead: secret.lead.clone() });
    if lead.is_some() {
        return lead;
    }
    if !insight {
        return None;
    }
    match secrets.first() {
        Some(secret) if !secret.held.topic.is_empty() => Some(TopicTurn::Secret(SecretTurn::Withholds { topic: secret.held.topic.clone() })),
        Some(_) => None,
        None if hides_other => None,
        None => Some(TopicTurn::Secret(SecretTurn::NothingHidden)),
    }
}

/// Есть ли у собеседника непрозвучавший секрет ведущего вне сценария.
fn hides_other_secrets(state: &Value, npc_id: &str) -> bool {
    let npc = array(get(get(Some(state), "social"), "npcs")).iter().find(|npc| is_str(npc.get("id"), npc_id));
    let known: HashSet<String> = array(get(npc, "known_fact_ids")).iter().map(|id| js::s(Some(id))).collect();
    let memory = get(Some(state), "worldMemory");
    let revealed: HashSet<String> = array(get(memory, "knowledge_revealed")).iter().map(|entry| js::s(entry.get("fact_id"))).collect();
    array(get(memory, "facts")).iter().any(|fact| {
        let id = js::s(fact.get("id"));
        is_str(fact.get("predicate"), "gm_secret") && is_str(fact.get("status"), "active") && known.contains(&id) && !revealed.contains(&id) && !id.starts_with("fact:secret:scenario:")
    })
}

/// Фраза зацепки: «Орен Фаль явно знает больше, чем говорит, — о …».
pub fn lead_line(name: &str, lead: &str) -> String {
    let who = if name.trim().is_empty() { "Собеседник" } else { name.trim() };
    format!("{who} явно знает больше, чем говорит, — {lead}.")
}

/// Эта зацепка уже звучала в разговоре с этим собеседником.
fn lead_already_said(state: &Value, npc_id: &str, line: &str) -> bool {
    array(get(get(Some(state), "social"), "conversations"))
        .iter()
        .any(|entry| is_str(entry.get("npc_id"), npc_id) && js::s(entry.get("npc_reply")).contains(line))
}

/// Ответ собеседника после проверки этого хода: [`topic_secret_turn`] по
/// состоянию `state` и его запись в разговор контроллера. Тайна,
/// недоговорённое и «ничего не скрывает» — прежним `apply_secret_turn`;
/// зацепка — строкой после ответа, один раз на собеседника.
/// `fallback_reply` — ответ собран запасным путём без модели: рассказ
/// хранителя заменяет общую реплику.
pub fn settle_topic_secret_turn(conversation: &mut Value, state: &Value, npc_id: &str, check: Option<&Value>, message: &str, fallback_reply: bool) {
    let Some(turn) = topic_secret_turn(state, npc_id, check, message, hides_other_secrets(state, npc_id)) else {
        return;
    };
    let npc = array(get(get(Some(state), "social"), "npcs")).iter().find(|npc| is_str(npc.get("id"), npc_id));
    let name = clean(get(npc, "name"), 80);
    match turn {
        TopicTurn::Secret(turn) => {
            let skill = check.map(|check| js::s(check.get("skill"))).unwrap_or_default();
            apply_secret_turn(conversation, &turn, &name, &skill, fallback_reply);
        }
        TopicTurn::Lead { lead, .. } => {
            let line = lead_line(&name, &lead);
            let Some(map) = conversation.as_object_mut() else { return };
            let reply = js::s(map.get("npc_reply"));
            if reply.contains(&line) || lead_already_said(state, npc_id, &line) {
                return;
            }
            let joined = if reply.trim().is_empty() { line } else { format!("{}\n{line}", reply.trim_end()) };
            map.insert("npc_reply".into(), Value::String(joined));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lead_line_names_the_holder() {
        assert_eq!(lead_line("Орен Фаль", "о журнале похода на Вулканиса"), "Орен Фаль явно знает больше, чем говорит, — о журнале похода на Вулканиса.");
        assert_eq!(lead_line(" ", "о тайне"), "Собеседник явно знает больше, чем говорит, — о тайне.");
    }
}
