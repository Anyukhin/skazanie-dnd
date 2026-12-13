//! Оператор хранит манифест и проверенную модель рядом, вне игры и BotChat.
//! В Python передаём только путь и ключ модели, прошедшей сверку SHA-256.

use std::{fs::File, io::Read, path::{Path, PathBuf}};

use serde::Deserialize;
use sha2::{Digest, Sha256};

use super::Voice;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    id: String,
    name: String,
    gender: String,
    model: String,
    sha256: String,
}

pub(super) struct Extra {
    pub id: String,
    pub path: PathBuf,
    // FILE_SHARE_READ запрещает заменить модель между проверкой и загрузкой.
    _guard: File,
}

pub(super) fn local_path(path: &Path) -> bool {
    #[cfg(windows)]
    if !matches!(path.components().next(), Some(std::path::Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::Disk(_))) {
        return false;
    }
    path.is_absolute()
}

fn regular_file(path: &Path, max: u64) -> Option<File> {
    let metadata = path.symlink_metadata().ok()?;
    if !metadata.is_file() || !(1..=max).contains(&metadata.len()) {
        return None;
    }
    let mut options = File::options();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(1);
    }
    options.open(path).ok()
}

pub(super) fn verify(path: &Path) -> Option<(Voice, Extra)> {
    if !local_path(path) || path.extension()? != "json" {
        return None;
    }
    let manifest: Manifest = serde_json::from_reader(regular_file(path, 4096)?).ok()?;
    let stem = manifest.model.strip_suffix(".pth")?;
    if !super::valid_id(stem) || !super::valid_id(&manifest.id)
        || manifest.name.trim().is_empty() || manifest.name.chars().count() > 96
        || manifest.name.chars().any(char::is_control)
        || !matches!(manifest.gender.as_str(), "male" | "female" | "unknown")
        || manifest.sha256.len() != 64 || !manifest.sha256.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return None;
    }
    let model = path.with_file_name(&manifest.model);
    let mut file = regular_file(&model, 512 * 1024 * 1024)?;
    let mut hash = Sha256::new();
    let mut buffer = vec![0; 1024 * 1024];
    loop {
        let n = file.read(&mut buffer).ok()?;
        if n == 0 { break; }
        hash.update(&buffer[..n]);
    }
    if !format!("{:x}", hash.finalize()).eq_ignore_ascii_case(&manifest.sha256) {
        return None;
    }
    let extra = Extra { id: manifest.id.clone(), path: model, _guard: file };
    let voice = Voice { id: manifest.id, name: manifest.name, gender: manifest.gender, direct: false };
    Some((voice, extra))
}
