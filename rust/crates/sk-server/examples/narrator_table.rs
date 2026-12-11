//! Замер одного и того же видимого исхода на разных версиях Рассказчика.
//! Доступен только через локальный стенд с учётом бюджета. Реальный ключ
//! и адрес облака в этот процесс не передаются.

use std::io::{self, BufRead};
use std::sync::Arc;

use serde_json::{json, Value};
use sk_agents::narrator::{Narrator, NarratorConfig, RenderOptions};
use sk_agents_base::llm_client::{RouterAiClient, RouterAiClientConfig};
use sk_infra::usage_ledger::{DurableUsageLedger, MeteredLLMClient, UsageLedgerOptions};
use sk_narration_base::campaign_ai_context::run_with_campaign_ai_settings;
use sk_narration_base::model_style_profiles::reasoning_profile_for;
use sk_tactics::security::build_narration_brief;

fn main() {
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().expect("среда стенда");
    let dir = tempfile::tempdir().expect("временная кампания");
    let ledger = Arc::new(DurableUsageLedger::new(UsageLedgerOptions::new(dir.path().join("usage.json"))).expect("журнал расхода"));
    let port: u16 = std::env::var("STAND_PORT").expect("порт стенда").parse().expect("порт");
    assert!(port > 0 && port != 8787);
    let key = std::env::var("STAND_TOKEN").expect("токен стенда");
    assert!(uuid::Uuid::parse_str(&key).is_ok());
    let model = std::env::var("DND_AI_MODEL").expect("игровая модель");
    let client = RouterAiClient::with_env(RouterAiClientConfig {
        api_key: Some(key),
        model: Some(model.clone()),
        base_url: Some(format!("http://127.0.0.1:{port}/api/v1")),
        max_tokens: Some(std::env::var("DND_AI_MAX_TOKENS").unwrap().parse().unwrap()),
        timeout_ms: Some(std::env::var("DND_AI_MODEL_TIMEOUT_MS").unwrap().parse().unwrap()),
        reasoning: reasoning_profile_for(Some(&model)),
        ..RouterAiClientConfig::default()
    }, |_| None).expect("клиент стенда");
    let client = Arc::new(MeteredLLMClient::new(client, ledger));
    let settings = json!({ "model": model, "narratorStyle": "neutral", "reasoningLevel": "auto" });
    for raw in io::stdin().lock().lines() {
        let case: Value = serde_json::from_str(&raw.unwrap()).expect("сцена");
        let brief = build_narration_brief(Some(&case["brief"])).expect("видимый исход");
        let options = RenderOptions { recent_narrations: case["recent"].clone(), ..RenderOptions::default() };
        // Реплики соседних случаев не переносятся между независимыми сценами.
        let narrator = Narrator::new(NarratorConfig::with_client(client.clone(), "RouterAiClient")).with_living_voice();
        let reply = run_with_campaign_ai_settings(Some(&settings), || runtime.block_on(narrator.render(&brief, options))).expect("реплика");
        let checked = &reply["verification"];
        println!("{}", json!({
            "id":case["id"], "version":reply["prompt_version"], "text":reply["narration"],
            "provider":reply["provider"], "usage":reply["token_usage"], "valid":checked["valid"],
            "error":checked["provider_error"], "violations":checked["violations"],
            "repaired":checked["repaired_after"], "rejected":checked["repaired_from"]
        }));
    }
}
