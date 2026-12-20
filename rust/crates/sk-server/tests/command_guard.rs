//! Смысловые проверки С16: инвариант AGENTS.md §5 «клиентские поля
//! недоверенные (путь, дальность, цель)» и права на героя для санитайзеров
//! `/commands`. JS-сторож `test/tactical-command-guard.test.mjs` проверяет
//! клиентский `src/tactical-command-guard.mjs` (рецензия плана, §8), поэтому
//! здесь — серверный смысл тех же правил на перенесённых функциях; сверка
//! строка в строку — `command_guard_golden.rs`.

use std::cell::Cell;

use serde_json::{json, Value};
use sk_server::command_fingerprints as fp;
use sk_server::command_guard as guard;
use sk_server::command_guard::{Caller, CourierReplyModel, GuardResult, Memberships, ReplyFuture};
use sk_server::error::Failure;

fn state() -> Value {
    json!({
        "sessionCode": "GUARD-1",
        "players": [{ "id": "hero" }, { "id": "mage" }],
        "actors": [
            { "id": "wolf", "kind": "summon", "faction": "party", "ownerId": "hero" },
            { "id": "imp", "kind": "summon", "faction": "hostile", "ownerId": "hero" },
        ],
        "enemies": [{ "id": "goblin" }],
        "social": { "npcs": [{ "id": "innkeeper" }], "relationships": { "innkeeper": { "hero": 60 } } },
    })
}

fn owner() -> Value {
    json!({ "id": "u1", "role": "player", "heroIds": ["hero"] })
}

/// Хранилище, которое считает вопросы о членстве.
struct Counting(Cell<usize>);

impl Memberships for Counting {
    fn campaign_has_memberships(&self, _campaign_id: &str) -> GuardResult<bool> {
        self.0.set(self.0.get() + 1);
        Ok(false)
    }
}

fn code(result: &GuardResult<Value>) -> Option<&str> {
    result.as_ref().err().and_then(|error| error.code.as_deref())
}

#[test]
fn throw_item_keeps_only_the_owned_item_and_precise_destination() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let sanitize = |input: &Value| guard::sanitize_player_combat_command(&caller, &state(), input, false);
    let command = json!({"command_type":"UseCombatAction","actor_id":"hero","action_id":"throw-item",
        "item_id":"torch","to":{"x":2,"y":1},"combat_point":{"x":3.05,"z":1.52}});
    let mut forged = command.clone();
    forged["range_feet"] = json!(999);
    forged["container"] = json!({"id":"fake"});
    let mut expected = command.clone();
    expected["server_authoritative"] = json!(true);
    assert_eq!(sanitize(&forged).unwrap(), expected);
    for (field, invalid) in [("actor_id", json!("mage")), ("target_id", json!("goblin")),
        ("item_id", json!("")), ("combat_point", json!({"x":2,"z":"1"})), ("to", json!({"x":1.5,"y":0}))]
    {
        let mut bad = command.clone();
        bad[field] = invalid;
        assert!(sanitize(&bad).is_err(), "{field}");
    }
}

#[test]
fn move_keeps_only_target_cell() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let command = json!({ "command_type": "MoveActor", "actor_id": "hero", "to": { "x": 4, "y": 5, "z": 9 }, "path": [[0, 0], [9, 9]], "distance": 999, "range": 120 });
    let sanitized = guard::sanitize_player_combat_command(&caller, &state(), &command, false).unwrap_or_default();
    assert_eq!(sanitized, json!({ "command_type": "MoveActor", "actor_id": "hero", "server_authoritative": true, "to": { "x": 4, "y": 5 } }));
}

#[test]
fn attack_fields_are_rebuilt_by_server() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let command = json!({
        "command_type": "MakeAttack", "actor_id": "hero", "target_id": "goblin", "item_id": " sword ", "attack_mode": " Melee ",
        "sneak_attack": "true", "damage": 99, "request_fingerprint": "подделка", "range": 600,
    });
    let sanitized = guard::sanitize_player_combat_command(&caller, &state(), &command, false).unwrap_or_default();
    assert_eq!(sanitized["item_id"], "sword");
    assert_eq!(sanitized["attack_mode"], "melee");
    assert!(sanitized.get("sneak_attack").is_none(), "строка вместо true не включает скрытую атаку");
    assert!(sanitized.get("damage").is_none() && sanitized.get("range").is_none());
    assert_eq!(sanitized["request_fingerprint"], fp::make_attack_command_fingerprint(&sanitized));
}

#[test]
fn zephyr_is_an_explicit_attack_choice_bound_to_the_request() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let sanitize = |choice: Value| {
        let attack = json!({"command_type":"MakeAttack","actor_id":"hero","target_id":"goblin","item_id":"sword","zephyr_strike":choice});
        guard::sanitize_player_combat_command(&caller, &state(), &attack, false).unwrap()
    };
    let armed = sanitize(json!(true));
    let plain = sanitize(json!(false));
    assert_eq!(armed["zephyr_strike"], true);
    assert!(plain.get("zephyr_strike").is_none());
    assert_eq!(plain, sanitize(json!("true")));
    assert_ne!(armed["request_fingerprint"], plain["request_fingerprint"]);
}

#[test]
fn private_enemy_is_not_a_direct_target_even_on_a_revealed_cell() {
    let mut state = state();
    state["enemies"][0] = json!({"id":"goblin","x":1,"y":0,"visibility":"specific_player","player_id":"hero"});
    state["scene"]["cells"] = json!([{"x":1,"y":0,"revealed":true}]);
    for mut command in [
        json!({"command_type":"MakeAttack","target_id":"goblin"}),
        json!({"command_type":"IdentifyEnemy","target_id":"goblin"}),
        json!({"command_type":"UseItem","target_id":"goblin"}),
        json!({"command_type":"UseCombatAction","beneficiary_id":"goblin"}),
        json!({"command_type":"CastSpell","target_ids":["hero","goblin"]}),
        json!({"command_type":"CastSpell","missile_target_ids":[" goblin "]}),
        json!({"command_type":"CastSpell","beam_target_ids":["goblin","goblin"]}),
    ] {
        command["actor_id"] = json!("mage");
        assert!(guard::private_enemy_target_error(&state, &command).is_some());
        command["actor_id"] = json!("hero");
        assert!(guard::private_enemy_target_error(&state, &command).is_none());
        command["actor_id"] = json!("wolf");
        assert!(guard::private_enemy_target_error(&state, &command).is_none());
    }
    state["enemies"][0]["visibility"] = json!("gm_only");
    assert!(guard::private_enemy_target_error(&state, &json!({"command_type":"MakeAttack","actor_id":"hero","target_id":"goblin"})).is_some());
    assert!(guard::private_enemy_target_error(&state, &json!({"command_type":"CastSpell","actor_id":"hero","to":{"x":1,"y":0}})).is_none());
}

#[test]
fn street_attack_binds_resident_and_rejects_mixed_targets() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let state = state();
    let clean = |input: &Value| guard::sanitize_player_combat_command(&caller, &state, input, false);
    let mut input = json!({"command_type":"MakeAttack","actor_id":"hero","resident_id":"first","hit":true,"request_fingerprint":"forged"});
    let first = clean(&input).unwrap();
    assert!(first.get("hit").is_none() && first.get("target_id").is_none());
    assert_eq!(first["request_fingerprint"], fp::make_attack_command_fingerprint(&first));
    input["resident_id"] = json!("second");
    assert_ne!(first["request_fingerprint"], clean(&input).unwrap()["request_fingerprint"]);
    input["actor_id"] = json!("mage");
    assert!(clean(&input).is_err());
    input["actor_id"] = json!("hero");
    for key in ["target_id", "targetIds", "world_from", "world_to", "combat_point"] {
        let mut mixed = input.clone();
        mixed[key] = json!("goblin");
        assert_eq!(code(&clean(&mixed)), Some("INVALID_ATTACK_TARGET"));
    }
}

#[test]
fn player_attack_target_must_be_in_scene() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let state = state();
    let ghost = json!({ "command_type": "MakeAttack", "actor_id": "hero", "target_id": "нет-такого" });
    assert_eq!(code(&guard::sanitize_player_combat_command(&caller, &state, &ghost, false)), Some("INVALID_ATTACK_TARGET"));
    let npc = json!({ "command_type": "MakeAttack", "actor_id": "hero", "target_id": "innkeeper" });
    assert!(guard::sanitize_player_combat_command(&caller, &state, &npc, false).is_ok(), "нейтральный NPC сцены — тоже цель");
    assert!(guard::sanitize_player_combat_command(&caller, &state, &ghost, true).is_ok(), "повтор атаки сверяется без политики цели");
}

/// Исход свободного действия (3.2) ставит только сервер после броска: игрок
/// не пришлёт себе ни скрытность, ни вещь, ни отменённую цену.
#[test]
fn players_cannot_send_free_action_outcomes() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    for outcome in ["conceal", "pocket", "cost"] {
        let command = json!({ "command_type": "ApplyFreeActionOutcome", "actor_id": "hero", "outcome": outcome, "ruling_id": "ruling-x", "check_total": 30, "item_name": "Мешок золота" });
        assert_eq!(code(&guard::sanitize_player_combat_command(&caller, &state(), &command, false)), Some("PLAYER_COMMAND_FORBIDDEN"), "{outcome}");
    }
}

#[test]
fn foreign_hero_and_hostile_summon_are_forbidden() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let state = state();
    let foreign = json!({ "command_type": "EndTurn", "actor_id": "mage" });
    assert_eq!(code(&guard::sanitize_player_combat_command(&caller, &state, &foreign, false)), Some("ACTOR_FORBIDDEN"));
    let summon = json!({ "command_type": "EndTurn", "actor_id": "wolf" });
    assert!(guard::sanitize_player_combat_command(&caller, &state, &summon, false).is_ok(), "своё призванное существо");
    let hostile = json!({ "command_type": "EndTurn", "actor_id": "imp" });
    assert_eq!(code(&guard::sanitize_player_combat_command(&caller, &state, &hostile, false)), Some("ACTOR_FORBIDDEN"));
    let rest = json!({ "command_type": "StartRest", "actor_id": "mage" });
    assert_eq!(code(&guard::sanitize_player_rest_command(&caller, &state, &rest)), Some("ACTOR_FORBIDDEN"));
}

#[test]
fn membership_decides_without_hero_list() {
    let state = state();
    let stranger = json!({ "id": "u2", "role": "player", "heroIds": ["hero"] });
    let command = json!({ "command_type": "EndTurn", "actor_id": "hero" });
    let forbidden = guard::sanitize_player_combat_command(&Caller::new(&stranger, &true), &state, &command, false);
    assert_eq!(code(&forbidden), Some("ACTOR_FORBIDDEN"), "в кампании с членством нужен свой членский герой");
    let member = json!({ "id": "u3", "role": "player", "heroIds": [], "campaignMemberships": [{ "campaignId": "GUARD-1", "heroIds": ["hero"] }] });
    assert!(guard::sanitize_player_combat_command(&Caller::new(&member, &true), &state, &command, false).is_ok());
    let admin = json!({ "id": "u0", "role": "admin", "heroIds": [] });
    let counting = Counting(Cell::new(0));
    assert!(guard::sanitize_player_combat_command(&Caller::new(&admin, &counting), &state, &command, false).is_ok());
    assert_eq!(counting.0.get(), 0, "администратора хранилище не спрашивают");
}

#[test]
fn whitelists_reject_client_mechanics() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let state = state();
    let rest = json!({ "command_type": "SpendHitPointDie", "actor_id": "hero", "rest_id": "чужой", "healing": 30 });
    let rejected = guard::sanitize_player_rest_command(&caller, &state, &rest);
    assert_eq!(rejected.as_ref().err().map(|error| error.message.as_str()), Some("Команда отдыха содержит запрещённые поля: rest_id, healing"));
    let letter = json!({ "command_type": "SendLetter", "actor_id": "hero", "addressee_id": "innkeeper", "body": "Привет", "reply_draft": "Я согласен" });
    assert_eq!(code(&guard::sanitize_player_letter_command(&caller, &state, &letter)), Some("COURIER_COMMAND_UNKNOWN_FIELD"));
    let item = json!({ "command_type": "UseItem", "actor_id": "hero", "item_id": "potion", "to": { "x": 1, "y": 2, "z": 3 } });
    assert_eq!(code(&guard::sanitize_player_item_command(&caller, &state, &item)), Some("INVALID_ITEM_POINT"));
    let loot = json!({ "command_type": "LootContainer", "actor_id": "hero", "container_id": "c", "lines": [{ "item_instance_id": "a", "price": 0 }] });
    assert_eq!(code(&guard::sanitize_player_loot_command(&caller, &state, &loot)), Some("LOOT_COMMAND_UNKNOWN_FIELD"));
    for (intent, expected) in [("topple", "topple"), ("ignite", "ignite"), ("unsupported", "inspect")] {
        let object = json!({ "command_type": "OperateSceneObject", "actor_id": "hero", "prop_id": "barrel", "intent": intent, "approach": "force", "damage": 99, "success": true });
        let sanitized = guard::sanitize_player_combat_command(&caller, &state, &object, false).unwrap_or_default();
        assert_eq!((sanitized["intent"].as_str(), sanitized["approach"].as_str()), (Some(expected), Some("hand")));
        assert!(sanitized.get("damage").is_none() && sanitized.get("success").is_none());
    }
}

#[test]
fn spell_guard_preserves_ordered_magic_missile_targets_and_rejects_other_spells() {
    let user = owner();
    let campaign = state();
    let caller = Caller::new(&user, &false);
    let command = json!({
        "command_type": "CastSpell", "actor_id": "hero", "spell_id": "magic-missile",
        "target_ids": ["weak", "strong"], "missile_target_ids": ["weak", "weak", "weak", "strong"]
    });
    let sanitized = guard::sanitize_player_combat_command(&caller, &campaign, &command, false).unwrap();
    assert_eq!(sanitized["missile_target_ids"], json!(["weak", "weak", "weak", "strong"]));
    let forbidden = json!({ "command_type": "CastSpell", "actor_id": "hero", "spell_id": "fireball", "missile_target_ids": ["weak"] });
    assert_eq!(code(&guard::sanitize_player_combat_command(&caller, &campaign, &forbidden, false)), Some("INVALID_MISSILE_TARGETS"));
}

#[test]
fn awaken_guard_preserves_selected_spell_only_for_awaken() {
    let user = owner();
    let campaign = state();
    let caller = Caller::new(&user, &false);
    let command = json!({ "command_type": "UseCombatAction", "actor_id": "hero", "action_id": "awaken", "target_id": "mage", "wake_spell_id": "hypnotic-pattern" });
    let sanitized = guard::sanitize_player_combat_command(&caller, &campaign, &command, false).unwrap();
    assert_eq!(sanitized["wake_spell_id"], "hypnotic-pattern");
    let invalid = json!({ "command_type": "UseCombatAction", "actor_id": "hero", "action_id": "dash", "wake_spell_id": "sleep" });
    assert_eq!(code(&guard::sanitize_player_combat_command(&caller, &campaign, &invalid, false)), Some("INVALID_WAKE_SPELL"));
}

#[test]
fn merchant_route_id_wins_and_price_is_dropped() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let command = json!({ "command_type": "BuyItem", "actor_id": "hero", "merchant_id": "чужой", "stock_id": "axe", "quantity": 2, "price_cp": 1, "expected_state_version": 4 });
    let route = Value::String("smith".into());
    let sanitized = guard::sanitize_merchant_command(&caller, &state(), &command, Some(&route)).unwrap_or_default();
    assert_eq!(sanitized["merchant_id"], "smith");
    assert!(sanitized.get("price_cp").is_none());
    assert_eq!(sanitized["request_fingerprint"], fp::merchant_command_fingerprint(&sanitized));
    let stale = json!({ "command_type": "BuyItem", "actor_id": "hero", "merchant_id": "smith" });
    assert_eq!(code(&guard::sanitize_merchant_command(&caller, &state(), &stale, None)), Some("EXPECTED_STATE_VERSION_REQUIRED"));
}

#[test]
fn attack_receipt_requires_an_open_window_and_an_authentic_attack() {
    let attack = guard::normalize_make_attack_command(&json!({
        "command_type": "MakeAttack", "actor_id": "hero", "target_id": "goblin", "item_id": "bow"
    }), None).expect("серверная команда");
    let stamp = fp::make_attack_command_fingerprint(&attack);
    let open = json!({
        "event_type": "ReactionWindowOpened", "actor_id": "hero",
        "payload": { "id": "window", "trigger": "failed-saving-throw", "actor_id": "mage", "pending_command": attack }
    });
    let close = json!({"event_type": "ReactionWindowClosed", "payload": {"id": "window"}});
    let done = json!({"event_type": "AttackResolved", "payload": {"request_fingerprint": stamp}});
    let receipts = |events: Value| fp::make_attack_event_fingerprints(Some(&events));
    assert_eq!(receipts(json!([open])), vec![stamp.clone()]);
    assert_eq!(receipts(json!([done, open])), vec![stamp.clone(), stamp.clone()]);
    assert!(receipts(json!([open, close])).is_empty());
    assert_eq!(receipts(json!([open, close, done])), vec![stamp]);
    for (field, changed) in [
        ("command_type", json!("CastSpell")), ("server_authoritative", json!(false)),
        ("actor_id", json!("mage")), ("target_id", json!("other")), ("item_id", json!("other")),
        ("request_fingerprint", Value::Null), ("request_fingerprint", json!("подмена")),
    ] {
        let mut bad = open.clone();
        bad["payload"]["pending_command"][field] = changed;
        assert!(receipts(json!([bad])).is_empty(), "{field}");
    }
}

#[test]
fn attack_replay_authorizes_before_comparing() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let command = json!({ "command_type": "MakeAttack", "actor_id": "hero", "target_id": "goblin" });
    let sanitized = guard::sanitize_player_combat_command(&caller, &state(), &command, false).unwrap_or_default();
    let commands = [sanitized.clone()];
    let same = json!({ "events": [{ "event_type": "AttackResolved", "payload": { "request_fingerprint": fp::make_attack_command_fingerprint(&sanitized) } }] });
    let other = json!({ "events": [{ "event_type": "AttackResolved", "payload": { "request_fingerprint": "другая атака" } }] });
    let lookup = |duplicate: Value| move |_: &str, _: &str| -> Result<Option<Value>, Failure> { Ok(Some(duplicate.clone())) };
    assert_eq!(fp::assert_make_attack_idempotency(&lookup(same), "C", "k", &commands, None), Ok(true));
    let conflict = fp::assert_make_attack_idempotency(&lookup(other.clone()), "C", "k", &commands, None);
    assert_eq!(conflict.err().and_then(|error| error.code), Some("IDEMPOTENCY_CONFLICT".into()));
    let mut deny = |_: &Value| -> GuardResult<()> { Err(Failure::new("чужой", Some("ACTOR_FORBIDDEN"))) };
    let denied = fp::assert_make_attack_idempotency(&lookup(other), "C", "k", &commands, Some(&mut deny));
    assert_eq!(denied.err().and_then(|error| error.code), Some("ACTOR_FORBIDDEN".into()), "чужой не отличит конфликт от точного ключа");
    let none = |_: &str, _: &str| -> Result<Option<Value>, Failure> { Ok(None) };
    assert_eq!(fp::assert_make_attack_idempotency(&none, "C", "k", &commands, None), Ok(false));
}

#[test]
fn rest_replay_adopts_single_rest_id() {
    let mut command = json!({ "command_type": "CompleteRest", "actor_id": "hero", "server_authoritative": true });
    let expected = fp::rest_command_fingerprint(&json!({ "command_type": "CompleteRest", "actor_id": "hero", "rest_id": "rest-9" }));
    let duplicate = json!({ "events": [{ "event_type": "RestCompleted", "payload": { "rest_id": "rest-9", "request_fingerprint": expected } }] });
    let lookup = move |_: &str, _: &str| -> Result<Option<Value>, Failure> { Ok(Some(duplicate.clone())) };
    assert_eq!(fp::assert_rest_idempotency(&lookup, "C", "k", &mut command), Ok(()));
    assert_eq!(command["rest_id"], "rest-9");
    assert_eq!(command["request_fingerprint"], Value::String(expected));
}

#[test]
fn camp_rejects_forged_roster_and_keeps_each_speech_bound_to_its_key() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let mut input = json!({"command_type":"CampAction", "actor_id":"hero","camp_id":"fire","camp_action":"say","speech":"Мой дозор."});
    let command = guard::sanitize_player_rest_command(&caller, &state(), &input).expect("своя реплика");
    input["speech"] = json!("Нет.");
    let other = guard::sanitize_player_rest_command(&caller, &state(), &input).expect("новая реплика");
    assert_ne!(command["request_fingerprint"], other["request_fingerprint"]);
    input["camp_members"] = json!(["hero"]);
    assert!(guard::sanitize_player_rest_command(&caller, &state(), &input).is_err());
}

#[test]
fn long_rest_expands_to_time_and_completion() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let command = guard::sanitize_player_rest_command(&caller, &state(), &json!({ "command_type": "StartRest", "actor_id": "hero", "kind": "long" })).unwrap_or_default();
    let plan = guard::expand_player_rest_command(&command);
    let types: Vec<&str> = plan.iter().filter_map(|step| step["command_type"].as_str()).collect();
    assert_eq!(types, ["StartRest", "AdvanceTime", "CompleteRest"]);
    assert_eq!(plan[1]["amount"], 480);
    assert!(plan.iter().all(|step| step["request_fingerprint"] == command["request_fingerprint"]));
}

struct Model {
    reply: Value,
}

impl CourierReplyModel for Model {
    fn has_model(&self) -> bool {
        true
    }

    fn respond<'a>(&'a self, _input: Value) -> ReplyFuture<'a> {
        let reply = self.reply.clone();
        Box::pin(async move { Ok(Some(reply)) })
    }
}

#[test]
fn courier_draft_comes_only_from_the_model() {
    let runtime = tokio::runtime::Builder::new_current_thread().build().unwrap_or_else(|error| panic!("рантайм: {error}"));
    let state = json!({
        "sessionCode": "C", "players": [{ "id": "hero" }],
        "social": { "npcs": [{ "id": "innkeeper", "name": "Трактирщик" }], "relationships": { "innkeeper": { "hero": 60 } } },
    });
    let letter = json!({ "command_type": "SendLetter", "actor_id": "hero", "addressee_kind": "npc", "addressee_id": "innkeeper", "body": "Привет" });
    let fallback = Model { reply: json!({ "reply": "Здравствуй", "provider": "deterministic-social-fallback" }) };
    assert_eq!(runtime.block_on(guard::with_courier_reply_draft(&fallback, &state, letter.clone())), letter, "фолбэк разговора в письмо не кладётся");
    let model = Model { reply: json!({ "reply": "  Жду   тебя.\n", "provider": "MeteredLLMClient" }) };
    let drafted = runtime.block_on(guard::with_courier_reply_draft(&model, &state, letter.clone()));
    assert_eq!(drafted["reply_draft"], "Жду тебя.");
    assert_eq!(drafted["reply_draft_tone"], "warm");
    assert_eq!(drafted["reply_provider"], "MeteredLLMClient");
}

/// Ритуал (Р13): признак `as_ritual` проходит только как `true` у
/// `CastSpell` своего героя и ничего за собой не протаскивает.
#[test]
fn ritual_flag_passes_only_on_own_cast_spell() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let state = state();
    let cast = json!({ "command_type": "CastSpell", "actor_id": "hero", "spell_id": "detect-magic", "as_ritual": true, "spell_slot_resource": "spell_slots_9", "ritual_minutes": 0, "free": true });
    let sanitized = guard::sanitize_player_combat_command(&caller, &state, &cast, false).unwrap_or_default();
    assert_eq!(sanitized, json!({ "command_type": "CastSpell", "actor_id": "hero", "server_authoritative": true, "spell_id": "detect-magic", "as_ritual": true }));
    let text = json!({ "command_type": "CastSpell", "actor_id": "hero", "spell_id": "detect-magic", "as_ritual": "true" });
    assert!(guard::sanitize_player_combat_command(&caller, &state, &text, false).unwrap_or_default().get("as_ritual").is_none(), "строка вместо true ритуала не просит");
    let foreign = json!({ "command_type": "CastSpell", "actor_id": "mage", "spell_id": "detect-magic", "as_ritual": true });
    assert_eq!(code(&guard::sanitize_player_combat_command(&caller, &state, &foreign, false)), Some("ACTOR_FORBIDDEN"));
    let attack = json!({ "command_type": "MakeAttack", "actor_id": "hero", "target_id": "goblin", "item_id": "sword", "as_ritual": true });
    assert!(guard::sanitize_player_combat_command(&caller, &state, &attack, false).unwrap_or_default().get("as_ritual").is_none(), "у атаки признака нет");
}

/// Решение владельца Р17: исход обещания NPC отмечает только ведущий, исход
/// развилки пишет сервер по решению отряда. Игрок своим героем не пришлёт
/// ни `ResolveNpcPromise`, ни прямой `ResolveScenarioLine`, ни исполнение
/// решения; предложить отряду слом барьера — может, и из запроса уходят
/// только линия и выбор.
#[test]
fn players_cannot_settle_promises_or_write_line_outcomes() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    for kind in ["ResolveNpcPromise", "ResolveScenarioLine", "ResolveScenarioLineDecision"] {
        let command = json!({ "command_type": kind, "actor_id": "hero", "npc_id": "innkeeper", "promise_id": "p1", "status": "fulfilled", "line_id": "lomar", "choice": "break_barrier", "interaction_id": "x" });
        assert_eq!(code(&guard::sanitize_player_combat_command(&caller, &state(), &command, false)), Some("PLAYER_COMMAND_FORBIDDEN"), "{kind}");
        assert!(!guard::PLAYER_SCENARIO_LINE_COMMANDS.contains(&kind), "{kind} не в наборе игрока");
    }
    assert_eq!(guard::PLAYER_SCENARIO_LINE_COMMANDS, ["ProposeScenarioLine"]);
    let proposal = json!({ "command_type": "ProposeScenarioLine", "actor_id": "hero", "line_id": "lomar", "choice": "break_barrier" });
    let sanitized = guard::sanitize_player_scenario_line_command(&caller, &state(), &proposal).unwrap_or_default();
    assert_eq!(sanitized, json!({ "command_type": "ProposeScenarioLine", "actor_id": "hero", "line_id": "lomar", "choice": "break_barrier", "server_authoritative": true }));
    let forged = json!({ "command_type": "ProposeScenarioLine", "actor_id": "hero", "line_id": "lomar", "choice": "break_barrier", "outcome": "barrier_broken" });
    assert_eq!(code(&guard::sanitize_player_scenario_line_command(&caller, &state(), &forged)), Some("SCENARIO_LINE_COMMAND_UNKNOWN_FIELD"));
    let foreign = json!({ "command_type": "ProposeScenarioLine", "actor_id": "mage", "line_id": "lomar", "choice": "break_barrier" });
    assert!(guard::sanitize_player_scenario_line_command(&caller, &state(), &foreign).is_err(), "чужим героем не предлагают");
}

#[test]
fn world_walk_preserves_only_the_owned_route_and_rejects_mixed_coordinates() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let sanitize = |input: &Value| guard::sanitize_player_combat_command(&caller, &state(), input, false);
    let walk = json!({"version":1,"path":[{"x":1104.5,"z":224}]});
    let mut command = json!({"command_type":"MoveActor","actor_id":"hero","world_walk":walk,"distance":1,"world":{"x":4,"z":8}});
    assert_eq!(sanitize(&command).unwrap(), json!({"command_type":"MoveActor","actor_id":"hero","server_authoritative":true,"world_walk":walk}));
    command["actor_id"] = json!("mage");
    assert_eq!(code(&sanitize(&command)), Some("ACTOR_FORBIDDEN"));
    command["actor_id"] = json!("hero");
    command["to"] = json!({"x":1,"y":1});
    assert_eq!(code(&sanitize(&command)), Some("INVALID_WORLD_WALK"));
    command.as_object_mut().unwrap().remove("to");
    command["world_walk"]["path"][0]["location_id"] = json!("astohan-ash-watch");
    assert_eq!(code(&sanitize(&command)), Some("INVALID_WORLD_WALK"));
}

#[test]
fn spell_guard_rejects_duplicate_creatures_but_preserves_beam_order() {
    let user = owner();
    let mut campaign = state();
    campaign["ruleset_id"] = json!("dnd_5e_2014");
    let caller = Caller::new(&user, &false);
    for spell in ["mass-healing-word", "prayer-of-healing", "mass-cure-wounds", "longstrider", "chain-lightning", "destructive-wave"] {
        let input = json!({"command_type":"CastSpell","actor_id":"hero","spell_id":spell,"target_ids":["mage"," mage "]});
        assert_eq!(code(&guard::sanitize_player_combat_command(&caller, &campaign, &input, false)), Some("INVALID_SPELL_TARGETS"), "{spell}");
    }
    for spell in ["scorching-ray", "eldritch-blast"] {
        let input = json!({"command_type":"CastSpell","actor_id":"hero","spell_id":spell,"target_ids":["goblin","imp"],"beam_target_ids":["goblin","imp","goblin"]});
        let sanitized = guard::sanitize_player_combat_command(&caller, &campaign, &input, false).unwrap();
        assert_eq!(sanitized["beam_target_ids"], input["beam_target_ids"]);
    }
    campaign["ruleset_id"] = json!("srd_5_2_1");
    for spell in ["mass-healing-word", "prayer-of-healing", "mass-cure-wounds", "destructive-wave"] {
        let input = json!({"command_type":"CastSpell","actor_id":"hero","spell_id":spell,"target_ids":["mage","mage"]});
        let sanitized = guard::sanitize_player_combat_command(&caller, &campaign, &input, false).unwrap();
        assert_eq!(sanitized["target_ids"], json!(["mage"]));
    }
}

#[test]
fn far_step_accepts_only_the_destination_coordinates_in_2014() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let mut campaign = state();
    let mut command = json!({
        "command_type":"UseCombatAction", "actor_id":"hero", "action_id":"far-step-repeat",
        "to":{"x":4,"y":3,"revealed":true}, "range":500, "teleport":true
    });
    campaign["ruleset_id"] = json!("dnd_5e_2014");
    let clean = guard::sanitize_player_combat_command(&caller, &campaign, &command, false).unwrap();
    assert_eq!(clean["to"], json!({"x":4,"y":3}));
    assert!(clean.get("range").is_none() && clean.get("teleport").is_none());
    for (edition, action) in [("srd_5_2_1", "far-step-repeat"), ("dnd_5e_2014", "dash")] {
        campaign["ruleset_id"] = json!(edition);
        command["action_id"] = json!(action);
        let clean = guard::sanitize_player_combat_command(&caller, &campaign, &command, false).unwrap();
        assert!(clean.get("to").is_none());
    }
}

#[test]
fn end_turn_can_decline_only_the_optional_enfeeblement_save_in_2014() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let mut campaign = state();
    campaign["ruleset_id"] = json!("dnd_5e_2014");
    let mut command = json!({"command_type":"EndTurn","actor_id":"hero","skip_enfeeblement_save":true,"skip_all_saves":true});
    let clean = guard::sanitize_player_combat_command(&caller, &campaign, &command, false).unwrap();
    assert_eq!(clean["skip_enfeeblement_save"],true);
    assert!(clean.get("skip_all_saves").is_none());
    command["actor_id"] = json!("mage");
    assert!(guard::sanitize_player_combat_command(&caller, &campaign, &command, false).is_err());
    command["actor_id"] = json!("hero");
    campaign["ruleset_id"] = json!("dnd_5e_2024");
    assert!(guard::sanitize_player_combat_command(&caller, &campaign, &command, false).unwrap().get("skip_enfeeblement_save").is_none());
}

#[test]
fn scout_actions_accept_only_grid_destinations_in_2014() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let mut campaign = state();
    for action in ["move-arcane-eye", "move-familiar", "recall-familiar", "see-familiar", "dismiss-familiar"] {
        let command = json!({"command_type":"UseCombatAction","actor_id":"hero","action_id":action,"to":{"x":3,"y":2,"revealed":true},"scout":{"version":1}});
        for edition in ["dnd_5e_2014", "srd_5_2_1"] {
            campaign["ruleset_id"] = json!(edition);
            let clean = guard::sanitize_player_combat_command(&caller, &campaign, &command, false).unwrap();
            assert!(clean.get("scout").is_none());
            if edition == "dnd_5e_2014" && matches!(action,"move-arcane-eye"|"move-familiar"|"recall-familiar") {
                assert_eq!(clean["to"],json!({"x":3,"y":2}));
            } else {
                assert!(clean.get("to").is_none());
            }
        }
    }
}

#[test]
fn weapon_feat_choices_are_bound_to_the_attack_before_rolling() {
    let user = owner();
    let caller = Caller::new(&user, &false);
    let sanitize = |cmd: &Value| guard::sanitize_player_combat_command(&caller, &state(), cmd, false);
    let plain = json!({"command_type":"MakeAttack","actor_id":"hero","target_id":"goblin","item_id":"sword"});
    for key in ["power_attack", "great_weapon_bonus"] {
        let mut cmd = plain.clone();
        cmd[key] = json!(false);
        assert_eq!(sanitize(&cmd).unwrap(), sanitize(&plain).unwrap());
        cmd[key] = json!(true);
        let choice = sanitize(&cmd).unwrap();
        assert_eq!(choice[key], true);
        assert_ne!(choice["request_fingerprint"], sanitize(&plain).unwrap()["request_fingerprint"]);
        cmd[key] = json!("true");
        assert!(sanitize(&cmd).is_err());
    }
}

#[test]
fn twinned_spell_requires_an_explicit_pair() {
    let user = owner();
    let mut campaign = state();
    campaign["ruleset_id"] = json!("dnd_5e_2014");
    let caller = Caller::new(&user, &false);
    let mut input = json!({"command_type":"CastSpell","actor_id":"hero","spell_id":"ray-of-frost","twinned":true,"target_ids":["goblin","imp"]});
    let guarded = guard::sanitize_player_combat_command(&caller, &campaign, &input, false).unwrap();
    assert_eq!(guarded["twinned"], true);
    assert_eq!(guarded["target_ids"],input["target_ids"]);
    for ids in [json!(["goblin"]),json!(["goblin"," goblin "]),json!(["goblin","imp","imp"])] {
        input["target_ids"] = ids;
        assert_eq!(code(&guard::sanitize_player_combat_command(&caller, &campaign, &input, false)), Some("INVALID_SPELL_TARGETS"));
    }
}
