import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ residentMagic, memoryAge }, { worldAction }, { spellTargetFields }] } =
  await compileClientModules(['src/resident-magic.ts', 'src/open-world-party.ts', 'src/types.ts'])

const spell = { id: 'modify-memory', level: 5, slotResource: 'spell_slots_5', mechanicsSupport: 'partial' }
const hero = { id: 'eva', combatSpells: [spell] }
const state = { mechanics: { resources: { eva: { spell_slots_5: { current: 0 }, spell_slots_6: { current: 1 } } } },
  memoryChoices: [{ target_id: 'baker', event_id: 'intro', source_minutes: 145 }] }

test('Выбор памяти учитывает подготовку, компоненты и ячейки своего героя', () => {
  const magic = residentMagic(state, hero)
  assert.deepEqual(magic.spells[0].levels, [6])
  assert.deepEqual(magic.events, state.memoryChoices)
  for (const change of [{ prepared: false }, { mechanicsSupport: 'heuristic' }, { mechanicsSupport: 'ruling-only' }]) {
    const blocked = residentMagic(state, { ...hero, combatSpells: [{ ...spell, ...change }] })
    assert.deepEqual(blocked.spells, [])
    assert.deepEqual(blocked.events, [])
  }
  assert.deepEqual(residentMagic(state, { ...hero, id: 'sam' }).spells[0].levels, [])
  assert.equal(residentMagic(state, { ...hero, combatSpells: [{ ...spell, componentAvailability: { available: false, reason: 'Нет фокуса' } }] }).spells[0].reason, 'Нет фокуса')
  assert.equal(memoryAge(205, 145), '1 ч. назад')
})

const input = { type: 'residentCast', seq: 4, residentId: 'baker', spellId: spell.id, slotLevel: 5 }
const memory = { memory_mode: 'replace', memory_text: 'Видел праздник', memory_event_id: 'intro' }
test('Команда жителя сохраняет выбранную цель, вычищает лишние поля и не дублирует текст при стирании', () => {
  const action = worldAction({ ...input, memory: { ...memory, actor_id: 'other', target_ids: ['other'] } }, [])
  assert.deepEqual(action, { ...input, memory })
  assert.deepEqual(spellTargetFields({ targetIds: [action.residentId], memory: action.memory }), { target_ids: ['baker'], ...memory })
  for (const memory_mode of ['erase', 'recall']) {
    assert.deepEqual(worldAction({ ...input, memory: { ...memory, memory_mode } }, []).memory, { memory_mode, memory_event_id: 'intro' })
  }
  for (const spellId of ['remove-curse', 'greater-restoration']) {
    assert.deepEqual(worldAction({ ...input, spellId, memory }, []), { ...input, spellId })
  }
})

test('Отклоняет неверное время, режим, пустое или слишком длинное описание до отправки', () => {
  for (const change of [{ memory_mode: 'swap' }, { memory_event_id: '' }, { memory_text: '   ' }, { memory_text: 'х'.repeat(501) }]) {
    assert.equal(worldAction({ ...input, memory: { ...memory, ...change } }, []), null)
  }
  for (const change of [{ spellId: 'other' }, { slotLevel: 4 }, { slotLevel: 5.5 }, { residentId: '' }]) {
    assert.equal(worldAction({ ...input, memory, ...change }, []), null)
  }
})

test('После разговора пришли новые варианты, после ухода от жителя прежние исчезают', async () => {
  const { mergeAuthoritativeState, mergeTacticalCommandState } = await import('../src/game-session-state.mjs')
  const current = { ...state, players: [hero], messages: [] }
  const clean = { players: [hero], messages: [] }
  const merged = mergeAuthoritativeState(clean, { authoritative_state: current })
  assert.deepEqual(merged.memoryChoices, state.memoryChoices)
  assert.equal(mergeAuthoritativeState(merged, { authoritative_state: clean }).memoryChoices, undefined)
  assert.equal(mergeTacticalCommandState(merged, clean, {}, 'move').memoryChoices, undefined)
})
