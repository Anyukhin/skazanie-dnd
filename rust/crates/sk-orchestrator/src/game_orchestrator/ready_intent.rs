//! Узкие боевые заявки. Ни наличие врага, ни его скрытая позиция не
//! участвуют в выборе намерения. Цель реакции установит движок при событии.

use serde_json::{json, Value};
use sk_core::game;
use sk_story::intent_parser::named_known_spell;

const HELP: &str = "Назовите действие и условие. Например, «Готовлю удар, когда враг подойдёт вплотную» или «Готовлю Волшебную стрелу, когда враг начнёт колдовать».";

pub(super) fn command(state: &Value, id: &str, message: &str) -> Result<Option<Value>, &'static str> {
    if !game::combat_active(state) || !game::uses_2014(state) {
        return Ok(None);
    }
    let words = message.to_lowercase().replace('ё', "е");
    let words = words.trim().trim_end_matches(['.', '!']).trim();
    let action = |name: &str| json!({ "command_type": "UseCombatAction", "action_id": name, "actor_id": id, "server_authoritative": true });
    if matches!(words, "божественное чувство" | "использую божественное чувство" | "применяю божественное чувство") {
        return Ok(Some(action("divine-sense")));
    }
    if matches!(words, "наложение рук на себя" | "применяю наложение рук на себя" | "лечу себя наложением рук") {
        let mut heal = action("lay-on-hands");
        heal["target_id"] = json!(id);
        return Ok(Some(heal));
    }
    if words == "готовность" {
        return Err(HELP);
    }
    let Some(rest) = ["готовлю ", "заготавливаю ", "готовность ", "готовность: "].iter().find_map(|prefix| words.strip_prefix(*prefix)) else {
        return Ok(None);
    };
    let Some((what, when)) = rest.split_once(" когда ").or_else(|| rest.split_once(" если ")) else {
        let declared = rest.starts_with("удар") || rest.starts_with("атаку") || rest.starts_with("заклинание") || words.starts_with("готовность");
        return if declared || named_known_spell(Some(&json!(rest)), Some(state), Some(&json!(id))).is_some() { Err(HELP) } else { Ok(None) };
    };
    let trigger = match when {
        "враг подойдет вплотную" | "враг подойдет ко мне" | "противник подойдет вплотную" | "враг окажется рядом" => "enemy-approaches",
        "враг начнет колдовать" | "враг начнет творить заклинание" | "противник начнет колдовать" => "enemy-casts-spell",
        _ => return Err(HELP),
    };
    let mut command = action("ready-action");
    command["readied_trigger"] = json!(trigger);
    let what = what.trim_end_matches(',').trim();
    if !matches!(what, "удар" | "атаку" | "атаку оружием" | "удар оружием") {
        let spell = what.strip_prefix("заклинание ").unwrap_or(what).trim_matches(['«', '»', '"']);
        let Some(known) = named_known_spell(Some(&json!(spell)), Some(state), Some(&json!(id))) else { return Err(HELP) };
        // Поиск по основам принимает падежи. Не выбираем первое из двух
        // заклинаний и не теряем оговорки о цели или конкретном круге.
        if spell.split_whitespace().count() != known.name.split_whitespace().count() {
            return Err(HELP);
        }
        command["readied_spell_id"] = json!(known.id);
    }
    Ok(Some(command))
}
