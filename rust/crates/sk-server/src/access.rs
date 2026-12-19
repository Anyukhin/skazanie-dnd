//! Кто вошёл и что ему можно — перенос помощников `server/index.mjs`:
//! `requireUser`/`requireAdmin` (499–509), членство и герои кампании
//! (511–527), доступ к комнате и ассетам (2276–2298), отказ до сверки
//! (2300–2325), голосующие и герои отряда (2479–2563), проекция зрителя
//! (2546–2547).
//!
//! Функции над [`Accounts`] синхронные (SQLite под одним замком, который
//! держат и HTTP-потоки): их зовут только внутри [`crate::core::blocking`] —
//! и из обработчика, и из задания ядра. Синхронно с потока ядра — нельзя:
//! вход другого игрока (scrypt) или запись сессии остановили бы ядро на
//! замке (рецензия С0, CORE-02). Ошибка
//! хранилища, которую JS не ловит (`normalizeCampaignId` бросает на
//! недопустимом коде), возвращается как [`Failure`].

use serde_json::{Map, Value};
use sk_core::indexmap::IndexSet;
use sk_core::js;
use sk_store::accounts::Accounts;

use crate::dispatch::RouteCtx;
use crate::error::{ApiError, ApiResult, Failure};
use crate::room::Room;
use crate::streams::Presence;

/// `String(x || '')`: ложное значение (`0`, `false`, `''`, `null`) — пустая строка.
pub fn string_or_empty(value: Option<&Value>) -> String {
    if js::truthy(value) {
        js::string(value)
    } else {
        String::new()
    }
}

fn array<'a>(value: Option<&'a Value>) -> &'a [Value] {
    value.and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

fn is_admin(user: &Value) -> bool {
    user.get("role").and_then(Value::as_str) == Some("admin")
}

/// Пользователь по cookie сессии (`userForToken(cookies(req).skazanie_session)`).
/// Сбой хранилища — 500 (в JS исключение мимо маршрута).
pub async fn current_user(ctx: &RouteCtx) -> ApiResult<Option<Value>> {
    let Some(token) = ctx.session_token() else { return Ok(None) };
    if token.is_empty() {
        return Ok(None);
    }
    let accounts = ctx.state.accounts.clone();
    Ok(crate::core::blocking(move || accounts.user_for_token(&token)).await??)
}

/// `requireUser(req, res)`: 401 `Нужно войти в аккаунт`.
pub async fn require_user(ctx: &RouteCtx) -> ApiResult<Value> {
    let user = current_user(ctx).await?.ok_or_else(|| ApiError::new(axum::http::StatusCode::UNAUTHORIZED, "Нужно войти в аккаунт"))?;
    let query_v2 = ctx.search_param("memory_transport").as_deref() == Some("v2");
    let header_v2 = ctx.header("x-memory-transport").eq_ignore_ascii_case("v2");
    if (query_v2 || header_v2) && !is_admin(&user) {
        let mut scoped = user.as_object().cloned().unwrap_or_default();
        scoped.insert("memory_transport_version".into(), Value::from(2));
        return Ok(Value::Object(scoped));
    }
    Ok(user)
}

/// `requireAdmin(req, res)`: 401 без входа, 403 `Требуются права администратора`.
pub async fn require_admin(ctx: &RouteCtx) -> ApiResult<Value> {
    let user = require_user(ctx).await?;
    if !is_admin(&user) {
        return Err(ApiError::new(axum::http::StatusCode::FORBIDDEN, "Требуются права администратора"));
    }
    Ok(user)
}

/// `campaignMembership(user, campaignId)` (511–513): членство из профиля пользователя.
pub fn campaign_membership<'a>(user: &'a Value, campaign_id: &str) -> Option<&'a Value> {
    let wanted = string_or_empty(Some(&Value::String(campaign_id.to_string()))).to_uppercase();
    array(user.get("campaignMemberships")).iter().find(|membership| js::string(membership.get("campaignId")) == wanted)
}

/// `campaignHeroIds(user, campaignId)` (515–523) — значения как в JS.
pub fn campaign_hero_values(accounts: &Accounts, user: &Value, campaign_id: &str) -> Result<Vec<Value>, Failure> {
    let own = || array(user.get("heroIds")).to_vec();
    if sk_core::text::trim(campaign_id).is_empty() {
        return Ok(own());
    }
    if let Some(membership) = campaign_membership(user, campaign_id) {
        return Ok(array(membership.get("heroIds")).to_vec());
    }
    if is_admin(user) {
        return Ok(own());
    }
    Ok(if accounts.campaign_has_memberships(campaign_id)? { Vec::new() } else { own() })
}

/// `campaignHeroIds(user, campaignId).map(String)`.
pub fn campaign_hero_ids(accounts: &Accounts, user: &Value, campaign_id: &str) -> Result<Vec<String>, Failure> {
    Ok(campaign_hero_values(accounts, user, campaign_id)?.iter().map(|id| js::string(Some(id))).collect())
}

/// `canUseHero(user, heroId, campaignId)` (525–527): `includes` строгий.
pub fn can_use_hero(accounts: &Accounts, user: &Value, hero_id: Option<&Value>, campaign_id: &str) -> Result<bool, Failure> {
    if is_admin(user) {
        return Ok(true);
    }
    let wanted = Value::String(string_or_empty(hero_id));
    Ok(campaign_hero_values(accounts, user, campaign_id)?.contains(&wanted))
}

/// `canManageCampaignAssets(user, room)` (2276–2281).
pub fn can_manage_campaign_assets(accounts: &Accounts, user: Option<&Value>, room: &Room) -> Result<bool, Failure> {
    let Some(user) = user else { return Ok(false) };
    if is_admin(user) {
        return Ok(true);
    }
    let campaign_id = string_or_empty(room.state.as_ref().and_then(|state| state.get("sessionCode")));
    if campaign_id.is_empty() {
        return Ok(false);
    }
    let membership = accounts.campaign_membership_for(&js::s(user.get("id")), &campaign_id)?;
    Ok(membership.is_some_and(|membership| membership.get("role").and_then(Value::as_str) == Some("owner")))
}

/// `canAccessRoom(user, room)` (2283–2294) с запасным путём старых кампаний
/// без записей о членстве: доступ по героям комнаты.
pub fn can_access_room(accounts: &Accounts, user: Option<&Value>, room: &Room) -> Result<bool, Failure> {
    let Some(user) = user else { return Ok(false) };
    if is_admin(user) {
        return Ok(true);
    }
    let state = room.state.as_ref();
    let campaign_id = string_or_empty(state.and_then(|state| state.get("sessionCode")));
    if campaign_membership(user, &campaign_id).is_some() {
        return Ok(true);
    }
    if !campaign_id.is_empty() && accounts.campaign_has_memberships(&campaign_id)? {
        return Ok(false);
    }
    let player_ids: Vec<String> = array(state.and_then(|state| state.get("players"))).iter().map(|player| js::string(player.get("id"))).collect();
    let party = array(state.and_then(|state| state.get("partyMemberIds")));
    let member_ids: Vec<String> = if party.is_empty() { player_ids } else { party.iter().map(|id| js::string(Some(id))).collect() };
    Ok(array(user.get("heroIds")).iter().any(|id| member_ids.contains(&js::string(Some(id)))))
}

/// `accessDeniedBeforeReconcile(user, campaignId)` (2300–2325): окончательный
/// отказ до сверки проекции. Любая ошибка — «решит прежний путь» (`false`).
pub fn access_denied_before_reconcile(accounts: &Accounts, user: Option<&Value>, campaign_id: &str, get_room: impl FnOnce(&str) -> Result<Room, Failure>) -> bool {
    let check = || -> Result<bool, Failure> {
        let Some(user) = user else { return Ok(false) };
        if is_admin(user) || campaign_membership(user, campaign_id).is_some() {
            return Ok(false);
        }
        let room = get_room(campaign_id)?;
        if room.state.is_none() || can_access_room(accounts, Some(user), &room)? {
            return Ok(false);
        }
        let session_code = string_or_empty(room.state.as_ref().and_then(|state| state.get("sessionCode"))).to_uppercase();
        Ok(!session_code.is_empty() && session_code == campaign_id.to_uppercase() && accounts.campaign_has_memberships(&session_code)?)
    };
    check().unwrap_or(false)
}

/// `connectedHeroIdsForCampaign(campaignId)` (2479–2483); только на потоке
/// ядра (`&*core.streams`).
pub fn connected_hero_ids_for_campaign<P: Presence + ?Sized>(presence: &P, campaign_id: &str) -> IndexSet<String> {
    presence.connected_hero_ids(campaign_id)
}

/// `partyVoterIdForAccount(campaignId, userId)` (2485–2487).
pub fn party_voter_id_for_account(campaign_id: &str, user_id: &str) -> String {
    let digest = sk_core::hash::sha256_hex(format!("{}\0{user_id}", campaign_id.to_uppercase()));
    format!("account:{}", &digest[..24.min(digest.len())])
}

/// `partyHeroIds(state)` (2511–2515): все герои отряда.
pub fn party_hero_ids(state: &Value) -> Vec<String> {
    let party = array(state.get("partyMemberIds"));
    let ids: Vec<String> = if party.is_empty() {
        array(state.get("players")).iter().map(|player| js::string(player.get("id"))).collect()
    } else {
        party.iter().map(|id| js::string(Some(id))).collect()
    };
    let mut unique: IndexSet<String> = IndexSet::new();
    for id in ids {
        unique.insert(id);
    }
    unique.into_iter().collect()
}

/// Порядок ключей объекта JS: индексы массива по возрастанию, затем прочие
/// в порядке вставки (`Object.fromEntries`).
fn js_ordered(entries: Vec<(String, Value)>) -> Map<String, Value> {
    let (mut indices, rest): (Vec<_>, Vec<_>) = entries.into_iter().partition(|(key, _)| js::is_array_index_key(key));
    indices.sort_by_key(|(key, _)| key.parse::<u64>().unwrap_or(u64::MAX));
    indices.into_iter().chain(rest).collect()
}

/// `partyVoterSnapshot(campaignId, state, eligibleHeroIds)` (2489–2509):
/// `{ voterByHeroId, eligibleVoterIds }`.
pub fn party_voter_snapshot(accounts: &Accounts, campaign_id: &str, state: &Value, eligible_hero_ids: &[String]) -> Result<Value, Failure> {
    let memberships = accounts.list_campaign_memberships(campaign_id)?;
    Ok(party_voter_snapshot_with(&memberships, campaign_id, state, eligible_hero_ids))
}

/// [`party_voter_snapshot`] по уже прочитанным членствам кампании
/// (`listCampaignMemberships`): для сборщика событий в ядре, где аккаунты
/// синхронно не читаются (С11, решение по заданию).
pub fn party_voter_snapshot_with(memberships: &[Value], campaign_id: &str, state: &Value, eligible_hero_ids: &[String]) -> Value {
    let hero_scope = state.get("partyDecisionPolicy").and_then(|policy| policy.get("voterScope")).and_then(Value::as_str) == Some("hero");
    let mut owner_by_hero: indexmap::IndexMap<String, String> = indexmap::IndexMap::new();
    for membership in memberships {
        for hero_id in array(membership.get("heroIds")) {
            owner_by_hero.entry(js::string(Some(hero_id))).or_insert_with(|| js::string(membership.get("userId")));
        }
    }
    let mut heroes: IndexSet<String> = IndexSet::new();
    for id in eligible_hero_ids {
        heroes.insert(id.clone());
    }
    let entries: Vec<(String, Value)> = heroes
        .into_iter()
        .map(|hero_id| {
            let voter = match owner_by_hero.get(&hero_id) {
                Some(owner) if !hero_scope => party_voter_id_for_account(campaign_id, owner),
                _ => format!("hero:{hero_id}"),
            };
            (hero_id, Value::String(voter))
        })
        .collect();
    let voter_by_hero = js_ordered(entries);
    let mut voters: IndexSet<String> = IndexSet::new();
    for voter in voter_by_hero.values() {
        voters.insert(js::s(Some(voter)));
    }
    let mut snapshot = Map::new();
    snapshot.insert("voterByHeroId".into(), Value::Object(voter_by_hero));
    snapshot.insert("eligibleVoterIds".into(), Value::Array(voters.into_iter().map(Value::String).collect()));
    Value::Object(snapshot)
}

/// Герои состава с назначенным аккаунтом, независимо от живого потока.
pub(crate) fn claimed_party_heroes(memberships: &[Value], party: &[String]) -> Vec<String> {
    let owned: IndexSet<&str> = memberships.iter().flat_map(|member| array(member.get("heroIds"))).filter_map(Value::as_str).collect();
    party.iter().filter(|id| owned.contains(id.as_str())).cloned().collect()
}

/// Необратимые решения с кнопки и из свободной заявки используют один состав.
/// В старых кампаниях без членств право на героя задаёт профиль игрока.
pub(crate) fn unanimous_voter_snapshot_with(memberships: &[Value], campaign_id: &str, state: &Value) -> Value {
    let party = party_hero_ids(state);
    let eligible = if memberships.is_empty() { party } else { claimed_party_heroes(memberships, &party) };
    let policy = sk_memory::party_decision::unanimous_decision_policy(state.get("partyDecisionPolicy"));
    let mut snapshot = party_voter_snapshot_with(memberships, campaign_id, &serde_json::json!({ "partyDecisionPolicy": policy }), &eligible);
    snapshot["eligibleHeroIds"] = js::strings_value(eligible);
    snapshot["policy"] = policy;
    snapshot
}

/// Включает и отключённых игроков. В одиночной игре незанятые места
/// не требуют ответа. В старых кампаниях действуют привязки из профиля.
pub(crate) async fn spell_consent_actors(app: &crate::state::AppState, campaign_id: &str, state: &Value, owned: &[Value]) -> Result<Value, Failure> {
    if !sk_core::game::uses_2014(state) || party_hero_ids(state).len() < 2 {
        return Ok(Value::Null);
    }
    let owners = unanimous_voter_snapshot(app, campaign_id, state).await?;
    Ok(Value::Array(array(owners.get("eligibleHeroIds")).iter().filter(|id| !owned.contains(id)).cloned().collect()))
}

pub async fn unanimous_voter_snapshot(app: &crate::state::AppState, campaign_id: &str, state: &Value) -> Result<Value, Failure> {
    let accounts = app.accounts.clone();
    let code = campaign_id.to_string();
    let memberships = crate::core::blocking(move || accounts.list_campaign_memberships(&code)).await??;
    Ok(unanimous_voter_snapshot_with(&memberships, campaign_id, state))
}

/// Управление доской не даёт права голосовать за владельца мага.
/// Отдельное поле контекста не входит в карточку решения и не меняет кворум.
pub(crate) async fn hostility_voter_snapshot(app: &crate::state::AppState, user: &Value, campaign_id: &str, state: &Value) -> Result<Value, Failure> {
    let mut voters = unanimous_voter_snapshot(app, campaign_id, state).await?;
    let account = party_voter_id_for_account(campaign_id, &js::s(user.get("id")));
    let initiators: Vec<Value> = array(voters.get("eligibleHeroIds")).iter().filter(|hero| {
        let Some(id) = hero.as_str() else { return false };
        let owner = voters["voterByHeroId"][id].as_str();
        owner == Some(account.as_str()) || (owner.and_then(|key| key.strip_prefix("hero:")) == Some(id)
            && array(user.get("heroIds")).contains(*hero))
    }).cloned().collect();
    voters["initiatorHeroIds"] = Value::Array(initiators);
    Ok(voters)
}

/// Повтор принятого решения должен принадлежать тому же владельцу, даже
/// если администратор управляет доской или бой уже завершился.
pub(crate) async fn check_street_replay(app: &crate::state::AppState, user: &Value, campaign_id: &str, state: &Value, events: &[Value]) -> Result<(), Failure> {
    let Some(event) = events.iter().find(|e| {
        (e["event_type"] == "PartyDecisionOpened" && e["payload"]["interaction"]["scenarioHostility"]["npcId"] == "world-assault")
            || (e["event_type"] == "NpcAssaulted" && e["payload"]["schema_version"] == 2)
    }) else { return Ok(()) };
    let voters = hostility_voter_snapshot(app, user, campaign_id, state).await?;
    if !array(voters.get("initiatorHeroIds")).contains(&event["actor_id"]) {
        return Err(crate::command_guard::policy_error("Напасть может только владелец героя", "ACTOR_FORBIDDEN"));
    }
    Ok(())
}

/// Для договора берём назначенных героям игроков, включая отключённых.
pub async fn scenario_treaty_voter_snapshot(app: &crate::state::AppState, campaign_id: &str, state: &Value, _actor_id: &str) -> Result<Value, Failure> {
    use sk_scenario::campaign_scenario::{scenario_location_id, scenario_treaty_rules};
    let Some(rules) = scenario_treaty_rules(state) else { return Ok(Value::Null) };
    if rules["boss_location_id"] != scenario_location_id(state) {
        return Ok(Value::Null);
    }
    unanimous_voter_snapshot(app, campaign_id, state).await
}

/// Голосующие о сломе барьера Древа (решение владельца Р17): те же
/// назначенные героям игроки, что у договора, — только у Сердца леса, пока
/// линия Ломара есть в кампании.
pub async fn scenario_line_voter_snapshot(app: &crate::state::AppState, campaign_id: &str, state: &Value, _actor_id: &str) -> Result<Value, Failure> {
    let Some(line) = sk_scenario::scenario_lines::lomar_line(state) else { return Ok(Value::Null) };
    if line["barrier"]["location_id"] != sk_scenario::campaign_scenario::scenario_location_id(state) {
        return Ok(Value::Null);
    }
    unanimous_voter_snapshot(app, campaign_id, state).await
}

/// `campaignVoterCount(campaignId, state)` (2533–2535).
pub fn campaign_voter_count(accounts: &Accounts, campaign_id: &str, state: &Value) -> Result<usize, Failure> {
    let snapshot = party_voter_snapshot(accounts, campaign_id, state, &party_hero_ids(state))?;
    Ok(array(snapshot.get("eligibleVoterIds")).len())
}

/// `viewerStateFor(state, user, actorId)` (2545–2547): проекция зрителя с
/// прогнозом удара (закрытая КД не раскрывается процентом попадания) и
/// сводкой удара надетым оружием своего героя (#188).
pub fn viewer_state_for(state: &Value, user: &Value, actor_id: Option<&Value>) -> Result<Option<Value>, Failure> {
    // У стола даже административный ответ и живой поток смотрят глазами
    // своего героя. Нельзя сначала построить проекцию для чужого actor_id.
    let actor_id = if state["table_mode"] == true {
        let own = array(campaign_membership(user, &js::s(state.get("sessionCode"))).and_then(|m| m.get("heroIds")));
        actor_id.filter(|actor| own.contains(actor)).or_else(|| own.first())
    } else { actor_id };
    let span = sk_store::perf::span("viewer.projection");
    let projected = sk_projection::viewer_projection::campaign_state_for_viewer(Some(state), Some(user), actor_id)?;
    drop(span);
    if state["table_mode"] == true && (crate::routes::table::waiting(state) || actor_id.is_none()) {
        return Ok(projected);
    }
    let span = sk_store::perf::span("viewer.forecast");
    let forecast = sk_tactics::combat_forecast_view::with_combat_forecast(projected.as_ref(), Some(state), actor_id)?;
    drop(span);
    let _span = sk_store::perf::span("viewer.weapon");
    Ok(sk_tactics::weapon_attack_view::with_weapon_attack_summaries(forecast.as_ref(), Some(state), actor_id))
}

/// `ownedViewerActorId(state, user, campaignId)` (2549–2553).
pub fn owned_viewer_actor_id(accounts: &Accounts, state: &Value, user: &Value, campaign_id: &str) -> Result<String, Failure> {
    let players = array(state.get("players"));
    Ok(campaign_hero_ids(accounts, user, campaign_id)?.into_iter().find(|id| players.iter().any(|player| js::string(player.get("id")) == *id)).unwrap_or_default())
}

/// `assignedCampaignHeroIds(campaignId, state)` (2555–2563).
pub fn assigned_campaign_hero_ids(accounts: &Accounts, campaign_id: &str, state: &Value) -> Result<Vec<String>, Failure> {
    let party: IndexSet<String> = party_hero_ids(state).into_iter().collect();
    let memberships: Vec<Value> = accounts.list_campaign_memberships(campaign_id)?.into_iter().filter(|membership| membership.get("status").and_then(Value::as_str) != Some("revoked")).collect();
    if memberships.is_empty() {
        return Ok(Vec::new());
    }
    let mut assigned: IndexSet<String> = IndexSet::new();
    for membership in &memberships {
        for hero_id in array(membership.get("heroIds")) {
            assigned.insert(js::string(Some(hero_id)));
        }
    }
    Ok(assigned.into_iter().filter(|hero_id| party.contains(hero_id)).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn accounts() -> Accounts {
        Accounts::in_memory().unwrap_or_else(|error| panic!("{error}"))
    }

    #[test]
    fn voter_id_matches_node_sha256() {
        // Эталон: createHash('sha256').update('ABC').update('\0').update('user-1').digest('hex').slice(0, 24).
        assert_eq!(party_voter_id_for_account("abc", "user-1"), "account:2ab92d07c828b1808719e522");
    }

    #[test]
    fn voter_snapshot_orders_keys_like_object_from_entries() {
        let accounts = accounts();
        let state = json!({ "players": [{ "id": "h2" }, { "id": 10 }, { "id": "2" }] });
        let snapshot = party_voter_snapshot(&accounts, "ABC", &state, &party_hero_ids(&state)).unwrap_or_else(|error| panic!("{error}"));
        let keys: Vec<&String> = snapshot["voterByHeroId"].as_object().map(|map| map.keys().collect()).unwrap_or_default();
        assert_eq!(keys, ["2", "10", "h2"], "целые ключи — первыми, по возрастанию");
        assert_eq!(snapshot["eligibleVoterIds"], json!(["hero:2", "hero:10", "hero:h2"]));
        assert_eq!(campaign_voter_count(&accounts, "ABC", &state).ok(), Some(3));
    }

    #[test]
    fn claimed_roster_groups_heroes_by_account_and_excludes_spectators() {
        let memberships = [
            json!({ "userId": "one", "heroIds": ["a", "b"] }),
            json!({ "userId": "two", "heroIds": ["c"] }),
            json!({ "userId": "spectator", "heroIds": [] }),
        ];
        let party = ["a".into(), "b".into(), "c".into(), "unclaimed".into()];
        let claimed = claimed_party_heroes(&memberships, &party);
        assert_eq!(claimed, ["a", "b", "c"]);
        let snapshot = party_voter_snapshot_with(&memberships, "VOTE", &json!({}), &claimed);
        assert_eq!(snapshot["eligibleVoterIds"].as_array().map(Vec::len), Some(2));
        assert_eq!(snapshot["voterByHeroId"]["a"], snapshot["voterByHeroId"]["b"]);
        assert_ne!(snapshot["voterByHeroId"]["a"], snapshot["voterByHeroId"]["c"]);

        let accounts = accounts();
        let spectator = json!({ "id": "spectator", "role": "player", "campaignMemberships": [{ "campaignId": "VOTE", "heroIds": [] }] });
        let room = Room { code: "VOTE".into(), version: 1, state: Some(json!({ "sessionCode": "VOTE" })), updated_at: None };
        assert!(can_access_room(&accounts, Some(&spectator), &room).expect("видит комнату"));
        assert!(!can_use_hero(&accounts, &spectator, Some(&json!("a")), "VOTE").expect("нет героя"));
    }

    #[test]
    fn legacy_room_access_by_heroes_and_membership_lock() {
        let accounts = accounts();
        let user = json!({ "id": "u1", "role": "player", "heroIds": ["hero-a"], "campaignMemberships": [] });
        let room = Room { code: "OLD-1".into(), version: 1, state: Some(json!({ "sessionCode": "OLD-1", "players": [{ "id": "hero-a" }] })), updated_at: None };
        assert_eq!(can_access_room(&accounts, Some(&user), &room).ok(), Some(true), "старая кампания без членства — по героям");
        assert_eq!(can_access_room(&accounts, None, &room).ok(), Some(false));
        let party = Room { state: Some(json!({ "sessionCode": "OLD-1", "players": [{ "id": "hero-a" }], "partyMemberIds": ["hero-b"] })), ..room.clone() };
        assert_eq!(can_access_room(&accounts, Some(&user), &party).ok(), Some(false), "состав отряда важнее списка игроков");
        assert_eq!(campaign_hero_ids(&accounts, &user, "OLD-1").ok(), Some(vec!["hero-a".to_string()]));
        assert_eq!(campaign_hero_ids(&accounts, &user, "  ").ok(), Some(vec!["hero-a".to_string()]));
        assert_eq!(can_use_hero(&accounts, &user, Some(&json!("hero-a")), "OLD-1").ok(), Some(true));
        assert_eq!(can_use_hero(&accounts, &user, Some(&json!(0)), "OLD-1").ok(), Some(false));
        let denied = access_denied_before_reconcile(&accounts, Some(&user), "OLD-1", |_| Ok(room.clone()));
        assert!(!denied, "без записей о членстве решает прежний путь");
    }

    /// Бой: герой ходит, у гоблина КД `armor`. Состояние — через нормализацию движка.
    fn combat_state(armor: i64) -> Value {
        sk_rules::normalize::normalize_campaign_state(&json!({
            "sessionCode": "FCST-1",
            "partyMemberIds": ["hero"],
            "players": [{ "id": "hero", "character": "Герой", "hp": 12, "maxHp": 12, "armor": 14, "proficiency": 2,
                "abilities": { "str": 16, "dex": 12, "con": 12, "int": 10, "wis": 10, "cha": 8 }, "x": 0, "y": 0,
                "inventory": [{ "id": "sword", "name": "Длинный меч", "type": "weapon", "quantity": 1, "equipped": true,
                    "combat": { "kind": "melee", "ability": "str", "damage": "1d8", "damageType": "slashing", "normalRange": 5 } }] }],
            "enemies": [{ "id": "goblin", "name": "Гоблин", "hp": 10, "maxHp": 10, "armor": armor, "alive": true, "x": 1, "y": 0 }],
            "scene": { "turn": 1, "cells": [
                { "x": 0, "y": 0, "type": "floor", "revealed": true },
                { "x": 1, "y": 0, "type": "floor", "revealed": true },
            ] },
            "mechanics": { "combat": { "active": true, "round": 1, "active_index": 0,
                "initiative": [{ "actor_id": "hero" }, { "actor_id": "goblin" }], "action_economy": { "hero": { "action": true } } } },
        }))
        .unwrap_or_else(|error| panic!("{error}"))
    }

    fn sword_shot(view: &Option<Value>) -> Value {
        let entries = view.as_ref().and_then(|view| view["combatForecast"]["targets"]["goblin"].as_array().cloned()).unwrap_or_default();
        entries.into_iter().find(|entry| entry["item_id"] == "sword").unwrap_or(Value::Null)
    }

    /// Сторож AGENTS §5 «прогноз удара не выдаёт закрытую КД процентом
    /// попадания» на пути маршрутов: `viewer_state_for` = проекция зрителя +
    /// прогноз (`index.mjs:2545–2547`).
    #[test]
    fn viewer_state_hides_closed_armor_from_hit_chance() {
        let player = json!({ "id": "u1", "role": "player", "heroIds": ["hero"], "campaignMemberships": [] });
        let (low, high) = (combat_state(13), combat_state(18));
        let actor = json!("hero");
        let low_view = viewer_state_for(&low, &player, Some(&actor)).unwrap_or_else(|error| panic!("{error}"));
        let high_view = viewer_state_for(&high, &player, Some(&actor)).unwrap_or_else(|error| panic!("{error}"));
        let shot = sword_shot(&high_view);
        assert_ne!(shot, Value::Null, "прогноз есть: ход героя");
        assert_eq!(shot["hit_chance"], Value::Null, "закрытая КД — без процента попадания");
        assert_eq!(shot["armor_class"], Value::Null);
        assert_eq!(sword_shot(&low_view), shot, "прогноз не зависит от закрытой КД");

        let admin = json!({ "id": "a1", "role": "admin", "heroIds": [], "campaignMemberships": [] });
        let gm_view = viewer_state_for(&high, &admin, Some(&json!(""))).unwrap_or_else(|error| panic!("{error}"));
        let gm_shot = sword_shot(&gm_view);
        assert_eq!((gm_shot["armor_class"].clone(), gm_shot["hit_chance"].clone()), (json!(18), json!(40)), "ведущему КД открыта");
    }

    #[test]
    fn membership_from_profile_is_case_insensitive_on_request() {
        let user = json!({ "campaignMemberships": [{ "campaignId": "ABC-1", "heroIds": ["h"] }] });
        assert!(campaign_membership(&user, "abc-1").is_some());
        assert!(campaign_membership(&user, "abc-2").is_none());
        assert_eq!(party_hero_ids(&json!({ "partyMemberIds": [1, "1", "b"] })), ["1", "b"]);
    }
}
