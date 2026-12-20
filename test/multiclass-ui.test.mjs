import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [ui, roles, rules, spells] } = await compileClientModules([
  'src/multiclass.ts', 'src/player-experience.ts', 'src/types.ts', 'src/combat-spells.ts',
], { args: ['src/phb-rules.d.ts'] })
const hero = { characterClass: 'fighter', role: 'Воин · ур. 2', level: 2, classSkillProficiencies: ['athletics'], backgroundSkillProficiencies: ['sleight-of-hand'] }

test('обычный лист сохраняет свой уровень, вариант повышения не изменяет лист', () => {
  assert.equal(ui.classSheet(hero), hero)
  assert.equal(roles.playerRoleLabel(hero), 'Воин · ур. 2')
  const plan = ui.levelClassPlan(hero, { class_id: 'rogue' })
  assert.equal(plan.next.level, 1)
  assert.ok(plan.error)
  assert.ok(!plan.skills.some(skill => ['athletics', 'sleight_of_hand'].includes(skill.id)))
  const choice = { class_id: 'rogue', multiclass_skill: 'stealth' }
  assert.deepEqual(ui.levelClassPlan(hero, choice).command, choice)
  assert.equal(ui.levelClassPlan(hero, choice).error, '')
  assert.equal(hero.classLevels, undefined)
})

test('барду нужен инструмент, жрецу подкласс, воину боевой стиль', () => {
  const bard = { class_id: 'bard', multiclass_skill: 'performance' }
  assert.match(ui.levelClassPlan(hero, bard).error, /инструмент/)
  assert.equal(ui.levelClassPlan(hero, { ...bard, multiclass_instrument: 'lute' }).error, '')
  const cleric = ui.levelClassPlan(hero, { class_id: 'cleric' })
  assert.ok(cleric.error)
  assert.equal(ui.levelClassPlan(hero, { class_id: 'cleric', multiclass_subclass: cleric.subclasses[0].name }).error, '')
  const mage = { ...hero, characterClass: 'wizard' }
  const fighter = ui.levelClassPlan(mage, { class_id: 'fighter' })
  assert.ok(fighter.error)
  assert.equal(ui.levelClassPlan(mage, { class_id: 'fighter', multiclass_features: [fighter.groups[0].options[0].id] }).error, '')
})

test('характеристики выдаются по уровню класса, запись хранится по общему уровню', () => {
  const player = { ...hero, level: 8, classLevels: { fighter: 6, wizard: 2 },
    classHistory: ['fighter', 'fighter', 'wizard', 'fighter', 'fighter', 'wizard', 'fighter', 'fighter'],
    abilityScoreIncreases: { 5: ['str'], 8: ['dex'] } }
  assert.deepEqual(ui.improvementLevels(player), [5, 8])
  assert.deepEqual(ui.classSheet(player).abilityScoreIncreases, { 4: ['str'], 6: ['dex'] })
  assert.deepEqual(ui.classSheet(player, 'wizard').abilityScoreIncreases, {})
  assert.equal(roles.playerRoleLabel(player), 'Воин 6 / Волшебник 2 · ур. 8')
})

test('заклинания каждого класса используют собственный уровень и независимый список', () => {
  const player = { ...hero, characterClass: 'cleric', level: 8, classLevels: { cleric: 5, wizard: 3 },
    preparedSpellIds: ['bless'], classSpells: { wizard: { knownSpellIds: ['shield'], preparedSpellIds: [] } } }
  const changed = ui.setClassSpells(player, 'wizard', { preparedSpellIds: ['shield'] })
  assert.deepEqual(ui.classSheet(changed, 'wizard').preparedSpellIds, ['shield'])
  assert.deepEqual(changed.preparedSpellIds, ['bless'])
  assert.deepEqual(player.classSpells.wizard.preparedSpellIds, [])
  assert.equal(spells.spellSelectionRules(ui.classSheet(changed, 'wizard')).maximumSpellLevel, 2)
  assert.equal(spells.spellSelectionRules(ui.classSheet(changed)).maximumSpellLevel, 3)
})

test('источник договора и обычные ячейки заменяют друг друга только по проекции', () => {
  const spell = { level: 1, slotResource: 'spell_slots_1', fallbackSlotResource: 'pact_slots', pactSlotLevel: 3 }
  const pact = { pact_slots: { current: 1 } }
  assert.equal(rules.spellSlotAvailabilityFor(spell, pact).fixedLevel, 3)
  assert.equal(rules.spellSlotAvailabilityFor({ ...spell, fallbackSlotResource: undefined }, pact).ready, false)
  const other = { ...spell, slotResource: 'pact_slots', fallbackSlotResource: 'spell_slots_1' }
  assert.deepEqual(rules.spellSlotAvailabilityFor(other, { spell_slots_2: { current: 1 } }).levels, [2])
  assert.equal(rules.spellSlotAvailabilityFor(other, {}).ready, false)
})
