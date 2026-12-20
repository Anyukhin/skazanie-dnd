import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const shop = JSON.parse(readFileSync(new URL('../data/stormberg-shops.json', import.meta.url))).vendors.find(v => v.id === 'astohan-stormberg-shop-38')
const code = 'CITY-SCROLLS'
const path = '/api/campaigns/' + code + '/merchants/' + shop.id
const known = ['light', 'sleep', 'shield', 'burning-hands', 'mage-armor', 'charm-person', 'thunderwave']
const money = player => {
  const c = player.currency
  return c.platinum * 10 + c.gold + c.silver / 10 + c.copper / 100
}

test('В «Вереске» волшебник покупает свиток, переписывает и сохраняет запись без второй оплаты', { timeout: runnerTimeout(120_000) }, async t => {
  const server = await startTestServer(t, { dice: { rules: [{ sides: 20, value: 20 }, { value: 'max' }] } })
  const { client: gm } = await setupAdmin(server)
  const location_id = 'astohan-stormberg'
  const state = {
    sessionCode: code, partyMemberIds: ['hero'], activePlayerId: 'hero', engine_mode: 'enforce',
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', enabled_house_rules: ['skazanie:2014-preview-legacy-catalogs-v1'],
    players: [{ id: 'hero', character: 'Лиса', level: 1, characterClass: 'wizard', knownSpellIds: known,
      preparedSpellIds: ['sleep'], classSkillProficiencies: ['arcana', 'history'],
      abilities: { str: 10, dex: 14, con: 12, int: 16, wis: 12, cha: 16 },
      hp: 10, maxHp: 10, x: 2, y: 3, currency: { gold: 100 }, inventory: [] }],
    scene: { title: 'Площадь', location: 'Штормберг', location_id, turn: 1, cells: [] },
    mechanics: { positions: { hero: { x: 2, y: 3, world: { location_id, x: shop.x, z: shop.z + 2.1 } } } },
  }
  await createCampaign(gm, { code, state })
  const { client } = await addPlayer(server, gm, code, { heroIds: ['hero'] })
  const merchant = async () => expectStatus(await client.get(path + '?actor_id=hero')).merchant_view
  const original = await merchant()
  const order = { command_type: 'BuyItem', actor_id: 'hero', merchant_id: shop.id,
    stock_id: 'spell-scroll-magic-missile', quantity: 1,
    expected_state_version: expectStatus(await client.get('/api/rooms/' + code)).state.state_version }
  const bought = expectStatus(await sendCommand(client, code, 'buy-copy', order)).authoritative_state.players[0]
  const quote = original.buy_quotes.find(row => row.stock_id === order.stock_id)
  // Харизма 16 снижает цену в лавке на три процента. Переписывание остаётся по полной цене.
  assert.equal(quote.unit_price_cp, 2425)
  assert.equal(quote.available_quantity, 3)
  assert.ok(original.buy_quotes.some(row => row.stock_id === 'spell-scroll-misty-step'))
  const remainder = 10_000 - quote.unit_price_cp
  assert.equal(Math.round(money(bought) * 100), remainder)
  const scroll = bought.inventory.find(i => i.catalog_id === 'dnd_5e_2014:spell-scroll-magic-missile')
  assert.equal(scroll.quantity, 1)
  assert.equal(scroll.capabilities.use.spell_id, 'magic-missile')
  const scribe = { command_type: 'ScribeSpellScroll', actor_id: 'hero', item_id: scroll.id, confirmed: true, gold_cost: 50, hours: 2 }
  const copied = expectStatus(await sendCommand(client, code, 'copy', scribe)).authoritative_state.players[0]
  assert.ok(copied.knownSpellIds.includes('magic-missile'))
  assert.deepEqual(copied.preparedSpellIds, ['sleep'])
  assert.equal(Math.round(money(copied) * 100), remainder - 5000)
  await server.restart()
  assert.equal(expectStatus(await sendCommand(client, code, 'copy', scribe)).idempotent_replay, true)
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(Math.round(money(replay.state.players[0]) * 100), remainder - 5000)
  assert.equal(replay.state.players[0].inventory.length, 0)
  assert.deepEqual(replay.state.players[0].scribedSpellIds, ['magic-missile'])
  assert.equal(replay.events.filter(e => e.event_type === 'MerchantPurchaseCompleted').length, 1)
  assert.equal(replay.events.filter(e => e.event_type === 'SpellScrollScribed').length, 1)
  const quantity = view => view.buy_quotes.find(row => row.stock_id === order.stock_id).available_quantity
  assert.equal(quantity(await merchant()), quantity(original) - 1)
})
