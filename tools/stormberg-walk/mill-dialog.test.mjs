import test from 'node:test'
import assert from 'node:assert/strict'
import { compileClientModules } from '../../test/kit/client-ts.mjs'

const { modules: [{ act, greeting, loadStory, saveStory, silver, question, road, reminder }] } =
  await compileClientModules(['tools/stormberg-walk/mill-dialog-story.ts'])

test('карту можно купить один раз, менять сделку задним числом нельзя', () => {
  const s = {}
  assert.equal(act(s, 'jost', 'paid'), reminder.paid)
  assert.equal(silver(s), 0)
  for (const action of ['paid', 'promise', 'trade', 'steal']) assert.equal(act(s, 'jost', action), reminder.paid)
  assert.match(act(s, 'fema', 'buyMeal'), /нет/)
  assert.deepEqual(s, { map: 'paid' })
})

test('похлёбка обменивается один раз, после покупки недоступна полная цена', () => {
  const s = {}
  act(s, 'jost', 'trade')
  assert.deepEqual(s, {})
  act(s, 'fema', 'buyMeal')
  act(s, 'fema', 'buyMeal')
  act(s, 'jost', 'paid')
  assert.deepEqual(s, { meal: true })
  assert.equal(silver(s), 3)
  act(s, 'jost', 'trade')
  act(s, 'fema', 'buyMeal')
  assert.equal(s.meal, false)
  assert.equal(silver(s), 3)
  assert.match(greeting('fema', s), /Горшок у Йоста/)
})

test('кража закрывает обещание, оставляет обмен и бесплатную дорогу по записи', () => {
  const s = {}
  act(s, 'jost', 'steal')
  assert.match(act(s, 'jost', 'promise'), /не верю/)
  act(s, 'jost', question('Что за три весла?'))
  assert.deepEqual(s, { caught: true })
  act(s, 'fema', 'read')
  assert.equal(s.knowsRoad, undefined)
  assert.ok(act(s, 'jost', question('Что за три весла?')).includes(road))
  assert.equal(s.knowsRoad, true)
  assert.equal(silver(s), 5)
  act(s, 'fema', 'buyMeal')
  act(s, 'jost', 'trade')
  assert.equal(s.map, 'trade')
})

test('свободная речь учитывает тему и не заключает сделку', () => {
  const s = {}
  assert.match(act(s, 'jost', question('Кто ты?')), /Йост, плотогон/)
  assert.match(act(s, 'jost', question('Покажешь дорогу через перевал?')), /настил/)
  assert.match(act(s, 'jost', question('Почему?'), 'road'), /река/)
  assert.match(act(s, 'jost', question('Куплю карту')), /серебряных/)
  assert.match(act(s, 'jost', question('А почему?'), 'deal'), /промерил/)
  assert.match(act(s, 'jost', question('А где?'), 'promise'), /моста/)
  assert.match(act(s, 'jost', question('А как ещё?'), 'deal'), /книги/)
  assert.match(act(s, 'fema', question('Сколько стоит похлёбка?')), /Два/)
  assert.deepEqual(s, {})
})

test('после отказа можно вернуться, обещание сохраняется при перезаходе, сброс изолирован', () => {
  const db = new Map([['other', 'keep']])
  const storage = { getItem: k => db.get(k), setItem: (k,v) => db.set(k,v), removeItem: k => db.delete(k) }
  const s = {}
  act(s, 'jost', 'refuse')
  saveStory(storage, s)
  assert.match(greeting('jost', loadStory(storage)), /Передумал/)
  act(s, 'jost', 'promise')
  saveStory(storage, s)
  assert.equal(silver(loadStory(storage)), 5)
  assert.equal(greeting('jost', loadStory(storage)), reminder.promise)
  saveStory(storage, {})
  assert.deepEqual(loadStory(storage), {})
  assert.deepEqual([...db], [['other', 'keep']])
  for (const invalid of ['{', '{"map":"foo"}', '{"meal":true,"map":"paid"}']) {
    assert.deepEqual(loadStory({ getItem: () => invalid }), {})
  }
})
