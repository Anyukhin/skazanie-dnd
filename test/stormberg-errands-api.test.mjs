import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { startFakeProvider } from './kit/llm.mjs'
import { approachPatrol } from './kit/resident-patrol.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const catalog = name => JSON.parse(readFileSync(new URL('../data/' + name + '.json', import.meta.url)))
const { errands } = catalog('stormberg-errands')
const { residents } = catalog('open-world-residents')
const location_id = 'astohan-stormberg'

test('Поручения Штормберга — оба исхода, права, расстояние, повтор и восстановление', { timeout: runnerTimeout(180_000) }, async t => {
  const provider = await startFakeProvider(t, () => null)
  const server = await startTestServer(t, { env: provider.env })
  const { client: admin } = await setupAdmin(server)
  // При запуске сервер проверяет доступность провайдеров на заглушке.
  const startupRequests = provider.requests.length
  assert.equal(errands.length, 4)
  for (const [index, quest] of errands.filter(q => !q.citadel).entries()) for (const ending of [0, 1]) {
    const code = 'CITY-ERRAND-' + index + '-' + ending
    const heroes = ['runa', 'leif']
    const { room: view, send, rumors } = await citySession(server, admin, code, quest.steps.map(step => step.resident_id))
    const room = async i => (await view(i)).stormberg_errands[quest.id]
    for (const [stage, step] of quest.steps.entries()) {
      const i = stage % 2
      const row = await room(i)
      assert.equal(row.stage, stage)
      assert.equal(row.resident_id, step.resident_id)
      assert.equal(row.line, step.line)
      assert.deepEqual(row.choices, step.choices.map(({ id, label }) => ({ id, label })))
      const choice = step.choices[stage === 2 ? ending : 0]
      const command = { command_type: 'AdvanceErrand', actor_id: heroes[i], errand_id: quest.id, resident_id: step.resident_id, choice_id: choice.id }
      const key = 'step-' + stage
      if (!stage) {
        assert.equal((await send(1, 'foreign', command)).body.code, 'ACTOR_FORBIDDEN')
        assert.equal((await send(1, 'far', { ...command, actor_id: heroes[1] })).body.code, 'ERRAND_OUT_OF_REACH')
        assert.equal((await send(0, 'skip', { ...command, choice_id: 'first' })).body.code, 'ERRAND_STEP_UNAVAILABLE')
        assert.ok(!JSON.stringify(row).includes(quest.steps[1].line))
      }
      const response = expectStatus(await send(i, key, { ...command, stage: 99, last_reply: 'Подмена' }))
      const next = response.authoritative_state.stormberg_errands[quest.id]
      assert.equal(next.stage, stage + 1)
      assert.equal(next.last_reply, choice.reply)
      assert.equal(next.actor_id, heroes[i])
      assert.equal(next.done, stage === 2)
      const greeting = await rumors(i, step.resident_id)
      assert.equal(greeting.reacts, next.done)
      if (next.done) {
        const outcomes = {
          'salt': ['при всех', 'закрепить бочки'],
          'two-names': ['На доске', 'вечером команда'],
          'bell': ['окликнуть', 'изменить бой'],
        }
        assert.ok(greeting.reply.startsWith('Спасибо вам!'))
        assert.ok(greeting.reply.includes(outcomes[quest.id][ending]))
        const other = await rumors(1, quest.steps[1].resident_id)
        assert.ok(other.reply.startsWith('Спасибо вашему отряду!'))
      }
      assert.deepEqual(await room(1-i), next)
      assert.equal(expectStatus(await send(i, key, command)).idempotent_replay, true)
      assert.equal(expectStatus(await send(i, key, { ...command, choice_id: 'another' }), 409).code, 'IDEMPOTENCY_CONFLICT')
      assert.equal((await send(i, 'stale-' + stage, command)).body.code, 'ERRAND_STEP_UNAVAILABLE')
    }
    const done = await room(0)
    assert.deepEqual(done.choices, [])
    assert.equal(done.line, '')
    assert.equal(done.resident_id, '')
    const head = await readJournal(server, code)
    const replay = await readJournal(server, code, { useSnapshots: false })
    assert.deepEqual(replay.state.stormberg_errands, head.state.stormberg_errands)
    assert.equal(replay.state.stormberg_errands[quest.id].last_reply, done.last_reply)
    assert.equal(head.events.filter(e => e.event_type === 'StormbergErrandAdvanced').length, 3)
  }
  assert.equal(provider.requests.length, startupRequests)
})

const captainQuest = errands.find(q => q.citadel)
const guards = [0, 1].map(n => 'astohan-stormberg-citadel-resident-' + n)

async function citySession(server, admin, code, addresses, seed = {}) {
  const heroes = ['runa', 'leif']
  const positions = Object.fromEntries(heroes.map((hero, i) => {
    const { x, z } = residents.find(r => r.id === addresses[i])
    return [hero, { x: 3 + i, y: 3, world: { location_id, x, z } }]
  }))
  await createCampaign(admin, { code, state: {
    sessionCode: code, partyMemberIds: heroes, activePlayerId: heroes[0], engine_mode: 'enforce',
    campaignConcept: { campaign_mode: 'adventure', arc: { version: 'skazanie:scenario-arc-v1', scenario_id: 'astohan-dragon-hunt', scenario_version: 1 } },
    players: heroes.map((id, i) => ({ id, character: id, hp: 20, maxHp: 20, x: 3+i, y: 3, inventory: [] })),
    scene: { title: 'Площадь', location: 'Штормберг', location_id, turn: 1, cells: [] },
    mechanics: { positions },
    ...seed,
  } })
  const clients = []
  for (const id of heroes) clients.push((await addPlayer(server, admin, code, { heroIds: [id] })).client)
  return {
    approach: (i, id) => approachPatrol(clients[i], code, heroes[i], residents.find(r => r.id === id), heroes[i]),
    room: async i => expectStatus(await clients[i].get('/api/rooms/' + code)).state,
    rumors: async (i, resident) => expectStatus(await clients[i].get('/api/campaigns/' + code +
      '/world-dialogue?' + new URLSearchParams({ actor_id: heroes[i], resident_id: resident }))),
    send: (i, key, command) => sendCommand(clients[i], code, key, { actor_id: heroes[i], ...command }),
    replay: async () => (await readJournal(server, code, { useSnapshots: false })).state,
  }
}

test('В замок пускают лично, по карте Ареса или предложению помощи. Отказ оставляет за воротами', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const { room, send, replay } = await citySession(server, admin, 'CITY-GATES', guards, {
    dialogues: { 'astohan-ares': { chosen: { depart: ['runa'] } } },
  })
  const request = (i, reason) => ({ command_type: 'RequestCitadelEntry', resident_id: guards[i], reason })
  assert.equal((await room(0)).stormberg_errands[captainQuest.id], undefined)
  assert.equal((await send(1, 'foreign', { ...request(0, 'map'), actor_id: 'runa' })).body.code, 'ACTOR_FORBIDDEN')
  assert.equal((await send(1, 'distant', request(0, 'duty'))).body.code, 'ERRAND_OUT_OF_REACH')
  assert.equal((await send(1, 'forged', request(1, 'king'))).body.code, 'INVALID_CITADEL_REASON')
  assert.equal((await send(1, 'no-map', request(1, 'map'))).body.code, 'CITADEL_MAP_REQUIRED')
  const cross = { command_type: 'MoveActor', world_walk: { version: 1, path: [{ x: 1004, z: 123 }, { x: 1004, z: 121 }, { x: 1004, z: 119 }] } }
  assert.equal((await send(0, 'locked', cross)).body.code, 'WORLD_WALK_BLOCKED')
  const leave = expectStatus(await send(1, 'leave', request(1, 'leave')))
  assert.deepEqual(leave.authoritative_state.citadel_access, [])
  const first = expectStatus(await send(0, 'enter', request(0, 'map'))).authoritative_state
  assert.deepEqual(first.citadel_access, ['runa'])
  assert.equal(first.stormberg_errands[captainQuest.id].stage, 0)
  assert.equal(expectStatus(await send(0, 'enter', request(0, 'map'))).idempotent_replay, true)
  assert.equal(expectStatus(await send(0, 'enter', request(0, 'duty')), 409).code, 'IDEMPOTENCY_CONFLICT')
  const other = await room(1)
  assert.deepEqual(other.citadel_access, [])
  assert.ok(!JSON.stringify(other).includes(captainQuest.title))
  assert.equal((await send(0, 'again', request(0, 'map'))).body.code, 'CITADEL_ENTRY_UNAVAILABLE')
  const inside = expectStatus(await send(0, 'cross', cross)).authoritative_state
  assert.equal(inside.mechanics.positions.runa.world.z, 119)
  assert.equal((await send(1, 'still-locked', cross)).body.code, 'WORLD_WALK_BLOCKED')
  const second = expectStatus(await send(1, 'aid', request(1, 'duty'))).authoritative_state
  assert.deepEqual(second.citadel_access, ['leif'])
  assert.deepEqual((await room(0)).citadel_access, ['runa'])
  assert.deepEqual((await replay()).citadel_access, ['runa', 'leif'])
})

test('Поручение капитана — личная запись после допуска, оба исхода и скрытые сведения', { timeout: runnerTimeout(120_000) }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const { id, steps } = captainQuest
  let record
  // Переходим к следующему собеседнику в новой тестовой комнате, сохраняя
  // именно ту запись, которую восстановил replay предыдущей встречи.
  for (const [stage, ending] of [[0, 0], [1, 0], [2, 0], [2, 1]]) {
    const step = steps[stage]
    const choice = step.choices[ending]
    const seed = { citadel_access: ['runa'], stormberg_errands: { [id]: record ?? {} } }
    const { room, send, replay, approach } = await citySession(server, admin, 'CITY-WATCH-' + stage + '-' + ending, [step.resident_id, step.resident_id], seed)
    const command = { command_type: 'AdvanceErrand', errand_id: id, resident_id: step.resident_id, choice_id: choice.id }
    assert.equal((await room(1)).stormberg_errands[id], undefined)
    await approach(1, step.resident_id)
    // В штабе нужен допуск. У причала Кай рядом с обоими, но поручение личное.
    assert.equal(expectStatus(await send(1, 'forbidden', command), 400).code,
      stage === 1 ? 'ERRAND_STEP_UNAVAILABLE' : 'ERRAND_OUT_OF_REACH')
    assert.equal((await room(0)).stormberg_errands[id].stage, stage)
    await approach(0, step.resident_id)
    const answer = expectStatus(await send(0, 'answer', command)).authoritative_state.stormberg_errands[id]
    assert.equal(answer.stage, stage + 1)
    assert.equal(answer.last_reply, choice.reply)
    assert.equal(answer.done, stage === 2)
    assert.ok(!JSON.stringify(await room(1)).includes(choice.reply))
    const result = (await replay()).stormberg_errands[id]
    assert.equal(result.runa.last_reply, choice.reply)
    assert.equal(result.leif, undefined)
    if (stage < 2) record = result
  }
})
test('Вне города в журнале остаётся полученная подсказка без диалоговых действий', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const { id, steps } = errands[0]
  const last_reply = steps[0].choices[0].reply
  const { room } = await citySession(server, admin, 'CITY-AWAY', guards, {
    scene: { location_id: 'astohan-ash-watch', location: 'Застава', turn: 1, cells: [] },
    stormberg_errands: { [id]: { stage: 1, actor_id: 'runa', last_reply, choice_id: 'accept' } },
  })
  const log = (await room(1)).stormberg_errands
  assert.deepEqual(Object.keys(log), [id])
  assert.equal(log[id].hint, steps[1].hint)
  assert.equal(log[id].last_reply, last_reply)
  assert.equal(log[id].line, '')
  assert.equal(log[id].resident_id, '')
  assert.deepEqual(log[id].choices, [])
})
