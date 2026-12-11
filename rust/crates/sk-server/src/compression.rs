//! Сжатие ответов gzip. В JS-сервере его не было (Rust-only): клиент весит
//! мегабайты текста, а игроки подключаются через туннель.
//!
//! - сжимается только текст (`text/*`, JSON, JavaScript, SVG) от
//!   [`MIN_BYTES`] и только клиенту, который прислал `Accept-Encoding: gzip`;
//! - живой поток (`text/event-stream`) и любое тело без известной длины не
//!   трогаются: их нельзя буферизовать;
//! - статика сжимается один раз на файл и помнится по пути, размеру и времени
//!   правки ([`cached_gzip`]); ответы API сжимаются на каждый запрос.

use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

use axum::body::{Body, HttpBody};
use axum::http::{header, HeaderMap, HeaderValue, Response, StatusCode};

/// Меньшее тело сжимать незачем: выигрыш съедают заголовки.
pub const MIN_BYTES: u64 = 1024;
/// Потолок тела, которое сжимается в памяти.
const MAX_BYTES: u64 = 32 * 1024 * 1024;
/// Потолок памяти сжатой статики; при превышении память сбрасывается целиком.
const CACHE_LIMIT_BYTES: usize = 64 * 1024 * 1024;
/// Уровень 5 — близко к 6 по размеру и заметно быстрее на мегабайтах.
const LEVEL: u32 = 5;

/// Клиент принимает gzip: имя кодировки в `Accept-Encoding` без `q=0`.
pub fn accepts_gzip(headers: &HeaderMap) -> bool {
    headers
        .get_all(header::ACCEPT_ENCODING)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .any(|part| {
            let mut pieces = part.split(';');
            let name = pieces.next().unwrap_or("").trim();
            let refused = pieces.any(|piece| {
                let piece: String = piece.chars().filter(|ch| !ch.is_whitespace()).collect();
                piece.strip_prefix("q=").is_some_and(|weight| weight.parse::<f32>().is_ok_and(|weight| weight <= 0.0))
            });
            name.eq_ignore_ascii_case("gzip") && !refused
        })
}

/// Тип содержимого, который имеет смысл сжимать.
pub fn compressible(content_type: &str) -> bool {
    let kind = content_type.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    if kind == "text/event-stream" {
        return false;
    }
    kind.starts_with("text/") || matches!(kind.as_str(), "application/json" | "application/javascript" | "image/svg+xml")
}

/// Сжать байты; `None` — сбой кодировщика (ответ уйдёт несжатым).
pub fn gzip(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut encoder = flate2::write::GzEncoder::new(Vec::with_capacity(bytes.len() / 4 + 64), flate2::Compression::new(LEVEL));
    encoder.write_all(bytes).ok()?;
    encoder.finish().ok()
}

type StaticKey = (PathBuf, u64, u64);

static STATIC_CACHE: LazyLock<Mutex<(HashMap<StaticKey, Vec<u8>>, usize)>> = LazyLock::new(|| Mutex::new((HashMap::new(), 0)));

/// Сжатый файл статики: один раз на (путь, размер, время правки).
pub fn cached_gzip(path: &Path, len: u64, modified_ms: u64, bytes: &[u8]) -> Option<Vec<u8>> {
    let key = (path.to_path_buf(), len, modified_ms);
    if let Ok(cache) = STATIC_CACHE.lock() {
        if let Some(found) = cache.0.get(&key) {
            return Some(found.clone());
        }
    }
    let packed = gzip(bytes)?;
    if let Ok(mut cache) = STATIC_CACHE.lock() {
        if cache.1 + packed.len() > CACHE_LIMIT_BYTES {
            cache.0.clear();
            cache.1 = 0;
        }
        cache.1 += packed.len();
        cache.0.insert(key, packed.clone());
    }
    Some(packed)
}

/// Отметить ответ сжатым.
pub fn mark_gzip(headers: &mut HeaderMap) {
    headers.insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
    headers.append(header::VARY, HeaderValue::from_static("Accept-Encoding"));
    headers.remove(header::CONTENT_LENGTH);
}

/// Сжать готовый ответ, если клиент принимает gzip, а тело — текст известной
/// длины. Всё остальное возвращается как есть.
pub async fn gzip_response(accepts: bool, response: Response<Body>) -> Response<Body> {
    if !accepts {
        return response;
    }
    let status = response.status();
    if status == StatusCode::NOT_MODIFIED || status == StatusCode::NO_CONTENT || status.is_informational() {
        return response;
    }
    if response.headers().contains_key(header::CONTENT_ENCODING) {
        return response;
    }
    let textual = response.headers().get(header::CONTENT_TYPE).and_then(|value| value.to_str().ok()).is_some_and(compressible);
    if !textual {
        return response;
    }
    let Some(size) = response.body().size_hint().exact() else {
        return response;
    };
    if !(MIN_BYTES..=MAX_BYTES).contains(&size) {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    let bytes = match axum::body::to_bytes(body, MAX_BYTES as usize).await {
        Ok(bytes) => bytes,
        Err(failure) => {
            eprintln!("[Сказание] Тело ответа не прочитано для сжатия: {failure}");
            return crate::error::ApiError::internal(failure.to_string()).into_response();
        }
    };
    match gzip(&bytes) {
        Some(packed) if packed.len() < bytes.len() => {
            mark_gzip(&mut parts.headers);
            Response::from_parts(parts, Body::from(packed))
        }
        _ => Response::from_parts(parts, Body::from(bytes)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn headers(value: &str) -> HeaderMap {
        let mut map = HeaderMap::new();
        map.insert(header::ACCEPT_ENCODING, HeaderValue::from_str(value).expect("заголовок"));
        map
    }

    fn unpack(bytes: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        flate2::read::GzDecoder::new(bytes).read_to_end(&mut out).expect("gzip");
        out
    }

    #[test]
    fn accept_encoding_is_read_like_a_browser_sends_it() {
        assert!(accepts_gzip(&headers("gzip, deflate, br")));
        assert!(accepts_gzip(&headers("br;q=1.0, GZIP;q=0.8")));
        assert!(!accepts_gzip(&headers("br, deflate")));
        assert!(!accepts_gzip(&headers("gzip;q=0, br")));
        assert!(!accepts_gzip(&HeaderMap::new()));
    }

    #[test]
    fn only_text_is_compressible_and_the_live_stream_is_not() {
        assert!(compressible("application/json; charset=utf-8"));
        assert!(compressible("text/javascript; charset=utf-8"));
        assert!(compressible("image/svg+xml"));
        assert!(!compressible("text/event-stream; charset=utf-8"));
        assert!(!compressible("image/webp"));
        assert!(!compressible("audio/ogg"));
    }

    #[tokio::test]
    async fn a_large_json_answer_is_gzipped_and_a_small_one_is_left_alone() {
        let large = serde_json::json!({ "text": "сказание ".repeat(2_000) });
        let plain = sk_core::js::stringify(&large);
        let response = gzip_response(true, crate::http::json(StatusCode::OK, &large)).await;
        assert_eq!(response.headers().get(header::CONTENT_ENCODING).and_then(|value| value.to_str().ok()), Some("gzip"));
        let packed = axum::body::to_bytes(response.into_body(), usize::MAX).await.expect("тело");
        assert!(packed.len() < plain.len() / 4, "повторяющийся текст сжимается в разы");
        assert_eq!(unpack(&packed), plain.as_bytes());

        let untouched = gzip_response(false, crate::http::json(StatusCode::OK, &large)).await;
        assert!(untouched.headers().get(header::CONTENT_ENCODING).is_none(), "без Accept-Encoding ответ прежний");

        let small = gzip_response(true, crate::http::json(StatusCode::OK, &serde_json::json!({ "ok": true }))).await;
        assert!(small.headers().get(header::CONTENT_ENCODING).is_none());
    }

    #[tokio::test]
    async fn a_body_of_unknown_length_is_never_buffered() {
        let stream = futures_util::stream::iter([Ok::<_, std::io::Error>("data: 1\n\n".repeat(400))]);
        let mut response = Response::new(Body::from_stream(stream));
        response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("text/plain; charset=utf-8"));
        let response = gzip_response(true, response).await;
        assert!(response.headers().get(header::CONTENT_ENCODING).is_none());
    }

    #[test]
    fn static_files_are_compressed_once_per_version() {
        let body = "const слово = 1;\n".repeat(500);
        let path = Path::new("dist/assets/app-12345678.js");
        let first = cached_gzip(path, body.len() as u64, 1, body.as_bytes()).expect("сжатие");
        let second = cached_gzip(path, body.len() as u64, 1, b"").expect("из памяти");
        assert_eq!(first, second, "вторая выдача — из памяти, байты файла не читаются");
        assert_eq!(unpack(&first), body.as_bytes());
    }
}
