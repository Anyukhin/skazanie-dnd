//! Возврат на занятое место. Один ряд invites на гостя и кампанию.
//! Префикс хеша исключает совпадение с обычным приглашением даже при том же секрете.

use super::{random_token, token_hash, AccountError, AccountResult, Accounts};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::{json, Value};

const TTL_MS: i64 = 15 * 60 * 1000;

pub enum RecoveryAction {
    Issue,
    Cancel,
}

pub struct RecoveredGuest {
    pub user: Value,
    pub cookie: String,
    pub revoked_keys: Vec<String>,
}

fn invalid() -> AccountError {
    AccountError { code: Some("RECOVERY_INVALID"), message: "Приглашение недействительно или уже использовано. Попросите хозяина создать новое.".into() }
}

fn forbidden() -> AccountError {
    AccountError { code: Some("RECOVERY_FORBIDDEN"), message: "Вернуть гостя может только хозяин этой кампании.".into() }
}

fn changed() -> AccountError {
    AccountError { code: Some("RECOVERY_CHANGED"), message: "Место или приглашение изменилось. Откройте список заново.".into() }
}

// Пока ядро передавало снимок на поток SQLite, хозяин мог убрать
// героя или закрыть кампанию. Проверяем версию под тем же замком записи.
fn check_room(conn: &Connection, code: &str, version: i64) -> AccountResult<()> {
    let current: Option<i64> = conn.query_row("SELECT version FROM room_overlays WHERE room_id = ?1", [code], |r| r.get(0)).optional()?;
    if current != Some(version) { return Err(changed()); }
    Ok(())
}

fn owner(members: &[Value], code: &str, user: &Value) -> bool {
    user["guest"] != true && members.iter().any(|m| m["campaignId"] == code && m["userId"] == user["id"] && m["role"] == "owner" && m["status"] == "active")
}

// Авторизация в игре действует на весь аккаунт. Нельзя позволить хозяину
// одной кампании выдать сессию с доступом к любому другому месту.
fn seat(members: &[Value], code: &str, user: &Value, party: &[String]) -> Option<Value> {
    if user["guest"] != true || user["role"] != "player" || !user["heroIds"].as_array()?.is_empty() {
        return None;
    }
    let mut active = members.iter().filter(|m| m["userId"] == user["id"] && m["status"] != "revoked");
    let member = active.next()?;
    if active.next().is_some() || member["campaignId"] != code || member["role"] != "player" || member["status"] != "active" {
        return None;
    }
    let [hero] = member["heroIds"].as_array()?.as_slice() else { return None };
    let id = hero.as_str()?;
    let index = party.iter().position(|candidate| candidate == id)?;
    if members.iter().any(|m| m["campaignId"] == code && m["userId"] != user["id"] && m["status"] != "revoked"
        && m["heroIds"].as_array().is_some_and(|ids| ids.contains(hero))) {
        return None;
    }
    Some(json!({ "userId": user["id"], "name": user["name"], "heroId": id, "number": index + 1 }))
}

fn lookup(conn: &Connection, code: &str, id: &str) -> AccountResult<Value> {
    let row: Option<String> = conn.query_row("SELECT body FROM invites WHERE campaign_id = ?1 AND id = ?2", params![code, id], |r| r.get(0)).optional()?;
    Ok(row.map(|s| serde_json::from_str(&s)).transpose()?.unwrap_or(Value::Null))
}

fn status(invite: &Value, now: i64) -> &'static str {
    if invite.is_null() { "draft" }
    else if invite["usedAt"].is_i64() { "used" }
    else if invite["revokedAt"].is_i64() { "cancelled" }
    else if invite["expiresAt"].as_i64().unwrap_or_default() <= now { "expired" }
    else { "issued" }
}

fn summary(mut target: Value, invite: &Value, now: i64) -> Value {
    target["status"] = json!(status(invite, now));
    target["invitationId"] = invite["invitationId"].clone();
    target["expiresAt"] = invite["expiresAt"].clone();
    target
}

impl Accounts {
    pub fn recovery_seats(&self, code: &str, session: &str, party: &[String]) -> AccountResult<Vec<Value>> {
        let conn = self.lock();
        let host = self.session_user(&conn, session)?.ok_or_else(forbidden)?;
        let members = Self::memberships(&conn)?;
        if !owner(&members, code, &host) { return Err(forbidden()); }
        let mut seats = Vec::new();
        for m in members.iter().filter(|m| m["campaignId"] == code && m["status"] == "active") {
            let Some(id) = m["userId"].as_str() else { continue };
            let Some(user) = Self::user_by(&conn, "id", id)? else { continue };
            if let Some(target) = seat(&members, code, &user, party) {
                let invite = lookup(&conn, code, &format!("return:{code}:{id}"))?;
                seats.push(summary(target, &invite, self.now()));
            }
        }
        Ok(seats)
    }

    pub fn change_recovery(&self, code: &str, session: &str, party: &[String], version: i64, target: &Value, action: RecoveryAction) -> AccountResult<Value> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let host = self.session_user(&tx, session)?.ok_or_else(forbidden)?;
        let members = Self::memberships(&tx)?;
        if !owner(&members, code, &host) { return Err(forbidden()); }
        let guest = target["userId"].as_str().ok_or_else(changed)?;
        let user = Self::user_by(&tx, "id", guest)?.ok_or_else(changed)?;
        let checked = seat(&members, code, &user, party).filter(|s| s["heroId"] == target["heroId"]).ok_or_else(changed)?;
        let id = format!("return:{code}:{guest}");
        let mut invite = lookup(&tx, code, &id)?;
        // Запоздалое нажатие из другой вкладки не меняет уже новую ссылку.
        if invite["invitationId"] != target["invitationId"] { return Err(changed()); }
        let now = self.now();
        let token = match action {
            RecoveryAction::Issue => {
                check_room(&tx, code, version)?;
                let token = random_token();
                invite = json!({
                    "id": id, "invitationId": sk_core::hash::uuid_v4(), "campaignId": code, "userId": guest,
                    "heroId": checked["heroId"], "createdBy": host["id"], "expiresAt": now + TTL_MS,
                    "tokenHash": format!("return:{}", token_hash(&token))
                });
                Some(token)
            }
            RecoveryAction::Cancel => {
                if status(&invite, now) != "issued" || invite["heroId"] != checked["heroId"] { return Err(changed()); }
                invite["revokedAt"] = json!(now);
                invite["tokenHash"] = json!("return:cancelled");
                None
            }
        };
        Self::save_invite(&tx, &invite)?;
        tx.commit()?;
        let mut result = summary(checked, &invite, now);
        if let Some(secret) = token { result["token"] = json!(secret); }
        Ok(result)
    }

    fn active_recovery(&self, conn: &Connection, code: &str, token: &str, session: &str) -> AccountResult<Value> {
        if self.session_user(conn, session)?.is_some() {
            return Err(AccountError { code: Some("SESSION_ACTIVE"), message: "Здесь уже вошли в игру. Откройте ссылку в другом профиле браузера.".into() });
        }
        let hash = format!("return:{}", token_hash(token));
        let body: String = conn.query_row("SELECT body FROM invites WHERE campaign_id = ?1 AND token_hash = ?2", params![code, hash], |r| r.get(0))
            .optional()?.ok_or_else(invalid)?;
        let invite: Value = serde_json::from_str(&body)?;
        if invite["campaignId"] != code || status(&invite, self.now()) != "issued" { return Err(invalid()); }
        Ok(invite)
    }

    /// Проверка до чтения комнаты. Финальное решение всегда под замком записи.
    pub fn check_recovery(&self, code: &str, token: &str, session: &str) -> AccountResult<()> {
        self.active_recovery(&self.lock(), code, token, session).map(|_| ())
    }

    fn recovery_target(conn: &Connection, code: &str, invite: &Value, party: &[String]) -> AccountResult<(Value, Value)> {
        let members = Self::memberships(conn)?;
        let find = |key: &str| Self::user_by(conn, "id", invite[key].as_str().ok_or_else(invalid)?)?.ok_or_else(invalid);
        if !owner(&members, code, &find("createdBy")?) { return Err(invalid()); }
        let user = find("userId")?;
        let target = seat(&members, code, &user, party).filter(|s| s["heroId"] == invite["heroId"]).ok_or_else(invalid)?;
        Ok((user, target))
    }

    pub fn preview_recovery(&self, code: &str, token: &str, session: &str, party: &[String]) -> AccountResult<Value> {
        let conn = self.lock();
        let invite = self.active_recovery(&conn, code, token, session)?;
        let (_, target) = Self::recovery_target(&conn, code, &invite, party)?;
        Ok(json!({ "name": target["name"], "number": target["number"], "expiresAt": invite["expiresAt"] }))
    }

    pub fn recover_guest(&self, code: &str, token: &str, session: &str, party: &[String], version: i64) -> AccountResult<RecoveredGuest> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut invite = self.active_recovery(&tx, code, token, session)?;
        let (guest, _) = Self::recovery_target(&tx, code, &invite, party)?;
        check_room(&tx, code, version)?;
        let id = guest["id"].as_str().ok_or_else(invalid)?;
        let revoked_keys = tx.prepare("SELECT token_hash FROM sessions WHERE user_id = ?1")?
            .query_map([id], |r| r.get(0))?.collect::<Result<Vec<String>, _>>()?;
        tx.execute("DELETE FROM sessions WHERE user_id = ?1", [id])?;
        let cookie = self.insert_session(&tx, id)?;
        invite["usedAt"] = json!(self.now());
        invite["tokenHash"] = json!("return:used");
        Self::save_invite(&tx, &invite)?;
        let user = self.public(&tx, &guest)?;
        tx.commit()?;
        Ok(RecoveredGuest { user, cookie, revoked_keys })
    }
}
