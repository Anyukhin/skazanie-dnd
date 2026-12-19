//! Запись слова, данного при дворе. Речь без доказательств остаётся
//! разговором. Показания, отказ и принятое извинение имеют источник
//! в журнале. Изменение личного отношения видит только сам герой.

use serde_json::{json, Value};
use sk_core::{hash::sha256_hex, js};
use sk_scenario::protected_npcs::ARES_ID;
use sk_social::court::{present_at_court, reconciliation_id, score, IVARA, PUBLIC_HEARING};
use sk_social::npc_social::{campaign_elapsed_minutes, npc_relationship_event_drafts};

use super::{command_with, event_from, player_actor, Resolve};

fn attitude(r: &mut Resolve<'_>, npc: &str, hero: &str, delta: i64, reason: &str) {
    let change = json!({ "npcId": npc, "heroId": hero, "delta": delta, "reason": reason });
    for draft in npc_relationship_event_drafts(&r.state, &change) {
        let source = command_with(&r.command, "visibility", draft["visibility"].clone());
        r.events.push(event_from(&source, &js::s(draft.get("event_type")), draft.get("payload").cloned(), draft.get("target_ids")));
    }
}

pub(super) fn consequences(r: &mut Resolve<'_>, option: &Value, outcome: &Value, source_id: &str) {
    let npc = js::s(r.command.get("npc_id"));
    if !matches!(npc.as_str(), ARES_ID | IVARA) {
        return;
    }
    let hero = js::s(r.command.get("actor_id"));
    let name = player_actor(&r.state, r.command.get("actor_id"))
        .and_then(|entry| entry["character"].as_str().or_else(|| entry["name"].as_str()))
        .unwrap_or("Герой").to_owned();
    let (id, object, summary) = match (npc.as_str(), option["id"].as_str()) {
        (ARES_ID, Some("refuse-service")) => {
            let key = sha256_hex(hero.as_bytes());
            (format!("fact:astohan-refusal:{}", &key[..32]), "refuse-service",
                format!("{name} заявляет при дворе об отказе от службы Аресу. Это личное решение. Остальные герои отвечают за себя."))
        }
        (ARES_ID, Some("reconcile")) => {
            let Some(id) = reconciliation_id(&r.state, &hero) else { return };
            // Снята одна обида. Извинениями нельзя поднять доверие выше
            // нейтрального или добиться амнистии у стражи.
            let delta = (-score(&r.state, ARES_ID, &hero)).clamp(0, 25);
            attitude(r, ARES_ID, &hero, delta, "court-reconciliation");
            (id, "reconcile", format!("Арес принял извинение. Теперь {name} может говорить с ним мирно. Счёты со стражей остаются в силе."))
        }
        (_, Some("accuse")) if outcome["sets"].as_array().is_some_and(|ids| ids.iter().any(|id| id == PUBLIC_HEARING)) => {
            for (witness, delta) in [(IVARA, 5), (ARES_ID, -5)] {
                if witness == npc || present_at_court(&r.state, witness) {
                    attitude(r, witness, &hero, delta, "court-testimony");
                }
            }
            ("fact:astohan-public-hearing".into(), PUBLIC_HEARING,
                format!("{name} предъявляет двору показания Гедрика и сведения о вырванной странице походного журнала. Обвинение в адрес Ареса принято к открытому разбирательству."))
        }
        _ => return,
    };
    let fact = json!({
        "id": id, "subject_id": npc, "predicate": "lore", "object": object,
        "summary": summary, "visibility": "party", "status": "active",
        "source_event_ids": [source_id], "recorded_at_minutes": js::num(campaign_elapsed_minutes(&r.state)),
    });
    r.events.push(event_from(&r.command, "WorldFactRecorded", Some(json!({ "fact": fact })), Some(&json!([]))));
}
