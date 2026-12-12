//! Версионированный набор вариантов героя для новых кампаний. При отсутствии
//! серверной метки применяется прежний каталог, в том числе при старом replay.

use serde_json::Value;

use crate::ruleset_config::DND_2014_RULESET_ID;

pub const PHB_2014_CORE: &str = "phb-2014-core-v1";

/// Проверка по записанному замку. Нельзя восстанавливать выбор по сценарию,
/// уровню, дате создания или наличию `creationBenefits` у героя.
pub fn active(state: &Value) -> bool {
    state.get("catalog_policy_id").and_then(Value::as_str) == Some(PHB_2014_CORE)
        && state.get("ruleset_id").and_then(Value::as_str) == Some(DND_2014_RULESET_ID)
}

/// Исходная классификация заклинаний сохранена в снимке справочника.
/// Сокращённый массив `classes` включает также необязательные выдачи TCE.
pub const SPELL_CLASSES: [(&str, &str); 8] = [
    ("bard", "бард"), ("cleric", "жрец"), ("druid", "друид"), ("paladin", "паладин"),
    ("ranger", "следопыт"), ("sorcerer", "чародей"), ("warlock", "колдун"), ("wizard", "волшебник"),
];

pub fn in_book(spell: &Value) -> bool {
    spell.get("sourceBooks").and_then(Value::as_array).is_some_and(|books| {
        books.iter().filter_map(Value::as_str).any(|book| book.eq_ignore_ascii_case("Player's Handbook"))
    })
}

pub fn class_spell(spell: &Value, class: &str) -> bool {
    let Some((_, name)) = SPELL_CLASSES.iter().find(|(id, _)| *id == class) else { return false };
    in_book(spell) && spell.get("sourceClasses").and_then(Value::as_array).is_some_and(|classes| {
        classes.iter().any(|entry| entry.as_str() == Some(*name))
    })
}

/// Подклассы двенадцати классов по PHB 2014, гл. 3. Сравнение по id карточки
/// из `dndsu-class-actions-1-12`, а не по русскому имени или порядку записей.
pub const SUBCLASSES: [&str; 40] = [
    "barbarian-put-berserka", "barbarian-put-totemnogo-voina",
    "bard-kollegiya-doblesti", "bard-kollegiya-znaniy",
    "cleric-domen-buri", "cleric-domen-voyny", "cleric-domen-zhizni", "cleric-domen-znaniy",
    "cleric-domen-obmana", "cleric-domen-prirody", "cleric-domen-sveta",
    "druid-krug-zemli", "druid-krug-luny",
    "fighter-master-boevyh-iskusstv", "fighter-misticheskiy-rytsar", "fighter-chempion",
    "monk-put-otkrytoy-ladoni", "monk-put-teni", "monk-put-chetyreh-stihiy",
    "paladin-klyatva-predannosti", "paladin-klyatva-drevnih", "paladin-klyatva-mesti",
    "ranger-ohotnik", "ranger-povelitel-zverey",
    "rogue-vor", "rogue-ubiytsa", "rogue-misticheskiy-lovkach",
    "sorcerer-nasledie-drakoney-krovi", "sorcerer-dikaya-magiya",
    "warlock-arhifeya", "warlock-ischadie", "warlock-velikiy-drevniy",
    "wizard-shkola-voploscheniya", "wizard-shkola-vyzova", "wizard-shkola-illyuzii", "wizard-shkola-nekromantii",
    "wizard-shkola-ograzhdeniya", "wizard-shkola-ocharovaniya", "wizard-shkola-preobrazovaniya", "wizard-shkola-proritsaniya",
];

/// Базовые варианты существующих групп выбора. Число выборов и уровень
/// по-прежнему проверяет модуль развития соответствующего класса.
pub const FEATURES: [&str; 38] = [
    "fighting-style-defense", "fighting-style-dueling", "fighting-style-great-weapon", "fighting-style-protection",
    "fighting-style-two-weapon", "fighting-style-archery",
    "trip-attack", "menacing-attack", "disarming-attack", "distracting-strike", "goading-attack", "lunging-attack",
    "maneuvering-attack", "pushing-attack", "sweeping-attack", "precision-attack", "feinting-attack", "rally", "parry", "riposte", "evasive-footwork",
    "careful-spell", "distant-spell", "empowered-spell", "extended-spell", "heightened-spell", "quickened-spell", "subtle-spell", "twinned-spell",
    "agonizing-blast", "repelling-blast", "eldritch-spear", "armor-of-shadows", "beguiling-influence", "devils-sight",
    "pact-tome", "pact-blade", "pact-chain",
];

/// Действия, доступные в базовой книге. Классовые карточки объединяют
/// ручной и импортированный справочники. Проверка книги дополняет проверку
/// уровня, подкласса, выбранных особенностей и статуса исполнения.
pub fn class_action(id: &str) -> bool {
    FEATURES.contains(&id) || matches!(id,
        "rage" | "reckless-attack" | "extra-attack" | "bardic-inspiration" | "countercharm" |
        "turn-undead" | "divine-intervention" | "wild-shape" | "second-wind" | "action-surge" |
        "martial-arts-strike" | "flurry-of-blows" | "patient-defense" | "step-of-the-wind" |
        "stunning-strike" | "stillness-of-mind" | "divine-sense" | "lay-on-hands" | "divine-smite" |
        "hunters-mark" | "hide-in-plain-sight" | "sneak-attack" | "cunning-dash" |
        "cunning-disengage" | "cunning-hide" | "uncanny-dodge" | "font-of-magic" |
        "arcane-recovery" | "breath-weapon" | "indomitable" |
        "barbarian-yarost" | "bard-vdohnovenie-barda" | "cleric-bozhestvennyy-kanal-izgnanie-nezhiti" |
        "druid-oblik-zverya" | "fighter-zaschita" | "fighter-vtoroe-dyhanie" | "fighter-varianty-priemov" |
        "monk-boevye-iskusstva" | "monk-postup-vetra" | "monk-terpelivaya-oborona" | "monk-shkval-udarov" |
        "monk-otrazhenie-snaryadov" | "monk-medlennoe-padenie" | "paladin-zaschita" |
        "ranger-maskirovka-na-vidu" | "rogue-hitroe-deystvie" | "rogue-neveroyatnoe-uklonenie" |
        "sorcerer-svobodnoe-zaklinatelstvo" | "sorcerer-uskorennoe-zaklinanie" |
        "warlock-dogovor-tsepi" | "warlock-odin-sredi-teney" |
        "fighter-indomitable" | "paladin-aura-of-protection" |
        "barbarian-zaschita-bez-dospehov" | "barbarian-bezrassudnaya-ataka" | "barbarian-dikiy-instinkt" | "barbarian-nepreklonnaya-yarost" |
        "cleric-bozhestvennyy-kanal" | "cleric-bozhestvennoe-vmeshatelstvo" |
        "fighter-srazhenie-bolshim-oruzhiem" | "fighter-srazhenie-dvumya-oruzhiyami" | "fighter-vsplesk-deystviy" |
        "monk-oshelomlyayuschiy-udar" | "paladin-nalozhenie-ruk" | "paladin-srazhenie-bolshim-oruzhiem" | "paladin-bozhestvennaya-kara" |
        "ranger-issledovatel-prirody" | "ranger-srazhenie-dvumya-oruzhiyami" | "rogue-nadezhnyy-talant" |
        "sorcerer-akkuratnoe-zaklinanie" | "sorcerer-dalekoe-zaklinanie" | "sorcerer-nepreodolimoe-zaklinanie" |
        "sorcerer-neulovimoe-zaklinanie" | "sorcerer-prodlennoe-zaklinanie" | "sorcerer-udvoennoe-zaklinanie" | "sorcerer-usilennoe-zaklinanie" |
        "warlock-tainstvennye-vozzvaniya" | "warlock-dogovor-grimuara" | "warlock-dogovor-klinka" | "warlock-glas-tsepnogo-mastera" |
        "warlock-kniga-drevnih-sekretov" | "warlock-ottalkivayuschiy-zaryad" | "wizard-magicheskoe-vosstanovlenie"
    ) || (id != "ranger-povelitel-zverey-pervichnyy-sputnik" && SUBCLASSES.iter().any(|prefix| {
        id.strip_prefix(*prefix).is_some_and(|suffix| suffix.starts_with('-'))
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_a_recorded_policy_and_its_edition_enable_the_filter() {
        let mut state = json!({"ruleset_id":"dnd_5e_2014", "worldTemplateId":"astohan-plains"});
        assert!(!active(&state));
        state["catalog_policy_id"] = json!(PHB_2014_CORE);
        assert!(active(&state));
        state["ruleset_id"] = json!("srd_5_2_1");
        assert!(!active(&state));
    }

    #[test]
    fn class_extensions_do_not_follow_book_membership() {
        let spell = json!({"sourceBooks":["Player's handbook"],"sourceClasses":["жрец","друид (TCE)"],"classes":["cleric","druid"]});
        assert!(class_spell(&spell, "cleric"));
        assert!(!class_spell(&spell, "druid"));
        assert!(!class_spell(&json!({"sourceBooks":["TCE"],"sourceClasses":["жрец"]}), "cleric"));
        assert!(class_action("bard-kollegiya-znaniy-ostroe-slovtso"));
        for id in ["steady-aim", "instinctive-pounce", "favored-foe", "quickened-healing", "wild-companion", "divine-spark", "pact-talisman", "ranger-povelitel-zverey-pervichnyy-sputnik"] {
            assert!(!class_action(id), "{id}");
        }
    }
}
