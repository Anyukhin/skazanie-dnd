import test from 'node:test'
import assert from 'node:assert/strict'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ saleKey, canMark, reconcileMarks, markLoot, saleLines }] } =
  await compileClientModules(['src/sale-marks.ts'])
const stack = { id: 'flask', name: 'Фляга', catalog_id: 'bottle', quantity: 5 }
const saved = { flask: { quantity: 3, stock: 5 } }

test('Метки разделены по пользователю, партии и герою, повреждённые записи пропускаются', () => {
  const keys = [['a','b','c'], ['x','b','c'], ['a','x','c'], ['a','b','x'], ['a:b','c','d'], ['a','b:c','d']]
  assert.equal(new Set(keys.map(parts => saleKey(...parts))).size, keys.length)
  for (const data of [null, 4, { flask: { quantity: 7, stock: 4 } }, { flask: { quantity: -1, stock: 5 } }]) {
    assert.equal(Object.keys(reconcileMarks(data, [stack])).length, 0)
  }
  assert.deepEqual({ ...reconcileMarks(JSON.parse(JSON.stringify(saved)), [stack]) }, saved)
})

test('Подбор отмечает только прирост выбранной стопки, расход уменьшает метку, исчезновение очищает её', () => {
  const after = [{ ...stack, quantity: 7 }, { id: 'other', quantity: 1, name: 'Книга' }]
  const next = markLoot(saved, [stack], after, [{ item: stack, quantity: 2 }])
  assert.deepEqual({ ...next }, { flask: { quantity: 5, stock: 7 } })
  assert.deepEqual({ ...reconcileMarks(next, [stack]) }, saved)
  assert.equal(reconcileMarks(saved, [{ ...stack, quantity: 8 }]).flask.quantity, 3)
  assert.equal(reconcileMarks(saved, [{ ...stack, quantity: 2 }]).flask, undefined)
  assert.equal(reconcileMarks(saved, []).flask, undefined)
})

test('В черновик попадает только доступное количество по текущей котировке своего героя', () => {
  const quote = { item_id:'flask', actor_id:'hero', direction:'sell', can_sell:true, unit_price_cp:50, available_quantity:4, max_quantity:2 }
  const lines = (patch, item = stack) => saleLines([item], saved, new Map([['flask', { ...quote, ...patch }]]), 'hero')
  assert.deepEqual(lines({}), [{ item:stack, limit:2, unit:50 }])
  for (const patch of [{ equipped:true }, { sellable:false }, { attuned_to:'hero' }, { quest_item:true }, { type:'quest' }, { rarity:'сюжетный' }]) {
    assert.equal(canMark({ ...stack, ...patch }), false)
    assert.deepEqual(lines({}, { ...stack, ...patch }), [])
  }
  for (const patch of [{ item_id:'other' }, { actor_id:'other' }, { can_sell:false }, { appraisal_required:true }, { available_quantity:0 }, { unit_price_cp:0 }]) {
    assert.deepEqual(lines(patch), [])
  }
})
