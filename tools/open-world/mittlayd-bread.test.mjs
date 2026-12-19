import assert from 'node:assert/strict'
import test from 'node:test'
import { breadHint, stoneAction, useMill } from './mittlayd-mill.ts'
import { residentErrands } from './resident-errands.ts'

const gerd = 'astohan-mittlayd-shop-1-resident-0'
const fema = 'astohan-mittlayd-tavern-0-resident-0'
const step = (resident_id, ...ids) => ({
  resident_id, done: false, choices: ids.map(id => ({ id, label: 'Вариант ' + id })),
})

test('У Герда и Фемы доступны оба поручения, включая оба варианта расчёта за хлеб', () => {
  for (const [resident, old, choices] of [[gerd, 'mill', ['grind']], [fema, 'redeem', ['deliver', 'buy-bread']]]) {
    const errands = {
      'last-milling': step(resident, old),
      'mill-bread': step(resident, ...choices),
      other: step(resident === fema ? gerd : fema, 'accept'),
      finished: { ...step(resident, 'accept'), done: true },
    }
    const offers = residentErrands(errands, resident)
    assert.deepEqual(offers.map(([id, row]) => [id, row.choices.map(c => c.id)]),
      [['last-milling', [old]], ['mill-bread', choices]])
  }
})

test('Жернов не даёт муку при отказе сервера, после подтверждения показывает ответ, проба не вызывает команд', async () => {
  const errands = { 'mill-bread': step(gerd, 'grind') }
  const calls = []
  const link = {
    errands: () => errands,
    advance: async (...args) => {
      calls.push(args)
      if (calls.length === 1) throw Error('Отряд уже изменил ход поручения.')
      errands['mill-bread'] = { ...step(fema, 'bake'), hint: 'Идите к Феме.', goods: { flour: 1 } }
      return 'Мука готова.'
    },
  }
  assert.equal(stoneAction(link), 'Вариант grind')
  await assert.rejects(useMill(link), /уже изменил/)
  assert.equal(stoneAction({errands: () => ({})}), 'Проба · Подать зерно')
  assert.equal(await useMill(link), 'Мука готова.')
  assert.equal(breadHint(errands['mill-bread']), 'Мука у отряда. Идите к Феме.')
  assert.match(stoneAction(link), /Проба · Остановить/)
  assert.match(await useMill(link), /Пробный помол.*Феме/)
  delete errands['mill-bread']
  assert.match(await useMill(link), /Пробный помол/)
  assert.deepEqual(calls, Array(2).fill(['mill-bread', gerd, 'grind']))
})
