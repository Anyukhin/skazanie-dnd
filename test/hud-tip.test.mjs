import assert from 'node:assert/strict'
import test from 'node:test'
import { isTipPinKey, tipPosition, tipTerms } from '../src/hud-tip-model.ts'

test('подсказка остаётся в экране, сверху у плитки либо под ней у верхнего края', () => {
  assert.deepEqual(tipPosition({ left: 3, top: 4, bottom: 36 }, 280, 100, 320, 500), { left: 8, top: 46 })
  assert.deepEqual(tipPosition({ left: 315, top: 400, bottom: 444 }, 280, 100, 320, 500), { left: 32, top: 290 })
  assert.deepEqual(tipPosition({ left: 150, top: 260, bottom: 280 }, 304, 484, 320, 500), { left: 8, top: 8 })
})

test('пояснения зависят от текста и цены, термины не повторяются', () => {
  const names = (text, cost) => tipTerms(text, cost).map(({ title }) => title)
  assert.deepEqual(names('Свободное действие · когда угодно'), [])
  assert.deepEqual(names('КД 14 · класс доспеха'), ['Класс доспеха'])
  assert.deepEqual(names('Бонусное действие · требует концентрации', 'bonus_action'), ['Бонусное действие', 'Концентрация'])
  assert.deepEqual(names('Нет ячеек. Цель совершает спасбросок.', 'action'), ['Действие', 'Спасбросок', 'Ячейка заклинания'])
  assert.deepEqual(names('Требуется настройка · заряды'), ['Настройка', 'Заряды'])
})

test('закрепление работает на русской раскладке и оставляет ввод и сочетания клавиш приложению', () => {
  const event = { code: 'KeyT', key: 'е' }
  assert.equal(isTipPinKey(event, false), true)
  assert.equal(isTipPinKey(event, true), false)
  assert.equal(isTipPinKey({ code: 'KeyE', key: 't' }, false), false)
  for (const flag of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey', 'isComposing', 'repeat', 'defaultPrevented']) {
    assert.equal(isTipPinKey({ ...event, [flag]: true }, false), false)
  }
})
