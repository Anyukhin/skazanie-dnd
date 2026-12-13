//! Прочтение заявки: перечень прочтений и таблица старшинства (общий слой
//! привязки заявки к сцене, решение владельца 30 ноября).
//!
//! Модуля JS у этого файла нет: он появился уже на Rust. Слои разбора слов
//! игрока — вопрос присутствующему, слом барьера, просьба Режиссёру, список и
//! запись обещаний, нападение словами, заклинание вне боя, социальный
//! поступок, тайное действие, запись сцены, ближайшая проверка — раньше
//! исключали друг друга цепочками «не слой А и не слой Б» прямо в
//! оркестраторе. Здесь у каждого прочтения одна строка таблицы
//! [`READING_TABLE`]: стадия, старшинство, после кого слой не спрашивают
//! (`skips_after`), кому он уступает при совпадении (`yields_to`) и с кем
//! читается вместе (`with`).
//!
//! Места встраивания в перенесённый поток JS прежние: каждый слой
//! спрашивается там же, где раньше ([`Claims::asks`]), заявляет прочтение
//! ([`Claims::claim`]), а оркестратор один раз на стадию берёт старшее
//! ([`Claims::pick`]). Прежние ответы, отказы и их порядок — прежние: таблица
//! записывает сложившееся старшинство, а не вводит новое.
//!
//! Стадии: маршрут `/api/narrate` ([`RouteClaims`]), вопрос присутствующему
//! ([`read_question`]), до разбора намерения (слом барьера: разбор намерения
//! для него не зовётся), после разбора ([`ReadingInput`] и `read_*`) и
//! свободное действие автономного оркестратора ([`free_action_claims`]).
//! [`phrase_claims`] спрашивает все слои независимо — для сторожа
//! исключительности (`tests/request_reading_exclusivity.rs`).
//!
//! Слова о сцене (живая речь сервера, Rust-only) — вопрос о своих вещах,
//! вопрос о месте, жест без цели, непрочитанная заявка — отвечает
//! [`SceneReading`], а «искать больше нечего» — [`read_nothing_left`]. Оба
//! оркестратора зовут их отсюда: что ведущий знает о сцене и в каком порядке
//! слои отвечают, записано один раз. `sk_agents::scene_answers` только пишет
//! текст ответа.

use serde_json::Value;
use sk_agents::hostile_words::{hostile_context, hostile_words_reading, HostileReading};
use sk_agents::scene_answers::{asks_about_belongings, asks_about_the_place, belongings_answer, look_around_answer, names_its_own_object, scene_answer, unclear_answer, SceneAnswerContext};
use sk_agents::spell_out_of_combat::{named_cast_out_of_combat, no_magic_answer, NamedCast};
use sk_core::{js, re, text};
use sk_scenario::director_requests::{director_request, DirectorRequest};

/// `value ?? []` для массива; не массив — пусто.
fn list(value: Option<&Value>) -> &[Value] {
    match value {
        Some(Value::Array(items)) => items,
        _ => &[],
    }
}

/// Прочтение заявки — одно на слой разбора.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum ReadingKind {
    /// Слом барьера Ломара словами (Р17): предложение отряду `ProposeScenarioLine`.
    BarrierBreak,
    /// Просьба к Режиссёру словами: бой, «дальше», «где враги» (план Асстохана, 4.2).
    DirectorRequest,
    /// Вопрос, обращённый к присутствующему NPC (3.6): отвечает он сам.
    QuestionToPresent,
    /// «Что я обещал?» без вопросительного знака (4.4): список обещаний.
    PromiseList,
    /// «Вспоминаю…» (этап А2): ответ из памяти всей кампании, без броска.
    Recollection,
    /// Своё заклинание и нападение в одной фразе (3.3, 3.5): ведущий спрашивает, что сначала.
    SpellAndAssault,
    /// Своё заклинание вне боя (3.3): сотворение по правилам, в том числе ритуалом.
    Spell,
    /// Нападение словами (3.5): атака, бой с NPC с листом, `AssaultNpc`, «рядом нет».
    Assault,
    /// Обещание без адресата (4.4): «кому вы даёте слово?», отказ без коммита.
    PromiseNoAddressee,
    /// Заклинание у героя без магии (3.3): прямой ответ без броска.
    NoMagic,
    /// Обещание адресату (4.4): разговор, социальный ход пишет обещание.
    Promise,
    /// Социальный поступок словами (3.4): подкуп, нажим делом, обман, Проницательность.
    SocialDeed,
    /// Чтение унесённой вещи (Р19): краденая улика из своей сумки читается
    /// в любом месте.
    CarriedRead,
    /// Тайное действие (3.2): «прячусь», кража вещи сцены.
    SecretAction,
    /// Осмотр, след, воспоминание (3.2): удача открывает запись сцены.
    SceneRecord,
    /// Ближайшая проверка (3.1): навык по глаголу вместо общего вопроса.
    NearestCheck,
    /// Вопрос о своих вещах (живая речь сервера): кошель и поклажа из листа
    /// героя, без броска.
    Belongings,
    /// Вопрос о месте целиком (живая речь сервера): описание из состояния
    /// сцены, без броска.
    PlaceQuestion,
    /// Прямая речь к собеседнику или спутнику — перенесённый поток JS
    /// (`speechAddressee`): переписывает намерение, само не выбирается.
    Speech,
    /// Песня, тост, просьба к «ближайшему» — перенесённый поток JS
    /// (`nearbySocialNpcId`, `PERFORMANCE_PATTERN`): переписывает намерение,
    /// само не выбирается.
    NearbyTalk,
    /// Ни один слой не прочёл: прежний путь (разбор намерения, судья, уточнение).
    Prior,
}

impl ReadingKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::BarrierBreak => "barrier_break",
            Self::DirectorRequest => "director_request",
            Self::QuestionToPresent => "question_to_present",
            Self::PromiseList => "promise_list",
            Self::Recollection => "recollection",
            Self::SpellAndAssault => "spell_and_assault",
            Self::Spell => "spell",
            Self::Assault => "assault",
            Self::PromiseNoAddressee => "promise_no_addressee",
            Self::NoMagic => "no_magic",
            Self::Promise => "promise",
            Self::SocialDeed => "social_deed",
            Self::CarriedRead => "carried_read",
            Self::SecretAction => "secret_action",
            Self::SceneRecord => "scene_record",
            Self::NearestCheck => "nearest_check",
            Self::Belongings => "belongings",
            Self::PlaceQuestion => "place_question",
            Self::Speech => "speech",
            Self::NearbyTalk => "nearby_talk",
            Self::Prior => "prior",
        }
    }

    fn bit(self) -> u32 {
        1 << (self as u32)
    }
}

/// Где в потоке заявки спрашивается слой.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReadingStage {
    /// HTTP-маршрут `/api/narrate`, до оркестратора.
    Route,
    /// Режим «Вопрос», до ответа Хранителя знаний.
    Question,
    /// Оркестратор до разбора намерения (разбор для этой заявки не зовётся).
    BeforeParse,
    /// Оркестратор после разбора намерения.
    AfterParse,
    /// Свободное действие автономного оркестратора (`handle_unknown_action`).
    FreeAction,
}

/// Строка таблицы старшинства.
#[derive(Debug, Clone, Copy)]
pub struct ReadingRow {
    pub kind: ReadingKind,
    pub stage: ReadingStage,
    /// Старшинство: меньше — старше. `None` — слой только переписывает
    /// намерение и сам не выбирается.
    pub rank: Option<u8>,
    /// После этих прочтений слой не спрашивают (прежние условия потока).
    pub skips_after: &'static [ReadingKind],
    /// Совпадение с этими прочтениями объявлено: они старше и выигрывают.
    pub yields_to: &'static [ReadingKind],
    /// С этими прочтениями слой читается вместе, а не соперничает.
    pub with: &'static [ReadingKind],
    /// Где живёт слой.
    pub layer: &'static str,
    pub why: &'static str,
}

use ReadingKind as K;

/// Прочтения после разбора намерения — свободное действие уступает им всем:
/// до него доходит только заявка, которую ни один из них не прочёл.
const AFTER_PARSE: &[ReadingKind] = &[K::BarrierBreak, K::PromiseList, K::Recollection, K::SpellAndAssault, K::Spell, K::Assault, K::PromiseNoAddressee, K::NoMagic, K::Promise, K::SocialDeed];

/// То же и чтение унесённой вещи: заявку о своей краденой вещи тайное
/// действие, запись сцены и ближайшая проверка не читают.
const BEFORE_SCENE_LAYERS: &[ReadingKind] = &[K::BarrierBreak, K::PromiseList, K::Recollection, K::SpellAndAssault, K::Spell, K::Assault, K::PromiseNoAddressee, K::NoMagic, K::Promise, K::SocialDeed, K::CarriedRead];

/// Слова о сцене (живая речь сервера) отвечают заявке, которую не прочли ни
/// слои выше, ни тайное действие, ни ближайшая проверка.
const BEFORE_SCENE_WORDS: &[ReadingKind] =
    &[K::BarrierBreak, K::PromiseList, K::Recollection, K::SpellAndAssault, K::Spell, K::Assault, K::PromiseNoAddressee, K::NoMagic, K::Promise, K::SocialDeed, K::CarriedRead, K::SecretAction, K::NearestCheck];

/// Таблица старшинства прочтений. Порядок строк — старшинство.
pub const READING_TABLE: &[ReadingRow] = &[
    ReadingRow {
        kind: K::BarrierBreak,
        stage: ReadingStage::BeforeParse,
        rank: Some(1),
        skips_after: &[],
        yields_to: &[],
        with: &[],
        layer: "game_orchestrator::barrier_break_command",
        why: "Решение отряда о судьбе линии: читается до нападения, свободного действия и Режиссёра (Р17). Маршрут узнаёт его по словам и не зовёт Режиссёра; оркестратор — по словам, линии Ломара и месту.",
    },
    ReadingRow {
        kind: K::DirectorRequest,
        stage: ReadingStage::Route,
        rank: Some(2),
        skips_after: &[K::BarrierBreak],
        yields_to: &[K::BarrierBreak],
        with: &[],
        layer: "sk_scenario::director_requests::director_request",
        why: "Шаг Режиссёра на маршруте, до оркестратора; слова слома барьера Режиссёру не уходят.",
    },
    ReadingRow {
        kind: K::QuestionToPresent,
        stage: ReadingStage::Question,
        rank: Some(3),
        skips_after: &[],
        yields_to: &[],
        with: &[],
        layer: "sk_rules::scene_view::addressed_partner_id",
        why: "Режим «Вопрос»: обращение к присутствующему уходит ему тем же социальным путём, остальное — Хранителю знаний.",
    },
    ReadingRow {
        kind: K::PromiseList,
        stage: ReadingStage::AfterParse,
        rank: Some(4),
        skips_after: &[K::BarrierBreak],
        yields_to: &[K::BarrierBreak],
        with: &[],
        layer: "sk_agents::question_answers::promises_answer",
        why: "Личный ответ без коммита: «мои обещания» не нападение и не заклинание, даже если слова похожи.",
    },
    ReadingRow {
        kind: K::Recollection,
        stage: ReadingStage::AfterParse,
        rank: Some(5),
        skips_after: &[K::BarrierBreak, K::PromiseList],
        yields_to: &[K::BarrierBreak, K::PromiseList],
        with: &[],
        layer: "request_reading::read_recollection",
        why: "«Вспоминаю…» — вопрос к памяти кампании: ведущий отвечает из истории без броска и коммита, даже если в словах есть удар, заклинание или обещание из прошлого.",
    },
    ReadingRow {
        kind: K::SpellAndAssault,
        stage: ReadingStage::AfterParse,
        rank: Some(6),
        skips_after: &[K::BarrierBreak],
        yields_to: &[K::BarrierBreak, K::PromiseList, K::Recollection],
        with: &[K::Spell, K::Assault],
        layer: "sk_agents::spell_out_of_combat::spell_with_assault_question",
        why: "Ни заклинание, ни удар не перехватывают другое молча: ведущий спрашивает, что сначала.",
    },
    ReadingRow {
        kind: K::Spell,
        stage: ReadingStage::AfterParse,
        rank: Some(7),
        skips_after: &[K::BarrierBreak],
        yields_to: &[K::BarrierBreak, K::PromiseList, K::Recollection],
        with: &[K::Assault, K::SpellAndAssault],
        layer: "sk_agents::spell_out_of_combat::named_cast_out_of_combat",
        why: "Названное своё заклинание — сотворение по правилам, а не проверка навыка по глаголу; вместе с ударом — вопрос «что сначала».",
    },
    ReadingRow {
        kind: K::Assault,
        stage: ReadingStage::AfterParse,
        rank: Some(8),
        skips_after: &[K::BarrierBreak],
        yields_to: &[K::BarrierBreak, K::PromiseList, K::Recollection],
        with: &[K::Spell, K::SpellAndAssault],
        layer: "sk_agents::hostile_words::hostile_words_reading",
        why: "Удар — не социальный поступок и не обещание: «хватаю и бью» читается нападением.",
    },
    ReadingRow {
        kind: K::PromiseNoAddressee,
        stage: ReadingStage::AfterParse,
        rank: Some(9),
        skips_after: &[K::BarrierBreak, K::PromiseList, K::Recollection, K::SpellAndAssault, K::Spell, K::Assault],
        yields_to: &[K::BarrierBreak, K::PromiseList, K::Recollection, K::SpellAndAssault, K::Spell, K::Assault],
        with: &[],
        layer: "game_orchestrator::promise_addressee",
        why: "Обещание даётся в лицо: без адресата — прямой ответ раньше прочих отказов слоя заклинаний.",
    },
    ReadingRow {
        kind: K::NoMagic,
        stage: ReadingStage::AfterParse,
        rank: Some(10),
        skips_after: &[K::BarrierBreak, K::SpellAndAssault, K::Spell, K::Assault],
        yields_to: &[K::BarrierBreak, K::PromiseList, K::Recollection, K::SpellAndAssault, K::Spell, K::Assault, K::PromiseNoAddressee],
        with: &[],
        layer: "sk_agents::spell_out_of_combat::no_magic_answer",
        why: "Ответ «магии у героя нет» до броска и коммита; обещание адресату и поступок с ним не отменяют ответа.",
    },
    ReadingRow {
        kind: K::Promise,
        stage: ReadingStage::AfterParse,
        rank: Some(11),
        skips_after: &[K::BarrierBreak, K::PromiseList, K::Recollection, K::SpellAndAssault, K::Spell, K::Assault],
        yields_to: &[K::BarrierBreak, K::PromiseList, K::Recollection, K::SpellAndAssault, K::Spell, K::Assault, K::NoMagic],
        with: &[],
        layer: "game_orchestrator::promise_addressee",
        why: "Обещание адресату — разговор с ним; адресат без имени — тот, с кем герой говорил последним.",
    },
    ReadingRow {
        kind: K::SocialDeed,
        stage: ReadingStage::AfterParse,
        rank: Some(12),
        skips_after: &[K::BarrierBreak, K::PromiseList, K::Recollection, K::PromiseNoAddressee, K::SpellAndAssault, K::Spell, K::Assault, K::Promise],
        yields_to: &[K::BarrierBreak, K::PromiseList, K::Recollection, K::PromiseNoAddressee, K::SpellAndAssault, K::Spell, K::Assault, K::NoMagic, K::Promise],
        with: &[],
        layer: "game_orchestrator::social_deed_addressee",
        why: "Поступок словами с собеседником — разговор с проверкой; удар и заклинание читаются раньше, обещание — тоже.",
    },
    ReadingRow {
        kind: K::CarriedRead,
        stage: ReadingStage::FreeAction,
        rank: Some(13),
        skips_after: AFTER_PARSE,
        yields_to: AFTER_PARSE,
        with: &[],
        layer: "sk_agents::free_action_outcomes::carried_read",
        why: "Краденая вещь с записями в своей сумке читается в любом месте (Р19): это не осмотр предмета сцены, не тайное действие и не проверка по глаголу.",
    },
    ReadingRow {
        kind: K::SecretAction,
        stage: ReadingStage::FreeAction,
        rank: Some(14),
        skips_after: BEFORE_SCENE_LAYERS,
        yields_to: BEFORE_SCENE_LAYERS,
        with: &[K::NearestCheck],
        layer: "sk_agents::free_action_outcomes::covert_action",
        why: "Скрытность и Ловкость рук против пассивного Восприятия; кража — только вещи сцены или кармана названного.",
    },
    ReadingRow {
        kind: K::SceneRecord,
        stage: ReadingStage::FreeAction,
        rank: Some(15),
        skips_after: BEFORE_SCENE_LAYERS,
        yields_to: BEFORE_SCENE_LAYERS,
        with: &[K::NearestCheck],
        layer: "sk_agents::free_action_outcomes::record_request",
        why: "Осмотр, след и воспоминание открывают запись сцены; с тайным действием не пересекается по навыкам.",
    },
    ReadingRow {
        kind: K::NearestCheck,
        stage: ReadingStage::FreeAction,
        rank: Some(16),
        skips_after: BEFORE_SCENE_LAYERS,
        yields_to: BEFORE_SCENE_LAYERS,
        with: &[K::SecretAction, K::SceneRecord],
        layer: "sk_agents::nearest_check::nearest_check_reading",
        why: "Навык по глаголу вместо общего вопроса; исход проверки решают тайное действие и запись сцены.",
    },
    ReadingRow {
        kind: K::Belongings,
        stage: ReadingStage::FreeAction,
        rank: Some(17),
        skips_after: BEFORE_SCENE_LAYERS,
        yields_to: BEFORE_SCENE_WORDS,
        with: &[K::SceneRecord],
        layer: "request_reading::SceneReading::belongings",
        why: "Кошель и поклажа из листа героя без броска. Без модели слой спрашивают, когда заявку не прочли проверка и тайное действие; с моделью судьи — раньше её маршрута (расхождение записано в docs/known-limitations.md).",
    },
    ReadingRow {
        kind: K::PlaceQuestion,
        stage: ReadingStage::FreeAction,
        rank: Some(18),
        skips_after: BEFORE_SCENE_LAYERS,
        yields_to: &[K::BarrierBreak, K::PromiseList, K::Recollection, K::SpellAndAssault, K::Spell, K::Assault, K::PromiseNoAddressee, K::NoMagic, K::Promise, K::SocialDeed, K::CarriedRead, K::SecretAction, K::Belongings],
        with: &[K::SceneRecord, K::NearestCheck],
        layer: "request_reading::SceneReading::place",
        why: "«Осматриваюсь», «что здесь есть?» — описание места из состояния сцены. Осмотр с записью сцены решает бросок; место описывается, когда записей для способа не осталось или заявка без цели.",
    },
    ReadingRow {
        kind: K::Speech,
        stage: ReadingStage::AfterParse,
        rank: None,
        skips_after: &[K::BarrierBreak, K::Assault],
        yields_to: &[],
        with: &[],
        layer: "game_orchestrator::speech_addressee",
        why: "Перенесённый поток JS: реплика в кавычках — разговор с собеседником или отыгрыш со спутником.",
    },
    ReadingRow {
        kind: K::NearbyTalk,
        stage: ReadingStage::AfterParse,
        rank: None,
        skips_after: &[K::BarrierBreak, K::Assault, K::PromiseList, K::Recollection, K::PromiseNoAddressee],
        yields_to: &[],
        with: &[],
        layer: "game_orchestrator::nearby_social_npc_id",
        why: "Перенесённый поток JS: песня, тост, просьба к «местным» — отыгрыш или разговор со здешним.",
    },
];

/// Строка таблицы прочтения.
pub fn row(kind: ReadingKind) -> Option<&'static ReadingRow> {
    READING_TABLE.iter().find(|row| row.kind == kind)
}

/// Заявленные прочтения одной заявки.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Claims(u32);

impl Claims {
    pub fn claim(&mut self, kind: ReadingKind) {
        self.0 |= kind.bit();
    }

    pub fn claimed(&self, kind: ReadingKind) -> bool {
        self.0 & kind.bit() != 0
    }

    /// Спрашивать ли слой: никто из его `skips_after` ещё не прочёл заявку.
    pub fn asks(&self, kind: ReadingKind) -> bool {
        row(kind).is_none_or(|row| !row.skips_after.iter().any(|other| self.claimed(*other)))
    }

    /// Старшее из заявленных прочтений; ни одного — [`ReadingKind::Prior`].
    pub fn pick(&self) -> ReadingKind {
        READING_TABLE.iter().filter(|row| row.rank.is_some() && self.claimed(row.kind)).min_by_key(|row| row.rank).map_or(K::Prior, |row| row.kind)
    }

    /// Заявленные прочтения в порядке таблицы.
    pub fn kinds(&self) -> Vec<ReadingKind> {
        READING_TABLE.iter().map(|row| row.kind).filter(|kind| self.claimed(*kind)).collect()
    }

    /// Пары заявленных прочтений, совпадение которых таблица не объявила
    /// (ни одно не уступает другому и они не читаются вместе).
    pub fn undeclared_overlaps(&self) -> Vec<(ReadingKind, ReadingKind)> {
        let kinds = self.kinds();
        let declared = |left: ReadingKind, right: ReadingKind| {
            row(left).is_some_and(|row| row.yields_to.contains(&right) || row.with.contains(&right)) || row(right).is_some_and(|row| row.yields_to.contains(&left) || row.with.contains(&left))
        };
        let mut pairs = Vec::new();
        for (index, left) in kinds.iter().enumerate() {
            for right in &kinds[index + 1..] {
                if !declared(*left, *right) {
                    pairs.push((*left, *right));
                }
            }
        }
        pairs
    }
}

// ---------------------------------------------------------------------------
// Маршрут
// ---------------------------------------------------------------------------

/// Прочтения маршрута `/api/narrate`: слова слома барьера и просьба Режиссёру.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RouteClaims {
    /// Слова слома барьера (`line_words::is_barrier_break_request`).
    pub barrier_words: bool,
    /// Просьба Режиссёру словами.
    pub director: Option<DirectorRequest>,
}

impl RouteClaims {
    pub fn of(action: &str) -> Self {
        Self { barrier_words: sk_scenario::line_words::is_barrier_break_request(action), director: director_request(action) }
    }

    /// Старшее прочтение маршрута: слом барьера, просьба Режиссёру или прежний путь.
    pub fn pick(&self) -> ReadingKind {
        let mut claims = Claims::default();
        if self.barrier_words {
            claims.claim(K::BarrierBreak);
        }
        if self.director.is_some() && claims.asks(K::DirectorRequest) {
            claims.claim(K::DirectorRequest);
        }
        claims.pick()
    }

    /// Просьба Режиссёру, если маршрут выбрал её.
    pub fn director_request(&self) -> Option<DirectorRequest> {
        self.director.filter(|_| self.pick() == K::DirectorRequest)
    }
}

// ---------------------------------------------------------------------------
// Вопрос
// ---------------------------------------------------------------------------

/// Вопрос, обращённый к присутствующему: `id` собеседника (проекция игрока).
pub fn read_question(message: &str, visible_state: &Value) -> Option<String> {
    sk_rules::scene_view::addressed_partner_id(message, visible_state)
}

/// Только неполный вопрос. Для диктовки допускаем отсутствие знака вопроса.
/// Не перехватываем полные вопросы ведущему о правилах, месте или листе героя.
pub(crate) fn follow_up_question(message: &str) -> bool {
    let words = text::lower(&text::squash_spaces(message)).replace('ё', "е");
    let words = words.trim_end_matches(['?', '!', '.', '…']);
    let question = words.strip_prefix("а ").unwrap_or(words);
    matches!(words, "и что дальше" | "а где" | "а он" | "а она" | "а они")
        || matches!(question, "почему" | "зачем" | "когда" | "кто именно" | "что именно" | "где именно" | "когда именно" | "в смысле" | "то есть" | "о чем вы" | "что вы имеете в виду")
        || text::test(re!(r"^(?:о |про |из-за |для |с )?как(?:ой|ая|ое|ие|ого|ому|ом|ую|их|им|ими) (?:именно )?[а-я-]+$", "u"), question)
}

pub(crate) fn follow_up_quote(message: &str, reply: &str) -> Option<String> {
    let words = text::lower(message).replace('ё', "е");
    if !words.split_whitespace().any(|word| word.starts_with("как")) {
        return None;
    }
    let topic = words.trim_end_matches(['?', '!', '.', '…']).split_whitespace().last()?;
    let mut matching = reply.split_inclusive(['.', '!', '?', '…']).filter(|sentence| {
        text::lower(sentence).replace('ё', "е").split(|c: char| !c.is_alphabetic()).any(|word| sk_story::intent_parser::same_name_token(topic, word))
    });
    let line = matching.next()?;
    if matching.next().is_some() {
        return None;
    }
    let quote = line.rsplit_once('«').map_or(line, |(_, speech)| speech).trim().trim_end_matches('»');
    (!quote.is_empty()).then(|| format!("«{quote}»"))
}

/// Последняя видимая реплика и конец журнала должны описывать одну беседу.
/// Даже если прежний NPC снова рядом, не перескакиваем через чужую реплику,
/// переход, действие или вопрос ведущему без игровых событий.
pub(crate) fn follow_up_partner(visible: &Value, hero: &str, message: &str, events: &[Value]) -> Option<String> {
    let talk = visible.pointer("/social/conversations")?.as_array()?.last()?;
    if !matches!(talk["visibility"].as_str(), Some("party" | "public" | "specific_player")) {
        return None;
    }
    let last = visible.get("messages")?.as_array()?.last()?;
    let reply = talk.get("npc_reply")?.as_str()?.trim();
    if talk["hero_id"] != hero || reply.is_empty() || last["speaker"] != "narrator" || !last["text"].as_str()?.ends_with(reply) {
        return None;
    }
    let words = text::lower(message).replace('ё', "е");
    // Указание на третье лицо не даёт оснований выбирать человека по близости.
    if matches!(text::squash_spaces(&words).trim_end_matches(['?', '!', '.', '…']), "а он" | "а она" | "а они") {
        return None;
    }
    if words.split_whitespace().any(|word| word.starts_with("как")) && follow_up_quote(message, reply).is_none() {
        return None;
    }
    let event = events.iter().rev().find(|event| !matches!(event["event_type"].as_str(),
        Some("KnowledgeRevealed" | "NpcRelationshipAdjusted" | "NpcRelationshipTierChanged" | "NpcPromiseRecorded")))?;
    let recorded = event.pointer("/payload/conversation")?;
    let npc = talk.get("npc_id")?.as_str()?;
    if event["event_type"] != "NpcConversationRecorded" || recorded["id"].as_str()? != talk["id"].as_str()? || recorded["hero_id"] != hero || recorded["npc_id"] != npc {
        return None;
    }
    if !sk_rules::scene_view::named_partner_ids(message, visible).is_empty() || !sk_rules::scene_view::talk_partner_ids(visible).iter().any(|id| id == npc) {
        return None;
    }
    Some(npc.to_owned())
}

// ---------------------------------------------------------------------------
// После разбора намерения
// ---------------------------------------------------------------------------

/// Что знают слои после разбора намерения, кроме самого намерения.
#[derive(Debug, Clone, Copy)]
pub struct ReadingInput<'a> {
    pub message: &'a str,
    pub player_id: &'a str,
    /// Нормализованное состояние кампании.
    pub state: &'a Value,
    /// Состояние до хода (бой, доска нападения).
    pub original_state: &'a Value,
    /// Проекция игрока с социальным слоем.
    pub visible_state: &'a Value,
    /// В заявке структурные команды (кнопка, слом барьера).
    pub structured: bool,
    /// Собеседник выбран явно.
    pub explicit_npc: bool,
    /// Реплика — авторский вариант диалога.
    pub authored_speech: bool,
    /// Заявка — авторский предмет сцены.
    pub authored_object: bool,
    /// Повтор ключа идемпотентности.
    pub replay: bool,
    /// Социальный ход доступен (есть контроллер собеседников).
    pub social_controller: bool,
    /// Припоминание по истории кампании включено (сервер).
    pub recall: bool,
}

fn intent_kind(intent: &Value) -> String {
    js::string(intent.get("intent"))
}

fn targets_len(intent: &Value) -> usize {
    intent.get("targets").and_then(Value::as_array).map_or(0, Vec::len)
}

impl ReadingInput<'_> {
    fn original_combat(&self) -> bool {
        js::is_true(js::path(self.original_state, &["mechanics", "combat", "active"]))
    }

    fn spell_gate(&self, intent: &Value, assault: bool) -> bool {
        // «Творю Лечение ран» распознаётся как healing по названию. Пропускаем
        // явную заявку к проверке известного заклинания, обычное «лечу» оставляем как есть.
        let kind = js::s(intent.get("intent"));
        let healing_cast = sk_core::game::uses_2014(self.state) && kind == "healing" && text::test(re!(r"^\s*(?:я\s+)?творю\s+", "iu"), self.message);
        !self.structured
            && !self.original_combat()
            && !self.explicit_npc
            && !self.authored_speech
            && (assault || healing_cast || ["improvised_action", "explore", "unknown", "ability_check", "cast_spell", "social"].contains(&kind.as_str()))
    }
}

/// Нападение словами (план Асстохана 3.5). Прыжок или подход с ударом — свои
/// манёвры; «рядом нет» — только про того, кого нет и на доске.
pub fn read_assault(input: &ReadingInput<'_>, intent: &Value) -> Option<HostileReading> {
    if input.structured {
        return None;
    }
    if !input.explicit_npc && !input.authored_speech && !input.authored_object && !input.original_combat() {
        if let Some(reading) = sk_agents::hostile_words::captive_reading(input.message, input.state) {
            return Some(reading);
        }
    }
    let maneuver_words = matches!(sk_story::intent_parser::classify_free_action_kind(Some(&Value::String(input.message.to_string()))), Some("compound_maneuver" | "compound_ranged_attack" | "approach_attack"));
    if maneuver_words || input.authored_object || input.authored_speech || js::truthy(intent.get("free_action_kind")) {
        return None;
    }
    let kind = intent_kind(intent);
    // Вне боя и «атакую X» читается здесь: X может быть мирным или не вплотную.
    let out_of_combat = !js::is_true(js::path(input.original_state, &["mechanics", "combat", "active"]));
    let open = ["improvised_action", "unknown", "explore", "ability_check", "social"].contains(&kind.as_str()) || (kind == "attack" && (out_of_combat || targets_len(intent) == 0));
    let may_attack = kind == "attack" || (!input.explicit_npc && ["improvised_action", "unknown"].contains(&kind.as_str()));
    if may_attack && sk_agents::hostile_words::discusses_attack(input.message) {
        return Some(HostileReading::Absent { text: "Нападение не объявлено. Если герой решит вступить в бой, укажите действие и одну цель.".to_string() });
    }
    let reading = if open { hostile_words_reading(input.message, &hostile_context(input.original_state, input.player_id)) } else { None };
    // Угроза трону даже вплотную требует того же подтверждения, что
    // AttackNpc на карте. После начала боя остаются обычные атаки.
    if let Some(HostileReading::Attack { target_id }) = &reading {
        if out_of_combat && sk_scenario::protected_npcs::requires_hostility_decision(input.state, target_id) {
            return Some(HostileReading::Fight { npc_id: target_id.clone() });
        }
    }
    // Участника доски (героя отряда, фигуру без записи NPC) разбор уже назвал
    // целью — заявку решает прежний путь.
    let named_on_board = targets_len(intent) > 0;
    reading.filter(|reading| !(named_on_board && matches!(reading, HostileReading::Absent { .. })))
}

/// Своё заклинание, названное вне боя (3.3). `assault` — нападение уже
/// прочитано: фраза с ним всё равно читается, чтобы спросить «что сначала».
pub fn read_spell(input: &ReadingInput<'_>, intent: &Value, assault: bool) -> Option<NamedCast> {
    input.spell_gate(intent, assault).then(|| named_cast_out_of_combat(input.message, input.state, input.player_id)).flatten()
}

/// Заклинание у героя, который его не творит (3.3): прямой ответ.
pub fn read_no_magic(input: &ReadingInput<'_>, intent: &Value) -> Option<String> {
    input.spell_gate(intent, false).then(|| no_magic_answer(input.message, input.state, input.player_id)).flatten()
}

/// «Вспоминаю…», «напомни…» (этап А2 плана): ответ из памяти всей кампании
/// (`sk_memory::recall`) — без броска и коммита. Книжное знание («вспоминаю,
/// что читал о драконах») — не память кампании, а проверка навыка: её читает
/// запись сцены. Что считается памятью — `sk_memory::recall::memory_recollection_cue`.
///
/// Ничего не вспомнилось — честный ответ «об этом вы пока ничего не знаете» и
/// то, что отряду известно по соседству (`party_known_lore`), а не прежние
/// слои: свободное действие со словом «вспоминаю» уходило в автоуспех Истории
/// и открывало тайну темы (разбор 4 декабря 2026).
pub fn read_recollection(input: &ReadingInput<'_>) -> Option<String> {
    if !input.recall || input.structured || input.replay || input.original_combat() || input.authored_speech || input.explicit_npc {
        return None;
    }
    recollection_answer(input.state, input.visible_state, input.player_id, input.message)
}

/// Ответ на заявку-воспоминание — тот же в поле действия и в режиме
/// «Вопрос»: из памяти кампании или честное «пока ничего не знаете» с тем,
/// что известно рядом. `None` — реплика не обращение к памяти. Ничего не
/// записывает.
pub fn recollection_answer(state: &Value, visible_state: &Value, player_id: &str, message: &str) -> Option<String> {
    if !sk_memory::recall::memory_recollection_cue(message) {
        return None;
    }
    if let Some(answer) = sk_agents::question_answers::opening_detail(message, visible_state) {
        return Some(answer);
    }
    // Явный вопрос к памяти — по словам игрока: кто рядом и где стоит герой,
    // здесь не повод (иначе в ответ попадает всё о присутствующих).
    let cue = sk_memory::recall::RecallCue { text: message, ..Default::default() };
    let recalled = sk_memory::recall::recall(state, &cue, sk_memory::recall::RECALL_LIMIT);
    let hero = state.get("players").and_then(Value::as_array).and_then(|players| players.iter().find(|player| js::s(player.get("id")) == player_id)).map(|player| js::s(player.get("character").or_else(|| player.get("name")))).filter(|name| !name.is_empty()).unwrap_or_else(|| "Герой".to_string());
    if recalled.is_empty() {
        return Some(nothing_recalled(state, visible_state, player_id, message, &hero));
    }
    let lines: Vec<String> = recalled
        .iter()
        .map(|entry| {
            // Фраза кончается знаком сама — или знаком внутри закрывающей кавычки.
            let cue = complete_visible_quote(entry, visible_state).unwrap_or_else(|| js::s(entry.get("cue")));
            let bare = cue.trim_end_matches('»');
            if bare.ends_with(['.', '!', '?', '…']) { cue } else { format!("{cue}.") }
        })
        .collect();
    Some(format!("{hero} вспоминает. {}", lines.join(" ")))
}

/// Рассказчику хватает короткой подсказки, игроку нужна вся реплика.
/// Сверяем источник и начало цитаты с общим разговором в проекции игрока.
fn complete_visible_quote(entry: &Value, visible_state: &Value) -> Option<String> {
    if entry["kind"] != "interaction" {
        return None;
    }
    let id = entry["source_id"].as_str().filter(|id| !id.is_empty())?;
    let (head, quoted) = entry["cue"].as_str()?.strip_suffix("…»")?.split_once('«')?;
    let talks = visible_state.get("social")?.get("conversations")?.as_array()?;
    let talk = talks.iter().find(|talk| talk["id"] == id)?;
    if !matches!(talk["visibility"].as_str(), Some("party" | "public")) || talk["deed"] == "insult" {
        return None;
    }
    let reply = talk["npc_reply"].as_str()?.split_whitespace().collect::<Vec<_>>().join(" ");
    reply.starts_with(quoted).then(|| format!("{head}«{reply}»"))
}

/// Вспомнить нечего: так и сказать, а рядом — то, что отряд знает по теме
/// (находки, слова собеседников, крючок приключения, к кому идти). Только
/// видимое игроку: проекция и память мира через зрителя-участника отряда.
fn nothing_recalled(state: &Value, visible_state: &Value, player_id: &str, message: &str, hero: &str) -> String {
    let mut known_state = visible_state.clone();
    if let (Some(target), Some(memory)) = (known_state.as_object_mut(), state.get("worldMemory")) {
        target.insert("worldMemory".into(), memory.clone());
    }
    let viewer = serde_json::json!({ "playerId": player_id, "isPartyMember": true });
    let options = sk_agents::player_request_router::KnownLoreOptions { viewer: Some(viewer), actor_id: None };
    let known = sk_agents::player_request_router::party_known_lore(message, &known_state, &options);
    // У поиска эпизодов есть порог. Видимое свидетельство можно найти и по одному слову.
    // В этом случае не добавляем к факту ответ об отсутствии сведений.
    let material = known.get("lore_material");
    let facts = list(material.and_then(|m| m.get("known")));
    if !facts.is_empty() {
        return format!("{hero} вспоминает. {}", facts.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" "));
    }
    let around = js::s(known.get("narration"));
    if material.and_then(|m| m.get("unknown")).and_then(Value::as_bool) == Some(false)
        && ["found", "heard"].iter().any(|key| !list(material.and_then(|m| m.get(*key))).is_empty())
    {
        return around;
    }
    let around = around.strip_prefix("Пока ничего подтверждённого об этом не известно.").unwrap_or(&around).trim();
    let head = format!("{hero} перебирает в памяти: об этом вы пока ничего не знаете.");
    if around.is_empty() { head } else { format!("{head} {around}") }
}

/// «Мои обещания» без вопросительного знака (4.4).
pub fn read_promise_list(input: &ReadingInput<'_>) -> Option<String> {
    if input.structured || input.replay || input.original_combat() || input.authored_speech || input.explicit_npc {
        return None;
    }
    sk_agents::question_answers::promises_answer(input.message, input.visible_state, input.player_id)
}

/// Собеседник социального прочтения (обещание, поступок) — по описи сцены
/// (`sk_rules::scene_view::partner_ref`), одна форма для слоёв.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Partner {
    /// Назван (именем, должностью или подразумевается) один присутствующий.
    One(String),
    /// Назван тот, кого здесь нет.
    Absent,
    /// Подходят несколько присутствующих (решение владельца Р25: «стражник»
    /// при двух стражниках): уточнение с именами.
    Several(Vec<String>),
}

/// Поля намерения «кому именно — …» для нескольких подходящих собеседников
/// (`ambiguous_npc` и `target_candidates`, как у разбора намерения).
pub fn ambiguous_partner_intent(ids: &[String], visible_state: &Value) -> Value {
    serde_json::json!({
        "intent": "social",
        "targets": [],
        "missing_information": ["ambiguous_npc"],
        "requires_clarification": true,
        "target_candidates": sk_rules::scene_view::partner_candidates(ids, visible_state),
    })
}

/// Имя старше должности (Р25): разбор намерения оставил выбор между равными
/// совпадениями (`ambiguous_npc`: «Спрашиваю Орена о короле» — «король» и
/// первое слово имени «Король Арес»), но с заглавной назван только один из
/// них (`scene_view::named_partner_ids`) — он и собеседник.
pub fn named_over_role(intent: &Value, message: &str, visible_state: &Value) -> Option<String> {
    let missing = intent.get("missing_information").and_then(Value::as_array)?;
    if !missing.iter().any(|entry| entry.as_str() == Some("ambiguous_npc")) {
        return None;
    }
    let candidates: Vec<String> = intent.get("target_candidates").and_then(Value::as_array)?.iter().map(|candidate| js::string(candidate.get("id"))).collect();
    match sk_rules::scene_view::named_partner_ids(message, visible_state).as_slice() {
        [only] if candidates.contains(only) => Some(only.clone()),
        _ => None,
    }
}

/// Обращение к тому, кого рядом нет (6 декабря 2026): «Спрашиваю Ларса,
/// устроит ли его…», «Ларс, а если вы дадите нам лодку?» — разговор, на
/// который честный ответ «того, кого вы назвали, рядом нет» (или где он, если
/// отряд его знает), а не переспрос о цели действия и не «кому это?».
/// Поля намерения поверх разбора; `None` — заявка не такая. Разбор намерения
/// этого не читает (`sk_story::intent_parser::absent_addressee`).
pub fn absent_addressee_intent(input: &ReadingInput<'_>, intent: &Value) -> Option<Value> {
    if input.structured || input.explicit_npc || input.authored_speech || input.original_combat() {
        return None;
    }
    let kind = intent_kind(intent);
    // У «поговорить со стражниками у ворот, чтобы узнать о разведчике»
    // адресат стоит до темы разговора. Выбираем его только среди тех,
    // кто виден здесь, даже если в конце фразы назван другой человек.
    if let Some(address) = text::capture(
        re!(r"^(?:(?:я|мы)\s+)?(?:(?:хочу|хотим|пытаюсь|пытаемся)\s+)?(?:поговорить|поговорю|поговорим|побеседовать|заговорить|заговариваю)\s+со?\s+([^,.:?!]{1,60}?)(?=\s+(?:у|про|о|об|около|на|для|чтобы|насчет|насчёт|и)\s+|[,.:?!]|$)", "iu"),
        input.message, 1,
    ) {
        let ids = sk_rules::scene_view::named_partner_ids(&address, input.visible_state);
        match ids.as_slice() {
            [id] => return Some(serde_json::json!({ "intent": "social", "targets": [id], "mentioned_entities": [id], "missing_information": [], "requires_clarification": false })),
            [] if sk_story::intent_parser::names_social_role(&address) => {
                return Some(serde_json::json!({ "intent": "social", "targets": [], "mentioned_entities": [], "missing_information": ["npc_id"], "requires_clarification": true, "absent_npc": { "name": address, "reason": "not_here" } }));
            }
            [] => {}
            _ => return Some(ambiguous_partner_intent(&ids, input.visible_state)),
        }
    }
    if !["improvised_action", "unknown", "explore", "social"].contains(&kind.as_str()) || js::truthy(intent.get("free_action_kind")) || js::is_true(intent.get("roleplay_speech")) {
        return None;
    }
    let name = sk_story::intent_parser::absent_addressee(input.message, Some(input.visible_state))?;
    let absent_ids = sk_rules::scene_view::named_absent_ids(&name, input.visible_state);
    // Разбор мог взять названного знакомого целью («Ларс, …» при Ларсе в
    // Митглайде); другая цель — заявка не к отсутствующему.
    let targets = intent.get("targets").and_then(Value::as_array).cloned().unwrap_or_default();
    if !targets.iter().all(|target| absent_ids.contains(&js::string(Some(target)))) {
        return None;
    }
    let known = match absent_ids.as_slice() {
        [id] => input.visible_state.get("social").and_then(|social| social.get("npcs")).and_then(Value::as_array).and_then(|npcs| npcs.iter().find(|npc| js::string(npc.get("id")) == *id)).cloned(),
        _ => None,
    };
    let absent = match &known {
        Some(npc) if js::truthy(npc.get("location")) => serde_json::json!({ "name": js::s(npc.get("name")), "reason": "elsewhere", "location": js::s(npc.get("location")) }),
        _ => serde_json::json!({ "name": name, "reason": "not_here" }),
    };
    Some(serde_json::json!({ "intent": "social", "targets": [], "mentioned_entities": [], "missing_information": ["npc_id"], "requires_clarification": true, "absent_npc": absent }))
}

/// Чем кончилось прочтение обещания.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PromiseReading {
    /// Не обещание или слой не спрашивается.
    None,
    /// Разбор уже направил заявку собеседнику.
    Routed,
    /// Адресат найден: разговор с ним.
    Addressee(String),
    /// Адресата нет, но это повтор или слово спутнику — прежний путь.
    Passed,
    /// Адресата нет: `true` — назван отсутствующий, `false` — не назван.
    NoAddressee(bool),
    /// Подходят несколько присутствующих (Р25): уточнение с именами.
    Several(Vec<String>),
}

/// Обещание словами (4.4): кому герой даёт слово.
pub fn read_promise(input: &ReadingInput<'_>, intent: &Value) -> PromiseReading {
    if input.structured
        || input.authored_speech
        || input.original_combat()
        || !input.social_controller
        || js::is_true(intent.get("roleplay_speech"))
        || !["improvised_action", "explore", "unknown", "ability_check", "social"].contains(&intent_kind(intent).as_str())
        || !sk_social::promise_words::is_hero_promise(input.message)
    {
        return PromiseReading::None;
    }
    if intent_kind(intent) == "social" && targets_len(intent) > 0 {
        return PromiseReading::Routed;
    }
    let partner = crate::game_orchestrator::promise_addressee(input.message, input.visible_state, input.player_id);
    match partner {
        Some(Partner::One(npc_id)) => PromiseReading::Addressee(npc_id),
        Some(Partner::Several(ids)) => PromiseReading::Several(ids),
        _ if input.replay || crate::game_orchestrator::speech_to_party_or_air(input.message, input.visible_state, input.player_id, if input.explicit_npc { "explicit" } else { "" }) => PromiseReading::Passed,
        named_absent => PromiseReading::NoAddressee(named_absent == Some(Partner::Absent)),
    }
}

/// Социальный поступок словами (3.4) и оскорбление без броска (Р24):
/// собеседник, отсутствующий или несколько подходящих (Р25).
pub fn read_social_deed(input: &ReadingInput<'_>, intent: &Value) -> Option<Partner> {
    if input.structured
        || input.explicit_npc
        || input.authored_speech
        || input.original_combat()
        || !input.social_controller
        || !["improvised_action", "explore", "unknown", "ability_check", "social"].contains(&intent_kind(intent).as_str())
        || (intent_kind(intent) == "social" && targets_len(intent) > 0)
        || js::truthy(intent.get("free_action_kind"))
        || js::is_true(intent.get("roleplay_speech"))
    {
        return None;
    }
    crate::game_orchestrator::social_deed_addressee(input.message, input.visible_state, input.player_id)
}

// ---------------------------------------------------------------------------
// Свободное действие
// ---------------------------------------------------------------------------

/// Прочтения свободного действия по детерминированному разбору заявки
/// (`interpret_free_action`, без модели): ближайшая проверка, тайное действие,
/// запись сцены. Автономный оркестратор спрашивает их в своём потоке; здесь —
/// для сторожа исключительности.
pub fn free_action_claims(message: &str, state: &Value) -> Claims {
    let mut claims = Claims::default();
    if js::is_true(js::path(state, &["mechanics", "combat", "active"])) {
        return claims;
    }
    let mut reading = sk_agents::free_action_adjudication::interpret_free_action(message);
    if js::s(reading.get("source")).starts_with("deterministic-default") && !sk_agents::free_action_adjudication::has_recognized_free_action_approach(message) {
        if let Some(nearest) = sk_agents::nearest_check::nearest_check_reading(message) {
            claims.claim(K::NearestCheck);
            reading = nearest;
        }
    }
    if sk_agents::free_action_outcomes::covert_action(message, &reading).is_some() {
        claims.claim(K::SecretAction);
    }
    if sk_agents::free_action_outcomes::record_request(message, &reading).is_some() && sk_scenario::campaign_scenario::campaign_scenario(state).is_some() {
        claims.claim(K::SceneRecord);
    }
    let words = scene_words(message);
    if words.belongings {
        claims.claim(K::Belongings);
    }
    if words.place {
        claims.claim(K::PlaceQuestion);
    }
    claims
}

/// Чтение унесённой вещи (Р19): заявка словами о краденой улике из своей
/// сумки. Структурная команда и авторская реплика диалога так не читаются.
pub fn read_carried_thing(structured: bool, authored_speech: bool, state: &Value, player_id: &str, message: &str) -> Option<sk_agents::free_action_outcomes::CarriedRead> {
    if structured || authored_speech {
        return None;
    }
    sk_agents::free_action_outcomes::carried_read(state, player_id, message)
}

// ---------------------------------------------------------------------------
// Слова о сцене (живая речь сервера, Rust-only)
// ---------------------------------------------------------------------------

/// Что заявка говорит о сцене сама по себе — по словам, без разбора
/// намерения и без модели.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SceneWords {
    /// «Что у меня с собой?», «сколько у меня золота?» — вопрос о своих вещах.
    pub belongings: bool,
    /// «Что здесь есть?», «осматриваюсь», «где мы?» — вопрос о месте целиком.
    pub place: bool,
    /// Заявка называет свою вещь («проверяю донесение на подделку»): осмотр
    /// нельзя переносить на ближайший предмет обстановки.
    pub own_object: bool,
}

/// Слова о сцене в заявке (`sk_agents::scene_answers`).
pub fn scene_words(message: &str) -> SceneWords {
    SceneWords { belongings: asks_about_belongings(message), place: asks_about_the_place(message), own_object: names_its_own_object(message) }
}

/// Ответы живой речи сервера на слова о сцене. Оба оркестратора спрашивают
/// их здесь: что ведущий знает о сцене ([`SceneReading::context`]) и в каком
/// порядке слои отвечают заявке без цели ([`SceneReading::no_goal`]),
/// записано один раз. Каждый метод — ответ без коммита или `None`, если
/// заявка о другом.
#[derive(Debug, Clone, Copy)]
pub struct SceneReading<'a> {
    state: &'a Value,
    actor_id: &'a str,
    message: &'a str,
    state_version: i64,
}

impl<'a> SceneReading<'a> {
    pub fn of(state: &'a Value, actor_id: &'a str, message: &'a str, state_version: i64) -> Self {
        Self { state, actor_id, message, state_version }
    }

    /// Что ведущий без модели знает о сцене: только открытое игрокам.
    pub fn context(&self) -> SceneAnswerContext {
        let state = self.state;
        let revealed = sk_agents::action_adjudicator::revealed_prop_predicate(state);
        let mut sights: Vec<String> = Vec::new();
        for prop in list(js::path(state, &["scene", "map", "props"])).iter().filter(|prop| revealed.test(prop)) {
            let label = js::s(prop.get("label"));
            if !label.is_empty() && !sights.contains(&label) {
                sights.push(label);
            }
        }
        SceneAnswerContext {
            hero_name: crate::autonomous_orchestrator::hero_name_for_text(state, self.actor_id),
            location: js::s(js::path(state, &["scene", "location"])),
            area: String::new(),
            mood: js::s(js::path(state, &["scene", "mood"])),
            sights,
            people: sk_rules::scene_view::speaker_names(state),
            onward: sk_story::campaign_loop_policy::next_world_map_destination(state).unwrap_or_default(),
            recent: list(state.get("messages")).iter().rev().filter(|message| js::s(message.get("speaker")) == "narrator").take(4).map(|message| js::s(message.get("text"))).collect(),
            // Ответ без коммита версию состояния не двигает: вариант фразы
            // берётся ещё и от слов заявки, иначе два жеста подряд звучали бы
            // одинаково.
            variant: usize::try_from(self.state_version).unwrap_or(0).wrapping_add(self.message.chars().map(|ch| ch as usize).sum::<usize>()),
        }
    }

    /// Вопрос о своих вещах: кошель и поклажа из листа героя.
    pub fn belongings(&self) -> Option<String> {
        let hero = list(self.state.get("players")).iter().find(|entry| js::string(entry.get("id")) == self.actor_id);
        let items: Vec<(String, i64)> =
            list(hero.and_then(|hero| hero.get("inventory"))).iter().map(|item| (js::s(item.get("name")), item.get("quantity").and_then(Value::as_i64).unwrap_or(1))).collect();
        let coin = |key: &str| hero.and_then(|hero| js::path(hero, &["currency", key])).and_then(Value::as_i64).unwrap_or(0);
        belongings_answer(self.message, &crate::autonomous_orchestrator::hero_name_for_text(self.state, self.actor_id), &items, [coin("platinum"), coin("gold"), coin("silver"), coin("copper")])
    }

    /// Вопрос о месте: описание из состояния сцены.
    pub fn place(&self) -> Option<String> {
        asks_about_the_place(self.message).then(|| look_around_answer(self.message, &self.context())).flatten()
    }

    /// Заявка без цели и препятствия: вопрос о своих вещах, вопрос о месте,
    /// иначе принятый жест — вместо «чего герой хочет добиться?».
    pub fn no_goal(&self) -> Option<String> {
        self.belongings().or_else(|| scene_answer(self.message, &self.context()))
    }

    /// Заявка, которую судья не прочёл (маршрут `clarify`): кто и что есть в
    /// сцене — вместо «не совсем понял».
    pub fn unclear(&self) -> Option<String> {
        unclear_answer(self.message, &self.context())
    }
}

/// Осмотр места или след в авторской кампании, когда записей сцены для
/// способа не осталось (3.2): прямой ответ до броска и без коммита. `reading`
/// — прочтение с навыком проверки; `living` — живая речь сервера: на вопрос о
/// месте оно описывается, а не «больше нечего искать». `None` — заявку решает
/// бросок.
pub fn read_nothing_left(scene: &SceneReading<'_>, reading: &Value, hero_name: &str, living: bool) -> Option<String> {
    use sk_agents::free_action_outcomes as outcomes;
    let (state, message) = (scene.state, scene.message);
    if js::truthy(js::path(state, &["mechanics", "combat", "active"])) {
        return None;
    }
    sk_scenario::campaign_scenario::campaign_scenario(state)?;
    if let Some(answer) = missing_landmark(state, message) {
        return Some(answer);
    }
    let skill = js::s(reading.get("skill")).replace('_', "-");
    let request = outcomes::record_request(message, reading).filter(|request| outcomes::nothing_left_applies(state, message, *request))?;
    if sk_memory::world_memory::has_unambiguous_authored_clue(state, &skill, message) || outcomes::scene_record_secret(state, &skill).is_some() {
        return None;
    }
    living.then(|| scene.place()).flatten().or_else(|| Some(outcomes::nothing_left_text(request, hero_name, &js::s(js::path(state, &["scene", "location"])))))
}

/// Прицельный осмотр требует видимого объекта. Общий поиск места или
/// улики («ищу…») по-прежнему может открыть то, что пока не видно.
fn missing_landmark(state: &Value, message: &str) -> Option<String> {
    let words = text::lower(message);
    let object = text::capture(
        re!(r"^(?:(?:я|мы)\s+)?(?:хочу\s+)?(?:осмотр(?:еть|ю|им)|осматрива(?:ю|ем)|изуч(?:ить|аю|аем))\s+(\p{L}+(?:\s+\p{L}+){0,2})", "u"),
        &words, 1,
    )?;
    let noun = object.split_whitespace().next()?;
    let kind = sk_scene_base::scene_requirements::SCENE_REQUIREMENT_KINDS.iter().find(|kind| {
        !kind.assets.is_empty() && (kind.pattern.find(&object).ok().flatten().is_some_and(|m| m.start() == 0)
            || kind.label.split_whitespace().last() == Some(noun))
    })?;
    let revealed = sk_agents::action_adjudicator::revealed_prop_predicate(state);
    let visible = list(js::path(state, &["scene", "map", "props"])).iter().any(|prop| {
        let asset = js::s(prop.get("assetId").or_else(|| prop.get("asset_id")));
        revealed.test(prop) && (kind.assets.contains(&asset.as_str()) || text::lower(&js::s(prop.get("label"))).split_whitespace().any(|word| word == noun))
    });
    (!visible).then(|| format!("Сейчас здесь не видно объекта «{noun}». Осмотритесь или выберите видимый предмет на карте. Бросок не нужен."))
}

// ---------------------------------------------------------------------------
// Все слои независимо — для сторожа
// ---------------------------------------------------------------------------

/// Прочтения фразы, каждое спрошено независимо от прочих (без `skips_after`):
/// маршрут, вопрос, слом барьера, слои после разбора намерения `intent` и
/// свободное действие. `request_kind` — режим реплики, как его выводит маршрут.
pub fn phrase_claims(input: &ReadingInput<'_>, intent: &Value, request_kind: &str) -> Claims {
    let mut claims = Claims::default();
    if request_kind == "question" {
        if read_question(input.message, input.visible_state).is_some() {
            claims.claim(K::QuestionToPresent);
        }
        return claims;
    }
    if RouteClaims::of(input.message).director_request().is_some() {
        claims.claim(K::DirectorRequest);
    }
    if crate::game_orchestrator::barrier_break_command(input.state, input.player_id, input.message).is_some() {
        claims.claim(K::BarrierBreak);
    }
    let assault = read_assault(input, intent).is_some();
    if assault {
        claims.claim(K::Assault);
    }
    if read_spell(input, intent, assault).is_some() {
        claims.claim(K::Spell);
        if assault {
            claims.claim(K::SpellAndAssault);
        }
    }
    if read_no_magic(input, intent).is_some() {
        claims.claim(K::NoMagic);
    }
    if read_promise_list(input).is_some() {
        claims.claim(K::PromiseList);
    }
    if read_recollection(input).is_some() {
        claims.claim(K::Recollection);
    }
    match read_promise(input, intent) {
        PromiseReading::Addressee(_) | PromiseReading::Several(_) => claims.claim(K::Promise),
        PromiseReading::NoAddressee(_) => claims.claim(K::PromiseNoAddressee),
        _ => {}
    }
    if read_social_deed(input, intent).is_some() {
        claims.claim(K::SocialDeed);
    }
    // Чтение унесённой вещи само делает заявку свободным действием.
    let carried = read_carried_thing(input.structured, input.authored_speech, input.original_state, input.player_id, input.message).is_some();
    if carried {
        claims.claim(K::CarriedRead);
    }
    if carried || ["improvised_action", "unknown", "explore"].contains(&intent_kind(intent).as_str()) {
        claims.0 |= free_action_claims(input.message, input.state).0;
    }
    claims
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follow_up_needs_the_same_visible_exchange() {
        use serde_json::json;
        let talk = json!({"id":"one","visibility":"party","hero_id":"hero","npc_id":"king","npc_reply":"Жду решения."});
        let mut visible = json!({
            "social":{"npcs":[{"id":"king","name":"Арес","visibility":"party"}],"conversations":[talk]},
            "messages":[{"speaker":"narrator","text":"Жду решения."}]
        });
        let mut events = vec![json!({"event_type":"NpcConversationRecorded","payload":{"conversation":talk}}), json!({"event_type":"KnowledgeRevealed"})];
        for line in ["А почему?", "А зачем", "Какого решения?", "О каком именно решении?", "Какого именно решения?", "И что дальше?", "А где?", "То есть?"] {
            assert!(follow_up_question(line));
            assert_eq!(follow_up_partner(&visible, "hero", line, &events).as_deref(), Some("king"));
        }
        for line in ["Кто я?", "Что дальше?", "Какие у меня обещания?", "Почему? Я ухожу", "Арес, почему?"] {
            assert!(!follow_up_question(line));
        }
        assert_eq!(follow_up_partner(&visible, "hero", "Какого договора?", &events), None);
        assert_eq!(follow_up_quote("Какого решения?", "Король ждёт решения. Стража тоже ждёт решения."), None);
        visible["social"]["conversations"][0]["visibility"] = json!("gm_only");
        assert_eq!(follow_up_partner(&visible, "hero", "Почему?", &events), None);
        visible["social"]["conversations"][0]["visibility"] = json!("specific_player");
        assert!(follow_up_question("А он?"));
        assert_eq!(follow_up_partner(&visible, "hero", "А он?", &events), None);
        assert_eq!(follow_up_partner(&visible, "friend", "Почему?", &events), None);
        events.push(json!({"event_type":"SceneTransitioned"}));
        assert_eq!(follow_up_partner(&visible, "hero", "Почему?", &events), None);
        events.pop();
        visible["messages"][0]["text"] = json!("У вас две ячейки.");
        assert_eq!(follow_up_partner(&visible, "hero", "Почему?", &events), None);
    }

    #[test]
    fn quote_completion_requires_the_same_visible_reply() {
        let entry = serde_json::json!({"kind":"interaction","source_id":"talk","cue":"Ивара, прежний разговор: «Кто-то считает…»"});
        let quote = |visibility: &str, id: &str, line: &str| {
            let state = serde_json::json!({"social":{"conversations":[{"id":id,"visibility":visibility,"npc_reply":line}]}});
            complete_visible_quote(&entry, &state)
        };
        let line = "Кто-то считает лодки.";
        assert_eq!(quote("party", "talk", line).as_deref(), Some("Ивара, прежний разговор: «Кто-то считает лодки.»"));
        assert_eq!(quote("gm_only", "talk", line), None);
        assert_eq!(quote("private", "talk", line), None);
        assert_eq!(quote("party", "other", line), None);
        assert_eq!(quote("party", "talk", "Совсем другой ответ."), None);
    }

    #[test]
    fn table_is_consistent() {
        let mut seen = Vec::new();
        for row in READING_TABLE {
            assert!(!seen.contains(&row.kind), "{:?} дважды", row.kind);
            seen.push(row.kind);
            for other in row.yields_to {
                let other_rank = super::row(*other).and_then(|other| other.rank);
                assert!(other_rank.is_some() && other_rank < row.rank, "{:?} уступает {:?}, но не младше его", row.kind, other);
            }
            for other in row.skips_after {
                assert!(row.rank.is_none() || row.yields_to.contains(other), "{:?} не спрашивается после {:?}, но не уступает ему", row.kind, other);
            }
        }
        let ranks: Vec<u8> = READING_TABLE.iter().filter_map(|row| row.rank).collect();
        assert!(ranks.windows(2).all(|pair| pair[0] < pair[1]), "строки таблицы — в порядке старшинства");
    }

    #[test]
    fn pick_takes_the_eldest_claim() {
        let mut claims = Claims::default();
        assert_eq!(claims.pick(), K::Prior);
        claims.claim(K::SocialDeed);
        claims.claim(K::NoMagic);
        assert_eq!(claims.pick(), K::NoMagic);
        claims.claim(K::PromiseList);
        assert_eq!(claims.pick(), K::PromiseList);
        claims.claim(K::Speech);
        assert_eq!(claims.pick(), K::PromiseList);
        assert!(!claims.asks(K::SocialDeed));
        assert!(claims.asks(K::Spell));
    }

    #[test]
    fn overlaps_are_declared_or_reported() {
        let mut claims = Claims::default();
        claims.claim(K::Spell);
        claims.claim(K::Assault);
        claims.claim(K::SpellAndAssault);
        assert!(claims.undeclared_overlaps().is_empty());
        let mut claims = Claims::default();
        claims.claim(K::SecretAction);
        claims.claim(K::SceneRecord);
        assert_eq!(claims.undeclared_overlaps(), vec![(K::SecretAction, K::SceneRecord)]);
    }

    #[test]
    fn scene_words_are_read_in_one_place() {
        let belongings = scene_words("Что у меня с собой? Сколько у меня золота?");
        assert!(belongings.belongings && !belongings.place);
        let place = scene_words("Осматриваюсь. Что я вижу в зале?");
        assert!(place.place && !place.belongings);
        assert!(scene_words("Проверяю донесение на подделку: печать, почерк, чернила.").own_object);
        // Осмотр без названной вещи: его можно отнести к предмету рядом.
        assert_eq!(scene_words("Осматриваю это внимательно"), SceneWords::default());
    }

    #[test]
    fn scene_reading_answers_from_the_sheet_and_the_scene() {
        let state = serde_json::json!({
            "players": [{ "id": "boren", "character": "Борен", "inventory": [{ "name": "Верёвка", "quantity": 1 }], "currency": { "gold": 12 } }],
            "scene": { "location": "Штормберг", "mood": "ветер с моря", "map": { "props": [] } },
            "messages": [],
        });
        let belongings = SceneReading::of(&state, "boren", "Что у меня с собой?", 3);
        assert_eq!(belongings.belongings().as_deref(), Some("Борен проверяет поклажу. В кошеле: 12 зм. С собой: верёвка."));
        // Заявка без цели: свои вещи старше описания места и жеста.
        assert_eq!(belongings.no_goal(), belongings.belongings());
        assert!(belongings.place().is_none());
        let place = SceneReading::of(&state, "boren", "Осматриваюсь", 3);
        assert!(place.belongings().is_none());
        assert!(place.place().is_some_and(|text| text.starts_with("Штормберг: ветер с моря.")), "{:?}", place.place());
        assert_eq!(place.no_goal(), place.place());
        let gesture = SceneReading::of(&state, "boren", "Сажусь у огня и жду", 3);
        assert!(gesture.belongings().is_none() && gesture.place().is_none());
        assert!(gesture.no_goal().is_some_and(|text| text.contains("«Сажусь у огня и жду»")), "{:?}", gesture.no_goal());
        // Ни людей, ни вещей на виду — назвать нечего, остаётся прежний ответ.
        assert!(gesture.unclear().is_none());
        // Без сценария «искать больше нечего» не отвечают: заявку решает бросок.
        assert!(read_nothing_left(&place, &serde_json::json!({ "skill": "perception" }), "Борен", true).is_none());
    }

    #[test]
    fn route_barrier_words_beat_director() {
        let route = RouteClaims { barrier_words: true, director: Some(DirectorRequest::Continue) };
        assert_eq!(route.pick(), K::BarrierBreak);
        assert_eq!(route.director_request(), None);
        let route = RouteClaims { barrier_words: false, director: Some(DirectorRequest::Continue) };
        assert_eq!(route.director_request(), Some(DirectorRequest::Continue));
    }
}
