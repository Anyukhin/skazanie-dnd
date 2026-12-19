import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { merchantSession } from './kit/merchant-session.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const JSON_HEADERS = { 'Content-Type': 'application/json' }

async function request(baseUrl, path, { method = 'GET', cookie, body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : JSON_HEADERS), ...(cookie ? { Cookie: cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* assertion reports raw body */ }
  return { response, status: response.status, body: json, text }
}

function cookie(result) {
  return result.response.headers.get('set-cookie')?.split(';')[0]
}

function assertStatus(result, status, log) {
  assert.equal(result.status, status, `${result.text}\n${log()}`)
  assert.ok(result.body && typeof result.body === 'object')
}

function businessEvent(result, type) {
  return (result?.mechanics ?? []).find((event) => event.event_type === type)
}

async function merchantView(baseUrl, session, merchantId, actorId, sessionCookie) {
  return request(baseUrl, `/api/campaigns/${session}/merchants/${encodeURIComponent(merchantId)}?actor_id=${encodeURIComponent(actorId)}`, { cookie: sessionCookie })
}

async function merchantCommand(baseUrl, session, merchantId, sessionCookie, idempotencyKey, command) {
  return request(baseUrl, `/api/campaigns/${session}/merchants/${encodeURIComponent(merchantId)}/commands`, {
    method: 'POST', cookie: sessionCookie, body: { idempotency_key: idempotencyKey, command },
  })
}

test('витрина после перезагрузки получает подтверждение единственной покупки через HTTP', { timeout: runnerTimeout(40_000) }, async (t) => {
  const server = await startTestServer(t)
  const { client: gm } = await setupAdmin(server)
  const code = 'SHOP-RETRY'
  await createCampaign(gm, { code, state: {
    sessionCode: code, partyMemberIds: ['hero'], activePlayerId: 'hero', engine_mode: 'enforce',
    players: [{ id: 'hero', character: 'Заря', hp: 10, maxHp: 10, currency: { gold: 10 }, inventory: [
      { id: 'shard', name: 'Осколок лунного камня', type: 'treasure', rarity: 'редкий', quantity: 1 },
    ] }],
    merchants: [{
      id: 'shop', name: 'Марта', location: 'Рынок', available: true, pricing: {}, purse_cp: 1000,
      stock: [{ stock_id: 'torch', catalog_id: 'srd_5_2_1:torch', name: 'Факел', quantity: 10 }],
      services: [{ service_id: 'repair', name: 'Починка', kind: 'repair', base_price_cp: 100, duration_minutes: 30 }],
    }],
    scene: { title: 'Площадь', location: 'Рынок', turn: 1, cells: [] },
  } })
  const { client, user } = await addPlayer(server, gm, code, { heroIds: ['hero'] })
  const attempts = []
  const interrupted = new Set()
  let connectionLost = false
  const transportFetch = async (path, init) => {
    if (init?.method === 'POST' && connectionLost) throw new TypeError('Нет связи до отправки')
    const response = await client.fetch(path, init)
    if (init?.method === 'POST') {
      const result = await response.clone().json()
      attempts.push(result)
      const type = JSON.parse(init.body).command.command_type
      if (response.ok && !interrupted.has(type)) {
        interrupted.add(type)
        throw new TypeError('Связь оборвалась после записи сделки')
      }
    }
    return response
  }
  const open = async (window) => {
    const page = merchantSession({ campaign: code, accountId: user.id, transportFetch, window })
    await page.render().loadMerchant('shop', 'hero')
    return page
  }
  const buy = (page) => page.render().buyFromMerchant('shop', 'hero', 'torch', 1)
  const first = await open()
  const { balance_cp: balance, buy_quotes: [quote] } = first.context.merchantView
  await buy(first)
  assert.equal(attempts.length, 1)
  const page = await open(first.context.window)
  assert.equal(page.context.merchantView.balance_cp, balance - quote.unit_price_cp)
  assert.match(page.writes.findLast(([name]) => name === 'setMerchantNarration')[1], /повторите то же действие/iu)
  await buy(page)
  const room = expectStatus(await client.get(`/api/rooms/${code}`)).state
  assert.equal(room.economyLog.filter((entry) => entry.type === 'purchase').length, 1)
  assert.equal(attempts[1].idempotent_replay, true)
  assert.match(page.writes.findLast(([name]) => name === 'setMerchantNarration')[1], /уже учтена/iu)
  assert.equal(page.context.merchantView.balance_cp, balance - quote.unit_price_cp)
  assert.equal(page.context.merchantView.merchant.stock[0].quantity, 9)
  const torch = room.players[0].inventory.find((item) => item.catalog_id === 'srd_5_2_1:torch')
  assert.equal(torch.quantity, 1)
  for (const state of [room, page.context.stateRef.current]) {
    assert.equal(state.messages.filter((entry) => entry.text === attempts[0].narration).length, 1)
  }
  await buy(page)
  assert.equal(attempts[2].idempotent_replay, false)
  assert.equal(page.context.merchantView.balance_cp, balance - 2 * quote.unit_price_cp)
  assert.equal(page.context.merchantView.merchant.stock[0].quantity, 8)

  // Если первый запрос не дошёл, старое намерение не оплачивается по выросшей цене.
  connectionLost = true
  await buy(page)
  connectionLost = false
  expectStatus(await gm.post(`/api/campaigns/${code}/merchants/commands`, { command: {
    command_type: 'ConfigureMerchant', merchant_id: 'shop', expected_state_version: page.context.merchantView.expected_state_version,
    configuration: { pricing: { buy_markup_bps: 20_000 } },
  } }, { idempotencyKey: 'higher-price' }))
  const updated = await open(page.context.window)
  const nextPrice = updated.context.merchantView.buy_quotes[0].unit_price_cp
  assert.ok(nextPrice > quote.unit_price_cp)
  const beforeRetry = updated.context.merchantView.balance_cp
  await buy(updated)
  assert.equal(attempts[3].code, 'STATE_VERSION_CONFLICT')
  const refreshed = await open(page.context.window)
  assert.equal(refreshed.context.merchantView.balance_cp, beforeRetry)
  assert.equal(refreshed.context.merchantView.merchant.stock[0].quantity, 8)
  assert.equal(refreshed.writes.findLast(([name]) => name === 'setMerchantNarration')[1], null)
  await buy(refreshed)
  assert.equal(refreshed.context.merchantView.balance_cp, beforeRetry - nextPrice)

  for (const [name, action] of [
    ['продажа', (shop) => shop.sellToMerchant('shop', 'hero', torch.id, 1)],
    ['услуга', (shop) => shop.purchaseMerchantService('shop', 'hero', 'repair')],
    ['оценка', (shop) => shop.appraiseWithMerchant('shop', 'hero', 'shard')],
    ['торг', (shop) => shop.bargainWithMerchant('shop', 'hero')],
  ]) {
    await t.test(`${name} после обрыва не создаёт вторую запись`, async () => {
      const before = await open(page.context.window)
      await action(before.render())
      const confirmed = attempts.at(-1)
      assert.equal(confirmed.idempotent_replay, false, confirmed.error)
      const after = await open(page.context.window)
      await action(after.render())
      const repeated = attempts.at(-1)
      assert.equal(repeated.idempotent_replay, true, repeated.error)
      assert.equal(repeated.turn_id, confirmed.turn_id)
      assert.equal(after.context.merchantView.balance_cp, confirmed.merchant_view.balance_cp)
      assert.equal(after.context.stateRef.current.economyLog.length, confirmed.authoritative_state.economyLog.length)
    })
  }
})

test('merchant API is authoritative, stale-safe, idempotent and durable across restart', { timeout: runnerTimeout(40_000) }, async (t) => {
  const setupToken = 'merchant-api-setup-token'
  const server = await startTestServer(t, { setupToken, storagePrefix: 'skazanie-merchant-api-' })
  const log = server.output
  // После restart() порт новый — адрес перечитывается ниже.
  let baseUrl = server.baseUrl

  const setup = await request(baseUrl, '/api/auth/setup-admin', {
    method: 'POST',
    body: { name: 'Merchant Admin', email: 'admin@merchant.test', password: 'very-secure-admin-password', setupToken },
  })
  assertStatus(setup, 201, log)
  const adminCookie = cookie(setup)
  const registered = await request(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { name: 'Merchant Player', email: 'player@merchant.test', password: 'very-secure-player-password' },
  })
  assertStatus(registered, 201, log)
  const playerCookie = cookie(registered)

  const initialState = {
    sessionCode: 'SHOP-HTTP', campaign: 'Merchant integration', partyName: 'Customers', partyMemberIds: ['hero', 'foreign'],
    activePlayerId: 'hero', engine_mode: 'enforce', isNarrating: false, pendingCheck: null, suggestions: [], messages: [],
    players: [
      {
        id: 'hero', name: 'Player', character: 'Aster', hp: 10, maxHp: 10, armor: 12, proficiency: 2,
        abilities: { str: 16, dex: 10, con: 10, int: 10, wis: 10, cha: 16 }, skills: { persuasion_bonus: 2 },
        currency: { copper: 0, silver: 0, gold: 101, platinum: 0 },
        inventory: [
          { id: 'hero-dagger', catalog_id: 'srd_5_2_1:dagger', name: 'Кинжал', type: 'weapon', quantity: 2, equipped: false, base_price_cp: 99_999, combat: { kind: 'melee', ability: 'dex', damage: '1d4', damageType: 'piercing', normalRange: 5 } },
          { id: 'quest-letter', name: 'Письмо короля', type: 'document', rarity: 'сюжетный', quantity: 1, equipped: false, base_price_cp: 10_000 },
          {
            id: 'moon-shard', name: 'Осколок лунного клинка', type: 'treasure', rarity: 'редкий', quantity: 1, equipped: false,
            base_price_cp: 99_999_999, price_provenance: 'server_appraisal_policy', appraisal_policy_id: 'agent:free-price:v1',
            appraisal: { authoritative: true, base_price_cp: 99_999_999, appraisal_fingerprint: 'f'.repeat(64) },
          },
        ], online: true,
      },
      { id: 'foreign', name: 'Other', character: 'Bryn', hp: 10, maxHp: 10, armor: 12, abilities: { cha: 10 }, currency: { gold: 100 }, inventory: [], online: true },
    ],
    merchants: [
      {
        id: 'marten.shop', name: 'Мартен', location: 'РЫНОЧНАЯ   ПЛОЩАДЬ', available: true,
        purse_cp: 20_000,
        secret_inventory_note: 'GM_ONLY_MERCHANT_SECRET',
        pricing: { buy_markup_bps: 11_000, sell_rate_bps: 5_000, bargain_dc: 15, success_discount_bps: 1_000, failure_markup_bps: 500, agent_adjustment_bps: 0 },
        services: [{ service_id: 'repair', name: 'Repair armor', kind: 'repair', base_price_cp: 100, duration_minutes: 30 }],
        stock: [
          { stock_id: 'potion', catalog_id: 'srd_5_2_1:potion-of-healing', name: 'Зелье лечения', type: 'consumable', quantity: 3, base_price_cp: 1, secret_supplier: 'GM_ONLY_STOCK_SECRET' },
          { stock_id: 'rope', catalog_id: 'srd_5_2_1:rope-hempen-50-feet', name: 'Верёвка', type: 'tool', quantity: 4, base_price_cp: 99_999 },
          { stock_id: 'rations', catalog_id: 'srd_5_2_1:rations-one-day', name: 'Паёк', type: 'consumable', quantity: 12, base_price_cp: 99_999 },
          { stock_id: 'torch', catalog_id: 'srd_5_2_1:torch', name: 'Факел', type: 'other', quantity: 10, base_price_cp: 99_999 },
        ],
        restock_policy: {
          enabled: true,
          interval_minutes: 60,
          last_restock_world_minute: 0,
          targets: [{ stock_id: 'potion', target_quantity: 3 }],
        },
      },
      { id: 'far-merchant', name: 'Дальний торговец', location: 'Другой город', available: true, pricing: {}, stock: [] },
      {
        id: 'dead-merchant', name: 'Погибший торговец', location: 'рыночная площадь', available: true, pricing: {},
        stock: [{ stock_id: 'dead-torch', catalog_id: 'srd_5_2_1:torch', quantity: 1 }],
      },
    ],
    npc_world: { vitals: { 'dead-merchant': { hp: 0, max_hp: 4, alive: false } } },
    scene: { title: 'Market', location: 'рыночная площадь', mood: 'Busy', objective: 'Trade', turn: 1, cells: [] },
    mechanics: { world_time: { elapsed_minutes: 60 } },
    adventure: { chapter: 1, history: [], visitedLocations: ['Рыночная площадь'] },
  }

  const created = await request(baseUrl, '/api/campaigns', { method: 'POST', cookie: adminCookie, body: { code: 'SHOP-HTTP', name: initialState.campaign, state: initialState } })
  assertStatus(created, 201, log)
  const users = await request(baseUrl, '/api/admin/users', { cookie: adminCookie })
  const user = users.body.users.find((candidate) => candidate.email === 'player@merchant.test')
  const assigned = await request(baseUrl, `/api/admin/users/${user.id}`, { method: 'PATCH', cookie: adminCookie, body: { heroIds: ['hero'] } })
  assertStatus(assigned, 200, log)
  const initialView = await merchantView(baseUrl, 'SHOP-HTTP', 'marten.shop', 'hero', playerCookie)
  assertStatus(initialView, 200, log)
  const deadView = await merchantView(baseUrl, 'SHOP-HTTP', 'dead-merchant', 'hero', playerCookie)
  assertStatus(deadView, 409, log)
  assert.equal(deadView.body.code, 'MERCHANT_UNAVAILABLE')
  const deadCommand = await merchantCommand(baseUrl, 'SHOP-HTTP', 'dead-merchant', playerCookie, 'dead-merchant-buy', {
    command_type: 'BuyItem', actor_id: 'hero', stock_id: 'dead-torch', quantity: 1,
    expected_state_version: initialView.body.merchant_view.expected_state_version,
  })
  assertStatus(deadCommand, 400, log)
  assert.equal(deadCommand.body.code, 'MERCHANT_UNAVAILABLE')
  const foreignView = await merchantView(baseUrl, 'SHOP-HTTP', 'marten.shop', 'foreign', playerCookie)
  assertStatus(foreignView, 403, log)
  assert.equal(foreignView.body.code, 'ACTOR_FORBIDDEN')
  const adminView = await merchantView(baseUrl, 'SHOP-HTTP', 'marten.shop', 'hero', adminCookie)
  assertStatus(adminView, 200, log)
  assert.equal(initialView.body.merchant_view.merchant.location, 'РЫНОЧНАЯ   ПЛОЩАДЬ')
  assert.equal(initialView.body.merchant_view.merchant_purse_cp, 20_000)
  const firstPotion = initialView.body.merchant_view.buy_quotes.find((quote) => quote.stock_id === 'potion')
  assert.equal(firstPotion.breakdown.catalog_base_unit_cp, 5_000)
  assert.equal(firstPotion.breakdown.merchant_adjustment_percent, 10)
  assert.equal(initialView.body.merchant_view.customer.charisma_modifier, 3)
  assert.equal(initialView.body.merchant_view.customer.charisma_discount_bps, 300)
  assert.equal(firstPotion.breakdown.customer_adjustment_percent, -3)
  assert.equal(firstPotion.unit_price_cp, 5_350)
  assert.equal(initialView.body.merchant_view.merchant.stock.find((stock) => stock.stock_id === 'potion').base_price_cp, 5_000)
  const initialCustomQuote = initialView.body.merchant_view.sell_quotes.find((quote) => quote.item_id === 'moon-shard')
  assert.equal(initialCustomQuote.unit_price_cp, 0)
  assert.equal(initialCustomQuote.can_sell, false)
  assert.equal(initialCustomQuote.appraisal_required, true)
  assert.equal(initialCustomQuote.can_appraise, true)
  assert.equal(initialView.body.merchant_view.balance_cp, 10_100)
  assert.doesNotMatch(JSON.stringify(initialView.body), /GM_ONLY_/u)

  const roomBeforeTamper = await request(baseUrl, '/api/rooms/SHOP-HTTP', { cookie: playerCookie })
  assertStatus(roomBeforeTamper, 200, log)
  assert.deepEqual(roomBeforeTamper.body.state.merchants.map((merchant) => merchant.id), ['marten.shop'])
  assert.doesNotMatch(JSON.stringify(roomBeforeTamper.body.state.merchants), /GM_ONLY_|bargain_dc|agent_adjustment_bps|bargains/u)
  const tampered = structuredClone(roomBeforeTamper.body.state)
  tampered.players[0].currency = { platinum: 9_000_000, gold: 0, silver: 0, copper: 0 }
  tampered.players[0].inventory = [{ id: 'forged', name: 'Подделка', type: 'treasure', quantity: 999, base_price_cp: 100_000_000 }]
  tampered.players[0].abilities.cha = 30
  tampered.players[0].skills = { persuasion_bonus: 100 }
  tampered.merchants[0].pricing.buy_markup_percent = -99
  tampered.merchants[0].stock[0].quantity = 999_999
  tampered.economyLog = [{ id: 'forged-log', totalPriceCp: 0 }]
  const tamperResult = await request(baseUrl, '/api/rooms/SHOP-HTTP', { method: 'PUT', cookie: playerCookie, body: { state: tampered, baseVersion: roomBeforeTamper.body.version } })
  assertStatus(tamperResult, 410, log)
  assert.equal(tamperResult.body.code, 'ROOM_MUTATION_RETIRED')

  // Same fresh key, two different operations in parallel: exactly one may commit.
  const viewedVersion = initialView.body.merchant_view.expected_state_version
  const raced = await Promise.all([
    merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'merchant-race-key', { command_type: 'BuyItem', actor_id: 'hero', stock_id: 'torch', quantity: 1, expected_state_version: viewedVersion }),
    merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'merchant-race-key', { command_type: 'BuyItem', actor_id: 'hero', stock_id: 'rations', quantity: 1, expected_state_version: viewedVersion }),
  ])
  assert.deepEqual(raced.map((result) => result.status).sort(), [200, 409], raced.map((result) => result.text).join('\n'))
  const raceWinner = raced.find((result) => result.status === 200)
  assert.ok(raceWinner)
  assert.equal(raceWinner.body.idempotent_replay, false)

  let fresh = await merchantView(baseUrl, 'SHOP-HTTP', 'marten.shop', 'hero', playerCookie)
  assertStatus(fresh, 200, log)
  const afterRaceBalance = fresh.body.merchant_view.balance_cp
  const winnerCost = businessEvent(raceWinner.body, 'MerchantPurchaseCompleted').payload.total_price_cp
  assert.equal(afterRaceBalance, 10_100 - winnerCost)

  const insufficient = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'insufficient-funds', {
    command_type: 'BuyItem', actor_id: 'hero', stock_id: 'potion', quantity: 2,
    expected_state_version: fresh.body.merchant_view.expected_state_version, price_cp: 1,
  })
  assertStatus(insufficient, 400, log)
  assert.equal(insufficient.body.code, 'INSUFFICIENT_FUNDS')
  const foreign = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'foreign-owner', {
    command_type: 'BuyItem', actor_id: 'foreign', stock_id: 'torch', quantity: 1,
    expected_state_version: fresh.body.merchant_view.expected_state_version,
  })
  assertStatus(foreign, 403, log)
  assert.equal(foreign.body.code, 'ACTOR_FORBIDDEN')

  const buyCommand = {
    command_type: 'BuyItem', actor_id: 'hero', stock_id: 'potion', quantity: 1,
    expected_state_version: fresh.body.merchant_view.expected_state_version,
    price_cp: 1, base_price_cp: 1, item: { id: 'forged', name: 'Бесплатный артефакт' }, roll: 20,
  }
  const bought = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'buy-potion-once', buyCommand)
  assertStatus(bought, 200, log)
  const purchase = businessEvent(bought.body, 'MerchantPurchaseCompleted')
  assert.equal(purchase.payload.unit_price_cp, firstPotion.unit_price_cp)
  assert.equal(purchase.payload.item.name, 'Зелье лечения')
  assert.doesNotMatch(JSON.stringify(bought.body), /GM_ONLY_|secret_supplier|secret_inventory_note/u)
  const balanceAfterBuy = bought.body.merchant_view.balance_cp
  assert.equal(balanceAfterBuy, afterRaceBalance - firstPotion.unit_price_cp)
  assert.equal(bought.body.merchant_view.customer.purchases, 2)
  assert.equal(bought.body.merchant_view.customer.relationship, 4)
  assert.equal(bought.body.merchant_view.merchant.stock.find((stock) => stock.stock_id === 'potion').quantity, 2)
  assert.equal(bought.body.authoritative_state.players.find((candidate) => candidate.id === 'hero').inventory.find((item) => item.catalog_id === 'srd_5_2_1:potion-of-healing').quantity, 1)
  assert.equal(bought.body.authoritative_state.economyLog.at(-1).type, 'purchase')
  assert.equal(bought.body.provider, 'deterministic-merchant')
  assert.match(bought.body.narration, /Мартен.*Зелье лечения/u)
  const roomAfterBuy = await request(baseUrl, '/api/rooms/SHOP-HTTP', { cookie: playerCookie })
  assertStatus(roomAfterBuy, 200, log)
  assert.equal(roomAfterBuy.body.state.messages.filter((message) => message.id === bought.body.narration_message_id).length, 1)
  assert.equal(roomAfterBuy.body.state.messages.find((message) => message.id === bought.body.narration_message_id).text, bought.body.narration)

  const replayedBuy = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'buy-potion-once', buyCommand)
  assertStatus(replayedBuy, 200, log)
  assert.equal(replayedBuy.body.idempotent_replay, true)
  assert.equal(replayedBuy.body.turn_id, bought.body.turn_id)
  assert.equal(replayedBuy.body.narration, bought.body.narration)
  assert.equal(replayedBuy.body.provider, bought.body.provider)
  assert.equal(replayedBuy.body.merchant_view.balance_cp, balanceAfterBuy)
  assert.deepEqual(replayedBuy.body.merchant_view.customer, bought.body.merchant_view.customer)
  assert.equal(replayedBuy.body.merchant_view.merchant.stock.find((stock) => stock.stock_id === 'potion').quantity, 2)
  assert.equal(replayedBuy.body.authoritative_state.economyLog.filter((entry) => entry.type === 'purchase' && entry.stockId === 'potion').length, 1)
  assert.equal(replayedBuy.body.narration_message_id, bought.body.narration_message_id)
  const reusedKey = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'buy-potion-once', {
    ...buyCommand, stock_id: 'rope',
  })
  assertStatus(reusedKey, 409, log)
  assert.equal(reusedKey.body.code, 'IDEMPOTENCY_CONFLICT')

  const spoken = await request(baseUrl, '/api/narrate', {
    method: 'POST', cookie: playerCookie,
    body: {
      campaignId: 'SHOP-HTTP',
      idempotency_key: 'merchant-conversation-before-bargain',
      action: '\u0433\u043e\u0432\u043e\u0440\u044e \u0441 marten.shop \u043e \u0446\u0435\u043d\u0430\u0445',
    },
  })
  assertStatus(spoken, 200, log)
  assert.equal(spoken.body.mechanics.some((event) => event.event_type === 'NpcConversationRecorded'), true)
  assert.equal(spoken.body.authoritative_state.social.conversations.some((conversation) => conversation.npc_id === 'marten.shop'), true)

  const staleView = await merchantView(baseUrl, 'SHOP-HTTP', 'marten.shop', 'hero', playerCookie)
  assertStatus(staleView, 200, log)
  const staleVersion = staleView.body.merchant_view.expected_state_version
  const bargained = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'bargain-once', {
    command_type: 'BargainWithMerchant', actor_id: 'hero', expected_state_version: staleVersion,
    roll: 20, modifier: 100, difficulty: 1,
  })
  assertStatus(bargained, 200, log)
  const bargain = businessEvent(bargained.body, 'MerchantBargainResolved')
  assert.ok(Number.isInteger(bargain.payload.natural_roll) && bargain.payload.natural_roll >= 1 && bargain.payload.natural_roll <= 20)
  assert.equal(bargain.payload.modifier, 5)
  assert.equal(bargain.payload.difficulty, 15)
  assert.equal(bargained.body.authoritative_state.scene.location, 'рыночная площадь')
  assert.equal(bargained.body.authoritative_state.merchants[0].id, 'marten.shop')
  const stateAfterBargain = bargained.body.merchant_view
  const staleBuy = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'stale-buy-must-fail', {
    command_type: 'BuyItem', actor_id: 'hero', stock_id: 'rope', quantity: 1, expected_state_version: staleVersion,
  })
  assertStatus(staleBuy, 409, log)
  assert.equal(staleBuy.body.code, 'STATE_VERSION_CONFLICT')
  fresh = await merchantView(baseUrl, 'SHOP-HTTP', 'marten.shop', 'hero', playerCookie)
  assertStatus(fresh, 200, log)
  assert.equal(fresh.body.merchant_view.balance_cp, stateAfterBargain.balance_cp)
  assert.equal(fresh.body.merchant_view.merchant.stock.find((stock) => stock.stock_id === 'rope').quantity, stateAfterBargain.merchant.stock.find((stock) => stock.stock_id === 'rope').quantity)
  const ropeBeforePurchase = fresh.body.merchant_view.merchant.stock.find((stock) => stock.stock_id === 'rope').quantity
  const bargainedRopeQuote = fresh.body.merchant_view.buy_quotes.find((quote) => quote.stock_id === 'rope')
  const boughtAfterBargain = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'buy-after-bargain', {
    command_type: 'BuyItem', actor_id: 'hero', stock_id: 'rope', quantity: 1,
    expected_state_version: fresh.body.merchant_view.expected_state_version,
  })
  assertStatus(boughtAfterBargain, 200, log)
  const postBargainPurchase = businessEvent(boughtAfterBargain.body, 'MerchantPurchaseCompleted')
  assert.equal(postBargainPurchase.payload.unit_price_cp, bargainedRopeQuote.unit_price_cp)
  assert.ok(Math.abs(bargainedRopeQuote.breakdown.bargain_adjustment_percent) <= 10)
  assert.equal(boughtAfterBargain.body.merchant_view.merchant.stock.find((stock) => stock.stock_id === 'rope').quantity, ropeBeforePurchase - 1)
  fresh = await merchantView(baseUrl, 'SHOP-HTTP', 'marten.shop', 'hero', playerCookie)
  assertStatus(fresh, 200, log)

  const staleAppraisal = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'stale-appraisal-must-fail', {
    command_type: 'AppraiseItem', actor_id: 'hero', item_id: 'moon-shard', expected_state_version: staleVersion,
  })
  assertStatus(staleAppraisal, 409, log)
  assert.equal(staleAppraisal.body.code, 'STATE_VERSION_CONFLICT')
  const foreignAppraisal = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'foreign-appraisal-must-fail', {
    command_type: 'AppraiseItem', actor_id: 'foreign', item_id: 'moon-shard', expected_state_version: fresh.body.merchant_view.expected_state_version,
  })
  assertStatus(foreignAppraisal, 403, log)
  assert.equal(foreignAppraisal.body.code, 'ACTOR_FORBIDDEN')

  const purseBeforeAppraisal = fresh.body.merchant_view.merchant_purse_cp
  const appraisalCommand = {
    command_type: 'AppraiseItem', actor_id: 'hero', item_id: 'moon-shard',
    expected_state_version: fresh.body.merchant_view.expected_state_version,
    price_cp: 1, base_price_cp: 1, estimated_price_cp: 1,
    price_provenance: 'client', appraisal_policy_id: 'agent:free-price:v1',
    appraisal: { authoritative: true, base_price_cp: 1 },
  }
  const appraised = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'appraise-moon-shard-once', appraisalCommand)
  assertStatus(appraised, 200, log)
  assert.equal(appraised.body.idempotent_replay, false)
  const appraisalEvent = businessEvent(appraised.body, 'MerchantItemAppraised')
  assert.ok(appraisalEvent)
  assert.equal(appraisalEvent.payload.item_id, 'moon-shard')
  assert.equal(appraisalEvent.payload.base_unit_price_cp, 6_250)
  assert.equal(appraisalEvent.payload.appraisal.base_price_cp, 6_250)
  assert.equal(appraisalEvent.payload.appraisal.provenance, 'server_appraisal_policy')
  assert.equal(appraisalEvent.payload.appraisal.policy_id, 'skazanie:item-appraisal:category-rarity-condition:v1')
  assert.notEqual(appraisalEvent.payload.appraisal.policy_id, 'agent:free-price:v1')
  assert.equal(appraised.body.merchant_view.merchant_purse_cp, purseBeforeAppraisal)
  const appraisedQuote = appraised.body.merchant_view.sell_quotes.find((quote) => quote.item_id === 'moon-shard')
  assert.equal(appraisedQuote.breakdown.catalog_base_unit_cp, 6_250)
  assert.equal(appraisedQuote.price_provenance, 'server_appraisal_policy')
  assert.equal(appraisedQuote.appraisal_required, false)
  assert.equal(appraisedQuote.can_appraise, false)
  assert.equal(appraisedQuote.can_sell, true)
  assert.ok(appraised.body.authoritative_state.economyLog.some((entry) => entry.type === 'appraisal' && entry.itemId === 'moon-shard'))

  const replayedAppraisal = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'appraise-moon-shard-once', appraisalCommand)
  assertStatus(replayedAppraisal, 200, log)
  assert.equal(replayedAppraisal.body.idempotent_replay, true)
  assert.equal(replayedAppraisal.body.turn_id, appraised.body.turn_id)
  assert.equal(businessEvent(replayedAppraisal.body, 'MerchantItemAppraised').payload.base_unit_price_cp, 6_250)
  assert.equal(replayedAppraisal.body.merchant_view.merchant_purse_cp, purseBeforeAppraisal)
  assert.equal(replayedAppraisal.body.authoritative_state.economyLog.filter((entry) => entry.type === 'appraisal' && entry.itemId === 'moon-shard').length, 1)
  const appraisalKeyConflict = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'appraise-moon-shard-once', {
    ...appraisalCommand, item_id: 'quest-letter',
  })
  assertStatus(appraisalKeyConflict, 409, log)
  assert.equal(appraisalKeyConflict.body.code, 'IDEMPOTENCY_CONFLICT')
  const appraiseTwice = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'appraise-moon-shard-twice', {
    command_type: 'AppraiseItem', actor_id: 'hero', item_id: 'moon-shard',
    expected_state_version: appraised.body.merchant_view.expected_state_version,
  })
  assertStatus(appraiseTwice, 400, log)
  assert.equal(appraiseTwice.body.code, 'ITEM_ALREADY_APPRAISED')

  fresh = await merchantView(baseUrl, 'SHOP-HTTP', 'marten.shop', 'hero', playerCookie)
  assertStatus(fresh, 200, log)

  const daggerQuote = fresh.body.merchant_view.sell_quotes.find((quote) => quote.item_id === 'hero-dagger')
  assert.ok(daggerQuote.can_sell)
  assert.equal(fresh.body.merchant_view.sell_quotes.find((quote) => quote.item_id === 'quest-letter').can_sell, false)
  const sellCommand = {
    command_type: 'SellItem', actor_id: 'hero', item_id: 'hero-dagger', quantity: 1,
    expected_state_version: fresh.body.merchant_view.expected_state_version, price_cp: 99_999_999,
  }
  const sold = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'sell-dagger-once', sellCommand)
  assertStatus(sold, 200, log)
  const sale = businessEvent(sold.body, 'MerchantSaleCompleted')
  assert.equal(sale.payload.unit_price_cp, daggerQuote.unit_price_cp)
  assert.equal(sold.body.merchant_view.balance_cp, fresh.body.merchant_view.balance_cp + daggerQuote.unit_price_cp)
  assert.equal(sold.body.merchant_view.merchant_purse_cp, fresh.body.merchant_view.merchant_purse_cp - daggerQuote.unit_price_cp)
  assert.equal(sold.body.authoritative_state.players.find((candidate) => candidate.id === 'hero').inventory.find((item) => item.id === 'hero-dagger').quantity, 1)
  assert.equal(sold.body.authoritative_state.economyLog.at(-1).type, 'sale')

  const repeatBargain = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'bargain-twice', {
    command_type: 'BargainWithMerchant', actor_id: 'hero', expected_state_version: sold.body.merchant_view.expected_state_version,
  })
  assertStatus(repeatBargain, 400, log)
  assert.equal(repeatBargain.body.code, 'BARGAIN_ALREADY_RESOLVED')
  const far = await merchantView(baseUrl, 'SHOP-HTTP', 'far-merchant', 'hero', playerCookie)
  assertStatus(far, 409, log)
  assert.equal(far.body.code, 'MERCHANT_NOT_PRESENT')

  const stableBalance = sold.body.merchant_view.balance_cp
  const stableMerchantPurse = sold.body.merchant_view.merchant_purse_cp
  const stableVersion = sold.body.merchant_view.state_version
  const stableLogLength = sold.body.authoritative_state.economyLog.length
  await server.restart()
  baseUrl = server.baseUrl

  const afterRestart = await merchantView(baseUrl, 'SHOP-HTTP', 'marten.shop', 'hero', playerCookie)
  assertStatus(afterRestart, 200, log)
  assert.equal(afterRestart.body.merchant_view.balance_cp, stableBalance)
  assert.deepEqual(afterRestart.body.merchant_view.customer, sold.body.merchant_view.customer)
  assert.equal(afterRestart.body.merchant_view.customer.loyalty_discount_bps, 100)
  assert.equal(afterRestart.body.merchant_view.merchant_purse_cp, stableMerchantPurse)
  assert.equal(afterRestart.body.merchant_view.state_version, stableVersion)
  assert.equal(afterRestart.body.merchant_view.merchant.stock.find((stock) => stock.stock_id === 'potion').quantity, 2)
  assert.equal(afterRestart.body.merchant_view.merchant.stock.find((stock) => stock.stock_id === 'rope').quantity, ropeBeforePurchase - 1)
  assert.equal(afterRestart.body.merchant_view.bargain.attempted, true)
  const roomAfterRestart = await request(baseUrl, '/api/rooms/SHOP-HTTP', { cookie: playerCookie })
  assertStatus(roomAfterRestart, 200, log)
  assert.equal(roomAfterRestart.body.state.social.conversations.some((conversation) => conversation.npc_id === 'marten.shop'), true)
  assert.equal(roomAfterRestart.body.state.players.find((candidate) => candidate.id === 'hero').inventory.some((item) => item.catalog_id === 'srd_5_2_1:rope-hempen-50-feet'), true)
  const durableAppraisalQuote = afterRestart.body.merchant_view.sell_quotes.find((quote) => quote.item_id === 'moon-shard')
  assert.equal(durableAppraisalQuote.breakdown.catalog_base_unit_cp, 6_250)
  assert.equal(durableAppraisalQuote.price_provenance, 'server_appraisal_policy')
  assert.equal(durableAppraisalQuote.can_sell, true)
  const replayedAppraisalAfterRestart = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'appraise-moon-shard-once', appraisalCommand)
  assertStatus(replayedAppraisalAfterRestart, 200, log)
  assert.equal(replayedAppraisalAfterRestart.body.idempotent_replay, true)
  assert.equal(replayedAppraisalAfterRestart.body.turn_id, appraised.body.turn_id)
  assert.equal(replayedAppraisalAfterRestart.body.merchant_view.merchant_purse_cp, stableMerchantPurse)
  const replayedSale = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'sell-dagger-once', sellCommand)
  assertStatus(replayedSale, 200, log)
  assert.equal(replayedSale.body.idempotent_replay, true)
  assert.equal(replayedSale.body.turn_id, sold.body.turn_id)
  assert.equal(replayedSale.body.narration, sold.body.narration)
  assert.equal(replayedSale.body.provider, sold.body.provider)
  assert.equal(replayedSale.body.merchant_view.balance_cp, stableBalance)
  assert.equal(replayedSale.body.authoritative_state.players.find((candidate) => candidate.id === 'hero').inventory.find((item) => item.id === 'hero-dagger').quantity, 1)
  assert.equal(replayedSale.body.authoritative_state.economyLog.length, stableLogLength)
  assert.ok(replayedSale.body.authoritative_state.economyLog.some((entry) => entry.type === 'bargain'))
  assert.ok(replayedSale.body.authoritative_state.economyLog.some((entry) => entry.type === 'sale'))

  const serviceView = await merchantView(baseUrl, 'SHOP-HTTP', 'marten.shop', 'hero', playerCookie)
  assertStatus(serviceView, 200, log)
  const service = await merchantCommand(baseUrl, 'SHOP-HTTP', 'marten.shop', playerCookie, 'purchase-repair-once', {
    command_type: 'PurchaseMerchantService',
    actor_id: 'hero',
    service_id: 'repair',
    expected_state_version: serviceView.body.merchant_view.expected_state_version,
  })
  assertStatus(service, 200, log)
  const repairQuote = serviceView.body.merchant_view.service_quotes.find((quote) => quote.service_id === 'repair')
  assert.equal(businessEvent(service.body, 'MerchantServicePurchased').payload.total_price_cp, repairQuote.price_cp)
  assert.equal(service.body.merchant_view.balance_cp, stableBalance - repairQuote.price_cp)
  assert.equal(service.body.authoritative_state.economyLog.at(-1).type, 'service')

  const afterClock = await merchantView(baseUrl, 'SHOP-HTTP', 'marten.shop', 'hero', playerCookie)
  assertStatus(afterClock, 200, log)
  assert.equal(afterClock.body.merchant_view.merchant.stock.find((stock) => stock.stock_id === 'potion').quantity, 2)
  // Endpoint остаётся для совместимости, но UI больше не обязан будить сервер:
  // clock уже продвинут фоновым server job. В этой фикстуре checkpoint наступил
  // до покупки, поэтому следующий restock законно ждёт следующего интервала.
  const clock = await request(baseUrl, '/api/campaigns/SHOP-HTTP/system-tick', { method: 'POST', cookie: playerCookie })
  assertStatus(clock, 200, log)
  assert.equal(clock.body.economy_clock_events, 0)
  const repeatedClock = await request(baseUrl, '/api/campaigns/SHOP-HTTP/system-tick', { method: 'POST', cookie: playerCookie })
  assertStatus(repeatedClock, 200, log)
  assert.equal(repeatedClock.body.economy_clock_events, 0)
  // В том же такте по мировому времени идут часы молвы. Поступков в этой
  // фикстуре нет, поэтому событий ноль — важно, что контур отвечает числом и
  // не роняет запрос, а летопись поступков не течёт в проекцию игрока.
  assert.equal(clock.body.rumor_clock_events, 0)
  assert.equal(repeatedClock.body.rumor_clock_events, 0)
  assert.equal(repeatedClock.body.state.world_deeds, undefined)
})
