import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ AbilityRolls }] } = await compileClientModules(['src/character-creation/AbilityRolls.tsx'])
const render = (result) => renderToStaticMarkup(createElement(AbilityRolls, { result }))

test('при возврате на шаг 4к6 видны серверные грани и итоги без повторной анимации', () => {
  const html = render({
    id: 'hero-roll',
    scores: [13, 9],
    rolls: [{ dice: [6, 2, 5, 2] }, { dice: [3, 3, 3, 3] }],
  })
  assert.match(html, /2\/6/u)
  assert.doesNotMatch(html, /rolling/u)
  assert.equal(html.match(/class="discarded"/gu)?.length, 2)
  assert.match(html, /Бросок 2\. Выпало 3, 3, 3, 3\. Отброшено 3\. Итог 9\..*Бросок 1\. Выпало 6, 2, 5, 2\. Отброшено 2\. Итог 13\./u)
  assert.match(html, /<b>6<\/b><b class="discarded"[^>]*>2<\/b><b>5<\/b><b>2<\/b>/u)
})

test('до первого ответа сервера в журнале нет костей и значений', () => {
  const html = render(undefined)
  assert.match(html, /0\/6/u)
  assert.doesNotMatch(html, /<article|creation-roll-dice|creation-roll-total/u)
})
