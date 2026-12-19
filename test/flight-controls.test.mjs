import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ flightControls }] } = await compileClientModules(['src/flight-controls.ts'])

test('Полёт открывает подъём и спуск только владельцу и в границах высоты', () => {
  const mechanics = { conditions: { hero: [{ id: 'magic-flight', source_actor: 'mage' }] }, positions: { hero: { altitude_ft: 0 } } }
  assert.deepEqual(flightControls(mechanics, 'mage'), [])
  assert.deepEqual(flightControls(mechanics, 'hero').map(c => [c.id, c.disabled]), [['ascend', false], ['descend', true]])
  mechanics.positions.hero.altitude_ft = 60
  assert.deepEqual(flightControls(mechanics, 'hero').map(c => [c.next, c.disabled]), [[60, true], [55, false]])
})

test('Высоту чужой Левитации меняет только заклинатель. Собственная ограничена расходом на ходу', () => {
  const mechanics = { conditions: { hero: [{ id: 'levitating', source_actor: 'mage' }] }, positions: { hero: { altitude_ft: 20 } } }
  assert.deepEqual(flightControls(mechanics, 'hero'), [])
  assert.deepEqual(flightControls(mechanics, 'mage').map(c => [c.id, c.next]), [['lift-higher', 40], ['lower-gently', 0]])
  mechanics.conditions.hero[0].source_actor = 'hero'
  mechanics.combat = { action_economy: { hero: { levitation_spent: 20 } } }
  assert.ok(flightControls(mechanics, 'hero').every(c => c.disabled))
})
