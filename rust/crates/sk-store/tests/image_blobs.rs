//! Свои картинки игроков по хешу (этап В5): адрес задаёт содержимое,
//! подменённая запись не читается, тип — только из списка, база переживает
//! переоткрытие.

use std::sync::Arc;

use sk_store::images::{ImageRead, StoredImage};
use sk_store::{CommitRequest, EventStore, StoreOptions, VersionOnlyReducer};

#[test]
fn image_is_atomic_with_its_event_and_scoped_to_the_campaign() {
    let dir = tempfile::tempdir().expect("каталог");
    let store = open(&dir.path().join("skazanie.sqlite"));
    let bytes = b"image body".to_vec();
    let hash = sk_core::hash::sha256_hex(&bytes);
    let request = |hash: &str| CommitRequest {
        campaign_id: "PORTRAITS".into(),
        idempotency_key: "upload".into(),
        events: vec![serde_json::json!({ "event_type": "CustomImageSet", "payload": { "image": { "hash": hash, "mime": "image/png" } } })],
        image: Some(Arc::new(StoredImage { mime: "image/png".into(), bytes: bytes.clone() })),
        ..Default::default()
    };
    assert_eq!(store.commit(request("wrong")).expect_err("чужой хеш").code, "IMAGE_BLOB_MISMATCH");
    assert_eq!(store.image_blob(&hash).expect("чтение"), ImageRead::Missing, "файл откачен вместе с событием");
    assert!(store.get_by_idempotency_key("PORTRAITS", "upload").expect("чтение").is_none());
    let saved = store.commit(request(&hash)).expect("запись");
    assert!(store.commit(request(&hash)).expect("повтор").duplicate);
    assert_eq!(saved.state_version, 1);
    assert!(matches!(store.campaign_image("PORTRAITS", &hash).expect("своя"), ImageRead::Found(_)));
    assert_eq!(store.campaign_image("OTHER", &hash).expect("чужая"), ImageRead::Missing);
}


fn open(path: &std::path::Path) -> EventStore {
    EventStore::open(path, Arc::new(VersionOnlyReducer), StoreOptions::default()).expect("база")
}

#[test]
fn image_blob_is_read_only_by_its_own_hash() {
    let dir = tempfile::tempdir().expect("каталог");
    let path = dir.path().join("skazanie.sqlite");
    let store = open(&path);
    let bytes = b"\x89PNG\r\n\x1a\nnot really decoded here".to_vec();
    let hash = store.put_image_blob("image/png", &bytes).expect("запись");
    assert_eq!(hash, sk_core::hash::sha256_hex(&bytes));
    // Повтор того же файла — тот же адрес, вторая запись не появляется.
    assert_eq!(store.put_image_blob("image/png", &bytes).expect("повтор"), hash);
    let count: i64 = store.with_connection_mut(|conn| Ok(conn.query_row("SELECT COUNT(*) FROM image_blobs", [], |row| row.get(0))?)).expect("счёт");
    assert_eq!(count, 1);
    assert_eq!(store.image_blob(&hash).expect("чтение"), ImageRead::Found(StoredImage { mime: "image/png".into(), bytes: bytes.clone() }));
    assert_eq!(store.image_blob(&"0".repeat(64)).expect("чтение"), ImageRead::Missing);
    assert_eq!(store.image_blob("../../etc/passwd").expect("чтение"), ImageRead::Corrupt);

    // Тип вне списка и пустой файл хранилище не принимает.
    assert_eq!(store.put_image_blob("image/svg+xml", b"<svg/>").expect_err("SVG").code, "IMAGE_BLOB_TYPE");
    assert_eq!(store.put_image_blob("image/png", b"").expect_err("пусто").code, "IMAGE_BLOB_SIZE");

    // Подменённое тело не отдаётся.
    store
        .with_connection_mut(|conn| Ok(conn.execute("UPDATE image_blobs SET body = ?1 WHERE hash = ?2", rusqlite::params![b"<html>".to_vec(), hash])?))
        .expect("подмена");
    assert_eq!(store.image_blob(&hash).expect("чтение"), ImageRead::Corrupt);
    // Повторная запись того же файла восстанавливает адрес.
    store.put_image_blob("image/png", &bytes).expect("восстановление");
    drop(store);
    let reopened = open(&path);
    assert!(matches!(reopened.image_blob(&hash).expect("чтение"), ImageRead::Found(found) if found.bytes == bytes));
}
