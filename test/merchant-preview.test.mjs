import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ barterPreview, tradeBalances }] } = await compileClientModules(['src/merchant-preview.ts'])
const line = cost => ({ cost, valid: true })

test('Покупка и продажа меняют кошелёк и кассу на одну сумму до медяка', () => {
  assert.deepEqual(tradeBalances(11046, 32007, 8488), { wallet: 2558, till: 40495 })
  assert.deepEqual(tradeBalances(11046, 32007, -155), { wallet: 11201, till: 31852 })
  assert.deepEqual(tradeBalances(11046, undefined, -155), { wallet: 11201, till: null })
})

test('Обмен проверяет только разницу, обе стороны и точную доплату', () => {
  const preview = (payment, wallet = 44) => barterPreview([line(50), line(61)], [line(155)], wallet, 0, payment)
  assert.equal(preview(44).problem, null)
  assert.equal(preview(43).problem, 'short')
  assert.equal(preview(45, 50).problem, 'excess')
  assert.equal(preview(0, 43).problem, 'wallet')
  assert.equal(barterPreview([], [line(155)], 0, 0, 0).problem, 'incomplete')
  assert.equal(barterPreview([{ valid: false, cost: 155 }], [line(155)], 0, 0, 0).problem, 'invalid')
})

test('Равный обмен возможен с пустой кассой, для сдачи нужна точная сумма', () => {
  assert.equal(barterPreview([line(44)], [line(44)], 0, 0, 0).problem, null)
  const preview = purse => barterPreview([line(45)], [line(44)], 0, purse, 0)
  assert.equal(preview(0).problem, 'till')
  assert.equal(preview(1).problem, null)
  assert.equal(preview(1).change, 1)
})
