//! Своя картинка в проекции зрителя (этап В5): портрет героя и картинку вещи
//! видит каждый, кто видит героя, — второй игрок отряда и ведущий; в
//! кампании без своих картинок проекция не меняется.

use serde_json::{json, Value};
use sk_projection::viewer_projection::campaign_state_for_viewer;
use sk_rules::custom_images::{image_url, visible_hashes};
use sk_rules::normalize::normalize_campaign_state;

const PORTRAIT: &str = "1111111111111111111111111111111111111111111111111111111111111111";
const SWORD: &str = "2222222222222222222222222222222222222222222222222222222222222222";

fn record(hash: &str) -> Value {
    json!({ "hash": hash, "mime": "image/webp", "width": 512, "height": 512, "bytes": 2048, "url": image_url("PROJ", hash) })
}

fn campaign(with_images: bool) -> Value {
    let mut state = json!({
        "sessionCode": "PROJ", "campaign": "Проекция", "partyMemberIds": ["hero", "ally"], "activePlayerId": "hero",
        "players": [
            { "id": "hero", "name": "Антон", "character": "Мирель", "hp": 20, "maxHp": 20, "armor": 14, "x": 1, "y": 1,
              "portrait": "/assets/party-portraits.png", "portraitPosition": "0% 0%",
              "inventory": [{ "id": "hero-sword", "name": "Меч", "type": "weapon", "quantity": 1, "imagePosition": "50% 0%" }] },
            { "id": "ally", "name": "Маша", "character": "Борен", "hp": 20, "maxHp": 20, "armor": 16, "x": 2, "y": 1,
              "portrait": "/assets/party-portraits.png", "portraitPosition": "100% 0%", "inventory": [] },
        ],
        "enemies": [],
        "scene": { "turn": 1, "title": "Двор", "location": "Двор" },
    });
    if with_images {
        state["mechanics"] = json!({ "custom_images": { "heroes": { "hero": record(PORTRAIT) }, "items": { "hero-sword": record(SWORD) } } });
    }
    normalize_campaign_state(&state).expect("нормализация")
}

fn players(projected: &Value) -> &[Value] {
    projected["players"].as_array().map(Vec::as_slice).unwrap_or(&[])
}

#[test]
fn party_and_game_master_see_the_uploaded_portrait_and_item_image() {
    let state = campaign(true);
    let ally_user = json!({ "id": "user-ally", "role": "player" });
    let admin = json!({ "id": "gm", "role": "admin" });
    for (user, actor) in [(&ally_user, "ally"), (&admin, "")] {
        let projected = campaign_state_for_viewer(Some(&state), Some(user), Some(&Value::String(actor.into()))).expect("проекция").expect("комната");
        assert!(projected["mechanics"].get("custom_images").is_none(), "служебный реестр не виден");
        let hero = players(&projected).iter().find(|player| player["id"] == "hero").expect("герой виден");
        assert_eq!(hero["portrait"], image_url("PROJ", PORTRAIT), "{user}");
        assert_eq!(hero["portraitPosition"], "center");
        assert_eq!(hero["portraitCustom"], true);
        let sword = hero["inventory"].as_array().and_then(|items| items.iter().find(|item| item["id"] == "hero-sword")).expect("меч");
        assert_eq!(sword["image"], image_url("PROJ", SWORD));
        assert_eq!(sword["imageCustom"], true);
        assert!(sword.get("imagePosition").is_none());
        let ally = players(&projected).iter().find(|player| player["id"] == "ally").expect("союзник");
        assert_eq!(ally["portrait"], "/assets/party-portraits.png");
        assert_eq!(visible_hashes(&state, &projected), vec![PORTRAIT.to_string(), SWORD.to_string()]);
    }
}

#[test]
fn players_never_receive_image_history_in_mechanics() {
    let events = json!([{
        "event_type": "CustomImageSet", "visibility": "party", "target_ids": ["hidden"],
        "idempotency_key": "secret", "payload": { "hero_id": "hidden", "item_id": "hidden-item",
            "image": record(PORTRAIT), "previous": record(SWORD), "request_fingerprint": "private" }
    }]);
    let user = json!({ "id": "user-ally", "role": "player" });
    let projected = sk_projection::viewer_projection::mechanics_for_viewer(
        Some(&events), Some(&user), Some(&json!("ally")), Some(&campaign(true)),
    ).expect("проекция событий");
    assert_eq!(projected, Some(json!([])));
}

#[test]
fn campaign_without_custom_images_projects_as_before() {
    let state = campaign(false);
    let user = json!({ "id": "user-ally", "role": "player" });
    let projected = campaign_state_for_viewer(Some(&state), Some(&user), Some(&Value::String("ally".into()))).expect("проекция").expect("комната");
    let hero = players(&projected).iter().find(|player| player["id"] == "hero").expect("герой");
    assert_eq!(hero["portrait"], "/assets/party-portraits.png");
    assert!(hero.get("portraitCustom").is_none());
    assert!(visible_hashes(&state, &projected).is_empty());
}
