import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { createClient, expectStatus, registerUser, setupAdmin, startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const root = '/api/combat-lab'
const rooms = root + '/rooms'
const timeout = runnerTimeout(90_000)
const draft = { config: { mapId: 'salt-wharf', party: [], enemies: [] }, seed: 1 }

test('Учебная комната на шестерых сохраняет места по сессии и проверяет каждое решение', { timeout }, async t => {
  const key = randomBytes(32).toString('hex')
  const server = await startTestServer(t, { env: { DND_FRIENDS_OWNER_KEY: key } })
  const host = createClient(server)
  const guests = Array.from({ length: 5 }, () => createClient(server))
  const outsider = createClient(server)
  expectStatus(await outsider.post(rooms, draft), 401)
  const owner = expectStatus(await host.post('/api/auth/owner', { key, nickname: 'Хозяин' })).user
  const created = expectStatus(await host.post(rooms, draft))
  assert.equal(created.hostId, owner.id)
  assert.match(created.code, /^[A-F0-9]{10}$/)
  const room = rooms + '/' + created.code
  const guest = room + '/join-guest'
  const play = room + '/play'
  const read = async () => expectStatus(await host.get(room))
  expectStatus(await outsider.post(guest, { nickname: ' хозяин ' }), 409)
  expectStatus(await outsider.post(guest, { nickname: '' }), 400)
  const ids = []
  for (const [i, client] of guests.entries()) {
    const { user } = expectStatus(await client.post(guest, { nickname: 'Друг ' + i, role: 'admin' }))
    assert.equal(user.role, 'player')
    assert.equal(user.guest, true)
    assert.deepEqual(user.campaignMemberships, [])
    ids.push(user.id)
    assert.equal(expectStatus(await client.post(room + '/join', {})).me, user.id)
  }
  assert.equal(new Set(ids).size, 5)
  expectStatus(await outsider.post(guest, { nickname: 'Лишний' }), 409)
  assert.equal(expectStatus(await outsider.get('/api/auth/me')).user, null)
  const friend = guests[0]
  assert.equal(expectStatus(await friend.post(guest, { nickname: 'Смена' })).user.id, ids[0])
  expectStatus(await friend.post(rooms, draft), 403)
  expectStatus(await friend.get('/api/admin/combat-lab/catalog'), 403)
  assert.deepEqual(expectStatus(await friend.get(root + '/catalog')).heroes, [])
  const before = await read()
  assert.equal(before.members.length, 6)
  const bad = { ...draft.config, party: [{ source: 'hero', campaignId: 'OTHER', heroId: 'secret' }] }
  expectStatus(await friend.post(root + '/encounter/assess', { config: bad }), 400)
  expectStatus(await friend.post(room + '/setup', { version: before.version, seed: 1, config: bad }), 400)
  const ready = expectStatus(await friend.post(room + '/ready', { version: before.version, ready: true, auto: true }))
  const config = {
    mapId: 'open-courtyard',
    party: [
      { source: 'class', classId: 'fighter', level: 3, x: 0, y: 0, combat_point: { x: 0.175, z: 0.37 } },
      { source: 'class', classId: 'cleric', level: 3, x: 0, y: 1, ownerId: ids[0] },
    ],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:goblin', x: 8, y: 5, combat_point: { x: 12.21, z: 7.59 } }],
  }
  const setup = { version: ready.version, config, seed: 1 }
  const unknown = { ...config, party: [{ ...config.party[0], ownerId: 'unknown' }] }
  expectStatus(await friend.post(room + '/setup', { ...setup, config: unknown }), 400)
  for (const [x, y, combat_point] of [[0, 0, { x: 0.16, z: 0.48 }], [8, 5, { x: 0.16, z: 0.48 }]]) {
    const enemies = [{ ...config.enemies[0], x, y, combat_point }]
    expectStatus(await friend.post(room + '/setup', { ...setup, config: { ...config, enemies } }), 400)
  }
  assert.equal((await read()).version, ready.version)
  const generated = expectStatus(await friend.post(root + '/encounter/generate', { config, difficulty: 'medium', seed: 1 }))
  assert.deepEqual(generated.config.party[0].combat_point, config.party[0].combat_point)
  assert.equal(generated.config.party[1].ownerId, ids[0])
  const concurrent = await Promise.all([friend, host].map(client => client.post(room + '/setup', setup)))
  assert.deepEqual(concurrent.map(r => r.status).sort(), [200, 409])
  let lobby = await read()
  assert.ok(lobby.members.every(m => !m.ready && !m.auto))
  assert.deepEqual(lobby.config.enemies[0].combat_point, config.enemies[0].combat_point)
  assert.equal(lobby.config.party[0].ownerId, owner.id)
  expectStatus(await host.post(play, { version: lobby.version }), 409)
  for (const client of [host, ...guests]) {
    lobby = expectStatus(await client.post(room + '/ready', { version: lobby.version, ready: true }))
  }
  expectStatus(await friend.post(play, { version: lobby.version }), 403)
  const first = expectStatus(await host.post(play, { version: lobby.version }))
  assert.deepEqual(first.view.mechanics.positions[first.heroIds[0]].combat_point, config.party[0].combat_point)
  assert.deepEqual(first.frame.actors.find(actor => actor.id === first.heroIds[0]).combat_point, config.party[0].combat_point)
  const playing = await read()
  assert.equal(playing.playing, true)
  assert.equal(expectStatus(await friend.post(room + '/join', {})).version, playing.version)
  expectStatus(await friend.post(room + '/setup', { ...setup, version: playing.version }), 409)
  const second = expectStatus(await friend.get(play))
  assert.notDeepEqual(first.heroIds, second.heroIds)
  assert.notEqual(first.canAct, second.canAct)
  const observer = expectStatus(await guests[1].get(play))
  assert.deepEqual(observer.heroIds, [])
  assert.equal(observer.canAuto, false)
  const [active, idle] = first.canAct ? [host, friend] : [friend, host]
  const step = { id: first.id, version: first.version }
  expectStatus(await idle.post(play + '/step', step), 403)
  const after = expectStatus(await active.post(play + '/step', step))
  assert.deepEqual(expectStatus(await active.post(play + '/step', step)), after)
  assert.deepEqual(expectStatus(await idle.get(play + '?after=' + first.frame.index)).frames, after.frames)
  expectStatus(await friend.delete(play, { body: { version: playing.version } }), 403)
  expectStatus(await host.delete(play, { body: { version: playing.version } }))
  const reset = await read()
  assert.ok(!reset.playing && reset.members.every(m => !m.ready))
  expectStatus(await friend.post(room + '/leave', { version: reset.version }))
  expectStatus(await friend.get(room), 403)
  expectStatus(await friend.get(play), 403)
  const left = await read()
  assert.equal(left.config.party[1].ownerId, owner.id)
  expectStatus(await host.post(room + '/leave', { version: left.version }))
  expectStatus(await host.get(room), 404)
})

test('Обычный игрок создаёт стенд без доступа к кампаниям и без анонимного входа', { timeout }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const { client: player } = await registerUser(server)
  const created = expectStatus(await player.post(rooms, draft))
  const room = rooms + '/' + created.code
  expectStatus(await admin.get(room), 403)
  expectStatus(await admin.get(room + '/play'), 403)
  expectStatus(await createClient(server).post(room + '/join-guest', { nickname: 'Путник' }), 404)
  expectStatus(await admin.post(room + '/join', {}))
  await server.restart()
  expectStatus(await player.get(room), 404)
})
