//! Аккаунты: совместимость паролей с Node, сессии, членство, приглашения,
//! перенос `storage/auth.json`.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use serde_json::{json, Value};
use sk_store::accounts::{AccessPatch, Accounts, CampaignAiSettings};

fn accounts_at(now: Arc<AtomicI64>) -> Accounts {
    Accounts::in_memory().expect("аккаунты").with_clock(Arc::new(move || now.load(Ordering::SeqCst)))
}

#[test]
fn friends_owner_creation_is_atomic_and_passwordless() {
    let dir = tempfile::tempdir().expect("каталог");
    let path = dir.path().join("test.sqlite");
    let open = || Accounts::open(&path).expect("база").with_friends_mode("hash").expect("режим друзей");
    let first = open();
    let second = open();
    assert_eq!(first.friends_owner_session(&"а".repeat(61)).expect_err("длинное имя").code, Some("INVALID_NICKNAME"));
    assert!(!first.has_admin().expect("создания не было"));
    let (a, b) = std::thread::scope(|scope| {
        let a = scope.spawn(|| first.friends_owner_session("Антон").expect("первый вход"));
        let b = scope.spawn(|| second.friends_owner_session("Катя").expect("второй вход"));
        (a.join().expect("первый"), b.join().expect("второй"))
    });
    assert_eq!(a.0, b.0);
    assert_eq!(a.0["role"], "admin");
    assert_eq!(a.0["email"], "");
    assert_ne!(a.1, b.1);
    assert_eq!(first.list_users().expect("аккаунты").len(), 1);
    let db = rusqlite::Connection::open(&path).expect("проверка записи");
    let body: String = db.query_row("SELECT body FROM users", [], |row| row.get(0)).expect("запись");
    let stored: Value = serde_json::from_str(&body).expect("данные");
    assert!(stored.get("passwordHash").is_none() && stored.get("passwordSalt").is_none());
    assert_eq!(open().user_for_token(&a.1).expect("после перезапуска"), Some(a.0));
    let keys = [first.session_key(&a.1), first.session_key(&b.1)];
    first.delete_session(&a.1).expect("выход");
    assert_eq!(second.users_for_session_keys(&keys).expect("потоки"), vec![(keys[1].clone(), b.0)]);
    let rotated = Accounts::open(&path).expect("база").with_friends_mode("new-hash").expect("смена ключа");
    assert!(rotated.user_for_token(&b.1).expect("прежняя сессия").is_none());
    assert!(Accounts::open(&path).expect("обычный режим").user_for_token(&b.1).expect("сессия").is_none());
}

#[test]
fn friends_mode_keeps_guest_but_rejects_password_sessions_and_ambiguous_admins() {
    let dir = tempfile::tempdir().expect("каталог");
    let path = dir.path().join("test.sqlite");
    let ordinary = Accounts::open(&path).expect("обычный режим");
    let admin = ordinary.create_admin("host@example.org", "пароль-хозяина", "Хозяин", "код", "код").expect("администратор");
    let password_cookie = ordinary.create_session(admin["id"].as_str().expect("id")).expect("обычный вход");
    let heroes = ["hero-b".into()];
    let invite = guest_invite(&ordinary, &heroes, true);
    let (guest, cookie) = ordinary.join_guest("RUN-1", &invite, "Гость", "", &[], &heroes).expect("гость по приглашению");
    let open = || Accounts::open(&path).expect("база").with_friends_mode("hash").expect("режим друзей");
    let friends = open();
    assert!(friends.user_for_token(&password_cookie).expect("обычный вход").is_none());
    assert_eq!(friends.user_for_token(&cookie.expect("гостевая cookie")).expect("гостевой вход"), Some(guest));
    let (owner, owner_cookie) = friends.friends_owner_session("Чужое имя").expect("владелец");
    assert_eq!(owner, admin);
    drop(friends);
    let other = ordinary.register_user("other@example.org", "другой-пароль", "Другой").expect("регистрация");
    ordinary.update_user_access(other["id"].as_str().expect("id"), AccessPatch { role: Some("admin".into()), ..Default::default() }).expect("второй админ");
    let conflict = open();
    assert_eq!(conflict.friends_owner_session("").expect_err("неоднозначный владелец").code, Some("OWNER_CONFLICT"));
    assert!(conflict.user_for_token(&owner_cookie).expect("старая сессия владельца").is_none());
    assert_eq!(ordinary.user_for_token(&password_cookie).expect("парольная сессия сохранена"), Some(admin));
}

#[test]
fn legacy_user_logs_in_with_the_node_scrypt_password() {
    let dir = tempfile::tempdir().expect("каталог");
    // Хеш снят `crypto.scryptSync('пароль-героя-42', salt, 64)` в Node.
    let auth = json!({
        "users": [{
            "id": "u-1", "email": "hero@example.com", "name": "Герой",
            "passwordSalt": "0123456789abcdef0123456789abcdef",
            "passwordHash": "599362de7461db5abf1408957a5ca6e57a56ba073dffd9ea20d21f68bb79df64b429495b8429bbedefedd7e1a20fc1163cbfd22c9d1208acb31325cbcf2d538c",
            "heroIds": ["hero-a"], "role": "player", "createdAt": 1
        }],
        "sessions": [],
        "memberships": [{ "campaignId": "ASTOHAN", "userId": "u-1", "role": "owner", "heroIds": ["hero-a"], "status": "active", "joinedAt": 2 }],
        "invites": []
    });
    std::fs::write(dir.path().join("auth.json"), auth.to_string()).expect("запись");
    std::fs::create_dir_all(dir.path().join("campaign-settings")).expect("каталог");
    std::fs::write(dir.path().join("campaign-settings").join("ASTOHAN.json"), r#"{"model":"luna","narratorStyle":"noir"}"#).expect("запись");

    let accounts = Accounts::in_memory().expect("аккаунты");
    assert_eq!(accounts.import_legacy(dir.path()).expect("перенос"), (1, 1));
    assert_eq!(accounts.import_legacy(dir.path()).expect("повтор").0, 0, "повторный перенос не дублирует");
    let user = accounts.verify_user(" Hero@Example.com ", "пароль-героя-42").expect("проверка").expect("пароль подходит");
    assert_eq!(user["id"], "u-1");
    assert_eq!(user["campaignMemberships"], json!([{ "campaignId": "ASTOHAN", "role": "owner", "heroIds": ["hero-a"], "joinedAt": 2 }]));
    assert_eq!(user["engineMode"], Value::Null);
    assert!(accounts.verify_user("hero@example.com", "неверный-пароль").expect("проверка").is_none());
    let settings = accounts.get_campaign_ai_settings("astohan").expect("настройки");
    assert_eq!(settings, CampaignAiSettings { model: "luna".into(), narrator_style: "noir".into(), improv_mode: "story".into(), reasoning_level: "auto".into() });
}

/// Эталон — `buildUser` JS (`store.mjs:110–112`): почта —
/// `/^\S+@\S+\.\S+$/`, длина пароля — в единицах UTF-16.
#[test]
fn email_and_password_checks_like_js() {
    let accounts = Accounts::in_memory().expect("аккаунты");
    let five_emoji = "😀".repeat(5);
    assert!(accounts.register_user("emoji@mail.ru", &five_emoji, "").is_ok(), "пять эмодзи — десять единиц UTF-16");
    assert_eq!(accounts.register_user("emoji2@mail.ru", &"😀".repeat(4), "").expect_err("коротко").message, "Пароль должен содержать не менее 10 символов");
    assert!(accounts.register_user("a@.b.c", "длинный-пароль", "").is_ok(), "`\\S+` после @ — это «.b»");
    for email in ["a@b\u{feff}.ru", "@a.ru", "a@b.", "a@.ru", "a@b", "a b@c.ru"] {
        assert_eq!(accounts.register_user(email, "длинный-пароль", "").expect_err(email).message, "Укажите корректную почту", "{email:?}");
    }
    assert!(accounts.register_user("@x@y.ru", "длинный-пароль", "").is_ok(), "`\\S+` до @ может содержать @");
}

#[test]
fn registration_sessions_and_access() {
    let now = Arc::new(AtomicI64::new(1_000));
    let accounts = accounts_at(now.clone());
    assert_eq!(accounts.register_user("bad", "длинный-пароль", "").expect_err("почта").message, "Укажите корректную почту");
    assert_eq!(accounts.register_user("a@b.ru", "short", "").expect_err("пароль").message, "Пароль должен содержать не менее 10 символов");
    let user = accounts.register_user("Player@Mail.ru", "длинный-пароль", "").expect("регистрация");
    assert_eq!(user["email"], "player@mail.ru");
    assert_eq!(user["name"], "player");
    assert_eq!(accounts.register_user("player@mail.ru", "длинный-пароль", "").expect_err("повтор").message, "Аккаунт с такой почтой уже существует");
    assert!(!accounts.has_admin().expect("админ"));
    assert_eq!(accounts.create_admin("gm@mail.ru", "длинный-пароль", "ГМ", "x", "").expect_err("без кода").message, "Неверный код первоначальной настройки");
    let admin = accounts.create_admin("gm@mail.ru", "длинный-пароль", "ГМ", "secret-code", "secret-code").expect("админ");
    assert_eq!(admin["role"], "admin");

    let user_id = user["id"].as_str().expect("id").to_string();
    let token = accounts.create_session(&user_id).expect("сессия");
    assert_eq!(accounts.user_for_token(&token).expect("пользователь").expect("есть")["id"], user_id.as_str());
    let key = Accounts::session_key_for_token(&token);
    assert_eq!(accounts.users_for_session_keys(&[key.clone(), key.clone()]).expect("ключи").len(), 1);
    now.store(1_000 + 31 * 24 * 60 * 60 * 1000, Ordering::SeqCst);
    assert!(accounts.user_for_token(&token).expect("пользователь").is_none(), "сессия истекла");
    now.store(2_000, Ordering::SeqCst);
    accounts.delete_session(&token).expect("выход");
    assert!(accounts.user_for_token(&token).expect("пользователь").is_none());

    let updated = accounts
        .update_user_access(&user_id, AccessPatch { hero_ids: Some(vec!["hero-a".into(), "hero-a".into(), "bad id".into()]), engine_mode: Some(Some("enforce".into())), ..Default::default() })
        .expect("доступ");
    assert_eq!(updated["heroIds"], json!(["hero-a"]));
    assert_eq!(updated["engineMode"], "enforce");
}

#[test]
fn invites_hand_out_free_heroes_and_reject_reuse() {
    let now = Arc::new(AtomicI64::new(10_000));
    let accounts = accounts_at(now.clone());
    let owner = accounts.register_user("owner@mail.ru", "длинный-пароль", "").expect("владелец")["id"].as_str().expect("id").to_string();
    let guest = accounts.register_user("guest@mail.ru", "длинный-пароль", "").expect("гость")["id"].as_str().expect("id").to_string();
    let third = accounts.register_user("third@mail.ru", "длинный-пароль", "").expect("третий")["id"].as_str().expect("id").to_string();
    assert_eq!(accounts.create_campaign_invite("RUN-1", &guest, &[], None, false).expect_err("не владелец").message, "Создавать приглашения может только владелец кампании");
    accounts.upsert_campaign_membership("run-1", &owner, "owner", &["hero-a".into()]).expect("владелец");
    let (token, invite) = accounts.create_campaign_invite("RUN-1", &owner, &["hero-a".into(), "hero-b".into(), "hero-c".into()], None, true).expect("приглашение");
    assert_eq!(invite["expiresAt"], 10_000 + 7 * 24 * 60 * 60 * 1000);

    let (membership, duplicate) = accounts.redeem_campaign_invite("RUN-1", &token, &guest, &["hero-b".into()], None).expect("гость вошёл");
    assert!(!duplicate);
    assert_eq!(membership["heroIds"], json!(["hero-c"]), "многоместная ссылка пропускает занятых и уже созданных героев");
    let (_, again) = accounts.redeem_campaign_invite("RUN-1", &token, &guest, &[], None).expect("повтор");
    assert!(again);
    let full = accounts.redeem_campaign_invite("RUN-1", &token, &third, &["hero-b".into()], None).expect_err("мест нет");
    assert_eq!(full.code, Some("CAMPAIGN_FULL"));

    let (single, _) = accounts.create_campaign_invite("RUN-1", &owner, &["hero-b".into()], Some(1), false).expect("одноразовое");
    now.store(10_000 + 60_001, Ordering::SeqCst);
    assert_eq!(accounts.redeem_campaign_invite("RUN-1", &single, &third, &[], None).expect_err("истекло").message, "Срок действия приглашения истёк");
    assert_eq!(accounts.redeem_campaign_invite("RUN-1", "чужой", &third, &[], None).expect_err("нет").message, "Приглашение недействительно");
    assert_eq!(accounts.list_campaign_memberships("run-1").expect("члены").len(), 2);
    assert!(accounts.campaign_membership_for(&guest, "RUN-1").expect("членство").is_some());
}

/// Ссылка на героя вне отряда отказывает до записи членства (`store-regression.test.mjs`).
#[test]
fn invite_to_hero_outside_party_is_refused_before_membership() {
    let now = Arc::new(AtomicI64::new(10_000));
    let accounts = accounts_at(now);
    let owner = accounts.register_user("owner@mail.ru", "длинный-пароль", "").expect("владелец")["id"].as_str().expect("id").to_string();
    let guest = accounts.register_user("guest@mail.ru", "длинный-пароль", "").expect("гость")["id"].as_str().expect("id").to_string();
    accounts.upsert_campaign_membership("PARTY-A", &owner, "owner", &["hero-1".into()]).expect("владелец");
    let party: Vec<String> = vec!["hero-1".into(), "hero-2".into()];
    for multi_use in [false, true] {
        let (token, _) = accounts.create_campaign_invite("PARTY-A", &owner, &["hero-gone".into()], None, multi_use).expect("приглашение");
        let refused = accounts.redeem_campaign_invite("PARTY-A", &token, &guest, &[], Some(&party)).expect_err("герой вне отряда");
        assert_eq!((refused.code, refused.message.as_str()), (Some("INVITE_HERO_NOT_IN_PARTY"), "Приглашение ссылается на героя, которого нет в кампании"));
        assert!(accounts.campaign_membership_for(&guest, "PARTY-A").expect("членство").is_none(), "членство не записано");
    }
    let (valid, _) = accounts.create_campaign_invite("PARTY-A", &owner, &["hero-2".into()], None, false).expect("приглашение");
    let (membership, _) = accounts.redeem_campaign_invite("PARTY-A", &valid, &guest, &[], Some(&party)).expect("вход");
    assert_eq!(membership["heroIds"], json!(["hero-2"]));
}

fn guest_invite(accounts: &Accounts, heroes: &[String], multi_use: bool) -> String {
    let owner = accounts.register_user("owner@example.org", "пароль-владельца", "Хозяин").expect("владелец");
    let id = owner["id"].as_str().expect("id");
    accounts.upsert_campaign_membership("RUN-1", id, "owner", &["hero-a".into()]).expect("участник");
    accounts.create_campaign_invite("RUN-1", id, heroes, Some(60_000), multi_use).expect("ссылка").0
}

#[test]
fn guest_identity_is_session_only_and_reuse_does_not_consume_a_seat() {
    let now = Arc::new(AtomicI64::new(10_000));
    let accounts = accounts_at(now.clone());
    let heroes = ["hero-b".into(), "hero-c".into()];
    let token = guest_invite(&accounts, &heroes, true);
    let join = |name: &str, session: &str| accounts.join_guest("RUN-1", &token, name, session, &[], &heroes);
    for name in ["", "  ", "два\nимени", &"ю".repeat(61)] {
        assert!(join(name, "").is_err());
    }
    assert_eq!(join("хОЗЯИН", "").expect_err("имя владельца").code, Some("NICKNAME_TAKEN"));
    let (user, cookie) = join(" Маруся Рыжая ", "").expect("вход");
    let cookie = cookie.expect("новая сессия");
    let id = user["id"].as_str().expect("id");
    assert_eq!(user["name"], "Маруся Рыжая");
    assert_eq!(user["guest"], true);
    assert_eq!(user["role"], "player");
    assert_eq!(user["heroIds"], json!([]));
    assert_eq!(user["campaignMemberships"][0]["heroIds"], json!(["hero-b"]));
    assert_eq!(user["email"], "");
    assert!(accounts.verify_user(&format!("guest:{id}"), "").expect("без пароля").is_none());
    assert!(accounts.update_user_access(id, AccessPatch { role: Some("admin".into()), ..Default::default() }).is_err());
    assert!(accounts.update_user_access(id, AccessPatch { hero_ids: Some(vec!["hero-a".into()]), ..Default::default() }).is_err());
    assert_eq!(join("Другое имя", &cookie).expect("повтор"), (user.clone(), None));
    let key = Accounts::session_key_for_token(&cookie);
    assert_eq!(accounts.users_for_session_keys(&[key]).expect("поток")[0].1, user);
    assert_eq!(accounts.list_users().expect("список")[1], user);
    assert_eq!(join("  маруся   РЫЖАЯ ", "").expect_err("чужой ник").code, Some("NICKNAME_TAKEN"));
    accounts.delete_session(&cookie).expect("выход");
    assert!(join("Маруся Рыжая", &cookie).is_err());
    let (other, second_cookie) = join("Кот", "").expect("второй игрок");
    assert_ne!(other["id"], user["id"]);
    assert_eq!(other["campaignMemberships"][0]["heroIds"], json!(["hero-c"]));
    assert_eq!(accounts.list_users().expect("аккаунты").len(), 3);
    now.store(10_000 + 31 * 24 * 60 * 60 * 1000, Ordering::SeqCst);
    assert!(accounts.user_for_token(&second_cookie.unwrap()).expect("срок").is_none());
}

#[test]
fn matching_account_name_cannot_block_a_guest_with_a_valid_session() {
    let accounts = Accounts::in_memory().expect("аккаунты");
    let heroes = ["hero-b".into(), "hero-c".into()];
    let token = guest_invite(&accounts, &heroes, true);
    let (guest, cookie) = accounts.join_guest("RUN-1", &token, "Лис", "", &[], &heroes).expect("вход гостя");
    let player = accounts.register_user("fox@example.org", "обычный-пароль", "Лис").expect("аккаунт");
    let (membership, _) = accounts.redeem_campaign_invite("RUN-1", &token, player["id"].as_str().unwrap(), &[], Some(&heroes)).expect("вход игрока");
    assert_eq!(membership["heroIds"], json!(["hero-c"]));
    let repeated = accounts.join_guest("RUN-1", &token, "Лис", &cookie.unwrap(), &[], &heroes).expect("возврат по сессии");
    assert_eq!(repeated, (guest, None));
}

#[test]
fn decision_reads_current_memberships_from_the_journal_connection() {
    use sk_store::{EventStore, StoreOptions, VersionOnlyReducer};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.sqlite");
    let store = EventStore::open(&path, Arc::new(VersionOnlyReducer), StoreOptions::default()).unwrap();
    let accounts = Accounts::open(&path).unwrap();
    let heroes = ["hero-b".into()];
    let token = guest_invite(&accounts, &heroes, false);
    accounts.join_guest("RUN-1", &token, "Клим", "", &[], &heroes).unwrap();
    assert_eq!(store.decision_memberships("run-1").unwrap().len(), 2);
    assert!(store.decision_memberships("RUN-2").unwrap().is_empty());
    let db = rusqlite::Connection::open(path).unwrap();
    db.execute("UPDATE memberships SET body = json_set(body, '$.status', 'revoked') WHERE json_extract(body, '$.role') = 'player'", []).unwrap();
    let remaining = store.decision_memberships("RUN-1").unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0]["role"], "owner");
}

#[test]
fn rejected_guests_and_failed_session_leave_no_records_or_spent_invites() {
    let dir = tempfile::tempdir().expect("временная папка");
    let path = dir.path().join("test.sqlite");
    let now = Arc::new(AtomicI64::new(10_000));
    let clock = now.clone();
    let accounts = Accounts::open(&path).expect("аккаунты").with_clock(Arc::new(move || clock.load(Ordering::SeqCst)));
    let heroes = ["hero-b".into()];
    let token = guest_invite(&accounts, &heroes, false);
    let db = rusqlite::Connection::open(path).expect("тестовая база");
    let join = |session| accounts.join_guest("RUN-1", &token, "Клим", session, &[], &heroes);
    assert!(accounts.join_guest("RUN-1", &token, "Клим", "", &[], &[]).is_err());
    now.store(70_000, Ordering::SeqCst);
    assert_eq!(join("").expect_err("срок").message, "Срок действия приглашения истёк");
    now.store(10_001, Ordering::SeqCst);
    db.execute("UPDATE invites SET body = json_set(body, '$.revokedAt', 10001)", []).expect("отзыв");
    assert!(accounts.check_campaign_invite("RUN-1", &token).is_err());
    assert_eq!(join("").expect_err("отозвано").message, "Приглашение недействительно");
    db.execute("UPDATE invites SET body = json_set(body, '$.revokedAt', null)", []).expect("снова активно");
    db.execute_batch("CREATE TRIGGER reject_cookie BEFORE INSERT ON sessions BEGIN SELECT RAISE(FAIL, 'test'); END;").expect("имитация отказа");
    assert!(join("").is_err());
    db.execute_batch("DROP TRIGGER reject_cookie;").expect("конец имитации");
    assert_eq!(accounts.list_users().expect("аккаунты").len(), 1);
    assert_eq!(accounts.list_campaign_memberships("RUN-1").expect("места").len(), 1);
    assert_eq!(db.query_row("SELECT COUNT(*) FROM sessions", [], |row| row.get::<_, i64>(0)).unwrap(), 0);
    let (user, cookie) = join("").expect("ссылка ещё действительна");
    let cookie = cookie.expect("сессия");
    assert_eq!(join(&cookie).expect("повтор"), (user, None));
    assert!(accounts.join_guest("RUN-1", &token, "Другой", "", &[], &heroes).is_err());
    db.execute("UPDATE memberships SET body = json_set(body, '$.status', 'revoked') WHERE json_extract(body, '$.role') = 'player'", []).expect("отзыв места");
    assert!(join(&cookie).is_err());
    assert_eq!(accounts.user_for_token(&cookie).unwrap().unwrap()["campaignMemberships"], json!([]));
    assert_eq!(accounts.list_users().expect("аккаунты").len(), 2);
}

#[test]
fn recovery_rechecks_rights_deadline_and_room_and_rolls_back_session_failure() {
    use sk_store::accounts::RecoveryAction;
    use sk_store::{EventStore, RoomOverlayWrite, StoreOptions, VersionOnlyReducer};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.sqlite");
    let store = EventStore::open(&path, Arc::new(VersionOnlyReducer), StoreOptions::default()).unwrap();
    store.save_room_overlay(RoomOverlayWrite { room_id: "RUN-1", expected_version: 0, body: &json!({}), ack: None }).unwrap();
    let now = Arc::new(AtomicI64::new(10_000));
    let clock = now.clone();
    let accounts = Accounts::open(&path).unwrap().with_clock(Arc::new(move || clock.load(Ordering::SeqCst)));
    let party = ["hero-b".into()];
    let ordinary = guest_invite(&accounts, &party, true);
    let (user, cookie) = accounts.join_guest("RUN-1", &ordinary, "Рысь", "", &[], &party).unwrap();
    let cookie = cookie.unwrap();
    let users = accounts.list_users().unwrap();
    let owner = users[0]["id"].as_str().unwrap();
    let host = accounts.create_session(owner).unwrap();
    let target = &accounts.recovery_seats("RUN-1", &host, &party).unwrap()[0];
    let issue = |target: &Value| accounts.change_recovery("RUN-1", &host, &party, 1, target, RecoveryAction::Issue).unwrap();
    let first = issue(target);
    let accept = |link: &Value| accounts.recover_guest("RUN-1", link["token"].as_str().unwrap(), "", &party, 1);
    assert_eq!(first["expiresAt"], 910_000);
    now.store(910_000, Ordering::SeqCst);
    assert!(accept(&first).is_err());
    let renewed = issue(&first);
    let token = renewed["token"].as_str().unwrap();
    assert!(accounts.check_campaign_invite("RUN-1", token).is_err());
    assert!(accounts.recover_guest("RUN-1", token, "", &[], 1).is_err());
    assert!(accounts.recover_guest("RUN-1", token, "", &party, 2).is_err());
    let db = rusqlite::Connection::open(&path).unwrap();
    let stored: String = db.query_row("SELECT body FROM invites WHERE token_hash LIKE 'return:%'", [], |r| r.get(0)).unwrap();
    assert!(!stored.contains(token));
    accounts.upsert_campaign_membership("RUN-1", owner, "player", &[]).unwrap();
    assert!(accept(&renewed).is_err());
    accounts.upsert_campaign_membership("RUN-1", owner, "owner", &["hero-a".into()]).unwrap();
    db.execute_batch("CREATE TRIGGER reject_cookie BEFORE INSERT ON sessions BEGIN SELECT RAISE(FAIL, 'test'); END;").unwrap();
    assert!(accept(&renewed).is_err());
    assert_eq!(accounts.user_for_token(&cookie).unwrap(), Some(user.clone()));
    db.execute_batch("DROP TRIGGER reject_cookie;").unwrap();
    let recovered = accept(&renewed).unwrap();
    assert_eq!(recovered.user, user);
    assert!(accounts.user_for_token(&cookie).unwrap().is_none());
    accounts.upsert_campaign_membership("RUN-2", owner, "owner", &["hero-a".into()]).unwrap();
    let (other, _) = accounts.create_campaign_invite("RUN-2", owner, &party, None, true).unwrap();
    let id = user["id"].as_str().unwrap();
    assert!(accounts.redeem_session_invite("RUN-2", &other, id, &cookie, &[], &party).is_err());
    assert!(accounts.campaign_membership_for(id, "RUN-2").unwrap().is_none());
    assert!(accept(&renewed).is_err());
}

#[test]
fn racing_guest_requests_cannot_spend_two_seats_on_one_name() {
    let accounts = Accounts::in_memory().expect("аккаунты");
    let heroes = ["hero-b".into(), "hero-c".into()];
    let token = guest_invite(&accounts, &heroes, true);
    let barrier = std::sync::Barrier::new(2);
    let join = |name| {
        barrier.wait();
        accounts.join_guest("RUN-1", &token, name, "", &[], &heroes)
    };
    let (left, right) = std::thread::scope(|scope| {
        let left = scope.spawn(|| join("Мира"));
        let right = join(" мира ");
        (left.join().unwrap(), right)
    });
    assert_ne!(left.is_ok(), right.is_ok());
    assert_eq!(left.err().or_else(|| right.err()).unwrap().code, Some("NICKNAME_TAKEN"));
    assert_eq!(accounts.list_users().unwrap().len(), 2);
    assert_eq!(accounts.list_campaign_memberships("RUN-1").unwrap().len(), 2);
}
