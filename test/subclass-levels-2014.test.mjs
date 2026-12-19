import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [actions, progression, reference] } = await compileClientModules([
  'src/combat-actions.ts', 'src/character-progression.ts', 'src/subclass-milestones.ts',
], { args: ['src/phb-rules.d.ts'] })
const edition = 'dnd_5e_2014'
const classes = JSON.parse(readFileSync(new URL('../data/dndsu-class-actions-1-12.json', import.meta.url))).classes

// Ожидаемые вехи таблиц классов 2014, включая уровни, где нет отдельного
// боевого действия. Название самого подкласса за отдельное умение не считаем.
const expected = {
  barbarian: [3, 6, 10], bard: [3, 6], cleric: [1, 2, 6, 8], druid: [2, 6, 10],
  fighter: [3, 7, 10], monk: [3, 6, 11], paladin: [3, 7], ranger: [3, 7, 11],
  rogue: [3, 9], sorcerer: [1, 6], warlock: [1, 6, 10], wizard: [2, 6, 10],
}

test('черновик каждого подкласса 2014 показывает все вехи до 12 уровня ещё до сохранения', () => {
  assert.deepEqual(classes.map(entry => entry.classKey).sort(), Object.keys(expected).sort())
  assert.equal(classes.flatMap(entry => entry.subclasses).length, 114)
  for (const { classKey, subclasses } of classes) {
    for (const { id, name } of subclasses) {
      const player = { characterClass: classKey, level: expected[classKey][0], subclass: name }
      const levels = new Set()
      for (const { action, projected } of progression.developmentActions(player, edition)) {
        if (action.subclass !== name) continue
        assert.equal(projected, false)
        assert.ok(action.description?.trim(), action.id)
        levels.add(action.minimumLevel)
      }
      for (const item of reference.subclassMilestonesFor(player, edition)) {
        assert.ok(item.name && item.description.length > 35, id)
        assert.ok(expected[classKey].includes(item.level), id)
        levels.add(item.level)
      }
      for (const level of expected[classKey]) assert.ok(levels.has(level), name + ' · ' + level)
      assert.deepEqual(reference.subclassMilestonesFor(player, 'srd_5_2_1'), [])
      assert.deepEqual(reference.subclassMilestonesFor(player, edition, { subclass_ids: [] }), [])
    }
  }
})

test('стили паладина расходятся по эффекту, невыбранные не попадают в таблицу', () => {
  const hero = { characterClass: 'paladin', level: 2, selectedFeatureIds: [] }
  const styles = progression.featureChoiceGroupsFor(hero).find(group => group.id === 'paladin-fighting-style')
  const reaction = { category: 'class', name: 'Защита', id: 'paladin-zaschita', mechanicsSupport: 'partial' }
  assert.equal(styles.options.find(option => option.id === 'fighting-style-protection').name, 'Защита')
  assert.equal(styles.options.find(option => option.id === 'fighting-style-defense').name, 'Оборона')
  assert.deepEqual(progression.fightingStyleRows(hero, edition), [])
  assert.ok(actions.subclassOptionsFor(hero).length > 0)
  for (const option of styles.options) {
    const player = { ...hero, selectedFeatureIds: [option.id], combatActions: [reaction] }
    const selected = progression.fightingStyleRows(player, edition)
    assert.deepEqual(selected.map(item => item.id), [option.id])
    assert.equal(selected[0].level, 2)
    if (option.id === 'fighting-style-defense') assert.match(selected[0].description, /\+1.*доспех/)
    if (option.id === 'fighting-style-protection') assert.match(selected[0].description, /щитом.*реакц/)
    const cards = progression.developmentActions(player, edition).filter(({ action }) => /Защита$|Оборона$|Сражение большим оружием|Перехват|Сражение вслепую|Благословенный воин/.test(action.name))
    assert.deepEqual(cards.map(entry => entry.action.id), option.id === 'fighting-style-protection' ? [reaction.id] : [])
  }
  assert.deepEqual(progression.fightingStyleRows({ ...hero, level: 1, selectedFeatureIds: ['fighting-style-defense'] }, edition), [])
})
