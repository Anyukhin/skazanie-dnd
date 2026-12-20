import test from 'node:test'
import assert from 'node:assert/strict'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ pickupChoices }] } = await compileClientModules(['src/pickup-choices.ts'])
const drop = {
  kind: 'dropped', status: 'available', cell_revealed: true, can_inspect: true,
  id: 'ground', distance_feet: 5, action_cost: 'object_interaction',
  items: [{ item_instance_id: 'a', name: 'Факел', quantity: 1 }],
}

test('подбор не открывает скрытые, недоступные и опустевшие предметы или чужие контейнеры', () => {
  const blocked = [
    { cell_revealed: false }, { can_inspect: false }, { status: 'emptied' },
    { items: undefined }, { items: [{ ...drop.items[0], quantity: 0 }] },
    ...['corpse', 'captive', 'abandoned', 'cache'].map(kind => ({ kind })),
  ]
  assert.deepEqual(pickupChoices(blocked.map(change => ({ ...drop, ...change })), true), [])
})

test('одноимённые предметы различаются по экземпляру и отсортированы по дистанции сервера', () => {
  const other = { ...drop, id: 'near', distance_feet: 0, action_cost: 'action',
    items: [{ ...drop.items[0], item_instance_id: 'b' }] }
  const choices = pickupChoices([drop, other], true)
  assert.deepEqual(choices.map(i => [i.containerId, i.instanceId, i.cost]),
    [['near', 'b', 'action'], ['ground', 'a', 'object_interaction']])
  assert.equal(pickupChoices([drop], false)[0].cost, null)
})
