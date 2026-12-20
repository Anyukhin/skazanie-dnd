import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { canonicalCombatSpellFor } from '../server/combat-spells.mjs'
import { auditSpellOverrides } from '../server/spell-override-audit.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

test('обработчики заклинаний читают поля рабочего каталога', () => {
  const report = auditSpellOverrides()
  assert.deepEqual(report.problems, [])
  assert.equal(report.ok, true)
})

test('одноимённое поле оружия, комментарий и опечатка в типе существа не подтверждают заклинание', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'skazanie-override-audit-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const handler = join(root, 'rust/crates/sk-rules/src/resolve/spell')
  for (const dir of [join(root, 'server'), join(root, 'data'), handler]) mkdirSync(dir, { recursive: true })
  for (const file of ['spell-override-audit.mjs', 'dice-service.mjs']) {
    copyFileSync(new URL('../server/' + file, import.meta.url), join(root, 'server', file))
  }
  writeFileSync(join(root, 'server/rules-engine.mjs'), 'spell.kind; spell.target; spell.requiredCreatureTypes')
  writeFileSync(join(handler, 'common.rs'), [
    'spell.get("requiresWillingTarget"); field(&spell, "areaHeightFeet");',
    'weapon.get("rangeFeet"); // spell.get("wrongRange")',
    '/* field(spell, "unusedHeight") */',
  ].join('\n'))
  const spells = {
    'dominate-beast': { mechanics2014: { requiredCreatureTypes: ['beast', 'зверь'], requiresWillingTarget: true } },
    'dominate-person': { mechanics2014: { requiredCreatureTypes: ['beast', 'зверь'], areaHeightFeet: 40 } },
    'fly': { mechanics2014: { rangeFeet: 5, wrongRange: 5, unusedHeight: 40 } },
  }
  const catalog = Object.keys(spells).map(id => ({ id, kind: 'utility', target: 'self' }))
  writeFileSync(join(root, 'data/dndsu-spells-0-6.json'), JSON.stringify({ spells: catalog }))
  writeFileSync(join(root, 'data/dndsu-spell-mechanics-overrides.json'), JSON.stringify({ spells }))
  const audit = await import(pathToFileURL(join(root, 'server/spell-override-audit.mjs')).href)
  const result = audit.auditSpellOverrides()
  assert.equal(result.ok, false)
  assert.deepEqual(result.problems.map(({ id, code, message }) => [id, code, message.match(/«([^»]+)»/u)?.[1]]), [
    ['dominate-person', 'UNKNOWN_CREATURE_TYPE', 'зверь'],
    ['fly', 'FIELD_NEVER_READ', 'rangeFeet'],
    ['fly', 'FIELD_NEVER_READ', 'wrongRange'],
    ['fly', 'FIELD_NEVER_READ', 'unusedHeight'],
  ])
})

test('дальность полёта и падения совпадает в справочнике, проекции и обеих редакциях', async () => {
  const { modules: [client] } = await compileClientModules(['src/combat-spells.ts'], { args: ['src/phb-rules.d.ts'] })
  for (const ruleset of ['srd_5_2_1', 'dnd_5e_2014']) {
    for (const [id, range] of [['feather-fall', 60], ['fly', 5], ['levitate', 60]]) {
      const spell = canonicalCombatSpellFor(id, ruleset)
      for (const projection of [[], [spell]]) {
        const card = client.allCatalogCombatSpells(projection, ruleset).find(row => row.id === id)
        assert.equal(spell.range, range, id)
        assert.equal(card.range, range, id)
        assert.equal(card.rangeFeet, undefined, id)
      }
    }
  }
})
