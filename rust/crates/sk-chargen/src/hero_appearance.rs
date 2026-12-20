//! Внешность фигурки героя. Диапазоны роста художественные и не задают
//! размер на карте, скорость, параметры листа или доступные действия.

use serde_json::Value;
use sk_core::content::{self, ContentError, ContentResult};
use sk_ruleset::character_creation_catalog::{character_creation_policy_for, check_creation_policies};
use sk_ruleset::ruleset_config::{DND_2014_RULESET_ID, LEGACY_DEFAULT_RULESET_ID};
use std::collections::HashSet;
use std::sync::LazyLock;

pub const FILE: &str = "data/hero-appearance-v1.json";
const SOURCE: &str = include_str!("../../../../data/hero-appearance-v1.json");
pub const VERSION: u64 = 1;
const OPTIONS: [&str; 4] = ["face", "hair", "beard", "build"];
const COLORS: [&str; 3] = ["skinTone", "hairColor", "eyeColor"];
static CATALOG: LazyLock<ContentResult<Value>> = LazyLock::new(|| parse_catalog(SOURCE));

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 32 && id.bytes().all(|c| c.is_ascii_lowercase() || c == b'-')
}

pub fn parse_catalog(text: &str) -> ContentResult<Value> {
    let catalog = content::parse_json(FILE, text)?;
    content::schema_version(FILE, &catalog, "version", VERSION as f64)?;
    let heights = content::object_field(FILE, &catalog, "heights")?;
    check_creation_policies()?;
    let mut species = HashSet::new();
    for edition in [DND_2014_RULESET_ID, LEGACY_DEFAULT_RULESET_ID] {
        let policy = character_creation_policy_for(edition).map_err(|error| ContentError::at(FILE, edition, error.message))?;
        for option in policy["species_options"].as_array().into_iter().flatten() {
            let id = content::required_str(FILE, option, "id", edition)?;
            if !heights.contains_key(id) {
                return Err(ContentError::at(FILE, format!("heights.{id}"), "нет диапазона роста"));
            }
            species.insert(id.to_owned());
        }
    }
    for (id, range) in heights {
        let [min, default, max] = ["min", "default", "max"].map(|key| range[key].as_u64().unwrap_or_default());
        if !species.contains(id) || !(50..=300).contains(&min) || max > 300 || min >= max || !(min..=max).contains(&default) {
            return Err(ContentError::at(FILE, format!("heights.{id}"), "неизвестный вид или неверный диапазон роста в сантиметрах"));
        }
    }
    for key in OPTIONS {
        let mut ids = HashSet::new();
        let Some(list) = catalog["options"][key].as_array() else {
            return Err(ContentError::at(FILE, format!("options.{key}"), "нужен список вариантов"));
        };
        if list.is_empty() || !list.iter().all(|v| v.as_str().is_some_and(|id| valid_id(id) && ids.insert(id))) {
            return Err(ContentError::at(FILE, format!("options.{key}"), "нужны уникальные идентификаторы вариантов"));
        }
    }
    for key in COLORS {
        let palette = content::object_field(FILE, &catalog["colors"], key)?;
        if palette.is_empty() {
            return Err(ContentError::at(FILE, format!("colors.{key}"), "пустая палитра"));
        }
        for (id, color) in palette {
            let hex = color.as_str().and_then(|value| value.strip_prefix('#')).unwrap_or_default();
            if !valid_id(id) || hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err(ContentError::at(FILE, format!("colors.{key}.{id}"), "нужны идентификатор цвета и значение #rrggbb"));
            }
        }
    }
    Ok(catalog)
}

pub fn check_catalog() -> ContentResult<()> {
    CATALOG.as_ref().map(|_| ()).map_err(Clone::clone)
}

/// Белый список одинаков для нового импорта, повтора события и проекции.
/// Вид берём из проверенного происхождения, а не из подписи героя.
pub fn validate(look: &Value, generation: Option<&Value>) -> Result<(), &'static str> {
    let catalog = CATALOG.as_ref().map_err(|_| "Каталог внешности недоступен")?;
    let species = generation.and_then(|v| v["speciesOptionId"].as_str()).ok_or("Для внешности нужен выбранный вид героя")?;
    if look["version"].as_u64() != Some(VERSION) || look.as_object().map(|v| v.len()) != Some(2 + OPTIONS.len() + COLORS.len()) {
        return Err("Неверная версия или состав полей внешности героя");
    }
    let range = &catalog["heights"][species];
    match (range["min"].as_u64(), range["max"].as_u64(), look["heightCm"].as_u64()) {
        (Some(min), Some(max), Some(height)) if (min..=max).contains(&height) => {}
        _ => return Err("Укажите рост в целых сантиметрах в пределах выбранного вида"),
    }
    for key in OPTIONS {
        if !catalog["options"][key].as_array().is_some_and(|list| list.contains(&look[key])) {
            return Err("Выберите черты внешности из каталога");
        }
    }
    for key in COLORS {
        if !look[key].as_str().is_some_and(|id| catalog["colors"][key].get(id).is_some()) {
            return Err("Выберите цвета внешности из палитры");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn catalog_reports_broken_rows() {
        for (path, value) in [
            ("/version", json!(2)),
            ("/heights/elf-drow", Value::Null),
            ("/heights/dragonborn/default", json!(400)),
            ("/options/face", json!(["oval", "oval"])),
            ("/options/hair", json!(["../hair"])),
            ("/colors/eyeColor/blue", json!("url(blue)")),
        ] {
            let mut catalog: Value = serde_json::from_str(SOURCE).unwrap();
            *catalog.pointer_mut(path).unwrap() = value;
            let error = parse_catalog(&catalog.to_string()).unwrap_err().to_string();
            assert!(error.contains(FILE) && error.contains(path.split('/').nth(1).unwrap()), "{error}");
        }
    }

    #[test]
    fn each_species_accepts_only_its_height_range() {
        let catalog = CATALOG.as_ref().unwrap();
        let mut look = json!({
            "version": 1, "face": "oval", "build": "balanced", "hair": "swept",
            "beard": "none", "skinTone": "honey", "eyeColor": "blue", "hairColor": "copper"
        });
        for (id, range) in catalog["heights"].as_object().unwrap() {
            let generation = json!({"speciesOptionId": id});
            for key in ["min", "default", "max"] {
                look["heightCm"] = range[key].clone();
                assert!(validate(&look, Some(&generation)).is_ok(), "{id}: {key}");
            }
            for invalid in [range["min"].as_u64().unwrap() - 1, range["max"].as_u64().unwrap() + 1] {
                look["heightCm"] = json!(invalid);
                assert!(validate(&look, Some(&generation)).is_err(), "{id}: {invalid}");
            }
        }
    }
}
