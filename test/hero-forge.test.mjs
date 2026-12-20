import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [emblems, reference] } = await compileClientModules([
  'src/hero-forge/emblems.ts', 'src/hero-forge/reference.ts',
], { args: ['src/phb-rules.d.ts'] })
const { classes } = JSON.parse(readFileSync(new URL('../data/dndsu-class-actions-1-12.json', import.meta.url)))

test('каждый класс и подкласс 2014 имеет свой игровой рисунок с верным гербом', () => {
  const hashes = new Set()
  for (const { classKey, subclasses } of classes) {
    for (const id of [classKey, ...subclasses.map(item => item.id)]) {
      const icon = emblems.heroEmblem(id)
      assert.equal(icon?.classId, classKey, id)
      assert.equal(icon.isClass, id === classKey)
      assert.match(icon.src, icon.isClass ? /^\/assets\/ui\/class-icons\/[a-z-]+\.webp$/ : /^\/assets\/ui\/action-icons\/[a-z0-9-]+\.png$/)
      const bytes = readFileSync(new URL('../public' + icon.src, import.meta.url))
      const hash = createHash('sha256').update(bytes).digest('hex')
      assert.ok(!hashes.has(hash), id)
      hashes.add(hash)
    }
  }
  assert.equal(classes.length, 12)
  assert.equal(hashes.size, 126)
  assert.deepEqual(emblems.heroEmblem('life'), emblems.heroEmblem('cleric-domen-zhizni'))
  assert.equal(emblems.heroEmblem('__proto__'), undefined)
})

test('сравнение показывает вехи своего подкласса, не меняет героя и учитывает редакцию и каталог', () => {
  const rulesetId = 'dnd_5e_2014'
  const expected = {
    barbarian: [3, 6, 10], bard: [3, 6], cleric: [1, 2, 6, 8], druid: [2, 6, 10],
    fighter: [3, 7, 10], monk: [3, 6, 11], paladin: [3, 7], ranger: [3, 7, 11],
    rogue: [3, 9], sorcerer: [1, 6], warlock: [1, 6, 10], wizard: [2, 6, 10],
  }
  const player = Object.freeze({ characterClass: 'paladin', subclass: 'Клятва древних', level: 2 })
  for (const { classKey, subclasses } of classes) {
    const context = { player, classId: classKey, rulesetId }
    for (const option of subclasses) {
      const entries = reference.branchFeatures(option, context)
      for (const level of expected[classKey]) assert.ok(entries.some(item => item.level === level && item.description), option.id + ' ' + level)
      assert.deepEqual(reference.branchFeatures(option, { ...context, rulesetId: 'srd_5_2_1' }), [])
      assert.deepEqual(reference.branchFeatures(option, { ...context, policy: { subclass_ids: [] } }), [])
    }
  }
  assert.deepEqual(reference.branchFeatures({ id: '2024-paladin-devotion', name: 'Клятва преданности' }, { player, rulesetId }), [])
  assert.equal(player.subclass, 'Клятва древних')
})
