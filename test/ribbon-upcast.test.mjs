import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ ribbonUpgrade, ribbonEffect }] } = await compileClientModules(['src/ribbon-upcast.ts'])
const { spells } = JSON.parse(readFileSync(new URL('../data/dndsu-spell-mechanics-overrides.json', import.meta.url), 'utf8'))
const slots = (...levels) => Object.fromEntries(levels.map(level => ['spell_slots_' + level, { current: 1, max: 2 }]))
const fire = { ...spells.fireball, level: 3, damage: '8d6', slotResource: 'spell_slots_3' }

test('Кости урона по кругам III–VI, без зависимости от названия', () => {
  assert.deepEqual([3, 4, 5, 6].map(level => ribbonEffect(fire, level)), ['Урон 8к6', 'Урон 9к6', 'Урон 10к6', 'Урон 11к6'])
  assert.equal(ribbonUpgrade(fire, slots(4)), true)
  assert.equal(ribbonUpgrade(fire, { ...slots(3, 7), spell_slots_4: { current: 0 } }), false)
  assert.equal(ribbonUpgrade({ ...fire, level: 0 }, slots(4)), false)
  assert.equal(ribbonUpgrade({ ...fire, upcastDicePerLevel: 0 }, slots(3, 4)), false)
  assert.equal(ribbonUpgrade({ ...fire, mechanicsSupport: 'heuristic' }, slots(4)), false)
})

test('У фиксированных источников нет плюса. Исчерпанная врождённая магия учитывает только объявленную замену', () => {
  const resources = { ...slots(3, 4), pact_slots: { current: 2 }, mystic_arcanum_6: { current: 1 } }
  const innate = { ...fire, slotResource: 'species_spell_test', fallbackSlotResource: 'spell_slots_3' }
  assert.equal(ribbonUpgrade(innate, { ...resources, species_spell_test: { current: 1 } }), false)
  assert.equal(ribbonUpgrade(innate, resources), true)
  for (const resource of ['pact_slots', 'mystic_arcanum_6']) {
    assert.equal(ribbonUpgrade({ ...fire, slotResource: resource }, resources), false)
    assert.equal(ribbonUpgrade({ ...innate, fallbackSlotResource: resource }, resources), false)
  }
})

test('Профиль определяет растущий эффект и шаг усиления', () => {
  const effect = (key, level, slot) => ribbonEffect({ ...spells[key], ...spells[key].mechanics2014, level }, slot)
  assert.equal(effect('magic-missile', 1, 4), 'Снарядов 6')
  assert.equal(effect('scorching-ray', 2, 4), 'Лучей 5')
  assert.equal(effect('ice-knife', 1, 3), 'Взрыв 4к6')
  assert.equal(effect('cure-wounds', 1, 3), 'Лечение 3к8')
  assert.equal(effect('fog-cloud', 1, 4), 'Радиус 24,38 м')
  assert.equal(effect('bless', 1, 2), 'Целей до 4')
  assert.equal(effect('sleep', 1, 2), 'Запас ОЗ 7к8')
  assert.equal(effect('false-life', 1, 4), 'Врем. ОЗ 1к4+19')
  const weapon = { ...spells['spiritual-weapon'].mechanics2014, level: 2, slotResource: 'spell_slots_2' }
  assert.equal(ribbonUpgrade(weapon, slots(2, 3)), false)
  assert.equal(ribbonUpgrade(weapon, slots(4)), true)
})
