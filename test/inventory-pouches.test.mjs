import test from 'node:test'
import assert from 'node:assert/strict'
import { compileClientModules } from './kit/client-ts.mjs'
const { modules: [{ pouchKey, reconcilePouches, moveStack }] } = await compileClientModules(['src/inventory-pouches.ts'])

test('Мешочки изолированы по аккаунту, игре и герою', () => {
  const keys = [['a','b','c'], ['x','b','c'], ['a','x','c'], ['a','b','x']]
  assert.equal(new Set(keys.map(parts => pouchKey(...parts))).size, 4)
  assert.equal(pouchKey('a','b',''), '')
})

test('Переезды стопки, частичная продажа, исчезновение и возврат в сумку', () => {
  const bags = [{id:'a', name:'Зелья', items:['p']}, {id:'b', name:'Запас', items:[]}]
  const moved = moveStack(bags, 'p', 'b')
  assert.deepEqual(moved.map(b => b.items), [[], ['p']])
  assert.deepEqual(reconcilePouches(moved, [{id:'p', quantity:1}]), moved)
  assert.deepEqual(reconcilePouches(moved, []), moveStack(moved, 'p', ''))
  assert.deepEqual(reconcilePouches([null, ...bags, moved[1]], [{id:'p', quantity:2}]), bags)
})
