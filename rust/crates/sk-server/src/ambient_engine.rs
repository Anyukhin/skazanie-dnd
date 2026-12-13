//! Отдельный локальный движок для фоновых реплик. Адрес и ключ принадлежат
//! дочернему процессу. Каскад ведущего и его дневная квота здесь недоступны.

use std::{net::Ipv4Addr, path::{Path, PathBuf}, sync::Arc, time::{Duration, SystemTime}};

use axum::{body::{to_bytes, Body}, http::{header, Request}};
use hyper::client::conn::http1;
use hyper_util::rt::TokioIo;
use serde_json::{json, Map, Value};
use sk_infra::usage_ledger::{DurableUsageLedger, ReserveRequest, UsageLedgerOptions};
use tokio::{net::TcpStream, sync::Mutex, time::{sleep, timeout, Instant}};
use uuid::Uuid;

mod process;
#[cfg(windows)]
pub(crate) use process::job_for;
#[cfg(test)]
mod tests;

const MODEL: &str = "inkling-2-mini-ud-q3_k_xl";
// Первый запуск может включать проверку файла и компиляцию CUDA.
const STARTUP: Duration = Duration::from_secs(180);
const INFERENCE: Duration = Duration::from_secs(90);
const IDLE: Duration = Duration::from_secs(180);
const COOLDOWN: Duration = Duration::from_secs(60);

#[derive(Clone)]
pub(crate) enum Source {
    Files { executable: PathBuf, model: PathBuf },
    #[cfg(feature = "test-hooks")]
    Stub(u16),
}

impl Source {
    pub(crate) fn from_env(env: &dyn Fn(&str) -> Option<String>, storage: &Path) -> Option<Self> {
        if let Some(url) = env("DND_AMBIENT_STUB_URL").filter(|s| !s.is_empty()) {
            #[cfg(feature = "test-hooks")]
            {
                crate::test_hooks::assert_hook_storage(env("NODE_ENV").as_deref(), storage, &std::env::temp_dir()).ok()?;
                let address = url.strip_suffix('/').unwrap_or(&url);
                let port = address.strip_prefix("http://127.0.0.1:")?.parse::<u16>().ok()?;
                return (port > 0 && port != 8787).then_some(Self::Stub(port));
            }
            #[cfg(not(feature = "test-hooks"))]
            {
                let _ = (url, storage);
                return None;
            }
        }
        let executable = PathBuf::from(env("DND_AMBIENT_LLAMA_SERVER")?);
        let model = PathBuf::from(env("DND_AMBIENT_GGUF")?);
        let local_file = |path: &Path| {
            #[cfg(windows)]
            if !matches!(path.components().next(), Some(std::path::Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::Disk(_))) {
                return false;
            }
            path.is_absolute() && path.is_file()
        };
        let bin = if cfg!(windows) { "llama-server.exe" } else { "llama-server" };
        if executable.file_name()? != bin || model.extension()? != "gguf" || !local_file(&executable) || !local_file(&model) {
            return None;
        }
        Some(Self::Files { executable, model })
    }
}

#[derive(Clone)]
pub(crate) struct AmbientEngine {
    source: Source,
    ledger: Arc<DurableUsageLedger>,
    session: Arc<Mutex<Session>>,
}

#[derive(Default)]
struct Session {
    running: Option<process::Server>,
    verified: Option<SystemTime>,
    retry_after: Option<Instant>,
    idle_until: Option<Instant>,
}

impl AmbientEngine {
    pub(crate) fn new(config: &crate::Config) -> Option<Self> {
        let source = config.ambient.clone()?;
        let mut options = UsageLedgerOptions::new(config.storage_dir.join("engine/ambient-usage.json"));
        options.daily_token_limit = Some(config.ai_daily_token_limit);
        options.retention_days = Some(1.0);
        Some(Self { source, ledger: Arc::new(DurableUsageLedger::new(options).ok()?), session: Default::default() })
    }

    pub(crate) async fn generate(&self, system: &str, input: Value, keys: &[String]) -> Option<String> {
        if !(1..=4).contains(&keys.len()) {
            return None;
        }
        let mut session = self.session.lock().await;
        if session.retry_after.is_some_and(|at| at > Instant::now()) {
            return None;
        }
        let mut server = session.running.take();
        if server.as_mut().is_none_or(|s| !s.alive()) {
            server = match timeout(STARTUP, process::Server::start(&self.source, &mut session.verified)).await {
                Ok(Some(server)) => Some(server),
                Ok(None) => {
                    eprintln!("[Сказание] Inkling: файл не прошёл проверку либо локальный процесс не запустился");
                    None
                }
                Err(_) => {
                    eprintln!("[Сказание] Inkling: истёк срок загрузки локальной модели");
                    None
                }
            };
        }
        let Some(server) = server else {
            session.retry_after = Some(Instant::now() + COOLDOWN);
            return None;
        };
        let body = request_body(&server.endpoint.alias, system, &input, keys);
        let result = self.completion(&server.endpoint, body).await;
        if result.is_none() {
            session.retry_after = Some(Instant::now() + COOLDOWN);
            return None;
        }
        session.running = Some(server);
        self.arm_idle_timer(&mut session, IDLE);
        result
    }

    // Один таймер на процесс. Слабая ссылка не удерживает движок при остановке.
    fn arm_idle_timer(&self, session: &mut Session, idle: Duration) {
        if session.idle_until.replace(Instant::now() + idle).is_some() {
            return;
        }
        let weak = Arc::downgrade(&self.session);
        tokio::spawn(async move {
            let mut delay = idle;
            loop {
                sleep(delay).await;
                let Some(session) = weak.upgrade() else { break };
                let mut session = session.lock().await;
                let Some(until) = session.idle_until else { break };
                delay = until.saturating_duration_since(Instant::now());
                if delay.is_zero() {
                    session.running = None;
                    session.idle_until = None;
                    break;
                }
            }
        });
    }

    async fn completion(&self, endpoint: &Endpoint, body: Value) -> Option<String> {
        let id = Uuid::new_v4().to_string();
        let request = ReserveRequest {
            request_id: Some(id.clone()),
            estimated_tokens: (body.to_string().chars().count() / 2) as f64 + body["max_tokens"].as_f64()?,
            scope: Some("local".into()),
            role: Some("npc-ambient".into()),
            model: Some(MODEL.into()),
        };
        let ledger = self.ledger.clone();
        tokio::task::spawn_blocking(move || ledger.reserve(&request)).await.ok()?.ok()?;
        let reply = match timeout(INFERENCE, endpoint.send("/v1/chat/completions", Some(body))).await {
            Ok(reply) => reply,
            Err(_) => {
                eprintln!("[Сказание] Inkling: истёк срок генерации реплик");
                None
            }
        };
        let usage = reply.as_ref().and_then(|v| v.get("usage")).filter(|v| v.is_object()).cloned();
        let text = reply.and_then(|v| {
            let choice = &v["choices"][0];
            if choice["finish_reason"] != "stop" {
                return None;
            }
            Some(choice["message"]["content"].as_str()?.to_owned())
        });
        let ledger = self.ledger.clone();
        let accepted = text.is_some();
        if !accepted {
            eprintln!("[Сказание] Inkling: от локального процесса не получен полный ответ");
        }
        tokio::task::spawn_blocking(move || {
            if accepted {
                ledger.settle(&id, usage.as_ref())
            } else {
                ledger.fail(&id, Some("AMBIENT_UNAVAILABLE"), usage.as_ref())
            }
        }).await.ok()?.ok()?;
        text
    }
}

fn request_body(alias: &str, system: &str, input: &Value, keys: &[String]) -> Value {
    let properties: Map<_, _> = keys.iter().map(|k| (k.clone(), json!({"type":"string"}))).collect();
    // Спецтокен проверенного GGUF иначе уводит короткий ответ в рассуждение.
    json!({
        "model": alias, "stream": false, "temperature": 0.35, "max_tokens": 80 * keys.len(),
        "chat_template_kwargs": {"reasoning_effort":"none"}, "logit_bias":{"200008":-100},
        "messages":[{"role":"system","content":system},{"role":"user","content":input.to_string()}],
        "response_format":{"type":"json_schema","json_schema":{"name":"city_lines","strict":true,
            "schema":{"type":"object","properties":properties,"required":keys,"additionalProperties":false}}}
    })
}

struct Endpoint {
    port: u16,
    key: Option<String>,
    alias: String,
}

impl Endpoint {
    // Только прямое соединение с 127.0.0.1, без DNS, системного прокси и редиректов.
    async fn send(&self, path: &'static str, json: Option<Value>) -> Option<Value> {
        let socket = TcpStream::connect((Ipv4Addr::LOCALHOST, self.port)).await.ok()?;
        let (mut client, connection) = http1::handshake(TokioIo::new(socket)).await.ok()?;
        tokio::spawn(connection);
        let mut req = Request::builder().uri(path).header(header::HOST, format!("127.0.0.1:{}", self.port))
            .header(header::CONNECTION, "close");
        if let Some(key) = &self.key {
            req = req.header(header::AUTHORIZATION, format!("Bearer {key}"));
        }
        let request = match json {
            Some(data) => req.method("POST").header(header::CONTENT_TYPE, "application/json").body(Body::from(data.to_string())),
            None => req.body(Body::empty()),
        };
        let response = client.send_request(request.ok()?).await.ok()?;
        if !response.status().is_success() {
            return None;
        }
        let data = to_bytes(Body::new(response.into_body()), 64 * 1024).await.ok()?;
        serde_json::from_slice(&data).ok()
    }
}
