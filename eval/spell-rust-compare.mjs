import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { catalog } from './spell-runtime-audit.mjs'
import { canonicalCombatSpellFor } from '../server/combat-spells.mjs'

// node eval/spell-rust-compare.mjs --report путь/report.jsonl --smoke путь/smoke.json
const { values } = parseArgs({ options: { report: { type: 'string' }, smoke: { type: 'string' } } })
const smoke = JSON.parse(readFileSync(values.smoke, 'utf8'))
assert.equal(smoke.ruleset, 'dnd_5e_2014')
const report = readFileSync(values.report, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line))
const index = rows => {
  const result = new Map(rows.map(row => [row.id, row]))
  assert.equal(rows.length, 439)
  assert.equal(result.size, rows.length)
  return result
}
const commands = index(report)
const checks = index(smoke.spells)
const errors = []
const lines = [
  '# Сверка 439 заклинаний D&D 2014', '',
  'Синтетический герой 12-го уровня с запасом ресурсов. Выдача вне класса отмечена отдельно. Для каждого заклинания проверена одна заявка с минимальными и максимальными костями. Первый прогон останавливается при реакции. Второй отклоняет реакции, проверяет списание ячейки и повтор событий. Оба используют Rust локально. HTTP, доступность через создание героя и полное соответствие книге здесь не проверяются.', '',
  '| Круг | Всего | verified | partial | heuristic | ruling-only | Выдача вне класса |',
  '| ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
]
for (let level = 0; level <= 6; level++) {
  const rows = catalog.filter(spell => spell.level === level).map(spell => commands.get(spell.id))
  const counts = ['verified', 'partial', 'heuristic', 'ruling-only'].map(status => rows.filter(row => row?.status === status).length)
  lines.push(`| ${level} | ${rows.length} | ${counts.join(' | ')} | ${rows.filter(row => row?.grant).length} |`)
}
lines.push('',
  '| Круг | Заклинание | Статус | Выдача вне класса | Реакции мин. / макс. | Ограничение карточки |',
  '| ---: | --- | --- | --- | --- | --- |',
)
for (const { id, name, level } of catalog) {
  const row = commands.get(id)
  const check = checks.get(id)
  const card = canonicalCombatSpellFor(id, { rulesetId: smoke.ruleset })
  try {
    assert.equal(check.level, level)
    assert.equal(row.status, card.mechanicsSupport)
    assert.equal(check.support, row.status)
    assert.equal(row.profile, row.status)
    assert.equal(row.foreign, 'ACTOR_FORBIDDEN')
    const executable = ['verified', 'partial'].includes(row.status)
    assert.equal(check.status, executable ? 'executed' : 'blocked', check.reason)
    for (const key of ['low', 'high']) {
      const first = row[key]
      const complete = check[key]
      assert.equal(complete.outcome, check.status)
      if (!executable) {
        assert.equal(first.code, row.status === 'heuristic' ? 'MECHANICS_NOT_VERIFIED' : 'RULING_REQUIRED')
        assert.equal(complete.code, first.code)
      } else if (first.code === 'pending') {
        assert.ok(complete.reactions > 0, 'Нет ответа на реакцию')
      } else {
        assert.equal(first.code, 'committed')
        assert.equal(complete.reactions, 0)
        assert.deepEqual(complete.events, first.events)
      }
    }
  } catch (error) {
    errors.push(id + ' — ' + error.message)
  }
  const reactions = check?.status === 'executed' ? check.low.reactions + ' / ' + check.high.reactions : '—'
  const note = (card.supportNote || '—').replaceAll('|', '\\|').replace(/\s+/g, ' ')
  lines.push(`| ${level} | ${name} (\`${id}\`) | ${row?.status} | ${row?.grant ? 'да' : 'нет'} | ${reactions} | ${note} |`)
}
if (errors.length) throw new Error(errors.join('\n'))
const file = join(dirname(values.report), 'spell-comparison.md')
writeFileSync(file, lines.join('\n') + '\n')
console.log('Сверены 439 карточек и 878 исходов.', file)
