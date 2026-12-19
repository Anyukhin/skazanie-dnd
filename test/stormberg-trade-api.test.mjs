import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'STORM-SHOPS'
const { vendors } = JSON.parse(readFileSync(new URL('../data/stormberg-shops.json', import.meta.url)))
const shop = vendors.find(v => v.name === 'Алхимическая лавка «Вереск»')
const hero = state => state.players.find(p => p.id === 'runa')
const balance = ({ currency: c }) => c.copper + 10*c.silver + 100*c.gold + 1000*c.platinum
const quantity = player => player.inventory.filter(i => i.catalog_id === 'srd_5_2_1:herbalism-kit').reduce((n,i) => n+i.quantity, 0)

test('Штормберг. Личная покупка в «Вереске», повтор, смена товара, отказ и replay', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: gm } = await setupAdmin(server)
  const location_id = 'astohan-stormberg'
  await createCampaign(gm, { code, state: {
    sessionCode: code, partyMemberIds: ['runa', 'leif'], activePlayerId: 'runa', engine_mode: 'enforce',
    players: ['runa', 'leif'].map((id, i) => ({ id, character: id, hp: 10, maxHp: 10, x: 2+i, y: 3, currency: { gold: 6 }, inventory: [] })),
    scene: { title: 'Площадь', location: 'Штормберг', location_id, turn: 1, cells: [] },
    mechanics: { positions: { runa: { x: 2, y: 3, world: { location_id, x: shop.x, z: shop.z+2.1 } } } },
  } })
  const { client } = await addPlayer(server, gm, code, { heroIds: ['runa'] })
  const { client: other } = await addPlayer(server, gm, code, { heroIds: ['leif'] })
  const room = async () => expectStatus(await client.get('/api/rooms/' + code)).state
  const initial = await room()
  const order = {
    command_type: 'BuyItem', actor_id: 'runa', merchant_id: shop.id, stock_id: 'herbalism-kit',
    quantity: 1, expected_state_version: initial.state_version, price_cp: 1,
  }
  assert.equal(expectStatus(await sendCommand(other, code, 'foreign', order), 403).code, 'ACTOR_FORBIDDEN')
  assert.equal(expectStatus(await sendCommand(other, code, 'remote', { ...order, actor_id: 'leif' }), 400).code, 'MERCHANT_NOT_PRESENT')
  const buy = () => sendCommand(client, code, 'herbs', order)
  const result = expectStatus(await buy())
  assert.equal(result.idempotent_replay, false)
  assert.equal(balance(hero(result.authoritative_state)), 100)
  assert.equal(quantity(hero(result.authoritative_state)), 1)
  assert.equal(expectStatus(await buy()).idempotent_replay, true)
  const changed = { ...order, stock_id: 'potion-of-healing' }
  assert.equal(expectStatus(await sendCommand(client, code, 'herbs', changed), 409).code, 'IDEMPOTENCY_CONFLICT')
  const version = (await room()).state_version
  assert.equal(expectStatus(await sendCommand(client, code, 'more', { ...order, expected_state_version: version }), 400).code, 'INSUFFICIENT_FUNDS')
  await server.restart()
  assert.equal(expectStatus(await buy()).idempotent_replay, true)
  const after = await room()
  const replay = await readJournal(server, code, { useSnapshots: false })
  for (const state of [after, replay.state]) {
    assert.equal(balance(hero(state)), 100)
    assert.equal(quantity(hero(state)), 1)
  }
  assert.equal(replay.events.filter(e => e.event_type === 'MerchantPurchaseCompleted').length, 1)
})

test('Городская витрина. Покупка, выкуп и обмен по серверным котировкам с общим складом', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: gm } = await setupAdmin(server)
  const code = 'CITY-TRADE'
  const location_id = 'astohan-stormberg'
  const path = '/api/campaigns/' + code + '/merchants/' + shop.id
  await createCampaign(gm, { code, state: {
    sessionCode: code, partyMemberIds: ['runa', 'leif'], activePlayerId: 'runa', engine_mode: 'enforce',
    players: ['runa', 'leif'].map((id, i) => ({ id, character: id, hp: 10, maxHp: 10, x: 2+i, y: 3, currency: { gold: 80 }, inventory: [] })),
    scene: { title: 'Площадь', location: 'Штормберг', location_id, turn: 1, cells: [] },
    mechanics: { positions: { runa: { x: 2, y: 3, world: { location_id, x: shop.x, z: shop.z+2.1 } } } },
  } })
  const { client } = await addPlayer(server, gm, code, { heroIds: ['runa'] })
  const { client: other } = await addPlayer(server, gm, code, { heroIds: ['leif'] })
  const read = async () => expectStatus(await client.get(path + '?actor_id=runa')).merchant_view
  assert.equal(expectStatus(await other.get(path + '?actor_id=runa'), 403).code, 'ACTOR_FORBIDDEN')
  assert.equal(expectStatus(await other.get(path + '?actor_id=leif'), 409).code, 'MERCHANT_NOT_PRESENT')
  const stock = (view, id) => view.buy_quotes.find(q => q.stock_id === id)
  const kit = 'herbalism-kit'
  const potion = 'potion-of-healing'
  const start = await read()
  const submit = (view, idempotency_key, fields) => client.post(path + '/commands', {
    idempotency_key, command: { actor_id: 'runa', expected_state_version: view.expected_state_version, ...fields },
  })
  const kitPrice = stock(start, kit).unit_price_cp
  const purchase = expectStatus(await submit(start, 'buy', { command_type: 'BuyItem', stock_id: kit, quantity: 2 }))
  assert.ok(purchase.mechanics.every(event => !event.payload?.merchant_opening))
  const observer = expectStatus(await other.get('/api/rooms/' + code)).state
  assert.ok(!observer.merchants.some(m => vendors.some(v => v.id === m.id)))
  assert.ok(!observer.scene_npcs.some(n => vendors.some(v => v.id === n.id)))
  const bought = purchase.merchant_view
  assert.equal(bought.balance_cp, start.balance_cp - 2*kitPrice)
  assert.equal(bought.merchant_purse_cp, start.merchant_purse_cp + 2*kitPrice)
  assert.equal(stock(bought, kit).available_quantity, stock(start, kit).available_quantity-2)
  assert.equal(bought.customer.purchases, 1)
  assert.equal(quantity(hero(purchase.authoritative_state)), 2)
  const sellQuote = bought.sell_quotes.find(q => q.catalog_id === 'srd_5_2_1:' + kit)
  assert.equal(sellQuote.can_sell, true)
  assert.equal(sellQuote.appraisal_required, false)
  const item_id = sellQuote.item_id
  assert.equal(expectStatus(await other.post(path + '/commands', {
    idempotency_key: 'remote-sale',
    command: { command_type: 'SellItem', actor_id: 'leif', item_id, quantity: 1, expected_state_version: bought.expected_state_version },
  }), 400).code, 'MERCHANT_NOT_PRESENT')
  const sold = expectStatus(await submit(bought, 'sell', { command_type: 'SellItem', item_id, quantity: 1 })).merchant_view
  assert.equal(sold.balance_cp, bought.balance_cp + sellQuote.unit_price_cp)
  assert.equal(sold.merchant_purse_cp, bought.merchant_purse_cp - sellQuote.unit_price_cp)
  assert.equal(sold.sell_quotes.find(q => q.item_id === item_id).available_quantity, 1)
  const gold_cp = stock(sold, potion).unit_price_cp - sold.sell_quotes.find(q => q.item_id === item_id).unit_price_cp
  const barter = { command_type: 'BarterItems', offer: [{ item_id, quantity: 1 }], request: [{ stock_id: potion, quantity: 1 }], gold_cp }
  assert.equal(expectStatus(await submit(sold, 'bad', { ...barter, gold_cp: 0 }), 400).code, 'BARTER_PRICE_MISMATCH')
  const swap = () => submit(sold, 'swap', barter)
  const result = expectStatus(await swap())
  const exchanged = result.merchant_view
  assert.equal(exchanged.balance_cp, sold.balance_cp - gold_cp)
  assert.equal(exchanged.merchant_purse_cp, sold.merchant_purse_cp + gold_cp)
  assert.equal(stock(exchanged, potion).available_quantity, stock(start, potion).available_quantity - 1)
  assert.equal(exchanged.customer.purchases, 2)
  assert.equal(quantity(hero(result.authoritative_state)), 0)
  assert.equal(expectStatus(await swap()).idempotent_replay, true)
  await server.restart()
  const restored = await read()
  assert.equal(restored.merchant_purse_cp, exchanged.merchant_purse_cp)
  assert.equal(restored.balance_cp, exchanged.balance_cp)
  assert.deepEqual(restored.buy_quotes, exchanged.buy_quotes)
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(replay.state.merchants.find(m => m.id === shop.id).purse_cp, exchanged.merchant_purse_cp)
  assert.equal(replay.events.filter(e => e.payload?.merchant_opening).length, 1)
})

test('«Вереск» продаёт каждому участнику связи по платиновому кольцу за 50 зм, экипировка сохраняется в журнале', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: gm } = await setupAdmin(server)
  const code = 'CITY-RINGS'
  const location_id = 'astohan-stormberg'
  const ids = ['runa', 'leif']
  const ring = player => player.inventory.find(item => item.catalog_id === 'srd_5_2_1:material-platinum-ring-50gp')
  await createCampaign(gm, { code, state: {
    sessionCode: code, partyMemberIds: ids, activePlayerId: 'runa', ruleset_id: 'dnd_5e_2014', engine_mode: 'enforce',
    players: ids.map((id, i) => ({ id, character: id, hp: 10, maxHp: 10, x: 2+i, y: 3, currency: { gold: 50 }, inventory: [] })),
    scene: { title: 'Площадь', location: 'Штормберг', location_id, turn: 1, cells: [] },
    mechanics: { positions: Object.fromEntries(ids.map((id, i) => [id, { x: 2+i, y: 3, world: { location_id, x: shop.x+i, z: shop.z+2.1 } }])) },
  } })
  for (const actor_id of ids) {
    const { client } = await addPlayer(server, gm, code, { heroIds: [actor_id] })
    const room = expectStatus(await client.get('/api/rooms/' + code)).state
    const self = result => result.authoritative_state.players.find(player => player.id === actor_id)
    const bought = self(expectStatus(await sendCommand(client, code, 'ring-' + actor_id, {
      command_type: 'BuyItem', actor_id, merchant_id: shop.id, stock_id: 'platinum-ring', quantity: 1, expected_state_version: room.state_version,
    })))
    assert.equal(balance(bought), 0)
    const item = ring(bought)
    assert.equal(item.material_component.value_cp, 5000)
    assert.equal(item.capabilities.equip_slot, 'ring-platinum')
    assert.ok(!item.equipped)
    for (const [step, equipped] of [true, false, true].entries()) {
      const updated = self(expectStatus(await sendCommand(client, code, actor_id + '-equip-' + step, {
        command_type: 'EquipItem', actor_id, item_id: item.id, equipped,
      })))
      assert.equal(Boolean(ring(updated).equipped), equipped)
    }
  }
  const replay = await readJournal(server, code, { useSnapshots: false })
  for (const player of replay.state.players) assert.equal(ring(player).equipped, true)
})

test('Алхимик продаёт три разных компонента, портрет принадлежит покупателю и сохраняется', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: gm } = await setupAdmin(server)
  const code = 'CITY-REAGENTS'
  const location_id = 'astohan-stormberg'
  const ids = ['runa', 'leif']
  await createCampaign(gm, { code, state: {
    sessionCode: code, partyMemberIds: ids, activePlayerId: 'runa', ruleset_id: 'dnd_5e_2014', engine_mode: 'enforce',
    players: ids.map((id,i)=>({id,character:id,hp:10,maxHp:10,x:2+i,y:3,currency:{gold:1520},inventory:[]})),
    scene: {title:'Площадь',location:'Штормберг',location_id,turn:1,cells:[]},
    mechanics: {positions:Object.fromEntries(ids.map((id,i)=>[id,{x:2+i,y:3,world:{location_id,x:shop.x+i,z:shop.z+2.1}}]))},
  }})
  const expected = [['familiar-incense','find-familiar',1000],['magic-mouth-10gp','magic-mouth',1000],
    ['ivory-statuette-1500gp','contingency',150000]]
  for (const actor_id of ids) {
    const {client}=await addPlayer(server,gm,code,{heroIds:[actor_id]})
    for (const [stock_id,spell,cp] of expected) {
      const state=expectStatus(await client.get('/api/rooms/'+code)).state
      const command={command_type:'BuyItem',actor_id,merchant_id:shop.id,stock_id,quantity:1,expected_state_version:state.state_version}
      const response=expectStatus(await sendCommand(client,code,actor_id+stock_id,command))
      const bought=response.authoritative_state.players.find(p=>p.id===actor_id)
      const item=bought.inventory.find(i=>i.catalog_id==='srd_5_2_1:material-'+stock_id)
      assert.deepEqual(item.material_component.spell_ids,[spell])
      assert.equal(item.material_component.value_cp,cp)
      if (spell==='contingency') assert.equal(item.portrait_actor_id,actor_id)
      assert.equal(expectStatus(await sendCommand(client,code,actor_id+stock_id,command)).idempotent_replay,true)
    }
  }
  const replay=await readJournal(server,code,{useSnapshots:false})
  for(const buyer of replay.state.players){
    assert.equal(balance(buyer),0)
    assert.equal(buyer.inventory.length,3)
    assert.equal(buyer.inventory.find(i=>i.portrait_actor_id)?.portrait_actor_id,buyer.id)
  }
})
