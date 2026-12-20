import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, sendCommand, expectStatus, registerUser, setupAdmin, startTestServer } from './kit/http.mjs'
import { buildCombatLabState } from './kit/fixtures.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const rooms = '/api/combat-lab/rooms'
const draft = { config: { mapId: 'open-courtyard', party: [], enemies: [] }, seed: 1 }
const order = (battle, actor_id, action_id, fields) => ({
  id: battle.id, version: battle.version,
  command: { command_type: 'UseCombatAction', actor_id, action_id, ...fields },
})

test('Совместная арена проверяет владельца, отмену и повтор согласия на бросок', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: host } = await setupAdmin(server)
  const { client: friend } = await registerUser(server)
  const room = rooms + '/' + expectStatus(await host.post(rooms, draft)).code
  const play = room + '/play'
  const step = play + '/step'
  const joined = expectStatus(await friend.post(room + '/join', {}))
  const config = {
    mapId: 'open-courtyard',
    party: [
      { source: 'class', classId: 'fighter', level: 3, x: 0, y: 0 },
      { source: 'class', classId: 'fighter', level: 3, x: 0, y: 1, ownerId: joined.me },
    ],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:goblin', x: 8, y: 5 }],
  }
  let lobby = expectStatus(await host.post(room + '/setup', { version: joined.version, config, seed: 1 }))
  for (const client of [host, friend]) {
    lobby = expectStatus(await client.post(room + '/ready', { version: lobby.version, ready: true }))
  }
  let battle = expectStatus(await host.post(play, { version: lobby.version }))
  const [source, ally] = battle.canAct ? [host, friend] : [friend, host]
  const actor = battle.actorId
  const target = expectStatus(await ally.get(play)).heroIds[0]
  battle = expectStatus(await source.get(play))
  const combat = b => b.view.mechanics.combat
  const point = { x: 2.92, z: battle.view.mechanics.positions[target].y * 1.524 }
  const to = { x: 2, y: battle.view.mechanics.positions[target].y }
  const proposal = b => order(b, actor, 'throw-creature', { target_id: target, combat_point: point, to })
  const option = combat(battle).throw_options?.find(o => o.target_id === target)
  assert.ok(option?.range_feet > 0, JSON.stringify(option))
  assert.deepEqual(Object.keys(option).sort(), ['mass_category', 'range_feet', 'target_id'])
  assert.equal(combat(expectStatus(await ally.get(play))).throw_options, undefined)
  let stale
  for (const action of ['withdraw-throw', 'decline-reaction', 'accept-throw']) {
    const opened = expectStatus(await source.post(step, proposal(battle)))
    expectStatus(await ally.post(step, proposal(battle)), 403)
    assert.deepEqual(expectStatus(await source.post(step, proposal(battle))), opened)
    const pending = expectStatus(await ally.get(play))
    const window = combat(pending).reaction_window
    assert.equal(window.trigger, 'throw-consent')
    assert.deepEqual(window.combat_point, point)
    assert.equal(opened.canAct, false)
    assert.equal(pending.canAct, true)
    assert.equal(pending.canAuto, false)
    expectStatus(await ally.post(step, { id: pending.id, version: pending.version }), 403)
    const answer = order(pending, action === 'withdraw-throw' ? actor : target, action, { reaction_window_id: window.id })
    const [sender, other] = action === 'withdraw-throw' ? [source, ally] : [ally, source]
    expectStatus(await other.post(step, answer), 403)
    if (stale) expectStatus(await sender.post(step, { ...answer, command: { ...answer.command, reaction_window_id: stale } }), 400)
    stale = window.id
    const resolved = expectStatus(await sender.post(step, answer))
    assert.deepEqual(expectStatus(await sender.post(step, answer)), resolved)
    battle = expectStatus(await source.get(play))
    assert.equal(combat(battle).reaction_window, null)
    assert.equal(combat(battle).action_economy[actor].action, action !== 'accept-throw')
  }
  assert.deepEqual(battle.view.mechanics.positions[target].combat_point, point)

  // Автоход не подменяет согласие. Повторяем расстановку с тем же зерном.
  const playing = expectStatus(await host.get(room))
  expectStatus(await host.delete(play, { body: { version: playing.version } }))
  lobby = expectStatus(await host.get(room))
  for (const client of [host, friend]) {
    lobby = expectStatus(await client.post(room + '/ready', { version: lobby.version, ready: true, auto: client === ally }))
  }
  expectStatus(await host.post(play, { version: lobby.version }))
  const restarted = expectStatus(await source.get(play))
  assert.equal(restarted.actorId, actor)
  assert.equal(expectStatus(await source.post(step, proposal(restarted)), 400).code, 'THROW_TARGET_INVALID')
  const after = expectStatus(await source.get(play))
  assert.equal(after.version, restarted.version)
  assert.equal(combat(after).action_economy[actor].action, true)
})

test('Кампания сохраняет согласие после перезапуска и сверяет ключ с местом броска', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const code = 'THROW-CONSENT'
  const state = await buildCombatLabState({
    mapId: 'open-courtyard',
    party: [1, 2].map(x => ({ source: 'class', classId: 'fighter', level: 3, x, y: 2 })),
    enemies: [{ monsterId: 'dnd_5e_2014:monster:goblin', x: 8, y: 5 }],
  })
  const [actor, target] = state.players.map(p => p.id)
  const ids = [actor, target, state.enemies[0].id]
  state.sessionCode = code
  state.partyMemberIds = [actor, target]
  state.activePlayerId = actor
  state.mechanics.combat = {
    active: true, active_index: 0, round: 1, initiative: ids.map((actor_id, i) => ({ actor_id, total: 20 - i })),
    action_economy: Object.fromEntries(ids.map(id => [id, { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 }])),
  }
  await createCampaign(admin, { code, state })
  const { client: source } = await addPlayer(server, admin, code, { heroIds: [actor] })
  const point = { x: 4.65, z: 3.054 }
  const offer = order({}, actor, 'throw-creature', { target_id: target, combat_point: point, to: { x: 3, y: 2 } }).command
  assert.equal(expectStatus(await sendCommand(source, code, 'unowned', offer), 400).code, 'THROW_TARGET_INVALID')
  const { client: ally } = await addPlayer(server, admin, code, { heroIds: [target] })
  const wall = { ...offer, combat_point: { x: 5.86, z: 1.53 }, to: { x: 4, y: 1 } }
  assert.equal(expectStatus(await sendCommand(source, code, 'wall', wall), 400).code, 'INVALID_COMBAT_POINT')
  const mismatch = { ...offer, to: { x: 2, y: 2 } }
  assert.equal(expectStatus(await sendCommand(source, code, 'mismatch', mismatch), 400).code, 'INVALID_COMBAT_POINT')
  const opened = expectStatus(await sendCommand(source, code, 'offer', offer))
  const window = opened.authoritative_state.mechanics.combat.reaction_window
  assert.equal(window.trigger, 'throw-consent')
  assert.deepEqual(window.combat_point, point)
  expectStatus(await sendCommand(source, code, 'offer', offer))
  const changed = { ...offer, combat_point: { ...point, x: 4.76 } }
  assert.equal(expectStatus(await sendCommand(source, code, 'offer', changed), 409).code, 'IDEMPOTENCY_CONFLICT')
  const yes = order({}, target, 'accept-throw', { reaction_window_id: window.id }).command
  for (const client of [admin, source]) expectStatus(await sendCommand(client, code, 'forbidden', yes), 403)
  await server.restart()
  const pending = expectStatus(await ally.get('/api/rooms/' + code)).state.mechanics.combat.reaction_window
  assert.deepEqual(pending.combat_point, point)
  expectStatus(await sendCommand(ally, code, 'agree', yes))
  expectStatus(await sendCommand(ally, code, 'agree', yes))
  expectStatus(await sendCommand(ally, code, 'late', yes), 400)
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(replay.events.filter(e => e.event_type === 'CreatureThrown').length, 1)
  assert.deepEqual(replay.state.mechanics.positions[target].combat_point, point)
  assert.equal(replay.state.mechanics.combat.action_economy[actor].action, false)
  assert.equal(replay.state.mechanics.combat.action_economy[target].reaction, true)
})

test('На личной арене за второго героя нужно согласиться вручную', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const play = '/api/admin/combat-lab/play'
  const step = play + '/step'
  const battle = expectStatus(await admin.post(play, { seed: 1, config: {
    mapId: 'open-courtyard',
    party: [0, 1].map(y => ({ source: 'class', classId: 'fighter', level: 3, x: 0, y })),
    enemies: [{ monsterId: 'dnd_5e_2014:monster:goblin', x: 8, y: 5 }],
  } }))
  const target = battle.view.players.find(p => p.id !== battle.actorId).id
  const y = battle.view.mechanics.positions[target].y
  const point = { x: 2.92, z: 1.524 * y }
  const offer = order(battle, battle.actorId, 'throw-creature', { target_id: target, combat_point: point, to: { x: 2, y } })
  const waiting = expectStatus(await admin.post(step, offer))
  assert.equal(waiting.actorId, target)
  assert.equal(waiting.view.mechanics.combat.reaction_window.trigger, 'throw-consent')
  expectStatus(await admin.post(step, { id: waiting.id, version: waiting.version }), 409)
  const yes = order(waiting, target, 'accept-throw', { reaction_window_id: waiting.view.mechanics.combat.reaction_window.id })
  const landed = expectStatus(await admin.post(step, yes))
  assert.deepEqual(landed.view.mechanics.positions[target].combat_point, point)
  assert.equal(landed.actorId, battle.actorId)
})

test('Сопротивление врага проверяется один раз, его модификатор остаётся закрытым', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { dice: { rules: [
    { purpose: '^throw-creature:athletics$', sides: 20, value: 19 },
    { purpose: '^throw-creature:defense$', sides: 20, value: 2 },
  ] } })
  const { client: admin } = await setupAdmin(server)
  const code = 'THROW-ENEMY'
  const state = await buildCombatLabState({
    mapId: 'open-courtyard',
    party: [{ source: 'class', classId: 'fighter', level: 3, x: 1, y: 2 }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:goblin', x: 2, y: 2 }],
  })
  const actor = state.players[0].id
  const target = state.enemies[0].id
  const ids = [actor, target]
  state.sessionCode = code
  state.partyMemberIds = [actor]
  state.activePlayerId = actor
  state.mechanics.combat = {
    active: true, active_index: 0, round: 1, initiative: ids.map((actor_id, i) => ({ actor_id, total: 20 - i })),
    action_economy: Object.fromEntries(ids.map(id => [id, { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 }])),
  }
  await createCampaign(admin, { code, state })
  const { client } = await addPlayer(server, admin, code, { heroIds: [actor] })
  const point = { x: 4.65, z: 3.054 }
  const offer = order({}, actor, 'throw-creature', { target_id: target, combat_point: point, to: { x: 3, y: 2 } }).command
  const result = expectStatus(await sendCommand(client, code, 'throw', offer))
  const contest = result.mechanics.find(e => e.event_type === 'ContestedCheckResolved')
  assert.equal(contest.payload.success, true)
  assert.equal(contest.payload.defender, undefined)
  assert.equal(result.authoritative_state.mechanics.combat.action_economy[actor].action, false)
  assert.deepEqual(result.authoritative_state.mechanics.positions[target].combat_point, point)
  expectStatus(await sendCommand(client, code, 'throw', offer))
  const journal = await readJournal(server, code, { useSnapshots: false })
  assert.equal(journal.events.filter(e => e.event_type === 'ContestedCheckResolved').length, 1)
  assert.equal(journal.events.filter(e => e.event_type === 'CreatureThrown').length, 1)
})
