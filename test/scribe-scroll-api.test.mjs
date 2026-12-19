import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const scroll = (id, spell) => ({ id, catalog_id: 'dnd_5e_2014:spell-scroll-' + spell,
  name: 'Свиток', type: 'consumable', quantity: 1, mechanics_status: 'verified' })
const known = ['light', 'sleep', 'shield', 'burning-hands', 'mage-armor', 'charm-person', 'thunderwave']
const missile = { command_type: 'ScribeSpellScroll', item_id: 'first', confirmed: true, gold_cost: 50, hours: 2 }
const step = { ...missile, item_id: 'step', gold_cost: 100, hours: 4 }
const money = ({ currency: c }) => c.platinum * 10 + c.gold + c.silver / 10 + c.copper / 100

async function setup(t, { code, characterClass = 'wizard', level = 1, combat = false, roll = 20, gold = 100, subclass = '' }) {
  const server = await startTestServer(t, { dice: { rules: [{ sides: 20, value: roll }, { value: 'max' }] } })
  const { client: admin } = await setupAdmin(server)
  const abilities = { str: 10, dex: 14, con: 12, int: 16, wis: 12, cha: 16 }
  const hero = { level, experience: 300, hp: 30, maxHp: 30, armor: 12, speed: 30, proficiency: 2, x: 1, y: 1, abilities }
  const state = {
    sessionCode: code, partyMemberIds: ['hero', 'ally'], activePlayerId: 'hero',
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0',
    enabled_house_rules: ['skazanie:2014-preview-legacy-catalogs-v1'], engine_mode: 'enforce',
    players: [
      { ...hero, id: 'hero', character: 'Лиса', characterClass, subclass, classSkillProficiencies: ['arcana', 'history'], currency: { gold }, knownSpellIds: known, preparedSpellIds: ['sleep'],
        inventory: [scroll('first', 'magic-missile'), scroll('second', 'magic-missile'), scroll('step', 'misty-step')] },
      { ...hero, y: 2, id: 'ally', character: 'Лис', characterClass: 'fighter', inventory: [scroll('foreign', 'magic-missile')] },
    ],
    enemies: combat ? [{ ...hero, x: 5, y: 1, id: 'foe', name: 'Страж', alive: true }] : [],
    scene: { title: 'Арена', location: 'Арена', turn: 1,
      cells: Array.from({ length: 60 }, (_, i) => ({ x: i % 12, y: Math.floor(i / 12), type: 'floor', revealed: true })) },
    mechanics: { combat: { active: combat, round: combat ? 1 : 0, active_index: 0,
      initiative: combat ? [{ actor_id: 'hero', total: 20 }] : [], action_economy: combat ? {
        hero: { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 },
      } : {} } },
  }
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: ['hero'] })
  const { client: peer } = await addPlayer(server, admin, code, { heroIds: ['ally'] })
  const send = (key, command, client = player) => sendCommand(client, code, key, { actor_id: 'hero', ...command })
  const journal = () => readJournal(server, code, { useSnapshots: false })
  return { peer, send, journal, server }
}

const options = { timeout: runnerTimeout(180_000) }
test('Копия сверх шести обычных записей, отдельная подготовка и повтор команды', options, async t => {
  const { peer, send, journal, server } = await setup(t, { code: 'SCRIBE-BOOK' })
  assert.equal((await send('peer', missile, peer)).status, 403)
  for (const [key, change] of Object.entries({
    foreign: { item_id: 'foreign' }, missing: { item_id: 'missing' }, level: step,
    decline: { confirmed: false }, discount: { gold_cost: 25 }, time: { hours: 1 },
  })) assert.equal((await send(key, { ...missile, ...change })).status, 400, key)
  const result = expectStatus(await send('copy', missile))
  const check = result.mechanics.find(e => e.event_type === 'SpellScrollScribed').payload
  assert.equal(check.success, true)
  assert.equal(check.total, 25)
  assert.equal(check.dc, 11)
  assert.equal(result.mechanics.find(e => e.event_type === 'TimeAdvanced').payload.elapsed_minutes, 120)
  const hero = result.authoritative_state.players.find(p => p.id === 'hero')
  assert.equal(hero.inventory.find(item => item.id === 'second').capabilities.use.spell_id, 'magic-missile')
  assert.deepEqual(hero.preparedSpellIds, ['sleep'])
  assert.deepEqual(hero.scribedSpellIds, ['magic-missile'])
  assert.ok(hero.knownSpellIds.includes('magic-missile'))
  assert.equal(expectStatus(await send('copy', missile)).idempotent_replay, true)
  assert.equal((await send('copy', { ...missile, item_id: 'second' })).status, 409)
  assert.equal((await send('known', { ...missile, item_id: 'second' })).status, 400)
  await server.restart()
  assert.equal(expectStatus(await send('copy', missile)).idempotent_replay, true)
  const prepare = { command_type: 'SetSpellSelections', known_spell_ids: hero.knownSpellIds, prepared_spell_ids: ['magic-missile'] }
  assert.equal((await send('extra', { ...prepare, known_spell_ids: [...hero.knownSpellIds, 'grease'] })).status, 400)
  assert.equal((await send('swap', { ...prepare, known_spell_ids: [...known, 'grease'], prepared_spell_ids: ['sleep'] })).status, 400)
  expectStatus(await send('prepare', prepare))
  expectStatus(await send('level-up', { command_type: 'LevelUp', expected_level: 1 }))
  const advanced = [...hero.knownSpellIds, 'grease', 'identify']
  expectStatus(await send('advance', { ...prepare, known_spell_ids: advanced }))
  const replay = await journal()
  assert.equal(replay.state.players[0].level, 2)
  assert.deepEqual(new Set(replay.state.players[0].knownSpellIds), new Set(advanced))
  assert.equal(replay.events.filter(e => e.event_type === 'ItemConsumed').length, 1)
  assert.equal(money(replay.state.players[0]), 50)
  assert.deepEqual(replay.state.players[0].preparedSpellIds, ['magic-missile'])
  assert.deepEqual(replay.state.players[0].scribedSpellIds, ['magic-missile'])
})

test('Провал Магии уничтожает свиток, списывает материалы и время школы Вызова', options, async t => {
  const { send, journal } = await setup(t, { code: 'SCRIBE-FAIL', roll: 1, level: 3, subclass: 'Школа Вызова' })
  const command = { ...missile, item_id: 'step' }
  const result = expectStatus(await send('fail', command))
  const check = result.mechanics.find(e => e.event_type === 'SpellScrollScribed').payload
  assert.equal(check.success, false)
  assert.equal(check.dc, 12)
  assert.equal(check.total, 6)
  assert.equal(result.mechanics.find(e => e.event_type === 'TimeAdvanced').payload.elapsed_minutes, 120)
  assert.equal(expectStatus(await send('fail', command)).idempotent_replay, true)
  const hero = (await journal()).state.players[0]
  assert.equal(money(hero), 50)
  assert.deepEqual(hero.inventory.map(i => i.id), ['first', 'second'])
  assert.ok(!hero.knownSpellIds.includes('misty-step'))
})

test('Школа Воплощения даёт скидку только на свои свитки', options, async t => {
  const { send, journal } = await setup(t, { code: 'SCRIBE-SCHOOL', level: 3, subclass: 'Школа Воплощения' })
  assert.equal((await send('wrong-school', { ...missile, item_id: 'step' })).status, 400)
  const result = expectStatus(await send('discount', { ...missile, gold_cost: 25, hours: 1 }))
  assert.equal(result.mechanics.find(e => e.event_type === 'TimeAdvanced').payload.elapsed_minutes, 60)
  assert.equal(money((await journal()).state.players[0]), 75)
})

for (const [key, change] of Object.entries({ combat: { combat: true }, poor: { gold: 49 }, class: { characterClass: 'sorcerer' } })) {
  test('Отказ без броска и расходов · ' + key, options, async t => {
    const { send, journal } = await setup(t, { code: 'SCRIBE-' + key.toUpperCase(), ...change })
    assert.equal((await send('reject', missile)).status, 400)
    const replay = await journal()
    assert.equal(replay.state.players[0].inventory.length, 3)
    assert.equal(money(replay.state.players[0]), change.gold ?? 100)
    assert.equal(replay.events.some(e => ['TimeAdvanced', 'AbilityCheckResolved', 'SpellScrollScribed'].includes(e.event_type)), false)
  })
}
