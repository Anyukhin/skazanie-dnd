// Из корня: node rust/crates/sk-combat-content/tests/spell_acceptance_audit_fixture.mjs
// Используем только генератор и его помощники. Импортируем рабочую библиотеку
// server/ и сохраняем результат после успешной сборки всех вариантов.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = new URL('../../../../', import.meta.url)
const archive = new URL('archive/js-server/rust/', root)
const fixtures = new URL('crates/sk-combat-content/fixtures/', archive)
const source = readFileSync(new URL('gen-spell-acceptance-audit.mjs', fixtures), 'utf8')
// В первой партии теперь есть пилоты. Их индивидуальные сценарии дополняют
// общие проверки, поэтому у каждой карточки свой набор подтверждений.
const marker = 'scenarios: basicScenarioIds.map'
assert.equal(source.split(marker).length, 2, 'Проверьте шаблон сценариев архивного генератора')
const generator = source
  .replace("'../../../fixtures-env.mjs'", JSON.stringify(new URL('fixtures-env.mjs', archive)))
  .replace("'./common.mjs'", JSON.stringify(new URL('common.mjs', fixtures)))
  .replaceAll("'../../../../server/", "'" + root.href + 'server/')
  .replace("'../../../../data/", "'" + root.href + 'data/')
  .replace(marker, 'scenarios: [...new Set([...basicScenarioIds, ...report.spells.find(card => card.spellId === spellId).scenarios.map(s => s.id)])].map')

const directory = mkdtempSync(join(tmpdir(), 'skazanie-spell-audit-'))
try {
  const script = join(directory, 'generate.mjs')
  writeFileSync(script, generator)
  await import(pathToFileURL(script).href)
  const output = join(directory, 'spell-acceptance-audit.json')
  const content = readFileSync(output, 'utf8')
  const fixture = JSON.parse(content)
  for (const name of ['default', 'basic:current', 'longstrider:current']) {
    const { report } = fixture.audits.find(entry => entry.name === name)
    assert.equal(report.ok, true, JSON.stringify(report.problems))
  }
  // Запрещаем смешивать ранние и поздние отпечатки при параллельных правках.
  for (const [name, key, expected] of [
    ['basic:current', 'basicEvidence', fixture.basicFingerprints],
    ['longstrider:current', 'longstriderEvidence', fixture.longstriderFingerprints],
  ]) {
    const { options } = fixture.audits.find(entry => entry.name === name)
    assert.deepEqual(options[key].dependencyFingerprints, expected, 'Зависимости изменились во время генерации')
  }
  writeFileSync(new URL('../fixtures/spell-acceptance-audit.json', import.meta.url), content)
} finally {
  rmSync(directory, { recursive: true, force: true })
}
