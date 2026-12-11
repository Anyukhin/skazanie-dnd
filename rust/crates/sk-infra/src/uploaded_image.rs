//! Своя картинка игрока: портрет героя или изображение предмета (этап В5
//! плана `docs/vision-plan.md`). Модуля JS у файла нет.
//!
//! Файл приходит от браузера и ему не доверяют ни в чём: ни расширению, ни
//! заголовку `Content-Type`. Формат определяется только по сигнатуре байтов,
//! подходят PNG, JPEG и WebP; всё остальное (SVG, HTML, GIF) — отказ.
//! Картинка **не декодируется**: сервер разбирает только структуру
//! контейнера — блоки PNG с их CRC, маркеры JPEG между сканами, блоки RIFF
//! у WebP — и берёт из заголовка размеры в пикселях. Битая структура —
//! отказ, пиксели рисует уже браузер.
//!
//! Из структуры убираются метаданные, которые выдают больше, чем картинку:
//! EXIF (в нём бывают координаты съёмки), XMP, IPTC, текстовые блоки PNG,
//! комментарии JPEG. Пиксели и цветовые профили не трогаются, перекодирования
//! нет. Цена — поворот JPEG по EXIF теряется; клиент перед отправкой
//! перерисовывает слишком большие снимки холстом, а холст поворот учитывает.
//!
//! Итог — очищенные байты и SHA-256 от них: файл хранится по этому хешу
//! (`sk-store` `image_blobs`), одинаковые картинки лежат один раз.

/// Потолок файла: 2 МБ.
pub const UPLOADED_IMAGE_MAX_BYTES: usize = 2 * 1024 * 1024;
/// Наименьшая сторона в пикселях.
pub const UPLOADED_IMAGE_MIN_SIDE: u32 = 64;
/// Наибольшая сторона в пикселях.
pub const UPLOADED_IMAGE_MAX_SIDE: u32 = 2048;

/// Файл пуст.
pub const CODE_EMPTY: &str = "CUSTOM_IMAGE_EMPTY";
/// Файл больше [`UPLOADED_IMAGE_MAX_BYTES`].
pub const CODE_TOO_LARGE: &str = "CUSTOM_IMAGE_TOO_LARGE";
/// Сигнатура не PNG, не JPEG и не WebP.
pub const CODE_UNSUPPORTED: &str = "CUSTOM_IMAGE_TYPE_UNSUPPORTED";
/// Структура файла повреждена.
pub const CODE_CORRUPT: &str = "CUSTOM_IMAGE_CORRUPT";
/// Сторона меньше [`UPLOADED_IMAGE_MIN_SIDE`].
pub const CODE_TOO_SMALL: &str = "CUSTOM_IMAGE_TOO_SMALL";
/// Сторона больше [`UPLOADED_IMAGE_MAX_SIDE`].
pub const CODE_DIMENSIONS: &str = "CUSTOM_IMAGE_DIMENSIONS_TOO_LARGE";

/// Формат по сигнатуре.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UploadedImageFormat {
    Png,
    Jpeg,
    Webp,
}

impl UploadedImageFormat {
    /// `Content-Type` отдачи.
    pub fn mime(self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Jpeg => "image/jpeg",
            Self::Webp => "image/webp",
        }
    }

    /// Формат по `Content-Type` из записи состояния.
    pub fn from_mime(mime: &str) -> Option<Self> {
        match mime {
            "image/png" => Some(Self::Png),
            "image/jpeg" => Some(Self::Jpeg),
            "image/webp" => Some(Self::Webp),
            _ => None,
        }
    }

    /// Формат по сигнатуре байтов; `None` — не картинка из списка.
    pub fn sniff(bytes: &[u8]) -> Option<Self> {
        if bytes.len() >= 8 && bytes[..8] == PNG_SIGNATURE {
            Some(Self::Png)
        } else if bytes.len() >= 3 && bytes[..3] == [0xff, 0xd8, 0xff] {
            Some(Self::Jpeg)
        } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
            Some(Self::Webp)
        } else {
            None
        }
    }
}

/// Проверенная картинка.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UploadedImage {
    pub format: UploadedImageFormat,
    pub width: u32,
    pub height: u32,
    /// Очищенные от метаданных байты — их и хранят.
    pub bytes: Vec<u8>,
    /// SHA-256 очищенных байтов, 64 знака.
    pub hash: String,
}

/// Отказ: машинный код и текст для игрока.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{message}")]
pub struct UploadRejection {
    pub code: &'static str,
    pub message: String,
}

fn reject<T>(code: &'static str, message: impl Into<String>) -> Result<T, UploadRejection> {
    Err(UploadRejection { code, message: message.into() })
}

fn corrupt<T>(detail: &str) -> Result<T, UploadRejection> {
    reject(CODE_CORRUPT, format!("Файл картинки повреждён: {detail}"))
}

/// Проверить файл и снять с него метаданные.
pub fn inspect_uploaded_image(bytes: &[u8]) -> Result<UploadedImage, UploadRejection> {
    if bytes.is_empty() {
        return reject(CODE_EMPTY, "Файл пуст");
    }
    if bytes.len() > UPLOADED_IMAGE_MAX_BYTES {
        return reject(CODE_TOO_LARGE, "Картинка больше 2 МБ");
    }
    let Some(format) = UploadedImageFormat::sniff(bytes) else {
        return reject(CODE_UNSUPPORTED, "Подходят только картинки PNG, JPEG и WebP");
    };
    let (width, height, clean) = match format {
        UploadedImageFormat::Png => png(bytes)?,
        UploadedImageFormat::Jpeg => jpeg(bytes)?,
        UploadedImageFormat::Webp => webp(bytes)?,
    };
    if width < UPLOADED_IMAGE_MIN_SIDE || height < UPLOADED_IMAGE_MIN_SIDE {
        return reject(CODE_TOO_SMALL, format!("Картинка {width}×{height}: нужно не меньше {UPLOADED_IMAGE_MIN_SIDE}×{UPLOADED_IMAGE_MIN_SIDE} пикселей"));
    }
    if width > UPLOADED_IMAGE_MAX_SIDE || height > UPLOADED_IMAGE_MAX_SIDE {
        return reject(CODE_DIMENSIONS, format!("Картинка {width}×{height}: нужно не больше {UPLOADED_IMAGE_MAX_SIDE}×{UPLOADED_IMAGE_MAX_SIDE} пикселей"));
    }
    if clean.len() > UPLOADED_IMAGE_MAX_BYTES {
        return reject(CODE_TOO_LARGE, "Картинка больше 2 МБ");
    }
    let hash = sk_core::hash::sha256_hex(&clean);
    Ok(UploadedImage { format, width, height, bytes: clean, hash })
}

/// Хеш картинки: 64 строчных шестнадцатеричных знака.
pub fn is_image_hash(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

// --- PNG ------------------------------------------------------------------------

const PNG_SIGNATURE: [u8; 8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/// Блоки PNG с текстом и сведениями о съёмке.
const PNG_METADATA_CHUNKS: [&[u8; 4]; 5] = [b"tEXt", b"zTXt", b"iTXt", b"eXIf", b"tIME"];

fn crc32(parts: &[&[u8]]) -> u32 {
    static TABLE: std::sync::LazyLock<[u32; 256]> = std::sync::LazyLock::new(|| {
        let mut table = [0u32; 256];
        for (index, entry) in table.iter_mut().enumerate() {
            let mut value = index as u32;
            for _ in 0..8 {
                value = if value & 1 == 1 { 0xedb8_8320 ^ (value >> 1) } else { value >> 1 };
            }
            *entry = value;
        }
        table
    });
    let mut crc = 0xffff_ffffu32;
    for part in parts {
        for byte in *part {
            crc = TABLE[((crc ^ u32::from(*byte)) & 0xff) as usize] ^ (crc >> 8);
        }
    }
    crc ^ 0xffff_ffff
}

fn be32(bytes: &[u8], at: usize) -> u32 {
    u32::from_be_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
}

fn png(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), UploadRejection> {
    let mut out = PNG_SIGNATURE.to_vec();
    let mut at = 8;
    let mut size = None;
    let mut has_data = false;
    loop {
        if at + 12 > bytes.len() {
            return corrupt("PNG оборван");
        }
        let length = be32(bytes, at) as usize;
        if length > 0x7fff_ffff || at + 12 + length > bytes.len() {
            return corrupt("блок PNG выходит за конец файла");
        }
        let kind = &bytes[at + 4..at + 8];
        let data = &bytes[at + 8..at + 8 + length];
        if !kind.iter().all(u8::is_ascii_alphabetic) {
            return corrupt("неверное имя блока PNG");
        }
        if crc32(&[kind, data]) != be32(bytes, at + 8 + length) {
            return corrupt("контрольная сумма блока PNG не сходится");
        }
        let chunk = &bytes[at..at + 12 + length];
        at += 12 + length;
        if size.is_none() {
            if kind != b"IHDR" || length != 13 {
                return corrupt("PNG начинается не с заголовка IHDR");
            }
            let (width, height) = (be32(data, 0), be32(data, 4));
            let (depth, colour) = (data[8], data[9]);
            let valid_depth = match colour {
                0 => matches!(depth, 1 | 2 | 4 | 8 | 16),
                3 => matches!(depth, 1 | 2 | 4 | 8),
                2 | 4 | 6 => matches!(depth, 8 | 16),
                _ => false,
            };
            if width == 0 || height == 0 || !valid_depth || data[10] != 0 || data[11] != 0 || data[12] > 1 {
                return corrupt("неверный заголовок IHDR");
            }
            size = Some((width, height));
            out.extend_from_slice(chunk);
            continue;
        }
        match kind {
            b"IHDR" => return corrupt("второй заголовок IHDR"),
            b"IDAT" => has_data |= !data.is_empty(),
            b"acTL" | b"fcTL" | b"fdAT" => return reject(CODE_UNSUPPORTED, "Выберите неподвижную картинку"),
            b"IEND" => {
                if !has_data || length != 0 {
                    return corrupt("в PNG нет данных изображения");
                }
                out.extend_from_slice(chunk);
                // Хвост после IEND не хранится.
                let (width, height) = size.unwrap_or_default();
                return Ok((width, height, out));
            }
            _ => {}
        }
        if PNG_METADATA_CHUNKS.iter().any(|name| kind == name.as_slice()) {
            continue;
        }
        out.extend_from_slice(chunk);
    }
}

// --- JPEG -----------------------------------------------------------------------

/// APP1 (EXIF, XMP), APP13 (IPTC, Photoshop) и комментарий.
const JPEG_METADATA_MARKERS: [u8; 3] = [0xe1, 0xed, 0xfe];

fn is_sof(marker: u8) -> bool {
    matches!(marker, 0xc0..=0xcf) && !matches!(marker, 0xc4 | 0xc8 | 0xcc)
}

fn jpeg(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), UploadRejection> {
    let mut out = vec![0xff, 0xd8];
    let mut at = 2;
    let mut size = None;
    let mut scanned = false;
    loop {
        if at >= bytes.len() || bytes[at] != 0xff {
            return corrupt("ожидался маркер JPEG");
        }
        while at < bytes.len() && bytes[at] == 0xff {
            at += 1;
        }
        let Some(&marker) = bytes.get(at) else { return corrupt("JPEG оборван") };
        at += 1;
        match marker {
            0x01 => {
                out.extend_from_slice(&[0xff, marker]);
                continue;
            }
            0xd9 if scanned => {
                out.extend_from_slice(&[0xff, marker]);
                let Some((width, height)) = size else { return corrupt("нет кадра JPEG") };
                return Ok((width, height, out));
            }
            0x00 | 0xd0..=0xd9 => return corrupt("маркер JPEG не на своём месте"),
            _ => {}
        }
        if at + 2 > bytes.len() {
            return corrupt("JPEG оборван");
        }
        let length = usize::from(u16::from_be_bytes([bytes[at], bytes[at + 1]]));
        if length < 2 || at + length > bytes.len() {
            return corrupt("сегмент JPEG выходит за конец файла");
        }
        let segment = &bytes[at..at + length];
        if is_sof(marker) {
            if size.is_some() {
                return corrupt("второй заголовок кадра JPEG");
            }
            if length < 8 {
                return corrupt("короткий заголовок кадра JPEG");
            }
            let height = u32::from(u16::from_be_bytes([segment[3], segment[4]]));
            let width = u32::from(u16::from_be_bytes([segment[5], segment[6]]));
            if width == 0 || height == 0 {
                return corrupt("в заголовке кадра JPEG нет размеров");
            }
            size = Some((width, height));
        }
        if !JPEG_METADATA_MARKERS.contains(&marker) {
            out.extend_from_slice(&[0xff, marker]);
            out.extend_from_slice(segment);
        }
        at += length;
        if marker == 0xda {
            if size.is_none() || length < 6 {
                return corrupt("неверный заголовок скана JPEG");
            }
            // В прогрессивном JPEG между сканами снова возможны метаданные.
            // Внутри скана FF 00 — байт данных, FF D0…D7 — маркеры рестарта.
            let start = at;
            while at + 1 < bytes.len() {
                if bytes[at] != 0xff {
                    at += 1;
                } else if matches!(bytes[at + 1], 0x00 | 0xd0..=0xd7) {
                    at += 2;
                } else {
                    break;
                }
            }
            if at == start || at + 1 >= bytes.len() {
                return corrupt("пустой или оборванный скан JPEG");
            }
            out.extend_from_slice(&bytes[start..at]);
            scanned = true;
        }
    }
}

// --- WebP -----------------------------------------------------------------------

fn le16(bytes: &[u8], at: usize) -> u32 {
    u32::from(u16::from_le_bytes([bytes[at], bytes[at + 1]]))
}

fn le24(bytes: &[u8], at: usize) -> u32 {
    u32::from(bytes[at]) | (u32::from(bytes[at + 1]) << 8) | (u32::from(bytes[at + 2]) << 16)
}

fn le32(bytes: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
}

/// Флаги VP8X: EXIF и XMP.
const VP8X_EXIF: u8 = 0x08;
const VP8X_XMP: u8 = 0x04;

fn webp(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), UploadRejection> {
    let declared = le32(bytes, 4) as usize;
    let total = declared.checked_add(8).filter(|total| *total <= bytes.len());
    let Some(total) = total.filter(|total| *total >= 12) else { return corrupt("WebP оборван") };
    let mut chunks: Vec<u8> = Vec::new();
    let mut at = 12;
    let mut size = None;
    let mut has_image = false;
    while at < total {
        if at + 8 > total {
            return corrupt("блок WebP оборван");
        }
        let kind = &bytes[at..at + 4];
        let length = le32(bytes, at + 4) as usize;
        let padded = length + (length & 1);
        if at + 8 + length > total {
            return corrupt("блок WebP выходит за конец файла");
        }
        let data = &bytes[at + 8..at + 8 + length];
        let first = size.is_none();
        let mut frame = None;
        match kind {
            b"VP8 " => {
                if length < 10 || data[3..6] != [0x9d, 0x01, 0x2a] {
                    return corrupt("неверный кадр VP8");
                }
                frame = Some((le16(data, 6) & 0x3fff, le16(data, 8) & 0x3fff));
            }
            b"VP8L" => {
                if length < 5 || data[0] != 0x2f {
                    return corrupt("неверный кадр VP8L");
                }
                let bits = le32(data, 1);
                frame = Some(((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1));
            }
            b"VP8X" => {
                if !first || length != 10 {
                    return corrupt("неверный заголовок VP8X");
                }
                size = Some((le24(data, 4) + 1, le24(data, 7) + 1));
            }
            b"ANIM" | b"ANMF" => return reject(CODE_UNSUPPORTED, "Выберите неподвижную картинку"),
            _ if first => return corrupt("WebP начинается не с кадра"),
            _ => {}
        }
        if let Some(frame) = frame {
            if has_image || size.is_some_and(|canvas| canvas != frame) {
                return corrupt("кадр WebP повторяется или не совпадает с размерами холста");
            }
            has_image = true;
            size = Some(frame);
        }
        let chunk_end = at + 8 + padded;
        if kind != b"EXIF" && kind != b"XMP " {
            let start = chunks.len();
            chunks.extend_from_slice(&bytes[at..chunk_end.min(total)]);
            // Нечётный последний блок без байта выравнивания — дописать его.
            chunks.resize(start + 8 + padded, 0);
            if kind == b"VP8X" {
                chunks[start + 8] &= !(VP8X_EXIF | VP8X_XMP);
            }
        }
        at = chunk_end;
    }
    let Some((width, height)) = size.filter(|_| has_image) else { return corrupt("в WebP нет кадра изображения") };
    if width == 0 || height == 0 {
        return corrupt("в WebP нет размеров");
    }
    let mut out = Vec::with_capacity(12 + chunks.len());
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&((chunks.len() + 4) as u32).to_le_bytes());
    out.extend_from_slice(b"WEBP");
    out.extend_from_slice(&chunks);
    Ok((width, height, out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc_matches_known_value() {
        // CRC-32 строки «123456789» — 0xCBF43926.
        assert_eq!(crc32(&[b"123456789"]), 0xcbf4_3926);
        assert_eq!(crc32(&[b"1234", b"56789"]), 0xcbf4_3926);
    }
}
