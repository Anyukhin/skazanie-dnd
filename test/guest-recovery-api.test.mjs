import assert from 'node:assert/strict'
import test from 'node:test'
import { createCampaign, createClient, expectStatus, registerUser, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { importHero } from './kit/guest-hero.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'RETURN'
const campaign = '/api/campaigns/' + code
const path = campaign + '/guest-recovery'
const accept = path + '/accept'
const preview = path + '/preview'
const timeout = runnerTimeout(75_000)

async function setup(t, count = 2) {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const { client: owner } = await registerUser(server, { name: 'Хозяин' })
  await createCampaign(owner, { code, bootstrap: { slotCount: count, partyName: 'Дорога', rulesetId: 'srd_5_2_1' } })
  const { token } = expectStatus(await owner.post(campaign + '/invites', {}), 201)
  const guest = createClient(server)
  const user = expectStatus(await guest.post(campaign + '/join-guest', { invite_token: token, nickname: 'Лис' })).user
  const target = { userId: user.id, heroId: user.campaignMemberships[0].heroIds[0], action: 'issue' }
  return { server, admin, owner, guest, user, target, token }
}

test('Восстановление на полном столе сохраняет героя и гасит старую сессию вместе с потоком', { timeout }, async t => {
  const { server, owner, guest, user, target } = await setup(t)
  expectStatus(await sendCommand(guest, code, 'own-hero', importHero(target.heroId, 'Торин')))
  expectStatus(await owner.post(campaign + '/invites', {}), 409)
  const { seats } = expectStatus(await owner.get(path))
  assert.deepEqual(seats.map(s => [s.name, s.number, s.heroId, s.status]), [['Лис', 2, target.heroId, 'draft']])
  const issued = await owner.post(path, target)
  const { token } = expectStatus(issued, 201)
  assert.equal(issued.headers.get('cache-control'), 'no-store')
  assert.equal(token.length, 43)
  await server.restart()
  const first = createClient(server)
  const second = createClient(server)
  const peek = expectStatus(await first.post(preview, { token }))
  assert.deepEqual(Object.keys(peek).sort(), ['expiresAt', 'name', 'number'])
  assert.equal(peek.name, user.name)
  assert.equal(first.cookie, '')
  const stream = await fetch(server.baseUrl + campaign + '/stream', {
    headers: { Cookie: guest.cookie, Accept: 'text/event-stream' }, signal: AbortSignal.timeout(runnerTimeout(12_000)),
  })
  assert.equal(stream.status, 200)
  const clients = [first, second]
  const results = await Promise.all(clients.map(client => client.post(accept, { token, role: 'admin', heroIds: ['hero-slot-1'] })))
  assert.deepEqual(results.map(r => r.status).sort(), [200, 400])
  const index = results.findIndex(r => r.status === 200)
  const winner = clients[index]
  assert.equal(clients[1 - index].cookie, '')
  assert.match(results[index].headers.get('set-cookie'), /HttpOnly/u)
  assert.deepEqual(results[index].body.user, user)
  assert.equal(results[index].text.includes(token), false)
  assert.match(await stream.text(), /"status":"revoked","reason":"session_ended"/u)
  expectStatus(await guest.get('/api/rooms/' + code), 401)
  const list = expectStatus(await owner.get(path))
  assert.equal(list.seats[0].status, 'used')
  assert.equal(JSON.stringify(list).includes(token), false)
  expectStatus(await clients[1 - index].post(accept, { token }), 400)
  await server.restart()
  assert.deepEqual(expectStatus(await winner.get('/api/auth/me')).user, user)
  const { campaigns } = expectStatus(await winner.get('/api/campaigns?view=picker'))
  assert.deepEqual(campaigns.map(c => c.ownHeroes.map(h => h.character)), [['Торин']])
  expectStatus(await sendCommand(winner, code, 'foreign-hero', importHero('hero-slot-1', 'Другой')), 403)
  expectStatus(await winner.get('/api/rooms/' + code))
  expectStatus(await winner.get('/api/admin/users'), 403)
  expectStatus(await winner.get(path), 403)
  expectStatus(await guest.get('/api/rooms/' + code), 401)
})

test('Только хозяин возвращает гостя. Отмена и замена ссылки не затрагивают другие места', { timeout }, async t => {
  const { server, admin, owner, guest, target, token: ordinary } = await setup(t, 3)
  const account = await registerUser(server, { name: 'Лис' })
  const member = expectStatus(await account.client.post(campaign + '/join', { invite_token: ordinary }))
  const anon = createClient(server)
  expectStatus(await anon.get(path), 401)
  for (const other of [admin, guest, account.client]) {
    expectStatus(await other.get(path), 403)
    expectStatus(await other.post(path, target), 403)
  }
  expectStatus(await owner.post(path, { ...target, userId: account.user.id, heroId: member.hero_ids[0] }), 409)
  expectStatus(await owner.post(path, { ...target, heroId: member.hero_ids[0] }), 409)
  expectStatus(await owner.post(path, { action: 'issue', nickname: 'Лис' }), 409)
  const issued = expectStatus(await owner.post(path, target), 201)
  const { token, invitationId } = issued
  expectStatus(await owner.post(path, target), 409)
  expectStatus(await anon.post(accept, { nickname: 'Лис', ...target }), 400)
  expectStatus(await anon.post(accept, { token: ordinary }), 400)
  expectStatus(await anon.post(campaign + '/join-guest', { invite_token: token, nickname: 'Другой' }), 400)
  expectStatus(await anon.post('/api/campaigns/OTHER/guest-recovery/accept', { token }), 400)
  expectStatus(await anon.post(accept + '?x=1', { token }), 404)
  expectStatus(await account.client.post(accept, { token }), 409)
  expectStatus(await guest.post(path, { ...target, action: 'cancel', invitationId }), 403)
  const next = expectStatus(await owner.post(path, { ...target, invitationId }), 201)
  expectStatus(await owner.post(path, { ...target, action: 'cancel', invitationId }), 409)
  expectStatus(await anon.post(accept, { token }), 400)
  assert.equal(expectStatus(await owner.post(path, { ...target, invitationId: next.invitationId, action: 'cancel' })).status, 'cancelled')
  expectStatus(await anon.post(preview, { token: next.token }), 400)
  expectStatus(await anon.post(accept, { token: next.token }), 400)
  assert.equal(anon.cookie, '')
  expectStatus(await guest.get('/api/rooms/' + code))
})

test('Закрытие кампании блокирует ранее выданную ссылку, отмена остаётся доступна', { timeout }, async t => {
  const { server, owner, target } = await setup(t)
  const anon = createClient(server)
  const { token, invitationId } = expectStatus(await owner.post(path, target), 201)
  for (const action of ['pause', 'complete', 'archive']) {
    expectStatus(await owner.post(campaign + '/lifecycle', { action }))
    assert.equal(expectStatus(await owner.get(path)).playable, false)
    expectStatus(await owner.post(path, { ...target, invitationId }), 409)
    expectStatus(await anon.post(accept, { token }), 409)
  }
  expectStatus(await owner.post(path, { ...target, action: 'cancel', invitationId }))
  assert.equal(anon.cookie, '')
})

test('Хозяин не получает доступ к гостю с местом в другой кампании', { timeout }, async t => {
  const { server, admin, owner, guest, target } = await setup(t)
  const { token, invitationId } = expectStatus(await owner.post(path, target), 201)
  await createCampaign(admin, { code: 'OTHER', bootstrap: { slotCount: 2, partyName: 'Порт' } })
  const invite = expectStatus(await admin.post('/api/campaigns/OTHER/invites', {}), 201)
  expectStatus(await guest.post('/api/campaigns/OTHER/join', { invite_token: invite.token }))
  assert.deepEqual(expectStatus(await owner.get(path)).seats, [])
  expectStatus(await owner.post(path, { ...target, invitationId }), 409)
  const anon = createClient(server)
  expectStatus(await anon.post(accept, { token }), 400)
  assert.equal(anon.cookie, '')
  expectStatus(await guest.get('/api/rooms/OTHER'))
})
