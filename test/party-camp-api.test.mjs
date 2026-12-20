import test from 'node:test'
import assert from 'node:assert/strict'
import { startTestServer, setupAdmin, registerUser, expectStatus, createCampaign, sendCommand } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

test('Лагерь публикует отдельные реплики и один раз проводит общий отдых по согласию владельцев', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-party-camp-' })
  const { client: admin } = await setupAdmin(server)
  const code = 'CAMP-API'
  const heroes = ['bran', 'mira']
  const clients = {}
  for (const id of heroes) {
    const { user, client } = await registerUser(server)
    expectStatus(await admin.patch('/api/admin/users/' + user.id, { heroIds: [id] }))
    clients[id] = client
  }
  await createCampaign(admin, { code, state: {
    sessionCode: code, state_version: 0, campaign: 'Общий привал', activePlayerId: 'bran', partyMemberIds: heroes,
    players: heroes.map((id, i) => ({ id, character: i ? 'Мира' : 'Бран', characterClass: 'fighter', level: 2,
      hp: 4, maxHp: 14, armor: 12, inventory: [], abilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 } })),
    scene: { location: 'На берегу', turn: 1, cells: [] }, actors: [], enemies: [], battleLog: [], messages: [],
  } })
  let camp_id
  const send = (id, key, camp_action, data = {}) => sendCommand(clients[id], code, key, {
    command_type: 'CampAction', actor_id: id, camp_action, camp_id, ...data,
  })
  const room = async id => expectStatus(await clients[id].get('/api/rooms/' + code)).state.mechanics
  const start = expectStatus(await send('bran', 'camp-start', 'long'))
  camp_id = start.authoritative_state.mechanics.party_camp.id
  assert.ok(camp_id)
  assert.equal((await send('bran', 'camp-forge', 'ready', { actor_id: 'mira' })).status, 403)
  expectStatus(await send('bran', 'camp-listen', 'listen'))
  assert.ok((await send('mira', 'camp-second', 'inspect')).status >= 400)
  const say = { speech: 'Кто держит дозор?' }
  expectStatus(await send('bran', 'camp-line', 'say', say))
  assert.equal(expectStatus(await send('bran', 'camp-line', 'say', say)).idempotent_replay, true)
  assert.equal((await send('bran', 'camp-line', 'say', { speech: 'Другая реплика' })).status, 409)
  expectStatus(await send('mira', 'camp-support', 'support', { companion: 'bran' }))
  expectStatus(await send('bran', 'camp-ready', 'ready'))
  assert.ok((await send('bran', 'camp-alone', 'depart')).status >= 400)
  await server.restart()
  const pending = await room('mira')
  assert.equal(pending.world_time.elapsed_minutes, 0)
  assert.deepEqual(pending.party_camp.ready, ['bran'])
  assert.deepEqual(pending.party_camp.lines, [{ actor: 'bran', ...say }, { actor: 'mira', support: 'bran' }])
  assert.equal(pending.party_camp.discovery.actor, 'bran')
  assert.equal(pending.party_camp.bonds[0].score, 1)
  expectStatus(await send('mira', 'camp-ready-two', 'ready'))
  expectStatus(await send('bran', 'camp-wait', 'wait'))
  assert.ok((await send('mira', 'camp-early', 'depart')).status >= 400)
  expectStatus(await send('bran', 'camp-again', 'ready'))
  expectStatus(await send('mira', 'camp-end', 'depart'))
  assert.equal(expectStatus(await send('mira', 'camp-end', 'depart')).idempotent_replay, true)
  const done = await room('bran')
  assert.equal(done.world_time.elapsed_minutes, 480)
  assert.equal(done.party_camp.active, false)
  assert.deepEqual(done.resting, {})
  camp_id = undefined
  camp_id = expectStatus(await send('mira', 'camp-next', 'short')).authoritative_state.mechanics.party_camp.id
  expectStatus(await send('bran', 'camp-cancel', 'cancel'))
  assert.equal((await room('mira')).world_time.elapsed_minutes, 480)
  camp_id = undefined
  camp_id = expectStatus(await send('bran', 'camp-short', 'short')).authoritative_state.mechanics.party_camp.id
  assert.ok((await send('mira', 'camp-no-spam', 'support', { companion: 'bran' })).status >= 400)
  for (const id of heroes) expectStatus(await send(id, 'short-ready-' + id, 'ready'))
  expectStatus(await send('bran', 'camp-short-end', 'depart'))
  const short = await room('bran')
  assert.equal(short.world_time.elapsed_minutes, 540)
  for (const id of heroes) {
    assert.equal(short.resting[id].kind, 'short')
    expectStatus(await sendCommand(clients[id], code, 'finish-' + id, { command_type: 'CompleteRest', actor_id: id }))
  }
  assert.deepEqual((await room('mira')).resting, {})
})
