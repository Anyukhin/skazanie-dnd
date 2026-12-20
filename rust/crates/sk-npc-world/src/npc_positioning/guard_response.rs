//! Вызов существующего караула. Источник — замеченный поступок, а не
//! реплика игрока. Время вызова и выбор стража выводятся из снимка мира.
//! Розыск, штраф, бой и позицию персонажа этот модуль не меняет.

use super::*;
use sk_core::hash::sha256_hex;

const CALL_MINUTES: u64 = 10;
pub const INQUIRY_RADIUS: u64 = 3;
type Cell = (i64, i64);

mod evidence;
pub use evidence::{incorruptible_guard, nearby_guard, search_evidence, SearchEvidence};

#[derive(Debug, PartialEq, Eq)]
pub struct GuardInquiry {
    pub key: String,
    pub deed_id: String,
    pub guard_id: String,
    pub guard_at: Cell,
    pub witness_id: String,
    pub hero_id: String,
    pub kind: String,
    pub witness_count: usize,
    pub additional_witness_id: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct GuardCall {
    pub key: String,
    pub witness_id: String,
    pub guard_id: Option<String>,
    pub arrived: bool,
    pub target: Option<Cell>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct GuardResponse {
    pub target: Cell,
    pub phase: &'static str,
}

fn paused(state: &Value) -> bool {
    let combat = &state["mechanics"]["combat"];
    combat["active"] == true || !combat["reaction_window"].is_null() || !state["agentInteraction"].is_null()
}

fn point(post: &Value) -> Option<Cell> {
    Some((post["x"].as_i64()?, post["y"].as_i64()?))
}

fn on_duty(npc: &Value) -> bool {
    let role = text(npc.get("role"), 160).to_lowercase();
    let tags = array(npc.get("tags"));
    tags.iter().any(|tag| matches!(tag.as_str(), Some("guard" | "marshal" | "watch")))
        || role.split(|c: char| !c.is_alphabetic()).any(|word| {
            matches!(word, "страж" | "стражник" | "стражница" | "дозорный" | "дозорная" | "караульный" | "караульная" | "guard")
        })
}

fn available<'a>(state: &'a Value, npc: &Value, location: &str) -> Option<&'a Value> {
    let id = npc["id"].as_str()?;
    let world = &state["npc_world"];
    let vital = &world["vitals"][id];
    let post = placement_in(world, id, location)?;
    if vital["alive"] == false || vital["hp"].as_i64().is_some_and(|hp| hp <= 0)
        || (npc["visibility"] == "gm_only" && npc["reveal_on_presence"] != true)
        || !npc_at_current_location(Some(npc), state)
        || sk_social::npc_social::npc_profile_at_world_time(npc, state)["available"] == false
        || !matches!(world["stances"][id]["stance"].as_str(), None | Some("neutral" | "guarded"))
        || footprint_side(post.get("footprint")) != 1
    {
        return None;
    }
    Some(post)
}

// Сохраняем прежний смысл якоря. У именного маршрута есть первая клетка,
// у площадки — станция. Для поста у предмета используем штатную расстановку.
fn home(state: &Value, npc: &Value, post: &Value, map: &TacticalMap) -> Option<Cell> {
    if let Some(station) = tag_suffix(npc, "station:") {
        let (x, y) = station.split_once(',')?;
        return Some((x.parse().ok()?, y.parse().ok()?));
    }
    if council_gallery(state) {
        if let Some(cell) = activity::gallery_route(npc["id"].as_str()?).first() {
            return Some(*cell);
        }
    }
    let anchor = post["anchor_prop_id"].as_str().filter(|s| !s.is_empty())?;
    map.prop(anchor)?;
    candidate_cells(map, npc, &IndexSet::new(), &prop_occupied_cells(map), None)
        .into_iter().find(|c| c.anchor_prop_id == anchor).map(|c| (c.x, c.y))
}

/// В летописи среди свидетелей могут быть жители всей сцены. Поднимает
/// тревогу только сам пострадавший, однозначно названный среди очевидцев.
fn victim<'a>(state: &'a Value, deed: &Value) -> Option<&'a Value> {
    let [actor] = array(deed.get("actor_ids")) else { return None };
    if !array(state.get("players")).iter().any(|hero| hero["id"] == *actor) {
        return None;
    }
    let name = deed["subject"].as_str()?.trim();
    let mut matching = social_npcs(state).iter().filter(|npc| npc["name"].as_str().map(str::trim) == Some(name));
    let npc = matching.next()?;
    if name.is_empty() || matching.next().is_some() || !array(deed.get("witness_ids")).contains(&npc["id"]) {
        return None;
    }
    Some(npc)
}

/// Одновременно разбирается последний местный вызов. Даже без доступного
/// караула у игрока остаётся видимая реакция самого очевидца.
pub fn guard_call(state: &Value) -> Option<GuardCall> {
    active_call(state).map(|(call, _)| call)
}

fn active_call(state: &Value) -> Option<(GuardCall, &Value)> {
    if paused(state) {
        return None;
    }
    let now = state["mechanics"]["world_time"]["elapsed_minutes"].as_u64()?;
    let location = scene_location_id(state);
    let (deed, witness) = array(state["world_deeds"].get("deeds")).iter().rev().find_map(|deed| {
        if deed["secret"] != false || deed["id"].as_str()?.is_empty() || location.is_empty() || deed["location_id"] != location
            || !matches!(deed["kind"].as_str(), Some("theft" | "violence"))
            || now.checked_sub(deed["at_minutes"].as_u64()?)? >= CALL_MINUTES
        {
            return None;
        }
        Some((deed, victim(state, deed)?))
    })?;
    let key = sha256_hex(format!("guard-call:{}", deed["id"].as_str()?))[..24].to_owned();
    // Завершение последнего вызова не возобновляет предыдущий.
    if sk_society::law_and_order::inquiry_resolved(state, &key)
        || sk_society::law_and_order::deed_cleared(state, deed["id"].as_str()?) {
        return None;
    }
    let witness_id = witness["id"].as_str()?;
    let map = scene_map(state)?;
    let (x, y) = point(available(state, witness, &location)?)?;
    if !cell_at(&map, x, y)?.revealed {
        return None;
    }
    let mut call = GuardCall {
        key,
        witness_id: witness_id.to_owned(), guard_id: None, arrived: false, target: None,
    };
    let mut nearest = None;
    for npc in social_npcs(state).iter().filter(|npc| npc["id"] != witness_id && on_duty(npc)) {
        if array(state.get("merchants")).iter().any(|m| m["id"] == npc["id"]) {
            continue;
        }
        let Some(post) = available(state, npc, &location) else { continue };
        let Some(start) = point(post) else { continue };
        if home(state, npc, post, &map).is_none() || !cell_at(&map, start.0, start.1).is_some_and(|c| c.revealed) {
            continue;
        }
        for goal in [(x-1, y), (x+1, y), (x, y-1), (x, y+1)] {
            if movement_step_blocked(&map, x, y, goal.0, goal.1).unwrap_or(true) {
                continue;
            }
            let steps = if start == goal { Some(0) } else { routes::distance(state, &map, start, goal) };
            let Some(steps) = steps else { continue };
            let candidate = (steps, npc["id"].as_str()?, goal);
            if nearest.is_none_or(|old| candidate < old) {
                nearest = Some(candidate);
            }
        }
    }
    if let Some((steps, guard, target)) = nearest {
        call.guard_id = Some(guard.to_string());
        call.target = Some(target);
        call.arrived = steps == 0;
    }
    Some((call, deed))
}

/// Сверяем луч по всем пересечённым клеткам. В углу нужны обе открытые
/// стороны, независимо от того, в каком направлении смотрит участник.
fn sees(state: &Value, map: &TacticalMap, from: Cell, to: Cell) -> bool {
    use sk_tactical::tactical_map::{door_blocks_step, edge_between};
    let open = |(x, y): Cell| {
        cell_at(map, x, y).is_some_and(|cell| cell.revealed && (cell.passable || cell.surface == "water"))
            && !array(state["scene"].get("cells")).iter().any(|cell| {
                cell["x"] == x && cell["y"] == y && (cell["revealed"] != true || cell["type"] == "wall")
            })
            && !map.props.iter().any(|prop| prop.blocks_sight && prop_cells(prop).contains(&(x, y)))
    };
    let clear = |a: Cell, b: Cell| {
        open(b) && edge_between(map, a.0, a.1, b.0, b.1).is_ok_and(|edge| edge.is_none_or(|e| !e.blocks_sight))
            && door_blocks_step(map, a.0, a.1, b.0, b.1).is_ok_and(|door| door.is_none())
    };
    if !open(from) || !open(to) {
        return false;
    }
    let (dx, dy) = (to.0 - from.0, to.1 - from.1);
    let (mut x, mut y) = from;
    let (mut col, mut row) = (1, 1);
    while (x, y) != to {
        let (a, b) = (col * dy.abs(), row * dx.abs());
        let (nx, ny) = (x + dx.signum(), y + dy.signum());
        if (a <= b && !clear((x, y), (nx, y))) || (b <= a && !clear((x, y), (x, ny))) {
            return false;
        }
        if a == b && (!clear((nx, y), (nx, ny)) || !clear((x, ny), (nx, ny))) {
            return false;
        }
        if a <= b { x = nx; col += 2; }
        if b <= a { y = ny; row += 2; }
    }
    true
}

fn nearby(a: Cell, b: Cell) -> bool {
    a.0.abs_diff(b.0).max(a.1.abs_diff(b.1)) <= INQUIRY_RADIUS
}

fn observer_at(state: &Value, npc: &Value, location: &str) -> Option<Cell> {
    let id = npc["id"].as_str()?;
    if id.is_empty() || npc["name"].as_str()?.trim().is_empty()
        || !matches!(npc["visibility"].as_str(), Some("public" | "party") | None)
            && !(npc["visibility"] == "gm_only" && npc["reveal_on_presence"] == true)
        || ["blinded", "unconscious", "incapacitated", "invisible"].iter().any(|status| sk_core::game::has_condition(state, id, status))
    {
        return None;
    }
    point(available(state, npc, location)?)
}

/// Только в момент события. Список жителей локации недостаточен для
/// показаний: человек должен видеть одновременно героя и пострадавшего.
pub fn direct_eyewitnesses(state: &Value, victim_id: &str, hero_id: &str) -> Vec<String> {
    let Some(hero) = array(state.get("players")).iter().find(|p| p["id"] == hero_id) else { return vec![] };
    let Some(victim) = social_npc(state, victim_id) else { return vec![] };
    let location = scene_location_id(state);
    let Some(here) = actor_position_of(state, hero) else { return vec![] };
    let Some(there) = available(state, victim, &location).and_then(point) else { return vec![] };
    if paused(state) || hero_id.is_empty() || victim_id == hero_id || !nearby(here, there)
        || sk_core::game::has_condition(state, hero_id, "invisible") || sk_core::game::has_condition(state, victim_id, "invisible")
    {
        return vec![];
    }
    let Some(map) = scene_map(state) else { return vec![] };
    let mut ids: Vec<_> = social_npcs(state).iter().filter_map(|npc| {
        let id = npc["id"].as_str()?;
        if id == victim_id || id == hero_id {
            return None;
        }
        let at = observer_at(state, npc, &location)?;
        (nearby(at, here) && nearby(at, there) && sees(state, &map, at, here) && sees(state, &map, at, there)).then(|| id.to_owned())
    }).collect();
    ids.sort_unstable();
    ids.dedup();
    ids
}

/// Очевидец, ушедший за дверь после события, ответить сейчас не может.
/// В старой летописи прямых свидетелей нет: задним числом их не восстанавливаем.
fn additional_witness(state: &Value, map: &TacticalMap, deed: &Value, call: &GuardCall, here: Cell, guard: Cell) -> Option<String> {
    let location = scene_location_id(state);
    array(deed.get("direct_witness_ids")).iter().filter_map(Value::as_str).filter(|id| {
        if *id == call.witness_id || Some(*id) == call.guard_id.as_deref() || deed["actor_ids"][0] == *id {
            return false;
        }
        let Some(at) = social_npc(state, id).and_then(|npc| observer_at(state, npc, &location)) else { return false };
        nearby(at, guard) && nearby(at, here) && sees(state, map, here, at) && sees(state, map, guard, at)
            && !sk_core::game::has_condition(state, id, "deafened")
    }).min().map(str::to_owned)
}

/// Одна проверка для команды и личной карточки. Участники берутся из
/// серверного снимка, а показания — из события, породившего поступок.
pub fn inquiry(state: &Value, hero_id: &str) -> Option<GuardInquiry> {
    let (call, deed) = active_call(state)?;
    if !call.arrived || hero_id.is_empty() || deed["actor_ids"][0] != hero_id
        || !array(state.get("partyMemberIds")).iter().any(|id| id == hero_id)
        || !array(deed.get("source_event_ids")).iter().any(|id| id.as_str().is_some_and(|s| !s.is_empty()))
        || !sk_society::law_and_order::guard_encounter_for(state).is_null()
    {
        return None;
    }
    let hero = array(state.get("players")).iter().find(|hero| hero["id"] == hero_id)?;
    if hero["alive"] == false || hero["hp"].as_i64()? <= 0 {
        return None;
    }
    let here = actor_position_of(state, hero)?;
    let guard_at = call.target?;
    if !nearby(here, guard_at) {
        return None;
    }
    let witness_at = point(placement_in(&state["npc_world"], &call.witness_id, &scene_location_id(state))?)?;
    let map = scene_map(state)?;
    if !sees(state, &map, here, guard_at) || !sees(state, &map, here, witness_at) || !sees(state, &map, guard_at, witness_at) {
        return None;
    }
    let additional_witness_id = additional_witness(state, &map, deed, &call, here, guard_at);
    Some(GuardInquiry {
        key: call.key, guard_id: call.guard_id?, guard_at, witness_id: call.witness_id,
        hero_id: hero_id.to_owned(), deed_id: deed["id"].as_str()?.to_owned(), kind: deed["kind"].as_str()?.to_owned(),
        witness_count: 1 + usize::from(additional_witness_id.is_some()), additional_witness_id,
    })
}

/// У пострадавшего ждём до конца срока. После отмены или нового вызова
/// возвращаемся обычными шагами, только если действительно сходили с поста.
pub fn guard_response(state: &Value, npc_id: &str, call: Option<&GuardCall>) -> Option<GuardResponse> {
    if paused(state) {
        return None;
    }
    if let Some(call) = call.filter(|c| c.guard_id.as_deref() == Some(npc_id)) {
        return Some(GuardResponse { target: call.target?, phase: "guard_response" });
    }
    let location = scene_location_id(state);
    let post = placement_in(&state["npc_world"], npc_id, &location)?;
    if !matches!(post["placement_reason"].as_str(), Some("guard_response" | "guard_return")) {
        return None;
    }
    let npc = social_npc(state, npc_id)?;
    available(state, npc, &location)?;
    let target = home(state, npc, post, &scene_map(state)?)?;
    (target != point(post)?).then_some(GuardResponse { target, phase: "guard_return" })
}
