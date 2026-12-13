//! Галерея Штормберга при мирной аудиенции. В стартовой карте исследовано
//! восемь шагов от входа. На плане зала видны также дальняя стена и трон.

use std::sync::LazyLock;

use serde_json::{json, Value};
use sk_core::game;
use sk_map_core::authored_location_maps::authored_location_map_for;
use sk_tactical::tactical_map::{self as map, CellPatch, TacticalMap};

const CASTLE: &str = "astohan-stormberg";
static ORIGINAL: LazyLock<Option<TacticalMap>> = LazyLock::new(|| authored_location_map_for(Some(&json!(CASTLE))));

/// Сверяем с каталогом всю геометрию, освещение, предметы и опасности.
/// Исследование может расширить исходную область, двери можно открывать
/// и закрывать, стол совета — опрокинуть. При замене карты или ручном
/// затемнении оставляем её как есть.
fn authored_gallery(current: &TacticalMap, state: &Value) -> Option<TacticalMap> {
    let mut original = ORIGINAL.as_ref()?.clone();
    if original.layers.revealed.iter().zip(&current.layers.revealed).any(|(start, now)| start & now != *start) {
        return None;
    }
    original.layers.revealed.clone_from(&current.layers.revealed);
    original.combat_bounds = current.combat_bounds;
    if game::mechanics(state)["scene_interactions"]["war-table"]["state"] == "toppled" {
        original.prop_mut("war-table")?.state = "toppled".into();
    }
    for door in &current.doors {
        original.door_mut(&door.id)?.state.clone_from(&door.state);
        // В начальной карте закрыта сама дверь. После повторного закрытия
        // редьюсер дополнительно отмечает её ребро как непрозрачное.
        let edge = current.edge(door.x, door.y, door.dir)?;
        if edge.blocks_move && edge.blocks_sight && sk_rules::scene::objects::door_edge_blocks(Some(&json!(door.state))) {
            let expected = original.edge_mut(door.x, door.y, door.dir)?;
            expected.blocks_move = true;
            expected.blocks_sight = true;
        }
    }
    (original == *current).then_some(original)
}

pub(super) fn scene_for(state: &Value, actor: &str, admin: bool) -> Option<Value> {
    let scene = state.get("scene")?;
    if scene["location_id"] != CASTLE || game::combat_active(state) || !sk_scenario::protected_npcs::astohan_adventure(state) {
        return None;
    }
    let actor = if admin && actor.is_empty() { state["players"][0]["id"].as_str()? } else { actor };
    let hero = game::player_actor(state, actor)?;
    let at = game::actor_position(state, actor)?;
    let conditions = game::condition_ids(state, actor);
    let veiled = super::arr(game::mechanics(state).get("active_effects")).iter().any(|effect| {
        matches!(effect["obscurement"].as_str(), Some("heavy" | "magical-darkness")) || effect["barrier"].is_object()
    });
    if !game::is_living_actor(hero) || veiled || ["blinded", "cannot-see", "magical-darkness"].iter().any(|id| conditions.contains(*id)) {
        return None;
    }
    let current = map::deserialize_tactical_map(scene.get("map")?).ok()?;
    let here = map::cell_at(&current, at.x, at.y)?;
    if !here.revealed || here.zone != "gallery" || !current.zones.iter().any(|zone| zone.id == here.zone && zone.light_level == "bright") {
        return None;
    }
    let mut shown = authored_gallery(&current, state)?;
    for cell in map::cells(&current).filter(|cell| !cell.revealed && cell.zone == here.zone) {
        map::set_cell(&mut shown, cell.x, cell.y, &CellPatch { revealed: Some(true), ..CellPatch::default() }).ok()?;
    }
    let mut view = scene.clone();
    view["map"] = map::serialize_tactical_map(&shown).ok()?;
    view["cells"] = Value::Array(map::legacy_cells_from_tactical_map(&shown));
    Some(view)
}
