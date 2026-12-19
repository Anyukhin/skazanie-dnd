use super::*;
use axum::{routing::post, Json, Router};

fn temporary() -> tempfile::TempDir {
    tempfile::Builder::new().prefix("skazanie-ambient-").tempdir().unwrap()
}

fn engine(dir: &Path, source: Source) -> AmbientEngine {
    let mut config = crate::Config::for_tests(dir);
    config.ambient = Some(source);
    std::fs::create_dir_all(config.storage_dir.join("engine")).unwrap();
    AmbientEngine::new(&config).unwrap()
}

#[test]
fn no_network_source_and_no_unscoped_stub() {
    let dir = temporary();
    let source = |url: &str, mode: &str, storage: &Path| Source::from_env(&|key| match key {
        "NODE_ENV" => Some(mode.into()),
        "DND_AMBIENT_STUB_URL" => Some(url.into()),
        _ => None,
    }, storage);
    let valid = "http://127.0.0.1:19001/";
    assert!(matches!(source(valid, "test", dir.path()), Some(Source::Stub(19001))));
    assert!(source(valid, "production", dir.path()).is_none());
    assert!(source(valid, "test", &dir.path().join("nested")).is_none());
    for bad in ["http://localhost:19191", "https://127.0.0.1:1234", "http://10.0.0.1:80", "http://127.0.0.1:1@host", "http://127.0.0.1:8787", "http://127.0.0.1:19001/path"] {
        assert!(source(bad, "test", dir.path()).is_none());
    }
    assert!(Source::from_env(&|_| None, dir.path()).is_none());
    assert!(Source::from_env(&|_| Some(dir.path().join("missing").display().to_string()), dir.path()).is_none());
}

#[tokio::test]
async fn rejects_unverified_model_before_start() {
    let dir = temporary();
    let model = dir.path().join("bad.gguf");
    std::fs::write(&model, b"GGUF").unwrap();
    let engine = engine(dir.path(), Source::Files { executable: dir.path().join("missing"), model });
    assert!(engine.generate("", json!({}), &["n1".into()]).await.is_none());
    let session = engine.session.lock().await;
    assert!(session.running.is_none() && session.verified.is_none());
    assert!(!engine.ledger.storage_file().exists());
}

#[tokio::test]
async fn local_schema_usage() {
    let dir = temporary();
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let engine = engine(dir.path(), Source::Stub(listener.local_addr().unwrap().port()));
    assert!(engine.session.lock().await.running.is_none());
    let app = Router::new().route("/v1/chat/completions", post(|Json(body): Json<Value>| async move {
        assert_eq!(body["logit_bias"]["200008"], -100);
        assert_eq!(body["chat_template_kwargs"]["reasoning_effort"], "none");
        assert_eq!(body["temperature"], 0.35);
        assert_eq!(body["max_tokens"], 160);
        assert_eq!(body["response_format"]["json_schema"]["schema"]["required"], json!(["n1", "n2"]));
        Json(json!({"choices":[{"finish_reason":"stop","message":{"content":"{}"}}],
            "usage":{"prompt_tokens":12,"completion_tokens":9,"total_tokens":21}}))
    }));
    let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let text = engine.generate("Закрытый тестовый текст", json!({}), &["n1".into(), "n2".into()]).await;
    assert_eq!(text.as_deref(), Some("{}"));
    let ledger = std::fs::read_to_string(engine.ledger.storage_file()).unwrap();
    assert!(!ledger.contains("Закрытый тестовый текст"));
    let ledger: Value = serde_json::from_str(&ledger).unwrap();
    let entry = ledger["requests"].as_object().unwrap().values().next().unwrap();
    assert_eq!(entry["total_tokens"], 21);
    assert_eq!(entry["provider_cost"], 0);
    assert!(!engine.ledger.storage_file().with_file_name("llm-usage.json").exists());
    assert!(engine.session.lock().await.running.is_some());
    task.abort();
}

#[test]
fn hash_stops_on_cancellation() {
    let mut bytes = std::io::Read::take(std::io::repeat(0), 8 * 1024 * 1024);
    let checks = std::cell::Cell::new(0);
    assert!(process::digest(&mut bytes, || checks.replace(checks.get() + 1) > 0).is_none());
    assert_eq!(bytes.limit(), 7 * 1024 * 1024);
}

#[tokio::test]
async fn truncated_reply_is_rejected_but_usage_is_counted() {
    let dir = temporary();
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let engine = engine(dir.path(), Source::Stub(listener.local_addr().unwrap().port()));
    let app = Router::new().route("/v1/chat/completions", post(|| async {
        Json(json!({"choices":[{"finish_reason":"length","message":{"content":"{}"}}],
            "usage":{"prompt_tokens":12,"completion_tokens":80}}))
    }));
    let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    assert!(engine.generate("", json!({}), &["n1".into()]).await.is_none());
    let ledger: Value = serde_json::from_slice(&std::fs::read(engine.ledger.storage_file()).unwrap()).unwrap();
    let entry = ledger["requests"].as_object().unwrap().values().next().unwrap();
    assert_eq!(entry["total_tokens"], 92);
    assert!(engine.session.lock().await.running.is_none());
    task.abort();
}

#[tokio::test]
async fn idle_unloads_owned_child_only() {
    // Дочерняя копия теста заменяет процесс llama-server без скачивания весов.
    if let Ok(port) = std::env::var("SK_AMBIENT_TEST_CHILD_PORT") {
        let _listener = std::net::TcpListener::bind(("127.0.0.1", port.parse::<u16>().unwrap())).unwrap();
        sleep(Duration::from_secs(30)).await;
        return;
    }
    let dir = temporary();
    let unrelated = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap().local_addr().unwrap().port();
    let mut command = tokio::process::Command::new(std::env::current_exe().unwrap());
    command.args(["--exact", "ambient_engine::tests::idle_unloads_owned_child_only"]).env("SK_AMBIENT_TEST_CHILD_PORT", port.to_string());
    let server = process::Server::spawn(&mut command, Endpoint { port, key: None, alias: "test".into() }).unwrap();
    let address = (Ipv4Addr::LOCALHOST, port);
    timeout(Duration::from_secs(5), async {
        while TcpStream::connect(address).await.is_err() { sleep(Duration::from_millis(25)).await; }
    }).await.unwrap();
    let engine = engine(dir.path(), Source::Stub(port));
    {
        let mut session = engine.session.lock().await;
        session.running = Some(server);
        engine.arm_idle_timer(&mut session, Duration::from_millis(50));
    }
    timeout(Duration::from_secs(5), async {
        while engine.session.lock().await.running.is_some() || TcpStream::connect(address).await.is_ok() {
            sleep(Duration::from_millis(25)).await;
        }
    }).await.unwrap();
    assert!(TcpStream::connect(unrelated.local_addr().unwrap()).await.is_ok());
}

#[tokio::test]
#[ignore = "Только вручную с явно заданными путями к локальным llama-server и Inkling"]
async fn real_inkling() {
    let dir = temporary();
    let source = Source::from_env(&|name| match name {
        "DND_AMBIENT_LLAMA_SERVER" | "DND_AMBIENT_GGUF" => std::env::var(name).ok(),
        _ => None,
    }, dir.path()).expect("Нет локальных файлов");
    let engine = engine(dir.path(), source);
    let input = json!({"тема":"Какая мелочь требует внимания","lines":[{"id":"n1","занятие":"Готовит угощение","манера":"Коротко, по-домашнему"}]});
    let system = include_str!("../../../../../prompts/npc_controller/ambient_v3.txt");
    let mut port = None;
    for _ in 0..2 {
        let start = Instant::now();
        let reply = engine.generate(system, input.clone(), &["n1".into()]).await.expect("Нет ответа");
        let body: Value = serde_json::from_str(&reply).unwrap();
        assert!(body["n1"].as_str().is_some_and(|s| s.contains(|c| matches!(c, 'а'..='я'))));
        eprintln!("Готово за {:?}", start.elapsed());
        let current = engine.session.lock().await.running.as_ref().unwrap().endpoint.port;
        assert_eq!(*port.get_or_insert(current), current);
        let guest = Endpoint { port: current, alias: MODEL.into(), key: None };
        assert!(guest.send("/apply-template", Some(json!({"messages":[{"role":"user","content":"Проверка"}]}))).await.is_none());
    }
    drop(engine);
    sleep(Duration::from_secs(2)).await;
    assert!(TcpStream::connect((Ipv4Addr::LOCALHOST, port.unwrap())).await.is_err());
}
