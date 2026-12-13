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

/// За один ход двигается не более одного жителя. Используем порядок
/// постов: обычный редьюсер переставляет сдвинувшегося в конец списка.
/// Сюжетные посты и прилавки сохраняют место. Заговорить с жителем можно
/// даже после хода другого героя — в двух шагах от любого героя он ждёт.
pub fn plan_resident_step(state: &Value, from: Option<&Value>, unsafe_at: impl Fn(i64, i64) -> bool) -> Option<Value> {
    let combat = &state["mechanics"]["combat"];
    if state["resident_policy_id"] != crate::residents::POLICY || combat["active"] == true || !combat["reaction_window"].is_null() {
        return None;
    }
    let location = scene_location_id(state);
    let world = &state["npc_world"];
    let residents: Vec<_> = social_npcs(state).iter()
        .filter(|npc| npc["id"].as_str().is_some_and(|id| id.starts_with("resident-")))
        .filter(|npc| array(npc.get("tags")).iter().any(|tag| tag == "resident"))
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
    let posts: Vec<_> = world_placements(world).iter().filter(|post| post["location_id"] == location).collect();
    let mut eligible = Vec::new();
    for post in &posts {
        let id = post["npc_id"].as_str()?;
        let Some(npc) = residents.iter().find(|npc| npc["id"] == id) else { continue };
        let vital = &world["vitals"][id];
        if footprint_side(post.get("footprint")) != 1
            || vital["alive"] == false || vital["hp"].as_i64().is_some_and(|hp| hp <= 0)
            || world["stances"][id]["stance"].as_str().unwrap_or("neutral") != "neutral"
            || array(state.get("merchants")).iter().any(|m| m["id"] == id)
            || sk_social::npc_social::npc_profile_at_world_time(npc, state)["available"] == false
        {
            continue;
        }
        let (x, y) = (opt_integer(post.get("x"))?, opt_integer(post.get("y"))?);
        if !near(x, y) {
            eligible.push((post, id, x, y));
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
    for door in &map.doors {
        let (nx, ny) = edge_neighbor(door.x, door.y, door.dir);
        occupied.insert(cell_key(door.x, door.y));
        occupied.insert(cell_key(nx, ny));
    }
    for spawn in &map.spawn_points {
        occupied.insert(cell_key(spawn.x, spawn.y));
    }
    let props = prop_occupied_cells(&map);
    for (post, id, x, y) in eligible {
        let Some(start) = cell_at(&map, x, y).filter(|c| c.revealed && c.passable) else { continue };
        let anchor = post["anchor_prop_id"].as_str().unwrap_or_default();
        let (ax, ay) = if anchor.is_empty() {
            // На пустой автокарте каждый участок 3×3 имеет неизменный центр.
            // Шаги не выводят за его границу даже после перезапуска.
            (x / 3 * 3 + 1, y / 3 * 3 + 1)
        } else {
            let Some(prop) = map.props.iter().find(|prop| prop.id == anchor) else { continue };
            let cells = prop_cells(prop);
            let Some(&(ax, ay)) = cells.iter().min_by_key(|&&(a, b)| x.abs_diff(a).max(y.abs_diff(b))) else { continue };
            if x.abs_diff(ax).max(y.abs_diff(ay)) > 2 || !cell_at(&map, ax, ay).is_some_and(|c| c.revealed) {
                continue;
            }
            (ax, ay)
        };
        let radius = if anchor.is_empty() { 1 } else { 2 };
        // Идём по краю рабочего места по часовой стрелке, до двух клеток
        // от опоры. Проверка ребра не даёт пересечь стену между клетками.
        let mut steps = [(1, 0), (0, 1), (-1, 0), (0, -1)];
        steps.sort_by_key(|&(dx, dy)| ((y - ay) * dx - (x - ax) * dy, (x + dx - ax).abs().max((y + dy - ay).abs())));
        for (dx, dy) in steps {
            let (nx, ny) = (x + dx, y + dy);
            if near(nx, ny) || nx.abs_diff(ax).max(ny.abs_diff(ay)) > radius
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
            return Some(json!({
                "event_type": "NpcMoved", "visibility": "gm_only", "target_ids": [id],
                "payload": {
                    "npc_id": id, "location_id": location, "from": { "x": x, "y": y },
                    "x": nx, "y": ny, "anchor_prop_id": anchor,
                    "placement_reason": "resident-step-v1", "policy_id": NPC_WORLD_POLICY_ID
                }
            }));
        }
    }
    None
}
