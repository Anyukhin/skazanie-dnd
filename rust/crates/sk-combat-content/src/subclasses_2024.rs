//! Новые герои 2024 выбирают специализацию с третьего уровня. Это
//! справочный выбор, он не подключает одноимённые механики редакции 2014.
use serde_json::Value;
use sk_core::content::{parse_json, ContentError, ContentResult};
use sk_ruleset::character_creation_class_options::PHB_2014_CLASS_KEYS;
use std::{collections::HashSet, sync::LazyLock};

pub const VERSION: &str = "phb-2024-v1";
pub const LEVEL: i64 = 3;
pub const FILE: &str = "data/subclasses-2024.json";
const RAW: &str = include_str!("../../../../data/subclasses-2024.json");
static OPTIONS: LazyLock<ContentResult<Vec<Value>>> = LazyLock::new(|| parse(RAW));

fn parse(raw: &str) -> ContentResult<Vec<Value>> {
    let mut catalog = parse_json(FILE, raw)?;
    if catalog["version"] != VERSION || catalog["subclassLevel"] != LEVEL {
        return Err(ContentError::new(FILE, "неизвестная версия или уровень"));
    }
    let options = catalog["options"].as_array_mut().ok_or_else(|| ContentError::new(FILE, "нет списка вариантов"))?;
    let mut ids = HashSet::new();
    let mut names = HashSet::new();
    let mut classes = HashSet::new();
    for (index, option) in options.iter().enumerate() {
        let field = |key: &str| option[key].as_str().unwrap_or_default();
        let class = field("classKey");
        let id = field("id");
        let name = field("name");
        if !PHB_2014_CLASS_KEYS.contains(&class)
            || !id.starts_with(&format!("2024-{class}-"))
            || !ids.insert(id)
            || !name.ends_with(" (2024)")
            || !names.insert((class, name))
            || field("description").trim().is_empty()
            || !matches!(field("sourceUrl").strip_prefix("https://www.dndbeyond.com/sources/dnd/"), Some("phb-2024" | "frhof" | "rthw" | "au"))
            || field("mechanicsSupport") != "ruling-only"
        {
            return Err(ContentError::at(FILE, format!("options[{index}] {id}"), "неверная запись подкласса"));
        }
        classes.insert(class);
    }
    if classes.len() != PHB_2014_CLASS_KEYS.len() {
        return Err(ContentError::new(FILE, "не все классы представлены"));
    }
    Ok(std::mem::take(options))
}

pub fn check_subclasses() -> ContentResult<()> {
    OPTIONS.as_ref().map(|_| ()).map_err(Clone::clone)
}

pub fn active(actor: Option<&Value>) -> bool {
    actor.and_then(|hero| hero.get("subclassCatalogVersion")).and_then(Value::as_str) == Some(VERSION)
}

pub fn for_class(class: &str) -> impl Iterator<Item = &'static Value> + '_ {
    OPTIONS.as_ref().expect("проверенный каталог 2024").iter().filter(move |entry| entry["classKey"] == class)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_listed_sources_and_unique_ids() {
        let mut catalog = parse_json(FILE, RAW).unwrap();
        assert_eq!(parse(RAW).unwrap().len(), 70);
        for (field, value) in [("sourceUrl", "homebrew"), ("mechanicsSupport", "verified"), ("classKey", "monk")] {
            let mut bad = catalog.clone();
            bad["options"][0][field] = json!(value);
            assert!(parse(&bad.to_string()).is_err());
        }
        catalog["options"][1] = catalog["options"][0].clone();
        assert!(parse(&catalog.to_string()).is_err());
    }
}
