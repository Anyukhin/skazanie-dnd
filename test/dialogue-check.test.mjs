import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ DialogueEstimate, DialogueResult }] } = await compileClientModules(['src/DialogueCheck.tsx'])
const abilities = { cha: 'Харизма' }
const preview = {
  schema_version: 1, skill: 'persuasion', ability: 'cha', dc: 15, required_roll: 10,
  modifier: 5, ability_modifier: 3, proficiency_bonus: 2, expertise: false, tavern_bonus: 0,
  advantage: false, disadvantage: false, guidance: false,
}
const estimate = (changes = {}, dc = 15) => renderToStaticMarkup(createElement(DialogueEstimate, {
  abilities, index: 0, preview: { ...preview, ...changes }, dc,
}))
const saved = { ...preview, dice: [6, 11], kept: 11, advantage: true, success: true, total: 16 }
const history = data => renderToStaticMarkup(createElement(DialogueResult, { abilities, summary: 'Убеждение · 16 · Успех', saved: data }))

test('порог Убеждения и причины видны без выбора реплики, включая крайние значения к20', () => {
  const view = estimate()
  assert.match(view, /На к20 нужно 10 или больше/)
  assert.match(view, /Харизма \+3 · Владение \+2/)
  assert.doesNotMatch(view, /<button|<form/)
  assert.match(estimate({ required_roll: 1, dc: 6 }, 6), /любой грани/)
  assert.match(estimate({ required_roll: 21, dc: 26 }, 26), /недостаточно/)
  assert.match(estimate({ advantage: true, disadvantage: true }), /погашают/)
  assert.match(estimate({ disadvantage: true }), /меньшую/)
})

test('скрытая сложность не выводит порог, даже если он сохранился внутри прогноза', () => {
  const view = estimate({}, null)
  assert.match(view, /Сложность скрыта/)
  assert.doesNotMatch(view, /10|15/)
  assert.equal(estimate({ schema_version: 2 }), '')
})

test('переменные бонусы входят в общую сумму, вдохновение тратится при неудаче', () => {
  const dice = { guidance: true, bardic_die: '1d8', borrowed_knowledge: true }
  assert.match(estimate(dice), /к20 \+5 \+1к4 \+1к8 при неудаче/)
  assert.match(estimate(dice), /бонусных костях нужно в сумме 10/)
  assert.match(estimate(dice), /Заимствованные знания/)
  assert.match(estimate({ ...dice, required_roll: 3, dc: 8 }, 8), /любой грани/)
  assert.match(estimate({ guidance: true, required_roll: 25, dc: 30 }, 30), /не хватит/)
})

test('история показывает записанные грани, учтённую кость и бонусы, не добавляя СЛ свободной проверки', () => {
  const view = history({ ...saved, dc: undefined, kept: 7, dice: [4,7], guidance_roll: 1, bardic_inspiration: 3,
    halfling_luck_original_natural: 1, halfling_luck_reroll_natural: 7 })
  assert.match(view, /7 \+5 \+1 \+3 = 16 · Сложность скрыта/)
  assert.match(view, /Преимущество.*4, 7.*учтено 7/)
  assert.match(view, /Везение полурослика · 1 → 7/)
  assert.match(view, /Указание \+1/)
  assert.match(view, /Вдохновение барда \+3/)
  assert.match(history(saved), /11 \+5 = 16 · СЛ 15/)
})

test('старая, неизвестная и неполная запись сохраняет только исход', () => {
  for (const data of [undefined, {...saved, schema_version:2}, {...saved, kept:undefined}, {...saved, dice:[]},
    {...saved, total:20}, {...saved, ability_modifier:undefined}, {...saved, dice:[1, 2]}]) {
    const view = history(data)
    assert.match(view, /Убеждение · 16 · Успех/)
    assert.doesNotMatch(view, /<details|СЛ|Харизма/)
  }
})
