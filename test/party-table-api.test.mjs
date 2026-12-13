import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { pilotImportDocument } from './kit/astohan-pilot.mjs'
import { importHero } from './kit/guest-hero.mjs'
import { createClient, expectStatus, registerUser, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'TABLE-CHECK'
const campaign = '/api/campaigns/' + code
const room = async client => expectStatus(await client.get('/api/rooms/' + code)).state
const act = async (client, action, fields = {}, status = 200) =>
  expectStatus(await client.post(campaign + '/table', { action, ...fields }), status)

async function subscribe(client) {
  const controller = new AbortController()
  const response = await client.fetch(campaign + '/stream', { signal: controller.signal })
  assert.equal(response.status, 200)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffered = ''
  return {
    close: () => controller.abort(),
    async until(match) {
      for (;;) {
        const boundary = buffered.indexOf('\n\n')
        if (boundary < 0) {
          const chunk = await reader.read()
          assert.equal(chunk.done, false)
          buffered += chunk.value
          continue
        }
        const frame = buffered.slice(0, boundary)
        buffered = buffered.slice(boundary + 2)
        if (!frame.includes('event: room')) continue
        const packet = JSON.parse(frame.split('data: ')[1])
        if (match(packet.state)) return packet.state
      }
    },
  }
}

test('Стол Асстохана скрывает героев до общей аудиенции, а вещи — до личного согласия', { timeout: runnerTimeout(120_000) }, async t => {
  const server = await startTestServer(t)
  const { client: host } = await setupAdmin(server, { name: 'Антон' })
  const guest = createClient(server), third = createClient(server)
  const bootstrap = { slotCount: 3, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', campaignMode: 'adventure', startLevel: 1 }
  const created = expectStatus(await host.post('/api/campaigns', { code, lobby: true, bootstrap }), 201)
  assert.equal(created.state.partyTable.capacity, 3)
  assert.equal(created.state.players.length, 1)
  await act(host, 'start', {}, 409)
  await act(host, 'ready', { ready: true }, 409)
  await act(guest, 'chat', { text: 'Чужой', id: 'outside' }, 401)
  const { token } = expectStatus(await host.post(campaign + '/invites', {}), 201)
  for (const [client, nickname] of [[guest, 'Вера'], [third, 'Матвей']]) {
    expectStatus(await client.post(campaign + '/join-guest', { invite_token: token, nickname }))
  }
  const stream = await subscribe(host)
  t.after(() => stream.close())
  const catalog = expectStatus(await host.get('/api/rulesets/dnd_5e_2014/character-creation?catalog_policy_id=phb-2014-core-v1'))
  const { builds } = JSON.parse(readFileSync(new URL('../data/astohan-pilot-builds-v1.json', import.meta.url), 'utf8'))
  for (const [i, client] of [host, guest, third].entries()) {
    const actor_id = 'hero-slot-' + (i + 1)
    const document = pilotImportDocument(catalog, builds[i], ['Торен', 'Белозвёзд', 'Келлен'][i])
    const result = expectStatus(await sendCommand(client, code, 'build-' + i, { command_type: 'ImportCharacter', actor_id, document }))
    assert.deepEqual(result.authoritative_state.players.map(p => p.id), [actor_id])
    await act(client, 'ready', { ready: true })
  }
  expectStatus(await sendCommand(host, code, 'early', { command_type: 'MoveActor', actor_id: 'hero-slot-1', to: { x: 2, y: 1 } }), 403)
  expectStatus(await guest.get(campaign + '/recap'), 403)
  const firstMessage = { text: 'Я здесь', id: 'private-chat-key' }
  const receipt = await act(guest, 'chat', firstMessage)
  assert.deepEqual(await act(guest, 'chat', firstMessage), receipt)
  assert.equal((await act(guest, 'chat', { ...firstMessage, text: 'Другое' }, 409)).code, 'IDEMPOTENCY_CONFLICT')
  const before = await stream.until(s => {
    assert.doesNotMatch(JSON.stringify(s), /Белозвёзд|Келлен|hero-slot-2|party_table|private-chat-key|new_receipt|chat_receipts/u)
    return s.partyTable.messages.length === 1
  })
  assert.equal(before.partyTable.messages[0].author, 'Вера')
  assert.doesNotMatch(JSON.stringify(expectStatus(await host.get('/api/heroes'))), /Белозвёзд|Келлен/u)
  await act(guest, 'start', {}, 403)
  await act(guest, 'ready', { ready: false })
  await act(host, 'start', {}, 409)
  await act(guest, 'ready', { ready: true })
  await act(host, 'start')
  await act(host, 'arrive')
  await act(guest, 'arrive')
  assert.equal((await room(host)).players.length, 1)
  await act(host, 'request', { peer: 1 }, 403)
  await act(third, 'arrive')
  const after = await stream.until(s => s.partyTable.met)
  assert.equal(after.players.length, 3)
  assert.deepEqual(after.presence.online_hero_ids, ['hero-slot-1'])
  assert.deepEqual(after.players.map(p => p.online), [true, false, false])
  const ally = after.players.find(p => p.id === 'hero-slot-2')
  assert.equal(ally.character, 'Белозвёзд')
  assert.deepEqual(ally.inventory, [])
  assert.equal(ally.characterSheet, undefined)
  assert.equal(ally.currency, undefined)
  assert.ok(after.actor_appearances[ally.id])
  // В кампании с лобби административная роль не даёт действовать за гостя.
  const borrowed = { actor_id: ally.id, idempotency_key: 'borrowed-seat' }
  expectStatus(await host.post('/api/roll', { campaignId: code, playerId: ally.id, checkId: 'absent' }), 403)
  expectStatus(await host.post('/api/rooms/' + code + '/dice', { playerId: ally.id, sides: 6 }), 403)
  expectStatus(await host.put(campaign + '/presence/typing', { ...borrowed, typing: true }), 403)
  expectStatus(await host.post(campaign + '/autonomy/advance', borrowed), 403)
  expectStatus(await host.post(campaign + '/quests/accept', { ...borrowed, quest_id: 'quest:astohan-crown-report' }), 403)
  expectStatus(await host.post(campaign + '/party-decisions/vote/roll', borrowed), 403)
  assert.equal((await room(guest)).state_version, after.state_version)
  expectStatus(await host.get(campaign + '/dialogue?actor_id=' + ally.id), 403)
  expectStatus(await host.get(campaign + '/merchants/market?actor_id=' + ally.id), 403)
  expectStatus(await sendCommand(host, code, 'take-ally', { command_type: 'MoveActor', actor_id: ally.id, to: { x: 10, y: 9 } }), 403)
  const assets = expectStatus(await host.get(campaign + '/asset-preparation'))
  assert.ok(assets.items_without_illustration.every(entry => entry.owner_id === 'hero-slot-1'))
  const shop = expectStatus(await host.post(campaign + '/merchants/assemble', {
    idempotency_key: 'market', expected_state_version: after.state_version, settlement_type: 'town', theme: 'general',
  }))
  assert.equal(shop.authoritative_state.partyTable?.met, true)
  assert.deepEqual(shop.authoritative_state.players.find(p => p.id === ally.id).inventory, [])
  assert.equal(shop.authoritative_state.party_table, undefined)
  await act(host, 'inspect', { peer: 1 }, 403)
  await act(host, 'request', { peer: 1 })
  await act(host, 'grant', { peer: 1 }, 403)
  await act(guest, 'deny', { peer: 0 })
  await act(host, 'inspect', { peer: 1 }, 403)
  await act(host, 'request', { peer: 1 })
  await act(guest, 'grant', { peer: 0 })
  assert.deepEqual((await room(third)).partyTable.links, [])
  await act(third, 'inspect', { peer: 1 }, 403)
  const { inventory } = await act(host, 'inspect', { peer: 1 })
  assert.ok(inventory.length > 0)
  assert.equal(inventory[0].name, (await room(guest)).players.find(hero => hero.id === ally.id).inventory[0].name)
  assert.equal(inventory[0].id, undefined)
  const step = { command_type: 'MoveActor', actor_id: 'hero-slot-1', to: { x: 10, y: 9 } }
  const moved = expectStatus(await sendCommand(host, code, 'after-audience', step)).authoritative_state
  assert.equal(moved.partyTable.met, true)
  assert.deepEqual(moved.players.find(hero => hero.id === ally.id).inventory, [])
  const witness = await room(guest)
  assert.equal(witness.players.find(h => h.id === step.actor_id).x, step.to.x)
  assert.equal(witness.partyTable.links[0].status, 'granted')
  assert.equal(witness.partyTable.messages[0].text, 'Я здесь')
  assert.deepEqual((await act(host, 'inspect', { peer: 1 })).inventory, inventory)
  await act(guest, 'revoke', { peer: 0 })
  await stream.until(s => s.partyTable.links[0]?.status === 'revoked')
  await act(host, 'inspect', { peer: 1 }, 403)
  stream.close()
  await server.restart()
  const restored = await room(guest)
  assert.equal(restored.partyTable.met, true)
  assert.equal(restored.partyTable.links[0].status, 'revoked')
  assert.equal(restored.players.find(h => h.id === step.actor_id).x, step.to.x)
  assert.deepEqual(restored.partyTable.messages, witness.partyTable.messages)
  await act(host, 'inspect', { peer: 1 }, 403)
  assert.deepEqual(await act(guest, 'chat', firstMessage), receipt)
  expectStatus(await host.post('/api/rooms/' + code + '/dice', { playerId: step.actor_id, sides: 6 }))
  const offered = expectStatus(await host.post(campaign + '/quests/accept', {
    actor_id: step.actor_id, quest_id: 'quest:astohan-crown-report', idempotency_key: 'offer',
  })).state
  const vote = campaign + '/party-decisions/' + offered.agentInteraction.id + '/votes'
  expectStatus(await host.post(vote, { ...borrowed, option_id: 'accept' }), 403)
  for (const [i, client] of [host, guest, third].entries()) {
    const actor_id = 'hero-slot-' + (i + 1)
    expectStatus(await client.post(vote, { actor_id, option_id: 'accept', idempotency_key: 'own-vote-' + i }))
  }
  assert.equal((await room(guest)).worldMemory.quests.find(q => q.id === 'quest:astohan-crown-report').status, 'active')
})

test('Обычный мир собирает участников в первой сцене, соло и прежние кампании запускаются сразу', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  await setupAdmin(server)
  const { client: host } = await registerUser(server, { name: 'Участник' })
  const { client: friend } = await registerUser(server, { name: 'Друг' })
  const bootstrap = { slotCount: 2, partyName: 'Следопыты', rulesetId: 'srd_5_2_1' }
  for (const body of [{ code: 'OLD-TABLE', bootstrap }, { code: 'SOLO', bootstrap: { ...bootstrap, slotCount: 1 }, lobby: true }]) {
    const result = expectStatus(await host.post('/api/campaigns', body), 201)
    assert.equal(result.state.partyTable, undefined)
    assert.equal(result.state.players.length, body.bootstrap.slotCount)
  }
  expectStatus(await host.post('/api/campaigns', { code, lobby: true, bootstrap }), 201)
  await act(friend, 'start', {}, 403)
  const { token } = expectStatus(await host.post(campaign + '/invites', {}), 201)
  expectStatus(await friend.post(campaign + '/join', { invite_token: token }))
  await act(friend, 'chat', { id: 'x'.repeat(81), text: 'Слишком длинный ключ' }, 400)
  const old = { id: 'same-local-id', text: 'Начало' }
  const first = await act(host, 'chat', old)
  await act(friend, 'chat', { ...old, text: 'Другой отправитель' })
  for (let i = 1; i < 100; ++i) await act(host, 'chat', { id: 'message-' + i, text: String(i) })
  for (const [i, client] of [host, friend].entries()) {
    const hero = importHero('hero-slot-' + (i + 1), ['Агафон', 'Пересвет'][i])
    expectStatus(await sendCommand(client, code, 'create-' + i, hero))
    await act(client, 'ready', { ready: true })
  }
  await act(host, 'start')
  await act(friend, 'arrive')
  await server.restart()
  const snapshot = await host.get('/api/rooms/' + code)
  const latest = expectStatus(snapshot).state.partyTable.messages
  assert.equal(latest.length, 100)
  assert.equal(latest[0].text, 'Другой отправитель')
  assert.deepEqual(await act(host, 'chat', old), first)
  assert.equal((await act(host, 'chat', { ...old, text: 'Замена' }, 409)).code, 'IDEMPOTENCY_CONFLICT')
  assert.equal(expectStatus(await host.get('/api/rooms/' + code)).version, snapshot.body.version)
  assert.equal((await room(friend)).partyTable.members[1].arrived, true)
  assert.equal((await room(host)).players.length, 1)
  await act(host, 'arrive')
  assert.equal((await room(friend)).players.length, 2)
})
