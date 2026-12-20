//! Короткие связи для диалога и рассказа. Права и отбор по теме остаются у вызывающей роли.

use serde_json::{json, Value};

const EDGE_LIMIT: usize = 6;
const SCAN_LIMIT: usize = 32;

/// Принимает только уже доступные роли записи. Пара source + position указывает
/// на исходную строку в переданном срезе, даже если соседние строки отброшены.
pub fn project(facts: &[Value], claims: &[Value]) -> Value {
    let mut edges = Vec::new();
    // Чередуем источники, чтобы длинная подборка фактов не вытеснила все слухи.
    for position in 0..SCAN_LIMIT.min(facts.len().max(claims.len())) {
        for (source, rows) in [("facts", facts), ("claims", claims)] {
            let Some(row) = rows.get(position) else { continue };
            let Some(edge) = edge(row, source, position) else { continue };
            edges.push(edge);
            if edges.len() == EDGE_LIMIT {
                return Value::Array(edges);
            }
        }
    }
    Value::Array(edges)
}

fn edge(row: &Value, source: &str, position: usize) -> Option<Value> {
    if row.get("guarded").is_some_and(|v| v.as_bool() != Some(false))
        || row.get("visibility").is_some_and(|v| !matches!(v.as_str(), Some("public" | "party")))
    {
        return None;
    }
    let kind = match row.get("kind") {
        Some(value) => value.as_str()?,
        None if source == "facts" => "fact",
        None => return None,
    };
    let relation = match kind {
        "rumor" | "belief" => kind,
        "fact" if source == "facts" => {
            if row.get("reported").is_some_and(|v| v.as_bool() != Some(false)) || row["predicate"] == "rumor" {
                "rumor"
            } else if row["predicate"] == "belief" {
                "belief"
            } else {
                "fact"
            }
        }
        _ => return None,
    };
    let summary = prose(&row["summary"], 280)?;
    let mut result = json!({"source": source, "position": position, "relation": relation, "summary": summary});
    if let Some(subject) = prose(&row["subject"], 80) {
        result["subject"] = json!(subject);
    }
    Some(result)
}

// Ведущий может получить subject_id вместо отсутствующего имени. Одиночный
// ключ памяти и технические ссылки внутри фразы не переносим в речь.
// Не обрезаем длинное утверждение: в конце может оказаться опровержение.
fn prose(value: &Value, limit: usize) -> Option<&str> {
    let text = value.as_str()?.trim();
    if text.is_empty() || text.chars().nth(limit).is_some() || text.chars().any(char::is_control) {
        return None;
    }
    let key_char = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-');
    if text.chars().all(key_char)
        || text.split(|c| !key_char(c)).any(|token| {
            let token = token.trim_matches(['.', ':', '-']);
            token.contains([':', '_', '-']) && token.chars().any(|c| c.is_ascii_alphabetic())
        })
    {
        return None;
    }
    Some(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_source_positions_and_uncertainty_without_copying_metadata() {
        let facts = [
            json!({"guarded": true, "summary": "Тайный ход"}),
            json!({"subject": "Переправа", "summary": "Лёд треснул.", "reported": true, "id": "fact:1"}),
            json!({"subject": "loc:mill", "predicate": "rumor", "summary": "Кругом туман."}),
            json!({"summary": "Идёт дождь.", "visibility": "party", "gm_notes": "Секрет"}),
        ];
        let claims = [
            json!({"kind": "belief", "summary": "Будет мороз.", "truth_status": "refuted"}),
            json!({"kind": "rumor", "summary": "Волки близко.", "truth_status": "confirmed"}),
        ];
        assert_eq!(project(&facts, &claims), json!([
            {"source":"claims","position":0,"relation":"belief","summary":"Будет мороз."},
            {"source":"facts","position":1,"relation":"rumor","subject":"Переправа","summary":"Лёд треснул."},
            {"source":"claims","position":1,"relation":"rumor","summary":"Волки близко."},
            {"source":"facts","position":2,"relation":"rumor","summary":"Кругом туман."},
            {"source":"facts","position":3,"relation":"fact","summary":"Идёт дождь."}
        ]));
    }

    #[test]
    fn excludes_closed_malformed_and_technical_entries() {
        let facts = [
            json!({"visibility":"gm_only","summary":"Закрыто."}),
            json!({"visibility":null,"summary":"Без допуска."}),
            json!({"guarded":"false","summary":"Закрыто."}),
            json!({"summary":{"object":"Закрыто."}}),
            json!({"summary":"Спросить у npc:smith."}),
            json!({"id":"fact:1","object":"Запасной текст."}),
            json!({"summary":" "}),
        ];
        let claims = [json!({"summary":"Неизвестно."}), json!({"kind":"fact","summary":"Подмена."})];
        assert_eq!(project(&facts, &claims), json!([]));
        assert_eq!(project(&[], &[]), json!([]));
    }

    #[test]
    fn limits_complete_statements_in_characters_and_preserves_a_claim_slot() {
        let mut facts = vec![json!({"summary":"Я".repeat(281)})];
        facts.extend((0..20).map(|i| json!({"summary":"Я".repeat(280),"subject":format!("Дом {i}")})));
        let claims = [json!({"kind":"rumor","summary":"Слух."})];
        let result = project(&facts, &claims);
        assert_eq!(result.as_array().unwrap().len(), EDGE_LIMIT);
        assert_eq!(result[0]["source"], "claims");
        assert_eq!(result[1]["position"], 1);
        assert_eq!(result[1]["summary"], "Я".repeat(280));
    }
}
