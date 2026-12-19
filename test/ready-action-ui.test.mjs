import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ withReadyAction, readySpellOptions, readyWeaponRange, readiedStatus }] } = await compileClientModules(['src/ready-action.ts'])

test('Подготовка показывает дальний диапазон и учитывает первый режим оружия', () => {
  const combat = { normalRange: 80, longRange: 320 }
  assert.equal(readyWeaponRange({ combat }).label, '80/320 фт')
  assert.match(readyWeaponRange({ combat }).detail, /дальше 80 фт — с помехой/)
  assert.equal(readyWeaponRange({ combat: { ...combat, modes: [{ normalRange: 5 }] } }).label, '5 фт')
})

test('После переподключения статус подготовки берётся из проекции только своего героя', () => {
  const hero = { id: 'elf', inventory: [{ id: 'bow', name: 'Лук' }] }
  const entry = { spell_name: 'Волшебная стрела', slot_level: 2, trigger_label: 'враг подойдёт вплотную' }
  const combat = { active: true, readied: { elf: entry } }
  assert.equal(readiedStatus(combat, hero, ['bard']), undefined)
  assert.match(readiedStatus(combat, hero, ['elf']), /Волшебная стрела.*2-й круг.*Повторной оплаты не будет.*враг подойдёт вплотную.*Реакция доступна/)
  combat.readied.elf = { item_id: 'bow', trigger_label: 'враг начнёт творить заклинание' }
  combat.action_economy = { elf: { reaction: false } }
  assert.match(readiedStatus(combat, hero, ['elf']), /Лук.*враг начнёт творить заклинание.*Реакция потрачена/)
  delete combat.readied.elf
  assert.equal(readiedStatus(combat, hero, ['elf']), undefined)
})

test('Подготовка объединяет карточки условий 2014, сохраняя порядок и ограничения редакции', () => {
  const ordinary = { id: 'help' }
  const quick = { id: 'ready-approach', requiresWeapon: true, mechanicsSupport: 'partial' }
  const cards = withReadyAction([quick, ordinary, { ...quick, id: 'ready-casting' }], 'dnd_5e_2014')
  assert.deepEqual(cards.map(card => card.id), ['ready-action', 'help'])
  assert.equal(cards[0].requiresWeapon, false)
  assert.equal(cards[0].mechanicsSupport, 'partial')
  assert.deepEqual(withReadyAction([ordinary], 'dnd_5e_2014'), [ordinary])
  assert.equal(withReadyAction([{ ...quick, id: 'ready' }], 'srd_5_2_1')[0].mechanicsSupport, 'ruling-only')
})

const missile = { id: 'magic-missile', actionType: 'action', level: 1, slotResource: 'spell_slots_1', target: 'creature', prepared: true, mechanicsSupport: 'partial' }
const bolt = { ...missile, id: 'fire-bolt', level: 0, slotResource: undefined }
const pools = { spell_slots_1: { current: 0 }, spell_slots_2: { current: 1 }, spell_slots_4: { current: 3 } }

test('Подготовка учитывает оставшиеся круги и сохраняет заговоры после бонусной магии', () => {
  const spells = [missile, bolt]
  assert.deepEqual(readySpellOptions(spells, pools, false)[0].slot.levels, [2, 4])
  assert.deepEqual(readySpellOptions(spells, {}, false).map(row => row.spell), [bolt])
  assert.deepEqual(readySpellOptions(spells, pools, true).map(row => row.spell), [bolt])
})

test('Окно исключает недоступную магию и варианты, для которых нельзя указать цель или выбор при выпуске', () => {
  for (const change of [
    { prepared: false }, { actionType: 'reaction' }, { actionType: 'bonus_action' }, { actionType: 'long_cast' },
    { target: 'point' }, { target: 'ally' }, { spellOptions: ['variant'] }, { requiresWeaponAttack: true },
    { componentAvailability: { available: false } }, { mechanicsSupport: 'heuristic' }, { mechanicsSupport: 'ruling-only' },
  ]) assert.deepEqual(readySpellOptions([{ ...missile, ...change }], pools, false), [])
})
