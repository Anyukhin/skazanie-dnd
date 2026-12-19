import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const location_id = 'astohan-stormberg'
const action = (actor_id, road_id, road_action) => ({ command_type: 'AdvanceRoadEvent', actor_id, road_id, road_action })
const row = (state, id) => state.road_events?.find(entry => entry.id === id)

test('Дорожная встреча проверяет героя и место, сохраняет зацепку отряда и единственный исход', {
  timeout: runnerTimeout(120_000),
}, async t => {
  const code = 'ROAD-CLUE'
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const ids = ['runa', 'leif']
  const positions = {
    runa: { x: 2, y: 3, world: { location_id, x: 1017.55, z: 343.73 } },
    leif: { x: 3, y: 3, world: { location_id, x: 999.21, z: 561.57 } },
  }
  await createCampaign(admin, { code, state: {
    sessionCode: code, partyMemberIds: ids, activePlayerId: 'runa', engine_mode: 'enforce',
    campaignConcept: { campaign_mode: 'adventure', arc: {
      version: 'skazanie:scenario-arc-v1', scenario_id: 'astohan-dragon-hunt', scenario_version: 1,
    } },
    players: ids.map((id, i) => ({
      id, name: id, character: id, hp: 35, maxHp: 35, level: 7, armor: 18, x: 2 + i, y: 3, inventory: [], currency: { gold: 3 },
    })),
    scene: { title: 'На тракте', location: 'Штормберг', location_id, turn: 1, cells: [{ x: 2, y: 3, type: 'floor', revealed: true }] },
    mechanics: { positions, combat: { active: false } },
  } })
  const { client: runa } = await addPlayer(server, admin, code, { heroIds: ['runa'] })
  const { client: leif } = await addPlayer(server, admin, code, { heroIds: ['leif'] })
  const room = async client => expectStatus(await client.get('/api/rooms/' + code)).state
  const send = (client, key, command) => sendCommand(client, code, key, command)
  const clue = action('runa', 'lake', 'examine')
  const signal = action('leif', 'snare', 'signal')
  assert.deepEqual((await room(runa)).road_events.map(e => e.id), ['lake'])
  assert.deepEqual((await room(leif)).road_events.map(e => e.id), ['snare'])
  assert.equal((await send(leif, 'foreign', clue)).body.code, 'ACTOR_FORBIDDEN')
  assert.equal((await send(runa, 'far', { ...clue, road_id: 'snare', site: positions.runa.world })).body.code, 'ROAD_EVENT_UNAVAILABLE')
  assert.equal((await send(leif, 'skip', action('leif', 'snare', 'fight'))).body.code, 'ROAD_EVENT_UNAVAILABLE')
  expectStatus(await send(leif, 'inspect', action('leif', 'snare', 'examine')))
  assert.equal((await send(leif, 'no-clue', signal)).body.code, 'ROAD_EVENT_UNAVAILABLE')
  const examined = expectStatus(await send(runa, 'listen', { ...clue, stage: 'done', text: 'Подмена' }))
  assert.equal(row(examined.authoritative_state, 'lake').stage, 'examined')
  assert(!JSON.stringify(examined).includes('RoadEventAdvanced'))
  assert.equal(expectStatus(await send(runa, 'listen', clue)).idempotent_replay, true)
  const help = action('runa', 'lake', 'shelter')
  assert.equal(expectStatus(await send(runa, 'listen', help), 409).code, 'IDEMPOTENCY_CONFLICT')
  expectStatus(await send(runa, 'help', help))
  await server.restart()
  assert.deepEqual(row(await room(runa), 'snare').choices, [])
  assert(row(await room(leif), 'snare').choices.some(choice => choice.id === 'signal'))
  const done = expectStatus(await send(leif, 'whistle', signal)).authoritative_state
  assert.equal(row(done, 'snare').stage, 'done')
  assert.equal(done.mechanics.combat.active, false)
  assert.equal(expectStatus(await send(leif, 'whistle', signal)).idempotent_replay, true)
  assert.equal((await send(leif, 'again', action('leif', 'snare', 'fight'))).body.code, 'ROAD_EVENT_UNAVAILABLE')
  const journal = await readJournal(server, code, { useSnapshots: false })
  assert.equal(journal.events.filter(e => e.event_type === 'RoadEventAdvanced').length, 4)
  assert.equal(journal.state.road_events.snare.action, 'signal')
  assert.equal(journal.state.road_events.lake.action, 'shelter')
})

test('Отряд вступает в засаду по выбору, после повторного запроса и рестарта бой остаётся один', {
  timeout: runnerTimeout(120_000),
}, async t => {
  const code = 'ROAD-FIGHT'
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const ids = ['runa', 'leif']
  const positions = {
    runa: { x: 2, y: 3, world: { location_id, x: 999.21, z: 561.57 } },
    leif: { x: 3, y: 3, world: { location_id, x: 1000.34, z: 561.57 } },
  }
  await createCampaign(admin, { code, state: {
    sessionCode: code, partyMemberIds: ids, activePlayerId: 'runa', engine_mode: 'enforce',
    campaignConcept: { campaign_mode: 'adventure', arc: {
      version: 'skazanie:scenario-arc-v1', scenario_id: 'astohan-dragon-hunt', scenario_version: 1,
    } },
    players: ids.map((id, i) => ({
      id, name: id, character: id, hp: 35, maxHp: 35, level: 3, armor: 18, x: 2 + i, y: 3, inventory: [], abilities: { dex: 18 },
    })),
    scene: { title: 'На тракте', location: 'Штормберг', location_id, turn: 1, cells: [{ x: 2, y: 3, type: 'floor', revealed: true }] },
    mechanics: { positions, combat: { active: false } },
  } })
  const { client: runa } = await addPlayer(server, admin, code, { heroIds: ['runa'] })
  const { client: leif } = await addPlayer(server, admin, code, { heroIds: ['leif'] })
  const inspect = expectStatus(await sendCommand(runa, code, 'inspect', action('runa', 'snare', 'examine')))
  assert.equal(inspect.authoritative_state.mechanics.combat.active, false)
  const fight = action('runa', 'snare', 'fight')
  assert.equal((await sendCommand(leif, code, 'foreign', fight)).body.code, 'ACTOR_FORBIDDEN')
  const started = expectStatus(await sendCommand(runa, code, 'fight', fight))
  assert.equal(started.authoritative_state.mechanics.combat.active, true)
  assert.equal(expectStatus(await sendCommand(runa, code, 'fight', fight)).idempotent_replay, true)
  await server.restart()
  for (const client of [runa, leif]) {
    const { state } = expectStatus(await client.get('/api/rooms/' + code))
    assert.equal(state.scene.location_id, location_id)
    assert.equal(state.mechanics.combat.active, true)
    assert.deepEqual(state.mechanics.combat.world_origin.center, { x: 999.21, z: 561.57 })
    const { runa: first, leif: second } = state.mechanics.positions
    assert(Math.abs(second.combat_point.x - first.combat_point.x - 1.4125) < 1e-6)
    assert(!('road_fight' in state || 'road_survivors' in state))
  }
  const journal = await readJournal(server, code, { useSnapshots: false })
  for (const kind of ['RoadFightStarted', 'EncounterCreated', 'CombatStarted']) {
    assert.equal(journal.events.filter(e => e.event_type === kind).length, 1, kind)
  }
  assert.equal(journal.state.road_events.snare.stage, 'examined')
})
