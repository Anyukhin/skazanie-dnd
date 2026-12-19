import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ SpellCard }, { SpellDetail }, { allCatalogCombatSpells }] } = await compileClientModules(
  ['src/SpellCard.tsx', 'src/SpellDetail.tsx', 'src/combat-spells.ts'], { args: ['src/phb-rules.d.ts'] })
const ruleset = 'dnd_5e_2014'
const spells = allCatalogCombatSpells([], ruleset)
const card = (id, props = {}) => renderToStaticMarkup(createElement(SpellCard, {
  spell: spells.find(entry => entry.id === id), ruleset, ...props,
}))

test('формула, диапазон и ячейка одного выбранного круга, защита и цена действия', () => {
  const base = card('fireball')
  const higher = card('fireball', { slotLevel: 4, expanded: true })
  for (const [markup, range, formula, cost] of [[base, '8–48', '8к6', 'Ячейка III'], [higher, '9–54', '9к6', 'Ячейка IV']]) {
    for (const part of [range, formula, cost, 'Действие', 'Спасбросок Ловкости', 'половина урона', '45,72 м']) {
      assert.ok(markup.includes(part), part)
    }
  }
  assert.match(higher, /Как меняется эффект/u)
  assert.doesNotMatch(base, /Как меняется эффект/u)
})

test('справочная карточка показывает состояние поддержки и концентрацию, у заговора нет цены ячейки', () => {
  const friends = card('friends')
  assert.match(friends, /Только для чтения/u)
  assert.match(friends, /Концентрация/u)
  assert.doesNotMatch(friends, /Ячейка [IV]/u)
})

test('в полном каталоге открываются карточки, подробности и исходные ограничения', () => {
  assert.equal(spells.length, 439)
  for (const spell of spells) {
    const markup = renderToStaticMarkup(createElement(SpellDetail, {
      spell, ruleset, details: 'Полный текст для проверки', blockedReason: 'Проверка ограничения',
    }))
    assert.ok(markup.includes('class="spell-reading"'), spell.id)
    assert.ok(markup.includes('Полное описание и правила'), spell.id)
    assert.ok(markup.includes('Полный текст для проверки'), spell.id)
    assert.ok(markup.includes('Проверка ограничения'), spell.id)
    assert.doesNotMatch(markup, /(?:NaN|undefined|\[object Object\])/u, spell.id)
  }
})
