// Из корня: node eval/spell-rust-report.mjs [--baseline путь/к/report.jsonl]
// Для повторного сравнения без Cargo добавьте --report путь/к/новому/report.jsonl.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { catalog } from './spell-runtime-audit.mjs'
import { rustSpellFixture } from './spell-rust-fixture.mjs'

const { values } = parseArgs({ options: { baseline: { type: 'string' }, report: { type: 'string' } } })
const ids = catalog.map(spell => spell.id)
assert.equal(ids.length, 439)
assert.equal(new Set(ids).size, ids.length)

function run() {
  const root = resolve(import.meta.dirname, '..')
  const tmp = join(root, 'tmp')
  mkdirSync(tmp, { recursive: true })
  const dir = mkdtempSync(join(tmp, 'spell-runtime-'))
  const input = join(dir, 'cases.jsonl')
  console.log('Каталог прогона', dir)
  try {
    for (const id of ids) {
      const { state, command, profile } = rustSpellFixture(id)
      const grant = Boolean(state.players[0].creationSpellGrants?.length)
      appendFileSync(input, JSON.stringify({ id, state, command, status: profile.mechanicsSupport, grant }) + '\n')
    }
    execFileSync('cargo', ['test', '--release', '--locked', '-p', 'sk-rules', '--test', 'spell_runtime', '--', '--ignored'], {
      cwd: join(root, 'rust'), env: { ...process.env, SK_SPELL_RUN: dir }, stdio: 'inherit',
    })
  } finally {
    // Только созданные этим процессом входные данные. Тест и отчёт остаются на месте.
    try { unlinkSync(input) } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  return join(dir, 'report.jsonl')
}

function load(file) {
  const rows = new Map()
  for (const line of readFileSync(file, 'utf8').trim().split(/\r?\n/)) {
    const row = JSON.parse(line)
    assert.ok(!rows.has(row.id), 'Повтор ' + row.id)
    rows.set(row.id, row)
  }
  assert.deepEqual(new Set(rows.keys()), new Set(ids), 'Состав каталога изменился')
  return rows
}

const report = resolve(values.report ?? run())
const current = load(report)
const baseline = values.baseline && load(resolve(values.baseline))
const phb = new Set(catalog.filter(spell => spell.sourceBooks.some(book => book.toLowerCase() === "player's handbook")).map(spell => spell.id))
const statuses = ['verified', 'partial', 'heuristic', 'ruling-only']
const metrics = [
  ['Всего', () => true],
  ...statuses.map(status => [status, row => row.status === status]),
  ['Базовая книга', row => phb.has(row.id)],
  ...statuses.map(status => ['Базовая книга · ' + status, row => phb.has(row.id) && row.status === status]),
  ['Специальная выдача', row => row.grant],
  ['Отказ чужому игроку', row => row.foreign === 'ACTOR_FORBIDDEN'],
  ...['low', 'high'].flatMap(key => ['committed', 'pending', 'MECHANICS_NOT_VERIFIED', 'RULING_REQUIRED']
    .map(code => [(key === 'low' ? 'Минимум' : 'Максимум') + ' · ' + code, row => row[key].code === code])),
]
const lines = [
  '# Прогон заклинаний D&D 2014', '',
  'По одной команде на каждую карточку с минимальными и максимальными костями. При открытии окна реакции прогон останавливается до выбора игрока. Специальная выдача проверяет обработчик отдельно от создания героя. Прогон не доказывает полноту правил.', '',
  '| Показатель | До | После |', '| --- | ---: | ---: |',
]
for (const [label, check] of metrics) {
  const count = rows => rows ? [...rows.values()].filter(check).length : '—'
  lines.push(`| ${label} | ${count(baseline)} | ${count(current)} |`)
}
console.log(lines.join('\n'))
if (baseline) {
  lines.push('', '## Изменившиеся результаты', '',
    '| Заклинание | Статус до | Статус после | Изменились исход или типы событий |',
    '| --- | --- | --- | --- |')
  for (const id of ids) {
    const before = baseline.get(id)
    const after = current.get(id)
    const changes = ['low', 'high'].filter(key => before[key].code !== after[key].code ||
      JSON.stringify(before[key].events) !== JSON.stringify(after[key].events))
    if (before.status !== after.status || changes.length) {
      lines.push(`| ${id} | ${before.status} | ${after.status} | ${changes.map(key => key === 'low' ? 'минимум' : 'максимум').join(', ') || '—'} |`)
    }
  }
}
lines.push('', '## По заклинаниям', '', 'Звёздочка означает специальную выдачу. Исход указан сначала для минимальных костей, затем для максимальных.', '',
  '| Заклинание | Статус до | Статус после | Исход до | Исход после |',
  '| --- | --- | --- | --- | --- |')
const status = row => row ? row.status + (row.grant ? '∗' : '') : '—'
const outcome = row => row ? row.low.code + ' / ' + row.high.code : '—'
for (const { id, name } of catalog) {
  const before = baseline?.get(id)
  const after = current.get(id)
  lines.push(`| ${name} (\`${id}\`) | ${status(before)} | ${status(after)} | ${outcome(before)} | ${outcome(after)} |`)
}
const table = join(dirname(report), 'spell-results.md')
writeFileSync(table, lines.join('\n') + '\n')
console.log('Таблица', table)
