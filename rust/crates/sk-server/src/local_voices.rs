//! Локальная библиотека BotChat. В игровое ядро и журнал текст не попадает.
//! Внутренний протокол character_voices.worker — по строке JSON в обе стороны.

use std::{path::{Path, PathBuf}, process::Stdio, sync::Arc, time::Duration};

use axum::http::StatusCode;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdout, Command},
    sync::{Mutex, OnceCell, Semaphore},
    time::{sleep, timeout, Instant},
};

use crate::error::{ApiError, ApiResult};

mod extra;

const PYTHON: &str = ".venv-characters/Scripts/python.exe";
const IDLE: Duration = Duration::from_secs(120);
const MAX_LINE: u64 = 12 * 1024 * 1024;

#[derive(Deserialize, Serialize)]
pub(crate) struct Voice {
    pub id: String,
    name: String,
    gender: String,
    #[serde(skip_serializing)]
    direct: bool,
}

pub(crate) struct Voices {
    root: PathBuf,
    manifest: Option<PathBuf>,
    catalog: OnceCell<Library>,
    slots: Semaphore,
    session: Arc<Mutex<Session>>,
}

struct Library {
    voices: Vec<Voice>,
    extra: Option<extra::Extra>,
}

pub(crate) fn valid_id(id: &str) -> bool {
    (1..=128).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
}

#[derive(Default)]
struct Session {
    worker: Option<Worker>,
    idle_until: Option<Instant>,
}

fn busy() -> ApiError {
    ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Озвучка занята. Попробуйте чуть позже.")
}

impl Voices {
    pub(crate) fn new(config: &crate::Config) -> Option<Self> {
        let root = config.botchat_dir.as_deref()?;
        if !cfg!(windows) || !extra::local_path(root) || !root.join(PYTHON).is_file() || !root.join("character_voices.py").is_file() {
            return None;
        }
        Some(Self {
            root: root.into(), manifest: config.local_voice_manifest.clone(),
            catalog: OnceCell::new(), slots: Semaphore::new(3), session: Default::default(),
        })
    }

    /// Раз в процессе, без импорта torch и загрузки моделей.
    pub(crate) async fn catalog(&self) -> &[Voice] {
        let library = self.catalog.get_or_init(|| async {
            let load = async {
                let mut worker = Worker::start(&self.root, "--catalog", None)?;
                let line = worker.line(256 * 1024).await?;
                serde_json::from_slice::<Vec<Voice>>(&line).ok()
            };
            let mut voices = timeout(Duration::from_secs(6), load).await.ok().flatten().unwrap_or_default();
            let mut extra = None;
            if let Some(path) = self.manifest.clone().filter(|_| voices.iter().any(|v| !v.direct)) {
                let check = tokio::task::spawn_blocking(move || extra::verify(&path));
                if let Ok(Ok(Some((voice, model)))) = timeout(Duration::from_secs(4), check).await {
                    if !voices.iter().any(|v| v.id == voice.id) {
                        voices.push(voice);
                        extra = Some(model);
                    }
                }
            }
            Library { voices, extra }
        }).await;
        &library.voices
    }

    pub(crate) async fn speak(&self, voice: &Voice, text: &str) -> ApiResult<Vec<u8>> {
        let _slot = self.slots.try_acquire().map_err(|_| busy())?;
        let mut session = timeout(Duration::from_secs(8), self.session.lock()).await.map_err(|_| busy())?;
        // При отмене запроса оборванный ответ не должен попасть следующему игроку.
        let mut worker = session.worker.take();
        let render = async {
            if worker.as_mut().is_none_or(|w| !matches!(w.child.try_wait(), Ok(None))) {
                worker = Some(Worker::start(&self.root, "--worker", self.catalog.get()?.extra.as_ref())?);
            }
            worker.as_mut()?.render(voice, text).await
        };
        let wav = timeout(Duration::from_secs(150), render).await
            .map_err(|_| ApiError::new(StatusCode::GATEWAY_TIMEOUT, "Истекло время ожидания озвучки."))?
            .ok_or_else(|| ApiError::new(StatusCode::BAD_GATEWAY, "Не удалось озвучить реплику."))?;
        session.worker = worker;
        self.arm_idle_timer(&mut session);
        Ok(wav)
    }

    fn arm_idle_timer(&self, session: &mut Session) {
        if session.idle_until.replace(Instant::now() + IDLE).is_some() {
            return;
        }
        let weak = Arc::downgrade(&self.session);
        tokio::spawn(async move {
            let mut delay = IDLE;
            loop {
                sleep(delay).await;
                let Some(session) = weak.upgrade() else { break };
                let mut session = session.lock().await;
                let Some(until) = session.idle_until else { break };
                delay = until.saturating_duration_since(Instant::now());
                if delay.is_zero() {
                    session.worker = None;
                    session.idle_until = None;
                    break;
                }
            }
        });
    }
}

struct Worker {
    child: Child,
    stdout: BufReader<ChildStdout>,
    #[cfg(windows)]
    _job: std::os::windows::io::OwnedHandle,
}

impl Worker {
    fn start(root: &Path, mode: &str, extra: Option<&extra::Extra>) -> Option<Self> {
        let mut cmd = Command::new(root.join(PYTHON));
        cmd.current_dir(root).env_clear();
        if let Some(model) = extra {
            cmd.env("SK_LOCAL_MODEL", &model.path).env("SK_LOCAL_ID", &model.id)
                .env("TORCH_FORCE_WEIGHTS_ONLY_LOAD", "1");
        }
        for var in ["SystemRoot", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "ProgramW6432", "ProgramFiles"] {
            if let Some(value) = std::env::var_os(var) {
                cmd.env(var, value);
            }
        }
        for var in ["HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE", "HF_HUB_DISABLE_TELEMETRY", "DO_NOT_TRACK"] {
            cmd.env(var, "1");
        }
        cmd.args(["-I", "-B", "-X", "utf8", "-u", "-c", include_str!("botchat.py"), mode])
            .kill_on_drop(true).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        #[cfg(windows)]
        cmd.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
        let mut child = cmd.spawn().ok()?;
        #[cfg(windows)]
        let job = crate::ambient_engine::job_for(&child)?;
        let stdout = BufReader::new(child.stdout.take()?);
        Some(Self { child, stdout, #[cfg(windows)] _job: job })
    }

    async fn line(&mut self, max: u64) -> Option<Vec<u8>> {
        let mut line = Vec::new();
        (&mut self.stdout).take(max).read_until(b'\n', &mut line).await.ok()?;
        line.ends_with(b"\n").then_some(line)
    }

    async fn request(&mut self, request: Value) -> Option<String> {
        let mut data = serde_json::to_vec(&request).ok()?;
        data.push(b'\n');
        self.child.stdin.as_mut()?.write_all(&data).await.ok()?;
        #[derive(Deserialize)]
        struct Reply { audio: String }
        let reply: Reply = serde_json::from_slice(&self.line(MAX_LINE).await?).ok()?;
        Some(reply.audio)
    }

    async fn render(&mut self, voice: &Voice, text: &str) -> Option<Vec<u8>> {
        let speaker = if voice.direct { &voice.id } else if voice.gender == "female" { "baya" } else { "aidar" };
        let mut audio = self.request(json!({ "voice": speaker, "text": text })).await?;
        if !voice.direct {
            audio = self.request(json!({ "voice": voice.id, "audio": audio })).await?;
        }
        let bytes = STANDARD.decode(audio).ok()?;
        (bytes.len() > 44 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WAVE").then_some(bytes)
    }
}
