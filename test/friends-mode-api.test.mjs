import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaign, createClient, expectStatus, login, registerUser, setupAdmin, startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const timeout = runnerTimeout(60_000)
const ownerPath = '/api/auth/owner'
const secret = () => randomBytes(32).toString('hex')
const me = async client => expectStatus(await client.get('/api/auth/me'))

async function enterOwner(client, key, nickname) {
  const response = await client.post(ownerPath, { key, nickname })
  assert.equal(response.status, 200)
  assert.equal(response.text.includes(key), false)
  assert.ok(response.headers.get('set-cookie')?.includes('HttpOnly'))
  const { user, friendsMode, setupRequired } = response.body
  assert.equal(friendsMode, true)
  assert.equal(setupRequired, false)
  assert.equal(user.role, 'admin')
  assert.equal((await me(client)).user.id, user.id)
  return user
}

test('В режиме друзей только ключ владельца открывает доступ к единственной учётной записи администратора', { timeout }, async t => {
  const key = secret()
  const server = await startTestServer(t, { env: { DND_FRIENDS_OWNER_KEY: key } })
  const client = createClient(server)
  const info = await me(client)
  assert.equal(info.friendsMode, true)
  assert.equal(info.setupRequired, false)
  assert.equal(info.user, null)
  assert.equal(JSON.stringify(info).includes(key), false)
  for (const body of [{}, { key: secret() }]) {
    assert.equal((await client.post(ownerPath, body)).status, 401)
  }
  const account = { name: 'Путник', email: 'traveller@kit.test', password: secret() }
  expectStatus(await client.post('/api/auth/setup-admin', { ...account, setupToken: server.setupToken }), 403)
  expectStatus(await client.post('/api/auth/register', account), 403)
  assert.ok(!client.cookie)
  const owner = await enterOwner(client, key, 'Хозяин')
  assert.equal(owner.name, 'Хозяин')
  assert.equal(owner.email, '')
  const other = await enterOwner(createClient(server), key, 'Другой')
  assert.equal(other.id, owner.id)
  assert.equal(other.name, owner.name)
  assert.deepEqual(expectStatus(await client.get('/api/admin/users')).users.map(user => user.id), [owner.id])
})

test('Одна ссылка даёт пяти друзьям разные места, повтор сохраняет место и права после перезапуска', { timeout }, async t => {
  const key = secret()
  const server = await startTestServer(t, { env: { DND_FRIENDS_OWNER_KEY: key } })
  const owner = createClient(server)
  await enterOwner(owner, key)
  const code = 'FRIENDS'
  const campaign = `/api/campaigns/${code}`
  const join = `${campaign}/join-guest`
  const { state } = await createCampaign(owner, { code, bootstrap: { slotCount: 6, partyName: 'Искатели' } })
  assert.equal(state.partyMemberIds.length, 6)
  const invitation = await owner.post(`${campaign}/invites`, {})
  assert.equal(invitation.status, 201)
  const invite = { invite_token: invitation.body.token }
  const nicknames = ['Белый Волк', 'Вера', 'Mira', 'Лис-7', 'Артём']
  const friends = nicknames.map(() => createClient(server))
  const outsider = createClient(server)
  expectStatus(await outsider.post(join, { nickname: 'Лада' }), 400)
  const users = []
  for (const [index, nickname] of nicknames.entries()) {
    const { user } = expectStatus(await friends[index].post(join, { ...invite, nickname, role: 'admin' }))
    assert.equal(user.name, nickname)
    assert.equal(user.role, 'player')
    assert.equal(user.guest, true)
    assert.deepEqual(user.campaignMemberships.map(m => [m.campaignId, m.role, m.heroIds]), [[code, 'player', [`hero-slot-${index + 2}`]]])
    users.push(user)
    if (index === 0) expectStatus(await outsider.post(join, { ...invite, nickname: ' белый  ВОЛК ' }), 409)
  }
  assert.equal(new Set(users.map(user => user.id)).size, 5)
  expectStatus(await outsider.post(join, { ...invite, nickname: 'Лада' }), 409)
  assert.equal((await me(outsider)).user, null)
  const guest = friends[0]
  expectStatus(await guest.get('/api/admin/users'), 403)
  expectStatus(await guest.post(`${campaign}/invites`, {}), 403)
  expectStatus(await guest.post('/api/campaigns', { code: 'OTHER', bootstrap: { slotCount: 2 } }), 403)
  await server.restart()
  for (const [index, friend] of friends.entries()) {
    assert.deepEqual((await me(friend)).user, users[index])
    assert.deepEqual(expectStatus(await friend.post(join, { ...invite, nickname: 'Другой ник' })).user, users[index])
  }
  const nextKey = secret()
  await server.restart({ env: { DND_FRIENDS_OWNER_KEY: nextKey } })
  assert.equal((await me(owner)).user, null)
  assert.equal((await owner.post(ownerPath, { key })).status, 401)
  assert.equal((await me(guest)).user.id, users[0].id)
  const admin = createClient(server)
  await enterOwner(admin, nextKey)
  assert.equal(expectStatus(await admin.get('/api/admin/users')).users.length, 6)
})

test('При смене режима ключ открывает прежний аккаунт, парольные сессии не дают доступа, возврат сохраняет вход по паролю', { timeout }, async t => {
  const server = await startTestServer(t)
  const key = secret()
  const owner = createClient(server)
  assert.ok(!(await me(owner)).friendsMode)
  assert.equal((await owner.post(ownerPath, { key })).status, 404)
  const admin = await setupAdmin(server)
  const player = await registerUser(server)
  await server.restart({ env: { DND_FRIENDS_OWNER_KEY: key } })
  for (const account of [admin, player]) {
    assert.equal((await me(account.client)).user, null)
    expectStatus(await account.client.post('/api/auth/login', { email: account.email, password: account.password }), 403)
  }
  assert.equal((await enterOwner(owner, key)).id, admin.user.id)
  expectStatus(await owner.patch(`/api/admin/users/${player.user.id}`, { role: 'admin' }), 403)
  await server.restart({ env: { DND_FRIENDS_OWNER_KEY: '' } })
  const restored = await login(server, admin)
  assert.equal((await me(restored)).user.id, admin.user.id)
  assert.equal((await me(await login(server, player))).user.role, 'player')
  expectStatus(await restored.patch(`/api/admin/users/${player.user.id}`, { role: 'admin' }))
  await server.restart({ env: { DND_FRIENDS_OWNER_KEY: key } })
  const blocked = createClient(server)
  assert.equal((await blocked.post(ownerPath, { key })).status, 409)
  assert.equal((await me(blocked)).user, null)
})
