// Полная проверка дерева параллельно: те же тесты и сборки, что идут по
// очереди (`cargo test --workspace`, корпус, `pnpm test:contract`, `pnpm test`,
// `pnpm build`), но занятые одновременно на всех ядрах.
//
//   pnpm check:fast -- [--tag имя] [--out каталог] [--pool N] [--contract N] [--client N]
//                      [--jobs N] [--corpus каталог] [--skip этап,этап] [--known-red "крейт цель,…"]
//                      [--corpus-expect resolve=73,reducer=1] [--corpus-split N] [--keep]
//
// Порядок:
//   А. сборка — по очереди, cargo держит замок каталога target: бинарь сервера
//      с test-hooks (копия под своим именем — контракту), sk-corpus, все
//      тестовые exe (`cargo test --no-run`).
//   Б. одновременно: тестовые exe Rust пулом (долгие — первыми, по замеру
//      прошлого прогона), доктесты, контракт HTTP, модульные тесты клиента,
//      tsc и сборка клиента, корпус (resolve и reducer).
//   В. по одному, на свободной машине: проверки бюджета времени
//      (`hot_path_budget`, `perf_budget`, `long_journal_budget`,
//      `tactical-map-budget`) — рядом с остальным они меряют загрузку машины.
//
// Тестовый exe, упавший в пуле, перезапускается в одиночку: красным считается
// только упавшее оба раза, оба итога — в сводке. Код выхода 0 — нет красного
// сверх перечисленного в `--known-red` (цели Rust — «крейт цель», этапы —
// contract, client-tests, tsc, vite, corpus, doctests).
//
// Окружение: cargo и (на Windows) MinGW — в PATH; CARGO_TARGET_DIR уважается.
// Ключ модели не нужен и гасится: все этапы идут с пустым ROUTERAI_API_KEY.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { contractConcurrency } from '../test/kit/concurrency.mjs'
import { contractFiles } from '../test/kit/run-contract.mjs'

const STAGES = ['rust', 'doctests', 'contract', 'client-tests', 'client-build', 'corpus', 'budgets']
/** Цели Rust с порогом времени: только по одному и только на свободной машине. */
const RUST_BUDGETS = new Set(['hot_path_budget', 'perf_budget', 'long_journal_budget'])
const CLIENT_BUDGET = 'tactical-map-budget.test.mjs'

const argv = process.argv.slice(2)
if (argv.includes('--help') || argv.includes('-h')) {
  // Справка — шапка этого файла.
  const source = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split(/\r?\n/u)
  console.log(source.slice(0, source.findIndex((line) => !line.startsWith('//'))).map((line) => line.slice(3)).join('\n'))
  process.exit(0)
}
const KNOWN = new Set(['--tag', '--root', '--out', '--pool', '--contract', '--client', '--jobs', '--corpus', '--skip', '--known-red', '--corpus-expect', '--corpus-split', '--test-timeout'])
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === '--' || argv[i] === '--keep') continue
  if (!KNOWN.has(argv[i])) throw new Error(`неизвестный параметр ${argv[i]} (см. --help)`)
  i += 1
  if (argv[i] === undefined) throw new Error(`${argv[i - 1]}: нет значения`)
}
const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback }
const count = (name, fallback) => {
  const value = Number(option(name, fallback))
  if (!Number.isInteger(value) || value < 1 || value > 64) throw new Error(`${name}: ожидается целое от 1 до 64`)
  return value
}
const list = (name) => String(option(name, '')).split(',').map((item) => item.trim()).filter(Boolean)

const cores = os.availableParallelism()
const root = path.resolve(option('--root', path.dirname(path.dirname(fileURLToPath(import.meta.url)))))
const tag = option('--tag', new Date().toISOString().replace(/[-:]/gu, '').replace(/\..*$/u, '').replace('T', '-'))
if (!/^[\w.-]+$/u.test(tag)) throw new Error('--tag: только буквы, цифры, точка, дефис и подчёркивание')
const outBase = path.resolve(option('--out', path.join(root, 'tmp', 'fast-check')))
const out = path.join(outBase, tag)
// Пул exe: тестовый exe сам многопоточен, а рядом идут контракт и клиент.
const poolSize = count('--pool', Math.min(8, Math.max(2, Math.floor(cores * 3 / 8))))
const contractJobs = count('--contract', contractConcurrency())
const clientJobs = count('--client', Math.min(8, Math.max(2, Math.floor(cores / 4))))
const cargoJobs = option('--jobs', '')
const testTimeoutMs = count('--test-timeout', 60) * 60_000
const skip = new Set(list('--skip'))
for (const stage of skip) if (!STAGES.includes(stage)) throw new Error(`--skip ${stage}: этапы — ${STAGES.join(', ')}`)
const knownRed = new Set(list('--known-red'))
const corpusExpect = Object.fromEntries(list('--corpus-expect').map((pair) => { const [key, value] = pair.split('='); return [key, Number(value)] }))
const corpusSplit = count('--corpus-split', Math.min(4, Math.max(1, Math.floor(cores / 4))))
const corpusDir = path.resolve(option('--corpus', path.join(root, 'tmp', 'corpus-v2')))
const keep = argv.includes('--keep')

const rust = path.join(root, 'rust')
const node = process.execPath
// Ни один этап не ходит к модели: ключ гасится для всех дочерних процессов.
const baseEnv = { ...process.env, ROUTERAI_API_KEY: '', OPENROUTER_API_KEY: '', DND_AI_OLLAMA_MODEL: '' }
delete baseEnv.NODE_TEST_CONTEXT
fs.mkdirSync(out, { recursive: true })
const log = (name) => path.join(out, `${name}.log`)
const started = Date.now()
const seconds = (from) => Math.round((Date.now() - from) / 1000)
const summary = { tag, root, cores, started: new Date().toISOString(), settings: { pool: poolSize, contract: contractJobs, client: clientJobs, skip: [...skip], known_red: [...knownRed] }, stages: {} }

const children = new Set()
const temporary = []
function killTree(child) {
  if (child.exitCode != null || child.pid == null) return
  // Только свои процессы и только по PID: на Windows — вместе с потомками
  // (серверы контрактных тестов), иначе они остались бы на портах.
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
  else child.kill('SIGKILL')
}
function cleanup() {
  if (keep) return
  for (const file of temporary) fs.rmSync(file, { force: true, maxRetries: 5, retryDelay: 100 })
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { for (const child of children) killTree(child); cleanup(); process.exit(130) })
}

function run(command, args, { cwd = root, file, extraEnv = {}, timeoutMs = testTimeoutMs, quietStdout = false } = {}) {
  return new Promise((resolve) => {
    const from = Date.now()
    const stream = file ? fs.createWriteStream(file) : null
    let text = ''
    let stdout = ''
    const keepChunk = (chunk) => { stream?.write(chunk); text += chunk }
    const finish = (code) => { clearTimeout(timer); children.delete(child); const done = { code, text, stdout, seconds: (Date.now() - from) / 1000 }; if (stream) stream.end(() => resolve(done)); else resolve(done) }
    const child = spawn(command, args, { cwd, env: { ...baseEnv, ...extraEnv }, windowsHide: true })
    children.add(child)
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk; if (!quietStdout) keepChunk(chunk) })
    child.stderr.on('data', keepChunk)
    const timer = setTimeout(() => { keepChunk(`\n[fast-check] остановлено по времени (${timeoutMs / 60_000} мин)\n`); killTree(child) }, timeoutMs)
    child.once('error', (error) => { keepChunk(`\n[fast-check] не запустилось: ${error.message}\n`); finish(1) })
    child.once('close', (code) => finish(code ?? 1))
  })
}

/** `cargo … --message-format=json`: журнал — stderr, артефакты — из stdout. */
async function cargo(args, name) {
  const jobs = cargoJobs ? ['--jobs', String(cargoJobs)] : []
  const result = await run('cargo', [...args, '--release', '--locked', ...jobs, '--message-format=json'], { cwd: rust, timeoutMs: 4 * 3_600_000, quietStdout: true })
  const artifacts = []
  // Журнал сборки — stderr; stdout несёт JSON и разбирается отдельно, иначе
  // куски двух потоков рвали бы строки сообщений.
  const human = [result.text]
  for (const line of result.stdout.split('\n')) {
    if (!line.startsWith('{')) { human.push(line); continue }
    let message
    try { message = JSON.parse(line) } catch { human.push(line); continue }
    if (message.reason === 'compiler-artifact' && message.executable) artifacts.push(message)
    else if (message.reason === 'compiler-message' && message.message?.rendered) human.push(message.message.rendered)
  }
  fs.writeFileSync(log(name), human.join('\n'))
  if (result.code !== 0) fail(`сборка упала (${name}):\n${human.join('\n').slice(-3000)}`)
  return artifacts
}
function fail(message) {
  console.error(message)
  cleanup()
  process.exit(1)
}

const wants = (stage) => !skip.has(stage)
const needsRustTests = wants('rust') || wants('budgets')

// --- А. сборка ---------------------------------------------------------------------------
const buildFrom = Date.now()
let serverExe = ''
if (wants('contract')) {
  const built = await cargo(['build', '-p', 'sk-server', '--features', 'test-hooks', '--bin', 'skazanie-server'], 'build-server')
  const original = built.find((message) => message.target.name === 'skazanie-server')?.executable
  if (!original) fail('сборка сервера не назвала исполняемый файл')
  // Копия под своим именем: следующая сборка cargo её не перезапишет, а
  // чужой прогон по общему имени не тронет.
  serverExe = path.join(out, `skazanie-fast-check-${tag}-${process.pid}${path.extname(original)}`)
  fs.copyFileSync(original, serverExe)
  temporary.push(serverExe)
}
let corpusExe = ''
let corpusNote = ''
if (wants('corpus')) {
  if (!fs.existsSync(corpusDir)) corpusNote = `нет каталога ${corpusDir} (задайте --corpus)`
  else {
    const built = await cargo(['build', '-p', 'sk-corpus'], 'build-corpus')
    const original = built.find((message) => message.target.kind.includes('bin'))?.executable
    if (!original) fail('сборка sk-corpus не назвала исполняемый файл')
    corpusExe = path.join(out, `sk-corpus-fast-check-${tag}-${process.pid}${path.extname(original)}`)
    fs.copyFileSync(original, corpusExe)
    temporary.push(corpusExe)
  }
}
/** @type {{ name: string, kind: string, exe: string, dir: string, pkg: string, id: string }[]} */
const tests = []
if (needsRustTests) {
  for (const message of await cargo(['test', '--workspace', '--no-run'], 'build-tests')) {
    if (!message.profile?.test) continue
    const dir = path.dirname(message.manifest_path)
    const pkg = path.basename(dir)
    const kind = message.target.kind.join(',')
    // Цель интеграционного теста — «крейт имя»; модульные тесты крейта и бинаря — с видом цели.
    const id = kind === 'test' ? `${pkg} ${message.target.name}` : `${pkg} ${message.target.name}(${kind})`
    tests.push({ name: message.target.name, kind, exe: message.executable, dir, pkg, id })
  }
  if (!tests.length) fail('cargo не назвал ни одного тестового exe')
}
summary.stages.build = { seconds: seconds(buildFrom), test_binaries: tests.length }
console.log(`А. сборка: ${seconds(buildFrom)} с, тестовых exe ${tests.length}; ядер ${cores}, пул ${poolSize}, контракт ${contractJobs}, клиент ${clientJobs}`)

// --- Б. параллельно ----------------------------------------------------------------------
const testDir = path.join(out, 'rust-tests')
fs.rmSync(testDir, { recursive: true, force: true })
fs.mkdirSync(testDir, { recursive: true })
const RESULT = /test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/gu
function libtestCounts(text) {
  const totals = { passed: 0, failed: 0, ignored: 0 }
  for (const match of text.matchAll(RESULT)) { totals.passed += Number(match[1]); totals.failed += Number(match[2]); totals.ignored += Number(match[3]) }
  return totals
}
async function runTest(test, suffix = '') {
  const file = path.join(testDir, `${test.id.replace(/[^\w.-]+/gu, '--')}${suffix}.log`)
  // То же окружение, что даёт `cargo test`: каталог крейта и его имя.
  const result = await run(test.exe, [], { cwd: test.dir, file, extraEnv: { CARGO_MANIFEST_DIR: test.dir, CARGO_PKG_NAME: test.pkg } })
  return { id: test.id, code: result.code, seconds: Math.round(result.seconds * 10) / 10, ...libtestCounts(result.text), file }
}

// Замер прошлого прогона: долгие exe идут первыми, иначе хвост пула — один длинный exe.
const timingFile = path.join(outBase, 'rust-timings.json')
let timings = {}
try { timings = JSON.parse(fs.readFileSync(timingFile, 'utf8')) } catch { /* первого замера ещё нет */ }

async function rustPool() {
  if (!wants('rust')) return { off: true }
  const from = Date.now()
  const queue = tests.filter((test) => !RUST_BUDGETS.has(test.name))
    .sort((a, b) => (timings[b.id] ?? 1) - (timings[a.id] ?? 1) || a.id.localeCompare(b.id))
  const results = []
  await Promise.all(Array.from({ length: Math.min(poolSize, queue.length) }, async () => {
    for (let test = queue.shift(); test; test = queue.shift()) results.push({ test, ...(await runTest(test)) })
  }))
  const wall = seconds(from)
  const retried = []
  // Известное красное в одиночку не повторяется: его падение ничего не решает.
  for (const failed of results.filter((result) => result.code !== 0 && !knownRed.has(result.id))) {
    const again = await runTest(failed.test, '--alone')
    retried.push({ id: failed.id, pool: `код ${failed.code}, упало ${failed.failed}`, alone: `код ${again.code}, упало ${again.failed}`, red: again.code !== 0 })
    Object.assign(failed, { code: again.code, passed: again.passed, failed: again.failed, ignored: again.ignored, file: again.file })
  }
  for (const result of results) timings[result.id] = result.seconds
  const sum = (key) => results.reduce((total, result) => total + result[key], 0)
  return {
    seconds: wall, seconds_with_retries: seconds(from), binaries: results.length, passed: sum('passed'), failed: sum('failed'), ignored: sum('ignored'),
    red: results.filter((result) => result.code !== 0).map((result) => result.id).sort(), retried,
    slowest: results.toSorted((a, b) => b.seconds - a.seconds).slice(0, 15).map((result) => `${result.id}: ${result.seconds} с`),
    targets: Object.fromEntries(results.toSorted((a, b) => a.id.localeCompare(b.id)).map((result) => [result.id, { seconds: result.seconds, passed: result.passed, failed: result.failed, ignored: result.ignored, code: result.code }])),
  }
}
async function doctests() {
  if (!wants('doctests')) return { off: true }
  // Доктесты в тестовые exe не входят; cargo к этому мгновению замок target уже отпустил.
  const result = await run('cargo', ['test', '--workspace', '--doc', '--release', '--locked', '--no-fail-fast', ...(cargoJobs ? ['--jobs', String(cargoJobs)] : [])], { cwd: rust, file: log('doctests') })
  return { code: result.code, seconds: Math.round(result.seconds), ...libtestCounts(result.text) }
}
function nodeCounts(text) {
  const pick = (key) => Number(new RegExp(`^ℹ ${key} (\\d+)`, 'mu').exec(text)?.[1] ?? -1)
  return { tests: pick('tests'), pass: pick('pass'), fail: pick('fail'), skipped: pick('skipped') }
}
const contractList = contractFiles(fs.readFileSync(path.join(root, 'test', 'contract-rust.list'), 'utf8'))
async function contract() {
  if (!wants('contract')) return { off: true }
  const result = await run(node, ['--test', `--test-concurrency=${contractJobs}`, ...contractList], { file: log('contract'), extraEnv: { SKAZANIE_SERVER_IMPL: 'rust', SKAZANIE_RUST_SERVER_BIN: serverExe } })
  return { code: result.code, seconds: Math.round(result.seconds), files: contractList.length, ...nodeCounts(result.text) }
}
async function clientTests() {
  if (!wants('client-tests')) return { off: true }
  // Тот же отбор, что в tools/run-test-suite.mjs: всё, кроме контракта и бюджета.
  const inContract = new Set(contractList)
  const files = fs.readdirSync(path.join(root, 'test')).filter((name) => name.endsWith('.test.mjs') && name !== CLIENT_BUDGET)
    .map((name) => `test/${name}`).filter((file) => !inContract.has(file)).sort()
  const result = await run(node, ['--test', `--test-concurrency=${clientJobs}`, ...files], { file: log('client-tests') })
  return { code: result.code, seconds: Math.round(result.seconds), files: files.length, ...nodeCounts(result.text) }
}
async function clientBuild() {
  if (!wants('client-build')) return { off: true }
  const tsc = await run(node, ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.app.json'], { file: log('tsc') })
  const vite = await run(node, ['node_modules/vite/bin/vite.js', 'build'], { file: log('vite') })
  return { tsc: tsc.code, vite: vite.code, seconds: Math.round(tsc.seconds + vite.seconds) }
}
/**
 * Типы команд корпуса в порядке первой встречи и число записей каждого — тем
 * же обходом, что `sk_corpus::Corpus::records` (файлы `corpus-*.jsonl` по имени).
 */
function corpusKinds() {
  const kinds = new Map()
  for (const file of fs.readdirSync(corpusDir).filter((name) => name.startsWith('corpus-') && name.endsWith('.jsonl')).sort()) {
    for (const line of fs.readFileSync(path.join(corpusDir, file), 'utf8').split('\n')) {
      if (!line.trim()) continue
      let kind
      try { kind = JSON.parse(line)?.command?.command_type } catch { continue }
      if (typeof kind === 'string' && kind !== '?') kinds.set(kind, (kinds.get(kind) ?? 0) + 1)
    }
  }
  return kinds
}
/**
 * `resolve … all` в один поток — самый длинный отрезок прогона. Записи разных
 * типов команд независимы, а `resolve` принимает список типов: типы делятся на
 * группы по числу записей, группы идут разными процессами, отчёты склеиваются
 * в порядке `all`. Каждый тип обязан вернуться ровно одним отчётом с тем же
 * числом записей, иначе итог — сбой, а не тихая недостача.
 */
async function corpusResolve() {
  const kinds = corpusKinds()
  if (corpusSplit === 1 || kinds.size < 2) return run(corpusExe, ['resolve', corpusDir, 'all'], { cwd: rust, file: log('corpus-resolve') })
  const groups = Array.from({ length: Math.min(corpusSplit, kinds.size) }, () => ({ kinds: [], records: 0 }))
  for (const [kind, records] of [...kinds].sort((a, b) => b[1] - a[1])) {
    const lightest = groups.reduce((best, group) => (group.records < best.records ? group : best))
    lightest.kinds.push(kind)
    lightest.records += records
  }
  const runs = await Promise.all(groups.map((group, index) => run(corpusExe, ['resolve', corpusDir, group.kinds.join(',')], { cwd: rust, file: log(`corpus-resolve-${index + 1}`) })))
  const reports = new Map()
  const problems = []
  for (const result of runs) {
    for (const part of result.stdout.split(/^(?=разбор \S+:)/mu)) {
      const head = /^разбор (\S+): записей (\d+)/u.exec(part)
      if (!head) { if (part.trim()) problems.push(`вывод вне отчётов: ${part.trim().slice(0, 200)}`); continue }
      if (reports.has(head[1])) problems.push(`тип ${head[1]} отчитался дважды`)
      if (Number(head[2]) !== kinds.get(head[1])) problems.push(`тип ${head[1]}: записей ${head[2]}, в корпусе ${kinds.get(head[1])}`)
      reports.set(head[1], part)
    }
  }
  for (const kind of kinds.keys()) if (!reports.has(kind)) problems.push(`тип ${kind} не отчитался`)
  let text = [...kinds.keys()].map((kind) => reports.get(kind) ?? '').join('')
  if (problems.length) text += `\n[fast-check] разбор по группам не сошёлся:\n${problems.join('\n')}\n`
  fs.writeFileSync(log('corpus-resolve'), text)
  const code = problems.length ? 2 : Math.max(...runs.map((result) => result.code))
  return { code, text, seconds: Math.max(...runs.map((result) => result.seconds)) }
}

async function corpusRuns() {
  if (!wants('corpus')) return { off: true }
  if (!corpusExe) return { off: true, note: corpusNote }
  const [resolve, reducer] = await Promise.all([
    corpusResolve(),
    run(corpusExe, ['reducer', corpusDir], { cwd: rust, file: log('corpus-reducer') }),
  ])
  const byCommand = {}
  let name = ''
  for (const line of resolve.text.split('\n')) {
    const head = /^разбор (\S+):/u.exec(line); if (head) name = head[1]
    const miss = /^ {2}расходится: (\d+)/u.exec(line); if (miss && Number(miss[1]) > 0) byCommand[name] = (byCommand[name] ?? 0) + Number(miss[1])
  }
  const resolveTotal = Object.values(byCommand).reduce((a, b) => a + b, 0)
  const reducerMiss = Number(/^ {2}расходится: (\d+)/mu.exec(reducer.text)?.[1] ?? -1)
  // Код 2 — сбой самого прогона; расхождения сверяются с ожидаемыми числами, если они заданы.
  const broken = resolve.code > 1 || reducer.code > 1 || reducerMiss < 0
  const unexpected = ('resolve' in corpusExpect && corpusExpect.resolve !== resolveTotal) || ('reducer' in corpusExpect && corpusExpect.reducer !== reducerMiss)
  return { seconds: Math.round(Math.max(resolve.seconds, reducer.seconds)), resolve_total: resolveTotal, resolve: byCommand, reducer: reducerMiss, codes: [resolve.code, reducer.code], red: broken || unexpected }
}

const parallelFrom = Date.now()
const [rustTests, docResult, contractResult, clientResult, buildResult, corpusResult] = await Promise.all([rustPool(), doctests(), contract(), clientTests(), clientBuild(), corpusRuns()])
Object.assign(summary.stages, { rust_tests: rustTests, doctests: docResult, contract: contractResult, client_tests: clientResult, client_build: buildResult, corpus: corpusResult })
console.log(`Б. параллельные проверки: ${seconds(parallelFrom)} с`)

// --- В. бюджеты времени — по одному ------------------------------------------------------
const budgetFrom = Date.now()
const budgets = []
if (wants('budgets')) {
  for (const test of tests.filter((entry) => RUST_BUDGETS.has(entry.name)).sort((a, b) => a.id.localeCompare(b.id))) {
    const result = await runTest(test)
    budgets.push({ id: test.id, code: result.code, seconds: result.seconds, passed: result.passed, failed: result.failed, ignored: result.ignored })
  }
  const map = await run(node, ['--test', `test/${CLIENT_BUDGET}`], { file: log('tactical-map-budget') })
  budgets.push({ id: 'tactical-map-budget', code: map.code, seconds: Math.round(map.seconds), ...nodeCounts(map.text) })
}
summary.stages.budgets = wants('budgets') ? { seconds: seconds(budgetFrom), runs: budgets } : { off: true }

// --- Итог ---------------------------------------------------------------------------------
fs.mkdirSync(outBase, { recursive: true })
if (wants('rust')) fs.writeFileSync(timingFile, JSON.stringify(Object.fromEntries(Object.entries(timings).sort(([a], [b]) => a.localeCompare(b))), null, 2))
cleanup()

const red = []
const unexpectedGreen = []
if (!rustTests.off) {
  for (const id of rustTests.red) red.push(id)
  for (const id of knownRed) if (rustTests.targets[id] && rustTests.targets[id].code === 0) unexpectedGreen.push(id)
}
for (const entry of budgets) if (entry.code !== 0) red.push(entry.id)
if (!docResult.off && docResult.code !== 0) red.push('doctests')
if (!contractResult.off && contractResult.code !== 0) red.push('contract')
if (!clientResult.off && clientResult.code !== 0) red.push('client-tests')
if (!buildResult.off && buildResult.tsc !== 0) red.push('tsc')
if (!buildResult.off && buildResult.vite !== 0) red.push('vite')
if (!corpusResult.off && corpusResult.red) red.push('corpus')
const newRed = red.filter((id) => !knownRed.has(id))
const budgetTests = budgets.filter((entry) => 'passed' in entry)
summary.totals = {
  rust_tests: rustTests.off ? null : {
    passed: rustTests.passed + (docResult.passed ?? 0) + budgetTests.reduce((sum, entry) => sum + entry.passed, 0),
    failed: rustTests.failed + (docResult.failed ?? 0) + budgetTests.reduce((sum, entry) => sum + entry.failed, 0),
    ignored: rustTests.ignored + (docResult.ignored ?? 0) + budgetTests.reduce((sum, entry) => sum + entry.ignored, 0),
  },
}
Object.assign(summary, { seconds: seconds(started), red, new_red: newRed, known_red_now_green: unexpectedGreen })
fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summary, null, 2))

const ok = (flag) => (flag ? 'зелёное' : 'КРАСНОЕ')
const lines = [`\nИтог ${tag}: ${summary.seconds} с (${(summary.seconds / 60).toFixed(1)} мин), журналы — ${out}`]
if (rustTests.off) lines.push('  тесты Rust: пропущено')
else {
  lines.push(`  тесты Rust: ${ok(rustTests.red.length === 0)} — exe ${rustTests.binaries}, прошло ${rustTests.passed}, упало ${rustTests.failed}, пропущено ${rustTests.ignored}, ${rustTests.seconds} с${rustTests.red.length ? `; красные: ${rustTests.red.join(', ')}` : ''}`)
  for (const entry of rustTests.retried) lines.push(`    повтор в одиночку: ${entry.id}: в пуле ${entry.pool}; один — ${entry.alone}`)
}
lines.push(docResult.off ? '  доктесты: пропущено' : `  доктесты: ${ok(docResult.code === 0)} — прошло ${docResult.passed}, упало ${docResult.failed}, ${docResult.seconds} с`)
lines.push(contractResult.off ? '  контракт: пропущено' : `  контракт: ${ok(contractResult.code === 0)} — прошло ${contractResult.pass} из ${contractResult.tests}, упало ${contractResult.fail}, ${contractResult.seconds} с`)
lines.push(clientResult.off ? '  тесты клиента: пропущено' : `  тесты клиента: ${ok(clientResult.code === 0)} — прошло ${clientResult.pass} из ${clientResult.tests}, упало ${clientResult.fail}, пропущено ${clientResult.skipped}, ${clientResult.seconds} с`)
lines.push(buildResult.off ? '  сборка клиента: пропущено' : `  сборка клиента: tsc ${ok(buildResult.tsc === 0)}, vite ${ok(buildResult.vite === 0)}, ${buildResult.seconds} с`)
lines.push(corpusResult.off ? `  корпус: пропущено${corpusResult.note ? ` — ${corpusResult.note}` : ''}` : `  корпус: ${ok(!corpusResult.red)} — resolve расходится ${corpusResult.resolve_total} ${JSON.stringify(corpusResult.resolve)}, reducer ${corpusResult.reducer}, ${corpusResult.seconds} с`)
for (const entry of budgets) lines.push(`  бюджет ${entry.id}: ${ok(entry.code === 0)}, ${entry.seconds} с`)
if (!wants('budgets')) lines.push('  бюджеты: пропущено')
if (knownRed.size) lines.push(`  известное красное (--known-red): ${[...knownRed].join(', ')}`)
if (unexpectedGreen.length) lines.push(`  из известного красного позеленело: ${unexpectedGreen.join(', ')}`)
lines.push(newRed.length ? `  НОВОЕ КРАСНОЕ: ${newRed.join(', ')}` : '  нового красного нет')
console.log(lines.join('\n'))
process.exit(newRed.length ? 1 : 0)
