import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { approachPatrol } from './kit/resident-patrol.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const { residents } = JSON.parse(readFileSync(new URL('../data/open-world-residents.json', import.meta.url)))
const city = 'astohan-stormberg'
const byId = suffix => residents.find(r => r.id === city + '-' + suffix)
const shop = byId('shop-38-resident-0')
const inn = byId('tavern-3-resident-0')
const guard = byId('palace-0-resident-7')
const watch = byId('palace-0-resident-12')
const guest = byId('tavern-3-resident-6')

async function fixture(t, code, people, elapsed_minutes) {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-hours-' })
  const { client: gm } = await setupAdmin(server)
  const ids = Object.keys(people)
  const positions = Object.fromEntries(ids.map((id,i) => {
    const { x, z } = people[id]
    return [id, { x: 2+i, y: 3, world: { location_id: city, x, z } }]
  }))
  await createCampaign(gm, { code, state: {
    sessionCode: code, partyMemberIds: ids, activePlayerId: ids[0], engine_mode: 'enforce',
    players: ids.map((id,i) => ({ id, character: id, hp: 20, maxHp: 20, x: 2+i, y: 3, currency: { gold: 80 }, inventory: [] })),
    scene: { title: 'Площадь', location: 'Штормберг', location_id: city, turn: 1, cells: [] },
    mechanics: { positions, world_time: { unit: 'minute', amount: elapsed_minutes, elapsed_minutes } },
  } })
  const clients = {}
  for (const id of ids) clients[id] = (await addPlayer(server, gm, code, { heroIds: [id] })).client
  const path = '/api/campaigns/' + code
  const view = (actor, resident) => clients[actor].get(path + '/merchants/' + resident.merchant_id + '?actor_id=' + actor)
  const advance = async (id, amount) => expectStatus(await sendCommand(gm, code, id, {
    command_type: 'AdvanceTime', actor_id: ids[0], amount, unit: 'minute',
  }))
  const talk = (actor, npc, key) => clients[actor].post(path + '/world-dialogue', {
    actor_id: actor, resident_id: npc.id, message: 'Добрый вечер!', idempotency_key: key,
  })
  return { clients, server, path, view, advance, talk }
}

test('Лавка закрывается в 20:00. Покупки, продажа, обмен и беседа недоступны до 08:00, таверна работает', { timeout: runnerTimeout(120_000) }, async t => {
  const code = 'CITY-HOURS'
  const { clients: { runa }, server, path, view, advance, talk } = await fixture(t, code, {
    runa: { x: shop.x, z: shop.z+2.1 }, leif: inn,
  }, 719)
  const room = async () => expectStatus(await runa.get('/api/rooms/' + code)).state
  const start = expectStatus(await view('runa', shop)).merchant_view
  const buy = { command_type: 'BuyItem', actor_id: 'runa', merchant_id: shop.merchant_id, stock_id: 'herbalism-kit', quantity: 1 }
  const order = { ...buy, expected_state_version: start.expected_state_version }
  const purchase = expectStatus(await sendCommand(runa, code, 'before', order))
  const item_id = purchase.merchant_view.sell_quotes.find(q => q.catalog_id === 'srd_5_2_1:herbalism-kit').item_id
  expectStatus(await talk('runa', shop, 'day'))
  await advance('close', 1)
  const closed = await room()
  assert.ok(!closed.merchants.some(m => m.id === shop.merchant_id))
  const refused = expectStatus(await view('runa', shop), 409)
  assert.equal(refused.code, 'MERCHANT_CLOSED')
  assert.match(refused.error, /08:00.*20:00/)
  assert.equal(expectStatus(await talk('runa', shop, 'closed'), 409).code, 'MERCHANT_CLOSED')
  assert.equal(expectStatus(await sendCommand(runa, code, 'before', order)).idempotent_replay, true)
  const trade = fields => runa.post(path + '/merchants/' + shop.merchant_id + '/commands', {
    idempotency_key: fields.command_type, command: { actor_id: 'runa', expected_state_version: closed.state_version, ...fields },
  })
  assert.equal(expectStatus(await sendCommand(runa, code, 'late', { ...buy, expected_state_version: closed.state_version }), 400).code, 'MERCHANT_CLOSED')
  for (const command of [
    { command_type: 'SellItem', item_id, quantity: 1 },
    { command_type: 'BarterItems', offer: [{ item_id, quantity: 1 }], request: [{ stock_id: 'potion-of-healing', quantity: 1 }], gold_cp: 4750 },
  ]) assert.equal(expectStatus(await trade(command), 400).code, 'MERCHANT_CLOSED')
  assert.equal((await room()).state_version, closed.state_version)
  expectStatus(await view('leif', inn))
  expectStatus(await talk('leif', inn, 'night'))
  await server.restart()
  assert.equal(expectStatus(await view('runa', shop), 409).code, 'MERCHANT_CLOSED')
  const move = (key, path) => sendCommand(runa, code, key, {
    command_type: 'MoveActor', actor_id: 'runa', world_walk: { version: 1, path },
  })
  const aisle = { x: 1113, z: shop.z+2.1 }
  expectStatus(await move('exit', [aisle, { x: 1113, z: 246.2 }]))
  assert.equal(expectStatus(await view('runa', shop),409).code,'MERCHANT_NOT_PRESENT')
  expectStatus(await move('return', [aisle, { x: shop.x, z: shop.z+2.1 }]))
  await advance('until-morning', 719)
  assert.equal(expectStatus(await view('runa', shop), 409).code, 'MERCHANT_CLOSED')
  await advance('open', 1)
  const reopened = expectStatus(await view('runa', shop)).merchant_view
  assert.equal(reopened.balance_cp, purchase.merchant_view.balance_cp)
  const version = (await room()).state_version
  assert.ok(version > closed.state_version)
  assert.deepEqual(reopened.buy_quotes, purchase.merchant_view.buy_quotes.map(quote => ({
    ...quote, state_version: version, expected_state_version: version,
  })))
  expectStatus(await talk('runa', shop, 'open'))
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(replay.events.filter(e => e.event_type === 'MerchantPurchaseCompleted').length, 1)
  assert.equal(replay.state.mechanics.world_time.elapsed_minutes, 1440)
})

test('«Медный якорь». С середины лестницы нельзя обратиться к Мире через перила', { timeout: runnerTimeout(60_000) }, async t => {
  const code = 'CITY-STAIR-TALK'
  const { clients: { runa }, path, view, talk } = await fixture(t, code, {
    runa: { x: 1124.63, z: 207.50 }, leif: { x: 1123.3, z: 208.95 },
  }, 720)
  const rumor = () => runa.get(path + '/world-dialogue?actor_id=runa&resident_id=' + guest.id)
  assert.equal(guest.name, 'Скрипачка Мира')
  assert.equal(expectStatus(await rumor(),409).code,'NPC_TOO_FAR')
  assert.equal(expectStatus(await talk('runa', guest, 'behind-rail'),409).code,'NPC_TOO_FAR')
  assert.equal(expectStatus(await view('runa', inn),409).code,'MERCHANT_NOT_PRESENT')
  expectStatus(await talk('leif', guest, 'beside-the-musician'))
  const move = (key, path) => sendCommand(runa, code, key, {
    command_type: 'MoveActor', actor_id: 'runa', world_walk: { version: 1, path },
  })
  expectStatus(await move('up', [{ x: 1125, z: 207.5, floor: 1 }]))
  assert.equal(expectStatus(await rumor(),409).code,'NPC_TOO_FAR')
  expectStatus(await move('back-to-hall', [
    { x: 1124.8, z: 207.5 }, { x: 1121.4, z: 207.5 }, { x: 1121.4, z: 208.95 },
  ]))
  expectStatus(await rumor())
  expectStatus(await talk('runa', guest, 'returned'))
})

test('У ворот меняется караул. Гость таверны доступен через полночь до двух часов', { timeout: runnerTimeout(90_000) }, async t => {
  const code = 'CITY-WATCH-HOURS'
  const { advance, talk: speak, clients } = await fixture(t, code, { runa: guard, leif: guest }, 719)
  const talk = async (who, npc, key) => {
    await approachPatrol(clients[who], code, who, npc, key)
    return speak(who, npc, key)
  }
  const absent = async (who,npc,key) => assert.equal(expectStatus(await talk(who,npc,key),409).code,'NPC_OFF_DUTY')
  expectStatus(await talk('runa',guard,'guard'))
  await absent('runa',watch,'early')
  await advance('shift',1)
  await absent('runa',guard,'late')
  expectStatus(await talk('runa',watch,'watch'))
  await advance('midnight',240)
  expectStatus(await talk('leif',guest,'midnight'))
  await advance('last-minute',119)
  expectStatus(await talk('leif',guest,'last'))
  await advance('leaves',1)
  await absent('leif',guest,'gone')
})
