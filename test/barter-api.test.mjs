import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const { vendors } = JSON.parse(readFileSync(new URL('../data/stormberg-shops.json', import.meta.url)))
const city = vendors.find(v => v.name === 'Алхимическая лавка «Вереск»')

for (const urban of [false, true]) {
  const code = urban ? 'BARTER-PORT' : 'BARTER-MARKET'
  const merchant = urban ? city.id : 'stall'
  const stock = urban ? 'herbalism-kit' : 'rope'

  test(`Обмен в ${urban ? 'городской лавке' : 'обычной лавке'} — права, расчёт, повтор и replay`, { timeout: runnerTimeout(90_000) }, async t => {
    const server = await startTestServer(t)
    const { client: gm } = await setupAdmin(server)
    const location_id = 'astohan-stormberg'
    await createCampaign(gm, { code, state: {
      sessionCode: code, partyMemberIds: ['runa', 'leif'], activePlayerId: 'runa', engine_mode: 'enforce',
      players: ['runa', 'leif'].map((id, i) => ({
        id, character: id, hp: 10, maxHp: 10, x: 2+i, y: 3, currency: { gold: 6 },
        inventory: [
          { id: 'food', name: 'Паёк', catalog_id: 'srd_5_2_1:rations-one-day', quantity: 3 },
          { id: 'torch', name: 'Факел', catalog_id: 'srd_5_2_1:torch', quantity: 1 },
        ],
      })),
      scene: { title: 'Площадь', location: 'Штормберг', location_id, turn: 1, cells: [] },
      mechanics: { positions: { runa: { x: 2, y: 3, world: { location_id, x: city.x, z: city.z+2.1 } } } },
      merchants: urban ? [] : [{
        id: merchant, name: 'Марта', location: 'Штормберг', available: true, purse_cp: 0,
        stock: [{ stock_id: stock, catalog_id: 'srd_5_2_1:rope-hempen-50-feet', name: 'Верёвка', quantity: 2 }],
      }],
    } })
    const { client } = await addPlayer(server, gm, code, { heroIds: ['runa'] })
    const { client: other } = await addPlayer(server, gm, code, { heroIds: ['leif'] })
    const endpoint = `/api/campaigns/${code}/merchants/${merchant}`
    const view = async () => expectStatus(await client.get(endpoint + '?actor_id=runa')).merchant_view
    const initial = await view()
    const price = initial.buy_quotes.find(line => line.stock_id === stock).unit_price_cp
    const credit = initial.sell_quotes.find(line => line.item_id === 'food').unit_price_cp
    assert.ok(price > credit && credit > 0)
    const order = {
      command_type: 'BarterItems', actor_id: 'runa', merchant_id: merchant, expected_state_version: initial.expected_state_version,
      offer: [{ item_id: 'food', quantity: 1 }], request: [{ stock_id: stock, quantity: 1 }], gold_cp: price - credit,
    }
    assert.equal(expectStatus(await sendCommand(other, code, 'foreign', order), 403).code, 'ACTOR_FORBIDDEN')
    if (urban) assert.equal(expectStatus(await sendCommand(other, code, 'remote', { ...order, actor_id: 'leif' }), 400).code, 'MERCHANT_NOT_PRESENT')
    const invalid = { ...order, gold_cp: 0 }
    assert.equal(expectStatus(await sendCommand(client, code, 'short', invalid), 400).code, 'BARTER_PRICE_MISMATCH')
    assert.equal((await view()).expected_state_version, initial.expected_state_version)
    const submit = () => client.post(endpoint + '/commands', { idempotency_key: 'swap', command: order })
    assert.equal(expectStatus(await submit()).idempotent_replay, false)
    const after = await view()
    assert.equal(after.balance_cp, initial.balance_cp - order.gold_cp)
    assert.equal(expectStatus(await submit()).idempotent_replay, true)
    for (const command of [
      invalid, { ...order, offer: [{ item_id: 'food', quantity: 2 }] },
      { ...order, request: [{ stock_id: stock, quantity: 2 }] },
    ]) {
      const changed = await client.post(endpoint + '/commands', { idempotency_key: 'swap', command })
      assert.equal(expectStatus(changed, 409).code, 'IDEMPOTENCY_CONFLICT')
    }
    assert.equal(expectStatus(await sendCommand(client, code, 'stale', order), 409).code, 'STATE_VERSION_CONFLICT')
    await server.restart()
    assert.equal(expectStatus(await submit()).idempotent_replay, true)
    const replay = await readJournal(server, code, { useSnapshots: false })
    const rows = replay.events.filter(e => e.payload?.barter_version === 1)
    assert.deepEqual(rows.map(e => e.event_type), ['MerchantSaleCompleted', 'MerchantPurchaseCompleted'])
    const hero = replay.state.players.find(p => p.id === 'runa')
    assert.equal(hero.inventory.find(item => item.id === 'food').quantity, 2)
    assert.equal(rows[1].payload.barter_payment_cp, order.gold_cp)
    assert.equal(replay.commits.filter(c => c.events.some(e => e.payload?.barter_version === 1)).length, 1)

    const quotes = await view()
    const messages = async viewer => expectStatus(await viewer.get('/api/rooms/' + code)).state.messages
    const beforeSale = await messages(client)
    const offer = ['food', 'torch'].map(item_id => ({ item_id, quantity: 1 }))
    const payout = offer.reduce((sum, item) =>
      sum + quotes.sell_quotes.find(line => line.item_id === item.item_id).unit_price_cp, 0)
    const sale = {
      ...order, expected_state_version: quotes.expected_state_version,
      offer, request: [], gold_cp: 0, expected_payout_cp: payout,
    }
    const wrong = { ...sale, expected_payout_cp: payout + 1 }
    assert.equal(expectStatus(await sendCommand(other, code, 'sell-foreign', sale), 403).code, 'ACTOR_FORBIDDEN')
    assert.equal(expectStatus(await sendCommand(client, code, 'sell-wrong', wrong), 400).code, 'BARTER_PRICE_MISMATCH')
    const missing = { ...sale, offer: [offer[0], { item_id: 'gone', quantity: 1 }] }
    const refused = await client.post(endpoint + '/commands', { idempotency_key: 'sell-missing', command: missing })
    assert.equal(expectStatus(refused, 404).code, 'ITEM_NOT_FOUND')
    assert.equal((await view()).expected_state_version, quotes.expected_state_version)
    assert.deepEqual(await messages(client), beforeSale)
    const sell = command => urban
      ? client.post(endpoint + '/commands', { idempotency_key: 'sell', command })
      : sendCommand(client, code, 'sell', command)
    const sold = expectStatus(await sell(sale))
    assert.equal(sold.idempotent_replay, false)
    const coins = [[Math.floor(payout / 100), 'зм'], [Math.floor(payout / 10) % 10, 'см'], [payout % 10, 'мм']]
      .filter(([count]) => count).map(pair => pair.join(' ')).join(' ')
    assert.ok(sold.narration.endsWith(`Паёк × 1, Факел × 1. Получено ${coins}.`), sold.narration)
    const checkReceipt = async () => {
      const own = (await messages(client)).filter(line => line.id === sold.narration_message_id)
      assert.deepEqual(own.map(line => line.text), [sold.narration])
      assert.ok(!(await messages(other)).some(line => line.id === sold.narration_message_id || line.text === sold.narration))
    }
    await checkReceipt()
    assert.equal(expectStatus(await sell(wrong), 409).code, 'IDEMPOTENCY_CONFLICT')
    assert.equal(expectStatus(await sell({ ...sale, offer: [...offer].reverse() })).idempotent_replay, true)
    await server.restart()
    assert.equal(expectStatus(await sell(sale)).idempotent_replay, true)
    await checkReceipt()
    assert.equal((await view()).balance_cp, quotes.balance_cp + payout)
    const final = await readJournal(server, code, { useSnapshots: false })
    const sales = final.commits.filter(c => c.events.some(e => e.payload?.barter_payment_cp === -payout))
    assert.equal(sales.length, 1)
    assert.equal(sales[0].events.filter(e => e.event_type === 'MerchantSaleCompleted').length, 2)
    assert.ok(sales[0].events.filter(e => e.event_type === 'MerchantSaleCompleted').every(e => e.visibility === 'specific_player'))
    const bag = final.state.players.find(p => p.id === 'runa').inventory
    assert.equal(bag.find(item => item.id === 'food').quantity, 1)
    assert.ok(!bag.some(item => item.id === 'torch'))
  })
}
