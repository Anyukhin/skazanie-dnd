import assert from 'node:assert/strict'
import test from 'node:test'
import { tacticalMap } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const point = (x, y) => ({ x, y })
const move = (from, x, y, extra = {}) => ({
  command_type: 'MoveActor', actor_id: 'hero', to: point(Math.floor(x), Math.floor(y)),
  walk: { location_id: 'hall', level_index: 0, from, x, y, ...extra },
})

test('Свободная ходьба проверяет весь путь, подтверждает позицию двум игрокам и сохраняет её при переподключении', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { dice: { rules: [{ sides: 20, value: 'max' }] } })
  const { client: gm } = await setupAdmin(server)
  const code = 'WALK-ROOM'
  const { map, cells } = await tacticalMap({ width: 11, height: 7, locationId: 'hall', fill: { passable: true, revealed: true } })
    .cell(1, 2, { revealed: false })
    .cell(4, 1, { passable: false })
    .door({ id: 'exit', x: 2, y: 2, dir: 'e', state: 'closed', blocksMove: true, blocksSight: true })
    .edge(2, 1, 2, 2, { kind: 'wall', blocksMove: true, blocksSight: true })
    .prop({ id: 'pillar', assetId: 'pillar', x: 2.5, y: 4.5, blocksMove: true, footprint: [point(2, 4)] })
    .build()
  const hero = (id, x, y) => ({
    id, x, y, name: id, character: id, characterClass: 'fighter', level: 4, hp: 32, maxHp: 32,
    inventory: [], speed: 30, abilities: { str: 14, dex: 18, con: 14, int: 10, wis: 10, cha: 10 },
  })
  await createCampaign(gm, { code, state: {
    sessionCode: code, campaign: 'Галерея', ruleset_id: 'dnd_5e_2014', players: [hero('hero', 2, 2), hero('ally', 1, 3)],
    activePlayerId: 'hero', partyMemberIds: ['hero', 'ally'], scene: { turn: 1, location_id: 'hall', location: 'Зал', map, cells },
    mechanics: { combat: { active: false } }, enemies: [], entities: [], messages: [], battleLog: [], state_version: 0,
  } })
  const { client: owner } = await addPlayer(server, gm, code, { heroIds: ['hero'] })
  const { client: guest } = await addPlayer(server, gm, code, { heroIds: ['ally'] })
  const send = (key, command) => sendCommand(owner, code, key, command)
  const view = async client => expectStatus(await client.get('/api/rooms/' + code)).state
  const position = state => state.mechanics.positions.hero
  const origin = point(2.5, 2.5)
  const start = await readJournal(server, code)
  const adjust = move(origin, 2.67, 2.41)
  assert.equal((await sendCommand(guest, code, 'foreign', adjust)).status, 403)
  for (const [label, command] of [
    ['door', move(origin, 3.5, 2.5)], ['corner', move(origin, 3.5, 3.5)],
    ['overlap', move(origin, 2.91, 2.45)], ['wall', move(origin, 2.5, 1.4)],
    ['fog', move(origin, 1.5, 2.5)], ['pillar', move(origin, 2.5, 5.4)],
    ['occupied', move(origin, 1.5, 3.5, { via: [point(2.5, 3.5)] })],
    ['detour', move(origin, 2.5, 3.5, { via: [point(3.5, 2.5)] })],
    ['distance', move(origin, 9.5, 2.5)], ['scene', move(origin, 2.6, 2.5, { location_id: 'other' })],
    ['floor', move(origin, 2.6, 2.5, { level_index: 1 })], ['stale', move(point(2.6, 2.4), 2.7, 2.6)],
    ['fake-cell', { ...adjust, to: point(2, 3) }], ['text', move(origin, 2.7, 2.5, { x: '2.7' })],
    ['size', move(origin, 2.7, 2.5, { via: Array(25).fill(origin) })],
  ]) {
    const response = await send('denied-' + label, command)
    assert.equal(response.status, 400, label + ' ' + JSON.stringify(response.body?.code))
  }
  assert.deepEqual((await readJournal(server, code)).events, start.events)
  const first = expectStatus(await send('short', adjust))
  assert.deepEqual(position(first.authoritative_state), { x: 2, y: 2, walk: point(2.67, 2.41) })
  assert.deepEqual(first.mechanics.map(e => e.event_type), ['ActorWalkAdjusted'])
  assert.deepEqual(position(await view(guest)), position(first.authoritative_state))
  assert.equal(expectStatus(await send('short', adjust)).idempotent_replay, true)
  assert.equal(expectStatus(await send('short', move(origin, 2.66, 2.41)), 409).code, 'IDEMPOTENCY_CONFLICT')
  const turn = move(point(2.67, 2.41), 3.61, 3.62, { via: [point(2.5, 3.62)] })
  const second = expectStatus(await send('turn', turn))
  const moved = second.mechanics.find(e => e.event_type === 'ActorMoved')
  assert.deepEqual(moved.payload.path, [point(2, 3), point(3, 3)])
  assert.equal(moved.payload.walk_version, 1)
  assert.equal(second.mechanics.filter(e => e.event_type === 'TimeAdvanced').length, 1)
  assert.deepEqual(position(second.authoritative_state), { x: 3, y: 3, walk: point(3.61, 3.62) })
  assert.equal(expectStatus(await send('turn', { ...turn, walk: { ...turn.walk, via: [point(2.5, 3.51)] } }), 409).code, 'IDEMPOTENCY_CONFLICT')
  const diagonal = move(point(3.61, 3.62), 4.43, 4.44)
  const result = expectStatus(await send('diagonal', diagonal))
  assert.deepEqual(position(result.authoritative_state), { x: 4, y: 4, walk: point(4.43, 4.44) })
  for (const client of [owner, guest]) {
    const state = await view(client)
    assert.deepEqual(position(state), position(result.authoritative_state))
    assert.equal(state.battleLog.length, 0)
    assert.equal(state.messages.length, 0)
  }
  const journal = await readJournal(server, code)
  assert.deepEqual((await readJournal(server, code, { useSnapshots: false })).state, journal.state)
  await server.restart()
  assert.deepEqual(position(await view(guest)), position(result.authoritative_state))
  assert.equal(expectStatus(await send('diagonal', diagonal)).idempotent_replay, true)
  assert.deepEqual((await readJournal(server, code)).events, journal.events)
  const clicked = expectStatus(await send('click', { command_type: 'MoveActor', actor_id: 'hero', to: point(5, 4) }))
  assert.deepEqual(position(clicked.authoritative_state), point(5, 4))
  assert.equal(clicked.authoritative_state.battleLog.at(-1)?.type, 'move')
})

test('Днём в лесу ходьба открывает просеку до преграды, а начало боя отменяет смещение', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { dice: { rules: [{ sides: 20, value: 'max' }] } })
  const { client: gm } = await setupAdmin(server)
  const code = 'WALK-FOREST'
  const { map, cells } = await tacticalMap({ width: 18, height: 7, locationId: 'forest', theme: 'forest', sizeClass: 'region', fill: { passable: true } })
    .cell(1, 2, { revealed: true }).cell(2, 2, { revealed: true }).cell(1, 3, { revealed: true })
    .cell(2, 1, { revealed: true })
    .prop({ id: 'birch', assetId: 'tree_birch', x: 4.5, y: 3.5, blocksMove: true, footprint: [point(4, 3)] })
    .prop({ id: 'secret-pillar', assetId: 'pillar', x: 6.5, y: 4.5, blocksMove: true, footprint: [point(6, 4)] })
    .build()
  map.zones = [{ id: 'meadow', kind: 'exterior', material: 'earth', lightLevel: 'bright', floorDirection: 'horizontal', label: 'Просека' }]
  map.layers.zoneId = 1
  const hero = (id, y) => ({
    id, x: 1, y, name: id, character: id, characterClass: 'fighter', level: 4, hp: 32, maxHp: 32,
    inventory: [], speed: 30, abilities: { str: 14, dex: 18, con: 14, int: 10, wis: 10, cha: 10 },
  })
  await createCampaign(gm, { code, state: {
    sessionCode: code, campaign: 'Лес', ruleset_id: 'dnd_5e_2014', players: [hero('hero', 2), hero('ally', 3)],
    activePlayerId: 'hero', partyMemberIds: ['hero', 'ally'], scene: { turn: 1, location_id: 'forest', location: 'Лес', map, cells },
    mechanics: { world_time: { elapsed_minutes: 240 }, weather_pins: [{ day: 0, weather: 'clear' }], combat: { active: false } },
    enemies: [
      { id: 'raider', name: 'Разбойник', hp: 16, maxHp: 16, x: 2, y: 1, armor: 12, alive: true },
      { id: 'unseen-foe', name: 'Тайный дозорный', hp: 16, maxHp: 16, x: 5, y: 4, armor: 12, alive: true },
    ],
    entities: [], messages: [], battleLog: [], state_version: 0,
  } })
  const { client: owner } = await addPlayer(server, gm, code, { heroIds: ['hero'] })
  const { client: guest } = await addPlayer(server, gm, code, { heroIds: ['ally'] })
  const send = (key, command) => sendCommand(owner, code, key, command)
  const step = (x, y) => move(point(1.5, 2.5), x, y, { location_id: 'forest' })
  const secret = /secret-pillar|unseen-foe|Тайный дозорный/
  const before = await readJournal(server, code)
  for (const [label, command] of [['fog', step(3.5, 2.5)], ['prop', step(6.5, 4.5)], ['foe', step(5.5, 4.5)]]) {
    const response = await send('hidden-' + label, command)
    assert.equal(response.status, 400)
    assert.doesNotMatch(response.text, secret)
    assert.equal(response.body.code, 'WALK_BLOCKED')
  }
  assert.deepEqual((await readJournal(server, code)).events, before.events)
  const walk = expectStatus(await send('path', step(2.54, 2.52)))
  const revealed = walk.mechanics.find(e => e.event_type === 'AreaRevealed').payload.cells
  assert.ok(revealed.some(cell => cell.x === 14 && cell.y === 2))
  assert.ok(!revealed.some(cell => cell.x === 15 && cell.y === 2))
  assert.doesNotMatch(JSON.stringify(walk), secret)
  for (const client of [owner, guest]) {
    const room = expectStatus(await client.get('/api/rooms/' + code)).state
    assert.deepEqual(room.mechanics.positions.hero.walk, point(2.54, 2.52))
    assert.doesNotMatch(JSON.stringify(room), secret)
  }
  const battle = expectStatus(await send('battle', { command_type: 'StartCombat', actor_id: 'hero' }))
  assert.ok(battle.mechanics.some(e => e.event_type === 'CombatStarted'))
  assert.deepEqual(battle.authoritative_state.mechanics.positions.hero, point(2, 2))
  const journal = await readJournal(server, code)
  const late = await send('late', move(point(2.54, 2.52), 2.7, 2.5, { location_id: 'forest' }))
  assert.equal(late.status, 400)
  assert.deepEqual((await readJournal(server, code)).events, journal.events)
  assert.deepEqual((await readJournal(server, code, { useSnapshots: false })).state, journal.state)
})
