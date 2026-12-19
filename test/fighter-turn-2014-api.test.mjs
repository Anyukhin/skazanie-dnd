import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { buildCombatLabState } from './kit/fixtures.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const action = (actor_id, action_id) => ({ command_type: 'UseCombatAction', actor_id, action_id })
const economy = (state, id) => state.mechanics.combat.action_economy[id]
const spent = turn => turn.movement_spent - (turn.movement_rounding_credit ?? 0)
const prone = (state, id) => state.mechanics.conditions?.[id]?.some(c => c.id === 'prone') ?? false

test('Стенд 2014 · воин ложится, ползёт на 27 см и встаёт с точным остатком движения', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const play = '/api/admin/combat-lab/play'
  let battle = expectStatus(await admin.post(play, { seed: 1, config: {
    mapId: 'salt-wharf',
    party: [{ source: 'class', classId: 'fighter', level: 11, x: 2, y: 6 }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:ogre', x: 16, y: 4 }],
  } }))
  const actor = battle.actorId
  const hero = battle.view.players.find(p => p.id === actor)
  assert.ok(hero.combatActions.some(c => c.id === 'drop-prone' && c.actionType === 'free'))
  const send = (command, status = 200) => admin.post(play + '/step', { id: battle.id, version: battle.version, command })
    .then(response => expectStatus(response, status))
  battle = await send(action(actor, 'drop-prone'))
  assert.ok(prone(battle.view, actor))
  assert.equal((await send(action(actor, 'drop-prone'), 400)).code, 'ACTOR_ALREADY_PRONE')
  battle = await send({ command_type: 'MoveActor', actor_id: actor, to: { x: 2, y: 6 }, combat_point: { x: 3.318, z: 9.144 } })
  const crawled = spent(economy(battle.view, actor))
  assert.ok(Math.abs(crawled * 0.3048 - 0.54) < 1e-6)
  battle = await send(action(actor, 'stand-up'))
  const restored = expectStatus(await admin.get(play)).view
  assert.equal(prone(restored, actor), false)
  const turn = economy(restored, actor)
  assert.ok(Math.abs(spent(turn) - crawled - hero.speed / 2) < 1e-6)
  for (const key of ['action', 'bonus_action', 'reaction']) assert.equal(turn[key], true)
})

test('Кампания 2014 · владелец, повтор, отказ и повторное проигрывание подъёма без снимка', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const code = 'FIGHTER-MOVES'
  const state = await buildCombatLabState({
    mapId: 'open-courtyard',
    party: [1, 2].map(x => ({ source: 'class', classId: 'fighter', level: 11, x, y: 1 })),
    enemies: [{ monsterId: 'dnd_5e_2014:monster:wolf', x: 1, y: 2 }],
  })
  const [hero, ally] = state.players
  hero.speed = 25
  const order = [hero.id, ally.id, state.enemies[0].id]
  state.sessionCode = code
  state.partyMemberIds = [hero.id, ally.id]
  state.activePlayerId = hero.id
  state.mechanics.combat = {
    active: true, active_index: 0, round: 1, initiative: order.map((actor_id, i) => ({ actor_id, total: 20 - i })),
    action_economy: Object.fromEntries(order.map(id => [id, { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 }])),
  }
  await createCampaign(admin, { code, state })
  const { client } = await addPlayer(server, admin, code, { heroIds: [hero.id] })
  const { client: other } = await addPlayer(server, admin, code, { heroIds: [ally.id] })
  const orderAction = (key, id, player = client) => sendCommand(player, code, key, action(hero.id, id))
  expectStatus(await orderAction('wrong', 'drop-prone', other), 403)
  expectStatus(await orderAction('drop', 'drop-prone'))
  expectStatus(await orderAction('rise', 'stand-up'))
  expectStatus(await orderAction('rise', 'stand-up'))
  expectStatus(await orderAction('rise', 'drop-prone'), 409)
  expectStatus(await orderAction('rise-again', 'stand-up'), 400)
  const read = async () => expectStatus(await client.get('/api/rooms/' + code)).state
  assert.equal(spent(economy(await read(), hero.id)), 12.5)
  expectStatus(await orderAction('drop-2', 'drop-prone'))
  expectStatus(await orderAction('rise-2', 'stand-up'))
  expectStatus(await orderAction('drop-3', 'drop-prone'))
  assert.equal((expectStatus(await orderAction('rise-3', 'stand-up'), 400)).code, 'SPEED_EXCEEDED')
  const before = await read()
  assert.equal(spent(economy(before, hero.id)), 25)
  await server.restart()
  const journal = await readJournal(server, code, { useSnapshots: false })
  assert.equal(spent(economy(journal.state, hero.id)), 25)
  assert.ok(prone(journal.state, hero.id))
  assert.deepEqual(journal.events.filter(e => e.event_type === 'CombatActionUsed').map(e => e.payload.action_id),
    ['drop-prone', 'stand-up', 'drop-prone', 'stand-up', 'drop-prone'])
})

test('Стенд 2014 · толчок расходует вторую атаку и перемещает указанную цель без реакции', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const play = '/api/admin/combat-lab/play'
  // Воин ходит первым. Если начинает бандит, он успевает отбежать к рынде.
  let battle = expectStatus(await admin.post(play, { seed: 9, config: {
    mapId: 'salt-wharf',
    party: [{ source: 'class', classId: 'fighter', level: 5, x: 8, y: 7 }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:bandit', x: 9, y: 7 }],
  } }))
  const actor = battle.actorId
  const foe = battle.view.enemies[0]
  assert.equal(battle.view.mechanics.combat.initiative[0].actor_id, actor)
  assert.deepEqual(battle.view.mechanics.positions[actor], { x: 8, y: 7 })
  assert.deepEqual(battle.view.mechanics.positions[foe.id], { x: 9, y: 7 })
  for (const shove_mode of ['prone', 'push']) {
    const command = { ...action(actor, 'shove'), target_id: foe.id, shove_mode }
    battle = expectStatus(await admin.post(play + '/step', { id: battle.id, version: battle.version, command }))
  }
  const events = battle.frames.flatMap(frame => frame.gameEvents)
  const moved = events.find(e => e.event_type === 'ActorMoved' && e.payload.action_id === 'shove')
  assert.ok(moved)
  assert.deepEqual(moved.target_ids, [foe.id])
  assert.equal(moved.payload.distance, 5)
  assert.equal(moved.payload.spend_movement, false)
  assert.equal(economy(battle.view, actor).attacks_used, 2)
  assert.ok(events.every(e => e.event_type !== 'ReactionWindowOpened'))
  const label = battle.frames.flatMap(frame => frame.events).find(e => e.id === moved.event_id).text
  assert.ok(label.includes(foe.name), label)
})
