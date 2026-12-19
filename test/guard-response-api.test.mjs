// Подтверждённая попытка кражи вызывает уже присутствующего стража.
// Наблюдение не раскрывает служебные события и не меняет мир.
import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'COURT-CALL'
const marshal = 'astohan-ivara'
const king = 'astohan-ares'
const point = ({ x, y }) => ({ x, y })
const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

test('Штормберг. Ивара приходит на зов, ждёт и возвращается. Два игрока, повтор и replay', { timeout: runnerTimeout(180_000) }, async t => {
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-guard-response-',
    dice: { format: 'skazanie.test-dice/1', rules: [{ actor: '^mirta$', sides: 20, value: 'min' }] },
  })
  const { client: admin } = await setupAdmin(server)
  const players = ['mirta', 'gleb'].map(id => ({
    id, character: id, name: id, hp: 30, maxHp: 30, armor: 14, inventory: [],
    abilities: { str: 12, dex: 12, con: 12, int: 12, wis: 12, cha: 12 },
  }))
  await createCampaign(admin, { code, bootstrap: { partyName: 'Караул', worldTemplateId: 'astohan-plains', players } })
  const { client: first } = await addPlayer(server, admin, code, { heroIds: ['mirta'] })
  const { client: second } = await addPlayer(server, admin, code, { heroIds: ['gleb'] })
  const see = async client => {
    const state = expectStatus(await client.get('/api/rooms/' + code)).state
    assert.notEqual(state.mechanics.combat?.active, true)
    const guard = state.scene_npcs.find(npc => npc.id === marshal)
    const witness = state.scene_npcs.find(npc => npc.id === king)
    assert.ok(guard && witness)
    for (const npc of [guard, witness]) {
      if (!npc.guard_call) continue
      assert.match(npc.guard_call.key, /^[a-f0-9]{24}$/u)
      assert.ok(Object.keys(npc.guard_call).every(k => ['key', 'role', 'arrived'].includes(k)))
    }
    return { guard: point(guard), witness: point(witness), response: guard.guard_call, call: witness.guard_call }
  }
  const both = async () => {
    const [a, b] = await Promise.all([see(first), see(second)])
    assert.deepEqual(a, b)
    return a
  }
  expectStatus(await sendCommand(first, code, 'near', { command_type: 'MoveActor', actor_id: 'mirta', to: { x: 12, y: 5 } }))
  const start = await both()
  assert.ok(!start.call && !start.response)
  const action = () => sendCommand(first, code, 'attempt', { command_type: 'PickpocketNpc', actor_id: 'mirta', npc_id: king })
  const caught = expectStatus(await action())
  assert.ok(caught.mechanics.some(e => e.event_type === 'NpcPickpocketNoticed'))
  assert.ok(!caught.mechanics.some(e => e.event_type === 'NpcMoved' || e.event_type === 'CombatStarted'))
  const initial = await both()
  assert.equal(initial.call?.role, 'witness')
  assert.equal(initial.response?.role, 'guard')
  assert.equal(initial.response.key, initial.call.key)
  assert.equal(distance(start.guard, initial.guard), 1)
  assert.equal(expectStatus(await action()).idempotent_replay, true)
  assert.deepEqual(await both(), initial)
  const advance = async (key, amount, unit = 'second') => {
    expectStatus(await sendCommand(admin, code, key, { command_type: 'AdvanceTime', actor_id: 'mirta', amount, unit }))
    return both()
  }
  let current = initial
  for (let step = 0; step < 12 && !current.response.arrived; step++) {
    const next = await advance('step-' + step, 3)
    assert.equal(next.response?.key, initial.call.key)
    assert.deepEqual(next.witness, start.witness)
    assert.equal(distance(current.guard, next.guard), 1)
    current = next
  }
  assert.equal(current.response.arrived, true)
  assert.equal(distance(current.guard, current.witness), 1)
  assert.deepEqual(await advance('wait', 3), current)
  await server.restart()
  assert.deepEqual(await both(), current)
  const returned = await advance('end', 10, 'minute')
  assert.ok(!returned.response && !returned.call)
  assert.deepEqual(returned.guard, { x: 13, y: 9 })
  const journal = await readJournal(server, code)
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state.npc_world, journal.state.npc_world)
  assert.equal(journal.events.filter(e => e.event_type === 'NpcPickpocketNoticed').length, 1)
  for (const reason of ['guard_response', 'guard_return']) {
    const moves = journal.events.filter(e => e.event_type === 'NpcMoved' && e.payload.placement_reason === reason)
    assert.ok(moves.length > 0)
    assert.ok(moves.every(e => e.payload.npc_id === marshal && e.visibility === 'gm_only' && distance(e.payload.from, e.payload) === 1))
  }
})
