import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [fitting] } = await compileClientModules(['src/inventory-fitting.ts'])
const equipped = Object.freeze({
  version: 2, profile: 'warrior', equipment: 'sword-shield',
  loadout: Object.freeze({ main_hand: { model_key: 'longsword' }, off_hand: { model_key: 'shield' }, body: { model_key: 'armor-chainmail' } }),
})
const weapon = Object.freeze({
  id: 'bow', catalog_id: 'srd_5_2_1:light-crossbow', type: 'weapon', equipped: false,
  capabilities: { equippable: true, equip_slot: 'main_hand' }, combat: { twoHanded: true },
})

test('примерка двуручного оружия сохраняет исходные слоты и меняет только вид героя', () => {
  const view = fitting.fittingAppearance(equipped, weapon, [weapon], false)
  assert.equal(view.loadout.main_hand.model_key, 'light-crossbow')
  assert.equal(view.loadout.off_hand, undefined)
  assert.equal(view.loadout.body, equipped.loadout.body)
  assert.equal(equipped.loadout.off_hand.model_key, 'shield')
  assert.equal(equipped.loadout.main_hand.model_key, 'longsword')
  assert.equal(weapon.equipped, false)
})

test('без модели, в облике зверя и для надетого предмета нет подмены фигуры', () => {
  for (const [view, item] of [
    [undefined, weapon], [{ ...equipped, profile: 'beast' }, weapon],
    [equipped, { ...weapon, equipped: true }], [equipped, { ...weapon, catalog_id: 'unreleased' }],
    [equipped, { ...weapon, capabilities: { equippable: false } }],
    [equipped, { ...weapon, visibility: 'private' }],
  ]) assert.equal(fitting.fittingAppearance(view, item, [item], false), undefined)
})

test('примерка оружия второй руки не заменяет основное оружие моделью первой руки', () => {
  const dagger = { ...weapon, catalog_id: 'srd_5_2_1:dagger', combat: {}, capabilities: { ...weapon.capabilities, off_hand: true } }
  const main = { ...dagger, id: 'main', equipped: true }
  assert.equal(fitting.fittingAppearance(equipped, dagger, [main, dagger], true), undefined)
  assert.equal(fitting.fittingAppearance(equipped, dagger, [main, dagger], false).loadout.off_hand.model_key, 'shield')
})
