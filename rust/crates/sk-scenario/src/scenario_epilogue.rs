//! Составной эпилог авторской кампании (план Асстохана, 5.3;
//! `docs/astohan-scenario.md` §10).
//!
//! Эпилог складывается из абзаца развязки и абзацев судеб: Арес и правда о
//! походе, Ломар и лес, Каэлан, равнины, осведомители, Гедрик и вира. Тексты
//! лежат в данных сценария, в самих развязках: у каждой — `opening`, `plains`
//! и `fates` (варианты абзацев по ключам исхода). Набор вариантов у развязки
//! свой: у поражения нет «победных» абзацев, Гедрик и вира есть только у
//! договора. Судьбы выводятся из состояния ([`scenario_epilogue_fates`]),
//! сборка — чистая функция данных и судеб ([`compose_scenario_epilogue`]).
//! Абзац пишется только для судьбы, которую состояние называет и для которой
//! у развязки есть вариант: иначе — молчание, а не догадка.
//!
//! Модуль новый, а не перенесённый с JS. Старое поле `epilogue` развязки
//! остаётся запасным текстом: им читаются кампании, завершённые до составного
//! эпилога, и сценарий без `opening`.

use serde_json::Value;
use sk_core::js;

use crate::campaign_scenario::{campaign_scenario, npc_defeated, scenario_ending, scenario_informant_rules, scenario_progress, scenario_treaty_rules};
use crate::util::{array, head, is_str, js_len, squash, string_of};

/// Ключ факта, которым помечен составной эпилог в `epilogue_fact_keys`
/// жизненного цикла: такой эпилог записан в событии целиком и читается оттуда.
pub const SCENARIO_EPILOGUE_KEY: &str = "scenario-epilogue:v1";
/// Подпись и обещание отряда различаются и при передаче дела Совету.
/// Публичное слушание не означает, что суд уже вынес решение.
pub const ARES_FATES: [&str; 7] = ["confessed", "sworn", "revealed", "hidden", "signed_council", "sworn_council", "hearing"];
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
/// NPC, о которых говорят абзацы судеб: общая летопись их второй раз не
/// пересказывает.
const ARES_NPC: &str = "astohan-ares";
const LOMAR_NPC: &str = "astohan-lomar";
const GEDRIK_NPC: &str = "astohan-gedrik";
const FATE_GROUPS: [&str; 7] = ["ares", "lomar", "kaelan", "tear", "gedrik", "wergild", "informants"];
const TEXT_MIN: usize = 20;
const TEXT_MAX: usize = 1_000;

// ---------------------------------------------------------------------------
// Судьбы линий 5.1/5.2 — то, что записал редьюсер (`line_outcomes`):
// исход линии Ломара (`"dissuaded" | "barrier_broken" | "defeated"`),
// судьба Гедрика по договору (`"surrendered" | "protected"`; `None` — выбора
// не было) и фактически уплаченная отрядом вира в медных монетах.
use crate::line_outcomes::{gedrik_outcome, lomar_outcome, wergild_paid_cp};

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
    /// Условия клятвы, если вместо полной виры внесён задаток.
    pub wergild_oath: Option<String>,
    /// Решения по раскрытым осведомителям в порядке данных сценария.
    pub informants: Vec<(String, &'static str)>,
}

/// Абзац эпилога, ключ факта, на котором он стоит, и NPC, о которых он.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EpiloguePart {
    pub key: String,
    pub text: String,
    pub npc_ids: Vec<String>,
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

    /// NPC, о судьбе которых уже сказано в абзацах.
    pub fn npc_ids(&self) -> Vec<&str> {
        self.parts.iter().flat_map(|part| part.npc_ids.iter().map(String::as_str)).collect()
    }
}

fn clean(value: Option<&Value>, maximum: usize) -> String {
    head(&squash(&js::s(value)), maximum)
}

fn known(list: &[&'static str], value: &str) -> Option<&'static str> {
    list.iter().find(|entry| **entry == value).copied()
}

/// Правда об Аресе. «Раскрыта» — условие `truth` договора по найденным тайнам
/// (`scenario_found_clue_ids`: находка или рассказ хранителя), как его читает
/// сам договор; заготовка тайны в памяти мира находкой не считается.
/// `None` — у сценария нет договора с условием правды.
fn ares_fate(state: &Value) -> Option<&'static str> {
    let treaty = scenario_treaty_rules(state)?;
    let has_flag = |flag: &str| {
        let matches = |entry: &Value| array(entry.get("flags")).iter().any(|item| is_str(Some(item), flag));
        match state.get("dialogues") {
            Some(Value::Object(map)) => map.values().any(matches),
            Some(Value::Array(items)) => items.iter().any(matches),
            _ => false,
        }
    };
    let council = crate::protected_npcs::crown_independent(state);
    Some(if has_flag(SIGNED_CONFESSION_FLAG) {
        if council { "signed_council" } else { "confessed" }
    } else if has_flag("astohan-public-hearing") {
        "hearing"
    } else if js::is_true(treaty.get("concluded")) {
        if council { "sworn_council" } else { "sworn" }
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

/// Решения по осведомителям в порядке данных сценария — только по тем, кого
/// отряд раскрыл (найдена тайна осведомителя, `scenario_informant_rules`):
/// нераскрытого эпилог не называет.
fn informant_fates(state: &Value) -> Vec<(String, &'static str)> {
    let decided = state.get("scenario_attention").and_then(|ledger| ledger.get("informants"));
    scenario_informant_rules(state)
        .iter()
        .filter(|informant| js::is_true(informant.get("revealed")))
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
    let wergild_cp = wergild_paid_cp(state);
    let wergild = &state[crate::line_outcomes::SCENARIO_LINES_KEY]["wergild"];
    let wergild_oath = match (wergild_cp, wergild["promised_cp"].as_i64()) {
        (Some(paid), Some(debt)) if wergild["oath"] == true && debt > 0 && gedrik_outcome(state) == Some("protected") => {
            Some(wergild_oath_summary(state, paid, debt))
        }
        _ => None,
    };
    Some(EpilogueFates {
        ending: string_of(ending.get("id")),
        ares: ares_fate(state),
        lomar: lomar_fate(state),
        kaelan: kaelan_fate(state, scenario),
        tear_held: tear_held(state, scenario),
        gedrik: gedrik_outcome(state).and_then(|outcome| known(&GEDRIK_FATES, outcome)),
        wergild_cp,
        wergild_oath,
        informants: informant_fates(state),
    })
}

/// Сумма в монетах D&D: `12 зм 5 см`.
pub fn coins_label(copper: i64) -> String {
    let (gold, silver, copper) = (copper / 100, copper % 100 / 10, copper % 10);
    let parts: Vec<String> = [(gold, "зм"), (silver, "см"), (copper, "мм")].iter().filter(|(amount, _)| *amount > 0).map(|(amount, unit)| format!("{amount} {unit}")).collect();
    parts.join(" ")
}

/// Один текст для публичного факта и развязки. Срок назван в условиях
/// клятвы, суммы берём из расчёта команды или из уже записанного договора.
pub fn wergild_oath_summary(state: &Value, paid: i64, debt: i64) -> String {
    let oath = crate::scenario_lines::treaty_terms_rules(state)
        .and_then(|terms| terms.pointer("/wergild/promise_text"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    format!("Саргат получил задаток {}. Остаток виры — {}. {oath}", coins_label(paid), coins_label(debt)).trim_end().to_string()
}

/// Эпилог из данных сценария и судеб. `None` — у развязки нет составных
/// частей (`opening`): тогда действует прежнее поле `epilogue`.
pub fn compose_scenario_epilogue(scenario: &Value, fates: &EpilogueFates) -> Option<ComposedEpilogue> {
    let ending = array(scenario.get("endings")).iter().find(|entry| is_str(entry.get("id"), &fates.ending))?;
    let opening = clean(ending.get("opening"), TEXT_MAX);
    if opening.is_empty() {
        return None;
    }
    let variants = ending.get("fates");
    let variant = |group: &str, fate: &str| clean(variants.and_then(|all| all.get(group)).and_then(|group| group.get(fate)), TEXT_MAX);
    let knight = string_of(scenario.get("knight").and_then(|knight| knight.get("npc_id")));
    let mut parts = vec![EpiloguePart { key: format!("scenario-ending:{}", fates.ending), text: opening, npc_ids: Vec::new() }];
    let mut push = |key: String, text: String, npc: &str| {
        if !text.is_empty() {
            parts.push(EpiloguePart { key, text, npc_ids: if npc.is_empty() { Vec::new() } else { vec![npc.to_string()] } });
        }
    };
    for (group, fate, npc) in [
        ("ares", fates.ares, ARES_NPC),
        ("lomar", fates.lomar, LOMAR_NPC),
        ("kaelan", fates.kaelan, knight.as_str()),
        ("tear", fates.tear_held.then_some("held"), ""),
    ] {
        if let Some(fate) = fate {
            push(format!("scenario-fate:{group}:{fate}"), variant(group, fate), npc);
        }
    }
    push(format!("scenario-fate:plains:{}", fates.ending), clean(ending.get("plains"), TEXT_MAX), "");
    if let Some(fate) = fates.gedrik {
        push(format!("scenario-fate:gedrik:{fate}"), variant("gedrik", fate), GEDRIK_NPC);
    }
    if let Some(oath) = fates.wergild_oath.as_ref().filter(|_| fates.ending == "treaty") {
        push("scenario-fate:wergild:oath".into(), oath.clone(), "");
    } else if let Some(amount) = fates.wergild_cp.filter(|amount| *amount > 0) {
        let text = variant("wergild", "paid");
        push(format!("scenario-fate:wergild:paid:{amount}"), if text.is_empty() { text } else { text.replace("{amount}", &coins_label(amount)) }, "");
    }
    let informants = variants.and_then(|all| all.get("informants"));
    let informant_npcs = array(scenario.get("attention").and_then(|attention| attention.get("informants")));
    for (id, fate) in &fates.informants {
        let npc = informant_npcs.iter().find(|entry| is_str(entry.get("id"), id)).map(|entry| string_of(entry.get("npc_id"))).unwrap_or_default();
        push(format!("scenario-fate:informant:{id}:{fate}"), clean(informants.and_then(|all| all.get(id)).and_then(|entry| entry.get(*fate)), TEXT_MAX), &npc);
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

/// Хотя бы один вариант, все — из словаря судьбы, у каждого — текст. Так
/// пишется судьба, часть исходов которой у развязки невозможна (клятва
/// договора — только у договора).
fn some_variants_ok(group: Option<&Value>, variants: &[&str]) -> bool {
    let Some(Value::Object(map)) = group else { return false };
    !map.is_empty() && map.iter().all(|(variant, text)| variants.contains(&variant.as_str()) && text_ok(Some(text)))
}

/// Варианты судеб одной развязки.
fn validate_fates(fates: &Value, place: &str) -> Result<(), String> {
    let Value::Object(groups) = fates else { return invalid(format!("{place}.fates")) };
    for (group, value) in groups {
        let place = format!("{place}.fates.{group}");
        let ok = match group.as_str() {
            "ares" => some_variants_ok(Some(value), &ARES_FATES),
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

/// Составные части развязок: у каждой развязки `opening` и `plains`, если они
/// есть хоть у одной; `fates` развязки — варианты известных судеб.
pub(crate) fn validate_epilogue_parts(endings: &[Value], sid: &str) -> Result<(), String> {
    let composed = endings.iter().any(|ending| ["opening", "plains", "fates"].iter().any(|key| ending.get(*key).is_some()));
    if !composed {
        return Ok(());
    }
    for ending in endings {
        let place = format!("{sid}/{}", string_of(ending.get("id")));
        if !text_ok(ending.get("opening")) || !text_ok(ending.get("plains")) {
            return invalid(format!("{place}: opening и plains — абзацы эпилога"));
        }
        if let Some(fates) = ending.get("fates") {
            validate_fates(fates, &place)?;
        }
    }
    Ok(())
}
