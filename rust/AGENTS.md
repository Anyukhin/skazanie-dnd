# Правила работы с Rust-сервером

Дополняет [правила проекта](../AGENTS.md). Сначала прочитай нужный раздел
[описания сервера](README.md) — запрос §3, данные §5, быстродействие §8.

## 1. Источник истины и эталоны

Расхождения с эталонами `rust/crates/*/fixtures/` и корпусом `tmp/corpus-v2`
разбирай по записям. При намеренном изменении поведения обнови только
затронутые эталоны данными вместе с Rust-кодом. Причину запиши в
[журнале расхождений](../docs/rust-port-js-findings.md).

При сбое `fixture_matches_working_tree` сверь изменённые зависимости
по [инструкции для эталона заклинаний](../docs/game-checks.md#эталон-приёмки-заклинаний).

## 2. Устройство сервера

### Команда и результат

- Сохраняй порядок таблицы маршрутов `sk-server`, включая переход к
  следующему обработчику и различия 404/405. Игровое ядро работает на одном
  потоке `LocalSet`. Не удерживай заём `RefCell` через `await`.
  `spawn_blocking` оставь для scrypt, больших файлов и внешних процессов.
- Используй `sk-dice` и предусмотренные модулем часы. Сохраняй порядок бросков.
- Разбор в `sk-rules` возвращает `Outcome::Committed` или `Outcome::Pending`.
  При ожидании реакции запиши уже полученные события, включая окно, и верни
  `Prompt` с участником, вариантами, сроком и продолжением. Ответ игрока —
  новая команда. `Continuation::Replay` использует стенограмму костей.
  `Halt` означает отказ или сбой. Для паузы внутри разбора используй
  `Interrupt`. Другие ожидания описаны в [outcome.rs](crates/sk-rules/src/outcome.rs).
- Вызывай `EventStore` синхронно на потоке ядра. Сохраняй порядок коммитов
  и подтверждений проекции, рассылай SSE после коммита. Конфликты решает
  `sk-store` через `expected_state_version` и уникальный ключ идемпотентности.
- Комната — проекция журнала плюс `room_overlays`. Увеличивай версию в одной
  транзакции SQLite с записью изменений. Карты сохраняй по хешу.

### Состояние, снимки и replay

- Передавай `&NormalizedState`, а для функций с поддержкой сырого входа —
  `StateIn`. Нормализуй на границе (`normalize`, `normalize_owned`, `from_loaded`)
  с учётом режима удержания, затем один раз на событие в `applied`.
  `assume_normalized` разрешён только в эталонном тесте `vitals.rs`.
- Текущий снимок проходит `schema::shape` без нормализации, старый или
  без версии — миграции в памяти. Более новая версия отклоняется. Если
  нормализация меняет уже нормализованное состояние, подними `STATE_SCHEMA_VERSION`
  и добавь шаг в [schema::migrations](crates/sk-rules/src/schema/).
  Проверь оба снимка и полный replay. Схема событий версионируется отдельно.
- `combatSpells`, `combatActions`, `characterSheet` и `inventoryLoad` в герое
  хранятся как `null` с сохранением места ключа. Читай через `derived::read`,
  на выходе с полным героем вызывай `materialize_player` или `materialized_state`.
  Учитывай это и при хешировании проекции. Для старых полей и исключений
  нормализации см. [derived.rs](crates/sk-rules/src/derived.rs),
  `strip_derived_fields` и `settle_normalized`.

### Контент, модель и быстродействие

- Статусы задаёт `sk_core::MechanicsSupport`. В каталоге разбирай их строго,
  в сохранении и команде — через `MechanicsSupport::of`. На границе команды
  вызови `Executable::admit`, новому обработчику карточки передавай `Executable`.
  Сохраняй отказы `MECHANICS_NOT_VERIFIED` и `RULING_REQUIRED`.
- Новый каталог проверяй до запуска сервера. В модуле нужны разбор строки,
  тесты на повреждённых копиях, `LazyLock` с результатом и функция `check_…`.
  Зарегистрируй проверку в `content_check::catalogs()` и [описи каталогов](../docs/rust-content-catalogs.md).
  При ошибке укажи файл и запись. Для чтения с диска `sk_core::data_root`
  выбирает `DND_DATA_DIR`, каталог бинаря с `data/` или корень дерева сборки.
- Ядро не зависит от `sk-agents` и `sk-agents-base` даже транзитивно.
  Определяй трейт в ядре, реализацию модели — в `sk-agents`, подключение —
  в `sk-orchestrator` или `sk-server`. Для тестов ядра допустимы
  `[dev-dependencies]`. Проверь `sk-server/tests/crate_layers.rs` и
  `sk-server/tests/server_guards.rs`.
- При старте и на каждом ходу читай только нужную часть журнала через
  `get_events_of_types`, `get_events_since_last` или `get_events_until`.
  Нормализация и проекция должны быть чистыми функциями. Кэш проекции
  зависит только от `(state, user, actor_id)`.

## 3. Крейты

См. [карту крейтов](README.md) §4. В `//!` ищи прежнее имя модуля JS.
Например, `npc-social.mjs` соответствует `sk-social/src/npc_social.rs`.

## 4. Команды

Cargo запускай из `rust/` с `--release`, Node и pnpm — из корня.

```sh
cargo build --release --workspace --all-targets --locked
cargo test --release --locked -p sk-rules --test dice_pause
cargo test --release --locked -p sk-rules --no-fail-fast
```

**HTTP-контракт.** Собери текущую версию сервера с `test-hooks` из `rust/`.

```sh
cargo build --release --locked -p sk-server --features test-hooks --bin skazanie-server
```

Из корня в PowerShell задай путь к бинарю. В Linux укажи его без `.exe`.

```powershell
$env:SKAZANIE_RUST_SERVER_BIN = (Resolve-Path 'rust/target/release/skazanie-server.exe').Path
node --test test/roll-binding.test.mjs
pnpm test:contract
```

Для точечной проверки запусти только нужный файл. `pnpm dev` и `pnpm rust:play`
могут перезаписать тот же бинарь без `test-hooks`. Разделяй сборки или
пересобери контрактный бинарь после ручного запуска.

**CLI из корня.** Укажи путь к бинарю. Каталоги проверяет
`skazanie-server check-content --data-dir .`, журнал остановленного тестового
хранилища — `skazanie-server audit-storage --storage <каталог>` (0 — успех,
1 — блокеры, 2 — неверные аргументы, 3 — отказ). Для переноса действуют
§9 корневых правил и [инструкция](../docs/rust-docker.md). Используй только
согласованную копию, начиная с `import-legacy --dry-run`.

Для массовых боёв и Асстохана с `test-hooks` используй команды
[ночного задания](../.github/workflows/rust-nightly.yml).

## 5. Проверка перед слиянием

| Что затронуто | Что проверить |
| --- | --- |
| Крейт | `cargo test --release --locked -p <крейт>` и сборка без предупреждений |
| Маршрут, проекция, права | `pnpm test:contract` с актуальным бинарём по §4 |
| Горячий путь | Запусти `sk-server/tests/hot_path_budget.rs` отдельно без параллельной нагрузки и `sk-server/tests/long_journal_budget.rs`. Замеры — [README](README.md) §8 |
| Правило, редьюсер, нормализация | Регрессионный тест и сверка `reducer` и `resolve` с базой ветки по одному и тому же корпусу |

Корпус `tmp/corpus-v2` хранится вне Git. Если он доступен, из `rust/` выполни

```sh
cargo run --release --locked -p sk-corpus -- reducer ../tmp/corpus-v2
cargo run --release --locked -p sk-corpus -- resolve ../tmp/corpus-v2 all
```

Код 0 означает завершение расчёта. Сравни отчёты по записям и разбери
все новые расхождения. Если меняется применение старых событий, оставь
прежнее поведение до решения владельца и запиши проблему в P1 журнала
расхождений. Исторические причины и сверки после изменения карт —
в [журнале](../docs/rust-port-js-findings.md), включая раздел «Эталоны,
отставшие от волны карт». Для новой ветки измерь её собственную базу.

Если нет корпуса или базы сравнения, выполни доступные тесты и отметь
непроведённую сверку. Обычный запуск `sk-rules/tests/replay_corpus.rs`
проверяет синтетику, внешние потоки требуют `SK_CORPUS` и `--ignored`.

## 6. Безопасность запусков

- Используй `test/kit/` для HTTP или `sk-server/tests/kit/` для Rust.
  Тестовому серверу задай свободный `AGENT_PORT` вне 8787, временный
  `DND_STORAGE_DIR`, тайм-аут и остановку при завершении.
- `test-hooks` включает подкоманды `journal`, `session`, `room`, `audit`,
  `fixture`. Непустые `DND_TEST_DICE_RULES`, `DND_COMMIT_FAULTS` или
  `PLAYTEST_DICE_SEED` требуют этой сборки, `NODE_ENV=test` и каталога
  `skazanie-*` непосредственно в системной временной папке. Выпускной
  бинарь и Docker собирай без `test-hooks`.
- После слияния очищай только свой `target/` во временном worktree,
  проверив путь и убедившись, что каталог никто больше не использует.
