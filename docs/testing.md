# Как писать тесты

Тесты — встроенный `node:test`, файлы `test/*.test.mjs`. Общий набор помощников —
`test/kit/` (точка входа `test/kit/index.mjs`). Набор лежит в подкаталоге, поэтому
`tools/run-test-suite.mjs` его как тесты не запускает; самопроверка набора —
`test/test-kit.test.mjs`.

Запускать точечно: `node --test test/<файл>.test.mjs`. Полный корпус гоняет CI.

С 2026-11-27 сервер один — Rust (`skazanie-server`), JS-сервер в
`archive/js-server/`. Новая механика тестируется в крейтах
(`cargo test --release -p sk-<крейт>`, `rust/AGENTS.md` §4–5).
`pnpm test` — модульный корпус без сервера: клиент, замороженная
JS-библиотека `server/` (`server/README.md`), инструменты. HTTP-тесты —
контрактные, против бинаря: `pnpm test:contract`.

Стенд Асстохана запускает бинарь с `test-hooks` на свободном порту.
Команды игроков идут живым HTTP, тактика на их проекции и входы стенда —
через `fixture`. Итоги боя считаются по журналу. Штатный `audit`
проверяет загрузку снимка, полный replay и проекцию комнаты.

## Полная проверка дерева: `pnpm check:fast`

`tools/fast-check.mjs` гоняет то же, что по очереди делают `cargo test
--workspace`, корпус, `pnpm test:contract`, `pnpm test` и `pnpm build`, но
одновременно. Ни один тест при этом не пропускается.

1. **Сборка** — по очереди (cargo держит замок `target`): бинарь сервера с
   `test-hooks`, `sk-corpus`, все тестовые exe (`cargo test --no-run`). Бинарь
   сервера и `sk-corpus` копируются в каталог журналов под своим именем и после
   прогона удаляются.
2. **Параллельно**: тестовые exe Rust пулом (долгие — первыми, по замеру
   прошлого прогона из `rust-timings.json`), доктесты, контракт HTTP, модульные
   тесты клиента, `tsc` и `vite build`, корпус (`resolve … all` и `reducer`).
3. **Бюджеты времени — по одному, на свободной машине**: `hot_path_budget`,
   `perf_budget`, `long_journal_budget`, `tactical-map-budget`. В пул они не
   попадают никогда.

Тестовый exe, упавший в пуле, перезапускается в одиночку; красным считается
только упавшее оба раза, оба итога печатаются в сводке.

```bash
pnpm check:fast                                   # всё, числа потоков — от числа ядер
pnpm check:fast -- --skip corpus,client-build     # этапы: rust, doctests, contract,
                                                  # client-tests, client-build, corpus, budgets
pnpm check:fast -- --known-red "sk-orchestrator o1,sk-server c6_golden,contract" \
                   --corpus-expect resolve=73,reducer=1
```

| Параметр | Что задаёт | По умолчанию |
| --- | --- | --- |
| `--root` | корень проверяемого дерева | каталог репозитория скрипта |
| `--out`, `--tag` | каталог журналов `<out>/<tag>/` и имя прогона | `tmp/fast-check/`, время запуска |
| `--pool` | сколько тестовых exe Rust идёт разом | 3/8 ядер, от 2 до 8 |
| `--contract` | потоки контракта | как у `pnpm test:contract` |
| `--client` | потоки тестов клиента | четверть ядер, от 2 до 8 |
| `--jobs` | `--jobs` для cargo | решает cargo |
| `--corpus` | каталог корпуса | `tmp/corpus-v2`; нет каталога — этап пропущен с пометкой |
| `--corpus-expect` | ожидаемые числа расхождений (`rust/AGENTS.md` §5) | не сверяются |
| `--corpus-split` | на сколько процессов делится `resolve … all` (типы команд — группами, отчёт склеивается в порядке `all`); 1 — одним процессом | четверть ядер, от 1 до 4 |
| `--known-red` | красное и без этой правки (`крейт цель` или этап: `contract`, `client-tests`, `tsc`, `vite`, `corpus`, `doctests`): на код выхода не влияет, в одиночку не повторяется, позеленевшие цели названы отдельно | пусто |
| `--test-timeout` | предел одного exe или этапа, минут | 60 |
| `--keep` | не удалять копии бинарей | удаляются |

Итог — сводка в консоли и `summary.json` (счётчики `passed/failed/ignored` по
каждой цели Rust, счётчики `tests/pass/fail` контракта и клиента, красное);
код выхода 0 — нового красного нет. cargo и MinGW берутся из `PATH`,
`CARGO_TARGET_DIR` уважается; ключ модели гасится для всех этапов.

Числа потоков отдельных команд тоже считаются от ядер
(`test/kit/concurrency.mjs`): контракт — треть ядер, от 2 до 6
(`SKAZANIE_CONTRACT_CONCURRENCY`), модульный корпус — четверть ядер, от 4 до 8
(`SKAZANIE_TEST_CONCURRENCY`). Четыре ядра раннера CI дают прежние 2 и 4.
Замер на 16 ядрах: контракт — 467 с на двух потоках, 209–240 с на пяти, 191 с
на восьми (упирается в процессор, не в очередь); модульный корпус — 141 с и
на четырёх, и на восьми: его конец определяет один файл
(`small-tactical-maps`, 127 с).
Потоки не делят ни порты, ни каталоги: каждый `startTestServer` берёт
свободный порт у ОС и своё временное хранилище.

## Какой уровень выбрать

| Что проверяем | Уровень | Помощники |
| --- | --- | --- |
| правило, событие, reducer, replay | движок, без HTTP | `test/kit/engine.mjs`, `test/kit/dice.mjs` |
| права, видимость, маршрут, restart процесса | HTTP, бинарь `skazanie-server` с `test-hooks` | `test/kit/http.mjs`, входы — `test/kit/fixtures.mjs` |
| роль модели (рассказчик, режиссёр, …) | модуль с внедрённым клиентом | `scriptedLlm` из `test/kit/llm.mjs` |
| весь путь через `llm-client` и учёт расхода | HTTP + локальный провайдер | `startFakeProvider` + `startTestServer` |

Механику сначала закрывают на уровне движка — в Rust это тест крейта
(`sk-rules` и др.); JS-уровень ниже держит только замороженную библиотеку. Он
быстрее на порядки и детерминирован. HTTP-тест добавляют для того, что видно только через сервер:
членство и владелец героя, проекция для игрока, идемпотентность маршрута,
перезапуск процесса. По AGENTS.md §6 у новой механики проверены успех, отказ,
права, идемпотентность и replay.

## Уровень движка

```js
import { resolveCommand } from '../server/rules-engine.mjs'
import { dice } from './kit/dice.mjs'
import { applyAll, assertReplayMatches, commitEvents, createCampaignStore } from './kit/engine.mjs'

test('удар снимает хиты и переживает replay', async (t) => {
  const store = await createCampaignStore(t, 'HIT', initialState())   // временный каталог, удаляется сам
  const before = (await store.load('HIT')).state
  const result = resolveCommand(command, before, { diceService: dice([15, 4], { prefix: 'hit-roll' }) })
  await commitEvents(store, 'HIT', result.events)
  await assertReplayMatches(store, 'HIT', { expected: applyAll(before, result.events) })
})
```

- `dice(values, { prefix, now })` — броски строго по списку; лишний бросок или
  значение вне грани — `RangeError`, а не тихая подстановка. Ещё есть `maxDice`,
  `minDice`, `fixedDice(n)`, `diceThen(values, fallback)`.
- `createTestStore(t, options)` — журнал с reducer и нормализацией сервера;
  `normalize: false` — без `normalizeState`; прочие опции уходят в `FileEventStore`.
- `createEngine(values)` — `RulesEngine` с костями из набора.
- `assertReplayMatches` повторяет поток с нуля в новом экземпляре журнала (без
  снимков и кэша головы) и сравнивает с головой; `reopenStore` — тот же каталог
  «после перезапуска».

## HTTP-уровень

```js
import { addPlayer, createCampaign, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'

test('игрок не ходит чужим героем, ход переживает restart', async (t) => {
  const server = await startTestServer(t)                      // свободный порт, временное хранилище
  const { client: gm } = await setupAdmin(server)
  await createCampaign(gm, { code: 'MOVE', state: campaignState() })   // готовое состояние — только админ
  const { client: player } = await addPlayer(server, gm, 'MOVE', { heroIds: ['hero-2'] })
  assert.equal((await sendCommand(player, 'MOVE', 'foreign', moveCommand('hero-1'))).status, 403)
  await server.restart()                                       // то же хранилище, новый процесс
  assert.equal((await player.get('/api/rooms/MOVE')).status, 200)
})
```

- `startTestServer(t, { impl, env, dice, faults, setupToken, storagePrefix, storageDir, preload, args })`
  возвращает `{ impl, baseUrl, port, storageDir, setupToken, restart, stop, start,
  waitForExit, running, output, child }`. Остановка и удаление хранилища — в
  `t.after`. `stop()` + `start()` — окно, чтобы прочитать или испортить журнал
  (`readJournal`, `corruptCampaign`, `appendJournal`). `restart(overrides)` и
  `start(overrides)` принимают `{ dice, faults, env }` для следующих запусков
  (`null` снимает крючок); `waitForExit()` дожидается выхода процесса после
  сбоя `exit-*` и возвращает код, `running()` — жив ли процесс. Остановка
  штатная (SIGTERM): не завершился за 5 с — процесс добивается SIGKILL, а
  `stop()`/`restart()`/уборка в `t.after` отклоняются, то есть тест падает.
- Порт меняется на каждом запуске: клиенты кита читают `server.baseUrl` при
  каждом запросе, а сохранённый до `restart()` адрес устаревает. Сессии хранит
  storage — после перезапуска повторный вход не нужен. `server.child` после
  `restart()` — новый процесс, слушатель `exit` вешать заново.
- Клиент `createClient(server)` хранит свою cookie-сессию и переживает restart:
  `get/post/patch/put/delete` возвращают `{ status, body, text, headers, cookie }`,
  `fetch(path)` — сырой `Response` (файлы, SSE). Опция `idempotencyKey` ставит
  заголовок `X-Idempotency-Key`.
- `setupAdmin`, `registerUser`, `login`, `createCampaign`, `addPlayer`
  (приглашение → регистрация → вход по ссылке), `sendCommand`, `expectStatus`.
- Сервер — дочерний процесс бинаря; каждый запуск стоит ~0,5–1 с, и лишние
  HTTP-тесты заметно удлиняют корпус.

### Детерминированные кости и сбои на сервере — данными

Сервер бросает настоящими костями. Где исход важен, тест передаёт правила
костей **данными** — объектом или путём к `test/fixtures/<имя>.dice.json`:

```js
const server = await startTestServer(t, {
  dice: 'test/fixtures/mvp-player-cycle.dice.json',
  // или: dice: { rules: [{ actor: '^hero-1$', purpose: '^attack$', sides: 20, values: [18, 3], value: 'max' }] },
  faults: { commit: [{ idempotency_key: 'crash-key', mode: 'exit-before' }] },
  storagePrefix: 'skazanie-roll-reservation-',   // крючки работают только в skazanie-* во временном каталоге
})
```

Формат описывает и проверяет `test/kit/hooks-format.mjs`; набор кладёт JSON в
`DND_TEST_DICE_RULES` и `DND_COMMIT_FAULTS`, сервер читает их в
`rust/crates/sk-server/src/test_hooks.rs` (только сборка с `--features test-hooks`).

- Кости `skazanie.test-dice/1`: `rules` — по порядку, побеждает первое
  подходящее. Правило: `actor` и `purpose` — шаблоны (подмножество Rust
  `regex`, совместимое с JS `RegExp`, без lookaround и обратных ссылок; `''` — бросок без
  актора), `sides` — только кости с этим числом граней, `values` — очередь
  значений, `value` — число (прижимается к грани), `"max"` или `"min"`.
  `unmatched: "error"` превращает кость без правила в отказ; по умолчанию она
  настоящая. Назначения бросков — `purpose` сервера (`initiative`, `attack`,
  `death_saving_throw`, `free_roll`, …).
- Сбои `skazanie.test-faults/1`: `commit` — по `idempotency_key`, режим `throw`
  (отказ до записи журнала), `exit-before` (выход 70 до записи), `exit-after`
  (журнал записан, выход 71 до ответа); `projection_ack` — отказ подтверждения
  проекции кампании `campaign` на версии `version`. Каждый сбой срабатывает
  один раз за жизнь процесса.
- Крючки принимаются только при `NODE_ENV=test` и хранилище `skazanie-*` прямо
  в системном временном каталоге, иначе сервер не стартует. Из окружения
  запуска они не наследуются; через `env` их передать нельзя — только `dice`
  и `faults`.

Прежние предзагрузки `test/fixtures/*-deterministic-dice.mjs` через `preload`
работали только у JS-сервера (архив); новый тест их не заводит.

### Журнал глазами теста

Тест не открывает `<storage>/engine/...` сам: раскладка хранилища — деталь
сервера, журнал лежит в SQLite. Помощники `test/kit/journal.mjs`:

```js
const journal = await readJournal(server, 'CODE')          // { state, state_version, current_state_version,
                                                            //   commits, events, pending_projection,
                                                            //   projection_checkpoint: { version, hash } }
await readJournal(server, 'CODE', { atVersion: 3, useSnapshots: false })   // состояние на версии, повтором с нуля
await server.stop()
await corruptCampaign(server, 'CODE', 'tail')               // потерять последний коммит → EVENT_LOG_TAIL_MISSING
await corruptCampaign(server, 'CODE', 'seed')               // потерять seed-снимок v0 → SEED_SNAPSHOT_MISSING
await appendJournal(server, 'CODE', { idempotency_key: 'k', events: [/* … */] })   // коммит мимо сервера
await server.start()
```

`commits[]` — `{ idempotency_key, command_id, state_version_before,
state_version_after, events }`. `readJournal` повреждённой кампании отказывает
той же ошибкой `CAMPAIGN_RECOVERY_REQUIRED`, что и сервер. `corruptCampaign`
требует остановленного сервера. Помощники зовут подкоманду
`skazanie-server journal` (контракт описан в шапке `test/kit/journal.mjs`).

### Комната и аудит хранилища глазами теста

Комната — проекция журнала плюс накладка в SQLite. Помощники
`test/kit/rooms.mjs`:

```js
const room = await readRoom(server, 'CODE')            // { version, state, updatedAt } или null
await writeRoom(server, 'CODE', { ...room.state, … })  // дрейф комнаты мимо сервера (журнал не тронут)
await server.stop()
const report = await auditStorage(server)              // blockers, warnings, campaigns
```

`writeRoom` нужен тестам сверки проекции (SEC-02): сервер обязан найти и
исправить расхождение комнаты с журналом. Версия комнаты после записи не
гарантируется — сравнивается результат `readRoom`. `auditStorage` — аудит `sk_tactics::cutover_audit` плюс сверка накладки с головой
журнала (`PROJECTION_DIVERGENCE`, `PROJECTION_VERSION_DIVERGENCE`,
`ROOM_PROJECTION_MISSING`). Подкоманды бинаря — `skazanie-server room` и
`skazanie-server audit` (контракт в шапке `test/kit/rooms.mjs`).

### Сессия глазами теста

Истечение сессии события не присылает, а сессии лежат в SQLite. Помощник
`test/kit/sessions.mjs`:

```js
await expireSession(server, cookie)   // cookie `skazanie_session=…`: срок этой сессии — миг назад
```

Он зовёт подкоманду `skazanie-server session --expire`
(токен — через stdin; контракт в шапке `test/kit/sessions.mjs`).

### Контрактные тесты против Rust-сервера

Сервер — бинарь из `SKAZANIE_RUST_SERVER_BIN` (абсолютный путь или от корня
репозитория). Без бинаря набор отказывает сообщением «Режим rust не готов»;
`SKAZANIE_SERVER_IMPL=js` — отказ со ссылкой на архив. Бинарь запускает
только `spawnRust` набора с тем же `isolatedServerEnv`; сторож —
`test/test-network-isolation.test.mjs`.

Контрактный тест: сервер — только `startTestServer`, без своего `spawn`, без
`preload` и `args`; кости и сбои — `dice`/`faults`; журнал — помощники выше;
никакого чтения файлов `storage/` и **никакого импорта `server/`** — ни прямо,
ни через набор (`test/kit/index.mjs` поэтому не реэкспортирует `dice.mjs` и
`engine.mjs`). Входы — карту с дверью, предмет каталога, бой стенда, сцену
сценария, план из команд — готовит `test/kit/fixtures.mjs`: те же функции под
именами JS, но async и кодом Rust (подкоманда `skazanie-server fixture`,
`rust/crates/sk-server/src/test_hooks/fixture_cli.rs`). Так вход строит тот же
код, что его исполняет. Нужной функции нет — её добавляют в `fixture_cli.rs` и
в `fixtures.mjs`, а не пишут замену на JS. Проверка JS-модуля в процессе, без
сервера, — тест библиотеки: отдельный файл `test/<имя>-library.test.mjs` вне
списка контракта. Такие файлы вносятся в
`test/contract-rust.list`; общий корпус `pnpm test` их не запускает:

```bash
(cd rust && cargo build --release -p sk-server --features test-hooks)   # крючки, подкоманды journal, session, room, fixture
SKAZANIE_RUST_SERVER_BIN=rust/target/release/skazanie-server pnpm test:contract
```

Бинарь без фичи `test-hooks` с заданными `dice`/`faults` не стартует, а
`journal` и `session` у него нет: боевая сборка крючков не содержит.

### Перевод прежнего HTTP-теста на кит

Правило перевода: число проверок не меньше, каждая прежняя — на месте и с тем
же смыслом; файл зелёный до и после, затем зелёный
`test/test-network-isolation.test.mjs`. В `contract-rust.list` файл вносит
задача переноса маршрутов, когда Rust на нём зелёный.

| Было | Стало |
| --- | --- |
| свой `spawn` `server/index.mjs`, `freePort`, `mkdtemp`, ожидание health, `stopServer`, `rmSync` | `startTestServer(t, { … })` |
| `ADMIN_SETUP_TOKEN`; `ROUTERAI_API_KEY: ''`, `COOKIE_SECURE`, `AGENT_HOST`, `NODE_ENV`, `GAME_ENGINE_MODE` | `setupToken`; остальное ставит набор (последнюю сервер не читает) |
| прочие переменные сервера | `env: { … }` (кроме `DND_STORAGE_DIR` и `AGENT_PORT`) |
| свой HTTP-двойник провайдера | `startFakeProvider(t, handler)`, `env: provider.env` |
| `request(baseUrl, …)` + `sessionCookie(res)` | клиент на роль `createClient(server)`; чужая cookie — `request(path, { cookie })`, `cookie: null` — без неё. Ответ без `.response`, `body` — `null` для не-JSON |
| `logs`, `child.exitCode == null` | `server.output()`, `server.running()` |
| `--import …-deterministic-dice.mjs`, `fail-commit-once.mjs`, `fail-projection-ack-once.mjs` | `dice`, `faults: { commit, projection_ack }` (сбой снова взведён после `restart()`; снять — `start({ faults: null })`) |
| `FileEventStore` + `load`/`replay`, `getByIdempotencyKey`, обход `engine/campaigns/*/events` | `readJournal(server, code)` и его `commits` |
| `store.commit` мимо сервера, `rmSync` хвоста или seed | `appendJournal`; `stop()` → `corruptCampaign(server, code, 'tail' \| 'seed')` |

Хелпер `request` с трассой или особыми заголовками можно оставить, передавая
`server.baseUrl` при каждом вызове (образец — `mvp-player-cycle-api`).

Прямого чтения файлов хранилища в контрактных тестах больше нет: комнаты,
отметка проекции и аудит — помощники выше, членство — штатным приглашением
(`addPlayer`). Исключение — трассы ходов `storage/turn-traces/<КОД>/<ход>.json`
(`command-retry-intent-api`): их раскладку Rust сохранил файловой
(`FileTraceStore`, `rust/crates/sk-server/src/orchestration.rs`), поэтому
тест правит этот файл.

Проверки текста `server/index.mjs` (`JS-only`) ушли в архив вместе с ним.

## Модель

Модуль получает клиент модели внедрением (`llmClient`): в Rust клиент
собирается в `main.rs` и приходит в `AppState` уже в учёте расхода
(`rust/AGENTS.md` §2). Для замороженных JS-модулей — `scriptedLlm`:

```js
const llm = scriptedLlm([{ narration: 'Дверь поддаётся.' }, new Error('timeout')])
const narrator = new Narrator({ llmClient: llm })
// …
assert.equal(llm.calls.length, 1)            // лишний вызов модели — ошибка теста
```

- `scriptedLlm(responses, { fallback })` — ответы по очереди: значение, `Error`
  (отказ) или функция `(input, options, n)`. Очередь кончилась без `fallback` —
  вызов падает с `LLM_UNEXPECTED_CALL`.
- `forbiddenLlm()` — для путей, где модели быть не должно (горячий путь хода).
- `startFakeProvider(t, handler)` — локальный провайдер в протоколе RouterAI
  (`/chat/completions`, `/images`); `chatCompletion(content)` строит ответ.
  Подключение: `startTestServer(t, { env: provider.env })`.

## Сторожа

| Сторож | Что держит |
| --- | --- |
| `test/test-network-isolation.test.mjs` | ни один запуск сервера не уходит в сеть: ключ пуст или есть локальный `ROUTERAI_BASE_URL`; бинарь запускается только набором, его `isolatedServerEnv` проверяется исполнением |
| `test/test-kit.test.mjs` | помощники набора работают как описано |
| `test/contract-purity.test.mjs` | ни один тест из `contract-rust.list` не импортирует `server/` и архив JS — ни сам, ни через набор |
| `sk-server/tests/crate_layers.rs` | ядро не зависит от слоя агентов |
| `sk-narration-base` `prompt_descriptors` | привязки промптов |
| `test/test-suite-runner.test.mjs` | порядок и изоляция запуска корпуса |

Инварианты продукта и их тесты — таблица в AGENTS.md §5.

## Правила

- Тест не ходит в интернет. Ключ провайдера в тесте — только вместе с
  локальным адресом; набор это проверяет сам и бросает исключение.
- Случайность — только через внедрённый `DiceService` (на сервере — правила
  `dice` данными).
- Хранилище — временный каталог; `storage/` и `data/` тесты не трогают.
- Лимит времени HTTP-теста — `runnerTimeout(ms)` из
  `test/shared-runner-timeout.mjs`: на общем раннере CI он втрое больше.
