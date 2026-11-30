import assert from 'node:assert/strict'
import test from 'node:test'

import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [readability] } = await compileClientModules(['src/combat-readability.ts'])
const BASE = '__base-attack__'

const longsword = { id: 'longsword', type: 'weapon', equipped: true, combat: { kind: 'melee' } }
const shield = { id: 'shield', type: 'armor', equipped: true }
const crossbow = { id: 'crossbow', type: 'weapon', equipped: false, combat: { kind: 'ranged' } }
const dagger = { id: 'dagger', type: 'weapon', equipped: true, equipped_slot: 'off_hand', combat: { kind: 'melee' } }
const grenade = { id: 'grenade', type: 'consumable', equipped: false, combat: { kind: 'thrown-area' } }

test('щелчок по врагу по умолчанию бьёт оружием главной руки', () => {
  const pick = (items) => readability.defaultWeaponSelectionId(items, BASE)
  assert.equal(pick([crossbow, shield, longsword]), 'longsword')
  // Вторая рука — только если главной нет; кинжал не перебивает меч.
  assert.equal(pick([dagger, longsword]), 'longsword')
  assert.equal(pick([dagger, crossbow]), 'dagger')
  // Без надетого оружия — первое оружие из сумки, как и раньше.
  assert.equal(pick([grenade, crossbow]), 'crossbow')
  // Безоружный герой и монах без оружия бьют базовой атакой; граната не бывает выбором по умолчанию.
  assert.equal(pick([]), BASE)
  assert.equal(pick([grenade]), BASE)
})

test('выбор оружия идёт за вещами, пришедшими после места героя, и не сбрасывает явный выбор', () => {
  const step = (memory, selectedId, items) => readability.nextWeaponSelection(memory, {
    actorId: 'hero-1', selectedId, defaultId: readability.defaultWeaponSelectionId(items, BASE),
    availableIds: items.map((item) => item.id), base: BASE,
  })
  // Место героя создано пустым: базовая атака.
  let state = step(null, BASE, [])
  assert.equal(state.selectedId, BASE)
  // Готовый лист в уже открытой вкладке: меч появился — выбор на мече без перезагрузки.
  state = step(state.memory, state.selectedId, [crossbow, longsword])
  assert.equal(state.selectedId, 'longsword')
  // Игрок сам выбрал арбалет: смена вещей вокруг не возвращает меч.
  state = step({ ...state.memory, explicit: true }, 'crossbow', [crossbow, longsword, dagger])
  assert.equal(state.selectedId, 'crossbow')
  // Явная «Базовая атака» тоже остаётся.
  assert.equal(step({ ...state.memory, explicit: true }, BASE, [crossbow, longsword]).selectedId, BASE)
  // Выбранная вещь пропала (продана) — назад к главной руке.
  assert.equal(step({ ...state.memory, explicit: true }, 'crossbow', [longsword]).selectedId, 'longsword')
})

test('смена оружия главной руки в «Вещах» переносит выбор, если игрок бил прежним', () => {
  const axe = { id: 'axe', type: 'weapon', equipped: true, combat: { kind: 'melee' } }
  const sheathed = { ...longsword, equipped: false }
  const memory = { actorId: 'hero-1', explicit: true, defaultId: 'longsword' }
  const next = readability.nextWeaponSelection(memory, {
    actorId: 'hero-1', selectedId: 'longsword', defaultId: readability.defaultWeaponSelectionId([sheathed, axe], BASE),
    availableIds: ['longsword', 'axe'], base: BASE,
  })
  assert.equal(next.selectedId, 'axe')
  // Другой герой (ход сменился) — свой выбор по умолчанию, явный выбор забыт.
  const other = readability.nextWeaponSelection(next.memory, { actorId: 'hero-2', selectedId: 'axe', defaultId: BASE, availableIds: [], base: BASE })
  assert.deepEqual(other, { selectedId: BASE, memory: { actorId: 'hero-2', explicit: false, defaultId: BASE } })
})
