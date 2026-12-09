# Rust-сервер: правила работы

Дополняет корневой `AGENTS.md` (язык, секреты, инварианты, критерий готовности
действуют и здесь). **Начать с `rust/README.md`** — что сделано, почему и как
устроено сейчас. Как шёл перенос модулей JS — `rust/PORTING.md`; причины и
журнал решений — `docs/rust-rewrite-plan.md`; статус по модулям на момент
архива JS — `rust/PORT-STATUS.md` (генератор в `archive/js-server/tools/`).

## 1. Статус и источник истины

- `rust/` — Cargo workspace, сервер `skazanie-server` (крейт `sk-server`).
  С 2026-11-27 — **единственный сервер игры и эталон поведения**. Игра
  владельца идёт на нём с 2026-10-31 (Docker, 8787). Прежний JS-сервер — в
  `archive/js-server/` и не запускается (`archive/js-server/README.md`).
- **Эталоны JS заморожены.** `rust/crates/*/fixtures/*.json(.gz)` и корпус
  `tmp/corpus-v2` записаны с JS до архива и остаются регрессионными данными:
  расхождение с ними — ошибка, пока не доказано, что поведение Rust изменено
  намеренно. Тогда эталон правится вместе с кодом — данными, без JS, — а
  причина записывается в `docs/rust-port-js-findings.md`. Генераторы
  (`gen-*.mjs`, `capture-*.mjs`, `fixtures-env.mjs`) — в
  `archive/js-server/rust/`.
- **Исключение — эталон приёмки заклинаний** (`sk-combat-content`
  `fixtures/spell-acceptance-audit.json`): он снят с рабочего дерева (хеши
  `package.json`, клиента, тестов) и устаревает от их правки
  (`fixture_matches_working_tree`). Пересоздать — генератором из архива,
  временно положенным на прежнее место вместе с `fixtures-env.mjs`
  (`node rust/crates/sk-combat-content/fixtures/gen-spell-acceptance-audit.mjs`),
  после чего копии удалить.
- **JS-библиотека `server/`** читается клиентом, инструментами и контрактом
  (`server/README.md`). Поведение игры в ней не меняется; баг, общий с ней,
  исправляется в Rust, а в `server/` — только если его видит клиент или
  инструмент.
- Контракт HTTP (`test/contract-rust.list`) гоняется против бинаря Rust
  (`pnpm test:contract`), в CI — задача `contract` workflow `verify.yml`.

## 2. Устройство сервера (решения, которые не пересматривать молча)

- **Диспетчер в порядке JS.** Маршруты — упорядоченная таблица
  `(метод, матчер, обработчик)` в порядке прежнего `index.mjs`
  (`archive/js-server/server/index.mjs`), а не дерево axum.
  От порядка зависят проваливание вниз по списку, 404 вместо 405 и
  регулярки путей.
- **Однопоточное ядро** (`LocalSet`, `sk-server/src/core.rs`). Каждое
  задание — своя локальная задача, как цикл событий Node; отдельного замка
  кампании нет, конфликт параллельных команд ловит хранилище по
  `expected_state_version` (409). Журнал (`EventStore`) зовётся синхронно на
  потоке ядра — порядок коммитов и подтверждений проекции как в JS;
  `spawn_blocking` — только scrypt, большие файлы, внешние процессы. Займ
  `RefCell` через `await` не держать (`clippy::await_holding_refcell_ref`).
  Рассылка SSE — после коммита.
- **Хранилище — SQLite в `DND_STORAGE_DIR`** (`sk-store`). Коммит, снимок и
  метаданные пишутся одной транзакцией. Ключ идемпотентности — уникальный
  индекс. Карты лежат по хешу.
- **Комната — проекция журнала плюс `room_overlays`**, второго хранилища
  комнаты нет. Версия комнаты монотонна и растёт в той же транзакции.
- **Модель видит только сервер.** Клиенты LLM собираются в `main.rs` (и в
  тестовом наборе) и в `AppState` попадают уже обёрнутыми в учёт расхода.
  Остальные крейты получают клиент внедрением.
- **Случайность — только через внедрённые кости** (`sk-dice`). Время — через
  внедрённые часы, где JS их внедряет.
- **Ожидание решения игрока — итог, а не ошибка** (урок 5). Публичный разбор
  (`sk-rules` `resolve::api`: `resolve_command`, `resolve_command_with_pauses`,
  `resolve_commands`, `RulesEngine`) отдаёт `Outcome::Committed` или
  `Outcome::Pending { resolved, prompt }` (`sk-rules/src/outcome.rs`: кто
  решает, варианты, срок, продолжение), а ошибка `Halt` — только отказ или
  сбой. События `Pending` коммитятся так же: окно реакции — событие. Внутри
  `resolve/` остановка — `Interrupt` (`Flow`) с паузой, вложенный разбор —
  `api::resolve_command_inner`; проверки и помощники вне разбора — `Halt`
  (`Step`). Ответ на окно — новая команда; внутри она повторяет остановленную
  команду по стенограмме костей (`Continuation::Replay`).
- **Производное не хранится** (урок 2). `combatSpells`, `combatActions`,
  `characterSheet`, `inventoryLoad` героя в каноническом состоянии (память,
  снимки, накладка комнаты) — пустые слоты `null` на месте ключа JS: порядок
  ключей героя виден в ответах, поэтому ключ остаётся. Значения считает `sk-rules`
  `derived` из героя и каталога с памятью по отпечатку входов (непроизводные
  поля героя, редакция, правила дома, продолжение «Обессиливания»). Читать
  поле героя — только через `derived::read` (записанное значение как есть,
  пустой слот — вычисленное); наружу, где JS отдаёт героя целиком (проекция
  зрителя, `POST /api/campaigns`, `GET /api/heroes`, `CampaignRewound`,
  ответ ведущему `merchants/commands`, отчёт боевого стенда, крючки
  `journal` и `room`), — `materialize_player` / `materialized_state`; хеш
  подтверждения проекции — по героям в форме JS
  (`cutover_audit::compare_js_projection`).
  Писатели (нормализация, редьюсер) ставят слот `null`, а не значение;
  исключение — сырой герой, которого нормализация поменяла так, что вывод
  JS «на полпути» разошёлся бы с выводом из итога
  (`derived::settle_normalized`). Старые снимки и накладки с полями
  нормализация и `derived::strip_derived_fields` приводят к слотам.
- **Тестовые крючки — только под фичей `test-hooks`**: подкоманды `journal`,
  `session`, `room`, `audit`, `fixture` (входы контрактных тестов кодом
  сервера, `test/kit/fixtures.mjs`), кости `DND_TEST_DICE_RULES` и сбои
  `DND_COMMIT_FAULTS`. Вне `NODE_ENV=test` и временного хранилища
  `skazanie-*` сервер с ними не стартует. Выпускной бинарь и Docker собираются
  без фичи.
- **Корень данных** (`data/`, `prompts/`, `public/`, `dist/`) — `DND_DATA_DIR`,
  иначе каталог бинаря, иначе корень репозитория сборки
  (`sk_core::data_root`).
- **Отметка писателя storage.** Два сервера на одном хранилище не стартуют.
  Если в каталоге лежат файлы JS, а база пуста, запуск получает отказ с
  подсказкой `import-legacy`.
- **Статус механики — тип.** `sk_core::MechanicsSupport` (`verified`,
  `partial`, `heuristic`, `ruling-only`) — единственный словарь статусов
  карточек заклинаний, действий, предметов и листов NPC; сравнивать статус
  строкой нельзя. Встроенные каталоги разбирают статус строго при загрузке
  (`load_spell_cards`, `action()`, `item_catalog_from_entries`): опечатка —
  отказ с именем карточки. Карточка из состояния или команды разбирается
  мягко (`MechanicsSupport::of`): чужое значение — не исполнимое. Обработчики
  исполнения (`resolve::spell::Cast`, `resolve::combat_action::Act`,
  `MagicMissile`) принимают `sk_rules::executable::Executable`, который
  выдаёт только `Executable::admit` на границе команды — с прежними отказами
  `MECHANICS_NOT_VERIFIED` и `RULING_REQUIRED`. Новый обработчик карточки
  берёт `Executable`, а не `&Value`. Сводки каталогов —
  `spell_catalog_census`, `combat_action_catalog_census`, `item_catalog_census`.
- **Каталоги контента проверяются при старте** (урок 7). Каталог `data/`
  грузит его модуль: `LazyLock` с результатом разбора (`sk_core::content`),
  `check_…()` и разбор — функцией от строки для тестов на сломанных копиях.
  `skazanie-server` прогоняет все проверки до отметки писателя и приёма
  запросов (`content_check::verify_before_listen`), ошибка — отказ старта с
  файлом и записью. Новый каталог — в `content_check::catalogs()` и в описи
  `docs/rust-content-catalogs.md`. Ядро (сценарий, сюжет, Режиссёр без модели,
  правила, ходы NPC) не зависит от `sk-agents` и `sk-agents-base` ни прямо,
  ни транзитивно: сторож `sk-server/tests/crate_layers.rs`, исключений нет.
  Детерминированная часть роли — в ядре (мораль NPC — `sk_turns::morale`), а
  роль модели реализует трейт ядра у себя (`impl NpcController for
  NpcMoraleAgent` — в `sk-agents`); тестам ядра агенты — только
  `[dev-dependencies]`.
- **Быстродействие.** Мемо нормализации (`sk-rules` `normalize::fixed_point`)
  держится на том, что нормализация — чистая функция входа и режима
  хранения. Новое скрытое состояние в нормализаторе это ломает. Бюджеты
  горячего пути — `sk-server/tests/hot_path_budget.rs`, замер —
  `bench/hot-path.mjs`.
- **Ход не зависит от длины журнала** (урок 11). Журнал целиком не читается
  на горячем пути и при старте: история нужного типа — `get_events_of_types`,
  хвост за последним событием — `get_events_since_last`, префикс —
  `get_events_until` (`sk-store`). Время создания трасс хода помнит
  оглавление `turn-traces/<кампания>/trace-index.v1` (подсказка, не источник:
  потерялось — трассы разберутся заново). Проекция зрителя запоминается по
  SHA-256 входа (`viewer_projection::viewer_memo`) и держится на том, что она
  чистая функция `(state, user, actor_id)` — часы и случайность в неё не
  вносить. Сторож — `sk-server/tests/long_journal_budget.rs` (выделения не
  растут с длиной журнала), замер — `bench/long-journal.mjs`.
- **Нормализация на границе** (урок 4). Нормализованное состояние ходит
  типом `sk_rules::normalized::NormalizedState` (`Arc<Value>` и режим
  удержания, в котором оно нормализовано). Получить его можно нормализацией
  на границе (`normalize`, `normalize_owned`), из журнала (`from_loaded`:
  голова хранилища с `GameReducer` уже нормализована) и применением события
  (`applied`: ветка редьюсера без повторной нормализации входа, итог
  нормализуется один раз). Функция, которой нужен нормализованный вход,
  принимает `&NormalizedState` (или `StateIn`, если читает и сырое
  состояние, как JS до нормализации) и сама не нормализует. Памяти итогов
  больше нет; `assume_normalized` — только для эталона веток
  `sk-rules/tests/vitals.rs`, в коде не применять. Редьюсер **не замкнут** относительно
  нормализации (`sk-corpus closure`: 2275 из 30793 состояний, 37 типов
  событий), поэтому итог события нормализуется — по одному разу на событие.
  Рабочее представление остаётся `serde_json::Value`.
- **Версия схемы состояния** (урок 4). Снимок SQLite хранит
  `state_schema_version` (`sk_rules::schema::STATE_SCHEMA_VERSION`, сейчас 1).
  Снимок этой версии грузится без нормализации, после проверки формы
  (`schema::shape`, отказ `CORRUPT_EVENT_LOG` с кампанией и путём поля);
  снимок без версии или старой — цепочкой `schema::migrations` в памяти;
  новее поддерживаемой — отказ. Любая правка нормализации, меняющая итог, —
  новая версия и шаг миграции, иначе снимки прежней формы загрузятся как
  есть.
- **Быстродействие.** Бюджеты горячего пути —
  `sk-server/tests/hot_path_budget.rs`, замер — `bench/hot-path.mjs`
  (`--trace`: отрезки `normalize.full`, `state.copy`, `store.*`; `этап#n` —
  сколько раз этап прошёл за запрос).

## 3. Крейты

Крейт на слой; граф без циклов. Корень — `sk-core`: приведения JS — `js::*`,
`stringify`, корень данных. Опорные крейты:

| Крейт | Что |
| --- | --- |
| `sk-rules` | Rules Engine: `validateCommand`, `resolveCommand`, редьюсер, replay |
| `sk-store` | SQLite: журнал, аккаунты, комнаты, карты, перенос старого storage (`legacy.rs`) |
| `sk-projection` | что видит игрок |
| `sk-tactics` | права, свободное действие, прогноз боя, `cutover_audit` |
| `sk-turns`, `sk-orchestrator` | ход NPC, цикл `/api/narrate`, автономный Режиссёр |
| `sk-agents`, `sk-agents-base` | роли модели и их промпты |
| `sk-server` | HTTP, маршруты, CLI, тестовые крючки |
| `sk-corpus` | сверка с корпусом записей JS (не входит в сервер) |

Остальные крейты повторяют модули `server/*.mjs` по смыслу имени; какой
JS-файл переносит модуль, сказано в его `//!`-шапке (файл может лежать уже в
`archive/js-server/`).

## 4. Команды

Из каталога `rust/`, если не сказано иное. **Только `--release`**: на машине
владельца отладочные тестовые exe блокирует Smart App Control.

```bash
cargo build --release --workspace --all-targets --locked
cargo test --release -p sk-<крейт> --no-fail-fast       # точечно, как node --test
cargo run --release -p sk-corpus -- reducer ../tmp/corpus-v2
cargo run --release -p sk-corpus -- resolve ../tmp/corpus-v2 all
cargo run --release -p sk-corpus -- closure ../tmp/corpus-v2  # где итог события — не неподвижная точка нормализации
cargo build --release -p sk-server --features test-hooks --bin skazanie-server
```

Из корня репозитория:

```bash
pnpm rust:play                      # сыграть: сервер на 8788, хранилище tmp/rust-play/storage
pnpm rust:play -- --offline         # то же без модели
pnpm test:contract                  # контракт HTTP против Rust; нужен SKAZANIE_RUST_SERVER_BIN
node rust/crates/sk-server/bench/hot-path.mjs --impl rust      # замер горячего пути
node rust/crates/sk-server/bench/long-journal.mjs …            # горячий путь на длинном журнале
node eval/combat-http-soak.mjs      # бои через HTTP по темам бестиария; код 1 — аномалии
node eval/astohan-seeds.mjs --seeds 2-3   # Асстохан ботом без модели
```

- Ночной CI (`.github/workflows/rust-nightly.yml`, с ветки по умолчанию или
  кнопкой Run workflow): бои через HTTP и Асстохан без модели на сидах 2–3. Образ `Dockerfile.rust` собирается и отвечает на
  `/api/health` в задаче `docker` workflow `rust.yml`.

- `SKAZANIE_RUST_SERVER_BIN` — бинарь, собранный с `--features test-hooks`.
- Перенос старого хранилища:
  `skazanie-server import-legacy --from <storage JS> --to <новое> --dry-run`
  (справка — `--help`). Импорт делается только с копии: настоящее `storage/`
  не читать и не копировать без владельца. После импорта —
  `skazanie-server audit-storage --storage <каталог>` (только чтение; 0 —
  чисто, 1 — расхождения, 3 — отказ: нет базы или на хранилище работает сервер).
- Каталоги контента: `skazanie-server check-content [--data-dir <корень>]`
  (0 — чисто, 1 — ошибки) — та же проверка, что при старте; после правки
  `data/*.json`, которые читает сервер.
- Docker: `Dockerfile.rust`, `compose.rust.yaml` (порт 8788, свой том) —
  `docs/rust-docker.md`. Docker поднимает только владелец.
- Эталоны `rust/crates/*/fixtures` заморожены (§1); их генераторы — в
  `archive/js-server/rust/`.

## 5. Проверка перед слиянием

| Изменение | Что прогнать |
| --- | --- |
| крейт | `cargo test --release -p <крейт>`; сборка без предупреждений |
| правило, редьюсер, нормализация | корпус: вывод `reducer` и `resolve … all` совпадает с последней сверкой ветки переноса — ни одного нового расхождения |
| маршрут, проекция, права | контракт (`pnpm test:contract`) с бинарём `test-hooks` |
| горячий путь | `hot_path_budget` отдельно от остального: под нагрузкой он краснеет по времени |

Известные расхождения корпуса v2 (2026-10-31, `claude/rust-rewrite` после
`rs/fix-rules`) — ни одно не ошибка переноса:

- `resolve … all` — 73 записи из 8981:
  - 11 — пробелы записи корпуса: `MakeAbilityCheck` 7, `AdvanceScene` 3,
    `UseCombatAction` 1;
  - 27 — правила JS новее корпуса: `RecordWorldFact` 12, `ImportCharacter`
    13, `RecordRumor` 1, `RecordNpcBelief` 1 (проверка онтологии #189,
    обязательный `phbCreation` #190);
  - 35 — `CalmBeast`: `BeastSoothingResolved.payload.actor_id` теперь зверь,
    а корпус записан JS до исправления (`rs/fix-rules`).
- `reducer` — 1 из 6831: `corpus-14232.jsonl:4`, исправленный
  `NpcRelationshipAdjusted` сразу пишет `relationship_tiers` (`rs/fix-saves`).

Список выше устарел: на 1 декабря 2026 `resolve … all` даёт 230 (база
ветки `claude/astohan-next` — 198; 12 `CastSpell` — карточки пяти заклинаний
задачи 3.3; 1 `ChooseDialogueOption` — развилка Ломара; 4 `AttackNpc` и 15
`AdvanceScene` — мирные лица и хранители улик, решения Р11 и Р14). Разбор по деревьям и неразобранный остаток — в
`docs/rust-port-js-findings.md`, «Сверка с корпусом v2 на 29 ноября 2026».
На 9 декабря 2026 — 276: к 230 `main` волна карт добавила 46 (`AdvanceScene`
44, `RebuildLocationMap` 2), первое отличие каждой — клетки, карта или точка
входа сцены (там же, «Эталоны, отставшие от волны карт»).
Корпус лежит вне git (`tmp/corpus-v2`); сравнивать с прогоном базы ветки.

Новое расхождение — ошибка, пока не доказано обратное. Правка Rust, которая
меняет применение старых событий редьюсером, без решения владельца не
делается: откатить и записать в P1 `docs/rust-port-js-findings.md`.

## 6. Безопасность запусков

- Тестовый сервер — всегда с явным `AGENT_PORT` (не 8787) и временным
  `DND_STORAGE_DIR`. После прогона порт 8787 должен быть свободен от наших
  процессов.
- Бинарь сервера не запускать из тестовых скриптов без `timeout`.
- Ключ модели проверяется только на наличие; `--live` и `--judge` прогоны —
  по просьбе владельца.
- `target/` worktree после слияния его ветки удалять: сборки занимают
  десятки гигабайт.
