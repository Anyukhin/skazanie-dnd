import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaign, createClient, expectStatus, registerUser, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { expireSession } from './kit/sessions.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'GUESTS'
const campaign = `/api/campaigns/${code}`
const room = `/api/rooms/${code}`
const join = `${campaign}/join-guest`
const timeout = runnerTimeout(60_000)

async function table(t, slotCount) {
  const server = await startTestServer(t)
  const { client: gm } = await setupAdmin(server)
  await createCampaign(gm, { code, bootstrap: { slotCount, partyName: 'Следопыты', rulesetId: 'srd_5_2_1' } })
  const { token } = expectStatus(await gm.post(`${campaign}/invites`, {}), 201)
  return { server, gm, invite: { invite_token: token } }
}

const me = async client => expectStatus(await client.get('/api/auth/me')).user
const users = async gm => expectStatus(await gm.get('/api/admin/users')).users

function importHero(actor_id, name) {
  const baseScores = { str: 15, dex: 13, con: 14, int: 10, wis: 12, cha: 8 }
  return {
    command_type: 'ImportCharacter', actor_id,
    document: {
      schema: 'skazanie.character', schema_version: 1,
      character: {
        character: name, name, role: 'Варвар · ур. 1', characterClass: 'barbarian', species: 'Человек', background: 'Солдат',
        level: 1, experience: 0, abilities: baseScores, baseSpeed: 30, hitPointIncreases: [],
        classSkillProficiencies: ['athletics', 'perception'], selectedFeatureIds: [], knownSpellIds: [], preparedSpellIds: [],
        abilityGeneration: {
          policyId: 'skazanie.character-abilities.standard-array', policyVersion: 1, method: 'standard_array', baseScores,
          originBonusProfileId: 'none', originBonuses: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 }, speciesOptionId: 'human',
        },
      },
    },
  }
}

test('Два гостя по одной ссылке получают свои места, героев и личные сведения после перезапуска', { timeout }, async t => {
  const { server, gm, invite } = await table(t, 3)
  await createCampaign(gm, { code: 'OTHER', bootstrap: { slotCount: 2, partyName: 'Соседи' } })
  const first = createClient(server)
  const second = createClient(server)
  expectStatus(await first.post('/api/campaigns/OTHER/join-guest', { ...invite, nickname: 'Майя' }), 400)
  assert.equal(first.cookie, '')
  const response = await first.post(join, { ...invite, nickname: '  Майя  ', role: 'admin', heroIds: ['hero-slot-1'] })
  const { user, setupRequired } = expectStatus(response)
  assert.equal(setupRequired, false)
  assert.ok(first.cookie)
  assert.match(response.headers.get('set-cookie'), /HttpOnly/u)
  assert.equal(user.name, 'Майя')
  assert.equal(user.role, 'player')
  assert.equal(user.guest, true)
  assert.equal(user.email, '')
  assert.equal(response.text.includes('guest:'), false)
  assert.deepEqual(user.heroIds, [])
  assert.deepEqual(user.campaignMemberships.map(m => [m.campaignId, m.role, m.heroIds]), [[code, 'player', ['hero-slot-2']]])
  assert.deepEqual(await me(first), user)
  assert.deepEqual(expectStatus(await first.post(join, { ...invite, nickname: 'Другое имя' })).user, user)
  const other = expectStatus(await second.post(join, { ...invite, nickname: 'Лис' })).user
  assert.notEqual(other.id, user.id)
  assert.deepEqual(other.campaignMemberships[0].heroIds, ['hero-slot-3'])
  const guests = (await users(gm)).filter(entry => entry.guest)
  assert.equal(guests.length, 2)
  assert.ok(guests.every(entry => entry.email === '' && entry.role === 'player'))
  assert.equal(JSON.stringify(guests).includes('guest:'), false)
  expectStatus(await first.get('/api/admin/users'), 403)
  expectStatus(await first.patch(`/api/admin/users/${user.id}`, { role: 'admin' }), 403)
  expectStatus(await gm.patch(`/api/admin/users/${user.id}`, { role: 'admin' }), 400)
  expectStatus(await gm.patch(`/api/admin/users/${user.id}`, { heroIds: ['hero-slot-1'] }), 400)
  expectStatus(await first.post(`${campaign}/invites`, {}), 403)
  expectStatus(await first.post('/api/campaigns', { code: 'NEW', bootstrap: { slotCount: 2 } }), 403)
  expectStatus(await first.get('/api/rooms/OTHER'), 403)
  expectStatus(await sendCommand(first, code, 'take-host', importHero('hero-slot-1', 'Захват')), 403)
  expectStatus(await sendCommand(first, code, 'take-guest', importHero('hero-slot-3', 'Захват')), 403)
  expectStatus(await sendCommand(first, code, 'own-first', importHero('hero-slot-2', 'Айса')))
  expectStatus(await sendCommand(second, code, 'own-second', importHero('hero-slot-3', 'Рэм')))

  const secret = 'Ключ от башни у пекаря'
  const actor_id = 'hero-slot-2'
  expectStatus(await sendCommand(gm, code, 'entity', {
    command_type: 'UpsertWorldEntity', actor_id,
    entity: { id: 'location:tower', kind: 'location', name: 'Башня', summary: 'Заперта.', visibility: 'party' },
  }))
  expectStatus(await sendCommand(gm, code, 'fact', {
    command_type: 'RecordWorldFact', actor_id,
    fact: { id: 'fact:key', subject_id: 'location:tower', predicate: 'lore', object: secret, summary: secret, visibility: 'gm_only', source_event_ids: ['event:key'] },
  }))
  expectStatus(await sendCommand(gm, code, 'reveal', {
    command_type: 'RevealWorldFact', actor_id, fact_id: 'fact:key', target_ids: [actor_id],
  }))
  await server.restart()
  for (const [client, account, name, knows] of [[first, user, 'Айса', true], [second, other, 'Рэм', false]]) {
    assert.deepEqual(await me(client), account)
    const cards = expectStatus(await client.get('/api/campaigns?view=picker')).campaigns
    assert.deepEqual(cards.map(card => [card.code, card.ownHeroes.map(hero => hero.character)]), [[code, [name]]])
    const view = expectStatus(await client.get(room))
    assert.equal(JSON.stringify(view).includes(secret), knows)
    assert.equal(JSON.stringify(view).includes('guest:'), false)
    assert.equal(JSON.stringify(view).includes(invite.invite_token), false)
  }
  await expireSession(server, first.cookie)
  assert.equal(await me(first), null)
  expectStatus(await first.get(room), 401)
  assert.deepEqual(await me(second), other)
})

test('Без действующей ссылки и свободного имени нет ни сессии, ни нового участника', { timeout }, async t => {
  const { server, gm, invite } = await table(t, 2)
  const anon = createClient(server)
  const nickname = 'Чайка'
  for (const body of [
    { nickname }, { nickname, invite_token: 'invalid' }, invite, { ...invite, nickname: '   ' },
    { ...invite, nickname: ['имя'] }, { ...invite, nickname: 'я'.repeat(61) },
  ]) expectStatus(await anon.post(join, body), 400)
  expectStatus(await anon.post('/api/campaigns/MISSING/join-guest', { ...invite, nickname }), 400)
  expectStatus(await anon.post(join, { ...invite, nickname: '  ВЕДУЩИЙ  ' }), 409)
  assert.equal(anon.cookie, '')
  assert.equal(await me(anon), null)
  expectStatus(await anon.get(room), 401)
  assert.equal((await users(gm)).length, 1)

  const another = createClient(server)
  const results = await Promise.all([anon.post(join, { ...invite, nickname }), another.post(join, { ...invite, nickname: 'Рысь' })])
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
  const winner = results.findIndex(r => r.status === 200)
  const loser = [anon, another][1 - winner]
  assert.equal(loser.cookie, '')
  assert.equal(await me(loser), null)
  assert.equal((await users(gm)).length, 2)
  assert.deepEqual(results[winner].body.user.campaignMemberships[0].heroIds, ['hero-slot-2'])
})

test('Старая сессия сохраняет аккаунт, а никнейм после выхода не даёт забрать его место', { timeout }, async t => {
  const { server, gm, invite } = await table(t, 5)
  const { client, user } = await registerUser(server, { name: 'Белый Волк' })
  const joined = expectStatus(await client.post(join, { ...invite, nickname: 'Мнимый гость' })).user
  assert.equal(joined.id, user.id)
  assert.equal(joined.name, user.name)
  assert.equal(joined.email, user.email)
  assert.deepEqual(joined.campaignMemberships[0].heroIds, ['hero-slot-2'])
  assert.equal(expectStatus(await client.post(`${campaign}/join`, invite)).duplicate, true)
  expectStatus(await client.post('/api/auth/logout', {}))
  expectStatus(await client.post(join, { ...invite, nickname: 'бЕЛЫЙ  волк' }), 409)
  const guest = expectStatus(await client.post(join, { ...invite, nickname: 'Лада', user_id: user.id })).user
  assert.notEqual(guest.id, user.id)
  assert.deepEqual(guest.campaignMemberships[0].heroIds, ['hero-slot-3'])
  const namesake = await registerUser(server, { name: guest.name })
  expectStatus(await namesake.client.post(`${campaign}/join`, invite))
  assert.deepEqual(expectStatus(await client.post(join, { ...invite, nickname: guest.name })).user, guest)
  expectStatus(await client.post('/api/auth/logout', {}))
  expectStatus(await client.post(join, { ...invite, nickname: guest.name }), 409)
  assert.equal(await me(client), null)
  assert.equal((await users(gm)).length, 4)
})
