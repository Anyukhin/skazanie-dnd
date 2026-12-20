//! Полевой бестиарий. Записей в общем инвентаре нет. Движок хранит в
//! mechanics отдельную карточку героя, а текст заметки — только в событии.
//! Книга появляется исключительно после покупки. Старые бои не переигрываем.

use serde_json::{json, Value};
use sk_core::{game, js, Event, RuleError};
use sk_dice::Visibility;
use sk_economy::merchant_economy::{copper_to_currency, currency_to_copper, normalize_inventory_item, InventoryItemOptions};
use sk_items_life::item_lifecycle::{carrying_capacity, inventory_weight};
use sk_npc_world::npc_positioning::{npc_interaction_target_for_viewer, npc_vital_for, scene_location_id};
use crate::combat::observations::concealed;
use crate::core::event_from;
use crate::tactical_geometry::{actor_point, has_clear_trajectory, is_walkable_cell, truthy_point, Scene};

mod species;

pub const BOOK_ID: &str = "field-bestiary";
pub const STATE_KEY: &str = "field_bestiaries";
pub const PURCHASE: &str = "FieldBestiaryPurchased";
pub const NOTE: &str = "FieldBestiaryNoteWritten";
pub const READ: &str = "FieldBestiaryPageRead";
const RULE: &str = "skazanie:field-bestiary-v1";
const PRICE_CP: i64 = 500;
const WEIGHT: i64 = 1;
const VERSION: i64 = 1;

pub fn private_event(kind: &str) -> bool {
    matches!(kind, PURCHASE | NOTE | READ)
}

pub fn is_private(event: &Value) -> bool {
    event["event_type"].as_str().is_some_and(private_event)
}

pub fn public_history(mut events: Vec<Value>) -> Vec<Value> {
    events.retain(|e| !is_private(e) && !crate::spells::modify_memory::private_event(e));
    events
}

fn hero<'a>(state: &'a Value, actor: &str) -> Result<&'a Value, RuleError> {
    let member = state["partyMemberIds"].as_array().is_some_and(|ids| ids.iter().any(|id| id == actor));
    game::player_actor(state, actor).filter(|player| member && !actor.is_empty() && !game::is_enemy_actor(state, actor)
        && !crate::combat::encounter::is_empty_hero_seat(Some(player)))
        .ok_or_else(|| RuleError::new("ACTOR_FORBIDDEN", "Выберите своего героя в отряде"))
}

fn can_act(state: &Value, player: &Value) -> bool {
    let actor = game::actor_id(player);
    game::actor_hp(player) > 0 && player["alive"] != false
        && state["mechanics"]["death"]["heroes"][&actor]["status"] != "dead"
        && !game::conditions(state, &actor).iter().any(|c| matches!(game::condition_id(c).as_str(),
            "unconscious" | "incapacitated" | "petrified" | "paralyzed" | "stunned" | "dead" | "blinded" | "fled"))
}

fn book<'a>(state: &'a Value, actor: &str) -> Option<&'a Value> {
    let registry = state["mechanics"].get(STATE_KEY)?.get(actor)?;
    if registry["version"] != VERSION { return None; }
    let player = game::player_actor(state, actor)?;
    player["inventory"].as_array()?.iter().any(|item|
        item["id"] == BOOK_ID && item["quantity"] == 1 && item["bestiary_owner"] == actor
    ).then_some(registry)
}

pub fn has_book(state: &Value, actor: &str) -> bool {
    book(state, actor).is_some()
}

struct Library {
    name: &'static str,
    contact: &'static str,
    near: bool,
    accessible: bool,
}

fn library(state: &Value, player: &Value) -> Option<Library> {
    let location = scene_location_id(state);
    let (name, contact) = match location.as_str() {
        "astohan-stormberg" => ("Архив Сломанного Клыка", "Орен Фаль"),
        "tides-veld-burg" => ("Портовый архив", "Освальд Кранц"),
        "star-nur-kesh" => ("Библиотека обсерватории", "Саида аль-Нур"),
        "ash-limnara" => ("Библиотека Круга", "Ирия Трижды-Певшая"),
        _ => return None,
    };
    let mut access = Library { name, contact: "библиотекарь", near: false, accessible: false };
    let id = game::actor_id(player);
    if game::combat_active(state) || !can_act(state, player) { return Some(access); }
    let scene = Scene::new(state);
    let Some(from) = actor_point(state, &id) else { return Some(access) };
    let cell = scene.cell(from);
    if !is_walkable_cell(cell) || !cell.is_some_and(|c| c["revealed"] == true) { return Some(access); }
    let reading_room = matches!(location.as_str(), "astohan-stormberg" | "tides-veld-burg")
        && scene.map().and_then(|map| crate::tactical_geometry::map_cell_at(map, from.x, from.y))
            .is_some_and(|c| matches!(c.zone, "archive" | "archive-reading-room" | "main-library"));
    access.near = state["social"]["npcs"].as_array().into_iter().flatten().any(|npc| {
        let Some(npc_id) = npc["id"].as_str() else { return false };
        if (if location == "astohan-stormberg" { npc_id != "astohan-oren" } else { npc["name"] != contact })
            || !matches!(npc["visibility"].as_str(), Some("party" | "public") | None) || concealed(state, npc_id)
            || state["npc_world"]["stances"][npc_id]["stance"] == "hostile"
            || ["masked","is_masked","identity_masked","identityMasked","masked_identity","disguised","invisible"].iter().any(|key| npc[*key] == true)
            || npc["identified"] == false || npc["identity_known"] == false
            || npc["hidden"] == true || npc["alive"] == false || npc["available"] == false { return false; }
        let Some(target) = npc_interaction_target_for_viewer(state, &npc["id"]) else { return false };
        let vital = npc_vital_for(state, &npc["id"]);
        if vital["alive"] != true || game::actor_hp(&vital) <= 0 { return false; }
        let Some(to) = truthy_point(Some(&target.placement)) else { return false };
        if !is_walkable_cell(scene.cell(to)) || !scene.cell(to).is_some_and(|c| c["revealed"] == true) { return false; }
        access.contact = contact;
        (to.x-from.x).abs().max((to.y-from.y).abs()) <= 3.0 && has_clear_trajectory(state, from, to)
    });
    access.accessible = reading_room || access.near;
    Some(access)
}

fn writable(state: &Value) -> Result<(), RuleError> {
    match state["mechanics"]["campaign_lifecycle"]["status"].as_str() {
        Some("active") => Ok(()),
        Some("paused") => Err(RuleError::new("CAMPAIGN_PAUSED", "Кампания приостановлена")),
        _ => Err(RuleError::new("CAMPAIGN_READ_ONLY", "Кампания доступна только для чтения")),
    }
}

fn offer(state: &Value, player: &Value, library: &Library) -> Result<i64, RuleError> {
    writable(state)?;
    if game::combat_active(state) { return Err(RuleError::new("COMBAT_ACTIVE", "Вернитесь в библиотеку после боя")); }
    if !can_act(state, player) { return Err(RuleError::new("ACTOR_UNAVAILABLE", "Герой сейчас не может читать")); }
    if !library.near {
        return Err(RuleError::new("LIBRARY_OUT_OF_REACH", format!("Книгу выдаёт {}. Подойдите на три клетки или ближе, чтобы вас было видно.", library.contact)));
    }
    let items = player["inventory"].as_array().ok_or_else(|| RuleError::new("INVENTORY_MISSING", "У героя нет рюкзака"))?;
    if items.iter().any(|item| item["id"] == BOOK_ID) || state["mechanics"][STATE_KEY][game::actor_id(player)].is_object() {
        return Err(RuleError::new("BOOK_ALREADY_OWNED", "У героя уже есть полевой бестиарий"));
    }
    let funds = currency_to_copper(player.get("currency"));
    if funds < PRICE_CP { return Err(RuleError::new("INSUFFICIENT_FUNDS", "Для покупки нужно пять золотых монет")); }
    if items.len() >= 200 { return Err(RuleError::new("INVENTORY_FULL", "В рюкзаке нет свободного места")); }
    let weight = inventory_weight(Some(player)).map_err(|_| RuleError::new("INVALID_LOAD", "Не удалось определить вес рюкзака"))?;
    if js::number(Some(&weight)) + WEIGHT as f64 > js::number(Some(&carrying_capacity(Some(player)))) {
        return Err(RuleError::new("CARRYING_CAPACITY_EXCEEDED", "Покупка превысит грузоподъёмность героя"));
    }
    Ok(funds - PRICE_CP)
}

/// Полномочие принадлежит маршруту. Клиенту недоступны цена, владелец, поля вещи и результат.
pub fn resolve(state: &Value, command: &Value, authority: &Value) -> Result<Value, RuleError> {
    let actor = command["actor_id"].as_str().unwrap_or_default();
    let player = hero(state, actor)?;
    if authority["actor_id"] != actor || !authority["owner"].is_string() {
        return Err(RuleError::new("ACTOR_FORBIDDEN", "Нет доступа к герою"));
    }
    writable(state)?;
    let mut payload = json!({"version": VERSION, "request_fingerprint": command["request_fingerprint"], "owner": authority["owner"]});
    let kind = match command["action"].as_str() {
        Some("buy") => {
            let city = library(state, player).ok_or_else(|| RuleError::new("NO_LIBRARY", "В этой локации нет библиотеки"))?;
            let balance = offer(state, player, &city)?;
            payload["currency_after"] = copper_to_currency(Some(&json!(balance)));
            payload["price_cp"] = json!(PRICE_CP);
            payload["item"] = normalize_inventory_item(Some(&json!({
                "id":BOOK_ID,"bestiary_owner":actor,"quantity":1,"name":"Полевой бестиарий",
                "description":"Личная книга встреч, наблюдений и побед.","type":"document","weight":WEIGHT,
                "image":"/assets/items/starter-2014/reference-book.png","sellable":false
            })), InventoryItemOptions { id_fallback:BOOK_ID, preserve_unknown:true, hydrate_catalog:false });
            PURCHASE
        }
        Some("read") => {
            let city = library(state, player).filter(|lib| lib.accessible)
                .ok_or_else(|| RuleError::new("LIBRARY_OUT_OF_REACH", "Подойдите к хранителю или войдите в читальный зал"))?;
            let id = command["entryId"].as_str().unwrap_or_default();
            if !book(state, actor).is_some_and(|b| b["owner"] == authority["owner"]) {
                return Err(RuleError::new("BOOK_FORBIDDEN", "Для выписки нужен личный полевой бестиарий"));
            }
            if !species::LIBRARY.contains(&id) || species::page(state, id).is_none() {
                return Err(RuleError::new("PAGE_UNAVAILABLE", "Такой статьи в библиотеке нет"));
            }
            payload["entry_id"] = json!(id);
            payload["source"] = json!(city.name);
            READ
        }
        Some("note") => {
            let id = command["entryId"].as_str().unwrap_or_default();
            if !can_act(state, player) || !book(state, actor).is_some_and(|b| b["owner"] == authority["owner"] && b["entries"][id].is_object()) {
                return Err(RuleError::new("BOOK_FORBIDDEN", "Можно писать только на открытой странице своей книги"));
            }
            let note = command["note"].as_str().filter(|s| s.chars().count() <= 240 && !s.chars().any(|c| c.is_control() && c != '\n'))
                .ok_or_else(|| RuleError::new("INVALID_NOTE", "Заметка должна содержать не более 240 символов"))?;
            payload["entry_id"] = json!(id);
            payload["note"] = json!(note.trim());
            NOTE
        }
        _ => return Err(RuleError::new("INVALID_ACTION", "Неизвестное действие с книгой")),
    };
    let mut source = command.clone();
    source["visibility"] = json!("gm_only");
    source["source_rule_ids"] = json!([RULE]);
    Ok(json!({"events":[event_from(&source, kind, Some(payload), Some(&json!([actor])))]}))
}

pub(crate) fn apply(state: &mut Value, event: &Event) -> Result<(), RuleError> {
    let payload = &event.payload;
    let actor = event.actor_id.as_deref().unwrap_or_default();
    if payload["version"] != VERSION || actor.is_empty() {
        return Err(RuleError::new("INVALID_BOOK_EVENT", "Неизвестное событие бестиария"));
    }
    if event.event_type == PURCHASE {
        let player = state["players"].as_array_mut().and_then(|list| list.iter_mut().find(|p| p["id"] == actor))
            .ok_or_else(|| RuleError::new("ACTOR_NOT_FOUND", "Герой не найден"))?;
        player["inventory"].as_array_mut().ok_or_else(|| RuleError::new("INVENTORY_MISSING", "Нет инвентаря"))?.push(payload["item"].clone());
        player["currency"] = payload["currency_after"].clone();
        state["mechanics"][STATE_KEY][actor] = json!({"version":VERSION,"owner":payload["owner"],"entries":{}});
    } else if event.event_type == READ {
        let id = payload["entry_id"].as_str().unwrap_or_default();
        let source = payload["source"].as_str().unwrap_or_default();
        if id.is_empty() || source.is_empty() || state["mechanics"][STATE_KEY][actor]["owner"] != payload["owner"] {
            return Err(RuleError::new("INVALID_BOOK_EVENT", "Ошибка выписки из библиотеки"));
        }
        learn(state, actor, id, source);
    } else {
        // Отпечаток определяет редакцию заметки и после отката кампании.
        let id = payload["entry_id"].as_str().unwrap_or_default();
        state["mechanics"][STATE_KEY][actor]["entries"][id]["note_ref"] = payload["request_fingerprint"].clone();
    }
    Ok(())
}

/// Статья из книги или рассказа не доказывает личную встречу. В старых
/// записях поля encountered не было, все они уже были личными встречами.
fn learn(state: &mut Value, actor: &str, slug: &str, source: &str) {
    let entry = &mut state["mechanics"][STATE_KEY][actor]["entries"][slug];
    if entry.is_null() {
        *entry = json!({"encountered":false,"victories":0,"observations":[]});
    }
    if entry["sources"].is_null() { entry["sources"] = json!([]); }
    if let Some(sources) = entry["sources"].as_array_mut() {
        if !sources.iter().any(|known| known == source) { sources.push(json!(source)); }
    }
}

fn research_fact(kind: &str) -> bool {
    matches!(kind, "DialogueOptionChosen" | "EnemyKnowledgeRevealed")
}

/// Слова игрока и произвольная речь модели не устанавливают вид существа.
/// Указатель ссылается только на авторский ответ с явным названием вида.
fn research(state: &mut Value, event: &Event) {
    let actor = event.actor_id.as_deref().unwrap_or_default();
    if !has_book(state, actor) || !hero(state, actor).is_ok_and(|p| can_act(state, p)) { return; }
    let payload = &event.payload;
    if event.event_type == "DialogueOptionChosen" {
        if payload["hero_id"] == actor && payload["dialogue_id"] == "astohan-ares"
            && payload["npc_id"] == "astohan-ares" && payload["option_id"] == "sargat"
            && species::page(state, "young-red-dragon").is_some() {
            learn(state, actor, "young-red-dragon", "Рассказ короля Ареса");
        }
        return;
    }
    let Some(enemy) = payload["enemy_id"].as_str() else { return };
    if !game::is_enemy_actor(state, enemy) || concealed(state, enemy) { return; }
    let Some(slug) = game::find_actor(state, enemy).and_then(|e| species::identify(state, e)) else { return };
    let (Some(from), Some(to)) = (actor_point(state, actor), actor_point(state, enemy)) else { return };
    let scene = Scene::new(state);
    if crate::geometry::footprint::actor_footprint_visible_in(&scene, enemy, Some(to))
        && crate::tactical_geometry::actor_trajectory_details_in(&scene, actor, enemy, Some(from), Some(to), false)
            .iter().any(|line| !line.blocked) {
        learn(state, actor, &slug, "Успешное опознание");
    }
}

fn combat_fact(kind: &str) -> bool {
    matches!(kind, "CombatStarted" | "AttackResolved" | "CombatActionUsed" | "DamageApplied")
}

/// Только новый разбор, только при наличии купленной книги. Маркер ничего не
/// говорит о виде, цели или чьей-либо записи. Условия зрения проверяет редьюсер
/// в момент события, в том числе после перемещения в составе одной команды.
pub(crate) fn mark_observations(state: &Value, events: &mut [Value]) {
    if !state["mechanics"][STATE_KEY].is_object() { return; }
    for event in events {
        if event["event_type"].as_str().is_some_and(|kind| combat_fact(kind) || research_fact(kind)) && event["payload"].is_object() {
            event["payload"]["field_observation_version"] = json!(VERSION);
        }
    }
}

pub(crate) fn observe(state: &mut Value, event: &Event) {
    if event.payload["field_observation_version"] != VERSION
        || !matches!(event.visibility, Visibility::Public | Visibility::Party) { return; }
    if research_fact(&event.event_type) { return research(state, event); }
    if !combat_fact(&event.event_type) { return; }
    let started = event.event_type == "CombatStarted";
    if !started && !game::combat_active(state) { return; }
    let Some(books) = state["mechanics"][STATE_KEY].as_object() else { return };
    let readers = books.keys().filter(|actor| {
        let present = if started {
            event.payload["party_ids"].as_array().is_some_and(|ids| ids.iter().any(|id| id == *actor))
        } else {
            game::combat(state)["initiative"].as_array().is_some_and(|order| order.iter().any(|turn| turn["actor_id"] == actor.as_str()))
        };
        present && has_book(state, actor) && hero(state, actor).is_ok_and(|player| can_act(state, player))
    }).cloned().collect::<Vec<_>>();
    if readers.is_empty() { return; }
    let source = event.actor_id.as_deref().unwrap_or_default();
    let attacking = !started && game::is_enemy_actor(state, source);
    if event.event_type == "CombatActionUsed" && (!attacking || event.payload["monster_action"] != true) { return; }
    let targets: Vec<&str> = if started {
        event.payload["enemy_ids"].as_array().into_iter().flatten().filter_map(Value::as_str).collect()
    } else if attacking {
        vec![source]
    } else {
        event.target_ids.iter().map(String::as_str).collect()
    };
    for enemy in targets {
        if !game::is_enemy_actor(state, enemy) || concealed(state, enemy) { continue; }
        let Some(monster) = game::find_actor(state, enemy).filter(|m| game::is_living_actor(m)) else { continue };
        let Some(slug) = species::identify(state, monster) else { continue };
        let Some(to) = actor_point(state, enemy) else { continue };
        let scene = Scene::new(state);
        if scene.cells().is_empty() || !crate::geometry::footprint::actor_footprint_visible_in(&scene, enemy, Some(to)) { continue; }
        let victory = !attacking && event.event_type == "DamageApplied" && event.payload_int("hp_before", 0) > 0
            && event.payload_int("hp_after", -1) == 0 && event.payload_int("applied_amount", 0) > 0
            && game::player_actor(state, source).is_some();
        let observed = if attacking && event.event_type != "DamageApplied" {
            species::action(event.payload["action_id"].as_str().unwrap_or_default())
        } else { None };
        let personal = if !attacking && event.event_type == "DamageApplied" && event.payload["damage_observation_version"] == 1
            && event.payload["immune"] == true && event.payload_int("applied_amount", -1) == 0 {
            species::immunity(event.payload["damage_type"].as_str().unwrap_or_default())
        } else { None };
        let witnesses = readers.iter().filter(|actor| {
            let Some(from) = actor_point(state, actor) else { return false };
            crate::tactical_geometry::actor_trajectory_details_in(&scene, actor, enemy, Some(from), Some(to), false)
                .iter().any(|line| !line.blocked)
        }).collect::<Vec<_>>();
        for actor in witnesses {
            let saw_response = actor == source && !attacking && event.event_type == "DamageApplied"
                && event.payload["damage_observation_version"] == 2 && !crate::spells::visibility::unseen(state, actor, enemy);
            let entry = &mut state["mechanics"][STATE_KEY][actor]["entries"][&slug];
            if entry.is_null() { *entry = json!({"victories":0,"observations":[]}); }
            if entry["encountered"] == false { entry["encountered"] = json!(true); }
            if victory { entry["victories"] = json!(js::safe_int(entry.get("victories"), 0).saturating_add(1)); }
            let response = if saw_response {
                crate::combat::observations::observed_response(event).and_then(|response| {
                    let kind = event.payload["damage_type"].as_str()?;
                    let damage = match kind {
                        "acid" => "кислота", "bludgeoning" => "дробящий урон", "cold" => "холод",
                        "fire" => "огонь", "force" => "силовое поле", "lightning" => "молния",
                        "necrotic" => "некротический урон", "piercing" => "колющий урон", "poison" => "яд",
                        "psychic" => "психический урон", "radiant" => "излучение", "slashing" => "рубящий урон",
                        "thunder" => "звук", _ => return None,
                    };
                    let effect = if response == "resistant" { "сопротивление" } else { "уязвимость" };
                    Some(format!("При попадании — {effect} ({damage})."))
                })
            } else { None };
            let fact = if actor == source { personal.or(response.as_deref()) } else { observed };
            if let (Some(text), Some(facts)) = (fact, entry["observations"].as_array_mut()) {
                if !facts.iter().any(|known| known == text) { facts.push(json!(text)); }
            }
        }
    }
}

/// Связь со страницей доступна только владельцу уже известной записи.
pub fn inspected_page(state: &Value, actor: &str, owner: &str, target: &str) -> Option<String> {
    let mine = book(state, actor).filter(|b| b["owner"] == owner)?;
    if !game::is_enemy_actor(state, target) || concealed(state, target) || !can_act(state, hero(state, actor).ok()?)
        || (game::uses_2014(state) && crate::spells::visibility::unseen(state, actor, target)) { return None; }
    let slug = species::identify(state, game::find_actor(state, target)?)?;
    let (from, to) = (actor_point(state, actor)?, actor_point(state, target)?);
    let scene = Scene::new(state);
    (mine["entries"][&slug].is_object()
        && crate::geometry::footprint::actor_footprint_visible_in(&scene, target, Some(to))
        && crate::tactical_geometry::actor_trajectory_details_in(&scene, actor, target, Some(from), Some(to), false)
            .iter().any(|line| !line.blocked)).then_some(slug)
}

/// Текст заметки остаётся в закрытом событии. В общей проекции, материалах
/// рассказчика и снимках нет пользовательского текста из книги.
pub fn view(state: &Value, actor: &str, owner: &str, notes: &[Value]) -> Result<Value, RuleError> {
    let player = hero(state, actor)?;
    let mine = book(state, actor).filter(|b| b["owner"] == owner);
    let city = library(state, player);
    let reading = city.as_ref().is_some_and(|lib| lib.accessible);
    let city_name = city.as_ref().filter(|lib| lib.accessible && writable(state).is_ok()).map(|lib| lib.name);
    let library = city.map(|lib| {
        let available = offer(state, player, &lib);
        let hint = if mine.is_some() && reading { "Можно сверить записи с книгами библиотеки".to_string() }
            else if let Err(error) = &available { error.message.clone() }
            else { format!("{} выдаёт полевой бестиарий за пять золотых монет.", lib.contact) };
        json!({"name":lib.name, "accessible":lib.accessible, "canBuy":available.is_ok(), "priceCp":PRICE_CP, "contact":lib.contact, "hint":hint})
    });
    let mut ids = Vec::new();
    if reading { ids.extend_from_slice(species::LIBRARY); }
    if let Some(entries) = mine.and_then(|b| b["entries"].as_object()) {
        for id in entries.keys() {
            if !ids.contains(&id.as_str()) { ids.push(id.as_str()); }
        }
    }
    let mut entries = Vec::new();
    for id in ids {
        let Some((name, image, habits)) = species::page(state, id) else { continue };
        let record = mine.map(|b| &b["entries"][id]).filter(|r| r.is_object());
        let note = record.and_then(|r| r["note_ref"].as_str()).and_then(|reference| notes.iter().rev().find(|e|
            e["event_type"] == NOTE && e["actor_id"] == actor && e["payload"]["owner"] == owner
            && e["payload"]["entry_id"] == id && e["payload"]["request_fingerprint"] == reference
        )).and_then(|e| e["payload"]["note"].as_str()).unwrap_or_default();
        let sources = record.and_then(|r| r["sources"].as_array()).map(Vec::as_slice).unwrap_or_default();
        let can_read = mine.is_some() && species::LIBRARY.contains(&id)
            && city_name.is_some_and(|name| !sources.iter().any(|source| source == name));
        let mut entry = json!({"id":id, "name":name, "habits":habits,
            "encountered":record.is_some_and(|r| r["encountered"] != false),
            "sources": sources, "canRead": can_read,
            "victories":record.and_then(|r| r["victories"].as_u64()).unwrap_or_default(),
            "observations":record.and_then(|r| r["observations"].as_array()).map(Vec::as_slice).unwrap_or_default(), "note":note});
        if let Some(image) = image { entry["image"] = json!(image); }
        entries.push(entry);
    }
    Ok(json!({"version":VERSION, "actorId":actor, "owned":mine.is_some(), "library":library, "entries":entries}))
}
