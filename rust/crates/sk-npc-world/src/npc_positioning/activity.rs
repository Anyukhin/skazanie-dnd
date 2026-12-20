//! Мирные занятия на посту. Игровую клетку меняет только событие NpcMoved.

use super::*;
use sk_tactical::tactical_map::edge_neighbor;

/// Публичное занятие для сцены и реплики. Никакие строки профиля не
/// попадают в ответ напрямую, включая неизвестные теги и закрытые заметки.
pub fn npc_activity(profile: &Value) -> Option<Value> {
    if js::is_false(profile.get("available")) {
        return None;
    }
    let kind = tag_suffix(profile, "activity:");
    let role = text(profile.get("role"), 160).to_lowercase();
    let has = |parts: &[&str]| parts.iter().any(|key| role.contains(key));
    let kind = kind.as_deref().unwrap_or_else(|| {
        if has(&["страж", "дозор", "часов", "воин", "караул", "командир", "командующ", "комендант", "рыцар", "guard"]) {
            "watch"
        } else if has(&["кузне", "ремесл", "мастер", "плотник", "механик", "мельник"]) {
            "craft"
        } else if has(&["рыбак", "рыбач", "рыболов"]) {
            "fish"
        } else if has(&["носильщик", "возчик", "грузчик"]) {
            "carry"
        } else if has(&["повар", "трактир", "кух", "бармен", "innkeep"]) {
            "cook"
        } else if role == "маг" || has(&["писар", "архив", "учён", "книж", "чарод", "библиотек", "маг ", "летопис", "корол", "посланни"]) {
            "study"
        } else if has(&["травни", "лекар", "садов", "целител", "знахар"]) {
            "tend"
        } else if has(&["призрак", "привидение", "дуннахан"]) {
            "haunt"
        } else if has(&["торг", "купец", "купчиха", "лавоч", "merchant"]) {
            "trade"
        } else if has(&["свящ", "жрец", "жриц", "монах", "жреч"]) {
            "pray"
        } else {
            "idle"
        }
    });
    let text = match kind {
        "watch" if role.contains("дозорный сожжённой заставы") => "Всматривается в горы",
        "watch" if role.contains("гарнизоном") => "Следит за сменой караула",
        "study" if role.contains("король") => "Просматривает донесения",
        "study" if role.contains("посланни") => "Перечитывает письмо",
        "study" if role.contains("архив") => "Сверяет записи в описи",
        "carry" if role.contains("перевозчик") => "Сматывает причальную верёвку",
        "idle" if role.contains("великое древо") => "Тихо шелестит листвой",
        "idle" if role.contains("красный дракон") => "Выпускает струйку дыма",
        "watch" => "Осматривает окрестности",
        "craft" => "Проверяет инструменты",
        "fish" => "Распутывает леску",
        "carry" => "Поправляет поклажу",
        "cook" => "Готовит угощение",
        "study" => "Сверяется с записями",
        "tend" => "Перебирает травы",
        "haunt" => "Мерцает в полумраке",
        "trade" => "Пересчитывает товар",
        "pray" => "Тихо молится",
        "idle" => "Оглядывается по сторонам",
        _ => return None,
    };
    Some(json!({ "kind": kind, "text": text }))
}

/// Вызывается после отбора фишек зрителя. Очевидец не выдаёт существование
/// или прибытие невидимого стража. Сведения о событии не уходят в проекцию.
pub fn project_activities(state: &Value, visible: &mut [Value]) {
    if visible.is_empty() || state["mechanics"]["combat"]["active"] == true {
        return;
    }
    let location = scene_location_id(state);
    let active = guard_response::guard_call(state);
    let call = active.as_ref().filter(|call| {
        visible.iter().any(|entry| entry["id"] == call.witness_id && entry["alive"] == true)
    });
    let map = std::cell::OnceCell::new();
    for entry in visible {
        if entry["alive"] != true || !matches!(entry["stance"].as_str(), Some("neutral" | "guarded")) {
            continue;
        }
        let Some(id) = entry["id"].as_str() else { continue };
        let Some(profile) = social_npc(state, id) else { continue };
        let post = placement_in(&state["npc_world"], id, &location);
        if let Some(call) = call {
            if call.witness_id == id {
                entry["guard_call"] = json!({"key":call.key,"role":"witness"});
                entry["activity"] = json!({"kind":"call_guard","text":"Зовёт стражу"});
                continue;
            }
            if call.guard_id.as_deref() == Some(id) {
                entry["guard_call"] = json!({"key":call.key,"role":"guard","arrived":call.arrived});
                entry["activity"] = json!({"kind":"guard_response","text":if call.arrived {"Разбирается на месте"} else {"Идёт на зов"}});
                continue;
            }
        }
        if post.is_some_and(|p| matches!(p["placement_reason"].as_str(), Some("guard_response" | "guard_return")))
            && guard_response::guard_response(state, id, active.as_ref()).is_some_and(|r| r.phase == "guard_return")
        {
            entry["activity"] = json!({"kind":"return","text":"Возвращается на пост"});
            continue;
        }
        if entry["stance"] == "neutral" {
            let routine = post.filter(|_| id.starts_with("resident-")).and_then(|post| {
                routines::routine_activity(state, profile, post, map.get_or_init(|| scene_map(state)).as_ref()?)
            });
            if let Some(activity) = routine.or_else(|| npc_activity(profile)) {
                entry["activity"] = activity;
            }
        }
    }
}

/// У старых партий Асстохана нет флага фоновых жителей. Разрешение
/// ограничено исходной галереей и тремя именными постами у карты.
pub fn council_gallery(state: &Value) -> bool {
    state["scene"]["location_id"] == "astohan-stormberg"
        && state["scene"]["map"]["seed"] == "authored-tactical:astohan-stormberg:v1"
        && !matches!(state["mechanics"]["crown_trial"]["status"].as_str(), Some("held" | "caught"))
        && state["agentInteraction"].is_null()
}

pub(super) fn gallery_route(id: &str) -> &'static [(i64, i64)] {
    match id {
        // Командующая проходит от стола к восточной колонне, посланница
        // подносит письмо к северному стулу, хранитель изучает южный край карты.
        "astohan-ivara" => &[(13, 9), (13, 8), (14, 8), (15, 8), (15, 9), (15, 10)],
        "astohan-mira" => &[(13, 8), (13, 7), (13, 6), (14, 6), (14, 7)],
        "astohan-oren" => &[(13, 10), (13, 11), (14, 11)],
        _ => &[],
    }
}

/// За один ход двигается не более одного жителя. Используем порядок
/// постов: обычный редьюсер переставляет сдвинувшегося в конец списка.
/// Сюжетные посты и прилавки сохраняют место. Заговорить с жителем можно
/// даже после хода другого героя — в двух шагах от любого героя он ждёт.
pub fn plan_resident_step(state: &Value, from: Option<&Value>, unsafe_at: impl Fn(i64, i64) -> bool) -> Option<Value> {
    plan_resident_steps(state, from, 1, unsafe_at).into_iter().next()
}

/// За ход выбираем один маршрут. Длительное ожидание позволяет пройти
/// несколько клеток подряд, но обычный обход рабочего места остаётся одиночным.
pub fn plan_resident_steps(state: &Value, from: Option<&Value>, budget: usize, unsafe_at: impl Fn(i64, i64) -> bool) -> Vec<Value> {
    if budget == 0 || !state["agentInteraction"].is_null() {
        return Vec::new();
    }
    plan(state, from, budget.min(12), None, unsafe_at).unwrap_or_default()
}

/// На замеченную кражу сразу откликается только страж по этому вызову.
/// Остальные жители ждут следующего тика игровых часов.
pub fn plan_guard_step(state: &Value, victim: &str, unsafe_at: impl Fn(i64, i64) -> bool) -> Vec<Value> {
    plan(state, None, 1, Some(victim), unsafe_at).unwrap_or_default()
}

fn plan(state: &Value, from: Option<&Value>, budget: usize, victim: Option<&str>, unsafe_at: impl Fn(i64, i64) -> bool) -> Option<Vec<Value>> {
    let combat = &state["mechanics"]["combat"];
    let gallery = council_gallery(state);
    let ordinary = state["resident_policy_id"] == crate::residents::POLICY;
    if combat["active"] == true || !combat["reaction_window"].is_null() || !state["agentInteraction"].is_null() {
        return None;
    }
    let location = scene_location_id(state);
    let world = &state["npc_world"];
    let call = guard_response::guard_call(state);
    if let Some(victim) = victim {
        let current = call.as_ref()?;
        if current.witness_id != victim || current.guard_id.is_none() || current.arrived {
            return None;
        }
    }
    let posts: Vec<_> = world_placements(world).iter().filter(|post| post["location_id"] == location).collect();
    let responses: IndexMap<_, _> = posts.iter().filter_map(|post| {
        let id = post["npc_id"].as_str()?;
        Some((id, guard_response::guard_response(state, id, call.as_ref())?))
    }).collect();
    let residents: Vec<_> = social_npcs(state).iter()
        .filter(|npc| {
            let id = npc["id"].as_str().unwrap_or_default();
            let tags = array(npc.get("tags"));
            responses.contains_key(id) || ((ordinary || tags.iter().any(|tag| tag == "resident-walk")) && id.starts_with("resident-")
                && tags.iter().any(|tag| tag == "resident") && !tags.iter().any(|tag| tag == "fixed-post"))
                || (gallery && !gallery_route(id).is_empty() && tags.iter().any(|tag| tag == "post:gallery"))
        })
        .filter(|npc| npc_at_current_location(Some(npc), state))
        .filter(|npc| npc["visibility"] != "gm_only" || npc["reveal_on_presence"] == true)
        .collect();
    if residents.is_empty() {
        return None;
    }
    let mut heroes = Vec::new();
    for hero in array(state.get("players")) {
        let (x, y) = actor_position_of(state, hero)?;
        heroes.extend(square_cells(hero.get("footprint"), x, y));
    }
    if heroes.is_empty() {
        return None;
    }
    if let Some(from) = from {
        heroes.push((opt_integer(from.get("x"))?, opt_integer(from.get("y"))?));
    }
    let near = |x: i64, y: i64| heroes.iter().any(|&(hx, hy)| x.abs_diff(hx).max(y.abs_diff(hy)) <= 2);
    let mut eligible = Vec::new();
    for post in &posts {
        let id = post["npc_id"].as_str()?;
        if victim.is_some() && call.as_ref()?.guard_id.as_deref() != Some(id) {
            continue;
        }
        let Some(npc) = residents.iter().find(|npc| npc["id"] == id) else { continue };
        let vital = &world["vitals"][id];
        let stance = world["stances"][id]["stance"].as_str().unwrap_or("neutral");
        if footprint_side(post.get("footprint")) != 1
            || vital["alive"] == false || vital["hp"].as_i64().is_some_and(|hp| hp <= 0)
            || !(stance == "neutral" || stance == "guarded" && responses.contains_key(id))
            || array(state.get("merchants")).iter().any(|m| m["id"] == id)
            || sk_social::npc_social::npc_profile_at_world_time(npc, state)["available"] == false
        {
            continue;
        }
        let (x, y) = (opt_integer(post.get("x"))?, opt_integer(post.get("y"))?);
        if call.as_ref().is_some_and(|c| c.witness_id == id) {
            continue;
        }
        if !near(x, y) || responses.contains_key(id) {
            eligible.push((post, id, x, y, *npc));
        }
    }
    if eligible.is_empty() {
        return None;
    }
    let map = scene_map(state)?;
    let mut occupied = actor_occupied_cells(state);
    for post in &posts {
        occupied.extend(placement_cells(post.get("footprint"), post));
    }
    for &(hx, hy) in &heroes {
        occupied.insert(cell_key(hx, hy));
    }
    // Сначала проверяем все вызовы, даже если раньше в списке стоит
    // прохожий. Старый скрипт прогулки не должен уводить с места встречи.
    let mut local = Vec::new();
    eligible.sort_by_key(|(_, id, ..)| !responses.contains_key(*id));
    let mut obstacles = None;
    for (post, id, x, y, npc) in eligible {
        let response = responses.get(id);
        if victim.is_some() && response.is_none_or(|r| r.phase != "guard_response") {
            continue;
        }
        let (goal, reason) = if let Some(response) = response {
            (response.target, response.phase)
        } else if let Some(goal) = routines::routine_goal(state, npc, post, &map) {
            (goal, "resident-route-v1")
        } else {
            local.push((post, id, x, y));
            continue;
        };
        if goal == (x, y) {
            continue;
        }
        let blocked = obstacles.get_or_insert_with(|| routes::obstacles(&map, &occupied));
        let path = routes::path(&map, (x, y), goal, blocked, |nx, ny| {
            (response.is_none() && near(nx, ny)) || unsafe_at(nx, ny)
        });
        if let Some(path) = path {
            return Some(routes::events(post, &path, budget, reason));
        }
    }
    for door in &map.doors {
        let (nx, ny) = edge_neighbor(door.x, door.y, door.dir);
        occupied.insert(cell_key(door.x, door.y));
        occupied.insert(cell_key(nx, ny));
    }
    for spawn in &map.spawn_points {
        occupied.insert(cell_key(spawn.x, spawn.y));
    }
    let props = prop_occupied_cells(&map);
    for (post, id, x, y) in local {
        let Some(start) = cell_at(&map, x, y).filter(|c| c.revealed && c.passable) else { continue };
        let anchor = post["anchor_prop_id"].as_str().unwrap_or_default();
        let route = gallery_route(id);
        let mut reason = "resident-step-v1";
        let station = residents.iter().find(|npc| npc["id"] == id).and_then(|npc| tag_suffix(npc, "station:"));
        let (ax, ay) = if let Some(station) = station {
            let (ax, ay) = station.split_once(',')?;
            (ax.parse().ok()?, ay.parse().ok()?)
        } else if anchor.is_empty() {
            // На пустой автокарте каждый участок 3×3 имеет неизменный центр.
            // Шаги не выводят за его границу даже после перезапуска.
            (x / 3 * 3 + 1, y / 3 * 3 + 1)
        } else {
            let Some(prop) = map.props.iter().find(|prop| prop.id == anchor) else { continue };
            let cells = prop_cells(prop);
            let Some(&(ax, ay)) = cells.iter().min_by_key(|&&(a, b)| x.abs_diff(a).max(y.abs_diff(b))) else { continue };
            if (route.is_empty() && x.abs_diff(ax).max(y.abs_diff(ay)) > 2) || !cell_at(&map, ax, ay).is_some_and(|c| c.revealed) {
                continue;
            }
            (ax, ay)
        };
        let radius = if anchor.is_empty() { 1 } else { 2 };
        // Идём по краю рабочего места по часовой стрелке, до двух клеток
        // от опоры. Проверка ребра не даёт пересечь стену между клетками.
        let mut steps = [(1, 0), (0, 1), (-1, 0), (0, -1)];
        steps.sort_by_key(|&(dx, dy)| ((y - ay) * dx - (x - ax) * dy, (x + dx - ax).abs().max((y + dy - ay).abs())));
        let mut count = steps.len();
        if !route.is_empty() {
            if anchor != "war-table" || map.level_index != 0 || (map.width, map.height) != (24, 18)
                || map.prop(anchor).is_none_or(|table| table.asset_id != "table_royal" || !table.state.is_empty())
            {
                continue;
            }
            let Some(i) = route.iter().position(|&cell| cell == (x, y)) else { continue };
            let back = i + 1 == route.len() || (i > 0 && post["placement_reason"] == "council-return-v1");
            reason = if back { "council-return-v1" } else { "council-round-v1" };
            let (nx, ny) = route[if back { i - 1 } else { i + 1 }];
            steps[0] = (nx - x, ny - y);
            count = 1;
        }
        for &(dx, dy) in &steps[..count] {
            let (nx, ny) = (x + dx, y + dy);
            if near(nx, ny) || (route.is_empty() && nx.abs_diff(ax).max(ny.abs_diff(ay)) > radius)
                || !cell_allowed(&map, nx as f64, ny as f64, &occupied, &props, None)
                || movement_step_blocked(&map, x, y, nx, ny).unwrap_or(true)
                || !cell_at(&map, nx, ny).is_some_and(|c| {
                    // Пост горного проводника и тропа вокруг него стоят на осыпи.
                    let footing = (c.surface == "none" && c.move_cost == 1)
                        || (start.surface == "rubble" && c.surface == "rubble" && c.move_cost <= start.move_cost);
                    c.zone == start.zone && c.elevation == start.elevation && c.hazard_id.is_none() && footing
                })
                || unsafe_at(nx, ny)
            {
                continue;
            }
            return Some(vec![json!({
                "event_type": "NpcMoved", "visibility": "gm_only", "target_ids": [id],
                "payload": {
                    "npc_id": id, "location_id": location, "from": { "x": x, "y": y },
                    "x": nx, "y": ny, "anchor_prop_id": anchor,
                    "placement_reason": reason, "policy_id": NPC_WORLD_POLICY_ID
                }
            })]);
        }
    }
    None
}
