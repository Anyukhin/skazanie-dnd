import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

test('Паром Ларса перевозит только своего героя. Повтор после перезапуска и обратный путь', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-ferry-' })
  const { client: admin } = await setupAdmin(server)
  const code = 'MITT-FERRY', ids = ['mirta', 'runa']
  const location_id = 'astohan-mittlayd'
  const south = { location_id, x: 1046.7, z: 670.3 }
  const north = { location_id, x: 1017.25, z: 602.5 }
  const village = { location_id, x: 1064, z: 755 }
  await createCampaign(admin, { code, state: {
    sessionCode: code, partyMemberIds: ids, activePlayerId: 'mirta', engine_mode: 'enforce',
    players: ids.map((id, i) => ({ id, character: id, hp: 20, maxHp: 20, speed: 30, x: 3+i, y: 3, inventory: [] })),
    scene: { title: 'Пристань', location: 'Митглайд', location_id, turn: 1, cells: [] },
    mechanics: { positions: { mirta: { x: 3, y: 3, world: south }, runa: { x: 4, y: 3, world: village } } },
  } })
  const { client } = await addPlayer(server, admin, code, { heroIds: ['mirta'] })
  const { client: other } = await addPlayer(server, admin, code, { heroIds: ['runa'] })
  const trip = (ferry_from, actor_id = 'mirta') => ({ command_type: 'MoveActor', actor_id, world_walk: { version: 1, ferry_from } })
  const go = () => sendCommand(client, code, 'go', trip('south'))
  assert.equal((await sendCommand(other, code, 'foreign', trip('south'))).body.code, 'ACTOR_FORBIDDEN')
  assert.equal((await sendCommand(other, code, 'remote', trip('south', 'runa'))).body.code, 'FERRY_TOO_FAR')
  const forged = trip('south')
  forged.world_walk.path = [{ x: 1050, z: 700 }]
  assert.equal((await sendCommand(client, code, 'forged', forged)).body.code, 'INVALID_WORLD_WALK')
  const moved = expectStatus(await go()).authoritative_state
  assert.equal(moved.scene.location_id, location_id)
  assert.deepEqual(moved.mechanics.positions.mirta.world, north)
  await server.restart()
  assert.equal(expectStatus(await go()).idempotent_replay, true)
  assert.equal(expectStatus(await sendCommand(client, code, 'go', trip('north')), 409).code, 'IDEMPOTENCY_CONFLICT')
  assert.equal((await sendCommand(client, code, 'stale', trip('south'))).body.code, 'FERRY_TOO_FAR')
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state.mechanics.positions.mirta.world, north)
  assert.deepEqual(replay.state.mechanics.positions.runa.world, village)
  const back = expectStatus(await sendCommand(client, code, 'back', trip('north'))).authoritative_state
  assert.deepEqual(back.mechanics.positions.mirta.world, south)
  const journal = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(journal.state.mechanics.positions.mirta.world, south)
  assert.deepEqual(journal.events.filter(e => e.payload?.house_rule_id === 'skazanie:mittlayd-ferry-v1').map(e => e.payload.ferry_from), ['south', 'north'])
})

test('После разлива два героя выходят на северный берег без переписывания старых позиций', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-flooded-bank-' })
  const { client: admin } = await setupAdmin(server)
  const code = 'MITT-BANK', ids = ['mirta', 'runa']
  const location_id = 'astohan-mittlayd'
  const north = { location_id, x: 1017.25, z: 602.5 }
  const oldDock = { location_id, x: 1033.6, z: 640.1 }
  const oldBank = { location_id, x: 1029, z: 630 }
  await createCampaign(admin, { code, state: {
    sessionCode: code, partyMemberIds: ids, activePlayerId: 'mirta', engine_mode: 'enforce',
    players: ids.map((id, i) => ({ id, character: id, hp: 20, maxHp: 20, speed: 30, x: 3+i, y: 3, inventory: [] })),
    scene: { title: 'Пристань', location: 'Митглайд', location_id, turn: 1, cells: [] },
    enemies: [{ id: 'hidden', name: 'Часовой', hp: 10, maxHp: 10, x: 8, y: 4, visibility: 'gm_only' }],
    mechanics: { positions: {
      mirta: { x: 3, y: 3, world: oldDock }, runa: { x: 4, y: 3, world: oldBank },
      hidden: { x: 8, y: 4, world: oldBank },
    } },
  } })
  const { client } = await addPlayer(server, admin, code, { heroIds: ['mirta'] })
  const { client: other } = await addPlayer(server, admin, code, { heroIds: ['runa'] })
  const room = async who => expectStatus(await who.get('/api/rooms/' + code)).state.mechanics.positions
  const stored = async () => (await readJournal(server, code, { useSnapshots: false })).state.mechanics.positions
  await server.restart()
  assert.deepEqual((await room(client)).mirta.world, north)
  assert.deepEqual((await room(other)).runa.world, north)
  assert.deepEqual((await stored()).mirta.world, oldDock)
  assert.deepEqual((await stored()).runa.world, oldBank)
  assert.deepEqual((await stored()).hidden.world, oldBank)
  for (const who of [client, other]) assert.equal((await room(who)).hidden, undefined)
  const step = { command_type: 'MoveActor', actor_id: 'runa', world_walk: { version: 1, path: [{ x: 1017.5, z: 603.1 }] } }
  assert.equal((await sendCommand(client, code, 'foreign', step)).body.code, 'ACTOR_FORBIDDEN')
  expectStatus(await sendCommand(other, code, 'leave', step))
  assert.deepEqual((await stored()).mirta.world, oldDock)
  expectStatus(await sendCommand(client, code, 'return', { command_type: 'MoveActor', actor_id: 'mirta', world_walk: { version: 1, ferry_from: 'north' } }))
  await server.restart()
  assert.deepEqual((await room(other)).runa.world, { location_id, ...step.world_walk.path[0] })
  assert.deepEqual((await room(client)).mirta.world, { location_id, x: 1046.7, z: 670.3 })
})
