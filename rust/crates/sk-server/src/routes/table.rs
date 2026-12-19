//! Стол игроков — часть накладки комнаты. Ники, чат и согласие на показ
//! вещей не являются событиями мира. Изменяем накладку в одном задании ядра,
//! без await между проверкой и записью. После записи идёт обычная рассылка.
use axum::http::StatusCode;
use serde_json::{json, Value};
use sk_core::game;

use crate::access::{campaign_membership, require_user};
use crate::dispatch::{Matcher, Route, RouteCtx, RouteFuture};
use crate::error::{ApiError, ApiResult, Failure};
use crate::http::json;
use crate::room::{get_room, save_composed_room_with_ack};

pub const PATH: &str = "/api/campaigns/{id}/table";
pub const WAIT: &str = "Сначала соберитесь за столом и войдите в общую сцену.";

pub fn routes() -> Vec<Route> {
    vec![Route::post(4401, Matcher::path_template(PATH), handle)]
}

pub fn waiting(state: &Value) -> bool {
    state["table_mode"] == true && state["party_table"]["met"] != true
}

/// В запросах от лица героя даже администратор играет только за своё
/// место. Управление кампанией и голосования работают с прежней ролью.
pub fn actor_user(mut user: Value, state: Option<&Value>) -> Value {
    if user["role"] == "admin" && state.is_some_and(|s| s["table_mode"] == true) {
        user["role"] = json!("player");
    }
    user
}

/// До начала разрешаем только организацию стола и сборку листа. Чтение
/// комнаты и поток уже проходят проекцию, команды проверяют каждый элемент
/// пакета у себя. Для прочих путей достаточно накладки без загрузки журнала.
pub async fn guard(ctx: &RouteCtx) -> ApiResult<()> {
    let path = ctx.pathname.as_str();
    let Some(tail) = path.strip_prefix("/api/campaigns/").or_else(|| path.strip_prefix("/api/rooms/")) else { return Ok(()) };
    let Some((code, route)) = tail.split_once('/') else { return Ok(()) };
    if matches!(route, "commands" | "stream" | "table" | "join" | "join-guest" | "invites" | "settings" | "guest-recovery" | "guest-recovery/preview" | "guest-recovery/accept") {
        return Ok(());
    }
    let code = crate::room::room_key(code)?;
    let blocked = ctx.state.core.call(move |core| Box::pin(async move {
        Ok::<_, Failure>(core.events.room_overlay(&code)?.is_some_and(|entry| {
            let table = &entry.body["fields"]["party_table"];
            table.is_object() && table["met"] != true
        }))
    })).await??;
    if blocked {
        require_user(ctx).await?;
        return Err(ApiError::coded(StatusCode::FORBIDDEN, WAIT, "TABLE_WAITING"));
    }
    Ok(())
}

fn member(user: &Value, hero: &Value, owner: bool) -> Value {
    json!({ "user": user["id"], "name": user["name"], "hero": hero, "owner": owner, "ready": false, "arrived": false })
}

pub fn initial(creator: &Value, hero: &Value) -> Value {
    json!({ "members": [member(creator, hero, true)], "messages": [], "links": [], "started": false, "met": false })
}

fn denied() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "Нет доступа к этому месту за столом")
}

fn conflict(message: &str) -> ApiError {
    ApiError::new(StatusCode::CONFLICT, message)
}

pub async fn seat(ctx: &RouteCtx, code: &str, user: &Value) -> ApiResult<()> {
    update(ctx, code.to_owned(), user.clone(), None).await?;
    Ok(())
}

fn handle(ctx: &mut RouteCtx) -> RouteFuture<'_> {
    Box::pin(async move {
        let body = ctx.json_body().await?;
        let user = require_user(ctx).await?;
        let result = update(ctx, ctx.param(0).to_uppercase(), user, Some(body)).await?;
        Ok(json(StatusCode::OK, &result))
    })
}

async fn update(ctx: &RouteCtx, code: String, user: Value, body: Option<Value>) -> ApiResult<Value> {
    let membership = campaign_membership(&user, &code).ok_or_else(denied)?;
    let hero = membership["heroIds"][0].as_str().ok_or_else(denied)?.to_owned();
    let accounts = ctx.state.accounts.clone();
    let session = accounts.session_key(&ctx.session_token().unwrap_or_default());
    let owner = membership["role"] == "owner";
    ctx.state.core.call(move |core| Box::pin(async move {
        let room = get_room(&core, &code)?;
        let mut state = room.state.ok_or_else(denied)?;
        if state["table_mode"] != true || !state["party_table"].is_object() {
            return Err(denied());
        }
        let mut table = state["party_table"].take();
        let seats = table["members"].as_array_mut().ok_or_else(denied)?;
        let seat = seats.iter().position(|m| m["user"] == user["id"] && m["hero"] == hero);
        if let Some(body) = body {
            let index = seat.ok_or_else(denied)?;
            if matches!(body["action"].as_str(), Some("requestPurse" | "grantPurse" | "closePurse" | "inspectPurse")) {
                state["party_table"] = table;
                if let Some(result) = purse(&mut state, &accounts, session, index, &body)? {
                    return Ok(result);
                }
                table = state["party_table"].take();
            } else if body["action"] == "chat" {
                let text = body["text"].as_str().unwrap_or("").trim();
                let key = body["id"].as_str().unwrap_or("");
                if text.is_empty() || text.chars().count() > 500 || key.trim().is_empty() || key.len() > 80 {
                    return Err(ApiError::new(StatusCode::BAD_REQUEST, "Нужны ключ сообщения до 80 байт и текст до 500 знаков"));
                }
                let digest = sk_core::hash::sha256_hex(format!("{}\0{key}", user["id"]));
                let fingerprint = sk_core::hash::sha256_hex(text);
                let previous = core.events.room_overlay(&code).map_err(Failure::from)?.ok_or_else(denied)?;
                if let Some(receipt) = previous.body["chat_receipts"].get(&digest) {
                    if receipt["text"] != fingerprint {
                        return Err(ApiError::coded(StatusCode::CONFLICT, "Сообщение уже отправлено с другим текстом", "IDEMPOTENCY_CONFLICT"));
                    }
                    return Ok(json!({ "version": receipt["version"] }));
                }
                let message = json!({ "author": seats[index]["name"], "seat": index, "text": text, "id": (room.version + 1).to_string() });
                let messages = table["messages"].as_array_mut().ok_or_else(denied)?;
                messages.push(message);
                if messages.len() > 100 { messages.remove(0); }
                table["new_receipt"] = json!({ "digest": digest, "text": fingerprint });
            } else if let Some(view) = apply(&state, &mut table, index, owner, &body)? {
                return Ok(view);
            }
        } else {
            if seat.is_some() {
                return Ok(json!({}));
            }
            if seats.iter().any(|m| m["hero"] == hero || m["user"] == user["id"]) || !super::campaigns::party_ids(&state).contains(&hero) {
                return Err(denied());
            }
            seats.push(member(&user, &Value::from(hero), owner));
        }
        state["party_table"] = table;
        let (saved, _) = save_composed_room_with_ack(&core, &code, state, room.version, None)?;
        if saved.conflict {
            return Err(conflict("Стол изменился. Повторите действие."));
        }
        Ok(json!({ "version": saved.room.version }))
    })).await?
}

fn player<'a>(state: &'a Value, member: &Value) -> ApiResult<&'a Value> {
    game::player_actor(state, member["hero"].as_str().ok_or_else(denied)?).ok_or_else(denied)
}

fn prepared(state: &Value, member: &Value) -> bool {
    player(state, member).is_ok_and(|hero| hero["characterSetupRequired"] != true && hero["characterSetupStage"].as_str().unwrap_or("").is_empty())
}

/// В Асстохане это именно первая аудиенция, пока Арес ещё предлагает
/// поручение. В остальных мирах все участники входят в одну стартовую сцену.
fn together(state: &Value, table: &Value) -> bool {
    if game::combat_active(state) || !table["members"].as_array().is_some_and(|seats| seats.iter().all(|m| {
        prepared(state, m) && game::actor_position(state, m["hero"].as_str().unwrap_or("")).is_some()
    })) {
        return false;
    }
    if state["campaignConcept"]["world_template_id"] != "astohan-plains" {
        return true;
    }
    state["scene"]["location_id"] == "astohan-stormberg" && state["scene"]["turn"] == 1
        && sk_npc_world::npc_positioning::scene_npcs_for_viewer(state).iter().any(|npc| npc["id"] == "astohan-ares" && npc["alive"] == true && matches!(npc["stance"].as_str(), Some("neutral" | "friendly")))
        && state["worldMemory"]["quests"].as_array().is_some_and(|list| list.iter().any(|q| q["id"] == "quest:astohan-crown-report" && q["status"] == "offered"))
}

fn apply(state: &Value, table: &mut Value, index: usize, owner: bool, body: &Value) -> ApiResult<Option<Value>> {
    let me = &table["members"][index];
    let action = body["action"].as_str().unwrap_or("");
    match action {
        "ready" if table["started"] != true => {
            let ready = body["ready"].as_bool().ok_or_else(denied)?;
            if ready && !prepared(state, me) {
                return Err(conflict("Сначала завершите создание героя"));
            }
            table["members"][index]["ready"] = json!(ready);
        }
        "start" if owner && me["owner"] == true => {
            let members = table["members"].as_array().ok_or_else(denied)?;
            if members.len() != super::campaigns::party_ids(state).len() || !members.iter().all(|m| m["ready"] == true && prepared(state, m)) {
                return Err(conflict("Дождитесь готовности всех приглашённых игроков"));
            }
            table["started"] = json!(true);
        }
        "arrive" if table["started"] == true && table["met"] != true => {
            if !together(state, table) {
                return Err(conflict("Герои ещё не собрались в общей сцене"));
            }
            table["members"][index]["arrived"] = json!(true);
            table["met"] = json!(table["members"].as_array().is_some_and(|list| list.iter().all(|m| m["arrived"] == true)));
        }
        "request" | "grant" | "deny" | "revoke" | "inspect" if table["met"] == true => {
            let peer = body["peer"].as_u64().and_then(|n| usize::try_from(n).ok()).filter(|n| *n != index).ok_or_else(denied)?;
            let other = table["members"].get(peer).ok_or_else(denied)?;
            let (viewer, holder) = if matches!(action, "request" | "inspect") { (index, peer) } else { (peer, index) };
            let links = table["links"].as_array().ok_or_else(denied)?;
            let old = links.iter().position(|link| link["viewer"] == viewer && link["holder"] == holder);
            let status = old.and_then(|n| links[n]["status"].as_str());
            let next = match (action, status) {
                ("request", None | Some("denied" | "revoked")) => "pending",
                ("grant", Some("pending")) => "granted",
                ("deny", Some("pending")) => "denied",
                ("revoke", Some("granted")) => "revoked",
                ("inspect", Some("granted")) => {
                    let inventory = player(state, other)?["inventory"].as_array().into_iter().flatten().map(|item| {
                        json!({ "name": item["name"], "quantity": item["quantity"], "equipped": item["equipped"], "description": item["description"] })
                    }).collect::<Vec<_>>();
                    return Ok(Some(json!({ "inventory": inventory })));
                }
                _ => return Err(denied()),
            };
            let link = json!({ "viewer": viewer, "holder": holder, "status": next });
            if let Some(n) = old {
                table["links"][n] = link;
            } else {
                table["links"].as_array_mut().ok_or_else(denied)?.push(link);
            }
        }
        _ => return Err(denied()),
    }
    Ok(None)
}

/// Согласие относится к двум живым сессиям и конкретной паре героев.
/// В накладку попадают только служебные ключи (хеши), сумма читается заново.
fn purse(state: &mut Value, accounts: &sk_store::accounts::Accounts, session: String, index: usize, body: &Value) -> ApiResult<Option<Value>> {
    let table = &state["party_table"];
    let peer = body["peer"].as_u64().and_then(|n| usize::try_from(n).ok()).filter(|n| *n != index).ok_or_else(denied)?;
    let action = body["action"].as_str().ok_or_else(denied)?;
    let (viewer, holder) = if matches!(action, "requestPurse" | "inspectPurse") { (index, peer) } else { (peer, index) };
    let seats = &table["members"];
    let party = state["partyMemberIds"].as_array().ok_or_else(denied)?;
    if table["met"] != true || seats[index]["hero"] != body["from"] || seats[peer]["hero"] != body["to"]
        || ![viewer, holder].iter().all(|&n| seats[n]["arrived"] == true && party.contains(&seats[n]["hero"]) && prepared(state, &seats[n]))
    {
        return Err(denied());
    }
    let key = format!("{viewer}-{holder}");
    let old = &table["purses"][&key];
    let revision = old["revision"].as_u64().unwrap_or(0);
    if body["revision"].as_u64() != Some(revision) {
        return Err(conflict("Запрос изменился. Обновите отряд."));
    }
    let mut keys = vec![session.clone()];
    if matches!(action, "grantPurse" | "inspectPurse") {
        keys.push(old[if action == "grantPurse" { "viewerKey" } else { "holderKey" }].as_str().ok_or_else(denied)?.to_owned());
    }
    let users = accounts.users_for_session_keys(&keys)?;
    for (i, key) in keys.iter().enumerate() {
        let n = if i == 0 { index } else { peer };
        let other = if i == 0 { peer } else { index };
        let (_, user) = users.iter().find(|(k, u)| k == key && u["id"] == seats[n]["user"]).ok_or_else(denied)?;
        let hero = &seats[n]["hero"];
        let member = campaign_membership(user, state["sessionCode"].as_str().ok_or_else(denied)?).ok_or_else(denied)?;
        if member["heroIds"][0] != *hero { return Err(denied()); }
        let view = sk_projection::viewer_projection::campaign_state_for_viewer(Some(state), Some(user), Some(hero))?.ok_or_else(denied)?;
        if view["partyTable"]["me"] != n || !view["players"].as_array().is_some_and(|players| players.iter().any(|p| p["id"] == seats[other]["hero"])) {
            return Err(denied());
        }
    }
    let mut link = json!({ "viewer": viewer, "holder": holder, "revision": revision + 1,
        "viewerHero": seats[viewer]["hero"], "holderHero": seats[holder]["hero"] });
    if action != "requestPurse" && (link["viewerHero"] != old["viewerHero"] || link["holderHero"] != old["holderHero"]) {
        return Err(denied());
    }
    match (action, old["status"].as_str()) {
        ("requestPurse", _) => {
            link["status"] = json!("pending");
            link["viewerKey"] = json!(session);
        }
        ("grantPurse", Some("pending")) => {
            link["status"] = json!("granted");
            link["viewerKey"] = old["viewerKey"].clone();
            link["holderKey"] = json!(session);
        }
        ("closePurse", Some("pending" | "granted")) => link["status"] = json!("closed"),
        ("inspectPurse", Some("granted")) if old["viewerKey"] == session => {
            let money = &player(state, &seats[holder])?["currency"];
            let mut coins = json!({ "gold": money["gold"], "silver": money["silver"], "copper": money["copper"] });
            if money["platinum"].as_u64().is_some_and(|count| count > 0) {
                coins["platinum"] = money["platinum"].clone();
            }
            return Ok(Some(json!({ "purse": coins })));
        }
        _ => return Err(denied()),
    }
    state["party_table"]["purses"][key] = link;
    Ok(None)
}
