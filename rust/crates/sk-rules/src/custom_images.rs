//! Свои картинки: портрет героя и изображение предмета (этап В5 плана
//! `docs/vision-plan.md`). Модуля JS у файла нет: правило появилось уже на
//! Rust.
//!
//! Байты картинки проверяет и кладёт по хешу маршрут сервера
//! (`sk-infra` `uploaded_image`, `sk-store` `images`); кампания хранит только
//! привязку — команда `SetCustomImage` → проверка [`check`] → событие
//! `CustomImageSet` → редьюсер [`apply_set`], поэтому привязка переживает
//! перезапуск и replay. Картинка — **оформление**: на механику не влияет.
//!
//! Раздел `mechanics.custom_images` необязателен: `{ heroes: { <hero_id>:
//! запись }, items: { <item_id>: запись } }`. В кампании без своих картинок
//! его нет, поэтому старые кампании, снимки и нормализация не меняются.
//! Картинка предмета привязана к его `id` и уходит вместе с вещью к другому
//! герою.
//!
//! Права решает сервер. Маршрут передаёт полномочие полем контекста
//! [`CONTEXT_KEY`]: `{ admin, hero_ids }` — ведущий (администратор или
//! владелец кампании) и герои самого пользователя. Портрет меняет хозяин
//! героя или ведущий; картинку предмета — хозяин героя, у которого вещь, или
//! ведущий. Без поля контекста команда отклоняется: ни модель, ни Режиссёр её
//! не подадут.
//!
//! Проекция ([`overlay_players`]) подставляет адрес картинки в `portrait`
//! героя и `image` вещи с меткой `portraitCustom` / `imageCustom`; прежний
//! портрет из листа отряда остаётся в каноническом герое и возвращается, когда
//! своя картинка снята (`image: null`).

use serde_json::{json, Map, Value};
use sk_core::js;

/// Тип команды.
pub const COMMAND_TYPE: &str = "SetCustomImage";
/// Тип события.
pub const EVENT_TYPE: &str = "CustomImageSet";
/// Раздел `mechanics`.
pub const STATE_KEY: &str = "custom_images";
/// Поле контекста разбора с полномочием пользователя.
pub const CONTEXT_KEY: &str = "customImageAuthority";
/// Версия формы события.
pub const SCHEMA_VERSION: i64 = 1;
/// Цели.
pub const TARGET_HERO: &str = "hero";
pub const TARGET_ITEM: &str = "item";

/// Нет полномочия на эту цель.
pub const CODE_FORBIDDEN: &str = "CUSTOM_IMAGE_FORBIDDEN";
/// Цель названа неверно.
pub const CODE_TARGET_INVALID: &str = "CUSTOM_IMAGE_TARGET_INVALID";
/// Героя или вещи нет в кампании.
pub const CODE_TARGET_UNKNOWN: &str = "CUSTOM_IMAGE_TARGET_UNKNOWN";
/// Запись картинки не той формы.
pub const CODE_INVALID: &str = "CUSTOM_IMAGE_INVALID";
/// Своей картинки нет — возвращать нечего.
pub const CODE_ABSENT: &str = "CUSTOM_IMAGE_ABSENT";

/// Пределы записи (повторяют загрузку `sk-infra` `uploaded_image`).
const MIN_SIDE: i64 = 64;
const MAX_SIDE: i64 = 2048;
const MAX_BYTES: i64 = 2 * 1024 * 1024;
const MIME_TYPES: [&str; 3] = ["image/png", "image/jpeg", "image/webp"];

/// Адрес отдачи картинки кампании.
pub fn image_url(campaign_id: &str, hash: &str) -> String {
    format!("/api/campaigns/{campaign_id}/custom-images/{hash}")
}

fn is_hash(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn url_matches(url: &str, hash: &str) -> bool {
    let Some(rest) = url.strip_prefix("/api/campaigns/") else { return false };
    let Some((campaign, tail)) = rest.split_once('/') else { return false };
    !campaign.is_empty() && campaign.len() <= 120 && campaign.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-') && tail == format!("custom-images/{hash}")
}

fn side(value: Option<&Value>, low: i64, high: i64) -> Option<i64> {
    let number = value.and_then(Value::as_i64)?;
    (low..=high).contains(&number).then_some(number)
}

/// Запись картинки в каноническом виде; `None` — не той формы.
pub fn image_record(value: Option<&Value>) -> Option<Value> {
    let source = value?.as_object()?;
    let text = |key: &str| source.get(key).and_then(Value::as_str);
    let hash = text("hash").filter(|hash| is_hash(hash))?;
    let mime = text("mime").filter(|mime| MIME_TYPES.contains(mime))?;
    let url = text("url").filter(|url| url_matches(url, hash))?;
    let width = side(source.get("width"), MIN_SIDE, MAX_SIDE)?;
    let height = side(source.get("height"), MIN_SIDE, MAX_SIDE)?;
    let bytes = side(source.get("bytes"), 1, MAX_BYTES)?;
    Some(json!({ "hash": hash, "mime": mime, "width": width, "height": height, "bytes": bytes, "url": url }))
}

fn section(state: &Value) -> Option<&Map<String, Value>> {
    sk_core::game::mechanics(state).get(STATE_KEY).and_then(Value::as_object)
}

/// Своя картинка героя.
pub fn hero_image<'a>(state: &'a Value, hero_id: &str) -> Option<&'a Value> {
    section(state)?.get("heroes")?.get(hero_id).filter(|record| record.is_object())
}

/// Своя картинка вещи.
pub fn item_image<'a>(state: &'a Value, item_id: &str) -> Option<&'a Value> {
    section(state)?.get("items")?.get(item_id).filter(|record| record.is_object())
}

fn players(state: &Value) -> &[Value] {
    state.get("players").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

/// Герой отряда по `id`.
fn hero<'a>(state: &'a Value, hero_id: &str) -> Option<&'a Value> {
    players(state).iter().find(|player| js::s(player.get("id")) == hero_id)
}

/// В старых кампаниях id вещей могут повторяться. Такой id не определяет
/// единственный экземпляр и не даёт права менять картинку всем его тёзкам.
pub fn unique_holder<'a>(state: &'a Value, item_id: &str) -> Option<&'a Value> {
    let mut holder = None;
    for player in players(state) {
        for item in player.get("inventory").and_then(Value::as_array).into_iter().flatten() {
            if item.get("id").and_then(Value::as_str) == Some(item_id) {
                if holder.is_some() {
                    return None;
                }
                holder = Some(player);
            }
        }
    }
    holder
}

/// Проверка `SetCustomImage` (блок Rust без оператора JS). Команда
/// дополняется целью, текущей картинкой (`previous`) и записью в
/// каноническом виде.
pub fn check(command: &mut Value, state: &Value, authority: Option<&Value>) -> Result<(), (String, &'static str)> {
    let refuse = |message: &str, code: &'static str| Err((message.to_string(), code));
    let Some(authority) = authority.filter(|value| value.is_object()) else {
        return refuse("Картинку меняет только хозяин героя или ведущий", CODE_FORBIDDEN);
    };
    let target = js::s(command.get("target"));
    if target != TARGET_HERO && target != TARGET_ITEM {
        return refuse("Картинка ставится герою или предмету", CODE_TARGET_INVALID);
    }
    let hero_id = js::s(command.get("hero_id"));
    if hero_id.is_empty() || hero(state, &hero_id).is_none() {
        return refuse("Такого героя в кампании нет", CODE_TARGET_UNKNOWN);
    }
    let item_id = if target == TARGET_ITEM {
        let item_id = js::s(command.get("item_id"));
        if item_id.is_empty() || unique_holder(state, &item_id).is_none_or(|holder| js::s(holder.get("id")) != hero_id) {
            return refuse("Вещь не найдена или её номер повторяется", CODE_TARGET_UNKNOWN);
        }
        Some(item_id)
    } else {
        None
    };
    let admin = js::is_true(authority.get("admin"));
    let own = authority.get("hero_ids").and_then(Value::as_array).is_some_and(|ids| ids.iter().any(|id| js::s(Some(id)) == hero_id));
    if !admin && !own {
        let message = if target == TARGET_HERO { "Портрет меняет только хозяин героя или ведущий" } else { "Картинку вещи меняет только тот, у кого она, или ведущий" };
        return refuse(message, CODE_FORBIDDEN);
    }
    let previous = match &item_id {
        Some(item_id) => item_image(state, item_id),
        None => hero_image(state, &hero_id),
    }
    .cloned();
    let image = match command.get("image") {
        None | Some(Value::Null) => {
            if previous.is_none() {
                return refuse("Своей картинки нет — возвращать нечего", CODE_ABSENT);
            }
            Value::Null
        }
        Some(value) => match image_record(Some(value)) {
            Some(record) => record,
            None => return refuse("Картинка не прошла проверку сервера", CODE_INVALID),
        },
    };
    let Some(map) = command.as_object_mut() else { return refuse("Команда должна быть объектом", CODE_INVALID) };
    map.insert("target".into(), Value::String(target));
    map.insert("hero_id".into(), Value::String(hero_id));
    map.insert("item_id".into(), item_id.map_or(Value::Null, Value::String));
    map.insert("image".into(), image);
    map.insert("previous_image".into(), previous.unwrap_or(Value::Null));
    Ok(())
}

/// Полезная нагрузка события по проверенной команде.
pub fn event_payload(command: &Value) -> Value {
    let field = |key: &str| command.get(key).cloned().unwrap_or(Value::Null);
    json!({
        "schema_version": SCHEMA_VERSION,
        "request_fingerprint": field("request_fingerprint"),
        "target": field("target"),
        "hero_id": field("hero_id"),
        "item_id": field("item_id"),
        "image": field("image"),
        "previous": field("previous_image"),
    })
}

/// Редьюсер `CustomImageSet`: запись ставится или снимается; пустой раздел
/// удаляется.
pub fn apply_set(state: &mut Value, event: &sk_core::Event) {
    let payload = &event.payload;
    let target = js::s(payload.get("target"));
    let (bucket, key) = match target.as_str() {
        TARGET_HERO => ("heroes", js::s(payload.get("hero_id"))),
        TARGET_ITEM => ("items", js::s(payload.get("item_id"))),
        _ => return,
    };
    if key.is_empty() {
        return;
    }
    set_record(state, bucket, key, image_record(payload.get("image")));
}

fn set_record(state: &mut Value, bucket: &str, key: String, record: Option<Value>) {
    let Some(root) = state.as_object_mut() else { return };
    let mechanics = root.entry("mechanics").or_insert_with(|| json!({}));
    let Some(mechanics) = mechanics.as_object_mut() else { return };
    let section = mechanics.entry(STATE_KEY).or_insert_with(|| json!({}));
    if !section.is_object() {
        *section = json!({});
    }
    let Some(section_map) = section.as_object_mut() else { return };
    let entries = section_map.entry(bucket).or_insert_with(|| json!({}));
    if !entries.is_object() {
        *entries = json!({});
    }
    if let Some(entries) = entries.as_object_mut() {
        match record {
            Some(record) => {
                entries.insert(key, record);
            }
            None => {
                entries.shift_remove(&key);
            }
        }
    }
    section_map.retain(|_, entries| entries.as_object().is_some_and(|map| !map.is_empty()));
    if section_map.is_empty() {
        mechanics.shift_remove(STATE_KEY);
    }
}

/// Передача создаёт новый id. Сохраняем рисунок нового экземпляра, но
/// не заменяем рисунок существующей стопки, в которую он влился.
pub fn transfer_item_image(state: &mut Value, event: &sk_core::Event) {
    let payload = &event.payload;
    let Some(source) = payload.get("item_id").and_then(Value::as_str) else { return };
    let Some(record) = item_image(state, source).cloned() else { return };
    let remaining = players(state).iter().any(|player| {
        player.get("inventory").and_then(Value::as_array).into_iter().flatten().any(|item| item["id"] == source)
    });
    let target = payload["item"]["id"].as_str().filter(|id| {
        unique_holder(state, id).is_some_and(|player| player["id"] == payload["to_actor_id"])
    });
    if let Some(target) = target {
        set_record(state, "items", target.to_owned(), Some(record));
    }
    if !remaining {
        set_record(state, "items", source.to_owned(), None);
    }
}

/// Поля импортированного состояния не должны превращаться во внешние ссылки.
fn local_url(state: &Value, record: &Value) -> Option<Value> {
    let campaign = state.get("sessionCode")?.as_str()?;
    let hash = record.get("hash")?.as_str().filter(|hash| is_hash(hash))?;
    let url = record.get("url")?.as_str()?;
    (url_matches(url, hash) && url == image_url(campaign, hash)).then(|| Value::String(url.to_string()))
}

/// Проекция: своя картинка героя — в `portrait` (с `portraitCustom: true` и
/// `portraitPosition: center`), вещи — в `image` (с `imageCustom: true`, без
/// кадра атласа). Видит её тот, кто видит героя и вещь в проекции.
pub fn overlay_players(state: &Value, players: &mut [Value]) {
    if section(state).is_none() {
        return;
    }
    for player in players {
        let hero_id = js::s(player.get("id"));
        let Some(map) = player.as_object_mut() else { continue };
        if let Some(url) = hero_image(state, &hero_id).and_then(|record| local_url(state, record)) {
            map.insert("portrait".into(), url);
            map.insert("portraitPosition".into(), Value::String("center".into()));
            map.insert("portraitCustom".into(), Value::Bool(true));
        }
        let Some(Value::Array(items)) = map.get_mut("inventory") else { continue };
        for item in items {
            let item_id = js::s(item.get("id"));
            let Some(url) = item_image(state, &item_id).and_then(|record| local_url(state, record)) else { continue };
            if unique_holder(state, &item_id).is_none() {
                continue;
            }
            if let Some(item) = item.as_object_mut() {
                item.insert("image".into(), url);
                item.shift_remove("imagePosition");
                item.insert("imageCustom".into(), Value::Bool(true));
            }
        }
    }
}

/// Хеши своих картинок, которые видны в проекции зрителя: портреты героев и
/// картинки вещей в его `players`. Отдача файла сверяется с этим списком.
pub fn visible_hashes(state: &Value, projected: &Value) -> Vec<String> {
    let mut hashes = Vec::new();
    let mut take = |record: Option<&Value>, url: Option<&Value>| {
        let Some(record) = record else { return };
        let Some(local) = local_url(state, record) else { return };
        if url == Some(&local) {
            let hash = js::s(record.get("hash"));
            if !hashes.contains(&hash) {
                hashes.push(hash);
            }
        }
    };
    for player in players(projected) {
        if js::is_true(player.get("portraitCustom")) {
            take(hero_image(state, &js::s(player.get("id"))), player.get("portrait"));
        }
        for item in player.get("inventory").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]) {
            if js::is_true(item.get("imageCustom")) {
                take(item_image(state, &js::s(item.get("id"))), item.get("image"));
            }
        }
    }
    hashes
}

/// Строка летописи события.
pub fn summary(payload: &Value) -> String {
    let set = payload.get("image").is_some_and(Value::is_object);
    match (js::s(payload.get("target")).as_str(), set) {
        (TARGET_HERO, true) => "Герой получает новый портрет".to_string(),
        (TARGET_HERO, false) => "Герою возвращён прежний портрет".to_string(),
        (_, true) => "У вещи новая картинка".to_string(),
        (_, false) => "Вещи возвращена прежняя картинка".to_string(),
    }
}
