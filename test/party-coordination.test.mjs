import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { addPlayer, createCampaign, createClient, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'COORDINATION'
const path = '/api/campaigns/' + code + '/presence/coordination'
const ids = ['hero', 'friend', 'third']
const players = ids.map((id, i) => ({
  id, character: ['Мирт', 'Лиса', 'Руна'][i], role: 'Воин · ур. 7', level: 7,
  species: 'Человек', background: 'Солдат', hp: 70, maxHp: 70, armor: 18, speed: 30,
}))
async function setup(t, config) {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, ...config })
  const party = []
  for (const id of ids) party.push((await addPlayer(server, admin, code, { heroIds: [id] })).client)
  const send = (index, action, fields = {}, status = 200) =>
    party[index].put(path, { actor_id: ids[index], action, ...fields }).then(result => expectStatus(result, status))
  return { server, admin, party, send }
}

test('Встреча у ратуши, личные ответы, отмена и повтор после потери связи', { timeout: runnerTimeout(60000) }, async t => {
  const { residents } = JSON.parse(readFileSync(new URL('../data/open-world-residents.json', import.meta.url)))
  const location_id = 'astohan-stormberg'
  const npc = residents.find(r => r.role === 'алхимик' && r.location_id === location_id)
  const state = {
    sessionCode: code, partyMemberIds: ids, activePlayerId: 'hero', engine_mode: 'enforce', players,
    scene: { title: 'Площадь', location: 'Штормберг', location_id, turn: 1 },
    mechanics: { positions: Object.fromEntries(ids.map((id, i) => [id, { x: 3 + i, y: 3,
      world: i === 2 ? { location_id, x: 1104, z: 224 } : { location_id, x: npc.x, z: npc.z + 2.1 + i * 0.1 },
    }])) },
  }
  const { server, admin, party, send } = await setup(t, { state })
  const before = await readJournal(server, code)
  assert.deepEqual(await send(1, 'dialogue'), { requests: [] })
  assert.deepEqual(await send(1, 'city'), { invitations: [] })
  const otherCode = 'ELSEWHERE'
  await createCampaign(admin, { code: otherCode, state: { ...state, sessionCode: otherCode } })
  const { client: outsider } = await addPlayer(server, admin, otherCode, { heroIds: ['hero'] })
  expectStatus(await outsider.put(path, { action: 'city', actor_id: 'hero' }), 403)
  const ask = { npc_id: npc.id, helper_id: 'friend', request_id: 'street' }
  await send(0, 'ask', { ...ask, helper_id: 'third' }, 403)
  const { requests: [street] } = await send(0, 'ask', ask)
  assert.deepEqual(street.option_ids, ['world-intro', 'world-thanks'])
  await send(1, 'suggest', { id: street.id, option_id: 'world-intro', request_id: 'first-tip' })
  await send(1, 'suggest', { id: street.id, option_id: 'world-thanks', request_id: 'second-tip' })
  assert.equal((await send(0, 'dialogue')).requests[0].option_id, 'world-thanks')
  await send(1, 'dismiss', { id: street.id, request_id: 'dismiss' })
  assert.deepEqual((await send(0, 'dialogue')).requests, [])
  const invite = { building_id: 'astohan-stormberg-palace-0', request_id: 'call' }
  const poll = { actor_id: 'hero', action: 'city' }
  expectStatus(await createClient(server).put(path, poll), 401)
  expectStatus(await admin.put(path, poll), 403)
  expectStatus(await party[1].put(path, poll), 403)
  expectStatus(await party[1].put(path + '?actor_id=friend', poll), 403)
  await send(0, 'invite', { ...invite, x: 1, text: 'Чужой текст' }, 400)
  await send(0, 'invite', { ...invite, building_id: 'astohan-mittlayd-hall-3' }, 403)
  const { invitations: [created] } = await send(0, 'invite', invite)
  const { id } = created
  assert.ok(id && created.expires_in_ms > 0 && created.expires_in_ms <= 120000)
  assert.equal((await send(0, 'invite', invite)).invitations[0].id, id)
  assert.equal((await send(0, 'invite', { ...invite, building_id: 'astohan-stormberg-court-1' }, 409)).code, 'IDEMPOTENCY_CONFLICT')
  await send(1, 'cancel', { id, request_id: 'deny' }, 403)
  const reply = { id, request_id: 'first', answer: 'coming' }
  await send(1, 'reply', reply)
  await send(1, 'reply', { id, request_id: 'second', answer: 'later' })
  await send(1, 'reply', reply)
  assert.deepEqual((await send(2, 'city')).invitations[0].answers, {})
  await send(2, 'reply', { id, request_id: 'third', answer: 'decline' })
  assert.deepEqual((await send(0, 'city')).invitations[0].answers, { friend: 'later', third: 'decline' })
  expectStatus(await party[2].post('/api/auth/logout', {}))
  assert.deepEqual((await send(0, 'city')).invitations[0].answers, { friend: 'later' })
  await send(0, 'cancel', { id, request_id: 'cancel' })
  assert.deepEqual((await send(0, 'invite', invite)).invitations, [])
  assert.deepEqual((await send(1, 'city')).invitations, [])
  await send(0, 'invite', { ...invite, request_id: 'return' })
  await send(0, 'ask', { ...ask, request_id: 'return-talk' })
  expectStatus(await party[0].post('/api/auth/logout', {}))
  expectStatus(await party[0].put(path, poll), 401)
  assert.deepEqual(await send(1, 'dialogue'), { requests: [] })
  assert.deepEqual(await send(1, 'city'), { invitations: [] })
  assert.deepEqual(await readJournal(server, code), before)
})

test('Адресный совет по общей реплике не делает выбор за героя', { timeout: runnerTimeout(60000) }, async t => {
  const { send, party, server } = await setup(t, { bootstrap: { partyName: 'Отряд', worldTemplateId: 'astohan-plains', players } })
  const npc_id = 'astohan-ares'
  const ask = { npc_id, helper_id: 'friend', request_id: 'ask' }
  const before = await readJournal(server, code)
  await send(0, 'ask', { ...ask, npc_id: 'secret' }, 403)
  await send(0, 'ask', { ...ask, helper_id: 'hero' }, 403)
  const { requests: [request] } = await send(0, 'ask', ask)
  const { id, option_ids } = request
  assert.deepEqual(Object.keys(request).sort(), ['actor_id', 'expires_in_ms', 'helper_id', 'id', 'npc_id', 'option_id', 'option_ids'])
  assert.ok(option_ids.includes('task'))
  assert.ok(!option_ids.includes('confession') && !option_ids.includes('depart'))
  assert.deepEqual((await send(2, 'dialogue')).requests, [])
  assert.equal((await send(1, 'dialogue')).requests[0].id, id)
  const advice = { id, request_id: 'tip', option_id: 'task' }
  await send(2, 'suggest', advice, 403)
  await send(0, 'suggest', advice, 403)
  await send(1, 'suggest', { ...advice, option_id: 'confession' }, 403)
  await send(1, 'suggest', advice)
  assert.equal((await send(0, 'dialogue')).requests[0].option_id, 'task')
  await send(1, 'suggest', { id, request_id: 'undo', option_id: null })
  await send(1, 'suggest', advice)
  assert.equal((await send(0, 'dialogue')).requests[0].option_id, null)
  await send(0, 'dismiss', { id, request_id: 'dismiss' })
  assert.deepEqual((await send(1, 'dialogue')).requests, [])
  await send(0, 'ask', { ...ask, request_id: 'again' })
  assert.deepEqual(await readJournal(server, code), before)
  expectStatus(await sendCommand(party[0], code, 'choose', { command_type: 'ChooseDialogueOption', actor_id: 'hero', npc_id, option_id: 'task' }))
  assert.deepEqual((await send(1, 'dialogue')).requests, [])
})
