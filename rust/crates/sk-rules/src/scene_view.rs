//! Опись сцены: кто и что здесь есть (общий слой привязки заявки к сцене,
//! решение владельца 30 ноября).
//!
//! Модуля JS у этого файла нет: он появился уже на Rust. Слои разбора слов
//! игрока (нападение словами, обещание, социальный поступок, вопрос
//! присутствующему, ближайшая проверка, таблица исходов) раньше каждый сам
//! выяснял, кто и что есть в сцене. Здесь — один источник: чистые функции от
//! состояния (без часов и случайности) и общие формы ответа.
//!
//! - **Люди.** [`board_people`] — враги на доске и NPC текущего места с видом
//!   ([`PersonKind`]), доступностью и соседством с героем; [`npcs_here`] — NPC
//!   места для наблюдателей тайного действия; [`talk_partner_ids`],
//!   [`named_partner_ids`], [`last_partner_id`] и [`partner_ref`] — с кем
//!   говорит герой (проекция игрока); [`addressed_partner_id`] — к кому
//!   обращён вопрос; [`speaker_names`] и [`question_leads`] — кого назвать в
//!   ответе.
//! - **Ссылка на человека** — одна форма [`PersonRef`] на все слои: назван
//!   один, несколько, отсутствующий, никто (но слова к кому-то обращены) или
//!   никто вообще.
//! - **Вещи.** [`scene_things`] — предметы карты сцены с подписью, видом
//!   ([`ThingKind`]), авторской уликой, переносной вещью и досягаемостью;
//!   ссылка на вещь — [`ThingRef`] ([`thing_ref`]).
//! - **Укрытие** (решение владельца Р18) — [`hiding_cover`]: есть ли рядом с
//!   героем обстановка, стена или закрытая дверь, темнота, что закрыли бы его
//!   от наблюдателей тайного действия, и где ближайшее такое место
//!   ([`hiding_spot_text`]). Темнота — только по освещённости зоны клетки
//!   карты (`lightLevel: dark`); ночь канона сцены и тёмное зрение не
//!   учитываются.
//! - **«Этого здесь нет»** — одна функция [`absence_text`] на человека, вещь,
//!   адресата слов и укрытие; вид причины — [`Absence`]. Прежние тексты
//!   держат эталоны и контракт, выравнивать их — следующая задача.
//!
//! Понятий «здесь» сейчас несколько, и опись их не выравнивает — это прежнее
//! поведение, которое держат эталоны. Каждое названо своей функцией:
//!
//! - **место по `location_id`** (`present_scene_npcs`, живые): нападение
//!   словами ([`board_people`]) и наблюдатели тайного действия ([`npcs_here`]);
//! - **место по имени** (`location` NPC совпадает с местом сцены без учёта
//!   регистра, пустое — везде): собеседники ([`talk_partner_ids`],
//!   [`named_partner_ids`]);
//! - **место по имени после очистки** ([`speaker_names`]): прямой ответ
//!   реплике, у которой нет адресата;
//! - **место по имени или по фигуре сцены** ([`question_leads`]): кого
//!   спросить в ответе на вопрос.

use serde_json::Value;
use sk_core::{game, js, re, text};

// ---------------------------------------------------------------------------
// Люди
// ---------------------------------------------------------------------------

/// Кто стоит за именем в сцене.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PersonKind {
    /// Живой враг на доске.
    Enemy,
    /// NPC с боевым листом и постом на карте: с ним дерутся по правилам боя.
    Fighter,
    /// NPC без боевого листа: мирный человек.
    Peaceful,
    /// Мирное сюжетное лицо сценария (`sk_scenario::protected_npcs`): лист у
    /// него может быть, но удар по нему — нападение, а не бой (решение
    /// владельца Р11).
    Protected,
}

/// Человек сцены глазами отряда ([`board_people`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScenePerson {
    pub id: String,
    /// Имя как записано (без обрезки).
    pub name: String,
    pub kind: PersonKind,
    /// Стоит в текущем месте и доступен. Враг на доске — всегда здесь.
    pub here: bool,
    /// Где он, если не здесь (`location` записи NPC).
    pub location: String,
    /// Пост NPC — соседняя с героем клетка (по Чебышёву); у врагов — `false`.
    pub adjacent: bool,
}

/// Идёт ли бой: флаг механики или живая очередь (`sk_core::game`).
pub fn combat_active(state: &Value) -> bool {
    js::is_true(js::path(state, &["mechanics", "combat", "active"])) || game::combat_active(state)
}

fn social_npcs(state: &Value) -> &[Value] {
    state.get("social").and_then(|social| social.get("npcs")).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

/// Скрыт ведущим и не открывается присутствием.
fn hidden_by_gm(npc: &Value) -> bool {
    npc.get("visibility").and_then(Value::as_str) == Some("gm_only") && !js::is_true(npc.get("reveal_on_presence"))
}

/// Люди сцены для нападения словами (план Асстохана, 3.5): живые враги на
/// доске (с id и именем), затем записи NPC, кроме скрытых ведущим, — и тех,
/// кто здесь (место по `location_id`, жив и доступен), и известных отряду в
/// других местах. Повтор id врага среди NPC пропускается. `actor_id` — герой,
/// от которого меряется соседство.
pub fn board_people(state: &Value, actor_id: &str) -> Vec<ScenePerson> {
    let hero_at = game::actor_position(state, actor_id);
    let mut people: Vec<ScenePerson> = Vec::new();
    for enemy in state.get("enemies").and_then(Value::as_array).into_iter().flatten().filter(|enemy| game::is_living_actor(enemy)) {
        let id = js::s(enemy.get("id"));
        let name = js::s(enemy.get("name"));
        if !id.is_empty() && !name.is_empty() {
            people.push(ScenePerson { id, name, kind: PersonKind::Enemy, here: true, location: String::new(), adjacent: false });
        }
    }
    let present: Vec<String> = sk_npc_world::npc_positioning::present_scene_npcs(state).iter().map(|npc| js::string(npc.get("id"))).collect();
    for npc in social_npcs(state) {
        let id = js::string(npc.get("id"));
        let name = text::trim(&js::s(npc.get("name"))).to_string();
        if id.is_empty() || name.is_empty() || hidden_by_gm(npc) || people.iter().any(|person| person.id == id) {
            continue;
        }
        let here = present.contains(&id) && !js::is_false(npc.get("available"));
        let kind = if crate::society_helpers::npc_fights_by_rules(state, &id) {
            PersonKind::Fighter
        } else if sk_scenario::protected_npcs::scenario_npc_protected(state, &id) {
            PersonKind::Protected
        } else {
            PersonKind::Peaceful
        };
        let location = if here { String::new() } else { text::trim(&js::s(npc.get("location"))).to_string() };
        // Пост NPC — одна клетка; рядом — соседняя клетка по Чебышёву.
        let adjacent = here
            && sk_npc_world::npc_positioning::npc_placement_for(state, &Value::String(id.clone()), None).zip(hero_at).is_some_and(|(post, hero)| {
                let (x, y) = (js::number(post.get("x")), js::number(post.get("y")));
                (x - hero.x as f64).abs().max((y - hero.y as f64).abs()) <= 1.0
            });
        people.push(ScenePerson { id, name, kind, here, location, adjacent });
    }
    people
}

/// NPC текущего места (по `location_id`, живые), которых видит отряд и которые
/// доступны: те, кто может заметить тайное действие героя (план Асстохана, 3.2).
pub fn npcs_here(state: &Value) -> Vec<Value> {
    sk_npc_world::npc_positioning::present_scene_npcs(state)
        .into_iter()
        .filter(|npc| !js::s(npc.get("id")).is_empty() && !hidden_by_gm(npc) && !js::is_false(npc.get("available")))
        .collect()
}

/// `String(x).trim().toLocaleLowerCase('ru')`.
fn place_key(value: Option<&Value>) -> String {
    text::lower(text::trim(&js::s(value)))
}

/// Собеседник по месту: доступен, и его `location` пуст или совпадает с
/// местом сцены (`sceneNpcFilter` оркестратора).
pub fn at_scene_place(state: &Value, npc: &Value) -> bool {
    let location = place_key(js::path(state, &["scene", "location"]));
    !js::is_false(npc.get("available")) && (location.is_empty() || !js::truthy(npc.get("location")) || place_key(npc.get("location")) == location)
}

/// С кем здесь можно говорить (`visible_state` — проекция игрока с
/// социальным слоем): собеседники по месту, кроме скрытых ведущим, с id.
pub fn talk_partner_ids(visible_state: &Value) -> Vec<String> {
    social_npcs(visible_state)
        .iter()
        .filter(|npc| at_scene_place(visible_state, npc))
        .filter(|npc| npc.get("visibility").and_then(Value::as_str) != Some("gm_only"))
        .map(|npc| js::string(npc.get("id")))
        .filter(|id| !id.is_empty())
        .collect()
}

/// С кем говорил герой последним, если тот здесь (`present` —
/// [`talk_partner_ids`]).
pub fn last_partner_id(visible_state: &Value, player_id: &str, present: &[String]) -> Option<String> {
    visible_state
        .get("social")
        .and_then(|social| social.get("conversations"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .rev()
        .find(|entry| entry.get("hero_id").and_then(Value::as_str) == Some(player_id))
        .map(|entry| js::string(entry.get("npc_id")))
        .filter(|id| present.contains(id))
}

/// Собеседники сцены, названные в тексте: имя, первое имя, алиас или роль
/// (`intent_parser::resolve_present_social_actors` — равные по силе
/// совпадения остаются все), только те, у кого есть социальная запись.
///
/// Обращение по должности (решение владельца Р25): слова роли — поле `role`
/// и метки профиля (`tags`, русские алиасы должности в данных мира), склонения
/// — сопоставлением основ того же разбора. Имя старше должности: если равных
/// совпадений несколько, а имя с заглавной названо только у части из них
/// («Спрашиваю Орена о короле»: «Король» — первое слово имени Ареса, но в
/// реплике оно со строчной), остаются названные по имени.
pub fn named_partner_ids(text_value: &str, visible_state: &Value) -> Vec<String> {
    let social_ids: Vec<String> = social_npcs(visible_state).iter().map(|npc| js::string(npc.get("id"))).collect();
    let actors: Vec<Value> = sk_story::intent_parser::resolve_present_social_actors(Some(&Value::String(text_value.to_string())), Some(visible_state))
        .into_iter()
        .filter(|actor| social_ids.contains(&js::string(actor.get("id"))))
        .collect();
    let by_name: Vec<&Value> = if actors.len() > 1 { actors.iter().filter(|actor| named_by_capitalized_name(text_value, actor)).collect() } else { Vec::new() };
    let chosen: Vec<&Value> = if by_name.is_empty() || by_name.len() == actors.len() { actors.iter().collect() } else { by_name };
    let mut named: Vec<String> = chosen.iter().map(|actor| js::string(actor.get("id"))).collect();
    named.dedup();
    named
}

/// Слово с заглавной в тексте — одно из слов имени собеседника в любом падеже.
fn named_by_capitalized_name(text_value: &str, actor: &Value) -> bool {
    let name_words: Vec<String> = text::find_all(re!(r"\p{L}+", "gu"), &text::lower(&js::s(actor.get("name"))));
    text::find_all(re!(r"(?<![\p{L}\p{M}])\p{Lu}\p{Ll}+", "gu"), text_value)
        .iter()
        .map(|word| text::lower(word))
        .any(|word| name_words.iter().any(|part| sk_story::intent_parser::same_name_token(part, &word)))
}

/// Названные в тексте NPC, которых отряд знает, но которых здесь нет:
/// имя или слова роли (то же сопоставление, что [`named_partner_ids`]) у
/// записи социального слоя вне сцены. Пусто — никого такого не названо.
pub fn named_absent_ids(text_value: &str, visible_state: &Value) -> Vec<String> {
    let present = talk_partner_ids(visible_state);
    let known: Vec<Value> = social_npcs(visible_state).iter().filter(|npc| npc.get("visibility").and_then(Value::as_str) != Some("gm_only")).cloned().collect();
    // Без места сцены разбор считает собеседником каждого.
    let everywhere = serde_json::json!({ "social": { "npcs": known } });
    sk_story::intent_parser::resolve_present_social_actors(Some(&Value::String(text_value.to_string())), Some(&everywhere))
        .iter()
        .map(|actor| js::string(actor.get("id")))
        .filter(|id| !id.is_empty() && !present.contains(id))
        .collect()
}

/// Кандидаты уточнения «кому именно» (`target_candidates` намерения): имя и
/// должность каждого названного собеседника, в порядке `ids`.
pub fn partner_candidates(ids: &[String], visible_state: &Value) -> Vec<Value> {
    ids.iter()
        .filter_map(|id| social_npcs(visible_state).iter().find(|npc| js::string(npc.get("id")) == *id))
        .map(|npc| serde_json::json!({ "id": js::string(npc.get("id")), "name": js::s(npc.get("name")), "role": js::s(npc.get("role")) }))
        .collect()
}

/// Ссылка из текста на человека — одна форма на все слои.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PersonRef {
    /// Назван ровно один присутствующий.
    One(String),
    /// Названо несколько: кто (id).
    Several(Vec<String>),
    /// Назван тот, кого здесь нет: id, если он известен отряду, имя (или как
    /// назван) и где он, если известно.
    Absent { id: Option<String>, name: String, location: String },
    /// Никто не назван, но слова обращены к кому-то: единственный собеседник
    /// сцены (`only`) и тот, с кем герой говорил последним, если он здесь
    /// (`last`). Кого из двух предпочесть, решает слой.
    Implied { only: Option<String>, last: Option<String> },
    /// Никто не назван.
    Unnamed,
}

/// Как текст указывает на собеседника, кроме имён ([`partner_ref`]).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ReferenceCues {
    /// В тексте назван кто-то, кого среди присутствующих нет (слой решает
    /// своим признаком: имя с заглавной, имя за глаголом обещания).
    pub names_absent: bool,
    /// Слова обращены к кому-то без имени (местоимение, обещание в лицо).
    pub implied: bool,
}

/// Собеседник заявки: названные в `named_text` ([`named_partner_ids`]), иначе
/// назван отсутствующий (`cues.names_absent`), иначе подразумеваемый
/// (`cues.implied`: единственный собеседник и последний, с кем говорил
/// герой), иначе никто.
pub fn partner_ref(named_text: &str, visible_state: &Value, player_id: &str, cues: ReferenceCues) -> PersonRef {
    let named = named_partner_ids(named_text, visible_state);
    match named.as_slice() {
        [only] => return PersonRef::One(only.clone()),
        [] => {}
        _ => return PersonRef::Several(named),
    }
    if cues.names_absent {
        return PersonRef::Absent { id: None, name: String::new(), location: String::new() };
    }
    if !cues.implied {
        return PersonRef::Unnamed;
    }
    let present = talk_partner_ids(visible_state);
    let only = match present.as_slice() {
        [only] => Some(only.clone()),
        _ => None,
    };
    let last = last_partner_id(visible_state, player_id, &present);
    PersonRef::Implied { only, last }
}

/// Видна ли запись отряду (`visibility` пусто, `party` или `public`).
fn visible_to_party(entry: &Value) -> bool {
    match entry.get("visibility").and_then(Value::as_str) {
        None | Some("") => true,
        Some(visibility) => ["party", "public"].contains(&visibility),
    }
}

/// Вопрос начинается обращением к присутствующему собеседнику («Ваше
/// величество, …», «Орен, …») или косвенной речью к нему («спрашиваю Ареса,
/// …», «уточняю у маршала Ивары, …»): `id` этого NPC
/// (`intent_parser::direct_dialogue_speech`, `indirect_dialogue_speech`), если
/// отряд его видит.
pub fn addressed_partner_id(message: &str, visible_state: &Value) -> Option<String> {
    // Косвенная речь — тоже обращение: «Спрашиваю Ареса, устроит ли его…»
    // (разбор 4 декабря 2026).
    let (npc_id, utterance) = sk_story::intent_parser::direct_dialogue_speech(message, visible_state, "").or_else(|| sk_story::intent_parser::indirect_dialogue_speech(message, visible_state))?;
    if npc_id.is_empty() || text::trim(&utterance).is_empty() {
        return None;
    }
    social_npcs(visible_state).iter().any(|npc| js::string(npc.get("id")) == npc_id && visible_to_party(npc)).then_some(npc_id)
}

/// `clean` прежнего разбора свободного действия: NFKC, пробелы схлопнуты,
/// срез, нижний регистр.
fn clean_lower(value: Option<&Value>, maximum: usize) -> String {
    text::lower(&text::head(&text::squash_spaces(&text::nfkc(&js::s(value))), maximum))
}

/// Имена тех, с кем здесь можно говорить, — для прямого ответа реплике без
/// адресата (ближайшая проверка, план Асстохана 3.1): доступны, не скрыты
/// ведущим, место по имени совпадает с местом сцены.
pub fn speaker_names(state: &Value) -> Vec<String> {
    let scene_location = clean_lower(js::path(state, &["scene", "location"]), 180);
    social_npcs(state)
        .iter()
        .filter(|npc| !js::is_false(npc.get("available")) && npc.get("visibility").and_then(Value::as_str) != Some("gm_only") && clean_lower(npc.get("location"), 180) == scene_location)
        .map(|npc| js::s(npc.get("name")))
        .collect()
}

/// `clean` слоя вопросов: NFKC, пробелы схлопнуты, края обрезаны, срез.
fn clean(value: &str, limit: usize) -> String {
    text::head(text::trim(&text::squash_spaces(&text::nfkc(value))), limit)
}

fn fold(value: &str) -> String {
    text::lower(value).replace('ё', "е")
}

/// Кого из присутствующих можно спросить (ответ на вопрос, план Асстохана
/// 3.6): видимые отряду и доступные NPC, которые стоят фигурой в сцене
/// (`scene_npcs`, живые) или чьё место по имени — место сцены. Порядок
/// записей социального слоя.
pub fn question_leads(state: &Value) -> Vec<&Value> {
    let location = fold(&clean(&js::s(js::path(state, &["scene", "location"])), 160));
    let scene_ids: Vec<String> = state.get("scene_npcs").and_then(Value::as_array).into_iter().flatten().filter(|npc| !js::is_false(npc.get("alive"))).map(|npc| js::string(npc.get("id"))).collect();
    social_npcs(state)
        .iter()
        .filter(|npc| visible_to_party(npc) && !js::is_false(npc.get("available")))
        .filter(|npc| scene_ids.contains(&js::string(npc.get("id"))) || (!location.is_empty() && fold(&clean(&js::s(npc.get("location")), 160)) == location))
        .collect()
}

// ---------------------------------------------------------------------------
// Вещи
// ---------------------------------------------------------------------------

/// Вид предмета сцены (каталог взаимодействий `sk_tactical::scene_interactions`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ThingKind {
    /// Сундук, бочка, ящик.
    Container,
    /// Тело, кости, могила.
    Body,
    /// Мебель и обстановка.
    Furnishing,
    /// Алтарь, руна, статуя, жаровня.
    Relic,
    /// Книги, записи, карты.
    Lore,
    /// Костёр.
    Campfire,
    /// Предмет без записи каталога.
    Other,
}

impl ThingKind {
    fn of(asset_id: Option<&Value>) -> Self {
        match sk_tactical::scene_interactions::scene_interaction_catalog_entry(asset_id).map(|entry| entry.kind) {
            Some("container") => Self::Container,
            Some("corpse") => Self::Body,
            Some("furnishing") => Self::Furnishing,
            Some("relic") => Self::Relic,
            Some("lore") => Self::Lore,
            Some("campfire") => Self::Campfire,
            _ => Self::Other,
        }
    }
}

/// Предмет карты сцены глазами отряда ([`scene_things`]).
#[derive(Debug, Clone, PartialEq)]
pub struct SceneThing {
    pub prop_id: String,
    pub asset_id: String,
    /// Подпись: подпись авторской улики, иначе русское имя предмета каталога.
    pub label: String,
    pub kind: ThingKind,
    /// Авторская улика сценария на этом предмете
    /// (`scenario_inspection_for_prop`).
    pub clue: Option<Value>,
    /// Переносная вещь сцены, которую можно тайком взять
    /// (`society_helpers::free_action_scene_takes`).
    pub take: Option<crate::society_helpers::SceneTake>,
    /// Вещь уже у кого-то из героев (у переносной вещи).
    pub owned: bool,
    /// Расстояние от героя до ближайшей клетки предмета в клетках
    /// (`scene_object_distance`); `+∞` — позиция неизвестна.
    pub reach_cells: f64,
}

/// Предметы карты сцены в порядке карты: подпись, вид, улика, переносная
/// вещь и досягаемость от героя `actor_id`.
pub fn scene_things(state: &Value, actor_id: &str) -> Vec<SceneThing> {
    let location_id = sk_scenario::campaign_scenario::scenario_location_id(state);
    let takes = crate::society_helpers::free_action_scene_takes(state);
    let position = game::actor_position(state, actor_id).map(|point| serde_json::json!({ "x": point.x, "y": point.y }));
    let props = js::path(state, &["scene", "map", "props"]).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    props
        .iter()
        .map(|prop| {
            let prop_id = js::s(prop.get("id"));
            let asset = prop.get("assetId").or_else(|| prop.get("asset_id"));
            let clue = sk_scenario::campaign_scenario::scenario_inspection_for_prop(state, &location_id, &prop_id);
            let take = takes.iter().find(|take| take.prop_id == prop_id).cloned();
            let owned = take.as_ref().is_some_and(|take| crate::society_helpers::free_action_scene_take_owned(state, take));
            let clue_label = clue.as_ref().map(|clue| text::trim(&js::s(clue.get("label"))).to_string()).filter(|label| !label.is_empty());
            let label = clue_label.unwrap_or_else(|| sk_tactical::scene_interactions::scene_object_label_for(asset));
            SceneThing {
                prop_id,
                asset_id: js::s(asset),
                label,
                kind: ThingKind::of(asset),
                clue,
                take,
                owned,
                reach_cells: sk_tactical::scene_interactions::scene_object_distance(Some(prop), position.as_ref()),
            }
        })
        .collect()
}

/// Переносные вещи сцены, которых ещё нет у отряда, в порядке карты — по
/// одной на улику, как `free_action_scene_takes`.
pub fn takeable_things(things: &[SceneThing]) -> Vec<&SceneThing> {
    let mut seen: Vec<&str> = Vec::new();
    things
        .iter()
        .filter(|thing| match &thing.take {
            Some(take) if !seen.contains(&take.clue_id.as_str()) => {
                seen.push(take.clue_id.as_str());
                !thing.owned
            }
            _ => false,
        })
        .collect()
}

/// Ссылка из текста на вещь — та же форма, что у людей ([`PersonRef`]).
#[derive(Debug, Clone, PartialEq)]
pub enum ThingRef<'a> {
    /// Названа одна вещь сцены.
    One(&'a SceneThing),
    /// Названо несколько.
    Several(Vec<&'a SceneThing>),
    /// Названа вещь, которой здесь нет: как названа.
    Absent { label: String },
    /// Вещь не названа.
    Unnamed,
}

/// Вещь среди `candidates`, названная в тексте: `names_it` получает имена
/// вещи (подпись и короткое имя переносной вещи) и решает, названа ли она.
/// Слой берёт первую названную (`ThingRef::One` — первая из нескольких
/// равных отдаётся `Several`); `spoken` — как вещь названа, если ни одна не
/// подошла (пусто — не названа).
pub fn thing_ref<'a>(candidates: &[&'a SceneThing], spoken: &str, names_it: impl Fn(&[String]) -> bool) -> ThingRef<'a> {
    let named: Vec<&SceneThing> = candidates
        .iter()
        .copied()
        .filter(|thing| {
            let alias = thing.take.as_ref().map(|take| take.alias.clone()).unwrap_or_default();
            let label = thing.take.as_ref().map(|take| take.label.clone()).unwrap_or_else(|| thing.label.clone());
            let names: Vec<String> = [label, alias].into_iter().filter(|name| !name.is_empty()).collect();
            names_it(&names)
        })
        .collect();
    match named.as_slice() {
        [only] => ThingRef::One(only),
        [] if spoken.is_empty() => ThingRef::Unnamed,
        [] => ThingRef::Absent { label: spoken.to_string() },
        _ => ThingRef::Several(named),
    }
}

// ---------------------------------------------------------------------------
// Укрытие (решение владельца Р18)
// ---------------------------------------------------------------------------

/// Что закрывает героя от чужих глаз.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CoverKind {
    /// Предмет обстановки, за которым можно присесть: предмет карты с
    /// укрытием (`cover` половинное и больше или `blocksSight`) либо старая
    /// «фича» клетки из `TERRAIN_COVER` — тот же признак, что даёт укрытие в
    /// бою. Подпись — русское имя предмета.
    Furnishing(String),
    /// Стена или закрытая дверь между тем, кто смотрит, и героем.
    Wall,
    /// Тёмная зона карты (`lightLevel: dark` зоны клетки).
    Darkness,
}

/// Клетка, где можно укрыться от всех, кто смотрит.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HidingSpot {
    pub x: i64,
    pub y: i64,
    /// Шагов от героя (шаг — в соседнюю клетку, по диагонали тоже).
    pub steps: i64,
    pub cover: CoverKind,
}

/// Есть ли у героя укрытие от тех, кто может его заметить ([`hiding_cover`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HidingCover {
    /// Судить нечем: у сцены нет тактической карты или герой не стоит на ней.
    /// Поведение прежнее — проверка Скрытности.
    Unknown,
    /// Прятаться не от кого: поведение прежнее.
    NoWatchers,
    /// Укрытие в клетке героя или в шаге от неё.
    Near(HidingSpot),
    /// Рядом укрыться негде: кто смотрит и ближайшее укрытие в
    /// [`HIDING_HINT_STEPS`] шагах, если оно есть.
    Exposed { watchers: Vec<String>, nearest: Option<HidingSpot> },
}

/// Укрытие «рядом» — не дальше шага.
pub const HIDING_REACH_STEPS: i64 = 1;
/// Дальше этого ближайшее укрытие не подсказывается.
pub const HIDING_HINT_STEPS: i64 = 3;

/// Тот, кто может заметить героя: имя и клетка, если она известна.
struct Watcher {
    name: String,
    at: Option<sk_geometry::Point>,
}

fn hiding_watchers(state: &Value) -> Vec<Watcher> {
    crate::society_helpers::free_action_observers(state)
        .into_iter()
        .map(|(id, _)| {
            let enemy = state.get("enemies").and_then(Value::as_array).and_then(|enemies| enemies.iter().find(|enemy| game::actor_id(enemy) == id));
            let (name, at) = match enemy {
                Some(enemy) => (js::s(enemy.get("name")), crate::tactical_geometry::actor_point(state, &id)),
                None => {
                    let name = social_npcs(state).iter().find(|npc| js::s(npc.get("id")) == id).map(|npc| text::trim(&js::s(npc.get("name"))).to_string()).unwrap_or_default();
                    let at = sk_npc_world::npc_positioning::npc_placement_for(state, &Value::String(id.clone()), None).map(|post| sk_geometry::Point::new(js::number(post.get("x")), js::number(post.get("y"))));
                    (name, at.filter(|point| point.x.is_finite() && point.y.is_finite()))
                }
            };
            Watcher { name: if name.is_empty() { id } else { name }, at }
        })
        .collect()
}

/// Слово укрытия по id ассета, у которого нет подписи предмета сцены
/// (`scene_object_label_for`): камни, деревья и кусты на природе.
fn cover_word(asset: &str) -> &'static str {
    const WORDS: [(&str, &str); 14] = [
        ("boulder", "валун"),
        ("rock", "камни"),
        ("stone", "камни"),
        ("stalagmite", "сталагмит"),
        ("tree", "дерево"),
        ("trunk", "ствол дерева"),
        ("stump", "пень"),
        ("log", "бревно"),
        ("bush", "кусты"),
        ("shrub", "кусты"),
        ("hedge", "живая изгородь"),
        ("rubble", "обломки"),
        ("ruin", "развалины"),
        ("fence", "ограда"),
    ];
    let asset = text::lower(asset);
    WORDS.iter().find(|(key, _)| asset.contains(key)).map_or("обстановка", |(_, word)| word)
}

/// Укрытие обстановки по клеткам: подпись и закрывает ли предмет обзор целиком.
fn furnishing_cover(state: &Value, map: &sk_tactical::tactical_map::TacticalMap) -> std::collections::HashMap<(i64, i64), (String, bool)> {
    use sk_tactical::tactical_map::Cover;
    let mut by_cell = std::collections::HashMap::new();
    let label_of = |asset: &str| {
        let label = sk_tactical::scene_interactions::scene_object_label_for(Some(&Value::String(asset.to_string())));
        if label.is_empty() { cover_word(asset).to_string() } else { label }
    };
    for prop in &map.props {
        if prop.cover == Cover::None && !prop.blocks_sight {
            continue;
        }
        let cells: Vec<(i64, i64)> = if prop.footprint.is_empty() {
            vec![(prop.x.floor() as i64, prop.y.floor() as i64)]
        } else {
            prop.footprint.iter().map(|cell| (cell.x as i64, cell.y as i64)).collect()
        };
        for cell in cells {
            let entry = by_cell.entry(cell).or_insert_with(|| (label_of(&prop.asset_id), prop.blocks_sight));
            entry.1 |= prop.blocks_sight;
        }
    }
    // Старые «фичи» клеток (`TERRAIN_COVER`) прикрывают так же, как в бою.
    for cell in state.get("scene").and_then(|scene| scene.get("cells")).and_then(Value::as_array).into_iter().flatten() {
        let feature = js::s(cell.get("feature"));
        if feature.is_empty() || !crate::tactical_geometry::TERRAIN_COVER.iter().any(|(name, _)| *name == feature) {
            continue;
        }
        let (x, y) = (js::number(cell.get("x")), js::number(cell.get("y")));
        if x.is_finite() && y.is_finite() {
            by_cell.entry((x as i64, y as i64)).or_insert_with(|| (label_of(&feature), false));
        }
    }
    by_cell
}

/// Клетка в тёмной зоне карты.
fn dark_cell(map: &sk_tactical::tactical_map::TacticalMap, x: i64, y: i64) -> bool {
    let Some(cell) = sk_tactical::tactical_map::cell_at(map, x, y) else { return false };
    !cell.zone.is_empty() && map.zones.iter().any(|zone| zone.id == cell.zone && zone.light_level == "dark")
}

/// Что закрывает клетку `spot` от `watcher`; `None` — его взгляд её достаёт.
fn screened_from(scene: &crate::tactical_geometry::Scene<'_>, covers: &std::collections::HashMap<(i64, i64), (String, bool)>, spot: (i64, i64), watcher: &Watcher) -> Option<CoverKind> {
    use crate::tactical_geometry as geometry;
    let near = |cell: (i64, i64)| (cell.0 - spot.0).abs().max((cell.1 - spot.1).abs()) <= 1;
    let Some(at) = watcher.at else {
        // Где он стоит — неизвестно: прячет только обстановка вплотную.
        return (-1..=1).flat_map(|dx| (-1..=1).map(move |dy| (dx, dy))).filter(|offset| *offset != (0, 0)).find_map(|(dx, dy)| covers.get(&(spot.0 + dx, spot.1 + dy))).map(|(label, _)| CoverKind::Furnishing(label.clone()));
    };
    let target = sk_geometry::Point::new(spot.0 as f64, spot.1 as f64);
    let at = sk_geometry::Point::new(at.x.floor(), at.y.floor());
    if at == target {
        return None;
    }
    if geometry::trajectory_details_in(scene, at, target).blocked {
        return Some(CoverKind::Wall);
    }
    let line = geometry::line_cells(at, target);
    line[..line.len().saturating_sub(1)].iter().map(|point| (point.x as i64, point.y as i64)).find_map(|cell| {
        let (label, blocks_sight) = covers.get(&cell)?;
        (*blocks_sight || near(cell)).then(|| CoverKind::Furnishing(label.clone()))
    })
}

/// Клетки, куда герой дойдёт за `limit` шагов (шаг — в соседнюю клетку, по
/// диагонали тоже, если угол не перекрыт стеной), с числом шагов, по порядку
/// обхода. Клетка героя — первая, с нулём шагов.
fn hiding_spots_within(state: &Value, scene: &crate::tactical_geometry::Scene<'_>, map: &sk_tactical::tactical_map::TacticalMap, actor_id: &str, from: (i64, i64), limit: i64) -> Vec<((i64, i64), i64)> {
    use crate::tactical_geometry as geometry;
    let props = geometry::prop_movement_positions(Some(map));
    let occupied = geometry::occupied_positions(state, Some(actor_id), true);
    let point = |cell: (i64, i64)| sk_geometry::Point::new(cell.0 as f64, cell.1 as f64);
    let standable = |cell: (i64, i64)| {
        let key = geometry::key(cell.0 as f64, cell.1 as f64);
        geometry::is_walkable_cell(scene.cell(point(cell))) && !props.contains(&key) && !occupied.contains(&key)
    };
    let step_open = |a: (i64, i64), b: (i64, i64)| !geometry::map_step_blocked(map, point(a), point(b));
    let mut seen: Vec<((i64, i64), i64)> = vec![(from, 0)];
    let mut cursor = 0;
    while cursor < seen.len() {
        let (current, steps) = seen[cursor];
        cursor += 1;
        if steps >= limit {
            continue;
        }
        for (dx, dy) in [(0, -1), (1, 0), (0, 1), (-1, 0), (1, -1), (1, 1), (-1, 1), (-1, -1)] {
            let next = (current.0 + dx, current.1 + dy);
            if seen.iter().any(|(cell, _)| *cell == next) || !standable(next) {
                continue;
            }
            let open = if dx == 0 || dy == 0 {
                step_open(current, next)
            } else {
                [(current.0 + dx, current.1), (current.0, current.1 + dy)].into_iter().any(|corner| step_open(current, corner) && step_open(corner, next))
            };
            if open {
                seen.push((next, steps + 1));
            }
        }
    }
    seen
}

/// Укрытие героя `actor_id` вне боя: может ли он спрятаться там, где стоит
/// или в шаге от этого места, от всех, кто может его заметить
/// (`society_helpers::free_action_observers`). Клетка укрыта от того, кто
/// смотрит, если между ними стена или закрытая дверь (линия обзора карты
/// `trajectory_details`), если на линии вплотную к клетке стоит обстановка с
/// укрытием (или где угодно на линии — обстановка, закрывающая обзор), или
/// если клетка в тёмной зоне карты. У того, чья клетка неизвестна, прячет
/// только обстановка вплотную или темнота. Чистая функция состояния.
pub fn hiding_cover(state: &Value, actor_id: &str) -> HidingCover {
    let Some(map) = crate::tactical_geometry::scene_tactical_map(state) else { return HidingCover::Unknown };
    let Some(hero) = game::actor_position(state, actor_id) else { return HidingCover::Unknown };
    if sk_tactical::tactical_map::cell_at(&map, hero.x, hero.y).is_none() {
        return HidingCover::Unknown;
    }
    let watchers = hiding_watchers(state);
    if watchers.is_empty() {
        return HidingCover::NoWatchers;
    }
    let scene = crate::tactical_geometry::Scene::new(state);
    // Линия обзора читает клетки сцены: без них стену от пола не отличить.
    if scene.cells().is_empty() {
        return HidingCover::Unknown;
    }
    let covers = furnishing_cover(state, &map);
    let mut nearest: Option<HidingSpot> = None;
    for (spot, steps) in hiding_spots_within(state, &scene, &map, actor_id, (hero.x, hero.y), HIDING_HINT_STEPS) {
        let cover = if dark_cell(&map, spot.0, spot.1) {
            Some(CoverKind::Darkness)
        } else {
            let screens: Vec<Option<CoverKind>> = watchers.iter().map(|watcher| screened_from(&scene, &covers, spot, watcher)).collect();
            screens.iter().all(Option::is_some).then(|| screens.into_iter().flatten().next()).flatten()
        };
        let Some(cover) = cover else { continue };
        let found = HidingSpot { x: spot.0, y: spot.1, steps, cover };
        if steps <= HIDING_REACH_STEPS {
            return HidingCover::Near(found);
        }
        if nearest.is_none() {
            nearest = Some(found);
        }
    }
    HidingCover::Exposed { watchers: watchers.into_iter().map(|watcher| watcher.name).collect(), nearest }
}

/// Где укрыться, словами: «бочка, в двух шагах к северу» (север — меньший `y`).
pub fn hiding_spot_text(hero_x: i64, hero_y: i64, spot: &HidingSpot) -> String {
    let what = match &spot.cover {
        CoverKind::Furnishing(label) => label.clone(),
        CoverKind::Wall => "угол за стеной".to_string(),
        CoverKind::Darkness => "тёмный угол".to_string(),
    };
    let (dx, dy) = (spot.x - hero_x, spot.y - hero_y);
    let north_south = if dy.abs() * 2 < dx.abs() { "" } else if dy < 0 { "север" } else if dy > 0 { "юг" } else { "" };
    let east_west = if dx.abs() * 2 < dy.abs() { "" } else if dx > 0 { "восток" } else if dx < 0 { "запад" } else { "" };
    let side = match (north_south, east_west) {
        ("", "") => String::new(),
        (side, "") | ("", side) => format!(" к {side}у"),
        (first, second) => format!(" к {}о-{second}у", first),
    };
    let steps = match spot.steps {
        0 | 1 => "в шаге".to_string(),
        2 => "в двух шагах".to_string(),
        3 => "в трёх шагах".to_string(),
        4 => "в четырёх шагах".to_string(),
        other => format!("в {other} шагах"),
    };
    format!("{what}, {steps}{side}")
}

/// Ответ «здесь негде укрыться» ([`Absence::Cover`]) для героя на виду без
/// укрытия рядом; `None` — укрытие есть, прятаться не от кого или судить
/// нечем (прежнее поведение). Один текст и у разбора заявки, и у правила.
pub fn no_cover_text(state: &Value, actor_id: &str) -> Option<String> {
    let HidingCover::Exposed { watchers, nearest } = hiding_cover(state, actor_id) else { return None };
    let hero = game::actor_position(state, actor_id);
    let nearest = nearest.zip(hero).map(|(spot, hero)| hiding_spot_text(hero.x, hero.y, &spot));
    Some(absence_text(&Absence::Cover { watchers, nearest }))
}

// ---------------------------------------------------------------------------
// «Этого здесь нет»
// ---------------------------------------------------------------------------

/// Почему названный собеседник не ответит.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PartnerAbsence {
    /// Идёт схватка.
    Combat,
    /// Назван тот, кого рядом нет (имя неизвестно отряду).
    NotHere,
    /// Он в другом месте: где.
    Elsewhere(String),
    /// Недоступен по иной причине.
    Unavailable,
}

/// Кто или что названо, но здесь не ответит и не найдётся.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Absence {
    /// Собеседник разговора (`name` — его имя, `others` — с кем здесь можно
    /// поговорить вместо него).
    Partner { name: String, reason: PartnerAbsence, others: Vec<String> },
    /// Тот, кому герой даёт слово (обещание, план Асстохана 4.4).
    PromiseAddressee,
    /// Цель нападения в другом месте (план Асстохана 3.5): имя, где он, кто рядом.
    HostileElsewhere { name: String, place: String, nearby: String },
    /// Цель нападения названа, но никого с таким именем на виду нет.
    HostileUnknown { quote: String, nearby: String },
    /// Нападать не на кого: цель не названа, врагов на виду нет.
    HostileNobody { nearby: String },
    /// Названной вещи на виду нет (таблица исходов 3.2): как названа и что
    /// лежит на виду.
    Thing { item: String, in_view: Vec<String> },
    /// Реплика в кавычках тому, кого рядом нет (ближайшая проверка 3.1):
    /// с кем здесь можно поговорить.
    SpeechAddressee { names: Vec<String> },
    /// Спрятаться негде (решение владельца Р18): кто смотрит и где ближайшее
    /// укрытие ([`hiding_spot_text`]), если оно есть.
    Cover { watchers: Vec<String>, nearest: Option<String> },
}

/// Строка «кто рядом» для ответа о нападении: мирные и бойцы, затем враги.
pub fn nearby_line(people: &[String], enemies: &[String]) -> String {
    let line = if people.is_empty() { "Рядом никого нет.".to_string() } else { format!("Рядом: {}.", people.join(", ")) };
    if enemies.is_empty() {
        line
    } else if people.is_empty() {
        format!("На виду враги: {}.", enemies.join(", "))
    } else {
        format!("{line} На виду враги: {}.", enemies.join(", "))
    }
}

/// Ответ «этого здесь нет» — одна функция на человека, вещь и адресата слов.
pub fn absence_text(absence: &Absence) -> String {
    match absence {
        Absence::Partner { name, reason, others } => {
            let why = match reason {
                PartnerAbsence::Combat => return format!("{name} сейчас не ответит: идёт схватка."),
                PartnerAbsence::NotHere => "Того, кого вы назвали, рядом нет.".to_string(),
                PartnerAbsence::Elsewhere(location) => format!("{name} — не здесь, а в другом месте: {location}."),
                PartnerAbsence::Unavailable => format!("{name} сейчас не ответит."),
            };
            if others.is_empty() {
                format!("{why} Рядом никого, кто бы ответил.")
            } else {
                format!("{why} Здесь можно поговорить: {}.", others.join(", "))
            }
        }
        Absence::PromiseAddressee => "Того, кому вы даёте слово, здесь нет. Обещание даётся в лицо — назовите того, кто рядом.".to_string(),
        Absence::HostileElsewhere { name, place, nearby } => {
            let where_text = if place.is_empty() { format!("{name} не здесь") } else { format!("{name} не здесь, а в другом месте: {place}") };
            format!("{where_text}. Нападать не на кого. {nearby} Попытка ничего не расходует.")
        }
        Absence::HostileUnknown { quote, nearby } => format!("«{quote}» здесь нет: никого с таким именем на виду — нападать не на кого. {nearby} Попытка ничего не расходует."),
        Absence::HostileNobody { nearby } => format!("Здесь не на кого нападать: врагов на виду нет. {nearby} Попытка ничего не расходует."),
        Absence::Thing { item, in_view } => {
            let here = if in_view.is_empty() { "Сейчас такого на виду нет.".to_string() } else { format!("На виду лежит: {}.", in_view.join(", ")) };
            format!("«{item}» здесь на виду нет: тайком можно взять только то, что действительно лежит в этом месте. {here} Вещи из сундуков берут обыском, а в чужой карман лезут, назвав хозяина. Попытка ничего не расходует.")
        }
        Absence::SpeechAddressee { names } => {
            if names.is_empty() {
                "Эти слова некому услышать: рядом никого, кто бы ответил. Попытка ничего не расходует.".to_string()
            } else {
                format!("Того, к кому обращены эти слова, рядом нет. Здесь можно поговорить: {}. Попытка ничего не расходует.", names.join(", "))
            }
        }
        Absence::Cover { watchers, nearest } => {
            let seen = if watchers.is_empty() { String::new() } else { format!(" На виду: {}.", watchers.join(", ")) };
            let hint = match nearest {
                Some(place) => format!(" Ближайшее укрытие — {place}: сначала нужно туда дойти."),
                None => " Поблизости укрыться тоже негде.".to_string(),
            };
            format!("Здесь негде укрыться: рядом нет ни обстановки, ни стены, ни темноты, что закрыли бы от чужих глаз.{seen}{hint} Попытка ничего не расходует.")
        }
    }
}

/// Местоимение собеседника в заявке («хватаю его за ворот», «тебе»).
pub fn mentions_partner_pronoun(message: &str) -> bool {
    text::test(re!(r"(?<![\p{L}\p{M}])(?:его|её|ее|ему|ей|него|неё|нее|нему|ней|ним|нём|нем|им|он|она|тебе|тебя|тобой)(?![\p{L}\p{M}])", "iu"), message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn hall() -> Value {
        json!({
            "scene": { "location": "Архив" },
            "social": {
                "npcs": [
                    { "id": "oren", "name": "Орен Фаль", "role": "архивист", "location": "Архив", "visibility": "party" },
                    { "id": "lars", "name": "Ларс", "role": "перевозчик", "location": "Переправа", "visibility": "party" },
                    { "id": "spy", "name": "Соглядатай", "location": "Архив", "visibility": "gm_only" },
                ],
                "conversations": [{ "hero_id": "hero", "npc_id": "oren" }],
            },
        })
    }

    #[test]
    fn partner_reference_has_one_form_for_every_case() {
        let state = hall();
        let plain = ReferenceCues::default();
        assert_eq!(partner_ref("Даю Орену пять золотых", &state, "hero", plain), PersonRef::One("oren".into()));
        assert_eq!(partner_ref("Даю пять золотых", &state, "hero", plain), PersonRef::Unnamed);
        assert_eq!(partner_ref("Даю Бранну пять золотых", &state, "hero", ReferenceCues { names_absent: true, implied: true }), PersonRef::Absent { id: None, name: String::new(), location: String::new() });
        assert_eq!(partner_ref("Хватаю его за ворот", &state, "hero", ReferenceCues { names_absent: false, implied: true }), PersonRef::Implied { only: Some("oren".into()), last: Some("oren".into()) });
        assert_eq!(talk_partner_ids(&state), vec!["oren".to_string()], "скрытый ведущим и тот, кто в другом месте, не собеседники");
    }

    #[test]
    fn absence_texts_stay_as_they_were() {
        assert_eq!(absence_text(&Absence::Partner { name: "Ларс".into(), reason: PartnerAbsence::Elsewhere("Переправа".into()), others: vec!["Орен Фаль".into()] }), "Ларс — не здесь, а в другом месте: Переправа. Здесь можно поговорить: Орен Фаль.");
        assert_eq!(absence_text(&Absence::Partner { name: "Ларс".into(), reason: PartnerAbsence::Combat, others: vec![] }), "Ларс сейчас не ответит: идёт схватка.");
        assert_eq!(absence_text(&Absence::HostileNobody { nearby: nearby_line(&[], &[]) }), "Здесь не на кого нападать: врагов на виду нет. Рядом никого нет. Попытка ничего не расходует.");
        assert_eq!(nearby_line(&["Орен Фаль".into()], &["Огр".into()]), "Рядом: Орен Фаль. На виду враги: Огр.");
    }

    /// Зал Штормберга: король, маршал, архивист и двое стражников.
    fn stormberg() -> Value {
        let npc = |id: &str, name: &str, role: &str, tags: Value| json!({ "id": id, "name": name, "role": role, "tags": tags, "location": "Штормберг", "visibility": "party" });
        json!({
            "scene": { "location": "Штормберг" },
            "social": {
                "npcs": [
                    npc("ares", "Король Арес", "король Валедора и прославленный драконоборец", json!(["king"])),
                    npc("ivara", "Маршал Ивара Тейн", "командующая гарнизоном Штормберга", json!(["marshal", "командующая", "командующую", "командующей", "командующему"])),
                    npc("oren", "Орен Фаль", "хранитель Архива Сломанного Клыка", json!(["archivist", "архивист"])),
                    npc("bran", "Бран Кольт", "стражник галереи", json!(["guard"])),
                    npc("tora", "Тора Вейл", "стражник галереи", json!(["guard"])),
                    { "id": "lars", "name": "Ларс", "role": "перевозчик", "location": "Митглайд", "visibility": "party" },
                ],
                "conversations": [],
            },
        })
    }

    #[test]
    fn partners_are_named_by_role_and_a_name_beats_a_role() {
        // Решение владельца Р25: слова должности — из `role` и меток данных.
        let state = stormberg();
        let named = |text: &str| named_partner_ids(text, &state);
        assert_eq!(named("Спрашиваю короля о награде"), vec!["ares".to_string()]);
        assert_eq!(named("Обещаю маршалу вернуться"), vec!["ivara".to_string()]);
        assert_eq!(named("Докладываю командующей"), vec!["ivara".to_string()]);
        assert_eq!(named("Называю архивиста лжецом"), vec!["oren".to_string()]);
        assert_eq!(named("Говорю хранителю архива"), vec!["oren".to_string()]);
        // «Дракон» — не должность: слово роли без метки ищется только в голове
        // роли («король»), иначе «доносит дракону» звало бы драконоборца.
        assert!(named("Кто доносит дракону?").is_empty());
        // Двое с одной должностью — оба.
        assert_eq!(named("Спрашиваю стражника о дороге"), vec!["bran".to_string(), "tora".to_string()]);
        assert_eq!(partner_ref("Спрашиваю стражника о дороге", &state, "hero", ReferenceCues::default()), PersonRef::Several(vec!["bran".into(), "tora".into()]));
        // Имя старше должности: «король» со строчной — тема.
        assert_eq!(named("Спрашиваю Орена о короле"), vec!["oren".to_string()]);
        assert_eq!(named("Спрашиваю Брана о дороге"), vec!["bran".to_string()]);
        let candidates = partner_candidates(&["bran".into(), "tora".into()], &state);
        assert_eq!(candidates[0]["name"], "Бран Кольт");
        assert_eq!(candidates[1]["role"], "стражник галереи");
    }

    #[test]
    fn a_known_npc_elsewhere_is_named_absent() {
        let state = stormberg();
        assert_eq!(named_absent_ids("Ларсу", &state), vec!["lars".to_string()]);
        assert!(named_absent_ids("королю", &state).is_empty(), "король здесь");
        assert!(named_absent_ids("стражу", &state).is_empty());
    }

    #[test]
    fn pronouns_point_at_a_partner() {
        assert!(mentions_partner_pronoun("Хватаю его за ворот"));
        assert!(!mentions_partner_pronoun("Хватаю Орена за ворот"));
    }
}
