import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { worldChestState } from './kit/world-chest.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'WORLD-CHEST'
const container_id = 'world-chest-stormberg-square'
const heroes = ['runa', 'leif']
const open = { command_type: 'OpenWorldChest', actor_id: 'runa', container_id }
const chest = state => state.world_chests?.find(entry => entry.id === container_id)
const walk = (actor_id, x, z) => ({ command_type: 'MoveActor', actor_id, world_walk: { version: 1, path: [{ x, z }] } })

async function setup(t) {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-world-chest-' })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: worldChestState(code) })
  const { client: a } = await addPlayer(server, admin, code, { heroIds: ['runa'] })
  const { client: b } = await addPlayer(server, admin, code, { heroIds: ['leif'] })
  const room = async client => expectStatus(await client.get('/api/rooms/' + code)).state
  const send = (client, key, command) => sendCommand(client, code, key, command)
  return { server, a, b, room, send }
}

test('Сундук в Штормберге. Добыча на месте, два игрока, повтор и восстановление', { timeout: runnerTimeout(120000) }, async t => {
  const { server, a, b, room, send } = await setup(t)
  const before = await room(a)
  assert.equal(chest(before), undefined)
  assert.equal((await send(b, 'foreign', open)).body.code, 'ACTOR_FORBIDDEN')
  expectStatus(await send(b, 'far', { ...open, actor_id: 'leif' }), [400, 403])
  for (const [field, value] of Object.entries({
    world: { x: 1098, z: 203 }, x: 1098, floor: 1, role: 'admin', inventory: [], items: [], lines: [],
  })) {
    assert.equal((await send(a, 'spoof-' + field, { ...open, [field]: value })).body.code, 'LOOT_COMMAND_UNKNOWN_FIELD')
  }
  assert.equal((await room(a)).state_version, before.state_version)
  const stream = await b.fetch('/api/campaigns/' + code + '/stream', {
    headers: { Accept: 'text/event-stream' }, signal: AbortSignal.timeout(runnerTimeout(30000)),
  })
  assert.equal(stream.status, 200)
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
  t.after(() => reader.cancel().catch(() => {}))
  const opened = expectStatus(await send(a, 'open', open))
  const items = chest(opened.authoritative_state).items
  assert.deepEqual(items.map(item => item.quantity), [2, 2])
  const hidden = state => {
    assert.equal(chest(state)?.items, undefined)
    assert(!state.loot_containers.containers.some(container => container.id === container_id))
    for (const item of items) assert(!JSON.stringify(state).includes(item.item_instance_id))
  }
  hidden(before)
  hidden(await room(b))
  const foreignReplay = await send(b, 'open', { ...open, actor_id: 'leif' })
  assert.equal(expectStatus(foreignReplay, 409).code, 'IDEMPOTENCY_CONFLICT')
  for (const item of items) assert(!foreignReplay.text.includes(item.item_instance_id))
  let frames = ''
  while (!frames.includes(container_id) || !frames.endsWith('\n\n')) {
    const { done, value } = await reader.read()
    assert(!done, 'Поток второго игрока прервался до открытия сундука')
    frames += value.replaceAll('\r', '')
  }
  for (const item of items) assert(!frames.includes(item.item_instance_id))
  await reader.cancel()
  assert.equal(expectStatus(await send(a, 'open', open)).idempotent_replay, true)
  const lines = items.map(({ item_instance_id }) => ({ item_instance_id, quantity: 1 }))
  const take = { ...open, command_type: 'LootContainer', lines: [lines[0]] }
  assert.equal(expectStatus(await send(a, 'open', take), 409).code, 'IDEMPOTENCY_CONFLICT')
  for (const [key, extra] of Object.entries({
    foreign: { recipient_id: 'leif' }, fake: { lines: [{ item_instance_id: 'invented', quantity: 1 }] },
    partial: { lines: [lines[0], { ...lines[1], quantity: 99 }] }, long: { lines: Array(13).fill(lines[0]) },
    forge: { lines: [{ ...lines[0], snapshot: {} }] }, fraction: { lines: [{ ...lines[0], quantity: 0.1 }] },
  })) expectStatus(await send(a, key, { ...take, ...extra }), [400, 403])
  assert.deepEqual(chest(await room(a)).items, items)
  expectStatus(await send(a, 'away', walk('runa', 1098.2, 201.65)))
  hidden(await room(a))
  const repeated = expectStatus(await send(a, 'open', open))
  hidden(repeated.authoritative_state)
  assert(!JSON.stringify(repeated.mechanics).includes(lines[0].item_instance_id))
  expectStatus(await send(a, 'far-take', take), [400, 403])
  expectStatus(await send(a, 'back', walk('runa', 1098.2, 202.55)))
  expectStatus(await send(a, 'one', take))
  assert.deepEqual(chest(await room(a)).items.map(item => item.quantity), [1, 2])
  assert.equal(expectStatus(await send(a, 'one', { ...take, lines: [lines[1]] }), 409).code, 'IDEMPOTENCY_CONFLICT')
  hidden(await room(b))
  expectStatus(await send(b, 'closer', walk('leif', 1099.4, 203)))
  const remaining = chest(await room(b)).items.map(({ item_instance_id, quantity }) => ({ item_instance_id, quantity }))
  const results = await Promise.all([a, b].map((client, i) =>
    send(client, 'all-' + i, { ...take, actor_id: heroes[i], lines: remaining })))
  assert.equal(results.filter(result => result.status === 200).length, 1)
  expectStatus(results.find(result => result.status !== 200), [400, 409])
  await server.restart()
  assert.equal(expectStatus(await send(a, 'one', take)).idempotent_replay, true)
  assert.equal(chest(await room(b)).status, 'emptied')
  assert.equal((await send(a, 'reopen', open)).body.code, 'WORLD_CHEST_ALREADY_OPEN')
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(replay.events.filter(event => event.event_type === 'LootContainerCreated').length, 1)
  assert.equal(replay.events.filter(event => event.event_type === 'LootContainerTaken').length, 2)
  const inventory = replay.state.players.flatMap(hero => hero.inventory)
  for (const item of items) {
    assert.equal(inventory.filter(entry => entry.catalog_id === item.catalog_id).reduce((sum, entry) => sum + entry.quantity, 0), 2)
  }
})
