import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const inventory = readFileSync(new URL('../src/InventoryViews.tsx', import.meta.url), 'utf8')
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
const { modules: [selection] } = await compileClientModules(['src/inventory-selection.ts'])
const dagger = { id: 'a', name: 'Кинжал', type: 'weapon', capabilities: { equippable: true, equip_slot: 'main_hand', off_hand: true } }
const sword = { ...dagger, id: 'b', name: 'Короткий меч', equipped: true }
const shield = { id: 'c', name: 'Щит', type: 'armor', capabilities: { equippable: true, equip_slot: 'off_hand' } }
const second = { id: 'off_hand', accepts: place => place === 'off_hand' }

test('при поиске и передаче карточка и действия принадлежат только видимой вещи', () => {
  assert.equal(selection.selectedInventoryItem([dagger, shield], shield.id), shield)
  assert.equal(selection.selectedInventoryItem([dagger], shield.id), dagger)
  assert.equal(selection.selectedInventoryItem([], shield.id), null)
})

test('два длинных меча разрешает только серверная возможность второй руки', () => {
  const main = { ...sword, name: 'Длинный меч', combat: { kind: 'melee' } }
  const spare = { ...main, id: 'spare', equipped: false }
  assert.ok(selection.matchesEquipmentSlot(spare, second))
  assert.equal(selection.weaponGripHint(spare, [main]), '')
  assert.deepEqual(selection.equipmentChoice(spare, [main], true, true), { slot: 'off_hand', blocked: '', replaces: '' })
  const ordinary = { ...spare, capabilities: { ...spare.capabilities, off_hand: false } }
  assert.equal(selection.matchesEquipmentSlot(ordinary, second), false)
  assert.ok(selection.equipmentChoice(spare, [{ ...ordinary, equipped: true }], true, true).blocked)
})

test('место второй руки различает щит, свободный кинжал и занятые руки', () => {
  assert.ok(selection.matchesEquipmentSlot(shield, second))
  assert.ok(selection.matchesEquipmentSlot(dagger, second))
  assert.ok(!selection.matchesEquipmentSlot(sword, second))
  assert.ok(selection.matchesEquipmentSlot({ ...dagger, equipped: true, equipped_slot: 'off_hand' }, second))
  assert.deepEqual(selection.equipmentChoice(dagger, [sword], false, true), { slot: 'off_hand', blocked: '', replaces: '' })
  assert.equal(selection.equipmentChoice(shield, [], false, true).slot, undefined)
  assert.match(selection.equipmentChoice(dagger, [], false, true).blocked, /в главную руку/)
})

test('перед заменой виден прежний предмет, в бою занятое место требует отдельного действия', () => {
  assert.deepEqual(selection.equipmentChoice(dagger, [sword], false, false), { slot: undefined, blocked: '', replaces: '«Короткий меч»' })
  assert.match(selection.equipmentChoice(dagger, [sword], true, false).blocked, /Короткий меч/)
  assert.equal(selection.equipmentChoice(dagger, [sword], true, true).blocked, '')
  assert.equal(selection.equipmentChoice(sword, [sword], true, false).blocked, '')
  const heavy = { ...dagger, combat: { twoHanded: true } }
  const worn = [{ ...shield, equipped: true, equipped_slot: 'off_hand' }, sword]
  assert.equal(selection.equipmentChoice(heavy, worn, false, false).replaces, '«Короткий меч» и «Щит»')
  assert.match(selection.equipmentChoice(heavy, worn, true, false).blocked, /снять щит/)
})

test('перетаскивание на куклу идёт той же командой, что и кнопка, и подчиняется тем же отказам', () => {
  // Сброс на место куклы и в сумку вызывает onEquip — серверную команду EquipItem
  // через App, а не меняет инвентарь в браузере.
  assert.match(inventory, /onEquip\(itemId, true, choice\.slot\)/u)
  assert.match(inventory, /if \(itemId && allowed\) \{ onEquip\(itemId, false\)/u)
  // В бою сброс запрещён теми же причинами, что и кнопка «Надеть».
  assert.match(inventory, /const dragBlockedReason = dragItem \? equipDisabledReasonFor\(dragItem\) : ''/u)
  assert.match(inventory, /busy \|\| dragBlockedReason \|\| !matchesEquipmentSlot\(dragItem, spec\)/u)
  // Место куклы принимает только вещь своего серверного слота.
  assert.match(inventory, /!choice\.blocked/u)
})

test('кукла не считает бонус атаки сама: число приходит сводкой сервера', () => {
  assert.match(inventory, /const summary = item\.attack_summary/u)
  assert.doesNotMatch(inventory, /proficiency\s*\+|abilityModifier\(/u)
})

test('переключатель героев во вкладке ограничен доступными зрителю героями', () => {
  assert.match(app, /onSelectHero=\{setSelectedHeroId\}/u)
  assert.match(app, /selectableHeroIds=\{accessibleHeroIds\}/u)
  assert.match(inventory, /party\.filter\(\(candidate\) => !selectableHeroIds \|\| selectableHeroIds\.includes\(candidate\.id\)\)/u)
})


test('посох и длинный меч +1 из оружейной меняют хват при атаке и занимают главную руку', () => {
  const weapon = (name, id, damage, twoHanded) => ({
    id, name, type: 'weapon', capabilities: { equippable: true, equip_slot: 'main_hand' },
    combat: { kind: 'melee', damage, modes: [{ id: 'melee', damage }, { id: 'two-handed', damage: twoHanded }] },
  })
  const staff = weapon('Боевой посох', 'staff', '1d6', '1d8')
  const blade = weapon('Длинный меч +1', 'armory:1', '1d8', '1d10')
  const worn = [{ ...staff, equipped: true }, blade]
  const picked = selection.selectedInventoryItem(worn, blade.id)
  assert.equal(selection.equipmentChoice(picked, worn, false, false).replaces, '«Боевой посох»')
  assert.match(selection.weaponGripHint(picked, worn), /1к8, двумя — 1к10/)
  assert.match(selection.weaponGripHint(worn[0], worn), /1к6, двумя — 1к8/)
  for (const item of [staff, blade]) {
    assert.equal(selection.matchesEquipmentSlot(item, second), false)
    const equipped = { ...item, equipped: true }
    assert.equal(selection.equipSlotOf(equipped), 'main_hand')
    assert.match(selection.weaponGripHint(equipped, [equipped, { ...shield, equipped: true }]), /освободите вторую руку/)
    const removed = selection.selectedInventoryItem([staff, blade], item.id)
    assert.equal(removed.id, item.id)
    assert.equal(selection.equipmentChoice(removed, [staff, blade], false, false).replaces, '')
    assert.match(selection.weaponGripHint(removed, [staff, blade]), /Параметры действия/)
  }
})
