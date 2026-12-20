import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { createCampaignState } from './kit/fixtures.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

test('Граница Митглайда. Отказ сохраняет шаг, согласие переносит обоих на дорогу', { timeout: runnerTimeout(150_000) }, async t => {
  const code = 'ROAD-VOTE', lake = 'astohan-mirror-lake', town = 'astohan-mittlayd'
  const ids = ['mirta', 'runa']
  const players = ids.map(id => ({ id, character: id, characterClass: 'fighter', level: 7, hp: 60, maxHp: 60, inventory: [] }))
  const state = await createCampaignState({ code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014', players })
  delete state.ares_departure_required
  Object.assign(state.scene, { location_id: lake, location: 'Озеро Двух Отражений' })
  state.worldMap.currentLocationId = lake
  state.mechanics.positions = Object.fromEntries(ids.map((id, i) => [id, {
    x: 3 + i, y: 3, world: { location_id: lake, x: 1064, z: 705 - i },
  }]))
  const server = await startTestServer(t, { storagePrefix: 'skazanie-travel-vote-' })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const { client: a } = await addPlayer(server, admin, code, { heroIds: ['mirta'] })
  const { client: b } = await addPlayer(server, admin, code, { heroIds: ['runa'] })
  const room = async who => expectStatus(await who.get('/api/rooms/' + code)).state
  const walk = (who, actor_id, key, z) => sendCommand(who, code, key, {
    command_type: 'MoveActor', actor_id, world_walk: { version: 1, path: [{ x: 1064, z }] },
  })
  expectStatus(await walk(a, 'mirta', 'approach', 709))
  expectStatus(await sendCommand(a, code, 'turns', { command_type: 'StartWorldTurns', actor_id: 'mirta' }))
  const before = await room(a)
  assert.equal(before.mechanics.world_turns.actor_id, 'mirta')
  for (const choice of ['decline', 'accept']) {
    const step = () => walk(a, 'mirta', 'step-' + choice, 713)
    const opened = expectStatus(await step()).authoritative_state.agentInteraction
    assert.equal(opened.destinationLocationId, town)
    assert.equal(opened.requiredVotes, 2)
    assert.ok(opened.eligibleVoterIds.every(id => id.startsWith('account:')))
    assert.deepEqual(opened.worldTravel.point, { location_id: town, x: 1064, z: 713 })
    assert.equal((await room(b)).agentInteraction.id, opened.id)
    assert.equal(expectStatus(await step()).idempotent_replay, true)
    assert.equal((await walk(a, 'mirta', 'again-' + choice, 713)).body.code, 'PARTY_DECISION_CONFLICT')
    const vote = (who, actor_id, option_id) => who.post('/api/campaigns/' + code + '/party-decisions/' + opened.id + '/votes', {
      actor_id, option_id, idempotency_key: choice + '-' + actor_id,
    })
    expectStatus(await vote(a, 'mirta', 'accept'))
    assert.equal((await room(b)).scene.location_id, lake)
    if (choice === 'accept') await server.restart()
    expectStatus(await vote(b, 'runa', choice))
    for (const who of [a, b]) {
      const current = await room(who)
      assert.ok(!current.agentInteraction)
      assert.equal(current.scene.location_id, choice === 'accept' ? town : lake)
      if (choice === 'decline') assert.deepEqual(current.mechanics.world_turns, before.mechanics.world_turns)
      for (const id of ids) assert.deepEqual(current.mechanics.positions[id].world,
        choice === 'accept' ? { location_id: town, x: 1064, z: 713 } : before.mechanics.positions[id].world)
    }
  }
  expectStatus(await walk(b, 'runa', 'next', 715))
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(replay.state.mechanics.positions.runa.world.z, 715)
  assert.equal(replay.state.mechanics.positions.mirta.world.z, 713)
})

const code = 'WORLD-STEP'
const city = 'astohan-stormberg'
const watch = 'astohan-ash-watch'

test('Прогулка по ходам. Два игрока, общий остаток движения, повтор и перезапуск', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-world-turns-' })
  const { client: admin } = await setupAdmin(server)
  const code = 'CITY-TURNS', ids = ['mirta', 'runa']
  await createCampaign(admin, { code, state: {
    sessionCode: code, partyMemberIds: ids, activePlayerId: 'mirta', engine_mode: 'enforce',
    players: ids.map((id, i) => ({ id, character: id, hp: 20, maxHp: 20, speed: 30, x: 3+i, y: 3, inventory: [] })),
    scene: { title: 'Площадь', location: 'Штормберг', location_id: city, turn: 1, cells: [] },
    mechanics: { positions: { mirta: { x: 3, y: 3 }, runa: { x: 4, y: 3 } } },
  } })
  const { client } = await addPlayer(server, admin, code, { heroIds: ['mirta'] })
  const { client: other } = await addPlayer(server, admin, code, { heroIds: ['runa'] })
  const send = (who, key, command_type, actor_id, args = {}) => sendCommand(who, code, key, { command_type, actor_id, ...args })
  const walk = z => ({ world_walk: { version: 1, path: [{ x: 1104, z }] } })
  const room = async who => expectStatus(await who.get('/api/rooms/' + code)).state.mechanics
  assert.equal((await send(other, 'foreign', 'StartWorldTurns', 'mirta')).body.code, 'ACTOR_FORBIDDEN')
  const start = () => send(client, 'start', 'StartWorldTurns', 'mirta', { remaining_m: 999, order: ['runa'] })
  const initial = expectStatus(await start()).authoritative_state.mechanics.world_turns
  assert.deepEqual(initial.order, ids)
  assert.equal(initial.actor_id, 'mirta')
  assert.equal(initial.round, 1)
  assert.deepEqual((await room(other)).world_turns, initial)
  assert.equal((await send(other, 'early', 'MoveActor', 'runa', walk(221))).body.code, 'NOT_WORLD_TURN')
  assert.equal((await send(other, 'skip', 'EndWorldTurn', 'runa')).body.code, 'NOT_WORLD_TURN')
  const move = () => send(client, 'walk', 'MoveActor', 'mirta', walk(216))
  const moved = expectStatus(await move()).authoritative_state.mechanics.world_turns
  assert.ok(Math.abs(moved.remaining_m - 1.144) < 1e-8)
  assert.equal((await send(client, 'long', 'MoveActor', 'mirta', walk(220))).body.code, 'SPEED_EXCEEDED')
  await server.restart()
  assert.equal(expectStatus(await move()).idempotent_replay, true)
  assert.equal(expectStatus(await start()).idempotent_replay, true)
  assert.equal(expectStatus(await send(client, 'start', 'EndWorldTurn', 'mirta'), 409).code, 'IDEMPOTENCY_CONFLICT')
  assert.deepEqual((await room(other)).world_turns, moved)
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state.mechanics.world_turns, moved)
  const next = expectStatus(await send(client, 'pass', 'EndWorldTurn', 'mirta')).authoritative_state.mechanics.world_turns
  assert.equal(next.actor_id, 'runa')
  assert.deepEqual((await room(other)).world_turns, next)
  expectStatus(await send(other, 'next', 'MoveActor', 'runa', walk(220)))
  expectStatus(await send(client, 'stop', 'StopWorldTurns', 'mirta'))
  assert.equal((await room(other)).world_turns, undefined)
  expectStatus(await send(client, 'free', 'MoveActor', 'mirta', walk(224)))
})

test('«Медный якорь». Лестница, разные этажи двух героев, повтор и перезапуск', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-upper-floor-' })
  const { client: admin } = await setupAdmin(server)
  const code = 'CITY-STAIRS', ids = ['mirta', 'runa']
  const start = { location_id: city, x: 1121.4, z: 207.43 }
  const cook = { location_id: city, x: 1128.55, z: 210.65 }
  await createCampaign(admin, { code, state: {
    sessionCode: code, partyMemberIds: ids, activePlayerId: 'mirta', engine_mode: 'enforce',
    players: ids.map((id, i) => ({ id, character: id, hp: 20, maxHp: 20, x: 3+i, y: 3, inventory: [] })),
    scene: { title: 'Таверна', location: 'Штормберг', location_id: city, turn: 1, cells: [] },
    mechanics: { positions: {
      mirta: { x: 3, y: 3, world: start }, runa: { x: 4, y: 3, world: cook },
    } },
  } })
  const { client } = await addPlayer(server, admin, code, { heroIds: ['mirta'] })
  const { client: other } = await addPlayer(server, admin, code, { heroIds: ['runa'] })
  const walk = path => ({ command_type: 'MoveActor', actor_id: 'mirta', world_walk: { version: 1, path } })
  const climb = walk([
    { x: 1125, z: 207.43, floor: 1 }, { x: 1128.55, z: 207.43, floor: 1 },
    { x: 1128.55, z: 210.65, floor: 1 },
  ])
  const move = () => sendCommand(client, code, 'climb', climb)
  assert.equal((await sendCommand(other, code, 'foreign', climb)).body.code, 'ACTOR_FORBIDDEN')
  assert.equal((await sendCommand(client, code, 'spoof', walk([{ x: 1121.6, z: 207.43, floor: 1 }]))).body.code, 'WORLD_WALK_BLOCKED')
  const high = expectStatus(await move()).authoritative_state
  assert.deepEqual(high.mechanics.positions.mirta.world, { ...cook, floor: 1 })
  const merchant = 'astohan-stormberg-tavern-3', base = '/api/campaigns/' + code
  const talk = (who, actor) => who.get(base + '/world-dialogue?actor_id=' + actor + '&resident_id=' + merchant + '-resident-0')
  const shop = (who, actor) => who.get(base + '/merchants/' + merchant + '?actor_id=' + actor)
  assert.equal(expectStatus(await talk(client, 'mirta'), 409).code, 'NPC_TOO_FAR')
  assert.equal((await shop(client, 'mirta')).body.code, 'MERCHANT_NOT_PRESENT')
  expectStatus(await shop(other, 'runa'))
  expectStatus(await talk(other, 'runa'))
  await server.restart()
  assert.equal(expectStatus(await move()).idempotent_replay, true)
  assert.equal(expectStatus(await sendCommand(client, code, 'climb', walk(climb.world_walk.path.map(({ x, z }) => ({ x, z })))), 409).code, 'IDEMPOTENCY_CONFLICT')
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state.mechanics.positions.mirta.world, { ...cook, floor: 1 })
  assert.deepEqual(replay.state.mechanics.positions.runa.world, cook)
  const down = walk([{ x: 1128.55, z: 207.43, floor: 1 }, { x: 1124.9, z: 207.43 }, { x: 1121.4, z: 207.43 }])
  assert.deepEqual(expectStatus(await sendCommand(client, code, 'down', down)).authoritative_state.mechanics.positions.mirta.world, start)
})

// Запись движения из точки появления через площадь по западному тракту.
// Координаты в метрах, каждый пакет короче серверного предела в 12 метров.
const road = [
  [1104, 216], [1095.13, 216], [1086.27, 216], [1077.4, 216],
  [1068.53, 216], [1059.67, 216], [1050.8, 216], [1041.96, 216.51],
  [1033.12, 217.17], [1024.49, 215.41], [1017.18, 210.45], [1010.7, 204.4],
  [1003.97, 198.64], [996.42, 194], [988.48, 190.07], [980.36, 186.5],
  [972.16, 183.13], [963.92, 179.86], [955.67, 176.61], [947.45, 173.29], [942, 171],
]

test('Штормберг. Шаг за границу Пепельной заставы, повтор, перезапуск и обратный путь', { timeout: runnerTimeout(150_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-travel-check-' })
  const { client: admin } = await setupAdmin(server)
  const players = [{
    id: 'mirta', character: 'Мирта', name: 'Мирта', hp: 30, maxHp: 30, armor: 14, inventory: [],
    abilities: { str: 12, dex: 12, con: 12, int: 12, wis: 12, cha: 12 },
  }]
  await createCampaign(admin, { code, bootstrap: {
    partyName: 'Дорога', worldTemplateId: 'astohan-plains', campaignMode: 'adventure', players,
  } })
  const { client } = await addPlayer(server, admin, code, { heroIds: ['mirta'] })
  const room = async () => expectStatus(await client.get('/api/rooms/' + code)).state
  const walk = async (prefix, path, destination) => {
    let changes = 0
    for (const [i, [x, z]] of path.entries()) {
      const command = { command_type: 'MoveActor', actor_id: 'mirta', world_walk: { version: 1, path: [{ x, z }] } }
      const step = () => sendCommand(client, code, prefix + i, command)
      const result = expectStatus(await step())
      if (result.mechanics.some(event => event.event_type === 'SceneAdvanced')) {
        changes++
        assert.equal(result.authoritative_state.scene.location_id, destination)
        assert.equal(expectStatus(await step()).idempotent_replay, true)
      }
    }
    assert.equal(changes, 1)
    const state = await room()
    assert.equal(state.scene.location_id, destination)
    assert.equal(state.mechanics.positions.mirta.world.location_id, destination)
  }

  assert.equal((await room()).scene.location_id, city)
  const beforeDeparture = await sendCommand(client, code, 'too-early', {
    command_type: 'MoveActor', actor_id: 'mirta', world_walk: { version: 1, path: [{ x: 1104, z: 216 }] },
  })
  assert.equal(expectStatus(beforeDeparture, 400).code, 'WORLD_DEPARTURE_REQUIRED')
  for (const option of ['task', 'depart']) {
    expectStatus(await sendCommand(client, code, option, {
      command_type: 'ChooseDialogueOption', npc_id: 'astohan-ares', actor_id: 'mirta', option_id: option,
    }))
  }
  await walk('out-', road, watch)
  await server.restart()
  assert.equal((await room()).scene.location_id, watch)
  await walk('back-', road.slice(0, -1).reverse(), city)
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(replay.events.filter(e => e.event_type === 'SceneAdvanced').length, 2)
  assert.equal(replay.state.worldMap.currentLocationId, city)
  assert.deepEqual(replay.state.mechanics.positions.mirta.world, { location_id: city, x: 1104, z: 216 })
})

test('Прыжок на прогулке проверяется по Силе героя и не повторяется после перезапуска', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-travel-jump-' })
  const { client: admin } = await setupAdmin(server)
  const code = 'WORLD-JUMP'
  const ids = ['mirta', 'runa']
  const start = { location_id: city, x: 1149.44, z: 239.17 }
  const landing = { x: 1149.44, z: 240.97 }
  await createCampaign(admin, { code, state: {
    sessionCode: code, partyMemberIds: ids, activePlayerId: 'mirta', engine_mode: 'enforce',
    players: ids.map((id, i) => ({
      id, character: id, hp: 20, maxHp: 20, x: 3+i, y: 3, inventory: [],
      abilities: { str: i ? 10 : 12, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    })),
    scene: { title: 'Площадь', location: 'Штормберг', location_id: city, turn: 1, cells: [] },
    mechanics: { positions: Object.fromEntries(ids.map((id, i) => [id, { x: 3+i, y: 3, world: start }])) },
  } })
  const { client } = await addPlayer(server, admin, code, { heroIds: ['mirta'] })
  const { client: other } = await addPlayer(server, admin, code, { heroIds: ['runa'] })
  const command = (actor_id, point) => ({ command_type: 'MoveActor', actor_id, world_walk: { version: 1, path: [point] } })
  const jump = { ...landing, jump: true }
  const go = () => sendCommand(client, code, 'jump', command('mirta', jump))
  assert.equal((await sendCommand(other, code, 'foreign', command('mirta', jump))).body.code, 'ACTOR_FORBIDDEN')
  assert.equal((await sendCommand(other, code, 'short', command('runa', jump))).body.code, 'WORLD_JUMP_DISTANCE')
  assert.equal((await sendCommand(client, code, 'walk', command('mirta', landing))).body.code, 'WORLD_WALK_BLOCKED')
  assert.equal((await sendCommand(client, code, 'spoof', command('mirta', { ...jump, jump: 1 }))).body.code, 'INVALID_WORLD_WALK')
  const after = expectStatus(await go()).authoritative_state
  assert.deepEqual(after.mechanics.positions.mirta.world, { location_id: city, ...landing })
  await server.restart()
  assert.equal(expectStatus(await go()).idempotent_replay, true)
  assert.equal(expectStatus(await sendCommand(client, code, 'jump', command('mirta', landing)), 409).code, 'IDEMPOTENCY_CONFLICT')
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(replay.events.filter(e => e.event_type === 'ActorWalkAdjusted').length, 1)
  assert.deepEqual(replay.state.mechanics.positions.mirta.world, after.mechanics.positions.mirta.world)
  assert.deepEqual(replay.state.mechanics.positions.runa.world, start)
})
