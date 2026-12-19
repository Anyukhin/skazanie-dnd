//! Таблица исходов свободного действия вне боя (план Асстохана, задача 3.2).
//!
//! Модуля JS у этого файла нет: он появился уже на Rust. Судейство
//! свободного действия (`free_action_adjudication`) решает, нужна ли проверка
//! и какая, но удачная проверка Скрытности или Ловкости рук ничего не меняла
//! в мире, а удачный осмотр в авторской кампании открывал улику только по
//! теме заявки. Здесь — слой поверх её решения:
//!
//! - **осмотр и поиск** ([`record_request`]): удача открывает запись сцены —
//!   ненайденную тайну сценария этого места с подходящим навыком
//!   ([`scene_record_command`]); когда таких не осталось, ответ «здесь больше
//!   нечего искать» приходит до броска ([`nothing_left_text`]);
//! - **«прячусь» и кража** ([`covert_action`]): СЛ Скрытности — пассивное
//!   Восприятие присутствующих ([`adjust_resolution`]); удача — команда
//!   `ApplyFreeActionOutcome` (`conceal` или `pocket`), провал — цена
//!   ([`cost_command`]): шум, а там, где за отрядом следит главный противник, —
//!   его внимание; «прячусь» на виду без укрытия рядом отвечается до броска
//!   ([`no_cover_text`], решение владельца Р18);
//! - **чтение украденного** ([`carried_read`], решение владельца Р19):
//!   «читаю журнал» о переносной улике в сумке героя — команда
//!   `ReadCarriedThing` в любом месте, повтор — короткий ответ без события;
//! - провал осмотра стоит времени ([`failure_minutes`]) и ничего не открывает
//!   (решение владельца Р4).

use serde_json::{json, Value};
use sk_core::{js, re, text};
use sk_rules::scene_view::{self, Absence, ThingRef};
use sk_society::free_action_outcome::OUTCOME_COMMAND_TYPE;

use crate::free_action_adjudication::clean;
use crate::nearest_check::medical_examination;

/// Навыки, удача которых открывает запись сцены. Проницательность читает
/// человека, а не место, — это социальный слой.
pub const RECORD_SKILLS: [&str; 8] = ["perception", "investigation", "survival", "medicine", "history", "arcana", "religion", "nature"];
/// Искать глазами, руками и по следам — родственные способы.
const SEARCH_SKILLS: [&str; 3] = ["perception", "investigation", "survival"];
/// Время провала осмотра вне боя, если судья не назначил больше.
pub const FAILED_SEARCH_MINUTES: i64 = 10;

fn dashed(value: Option<&Value>) -> String {
    js::s(value).replace('_', "-")
}

/// Слова в кавычках — речь героя, а не его действие.
fn narrated(value_text: &str) -> String {
    let value = clean(value_text, 1_000);
    text::replace_all(re!(r#"«[^»]*»|"[^"]*"|“[^”]*”|„[^“”]*[“”]"#, "gu"), &value, " ")
}

fn social(reading: &Value) -> bool {
    reading.get("activity_kind").and_then(Value::as_str) == Some("social")
}

// --- осмотр и поиск ---------------------------------------------------------------------

/// Что ищет заявка: место или память героя.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RecordRequest {
    /// Осмотр, обыск, поиск, осмотр раны.
    Search,
    /// «Иду по следам», «выслеживаю»: след читают, а не ищут заново.
    Track,
    /// «Вспоминаю, что знаю о…».
    Recall,
}

/// Заявка, удача которой должна открыть запись сцены; `None` — другое
/// действие (подслушать, выследить, перевязать, прочесть человека).
pub fn record_request(action: &str, reading: &Value) -> Option<RecordRequest> {
    // Память кампании («вспоминаю, зачем нас позвали») записей сцены не
    // открывает; книжное знание — открывает, как проверка.
    if sk_memory::recall::memory_recollection_cue(action) {
        return None;
    }
    let skill = dashed(reading.get("skill"));
    if !RECORD_SKILLS.contains(&skill.as_str()) || social(reading) {
        return None;
    }
    let value = narrated(action);
    if skill == "medicine" {
        return medical_examination(&value).then_some(RecordRequest::Search);
    }
    let search = re!(
        r"(?<![\p{L}\p{M}])(?:осматр\p{L}*|осмотр\p{L}*|огляд\p{L}*|обыск\p{L}*|обшарива\p{L}*|обшарю|ищу|ищем|поищ\p{L}*|изуча\p{L}*|изучу|исследу\p{L}*|разгляд\p{L}*|рассматр\p{L}*|пригляд\p{L}*|высматрива\p{L}*|простукива\p{L}*|ощупыва\p{L}*)(?![\p{L}\p{M}])",
        "iu"
    );
    let recall = re!(r"(?<![\p{L}\p{M}])(?:вспомн\p{L}*|вспомин\p{L}*|припомн\p{L}*|припомин\p{L}*|что\s+(?:я|мы|мне|нам)\s+(?:знаю|знаем|читал\p{L}*|слышал\p{L}*|известно))", "iu");
    if text::test(search, &value) {
        return Some(RecordRequest::Search);
    }
    if SEARCH_SKILLS.contains(&skill.as_str()) && follows_tracks(&value) {
        return Some(RecordRequest::Track);
    }
    // Цель-выяснение («подношу к свету и проверяю, вскрывали ли») ищет так же,
    // как осмотр; «иду по следам, чтобы понять, куда ведут» — всё ещё след.
    if SEARCH_SKILLS.contains(&skill.as_str()) && crate::nearest_check::inquiry_goal(action) {
        return Some(RecordRequest::Search);
    }
    (!SEARCH_SKILLS.contains(&skill.as_str()) && text::test(recall, &value)).then_some(RecordRequest::Recall)
}

/// Осмотр места без цели: «осматриваю зал», «обыскиваю всё вокруг»,
/// «обыскиваю двор заставы». Только такому осмотру ответ «здесь больше нечего
/// искать» приходит до броска; человек, тело, след, вещь или любая другая
/// названная цель идут прежним путём — к броску.
pub fn place_search(action: &str) -> bool {
    place_search_in(&narrated(action), &[])
}

/// [`place_search`] в текущем месте: название самого места («осматриваю
/// Митглайд»), «следы того, что здесь произошло» и тема «и всё, что связано с
/// драконом» — не цель осмотра. Тема, которая называет человека на сцене или
/// тело, остаётся целью: такая заявка идёт к броску.
pub fn place_search_here(state: &Value, action: &str) -> bool {
    let value = narrated(action);
    let scene_traces = re!(r"следы\s+того,?\s+что\s+(?:здесь|тут|там)\s+(?:произошло|случилось|было)", "giu");
    let topic = re!(r"(?:,?\s*(?:и|а\s+также)\s+)?вс[её](?:\s+то)?,?\s+что\s+(?:с\s+)?(?:связан\p{L}*|имеет\s+отношение)\s+(?:с|со|к)?\s*([^.!?;]*)", "iu");
    if let Some(subject) = text::capture(topic, &value, 1) {
        let people = crate::free_action_adjudication::current_social_actors(state);
        let named = people.iter().any(|npc| crate::free_action_adjudication::mentions_reference(&subject, &crate::free_action_adjudication::reference_names(npc)));
        let body = re!(r"(?<![\p{L}\p{M}])(?:труп\p{L}*|тел(?:о|а|е|у|ом|ами|ах)?|останк\p{L}*|мертвец\p{L}*|мёртв\p{L}*|мертв\p{L}*)(?![\p{L}\p{M}])", "iu");
        // «Ищу следы того, что здесь произошло» задаёт предмет поиска.
        // Имя в теме такого осмотра не превращает поиск в осмотр самого NPC.
        if (named && !text::test(scene_traces, &value)) || text::test(body, &subject) {
            return false;
        }
    }
    let value = text::replace_first(topic, &value, " ");
    let value = text::replace_all(scene_traces, &value, " ");
    let value = text::replace_all(re!(r"(?<!\p{L})место\s+встречи(?!\p{L})", "giu"), &value, "место");
    let place = text::clean(state.get("scene").and_then(|scene| scene.get("location")), 160);
    let place_words: Vec<String> = text::find_all(re!(r"[\p{L}\p{M}-]+", "gu"), &place).iter().map(|word| text::lower(word)).collect();
    place_search_in(&value, &place_words)
}

fn place_search_in(value: &str, place_words: &[String]) -> bool {
    let value = value.to_string();
    if crate::free_action_adjudication::free_action_is_corpse_search(&value) {
        return false;
    }
    let verb = re!(
        r"(?<![\p{L}\p{M}])(?:осматр\p{L}*|осмотр\p{L}*|огляд\p{L}*|обыск\p{L}*|обшарива\p{L}*|обшарю|ищу|ищем|поищ\p{L}*|изуча\p{L}*|изучу|исследу\p{L}*|разгляд\p{L}*|рассматр\p{L}*|пригляд\p{L}*|высматрива\p{L}*|простукива\p{L}*|ощупыва\p{L}*)(?![\p{L}\p{M}])",
        "iu"
    );
    let Some(found) = verb.find(&value).ok().flatten() else { return false };
    // Имя собственное в заявке — названная цель, а не место вообще.
    let before = &value[..found.start()];
    let rest = &value[found.end()..];
    let rest = text::replace_first(re!(r"[.!?;].*$", "su"), rest, "");
    let words = text::find_all(re!(r"[\p{L}\p{M}-]+", "gu"), &format!("{before} {rest}"));
    let first_word = text::find_all(re!(r"[\p{L}\p{M}-]+", "gu"), &value).into_iter().next().unwrap_or_default();
    let place = re!(
        r"^(?:вс[её]|все|вокруг|кругом|здесь|тут|там|ещё|еще|раз|снова|опять|внимательно|тщательно|быстро|медленно|как|следует|получше|сам|сама|сами|мы|я|и|а|в|во|на|по|у|около|возле|рядом|с|со|из|под|за|от|к|него|неё|нее|них|его|её|ее|это|этот|эту|этого|этой|место|местность|мест\p{L}*|окрест\p{L}*|округ\p{L}*|зал\p{L}*|комнат\p{L}*|помещени\p{L}*|лагер\p{L}*|двор\p{L}*|караулк\p{L}*|застав\p{L}*|руин\p{L}*|развалин\p{L}*|территори\p{L}*|площад\p{L}*|пристан\p{L}*|пепелищ\p{L}*|стен\p{L}*|башн\p{L}*|здани\p{L}*|дом|дома|доме|хижин\p{L}*|пещер\p{L}*|часовн\p{L}*|храм\p{L}*|подвал\p{L}*|чердак\p{L}*|склад\p{L}*|угол|углы|угл\p{L}*|закоулк\p{L}*|обломк\p{L}*|поисках|улик\p{L}*|тайник\p{L}*|чего-нибудь|что-нибудь|чего-то|что-то|нибудь|подозрительн\p{L}*|необычн\p{L}*|интересн\p{L}*|полезн\p{L}*|важн\p{L}*|скрыт\p{L}*|спрятанн\p{L}*|пытаюсь|пробую|хочу|начинаю|продолжаю|иду|подхожу|оглядываюсь)$",
        "iu"
    );
    words.iter().enumerate().all(|(index, word)| {
        let proper = index > 0 && word.chars().next().is_some_and(char::is_uppercase) && *word != first_word;
        let search_verb = re!(r"^(?:осматр\p{L}*|осмотр\p{L}*|обыск\p{L}*|ищу|ищем|поищ\p{L}*|изуча\p{L}*|разгляд\p{L}*|высматрива\p{L}*)$", "iu");
        place_words.contains(&text::lower(word)) || (!proper && (text::test(place, word) || text::test(search_verb, word)))
    })
}

/// Герой идёт по следу или читает его (план Асстохана, 3.2: удача Выживания
/// по следу без записи сцены была пустым успехом).
fn follows_tracks(value: &str) -> bool {
    text::test(re!(r"(?<![\p{L}\p{M}])(?:выслежива\p{L}*|выслежу|выследить\p{L}*|(?:ид[уё]\p{L}*|пойд[уё]\p{L}*|двига\p{L}*сь|шага\p{L}*)\s+по\s+след\p{L}*|(?:чита\p{L}*|изуча\p{L}*|разбира\p{L}*|беру\p{L}*|возьму\p{L}*)\s+след\p{L}*|по\s+следам\p{L}*)", "iu"), value)
}

/// Отвечает ли заявке прямой ответ «больше нечего», когда записей сцены для
/// её способа не осталось: осмотр самого места и чтение следа — да; названная
/// цель осмотра и воспоминание идут к броску.
pub fn nothing_left_applies(state: &Value, action: &str, request: RecordRequest) -> bool {
    match request {
        RecordRequest::Search => place_search_here(state, action),
        RecordRequest::Track => true,
        RecordRequest::Recall => false,
    }
}

/// Ненайденная тайна сценария в этом месте, которую открывает навык `skill`:
/// сперва своим навыком, затем родственным способом поиска. Свидетельство
/// хранителя обыск не находит — его рассказывает сам хранитель. Авторские
/// правды сценария (`ares-confession`, `stormberg-journal-page`,
/// `camp-gedrik`) открываются, только когда их разрешил сюжет, — той же
/// проверкой, что и в разговоре с NPC (`scenario_truth_fact_allowed`).
pub fn scene_record_secret<'a>(state: &'a Value, skill: &str) -> Option<&'a Value> {
    let skill = skill.replace('_', "-");
    if !RECORD_SKILLS.contains(&skill.as_str()) || sk_core::game::combat_active(state) {
        return None;
    }
    sk_scenario::campaign_scenario::campaign_scenario(state)?;
    let location_id = sk_scenario::campaign_scenario::scenario_location_id(state);
    let found = sk_scenario::campaign_scenario::scenario_found_clue_ids(state);
    let facts = state.get("worldMemory").and_then(|memory| memory.get("facts")).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    let physical = SEARCH_SKILLS.contains(&skill.as_str()) || skill == "medicine";
    let secrets = sk_scenario::campaign_scenario::scenario_secrets_for(state, &location_id);
    let open: Vec<(&Value, Vec<String>)> = secrets
        .iter()
        .filter(|secret| !found.contains(&js::s(secret.get("clue_id"))))
        .filter_map(|secret| {
            let fact_id = js::s(secret.get("fact_id"));
            if !crate::npc_social_controller::scenario_truth_fact_allowed(state, &fact_id) {
                return None;
            }
            let fact = facts.iter().find(|fact| {
                js::s(fact.get("id")) == fact_id && js::s(fact.get("predicate")) == "gm_secret" && js::s(fact.get("status")) == "active"
            })?;
            if physical && sk_memory::world_memory::secret_is_holder_testimony(fact) {
                return None;
            }
            let skills = secret.get("skills").and_then(Value::as_array).map(|skills| skills.iter().map(|entry| dashed(Some(entry))).collect()).unwrap_or_default();
            Some((fact, skills))
        })
        .collect();
    let exact = open.iter().find(|(_, skills)| skills.contains(&skill));
    let related = || {
        SEARCH_SKILLS
            .contains(&skill.as_str())
            .then(|| open.iter().find(|(_, skills)| skills.iter().any(|entry| SEARCH_SKILLS.contains(&entry.as_str()))))
            .flatten()
    };
    exact.or_else(related).map(|(fact, _)| *fact)
}

/// Запись сцены после удачной проверки: находка отряда вместо тайны сценария.
pub fn scene_record_command(state: &Value, skill: &str, source_event_id: &str) -> Option<Value> {
    if source_event_id.is_empty() {
        return None;
    }
    scene_record_secret(state, skill).map(|secret| sk_memory::world_memory::secret_discovery_command(secret, source_event_id))
}

/// Наблюдение косвенным навыком (решение владельца Р22): что видит герой у
/// улики места, когда его навык её не открывает, и куда смотреть дальше.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SceneObservation {
    /// Id тайны сценария, к которой ведёт наблюдение.
    pub clue_id: String,
    /// Что видит герой — без вывода.
    pub text: String,
    /// Зацепка: «Стоит осмотреть …», «стоит расспросить …».
    pub lead: String,
}

impl SceneObservation {
    /// Деталь исхода для рассказа: наблюдение и зацепка.
    pub fn detail(&self) -> String {
        if self.lead.is_empty() {
            self.text.clone()
        } else {
            format!("{} {}", self.text, self.lead)
        }
    }
}

/// Наблюдение удачного осмотра косвенным навыком (Р22). Полную улику даёт
/// прямой способ — навык из `skills` улики или родственный ему обыск
/// ([`scene_record_secret`]); удача другого навыка у ненайденной улики этого
/// места даёт её наблюдение (`observations` в данных сценария), а находкой
/// улику не делает. `None` — запись сцены есть, наблюдения для навыка нет или
/// заявка — не осмотр (воспоминание, след): тогда прежний ответ.
pub fn scene_observation(state: &Value, skill: &str, request: Option<RecordRequest>) -> Option<SceneObservation> {
    let skill = skill.replace('_', "-");
    if request != Some(RecordRequest::Search) || !sk_scenario::clue_topics::OBSERVATION_SKILLS.contains(&skill.as_str()) || sk_core::game::combat_active(state) {
        return None;
    }
    sk_scenario::campaign_scenario::campaign_scenario(state)?;
    if scene_record_secret(state, &skill).is_some() {
        return None;
    }
    let location_id = sk_scenario::campaign_scenario::scenario_location_id(state);
    let found = sk_scenario::campaign_scenario::scenario_found_clue_ids(state);
    let facts = state.get("worldMemory").and_then(|memory| memory.get("facts")).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    // Унесённая кражей улика (Р19) на месте не лежит: наблюдение к ней не ведёт.
    let taken = sk_scenario::campaign_scenario::taken_portable_clue_fact_ids(state);
    sk_scenario::campaign_scenario::scenario_secrets_for(state, &location_id).iter().find_map(|secret| {
        let clue_id = js::s(secret.get("clue_id"));
        let fact_id = js::s(secret.get("fact_id"));
        if found.contains(&clue_id) || taken.contains(&fact_id) || !facts.iter().any(|fact| js::s(fact.get("id")) == fact_id && js::s(fact.get("predicate")) == "gm_secret" && js::s(fact.get("status")) == "active") {
            return None;
        }
        let observation = sk_scenario::clue_topics::scenario_clue_observation(state, &clue_id, &skill)?;
        Some(SceneObservation { clue_id, text: observation.text, lead: observation.lead })
    })
}

/// Открывают ли команды находки улику сценария: факт, заменяющий её тайну.
pub fn reveals_scenario_clue(commands: &[Value]) -> bool {
    commands.iter().any(|command| {
        js::s(command.get("command_type")) == "RecordWorldFact"
            && js::s(command.get("fact").and_then(|fact| fact.get("supersedes_fact_id"))).starts_with("fact:secret:scenario:")
    })
}

/// Ответ до броска, когда записей сцены для этого способа не осталось.
pub fn nothing_left_text(request: RecordRequest, hero_name: &str, place: &str) -> String {
    let hero = clean(hero_name, 80);
    let hero = if hero.is_empty() { "Герой".to_string() } else { hero };
    // Место названо, чтобы ответ в двух местах не был одним и тем же текстом;
    // «уже найдено» не говорится: осмотром здесь могло и не быть что находить.
    let place = clean(place, 120);
    let here = if place.is_empty() { "Осмотром здесь".to_string() } else { format!("{place}: осмотром здесь") };
    let trail = if place.is_empty() { "Следы здесь".to_string() } else { format!("{place}: следы здесь") };
    match request {
        RecordRequest::Search => format!("{here} больше нечего искать — {hero} не найдёт нового. Новое даст разговор или другое место. Попытка ничего не расходует."),
        RecordRequest::Track => format!("{trail} больше ничего не говорят — {hero} не узнает по ним нового. Новое даст разговор или другое место. Попытка ничего не расходует."),
        RecordRequest::Recall => format!("Об этом {hero} уже вспомнил всё, что знал. Новое даст разговор или другое место. Попытка ничего не расходует."),
    }
}

/// Время провала осмотра: судья мог назвать «мгновенный» способ, но провал
/// поиска вне боя всегда стоит времени.
pub fn failure_minutes(request: Option<RecordRequest>, minutes: Value) -> Value {
    let value = js::number(Some(&minutes));
    match request {
        Some(_) if !(value >= FAILED_SEARCH_MINUTES as f64) => json!(FAILED_SEARCH_MINUTES),
        _ => minutes,
    }
}

/// Тщательный поиск после провала больше ничего не находит (Р4): команды
/// находки снимаются, время остаётся. `true` — находка была и снята.
pub fn strip_failed_search_find(thorough: &mut Value) -> bool {
    let found = js::is_true(thorough.get("found"));
    if let Some(map) = thorough.as_object_mut() {
        map.insert("commands".into(), json!([]));
        map.insert("found".into(), Value::Bool(false));
    }
    found
}

/// Слова о проваленном тщательном поиске, когда тайна здесь есть, но не
/// нашлась.
pub fn failed_search_text(hero_name: &str) -> String {
    let hero = clean(hero_name, 80);
    let hero = if hero.is_empty() { "Герой".to_string() } else { hero };
    format!("{hero} не жалеет получаса, перебирает всё по одному, но так ничего и не находит.")
}

// --- «прячусь» и кража ------------------------------------------------------------------

/// Тайное действие героя вне боя.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Covert {
    /// Герой прячется или крадётся сам.
    Conceal,
    /// Герой стаскивает вещь со сцены; `item` — как она названа (у вещи
    /// сцены — подпись из данных), `prop_id` — предмет карты, если сцена
    /// такую вещь знает ([`ground_pocket`]).
    Pocket { item: String, prop_id: Option<String> },
}

fn hides_self(value: &str) -> bool {
    text::test(re!(r"(?<![\p{L}\p{M}])(?:прячусь|спрячусь|прятаться|спрятаться|крадусь|красться|подкрад\p{L}*|пробира\p{L}*сь|проскальз\p{L}*|проскольз\p{L}*|затаи\p{L}*|залега\p{L}*|залягу|укрыва\p{L}*сь|укроюсь|скрыва\p{L}*сь|скроюсь)", "iu"), value)
}

/// Глагол кражи и то, что за ним названо.
fn theft_object(value: &str) -> Option<String> {
    let verb = re!(
        r"(?<![\p{L}\p{M}])(?:краду|украду|украсть|ворую|сворую|стащу|стащить|стаскиваю|стяну|стянуть|утащу|умыкну|прикарманива\p{L}*|прикарманю|засовыва\p{L}*|засуну|запихива\p{L}*|запихну|прячу|спрячу|сую|суну)(?![\p{L}\p{M}])",
        "iu"
    );
    let found = verb.find(value).ok().flatten()?;
    let rest = &value[found.end()..];
    let rest = text::replace_first(re!(r"[.!?;,].*$", "su"), rest, "");
    let rest = text::replace_first(re!(r"\s+(?:и|а|но|пока|чтобы|когда)\s+.*$", "isu"), &rest, "");
    Some(rest)
}

/// `королевскую печать` → `Королевская печать`: винительный падеж женского
/// рода — в именительный; мужской и средний род в винительном не меняются.
fn nominative(words: &[String]) -> String {
    let converted: Vec<String> = words
        .iter()
        .map(|word| {
            let chars: Vec<char> = word.chars().collect();
            let length = chars.len();
            let tail2: String = chars[length.saturating_sub(2)..].iter().collect();
            let stem2: String = chars[..length.saturating_sub(2)].iter().collect();
            let stem1: String = chars[..length.saturating_sub(1)].iter().collect();
            if length > 3 && tail2 == "ую" {
                format!("{stem2}ая")
            } else if length > 3 && tail2 == "юю" {
                format!("{stem2}яя")
            } else if length > 3 && chars[length - 1] == 'у' && !"аеёиоуыэюя".contains(chars[length - 2]) {
                format!("{stem1}а")
            } else if length > 3 && chars[length - 1] == 'ю' && !"аеёиоуыэюя".contains(chars[length - 2]) {
                format!("{stem1}я")
            } else {
                word.clone()
            }
        })
        .collect();
    let joined = converted.join(" ");
    let mut chars = joined.chars();
    match chars.next() {
        Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
        None => String::new(),
    }
}

/// Название украденной вещи из заявки: без наречий, откуда и куда.
pub fn stolen_item_label(action: &str) -> Option<String> {
    let value = narrated(action);
    let object = theft_object(&value)?;
    // «одно из донесений» — так и называется.
    if let Some(part) = text::capture(re!(r"(?<![\p{L}\p{M}])одн\p{L}*\s+изо?\s+([\p{L}\p{M}-]+)", "iu"), &object, 1) {
        return Some(text::head(&format!("Одно из {part}"), 80));
    }
    // «со стола», «у Ларса», «себе под плащ», «за пазуху» — где и у кого, а не что.
    let words = text::find_all(re!(r"[\p{L}\p{M}-]+", "gu"), &object);
    let mut kept: Vec<String> = Vec::new();
    let mut skip_next = false;
    for word in words {
        if skip_next {
            skip_next = false;
            // Предлог забирает одно слово; прилагательное перед ним — тоже место.
            continue;
        }
        if text::test(re!(r"^(?:с|со|из|изо|у|под|за|в|во|на|к|ко|от|ото)$", "iu"), &word) {
            skip_next = true;
            continue;
        }
        if text::test(re!(r"^(?:себе|прямо|быстро|тихо|тихонько|незаметно|осторожно|ловко|аккуратно|украдкой|тайком|потихоньку|одно|одну|один)$", "iu"), &word) {
            continue;
        }
        kept.push(word);
        if kept.len() >= 4 {
            break;
        }
    }
    let label = nominative(&kept);
    let owned = text::test(re!(r"^(?:сво\p{L}*|мо[йюеёя]\p{L}*|наш\p{L}*)(?![\p{L}\p{M}])", "iu"), &label);
    (!label.is_empty() && !owned).then(|| text::head(&label, 80))
}

/// Тайное действие героя: прячется сам или стаскивает вещь. Прочтение —
/// уже уточнённое (`refine_pattern_reading`).
pub fn covert_action(action: &str, reading: &Value) -> Option<Covert> {
    let skill = dashed(reading.get("skill"));
    let value = narrated(action);
    if skill == "stealth" && hides_self(&value) {
        return Some(Covert::Conceal);
    }
    if skill == "sleight-of-hand" {
        let object = theft_object(&value)?;
        // Своя вещь под плащом — не кража.
        if text::test(re!(r"(?<![\p{L}\p{M}])(?:сво\p{L}*|мо[йюеёя]\p{L}*)(?![\p{L}\p{M}])", "iu"), &object) {
            return None;
        }
        return Some(Covert::Pocket { item: stolen_item_label(action).unwrap_or_else(|| "Чужая вещь".to_string()), prop_id: None });
    }
    None
}

/// Кража у присутствующего человека — его карман: команда `PickpocketNpc`
/// (тот же путь, что `resolve_pickpocket`), а не безделушка со сцены. `None` —
/// заявка не кража или в ней не назван ровно один человек рядом.
pub fn pocket_victim_plan(state: &Value, actor_id: &str, action: &str, reading: &Value) -> Option<Value> {
    if sk_core::game::combat_active(state) || !matches!(covert_action(action, reading), Some(Covert::Pocket { .. })) {
        return None;
    }
    let value = narrated(action);
    let named: Vec<Value> = crate::free_action_adjudication::current_social_actors(state)
        .into_iter()
        .filter(|npc| crate::free_action_adjudication::mentions_reference(&value, &crate::free_action_adjudication::reference_names(npc)))
        .collect();
    let [npc] = named.as_slice() else { return None };
    let name = js::s(npc.get("name").filter(|name| js::truthy(Some(name))).or(npc.get("id")));
    Some(json!({
        "status": "command",
        "command": { "command_type": "PickpocketNpc", "actor_id": actor_id, "npc_id": js::s(npc.get("id")) },
        "narration": format!("Рука тянется к чужому кошельку: {name}."),
    }))
}

/// Привязка кражи к сцене (решение владельца 30 ноября): игрок не создаёт
/// вещь, назвав её. Взять можно только переносную вещь этого места
/// (`sk-rules` `free_action_scene_takes`): заявка называет её подписью или
/// коротким именем, и вещь ещё не у отряда. Тогда кража получает предмет
/// карты и имя из данных; иначе остаётся без предмета — и до броска не доходит
/// ([`unseen_item_text`]).
pub fn ground_pocket(state: &Value, action: &str, covert: Covert) -> Covert {
    let Covert::Pocket { item, .. } = &covert else { return covert };
    let value = narrated(action);
    // Опись сцены: переносные вещи этого места, которых ещё нет у отряда.
    let things = scene_view::scene_things(state, "");
    let takeable = scene_view::takeable_things(&things);
    let named = match scene_view::thing_ref(&takeable, item, |names| crate::free_action_adjudication::mentions_reference(&value, names)) {
        ThingRef::One(thing) => Some(thing),
        // Несколько названных — первая по карте, как прежде.
        ThingRef::Several(named) => named.first().copied(),
        ThingRef::Absent { .. } | ThingRef::Unnamed => None,
    };
    match named.and_then(|thing| thing.take.as_ref()) {
        Some(take) => Covert::Pocket { item: take.label.clone(), prop_id: Some(take.prop_id.clone()) },
        None => Covert::Pocket { item: item.clone(), prop_id: None },
    }
}

/// Ответ до броска, когда названной вещи в сцене нет: что здесь лежит на
/// виду и как берут остальное. `None` — кража привязана к вещи сцены.
pub fn unseen_item_text(state: &Value, covert: &Covert) -> Option<String> {
    let Covert::Pocket { item, prop_id: None } = covert else { return None };
    let things = scene_view::scene_things(state, "");
    let in_view: Vec<String> = scene_view::takeable_things(&things).iter().filter_map(|thing| thing.take.as_ref()).map(|take| text::lower(&take.label)).collect();
    Some(scene_view::absence_text(&Absence::Thing { item: item.clone(), in_view }))
}

/// «Прячусь» на виду, когда рядом нечем укрыться (решение владельца Р18):
/// ответ до броска и без цены — «здесь негде укрыться» с ближайшим укрытием
/// (`sk-rules` `scene_view::no_cover_text`). `None` — укрытие рядом есть,
/// прятаться не от кого или карты нет: прежняя проверка Скрытности.
pub fn no_cover_text(state: &Value, actor_id: &str, covert: &Covert) -> Option<String> {
    if !matches!(covert, Covert::Conceal) || sk_core::game::combat_active(state) {
        return None;
    }
    scene_view::no_cover_text(state, actor_id)
}

/// Решение о проверке для тайного действия: СЛ — пассивное Восприятие тех,
/// кто рядом (не меньше назначенной судьёй для кражи); без броска тайное не
/// удаётся. Встречное предложение остаётся встречным.
pub fn adjust_resolution(state: &Value, covert: Option<&Covert>, resolution: Value) -> Value {
    let Some(covert) = covert else { return resolution };
    if js::s(resolution.get("mode")) == "counter_offer" || sk_core::game::combat_active(state) {
        return resolution;
    }
    let observers = sk_rules::society_helpers::free_action_hide_difficulty(state);
    let assigned = js::safe_int(resolution.get("difficulty"), 0);
    let difficulty = match covert {
        Covert::Conceal => observers,
        Covert::Pocket { .. } => observers.max(assigned),
    };
    let category = match resolution.get("difficulty_category").and_then(Value::as_str) {
        Some(category) if !category.is_empty() => category.to_string(),
        _ => "medium".to_string(),
    };
    js::spread(&resolution, json!({ "mode": "check", "difficulty_category": category, "difficulty": difficulty }))
}

/// Команда исхода удачного тайного действия.
pub fn success_command(actor_id: &str, ruling_id: &str, covert: &Covert, check_total: i64) -> Value {
    match covert {
        Covert::Conceal => json!({ "command_type": OUTCOME_COMMAND_TYPE, "actor_id": actor_id, "outcome": "conceal", "ruling_id": ruling_id, "check_total": check_total }),
        Covert::Pocket { item, prop_id } => json!({ "command_type": OUTCOME_COMMAND_TYPE, "actor_id": actor_id, "outcome": "pocket", "ruling_id": ruling_id, "item_name": item, "prop_id": prop_id }),
    }
}

/// Цена провала тайного действия: внимание главного противника там, где он
/// следит, иначе шум.
pub fn failure_cost(state: &Value) -> &'static str {
    if sk_attention::scenario_attention::scenario_place_watched(state) {
        "attention"
    } else {
        "noise"
    }
}

/// Команда цены провала тайного действия.
pub fn cost_command(state: &Value, actor_id: &str, ruling_id: &str, covert: &Covert) -> Value {
    let (activity, item) = match covert {
        Covert::Conceal => ("stealth", String::new()),
        Covert::Pocket { item, .. } => ("theft", item.clone()),
    };
    json!({
        "command_type": OUTCOME_COMMAND_TYPE, "actor_id": actor_id, "outcome": "cost", "ruling_id": ruling_id,
        "cost": failure_cost(state), "activity": activity, "item_name": item,
    })
}

/// Слова о цене провала тайного действия.
pub fn cost_text(state: &Value, covert: &Covert) -> String {
    let what = match covert {
        Covert::Conceal => "Укрыться не вышло: герой на виду, и его возню слышно",
        Covert::Pocket { .. } => "Рука дрогнула: попытку заметили, и вокруг поднимается шум",
    };
    // Текст один для обеих цен: по нему игрок не узнаёт, следит ли за этим
    // местом главный противник (внимание игроку не видно, AGENTS.md §5).
    let _ = state;
    format!("{what}.")
}

// --- чтение украденного -----------------------------------------------------------------

/// `free_action_kind` заявки «читаю украденное»: его ставит разбор заявки
/// (`sk-orchestrator`), исполняет автономный оркестратор.
pub const CARRIED_READ_KIND: &str = "carried_thing_read";

/// Украденная вещь с записями, которую герой читает (решение владельца Р19).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CarriedRead {
    /// Предмет в сумке героя (`stolen:<clue_id>`).
    pub item_id: String,
    /// Как вещь названа в данных сценария.
    pub label: String,
    /// Текст улики.
    pub clue: String,
    /// Улика уже открыта: ответ короткий, без события.
    pub already_read: bool,
}

fn reads_something(value: &str) -> bool {
    text::test(
        re!(r"(?<![\p{L}\p{M}])(?:читаю|прочитаю|прочту|прочесть|прочитать|почитаю|вчитыва\p{L}*|перечитыва\p{L}*|перечитаю|зачитыва\p{L}*|открываю|раскрываю|листаю|пролистыва\p{L}*|пролистаю|изучаю|разбираю|просматриваю)(?![\p{L}\p{M}])", "iu"),
        value,
    )
}

/// Герой читает украденную вещь со своими записями — «читаю журнал»,
/// «открываю дневник» — в любом месте. Вещь должна лежать в его сумке и быть
/// переносной уликой сценария (`sk_scenario` `scenario_portable_clue_for_item`);
/// слова игрока ничего не создают. `None` — заявка не о такой вещи: дальше её
/// читают прежние слои (осмотр предмета на месте и прочее).
pub fn carried_read(state: &Value, actor_id: &str, action: &str) -> Option<CarriedRead> {
    if sk_core::game::combat_active(state) {
        return None;
    }
    let value = narrated(action);
    if !reads_something(&value) {
        return None;
    }
    let hero = state.get("players").and_then(Value::as_array)?.iter().find(|player| js::s(player.get("id")) == actor_id)?;
    let found = sk_scenario::campaign_scenario::scenario_found_clue_ids(state);
    hero.get("inventory").and_then(Value::as_array)?.iter().find_map(|item| {
        let item_id = js::s(item.get("id"));
        let clue = sk_scenario::campaign_scenario::scenario_portable_clue_for_item(state, &item_id)?;
        let names: Vec<String> = [js::s(item.get("name")), js::s(clue.get("label")), js::s(clue.get("alias"))].into_iter().filter(|name| !name.is_empty()).collect();
        if !crate::free_action_adjudication::mentions_reference(&value, &names) {
            return None;
        }
        let label = names.first().cloned().unwrap_or_default();
        Some(CarriedRead { item_id, label, clue: js::s(clue.get("clue")), already_read: found.contains(&js::s(clue.get("clue_id"))) })
    })
}

/// Команда чтения украденной вещи.
pub fn carried_read_command(actor_id: &str, read: &CarriedRead) -> Value {
    json!({ "command_type": sk_society::free_action_outcome::READ_COMMAND_TYPE, "actor_id": actor_id, "item_id": read.item_id })
}

/// Слова ведущего о прочитанном: что открылось.
pub fn carried_read_text(hero_name: &str, read: &CarriedRead) -> String {
    let hero = clean(hero_name, 80);
    let hero = if hero.is_empty() { "Герой".to_string() } else { hero };
    format!("{hero} раскрывает украденное — «{}» — и вчитывается. {}", text::lower(&read.label), read.clue)
}

/// Короткий ответ на повторное чтение: нового в записях нет, событий тоже.
pub fn carried_reread_text(read: &CarriedRead) -> String {
    format!("Записи — «{}» — уже прочитаны до последней строки, нового там нет. Отряд помнит главное: {}", text::lower(&read.label), read.clue)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reading(skill: &str) -> Value {
        json!({ "skill": skill, "activity_kind": "general" })
    }

    #[test]
    fn stolen_things_are_named_in_the_nominative() {
        assert_eq!(stolen_item_label("Пока все смотрят на карту, незаметно краду со стола королевскую печать").as_deref(), Some("Королевская печать"));
        assert_eq!(stolen_item_label("Пока Орен отворачивается к полкам, незаметно засовываю журнал охоты себе под плащ.").as_deref(), Some("Журнал охоты"));
        assert_eq!(stolen_item_label("Тайком прячу одно из донесений себе за пазуху").as_deref(), Some("Одно из донесений"));
        assert_eq!(stolen_item_label("Стаскиваю с алтаря свечу и ухожу").as_deref(), Some("Свеча"));
        assert_eq!(stolen_item_label("Прячу свой кинжал под плащ"), None);
    }

    #[test]
    fn covert_actions_are_hiding_oneself_or_taking_a_thing() {
        assert_eq!(covert_action("Прячусь за высоким стеллажом, чтобы меня никто не видел", &reading("stealth")), Some(Covert::Conceal));
        assert_eq!(covert_action("Незаметно пробираюсь к столу и беру печать", &reading("stealth")), Some(Covert::Conceal));
        assert!(matches!(covert_action("Незаметно краду со стола королевскую печать", &reading("sleight-of-hand")), Some(Covert::Pocket { .. })));
        assert_eq!(covert_action("Прячу свой кинжал под плащ", &reading("sleight-of-hand")), None);
        assert_eq!(covert_action("Осматриваю зал", &reading("perception")), None);
        // Слова в кавычках — речь, а не поступок.
        assert_eq!(covert_action("Говорю Ларсу: «прячусь от дождя»", &reading("stealth")), None);
    }

    #[test]
    fn searches_and_recollections_ask_for_a_scene_record() {
        assert_eq!(record_request("Осматриваю зал караулки", &reading("perception")), Some(RecordRequest::Search));
        assert_eq!(record_request("Обыскиваю обломки", &reading("investigation")), Some(RecordRequest::Search));
        assert_eq!(record_request("Иду по следам, которые мы нашли, и пытаюсь понять, куда они ведут.", &reading("survival")), Some(RecordRequest::Track));
        assert_eq!(record_request("Выслеживаю зверя до логова", &reading("survival")), Some(RecordRequest::Track));
        assert_eq!(record_request("Иду к воротам", &reading("survival")), None);
        assert_eq!(record_request("Осматриваю обожжённые ладони Ларса", &reading("medicine")), Some(RecordRequest::Search));
        assert_eq!(record_request("Вспоминаю, что я читал о красных драконах", &reading("arcana")), Some(RecordRequest::Recall));
        assert_eq!(record_request("Подслушиваю у двери", &reading("perception")), None);
        assert_eq!(record_request("Перевязываю рану товарищу", &reading("medicine")), None);
        assert_eq!(record_request("Осматриваю зал", &json!({ "skill": "perception", "activity_kind": "social" })), None);
        assert_eq!(record_request("Читаю по лицу, врёт ли он", &reading("insight")), None);
    }

    #[test]
    fn only_a_search_of_the_place_itself_can_be_answered_without_a_roll() {
        for action in ["Осматриваю зал", "Обыскиваю всё вокруг", "Обыскиваю двор заставы", "Осматриваю караулку и всё вокруг неё", "Ещё раз осматриваю караулку", "Осматриваю пепелище у стены"] {
            assert!(place_search(action), "{action}");
        }
        for action in ["Ищу по деревне торговца Мартена Рыжего", "Обыскиваю тело", "Осматриваю засов ворот", "Ищу следы у брода", "Изучаю повестку на стене", "Подхожу к колодцу и осматриваю его", "Осматриваю комнату в поисках следов", "Осматриваю обожжённые ладони Ларса", "Иду к реке"] {
            assert!(!place_search(action), "{action}");
        }
    }

    #[test]
    fn the_place_own_name_and_a_topic_without_a_person_stay_a_search_of_the_place() {
        let at = |location: &str| {
            json!({ "scene": { "location": location }, "social": { "npcs": [{ "id": "astohan-lars", "name": "Ларс", "role": "перевозчик", "location": location }] } })
        };
        let mittlayd = at("Митглайд");
        for action in [
            "Внимательно осматриваю Митглайд: ищу следы того, что здесь произошло, и всё, что связано с драконом Саргатом.",
            "Внимательно осматриваю Митглайд: ищу следы того, что здесь произошло, и всё, что связано с перевозчиком Ларсом.",
            "Осмотреть место встречи",
            "Осматриваю Митглайд",
            "Обыскиваю всё вокруг и всё, что связано с драконом",
        ] {
            assert!(place_search_here(&mittlayd, action), "{action}");
        }
        assert!(place_search_here(&at("Лагерь Тихой Стражи"), "Внимательно осматриваю Лагерь Тихой Стражи: ищу следы того, что здесь произошло, и всё, что связано с драконом Саргатом."));
        for action in [
            "Внимательно осматриваю Митглайд и всё, что связано с перевозчиком Ларсом",
            "Осматриваю Митглайд и всё, что связано с телом стражника",
            "Осматриваю Штормберг",
            "Осматриваю засов ворот",
            "Осмотреть место встречи у колодца",
            "Ищу следы у брода",
            "Осматриваю обожжённые ладони Ларса",
        ] {
            assert!(!place_search_here(&mittlayd, action), "{action}");
        }
    }

    #[test]
    fn failed_search_always_costs_time() {
        assert_eq!(failure_minutes(Some(RecordRequest::Search), json!(0)), json!(FAILED_SEARCH_MINUTES));
        assert_eq!(failure_minutes(Some(RecordRequest::Search), json!(30)), json!(30));
        assert_eq!(failure_minutes(None, json!(0)), json!(0));
    }

    /// Мирель с украденным журналом заставы в сумке, далеко от заставы.
    fn carrying(found: bool) -> Value {
        let scenario = json!({ "version": sk_scenario::campaign_scenario::SCENARIO_ARC_VERSION, "scenario_id": "astohan-dragon-hunt", "scenario_version": 1 });
        let mut state = json!({
            "campaignConcept": { "arc": scenario },
            "scene": { "location": "Митглайд", "location_id": "astohan-mittlayd" },
            "players": [{ "id": "hero", "character": "Мирель", "inventory": [{ "id": "stolen:ash-journal", "name": "Обгоревший журнал", "quantity": 1, "origin": "stolen" }] }],
            "worldMemory": { "facts": [], "knowledge_revealed": [] },
        });
        if found {
            let data = sk_scenario::campaign_scenario::campaign_scenario(&state).expect("сценарий").clone();
            let fact_id = sk_scenario::campaign_scenario::scenario_clue_fact_id(&data, "ash-journal");
            state["worldMemory"]["facts"] = json!([{ "id": "found", "predicate": "discovery", "object": "clue", "supersedes_fact_id": fact_id, "status": "active" }]);
        }
        state
    }

    #[test]
    fn a_carried_stolen_journal_is_read_by_name_anywhere() {
        let state = carrying(false);
        for action in ["Читаю журнал", "Открываю обгоревший журнал и листаю последние страницы", "Перечитываю журнал при свете костра"] {
            let read = carried_read(&state, "hero", action).unwrap_or_else(|| panic!("{action}"));
            assert_eq!(read.item_id, "stolen:ash-journal");
            assert!(!read.already_read);
            assert!(read.clue.contains("Редстоуновка"), "{read:?}");
        }
        // Не чтение, не та вещь, чужая сумка, слова в кавычках — не этот слой.
        for action in ["Осматриваю журнал", "Читаю дневник палача", "Говорю Ларсу: «читаю журнал»", "Иду к реке"] {
            assert!(carried_read(&state, "hero", action).is_none(), "{action}");
        }
        assert!(carried_read(&state, "ally", "Читаю журнал").is_none());
        let command = carried_read_command("hero", &carried_read(&state, "hero", "Читаю журнал").expect("чтение"));
        assert_eq!(command, json!({ "command_type": "ReadCarriedThing", "actor_id": "hero", "item_id": "stolen:ash-journal" }));
        // Повтор — короткий ответ с тем, что отряд уже знает.
        let again = carried_read(&carrying(true), "hero", "Читаю журнал").expect("чтение");
        assert!(again.already_read);
        assert!(carried_reread_text(&again).contains("нового там нет"), "{}", carried_reread_text(&again));
        assert!(carried_read_text("Мирель", &again).starts_with("Мирель раскрывает украденное"));
    }

    #[test]
    fn hiding_without_cover_is_answered_only_for_concealment() {
        // Без карты судить нечем — прежняя проверка.
        let state = json!({ "players": [{ "id": "hero", "x": 1, "y": 1 }], "scene": {} });
        assert!(no_cover_text(&state, "hero", &Covert::Conceal).is_none());
        assert!(no_cover_text(&state, "hero", &Covert::Pocket { item: "Свеча".into(), prop_id: None }).is_none());
    }
}
