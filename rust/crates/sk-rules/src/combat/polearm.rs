//! «Мастер древкового оружия», PHB 2014, с. 168 с исправлениями.
use serde_json::{json, Value};
use sk_core::game;

pub(crate) const ACTION: &str = "polearm-butt-attack";
pub(crate) const FEAT: &str = "polearm-master";

fn reach(item: &Value, entry: bool) -> Option<i64> {
    if item["equipped"] != true || item["quantity"].as_i64().is_some_and(|n| n <= 0) {
        return None;
    }
    match item
        .get("catalog_id")
        .or_else(|| item.get("catalogId"))?
        .as_str()?
    {
        "srd_5_2_1:glaive" | "srd_5_2_1:halberd" => Some(10),
        "srd_5_2_1:pike" if entry => Some(10),
        "srd_5_2_1:spear" | "srd_5_2_1:quarterstaff" => Some(5),
        _ => None,
    }
}

pub(crate) fn held(actor: &Value, entry: bool) -> Option<&Value> {
    actor["inventory"]
        .as_array()?
        .iter()
        .find(|item| reach(item, entry).is_some())
}

pub(crate) fn card(ruleset: &str, actor: Option<&Value>) -> Option<Value> {
    if !game::has_feat_for_ruleset(ruleset, actor, FEAT) {
        return None;
    }
    let item = held(actor?, false)?;
    Some(json!({
        "id": ACTION, "name":"Удар древком", "category":"common", "target":"enemy",
        "actionType":"bonus_action", "range":reach(item, false), "exploration":"combat-only",
        "minimumLevel":1, "mechanicsSupport":"verified",
        "description":"После действия Атака только глефой, алебардой, боевым посохом или копьём ударьте противоположным концом оружия. Дробящий урон 1к4 с тем же модификатором характеристики.",
        "sourceUrl":"https://www.dnd.su/feats/121-polearm-master/",
        "effect":{"kind":"weapon_attack", "attacks":1}
    }))
}

pub(crate) fn qualifying(profile: Option<&Value>) -> bool {
    profile.is_some_and(|p| p["kind"] == "melee" && reach(&p["item"], false).is_some())
}
