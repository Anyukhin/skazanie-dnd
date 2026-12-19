import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [layout] } = await compileClientModules(['src/hotbar-layout.ts'])

test('подписи соответствуют физическим клавишам, в том числе при русской раскладке', () => {
  const keys = '1234567890-='
  for (const shift of [false, true]) {
    const codes = [...'1234567890'].map(n => 'Digit' + n).concat('Minus', 'Equal')
    const labels = codes.map(code => layout.hotbarKeyLabel(layout.hotbarKeyIndex(code, shift)))
    assert.deepEqual(labels, [...keys].map(key => (shift ? '⇧' : '') + key))
  }
  for (const code of ['KeyK', 'Numpad0', 'Space', 'Digit11', '']) assert.equal(layout.hotbarKeyIndex(code, false), -1)
})

test('настраиваемая панель сохраняет временно недоступные действия и добавляет новые ровно один раз', () => {
  const saved = ['a', 'b', 'c']
  const visible = ['a', 'c', 'd']
  assert.deepEqual(layout.reorderHotbar(saved, visible, 'd', 'a'), ['d', 'a', 'b', 'c'])
  assert.deepEqual(layout.reorderHotbar(saved, visible, 'a', 'd'), ['b', 'c', 'd', 'a'])
  assert.deepEqual(layout.reorderHotbar(saved, visible, 'b', 'c'), ['a', 'b', 'c', 'd'])
  assert.deepEqual(saved, ['a', 'b', 'c'])
})

test('обычные команды идут вместе, заклинание «Прыжок» независимо от прыжка, свой порядок важнее', () => {
  const original = ['jump', 'shove', 'throw', 'hide', 'field-jump', 'pickup', 'magic-missile']
  const order = saved => layout.orderRibbonTiles(original.map(id => ({ id })), saved).map(tile => tile.id)
  assert.deepEqual(order([]), ['hide', 'field-jump', 'pickup', 'throw', 'shove', 'jump', 'magic-missile'])
  assert.deepEqual(order(['jump', 'absent', 'shove', 'hide']), ['jump', 'shove', 'hide', 'field-jump', 'pickup', 'throw', 'magic-missile'])
})
