import assert from 'node:assert/strict'
import test from 'node:test'
import { createCampaignState, editMap, normalizeCampaignState, replayEvents, resolveCommand, resolveCommands } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'COUNCIL-SEATS'
const players = ['lada', 'mir'].map((id, i) => ({
  id, character: i ? 'Мирт' : 'Лада', name: i ? 'Мирт' : 'Лада', characterClass: 'fighter', level: 7,
  hp: 60, maxHp: 60, armor: 16, inventory: [], abilities: { str: 16, dex: 10, con: 14, int: 9, wis: 10, cha: 10 },
}))

async function council(t) {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-seating-' })
  const { client: gm } = await setupAdmin(server)
  const state = await normalizeCampaignState(await createCampaignState({
    code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players, campaignMode: 'adventure',
  }))
  await createCampaign(gm, { code, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const users = []
  for (const { id } of players) {
    const { client } = await addPlayer(server, gm, code, { heroIds: [id] })
    users.push({
      room: async () => expectStatus(await client.get('/api/rooms/' + code)).state,
      command: (key, input) => sendCommand(client, code, key, { actor_id: id, ...input }),
      say: (key, action) => client.post('/api/narrate', { campaign_id: code, actor_id: id, action, idempotency_key: key }),
    })
  }
  const advance = key => sendCommand(gm, code, key, { command_type: 'AdvanceTime', actor_id: 'lada', amount: 1, unit: 'minute' })
  return { server, users, advance }
}

const chair = intent => ({ command_type: 'OperateSceneObject', prop_id: 'war-table', intent })
const step = (x, y) => ({ command_type: 'MoveActor', to: { x, y } })
const pose = (state, id) => state.players.find(p => p.id === id)?.seat_id
const npc = (state, name) => state.scene_npcs.find(n => n.id === 'astohan-' + name)

test('Стулья совета общие для двух героев, свободной заявки, команды и полного replay', { timeout: runnerTimeout(120_000) }, async t => {
  const { server, users: [a, b] } = await council(t)
  assert.equal((await b.command('forged', { ...chair('sit'), actor_id: 'lada' })).status, 403)
  assert.equal((await a.command('far', chair('sit'))).body.code, 'SCENE_OBJECT_OUT_OF_REACH')
  expectStatus(await a.command('near', step(10, 9)))
  const sit = () => a.command('sit', { ...chair('sit'), seat_id: 'council-east-north' })
  expectStatus(await sit())
  expectStatus(await sit())
  assert.equal((await a.command('sit', chair('stand'))).status, 409)
  for (const viewer of [a, b]) {
    const room = await viewer.room()
    assert.equal(pose(room, 'lada'), 'council-west-south')
    assert.equal(room.mechanics.council_seats, undefined)
    assert.ok(room.messages.some(message => message.text.includes('Лада садится за стол совета')))
  }
  assert.ok((await b.command('occupied', step(10, 9))).status >= 400)
  await server.restart()
  assert.equal(pose(await b.room(), 'lada'), 'council-west-south')
  expectStatus(await a.say('stand-text', 'Встаю из-за стола.'))
  assert.equal(pose(await b.room(), 'lada'), undefined)
  expectStatus(await a.say('sit-text', 'Сажусь за стол.'))
  assert.equal(pose(await b.room(), 'lada'), 'council-west-south')
  expectStatus(await b.command('second-approach', step(10, 7)))
  expectStatus(await b.command('second-sit', chair('sit')))
  assert.equal(pose(await a.room(), 'mir'), 'council-west-north')
  expectStatus(await a.command('micro', {
    ...step(10, 9), walk: { from: { x: 10.5, y: 9.5 }, location_id: 'astohan-stormberg', x: 10.4, y: 9.5 },
  }))
  assert.equal(pose(await b.room(), 'lada'), undefined)
  assert.equal(pose(await b.room(), 'mir'), 'council-west-north')
  expectStatus(await b.command('second-stand', chair('stand')))
  const { state, events } = await readJournal(server, code, { useSnapshots: false })
  assert.equal(state.mechanics.council_seats?.mir, undefined)
  assert.equal(state.mechanics.council_seats?.lada, undefined)
  assert.equal(events.filter(e => e.event_type === 'CouncilSeatChanged').length, 5)
})

test('У стола придворные обходят друг друга по очереди, а Арес сохраняет свой пост', { timeout: runnerTimeout(120_000) }, async t => {
  const { server, users: [a, b], advance } = await council(t)
  const before = await a.room()
  for (const y of [9, 8, 7]) expectStatus(await a.command('walk-' + y, step(10, y)))
  const first = await a.room()
  assert.equal(npc(first, 'mira').seat_id, 'council-east-north')
  assert.deepEqual(npc(first, 'mira'), npc(await b.room(), 'mira'))
  for (let i = 0; i < 6; i++) expectStatus(await advance('round-' + i))
  const after = await b.room()
  assert.deepEqual(npc(before, 'ares'), npc(after, 'ares'))
  assert.deepEqual(after.scene_npcs, (await a.room()).scene_npcs)
  await server.restart()
  assert.deepEqual(after.scene_npcs, (await a.room()).scene_npcs)
  const { events, state } = await readJournal(server, code, { useSnapshots: false })
  const walks = events.filter(e => e.event_type === 'NpcMoved')
  assert.deepEqual(new Set(walks.map(e => e.payload.npc_id)), new Set(['astohan-mira', 'astohan-oren', 'astohan-ivara']))
  for (const { payload: p, visibility } of walks) {
    assert.equal(visibility, 'gm_only')
    assert.equal(Math.abs(p.x - p.from.x) + Math.abs(p.y - p.from.y), 1)
  }
  for (const post of state.npc_world.placements) {
    const actor = after.scene_npcs.find(n => n.id === post.npc_id)
    assert.deepEqual([actor.x, actor.y], [post.x, post.y])
  }
})

test('Стена, туман, другая карта и занятая клетка закрывают посадку, опрокидывание освобождает стул', { timeout: runnerTimeout(90_000) }, async () => {
  const state = await normalizeCampaignState(await createCampaignState({
    code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players, campaignMode: 'adventure',
  }))
  const place = (id, x, y) => {
    Object.assign(state.players.find(p => p.id === id), { x, y })
    state.mechanics.positions[id] = { x, y }
  }
  const sit = game => resolveCommand({ ...chair('sit'), actor_id: 'lada' }, game, { context: { isAdmin: true } })
  place('lada', 10, 9)
  const seated = await sit(state)
  assert.equal(seated.state.mechanics.council_seats.lada, 'council-west-south')
  assert.deepEqual(seated.state.mechanics.positions, state.mechanics.positions)
  assert.deepEqual(seated.state.mechanics.resources, state.mechanics.resources)
  for (const change of [
    { cell: [11, 9, { revealed: false }] },
    { cell: [10, 9, { revealed: false }] },
    { edge: [10, 9, 11, 9, { kind: 'wall', blocksMove: true, blocksSight: true }] },
  ]) {
    const blocked = structuredClone(state)
    Object.assign(blocked.scene, await editMap(blocked.scene.map, [change]))
    await assert.rejects(sit(blocked), { code: 'SEAT_UNAVAILABLE' })
  }
  const combat = await replayEvents(seated.state, [{
    event_type: 'CombatStarted', payload: { initiative: [{ actor_id: 'lada' }], active_index: 0 },
  }])
  assert.equal(combat.mechanics.council_seats, undefined)
  await assert.rejects(sit(combat), { code: 'SEAT_DURING_COMBAT' })
  const down = await replayEvents(seated.state, [{
    event_type: 'DamageApplied', target_ids: ['lada'], payload: { hp_before: 60, hp_after: 0, applied: 60 },
  }])
  assert.equal(down.mechanics.council_seats, undefined)
  const damaged = structuredClone(state)
  damaged.scene.map.props.find(p => p.id === 'war-table').hp = 10
  await assert.rejects(sit(damaged), { code: 'SEAT_UNAVAILABLE' })
  const wrong = structuredClone(state)
  wrong.scene.map.seed = 'other-map'
  await assert.rejects(sit(wrong), { code: 'SEAT_UNAVAILABLE' })
  place('mir', 10, 9)
  await assert.rejects(sit(state), { code: 'SEAT_OCCUPIED' })
  const toppled = await replayEvents(seated.state, [{
    event_type: 'SceneObjectStateChanged', actor_id: 'mir', payload: { prop_id: 'war-table', state: 'toppled', success: true },
  }])
  assert.equal(toppled.mechanics.council_seats, undefined)
  await assert.rejects(sit(toppled), { code: 'SEAT_UNAVAILABLE' })
  // Собеседник рядом со вторым героем ждёт даже во время хода первого.
  place('mir', 14, 8)
  const wait = await resolveCommands([{ command_type: 'AdvanceTime', actor_id: 'lada', amount: 1, unit: 'minute' }], state, { context: { isAdmin: true } })
  assert.ok(!wait.events.some(e => e.event_type === 'NpcMoved'))
})
