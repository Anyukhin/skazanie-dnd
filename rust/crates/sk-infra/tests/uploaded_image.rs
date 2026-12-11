//! Своя картинка игрока (этап В5): формат только по сигнатуре байтов,
//! предел файла и размеров в пикселях, битая структура — отказ, метаданные
//! (EXIF, XMP, текст PNG) снимаются без перекодирования.

use sk_infra::uploaded_image::*;

// --- сборка тестовых файлов -----------------------------------------------------

fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xffff_ffffu32;
    for byte in data {
        crc ^= u32::from(*byte);
        for _ in 0..8 {
            crc = if crc & 1 == 1 { 0xedb8_8320 ^ (crc >> 1) } else { crc >> 1 };
        }
    }
    crc ^ 0xffff_ffff
}

fn chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut out = (data.len() as u32).to_be_bytes().to_vec();
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let mut covered = kind.to_vec();
    covered.extend_from_slice(data);
    out.extend_from_slice(&crc32(&covered).to_be_bytes());
    out
}

fn adler32(data: &[u8]) -> u32 {
    let (mut a, mut b) = (1u32, 0u32);
    for byte in data {
        a = (a + u32::from(*byte)) % 65_521;
        b = (b + a) % 65_521;
    }
    (b << 16) | a
}

/// Настоящий PNG RGB: zlib с несжатыми блоками.
fn png(width: u32, height: u32, extra: &[Vec<u8>]) -> Vec<u8> {
    let mut raw = Vec::new();
    for y in 0..height {
        raw.push(0);
        for x in 0..width {
            raw.extend_from_slice(&[(x * 4) as u8, (y * 4) as u8, 120]);
        }
    }
    let mut zlib = vec![0x78, 0x01];
    let blocks: Vec<&[u8]> = raw.chunks(65_535).collect();
    for (index, block) in blocks.iter().enumerate() {
        zlib.push(u8::from(index + 1 == blocks.len()));
        let length = block.len() as u16;
        zlib.extend_from_slice(&length.to_le_bytes());
        zlib.extend_from_slice(&(!length).to_le_bytes());
        zlib.extend_from_slice(block);
    }
    zlib.extend_from_slice(&adler32(&raw).to_be_bytes());
    let mut ihdr = width.to_be_bytes().to_vec();
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.extend_from_slice(&[8, 2, 0, 0, 0]);
    let mut out = vec![0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    out.extend(chunk(b"IHDR", &ihdr));
    for extra in extra {
        out.extend_from_slice(extra);
    }
    out.extend(chunk(b"IDAT", &zlib));
    out.extend(chunk(b"IEND", &[]));
    out
}

fn segment(marker: u8, data: &[u8]) -> Vec<u8> {
    let mut out = vec![0xff, marker];
    out.extend_from_slice(&((data.len() + 2) as u16).to_be_bytes());
    out.extend_from_slice(data);
    out
}

/// JPEG по структуре: JFIF, EXIF с координатами, кадр, скан, конец.
fn jpeg(width: u16, height: u16, with_end: bool) -> Vec<u8> {
    let mut out = vec![0xff, 0xd8];
    out.extend(segment(0xe0, b"JFIF\0\x01\x01\0\0\x01\0\x01\0\0"));
    out.extend(segment(0xe1, b"Exif\0\0GPS 55.7558N 37.6173E"));
    out.extend(segment(0xfe, b"comment with secrets"));
    let mut sof = vec![8];
    sof.extend_from_slice(&height.to_be_bytes());
    sof.extend_from_slice(&width.to_be_bytes());
    sof.extend_from_slice(&[1, 1, 0x11, 0]);
    out.extend(segment(0xc0, &sof));
    out.extend(segment(0xda, &[1, 1, 0, 0, 0x3f, 0]));
    out.extend_from_slice(&[0x12, 0x34, 0xff, 0x00, 0x56]);
    if with_end {
        out.extend_from_slice(&[0xff, 0xd9]);
    }
    out
}

fn riff_chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut out = kind.to_vec();
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(data);
    if data.len() % 2 == 1 {
        out.push(0);
    }
    out
}

fn riff(chunks: &[Vec<u8>]) -> Vec<u8> {
    let body: Vec<u8> = chunks.concat();
    let mut out = b"RIFF".to_vec();
    out.extend_from_slice(&((body.len() + 4) as u32).to_le_bytes());
    out.extend_from_slice(b"WEBP");
    out.extend(body);
    out
}

fn vp8l(width: u32, height: u32) -> Vec<u8> {
    let bits = (width - 1) | ((height - 1) << 14);
    let mut data = vec![0x2f];
    data.extend_from_slice(&bits.to_le_bytes());
    data.extend_from_slice(&[0, 0, 0]);
    riff_chunk(b"VP8L", &data)
}

fn vp8x(width: u32, height: u32, flags: u8) -> Vec<u8> {
    let mut data = vec![flags, 0, 0, 0];
    data.extend_from_slice(&(width - 1).to_le_bytes()[..3]);
    data.extend_from_slice(&(height - 1).to_le_bytes()[..3]);
    riff_chunk(b"VP8X", &data)
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|window| window == needle)
}

fn code(bytes: &[u8]) -> &'static str {
    inspect_uploaded_image(bytes).expect_err("отказ").code
}

// --- формат по сигнатуре --------------------------------------------------------

#[test]
fn png_passes_with_size_hash_and_without_text_chunks() {
    let source = png(64, 80, &[chunk(b"tEXt", b"Comment\0GPS 55.7558N"), chunk(b"eXIf", b"MM\0*GPS")]);
    let image = inspect_uploaded_image(&source).expect("PNG");
    assert_eq!(image.format, UploadedImageFormat::Png);
    assert_eq!(image.format.mime(), "image/png");
    assert_eq!((image.width, image.height), (64, 80));
    assert!(!contains(&image.bytes, b"GPS"), "текстовые блоки сняты");
    assert_eq!(image.bytes, png(64, 80, &[]), "кроме метаданных — байт в байт");
    assert_eq!(image.hash, sk_core::hash::sha256_hex(&image.bytes));
    assert!(is_image_hash(&image.hash));
    // Повтор того же файла — тот же адрес.
    assert_eq!(inspect_uploaded_image(&source).expect("PNG").hash, image.hash);
}

#[test]
fn type_is_decided_by_bytes_not_by_name() {
    // «portrait.png» с HTML внутри, SVG и GIF — не картинки из списка.
    assert_eq!(code(b"<!DOCTYPE html><html><script>alert(1)</script></html>"), CODE_UNSUPPORTED);
    assert_eq!(code(br#"<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="64" height="64"/></svg>"#), CODE_UNSUPPORTED);
    assert_eq!(code(br#"<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>"#), CODE_UNSUPPORTED);
    assert_eq!(code(b"GIF89a\x40\0\x40\0\0\0\0;"), CODE_UNSUPPORTED);
    assert_eq!(code(b""), CODE_EMPTY);
    // Сигнатура PNG, а дальше HTML: подделка не проходит разбор блоков.
    let mut forged = vec![0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    forged.extend_from_slice(b"<html><body>not an image</body></html>");
    assert_eq!(code(&forged), CODE_CORRUPT);
    assert_eq!(UploadedImageFormat::sniff(&forged), Some(UploadedImageFormat::Png));
}

#[test]
fn broken_png_is_refused() {
    let valid = png(64, 64, &[]);
    // Оборван посреди данных.
    assert_eq!(code(&valid[..valid.len() / 2]), CODE_CORRUPT);
    // Без конца файла.
    assert_eq!(code(&valid[..valid.len() - 12]), CODE_CORRUPT);
    // Испорченный байт данных: CRC не сходится.
    let mut flipped = valid.clone();
    let middle = flipped.len() / 2;
    flipped[middle] ^= 0x55;
    assert_eq!(code(&flipped), CODE_CORRUPT);
    // Хвост после IEND не хранится.
    let mut tailed = valid.clone();
    tailed.extend_from_slice(b"<script>alert(1)</script>");
    assert_eq!(inspect_uploaded_image(&tailed).expect("PNG").bytes, valid);
}

#[test]
fn size_and_pixel_limits() {
    assert_eq!(code(&png(63, 64, &[])), CODE_TOO_SMALL);
    assert_eq!(code(&png(64, 40, &[])), CODE_TOO_SMALL);
    assert_eq!(code(&png(2049, 64, &[])), CODE_DIMENSIONS);
    assert!(inspect_uploaded_image(&png(2048, 64, &[])).is_ok(), "ровно 2048 — можно");
    // Файл больше 2 МБ — отказ до разбора.
    let mut big = png(64, 64, &[]);
    big.resize(UPLOADED_IMAGE_MAX_BYTES + 1, 0);
    assert_eq!(code(&big), CODE_TOO_LARGE);
    let rejection = inspect_uploaded_image(&png(10, 10, &[])).expect_err("мала");
    assert!(rejection.message.contains("64×64"), "{}", rejection.message);
}

#[test]
fn jpeg_keeps_pixels_and_drops_exif() {
    let image = inspect_uploaded_image(&jpeg(320, 200, true)).expect("JPEG");
    assert_eq!(image.format, UploadedImageFormat::Jpeg);
    assert_eq!(image.format.mime(), "image/jpeg");
    assert_eq!((image.width, image.height), (320, 200));
    assert!(!contains(&image.bytes, b"GPS"), "EXIF снят");
    assert!(!contains(&image.bytes, b"secrets"), "комментарий снят");
    assert!(contains(&image.bytes, b"JFIF"), "JFIF остался");
    assert!(image.bytes.ends_with(&[0xff, 0xd9]));
    assert_eq!(code(&jpeg(320, 200, false)), CODE_CORRUPT);
    assert_eq!(code(&jpeg(32, 32, true)), CODE_TOO_SMALL);
    // Сегмент длиннее файла.
    let mut cut = jpeg(320, 200, true);
    cut.truncate(12);
    assert_eq!(code(&cut), CODE_CORRUPT);
}

#[test]
fn webp_keeps_frames_and_drops_metadata() {
    let lossless = riff(&[vp8l(96, 128)]);
    let image = inspect_uploaded_image(&lossless).expect("WebP");
    assert_eq!(image.format, UploadedImageFormat::Webp);
    assert_eq!((image.width, image.height), (96, 128));
    assert_eq!(image.bytes, lossless);

    let extended = riff(&[vp8x(200, 150, 0x08 | 0x04 | 0x10), vp8l(200, 150), riff_chunk(b"EXIF", b"GPS 55N"), riff_chunk(b"XMP ", b"<x:xmpmeta/>")]);
    let image = inspect_uploaded_image(&extended).expect("WebP VP8X");
    assert_eq!((image.width, image.height), (200, 150));
    assert!(!contains(&image.bytes, b"GPS") && !contains(&image.bytes, b"xmpmeta"));
    assert_eq!(image.bytes[20], 0x10, "флаги EXIF и XMP сняты, альфа осталась");
    assert_eq!(u32::from_le_bytes(image.bytes[4..8].try_into().unwrap()) as usize, image.bytes.len() - 8, "размер RIFF пересчитан");

    let mut truncated = lossless.clone();
    truncated.truncate(truncated.len() - 4);
    assert_eq!(code(&truncated), CODE_CORRUPT);
    assert_eq!(code(&riff(&[riff_chunk(b"EXIF", b"x")])), CODE_CORRUPT);
    assert_eq!(code(&riff(&[vp8l(40, 40)])), CODE_TOO_SMALL);
}

#[test]
fn rejects_ambiguous_frames_and_strips_data_after_jpeg_scans() {
    let mut progressive = jpeg(320, 200, false);
    progressive.extend(segment(0xe1, b"Exif GPS"));
    progressive.extend(segment(0xda, &[1, 1, 0, 0, 0x3f, 0]));
    progressive.extend_from_slice(&[0x12, 0xff, 0xd0, 0x34, 0xff, 0xd9]);
    progressive.extend_from_slice(b"GPS\xff\xd9");
    let clean = inspect_uploaded_image(&progressive).expect("два скана");
    assert!(!contains(&clean.bytes, b"GPS"));
    assert!(clean.bytes.ends_with(&[0x12, 0xff, 0xd0, 0x34, 0xff, 0xd9]));
    assert_eq!(code(&riff(&[vp8x(100, 100, 0), vp8l(9000, 100)])), CODE_CORRUPT);
    assert_eq!(code(&riff(&[vp8l(100, 100), vp8l(100, 100)])), CODE_CORRUPT);
    assert_eq!(code(&riff(&[vp8x(100, 100, 2), riff_chunk(b"ANIM", &[0; 6])])), CODE_UNSUPPORTED);
    assert_eq!(code(&png(100, 100, &[chunk(b"acTL", &[0; 8])])), CODE_UNSUPPORTED);
}

#[test]
fn mime_round_trip() {
    for format in [UploadedImageFormat::Png, UploadedImageFormat::Jpeg, UploadedImageFormat::Webp] {
        assert_eq!(UploadedImageFormat::from_mime(format.mime()), Some(format));
    }
    assert_eq!(UploadedImageFormat::from_mime("image/svg+xml"), None);
    assert!(!is_image_hash("ABC"));
}
