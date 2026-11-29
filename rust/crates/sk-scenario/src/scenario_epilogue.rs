//! Составной эпилог авторской кампании (план Асстохана, 5.3;
//! `docs/astohan-scenario.md` §10).
//!
//! Эпилог складывается из абзаца развязки и абзацев судеб: Арес и правда о
//! походе, Ломар и лес, Каэлан, равнины, осведомители, Гедрик и вира. Тексты
//! лежат в данных сценария: у каждой развязки `opening` и `plains`, общие
//! варианты судеб — `ending_fates` по ключам исхода. Судьбы выводятся из
//! состояния ([`scenario_epilogue_fates`]), сборка — чистая функция данных и
//! судеб ([`compose_scenario_epilogue`]). Абзац пишется только для судьбы,
//! которую состояние называет: судьба не названа — абзаца нет.
//!
//! Модуль новый, а не перенесённый с JS. Старое поле `epilogue` развязки
//! остаётся запасным текстом: им читаются кампании, завершённые до составного
//! эпилога, и сценарий без `opening`.

use serde_json::Value;
use sk_core::js;

use crate::campaign_scenario::{campaign_scenario, npc_defeated, scenario_ending, scenario_progress, scenario_treaty_rules};
use crate::util::{array, head, is_str, js_len, squash, string_of};

/// Ключ факта, которым помечен составной эпилог в `epilogue_fact_keys`
/// жизненного цикла: такой эпилог записан в событии целиком и читается оттуда.
pub const SCENARIO_EPILOGUE_KEY: &str = "scenario-epilogue:v1";
/// Правда об Аресе: признание его рукой, клятва отряда в договоре, правда
/// известна только отряду, правда скрыта.
pub const ARES_FATES: [&str; 4] = ["confessed", "sworn", "revealed", "hidden"];
/// Ломар и лес: три исхода развилки линии А и «линия не тронута».
pub const LOMAR_FATES: [&str; 4] = ["dissuaded", "barrier_broken", "defeated", "untouched"];
/// Каэлан: освобождён, уничтожен, замок стоит.
pub const KAELAN_FATES: [&str; 3] = ["released", "destroyed", "untouched"];
/// Гедрик в договоре: выдан дракону или защищён отрядом.
pub const GEDRIK_FATES: [&str; 2] = ["surrendered", "protected"];
/// Решение по осведомителю (`ResolveScenarioInformant`).
pub const INFORMANT_FATES: [&str; 3] = ["expose", "release", "turn"];

/// Флаг разговора с Аресом: король подписал признание.
const SIGNED_CONFESSION_FLAG: &str = "ares-signed-confession";
/// Узел линии Ломара: пока он не пройден, линия не тронута.
const LOMAR_LINE_BEAT: &str = "line-tree";
const FATE_GROUPS: [&str; 7] = ["ares", "lomar", "kaelan", "tear", "gedrik", "wergild", "informants"];
const TEXT_MIN: usize = 20;
const TEXT_MAX: usize = 1_000;

// ---------------------------------------------------------------------------
// Судьбы линий 5.1/5.2. Ведущий подключит `line_outcomes` после слияния
// 5.1/5.2: эти три функции заменятся вызовами
// `crate::line_outcomes::{lomar_outcome, gedrik_outcome, wergild_paid_cp}`.

/// `"dissuaded" | "barrier_broken" | "defeated"`.
fn lomar_outcome(_state: &Value) -> Option<&'static str> {
    None
}

/// `"surrendered" | "protected"`.
fn gedrik_outcome(_state: &Value) -> Option<&'static str> {
    None
}

/// Уплаченная вира в медных монетах.
fn wergild_paid_cp(_state: &Value) -> Option<i64> {
    None
}

// ---------------------------------------------------------------------------

/// Судьбы, из которых собирается эпилог. `None` у судьбы — состояние её не
/// называет, и абзаца о ней нет.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EpilogueFates {
    /// Id развязки (`slain`, `banished`, `treaty`, `defeat`).
    pub ending: String,
    pub ares: Option<&'static str>,
    pub lomar: Option<&'static str>,
    pub kaelan: Option<&'static str>,
    /// Слеза рыцаря (награда упокоения) у кого-то из героев.
    pub tear_held: bool,
    pub gedrik: Option<&'static str>,
    pub wergild_cp: Option<i64>,
    /// Решения по осведомителям в порядке данных сценария.
    pub informants: Vec<(String, &'static str)>,
}

/// Абзац эпилога и ключ факта, на котором он стоит.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EpiloguePart {
    pub key: String,
    pub text: String,
}

/// Составной эпилог: абзацы по порядку.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ComposedEpilogue {
    pub parts: Vec<EpiloguePart>,
}

impl ComposedEpilogue {
    /// Текст эпилога: абзацы через пробел (экран финала — один абзац текста).
    pub fn text(&self) -> String {
        self.parts.iter().map(|part| part.text.as_str()).collect::<Vec<_>>().join(" ")
    }

    /// Ключи фактов: метка составного эпилога, затем ключ каждого абзаца.
    pub fn fact_keys(&self) -> Vec<String> {
        std::iter::once(SCENARIO_EPILOGUE_KEY.to_string()).chain(self.parts.iter().map(|part| part.key.clone())).collect()
    }

    /// Абзац по ключу факта.
    pub fn part(&self, key: &str) -> Option<&str> {
        self.parts.iter().find(|part| part.key == key).map(|part| part.text.as_str())
    }
}

fn clean(value: Option<&Value>, maximum: usize) -> String {
    head(&squash(&js::s(value)), maximum)
}

fn known(list: &[&'static str], value: &str) -> Option<&'static str> {
    list.iter().find(|entry| **entry == value).copied()
}

/// Правда об Аресе. `None` — у сценария нет договора с условием правды.
fn ares_fate(state: &Value) -> Option<&'static str> {
    let treaty = scenario_treaty_rules(state)?;
    let signed = match state.get("dialogues") {
        Some(Value::Object(map)) => map.values().any(|entry| array(entry.get("flags")).iter().any(|flag| is_str(Some(flag), SIGNED_CONFESSION_FLAG))),
        Some(Value::Array(items)) => items.iter().any(|entry| array(entry.get("flags")).iter().any(|flag| is_str(Some(flag), SIGNED_CONFESSION_FLAG))),
        _ => false,
    };
    Some(if signed {
        "confessed"
    } else if js::is_true(treaty.get("concluded")) {
        "sworn"
    } else if js::is_true(treaty.get("truth_revealed")) {
        "revealed"
    } else {
        "hidden"
    })
}

/// Ломар и лес: исход развилки, а без него — «не тронута», пока узел линии
/// не пройден. Пройденный узел без названного исхода абзаца не даёт.
fn lomar_fate(state: &Value) -> Option<&'static str> {
    if let Some(outcome) = lomar_outcome(state) {
        return known(&LOMAR_FATES, outcome);
    }
    let progress = scenario_progress(state)?;
    let beat = progress.beats.iter().find(|beat| beat.id == LOMAR_LINE_BEAT)?;
    (!beat.completed).then_some("untouched")
}

/// Каэлан: отпущен (`ScenarioKnightReleased`), пал в бою, иначе замок стоит.
fn kaelan_fate(state: &Value, scenario: &Value) -> Option<&'static str> {
    let knight = scenario.get("knight").filter(|knight| knight.is_object())?;
    if js::is_true(state.get("scenario_knight").and_then(|ledger| ledger.get("released"))) {
        return Some("released");
    }
    Some(if npc_defeated(state, knight.get("npc_id")) { "destroyed" } else { "untouched" })
}

/// Награда упокоения рыцаря лежит в снаряжении кого-то из героев.
fn tear_held(state: &Value, scenario: &Value) -> bool {
    let catalog_id = clean(scenario.get("knight").and_then(|knight| knight.pointer("/release/reward/catalog_id")), 160);
    if catalog_id.is_empty() {
        return false;
    }
    array(state.get("players")).iter().flat_map(|hero| array(hero.get("inventory"))).any(|item| {
        let id = clean(item.get("catalog_id").or_else(|| item.get("catalogId")), 160);
        id == catalog_id && !matches!(item.get("quantity"), Some(quantity) if js::number(Some(quantity)) <= 0.0)
    })
}

/// Решения по осведомителям в порядке данных сценария.
fn informant_fates(state: &Value, scenario: &Value) -> Vec<(String, &'static str)> {
    let decided = state.get("scenario_attention").and_then(|ledger| ledger.get("informants"));
    array(scenario.get("attention").and_then(|attention| attention.get("informants")))
        .iter()
        .filter_map(|informant| {
            let id = string_of(informant.get("id"));
            let outcome = clean(decided.and_then(|decided| decided.get(&id)), 20);
            known(&INFORMANT_FATES, &outcome).map(|outcome| (id, outcome))
        })
        .collect()
}

/// Судьбы кампании по сценарию после развязки. `None` — развязки ещё нет или
/// кампания не по сценарию.
pub fn scenario_epilogue_fates(state: &Value) -> Option<EpilogueFates> {
    let scenario = campaign_scenario(state)?;
    let ending = scenario_ending(state)?;
    Some(EpilogueFates {
        ending: string_of(ending.get("id")),
        ares: ares_fate(state),
        lomar: lomar_fate(state),
        kaelan: kaelan_fate(state, scenario),
        tear_held: tear_held(state, scenario),
        gedrik: gedrik_outcome(state).and_then(|outcome| known(&GEDRIK_FATES, outcome)),
        wergild_cp: wergild_paid_cp(state).filter(|amount| *amount > 0),
        informants: informant_fates(state, scenario),
    })
}

/// Сумма в монетах D&D: `12 зм 5 см`.
pub fn coins_label(copper: i64) -> String {
    let (gold, silver, copper) = (copper / 100, copper % 100 / 10, copper % 10);
    let parts: Vec<String> = [(gold, "зм"), (silver, "см"), (copper, "мм")].iter().filter(|(amount, _)| *amount > 0).map(|(amount, unit)| format!("{amount} {unit}")).collect();
    parts.join(" ")
}

/// Эпилог из данных сценария и судеб. `None` — у развязки нет составных
/// частей (`opening`): тогда действует прежнее поле `epilogue`.
pub fn compose_scenario_epilogue(scenario: &Value, fates: &EpilogueFates) -> Option<ComposedEpilogue> {
    let ending = array(scenario.get("endings")).iter().find(|entry| is_str(entry.get("id"), &fates.ending))?;
    let opening = clean(ending.get("opening"), TEXT_MAX);
    if opening.is_empty() {
        return None;
    }
    let shared = scenario.get("ending_fates");
    let mut parts = vec![EpiloguePart { key: format!("scenario-ending:{}", fates.ending), text: opening }];
    let mut push = |key: String, text: String| {
        if !text.is_empty() {
            parts.push(EpiloguePart { key, text });
        }
    };
    let variant = |group: &str, fate: &str| clean(shared.and_then(|shared| shared.get(group)).and_then(|group| group.get(fate)), TEXT_MAX);
    for (group, fate) in [("ares", fates.ares), ("lomar", fates.lomar), ("kaelan", fates.kaelan), ("tear", fates.tear_held.then_some("held"))] {
        if let Some(fate) = fate {
            push(format!("scenario-fate:{group}:{fate}"), variant(group, fate));
        }
    }
    push(format!("scenario-fate:plains:{}", fates.ending), clean(ending.get("plains"), TEXT_MAX));
    if let Some(fate) = fates.gedrik {
        push(format!("scenario-fate:gedrik:{fate}"), variant("gedrik", fate));
    }
    if let Some(amount) = fates.wergild_cp.filter(|amount| *amount > 0) {
        let text = variant("wergild", "paid");
        push(format!("scenario-fate:wergild:paid:{amount}"), if text.is_empty() { text } else { text.replace("{amount}", &coins_label(amount)) });
    }
    let informants = shared.and_then(|shared| shared.get("informants"));
    for (id, fate) in &fates.informants {
        push(format!("scenario-fate:informant:{id}:{fate}"), clean(informants.and_then(|all| all.get(id)).and_then(|entry| entry.get(*fate)), TEXT_MAX));
    }
    Some(ComposedEpilogue { parts })
}

/// Составной эпилог кампании по её состоянию.
pub fn scenario_composed_epilogue(state: &Value) -> Option<ComposedEpilogue> {
    compose_scenario_epilogue(campaign_scenario(state)?, &scenario_epilogue_fates(state)?)
}

// ---------------------------------------------------------------------------
// Проверка данных

fn invalid<T>(message: impl AsRef<str>) -> Result<T, String> {
    Err(format!("Сценарий кампании: {}", message.as_ref()))
}

fn text_ok(value: Option<&Value>) -> bool {
    matches!(value, Some(Value::String(_))) && (TEXT_MIN..=TEXT_MAX).contains(&js_len(&clean(value, TEXT_MAX + 1)))
}

fn id_ok(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80 && id.chars().all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-' || ch == '_')
}

/// Ровно этот набор вариантов, у каждого — текст абзаца.
fn variants_ok(group: Option<&Value>, variants: &[&str]) -> bool {
    let Some(Value::Object(map)) = group else { return false };
    map.len() == variants.len() && variants.iter().all(|variant| text_ok(map.get(*variant)))
}

/// Составные части развязок: у каждой развязки `opening` и `plains`, если они
/// есть хоть у одной; `ending_fates` — полные наборы вариантов известных судеб.
pub(crate) fn validate_epilogue_parts(scenario: &Value, endings: &[Value], sid: &str) -> Result<(), String> {
    let composed = endings.iter().any(|ending| ending.get("opening").is_some() || ending.get("plains").is_some());
    if composed {
        for ending in endings {
            if !text_ok(ending.get("opening")) || !text_ok(ending.get("plains")) {
                return invalid(format!("{sid}/{}: opening и plains — абзацы эпилога", string_of(ending.get("id"))));
            }
        }
    }
    let Some(fates) = scenario.get("ending_fates") else { return Ok(()) };
    let Value::Object(groups) = fates else { return invalid(format!("{sid}: ending_fates")) };
    if !composed {
        return invalid(format!("{sid}: ending_fates без opening у развязок"));
    }
    for (group, value) in groups {
        let place = format!("{sid}/ending_fates.{group}");
        let ok = match group.as_str() {
            "ares" => variants_ok(Some(value), &ARES_FATES),
            "lomar" => variants_ok(Some(value), &LOMAR_FATES),
            "kaelan" => variants_ok(Some(value), &KAELAN_FATES),
            "tear" => variants_ok(Some(value), &["held"]),
            "gedrik" => variants_ok(Some(value), &GEDRIK_FATES),
            "wergild" => variants_ok(Some(value), &["paid"]) && js::s(value.get("paid")).contains("{amount}"),
            // Запись без осведомителя в `attention` просто не используется
            // (как и у JS-каталога, где осведомителей можно убрать); что
            // тексты есть у каждого осведомителя Асстохана, держит тест данных.
            "informants" => match value {
                Value::Object(map) => map.iter().all(|(id, entry)| id_ok(id) && variants_ok(Some(entry), &INFORMANT_FATES)),
                _ => false,
            },
            _ => return invalid(format!("{place}: неизвестная судьба (известны {})", FATE_GROUPS.join(", "))),
        };
        if !ok {
            return invalid(format!("{place}: варианты судьбы и абзацы от {TEXT_MIN} до {TEXT_MAX} знаков"));
        }
    }
    Ok(())
}
