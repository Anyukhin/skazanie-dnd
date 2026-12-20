import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, sendCommand, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { buildCombatLabState } from './kit/fixtures.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const pickup = (actor_id, card) => ({
  command_type: 'LootContainer', actor_id, container_id: card.id,
  lines: [{ item_instance_id: card.items[0].item_instance_id, quantity: 1 }],
})

test('Бросок предмета в кампании разделяет видимость, досягаемость и владение', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const code = 'THROW-ITEM'
  const state = await buildCombatLabState({
    mapId: 'open-courtyard',
    party: [[1, 2], [3, 1], [2, 3]].map(([x, y]) => ({ source: 'class', classId: 'fighter', level: 3, x, y })),
    enemies: [{ monsterId: 'dnd_5e_2014:monster:goblin', x: 8, y: 5 }],
  })
  const [actor, target, blind] = state.players.map(p => p.id)
  const ids = [actor, target, blind, state.enemies[0].id]
  state.sessionCode = code
  state.partyMemberIds = [actor, target, blind]
  state.activePlayerId = actor
  state.players[0].inventory.push({ id: 'my-food', catalog_id: 'srd_5_2_1:rations-one-day', name: 'Сухой паёк', type: 'consumable', quantity: 2, weight: 2 })
  state.mechanics.conditions = { [blind]: [{ id: 'blinded' }] }
  state.mechanics.combat = {
    active: true, active_index: 0, round: 1, initiative: ids.map((actor_id, i) => ({ actor_id, total: 20 - i })),
    action_economy: Object.fromEntries(ids.map(id => [id, { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 }])),
  }
  await createCampaign(admin, { code, state })
  const seat = async hero => (await addPlayer(server, admin, code, { heroIds: [hero] })).client
  const source = await seat(actor)
  const ally = await seat(target)
  const observer = await seat(blind)
  const view = async client => expectStatus(await client.get('/api/rooms/' + code)).state
  assert.ok((await view(source)).mechanics.combat.throw_item_options.some(o => o.item_id === 'my-food'))
  assert.equal((await view(ally)).mechanics.combat.throw_item_options, undefined)
  const command = { command_type: 'UseCombatAction', actor_id: actor, action_id: 'throw-item',
    item_id: 'my-food', to: { x: 3, y: 2 }, combat_point: { x: 4.65, z: 2.924 } }
  expectStatus(await sendCommand(ally, code, 'forged', command), 403)
  expectStatus(await sendCommand(source, code, 'invalid', { ...command, to: { x: 2, y: 2 } }), 400)
  const after = expectStatus(await sendCommand(source, code, 'throw', command)).authoritative_state
  expectStatus(await sendCommand(source, code, 'throw', command))
  const changed = { ...command, combat_point: { x: 4.76, z: 2.924 } }
  assert.equal(expectStatus(await sendCommand(source, code, 'throw', changed), 409).code, 'IDEMPOTENCY_CONFLICT')
  const [far] = after.loot_containers.containers
  assert.equal(far.can_inspect, false)
  assert.equal(far.items, undefined)
  assert.deepEqual(far.combat_point, command.combat_point)
  const [near] = (await view(ally)).loot_containers.containers
  assert.equal(near.can_inspect, true)
  const hidden = await view(observer)
  assert.deepEqual(hidden.loot_containers.containers, [])
  assert.ok(!hidden.battleLog.some(e => e.containerId === far.id))
  const flight = after.battleLog.find(e => e.containerId === far.id).thrownItem
  assert.deepEqual(flight.combat_point, command.combat_point)
  assert.equal(flight.item_id, undefined)
  assert.equal(flight.quantity_before, undefined)

  assert.equal(expectStatus(await sendCommand(source, code, 'too-far', pickup(actor, near)), 400).code, 'LOOT_CONTAINER_OUT_OF_REACH')
  expectStatus(await sendCommand(source, code, 'end', { command_type: 'EndTurn', actor_id: actor }))
  await server.restart()
  for (let i = 0; i < 2; i++) expectStatus(await sendCommand(ally, code, 'take', pickup(target, near)))
  const replay = await readJournal(server, code, { useSnapshots: false })
  for (const kind of ['LootContainerCreated', 'LootContainerTaken']) {
    assert.equal(replay.events.filter(e => e.event_type === kind).length, 1)
  }
  assert.equal(replay.state.players[0].inventory.find(i => i.id === 'my-food').quantity, 1)
  assert.equal(replay.state.loot_containers.containers[0].status, 'emptied')
  assert.ok(!(await view(observer)).battleLog.some(e => e.containerId === far.id))
})

test('На личной арене найденный предмет можно бросить только один раз', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const play = '/api/admin/combat-lab/play'
  const battle = expectStatus(await admin.post(play, { seed: 1, scenario: 'duel' }))
  const step = (b, command) => admin.post(play + '/step', { id: b.id, version: b.version, command })
  const card = battle.view.loot_containers.containers[0]
  const actor = battle.actorId
  const taken = expectStatus(await step(battle, pickup(actor, card)))
  const item = taken.view.players.find(p => p.id === actor).inventory.find(i => i.catalog_id === card.items[0].catalog_id)
  assert.ok(taken.view.mechanics.combat.throw_item_options.some(o => o.item_id === item.id))
  const command = { command_type: 'UseCombatAction', actor_id: actor, action_id: 'throw-item',
    item_id: item.id, to: { x: 1, y: 1 }, combat_point: { x: 1.524, z: 1.63 } }
  const after = expectStatus(await step(taken, command))
  assert.deepEqual(expectStatus(await step(taken, command)), after)
  assert.equal(after.view.loot_containers.containers.length, 1)
  assert.deepEqual(after.view.loot_containers.containers[0].combat_point, command.combat_point)
  assert.equal(after.view.mechanics.combat.action_economy[actor].action, false)
  assert.equal(after.view.mechanics.combat.action_economy[actor].object_interaction, false)
})
