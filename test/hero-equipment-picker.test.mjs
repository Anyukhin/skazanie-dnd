import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'
import { characterCreationCatalog } from '../server/character-lifecycle.mjs'
import { goldLabel, splitLoadoutOptions } from '../src/character-creation-draft.mjs'

const { modules: [{ EquipmentPicker }] } = await compileClientModules(['src/character-creation/IllustratedChoices.tsx'], {
  args: ['--resolveJsonModule'],
})
const catalog = characterCreationCatalog('dnd_5e_2014')
const group = (classId, groupId) => catalog.classes.find((entry) => entry.id === classId)
  .starter_equipment.choice_groups.find((entry) => entry.id === groupId)
const picker = (options, selected) => renderToStaticMarkup(createElement(EquipmentPicker, {
  title: 'Варианты', options, selected, onChoose: () => assert.fail('Отображение не меняет выбор'),
}))

test('закреплённый набор показывает рисунок и описание без кнопки снятия', () => {
  const { options } = group('barbarian', 'pack')
  const markup = picker(options, [options[0].id])
  assert.match(markup, /explorers-pack\.png/u)
  assert.match(markup, /Набор путешественника/u)
  assert.match(markup, /<small>.+<\/small>/u)
  assert.doesNotMatch(markup, /<button/u)
})

test('свёрнутый список показывает выбранное оружие по id комплекта, сохраняя собственную иллюстрацию', () => {
  const split = splitLoadoutOptions(group('fighter', 'melee-loadout').options)
  const options = split.shield.map(({ optionId, weapon }) => ({ id: optionId, label: weapon.name, artId: weapon.id }))
  const markup = picker(options, ['longsword-shield'])
  assert.match(markup, /aria-expanded="false"/u)
  assert.match(markup, /longsword\.png/u)
  assert.doesNotMatch(markup, /battleaxe\.png/u)
  assert.doesNotMatch(picker(options, []), /longsword\.png/u)
})

test('цена покупки относится к предмету каталога, выбранный вариант остаётся нажатым', () => {
  const options = catalog.starting_wealth.items.slice(0, 3).map((item) => ({
    id: item.id, label: item.name, price: goldLabel(item.price_cp),
  }))
  const markup = picker(options, [options[1].id])
  const buttons = [...markup.matchAll(/<button[^>]*>.*?<\/button>/gu)].map(([text]) => text)
  assert.equal(buttons.length, 3)
  for (const [index, button] of buttons.entries()) {
    assert.ok(button.includes(`aria-pressed="${index === 1}"`))
    assert.ok(button.includes(options[index].label))
    assert.ok(button.includes(options[index].price))
  }
})
