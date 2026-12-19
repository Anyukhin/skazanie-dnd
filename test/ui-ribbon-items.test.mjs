import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ ribbonItems, scrollCast }] } = await compileClientModules(['src/ribbon-items.ts'])

const potion = {
  id: 'flask', name: 'Зелье лечения', quantity: 3, catalog_id: 'srd_5_2_1:potion-of-healing',
  capabilities: { usable: true, use: { kind: 'healing', target: 'party', action_type: 'action', range_feet: 5 } },
}
const wand = {
  id: 'wand-a', name: 'Жезл волшебных стрел', catalog_id: 'srd_5_2_1:wand-of-magic-missiles', quantity: 1, equipped: true,
  capabilities: { usable: true, charges: { current: 2, max: 7 }, use: {
    kind: 'cast_spell', spell_id: 'magic-missile', action_type: 'action', combat_only: true, requires_equipped: true,
    min_charges_to_spend: 1, max_charges_to_spend: 3, default_charges_to_spend: 1, target: 'enemy', range_feet: 120,
  } },
}
const hero = { id: 'mage', character: 'Вир', characterClass: 'sorcerer', hp: 12 }
const state = { enemies: [{ id: 'wolf', name: 'Волк', alive: true }, { id: 'fallen', alive: false }] }
const items = (inventory, options = {}) => ribbonItems({
  hero: { ...hero, inventory }, players: [hero], state, enabled: true, combatActive: true, actionReady: true, bonusReady: true, ...options,
})

test('лента показывает только реальные действия собственного инвентаря', () => {
  const unknown = { ...potion, id: 'unknown', capabilities: undefined }
  const scroll = { ...unknown, id: 'scroll', name: 'Свиток родословной', type: 'document' }
  assert.deepEqual(items([unknown, scroll, { ...potion, quantity: 0 },
    { ...potion, capabilities: { ...potion.capabilities, mechanics_status: 'ruling-only' } },
    { ...wand, capabilities: { ...wand.capabilities, usable: false } }]), [])
  assert.deepEqual(items([potion], { hero: undefined, players: [{ ...hero, inventory: [potion] }] }), [])
})

test('выбор жезла сохраняет конкретный экземпляр и его заряды, не тратит их при просмотре', () => {
  const empty = { ...wand, id: 'wand-b', capabilities: { ...wand.capabilities, charges: { current: 0, max: 7 } } }
  const inventory = [wand, empty]
  const before = structuredClone(inventory)
  const [first, second] = items(inventory)
  assert.equal(first.ability, true)
  assert.equal(first.use.spell_id, 'magic-missile')
  assert.match(first.tooltip, /Волшебная стрела · Жезл волшебных стрел/)
  assert.match(first.tooltip, /2\/7.*1–2/)
  assert.deepEqual(first.targets.map(t => t.id), ['wolf'])
  assert.deepEqual(first.chargeChoices, [1, 2])
  assert.equal(first.disabledReason, '')
  assert.notEqual(first.id, second.id)
  assert.equal(second.item.id, 'wand-b')
  assert.equal(second.count, 0)
  assert.match(second.disabledReason, /зарядов/)
  assert.deepEqual(inventory, before)
  assert.match(items([wand], { combatActive: false })[0].disabledReason, /бою/)
  assert.match(items([{ ...wand, equipped: false }])[0].disabledReason, /экипируйте/)
  assert.match(items([wand], { state: {} })[0].disabledReason, /цели/)
})

test('зелье в походе и бою использует стоимость из проекции редакции, цель выбирают среди живых участников', () => {
  const players = [hero, { id: 'ally', hp: 0 }, { id: 'lost', hp: 0 }]
  const death = { heroes: { lost: { status: 'dead' } } }
  const [entry] = items([potion], { players, state: { mechanics: { death } }, combatActive: false, actionReady: false })
  assert.equal(entry.count, 3)
  assert.equal(entry.ability, false)
  assert.equal(entry.cost, 'free')
  assert.equal(entry.disabledReason, '')
  assert.deepEqual(entry.targets.map(t => t.id), ['mage', 'ally'])
  assert.match(items([potion], { actionReady: false })[0].disabledReason, /Действие/)
  const bonus = { ...potion, capabilities: { usable: true, use: { ...potion.capabilities.use, action_type: 'bonus_action' } } }
  assert.match(items([bonus], { bonusReady: false })[0].disabledReason, /Бонусное/)
})

test('клинок проверяет настройку владельца, даёт только обратную активацию', () => {
  const blade = { id: 'blade', quantity: 1, equipped: true, name: 'Язык пламени', capabilities: {
    activatable: true, activated: true,
    activation: { requires_equipped: true, requires_attunement: true, action_type: 'bonus_action' },
  } }
  assert.match(items([{ ...blade, attuned_to: 'other' }])[0].disabledReason, /настройтесь/)
  const [entry] = items([{ ...blade, attuned_to: hero.id }])
  assert.equal(entry.activate, false)
  assert.equal(entry.ability, true)
  assert.equal(entry.count, undefined)
  assert.equal(entry.disabledReason, '')
})

test('свитки передают конкретную вещь и цель заклинания без ячеек героя', () => {
  const scroll = (id, spell, target) => ({
    id, catalog_id: 'dnd_5e_2014:spell-scroll-' + spell, name: 'Свиток', quantity: 2,
    capabilities: { usable: true, use: { kind: 'spell_scroll', spell_id: spell, target, combat_only: target === 'enemy' } },
  })
  const missile = scroll('paper-1', 'magic-missile', 'enemy')
  const step = scroll('paper-2', 'misty-step', 'point')
  const [first, second] = items([missile, step])
  assert.equal(first.ability, false)
  assert.equal(first.count, 2)
  assert.deepEqual(scrollCast(first, { targetId: 'wolf' }), { spellId: 'magic-missile', target: { itemId: 'paper-1', targetId: 'wolf' } })
  assert.deepEqual(scrollCast(second, { to: { x: 2, y: 3 } }), { spellId: 'misty-step', target: { itemId: 'paper-2', x: 2, y: 3 } })
  assert.equal(scrollCast(first, { targetId: 'fallen' }), undefined)
  assert.equal(scrollCast(second, { targetId: 'wolf' }), undefined)
  assert.equal(scrollCast(items([missile], { combatActive: false })[0], { targetId: 'wolf' }), undefined)
  assert.equal(scrollCast(items([wand])[0], { targetId: 'wolf' }), undefined)
  assert.deepEqual(items([{ ...missile, capabilities: { ...missile.capabilities, usable: false } }]), [])
})
