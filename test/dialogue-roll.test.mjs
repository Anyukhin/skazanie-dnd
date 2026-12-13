import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ dialogueRoll }] } = await compileClientModules(['src/dialogue-roll.ts'])
const event = (event_type, payload) => ({ event_type, payload, actor_id: 'me', command_id: 'talk', visibility: 'party' })
const spoken = event('DialogueOptionChosen', { npc_id: 'ares', hero_id: 'me', check: { skill: 'insight', dc: 17 } })
const check = event('AbilityCheckResolved', {
  kept: 12, mode: 'advantage', dice: [7, 12], modifier: 4, total: 19, skill: 'insight',
  proficiency_bonus: 2, bardic_inspiration: 3, success: true,
})

test('показ использует оставленную кость, все прибавки в итоговой сумме и только открытую СЛ', () => {
  const guidance = event('DieRolled', { purpose: 'spell:guidance', total: 2 })
  const roll = dialogueRoll([guidance, check, spoken], 'me', 'ares')
  assert.deepEqual(roll, {
    value: 12, modifier: 7, total: 19, skill: 'Проницательность', success: true, dc: 17,
    details: 'Преимущество (7, 12) · Владение +2 · Указание +2 · Вдохновение барда +3',
  })
  const hidden = event('DialogueOptionChosen', { ...spoken.payload, check: { skill: 'insight' } })
  const failed = event('AbilityCheckResolved', { kept: 7, skill: 'insight', modifier: -1, total: 6, difficulty: 23, success: false })
  assert.deepEqual(dialogueRoll([failed, hidden], 'me', 'ares'), {
    value: 7, modifier: -1, total: 6, skill: 'Проницательность', success: false, dc: undefined, details: '',
  })
})

test('не воспроизводим чужой, скрытый или неполный бросок и не вычисляем грань задним числом', () => {
  for (const different of [
    { actor_id: 'other' }, { command_id: 'yesterday' }, { visibility: 'gm_only' }, { visibility: 'npc_private' },
    { payload: { ...check.payload, kept: undefined } }, { payload: { ...check.payload, skill: 'history' } },
  ]) assert.equal(dialogueRoll([{ ...check, ...different }, spoken], 'me', 'ares'), undefined)
  assert.equal(dialogueRoll([check, spoken], 'me', 'ivara'), undefined)
  assert.equal(dialogueRoll([check], 'me', 'ares'), undefined)
})

test('источник модификатора берём из результата проверки, без догадки по названию навыка', () => {
  const resolved = event('AbilityCheckResolved', { ability: 'wis', kept: 20, skill: 'insight', modifier: 2, total: 22, success: true })
  const roll = dialogueRoll([resolved, spoken], 'me', 'ares')
  assert.equal(roll.ability, 'wis')
  assert.equal(roll.modifier, 2)
  assert.equal(roll.details, '')
  assert.equal(dialogueRoll([check, spoken], 'me', 'ares').ability, undefined)
})
