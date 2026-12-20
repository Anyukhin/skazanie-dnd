// Ритуалы и жемчужина для «Опознания» (решение владельца Р13). Жемчужина на
// 100 зм — товар лавки Штормберга; «Опознание» требует её в своём инвентаре
// и в D&D 2014 не расходует. Ритуал: заклинание с пометкой ритуала вне боя
// творится без ячейки и на десять минут мирового времени дольше; в бою, при
// открытой проверке и у класса без ритуального колдовства — отказ без расхода.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, materializeCatalogItem, scenarioLocationId, serverCall } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const WIZARD = 'mira'
const PEARL = 'srd_5_2_1:material-pearl-100gp'

const hero = (id, characterClass, known, prepared, inventory = [], extra = {}) => ({
  id, character: id === WIZARD ? 'Мира' : 'Соль', name: id === WIZARD ? 'Мира' : 'Соль', characterClass, level: 3, hp: 18, maxHp: 18, armor: 12,
  abilities: { str: 8, dex: 14, con: 13, int: 16, wis: 12, cha: 16 }, inventory, knownSpellIds: known, preparedSpellIds: prepared, ...extra,
})

const types = (body) => (body.mechanics ?? []).map((event) => event.event_type)
const ofType = (body, type) => (body.mechanics ?? []).filter((event) => event.event_type === type)
const slots = (state, id) => Object.fromEntries(Object.entries(state.mechanics?.resources?.[id] ?? {}).filter(([key]) => key.startsWith('spell_slots_')).map(([key, pool]) => [key, pool.current]))
const minutes = (state) => state.mechanics?.world_time?.elapsed_minutes ?? 0
const pearls = (state, id) => (state.players.find((candidate) => candidate.id === id)?.inventory ?? []).filter((item) => item.catalog_id === PEARL)

async function setup(t, code, players) {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-rituals-api-' })
  const { client: admin } = await setupAdmin(server)
  const state = await createCampaignState({ code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', campaignMode: 'adventure', players })
  await createCampaign(admin, { code, state })
  const clients = {}
  for (const player of players) clients[player.id] = (await addPlayer(server, admin, code, { heroIds: [player.id] })).client
  const say = async (heroId, action, key, extra = {}) => expectStatus(await clients[heroId].post('/api/narrate', { campaign_id: code, actor_id: heroId, action, idempotency_key: key, ...extra }))
  const room = async () => { const body = expectStatus(await admin.get(`/api/rooms/${code}`)); return body.state ?? body }
  return { server, admin, clients, say, room, state }
}

test('карточки волшебника 2014 объясняют ритуал без ячейки и возврат жемчужины', async () => {
  const { spells } = await serverCall('characterChoiceOptions', { characterClass: 'wizard', level: 3 }, 'dnd_5e_2014')
  for (const id of ['detect-magic', 'comprehend-languages', 'identify']) {
    const spell = spells.find((card) => card.id === id)
    assert.equal(spell?.ritual, true, id)
    assert.match(spell.supportNote, /ритуал.*без (?:расхода )?ячейки/iu, id)
    if (id === 'identify') {
      assert.match(spell.supportNote, /жемчужин.*100 зм.*не расходуется/iu)
      assert.match(spell.supportNote, /11 минут/u)
    }
  }
})

test('волшебник покупает жемчужину в Штормберге, «Опознание» её не тратит, ритуал не тратит ячейку и идёт на 10 минут дольше', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'RITUAL-PEARL'
  const ring = await materializeCatalogItem('srd_5_2_1:ring-of-protection', { id: 'mira-ring', quantity: 1 })
  const pouch = await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'mira-pouch', quantity: 1 })
  const wizard = hero(WIZARD, 'wizard', ['light', 'detect-magic', 'identify', 'comprehend-languages'], ['detect-magic', 'identify'], [ring, pouch], { currency: { copper: 0, silver: 0, gold: 150, platinum: 0 } })
  const { server, admin, clients, say, room, state } = await setup(t, code, [wizard])
  assert.equal(await scenarioLocationId(state), 'astohan-stormberg')

  // Лавка места собирается сборщиком: жемчужина — постоянный товар Штормберга.
  const start = await room()
  const assembled = expectStatus(await admin.post(`/api/campaigns/${code}/merchants/assemble`, {
    expected_state_version: start.state_version, settlement_type: 'city', theme: 'arms', budget_cp: 50_000,
  }, { idempotencyKey: 'assemble-stormberg' }))
  const merchant = assembled.shop_proposal.merchant
  const stock = merchant.stock.find((entry) => entry.catalog_id === PEARL)
  assert.ok(stock, JSON.stringify(merchant.stock.map((entry) => entry.catalog_id)))
  assert.equal(stock.quantity, 2)
  assert.equal(stock.base_price_cp, 10_000)

  const view = expectStatus(await clients[WIZARD].get(`/api/campaigns/${code}/merchants/${encodeURIComponent(merchant.id)}?actor_id=${WIZARD}`))
  const balance = view.merchant_view.balance_cp
  const buy = { command_type: 'BuyItem', actor_id: WIZARD, stock_id: stock.stock_id, quantity: 1, expected_state_version: view.merchant_view.expected_state_version }
  const bought = expectStatus(await clients[WIZARD].post(`/api/campaigns/${code}/merchants/${encodeURIComponent(merchant.id)}/commands`, { idempotency_key: 'buy-pearl', command: buy }))
  const purchase = ofType(bought, 'MerchantPurchaseCompleted')[0]
  assert.ok(purchase, JSON.stringify(types(bought)))
  assert.ok(purchase.payload.total_price_cp >= 10_000, JSON.stringify(purchase.payload))
  const again = expectStatus(await clients[WIZARD].post(`/api/campaigns/${code}/merchants/${encodeURIComponent(merchant.id)}/commands`, { idempotency_key: 'buy-pearl', command: buy }))
  assert.equal(again.idempotent_replay, true)
  const afterBuy = expectStatus(await clients[WIZARD].get(`/api/campaigns/${code}/merchants/${encodeURIComponent(merchant.id)}?actor_id=${WIZARD}`))
  assert.equal(afterBuy.merchant_view.balance_cp, balance - purchase.payload.total_price_cp, 'монеты списаны один раз')
  const owned = await room()
  assert.equal(pearls(owned, WIZARD).length, 1)

  // «Опознание» с жемчужиной: ячейка тратится, жемчужина остаётся (2014).
  const before = slots(owned, WIZARD)
  const identify = await say(WIZARD, 'Творю Опознание над кольцом защиты', 'identify-1')
  assert.ok(types(identify).includes('SpellCast'), `${identify.narration} ${JSON.stringify(types(identify))}`)
  const identification = ofType(identify, 'SpellCast')[0]
  assert.equal(identification.visibility, 'specific_player')
  assert.equal(identification.payload.identification.subject, 'item')
  assert.equal(identification.payload.identification.item.id, 'mira-ring')
  assert.ok(!types(identify).includes('ItemConsumed'), JSON.stringify(types(identify)))
  assert.match(String(identify.narration), /«Кольцо защиты» — магическая вещь/u)
  const identified = await room()
  assert.equal(slots(identified, WIZARD).spell_slots_1, before.spell_slots_1 - 1)
  assert.equal(pearls(identified, WIZARD).length, 1, 'жемчужина не расходуется')

  // Ритуал: ячейка цела, мировое время +10 минут в том же коммите.
  const ritual = await say(WIZARD, 'Творю ритуалом Обнаружение магии', 'ritual-detect')
  const cast = ofType(ritual, 'SpellCast')[0]
  assert.equal(cast?.payload.ritual, true, `${ritual.narration} ${JSON.stringify(types(ritual))}`)
  assert.ok(!types(ritual).includes('ResourceSpent'), JSON.stringify(types(ritual)))
  assert.equal(ofType(ritual, 'TimeAdvanced')[0]?.payload.elapsed_minutes, 10)
  assert.match(String(ritual.narration), /Сотворено ритуалом/u)
  const afterRitual = await room()
  assert.deepEqual(slots(afterRitual, WIZARD), slots(identified, WIZARD))
  assert.equal(minutes(afterRitual), minutes(identified) + 10)
  const repeated = await say(WIZARD, 'Творю ритуалом Обнаружение магии', 'ritual-detect')
  assert.equal(repeated.narration, ritual.narration)
  assert.equal(minutes(await room()), minutes(afterRitual), 'повтор ключа время не двигает')

  // Неподготовленный ритуал из книги волшебника.
  const tongues = await say(WIZARD, 'Творю Понимание языков как ритуал над старой надписью', 'ritual-tongues')
  assert.equal(ofType(tongues, 'SpellCast')[0]?.payload.ritual, true, `${tongues.narration}`)
  assert.ok(!types(tongues).includes('ResourceSpent'))
  const head = await room()
  assert.deepEqual(slots(head, WIZARD), slots(identified, WIZARD))
  assert.equal(minutes(head), minutes(identified) + 20)

  // Replay с нуля и перезапуск сходятся с головой.
  const journal = await readJournal(server, code)
  const replayed = await readJournal(server, code, { useSnapshots: false })
  assert.equal(journal.events.filter((event) => event.event_type === 'MerchantPurchaseCompleted').length, 1)
  assert.deepEqual(replayed.state.mechanics.world_time, journal.state.mechanics.world_time)
  assert.deepEqual(replayed.state.mechanics.resources, journal.state.mechanics.resources)
  assert.deepEqual(replayed.state.players.find((p) => p.id === WIZARD).inventory, journal.state.players.find((p) => p.id === WIZARD).inventory)
  await server.restart()
  const restarted = await room()
  assert.equal(minutes(restarted), minutes(head))
  assert.deepEqual(slots(restarted, WIZARD), slots(head, WIZARD))
  assert.equal(pearls(restarted, WIZARD).length, 1)
})

test('ритуал отказывает без расхода: у чародея 2014, при открытой проверке и в бою', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'RITUAL-REFUSALS'
  const sorcerer = hero('sol', 'sorcerer', ['detect-magic'], ['detect-magic'])
  const wizard = hero(WIZARD, 'wizard', ['detect-magic'], ['detect-magic'])
  const { admin, say, room } = await setup(t, code, [wizard, sorcerer])
  const before = await room()

  const refused = await say('sol', 'Творю ритуалом Обнаружение магии', 'sol-ritual')
  assert.deepEqual(refused.mechanics, [])
  assert.equal(refused.spell_refusal?.code, 'RITUAL_CASTING_NOT_ALLOWED', JSON.stringify(refused.spell_refusal))
  assert.match(String(refused.narration), /нет умения «Ритуальное колдовство».*ячейка не потрачена/u)
  const plain = await say('sol', 'Творю Обнаружение магии', 'sol-plain')
  assert.ok(types(plain).includes('ResourceSpent'), 'обычное сотворение у чародея тратит ячейку')

  // Открытая проверка: ритуал ждёт броска.
  const search = await say(WIZARD, 'Обыскиваю площадь в поисках следов', 'mira-search', { manual_roll: true })
  assert.ok(search.check?.check_id, String(search.narration))
  const blocked = await say(WIZARD, 'Творю ритуалом Обнаружение магии', 'mira-ritual-open')
  assert.equal(blocked.spell_refusal?.code, 'RITUAL_CHECK_OPEN', `${blocked.narration} ${JSON.stringify(blocked.spell_refusal)}`)
  assert.deepEqual(blocked.mechanics, [])

  // В бою: команда ритуала отказывает, ячейки и версия прежние.
  const economy = { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 }
  const combatState = {
    sessionCode: 'RITUAL-COMBAT', campaign: 'Ритуал в бою', partyName: 'Отряд', partyMemberIds: [WIZARD], activePlayerId: WIZARD,
    ruleset_id: 'dnd_5e_2014', engine_mode: 'enforce',
    players: [{ ...wizard, speed: 30, proficiency: 2, x: 1, y: 1 }],
    enemies: [{ id: 'enemy', name: 'Цель', hp: 30, maxHp: 30, armor: 12, speed: 30, attackBonus: 0, damageDice: 4, damageBonus: 0, abilities: { str: 10, dex: 10, con: 10, int: 8, wis: 8, cha: 8 }, x: 4, y: 1, alive: true }],
    scene: { title: 'Полигон', location: 'ritual-combat', turn: 1, cells: Array.from({ length: 30 }, (_, index) => ({ x: index % 10, y: Math.floor(index / 10), type: 'floor', revealed: true })) },
    mechanics: {
      resources: { [WIZARD]: { spell_slots_1: { current: 2, max: 2 } } },
      combat: { active: true, round: 1, active_index: 0, initiative: [{ actor_id: WIZARD, total: 20 }, { actor_id: 'enemy', total: 10 }], action_economy: { [WIZARD]: economy, enemy: economy } },
    },
  }
  await createCampaign(admin, { code: 'RITUAL-COMBAT', state: combatState })
  const combatBefore = expectStatus(await admin.get('/api/rooms/RITUAL-COMBAT')).state
  assert.equal(combatBefore.mechanics.combat.active, true)
  const response = await sendCommand(admin, 'RITUAL-COMBAT', 'combat-ritual', { command_type: 'CastSpell', actor_id: WIZARD, spell_id: 'detect-magic', as_ritual: true })
  assert.ok(response.status >= 400, response.text.slice(0, 400))
  assert.equal(response.body?.code, 'RITUAL_IN_COMBAT', response.text.slice(0, 400))
  const combatRoom = expectStatus(await admin.get('/api/rooms/RITUAL-COMBAT')).state
  assert.equal(combatRoom.state_version, combatBefore.state_version)
  assert.deepEqual(slots(combatRoom, WIZARD), slots(combatBefore, WIZARD))
  assert.deepEqual(slots(await room(), 'sol'), { ...slots(before, 'sol'), spell_slots_1: slots(before, 'sol').spell_slots_1 - 1 }, 'у чародея потрачена одна ячейка — обычным сотворением')
})
