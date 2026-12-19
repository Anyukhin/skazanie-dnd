import { strict as assert } from 'node:assert'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'
import { mergeAuthoritativeState, mergeTacticalCommandState, twoPhaseCheckCommandFor } from '../src/game-session-state.mjs'

const { modules: [{ guardInquiryFor, inquiryCommand, personalCase, guardCommand }] } = await compileClientModules(['src/guard-inquiry.ts'])
const key = 'b'.repeat(24)
const inquiry = { actor_id: 'a', key, guard_id: 'g', witness_id: 'w', kind: 'theft', question: 'Кто был рядом?', testimony: 'Я видела.', escape_to: { x: 4, y: 1 } }
const guard = { id: 'g', name: 'Страж', alive: true, guard_call: { key, role: 'guard', arrived: true } }
const witness = { id: 'w', name: 'Анна', alive: true, guard_call: { key, role: 'witness' } }

test('обращение в городской суд доступно по разрешённому действию конкретного дела', () => {
  const state = { guard_case: { key, actor_id:'a', phase:'inquiry', options:[{ id:'hearing', enabled:true }] }, guard_inquiry:inquiry }
  const answer = { resolution:'hearing' }
  assert.deepEqual(guardCommand(state, 'a', key, answer), {
    command_type:'ResolveGuardEncounter', actor_id:'a', case_key:key, resolution:'hearing',
  })
  assert.equal(guardCommand(state, 'b', key, answer), undefined)
  state.guard_case.options[0].enabled = false
  assert.equal(guardCommand(state, 'a', key, answer), undefined)
  state.guard_case.venue = 'court'
  assert.equal(guardCommand(state, 'a', key, { resolution:'withdraw' }), undefined)
})

test('опрос доступен указанному герою при видимости обоих участников после прибытия', () => {
  const people = [guard, witness]
  assert.deepEqual(guardInquiryFor(inquiry, 'a', people), { inquiry, guard: 'Страж', witness: 'Анна' })
  assert.equal(guardInquiryFor(inquiry, 'b', people), undefined)
  assert.equal(guardInquiryFor(null, 'a', people), undefined)
  for (const visible of [[guard], [witness], [guard, { ...witness, alive: false }],
    [witness, { ...guard, guard_call: { ...guard.guard_call, arrived: false } }],
    [guard, { ...witness, guard_call: { ...witness.guard_call, key: 'other' } }]]) {
    assert.equal(guardInquiryFor(inquiry, 'a', visible), undefined)
  }
})

test('объяснение передаётся дословно без назначения проверки, побег использует серверную клетку', () => {
  const explain = explanation => inquiryCommand(inquiry, { resolution: 'explain', explanation })
  for (const bad of ['', '   ', '?!', 'а'.repeat(501)]) assert.equal(explain(bad), undefined)
  const text = 'Я хотел вернуть то, что взял.'
  assert.deepEqual(explain(text), { command_type: 'ResolveGuardEncounter', actor_id: 'a', case_key: key, resolution: 'explain', explanation: text })
  assert.equal(twoPhaseCheckCommandFor(explain(text)), null)
  assert.ok(twoPhaseCheckCommandFor({ command_type: 'ResolveGuardEncounter', actor_id: 'a', resolution: 'flee' }))
  assert.deepEqual(inquiryCommand(inquiry, { resolution: 'withdraw' }),
    { command_type: 'MoveActor', actor_id: 'a', guard_case_key: key, to: { x: 4, y: 1 } })
  assert.equal(inquiryCommand({ ...inquiry, escape_to: null }, { resolution: 'withdraw' }), undefined)
})

test('закрытый опрос исчезает при обоих способах обновления, итог попадает в хронику один раз', () => {
  const empty = { players: [{ id: 'a' }], messages: [], activePlayerId: 'a' }
  const state = { ...empty, guard_inquiry: inquiry }
  const result = { narration: 'Дознание окончено.', narration_message_id: 'one' }
  const settled = mergeTacticalCommandState(state, empty, result, 'key')
  assert.equal(settled.guard_inquiry, null)
  assert.equal(settled.messages[0].text, result.narration)
  assert.equal(mergeTacticalCommandState(settled, settled, result, 'key').messages.length, 1)
  const next = mergeAuthoritativeState(empty, { authoritative_state: { ...state, scene_npcs: [guard,witness] } })
  assert.deepEqual(next.guard_inquiry, inquiry)
  assert.deepEqual(next.scene_npcs, [guard,witness])
  assert.equal(mergeAuthoritativeState(next, { authoritative_state: empty }).guard_inquiry, null)
})

test('второе показание требует отдельного видимого очевидца и его слов в этом опросе', () => {
  const other = { id: 't', name: 'Фёдор', alive: true }
  const caseFile = { ...inquiry, additional_witness_id: other.id, additional_testimony: 'Я это видел.' }
  const present = [guard, witness, other]
  assert.deepEqual(guardInquiryFor(caseFile, 'a', present).additional, { name: 'Фёдор', testimony: 'Я это видел.' })
  assert.equal(guardInquiryFor(caseFile, 'a', [guard,witness]).additional, undefined)
  assert.equal(guardInquiryFor({ ...caseFile, additional_witness_id: witness.id }, 'a', present).additional, undefined)
  assert.equal(guardInquiryFor({ ...caseFile, additional_testimony: undefined }, 'a', present).additional, undefined)
})

function activeCase(phase, ids) {
  return {
    actor_id: 'a', key, phase, level: 1, evidence: [], searched: false,
    balance_cp: 2000, fine_cp: 450, bribe_cp: 300, custody_minutes: 1440,
    options: ids.map(id => ({ id, enabled: true, summary: id })),
  }
}

test('дело и сумма относятся только к текущему герою, деньги и цель не берутся из ответа игрока', () => {
  const card = activeCase('inquiry', ['explain','fine','bribe','search','surrender'])
  const state = {guard_case:card, guard_inquiry:inquiry}
  assert.equal(personalCase(state, 'b'), undefined)
  for (const [resolution,cost] of [['bribe',300],['fine',450]]) {
    const choice = {resolution, cost}
    assert.deepEqual(guardCommand(state, 'a', key, choice), {
      command_type:'ResolveGuardEncounter', actor_id:'a', case_key:key, resolution,
    })
    assert.equal(guardCommand(state, 'b', key, choice), undefined)
    assert.equal(guardCommand(state, 'a', 'stale', choice), undefined)
    assert.equal(guardCommand(state, 'a', key, {resolution,cost:cost-1}), undefined)
    assert.equal(guardCommand({guard_case:{...card,balance_cp:cost-1}}, 'a', key, choice), undefined)
    const changed = {...card, options:[{id:resolution,enabled:true,cost_cp:cost+1}]}
    assert.equal(guardCommand({guard_case:changed}, 'a', key, choice), undefined)
    assert.equal(twoPhaseCheckCommandFor(guardCommand(state, 'a', key, choice)), null)
  }
  assert.equal(guardCommand(state, 'a', key, {resolution:'search'}).resolution, 'search')
  card.options.find(o => o.id === 'search').enabled = false
  assert.equal(guardCommand(state, 'a', key, {resolution:'search'}), undefined)
  assert.equal(guardCommand(state, 'a', key, {resolution:'serve'}), undefined)
})

test('из заключения доступны только предложенные выходы, ручной побег сохраняет ключ дела', () => {
  const card = activeCase('custody',['escape','serve','fine'])
  const state = {guard_case:card}
  const escape = guardCommand(state, 'a', key, {resolution:'escape'})
  assert.deepEqual(escape, {command_type:'ResolveGuardEncounter',actor_id:'a',case_key:key,resolution:'escape'})
  assert.equal(twoPhaseCheckCommandFor(escape), escape)
  assert.equal(guardCommand(state, 'a', key, {resolution:'fine',cost:450}), undefined)
  assert.equal(guardCommand(state, 'a', key, {resolution:'withdraw'}), undefined)
  card.options[0].enabled = false
  assert.equal(guardCommand(state, 'a', key, {resolution:'escape'}), undefined)
  assert.equal(guardCommand(state, 'a', key, {resolution:'serve'}).resolution, 'serve')
  card.options = []
  assert.equal(guardCommand(state, 'a', key, {resolution:'serve'}), undefined)
  const legacy = {command_type:'ResolveGuardEncounter',actor_id:'a',resolution:'flee',skill:'stealth'}
  assert.equal(twoPhaseCheckCommandFor(legacy), legacy)
})

test('после закрытия персонального дела карточка не остаётся ни при команде, ни при свободной фразе', () => {
  const empty = {players:[{id:'a'}],messages:[],activePlayerId:'a'}
  const actor = {...empty,guard_case:activeCase('wanted',['fine'])}
  assert.equal(mergeAuthoritativeState(actor,{authoritative_state:empty}).guard_case,null)
  assert.equal(mergeTacticalCommandState(actor,empty,{},'served').guard_case,null)
  assert.equal(mergeTacticalCommandState(empty,actor,{},'case').guard_case,actor.guard_case)
})
