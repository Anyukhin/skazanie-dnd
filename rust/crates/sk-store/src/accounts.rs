//! Учётные записи, сессии, членство в кампаниях, приглашения и настройки ИИ
//! кампании — перенос `server/store.mjs` в ту же базу SQLite.
//!
//! Записи хранятся тем же JSON, что в `storage/auth.json`, а пароли — тем же
//! scrypt (N=16384, r=8, p=1, 64 байта, соль — hex-строка), поэтому прежние
//! аккаунты переносятся (`import_auth_file`) и входят со старыми паролями.
//! Тексты отказов — как в JS: их видит игрок.

use std::path::Path;
use std::sync::{Arc, Mutex};

use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};

use crate::error::{StoreError, StoreResult};

mod guest_recovery;
pub use guest_recovery::{RecoveryAction, RecoveredGuest};

const SESSION_TTL_MS: i64 = 30 * 24 * 60 * 60 * 1000;

/// Отказ операции с аккаунтом: текст для игрока и необязательный код.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
#[error("{message}")]
pub struct AccountError {
    pub message: String,
    pub code: Option<&'static str>,
}

impl AccountError {
    fn new(message: impl Into<String>) -> Self {
        Self { message: message.into(), code: None }
    }
}

impl From<StoreError> for AccountError {
    fn from(error: StoreError) -> Self {
        Self { message: error.message, code: Some(error.code) }
    }
}

impl From<rusqlite::Error> for AccountError {
    fn from(error: rusqlite::Error) -> Self {
        StoreError::from(error).into()
    }
}

impl From<serde_json::Error> for AccountError {
    fn from(error: serde_json::Error) -> Self {
        StoreError::from(error).into()
    }
}

pub type AccountResult<T> = Result<T, AccountError>;

/// Настройки ИИ кампании (`getCampaignAiSettings`).
#[derive(Debug, Clone, PartialEq)]
pub struct CampaignAiSettings {
    pub model: String,
    pub narrator_style: String,
    pub improv_mode: String,
    pub reasoning_level: String,
}

impl CampaignAiSettings {
    pub fn to_json(&self) -> Value {
        json!({ "model": self.model, "narratorStyle": self.narrator_style, "improvMode": self.improv_mode, "reasoningLevel": self.reasoning_level })
    }
}

/// Изменение доступа пользователя (`updateUserAccess`).
#[derive(Debug, Clone, Default)]
pub struct AccessPatch {
    pub hero_ids: Option<Vec<String>>,
    pub name: Option<String>,
    pub role: Option<String>,
    /// `Some(None)` — сбросить режим движка, `Some(Some("enforce"))` — включить.
    pub engine_mode: Option<Option<String>>,
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    body TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS memberships (
    campaign_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    body TEXT NOT NULL,
    PRIMARY KEY (campaign_id, user_id)
);
CREATE TABLE IF NOT EXISTS invites (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    seq INTEGER NOT NULL,
    body TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS campaign_settings (
    campaign_id TEXT PRIMARY KEY,
    body TEXT NOT NULL
);
";

/// Аккаунты поверх базы хранилища.
pub struct Accounts {
    conn: Mutex<Connection>,
    clock: Arc<dyn Fn() -> i64 + Send + Sync>,
    sessions: SessionMode,
}

enum SessionMode {
    Normal,
    Friends { owner_hash: String },
    OwnerConflict,
}

// Точка не входит в алфавит обычного токена. Префикс сам по себе не даёт прав:
// в SQLite сверяется хеш всей cookie, для владельца он зависит и от ключа запуска.
const OWNER_PREFIX: &str = "owner.";

fn token_hash(token: &str) -> String {
    sk_core::hash::sha256_hex(token)
}

fn random_token() -> String {
    let bytes: [u8; 32] = rand::random();
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn random_salt() -> String {
    let bytes: [u8; 16] = rand::random();
    hex_encode(&bytes)
}

fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// `scrypt(password, salt, 64)` с параметрами Node по умолчанию.
fn scrypt_hash(password: &str, salt: &str) -> Vec<u8> {
    let params = scrypt::Params::new(14, 8, 1).expect("параметры scrypt Node");
    let mut output = vec![0u8; 64];
    scrypt::scrypt(password.as_bytes(), salt.as_bytes(), &params, &mut output).expect("scrypt");
    output
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    left.len() == right.len() && left.iter().zip(right).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
}

fn hero_id_ok(id: &str) -> bool {
    (1..=40).contains(&id.chars().count()) && id.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-')
}

/// `normalizeHeroIds(heroIds)`.
fn normalize_hero_ids(hero_ids: &[String]) -> Vec<String> {
    let mut result: Vec<String> = Vec::new();
    for id in hero_ids {
        if hero_id_ok(id) && !result.contains(id) {
            result.push(id.clone());
        }
    }
    result
}

/// `/^\S+@\S+\.\S+$/.test(email)` (`store.mjs:111`): пробелов (`\s` JS,
/// с BOM) нет нигде, есть `@` не первым символом, а после него — точка не
/// сразу за `@` и не последним символом.
fn email_shaped(email: &str) -> bool {
    let chars: Vec<char> = email.chars().collect();
    if chars.iter().any(|ch| sk_core::text::is_js_space(*ch)) {
        return false;
    }
    let Some(at) = chars.iter().enumerate().skip(1).find(|(_, ch)| **ch == '@').map(|(index, _)| index) else { return false };
    chars.len() >= 2 && (at + 2..chars.len().saturating_sub(1)).any(|index| chars[index] == '.')
}

/// `normalizeCampaignId(campaignId)`.
pub fn normalize_campaign_id(campaign_id: &str) -> AccountResult<String> {
    let normalized = campaign_id.to_uppercase();
    let valid = (3..=24).contains(&normalized.chars().count()) && normalized.chars().all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit() || ch == '-');
    if !valid {
        return Err(AccountError::new("Некорректный код кампании"));
    }
    Ok(normalized)
}

fn strings(value: Option<&Value>) -> Vec<String> {
    value.and_then(Value::as_array).map(|list| list.iter().map(|item| sk_core::js::s(Some(item))).collect()).unwrap_or_default()
}

pub fn nickname_key(name: &str) -> String {
    name.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

impl Accounts {
    pub fn open(path: impl AsRef<Path>) -> StoreResult<Self> {
        if let Some(parent) = path.as_ref().parent() {
            std::fs::create_dir_all(parent).map_err(|error| StoreError::new("EVENT_STORE_ERROR", format!("Каталог хранилища: {error}")))?;
        }
        Self::with_connection(Connection::open(path)?)
    }

    pub fn in_memory() -> StoreResult<Self> {
        Self::with_connection(Connection::open_in_memory()?)
    }

    fn with_connection(conn: Connection) -> StoreResult<Self> {
        conn.busy_timeout(std::time::Duration::from_secs(30))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.execute_batch(SCHEMA)?;
        Ok(Self { conn: Mutex::new(conn), clock: Arc::new(sk_core::clock::now_ms), sessions: SessionMode::Normal })
    }

    /// Часы для тестов сроков.
    pub fn with_clock(mut self, clock: Arc<dyn Fn() -> i64 + Send + Sync>) -> Self {
        self.clock = clock;
        self
    }

    /// Проверка при открытии нужна и для прежних cookie владельца: в обычном
    /// режиме с прошлого запуска могли появиться другие администраторы.
    pub fn with_friends_mode(mut self, owner_hash: &str) -> AccountResult<Self> {
        let owner = Self::friends_owner(&self.lock());
        self.sessions = match owner {
            Ok(_) => SessionMode::Friends { owner_hash: owner_hash.to_owned() },
            Err(error) if error.code == Some("OWNER_CONFLICT") => SessionMode::OwnerConflict,
            Err(error) => return Err(error),
        };
        Ok(self)
    }

    fn now(&self) -> i64 {
        (self.clock)()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn users(conn: &Connection) -> AccountResult<Vec<Value>> {
        let mut statement = conn.prepare_cached("SELECT body FROM users ORDER BY rowid")?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        rows.map(|row| Ok(serde_json::from_str(&row?)?)).collect()
    }

    fn user_by(conn: &Connection, column: &str, value: &str) -> AccountResult<Option<Value>> {
        let sql = format!("SELECT body FROM users WHERE {column} = ?1");
        let body: Option<String> = conn.query_row(&sql, params![value], |row| row.get(0)).optional()?;
        Ok(match body {
            Some(text) => Some(serde_json::from_str(&text)?),
            None => None,
        })
    }

    fn memberships(conn: &Connection) -> AccountResult<Vec<Value>> {
        let mut statement = conn.prepare_cached("SELECT body FROM memberships ORDER BY seq")?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        rows.map(|row| Ok(serde_json::from_str(&row?)?)).collect()
    }

    fn save_membership(conn: &Connection, membership: &Value) -> AccountResult<()> {
        let campaign = sk_core::js::s(membership.get("campaignId"));
        let user = sk_core::js::s(membership.get("userId"));
        let seq: i64 = conn.query_row("SELECT COALESCE(MAX(seq), 0) + 1 FROM memberships", [], |row| row.get(0))?;
        conn.execute(
            "INSERT INTO memberships (campaign_id, user_id, seq, body) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(campaign_id, user_id) DO UPDATE SET body = excluded.body",
            params![campaign, user, seq, serde_json::to_string(membership)?],
        )?;
        Ok(())
    }

    fn save_user(conn: &Connection, user: &Value) -> AccountResult<()> {
        conn.execute(
            "INSERT INTO users (id, email, body) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET email = excluded.email, body = excluded.body",
            params![sk_core::js::s(user.get("id")), sk_core::js::s(user.get("email")), serde_json::to_string(user)?],
        )?;
        Ok(())
    }

    /// `publicUser(user, db)`.
    fn public_user(user: &Value, memberships: &[Value]) -> Value {
        let user_id = sk_core::js::s(user.get("id"));
        let campaign_memberships: Vec<Value> = memberships
            .iter()
            .filter(|membership| sk_core::js::s(membership.get("userId")) == user_id && membership.get("status").and_then(Value::as_str) != Some("revoked"))
            .map(|membership| {
                let mut entry = Map::new();
                for key in ["campaignId", "role"] {
                    if let Some(value) = membership.get(key) {
                        entry.insert(key.into(), value.clone());
                    }
                }
                entry.insert("heroIds".into(), membership.get("heroIds").filter(|v| !v.is_null()).cloned().unwrap_or_else(|| json!([])));
                if let Some(value) = membership.get("joinedAt") {
                    entry.insert("joinedAt".into(), value.clone());
                }
                Value::Object(entry)
            })
            .collect();
        let mut result = Map::new();
        for key in ["id", "email", "name"] {
            if let Some(value) = user.get(key) {
                result.insert(key.into(), value.clone());
            }
        }
        if user["guest"] == true || user["friendsOwner"] == true {
            result.insert("email".into(), json!(""));
        }
        if user["guest"] == true {
            result.insert("guest".into(), Value::Bool(true));
        }
        result.insert("heroIds".into(), user.get("heroIds").filter(|v| !v.is_null()).cloned().unwrap_or_else(|| json!([])));
        result.insert("campaignMemberships".into(), Value::Array(campaign_memberships));
        result.insert("role".into(), user.get("role").filter(|v| !v.is_null()).cloned().unwrap_or_else(|| json!("player")));
        result.insert("engineMode".into(), if user.get("engineMode").and_then(Value::as_str) == Some("enforce") { json!("enforce") } else { Value::Null });
        if let Some(value) = user.get("createdAt") {
            result.insert("createdAt".into(), value.clone());
        }
        Value::Object(result)
    }

    fn public(&self, conn: &Connection, user: &Value) -> AccountResult<Value> {
        Ok(Self::public_user(user, &Self::memberships(conn)?))
    }

    fn build_user(&self, email: &str, password: &str, name: &str, role: &str) -> AccountResult<Value> {
        let normalized = sk_core::text::lower(sk_core::text::trim(email));
        if !email_shaped(&normalized) {
            return Err(AccountError::new("Укажите корректную почту"));
        }
        // `String(password || '').length < 10` — длина в единицах UTF-16.
        if password.encode_utf16().count() < 10 {
            return Err(AccountError::new("Пароль должен содержать не менее 10 символов"));
        }
        let salt = random_salt();
        let hash = hex_encode(&scrypt_hash(password, &salt));
        let conn = self.lock();
        let existing = Self::users(&conn)?;
        if existing.iter().any(|user| user.get("email").and_then(Value::as_str) == Some(normalized.as_str())) {
            return Err(AccountError::new("Аккаунт с такой почтой уже существует"));
        }
        if role == "admin" && existing.iter().any(|user| user.get("role").and_then(Value::as_str) == Some("admin")) {
            return Err(AccountError::new("Учётная запись администратора уже создана"));
        }
        let trimmed_name: String = sk_core::text::head(sk_core::text::trim(name), 60);
        let display = if trimmed_name.is_empty() { normalized.split('@').next().unwrap_or_default().to_string() } else { trimmed_name };
        let user = json!({
            "id": sk_core::hash::uuid_v4(),
            "email": normalized,
            "name": display,
            "passwordSalt": salt,
            "passwordHash": hash,
            "heroIds": [],
            "role": role,
            "createdAt": self.now(),
        });
        Self::save_user(&conn, &user)?;
        self.public(&conn, &user)
    }

    /// `registerUser(input)`.
    pub fn register_user(&self, email: &str, password: &str, name: &str) -> AccountResult<Value> {
        self.build_user(email, password, name, "player")
    }

    /// `hasAdmin()`.
    pub fn has_admin(&self) -> AccountResult<bool> {
        let conn = self.lock();
        Ok(Self::users(&conn)?.iter().any(|user| user.get("role").and_then(Value::as_str) == Some("admin")))
    }

    fn friends_owner(conn: &Connection) -> AccountResult<Option<Value>> {
        let mut admins = Self::users(conn)?.into_iter().filter(|user| user["role"] == "admin");
        let owner = admins.next();
        if admins.next().is_some() || owner.as_ref().is_some_and(|user| {
            user["guest"] == true || user["disabled"] == true || (!user["status"].is_null() && user["status"] != "active")
                || !user["id"].as_str().is_some_and(|id| !id.is_empty())
        }) {
            return Err(AccountError { message: "Нужен единственный действующий администратор".into(), code: Some("OWNER_CONFLICT") });
        }
        Ok(owner)
    }

    /// Вызывается после проверки ключа владельца. Проверка роли, создание
    /// беспарольной записи и выдача сессии происходят в одной транзакции.
    pub fn friends_owner_session(&self, nickname: &str) -> AccountResult<(Value, String)> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let existing = Self::friends_owner(&tx)?;
        if !matches!(self.sessions, SessionMode::Friends { .. }) {
            return Err(AccountError::new("Вход владельца недоступен"));
        }
        let user = if let Some(user) = existing {
            user
        } else {
            let name = sk_core::text::trim(nickname);
            let name = if name.is_empty() { "Администратор" } else { name };
            if name.encode_utf16().count() > 60 || name.chars().any(char::is_control) {
                return Err(AccountError { message: "Введите никнейм от 1 до 60 символов".into(), code: Some("INVALID_NICKNAME") });
            }
            let id = sk_core::hash::uuid_v4();
            let user = json!({
                "id": id, "email": format!("owner:{id}"), "friendsOwner": true, "name": name,
                "role": "admin", "heroIds": [], "createdAt": self.now(),
            });
            Self::save_user(&tx, &user)?;
            user
        };
        let token = format!("{OWNER_PREFIX}{}", random_token());
        self.save_session(&tx, &sk_core::js::s(user.get("id")), &token)?;
        let public = self.public(&tx, &user)?;
        tx.commit()?;
        Ok((public, token))
    }

    /// `createAdmin(input, setupToken)`; `expected` — `ADMIN_SETUP_TOKEN`.
    pub fn create_admin(&self, email: &str, password: &str, name: &str, setup_token: &str, expected: &str) -> AccountResult<Value> {
        if expected.is_empty() || setup_token != expected {
            return Err(AccountError::new("Неверный код первоначальной настройки"));
        }
        if self.has_admin()? {
            return Err(AccountError::new("Учётная запись администратора уже создана"));
        }
        self.build_user(email, password, name, "admin")
    }

    /// `verifyUser(email, password)`. Как в JS (`await scrypt`), хеш
    /// считается **без** замка базы: вход одного игрока не останавливает
    /// чтение сессий и настроек другими запросами.
    pub fn verify_user(&self, email: &str, password: &str) -> AccountResult<Option<Value>> {
        let normalized = sk_core::text::lower(sk_core::text::trim(email));
        let Some(user) = Self::user_by(&self.lock(), "email", &normalized)? else { return Ok(None) };
        if user["guest"] == true || user["friendsOwner"] == true {
            return Ok(None);
        }
        let salt = sk_core::js::s(user.get("passwordSalt"));
        let expected = decode_hex(&sk_core::js::s(user.get("passwordHash")));
        let actual = scrypt_hash(password, &salt);
        if constant_time_eq(&actual, &expected) {
            let conn = self.lock();
            Ok(Some(self.public(&conn, &user)?))
        } else {
            Ok(None)
        }
    }

    /// `createSession(userId)` — токен для cookie; в базе только его хеш.
    pub fn create_session(&self, user_id: &str) -> AccountResult<String> {
        self.insert_session(&self.lock(), user_id)
    }

    fn insert_session(&self, conn: &Connection, user_id: &str) -> AccountResult<String> {
        let token = random_token();
        self.save_session(conn, user_id, &token)?;
        Ok(token)
    }

    fn save_session(&self, conn: &Connection, user_id: &str, token: &str) -> AccountResult<()> {
        conn.execute("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)", params![self.session_key(token), user_id, self.now() + SESSION_TTL_MS])?;
        Ok(())
    }

    /// Для гостя хеш сохраняется при смене режима и перезапуске.
    pub fn session_key(&self, token: &str) -> String {
        if let SessionMode::Friends { owner_hash } = &self.sessions {
            if token.starts_with(OWNER_PREFIX) {
                return format!("owner:{}", token_hash(&format!("{owner_hash}:{token}")));
            }
        }
        Self::session_key_for_token(token)
    }

    /// `userForToken(token)`.
    pub fn user_for_token(&self, token: &str) -> AccountResult<Option<Value>> {
        let conn = self.lock();
        let Some(user) = self.session_user(&conn, token)? else { return Ok(None) };
        Ok(Some(self.public(&conn, &user)?))
    }

    fn session_user(&self, conn: &Connection, token: &str) -> AccountResult<Option<Value>> {
        if token.is_empty() {
            return Ok(None);
        }
        let user_id: Option<String> = conn
            .query_row("SELECT user_id FROM sessions WHERE token_hash = ?1 AND expires_at > ?2", params![self.session_key(token), self.now()], |row| row.get(0))
            .optional()?;
        let Some(user_id) = user_id else { return Ok(None) };
        let user = Self::user_by(conn, "id", &user_id)?;
        Ok(user.filter(|user| match self.sessions {
            SessionMode::Normal => true,
            SessionMode::Friends { .. } if token.starts_with(OWNER_PREFIX) => user["role"] == "admin" && user["guest"] != true,
            _ => user["guest"] == true && user["role"] == "player",
        }))
    }

    /// `deleteSession(token)`.
    pub fn delete_session(&self, token: &str) -> AccountResult<()> {
        if token.is_empty() {
            return Ok(());
        }
        self.lock().execute("DELETE FROM sessions WHERE token_hash = ?1", params![self.session_key(token)])?;
        Ok(())
    }

    /// `sessionKeyForToken(token)`: непрозрачный ключ сессии живого потока.
    pub fn session_key_for_token(token: &str) -> String {
        if token.is_empty() { String::new() } else { token_hash(token) }
    }

    /// `usersForSessionKeys(keys)`: живые пользователи по ключам сессий.
    pub fn users_for_session_keys(&self, keys: &[String]) -> AccountResult<Vec<(String, Value)>> {
        let conn = self.lock();
        let memberships = Self::memberships(&conn)?;
        let mut result: Vec<(String, Value)> = Vec::new();
        for key in keys.iter().filter(|key| !key.is_empty()) {
            if result.iter().any(|(known, _)| known == key) {
                continue;
            }
            let user_id: Option<String> = conn
                .query_row("SELECT user_id FROM sessions WHERE token_hash = ?1 AND expires_at > ?2", params![key, self.now()], |row| row.get(0))
                .optional()?;
            if let Some(user) = match user_id {
                Some(id) => Self::user_by(&conn, "id", &id)?,
                None => None,
            } {
                result.push((key.clone(), Self::public_user(&user, &memberships)));
            }
        }
        Ok(result)
    }

    /// `listUsers()`.
    pub fn list_users(&self) -> AccountResult<Vec<Value>> {
        let conn = self.lock();
        let memberships = Self::memberships(&conn)?;
        Ok(Self::users(&conn)?.iter().map(|user| Self::public_user(user, &memberships)).collect())
    }

    /// `updateUserAccess(userId, patch)`.
    pub fn update_user_access(&self, user_id: &str, patch: AccessPatch) -> AccountResult<Value> {
        let conn = self.lock();
        let Some(mut user) = Self::user_by(&conn, "id", user_id)? else {
            return Err(AccountError::new("Пользователь не найден"));
        };
        if user["guest"] == true && (patch.role.as_deref() == Some("admin") || patch.hero_ids.as_ref().is_some_and(|ids| !ids.is_empty())) {
            return Err(AccountError::new("Гостю доступны только герои по приглашению"));
        }
        if let Some(hero_ids) = patch.hero_ids {
            user["heroIds"] = sk_core::js::strings_value(normalize_hero_ids(&hero_ids));
        }
        if let Some(name) = patch.name.filter(|name| !sk_core::text::trim(name).is_empty()) {
            user["name"] = Value::from(sk_core::text::head(sk_core::text::trim(&name), 60));
        }
        if let Some(role) = patch.role.filter(|role| role == "admin" || role == "player") {
            user["role"] = Value::from(role);
        }
        match patch.engine_mode {
            Some(None) => user["engineMode"] = Value::Null,
            Some(Some(mode)) if mode == "enforce" => user["engineMode"] = Value::from(mode),
            _ => {}
        }
        Self::save_user(&conn, &user)?;
        self.public(&conn, &user)
    }

    /// `campaignMembershipFor(userId, campaignId)`.
    pub fn campaign_membership_for(&self, user_id: &str, campaign_id: &str) -> AccountResult<Option<Value>> {
        let normalized = normalize_campaign_id(campaign_id)?;
        let conn = self.lock();
        Ok(Self::memberships(&conn)?.into_iter().find(|membership| {
            sk_core::js::s(membership.get("userId")) == user_id && sk_core::js::s(membership.get("campaignId")) == normalized && membership.get("status").and_then(Value::as_str) != Some("revoked")
        }))
    }

    /// `campaignHasMemberships(campaignId)`.
    pub fn campaign_has_memberships(&self, campaign_id: &str) -> AccountResult<bool> {
        Ok(!self.list_campaign_memberships(campaign_id)?.is_empty())
    }

    /// `listCampaignMemberships(campaignId)`.
    pub fn list_campaign_memberships(&self, campaign_id: &str) -> AccountResult<Vec<Value>> {
        Self::campaign_memberships_on(&self.lock(), campaign_id)
    }

    pub(crate) fn campaign_memberships_on(conn: &Connection, campaign_id: &str) -> AccountResult<Vec<Value>> {
        let normalized = normalize_campaign_id(campaign_id)?;
        let mut statement = conn.prepare_cached("SELECT body FROM memberships WHERE campaign_id = ?1 ORDER BY seq")?;
        let rows = statement.query_map([&normalized], |row| row.get::<_, String>(0))?;
        let mut active = Vec::new();
        for row in rows {
            let membership: Value = serde_json::from_str(&row?)?;
            if membership["campaignId"] == normalized && membership["status"] != "revoked" {
                active.push(membership);
            }
        }
        Ok(active)
    }

    /// `upsertCampaignMembership({ campaignId, userId, role, heroIds })`.
    pub fn upsert_campaign_membership(&self, campaign_id: &str, user_id: &str, role: &str, hero_ids: &[String]) -> AccountResult<Value> {
        let normalized = normalize_campaign_id(campaign_id)?;
        let conn = self.lock();
        if Self::user_by(&conn, "id", user_id)?.is_none() {
            return Err(AccountError::new("Пользователь не найден"));
        }
        let clean = normalize_hero_ids(hero_ids);
        let role = if role == "owner" { "owner" } else { "player" };
        let existing = Self::memberships(&conn)?.into_iter().find(|membership| sk_core::js::s(membership.get("campaignId")) == normalized && sk_core::js::s(membership.get("userId")) == user_id);
        let membership = match existing {
            Some(mut membership) => {
                membership["role"] = Value::from(role);
                membership["heroIds"] = sk_core::js::strings_value(clean);
                membership["status"] = Value::from("active");
                membership
            }
            None => json!({ "campaignId": normalized, "userId": user_id, "role": role, "heroIds": clean, "status": "active", "joinedAt": self.now() }),
        };
        Self::save_membership(&conn, &membership)?;
        Ok(membership)
    }

    /// `createCampaignInvite(...)` — токен приглашения и его запись.
    pub fn create_campaign_invite(&self, campaign_id: &str, created_by: &str, hero_ids: &[String], expires_in_ms: Option<i64>, multi_use: bool) -> AccountResult<(String, Value)> {
        let normalized = normalize_campaign_id(campaign_id)?;
        let conn = self.lock();
        let creator = Self::memberships(&conn)?.into_iter().find(|membership| {
            sk_core::js::s(membership.get("campaignId")) == normalized && sk_core::js::s(membership.get("userId")) == created_by && membership.get("status").and_then(Value::as_str) != Some("revoked")
        });
        let account = Self::user_by(&conn, "id", created_by)?;
        let admin = account.as_ref().and_then(|user| user.get("role")).and_then(Value::as_str) == Some("admin");
        let owner = creator.as_ref().and_then(|membership| membership.get("role")).and_then(Value::as_str) == Some("owner");
        if !admin && !owner {
            return Err(AccountError::new("Создавать приглашения может только владелец кампании"));
        }
        let token = random_token();
        let now = self.now();
        let lifetime = expires_in_ms.unwrap_or(7 * 24 * 60 * 60 * 1000).clamp(60_000, 30 * 24 * 60 * 60 * 1000);
        let invite = json!({
            "id": sk_core::hash::uuid_v4(),
            "campaignId": normalized,
            "tokenHash": token_hash(&token),
            "role": "player",
            "heroIds": normalize_hero_ids(hero_ids),
            "multiUse": multi_use,
            "redemptions": [],
            "createdBy": created_by,
            "createdAt": now,
            "expiresAt": now + lifetime,
            "usedAt": null,
            "usedBy": null,
            "revokedAt": null,
        });
        Self::save_invite(&conn, &invite)?;
        Ok((token, invite))
    }

    fn save_invite(conn: &Connection, invite: &Value) -> AccountResult<()> {
        let seq: i64 = conn.query_row("SELECT COALESCE(MAX(seq), 0) + 1 FROM invites", [], |row| row.get(0))?;
        conn.execute(
            "INSERT INTO invites (id, campaign_id, token_hash, seq, body) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(id) DO UPDATE SET token_hash = excluded.token_hash, body = excluded.body",
            params![sk_core::js::s(invite.get("id")), sk_core::js::s(invite.get("campaignId")), sk_core::js::s(invite.get("tokenHash")), seq, serde_json::to_string(invite)?],
        )?;
        Ok(())
    }

    /// `redeemCampaignInvite(...)`: членство и признак повтора.
    /// `party_hero_ids` — герои отряда: ссылка на героя вне его отказывает
    /// (`INVITE_HERO_NOT_IN_PARTY`) до записи членства; `None` — без сверки.
    pub fn redeem_campaign_invite(&self, campaign_id: &str, token: &str, user_id: &str, unavailable_hero_ids: &[String], party_hero_ids: Option<&[String]>) -> AccountResult<(Value, bool)> {
        self.redeem_for_user(campaign_id, token, user_id, unavailable_hero_ids, party_hero_ids, None)
    }

    /// Между проверкой HTTP и выдачей места прежняя сессия гостя могла
    /// завершиться. Тогда нельзя добавить кампанию уже восстановленному гостю.
    pub fn redeem_session_invite(&self, campaign_id: &str, token: &str, user_id: &str, session: &str, unavailable: &[String], party: &[String]) -> AccountResult<(Value, bool)> {
        self.redeem_for_user(campaign_id, token, user_id, unavailable, Some(party), Some(session))
    }

    fn redeem_for_user(&self, campaign_id: &str, token: &str, user_id: &str, unavailable_hero_ids: &[String], party_hero_ids: Option<&[String]>, session: Option<&str>) -> AccountResult<(Value, bool)> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let user = match session {
            Some(cookie) => self.session_user(&tx, cookie)?.filter(|u| u["id"] == user_id).ok_or_else(|| AccountError::new("Сессия завершена"))?,
            None => Self::user_by(&tx, "id", user_id)?.ok_or_else(|| AccountError::new("Пользователь не найден"))?,
        };
        let result = self.redeem_invite(&tx, campaign_id, token, &user, unavailable_hero_ids, party_hero_ids)?;
        tx.commit()?;
        Ok(result)
    }

    /// Предварительная проверка до чтения комнаты без авторизации.
    /// При выдаче места приглашение проверяется заново под замком записи.
    pub fn check_campaign_invite(&self, campaign_id: &str, token: &str) -> AccountResult<()> {
        self.active_invite(&self.lock(), &normalize_campaign_id(campaign_id)?, token).map(|_| ())
    }

    fn active_invite(&self, conn: &Connection, campaign_id: &str, token: &str) -> AccountResult<Value> {
        let body: Option<String> = conn
            .query_row("SELECT body FROM invites WHERE campaign_id = ?1 AND token_hash = ?2 ORDER BY seq LIMIT 1", params![campaign_id, token_hash(token)], |row| row.get(0))
            .optional()?;
        let Some(invite) = body.map(|text| serde_json::from_str::<Value>(&text)).transpose()? else {
            return Err(AccountError::new("Приглашение недействительно"));
        };
        if sk_core::js::truthy(invite.get("revokedAt")) {
            return Err(AccountError::new("Приглашение недействительно"));
        }
        if sk_core::js::number(invite.get("expiresAt")) <= self.now() as f64 {
            return Err(AccountError::new("Срок действия приглашения истёк"));
        }
        Ok(invite)
    }

    /// Гость стенда получает только сессию, без членства в кампаниях.
    pub fn lab_guest_session(&self, nickname: &str) -> AccountResult<(Value, String)> {
        if !matches!(self.sessions, SessionMode::Friends { .. }) {
            return Err(AccountError::new("Гостевой вход на стенд закрыт"));
        }
        let user = self.new_guest(nickname)?;
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        Self::save_user(&tx, &user)?;
        let cookie = self.insert_session(&tx, &sk_core::js::s(user.get("id")))?;
        let public = self.public(&tx, &user)?;
        tx.commit()?;
        Ok((public, cookie))
    }

    fn new_guest(&self, nickname: &str) -> AccountResult<Value> {
        let name = sk_core::text::trim(nickname);
        if name.is_empty() || name.encode_utf16().count() > 60 || name.chars().any(char::is_control) {
            return Err(AccountError::new("Введите никнейм от 1 до 60 символов"));
        }
        let id = sk_core::hash::uuid_v4();
        // Уникальное значение для NOT NULL UNIQUE, заведомо непригодное для регистрации.
        Ok(json!({
            "id": id, "email": format!("guest:{id}"), "guest": true, "name": name,
            "role": "player", "heroIds": [], "createdAt": self.now(),
        }))
    }

    /// Ник служит только для показа. Личность подтверждает действующая сессия.
    /// Новую сессию, гостя и выдачу места фиксируем одной транзакцией.
    pub fn join_guest(
        &self,
        campaign_id: &str,
        token: &str,
        nickname: &str,
        session: &str,
        unavailable_hero_ids: &[String],
        party_hero_ids: &[String],
    ) -> AccountResult<(Value, Option<String>)> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let existing = self.session_user(&tx, session)?;
        let new_guest = existing.is_none();
        let user = if let Some(user) = existing {
            user
        } else {
            self.new_guest(nickname)?
        };
        self.redeem_invite(&tx, campaign_id, token, &user, unavailable_hero_ids, Some(party_hero_ids))?;
        let cookie = if new_guest {
            Self::save_user(&tx, &user)?;
            Some(self.insert_session(&tx, &sk_core::js::s(user.get("id")))?)
        } else {
            None
        };
        let public = self.public(&tx, &user)?;
        tx.commit()?;
        Ok((public, cookie))
    }

    fn redeem_invite(&self, conn: &Connection, campaign_id: &str, token: &str, user: &Value, unavailable_hero_ids: &[String], party_hero_ids: Option<&[String]>) -> AccountResult<(Value, bool)> {
        let normalized = normalize_campaign_id(campaign_id)?;
        let user_id = sk_core::js::s(user.get("id"));
        let assert_in_party = |hero_ids: &[String]| -> AccountResult<()> {
            match party_hero_ids {
                Some(party) if hero_ids.iter().any(|hero| !party.contains(hero)) => {
                    Err(AccountError { message: "Приглашение ссылается на героя, которого нет в кампании".into(), code: Some("INVITE_HERO_NOT_IN_PARTY") })
                }
                _ => Ok(()),
            }
        };
        let mut invite = self.active_invite(conn, &normalized, token)?;
        let now = self.now();
        let memberships = Self::memberships(conn)?;
        let in_campaign = |membership: &&Value| sk_core::js::s(membership.get("campaignId")) == normalized;
        let active = |membership: &&Value| membership.get("status").and_then(Value::as_str) != Some("revoked");
        let current = memberships.iter().filter(in_campaign).find(|member| sk_core::js::s(member.get("userId")) == user_id);
        let existing = current.filter(active);
        // Совпадение имени после вступления (например, с новым обычным
        // аккаунтом) не отменяет право игрока вернуться по своей сессии.
        if user["guest"] == true && existing.is_none() {
            if invite["role"] != "player" {
                return Err(AccountError::new("Гостю нужно приглашение игрока"));
            }
            let key = nickname_key(&sk_core::js::s(user.get("name")));
            for other in memberships.iter().filter(in_campaign).filter(active) {
                let id = sk_core::js::s(other.get("userId"));
                if Self::user_by(conn, "id", &id)?.is_some_and(|player| nickname_key(&sk_core::js::s(player.get("name"))) == key) {
                    return Err(AccountError { message: "Это имя уже занято в этой кампании. Выберите другой никнейм".into(), code: Some("NICKNAME_TAKEN") });
                }
            }
        }
        let assigned: Vec<String> = memberships.iter().filter(in_campaign).filter(active).flat_map(|membership| strings(membership.get("heroIds"))).collect();
        let invite_heroes = strings(invite.get("heroIds"));
        if sk_core::js::truthy(invite.get("multiUse")) {
            let previous = invite.get("redemptions").and_then(Value::as_array).is_some_and(|list| list.iter().any(|entry| sk_core::js::s(entry.get("userId")) == user_id));
            if previous {
                if let Some(existing) = existing {
                    assert_in_party(&strings(existing.get("heroIds")))?;
                    return Ok((existing.clone(), true));
                }
                return Err(AccountError::new("Это приглашение уже использовано вашим аккаунтом"));
            }
            if existing.is_some() {
                return Err(AccountError::new("Вы уже состоите в этой кампании"));
            }
            let taken = if invite_heroes.len() > 1 { normalize_hero_ids(unavailable_hero_ids) } else { Vec::new() };
            let Some(hero_id) = invite_heroes.iter().find(|candidate| !assigned.contains(candidate) && !taken.contains(candidate)).cloned() else {
                return Err(AccountError { message: "В кампании не осталось свободных героев".into(), code: Some("CAMPAIGN_FULL") });
            };
            assert_in_party(std::slice::from_ref(&hero_id))?;
            let membership = json!({ "campaignId": normalized, "userId": user_id, "role": invite.get("role").cloned().unwrap_or(Value::Null), "heroIds": [hero_id], "status": "active", "joinedAt": now });
            Self::save_membership(conn, &membership)?;
            let mut redemptions = invite.get("redemptions").and_then(Value::as_array).cloned().unwrap_or_default();
            redemptions.push(json!({ "userId": user_id, "heroId": hero_id, "redeemedAt": now }));
            invite["redemptions"] = Value::Array(redemptions);
            Self::save_invite(conn, &invite)?;
            return Ok((membership, false));
        }
        let used = sk_core::js::truthy(invite.get("usedAt"));
        let used_by_me = sk_core::js::s(invite.get("usedBy")) == user_id;
        if used && !used_by_me {
            return Err(AccountError::new("Приглашение уже использовано"));
        }
        if used && used_by_me {
            if let Some(existing) = existing {
                assert_in_party(&strings(existing.get("heroIds")))?;
                return Ok((existing.clone(), true));
            }
            return Err(AccountError::new("Это приглашение уже использовано вашим аккаунтом"));
        }
        if current.is_some() {
            return Err(AccountError::new("Вы уже состоите в этой кампании"));
        }
        if invite_heroes.iter().any(|hero| assigned.contains(hero)) {
            return Err(AccountError::new("Герой из приглашения уже назначен другому игроку"));
        }
        assert_in_party(&normalize_hero_ids(&invite_heroes))?;
        let membership = json!({ "campaignId": normalized, "userId": user_id, "role": invite.get("role").cloned().unwrap_or(Value::Null), "heroIds": normalize_hero_ids(&invite_heroes), "status": "active", "joinedAt": now });
        Self::save_membership(conn, &membership)?;
        invite["usedAt"] = Value::from(now);
        invite["usedBy"] = Value::from(user_id);
        Self::save_invite(conn, &invite)?;
        Ok((membership, false))
    }

    fn settings_key(code: &str) -> AccountResult<String> {
        let safe: String = code.to_uppercase().chars().filter(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit() || *ch == '-').take(24).collect();
        if safe.is_empty() {
            return Err(AccountError::new("Некорректный код кампании"));
        }
        Ok(safe)
    }

    /// `getCampaignAiSettings(code)`.
    pub fn get_campaign_ai_settings(&self, code: &str) -> AccountResult<CampaignAiSettings> {
        let key = Self::settings_key(code)?;
        let body: Option<String> = self.lock().query_row("SELECT body FROM campaign_settings WHERE campaign_id = ?1", params![key], |row| row.get(0)).optional()?;
        let value: Value = match body {
            Some(text) => serde_json::from_str(&text)?,
            None => json!({}),
        };
        if !value.is_object() {
            return Err(AccountError::new(format!("Хранилище повреждено и не будет перезаписано автоматически: campaign-settings/{key}.json")));
        }
        let text = |field: &str, fallback: &str| sk_core::text::trim(&value.get(field).filter(|v| !v.is_null()).map_or_else(|| fallback.to_string(), |v| sk_core::js::s(Some(v)))).to_string();
        Ok(CampaignAiSettings { model: text("model", ""), narrator_style: text("narratorStyle", "neutral"), improv_mode: text("improvMode", "story"), reasoning_level: text("reasoningLevel", "auto") })
    }

    /// `saveCampaignAiSettings(code, settings)`.
    pub fn save_campaign_ai_settings(&self, code: &str, settings: &CampaignAiSettings) -> AccountResult<Value> {
        let key = Self::settings_key(code)?;
        let value = json!({
            "model": sk_core::text::trim(&settings.model),
            "narratorStyle": sk_core::text::trim(&settings.narrator_style),
            "improvMode": sk_core::text::trim(&settings.improv_mode),
            "reasoningLevel": sk_core::text::trim(&settings.reasoning_level),
            "updatedAt": sk_core::clock::iso(self.now()),
        });
        self.lock().execute(
            "INSERT INTO campaign_settings (campaign_id, body) VALUES (?1, ?2) ON CONFLICT(campaign_id) DO UPDATE SET body = excluded.body",
            params![key, serde_json::to_string(&value)?],
        )?;
        Ok(value)
    }

    /// Перенести `storage/auth.json` и `storage/campaign-settings/*.json`
    /// прежнего сервера. Уже перенесённые записи не дублируются. Ответ —
    /// (пользователи, настройки).
    pub fn import_legacy(&self, storage_dir: impl AsRef<Path>) -> AccountResult<(usize, usize)> {
        let report = self.import_legacy_report(storage_dir)?;
        Ok((report.users, report.settings))
    }

    /// [`Accounts::import_legacy`] с полным отчётом (подкоманда `import-legacy`,
    /// С19.2). Одна транзакция: либо перенесено всё, либо ничего.
    ///
    /// Сессии переносятся (хеш токена тот же sha256, cookie игроков остаются
    /// годными), но только живые: `readAuth` JS истёкшие отбрасывает при
    /// каждом чтении. Повреждённый `auth.json` — отказ с тем же текстом, что
    /// `StorageCorruptionError` JS; повреждённый файл настроек кампании
    /// пропускается и считается в `settings_rejected`.
    pub fn import_legacy_report(&self, storage_dir: impl AsRef<Path>) -> AccountResult<LegacyAccountsReport> {
        let storage_dir = storage_dir.as_ref();
        let auth_path = storage_dir.join("auth.json");
        let mut report = LegacyAccountsReport::default();
        let now = self.now();
        let mut conn = self.lock();
        let transaction = conn.transaction()?;
        if auth_path.exists() {
            let corrupt = |_| AccountError::new(format!("Хранилище повреждено и не будет перезаписано автоматически: {}", auth_path.display()));
            let text = std::fs::read_to_string(&auth_path).map_err(|error| AccountError::new(format!("auth.json: {error}")))?;
            let auth: Value = serde_json::from_str(&text).map_err(corrupt)?;
            let list = |field: &str| auth.get(field).and_then(Value::as_array).cloned().unwrap_or_default();
            for user in list("users") {
                if Self::user_by(&transaction, "id", &sk_core::js::s(user.get("id")))?.is_none() {
                    Self::save_user(&transaction, &user)?;
                    report.users += 1;
                }
                if user.get("role").and_then(Value::as_str) == Some("admin") {
                    report.admins += 1;
                }
            }
            for session in list("sessions") {
                let hash = sk_core::js::s(session.get("tokenHash"));
                let expires_at = sk_core::js::safe_int(session.get("expiresAt"), 0);
                if hash.is_empty() || expires_at <= now {
                    report.sessions_expired += 1;
                    continue;
                }
                report.sessions += transaction.execute(
                    "INSERT OR IGNORE INTO sessions (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)",
                    params![hash, sk_core::js::s(session.get("userId")), expires_at],
                )?;
            }
            for membership in list("memberships") {
                let exists: Option<i64> = transaction
                    .query_row(
                        "SELECT 1 FROM memberships WHERE campaign_id = ?1 AND user_id = ?2",
                        params![sk_core::js::s(membership.get("campaignId")), sk_core::js::s(membership.get("userId"))],
                        |row| row.get(0),
                    )
                    .optional()?;
                if exists.is_none() {
                    Self::save_membership(&transaction, &membership)?;
                    report.memberships += 1;
                }
            }
            for invite in list("invites") {
                let exists: Option<i64> = transaction.query_row("SELECT 1 FROM invites WHERE id = ?1", params![sk_core::js::s(invite.get("id"))], |row| row.get(0)).optional()?;
                if exists.is_none() {
                    Self::save_invite(&transaction, &invite)?;
                    report.invites += 1;
                }
            }
        }
        let mut entries: Vec<std::path::PathBuf> = std::fs::read_dir(storage_dir.join("campaign-settings")).into_iter().flatten().filter_map(Result::ok).map(|entry| entry.path()).collect();
        entries.sort();
        for path in entries {
            let Some(stem) = path.file_stem().map(|stem| stem.to_string_lossy().to_string()) else { continue };
            if path.extension().is_none_or(|ext| ext != "json") || !path.is_file() {
                continue;
            }
            let parsed = std::fs::read_to_string(&path).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok());
            // Ключ — как `campaignSettingsFile(code)`: файл под другим именем JS не читал.
            let key = Self::settings_key(&stem).ok().filter(|key| *key == stem);
            match (parsed, key) {
                (Some(value), Some(key)) if value.is_object() => {
                    report.settings += transaction.execute("INSERT OR IGNORE INTO campaign_settings (campaign_id, body) VALUES (?1, ?2)", params![key, serde_json::to_string(&value)?])?;
                }
                _ => report.settings_rejected += 1,
            }
        }
        transaction.commit()?;
        Ok(report)
    }
}

/// Итог переноса аккаунтов (`import_legacy_report`): только счётчики —
/// ни почты, ни хешей паролей и токенов в отчёте нет.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LegacyAccountsReport {
    pub users: usize,
    pub admins: usize,
    pub sessions: usize,
    pub sessions_expired: usize,
    pub memberships: usize,
    pub invites: usize,
    pub settings: usize,
    pub settings_rejected: usize,
}

fn decode_hex(text: &str) -> Vec<u8> {
    if text.len() % 2 != 0 {
        return Vec::new();
    }
    (0..text.len()).step_by(2).filter_map(|index| u8::from_str_radix(&text[index..index + 2], 16).ok()).collect()
}
