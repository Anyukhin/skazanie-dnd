//! Свои картинки игроков по хешу содержимого (этап В5, модуля JS нет).
//!
//! Портрет героя и картинка предмета, которые загрузил игрок, лежат один раз
//! в таблице `image_blobs` под SHA-256 своих байтов — как карты в
//! `map_blobs` ([`crate::maps`]). Привязку к герою или предмету держит
//! событие кампании (`sk-rules` `custom_images`), а здесь — только байты и
//! их тип. Запись не удаляется: тот же файл может понадобиться при replay или
//! другой кампании, а адрес задаёт содержимое.
//!
//! Чтение сверяет байты с адресом: подменённая запись не отдаётся
//! ([`ImageRead::Corrupt`]). Проверку формата делает загрузка
//! (`sk-infra` `uploaded_image`); хранилище кладёт только то, что ему дали.

use rusqlite::{params, Connection, OptionalExtension};

use crate::error::{StoreError, StoreResult};

/// Предел одной записи: больше, чем допускает загрузка, хранилище не примет.
pub const IMAGE_BLOB_MAX_BYTES: usize = 2 * 1024 * 1024;

/// Типы, которые хранилище согласно держать.
pub const IMAGE_BLOB_MIME_TYPES: [&str; 3] = ["image/png", "image/jpeg", "image/webp"];

fn valid_hash(hash: &str) -> bool {
    hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

/// Картинка из хранилища.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredImage {
    pub mime: String,
    pub bytes: Vec<u8>,
}

/// Исход чтения картинки по адресу.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ImageRead {
    Found(StoredImage),
    Missing,
    Corrupt,
}

/// Положить картинку и вернуть её адрес (SHA-256 байтов).
pub fn put(conn: &Connection, mime: &str, bytes: &[u8]) -> StoreResult<String> {
    if !IMAGE_BLOB_MIME_TYPES.contains(&mime) {
        return Err(StoreError::invalid("IMAGE_BLOB_TYPE", format!("Тип картинки {mime} не хранится")));
    }
    if bytes.is_empty() || bytes.len() > IMAGE_BLOB_MAX_BYTES {
        return Err(StoreError::invalid("IMAGE_BLOB_SIZE", "Размер картинки вне допустимого"));
    }
    let hash = sk_core::hash::sha256_hex(bytes);
    conn.execute("INSERT OR IGNORE INTO image_blobs (hash, mime, body) VALUES (?1, ?2, ?3)", params![hash, mime, bytes])?;
    // Испорченная запись под этим адресом переписывается верной: адрес задаёт
    // содержимое, и это восстановление, а не правка.
    conn.execute("UPDATE image_blobs SET body = ?2, mime = ?3 WHERE hash = ?1 AND (body <> ?2 OR mime <> ?3)", params![hash, bytes, mime])?;
    Ok(hash)
}

/// Картинка по адресу: байты сверяются с адресом.
pub fn get(conn: &Connection, hash: &str) -> StoreResult<ImageRead> {
    if !valid_hash(hash) {
        return Ok(ImageRead::Corrupt);
    }
    // База старше этапа В5 таблицы не знает: читать нечего.
    let exists = conn.query_row("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'image_blobs'", [], |_| Ok(())).optional()?.is_some();
    if !exists {
        return Ok(ImageRead::Missing);
    }
    let row: Option<(String, Vec<u8>)> = conn.query_row("SELECT mime, body FROM image_blobs WHERE hash = ?1", params![hash], |row| Ok((row.get(0)?, row.get(1)?))).optional()?;
    let Some((mime, bytes)) = row else { return Ok(ImageRead::Missing) };
    if sk_core::hash::sha256_hex(&bytes) != hash || !IMAGE_BLOB_MIME_TYPES.contains(&mime.as_str()) {
        return Ok(ImageRead::Corrupt);
    }
    Ok(ImageRead::Found(StoredImage { mime, bytes }))
}
