//! Своя картинка героя и предмета (этап В5): `SetCustomImage` →
//! `CustomImageSet` → `mechanics.custom_images`.
//!
//! - портрет меняет хозяин героя или ведущий, картинку вещи — тот, у кого
//!   она, или ведущий; без полномочия маршрута сервера — отказ;
//! - запись картинки проверяется (хеш, тип, размеры, адрес);
//! - replay и нормализация сходятся, «вернуть прежнюю» снимает запись;
//! - проекция подставляет адрес в `portrait` и `image` тем, кто видит героя.
//!
//! Загрузка файла, отдача только видящим и идемпотентность по ключу —
//! контракт `test/custom-images-api.test.mjs`.

use serde_json::{json, Value};
use sk_dice::{DiceError, DiceService, Rng};
use sk_rules::context::{sequence_uuids, Context};
use sk_rules::custom_images::{self as ci, image_url, overlay_players, visible_hashes};
use sk_rules::dice_record::ServiceDice;
use sk_rules::normalize::normalize_campaign_state;
use sk_rules::outcome::Outcome;
use sk_rules::replay::replay_events;
use sk_rules::resolve::api;

struct NoRolls;

impl Rng for NoRolls {
    fn randint(&mut self, _minimum: i64, _maximum: i64) -> Result<i64, DiceError> {
        panic!("картинка не бросает кости")
    }
}

const HASH_A: &str = "a1a2a3a4a5a6a7a8a9a0b1b2b3b4b5b6b7b8b9b0c1c2c3c4c5c6c7c8c9c0d1d2";
const HASH_B: &str = "0f0e0d0c0b0a09080706050403020100ffeeddccbbaa99887766554433221100";

fn campaign() -> Value {
    json!({
        "sessionCode": "PORTRAITS", "campaign": "Портреты", "partyMemberIds": ["hero", "ally"], "activePlayerId": "hero",
        "players": [
            { "id": "hero", "name": "Антон", "character": "Мирель", "hp": 20, "maxHp": 20, "armor": 14, "x": 1, "y": 1,
              "portrait": "/assets/party-portraits.png", "portraitPosition": "0% 0%",
              "inventory": [{ "id": "hero-sword", "name": "Меч", "type": "weapon", "quantity": 1, "image": "/assets/items/item-atlas.png", "imagePosition": "50% 0%" }] },
            { "id": "ally", "name": "Маша", "character": "Борен", "hp": 20, "maxHp": 20, "armor": 16, "x": 2, "y": 1,
              "portrait": "/assets/party-portraits.png", "portraitPosition": "100% 0%",
              "inventory": [{ "id": "ally-shield", "name": "Щит", "type": "armor", "quantity": 1 }] },
        ],
        "enemies": [],
        "scene": { "turn": 1, "title": "Двор", "location": "Двор" },
        "engine_mode": "enforce",
    })
}

fn image(hash: &str) -> Value {
    json!({ "hash": hash, "mime": "image/png", "width": 256, "height": 256, "bytes": 4096, "url": image_url("PORTRAITS", hash) })
}

fn command(target: &str, hero: &str, item: Option<&str>, image: Value) -> Value {
    json!({ "command_type": ci::COMMAND_TYPE, "command_id": format!("img-{target}-{hero}"), "target": target, "hero_id": hero, "item_id": item, "image": image })
}

fn player_authority(heroes: &[&str]) -> Value {
    json!({ ci::CONTEXT_KEY: { "admin": false, "hero_ids": heroes } })
}

fn gm_authority() -> Value {
    json!({ ci::CONTEXT_KEY: { "admin": true, "hero_ids": [] } })
}

fn resolve(command: &Value, state: &Value, context: &Value) -> Result<Vec<Value>, (String, String)> {
    let mut dice = ServiceDice::new(DiceService::deterministic(NoRolls, "portraits"));
    let mut uuid = sequence_uuids("portraits");
    match api::resolve_command(command, state, &mut dice, &Context::from_json(context), &mut uuid) {
        Ok(Outcome::Committed(resolved)) => Ok(resolved.events),
        Ok(Outcome::Pending { .. }) => Err(("PENDING".into(), "команда не ждёт решения".into())),
        Err(halt) => {
            let text = format!("{halt:?}");
            let code = ["CUSTOM_IMAGE_FORBIDDEN", "CUSTOM_IMAGE_TARGET_INVALID", "CUSTOM_IMAGE_TARGET_UNKNOWN", "CUSTOM_IMAGE_INVALID", "CUSTOM_IMAGE_ABSENT"]
                .into_iter()
                .find(|code| text.contains(code))
                .unwrap_or("OTHER");
            Err((code.into(), text))
        }
    }
}

fn refused(command: &Value, state: &Value, context: &Value) -> String {
    resolve(command, state, context).expect_err("отказ").0
}

#[test]
fn owner_sets_own_portrait_and_it_survives_replay_and_normalization() {
    let state = campaign();
    let events = resolve(&command("hero", "hero", None, image(HASH_A)), &state, &player_authority(&["hero"])).expect("свой портрет");
    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_eq!(event["event_type"], ci::EVENT_TYPE);
    assert_eq!(event["payload"]["image"], image(HASH_A));
    assert_eq!(event["payload"]["previous"], Value::Null);
    assert_eq!(event["visibility"], "party");

    let after = replay_events(&state, &events).expect("replay");
    assert_eq!(after, replay_events(&state, &events).expect("replay повтором"), "replay детерминирован");
    assert_eq!(after["mechanics"]["custom_images"]["heroes"]["hero"], image(HASH_A));
    // Канонический герой не меняется: прежний портрет листа остаётся на месте.
    assert_eq!(after["players"][0]["portrait"], "/assets/party-portraits.png");
    let normalized = normalize_campaign_state(&after).expect("нормализация");
    assert_eq!(normalized["mechanics"]["custom_images"], after["mechanics"]["custom_images"], "нормализация раздел не трогает");
    assert_eq!(normalize_campaign_state(&normalized).expect("повтор"), normalized);

    // «Вернуть прежнюю»: запись снята, раздел пуст — его нет вовсе.
    let reset = resolve(&command("hero", "hero", None, Value::Null), &after, &player_authority(&["hero"])).expect("возврат");
    assert_eq!(reset[0]["payload"]["previous"], image(HASH_A));
    let restored = replay_events(&after, &reset).expect("replay возврата");
    assert!(restored["mechanics"].get("custom_images").is_none());
    // Снимать нечего — отказ, а не пустое событие.
    assert_eq!(refused(&command("hero", "hero", None, Value::Null), &restored, &player_authority(&["hero"])), "CUSTOM_IMAGE_ABSENT");
}

#[test]
fn rights_owner_of_the_hero_or_the_game_master() {
    let state = campaign();
    // Чужой герой — отказ; без полномочия маршрута — отказ даже для своего.
    assert_eq!(refused(&command("hero", "ally", None, image(HASH_A)), &state, &player_authority(&["hero"])), "CUSTOM_IMAGE_FORBIDDEN");
    assert_eq!(refused(&command("hero", "hero", None, image(HASH_A)), &state, &json!({ "allowedActorIds": ["hero"] })), "CUSTOM_IMAGE_FORBIDDEN");
    assert_eq!(refused(&command("hero", "hero", None, image(HASH_A)), &state, &json!({ "isAdmin": true })), "CUSTOM_IMAGE_FORBIDDEN");
    // Ведущий — любого героя и любую вещь.
    assert!(resolve(&command("hero", "ally", None, image(HASH_A)), &state, &gm_authority()).is_ok());
    assert!(resolve(&command("item", "ally", Some("ally-shield"), image(HASH_B)), &state, &gm_authority()).is_ok());
    // Вещь — только из сумки своего героя.
    assert!(resolve(&command("item", "hero", Some("hero-sword"), image(HASH_B)), &state, &player_authority(&["hero"])).is_ok());
    assert_eq!(refused(&command("item", "ally", Some("ally-shield"), image(HASH_B)), &state, &player_authority(&["hero"])), "CUSTOM_IMAGE_FORBIDDEN");
    assert_eq!(refused(&command("item", "hero", Some("ally-shield"), image(HASH_B)), &state, &player_authority(&["hero"])), "CUSTOM_IMAGE_TARGET_UNKNOWN");
    assert_eq!(refused(&command("hero", "ghost", None, image(HASH_A)), &state, &gm_authority()), "CUSTOM_IMAGE_TARGET_UNKNOWN");
    assert_eq!(refused(&command("npc", "hero", None, image(HASH_A)), &state, &gm_authority()), "CUSTOM_IMAGE_TARGET_INVALID");
}

#[test]
fn image_record_is_checked_by_the_rules() {
    let state = campaign();
    let gm = gm_authority();
    let broken = |patch: Value| {
        let mut record = image(HASH_A);
        for (key, value) in patch.as_object().expect("правка") {
            record[key] = value.clone();
        }
        refused(&command("hero", "hero", None, record), &state, &gm)
    };
    assert_eq!(broken(json!({ "mime": "image/svg+xml" })), "CUSTOM_IMAGE_INVALID");
    assert_eq!(broken(json!({ "hash": "../../secret" })), "CUSTOM_IMAGE_INVALID");
    assert_eq!(broken(json!({ "width": 32 })), "CUSTOM_IMAGE_INVALID");
    assert_eq!(broken(json!({ "height": 4096 })), "CUSTOM_IMAGE_INVALID");
    assert_eq!(broken(json!({ "bytes": 3 * 1024 * 1024 })), "CUSTOM_IMAGE_INVALID");
    assert_eq!(broken(json!({ "url": "https://evil.example/x.png" })), "CUSTOM_IMAGE_INVALID");
    assert_eq!(broken(json!({ "url": image_url("PORTRAITS", HASH_B) })), "CUSTOM_IMAGE_INVALID", "адрес — того же хеша");
    assert_eq!(refused(&command("hero", "hero", None, json!("data:image/png;base64,AAAA")), &state, &gm), "CUSTOM_IMAGE_INVALID");
}

#[test]
fn item_image_follows_the_item_and_the_projection_shows_it_to_the_party() {
    let state = campaign();
    let events = [
        resolve(&command("hero", "hero", None, image(HASH_A)), &state, &player_authority(&["hero"])).expect("портрет"),
        resolve(&command("item", "hero", Some("hero-sword"), image(HASH_B)), &state, &player_authority(&["hero"])).expect("меч"),
    ]
    .concat();
    let after = replay_events(&state, &events).expect("replay");
    assert_eq!(after["mechanics"]["custom_images"]["items"]["hero-sword"], image(HASH_B));

    let mut players = after["players"].as_array().cloned().expect("герои");
    overlay_players(&after, &mut players);
    assert_eq!(players[0]["portrait"], image_url("PORTRAITS", HASH_A));
    assert_eq!(players[0]["portraitPosition"], "center");
    assert_eq!(players[0]["portraitCustom"], true);
    assert_eq!(players[0]["inventory"][0]["image"], image_url("PORTRAITS", HASH_B));
    assert_eq!(players[0]["inventory"][0]["imageCustom"], true);
    assert!(players[0]["inventory"][0].get("imagePosition").is_none(), "кадр атласа снят");
    assert_eq!(players[1]["portrait"], "/assets/party-portraits.png", "чужой портрет без своей картинки не меняется");
    assert!(players[1].get("portraitCustom").is_none());
    let projected = json!({ "players": players });
    assert_eq!(visible_hashes(&after, &projected), vec![HASH_A.to_string(), HASH_B.to_string()]);

    assert!(visible_hashes(&state, &projected).is_empty(), "одной ссылки без привязки недостаточно");

    let transfer = json!({
        "command_type": "TransferItem", "command_id": "give-sword", "actor_id": "hero", "recipient_id": "ally", "item_id": "hero-sword", "quantity": 1,
    });
    let given = resolve(&transfer, &after, &json!({ "allowedActorIds": ["hero"] })).expect("передача");
    let mut transferred = replay_events(&after, &given).expect("replay передачи");
    let sword = transferred["players"][1]["inventory"][1].clone();
    assert_ne!(sword["id"], "hero-sword");
    assert!(ci::item_image(&transferred, "hero-sword").is_none());
    let mut players = transferred["players"].as_array().cloned().expect("герои");
    overlay_players(&transferred, &mut players);
    assert_eq!(players[1]["inventory"][1]["image"], image_url("PORTRAITS", HASH_B));
    let reset = command("item", "ally", sword["id"].as_str(), Value::Null);
    assert_eq!(refused(&reset, &transferred, &player_authority(&["hero"])), "CUSTOM_IMAGE_FORBIDDEN");
    assert!(resolve(&reset, &transferred, &player_authority(&["ally"])).is_ok());

    // Два одинаковых id не дают одному игроку изменить картинку вещи другого.
    transferred["players"][0]["inventory"] = json!([sword]);
    assert_eq!(refused(&reset, &transferred, &player_authority(&["ally"])), "CUSTOM_IMAGE_TARGET_UNKNOWN");
    let mut players = transferred["players"].as_array().cloned().expect("герои");
    overlay_players(&transferred, &mut players);
    assert_eq!(visible_hashes(&transferred, &json!({ "players": players })), vec![HASH_A.to_string()]);
}
