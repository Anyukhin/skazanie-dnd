//! `buildThemedScene` — единая точка сборки сцены по теме — и узкий фасад
//! `layoutSettlement`.

use serde_json::{json, Map, Value};
use sk_buildings::building_generator::{build_ares_fortress_scene, build_building_scene, ensure_declared_transitions};
use sk_core::fancy_regex::Regex;
use sk_core::{js, text};
use sk_map_core::authored_location_maps::authored_location_map_for;
use sk_map_core::room_floors::{apply_room_floors, RoomContext, RoomFloorsOptions};
use sk_map_core::scene_features::{raise_dais, DaisOptions};
use sk_map_core::thin_walls::{thin_walls, ThinWallsOptions};
use sk_props::prop_placement::{ensure_prop_access, place_colonnade, place_props, ZonePlacementPlan};
use sk_props::scene_dressing::{mark_low_furniture, place_ruins_field, place_vignettes, place_vignettes_with_focus, roughen_ground, vignettes_named_by, RoughKind, RoughOptions, RuinsFieldOptions, VignetteOptions};
use sk_scene_base::asset_registry::asset_by_id;
use sk_scene_base::scene_requirements::{normalize_scene_requirements, requirement_assets, scene_requirements_from_text};
use sk_settlements::graph_layout::GraphLayoutOptions;
use sk_settlements::scene_program_layout::program_focus_outdoors;
use sk_settlements::settlement_generator::{build_settlement_scene, LARGE_HOUSE_FLOOR};
use sk_tactical::tactical_map::{self as tm, TacticalMap};

use super::catalog::{theme_by_id, theme_for, theme_min_size, SceneTheme, CAMP_INTERIOR_OFF};
use super::cave::{layout_organic_cave, outline_impassable_cells, LayoutOptions};
use super::crypt::dress_crypt;
use super::graph::{build_themed_floor_plan, furnish_ritual_hall, partition_prison_cells, pierce_walls};
use super::hideout::{dress_hideout_halls, furnish_hideout, gather_fungi_by_water};
use super::open::{dress_natural_ground, dress_water_edges, dress_woodland_floor, layout_open, place_grave_rows, place_nature_cover, place_ruin_fragments, place_woodland_feature, roughen_open_terrain};
use super::temple::{furnish_surface_temple, open_temple_exterior};
use super::{Result, ThemeError};

/// Этаж, который объявил сам генератор (двухэтажная постройка поселения).
#[derive(Clone, Debug, PartialEq)]
pub struct SceneLevel {
    pub offset: f64,
    pub hint: String,
    pub label: String,
}

impl SceneLevel {
    /// Форма JS: `{ offset, hint, label }`.
    pub fn to_json(&self) -> Value {
        json!({ "offset": js::num(self.offset), "hint": self.hint, "label": self.label })
    }
}

/// Итог `buildThemedScene`: карта, id темы, предупреждения и объявленные
/// генератором этажи (`None` — поля нет).
#[derive(Clone, Debug, PartialEq)]
pub struct ThemedScene {
    pub map: TacticalMap,
    pub theme: String,
    pub warnings: Vec<String>,
    pub levels: Option<Vec<SceneLevel>>,
}

impl ThemedScene {
    /// `levels` в форме JS.
    pub fn levels_json(&self) -> Option<Value> {
        self.levels.as_ref().map(|levels| Value::Array(levels.iter().map(SceneLevel::to_json).collect()))
    }
}

/// Поле рыхлого объекта (`value?.[key]`).
fn field<'a>(value: &'a Value, key: &str) -> Option<&'a Value> {
    value.as_object().and_then(|object| object.get(key))
}

/// Строгое сравнение поля со строкой (`design.topology === 'market'`).
fn is(value: &Value, key: &str, expected: &str) -> bool {
    field(value, key).and_then(Value::as_str) == Some(expected)
}

/// Значение параметра с умолчанием JS: отсутствие — `default`.
fn param(options: &Value, key: &str, default: Value) -> Value {
    field(options, key).cloned().unwrap_or(default)
}

/// Строка параметра в шаблоне (`${value}`).
fn template(value: &Value) -> String {
    js::string(Some(value))
}

/// Строка-аргумент `boundedText` JS: не строка — пусто.
fn text_or_empty(value: &Value) -> &str {
    value.as_str().unwrap_or("")
}

fn strings(items: &[&str]) -> Value {
    Value::Array(items.iter().map(|item| json!(item)).collect())
}

/// Заявки зон для `placeProps` из объектов JS.
fn plans(zones: &[Value]) -> Vec<ZonePlacementPlan> {
    zones.iter().filter_map(ZonePlacementPlan::from_json).collect()
}

fn max_props(map: &TacticalMap) -> i64 {
    tm::size_class(&map.size_class).map_or(tm::SIZE_CLASSES[0].1.max_props, |limits| limits.max_props)
}

/// `{ ...a, ...b }` для объектов.
fn spread(base: &Value, patch: &Value) -> Value {
    let mut result = base.as_object().cloned().unwrap_or_default();
    if let Value::Object(patch) = patch {
        for (key, value) in patch {
            result.insert(key.clone(), value.clone());
        }
    }
    Value::Object(result)
}

/// `[...(base ?? []), ...extra]` для списка строк.
fn extend(base: Option<&Value>, extra: &[&str]) -> Value {
    let mut items: Vec<Value> = match base {
        Some(Value::Array(items)) => items.clone(),
        _ => Vec::new(),
    };
    items.extend(extra.iter().map(|item| json!(item)));
    Value::Array(items)
}

/// `a ?? b` для полей объекта.
fn either(first: Option<&Value>, second: Option<&Value>) -> Option<Value> {
    first.filter(|value| !value.is_null()).or(second.filter(|value| !value.is_null())).cloned()
}

fn insert_opt(object: &mut Map<String, Value>, key: &str, value: Option<Value>) {
    if let Some(value) = value {
        object.insert(key.into(), value);
    }
}

/// Объект параметров генератора `{ seed, width, height, locationId, theme, … }`.
fn generator_options(pairs: &[(&str, &Value)]) -> Value {
    Value::Object(pairs.iter().map(|(key, value)| ((*key).to_string(), (*value).clone())).collect())
}

/// `buildThemedScene(options)`: собирает сцену по теме. Вход — объект JS
/// `{ location, theme, sceneKind, seed, width, height, locationId, themeId,
/// design, levels, entry, description }`; `null` — `TypeError`, как в JS.
pub fn build_themed_scene(options: &Value) -> Result<ThemedScene> {
    if options.is_null() {
        return Err(ThemeError::type_error("location"));
    }
    let empty_text = Value::String(String::new());
    let location = param(options, "location", empty_text.clone());
    let theme = param(options, "theme", empty_text.clone());
    let scene_kind = param(options, "sceneKind", empty_text.clone());
    let seed_value = param(options, "seed", json!("scene"));
    let mut width = param(options, "width", json!(26));
    let mut height = param(options, "height", json!(26));
    let location_id = param(options, "locationId", empty_text.clone());
    let theme_id = param(options, "themeId", empty_text.clone());
    let design = param(options, "design", json!({}));
    let levels = param(options, "levels", json!([]));
    let entry = param(options, "entry", json!("exterior"));
    let description = param(options, "description", empty_text.clone());
    let seed = template(&seed_value);

    let scene_text = text::lower(&format!("{} {} {}", template(&location), template(&theme), template(&description)));
    let ruins_asked = text::test(sk_core::re!(r"руин|развалин|заброшен|древн|остов|пепелищ|сгоревш", "u"), &scene_text);
    let chosen: Option<&'static SceneTheme> = if js::truthy(Some(&theme_id)) {
        Some(match theme_id.as_str() {
            Some(id) => theme_by_id(id),
            None => theme_by_id(""),
        })
    } else {
        None
    };
    let definition = chosen.unwrap_or_else(|| theme_for(&json!({ "location": location, "theme": theme, "description": description, "sceneKind": scene_kind })));
    let def = definition.json();
    if let Some(minimum) = theme_min_size(definition.id) {
        let number_or_zero = |value: &Value| {
            let number = js::number(Some(value));
            if number.is_nan() {
                0.0
            } else {
                number
            }
        };
        width = js::num(number_or_zero(&width).max(minimum.width as f64));
        height = js::num(number_or_zero(&height).max(minimum.height as f64));
    }

    if let Some(authored) = authored_location_map_for(Some(&location_id)) {
        let theme = if authored.theme.is_empty() { definition.id.to_string() } else { authored.theme.clone() };
        return Ok(ThemedScene { map: authored, theme, warnings: Vec::new(), levels: None });
    }

    let id_value = json!(definition.id);
    if definition.kind == "ruins" {
        let options = LayoutOptions { seed: &seed, width: js::number(Some(&width)), height: js::number(Some(&height)), location_id: text_or_empty(&location_id) };
        let map = super::ruins::build_ruins(&options, field(&design, "climate").and_then(Value::as_str).unwrap_or(""), &scene_text)?;
        return Ok(ThemedScene { map, theme: definition.id.into(), warnings: Vec::new(), levels: None });
    }
    if definition.kind == "fortress" {
        let built = build_ares_fortress_scene(&generator_options(&[("seed", &seed_value), ("width", &width), ("height", &height), ("locationId", &location_id), ("theme", &id_value)]))?;
        return Ok(ThemedScene { map: built.map, theme: definition.id.into(), warnings: built.warnings, levels: None });
    }

    if definition.kind == "building" {
        let mut built = build_building_scene(&generator_options(&[
            ("seed", &seed_value),
            ("width", &width),
            ("height", &height),
            ("locationId", &location_id),
            ("theme", &id_value),
            ("levels", &levels),
            ("design", &design),
            ("entry", &entry),
        ]))?;
        let tavern_hall = if built.map.props.iter().any(|prop| prop.asset_id == "bar_counter") { built.map.zones.iter().find(|zone| zone.id == "hall").map(|zone| zone.id.clone()) } else { None };
        if let Some(hall) = tavern_hall {
            let zones = [hall.clone()];
            let vignette = |hug_walls: bool| VignetteOptions { seed: &seed, set: "tavern", zones: Some(&zones), limit: 0, text: &scene_text, hug_walls };
            let mut placed = place_vignettes(&mut built.map, &vignette(false));
            if placed.is_empty() && !vignettes_named_by("tavern", &scene_text).is_empty() {
                placed = place_vignettes(&mut built.map, &vignette(true));
                let seat = sk_core::re!(r"^(table_|chair|stool|bench)", "u");
                let seats: Vec<String> = built
                    .map
                    .props
                    .iter()
                    .filter(|prop| {
                        let (x, y) = prop.footprint.first().map_or((prop.x.floor() as i64, prop.y.floor() as i64), |cell| (cell.x, cell.y));
                        text::test(seat, &prop.asset_id) && tm::cell_at(&built.map, x, y).is_some_and(|cell| cell.zone == hall)
                    })
                    .map(|prop| prop.id.clone())
                    .collect();
                for seat_id in seats {
                    if !placed.is_empty() {
                        break;
                    }
                    built.map.props.retain(|prop| prop.id != seat_id);
                    placed = place_vignettes(&mut built.map, &vignette(true));
                }
            }
            if !placed.is_empty() {
                ensure_prop_access(&mut built.map);
            }
        }
        return Ok(ThemedScene { map: built.map, theme: definition.id.into(), warnings: built.warnings, levels: None });
    }

    if definition.kind == "graph" {
        return build_graph_scene(definition, &GraphInput { seed: &seed, width: &width, height: &height, location_id: &location_id, location: &location, theme: &theme, scene_kind: text_or_empty(&scene_kind), scene_text: &scene_text, program: field(options, "program") });
    }

    if definition.kind == "settlement" {
        let built = build_settlement_scene(&generator_options(&[
            ("seed", &seed_value),
            ("width", &width),
            ("height", &height),
            ("locationId", &location_id),
            ("theme", def),
            ("design", &design),
        ]))?;
        if design.is_null() {
            return Err(ThemeError::type_error("topology"));
        }
        return build_settlement_branch(definition, built, &SettlementInput { seed: &seed, design: &design, levels: &levels, scene_text: &scene_text, ruins_asked });
    }

    if design.is_null() {
        return Err(ThemeError::type_error("climate"));
    }
    build_open_scene(definition, &OpenInput {
        seed: &seed,
        width: &width,
        height: &height,
        location_id: &location_id,
        location: &location,
        theme: &theme,
        design: &design,
        description: &description,
        scene_text: &scene_text,
        ruins_asked,
        program: field(options, "program"),
    })
}

struct GraphInput<'a> {
    seed: &'a str,
    width: &'a Value,
    height: &'a Value,
    location_id: &'a Value,
    location: &'a Value,
    theme: &'a Value,
    scene_kind: &'a str,
    scene_text: &'a str,
    program: Option<&'a Value>,
}

fn prop_plans(def: &Value) -> &[Value] {
    match def.get("propPlans") {
        Some(Value::Array(plans)) => plans,
        _ => &[],
    }
}

fn build_graph_scene(definition: &'static SceneTheme, input: &GraphInput<'_>) -> Result<ThemedScene> {
    let def = definition.json();
    let seed = input.seed;
    let width = js::number(Some(input.width));
    let height = js::number(Some(input.height));
    let location_id = text_or_empty(input.location_id);
    if definition.id == "cave" {
        let mut map = layout_organic_cave(def, &LayoutOptions { seed, width, height, location_id })?;
        // Природные залы — зоны графа; камеры, тропа и озеро обставляются отдельно.
        let natural: Vec<String> = map.zones.iter().filter(|zone| zone.id.starts_with("zone-")).map(|zone| zone.id.clone()).collect();
        let hideout = natural.len() < map.zones.len();
        let rough_zones = hideout.then_some(natural.as_slice());
        roughen_ground(&mut map, &RoughOptions { seed, kind: RoughKind::Rubble, zones: rough_zones, patches: 2 });
        place_vignettes(&mut map, &VignetteOptions { seed, set: "cave", zones: rough_zones, limit: 1, text: input.scene_text, hug_walls: false });
        if let Some(hall) = map.zones.iter().find(|zone| zone.label == "Зал").map(|zone| zone.id.clone()) {
            raise_dais(&mut map, &hall, &DaisOptions { height: 5, depth: 3 })?;
        }
        let camp = hideout && furnish_hideout(&mut map)?;
        if hideout {
            dress_hideout_halls(&mut map, seed)?;
        }
        let pool = tm::cells(&map).any(|cell| cell.zone == "cave-pool" && cell.surface == "water");
        if pool {
            gather_fungi_by_water(&mut map, seed)?;
        }
        let plans = prop_plans(def);
        let place_text = text::lower(&format!("{} {}", template(input.location), template(input.theme)));
        let zone_count = natural.len();
        let empty = json!({});
        let zones: Vec<Value> = map
            .zones
            .iter()
            .filter(|zone| !hideout || zone.id.starts_with("zone-"))
            .enumerate()
            .map(|(index, zone)| {
                let base = if plans.is_empty() { &empty } else { &plans[index.min(plans.len() - 1)] };
                let last = index as i64 >= zone_count.min(plans.len()) as i64 - 1;
                let hoard = text::test(sk_core::re!(r"золот|сокровищ|(?<![а-яё])клад(?![а-яё])|дракон", "u"), &place_text) && last;
                let mine = text::test(sk_core::re!(r"шахт|рудник|штольн|забой", "u"), &place_text) && index == 1;
                let plan = if hoard {
                    spread(base, &json!({ "require": extend(base.get("require"), &["coin_pile", "coin_pile", "chest"]), "caps": spread(base.get("caps").unwrap_or(&empty), &json!({ "coin_pile": 4, "chest": 2 })) }))
                } else if mine {
                    spread(base, &json!({ "require": extend(base.get("require"), &["ore_vein", "cart"]), "caps": spread(base.get("caps").unwrap_or(&empty), &json!({ "cart": 1, "ore_vein": 4 })) }))
                } else {
                    base.clone()
                };
                let mut entry = plan.as_object().cloned().unwrap_or_default();
                entry.insert("zoneId".into(), json!(zone.id));
                entry.insert("theme".into(), json!(definition.id));
                entry.insert("density".into(), either(plan.get("density"), def.get("density")).unwrap_or(json!(12)));
                insert_or_remove(&mut entry, "require", either(plan.get("require"), def.get("require")));
                insert_or_remove(&mut entry, "prefer", either(plan.get("prefer"), def.get("prefer")));
                // Стоянка и озеро уже есть: второй костёр и чаша-«озерцо» лишние.
                let mut drop: Vec<&str> = Vec::new();
                if camp {
                    drop.push("campfire");
                }
                if pool {
                    // Гигантские грибы уже стоят рощицей у воды.
                    drop.push("cave_pool");
                    drop.push("giant_fungus");
                }
                if hideout {
                    // Сталагмиты уже стоят группами у стен: посреди хода не ставить.
                    let mut caps = entry.get("caps").and_then(Value::as_object).cloned().unwrap_or_default();
                    caps.insert("stalagmite".into(), json!(1));
                    entry.insert("caps".into(), Value::Object(caps));
                }
                if !drop.is_empty() {
                    for key in ["require", "prefer"] {
                        if let Some(Value::Array(items)) = entry.get_mut(key) {
                            items.retain(|item| !item.as_str().is_some_and(|id| drop.contains(&id)));
                        }
                    }
                    let mut caps = entry.get("caps").and_then(Value::as_object).cloned().unwrap_or_default();
                    for id in &drop {
                        caps.insert((*id).into(), json!(0));
                    }
                    entry.insert("caps".into(), Value::Object(caps));
                }
                Value::Object(entry)
            })
            .collect();
        let max = max_props(&map);
        place_props(&mut map, &format!("{seed}:props"), &plans_of(&zones), max)?;
        ensure_prop_access(&mut map);
        return Ok(ThemedScene { map, theme: definition.id.into(), warnings: Vec::new(), levels: None });
    }

    let surface_temple = definition.id == "temple" && !matches!(input.scene_kind, "cave" | "dungeon" | "crypt")
        && !text::test(sk_core::re!(r"подземн|(?:высечен|вырублен)[^.!?]{0,30}в (?:толще|скале|скалах|горе)|храм[^.!?]{0,24}(?:в пещере|под землёй)", "u"), input.scene_text);
    let temple_square = surface_temple && input.program.is_some_and(program_focus_outdoors);
    let width = if temple_square { width.max(40.0) } else { width };
    let mut built = build_themed_floor_plan(def, &GraphLayoutOptions { seed, width, height, location_id, theme: definition.id, material: definition.material().unwrap_or("stone") }, surface_temple)?;
    thin_walls(&mut built.map, &ThinWallsOptions::default())?;
    outline_impassable_cells(&mut built.map)?;
    if definition.id == "crypt" {
        pierce_walls(&mut built.map, "grate", 13, 3)?;
    }
    if surface_temple {
        open_temple_exterior(&mut built.map, temple_square)?;
    } else if definition.id == "temple" {
        pierce_walls(&mut built.map, "loophole", 11, 4)?;
    }
    if definition.id == "dungeon" {
        if let Some(cells_zone) = built.map.zones.iter().find(|zone| zone.label == "Камеры").map(|zone| zone.id.clone()) {
            partition_prison_cells(&mut built.map, &cells_zone)?;
        }
    }
    apply_room_floors(&mut built.map, &RoomFloorsOptions { context: RoomContext { use_: definition.id, architecture: definition.material().unwrap_or("stone") }, ..RoomFloorsOptions::default() })?;
    if surface_temple {
        let font_by_altar = text::test(sk_core::re!(r"перед алтар[её]м[^.!?]{0,40}купел", "u"), input.scene_text);
        let requirements = input.program.filter(|program| !program.is_null()).map_or_else(|| scene_requirements_from_text(&json!(input.scene_text)), normalize_scene_requirements);
        furnish_surface_temple(&mut built.map, font_by_altar, requirements.iter().any(|item| item.id == "incense_burner"))?;
    } else if matches!(definition.id, "crypt" | "temple") {
        let requirements = input.program.filter(|program| !program.is_null()).map_or_else(|| scene_requirements_from_text(&json!(input.scene_text)), normalize_scene_requirements);
        let with_reliquary = definition.id == "temple" || requirements.iter().any(|item| item.id == "reliquary");
        furnish_ritual_hall(&mut built.map, with_reliquary)?;
    }
    let labelled: Vec<(String, String)> = built.map.zones.iter().filter(|zone| !zone.label.is_empty()).map(|zone| (zone.id.clone(), zone.label.clone())).collect();
    let plans = prop_plans(def);
    let zone_size = |map: &TacticalMap, zone_id: &str| tm::cells(map).filter(|cell| cell.passable && cell.zone == zone_id).count();
    const SPACIOUS_HALL_CELLS: usize = 100;
    for (index, (zone_id, label)) in labelled.iter().enumerate() {
        let plan = (!plans.is_empty()).then(|| &plans[index % plans.len()]);
        let colonnade = plan.and_then(|plan| plan.get("colonnade"));
        let asked = colonnade == Some(&Value::Bool(true));
        let size = zone_size(&built.map, zone_id);
        let declined = colonnade == Some(&Value::Bool(false)) && (size as f64) < SPACIOUS_HALL_CELLS as f64 * 2.5;
        let never = colonnade.and_then(Value::as_str) == Some("never");
        // Погребальную склепа держат ряды саркофагов, колонны им мешают.
        let burial = definition.id == "crypt" && label == "Погребальная";
        let spacious = label != "Камеры" && !declined && !never && !burial && size >= SPACIOUS_HALL_CELLS;
        if !surface_temple && (asked || spacious) {
            place_colonnade(&mut built.map, zone_id, "pillar", "colonnade");
        }
    }
    if definition.id == "crypt" {
        dress_crypt(&mut built.map, seed)?;
    }
    let dressed: Vec<String> = labelled.iter().filter(|(_, label)| !matches!(label.as_str(), "Камеры" | "Тайник" | "Погребальная")).map(|(id, _)| id.clone()).collect();
    if definition.id == "crypt" {
        place_vignettes(&mut built.map, &VignetteOptions { seed, set: "crypt", zones: Some(&dressed), limit: 1, text: input.scene_text, hug_walls: false });
    }
    if definition.id == "crypt" || definition.id == "dungeon" {
        roughen_ground(&mut built.map, &RoughOptions { seed, kind: RoughKind::Rubble, zones: Some(&dressed), patches: 1 });
    }
    if definition.id == "temple" && text::test(sk_core::re!(r"заброш|разруш|руин|развалин|осквер|обвал|древн", "u"), input.scene_text) {
        roughen_ground(&mut built.map, &RoughOptions { seed, kind: RoughKind::Rubble, zones: Some(&dressed), patches: 3 });
    }
    let empty = json!({});
    let zones: Vec<Value> = built
        .map
        .zones
        .iter()
        .filter(|zone| !zone.label.is_empty())
        .enumerate()
        .filter_map(|(index, zone)| {
            if surface_temple && matches!(zone.label.as_str(), "Неф" | "Алтарная") {
                return None;
            }
            let plan_index = if zone.label == "Оссуарий" { 1 } else { index };
            let plan = if plans.is_empty() { &empty } else { &plans[plan_index % plans.len()] };
            let mut entry = plan.as_object().cloned().unwrap_or_default();
            entry.insert("zoneId".into(), json!(zone.id));
            entry.insert("theme".into(), either(plan.get("theme"), def.get("assetTheme")).unwrap_or(json!(definition.id)));
            entry.insert("density".into(), either(plan.get("density"), def.get("density")).unwrap_or(json!(12)));
            insert_or_remove(&mut entry, "require", either(plan.get("require"), def.get("require")));
            insert_or_remove(&mut entry, "prefer", either(plan.get("prefer"), def.get("prefer")));
            if surface_temple && zone.label == "Притвор" {
                entry.insert("density".into(), json!(4));
                entry.insert("require".into(), json!(["statue"]));
                entry.insert("caps".into(), spread(&entry["caps"], &json!({ "brazier": 0, "candelabra": 0, "font_basin": 0 })));
            }
            if surface_temple && zone.label == "Часовня" {
                // Боковая часовня: тихая молельня со свечами, без второго алтаря.
                entry.insert("density".into(), json!(6));
                entry.insert("require".into(), json!(["candle_rack"]));
                entry.insert("caps".into(), spread(&entry["caps"], &json!({ "brazier": 0, "font_basin": 0, "altar": 0, "statue": 1 })));
            }
            if matches!(zone.label.as_str(), "Погребальная" | "Алтарная") {
                let require = if zone.label == "Погребальная" { json!(["urn"]) } else { json!(["statue"]) };
                entry.insert("require".into(), require);
                entry.insert("density".into(), json!(8));
                entry.insert("caps".into(), spread(&entry["caps"], &json!({ "sarcophagus": 1, "brazier": 2, "altar": 1, "reliquary": 1 })));
            }
            if definition.id == "crypt" && zone.label == "Погребальная" {
                // Ряды саркофагов, статуи и огни уже стоят: только мелочь.
                entry.insert("density".into(), json!(4));
                entry.insert("caps".into(), spread(&entry["caps"], &json!({ "sarcophagus": 0, "brazier": 0, "statue": 0, "candelabra": 0, "candle_rack": 0, "grave": 1 })));
            }
            Some(Value::Object(entry))
        })
        .collect();
    let mut map = built.map;
    let max = max_props(&map);
    place_props(&mut map, &format!("{seed}:props"), &plans_of(&zones), max)?;
    if definition.id == "temple" {
        mark_low_furniture(&mut map, &["prayer_bench", "kneeling_cushions"]);
    }
    ensure_prop_access(&mut map);
    let mut warnings = built.warnings;
    warnings.extend(built.errors.iter().map(|issue| issue.code.clone()));
    Ok(ThemedScene { map, theme: definition.id.into(), warnings, levels: None })
}

/// `{ ...plan, key: value }`: `undefined` убирает ключ из раскрытого плана.
fn insert_or_remove(entry: &mut Map<String, Value>, key: &str, value: Option<Value>) {
    match value {
        Some(value) => {
            entry.insert(key.into(), value);
        }
        None => {
            entry.shift_remove(key);
        }
    }
}

fn plans_of(zones: &[Value]) -> Vec<ZonePlacementPlan> {
    plans(zones)
}

struct SettlementInput<'a> {
    seed: &'a str,
    design: &'a Value,
    levels: &'a Value,
    scene_text: &'a str,
    ruins_asked: bool,
}

/// Объект JS из пар ключ — значение в порядке записи.
fn object(pairs: Vec<(&str, Value)>) -> Value {
    Value::Object(pairs.into_iter().map(|(key, value)| (key.to_string(), value)).collect())
}

/// Обстановка дома по комнате (`housePlan`).
fn house_plan(zone_id: &str, use_: Option<&str>, single: bool) -> Value {
    let back = zone_id.ends_with("-back");
    let side = zone_id.ends_with("-side");
    let plan = |purpose: &str, require: &[&str], prefer: &[&str]| object(vec![("purpose", json!(purpose)), ("require", strings(require)), ("prefer", strings(prefer))]);
    let yard_caps = |extra: Value| {
        let base = json!({ "tree_oak": 0, "tree_pine": 0, "tree_birch": 0, "tree_dead": 0, "tree_stump": 0, "bush": 0, "shrub": 0, "grass_tuft": 0, "flowers": 0, "rock_small": 0, "boulder": 0, "well": 0, "lamp_post": 0, "signpost": 0, "path_stone": 0, "campfire": 0 });
        spread(&extra, &base)
    };
    if side {
        return match use_ {
            Some("shop") => plan("workshop", &["shelf_wall"], &["shelf_wall", "crate", "barrel", "chest", "bucket"]),
            Some("manor") => plan("bedroom", &["bed", "chest"], &["bed", "chest", "night_table", "wardrobe", "rug", "double_bed", "bathtub"]),
            Some("workshop") => plan("bedroom", &["bed", "chest"], &["bed", "chest", "night_table", "wardrobe", "rug"]),
            _ => plan("store", &["crate_stack", "barrel"], &["crate", "barrel", "sack", "chest", "shelf_wall"]),
        };
    }
    if use_ == Some("barn") && back {
        let caps = yard_caps(json!({ "haystack": 3 }));
        let mut caps = caps;
        if let Some(object) = caps.as_object_mut() {
            object.insert("cart".into(), json!(0));
        }
        return object(vec![
            ("purpose", json!("store")),
            ("extraThemes", strings(&["yard"])),
            ("require", strings(&["haystack", "sack"])),
            ("prefer", strings(&["haystack", "sack", "crate", "woodpile"])),
            ("caps", caps),
        ]);
    }
    if use_ == Some("barn") {
        return object(vec![
            ("purpose", json!("stable")),
            ("extraThemes", strings(&["yard"])),
            ("require", strings(&["haystack", "water_trough", "sack"])),
            ("prefer", strings(&["haystack", "sack", "barrel", "hitching_post", "crate", "woodpile"])),
            ("caps", yard_caps(json!({ "haystack": 2, "water_trough": 1, "cart": 1 }))),
        ]);
    }
    match use_ {
        Some("workshop") => {
            if back {
                plan("store", &["crate_stack", "barrel"], &["crate", "barrel", "sack", "chest"])
            } else {
                plan("workshop", &["table_long", "shelf_wall", "firewood_stack"], &["shelf_wall", "crate", "barrel", "chest", "bucket", "broom"])
            }
        }
        Some("shop") => {
            if back {
                plan("store", &["crate_stack", "barrel"], &["crate", "barrel", "sack", "chest"])
            } else {
                plan("shop", &["chest"], &["shelf_wall", "crate", "barrel", "chest", "chair"])
            }
        }
        Some("tavern") => {
            if back {
                plan("kitchen", &["cupboard"], &["barrel", "crate", "cupboard"])
            } else {
                plan("gallery", &["table_small", "table_small", "barrel"], &["table_small", "chair", "stool", "barrel"])
            }
        }
        Some("manor") => {
            if back {
                plan("study", &["chair"], &["bookshelf", "chest", "candle", "rug"])
            } else {
                plan("dining", &["fireplace"], &["candelabra", "cupboard", "banner"])
            }
        }
        _ if back => plan("bedroom", &["bed", "chest"], &["bed", "chest", "night_table", "wardrobe"]),
        _ => plan("living", if single { &["fireplace", "table_small", "bed"] } else { &["fireplace", "table_small"] }, &["chair", "cupboard", "barrel", "basket"]),
    }
}

fn build_settlement_branch(definition: &'static SceneTheme, built: sk_settlements::settlement_generator::SettlementScene, input: &SettlementInput<'_>) -> Result<ThemedScene> {
    let def = definition.json();
    let design = input.design;
    let seed = input.seed;
    let mut map = built.map;
    let market = is(design, "topology", "market");
    let urban = is(design, "scale", "town") || is(design, "scale", "city");
    let has_square = map.zones.iter().any(|zone| zone.id == "square");
    let street_caps = json!({
        "market_stall": if market { 6 } else { 1 }, "cart": if has_square { 1 } else { 2 }, "wagon_wheel": 2, "campfire": 1, "well": 1, "haystack": 2,
        "woodpile": 3, "village_fence": 6, "water_trough": 1, "hitching_post": 2, "signpost": 1, "roadside_shrine": 1,
        "bush": 12, "shrub": 8, "flowers": 10, "rock_small": 8, "grass_tuft": 6,
        "scarecrow": 2, "chicken_coop": 3, "garden_bed": 6, "hay_bales": 3, "rain_barrel": 5, "flower_bed": 4,
        "grain_sacks": 3, "sawhorse": 1, "lumber_pile": 2, "flour_bin": 1,
    });
    let street_require: &[&str] = if urban {
        &["tree_oak", "woodpile"]
    } else if market {
        &["market_stall", "market_stall"]
    } else if has_square {
        &["cart", "village_fence"]
    } else {
        &["well", "cart", "village_fence"]
    };
    let asset_theme = either(def.get("assetTheme"), None).unwrap_or(json!(definition.id));
    let mut zones: Vec<Value> = Vec::new();
    let harbor = map.zones.iter().any(|zone| zone.id == "quay");
    let river_like = is(design, "topology", "river") || (is(design, "topology", "harbor") && !harbor);
    let mut prefer: Vec<Value> = if urban {
        strings(&["tree_oak", "tree_birch", "bush", "woodpile", "flowers", "village_fence", "rock_small", "shrub", "flower_bed", "rain_barrel"]).as_array().cloned().unwrap_or_default()
    } else if market {
        match def.get("prefer") {
            Some(Value::Array(items)) => items.clone(),
            _ => Vec::new(),
        }
    } else {
        strings(&["tree_birch", "tree_oak", "bush", "woodpile", "haystack", "water_trough", "village_fence", "cart", "flowers", "garden_bed", "chicken_coop", "hay_bales", "scarecrow", "rain_barrel"])
            .as_array()
            .cloned()
            .unwrap_or_default()
    };
    if river_like {
        prefer.extend(["fish_rack", "fishing_nets", "mooring_post", "rowboat"].iter().map(|item| json!(item)));
    }
    if is(design, "topology", "harbor") && !harbor {
        prefer.extend(["mooring_bollard", "cargo_net", "fishing_crates", "lobster_cage", "sail_bundle"].iter().map(|item| json!(item)));
    }
    let common_caps = if has_square && !urban {
        spread(&street_caps, &json!({ "well": 0 }))
    } else if urban {
        spread(&street_caps, &json!({ "well": 0, "market_stall": 0, "haystack": 0, "cart": 1, "wagon_wheel": 1, "campfire": 0, "village_fence": 8, "woodpile": 6 }))
    } else {
        street_caps.clone()
    };
    zones.push(object(vec![
        ("zoneId", json!("common")),
        ("theme", asset_theme.clone()),
        ("density", either(def.get("density"), None).unwrap_or(json!(10))),
        ("require", strings(street_require)),
        ("extraThemes", if river_like { strings(&["farm", "harbor"]) } else { strings(&["farm"]) }),
        ("prefer", Value::Array(prefer)),
        ("caps", common_caps),
    ]));
    if harbor {
        zones.push(object(vec![
            ("zoneId", json!("quay")),
            ("theme", json!("harbor")),
            ("density", json!(5)),
            ("require", strings(&["lamp_post", "fishing_crates", "cargo_net", "fish_rack"])),
            ("prefer", strings(&["fishing_crates", "cargo_net", "fish_rack", "lobster_cage", "sail_bundle", "barrel"])),
            ("caps", json!({ "rowboat": 0, "mooring_post": 0, "water_wheel": 0, "stone_steps": 0, "fishing_crates": 3, "cargo_net": 2, "fish_rack": 2, "lamp_post": 3, "lobster_cage": 2 })),
        ]));
    }
    if has_square {
        let require: &[&str] = if urban {
            &["fountain", "market_stall", "market_stall", "market_stall", "lamp_post", "notice_board"]
        } else if market {
            &["well", "market_stall", "market_stall", "market_stall", "lamp_post", "notice_board"]
        } else {
            // Деревенская площадь: колодец, фонарь и столб объявлений.
            &["well", "lamp_post", "notice_board"]
        };
        let prefer: &[&str] = if urban {
            &["market_stall", "market_awning", "fruit_cart", "lamp_post", "notice_board", "statue_plinth", "street_planter", "goods_baskets", "pottery_stand", "pillory", "signpost", "hitching_post"]
        } else {
            &["market_stall", "lamp_post", "cart", "water_trough", "signpost", "hitching_post", "notice_board", "flower_bed"]
        };
        zones.push(object(vec![
            ("zoneId", json!("square")),
            ("theme", asset_theme.clone()),
            ("density", json!(if urban { 9 } else { 7 })),
            ("extraThemes", strings(&["street"])),
            ("require", strings(require)),
            ("prefer", strings(prefer)),
            (
                "caps",
                json!({ "notice_board": 1, "market_awning": 2, "fruit_cart": 1, "statue_plinth": 1, "pillory": 1, "stocks": 0, "fountain": 1, "town_well": 0, "street_planter": 4, "goods_baskets": 3, "pottery_stand": 2, "crate_stack_goods": 1, "flower_bed": 2, "rain_barrel": 0, "well": if urban { 0 } else { 1 }, "market_stall": if urban { 6 } else { 3 }, "lamp_post": 4, "cart": 1, "water_trough": 1, "signpost": 1, "hitching_post": 2, "tree_oak": 0, "tree_pine": 0, "tree_birch": 0, "tree_dead": 0, "tree_spruce": 0, "tree_stump": 0, "bush": 0, "shrub": 0, "haystack": 0, "woodpile": 0, "campfire": 0, "village_fence": 0, "fallen_log": 0, "fern": 0, "rock_small": 0, "boulder": 0, "milestone": 0, "roadside_shrine": 0, "path_stone": 0, "grass_tuft": 0, "flowers": 0, "wagon_wheel": 0 }),
            ),
        ]));
    }
    if urban {
        zones.push(object(vec![
            ("zoneId", json!("street")),
            ("theme", asset_theme.clone()),
            ("density", json!(1.2)),
            ("extraThemes", strings(&["street"])),
            ("require", strings(&["lamp_post", "signpost", "sign_post_city"])),
            ("prefer", strings(&["lamp_post", "hitching_post", "water_trough", "street_planter", "rain_barrel"])),
            (
                "caps",
                json!({ "sign_post_city": 2, "street_planter": 4, "rain_barrel": 3, "notice_board": 0, "fountain": 0, "town_well": 0, "market_awning": 0, "fruit_cart": 0, "pillory": 0, "stocks": 0, "statue_plinth": 0, "flower_bed": 0, "goods_baskets": 0, "pottery_stand": 0, "crate_stack_goods": 0, "lamp_post": 8, "signpost": 2, "hitching_post": 2, "water_trough": 2, "cart": 0, "well": 0, "market_stall": 0, "haystack": 0, "woodpile": 0, "campfire": 0, "village_fence": 0, "tree_oak": 0, "tree_pine": 0, "tree_birch": 0, "tree_dead": 0, "tree_spruce": 0, "tree_stump": 0, "bush": 0, "shrub": 0, "fallen_log": 0, "fern": 0, "rock_small": 0, "boulder": 0, "milestone": 0, "roadside_shrine": 0, "path_stone": 0, "grass_tuft": 0, "flowers": 0, "wagon_wheel": 0 }),
            ),
        ]));
    }
    let design_use = field(design, "building_use").and_then(Value::as_str).map(str::to_string);
    let suffix = sk_core::re!(r"-(?:back|side)$", "u");
    for zone in map.zones.iter().filter(|zone| zone.kind == "interior") {
        let owner = text::replace_first(suffix, &zone.id, "");
        let use_ = match built.uses.get(&owner) {
            Some(use_) => Some(use_.clone()),
            None => design_use.clone(),
        };
        let single = !map.zones.iter().any(|other| other.id == format!("{}-back", zone.id));
        let mut entry = object(vec![("zoneId", json!(zone.id)), ("theme", json!("interior")), ("density", json!(30))]);
        if let (Some(target), Value::Object(plan)) = (entry.as_object_mut(), house_plan(&zone.id, use_.as_deref(), single)) {
            for (key, value) in plan {
                target.insert(key, value);
            }
        }
        zones.push(entry);
    }
    let common = ["common".to_string()];
    place_ruins_field(&mut map, &RuinsFieldOptions { seed, zone: "common", asked: input.ruins_asked, chance: 0.25 });
    let rough = if is(design, "climate", "cold") {
        RoughKind::Snow
    } else if is(design, "climate", "arid") {
        RoughKind::Sand
    } else {
        RoughKind::Mud
    };
    roughen_ground(&mut map, &RoughOptions { seed, kind: rough, zones: Some(&common), patches: 3 });
    place_vignettes(&mut map, &VignetteOptions { seed, set: "settlement", zones: Some(&common), limit: 1, text: input.scene_text, hug_walls: false });
    if !urban {
        super::yards::dress_yards(&mut map, &built.uses, seed)?;
    }
    let max = max_props(&map);
    place_props(&mut map, &format!("{seed}:props"), &plans_of(&zones), max)?;

    let floor_of = |map: &TacticalMap, zone_id: &str| {
        let back = format!("{zone_id}-back");
        let side = format!("{zone_id}-side");
        tm::cells(map).filter(|cell| cell.passable && (cell.zone == zone_id || cell.zone == back || cell.zone == side)).count() as i64
    };
    let rank = |use_: &str| match use_ {
        "tavern" => Some(0),
        "manor" => Some(1),
        "shop" => Some(2),
        _ => None,
    };
    let mut storeyed: Vec<(String, i64, i64)> = built
        .uses
        .iter()
        .filter_map(|(zone_id, use_)| rank(use_).map(|rank| (zone_id.clone(), rank, floor_of(&map, zone_id))))
        .filter(|(_, _, floor)| *floor >= LARGE_HOUSE_FLOOR)
        .collect();
    storeyed.sort_by(|left, right| left.1.cmp(&right.1).then(right.2.cmp(&left.2)).then_with(|| text::locale_compare(&left.0, &right.0)));
    let mut scene_levels: Vec<SceneLevel> = Vec::new();
    if let Some((zone_id, _, _)) = storeyed.first() {
        let house = map.zones.iter().find(|zone| zone.id == *zone_id).map_or_else(|| "дом".to_string(), |zone| zone.label.clone());
        let declared: Vec<&Value> = match input.levels {
            Value::Array(levels) => levels
                .iter()
                .filter(|level| {
                    let offset = js::number(field(level, "offset"));
                    offset == 1.0 || offset == -1.0
                })
                .collect(),
            _ => Vec::new(),
        };
        scene_levels = if declared.is_empty() {
            vec![SceneLevel { offset: 1.0, hint: format!("верхний этаж: {house}"), label: "Второй этаж".into() }]
        } else {
            declared
                .iter()
                .map(|level| SceneLevel { offset: js::number(field(level, "offset")), hint: js::s(field(level, "hint")), label: js::s(field(level, "label")) })
                .collect()
        };
        let declared_json = Value::Array(
            scene_levels
                .iter()
                .map(|level| {
                    let name = if !level.label.is_empty() {
                        level.label.clone()
                    } else if level.offset > 0.0 {
                        "Второй этаж".into()
                    } else {
                        "Погреб".into()
                    };
                    json!({ "offset": js::num(level.offset), "hint": level.hint, "label": format!("{name} — {house}") })
                })
                .collect(),
        );
        ensure_declared_transitions(&mut map, &declared_json, zone_id)?;
        if !map.props.iter().any(|prop| prop.transition.is_some()) {
            scene_levels.clear();
        }
    }
    if is(design, "topology", "river") {
        dress_water_edges(&mut map, seed)?;
    }
    ensure_prop_access(&mut map);
    Ok(ThemedScene { map, theme: definition.id.into(), warnings: built.warnings, levels: (!scene_levels.is_empty()).then_some(scene_levels) })
}

struct OpenInput<'a> {
    seed: &'a str,
    width: &'a Value,
    height: &'a Value,
    location_id: &'a Value,
    location: &'a Value,
    theme: &'a Value,
    design: &'a Value,
    description: &'a Value,
    scene_text: &'a str,
    ruins_asked: bool,
    program: Option<&'a Value>,
}

/// Учитывает сюжетное описание только для ближайшего места.
///
/// Название и тема уже задают канон сцены. Описание добавляет геометрию, если
/// прямо говорит о ней, но фразы о далёком, прежнем или отсутствующем объекте
/// не превращаются в воду, пропасть или лагерь под ногами отряда.
fn description_has_present_cue(description: &str, cue: &Regex) -> bool {
    let source = text::lower(description);
    let suppressed_before = sk_core::re!(
        r"(?:нет|не\s+(?:было|видно|осталось)|без|отсутств\p{L}*|далек\p{L}*|вдал\p{L}*|поодаль|прежн\p{L}*|прошл\p{L}*|бывш\p{L}*|раньше|когда[- ]то|след\p{L}*|остат\p{L}*)[^.!?…;,:—]{0,32}$",
        "u"
    );
    let suppressed_after = sk_core::re!(
        r"^[^.!?…;,:—]{0,32}(?:нет|не\s+(?:было|видно|осталось)|без|отсутств\p{L}*|далек\p{L}*|вдал\p{L}*|поодаль|прежн\p{L}*|прошл\p{L}*|бывш\p{L}*|раньше|когда[- ]то|след\p{L}*|остат\p{L}*)",
        "u"
    );

    for sentence in source.split(|character: char| matches!(character, '.' | '!' | '?' | '…' | ';')) {
        for matched in cue.find_iter(sentence).filter_map(|match_result| match_result.ok()) {
            let before = &sentence[..matched.start()];
            let after = &sentence[matched.end()..];
            let before_tail: String = before.chars().rev().take(48).collect::<String>().chars().rev().collect();
            let after_head: String = after.chars().take(48).collect();
            if text::test(suppressed_before, &before_tail) || text::test(suppressed_after, &after_head) {
                continue;
            }
            return true;
        }
    }
    false
}

fn build_open_scene(definition: &'static SceneTheme, input: &OpenInput<'_>) -> Result<ThemedScene> {
    let def = definition.json();
    let design = input.design;
    let seed = input.seed;
    let arid = is(design, "climate", "arid");
    let cold = is(design, "climate", "cold");
    let wetland = is(design, "climate", "wetland");
    let place_text = text::lower(&format!("{} {}", template(input.location), template(input.theme)));
    let description = template(input.description);
    let chasm_name_cue = sk_core::re!(r"ущель|пропаст|обрыв|расщелин|разлом|бездн", "u");
    let chasm_description_cue = sk_core::re!(
        r"ущель\p{L}*|пропаст(?:ь|и|ью|ей|ям|ями|ях)?(?!\p{L})|обрыв(?:а|у|ом|е|ы|ов|ам|ами|ах)?(?!\p{L})|расщелин\p{L}*|разлом(?:а|у|ом|е|ы|ов|ам|ами|ах)?(?!\p{L})|бездн\p{L}*",
        "u"
    );
    let bridge_name_cue = sk_core::re!(r"(?<![а-яё])мост|переправ|(?<![а-яё])брод", "u");
    let bridge_description_cue = sk_core::re!(
        r"мост(?:а|у|ом|е|ы|ов|ам|ами|ах)?(?!\p{L})|переправ(?:а|ы|у|ой|е|ам|ами|ах)?(?!\p{L})|брод(?:а|у|ом|е|ы|ов|ам|ами|ах)?(?!\p{L})",
        "u"
    );
    let pond_name_cue = sk_core::re!(r"оазис|пруд|озер|озёр|родник|источник\s+вод|водо[её]м|залив", "u");
    let ford_cue = sk_core::re!(r"(?<!\p{L})брод(?:а|у|ом|е|ы|ов|ам|ами|ах)?(?!\p{L})", "u");
    let pond_description_cue = sk_core::re!(
        r"оазис(?:а|у|ом|е|ы|ов|ам|ами|ах)?(?!\p{L})|пруд(?:а|у|ом|е|ы|ов|ам|ами|ах)?(?!\p{L})|озер(?:о|а|у|ом|е|ы|ов|ам|ами|ах)?(?!\p{L})|озёр(?:о|а|у|ом|е|ы|ов|ам|ами|ах)?(?!\p{L})|родник(?:а|у|ом|е|и|ов|ам|ами|ах)?(?!\p{L})|источник(?:а|у|ом|е|и|ов|ам|ами|ах)?\s+(?:вод\p{L}*|пресн\p{L}*\s+вод\p{L}*)",
        "u"
    );
    let camp_name_cue = sk_core::re!(r"лагер|стоянк|бивак|привал|разбойн|бандит", "u");
    let camp_description_cue = sk_core::re!(
        r"лагер(?:ь|я|ю|ем|е|и|ей|ям|ями|ях)?(?!\p{L})|стоянк(?:а|и|у|ой|е|ам|ами|ах)?(?!\p{L})|бивак(?:а|у|ом|е|и|ов|ам|ами|ах)?(?!\p{L})|привал(?:а|у|ом|е|ы|ов|ам|ами|ах)?(?!\p{L})",
        "u"
    );
    let chasm_scene = text::test(chasm_name_cue, &place_text) || description_has_present_cue(&description, chasm_description_cue);
    let bridge_scene = text::test(bridge_name_cue, &place_text) || description_has_present_cue(&description, bridge_description_cue);
    let pond_scene = js::truthy(field(design, "waterBody")) || text::test(pond_name_cue, &place_text) || description_has_present_cue(&description, pond_description_cue);
    let camp_scene = text::test(camp_name_cue, &place_text) || description_has_present_cue(&description, camp_description_cue);
    let river_topology = is(design, "topology", "river");
    let crossing_scene = !chasm_scene && (river_topology || bridge_scene);
    let forest = definition.id == "forest";
    let graves = js::truthy(def.get("graves"));
    let natural = !graves && !chasm_scene && (!camp_scene || pond_scene || crossing_scene);
    let mut terrain = def.as_object().cloned().unwrap_or_default();
    terrain.insert("chasm".into(), json!(chasm_scene));
    terrain.insert("river".into(), json!(crossing_scene));
    terrain.insert("ford".into(), json!(text::test(ford_cue, &place_text) || description_has_present_cue(&description, ford_cue)));
    terrain.insert("pond".into(), json!(pond_scene || wetland));
    terrain.insert("largeLake".into(), json!(text::test(sk_core::re!(r"оз[её]р|залив", "u"), &place_text) || js::truthy(field(design, "waterBody"))));
    terrain.insert("naturalTerrain".into(), json!(natural));
    let road = if js::truthy(def.get("road")) { def.get("road").cloned().unwrap_or(json!(true)) } else { json!(river_topology || bridge_scene || chasm_scene) };
    terrain.insert("road".into(), road);
    let architecture = field(design, "architecture").and_then(Value::as_str).filter(|value| ["stone", "marble", "metal"].contains(value));
    terrain.insert("bridgeMaterial".into(), json!(architecture.unwrap_or("wood")));
    let material = if arid {
        Some(json!("sand"))
    } else if cold {
        Some(json!("ice"))
    } else if wetland {
        Some(json!("earth"))
    } else {
        def.get("material").cloned()
    };
    insert_or_remove(&mut terrain, "material", material);
    terrain.insert("surface".into(), json!(if cold { "ice" } else { "none" }));
    terrain.insert("wetland".into(), json!(wetland));
    let label = if forest {
        if arid && pond_scene {
            json!("Оазис")
        } else if arid {
            json!("Сухое редколесье")
        } else if cold {
            json!("Заснеженный лес")
        } else if wetland {
            json!("Заболоченная чаща")
        } else {
            def.get("label").cloned().unwrap_or(Value::Null)
        }
    } else {
        def.get("label").cloned().unwrap_or(Value::Null)
    };
    terrain.insert("label".into(), label);
    let climate: Option<(&[&str], &[&str])> = if arid && pond_scene {
        Some((&["bush", "shrub", "tree_dead"], &["bush", "shrub", "grass_tuft", "flowers", "fern", "boulder", "tree_dead", "cactus_cluster", "desert_boulders"]))
    } else if arid {
        Some((&["tree_dead", "boulder", "cactus_cluster"], &["tree_dead", "tree_stump", "boulder", "bush", "woodpile", "desert_boulders", "cactus_cluster", "dead_scrub", "sand_dune", "broken_obelisk"]))
    } else if cold {
        Some((&["tree_pine", "tree_spruce", "fallen_log", "snowy_boulder"], &["tree_pine", "tree_spruce", "tree_dead", "boulder", "snowy_boulder", "snowdrift", "ice_pillars", "snow_cairn"]))
    } else if wetland {
        Some((
            &["tree_dead", "fallen_log", "bush", "reed_cluster"],
            &["tree_dead", "bush", "fern", "fallen_log", "reed_cluster", "bog_pool", "mud_patch", "peat_mound", "rotten_log", "lily_pad_cluster", "mangrove_roots", "swamp_totem"],
        ))
    } else {
        None
    };
    if let Some((require, prefer)) = climate {
        terrain.insert("require".into(), strings(require));
        terrain.insert("prefer".into(), strings(prefer));
    }
    let climate_themes: &[&str] = if arid {
        &["desert"]
    } else if cold {
        &["winter"]
    } else if wetland {
        &["swamp"]
    } else {
        &[]
    };
    terrain.insert("climateThemes".into(), strings(climate_themes));
    // Место в лесу, к которому ведёт тропа: по словам сцены, иначе по сиду.
    // Стоянка или святилище — на поляне; ручей с мостком или бродом — за ней.
    let woodland = forest && !arid && !cold && !wetland && natural && !crossing_scene && !pond_scene
        && def.get("material").and_then(Value::as_str) == Some("grass");
    let woodland_feature = woodland.then(|| {
        let stream_cue = sk_core::re!(r"(?<!\p{L})руч(?:ей|ья|ью|ьём|ьем|ье|ьи|ьёв|ьев|ьям|ьями|ьях|еёк|ейк\p{L}*)(?!\p{L})", "u");
        let shrine_cue = sk_core::re!(r"святилищ\p{L}*|капищ\p{L}*|алтар\p{L}*|идол\p{L}*|менгир\p{L}*|кромлех\p{L}*|дольмен\p{L}*|каменн\p{L}*\s+круг\p{L}*|круг\p{L}*\s+(?:из\s+)?камн\p{L}*", "u");
        let fire_cue = sk_core::re!(r"кост(?:[её]р|р\p{L}*|рищ\p{L}*)(?!\p{L})|навес\p{L}*|ночлег\p{L}*", "u");
        let named = |cue| text::test(cue, &place_text) || description_has_present_cue(&description, cue);
        let mut random = super::random_for(&format!("woodland-feature:{seed}"));
        // Бросок прежнего «ручья по сиду» остаётся: поляна и переход те же.
        let _stream_roll = random();
        let glade_roll = random();
        let crossing_roll = random();
        // Случайные дополнения не возвращают в сцену то, что описание
        // исключило. Явно названный ручей без моста можно перейти вброд.
        let local = text::lower(&description);
        let excluded = |cue| text::test(cue, &local) && !description_has_present_cue(&local, cue);
        let dry_cue = sk_core::re!(r"сух\p{L}*\s+(?:бор|лес|ельник|сосняк|чащ|овраг|русл)|засух\p{L}*|безвод\p{L}*|(?:без|нет)\s+воды|воды\s+нет", "u");
        let no_bridge = excluded(bridge_description_cue);
        let stream = named(stream_cue) || !(named(dry_cue) || excluded(stream_cue) || no_bridge);
        let glade = if named(shrine_cue) || excluded(camp_description_cue) {
            "shrine"
        } else if named(fire_cue) || glade_roll < 0.5 {
            "camp"
        } else {
            "shrine"
        };
        (glade, stream.then_some(if !no_bridge && crossing_roll < 0.5 { "bridge" } else { "ford" }))
    });
    if let Some((_, Some(crossing))) = woodland_feature {
        terrain.insert("woodlandStream".into(), json!(crossing));
    }
    let stones = sk_core::re!(r"(?<!\p{L})(?:камн(?:и|ей|ям|ями|ях)|каменист\p{L}*|гальк\p{L}*)(?!\p{L})", "u");
    if woodland && (text::test(stones, &place_text) || description_has_present_cue(&description, stones)) {
        terrain.insert("rockyGround".into(), json!(true));
    }
    let terrain = Value::Object(terrain);
    let width = js::number(Some(input.width));
    let height = js::number(Some(input.height));
    let (mut map, open_layout) = layout_open(&terrain, &LayoutOptions { seed, width, height, location_id: text_or_empty(input.location_id) })?;
    let layout = Some(&open_layout);
    if graves {
        place_grave_rows(&mut map, &open_layout, seed)?;
    }
    let temperate = !arid && !cold && !wetland;
    let ruin_fragments = if input.ruins_asked && !camp_scene && !graves { place_ruin_fragments(&mut map, layout, seed, 4)? } else { 0 };
    if !camp_scene && ruin_fragments == 0 && (!natural || input.ruins_asked) {
        place_ruins_field(&mut map, &RuinsFieldOptions { seed, zone: "field", asked: input.ruins_asked, chance: 0.4 });
    }
    let field_zone = ["field".to_string()];
    if graves {
        if temperate {
            roughen_ground(&mut map, &RoughOptions { seed, kind: RoughKind::Undergrowth, zones: Some(&field_zone), patches: 2 });
        }
        if cold || arid {
            roughen_ground(&mut map, &RoughOptions { seed, kind: if cold { RoughKind::Snow } else { RoughKind::Sand }, zones: Some(&field_zone), patches: 2 });
        }
    }
    if !camp_scene {
        let woodland_glade = map.zones.iter().any(|zone| zone.id == "square" && zone.label == "Лесная поляна");
        let focus = input.program.and_then(|program| program["focus"].as_str()).filter(|_| woodland_glade).and_then(|id| requirement_assets(id).into_iter().next());
        // Стоянка на поляне: названная примета с костром встаёт туда же.
        let focus = if woodland_glade && matches!(woodland_feature, Some(("camp", _))) { Some("campfire") } else { focus };
        let stage_zones = ["field".to_string(), "square".to_string()];
        let zones = if focus.is_some() { &stage_zones[..] } else { &field_zone[..] };
        let options = VignetteOptions { seed, set: "wild", zones: Some(zones), limit: if natural { 0 } else { 1 }, text: input.scene_text, hug_walls: false };
        place_vignettes_with_focus(&mut map, &options, focus.map(|asset| (asset, "square")));
    }
    if !graves && !natural {
        let assets: &[&str] = if arid {
            &["desert_boulders", "boulder", "rock_cluster"]
        } else if cold {
            &["snowy_boulder", "tree_spruce", "rotten_log", "boulder"]
        } else if wetland {
            &["rotten_log", "tree_dead", "mossy_rock"]
        } else if forest {
            &["tree_oak", "boulder", "rotten_log", "tree_spruce", "rock_cluster"]
        } else {
            &["boulder", "rotten_log", "rock_cluster", "tree_oak", "mossy_rock"]
        };
        place_nature_cover(&mut map, layout, seed, assets, if forest { 0.18 } else { 0.26 })?;
    }
    let already = |map: &TacticalMap, asset_id: &str| map.props.iter().filter(|prop| prop.asset_id == asset_id).count() as i64;
    let wild_caps = json!({
        "campfire": 0.max(if camp_scene { 2 } else { 1 } - already(&map, "campfire")), "cart": 0.max(1 - already(&map, "cart")), "wagon_wheel": 0.max(1 - already(&map, "wagon_wheel")),
        "well": 0, "haystack": 0, "hitching_post": 0, "water_trough": 0, "lamp_post": 0, "market_stall": 0, "village_fence": 0, "signpost": 1,
        "roadside_shrine": if graves { 2 } else { 1 }, "milestone": 2, "woodpile": 2, "broken_obelisk": 1, "swamp_totem": 1, "snow_cairn": 2, "scout_tent": 2, "bog_pool": 2,
        "ice_pillars": 3, "snowy_boulder": 5, "desert_boulders": 4, "cactus_cluster": 4, "dead_scrub": 4, "rotten_log": 3, "reed_cluster": 5, "peat_mound": 3, "camp_dummy": 2,
        "shield_rack": 2, "spiked_beam_barrier": 3, "mangrove_roots": 3, "giant_fungus": 2,
    });
    let caps = if arid && pond_scene {
        spread(&wild_caps, &json!({ "boulder": 5, "tree_dead": 4, "tree_stump": 2 }))
    } else if graves {
        spread(&wild_caps, &json!({ "grave": 4, "roadside_shrine": 0, "statue": 0, "sarcophagus": 0, "crypt_niche": 0, "urn": 2, "altar": 0, "brazier": 0, "cobweb": 0, "bone_pile": 1 }))
    } else {
        wild_caps.clone()
    };
    let density = if is(design, "density", "sparse") {
        json!(9)
    } else if is(design, "density", "dense") {
        json!(20)
    } else {
        either(def.get("density"), None).unwrap_or(json!(14))
    };
    let mut zone = Map::new();
    zone.insert("zoneId".into(), json!("field"));
    zone.insert("theme".into(), json!(definition.id));
    zone.insert("density".into(), density);
    insert_opt(&mut zone, "require", terrain.get("require").cloned());
    insert_opt(&mut zone, "prefer", terrain.get("prefer").cloned());
    zone.insert("caps".into(), caps);
    if graves {
        zone.insert("require".into(), json!(["tree_dead"]));
    }
    if camp_scene {
        let mut extra = vec!["interior", "camp"];
        extra.extend_from_slice(climate_themes);
        zone.insert("extraThemes".into(), strings(&extra));
        zone.insert("require".into(), extend(terrain.get("require"), &["campfire", "crate", "sack", "chest", "woodpile", "scout_tent", "bedroll_cluster"]));
        let mut prefer_extra = vec!["crate", "sack", "barrel", "bedroll_cluster", "shield_rack", "camp_dummy", "spiked_beam_barrier"];
        if cold {
            prefer_extra.push("winter_cache");
        }
        zone.insert("prefer".into(), extend(terrain.get("prefer"), &prefer_extra));
        zone.insert("caps".into(), spread(&wild_caps, &CAMP_INTERIOR_OFF));
    } else if !climate_themes.is_empty() {
        zone.insert("extraThemes".into(), strings(climate_themes));
    }
    let max = max_props(&map);
    if natural && !camp_scene {
        let density = field(design, "density").and_then(Value::as_str).unwrap_or("");
        let trees = [
            ("tree_spruce", sk_core::re!(r"(?<!\p{L})(?:ел(?:ь|и|ью|ям|ями|ях|ей)|[её]лк\p{L}*|ел[оь]в\p{L}*|ельник\p{L}*)(?!\p{L})", "u")),
            ("tree_birch", sk_core::re!(r"(?<!\p{L})бер[её]з\p{L}*(?!\p{L})", "u")),
            ("tree_oak", sk_core::re!(r"(?<!\p{L})дуб(?:а|у|ом|е|ы|ов|ам|ами|ах)?(?!\p{L})", "u")),
        ];
        let named_trees: Vec<_> = trees.into_iter().filter_map(|(id, cue)| {
            (text::test(cue, &place_text) || description_has_present_cue(&description, cue)).then_some(id)
        }).collect();
        dress_natural_ground(&mut map, &open_layout, seed, &terrain, density, &named_trees)?;
        if let Some((glade, _)) = woodland_feature {
            place_woodland_feature(&mut map, &open_layout, seed, glade)?;
            dress_woodland_floor(&mut map, &open_layout, seed)?;
        }
    } else {
        place_props(&mut map, &format!("{seed}:props"), &plans_of(&[Value::Object(zone)]), max)?;
    }
    if !natural {
        dress_water_edges(&mut map, seed)?;
    }
    if map.zones.iter().any(|zone| zone.id == "square") {
        let requirements = input.program.map_or_else(Vec::new, normalize_scene_requirements);
        let required: Vec<&str> = if graves {
            vec!["roadside_shrine", "statue"]
        } else {
            requirements.iter().filter_map(|requirement| {
                let assets = requirement_assets(&requirement.id);
                let have = assets.iter().map(|asset| already(&map, asset)).sum::<i64>();
                if have as f64 >= requirement.count { None } else { assets.into_iter().next() }
            }).collect()
        };
        if !required.is_empty() {
            let themes: Vec<&str> = required.iter().filter_map(|id| asset_by_id(id)).filter_map(|asset| asset.themes.first().map(String::as_str)).collect();
            let plans = plans_of(&[json!({ "zoneId": "square", "theme": "exterior", "extraThemes": themes, "density": 0, "require": required })]);
            let limit = (map.props.len() + required.len()) as i64;
            place_props(&mut map, &format!("{seed}:shore-stage"), &plans, limit.min(max))?;
        }
    }
    if natural && !camp_scene {
        let assets: &[&str] = if arid {
            &["desert_boulders", "tree_dead"]
        } else if cold {
            &["snowy_boulder", "tree_spruce", "tree_pine"]
        } else if wetland {
            &["rotten_log", "tree_dead", "mossy_rock"]
        } else if forest {
            &["boulder", "tree_oak", "tree_birch"]
        } else {
            &["boulder", "tree_oak", "mossy_rock"]
        };
        let target = if forest && temperate { 0.31 } else { 0.22 };
        place_nature_cover(&mut map, layout, seed, assets, target)?;
    }
    ensure_prop_access(&mut map);
    if !graves {
        let thick = forest || wetland;
        let kinds: &[&str] = if cold {
            &["snow"]
        } else if arid {
            &["sand"]
        } else if wetland {
            &["mud", "shallows"]
        } else if forest {
            &["undergrowth", "undergrowth", "windfall"]
        } else {
            &["undergrowth", "mud"]
        };
        roughen_open_terrain(&mut map, layout, seed, kinds, if thick { 0.15 } else { 0.085 }, if thick { (5, 12) } else { (3, 8) })?;
    }
    Ok(ThemedScene { map, theme: definition.id.into(), warnings: Vec::new(), levels: None })
}

/// `layoutSettlement(theme, { seed, width, height, locationId, design })`:
/// узкий фасад генератора поселений для старых вызывающих.
pub fn layout_settlement(theme: &Value, options: &Value) -> Result<TacticalMap> {
    if options.is_null() {
        return Err(ThemeError::type_error("seed"));
    }
    let seed = param(options, "seed", json!("settlement"));
    let width = param(options, "width", json!(26));
    let height = param(options, "height", json!(26));
    let location_id = param(options, "locationId", json!(""));
    let design = param(options, "design", json!({}));
    let built = build_settlement_scene(&generator_options(&[("seed", &seed), ("width", &width), ("height", &height), ("locationId", &location_id), ("theme", theme), ("design", &design)]))?;
    Ok(built.map)
}
