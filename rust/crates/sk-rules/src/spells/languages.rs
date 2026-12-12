//! Язык устных заклинаний PHB 2014. Для героев используем итоговые языки
//! создания, для чудовищ разделяем речь и понимание. Произвольные заметки
//! ведущего не трактуем как список языков.

use serde_json::Value;
use sk_core::{game, js};

/// Отсутствие данных не означает, что существо не знает ни одного языка.
/// В бестиарии пустые списки без оговорки означают именно отсутствие.
fn languages(actor: &Value, listener: bool) -> Option<Vec<String>> {
    let data = &actor["languages"];
    let mut ids = Vec::new();
    let mut add = |value: &Value| {
        for id in value.as_array().into_iter().flatten().filter_map(Value::as_str) {
            let id = id.trim().replace('_', "-").to_lowercase();
            if !id.is_empty() && !ids.contains(&id) {
                ids.push(id);
            }
        }
    };
    add(data);
    add(&data["spoken"]);
    if listener {
        add(&data["understood_only"]);
    }
    add(&actor["creationBenefits"]["languages"]);
    add(&actor["speciesLanguages"]);
    add(&actor["backgroundChoices"]["languages"]);
    let specified = data["spoken"].is_array() && data["understood_only"].is_array() && !js::truthy(data.get("notes_ru"));
    (specified || !ids.is_empty()).then_some(ids)
}

/// «Приказ», «Внушение» и «Массовое внушение». Слышать речь и понять
/// её — разные требования. «Понимание языков» работает только на слушателя.
pub(crate) fn understands_speech(state: &Value, speaker_id: &str, target: &Value) -> bool {
    let id = game::actor_id(target);
    if !super::slots::understands_spell_language(Some(target)) || game::has_condition(state, &id, "cannot-understand-language") {
        return false;
    }
    if game::has_condition(state, &id, "deafened") || js::is_true(target.get("deafened")) || super::senses::wholly_in_silence(state, &id) {
        return false;
    }
    let spoken = game::find_actor(state, speaker_id).and_then(|speaker| languages(speaker, false));
    if spoken.as_ref().is_some_and(Vec::is_empty) || super::senses::wholly_in_silence(state, speaker_id) {
        return false;
    }
    if game::has_condition(state, &id, "comprehend-languages") || game::has_condition(state, &id, "tongues") {
        return true;
    }
    let Some(known) = languages(target, true) else { return true };
    if known.is_empty() {
        return false;
    }
    game::has_condition(state, speaker_id, "tongues") || spoken.is_none_or(|ids| ids.iter().any(|id| known.contains(id)))
}
