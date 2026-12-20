//! План Асстохана, 5.4 «Встречи по месту» (находка П8): состав встречи из
//! таблицы места сценария, а не из общей темы.
//!
//! Таблица — варианты `{ id, weight, creatures: [{ id, min, max }] }` для одной
//! редакции бестиария (`srd_5_2_1` или `dnd_5e_2014`). Вход сборщика — тот же,
//! что у [`super::assemble_encounter`] (сцена, отряд, сложность, тема, сид,
//! редакция) и проверяется той же функцией; бюджет — прежний: SRD 5.2.1 —
//! опыт на героя по уровню (смертельный тир — множитель к high), 2014 —
//! интервал сложности группы с множителем числа противников. Новое только
//! одно: **вариант и число существ выбирают кости сервера** (`sk-dice`) — вес
//! варианта и число каждого существа в пределах `min..max`, урезанных так,
//! чтобы состав оставался в бюджете и в пределе числа существ. Расстановка —
//! прежняя: подрайон боя, по эту сторону дверей и окон, крупное тело не
//! поперёк стены (инвариант `AGENTS.md` §5).
//!
//! Запрещённые типы существ (`forbidden`, у Асстохана — драконы: Саргат
//! последний в роду) не выходят ни из таблицы, ни из темы:
//! [`assemble_encounter_excluding`] — прежняя сборка по теме без этих типов;
//! пустой список — прежний путь байт в байт.
//!
//! Прежние функции сборщика здесь не меняются: модуль — дочерний и пользуется
//! ими как есть.

use std::collections::HashMap;

use serde_json::{json, Map, Value};
use sk_combat_base::combat_lab_encounter_math::{challenge_rating_value, encounter_interval, encounter_multiplier, party_thresholds_2014};
use sk_combat_base::dndsu_2014_content::default_dndsu_2014_content;
use sk_combat_content::combat_lab_monsters::enemy_from_2014;
use sk_core::{js, MechanicsSupport};
use sk_geometry::actor_footprint::footprint_metadata_for_size;

use super::{
    deterministic_enemy_placements, deterministic_order, difficulty_label_value, digest, enemy_from, enemy_id, is_no_safe_placement, loadout_for, safe_placement_cells, slug_of, spawn_bounds,
    srd_block, srd_difficulty, validate_input, with_placements, AssembleFailure, EncounterAssemblyError, Validated, DEADLY_BUDGET_MULTIPLIER, DEADLY_DIFFICULTY,
    ENCOUNTER_ASSEMBLER_LIMITS, ENCOUNTER_PROPOSAL_VERSION, SRD_5_2_1_SOURCE, XP_BUDGET_PER_CHARACTER,
};

/// Редакции, для которых место может держать свою таблицу.
pub const PLACE_TABLE_RULESETS: [&str; 2] = ["srd_5_2_1", "dnd_5e_2014"];

/// Ключ таблицы места по редакции кампании: всё, что не 2014, собирается по
/// SRD 5.2.1 (как у [`super::assemble_encounter`]).
pub fn place_table_ruleset(ruleset_id: Option<&Value>) -> &'static str {
    if ruleset_id.and_then(Value::as_str) == Some("dnd_5e_2014") {
        "dnd_5e_2014"
    } else {
        "srd_5_2_1"
    }
}

/// Назначения бросков состава (в стенограмме костей).
pub const VARIANT_ROLL_PURPOSE: &str = "encounter-table:variant";
pub const COUNT_ROLL_PURPOSE: &str = "encounter-table:count";

fn failure(message: impl Into<String>, code: &str) -> AssembleFailure {
    AssembleFailure::Assembly(EncounterAssemblyError::new(message, code))
}

/// Предел числа существ встречи места: не больше двух на героя плюс вожак
/// (и не больше общего предела сборщика, 12). Связная группа, а не толпа:
/// бой по таблице не растягивается на час.
pub const PLACE_TABLE_CREATURES_PER_HERO: usize = 2;
pub const PLACE_TABLE_LEADERS: usize = 1;

/// Запись существа в бестиарии редакции.
#[derive(Clone, Debug)]
struct Creature {
    id: String,
    /// Имя существа в сцене поверх листа (`name` в таблице: «Морской змей» на
    /// листе водяного элементаля) — лист, бюджет и механика прежние.
    name: Option<String>,
    xp: i64,
    creature_type: String,
    /// Существо доступно отряду: опыт больше нуля, ПО не выше уровня отряда
    /// (2014, как `selectEncounterRoster`), тип не запрещён.
    available: bool,
    record: Option<&'static Value>,
}

/// Существо бестиария по id редакции: запись SRD 5.2.1 или 2014.
fn catalog_record(ruleset: &str, id: &str) -> Option<&'static Value> {
    if ruleset == "dnd_5e_2014" {
        let content = default_dndsu_2014_content().ok()?;
        return content.get("monsters").and_then(Value::as_array)?.iter().find(|record| record.get("id").and_then(Value::as_str) == Some(id));
    }
    srd_block(id)
}

fn creature_type_of(record: &Value) -> String {
    js::s(record.get("creature_type")).to_lowercase()
}

fn forbidden_type(record: &Value, forbidden: &[String]) -> bool {
    let kind = creature_type_of(record);
    forbidden.iter().any(|entry| entry.trim().to_lowercase() == kind)
}

/// Статус боевого листа существа: SRD-проекция исполняется движком целиком,
/// у записи 2014 — `mechanics_status` врага движка (`enemy_from_2014`).
fn sheet_status(ruleset: &str, record: &Value) -> MechanicsSupport {
    if ruleset == "dnd_5e_2014" {
        let enemy = enemy_from_2014(record, Some(&json!({ "x": 0, "y": 0 })), 0.0);
        return MechanicsSupport::of(enemy.get("mechanics_status")).unwrap_or(MechanicsSupport::RulingOnly);
    }
    MechanicsSupport::Verified
}

/// Проверка таблицы места против бестиария редакции: каждое существо есть в
/// каталоге, его лист исполняется в бою (`verified` или `partial`), опыт больше нуля, тип
/// не запрещён сценарием. Форму таблицы (веса, пределы) проверяет каталог
/// сценария; здесь — то, что знает только сборщик.
pub fn check_place_table(ruleset: &str, variants: &[Value], forbidden: &[String]) -> Result<(), String> {
    if !PLACE_TABLE_RULESETS.contains(&ruleset) {
        return Err(format!("таблица для неизвестной редакции {ruleset}"));
    }
    if variants.is_empty() {
        return Err(format!("{ruleset}: пустая таблица"));
    }
    for variant in variants {
        let variant_id = js::s(variant.get("id"));
        for creature in variant.get("creatures").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]) {
            let id = js::s(creature.get("id"));
            let Some(record) = catalog_record(ruleset, &id) else {
                return Err(format!("{ruleset}/{variant_id}: существа {id} нет в бестиарии редакции"));
            };
            if js::number(record.get("xp")) <= 0.0 {
                return Err(format!("{ruleset}/{variant_id}: у {id} нет опыта — бюджет встречи его не видит"));
            }
            if forbidden_type(record, forbidden) {
                return Err(format!("{ruleset}/{variant_id}: {id} — запрещённый сценарием тип {}", creature_type_of(record)));
            }
            // Бестиарий 2014 почти весь `partial` (черты вроде «Тонкого нюха»
            // движок не исполняет — ограничение видно в листе); `heuristic` и
            // `ruling-only` бой не исполняет вовсе.
            let status = sheet_status(ruleset, record);
            if !status.is_executable() {
                return Err(format!("{ruleset}/{variant_id}: лист {id} — {}, бой его не исполняет", status.as_str()));
            }
        }
    }
    Ok(())
}

/// Бюджет встречи — прежний: SRD — опыт на героя (смертельный тир — ×2), 2014 —
/// верхняя граница интервала сложности группы (смертельный — нижняя ×2).
struct Budget {
    classic: bool,
    limit: f64,
    party_size: f64,
    /// 2014: множитель и сырой опыт входят в отчёт угрозы.
    lower: f64,
}

impl Budget {
    fn of(validated: &Validated) -> Result<Self, AssembleFailure> {
        let party_size = validated.party.len() as f64;
        if validated.classic {
            let levels: Vec<Value> = validated.party.iter().map(|member| Value::from(member.level)).collect();
            let thresholds = party_thresholds_2014(&levels)?;
            let interval = encounter_interval(validated.difficulty, &thresholds)?;
            let limit = if interval.upper.is_finite() { interval.upper } else { interval.lower * 2.0 };
            return Ok(Self { classic: true, limit, party_size, lower: interval.lower });
        }
        let srd: i64 = validated.party.iter().map(|member| XP_BUDGET_PER_CHARACTER[(member.level - 1) as usize][srd_difficulty(validated.difficulty)]).sum();
        let limit = if validated.difficulty == DEADLY_DIFFICULTY { srd * DEADLY_BUDGET_MULTIPLIER } else { srd };
        // У SRD 5.2.1 бюджет — один потолок без нижней границы: состав —
        // как выпал на костях в пределах потолка.
        Ok(Self { classic: false, limit: limit as f64, party_size, lower: 0.0 })
    }

    fn raw(creatures: &[Creature], counts: &[usize]) -> f64 {
        creatures.iter().zip(counts).map(|(creature, count)| creature.xp as f64 * *count as f64).sum()
    }

    fn multiplier(&self, total: usize) -> f64 {
        if self.classic {
            encounter_multiplier(total as f64, self.party_size)
        } else {
            1.0
        }
    }

    /// Опыт состава так, как его меряет бюджет редакции.
    fn cost(&self, creatures: &[Creature], counts: &[usize]) -> f64 {
        let total: usize = counts.iter().sum();
        Self::raw(creatures, counts) * self.multiplier(total)
    }
}

/// Вариант таблицы, разобранный против бестиария.
struct Variant {
    id: String,
    /// Вариант встречи прихода (`arrival: true`): то, что обещает текст
    /// прихода места, выходит всегда, а не по весу.
    arrival: bool,
    weight: i64,
    creatures: Vec<Creature>,
    minimum: Vec<usize>,
    maximum: Vec<usize>,
}

fn parse_variant(ruleset: &str, raw: &Value, forbidden: &[String], max_challenge: f64) -> Variant {
    let mut creatures = Vec::new();
    let mut minimum = Vec::new();
    let mut maximum = Vec::new();
    for entry in raw.get("creatures").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]) {
        let id = js::s(entry.get("id"));
        let record = catalog_record(ruleset, &id);
        let xp = record.map_or(0.0, |record| js::number(record.get("xp")));
        let challenge_ok = ruleset != "dnd_5e_2014" || record.and_then(|record| challenge_rating_value(record.get("challenge_rating"))).is_some_and(|rating| rating <= max_challenge);
        let available = record.is_some_and(|record| !forbidden_type(record, forbidden)) && xp > 0.0 && xp.is_finite() && challenge_ok;
        let low = js::safe_int(entry.get("min"), 0).max(0) as usize;
        let high = (js::safe_int(entry.get("max"), low as i64).max(low as i64) as usize).min(ENCOUNTER_ASSEMBLER_LIMITS.maximum_creatures);
        let name = entry.get("name").and_then(Value::as_str).map(str::trim).filter(|name| !name.is_empty()).map(str::to_string);
        creatures.push(Creature { id, name, xp: xp as i64, creature_type: record.map(creature_type_of).unwrap_or_default(), available, record });
        minimum.push(low);
        maximum.push(if available { high } else { 0 });
    }
    Variant { id: js::s(raw.get("id")), arrival: js::is_true(raw.get("arrival")), weight: js::safe_int(raw.get("weight"), 1).max(1), creatures, minimum, maximum }
}

impl Variant {
    /// Вариант годится, если его наименьший состав есть, в пределе числа и в бюджете.
    fn feasible(&self, budget: &Budget, cap: usize) -> bool {
        let total: usize = self.minimum.iter().sum();
        let blocked = self.creatures.iter().zip(&self.minimum).any(|(creature, low)| *low > 0 && !creature.available);
        !blocked && total >= 1 && total <= cap && budget.cost(&self.creatures, &self.minimum) <= budget.limit
    }
}

/// Бросок `1dN` костей сервера; `N < 2` — броска нет, выбор единственный.
fn roll_die(dice: &mut dyn sk_dice::Dice, sides: i64, purpose: &str) -> Result<i64, AssembleFailure> {
    if sides < 2 {
        return Ok(1);
    }
    let roll = dice.roll(&format!("1d{sides}"), purpose, None, sk_dice::Visibility::GmOnly).map_err(|error| failure(error.to_string(), "ENCOUNTER_DICE_FAILED"))?;
    Ok(roll.total.clamp(1, sides))
}

/// Число каждого существа: от `min` до наибольшего, при котором состав
/// (остальные — на своих минимумах или уже выбранных числах) остаётся в
/// бюджете и пределе числа; внутри — бросок.
fn roll_counts(variant: &Variant, budget: &Budget, cap: usize, dice: &mut dyn sk_dice::Dice) -> Result<Vec<usize>, AssembleFailure> {
    let mut counts = variant.minimum.clone();
    for index in 0..counts.len() {
        let low = variant.minimum[index];
        let mut high = low;
        while high < variant.maximum[index] {
            let mut next = counts.clone();
            next[index] = high + 1;
            if next.iter().sum::<usize>() > cap || budget.cost(&variant.creatures, &next) > budget.limit {
                break;
            }
            high += 1;
        }
        let roll = roll_die(dice, (high - low + 1) as i64, COUNT_ROLL_PURPOSE)?;
        counts[index] = low + roll as usize - 1;
    }
    top_up(variant, budget, cap, &mut counts);
    Ok(counts)
}

/// Выпавший состав ниже нижней границы сложности — добор по одному существу
/// по кругу в порядке таблицы, пока состав не дотянет до границы или расти
/// некуда (предел числа, `max`, верх бюджета). Без броска: число решили
/// кости, добор только держит обещанную сложность.
fn top_up(variant: &Variant, budget: &Budget, cap: usize, counts: &mut [usize]) {
    while budget.cost(&variant.creatures, counts) < budget.lower {
        let mut grown = false;
        for index in 0..counts.len() {
            if budget.cost(&variant.creatures, counts) >= budget.lower {
                break;
            }
            if counts[index] >= variant.maximum[index] || counts.iter().sum::<usize>() >= cap {
                continue;
            }
            counts[index] += 1;
            if budget.cost(&variant.creatures, counts) > budget.limit {
                counts[index] -= 1;
                continue;
            }
            grown = true;
        }
        if !grown {
            break;
        }
    }
}

/// `{ ruleset, variants }` таблицы места и запрещённые типы — вход
/// [`assemble_place_encounter`].
pub struct PlaceTable<'a> {
    pub variants: &'a [Value],
    pub forbidden: &'a [String],
    /// Встреча прихода (план 4.2): вариант с `arrival: true`, если он годится
    /// отряду; иначе — обычный выбор по весу.
    pub arrival: bool,
}

/// Встреча места: тот же вход и та же форма предложения, что у
/// [`super::assemble_encounter`], плюс `place_table: { variant_id, ruleset_id }`.
/// `Ok(None)` — ни один вариант не помещается в бюджет и предел числа
/// (слабый отряд, тесная сцена): тогда встреча собирается прежним путём по
/// теме места.
pub fn assemble_place_encounter(input: Option<&Value>, table: &PlaceTable<'_>, dice: &mut dyn sk_dice::Dice) -> Result<Option<Value>, AssembleFailure> {
    let validated = validate_input(input)?;
    let ruleset = if validated.classic { "dnd_5e_2014" } else { "srd_5_2_1" };
    let proposal_hash = digest(&format!("{ENCOUNTER_PROPOSAL_VERSION}\u{0}{}", validated.canonical()));
    let bounds = spawn_bounds(&validated.cells, &validated.party);
    let available = safe_placement_cells(&validated.cells, &validated.party, bounds.as_ref());
    if available.is_empty() {
        return Err(failure("Нет безопасных клеток для размещения противников", "NO_SAFE_PLACEMENT_CELLS"));
    }
    let budget = Budget::of(&validated)?;
    let cap = ENCOUNTER_ASSEMBLER_LIMITS.maximum_creatures.min(PLACE_TABLE_CREATURES_PER_HERO * validated.party.len() + PLACE_TABLE_LEADERS).min(available.len());
    let max_level = validated.party.iter().map(|member| member.level).max().unwrap_or(1);
    let max_challenge = (max_level as f64).ceil().max(1.0);
    let variants: Vec<Variant> = table.variants.iter().map(|raw| parse_variant(ruleset, raw, table.forbidden, max_challenge)).filter(|variant| variant.feasible(&budget, cap)).collect();
    if variants.is_empty() {
        return Ok(None);
    }
    let promised = if table.arrival { variants.iter().find(|variant| variant.arrival) } else { None };
    let variant = match promised {
        Some(variant) => variant,
        None => {
            let total_weight: i64 = variants.iter().map(|variant| variant.weight).sum();
            let mut pick = roll_die(dice, total_weight, VARIANT_ROLL_PURPOSE)?;
            variants
                .iter()
                .find(|variant| {
                    pick -= variant.weight;
                    pick <= 0
                })
                .unwrap_or(&variants[0])
        }
    };
    let rolled = roll_counts(variant, &budget, cap, dice)?;
    let proposal_id = format!("encounter-proposal-{}", &proposal_hash[..24]);
    let candidates = deterministic_order(&available, &proposal_hash, "placement");
    let mut counts = rolled;
    let (prototypes, placements) = loop {
        let prototypes = build_enemies(&validated, variant, &counts, &proposal_hash, &proposal_id)?;
        match deterministic_enemy_placements(&validated.cells, &validated.party, &prototypes, &candidates) {
            Ok(placements) => break (prototypes, placements),
            // Тесная сцена не вмещает выпавший состав — тот же вариант на
            // минимумах; не вмещает и его — отказ сборщика, как у темы.
            Err(error) if is_no_safe_placement(&error) && counts != variant.minimum => counts = variant.minimum.clone(),
            Err(error) => return Err(error.into()),
        }
    };
    let enemies = with_placements(prototypes, &placements);
    Ok(Some(proposal(&validated, ruleset, variant, promised.is_some(), &counts, &budget, cap, enemies, &proposal_id)))
}

fn build_enemies(validated: &Validated, variant: &Variant, counts: &[usize], proposal_hash: &str, proposal_id: &str) -> Result<Vec<Value>, AssembleFailure> {
    let mut ordinals: HashMap<&str, usize> = HashMap::new();
    let mut enemies = Vec::new();
    for (creature, count) in variant.creatures.iter().zip(counts) {
        for _ in 0..*count {
            let index = enemies.len();
            let ordinal = ordinals.get(creature.id.as_str()).copied().unwrap_or(0) + 1;
            ordinals.insert(creature.id.as_str(), ordinal);
            let mut enemy = if validated.classic { classic_enemy(creature, index, ordinal, proposal_hash, proposal_id)? } else { srd_enemy(creature, index, ordinal, proposal_hash, proposal_id)? };
            if let (Some(name), Some(map)) = (&creature.name, enemy.as_object_mut()) {
                map.insert("name".into(), Value::from(format!("{name} {ordinal}")));
            }
            enemies.push(enemy);
        }
    }
    Ok(enemies)
}

/// Подмога использует те же листы и снаряжение, что и исходная встреча.
pub fn reinforcements(ruleset: &str, id: &str, forbidden: &[String], seed: &str, count: usize) -> Result<Vec<Value>, AssembleFailure> {
    let variant = parse_variant(ruleset, &json!({"creatures":[{"id":id}]}), forbidden, f64::MAX);
    let creature = &variant.creatures[0];
    if !creature.available || count > ENCOUNTER_ASSEMBLER_LIMITS.maximum_creatures {
        return Err(failure("Подмога недоступна для этой встречи", "ENCOUNTER_REINFORCEMENTS_UNAVAILABLE"));
    }
    let hash = sk_core::hash::sha256_hex(seed.as_bytes());
    let build = if ruleset == "dnd_5e_2014" { classic_enemy } else { srd_enemy };
    (0..count).map(|i| build(creature, i, i + 1, &hash, seed)).collect()
}

fn srd_enemy(creature: &Creature, index: usize, ordinal: usize, proposal_hash: &str, proposal_id: &str) -> Result<Value, AssembleFailure> {
    // `enemy_from` ждёт `&'static str` из allowlist: id берётся из самой записи.
    let id = super::SRD_5_2_1_MONSTER_ALLOWLIST.as_object().and_then(|map| map.get_key_value(creature.id.as_str())).map(|(key, _)| key.as_str()).unwrap_or("");
    enemy_from(id, (0, 0), proposal_hash, index, ordinal, proposal_id)
}

/// Противник из записи 2014 — так же, как в `assemble_classic`.
fn classic_enemy(creature: &Creature, index: usize, ordinal: usize, proposal_hash: &str, proposal_id: &str) -> Result<Value, AssembleFailure> {
    let Some(record) = creature.record else {
        return Err(failure(format!("Существа {} нет в бестиарии", creature.id), "ENCOUNTER_TABLE_CREATURE_UNKNOWN"));
    };
    let origin = json!({ "x": 0, "y": 0 });
    let mut enemy = enemy_from_2014(record, Some(&origin), index as f64);
    let id = enemy_id(proposal_hash, slug_of(&creature.id), index);
    if let Some(map) = enemy.as_object_mut() {
        map.insert("footprint".into(), footprint_metadata_for_size(record.get("size")).to_value());
        map.insert("id".into(), Value::from(id.as_str()));
        map.insert("name".into(), Value::from(format!("{} {ordinal}", js::string(record.get("name_ru")))));
    }
    let stat_block_id = record.get("id").cloned().unwrap_or(Value::Null);
    let (loadout, mut enemy) = loadout_for(stat_block_id, enemy, &id, proposal_hash, proposal_id)?;
    if let Some(map) = enemy.as_object_mut() {
        map.insert("loadout".into(), loadout);
    }
    Ok(enemy)
}

#[allow(clippy::too_many_arguments)]
fn proposal(validated: &Validated, ruleset: &str, variant: &Variant, arrival: bool, counts: &[usize], budget: &Budget, cap: usize, enemies: Vec<Value>, proposal_id: &str) -> Value {
    let raw = Budget::raw(&variant.creatures, counts);
    let total: usize = counts.iter().sum();
    let multiplier = budget.multiplier(total);
    let spent = raw * multiplier;
    let mut threat = Map::new();
    threat.insert("budget_xp".into(), js::num(budget.limit));
    threat.insert("spent_xp".into(), js::num(spent));
    if budget.classic {
        threat.insert("raw_xp".into(), js::num(raw));
        threat.insert("multiplier".into(), js::num(multiplier));
    }
    threat.insert("lower_xp".into(), js::num(budget.lower));
    threat.insert("unspent_xp".into(), js::num((budget.limit - spent).max(0.0)));
    threat.insert("utilization_bps".into(), js::num((spent * 10_000.0 / budget.limit.max(1.0)).floor()));
    threat.insert("quantity".into(), Value::from(enemies.len()));
    threat.insert("quantity_cap".into(), Value::from(cap));
    let mut map = Map::new();
    map.insert("proposal_id".into(), Value::from(proposal_id));
    map.insert("version".into(), Value::from(ENCOUNTER_PROPOSAL_VERSION));
    map.insert("difficulty".into(), Value::from(validated.difficulty));
    map.insert("difficulty_label".into(), difficulty_label_value(validated.difficulty));
    map.insert("theme".into(), Value::from(validated.theme));
    map.insert("xp_budget".into(), js::num(budget.limit));
    map.insert("xp_spent".into(), js::num(spent));
    map.insert("threat".into(), Value::Object(threat));
    map.insert("enemies".into(), Value::Array(enemies));
    let source = if budget.classic {
        let version = default_dndsu_2014_content().ok().and_then(|content| content.get("manifest")).and_then(|manifest| manifest.get("version")).cloned().unwrap_or(Value::Null);
        json!({ "title": "Бестиарий MM14 по dnd.su", "ruleset_id": "dnd_5e_2014", "version": version, "url": "https://5e14.dnd.su/bestiary/" })
    } else {
        SRD_5_2_1_SOURCE.clone()
    };
    map.insert("source".into(), source);
    let composition: Vec<Value> = variant.creatures.iter().zip(counts).filter(|(_, count)| **count > 0).map(|(creature, count)| json!({ "id": creature.id, "count": count, "creature_type": creature.creature_type })).collect();
    map.insert("place_table".into(), json!({ "variant_id": variant.id, "ruleset_id": ruleset, "arrival": arrival, "composition": composition }));
    Value::Object(map)
}

/// Прежняя сборка по теме без запрещённых типов существ. Пустой список —
/// [`super::assemble_encounter`] как есть.
pub fn assemble_encounter_excluding(input: Option<&Value>, forbidden: &[String]) -> Result<Value, AssembleFailure> {
    if forbidden.iter().all(|entry| entry.trim().is_empty()) {
        return super::assemble_encounter(input);
    }
    super::assemble_with_exclusions(input, &|record: &Value| forbidden_type(record, forbidden))
}
