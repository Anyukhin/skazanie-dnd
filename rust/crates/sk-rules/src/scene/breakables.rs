//! Разрушаемые предметы. Сюжетные улики и опоры составных моделей защищены.
use sk_tactical::tactical_map::{PropMount, TacticalProp};

pub fn kind(p: &TacticalProp, props: &[TacticalProp]) -> Option<&'static str> {
    if !p.destructible
        || p.hp <= 0
        || p.footprint.is_empty()
        || p.transition.is_some()
        || p.mount.is_some()
        || p.interaction.as_ref().is_some_and(|i| i.point_of_interest)
        || props.iter().any(
            |other| matches!(&other.mount, Some(PropMount::Surface {prop_id}) if prop_id == &p.id),
        )
    {
        return None;
    }
    match (p.asset_id.as_str(), p.state.as_str()) {
        ("barrel" | "barrel_stack" | "keg", "" | "intact") => Some("cask"),
        ("crate" | "crate_stack", "" | "intact") => Some("crate"),
        ("crate", "suspended") => Some("cargo"),
        ("woodpile", "bridge-deck") => Some("bridge"),
        _ => None,
    }
}

/// Самостоятельная фраза с единственной доступной целью.
pub fn from_words(
    state: &serde_json::Value,
    actor: &str,
    message: &str,
) -> Option<serde_json::Value> {
    let wanted = match message
        .trim()
        .trim_end_matches(['.', '!'])
        .to_lowercase()
        .as_str()
    {
        "разбиваю бочку" | "разбить бочку" | "ударить по бочке" | "бью по бочке" => {
            "cask"
        }
        "разбиваю ящик" | "разбить ящик" | "ударить по ящику" | "бью по ящику" => {
            "crate"
        }
        "перебить подвес" | "перебиваю подвес" | "сбросить груз" => {
            "cargo"
        }
        "сломать настил" | "ломаю настил" | "сломать мост" => {
            "bridge"
        }
        _ => return None,
    };
    let map = crate::tactical_geometry::scene_tactical_map(state)?;
    let origins = crate::tactical_geometry::actor_footprint_cells_at(state, actor, None);
    let mut choices = map.props.iter().filter(|p| {
        kind(p, &map.props) == Some(wanted)
            && p.footprint.iter().all(|c| {
                sk_tactical::tactical_map::cell_at(&map, c.x, c.y).is_some_and(|cell| cell.revealed)
            })
            && p.footprint.iter().any(|c| {
                origins
                    .iter()
                    .any(|pt| (pt.x - c.x as f64).abs().max((pt.y - c.y as f64).abs()) <= 1.)
            })
    });
    let p = choices.next()?;
    if choices.next().is_some() {
        return None;
    }
    Some(serde_json::json!({"command_type":"OperateSceneObject","prop_id":p.id,"intent":"strike"}))
}
