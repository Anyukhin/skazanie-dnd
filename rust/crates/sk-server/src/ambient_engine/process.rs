//! Владеем только запущенным нами процессом. Отмена запуска, тайм-аут
//! и выгрузка при простое закрывают один и тот же дескриптор.

use std::{fs::File, io::Read, net::TcpListener, path::Path, process::Stdio, time::{Duration, SystemTime}};

use sha2::{Digest, Sha256};
use tokio::{process::{Child, Command}, sync::oneshot, time::{sleep, timeout}};
use uuid::Uuid;

use super::{Endpoint, Source};

const BYTES: u64 = 13_631_779_296;
const SHA256: &str = "e2d03e8c92ac21cff0e3309b95f40dfd27d1825184f0d2bc09db249797273639";

pub(super) struct Server {
    pub endpoint: Endpoint,
    child: Option<Child>,
    #[cfg(windows)]
    _job: Option<std::os::windows::io::OwnedHandle>,
}

impl Server {
    pub fn alive(&mut self) -> bool {
        self.child.as_mut().is_none_or(|child| matches!(child.try_wait(), Ok(None)))
    }

    pub async fn start(source: &Source, verified: &mut Option<SystemTime>) -> Option<Self> {
        let (executable, model) = match source {
            Source::Files { executable, model } => (executable, model),
            #[cfg(feature = "test-hooks")]
            Source::Stub(port) => return Some(Self {
                endpoint: Endpoint { port: *port, alias: super::MODEL.into(), key: None },
                child: None,
                #[cfg(windows)]
                _job: None,
            }),
        };
        let _file = verify(model, verified).await?;
        let port = TcpListener::bind(("127.0.0.1", 0)).ok()?.local_addr().ok()?.port();
        let alias = format!("inkling-{}", Uuid::new_v4().simple());
        let key = Uuid::new_v4().simple().to_string();
        let mut cmd = command(executable, model, port, &alias, &key)?;
        let mut server = Self::spawn(&mut cmd, Endpoint { port, alias, key: Some(key) })?;
        while server.alive() {
            if let Ok(Some(models)) = timeout(Duration::from_secs(1), server.endpoint.send("/v1/models", None)).await {
                // Проверяем случайное имя нашего экземпляра до передачи реплик.
                return (models["data"][0]["id"] == server.endpoint.alias).then_some(server);
            }
            sleep(Duration::from_millis(250)).await;
        }
        None
    }

    pub(super) fn spawn(cmd: &mut Command, endpoint: Endpoint) -> Option<Self> {
        cmd.kill_on_drop(true).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        #[cfg(windows)]
        {
            use windows_sys::Win32::System::Threading::{BELOW_NORMAL_PRIORITY_CLASS, CREATE_NO_WINDOW};
            cmd.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
        }
        #[cfg(target_os = "linux")]
        {
            let parent = std::process::id();
            // До exec разрешены только безопасные для сигнала системные вызовы.
            unsafe {
                cmd.pre_exec(move || {
                    if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL) < 0 || libc::getppid() as u32 != parent {
                        return Err(std::io::Error::from_raw_os_error(libc::ESRCH));
                    }
                    Ok(())
                });
            }
        }
        let child = cmd.spawn().ok()?;
        #[cfg(windows)]
        let job = job_for(&child)?;
        Some(Self { endpoint, child: Some(child), #[cfg(windows)] _job: Some(job) })
    }
}

fn command(executable: &Path, model: &Path, port: u16, alias: &str, key: &str) -> Option<Command> {
    let mut cmd = Command::new(executable);
    cmd.current_dir(executable.parent()?).env_clear();
    // В Windows NVML находит библиотеки через ProgramW6432. Каталоги
    // профиля позволяют драйверу повторно использовать кэш CUDA.
    for var in ["SystemRoot", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "ProgramW6432"] {
        if let Some(value) = std::env::var_os(var) {
            cmd.env(var, value);
        }
    }
    cmd.env("LLAMA_API_KEY", key)
        .args(["--host", "127.0.0.1", "--port", &port.to_string(), "--offline", "--no-ui", "--no-mmproj", "--model"])
        .arg(model)
        .args(["--alias", alias, "--parallel", "1", "-c", "4096", "-fa", "on", "--cache-ram", "384"])
        // У этой Inkling 48 логических слоёв и выход. Основную часть весов
        // составляют эксперты. Храним их в ОЗУ, на GPU выделяем им только
        // кэш. Автоподбор по свободной памяти вытеснял большую 3D-карту.
        .args(["--fit", "off", "--n-gpu-layers", "49", "--cpu-moe", "--moe-cache-mib", "3072"])
        .args(["--threads", "4", "-b", "512", "-ub", "128", "--reasoning", "off", "--chat-template-kwargs", r#"{"reasoning_effort":"none"}"#]);
    Some(cmd)
}

// Чтение 13 ГБ оставляем блокирующему потоку. При отмене запроса он
// остановится после текущего блока, даже если проверка ещё не завершена.
async fn verify(path: &Path, verified: &mut Option<SystemTime>) -> Option<File> {
    let (tx, rx) = oneshot::channel();
    let path = path.to_owned();
    let previous = *verified;
    tokio::task::spawn_blocking(move || {
        let mut options = File::options();
        options.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.share_mode(1); // FILE_SHARE_READ до открытия файла моделью
        }
        let mut file = options.open(path).ok()?;
        let metadata = file.metadata().ok()?;
        if metadata.len() != BYTES || !metadata.is_file() {
            return None;
        }
        let modified = metadata.modified().ok()?;
        if previous != Some(modified) {
            if digest(&mut file, || tx.is_closed())? != SHA256 || file.metadata().ok()?.modified().ok()? != modified {
                return None;
            }
        }
        tx.send((modified, file)).ok()
    });
    let (modified, file) = rx.await.ok()?;
    *verified = Some(modified);
    Some(file)
}

pub(super) fn digest(reader: &mut impl Read, canceled: impl Fn() -> bool) -> Option<String> {
    let mut hash = Sha256::new();
    let mut bytes = vec![0; 1024 * 1024];
    while !canceled() {
        let read = reader.read(&mut bytes).ok()?;
        if read == 0 {
            return Some(format!("{:x}", hash.finalize()));
        }
        hash.update(&bytes[..read]);
    }
    None
}

#[cfg(windows)]
pub(crate) fn job_for(child: &Child) -> Option<std::os::windows::io::OwnedHandle> {
    use std::{os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle}, ptr::null};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    // Безымянный, ненаследуемый объект. Последний дескриптор закрывает ОС
    // даже при аварийной остановке игры. Child владеет процессом весь вызов.
    unsafe {
        let raw = CreateJobObjectW(null(), null());
        if raw.is_null() { return None; }
        let job = OwnedHandle::from_raw_handle(raw);
        if SetInformationJobObject(job.as_raw_handle(), JobObjectExtendedLimitInformation, std::ptr::from_ref(&info).cast(), std::mem::size_of_val(&info) as u32) == 0
            || AssignProcessToJobObject(job.as_raw_handle(), child.raw_handle()?) == 0 {
            return None;
        }
        Some(job)
    }
}
